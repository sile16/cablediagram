/**
 * Side walls of the cable trays, drawn as one continuous run: where trays (or the segments of one tray) meet at the
 * same height their floors join, so a wall is kept only along the outside edge of the joined floor. Walls that would
 * stand inside another piece of floor are artefacts of drawing each straight run on its own and are left out, and the
 * outside of each bend gets a curved wall.
 *
 * Pure geometry in plan (x, y = floor plan, mm) plus the tray-bottom height; no three.js.
 */

import { trayBaseY } from '../model/racks';
import type { CableTray, FloorPoint } from '../model/types';
import type { TrayJoin } from './model3d';

/** A straight piece of wall: plan endpoints at the tray bottom height `y`. */
export interface TrayWall {
  a: FloorPoint;
  b: FloorPoint;
  y: number;
}

/** A piece of tray floor at one height: a straight run (a capsule-free rectangle) or a round corner plate. */
type Floor = { kind: 'run'; a: FloorPoint; b: FloorPoint; half: number; y: number } | { kind: 'disc'; c: FloorPoint; r: number; y: number };

/** Walls are built from pieces this long; ones inside other floor are dropped, the rest merged back into runs. */
const STEP_MM = 10;
/** Floors this close in height are joined. */
const SAME_HEIGHT_MM = 1;
/** How far inside another floor a wall piece must be to count as inside (keeps walls along shared edges). */
const INSIDE_MM = 2;

function insideFloor(f: Floor, p: FloorPoint, y: number): boolean {
  if (Math.abs(f.y - y) > SAME_HEIGHT_MM) return false;
  if (f.kind === 'disc') return Math.hypot(p.x - f.c.x, p.y - f.c.y) < f.r - INSIDE_MM;
  const dx = f.b.x - f.a.x;
  const dy = f.b.y - f.a.y;
  const len = Math.hypot(dx, dy);
  if (len < 1e-6) return false;
  const ux = dx / len;
  const uy = dy / len;
  const along = (p.x - f.a.x) * ux + (p.y - f.a.y) * uy;
  const across = -(p.x - f.a.x) * uy + (p.y - f.a.y) * ux;
  return along > INSIDE_MM && along < len - INSIDE_MM && Math.abs(across) < f.half - INSIDE_MM;
}

/** Floor pieces of the trays and of the level (non-sloped) joins between them. */
function floors(trays: CableTray[], joins: TrayJoin[]): Floor[] {
  const out: Floor[] = [];
  for (const t of trays) {
    const y = trayBaseY(t);
    const half = t.widthMm / 2;
    for (let i = 1; i < t.points.length; i++) out.push({ kind: 'run', a: t.points[i - 1]!, b: t.points[i]!, half, y });
    for (const c of t.points.slice(1, -1)) out.push({ kind: 'disc', c, r: half, y });
  }
  for (const j of joins) {
    if (Math.abs(j.a.y - j.b.y) > SAME_HEIGHT_MM) continue;
    const a = { x: j.a.x, y: j.a.z };
    const b = { x: j.b.x, y: j.b.z };
    out.push({ kind: 'run', a, b, half: j.widthMm / 2, y: j.a.y });
    for (const c of [a, b]) out.push({ kind: 'disc', c, r: j.widthMm / 2, y: j.a.y });
  }
  return out;
}

/** Keep the parts of a polyline that aren't inside any other floor, one straight wall per kept stretch of each edge. */
function keepOutside(points: FloorPoint[], y: number, others: Floor[], out: TrayWall[]): void {
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / STEP_MM));
    const at = (k: number) => ({ x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n });
    let from: number | undefined;
    for (let k = 0; k <= n; k++) {
      const inside = k < n && others.some((f) => insideFloor(f, at(k + 0.5), y));
      if (k < n && !inside) {
        from ??= k;
        continue;
      }
      if (from !== undefined && k > from) out.push({ a: at(from), b: at(k), y });
      from = undefined;
    }
  }
}

/** Wall pieces for all trays at one level, as continuous runs along the outside of their joined floors. */
export function trayWalls(trays: CableTray[], joins: TrayJoin[]): TrayWall[] {
  const all = floors(trays, joins);
  const out: TrayWall[] = [];
  all.forEach((f, i) => {
    const others = all.filter((_, j) => j !== i);
    if (f.kind === 'run') {
      const dx = f.b.x - f.a.x;
      const dy = f.b.y - f.a.y;
      const len = Math.hypot(dx, dy);
      if (len < 1) return;
      const nx = (-dy / len) * f.half;
      const ny = (dx / len) * f.half;
      for (const s of [1, -1])
        keepOutside(
          [
            { x: f.a.x + s * nx, y: f.a.y + s * ny },
            { x: f.b.x + s * nx, y: f.b.y + s * ny },
          ],
          f.y,
          others,
          out,
        );
    } else {
      const SEGMENTS = 32;
      const ring = Array.from({ length: SEGMENTS + 1 }, (_, k) => {
        const t = (k / SEGMENTS) * Math.PI * 2;
        return { x: f.c.x + Math.cos(t) * f.r, y: f.c.y + Math.sin(t) * f.r };
      });
      keepOutside(ring, f.y, others, out);
    }
  });
  return out;
}
