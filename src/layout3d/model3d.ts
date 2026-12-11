/**
 * Physical 3D model of the rack and its cabling, in millimetres.
 *
 * Coordinates: x runs left to right as seen from the FRONT (x = 0 is the left
 * edge of the 19" opening, x = RACK_19_MM the right edge); y runs up from the
 * bottom of U1; z runs from the front rail (z = 0) toward the rear.
 *
 * Cable routes model how a rack is actually dressed: a cable leaves its port
 * straight out of the faceplate, runs sideways at port height to the vertical
 * cable manager on the nearer side of the rack, travels up or down it (and
 * along the side of the rack when the two ends are on different faces), then
 * comes back in to the other port. Short hops between nearby ports on the same
 * face go direct. Lengths are the routed path plus a service-loop allowance,
 * rounded up to the next standard length for the cable kind.
 *
 * Pure and React-free so it can be unit tested and reused by the port map / BOM.
 */

import { cable as cableById } from '../catalog/media';
import { maxLengthM, orderLength } from '../cabling/lengths';
import { MM_PER_U, RACK_19_MM, deviceDepthMm, deviceMount, rackDims, type RackDims } from '../model/physical';
import { RACK_WIDTH, RU_HEIGHT, type Connection, type Device, type Face, type PortDef, type Project } from '../model/types';

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface Box3D {
  deviceId: string;
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  /** Front and rear face planes. */
  z0: number;
  z1: number;
}

export interface Port3D {
  deviceId: string;
  portId: string;
  pos: Vec3;
  face: Face;
}

export interface CableRoute3D {
  connId: string;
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
}

export interface Rack3D {
  dims: RackDims;
  boxes: Map<string, Box3D>;
  ports: Map<string, Port3D>;
  routes: CableRoute3D[];
  /** z of the cable path behind the rear rails and in front of the front rails. */
  channelZ: Record<Face, number>;
  /** x of the vertical cable managers. */
  channelX: Record<'left' | 'right', number>;
}

const SX = RACK_19_MM / RACK_WIDTH;
const SY = MM_PER_U / RU_HEIGHT;
/** How far a cable comes straight out of a port before turning. */
const EXIT_MM = 45;
/** Spacing between parallel cables in a cable manager. */
const LANE_MM = 7;
/** Ports this close vertically on the same face are cabled directly, not via the side managers. */
const DIRECT_DY_MM = 3 * MM_PER_U;

export const key3d = (deviceId: string, portId: string) => `${deviceId}::${portId}`;

export function deviceBox(d: Device, dims: RackDims): Box3D {
  const depth = deviceDepthMm(d);
  const mount = deviceMount(d);
  const z0 = mount === 'front' ? 0 : dims.railDepthMm - depth;
  const y0 = (d.ru - 1) * MM_PER_U;
  return { deviceId: d.id, x0: 0, x1: RACK_19_MM, y0, y1: y0 + d.heightRu * MM_PER_U, z0, z1: z0 + depth };
}

/** Port position on its face. Rear images are drawn as seen from behind, so x is mirrored. */
export function portPosition(d: Device, p: PortDef, box: Box3D): Vec3 {
  const xImg = ((RACK_WIDTH - d.width) / 2 + p.x) * SX;
  const x = d.portsFace === 'rear' ? RACK_19_MM - xImg : xImg;
  const y = box.y1 - p.y * SY;
  const z = d.portsFace === 'rear' ? box.z1 : box.z0;
  return { x, y, z };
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

export function computeRack3D(project: Pick<Project, 'rack' | 'devices' | 'connections'>): Rack3D {
  const dims = rackDims(project.rack);
  const boxes = new Map<string, Box3D>();
  const ports = new Map<string, Port3D>();
  for (const d of project.devices) {
    const box = deviceBox(d, dims);
    boxes.set(d.id, box);
    for (const p of d.ports) ports.set(key3d(d.id, p.id), { deviceId: d.id, portId: p.id, pos: portPosition(d, p, box), face: d.portsFace });
  }

  // Horizontal cable paths run just outside the outermost faceplate on each face, inside the doors.
  let rearFace = dims.railDepthMm;
  let frontFace = 0;
  for (const d of project.devices) {
    const b = boxes.get(d.id)!;
    if (d.portsFace === 'rear') rearFace = Math.max(rearFace, b.z1);
    else frontFace = Math.min(frontFace, b.z0);
  }
  const rearDoor = dims.depthMm - 100 - 20;
  const channelZ: Record<Face, number> = {
    rear: Math.min(rearFace + EXIT_MM + 20, rearDoor),
    front: Math.max(frontFace - EXIT_MM - 20, -100 + 20),
  };
  // Vertical managers sit in the side space; in a narrow (600 mm) rack that's the gap beside the rails.
  const inset = Math.max(12, Math.min(dims.sideSpaceMm / 2, 70));
  const channelX = { left: -inset, right: RACK_19_MM + inset };

  const devById = new Map(project.devices.map((d) => [d.id, d]));
  const laneCount = { left: 0, right: 0 };
  const routes: CableRoute3D[] = [];

  // Longer vertical runs take the outer lanes so short runs stay tucked in, as when dressing a rack.
  const plans = project.connections
    .map((conn) => {
      const pa = ports.get(key3d(conn.a.deviceId, conn.a.portId));
      const pb = ports.get(key3d(conn.b.deviceId, conn.b.portId));
      return pa && pb && devById.has(conn.a.deviceId) && devById.has(conn.b.deviceId) ? { conn, pa, pb } : undefined;
    })
    .filter((x): x is { conn: Connection; pa: Port3D; pb: Port3D } => !!x)
    .sort((x, y) => Math.abs(x.pa.pos.y - x.pb.pos.y) - Math.abs(y.pa.pos.y - y.pb.pos.y));

  for (const { conn, pa, pb } of plans) {
    const side: 'left' | 'right' = (pa.pos.x + pb.pos.x) / 2 < RACK_19_MM / 2 ? 'left' : 'right';
    const out = (p: Port3D): Vec3 => ({ ...p.pos, z: p.pos.z + (p.face === 'rear' ? EXIT_MM : -EXIT_MM) });
    const a1 = out(pa);
    const b1 = out(pb);
    let points: Vec3[];
    if (pa.face === pb.face && Math.abs(pa.pos.y - pb.pos.y) <= DIRECT_DY_MM) {
      // Short hop on the same face: out, across, in.
      points = [pa.pos, a1, { x: b1.x, y: a1.y, z: a1.z }, b1, pb.pos];
    } else {
      const lane = laneCount[side]++;
      // Fan cables across the manager: a few across its width, then stacked in depth.
      const perRow = Math.max(1, Math.floor(Math.max(14, dims.sideSpaceMm - 20) / LANE_MM));
      const dx = (lane % perRow) * LANE_MM * (side === 'left' ? -1 : 1);
      const dz = Math.floor(lane / perRow) * LANE_MM;
      const cx = channelX[side] + dx;
      const za = channelZ[pa.face] + (pa.face === 'rear' ? dz : -dz);
      const zb = channelZ[pb.face] + (pb.face === 'rear' ? dz : -dz);
      points = [
        pa.pos,
        a1,
        { x: a1.x, y: a1.y, z: za },
        { x: cx, y: a1.y, z: za },
        { x: cx, y: b1.y, z: za },
        { x: cx, y: b1.y, z: zb },
        { x: b1.x, y: b1.y, z: zb },
        b1,
        pb.pos,
      ];
    }
    points = dedupe(points);
    const routedMm = pathLength(points);
    const neededM = routedMm / 1000 + dims.slackM;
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
    });
  }
  // Keep the project's connection order for consumers.
  const order = new Map(project.connections.map((c, i) => [c.id, i]));
  routes.sort((x, y) => order.get(x.connId)! - order.get(y.connId)!);
  return { dims, boxes, ports, routes, channelZ, channelX };
}

/** Lengths keyed by connection id, for the port map, BOM and issues. */
export function cableLengths(project: Pick<Project, 'rack' | 'devices' | 'connections'>): Map<string, CableRoute3D> {
  return new Map(computeRack3D(project).routes.map((r) => [r.connId, r]));
}
