import { describe, expect, it } from 'vitest';
import { autoCable } from '../cabling/autocable';
import { standardProject } from '../test/helpers';
import { computeScene } from './router';
import { createCatalogDevice } from '../model/factory';
import { newRack } from '../model/racks';
import type { Project, RoutingStyle } from '../model/types';

function cabled(): Project {
  const p = standardProject();
  p.connections = autoCable(p).connections;
  return p;
}

/** Horizontal / vertical segments of all routes. */
function segments(scene: ReturnType<typeof computeScene>) {
  const segs: { id: string; x1: number; y1: number; x2: number; y2: number }[] = [];
  for (const r of scene.routes) {
    for (let i = 1; i < r.points.length; i++) {
      const a = r.points[i - 1]!;
      const b = r.points[i]!;
      segs.push({ id: r.connId, x1: a.x, y1: a.y, x2: b.x, y2: b.y });
    }
  }
  return segs;
}

describe('computeScene', () => {
  it('routes every connection on the rear face', () => {
    const p = cabled();
    const scene = computeScene(p);
    expect(scene.routes).toHaveLength(p.connections.length);
    for (const r of scene.routes) expect(r.d).toMatch(/^M/);
  });

  it('never overlaps collinear channel or gutter segments of different cables', () => {
    const p = cabled();
    const segs = segments(computeScene(p)).filter((s) => s.x1 !== s.x2 || s.y1 !== s.y2);
    const horizontals = segs.filter((s) => s.y1 === s.y2 && s.x1 !== s.x2);
    for (let i = 0; i < horizontals.length; i++) {
      for (let j = i + 1; j < horizontals.length; j++) {
        const a = horizontals[i]!;
        const b = horizontals[j]!;
        if (a.id === b.id || Math.abs(a.y1 - b.y1) > 0.5) continue;
        const [a1, a2] = [Math.min(a.x1, a.x2), Math.max(a.x1, a.x2)];
        const [b1, b2] = [Math.min(b.x1, b.x2), Math.max(b.x1, b.x2)];
        expect(a1 < b2 - 1 && b1 < a2 - 1, `${a.id} overlaps ${b.id} at y=${a.y1}`).toBe(false);
      }
    }
  });

  it('runs FlashBlade FIOM -> XFM jumpers sideways to the gutter, and keeps the short ISLs direct', () => {
    for (const fx of ['fb-s200r2-xfm', 'fb-s200r2-xfm-2ch'] as const) {
      const p = standardProject(fx, { dataModel: 'eth-32x100g' });
      p.connections = autoCable(p).connections;
      const scene = computeScene(p);
      const fb = p.devices.find((d) => d.kind === 'pure')!;
      const box = scene.boxes.get(fb.id)!;
      for (const c of p.connections.filter((x) => x.category === 'uplink')) {
        const r = scene.routes.find((x) => x.connId === c.id)!;
        const ys = r.points.map((pt) => pt.y);
        const xs = r.points.map((pt) => pt.x);
        if (/eth3[01]$/.test(c.a.portId)) {
          expect(Math.min(...xs)).toBeGreaterThan(box.x); // ISL: a direct hop
          continue;
        }
        // FIOM -> XFM: out to the gutter, never over the top or bottom of the FlashBlade and back.
        expect(Math.min(...xs)).toBeLessThan(box.x);
        expect(Math.min(...ys), `${fx} ${c.a.portId}`).toBeGreaterThanOrEqual(Math.min(r.a.y, r.b.y) - 60);
        expect(Math.max(...ys), `${fx} ${c.a.portId}`).toBeLessThanOrEqual(Math.max(r.a.y, r.b.y) + 60);
      }
    }
  });

  it('keeps devices at true rack order, flush by default', () => {
    const p = cabled();
    const scene = computeScene(p);
    const ys = [...p.devices].sort((a, b) => b.ru - a.ru).map((d) => scene.racks[0]!.geometry.boxes.get(d.id)!.y);
    expect([...ys].sort((a, b) => a - b)).toEqual(ys);
    expect(Math.max(...scene.racks[0]!.geometry.gaps.map((g) => g.y1 - g.y0))).toBe(0);
    // Adjacent slots touch: each slot starts where the previous one ends.
    const slots = scene.racks[0]!.geometry.slots;
    for (let i = 1; i < slots.length; i++) expect(slots[i]!.y).toBe(slots[i - 1]!.y + slots[i - 1]!.h);
  });

  it('grows cable channels for lanes when cable space is turned on', () => {
    const p = cabled();
    p.view.cableChannels = true;
    const scene = computeScene(p);
    expect(Math.max(...scene.racks[0]!.geometry.gaps.map((g) => g.y1 - g.y0))).toBeGreaterThan(70);
  });

  it('shows pass-through stubs on the front face for front-facing panels', () => {
    const p = cabled();
    p.view.face = 'front';
    expect(computeScene(p).routes).toHaveLength(0);
    // Turn the management switches around: their links to the rear now pass through.
    for (const d of p.devices.filter((x) => x.role === 'mgmt')) d.portsFace = 'front';
    const routes = computeScene(p).routes;
    expect(routes.length).toBeGreaterThan(0);
    expect(routes.every((r) => r.hiddenEnd !== undefined)).toBe(true);
  });

  it('honours hidden categories and every routing style', () => {
    const p = cabled();
    p.view.hiddenCategories = ['fc'];
    const fcCount = p.connections.filter((c) => c.category === 'fc').length;
    expect(computeScene(p).routes).toHaveLength(p.connections.length - fcCount);
    for (const s of ['rounded', 'curvy'] as RoutingStyle[]) {
      p.view.routing = s;
      const r = computeScene(p).routes;
      expect(r.every((x) => !x.d.includes('NaN'))).toBe(true);
    }
  });

  it('collapses long empty runs into breaks', () => {
    const p = cabled();
    const scene = computeScene(p);
    expect(scene.racks[0]!.geometry.slots.some((s) => s.kind === 'break')).toBe(true);
    p.view.collapseEmpty = false;
    expect(computeScene(p).racks[0]!.geometry.slots.some((s) => s.kind === 'break')).toBe(false);
  });
});

describe('multiple racks', () => {
  function twoRacks(): Project {
    const p = cabled();
    const r2 = { ...newRack('Rack 2'), x: 900 };
    p.racks.push(r2);
    const sp = createCatalogDevice('eth-32x100g', 'SPINE-1', 40, 'data', r2.id);
    p.devices.push(sp);
    const leaf = p.devices.find((d) => d.name === 'DATA-SW-A')!;
    p.connections.push({
      id: 'x1',
      a: { deviceId: leaf.id, portId: leaf.ports.at(-1)!.id, optic: null },
      b: { deviceId: sp.id, portId: sp.ports[0]!.id, optic: null },
      cable: 'mpo12-om4',
      category: 'eth',
      auto: false,
    });
    return p;
  }

  it('lays racks out left to right without overlapping', () => {
    const p = twoRacks();
    p.view.face = 'front';
    const scene = computeScene(p);
    expect(scene.racks.map((r) => r.rack.name)).toEqual(['Rack 1', 'Rack 2']);
    const [a, b] = scene.racks;
    expect(a!.x1).toBeLessThan(b!.x0);
    expect(b!.geometry.rackLeft).toBeGreaterThan(a!.geometry.rackRight);
    expect(scene.rackOfDevice.get(scene.racks[1]!.geometry.boxes.keys().next().value!)!.rack.name).toBe('Rack 2');
  });

  it('mirrors the rack order in the rear view', () => {
    const p = twoRacks();
    p.view.face = 'front';
    expect(computeScene(p).racks.map((r) => r.rack.name)).toEqual(['Rack 1', 'Rack 2']);
    p.view.face = 'rear';
    expect(computeScene(p).racks.map((r) => r.rack.name)).toEqual(['Rack 2', 'Rack 1']);
  });

  it('routes a cable between racks over the top, from port to port', () => {
    const p = twoRacks();
    p.view.face = 'rear';
    const scene = computeScene(p);
    const r = scene.routes.find((x) => x.connId === 'x1')!;
    expect(r.hiddenEnd).toBeUndefined();
    const c = p.connections.find((x) => x.id === 'x1')!;
    const pa = scene.ports.get(`${c.a.deviceId}::${c.a.portId}`)!;
    const pb = scene.ports.get(`${c.b.deviceId}::${c.b.portId}`)!;
    expect(r.points[0]).toEqual({ x: pa.x, y: pa.y });
    expect(r.points.at(-1)).toEqual({ x: pb.x, y: pb.y });
    expect(Math.min(...r.points.map((q) => q.y))).toBeLessThan(0);
    expect(scene.bounds.y).toBeLessThan(Math.min(...r.points.map((q) => q.y)));
  });

  it('ends a cable whose far end is on the other face at the top of the far rack', () => {
    const p = twoRacks();
    p.devices.find((d) => d.name === 'SPINE-1')!.portsFace = 'front';
    const scene = computeScene(p);
    const r = scene.routes.find((x) => x.connId === 'x1')!;
    expect(r.hiddenEnd).toBe('b');
    const far = scene.racks.find((x) => x.rack.name === 'Rack 2')!;
    expect(r.b.y).toBe(far.geometry.top);
  });
});
