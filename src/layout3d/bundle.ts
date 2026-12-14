/**
 * Bundling for drawing: cables whose routes share a line (all of them down a tray, a row of ports running to the same
 * side manager, out of the same roof exit) are spread side by side across it in a hexagonal pack, so they read as a
 * bundle of separate cables instead of one tube drawn many times. Horizontal bundles rest on the shared line (it is
 * the tray floor or the channel the cables lie in); vertical bundles are centred on it. Where a cable moves from one
 * bundle to the next it takes a short jog at the corner.
 *
 * For display only: lengths come from the unbundled routes (the offsets are a few millimetres). Pure geometry, no
 * three.js.
 */

import type { Vec3 } from './model3d';

export interface BundleInput {
  id: string;
  points: Vec3[];
  /** Cable radius, mm. */
  radius: number;
}

/** Gap between neighbouring cables in a bundle, mm. */
const GAP_MM = 0.4;
/** Segments shorter than this aren't bundled. */
const MIN_SEG_MM = 1;

const add = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });
const sub = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const mul = (a: Vec3, k: number): Vec3 => ({ x: a.x * k, y: a.y * k, z: a.z * k });
const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z;
const cross = (a: Vec3, b: Vec3): Vec3 => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x });
const norm = (a: Vec3) => Math.hypot(a.x, a.y, a.z);
const ZERO: Vec3 = { x: 0, y: 0, z: 0 };

/** Unit direction with a canonical sign, so a line has one direction whichever way a cable runs along it. */
function canonicalDir(a: Vec3, b: Vec3): Vec3 {
  const d = sub(b, a);
  const n = norm(d);
  let u = mul(d, 1 / n);
  const first = [u.x, u.y, u.z].find((c) => Math.abs(c) > 1e-9) ?? 1;
  if (first < 0) u = mul(u, -1);
  return u;
}

interface SegRef {
  route: number;
  seg: number;
  t0: number;
  t1: number;
}

/** Offset of slot k of n across a bundle on a line along d. */
function slotOffset(k: number, n: number, pitch: number, d: Vec3): Vec3 {
  const vertical = Math.abs(d.y) > 0.9;
  // Two axes across the line: for a vertical run x and z; otherwise sideways (horizontal) and up.
  const across: Vec3 = vertical ? { x: 1, y: 0, z: 0 } : mul(cross(d, { x: 0, y: 1, z: 0 }), 1 / norm(cross(d, { x: 0, y: 1, z: 0 })));
  const second: Vec3 = vertical ? { x: 0, y: 0, z: 1 } : { x: 0, y: 1, z: 0 };
  const cols = Math.max(1, Math.ceil(Math.sqrt(n)));
  const rows = Math.ceil(n / cols);
  const row = Math.floor(k / cols);
  const col = k % cols;
  const a = (col - (cols - 1) / 2 + (row % 2 ? 0.5 : 0)) * pitch;
  const rowPitch = pitch * 0.866;
  // Horizontal bundles rest on the line; vertical ones are centred on it.
  const b = vertical ? (row - (rows - 1) / 2) * rowPitch : row * rowPitch;
  return add(mul(across, a), mul(second, b));
}

/** Closest points of the lines p + o1 + t·d1 and p + o2 + s·d2 (the corner between two offset segments). */
function corner(p: Vec3, o1: Vec3, d1: Vec3, o2: Vec3, d2: Vec3): [Vec3, Vec3] {
  const w = sub(o1, o2);
  const b = dot(d1, d2);
  const den = 1 - b * b;
  if (den < 1e-9) return [add(p, o1), add(p, o2)];
  const dd = dot(d1, w);
  const e = dot(d2, w);
  const t = (b * e - dd) / den;
  const s = (e - b * dd) / den;
  // Nearly parallel segments can put the closest points far away: jog straight across instead.
  const limit = 4 * (norm(o1) + norm(o2)) + 1;
  if (Math.abs(t) > limit || Math.abs(s) > limit) return [add(p, o1), add(p, o2)];
  return [add(add(p, o1), mul(d1, t)), add(add(p, o2), mul(d2, s))];
}

/** Bundled points for each route, by id. Routes that share no line come back unchanged. */
export function bundleRoutes(routes: BundleInput[]): Map<string, Vec3[]> {
  const lines = new Map<string, { d: Vec3; segs: SegRef[] }>();
  routes.forEach((r, ri) => {
    for (let i = 1; i < r.points.length; i++) {
      const a = r.points[i - 1]!;
      const b = r.points[i]!;
      if (norm(sub(b, a)) < MIN_SEG_MM) continue;
      const d = canonicalDir(a, b);
      // The line: its direction and the point where it crosses the plane through the origin perpendicular to it.
      const foot = sub(a, mul(d, dot(a, d)));
      const key = [d.x, d.y, d.z].map((c) => c.toFixed(3)).join(',') + '|' + [foot.x, foot.y, foot.z].map((c) => c.toFixed(1)).join(',');
      const ta = dot(a, d);
      const tb = dot(b, d);
      const line = lines.get(key) ?? { d, segs: [] };
      line.segs.push({ route: ri, seg: i - 1, t0: Math.min(ta, tb), t1: Math.max(ta, tb) });
      lines.set(key, line);
    }
  });

  // Offset of each segment of each route (route index → segment index → offset).
  const offsets = routes.map((r) => new Array<Vec3>(Math.max(0, r.points.length - 1)).fill(ZERO));
  for (const { d, segs } of lines.values()) {
    segs.sort((x, y) => x.t0 - y.t0);
    // Clusters of overlapping segments along the line.
    let cluster: SegRef[] = [];
    let end = -Infinity;
    const flush = () => {
      const members = [...new Set(cluster.map((s) => s.route))].sort((x, y) => x - y);
      if (members.length > 1) {
        const pitch = 2 * Math.max(...members.map((m) => routes[m]!.radius)) + GAP_MM;
        const slot = new Map(members.map((m, k) => [m, slotOffset(k, members.length, pitch, d)]));
        for (const s of cluster) offsets[s.route]![s.seg] = slot.get(s.route)!;
      }
      cluster = [];
    };
    for (const s of segs) {
      if (cluster.length && s.t0 >= end - MIN_SEG_MM) {
        flush();
        end = -Infinity;
      }
      cluster.push(s);
      end = Math.max(end, s.t1);
    }
    flush();
  }

  const out = new Map<string, Vec3[]>();
  routes.forEach((r, ri) => {
    const off = offsets[ri]!;
    if (off.every((o) => o === ZERO) || r.points.length < 2) {
      out.set(r.id, r.points);
      return;
    }
    const pts: Vec3[] = [];
    const push = (p: Vec3) => {
      const last = pts[pts.length - 1];
      if (!last || norm(sub(p, last)) > 0.01) pts.push(p);
    };
    const dirOf = (i: number) => {
      const a = r.points[i]!;
      const b = r.points[i + 1]!;
      return norm(sub(b, a)) < 1e-9 ? undefined : mul(sub(b, a), 1 / norm(sub(b, a)));
    };
    // The ends stay on their ports.
    push(r.points[0]!);
    push(add(r.points[0]!, off[0]!));
    for (let i = 1; i < r.points.length - 1; i++) {
      const d1 = dirOf(i - 1);
      const d2 = dirOf(i);
      if (!d1 || !d2) {
        push(add(r.points[i]!, off[i]!));
        continue;
      }
      const [a, b] = corner(r.points[i]!, off[i - 1]!, d1, off[i]!, d2);
      push(a);
      push(b);
    }
    const last = r.points[r.points.length - 1]!;
    push(add(last, off[off.length - 1]!));
    push(last);
    out.set(r.id, pts);
  });
  return out;
}
