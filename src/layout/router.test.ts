import { describe, expect, it } from 'vitest';
import { autoCable } from '../cabling/autocable';
import { standardProject } from '../test/helpers';
import { computeScene } from './router';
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

  it('keeps devices at true rack order, flush by default', () => {
    const p = cabled();
    const scene = computeScene(p);
    const ys = [...p.devices].sort((a, b) => b.ru - a.ru).map((d) => scene.geometry.boxes.get(d.id)!.y);
    expect([...ys].sort((a, b) => a - b)).toEqual(ys);
    expect(Math.max(...scene.geometry.gaps.map((g) => g.y1 - g.y0))).toBe(0);
    // Adjacent slots touch: each slot starts where the previous one ends.
    const slots = scene.geometry.slots;
    for (let i = 1; i < slots.length; i++) expect(slots[i]!.y).toBe(slots[i - 1]!.y + slots[i - 1]!.h);
  });

  it('grows cable channels for lanes when cable space is turned on', () => {
    const p = cabled();
    p.view.cableChannels = true;
    const scene = computeScene(p);
    expect(Math.max(...scene.geometry.gaps.map((g) => g.y1 - g.y0))).toBeGreaterThan(70);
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
    for (const s of ['orthogonal', 'rounded', 'curvy', 'straight'] as RoutingStyle[]) {
      p.view.routing = s;
      const r = computeScene(p).routes;
      expect(r.every((x) => !x.d.includes('NaN'))).toBe(true);
    }
  });

  it('collapses long empty runs into breaks', () => {
    const p = cabled();
    const scene = computeScene(p);
    expect(scene.geometry.slots.some((s) => s.kind === 'break')).toBe(true);
    p.view.collapseEmpty = false;
    expect(computeScene(p).geometry.slots.some((s) => s.kind === 'break')).toBe(false);
  });
});
