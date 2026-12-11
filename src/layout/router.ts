/**
 * Cable router.
 *
 * Orthogonal routes model real rack cabling: a cable leaves its port vertically
 * into the cable channel (gap) above or below its device, runs horizontally to a
 * vertical cable manager (gutter) at the left or right of the rack, travels
 * vertically, and enters the other device's channel. Links between two devices
 * that share a channel stay inside that channel.
 *
 * Lanes are assigned so parallel cables never overlap:
 *  - gutter lanes: interval colouring by vertical span, shortest spans innermost;
 *  - channel lanes: segments whose stub rises from the device below fill the
 *    channel bottom-up, sorted by horizontal run length (short runs nearest the
 *    device, which avoids crossings among same-direction segments); segments from
 *    the device above fill top-down; links spanning both devices use the middle.
 */

import type { Connection, Device, PortDef, Project, RoutingStyle } from '../model/types';
import { GAP_PAD, GUTTER_PAD, LANE_SPACING, RAIL_WIDTH, computeGeometry, type RackGeometry } from './geometry';

export interface Pt {
  x: number;
  y: number;
}

export interface Route {
  connId: string;
  points: Pt[];
  d: string;
  /** World positions of end A and B (B is the gutter terminal for pass-through routes). */
  a: Pt;
  b: Pt;
  /** Which end is on the other rack face, if any. */
  hiddenEnd?: 'a' | 'b';
  labelAt: Pt;
}

export interface Scene {
  geometry: RackGeometry;
  routes: Route[];
  /** Ports visible on the current face, keyed "deviceId::portId", with world position. */
  ports: Map<string, { device: Device; port: PortDef; x: number; y: number }>;
  bounds: { x: number; y: number; w: number; h: number };
}

type Side = 'left' | 'right';

interface EndInfo {
  pt: Pt;
  gap: number;
  /** Stub comes from the device below the gap ('below') or above it ('above'). */
  from: 'above' | 'below';
}

interface Seg {
  connId: string;
  gap: number;
  x1: number;
  x2: number;
  group: 'above' | 'below' | 'mid';
  key: number;
  lane: number;
}

interface Plan {
  conn: Connection;
  a: EndInfo;
  b?: EndInfo;
  hiddenEnd?: 'a' | 'b';
  kind: 'channel' | 'gutter' | 'stub';
  side: Side;
  segs: Seg[];
  gutterLane: number;
}

/**
 * Where a port's cable leaves its device. 1U devices use the nearer edge. Taller
 * devices exit toward the other end of the cable (when known), so a cable to a
 * switch above never loops out underneath the array first.
 */
function endInfo(geo: RackGeometry, device: Device, port: PortDef, towardY?: number): EndInfo | undefined {
  const box = geo.boxes.get(device.id);
  if (!box) return undefined;
  const y = box.y + port.y;
  const up = device.heightRu >= 2 && towardY !== undefined && Math.abs(towardY - y) > box.h / 2 ? towardY < y : port.y < box.h / 2;
  return {
    pt: { x: box.x + port.x, y: box.y + port.y },
    gap: up ? box.slot : box.slot + 1,
    from: up ? 'below' : 'above',
  };
}

function portY(geo: RackGeometry, device: Device, port: PortDef): number | undefined {
  const box = geo.boxes.get(device.id);
  return box ? box.y + port.y : undefined;
}

/** Assign the lowest lane where the interval does not overlap existing ones on that lane. */
function colour<T extends { lo: number; hi: number }>(items: T[], set: (t: T, lane: number) => void): number {
  const lanes: { lo: number; hi: number }[][] = [];
  const margin = 6;
  for (const it of items) {
    let lane = 0;
    for (; lane < lanes.length; lane++) {
      if (!lanes[lane]!.some((o) => it.lo < o.hi + margin && it.hi > o.lo - margin)) break;
    }
    (lanes[lane] ??= []).push(it);
    set(it, lane);
  }
  return lanes.length;
}

export function visibleOnFace(d: Device, face: Project['view']['face']): boolean {
  return d.portsFace === face;
}

function planRoutes(
  project: Project,
  geo: RackGeometry,
): { plans: Plan[]; gapLanes: number[]; gapGroups: Map<number, { above: number; mid: number; below: number }> } {
  const face = project.view.face;
  const hidden = new Set(project.view.hiddenCategories);
  const devById = new Map(project.devices.map((d) => [d.id, d]));
  const center = (geo.rackLeft + geo.rackRight) / 2;
  const plans: Plan[] = [];

  for (const conn of project.connections) {
    if (hidden.has(conn.category)) continue;
    const da = devById.get(conn.a.deviceId);
    const db = devById.get(conn.b.deviceId);
    const pa = da?.ports.find((p) => p.id === conn.a.portId);
    const pb = db?.ports.find((p) => p.id === conn.b.portId);
    if (!da || !db || !pa || !pb) continue;
    const va = visibleOnFace(da, face);
    const vb = visibleOnFace(db, face);
    if (!va && !vb) continue;

    if (va && vb) {
      const ya = portY(geo, da, pa);
      const yb = portY(geo, db, pb);
      const a = endInfo(geo, da, pa, yb);
      const b = endInfo(geo, db, pb, ya);
      if (!a || !b) continue;
      const side: Side = (a.pt.x + b.pt.x) / 2 < center ? 'left' : 'right';
      plans.push({ conn, a, b, kind: a.gap === b.gap ? 'channel' : 'gutter', side, segs: [], gutterLane: 0 });
    } else {
      // Pass-through: draw the visible end out to the gutter with a terminal marker.
      const [dv, pv, hiddenEnd] = va ? [da, pa, 'b' as const] : [db, pb, 'a' as const];
      const e = endInfo(geo, dv, pv);
      if (!e) continue;
      const side: Side = e.pt.x < center ? 'left' : 'right';
      plans.push({ conn, a: e, hiddenEnd, kind: 'stub', side, segs: [], gutterLane: 0 });
    }
  }

  // --- channel segments
  const gutterX = (side: Side) => (side === 'left' ? geo.rackLeft - RAIL_WIDTH : geo.rackRight + RAIL_WIDTH);
  for (const p of plans) {
    if (p.kind === 'channel') {
      const b = p.b!;
      const x1 = Math.min(p.a.pt.x, b.pt.x);
      const x2 = Math.max(p.a.pt.x, b.pt.x);
      const group = p.a.from === b.from ? p.a.from : 'mid';
      p.segs.push({ connId: p.conn.id, gap: p.a.gap, x1, x2, group, key: x2 - x1, lane: 0 });
    } else {
      const ends = p.kind === 'gutter' ? [p.a, p.b!] : [p.a];
      for (const e of ends) {
        const gx = gutterX(p.side);
        const x1 = Math.min(e.pt.x, gx);
        const x2 = Math.max(e.pt.x, gx);
        p.segs.push({ connId: p.conn.id, gap: e.gap, x1, x2, group: e.from, key: x2 - x1, lane: 0 });
      }
    }
  }

  const byGap = new Map<number, Seg[]>();
  for (const p of plans) for (const s of p.segs) byGap.set(s.gap, [...(byGap.get(s.gap) ?? []), s]);
  const gapLanes: number[] = new Array(geo.gaps.length).fill(0);
  const gapGroups = new Map<number, { above: number; mid: number; below: number }>();
  for (const [gap, segs] of byGap) {
    const counts = { above: 0, mid: 0, below: 0 };
    for (const g of ['above', 'mid', 'below'] as const) {
      const items = segs
        .filter((s) => s.group === g)
        .sort((s, t) => s.key - t.key || s.x1 - t.x1)
        .map((s) => ({ s, lo: s.x1, hi: s.x2 }));
      counts[g] = colour(items, (it, lane) => (it.s.lane = lane));
    }
    gapGroups.set(gap, counts);
    gapLanes[gap] = counts.above + counts.mid + counts.below;
  }

  // --- gutter lanes per side, by vertical span (gap index span is stable across passes)
  for (const side of ['left', 'right'] as const) {
    const items = plans
      .filter((p) => p.side === side && p.kind !== 'channel')
      .map((p) => {
        const lo = p.kind === 'stub' ? p.a.gap : Math.min(p.a.gap, p.b!.gap);
        const hi = p.kind === 'stub' ? p.a.gap + 0.5 : Math.max(p.a.gap, p.b!.gap);
        return { p, lo, hi, span: hi - lo };
      })
      .sort((x, y) => x.span - y.span || x.lo - y.lo);
    colour(items, (it, lane) => (it.p.gutterLane = lane));
  }

  return { plans, gapLanes, gapGroups };
}

function laneY(geo: RackGeometry, gap: number, group: 'above' | 'below' | 'mid', lane: number, counts: { above: number; mid: number; below: number }): number {
  const g = geo.gaps[gap]!;
  const total = counts.above + counts.mid + counts.below;
  const h = g.y1 - g.y0;
  if (h <= 0 || total === 0) return g.y0;
  const spacing = Math.min(LANE_SPACING, total > 1 ? Math.max(4, (h - 2 * GAP_PAD) / (total - 1)) : LANE_SPACING);
  const pad = Math.max(4, Math.min(GAP_PAD, (h - spacing * (total - 1)) / 2));
  if (group === 'above') return g.y0 + pad + lane * spacing;
  if (group === 'below') return g.y1 - pad - lane * spacing;
  // middle block sits between the two
  return g.y0 + pad + (counts.above + lane) * spacing;
}

function laneYZeroGap(
  geo: RackGeometry,
  gap: number,
  group: 'above' | 'below' | 'mid',
  lane: number,
  counts?: { above: number; mid: number; below: number },
): number {
  // No channel space (true-scale mode): fan lanes just over the device edges,
  // squeezed so a busy boundary stays within the faceplate margin.
  const g = geo.gaps[gap]!;
  const n = counts ? Math.max(counts.above, counts.below, Math.ceil(counts.mid / 2)) : 1;
  const s = Math.max(5, Math.min(12, 96 / Math.max(1, n)));
  if (group === 'above') return g.y0 - s * (lane + 1);
  if (group === 'below') return g.y1 + s * (lane + 1);
  return g.y0 + (lane % 2 === 0 ? 1 : -1) * s * Math.ceil(lane / 2);
}

function pathD(points: Pt[], style: RoutingStyle, ends: { a: EndInfo; b?: EndInfo }): string {
  const f = (n: number) => Math.round(n * 10) / 10;
  if (style === 'straight') {
    const p0 = points[0]!;
    const p1 = points[points.length - 1]!;
    return `M${f(p0.x)},${f(p0.y)} L${f(p1.x)},${f(p1.y)}`;
  }
  if (style === 'curvy') {
    const p0 = points[0]!;
    const p1 = points[points.length - 1]!;
    if (!ends.b) {
      // Pass-through stub: leave the port vertically, sweep out to the gutter terminal.
      const dir = ends.a.from === 'below' ? -1 : 1;
      const k = Math.max(120, Math.abs(p1.x - p0.x) * 0.35);
      return `M${f(p0.x)},${f(p0.y)} C${f(p0.x)},${f(p0.y + dir * k)} ${f(p1.x + (p1.x < p0.x ? 1 : -1) * k)},${f(p1.y)} ${f(p1.x)},${f(p1.y)}`;
    }
    // S-curve with vertical tangents pointing toward the other end (a hanging patch cable).
    const dy = p1.y - p0.y;
    if (Math.abs(dy) < 40) {
      // Ports at the same height: sag the cable below them.
      const sag = Math.max(90, Math.abs(p1.x - p0.x) * 0.18);
      return `M${f(p0.x)},${f(p0.y)} C${f(p0.x)},${f(p0.y + sag)} ${f(p1.x)},${f(p1.y + sag)} ${f(p1.x)},${f(p1.y)}`;
    }
    const k = Math.max(80, Math.abs(dy) * 0.5);
    const s = Math.sign(dy);
    return `M${f(p0.x)},${f(p0.y)} C${f(p0.x)},${f(p0.y + s * k)} ${f(p1.x)},${f(p1.y - s * k)} ${f(p1.x)},${f(p1.y)}`;
  }
  if (style === 'rounded') {
    let d = `M${f(points[0]!.x)},${f(points[0]!.y)}`;
    for (let i = 1; i < points.length - 1; i++) {
      const prev = points[i - 1]!;
      const cur = points[i]!;
      const next = points[i + 1]!;
      const lin = Math.hypot(cur.x - prev.x, cur.y - prev.y);
      const lout = Math.hypot(next.x - cur.x, next.y - cur.y);
      const r = Math.min(60, lin / 2, lout / 2);
      if (r < 1) {
        d += ` L${f(cur.x)},${f(cur.y)}`;
        continue;
      }
      const p1 = { x: cur.x - ((cur.x - prev.x) / lin) * r, y: cur.y - ((cur.y - prev.y) / lin) * r };
      const p2 = { x: cur.x + ((next.x - cur.x) / lout) * r, y: cur.y + ((next.y - cur.y) / lout) * r };
      d += ` L${f(p1.x)},${f(p1.y)} Q${f(cur.x)},${f(cur.y)} ${f(p2.x)},${f(p2.y)}`;
    }
    const last = points[points.length - 1]!;
    return `${d} L${f(last.x)},${f(last.y)}`;
  }
  return points.map((p, i) => `${i ? 'L' : 'M'}${f(p.x)},${f(p.y)}`).join(' ');
}

function dedupePoints(points: Pt[]): Pt[] {
  const out: Pt[] = [];
  for (const p of points) {
    const last = out[out.length - 1];
    if (!last || Math.abs(last.x - p.x) > 0.01 || Math.abs(last.y - p.y) > 0.01) out.push(p);
  }
  return out;
}

function labelPoint(points: Pt[]): Pt {
  let best = { len: -1, at: points[0]! };
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len > best.len) best = { len, at: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
  }
  return best.at;
}

function buildRoutes(project: Project, geo: RackGeometry, plans: Plan[], gapGroups: Map<number, { above: number; mid: number; below: number }>): Route[] {
  const style = project.view.routing;
  const zeroGaps = !project.view.cableChannels;
  const yFor = (s: Seg) =>
    zeroGaps ? laneYZeroGap(geo, s.gap, s.group, s.lane, gapGroups.get(s.gap)) : laneY(geo, s.gap, s.group, s.lane, gapGroups.get(s.gap)!);
  const gutterX = (side: Side, lane: number) =>
    side === 'left' ? geo.rackLeft - RAIL_WIDTH - GUTTER_PAD - lane * LANE_SPACING : geo.rackRight + RAIL_WIDTH + GUTTER_PAD + lane * LANE_SPACING;

  return plans.map((p) => {
    let points: Pt[];
    if (p.kind === 'channel') {
      const y = yFor(p.segs[0]!);
      points = [p.a.pt, { x: p.a.pt.x, y }, { x: p.b!.pt.x, y }, p.b!.pt];
    } else if (p.kind === 'gutter') {
      const gx = gutterX(p.side, p.gutterLane);
      const ya = yFor(p.segs[0]!);
      const yb = yFor(p.segs[1]!);
      points = [p.a.pt, { x: p.a.pt.x, y: ya }, { x: gx, y: ya }, { x: gx, y: yb }, { x: p.b!.pt.x, y: yb }, p.b!.pt];
    } else {
      const gx = gutterX(p.side, p.gutterLane);
      const ya = yFor(p.segs[0]!);
      points = [p.a.pt, { x: p.a.pt.x, y: ya }, { x: gx, y: ya }];
    }
    points = dedupePoints(points);
    const d = pathD(points, style, p.kind === 'stub' ? { a: p.a } : { a: p.a, b: p.b! });
    const route: Route = {
      connId: p.conn.id,
      points,
      d,
      a: points[0]!,
      b: points[points.length - 1]!,
      labelAt: labelPoint(points),
    };
    if (p.hiddenEnd) {
      route.hiddenEnd = p.hiddenEnd;
      // Keep a/b semantics aligned with the connection: the visible end is a or b.
      if (p.hiddenEnd === 'a') {
        route.a = points[points.length - 1]!;
        route.b = points[0]!;
      }
    }
    return route;
  });
}

/** Full scene for the current face: geometry sized to the routing lanes, plus routes. */
export function computeScene(project: Project): Scene {
  const first = computeGeometry(project);
  const pass1 = planRoutes(project, first);
  const geometry = computeGeometry(project, pass1.gapLanes);
  const { plans, gapGroups } = planRoutes(project, geometry);
  const routes = buildRoutes(project, geometry, plans, gapGroups);

  const ports: Scene['ports'] = new Map();
  for (const d of project.devices) {
    if (!visibleOnFace(d, project.view.face)) continue;
    const box = geometry.boxes.get(d.id);
    if (!box) continue;
    for (const p of d.ports) ports.set(`${d.id}::${p.id}`, { device: d, port: p, x: box.x + p.x, y: box.y + p.y });
  }

  let minX = geometry.rackLeft - RAIL_WIDTH - GUTTER_PAD;
  let maxX = geometry.rackRight + RAIL_WIDTH + GUTTER_PAD;
  for (const r of routes)
    for (const pt of r.points) {
      minX = Math.min(minX, pt.x);
      maxX = Math.max(maxX, pt.x);
    }
  // The device-name column is drawn left of the leftmost route; reserve room for it so fit-to-view shows the labels.
  let labelW = 0;
  for (const d of project.devices) labelW = Math.max(labelW, d.name.length * 40, (d.model.length + 24) * 23);
  minX -= Math.min(1400, labelW + 60);
  const margin = 220;
  return {
    geometry,
    routes,
    ports,
    bounds: { x: minX - margin, y: geometry.top - margin - 160, w: maxX - minX + 2 * margin, h: geometry.bottom - geometry.top + 2 * margin + 160 },
  };
}
