/**
 * Cable router.
 *
 * Orthogonal routes model real rack cabling: a cable leaves its port vertically
 * into the cable channel (gap) above or below its device, runs horizontally to a
 * vertical cable manager (gutter) at the left or right of the rack, travels
 * vertically, and enters the other device's channel. Links between two devices
 * that share a channel stay inside that channel. A jumper between two ports of
 * one tall device (FlashBlade FIOM -> XFM, FlashArray chassis -> shelf) more
 * than 3U apart, or leaving through opposite edges, instead runs sideways from the port to the
 * gutter, along it, and back in ("side" routes), rather than looping around the
 * whole device.
 *
 * With several racks, each rack is laid out and routed on its own, then the
 * racks are placed left to right (as seen from the chosen face). A cable to
 * another rack runs up the gutter on the side facing that rack, over the top
 * in an overhead lane, and down the other rack's gutter.
 *
 * Lanes are assigned so parallel cables never overlap:
 *  - gutter lanes: interval colouring by vertical span, shortest spans innermost;
 *  - channel lanes: segments whose stub rises from the device below fill the
 *    channel bottom-up, sorted by horizontal run length (short runs nearest the
 *    device, which avoids crossings among same-direction segments); segments from
 *    the device above fill top-down; links spanning both devices use the middle.
 */

import { racksInElevationOrder, rackOf } from '../model/racks';
import { RU_HEIGHT, type Connection, type Device, type PortDef, type Project, type Rack, type RoutingStyle, type ViewSettings } from '../model/types';
import { GAP_PAD, GUTTER_PAD, LANE_SPACING, RAIL_WIDTH, computeGeometry, type DeviceBox, type RackGeometry } from './geometry';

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

export interface RackScene {
  rack: Rack;
  geometry: RackGeometry;
  /** x where the device-name column ends (labels are right-aligned to it). */
  labelX: number;
  /** Horizontal extent of the rack's drawing, including gutters and labels. */
  x0: number;
  x1: number;
}

export interface Scene {
  /** Racks left to right as drawn (reversed in the rear view, as seen from behind). */
  racks: RackScene[];
  /** Rack scene of each device. */
  rackOfDevice: Map<string, RackScene>;
  /** Device boxes across all racks. */
  boxes: Map<string, DeviceBox>;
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
  /**
   * 'exit': the cable leaves for another rack (a = the local end, which is `localEnd` of the connection).
   * 'side': a jumper within one device, sideways from each port to the gutter (with a small vertical jog `jogA` / `jogB`
   * so cables from ports in one row don't overlap).
   */
  kind: 'channel' | 'gutter' | 'stub' | 'exit' | 'side';
  localEnd?: 'a' | 'b';
  side: Side;
  segs: Seg[];
  gutterLane: number;
  jogA?: number;
  jogB?: number;
  /** Vertical extent in gap units (fractional inside the device), for gutter lanes of 'side' routes. */
  span?: { lo: number; hi: number };
}

/** Jumpers within one device further apart than this go sideways via the gutter (short ones, like XFM ISLs, hop directly). */
const SIDE_MIN_DY = 3 * RU_HEIGHT;
/** ... and so do jumpers with a port further than this from the edge it would leave through. */
const SIDE_MAX_EDGE = 2 * RU_HEIGHT;

/** Vertical step between side routes leaving ports in one row. */
const SIDE_JOG = 10;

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

/** One rack's share of the project, for routing. */
interface RackInput {
  heightRu: number;
  devices: Device[];
  /** Connections with at least one end in this rack. */
  connections: Connection[];
  view: ViewSettings;
  /** Connections to other racks: the gutter side facing the other rack. */
  exits: Map<string, Side>;
}

function planRoutes(
  project: RackInput,
  geo: RackGeometry,
): { plans: Plan[]; gapLanes: number[]; gapGroups: Map<number, { above: number; mid: number; below: number }> } {
  const face = project.view.face;
  const hidden = new Set(project.view.hiddenCategories);
  const devById = new Map(project.devices.map((d) => [d.id, d]));
  const center = (geo.rackLeft + geo.rackRight) / 2;
  const plans: Plan[] = [];

  for (const conn of project.connections) {
    if (hidden.has(conn.category)) continue;
    const exitSide = project.exits.get(conn.id);
    if (exitSide) {
      const localEnd = devById.has(conn.a.deviceId) ? 'a' : 'b';
      const dv = devById.get(conn[localEnd].deviceId);
      const pv = dv?.ports.find((p) => p.id === conn[localEnd].portId);
      if (!dv || !pv || !visibleOnFace(dv, face)) continue;
      // Leave toward the top of the rack.
      const e = endInfo(geo, dv, pv, -Infinity);
      if (!e) continue;
      plans.push({ conn, a: e, kind: 'exit', localEnd, side: exitSide, segs: [], gutterLane: 0 });
      continue;
    }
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
      const box = geo.boxes.get(da.id)!;
      /** How far a port is from the device edge its cable would leave through. */
      const toEdge = (e: EndInfo) => (e.gap === box.slot ? e.pt.y - box.y : box.y + box.h - e.pt.y);
      if (da === db && (a.gap !== b.gap || Math.abs(a.pt.y - b.pt.y) > SIDE_MIN_DY || Math.max(toEdge(a), toEdge(b)) > SIDE_MAX_EDGE)) {
        // Jumper within one device that isn't a short hop at its edge: sideways to the gutter, not around or across the device.
        const g = (y: number) => box.slot + (y - box.y) / Math.max(1, box.h);
        const [lo, hi] = [g(Math.min(a.pt.y, b.pt.y)), g(Math.max(a.pt.y, b.pt.y))];
        plans.push({ conn, a, b, kind: 'side', side, segs: [], gutterLane: 0, span: { lo, hi } });
        continue;
      }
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
    if (p.kind === 'side') continue;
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

  // --- side-route jogs: ports in one row step off by rank, nearest the gutter first, so their runs never overlap
  {
    const rows = new Map<string, { p: Plan; end: 'a' | 'b'; dist: number }[]>();
    for (const p of plans) {
      if (p.kind !== 'side') continue;
      for (const end of ['a', 'b'] as const) {
        const pt = (end === 'a' ? p.a : p.b!).pt;
        const key = `${p.side}:${Math.round(pt.y)}`;
        rows.set(key, [...(rows.get(key) ?? []), { p, end, dist: Math.abs(gutterX(p.side) - pt.x) }]);
      }
    }
    for (const row of rows.values()) {
      row.sort((x, y) => x.dist - y.dist);
      row.forEach(({ p, end }, rank) => {
        const [self, other] = end === 'a' ? [p.a, p.b!] : [p.b!, p.a];
        const jog = Math.sign(other.pt.y - self.pt.y) * rank * SIDE_JOG;
        if (end === 'a') p.jogA = jog;
        else p.jogB = jog;
      });
    }
  }

  // --- gutter lanes per side, by vertical span (gap index span is stable across passes)
  for (const side of ['left', 'right'] as const) {
    const items = plans
      .filter((p) => p.side === side && p.kind !== 'channel')
      .map((p) => {
        const lo = p.span ? p.span.lo : p.kind === 'exit' ? -1 : p.kind === 'stub' ? p.a.gap : Math.min(p.a.gap, p.b!.gap);
        const hi = p.span ? p.span.hi : p.kind === 'exit' || p.kind === 'stub' ? p.a.gap + 0.5 : Math.max(p.a.gap, p.b!.gap);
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
  // Rounded: the lane path with its corners rounded off.
  {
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

/** The in-rack part of a cable to another rack: from the port up the gutter to the top of the rack. */
interface ExitHalf {
  points: Pt[];
  localEnd: 'a' | 'b';
  ends: EndInfo;
}

function buildRoutes(
  project: RackInput,
  geo: RackGeometry,
  plans: Plan[],
  gapGroups: Map<number, { above: number; mid: number; below: number }>,
  halves: Map<string, ExitHalf>,
): Route[] {
  const style = project.view.routing;
  const zeroGaps = !project.view.cableChannels;
  const yFor = (s: Seg) =>
    zeroGaps ? laneYZeroGap(geo, s.gap, s.group, s.lane, gapGroups.get(s.gap)) : laneY(geo, s.gap, s.group, s.lane, gapGroups.get(s.gap)!);
  const gutterX = (side: Side, lane: number) =>
    side === 'left' ? geo.rackLeft - RAIL_WIDTH - GUTTER_PAD - lane * LANE_SPACING : geo.rackRight + RAIL_WIDTH + GUTTER_PAD + lane * LANE_SPACING;

  const routes: Route[] = [];
  for (const p of plans) {
    let points: Pt[];
    if (p.kind === 'exit') {
      const gx = gutterX(p.side, p.gutterLane);
      const ya = yFor(p.segs[0]!);
      halves.set(p.conn.id, {
        points: dedupePoints([p.a.pt, { x: p.a.pt.x, y: ya }, { x: gx, y: ya }, { x: gx, y: geo.top }]),
        localEnd: p.localEnd!,
        ends: p.a,
      });
      continue;
    }
    if (p.kind === 'side') {
      const gx = gutterX(p.side, p.gutterLane);
      const ya = p.a.pt.y + (p.jogA ?? 0);
      const yb = p.b!.pt.y + (p.jogB ?? 0);
      points = [p.a.pt, { x: p.a.pt.x, y: ya }, { x: gx, y: ya }, { x: gx, y: yb }, { x: p.b!.pt.x, y: yb }, p.b!.pt];
    } else if (p.kind === 'channel') {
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
    routes.push(route);
  }
  return routes;
}

/** Gap between neighbouring racks in the drawing. */
const RACK_SPACING = 260;
/** Lowest overhead lane for cables between racks (above the rack titles). */
const OVERHEAD_Y = -230;

interface RackPass {
  input: RackInput;
  geometry: RackGeometry;
  routes: Route[];
  halves: Map<string, ExitHalf>;
}

function routeRack(input: RackInput, ox: number, lanes?: number[]): RackPass & { gapLanes: number[] } {
  const first = computeGeometry(input, lanes, ox);
  const pass1 = lanes ? undefined : planRoutes(input, first);
  const geometry = pass1 ? computeGeometry(input, pass1.gapLanes, ox) : first;
  const { plans, gapGroups, gapLanes } = planRoutes(input, geometry);
  const halves = new Map<string, ExitHalf>();
  const routes = buildRoutes(input, geometry, plans, gapGroups, halves);
  return { input, geometry, routes, halves, gapLanes: pass1?.gapLanes ?? lanes ?? gapLanes };
}

/** Horizontal extent of a routed rack: gutters, routes and the device-name column. */
function rackExtent(r: RackPass): { x0: number; x1: number; labelX: number } {
  let minX = r.geometry.rackLeft - RAIL_WIDTH - GUTTER_PAD;
  let maxX = r.geometry.rackRight + RAIL_WIDTH + GUTTER_PAD;
  const pts = [...r.routes.flatMap((x) => x.points), ...[...r.halves.values()].flatMap((h) => h.points)];
  let labelEdge = r.geometry.rackLeft - RAIL_WIDTH;
  for (const pt of pts) {
    minX = Math.min(minX, pt.x);
    maxX = Math.max(maxX, pt.x);
    labelEdge = Math.min(labelEdge, pt.x);
  }
  // The device-name column is drawn left of the leftmost route; reserve room for it so fit-to-view shows the labels.
  let labelW = 0;
  for (const d of r.input.devices) labelW = Math.max(labelW, d.name.length * 40, (d.model.length + 24) * 23);
  minX = Math.min(minX, labelEdge - 60 - Math.min(1400, labelW));
  return { x0: minX, x1: maxX, labelX: labelEdge - 60 };
}

/** Full scene for the current face: every rack laid out left to right, geometry sized to the routing lanes, plus routes. */
export function computeScene(project: Project): Scene {
  const face = project.view.face;
  const order = racksInElevationOrder(project.racks);
  // Seen from behind, the row is mirrored.
  if (face === 'rear') order.reverse();
  const pos = new Map(order.map((r, i) => [r.id, i]));
  const devRack = new Map(project.devices.map((d) => [d.id, rackOf(project, d).id]));

  const inputs: RackInput[] = order.map((rack) => ({
    heightRu: rack.heightRu,
    devices: project.devices.filter((d) => devRack.get(d.id) === rack.id),
    connections: [],
    view: project.view,
    exits: new Map(),
  }));
  const cross: Connection[] = [];
  for (const c of project.connections) {
    const ra = devRack.get(c.a.deviceId);
    const rb = devRack.get(c.b.deviceId);
    if (ra === undefined || rb === undefined) continue;
    const ia = pos.get(ra)!;
    const ib = pos.get(rb)!;
    inputs[ia]!.connections.push(c);
    if (ia !== ib) {
      inputs[ib]!.connections.push(c);
      inputs[ia]!.exits.set(c.id, ib < ia ? 'left' : 'right');
      inputs[ib]!.exits.set(c.id, ia < ib ? 'left' : 'right');
      cross.push(c);
    }
  }

  // Route each rack at the origin to measure it, then place the racks side by side and route again in place.
  const measured = inputs.map((input) => routeRack(input, 0));
  const placed: (RackPass & { extent: ReturnType<typeof rackExtent> })[] = [];
  let cursor = 0;
  measured.forEach((m, i) => {
    const e = rackExtent(m);
    const ox = i === 0 ? 0 : cursor + RACK_SPACING - e.x0;
    const r = routeRack(m.input, ox, m.gapLanes);
    const extent = rackExtent(r);
    placed.push({ ...r, extent });
    cursor = extent.x1;
  });

  const routes: Route[] = placed.flatMap((r) => r.routes);

  // Cables between racks: join the two in-rack halves with an overhead lane.
  const style = project.view.routing;
  const joins = cross
    .filter((c) => !new Set(project.view.hiddenCategories).has(c.category))
    .map((c) => {
      const ra = placed[pos.get(devRack.get(c.a.deviceId)!)!]!;
      const rb = placed[pos.get(devRack.get(c.b.deviceId)!)!]!;
      const ha = ra.halves.get(c.id);
      const hb = rb.halves.get(c.id);
      if (!ha && !hb) return undefined;
      // A hidden end (other rack face) stops at the top of its rack's gutter.
      const topOf = (r: RackPass, towardX: number) => {
        const left = towardX < r.geometry.rackLeft;
        return { x: left ? r.geometry.rackLeft - RAIL_WIDTH - GUTTER_PAD : r.geometry.rackRight + RAIL_WIDTH + GUTTER_PAD, y: r.geometry.top };
      };
      const pa = ha ? ha.points[ha.points.length - 1]! : topOf(ra, hb!.points[hb!.points.length - 1]!.x);
      const pb = hb ? hb.points[hb.points.length - 1]! : topOf(rb, pa.x);
      return { c, ha, hb, pa, pb, lo: Math.min(pa.x, pb.x), hi: Math.max(pa.x, pb.x) };
    })
    .filter((j): j is NonNullable<typeof j> => !!j)
    .sort((x, y) => x.hi - x.lo - (y.hi - y.lo) || x.lo - y.lo);
  const laneOf = new Map<string, number>();
  const overheadLanes = colour(joins, (j, lane) => laneOf.set(j.c.id, lane));
  for (const j of joins) {
    const y = OVERHEAD_Y - laneOf.get(j.c.id)! * LANE_SPACING;
    const aPts = j.ha ? j.ha.points : [j.pa];
    const bPts = j.hb ? [...j.hb.points].reverse() : [j.pb];
    const points = dedupePoints([...aPts, { x: j.pa.x, y }, { x: j.pb.x, y }, ...bPts]);
    const hiddenEnd = !j.ha ? 'a' : !j.hb ? 'b' : undefined;
    const ends = j.ha && j.hb ? { a: j.ha.ends, b: j.hb.ends } : { a: (j.ha ?? j.hb)!.ends };
    // Orient so points run from the connection's a end to its b end.
    const pathPts = hiddenEnd === 'a' ? [...points].reverse() : points;
    const route: Route = {
      connId: j.c.id,
      points: pathPts,
      d: pathD(pathPts, style, ends),
      a: points[0]!,
      b: points[points.length - 1]!,
      labelAt: labelPoint(points),
    };
    if (hiddenEnd) route.hiddenEnd = hiddenEnd;
    routes.push(route);
  }

  const ports: Scene['ports'] = new Map();
  const boxes = new Map<string, DeviceBox>();
  const racks: RackScene[] = placed.map((r, i) => ({ rack: order[i]!, geometry: r.geometry, labelX: r.extent.labelX, x0: r.extent.x0, x1: r.extent.x1 }));
  const rackOfDevice = new Map<string, RackScene>();
  placed.forEach((r, i) => {
    for (const d of r.input.devices) {
      const box = r.geometry.boxes.get(d.id);
      if (!box) continue;
      boxes.set(d.id, box);
      rackOfDevice.set(d.id, racks[i]!);
      if (!visibleOnFace(d, face)) continue;
      for (const p of d.ports) ports.set(`${d.id}::${p.id}`, { device: d, port: p, x: box.x + p.x, y: box.y + p.y });
    }
  });

  let minX = Infinity;
  let maxX = -Infinity;
  let bottom = 0;
  for (const r of racks) {
    minX = Math.min(minX, r.x0);
    maxX = Math.max(maxX, r.x1);
    bottom = Math.max(bottom, r.geometry.bottom);
  }
  for (const r of routes)
    for (const pt of r.points) {
      minX = Math.min(minX, pt.x);
      maxX = Math.max(maxX, pt.x);
    }
  const top = overheadLanes ? Math.min(-160, OVERHEAD_Y - overheadLanes * LANE_SPACING) : -160;
  const margin = 220;
  return {
    racks,
    rackOfDevice,
    boxes,
    routes,
    ports,
    bounds: { x: minX - margin, y: top - margin, w: maxX - minX + 2 * margin, h: bottom - top + 2 * margin },
  };
}
