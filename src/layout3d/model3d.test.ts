import { describe, expect, it } from 'vitest';
import { autoCable } from '../cabling/autocable';
import { validateProject } from '../cabling/validate';
import { orderLength } from '../cabling/lengths';
import { MM_PER_U, RACK_19_MM, rackDims } from '../model/physical';
import { standardProject } from '../test/helpers';
import { createCatalogDevice } from '../model/factory';
import { newRack } from '../model/racks';
import { cabinetCenterZ, computeModel3D, key3d, pathLength, rackToWorld, trayJoins } from './model3d';
import type { Connection, Project } from '../model/types';

function cabled(): Project {
  const p = standardProject();
  p.connections = autoCable(p).connections;
  return p;
}

describe('computeModel3D', () => {
  it('routes every connection from port to port with an orderable length', () => {
    const p = cabled();
    const m = computeModel3D(p);
    expect(m.routes).toHaveLength(p.connections.length);
    for (const r of m.routes) {
      const c = p.connections.find((x) => x.id === r.connId)!;
      const a = m.ports.get(key3d(c.a.deviceId, c.a.portId))!.pos;
      const b = m.ports.get(key3d(c.b.deviceId, c.b.portId))!.pos;
      expect(r.points[0]).toEqual(a);
      expect(r.points[r.points.length - 1]).toEqual(b);
      // Never shorter than a straight line, and the order length covers the routed length plus slack.
      expect(r.routedMm).toBeGreaterThanOrEqual(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) - 1e-6);
      expect(r.routedMm).toBeCloseTo(pathLength(r.points), 6);
      expect(r.lengthM).toBeGreaterThanOrEqual(r.neededM);
      expect(r.tooLong).toBe(false);
    }
  });

  it('keeps cables in a single rack to a few metres', () => {
    const m = computeModel3D(cabled());
    const max = Math.max(...m.routes.map((r) => r.lengthM));
    expect(max).toBeGreaterThanOrEqual(1);
    expect(max).toBeLessThanOrEqual(5);
  });

  it('mirrors rear-face ports: the left of a rear image is the right of the rack seen from the front', () => {
    const p = standardProject();
    const sw = p.devices.find((d) => d.name === 'DATA-SW-A')!;
    expect(sw.portsFace).toBe('rear');
    const m = computeModel3D(p);
    const first = sw.ports.reduce((a, b) => (b.x < a.x ? b : a));
    // Rack 1 is unrotated, so world x increases left to right as seen from the front.
    expect(m.ports.get(key3d(sw.id, first.id))!.pos.x).toBeGreaterThan(p.racks[0]!.x);
  });

  it('mounts the shallower XFMs flush with the FlashBlade chassis at the rear, the gap at the front', () => {
    const p = standardProject('fb-s200r2-xfm', { dataModel: 'eth-32x100g' });
    const fb = p.devices.find((d) => d.kind === 'pure')!;
    const m = computeModel3D(p);
    const box = m.boxes.get(fb.id)!;
    const [xfm, chassis] = box.sections!;
    expect(chassis!.z1 - chassis!.z0).toBe(813);
    expect(xfm!.z1 - xfm!.z0).toBe(658);
    expect(xfm!.z1).toBe(chassis!.z1);
    expect(xfm!.z0 - chassis!.z0).toBe(813 - 658);
    // So XFM and FIOM ports share the rear plane.
    const pos = (id: string) => m.ports.get(key3d(fb.id, id))!.pos;
    expect(pos('xfm0.eth20').z).toBeCloseTo(pos('fm0.eth1').z, 6);
  });

  it('places devices at their rack units on the right rails', () => {
    const p = standardProject();
    const m = computeModel3D(p);
    const dims = rackDims(p.racks[0]!);
    for (const d of p.devices) {
      const b = m.boxes.get(d.id)!;
      expect(b.y0).toBeCloseTo((d.ru - 1) * MM_PER_U);
      expect(b.y1 - b.y0).toBeCloseTo(d.heightRu * MM_PER_U);
      if (d.kind === 'pure') expect(b.z0).toBe(0);
      else expect(b.z1).toBeCloseTo(dims.railDepthMm);
    }
  });

  it('uses the per-connection length override and flags one that is too short', () => {
    const p = cabled();
    const c = p.connections[0]!;
    c.lengthM = 0.5;
    const r = computeModel3D(p).routes.find((x) => x.connId === c.id)!;
    expect(r.override).toBe(true);
    expect(r.lengthM).toBe(0.5);
    expect(r.tooLong).toBe(true);
  });

  it('routes through wider side managers in an 800 mm rack', () => {
    const p = cabled();
    const narrow = computeModel3D(p);
    p.racks[0]!.widthMm = 800;
    const wide = computeModel3D(p);
    expect(wide.racks[0]!.channelX.left).toBeLessThan(narrow.racks[0]!.channelX.left);
    expect(wide.racks[0]!.channelX.right).toBeGreaterThan(narrow.racks[0]!.channelX.right);
  });
});

describe('servers and under-floor runs', () => {
  it('adds a 3 ft service loop to cables of devices that slide out (servers by default)', () => {
    const p = standardProject();
    const sw = p.devices.find((d) => d.name === 'MGMT-SW-A')!;
    const srv = createCatalogDevice('srv-1u-2x25g', 'SRV-01', 20);
    expect(srv.role).toBe('server');
    p.devices.push(srv);
    const lom = srv.ports.find((x) => x.name === 'LOM1')!;
    p.connections = [
      {
        id: 's1',
        a: { deviceId: srv.id, portId: lom.id, optic: null },
        b: { deviceId: sw.id, portId: sw.ports.find((x) => x.cage === 'rj45' && x.id !== 'mgmt0')!.id, optic: null },
        cable: 'cat6a',
        category: 'mgmt',
        auto: false,
      },
    ];
    const m = computeModel3D(p);
    const r = m.routes[0]!;
    expect(r.serviceLoopM).toBeCloseTo(0.9);
    expect(r.neededM).toBeCloseTo(r.routedMm / 1000 + m.slackM + 0.9);
    // Servers sit on the front rails with their ports at the rear.
    expect(m.boxes.get(srv.id)!.z0).toBe(0);
    srv.serviceLoop = false;
    expect(computeModel3D(p).routes[0]!.serviceLoopM).toBe(0);
    sw.serviceLoop = true;
    srv.serviceLoop = true;
    expect(computeModel3D(p).routes[0]!.serviceLoopM).toBeCloseTo(1.8);
  });

  it('runs cables between racks under the raised floor when the project says so', () => {
    const p = standardProject();
    const r2 = { ...newRack('Rack 2'), x: p.racks[0]!.x + 3000, y: p.racks[0]!.y };
    p.racks.push(r2);
    const sw = createCatalogDevice('eth-48x25g-8x100g', 'SPINE', 40, 'data', r2.id);
    p.devices.push(sw);
    const leaf = p.devices.find((d) => d.name === 'DATA-SW-A')!;
    p.connections = [
      {
        id: 'x1',
        a: { deviceId: leaf.id, portId: leaf.ports.at(-1)!.id, optic: null },
        b: { deviceId: sw.id, portId: sw.ports.at(-1)!.id, optic: null },
        cable: 'mpo12-om4',
        category: 'eth',
        auto: false,
      },
    ];
    const over = computeModel3D(p).routes[0]!;
    p.cableRoute = 'underfloor';
    const m = computeModel3D(p);
    const r = m.routes[0]!;
    expect(r.underfloor).toBe(true);
    expect(r.trayIds).toEqual([]);
    expect(Math.min(...r.points.map((q) => q.y))).toBeLessThan(0);
    expect(Math.max(...r.points.map((q) => q.y))).toBeLessThan(Math.max(...over.points.map((q) => q.y)));
    expect(r.routedMm).toBeGreaterThan(3000);
    // With no under-floor tray the cable lies loose, which Issues flags.
    expect(r.outsideTrayMm).toBeGreaterThan(2000);
    expect(validateProject(p).some((i) => /no under-floor cable tray/.test(i.message))).toBe(true);

    // An overhead tray isn't used under the floor; an under-floor tray beneath both racks is.
    const y = p.racks[0]!.y;
    const line = [
      { x: p.racks[0]!.x - 200, y },
      { x: r2.x + 200, y },
    ];
    p.trays.push({ id: 'over', name: 'Over', points: line, heightMm: 2600, widthMm: 300 });
    expect(computeModel3D(p).routes[0]!.trayIds).toEqual([]);
    p.trays.push({ id: 'under', name: 'Under', points: line, heightMm: 300, widthMm: 300, level: 'underfloor' });
    const t = computeModel3D(p).routes[0]!;
    expect(t.trayIds).toEqual(['under']);
    expect(Math.min(...t.points.map((q) => q.y))).toBeCloseTo(-300 + 25);
    expect(t.outsideTrayMm).toBeLessThan(2000);
    const issues = validateProject(p);
    expect(issues.some((i) => /cable tray/.test(i.message))).toBe(false);
    // An under-floor tray never "runs over" a rack.
    expect(issues.some((i) => /Under runs over/.test(i.message))).toBe(false);
    // Back to overhead: the overhead tray carries it.
    delete p.cableRoute;
    expect(computeModel3D(p).routes[0]!.trayIds).toEqual(['over']);
  });

  it('joins trays that meet into one run: a bridge across a short gap, a drop where trays cross at different heights', () => {
    const base = { widthMm: 300, heightMm: 2400 };
    const a = {
      ...base,
      id: 'a',
      name: 'A',
      points: [
        { x: 0, y: 0 },
        { x: 2000, y: 0 },
      ],
    };
    const gap = {
      ...base,
      id: 'b',
      name: 'B',
      points: [
        { x: 2400, y: 0 },
        { x: 4000, y: 0 },
      ],
    };
    const cross = {
      ...base,
      id: 'c',
      name: 'C',
      points: [
        { x: 1000, y: -1000 },
        { x: 1000, y: 1000 },
      ],
    };
    expect(trayJoins([a, gap])).toEqual([expect.objectContaining({ a: { x: 2000, y: 2400, z: 0 }, b: { x: 2400, y: 2400, z: 0 }, crossing: false })]);
    expect(trayJoins([a, cross])).toEqual([]);
    const lower = { ...cross, heightMm: 2100 };
    expect(trayJoins([a, lower])).toEqual([expect.objectContaining({ a: { x: 1000, y: 2400, z: 0 }, b: { x: 1000, y: 2100, z: 0 }, crossing: true })]);
    // Overhead and under-floor trays never join.
    expect(trayJoins([a, { ...gap, level: 'underfloor' as const, heightMm: 300 }])).toEqual([]);
  });
});

describe('cable dressing', () => {
  /** Vertical runs longer than 2U, as [local x, local z] of the run. Rack 1 is unrotated at the floor origin. */
  function verticalRuns(p: Project) {
    const m = computeModel3D(p);
    const rm = m.racks[0]!;
    const cz = cabinetCenterZ(rm.dims);
    const runs: { x: number; z: number; connId: string }[] = [];
    for (const r of m.routes)
      for (let i = 1; i < r.points.length; i++) {
        const a = r.points[i - 1]!;
        const b = r.points[i]!;
        if (a.x === b.x && a.z === b.z && Math.abs(a.y - b.y) > 2 * MM_PER_U)
          runs.push({ x: a.x - rm.rack.x + RACK_19_MM / 2, z: cz - (a.z - rm.rack.y), connId: r.connId });
      }
    return { m, rm, runs };
  }

  it('runs cables up and down beside the rear post, outside the 19-inch opening', () => {
    const p = cabled();
    const { rm, runs } = verticalRuns(p);
    expect(rm.postZ.rear).toBeCloseTo(rm.dims.railDepthMm + 40);
    expect(runs.length).toBeGreaterThanOrEqual(20);
    const mid = (rm.postZ.front + rm.postZ.rear) / 2;
    for (const r of runs) {
      expect(r.x < 0 || r.x > RACK_19_MM).toBe(true);
      // All ports here are on the rear: the runs stay between mid-cabinet and the rear door, starting at the post.
      expect(r.z).toBeGreaterThanOrEqual(mid);
      expect(r.z).toBeLessThanOrEqual(rm.doorZ.rear);
    }
    expect(runs.some((r) => Math.abs(r.z - rm.postZ.rear) < 1e-6)).toBe(true);
  });

  it('jumps short links within a device directly, but dresses links to a device just above through the side', () => {
    const p = standardProject('fb-s200r2-xfm', { dataModel: 'eth-32x100g' });
    // No FC switches: the FlashBlade's XFMs sit right under DATA-SW-B.
    p.devices = p.devices.filter((d) => d.role !== 'fc');
    const sw = p.devices.find((d) => d.name === 'DATA-SW-B')!;
    const fb = p.devices.find((d) => d.kind === 'pure')!;
    fb.ru = sw.ru - fb.heightRu;
    p.connections = autoCable(p).connections;
    const m = computeModel3D(p);
    const route = (c: Connection) => m.routes.find((r) => r.connId === c.id)!;
    const ends = (c: Connection) => [m.ports.get(key3d(c.a.deviceId, c.a.portId))!.pos, m.ports.get(key3d(c.b.deviceId, c.b.portId))!.pos];
    /** How far the route strays sideways beyond its two ports. */
    const sideways = (c: Connection) => {
      const [a, b] = ends(c);
      const xs = route(c).points.map((pt) => pt.x);
      return Math.max(Math.min(a!.x, b!.x) - Math.min(...xs), Math.max(...xs) - Math.max(a!.x, b!.x));
    };
    const isl = p.connections.filter((c) => c.a.portId.endsWith('eth30') || c.a.portId.endsWith('eth31'));
    expect(isl).toHaveLength(2);
    for (const c of isl) expect(sideways(c)).toBeLessThan(1); // out, across, in
    const toSwitchB = p.connections.filter((c) => c.category === 'eth' && c.b.deviceId === sw.id);
    expect(toSwitchB.length).toBeGreaterThan(0);
    for (const c of toSwitchB) {
      const [a, b] = ends(c);
      expect(Math.abs(a!.y - b!.y)).toBeLessThan(3 * MM_PER_U);
      // Out to a side manager beside the rails and back.
      const edge = Math.min(Math.min(a!.x, b!.x), RACK_19_MM - Math.max(a!.x, b!.x));
      expect(sideways(c)).toBeGreaterThanOrEqual(edge);
    }
  });

  it('dresses a switch’s cables through a horizontal cable manager next to it', () => {
    const p = standardProject();
    const a = p.devices.find((d) => d.name === 'DATA-SW-A')!;
    const b = p.devices.find((d) => d.name === 'DATA-SW-B')!;
    // Make room for a 1U manager between the two data switches.
    for (const d of p.devices) if (d.ru <= b.ru) d.ru -= 1;
    const hcm = createCatalogDevice('hcm-1u', 'HCM-1', a.ru - 1);
    p.devices.push(hcm);
    p.connections = autoCable(p).connections;
    const m = computeModel3D(p);
    const rm = m.racks[0]!;
    const box = m.boxes.get(hcm.id)!;
    // The fingers stand out behind the rear rail.
    expect(box.z0).toBeCloseTo(rm.dims.railDepthMm);
    expect(box.z1).toBeCloseTo(rm.dims.railDepthMm + 100);
    const y = rm.dims.baseMm + (box.y0 + box.y1) / 2;
    const zMid = rackToWorld(rm.rack, rm.dims, { x: 0, y: 0, z: (box.z0 + box.z1) / 2 }).z;
    const touching = p.connections.filter((c) => [c.a.deviceId, c.b.deviceId].some((id) => id === a.id || id === b.id));
    expect(touching.length).toBeGreaterThanOrEqual(4);
    for (const c of touching) {
      const r = m.routes.find((x) => x.connId === c.id)!;
      // A horizontal run inside the manager.
      const inside = r.points.some((q, i) => i > 0 && q.y === y && r.points[i - 1]!.y === y && Math.abs(q.z - zMid) < 1e-6 && r.points[i - 1]!.x !== q.x);
      expect(inside, c.id).toBe(true);
    }
    // Cables of other switches do not use it.
    const mgmt = p.devices.find((d) => d.name === 'MGMT-SW-A')!;
    const other = p.connections.filter((c) => c.a.deviceId !== a.id && c.b.deviceId !== a.id && c.b.deviceId !== b.id && c.a.deviceId !== b.id);
    expect(other.some((c) => c.b.deviceId === mgmt.id || c.a.deviceId === mgmt.id)).toBe(true);
    for (const c of other) expect(m.routes.find((x) => x.connId === c.id)!.points.some((q) => q.y === y)).toBe(false);
  });

  it('ignores a cable manager on the other face', () => {
    const p = standardProject();
    const a = p.devices.find((d) => d.name === 'DATA-SW-A')!;
    const b = p.devices.find((d) => d.name === 'DATA-SW-B')!;
    for (const d of p.devices) if (d.ru <= b.ru) d.ru -= 1;
    const hcm = createCatalogDevice('hcm-1u', 'HCM-1', a.ru - 1);
    hcm.portsFace = 'front';
    p.devices.push(hcm);
    p.connections = autoCable(p).connections;
    const m = computeModel3D(p);
    const box = m.boxes.get(hcm.id)!;
    expect(box.z1).toBeCloseTo(0);
    const y = m.racks[0]!.dims.baseMm + (box.y0 + box.y1) / 2;
    for (const r of m.routes) expect(r.points.some((q) => q.y === y)).toBe(false);
  });
});

describe('multiple racks', () => {
  /** Two racks side by side (600 mm apart), a data switch in rack 2 cabled to rack 1's switch. */
  function twoRacks(gapMm = 0): { p: Project; conn: Connection } {
    const p = standardProject();
    const r2 = { ...newRack('Rack 2'), x: p.racks[0]!.x + 600 + gapMm, y: p.racks[0]!.y };
    p.racks.push(r2);
    const sw = createCatalogDevice('eth-48x25g-8x100g', 'SPINE', 40, 'data', r2.id);
    p.devices.push(sw);
    const leaf = p.devices.find((d) => d.name === 'DATA-SW-A')!;
    const conn: Connection = {
      id: 'x1',
      a: { deviceId: leaf.id, portId: leaf.ports.at(-1)!.id, optic: null },
      b: { deviceId: sw.id, portId: sw.ports.at(-1)!.id, optic: null },
      cable: 'mpo12-om4',
      category: 'eth',
      auto: false,
    };
    p.connections = [conn];
    return { p, conn };
  }

  it('maps rack-local points to the floor with rotation', () => {
    const rack = { ...newRack('R'), x: 1000, y: 2000 };
    const dims = rackDims(rack);
    const frontLeft = { x: 0, y: 0, z: 0 };
    expect(rackToWorld(rack, dims, frontLeft).x).toBeCloseTo(1000 - RACK_19_MM / 2);
    // Front rail is toward +z (down the plan) at rotation 0, toward -x at 90 (clockwise), -z at 180.
    expect(rackToWorld(rack, dims, { x: RACK_19_MM / 2, y: 0, z: 0 }).z).toBeGreaterThan(2000);
    expect(rackToWorld({ ...rack, rotation: 90 }, dims, { x: RACK_19_MM / 2, y: 0, z: 0 }).x).toBeLessThan(1000);
    expect(rackToWorld({ ...rack, rotation: 180 }, dims, { x: RACK_19_MM / 2, y: 0, z: 0 }).z).toBeLessThan(2000);
  });

  it('routes a cable between racks over the top when there is no tray, and flags it', () => {
    const { p, conn } = twoRacks();
    const r = computeModel3D(p).routes.find((x) => x.connId === conn.id)!;
    expect(r.crossRack).toBe(true);
    expect(r.trayIds).toEqual([]);
    expect(r.outsideTrayMm).toBeGreaterThan(0);
    expect(Math.max(...r.points.map((q) => q.y))).toBeGreaterThan(rackDims(p.racks[0]!).heightMm);
    // Side by side: a few metres at most.
    expect(r.lengthM).toBeLessThanOrEqual(10);
  });

  it('routes through a tray over the racks', () => {
    const { p, conn } = twoRacks(3000);
    const y = p.racks[0]!.y;
    p.trays.push({
      id: 't1',
      name: 'Tray 1',
      points: [
        { x: 0, y },
        { x: 6000, y },
      ],
      heightMm: 2500,
      widthMm: 300,
    });
    const r = computeModel3D(p).routes.find((x) => x.connId === conn.id)!;
    expect(r.trayIds).toEqual(['t1']);
    expect(r.outsideTrayMm).toBeLessThan(1000);
    expect(r.points.some((q) => Math.abs(q.y - 2525) < 1)).toBe(true);
    expect(r.routedMm).toBeGreaterThan(3600);
  });

  it('keeps many cables between racks inside the cabinets and on the tray', () => {
    const { p } = twoRacks(3000);
    const y = p.racks[0]!.y;
    p.trays.push({
      id: 't1',
      name: 'Tray 1',
      points: [
        { x: 0, y },
        { x: 6000, y },
      ],
      heightMm: 2500,
      widthMm: 300,
    });
    const leaf = p.devices.find((d) => d.name === 'DATA-SW-A')!;
    const sw = p.devices.find((d) => d.name === 'SPINE')!;
    const n = Math.min(leaf.ports.length, sw.ports.length);
    // About 150 cables (ports reused: routing doesn't care), like several arrays cabled to switches in the next rack.
    p.connections = Array.from({ length: 3 * n }, (_, i) => ({
      id: `m${i}`,
      a: { deviceId: leaf.id, portId: leaf.ports[i % n]!.id, optic: null },
      b: { deviceId: sw.id, portId: sw.ports[i % n]!.id, optic: null },
      cable: 'lc-om4',
      category: 'eth' as const,
      auto: false,
    }));
    expect(n).toBeGreaterThan(40);
    const model = computeModel3D(p);
    for (const r of model.routes) {
      expect(r.trayIds).toEqual(['t1']);
      for (const rm of model.racks) {
        const half = rm.dims.depthMm / 2;
        const top = rm.dims.baseMm + rm.dims.heightMm;
        // Inside the cabinet (below the roof, within the rack's width) the cable stays between the doors.
        for (const q of r.points) if (q.y < top && Math.abs(q.x - rm.rack.x) < rm.dims.widthMm / 2) expect(Math.abs(q.z - rm.rack.y)).toBeLessThanOrEqual(half);
      }
    }
  });

  it('finds a path across joined trays and detours instead of cutting corners', () => {
    const { p, conn } = twoRacks(3000);
    const y = p.racks[0]!.y;
    // An L: along y - 2000, then a second tray down over the racks. No tray directly links them.
    p.trays.push({
      id: 'a',
      name: 'A',
      points: [
        { x: 0, y: y - 2000 },
        { x: 6000, y: y - 2000 },
      ],
      heightMm: 2500,
      widthMm: 300,
    });
    p.trays.push({
      id: 'b',
      name: 'B',
      points: [
        { x: 300, y: y - 1900 },
        { x: 300, y },
      ],
      heightMm: 2500,
      widthMm: 300,
    });
    p.trays.push({
      id: 'c',
      name: 'C',
      points: [
        { x: 3900, y: y - 1800 },
        { x: 3900, y },
      ],
      heightMm: 2500,
      widthMm: 300,
    });
    const r = computeModel3D(p).routes.find((x) => x.connId === conn.id)!;
    expect(r.trayIds).toEqual(['b', 'a', 'c']);
    expect(r.routedMm).toBeGreaterThan(3600 + 2 * 1800);
  });

  it('falls back to over the top when the trays are not connected', () => {
    const { p, conn } = twoRacks(3000);
    const y = p.racks[0]!.y;
    p.trays.push({
      id: 'a',
      name: 'A',
      points: [
        { x: 0, y },
        { x: 700, y },
      ],
      heightMm: 2500,
      widthMm: 300,
    });
    p.trays.push({
      id: 'b',
      name: 'B',
      points: [
        { x: 3500, y },
        { x: 4500, y },
      ],
      heightMm: 2500,
      widthMm: 300,
    });
    const r = computeModel3D(p).routes.find((x) => x.connId === conn.id)!;
    expect(r.trayIds).toEqual([]);
  });
});

describe('orderLength', () => {
  it('rounds up to the next standard length and flags runs beyond the longest', () => {
    expect(orderLength('fiber', 2.2)).toEqual({ lengthM: 3, tooLong: false });
    expect(orderLength('copper', 0.4)).toEqual({ lengthM: 0.5, tooLong: false });
    expect(orderLength('dac', 6)).toEqual({ lengthM: 5, tooLong: true });
    expect(orderLength('dac', 4, 3)).toEqual({ lengthM: 3, tooLong: true });
  });
});
