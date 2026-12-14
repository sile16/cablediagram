import { describe, expect, it } from 'vitest';
import { autoCable } from '../cabling/autocable';
import { standardProject } from '../test/helpers';
import { bundleRoutes } from './bundle';
import { computeModel3D, type Vec3 } from './model3d';

const v = (x: number, y: number, z: number): Vec3 => ({ x, y, z });

/** Shortest distance between two segments, sampled. */
function segDistance(a0: Vec3, a1: Vec3, b0: Vec3, b1: Vec3): number {
  let best = Infinity;
  for (let i = 0; i <= 40; i++) {
    const t = i / 40;
    const p = { x: a0.x + (a1.x - a0.x) * t, y: a0.y + (a1.y - a0.y) * t, z: a0.z + (a1.z - a0.z) * t };
    for (let j = 0; j <= 40; j++) {
      const s = j / 40;
      const q = { x: b0.x + (b1.x - b0.x) * s, y: b0.y + (b1.y - b0.y) * s, z: b0.z + (b1.z - b0.z) * s };
      best = Math.min(best, Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z));
    }
  }
  return best;
}

describe('bundleRoutes', () => {
  it('spreads cables down a shared run side by side, resting on it, and keeps their ends on their ports', () => {
    // Three cables up to a tray at y = 2000, along it in x, and down again.
    const routes = [0, 1, 2].map((k) => ({
      id: `c${k}`,
      radius: 2,
      points: [v(k * 100, 0, 0), v(k * 100, 2000, 0), v(5000 + k * 100, 2000, 0), v(5000 + k * 100, 0, 0)],
    }));
    const out = bundleRoutes(routes);
    const trayRuns = routes.map((r) => {
      const pts = out.get(r.id)!;
      expect(pts[0]).toEqual(r.points[0]);
      expect(pts[pts.length - 1]).toEqual(r.points[r.points.length - 1]);
      // The run along the tray: the longest segment in x.
      let best: [Vec3, Vec3] = [pts[0]!, pts[1]!];
      for (let i = 1; i < pts.length; i++) if (Math.abs(pts[i]!.x - pts[i - 1]!.x) > Math.abs(best[1].x - best[0].x)) best = [pts[i - 1]!, pts[i]!];
      return best;
    });
    for (const [a, b] of trayRuns) {
      expect(a.y).toBeCloseTo(b.y, 6);
      expect(a.z).toBeCloseTo(b.z, 6);
      expect(a.y).toBeGreaterThanOrEqual(2000 - 1e-6); // resting on the tray line, never below it
    }
    for (let i = 0; i < 3; i++)
      for (let j = i + 1; j < 3; j++) {
        const [a0, a1] = trayRuns[i]!;
        const [b0, b1] = trayRuns[j]!;
        expect(segDistance(a0, a1, b0, b1)).toBeGreaterThanOrEqual(4 - 1e-6); // two radii apart
      }
  });

  it('leaves a cable that shares no line unchanged', () => {
    const r = { id: 'a', radius: 2, points: [v(0, 0, 0), v(0, 100, 0), v(50, 100, 0)] };
    expect(bundleRoutes([r]).get('a')).toBe(r.points);
  });

  it('leaves no two cables of a cabled FlashBlade rack running along the same line', () => {
    const p = standardProject('fb-s200r2-xfm', { dataModel: 'eth-32x100g' });
    p.connections = autoCable(p).connections;
    const m = computeModel3D(p);
    const out = bundleRoutes(m.routes.map((r) => ({ id: r.connId, points: r.points, radius: 2 })));
    const before = collinearOverlaps(new Map(m.routes.map((r) => [r.connId, r.points])));
    expect(before).toBeGreaterThan(0);
    expect(collinearOverlaps(out)).toBe(0);
  });
});

/** Pairs of segments of different cables that lie on the same line and overlap along it by more than 1 mm. */
function collinearOverlaps(routes: Map<string, Vec3[]>): number {
  const segs: { id: string; a: Vec3; b: Vec3 }[] = [];
  for (const [id, pts] of routes) for (let i = 1; i < pts.length; i++) segs.push({ id, a: pts[i - 1]!, b: pts[i]! });
  let n = 0;
  for (let i = 0; i < segs.length; i++)
    for (let j = i + 1; j < segs.length; j++) {
      const s = segs[i]!;
      const t = segs[j]!;
      if (s.id === t.id) continue;
      for (const ax of ['x', 'y', 'z'] as const) {
        const others = (['x', 'y', 'z'] as const).filter((k) => k !== ax);
        const along = (p: Vec3) => p[ax];
        const onAxis = (q: { a: Vec3; b: Vec3 }) => others.every((k) => Math.abs(q.a[k] - q.b[k]) < 1e-6);
        if (!onAxis(s) || !onAxis(t) || others.some((k) => Math.abs(s.a[k] - t.a[k]) > 0.05)) continue;
        const lo = Math.max(Math.min(along(s.a), along(s.b)), Math.min(along(t.a), along(t.b)));
        const hi = Math.min(Math.max(along(s.a), along(s.b)), Math.max(along(t.a), along(t.b)));
        if (hi - lo > 1) n++;
      }
    }
  return n;
}
