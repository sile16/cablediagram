/**
 * Physical 3D model of the racks, cable trays and cabling, in millimetres.
 *
 * Two frames:
 *  - Rack-local: x runs left to right as seen from the FRONT (x = 0 is the left
 *    edge of the 19" opening, x = RACK_19_MM the right edge); y runs up from the
 *    bottom of U1; z runs from the front rail (z = 0) toward the rear. Device
 *    boxes are in this frame.
 *  - World: x and z are the floor plan (x to the right, z = plan y, "down" the
 *    plan); y is up from the floor. Cable routes and port positions are in this frame.
 *
 * Cable routes model how racks are actually dressed: a cable leaves its port
 * straight out of the faceplate and runs sideways at port height (or, when a
 * horizontal cable manager is fitted directly above or below the device, drops
 * into it and runs sideways inside it) to the post on the nearer side of the
 * rack. There it travels up or down the vertical cable manager mounted beside
 * the post (and along the side of the rack when the two ends are on different
 * faces), then comes back in to the other port. Short jumpers between nearby
 * ports of one device on the same face go direct, or through the horizontal manager they share. Between racks, a cable goes up the manager and out of the
 * roof, up to the nearest cable tray, along the trays (shortest path), and down
 * into the other rack the same way. Without a tray it runs straight over the
 * top, which Issues flags. With `cableRoute: 'underfloor'` cables between racks
 * go down the manager instead, through the floor tile, and along the
 * under-floor trays the same way (loose under the floor when no tray links the
 * racks, which Issues also flags). Only trays of the project's level are used. Devices that slide out while cabled (servers) add a service loop. Lengths are the routed path plus a service-loop
 * allowance, rounded up to the next standard length for the cable kind.
 *
 * Pure and React-free so it can be unit tested and reused by the port map / BOM.
 */

import { isCableManager } from '../catalog/devices';
import { cable as cableById } from '../catalog/media';
import { maxLengthM, orderLength } from '../cabling/lengths';
import { MM_PER_U, RACK_19_MM, SERVICE_LOOP_M, depthSections, deviceMount, rackDims, slidesOut, type RackDims } from '../model/physical';
import { rackOf, trayBaseY, trayInUse } from '../model/racks';
import {
  RACK_WIDTH,
  RU_HEIGHT,
  type CableTray,
  type Connection,
  type Device,
  type Face,
  type FloorPoint,
  type PortDef,
  type Project,
  type Rack,
} from '../model/types';

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/** Device box in its rack's local frame. */
export interface Box3D {
  deviceId: string;
  rackId: string;
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  /** Front and rear face planes (of the deepest section). */
  z0: number;
  z1: number;
  /** Bands of different depth, top to bottom, when the device has more than one (a FlashBlade with XFMs). */
  sections?: { y0: number; y1: number; z0: number; z1: number }[];
}

export interface Port3D {
  deviceId: string;
  portId: string;
  /** World position. */
  pos: Vec3;
  face: Face;
}

export interface CableRoute3D {
  connId: string;
  /** World points. */
  points: Vec3[];
  /** Length of the routed path. */
  routedMm: number;
  /** Routed path + slack, in metres. */
  neededM: number;
  /** Length to order: the user's override, else the next standard length. */
  lengthM: number;
  /** The user set the length on the connection. */
  override: boolean;
  /** Needs more than the longest standard length for this cable type (e.g. a 6 m DAC). */
  tooLong: boolean;
  side: 'left' | 'right';
  /** The two ends are in different racks. */
  crossRack: boolean;
  /** Horizontal run between racks outside any cable tray, in mm (0 for cables within a rack). */
  outsideTrayMm: number;
  /** Trays the cable runs through, in order. */
  trayIds: string[];
  /** Runs between racks under the raised floor. */
  underfloor: boolean;
  /** Service-loop allowance included in neededM for ends on devices that slide out, in metres. */
  serviceLoopM: number;
}

export interface RackModel3D {
  rack: Rack;
  dims: RackDims;
  /** z of the cable path behind the rear rails and in front of the front rails (local). */
  channelZ: Record<Face, number>;
  /** z of the vertical cable managers: just outside the front and rear posts (local). */
  postZ: Record<Face, number>;
  /** z just inside the front and rear doors (local). */
  doorZ: Record<Face, number>;
  /** x of the vertical cable managers (local). */
  channelX: Record<'left' | 'right', number>;
  /** Height where cables leave through the roof. */
  roofY: number;
  /** Height where cables run under the raised floor (local, below the cabinet's base). */
  floorY: number;
}

export interface Model3D {
  racks: RackModel3D[];
  rackById: Map<string, RackModel3D>;
  boxes: Map<string, Box3D>;
  ports: Map<string, Port3D>;
  routes: CableRoute3D[];
  trays: CableTray[];
  /** Pieces joining trays that meet, drawn so joined trays read as one run. */
  trayJoins: TrayJoin[];
  slackM: number;
}

const SX = RACK_19_MM / RACK_WIDTH;
const SY = MM_PER_U / RU_HEIGHT;
/** How far a cable comes straight out of a port before turning. */
const EXIT_MM = 45;
/** Spacing between parallel cables in a cable manager. */
const LANE_MM = 7;
/** Vertical cable managers sit this far outside the rack posts. */
const POST_MM = 40;
/** Jumpers between ports of one device this close vertically on the same face are cabled directly, not via the side managers. */
const DIRECT_DY_MM = 3 * MM_PER_U;
/** Cables leave a rack this far above the top of the 19" opening (through the roof). */
const ROOF_MM = 70;
/** Under a raised floor, cables run this far below the tile surface. */
const UNDERFLOOR_MM = 150;
/** Without a tray, cables between racks run this far above the taller rack. */
const OVER_TOP_MM = 150;
/** Cables lie on the tray floor. */
const TRAY_FLOOR_MM = 25;
/** A tray end this close (in plan) to another tray joins it. */
export const TRAY_JOIN_MM = 600;

export const key3d = (deviceId: string, portId: string) => `${deviceId}::${portId}`;

export function deviceBox(d: Device, dims: RackDims): Box3D {
  const mount = deviceMount(d);
  // A horizontal cable manager's fingers stand out from the rails it is fixed to; equipment reaches back from them.
  const zRange = (depth: number) => {
    const z0 = isCableManager(d) ? (mount === 'front' ? -depth : dims.railDepthMm) : mount === 'front' ? 0 : dims.railDepthMm - depth;
    return { z0, z1: z0 + depth };
  };
  const y0 = (d.ru - 1) * MM_PER_U;
  const y1 = y0 + d.heightRu * MM_PER_U;
  const parts = depthSections(d, RU_HEIGHT);
  const deepest = zRange(Math.max(...parts.map((p) => p.depthMm)));
  const box: Box3D = { deviceId: d.id, rackId: d.rackId, x0: 0, x1: RACK_19_MM, y0, y1, ...deepest };
  if (parts.length > 1) {
    // Shallower sections sit flush with the deepest one on the ports face (XFMs line up with the FlashBlade chassis's
    // rear panel, leaving the gap at the other face), so the ports of every section share one plane.
    const portsZ = d.portsFace === 'rear' ? deepest.z1 : deepest.z0;
    box.sections = parts.map((p) => ({
      y1: y1 - p.topRu * MM_PER_U,
      y0: y1 - (p.topRu + p.heightRu) * MM_PER_U,
      ...(d.portsFace === 'rear' ? { z0: portsZ - p.depthMm, z1: portsZ } : { z0: portsZ, z1: portsZ + p.depthMm }),
    }));
  }
  return box;
}

/** The front and rear planes at height y of a device (its section there, if it has several). */
export function facesAt(box: Box3D, y: number): { z0: number; z1: number } {
  return box.sections?.find((s) => y >= s.y0 - 1e-6 && y <= s.y1 + 1e-6) ?? box;
}

/** Port position on its face, rack-local. Rear images are drawn as seen from behind, so x is mirrored. */
export function portPosition(d: Device, p: PortDef, box: Box3D): Vec3 {
  const xImg = ((RACK_WIDTH - d.width) / 2 + p.x) * SX;
  const x = d.portsFace === 'rear' ? RACK_19_MM - xImg : xImg;
  const y = box.y1 - p.y * SY;
  const f = facesAt(box, y);
  const z = d.portsFace === 'rear' ? f.z1 : f.z0;
  return { x, y, z };
}

/** Local z of the cabinet centre (the cabinet runs from z = −frontSetback to depth − frontSetback). */
export const cabinetCenterZ = (dims: RackDims) => dims.depthMm / 2 - dims.frontSetbackMm;

/** Rack-local point → world. At rotation 0 the rack front faces +z (down the plan) and local x = world x. World y = 0 is the floor. */
export function rackToWorld(rack: Rack, dims: RackDims, v: Vec3): Vec3 {
  const u = v.x - RACK_19_MM / 2;
  const w = -(v.z - cabinetCenterZ(dims));
  const t = (rack.rotation * Math.PI) / 180;
  const c = Math.round(Math.cos(t));
  const s = Math.round(Math.sin(t));
  return { x: rack.x + u * c - w * s, y: v.y + dims.baseMm, z: rack.y + u * s + w * c };
}

function dist(a: Vec3, b: Vec3): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

function dedupe(points: Vec3[]): Vec3[] {
  const out: Vec3[] = [];
  for (const p of points) {
    const last = out[out.length - 1];
    if (!last || dist(last, p) > 0.01) out.push(p);
  }
  // Drop interior points that are collinear with their neighbours.
  return out.filter((p, i) => {
    if (i === 0 || i === out.length - 1) return true;
    const a = out[i - 1]!;
    const b = out[i + 1]!;
    const u = { x: p.x - a.x, y: p.y - a.y, z: p.z - a.z };
    const v = { x: b.x - p.x, y: b.y - p.y, z: b.z - p.z };
    const cross = Math.hypot(u.y * v.z - u.z * v.y, u.z * v.x - u.x * v.z, u.x * v.y - u.y * v.x);
    return cross > 1e-6 * (Math.hypot(u.x, u.y, u.z) * Math.hypot(v.x, v.y, v.z) + 1e-9);
  });
}

export function pathLength(points: Vec3[]): number {
  let s = 0;
  for (let i = 1; i < points.length; i++) s += dist(points[i - 1]!, points[i]!);
  return s;
}

function rackModel(rack: Rack, devices: Device[], boxes: Map<string, Box3D>, slackM: number): RackModel3D {
  const dims = rackDims(rack, slackM);
  // Horizontal cable paths run just outside the outermost faceplate on each face, inside the doors.
  let rearFace = dims.railDepthMm;
  let frontFace = 0;
  for (const d of devices) {
    // Cables run through horizontal managers, not behind them.
    if (isCableManager(d)) continue;
    const b = boxes.get(d.id)!;
    if (d.portsFace === 'rear') rearFace = Math.max(rearFace, b.z1);
    else frontFace = Math.min(frontFace, b.z0);
  }
  const doorZ: Record<Face, number> = { rear: dims.depthMm - dims.frontSetbackMm - 20, front: -dims.frontSetbackMm + 20 };
  const channelZ: Record<Face, number> = {
    rear: Math.min(rearFace + EXIT_MM + 20, doorZ.rear),
    front: Math.max(frontFace - EXIT_MM - 20, doorZ.front),
  };
  const postZ: Record<Face, number> = {
    rear: Math.min(dims.railDepthMm + POST_MM, doorZ.rear),
    front: Math.max(-POST_MM, doorZ.front),
  };
  // Vertical managers sit in the side space; in a narrow (600 mm) rack that's the gap beside the rails.
  const inset = Math.max(12, Math.min(dims.sideSpaceMm / 2, 70));
  const channelX = { left: -inset, right: RACK_19_MM + inset };
  return { rack, dims, channelZ, postZ, doorZ, channelX, roofY: dims.heightMm + ROOF_MM, floorY: -dims.baseMm - UNDERFLOOR_MM };
}

// ---------------------------------------------------------------- tray network

interface TrayNode {
  p: FloorPoint;
  /** Height of the cable bed. */
  y: number;
  trayId: string;
}

interface TrayGraph {
  nodes: TrayNode[];
  adj: { to: number; w: number }[][];
  /** Attach a floor point to the nearest tray: node index and plan distance. */
  attach: (p: FloorPoint) => { node: number; distMm: number } | undefined;
  path: (from: number, to: number) => { nodes: number[]; costMm: number } | undefined;
}

interface Seg {
  tray: CableTray;
  a: FloorPoint;
  b: FloorPoint;
  /** Split parameters along the segment. */
  ts: number[];
}

function closestOnSeg(p: FloorPoint, a: FloorPoint, b: FloorPoint): { t: number; d: number } {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const t = len2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2)) : 0;
  return { t, d: Math.hypot(a.x + t * dx - p.x, a.y + t * dy - p.y) };
}

function segIntersect(a: FloorPoint, b: FloorPoint, c: FloorPoint, d: FloorPoint): { t: number; u: number } | undefined {
  const r = { x: b.x - a.x, y: b.y - a.y };
  const s = { x: d.x - c.x, y: d.y - c.y };
  const den = r.x * s.y - r.y * s.x;
  if (Math.abs(den) < 1e-9) return undefined;
  const t = ((c.x - a.x) * s.y - (c.y - a.y) * s.x) / den;
  const u = ((c.x - a.x) * r.y - (c.y - a.y) * r.x) / den;
  return t >= -1e-9 && t <= 1 + 1e-9 && u >= -1e-9 && u <= 1 + 1e-9 ? { t, u } : undefined;
}

const lerp = (a: FloorPoint, b: FloorPoint, t: number): FloorPoint => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });

/**
 * Graph over the tray network: tray vertices, crossings between trays and
 * joins where a tray ends near another, plus the points where racks attach.
 */
function traySegments(trays: CableTray[]): Seg[] {
  const segs: Seg[] = [];
  for (const tray of trays) for (let i = 0; i + 1 < tray.points.length; i++) segs.push({ tray, a: tray.points[i]!, b: tray.points[i + 1]!, ts: [0, 1] });
  return segs;
}

interface TrayLink {
  s1: number;
  t1: number;
  s2: number;
  t2: number;
  crossing: boolean;
}

/** Where trays meet: crossings, and tray ends within TRAY_JOIN_MM of another tray. Adds the split points to the segments. */
function trayLinks(segs: Seg[]): TrayLink[] {
  const links: TrayLink[] = [];

  // Crossings between different trays.
  for (let i = 0; i < segs.length; i++)
    for (let j = i + 1; j < segs.length; j++) {
      if (segs[i]!.tray === segs[j]!.tray) continue;
      const hit = segIntersect(segs[i]!.a, segs[i]!.b, segs[j]!.a, segs[j]!.b);
      if (!hit) continue;
      segs[i]!.ts.push(hit.t);
      segs[j]!.ts.push(hit.u);
      links.push({ s1: i, t1: hit.t, s2: j, t2: hit.u, crossing: true });
    }
  // Tray ends near another tray join it.
  segs.forEach((s, i) => {
    const ends: [FloorPoint, number][] = [];
    if (s.a === s.tray.points[0]) ends.push([s.a, 0]);
    if (s.b === s.tray.points[s.tray.points.length - 1]) ends.push([s.b, 1]);
    for (const [p, t] of ends) {
      let best: { j: number; t: number; d: number } | undefined;
      segs.forEach((o, j) => {
        if (o.tray === s.tray) return;
        const c = closestOnSeg(p, o.a, o.b);
        if (c.d <= TRAY_JOIN_MM && (!best || c.d < best.d)) best = { j, t: c.t, d: c.d };
      });
      if (best && best.d > 1e-6) {
        segs[best.j]!.ts.push(best.t);
        links.push({ s1: i, t1: t, s2: best.j, t2: best.t, crossing: false });
      }
    }
  });
  return links;
}

/** A piece of tray joining two trays where they meet, so joined trays read as one continuous run. */
export interface TrayJoin {
  /** Tray-bottom points on each tray (world: x, z = plan; y = height). Equal x / z for a crossing at different heights. */
  a: Vec3;
  b: Vec3;
  widthMm: number;
  crossing: boolean;
  /** Plan direction of the first tray's segment, for orienting a vertical drop. */
  dir: FloorPoint;
}

/** Joins between trays of the same level (overhead / under the floor), for drawing. */
export function trayJoins(trays: CableTray[]): TrayJoin[] {
  const out: TrayJoin[] = [];
  const seen = new Set<string>();
  for (const level of [undefined, 'underfloor'] as const) {
    const segs = traySegments(trays.filter((t) => t.points.length >= 2 && t.level === level));
    for (const l of trayLinks(segs)) {
      const s1 = segs[l.s1]!;
      const s2 = segs[l.s2]!;
      const p1 = lerp(s1.a, s1.b, l.t1);
      const p2 = lerp(s2.a, s2.b, l.t2);
      const a = { x: p1.x, y: trayBaseY(s1.tray), z: p1.y };
      const b = { x: p2.x, y: trayBaseY(s2.tray), z: p2.y };
      // Trays crossing at the same height already overlap; only a height change needs a piece.
      if (l.crossing && Math.abs(a.y - b.y) < 1) continue;
      // Two ends facing each other join both ways; draw the piece once.
      const key = [a, b]
        .map((q) => `${q.x.toFixed(0)},${q.y.toFixed(0)},${q.z.toFixed(0)}`)
        .sort()
        .join('|');
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ a, b, widthMm: Math.min(s1.tray.widthMm, s2.tray.widthMm), crossing: l.crossing, dir: { x: s1.b.x - s1.a.x, y: s1.b.y - s1.a.y } });
    }
  }
  return out;
}

export function buildTrayGraph(trays: CableTray[], attachPoints: FloorPoint[] = []): TrayGraph {
  const segs = traySegments(trays);
  const links = trayLinks(segs);
  // Rack attachment points.
  const attachAt: { s: number; t: number; d: number }[] = [];
  for (const p of attachPoints) {
    let best: { s: number; t: number; d: number } | undefined;
    segs.forEach((s, i) => {
      const c = closestOnSeg(p, s.a, s.b);
      if (!best || c.d < best.d) best = { s: i, t: c.t, d: c.d };
    });
    if (best) {
      segs[best.s]!.ts.push(best.t);
      attachAt.push(best);
    }
  }

  // Nodes: one per distinct point per tray.
  const nodes: TrayNode[] = [];
  const index = new Map<string, number>();
  const roundT = (t: number) => Math.round(Math.max(0, Math.min(1, t)) * 1e6) / 1e6;
  const nodeAt = (s: Seg, t: number): number => {
    const p = lerp(s.a, s.b, roundT(t));
    const k = `${s.tray.id}|${p.x.toFixed(1)},${p.y.toFixed(1)}`;
    let n = index.get(k);
    if (n === undefined) {
      n = nodes.length;
      nodes.push({ p, y: trayBaseY(s.tray) + TRAY_FLOOR_MM, trayId: s.tray.id });
      index.set(k, n);
    }
    return n;
  };
  const adj: { to: number; w: number }[][] = [];
  const edge = (a: number, b: number, w: number) => {
    if (a === b) return;
    (adj[a] ??= []).push({ to: b, w });
    (adj[b] ??= []).push({ to: a, w });
  };
  const n3 = (n: number) => ({ x: nodes[n]!.p.x, y: nodes[n]!.y, z: nodes[n]!.p.y });
  for (const s of segs) {
    const ts = [...new Set(s.ts.map(roundT))].sort((x, y) => x - y);
    for (let i = 0; i + 1 < ts.length; i++) {
      const a = nodeAt(s, ts[i]!);
      const b = nodeAt(s, ts[i + 1]!);
      edge(a, b, dist(n3(a), n3(b)));
    }
  }
  for (const l of links) {
    const a = nodeAt(segs[l.s1]!, l.t1);
    const b = nodeAt(segs[l.s2]!, l.t2);
    edge(a, b, dist(n3(a), n3(b)));
  }
  const attachNodes = attachAt.map((a) => ({ node: nodeAt(segs[a.s]!, a.t), distMm: a.d }));
  for (let i = 0; i < nodes.length; i++) adj[i] ??= [];

  /** The attach node of the nearest pre-registered attach point (cables in a manager lane sit a few mm off it). */
  const attach = (p: FloorPoint) => {
    let best = -1;
    let bestD = Infinity;
    attachPoints.forEach((q, i) => {
      const d = Math.hypot(q.x - p.x, q.y - p.y);
      if (d < bestD) [best, bestD] = [i, d];
    });
    const a = attachNodes[best];
    return a && bestD < 200 ? { node: a.node, distMm: a.distMm } : undefined;
  };

  const cache = new Map<number, { d: Float64Array; prev: Int32Array }>();
  const run = (from: number) => {
    let r = cache.get(from);
    if (r) return r;
    const d = new Float64Array(nodes.length).fill(Infinity);
    const prev = new Int32Array(nodes.length).fill(-1);
    const done = new Uint8Array(nodes.length);
    d[from] = 0;
    for (;;) {
      let u = -1;
      for (let i = 0; i < nodes.length; i++) if (!done[i] && d[i]! < Infinity && (u < 0 || d[i]! < d[u]!)) u = i;
      if (u < 0) break;
      done[u] = 1;
      for (const e of adj[u]!)
        if (d[u]! + e.w < d[e.to]!) {
          d[e.to] = d[u]! + e.w;
          prev[e.to] = u;
        }
    }
    r = { d, prev };
    cache.set(from, r);
    return r;
  };
  const path = (from: number, to: number) => {
    const { d, prev } = run(from);
    if (!Number.isFinite(d[to]!)) return undefined;
    const out: number[] = [];
    for (let n = to; n >= 0; n = prev[n]!) out.push(n);
    return { nodes: out.reverse(), costMm: d[to]! };
  };
  return { nodes, adj, attach, path };
}

// ---------------------------------------------------------------- model

export type Model3DInput = Pick<Project, 'racks' | 'trays' | 'devices' | 'connections' | 'cableSlackM' | 'cableRoute'>;

export function computeModel3D(project: Model3DInput): Model3D {
  const slackM = project.cableSlackM ?? rackDims({ heightRu: 1 }).slackM;
  const underfloor = project.cableRoute === 'underfloor';
  const boxes = new Map<string, Box3D>();
  const devRack = new Map<string, Rack>();
  for (const d of project.devices) {
    const rack = rackOf(project, d);
    devRack.set(d.id, rack);
    boxes.set(d.id, { ...deviceBox(d, rackDims(rack)), rackId: rack.id });
  }
  const racks = project.racks.map((r) =>
    rackModel(
      r,
      project.devices.filter((d) => devRack.get(d.id) === r),
      boxes,
      slackM,
    ),
  );
  const rackById = new Map(racks.map((r) => [r.rack.id, r]));
  const world = (rm: RackModel3D, v: Vec3) => rackToWorld(rm.rack, rm.dims, v);

  const ports = new Map<string, Port3D>();
  const localPorts = new Map<string, Vec3>();
  for (const d of project.devices) {
    const rm = rackById.get(devRack.get(d.id)!.id)!;
    const box = boxes.get(d.id)!;
    for (const p of d.ports) {
      const local = portPosition(d, p, box);
      localPorts.set(key3d(d.id, p.id), local);
      ports.set(key3d(d.id, p.id), { deviceId: d.id, portId: p.id, pos: world(rm, local), face: d.portsFace });
    }
  }

  // Where cables leave each rack's roof: per side and face. These attach to the tray network.
  // Where cables leave each rack, through the roof or (under-floor routing) through the floor tile below the cabinet.
  const roofExit = (rm: RackModel3D, side: 'left' | 'right', face: Face): Vec3 =>
    world(rm, { x: rm.channelX[side], y: underfloor ? rm.floorY : rm.roofY, z: rm.postZ[face] });
  const exits: FloorPoint[] = [];
  for (const rm of racks)
    for (const side of ['left', 'right'] as const)
      for (const face of ['front', 'rear'] as const) {
        const e = roofExit(rm, side, face);
        exits.push({ x: e.x, y: e.z });
      }
  const trays = project.trays.filter((t) => t.points.length >= 2);
  const usable = trays.filter((t) => trayInUse(t, project.cableRoute));
  const graph = usable.length ? buildTrayGraph(usable, exits) : undefined;

  const devById = new Map(project.devices.map((d) => [d.id, d]));

  // Horizontal cable managers directly above / below a device, on the rails of its port face.
  const managers = project.devices.filter(isCableManager);
  const managersOf = new Map<string, { above?: Box3D; below?: Box3D }>();
  for (const d of project.devices) {
    if (isCableManager(d)) continue;
    const rackId = devRack.get(d.id)!.id;
    const near = managers.filter((m) => devRack.get(m.id)!.id === rackId && deviceMount(m) === d.portsFace);
    const above = near.find((m) => m.ru === d.ru + d.heightRu);
    const below = near.find((m) => m.ru + m.heightRu === d.ru);
    if (above || below) managersOf.set(d.id, { above: above && boxes.get(above.id), below: below && boxes.get(below.id) });
  }
  /** The horizontal manager a port's cable is dressed through: the nearer of the two when there is one on each side. */
  const managerFor = (deviceId: string, y: number): Box3D | undefined => {
    const m = managersOf.get(deviceId);
    if (!m) return undefined;
    if (m.above && m.below) {
      const b = boxes.get(deviceId)!;
      return y >= (b.y0 + b.y1) / 2 ? m.above : m.below;
    }
    return m.above ?? m.below;
  };
  const laneCount = new Map(racks.map((r) => [r.rack.id, { left: 0, right: 0 }]));
  const routes: CableRoute3D[] = [];

  interface Plan {
    conn: Connection;
    pa: Port3D;
    pb: Port3D;
    la: Vec3;
    lb: Vec3;
    ra: RackModel3D;
    rb: RackModel3D;
  }
  // Longer vertical runs take the outer lanes so short runs stay tucked in, as when dressing a rack.
  // Cables to other racks run furthest out.
  const plans = project.connections
    .map((conn): Plan | undefined => {
      const ka = key3d(conn.a.deviceId, conn.a.portId);
      const kb = key3d(conn.b.deviceId, conn.b.portId);
      const pa = ports.get(ka);
      const pb = ports.get(kb);
      if (!pa || !pb || !devById.has(conn.a.deviceId) || !devById.has(conn.b.deviceId)) return undefined;
      const ra = rackById.get(devRack.get(conn.a.deviceId)!.id)!;
      const rb = rackById.get(devRack.get(conn.b.deviceId)!.id)!;
      return { conn, pa, pb, la: localPorts.get(ka)!, lb: localPorts.get(kb)!, ra, rb };
    })
    .filter((x): x is Plan => !!x)
    .sort((x, y) => spanKey(x) - spanKey(y));
  function spanKey(p: Plan) {
    return p.ra === p.rb ? Math.abs(p.la.y - p.lb.y) : 1e9 + p.la.y;
  }

  const out = (local: Vec3, face: Face): Vec3 => ({ ...local, z: local.z + (face === 'rear' ? EXIT_MM : -EXIT_MM) });
  interface Lane {
    cx: number;
    row: number;
  }
  /** Lane in a rack's side manager: its x, and a row that laneZ turns into a depth. */
  const takeLane = (rm: RackModel3D, side: 'left' | 'right'): Lane => {
    const lane = laneCount.get(rm.rack.id)![side]++;
    // Fan cables across the manager: a few across its width, then stacked in depth.
    const perRow = Math.max(1, Math.floor(Math.max(14, rm.dims.sideSpaceMm - 20) / LANE_MM));
    const dx = (lane % perRow) * LANE_MM * (side === 'left' ? -1 : 1);
    return { cx: rm.channelX[side] + dx, row: Math.floor(lane / perRow) };
  };
  /** Depth of a lane row beside a post: from the post out toward the door, then inward up to mid-cabinet, then wrapping. */
  const laneZ = (rm: RackModel3D, face: Face, row: number): number => {
    const sign = face === 'rear' ? 1 : -1;
    const post = rm.postZ[face];
    const mid = (rm.postZ.front + rm.postZ.rear) / 2;
    const outward = Math.max(0, Math.floor(Math.abs(rm.doorZ[face] - post) / LANE_MM));
    const inward = Math.max(0, Math.floor(Math.abs(post - mid) / LANE_MM));
    const r = row % (outward + inward + 1);
    return r <= outward ? post + sign * r * LANE_MM : post - sign * (r - outward) * LANE_MM;
  };
  /**
   * Local path from a port to the side of the rack (port first): out of the port, then either straight across in the
   * channel at port height or down / up into the adjacent horizontal manager and across inside it. Ends at x = cx.
   */
  const toSide = (rm: RackModel3D, deviceId: string, local: Vec3, face: Face, cx: number): Vec3[] => {
    const o = out(local, face);
    const m = managerFor(deviceId, local.y);
    if (m) {
      const my = (m.y0 + m.y1) / 2;
      const mz = (m.z0 + m.z1) / 2;
      return [local, o, { x: o.x, y: my, z: o.z }, { x: o.x, y: my, z: mz }, { x: cx, y: my, z: mz }];
    }
    const ch = rm.channelZ[face];
    return [local, o, { x: o.x, y: o.y, z: ch }, { x: cx, y: o.y, z: ch }];
  };
  /** Local path from a port to its side manager at the post, then up it out of the roof, or down it under the floor (port first). */
  const upToRoof = (rm: RackModel3D, deviceId: string, local: Vec3, face: Face, side: 'left' | 'right', lane?: Lane): Vec3[] => {
    const cx = lane?.cx ?? rm.channelX[side];
    const z = laneZ(rm, face, lane?.row ?? 0);
    const across = toSide(rm, deviceId, local, face, cx);
    const y = across[across.length - 1]!.y;
    return [...across, { x: cx, y, z }, { x: cx, y: underfloor ? rm.floorY : rm.roofY, z }];
  };

  for (const plan of plans) {
    const { conn, pa, pb, la, lb, ra, rb } = plan;
    let points: Vec3[];
    let side: 'left' | 'right';
    let outsideTrayMm = 0;
    let trayIds: string[] = [];
    if (ra === rb) {
      const rm = ra;
      side = (la.x + lb.x) / 2 < RACK_19_MM / 2 ? 'left' : 'right';
      const a1 = out(la, pa.face);
      const b1 = out(lb, pb.face);
      const ma = managerFor(pa.deviceId, la.y);
      const mb = managerFor(pb.deviceId, lb.y);
      let local: Vec3[];
      if (ma && ma === mb) {
        // Both ends dressed through the same horizontal manager: into it, across, and out.
        const my = (ma.y0 + ma.y1) / 2;
        const mz = (ma.z0 + ma.z1) / 2;
        local = [la, a1, { x: a1.x, y: my, z: a1.z }, { x: a1.x, y: my, z: mz }, { x: b1.x, y: my, z: mz }, { x: b1.x, y: my, z: b1.z }, b1, lb];
      } else if (!ma && !mb && pa.deviceId === pb.deviceId && pa.face === pb.face && Math.abs(la.y - lb.y) <= DIRECT_DY_MM) {
        // Short jumper within one device (XFM ISLs, shelf cables): out, across, in. Links between devices are dressed
        // through the side managers however close the ports are.
        local = [la, a1, { x: b1.x, y: a1.y, z: a1.z }, b1, lb];
      } else {
        const lane = takeLane(rm, side);
        const za = laneZ(rm, pa.face, lane.row);
        const zb = laneZ(rm, pb.face, lane.row);
        const legA = toSide(rm, pa.deviceId, la, pa.face, lane.cx);
        const legB = toSide(rm, pb.deviceId, lb, pb.face, lane.cx).reverse();
        const ya = legA[legA.length - 1]!.y;
        const yb = legB[0]!.y;
        // Across to the post, into the lane, up or down the side manager (and along the side between faces), back out.
        local = [...legA, { x: lane.cx, y: ya, z: za }, { x: lane.cx, y: yb, z: za }, { x: lane.cx, y: yb, z: zb }, ...legB];
      }
      points = local.map((v) => world(rm, v));
    } else {
      // Between racks: try each side manager at each end and keep the shortest route.
      let best: { points: Vec3[]; len: number; sa: 'left' | 'right'; sb: 'left' | 'right'; outside: number; trays: string[] } | undefined;
      for (const sa of ['left', 'right'] as const)
        for (const sb of ['left', 'right'] as const) {
          const upA = upToRoof(ra, pa.deviceId, la, pa.face, sa).map((v) => world(ra, v));
          const upB = upToRoof(rb, pb.deviceId, lb, pb.face, sb)
            .map((v) => world(rb, v))
            .reverse();
          const between = betweenRacks(upA[upA.length - 1]!, upB[0]!, roofExit(ra, sa, pa.face), roofExit(rb, sb, pb.face));
          const pts = [...upA, ...between.points, ...upB];
          const len = pathLength(pts);
          if (!best || len < best.len) best = { points: pts, len, sa, sb, outside: between.outsideMm, trays: between.trays };
        }
      // Re-route the winner with its manager lanes, so parallel cables don't overlap.
      const laneA = takeLane(ra, best!.sa);
      const laneB = takeLane(rb, best!.sb);
      const upA = upToRoof(ra, pa.deviceId, la, pa.face, best!.sa, laneA).map((v) => world(ra, v));
      const upB = upToRoof(rb, pb.deviceId, lb, pb.face, best!.sb, laneB)
        .map((v) => world(rb, v))
        .reverse();
      const between = betweenRacks(upA[upA.length - 1]!, upB[0]!, roofExit(ra, best!.sa, pa.face), roofExit(rb, best!.sb, pb.face));
      points = [...upA, ...between.points, ...upB];
      side = best!.sa;
      outsideTrayMm = between.outsideMm;
      trayIds = between.trays;
    }
    points = dedupe(points);
    const routedMm = pathLength(points);
    const serviceLoopM = [conn.a.deviceId, conn.b.deviceId].filter((id) => slidesOut(devById.get(id)!)).length * SERVICE_LOOP_M;
    const neededM = routedMm / 1000 + slackM + serviceLoopM;
    const c = cableById(conn.cable);
    const ol = c ? orderLength(c.kind, neededM, maxLengthM(c)) : { lengthM: Math.ceil(neededM), tooLong: false };
    const override = conn.lengthM !== undefined && conn.lengthM > 0;
    routes.push({
      connId: conn.id,
      points,
      routedMm,
      neededM,
      lengthM: override ? conn.lengthM! : ol.lengthM,
      override,
      tooLong: override ? conn.lengthM! < neededM - 1e-9 : ol.tooLong,
      side,
      crossRack: ra !== rb,
      outsideTrayMm,
      trayIds,
      underfloor: underfloor && ra !== rb,
      serviceLoopM,
    });
  }

  /**
   * World path between two rack exits (roof, or floor when routing under the floor): via the trays in use when connected, else straight across.
   * `exitA` / `exitB` are the registered exits the cables' lanes belong to; they pick the tray attach points.
   */
  function betweenRacks(a: Vec3, b: Vec3, exitA: Vec3, exitB: Vec3): { points: Vec3[]; outsideMm: number; trays: string[] } {
    const direct = () => {
      // No tray: straight across, loose under the floor or over the top of the tallest rack.
      const y = underfloor ? a.y : Math.max(...racks.map((r) => r.roofY + r.dims.baseMm)) + OVER_TOP_MM;
      return {
        points: [
          { ...a, y },
          { ...b, y },
        ],
        outsideMm: Math.hypot(a.x - b.x, a.z - b.z),
        trays: [],
      };
    };
    if (!graph) return direct();
    const ea = graph.attach({ x: exitA.x, y: exitA.z });
    const eb = graph.attach({ x: exitB.x, y: exitB.z });
    if (!ea || !eb) return direct();
    const route = graph.path(ea.node, eb.node);
    if (!route) return direct();
    const n = (i: number) => graph.nodes[i]!;
    const first = n(route.nodes[0]!);
    const last = n(route.nodes[route.nodes.length - 1]!);
    const points: Vec3[] = [
      { x: a.x, y: first.y, z: a.z },
      ...route.nodes.map((i) => ({ x: n(i).p.x, y: n(i).y, z: n(i).p.y })),
      { x: b.x, y: last.y, z: b.z },
    ];
    const trays: string[] = [];
    for (const i of route.nodes) if (trays[trays.length - 1] !== n(i).trayId) trays.push(n(i).trayId);
    return { points, outsideMm: ea.distMm + eb.distMm, trays };
  }

  // Keep the project's connection order for consumers.
  const order = new Map(project.connections.map((c, i) => [c.id, i]));
  routes.sort((x, y) => order.get(x.connId)! - order.get(y.connId)!);
  return { racks, rackById, boxes, ports, routes, trays, trayJoins: trayJoins(trays), slackM };
}

/** Lengths keyed by connection id, for the port map, BOM and issues. */
export function cableLengths(project: Model3DInput): Map<string, CableRoute3D> {
  return new Map(computeModel3D(project).routes.map((r) => [r.connId, r]));
}
