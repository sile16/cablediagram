import { describe, expect, it } from 'vitest';
import type { CableTray, FloorPoint } from '../model/types';
import { trayJoins } from './model3d';
import { trayWalls, type TrayWall } from './trayWalls';

const tray = (id: string, points: FloorPoint[], heightMm = 2400): CableTray => ({ id, name: id, points, heightMm, widthMm: 300 });
const mid = (w: TrayWall) => ({ x: (w.a.x + w.b.x) / 2, y: (w.a.y + w.b.y) / 2 });
const len = (ws: TrayWall[]) => ws.reduce((s, w) => s + Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y), 0);
/** Strictly inside the open rectangle [x0, x1] × [y0, y1] (by more than 5 mm). */
const within = (p: FloorPoint, x0: number, x1: number, y0: number, y1: number) => p.x > x0 + 5 && p.x < x1 - 5 && p.y > y0 + 5 && p.y < y1 - 5;

describe('trayWalls', () => {
  it('runs a straight tray’s two walls its full length', () => {
    const walls = trayWalls(
      [
        tray('t', [
          { x: 0, y: 0 },
          { x: 2000, y: 0 },
        ]),
      ],
      [],
    );
    expect(walls).toHaveLength(2);
    expect(len(walls)).toBeCloseTo(4000, 0);
  });

  it('leaves no wall across the floor at an L bend, and curves the outside of the bend', () => {
    const t = tray('t', [
      { x: 0, y: 0 },
      { x: 2000, y: 0 },
      { x: 2000, y: 2000 },
    ]);
    const walls = trayWalls([t], trayJoins([t]));
    for (const w of walls) {
      const m = mid(w);
      // Not inside either straight run's floor.
      expect(within(m, 0, 2000, -150, 150) || within(m, 1850, 2150, 0, 2000), JSON.stringify(w)).toBe(false);
    }
    // Some wall pieces around the outside of the corner plate.
    expect(walls.some((w) => Math.hypot(mid(w).x - 2000, mid(w).y) > 140 && mid(w).x > 2000 && mid(w).y < 0)).toBe(true);
  });

  it('opens the wall where a second tray tees into the first at the same height', () => {
    const main = tray('main', [
      { x: 0, y: 0 },
      { x: 4000, y: 0 },
    ]);
    const branch = tray('branch', [
      { x: 2000, y: 0 },
      { x: 2000, y: 2000 },
    ]);
    const walls = trayWalls([main, branch], trayJoins([main, branch]));
    // No wall of the main tray across the mouth of the branch (y = +150 between x = 1850 and 2150) ...
    expect(walls.some((w) => Math.abs(mid(w).y - 150) < 1 && mid(w).x > 1860 && mid(w).x < 2140)).toBe(false);
    // ... and no branch wall standing on the main tray's floor.
    for (const w of walls) expect(within(mid(w), 0, 4000, -150, 150), JSON.stringify(w)).toBe(false);
  });

  it('keeps both walls where trays at different heights cross', () => {
    const low = tray(
      'low',
      [
        { x: 0, y: 0 },
        { x: 4000, y: 0 },
      ],
      2200,
    );
    const high = tray(
      'high',
      [
        { x: 2000, y: -2000 },
        { x: 2000, y: 2000 },
      ],
      2600,
    );
    expect(len(trayWalls([low, high], []))).toBeCloseTo(2 * 4000 + 2 * 4000, 0);
  });
});
