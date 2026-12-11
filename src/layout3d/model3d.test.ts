import { describe, expect, it } from 'vitest';
import { autoCable } from '../cabling/autocable';
import { orderLength } from '../cabling/lengths';
import { MM_PER_U, RACK_19_MM, rackDims } from '../model/physical';
import { standardProject } from '../test/helpers';
import { createCatalogDevice } from '../model/factory';
import { newRack } from '../model/racks';
import { computeModel3D, key3d, pathLength, rackToWorld } from './model3d';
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
