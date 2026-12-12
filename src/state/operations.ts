/**
 * Pure project transformations used by the store. Each takes a mutable draft
 * (already cloned by the store) so they are easy to unit test.
 */

import { cable as cableById } from '../catalog/media';
import { chooseBreakoutMedia, chooseMedia } from '../cabling/media';
import { isBreakoutPair, portsCompatible } from '../cabling/autocable';
import { portKey, resolveEndpoint, validateConnection } from '../cabling/validate';
import { DEFAULT_CABLE_MANAGER, isCableManager } from '../catalog/devices';
import { createCatalogDevice, createPureDevice, nextDeviceName, pureDefaultName } from '../model/factory';
import { uid } from '../model/ids';
import { findFreeRu, isRangeFree } from '../model/rack';
import type { PureFetchResult } from '../pure/client';
import { rackDims } from '../model/physical';
import { DEFAULT_UNDERFLOOR_TRAY_DEPTH_MM, defaultTrayHeightMm, devicesInRack, newRack, nextRackName, nextRackPlacement, nextTrayName } from '../model/racks';
import type { CableTray, CategoryId, Connection, Device, Endpoint, FloorPoint, PortDef, Project, Rack } from '../model/types';

export function inferCategory(a: PortDef, b: PortDef): CategoryId {
  const ports = [a, b];
  if (ports.some((p) => p.protocol === 'fc')) return 'fc';
  if (ports.some((p) => p.protocol === 'sas') || ports.some((p) => p.services.includes('shelf'))) return 'shelf';
  if (ports.some((p) => p.services.includes('chassis uplink') || p.services.includes('Cross Connect'))) return 'uplink';
  if (ports.some((p) => p.services[0] === 'replication')) return 'replication';
  if (ports.some((p) => p.cage === 'rj45' && p.services.includes('management'))) return 'mgmt';
  if (ports.every((p) => p.cage === 'rj45')) return 'mgmt';
  return 'eth';
}

/** Connections using a port. */
export function connectionsAt(project: Project, deviceId: string, portId: string): { conn: Connection; end: 'a' | 'b' }[] {
  const out: { conn: Connection; end: 'a' | 'b' }[] = [];
  for (const conn of project.connections) {
    if (conn.a.deviceId === deviceId && conn.a.portId === portId) out.push({ conn, end: 'a' });
    if (conn.b.deviceId === deviceId && conn.b.portId === portId) out.push({ conn, end: 'b' });
  }
  return out;
}

/** Re-pick optics and cable for a connection from its current ports. */
export function applyDefaultMedia(project: Project, conn: Connection): void {
  const ra = resolveEndpoint(project, conn.a);
  const rb = resolveEndpoint(project, conn.b);
  if (!ra || !rb) return;
  const opts = project.autoOptions;
  const breakoutAtB = conn.b.lane !== undefined || isBreakoutPair(ra.port, rb.port);
  const breakoutAtA = conn.a.lane !== undefined || isBreakoutPair(rb.port, ra.port);
  if (breakoutAtB) {
    const m = chooseBreakoutMedia(ra.port, rb.port, opts);
    conn.a = { ...conn.a, optic: m.opticA };
    delete conn.a.lane;
    conn.b = { ...conn.b, optic: m.opticB, lane: conn.b.lane ?? nextFreeLane(project, conn.b, conn.id) };
    conn.cable = m.cable;
  } else if (breakoutAtA) {
    const m = chooseBreakoutMedia(rb.port, ra.port, opts);
    conn.b = { ...conn.b, optic: m.opticA };
    delete conn.b.lane;
    conn.a = { ...conn.a, optic: m.opticB, lane: conn.a.lane ?? nextFreeLane(project, conn.a, conn.id) };
    conn.cable = m.cable;
  } else {
    const m = chooseMedia(ra.port, rb.port, opts);
    conn.a = { deviceId: conn.a.deviceId, portId: conn.a.portId, optic: m.opticA };
    conn.b = { deviceId: conn.b.deviceId, portId: conn.b.portId, optic: m.opticB };
    conn.cable = m.cable;
  }
}

function nextFreeLane(project: Project, ep: Endpoint, ignoreId: string): number {
  const used = new Set(
    connectionsAt(project, ep.deviceId, ep.portId)
      .filter((u) => u.conn.id !== ignoreId)
      .map((u) => u.conn[u.end].lane)
      .filter((l): l is number => l !== undefined),
  );
  for (let l = 1; l <= 8; l++) if (!used.has(l)) return l;
  return 1;
}

export function createConnection(project: Project, a: { deviceId: string; portId: string }, b: { deviceId: string; portId: string }): Connection | undefined {
  const ra = resolveEndpoint(project, { ...a, optic: null });
  const rb = resolveEndpoint(project, { ...b, optic: null });
  if (!ra || !rb) return undefined;
  // Convention: storage (Pure) side is end A.
  const swap = rb.device.kind === 'pure' && ra.device.kind !== 'pure';
  const [ea, eb, pa, pb] = swap ? [b, a, rb.port, ra.port] : [a, b, ra.port, rb.port];
  const conn: Connection = {
    id: uid('c'),
    a: { ...ea, optic: null },
    b: { ...eb, optic: null },
    cable: 'cat6',
    category: inferCategory(pa, pb),
    auto: false,
  };
  applyDefaultMedia(project, conn);
  return conn;
}

/**
 * Move one end of a connection to another port. If the target port is used by
 * another (non-breakout) connection, the two connections swap ports. Media is
 * re-picked when the new port needs different hardware.
 */
export function moveEndpoint(project: Project, connId: string, end: 'a' | 'b', target: { deviceId: string; portId: string }): void {
  const conn = project.connections.find((c) => c.id === connId);
  if (!conn) return;
  const from = { deviceId: conn[end].deviceId, portId: conn[end].portId };
  if (from.deviceId === target.deviceId && from.portId === target.portId) return;

  const occupants = connectionsAt(project, target.deviceId, target.portId).filter((u) => u.conn.id !== connId);
  for (const occ of occupants) {
    occ.conn[occ.end] = { ...occ.conn[occ.end], deviceId: from.deviceId, portId: from.portId };
    occ.conn.auto = false;
    repickMedia(project, occ.conn, occ.end);
  }
  conn[end] = { ...conn[end], deviceId: target.deviceId, portId: target.portId };
  conn.auto = false;
  repickMedia(project, conn, end);
}

const hasErrors = (project: Project, conn: Connection) => validateConnection(project, conn).some((f) => f.severity === 'error');

/**
 * After `moved` changed ports, re-pick media only if the current media no longer
 * fits — and keep the optic the user chose on the end that did not move
 * whenever it still works with the new media.
 */
function repickMedia(project: Project, conn: Connection, moved: 'a' | 'b'): void {
  if (!hasErrors(project, conn)) return;
  const fixed = moved === 'a' ? 'b' : 'a';
  const keptOptic = conn[fixed].optic;
  applyDefaultMedia(project, conn);
  if (conn[fixed].optic === keptOptic) return;
  const picked = conn[fixed].optic;
  conn[fixed] = { ...conn[fixed], optic: keptOptic };
  if (hasErrors(project, conn)) conn[fixed] = { ...conn[fixed], optic: picked };
}

export function deleteDevice(project: Project, deviceId: string): void {
  project.devices = project.devices.filter((d) => d.id !== deviceId);
  project.connections = project.connections.filter((c) => c.a.deviceId !== deviceId && c.b.deviceId !== deviceId);
}

/** Add an empty rack next to the existing ones (same size and height as the last rack). */
export function addRack(project: Project, at?: Pick<Rack, 'x' | 'y' | 'rotation'>): Rack {
  const last = project.racks[project.racks.length - 1];
  const size = last ? rackDims(last) : undefined;
  const rack: Rack = { ...newRack(nextRackName(project.racks)), ...(at ?? nextRackPlacement(project.racks, size?.widthMm, size?.depthMm)) };
  if (last) {
    // Same cabinet as the last rack: height, size, vendor model and rail positions.
    rack.heightRu = last.heightRu;
    for (const k of ['model', 'widthMm', 'depthMm', 'railDepthMm', 'frontSetbackMm'] as const) if (last[k] !== undefined) Object.assign(rack, { [k]: last[k] });
  }
  project.racks.push(rack);
  return rack;
}

/** Delete a rack with its devices and their cables. The last rack can't be deleted. */
export function deleteRack(project: Project, rackId: string): boolean {
  if (project.racks.length <= 1 || !project.racks.some((r) => r.id === rackId)) return false;
  for (const d of devicesInRack(project, rackId)) deleteDevice(project, d.id);
  project.racks = project.racks.filter((r) => r.id !== rackId);
  return true;
}

export function addTray(project: Project, points: FloorPoint[]): CableTray {
  const tray: CableTray = {
    id: uid('tray'),
    name: nextTrayName(project.trays),
    points: points.map((q) => ({ x: Math.round(q.x), y: Math.round(q.y) })),
    heightMm: defaultTrayHeightMm(project.racks),
    widthMm: 300,
  };
  // New trays go where the project runs its cables.
  if (project.cableRoute === 'underfloor') {
    tray.level = 'underfloor';
    tray.heightMm = DEFAULT_UNDERFLOOR_TRAY_DEPTH_MM;
  }
  project.trays.push(tray);
  return tray;
}

/** After replacing a device's ports (model change / reload), drop links to ports that no longer exist. */
export function pruneDanglingConnections(project: Project): number {
  const before = project.connections.length;
  project.connections = project.connections.filter((c) => resolveEndpoint(project, c.a) && resolveEndpoint(project, c.b));
  return before - project.connections.length;
}

export type PortState = 'free' | 'used' | 'compatible' | 'swap' | 'incompatible';

/** How suitable is `target` as the new home for `end` of `conn` (for drag highlighting)? */
export function moveTargetState(project: Project, conn: Connection, end: 'a' | 'b', target: { device: Device; port: PortDef }): PortState {
  const other = resolveEndpoint(project, conn[end === 'a' ? 'b' : 'a']);
  if (!other) return 'incompatible';
  if (target.device.id === other.device.id && target.port.id === other.port.id) return 'incompatible';
  const occupied = connectionsAt(project, target.device.id, target.port.id).filter((u) => u.conn.id !== conn.id);
  if (!portsCompatible(other.port, target.port)) return 'incompatible';
  // A swap moves the occupant to our old port: it must fit there too.
  const here = resolveEndpoint(project, conn[end]);
  for (const occ of occupied) {
    const occOther = resolveEndpoint(project, occ.conn[occ.end === 'a' ? 'b' : 'a']);
    if (here && occOther && !portsCompatible(occOther.port, here.port)) return 'incompatible';
  }
  return occupied.length ? 'swap' : 'compatible';
}

export function isPortUsed(project: Project, deviceId: string, portId: string): boolean {
  const k = portKey(deviceId, portId);
  return project.connections.some((c) => portKey(c.a.deviceId, c.a.portId) === k || portKey(c.b.deviceId, c.b.portId) === k);
}

export function isBreakout(conn: Connection): boolean {
  return !!cableById(conn.cable)?.breakoutLanes;
}

/**
 * Add a Pure system fetched from purerackdiagram to a rack (or to a new rack, `'new'`), at the
 * highest free space. Returns the device, or why it can't be placed.
 */
export function addPureSystem(project: Project, r: PureFetchResult, rackId: string | 'new'): { device: Device } | { error: string } {
  const rack = rackId === 'new' ? addRack(project) : (project.racks.find((x) => x.id === rackId) ?? project.racks[0]!);
  if (rackId === 'new') rack.heightRu = Math.max(rack.heightRu, r.source.ru);
  const ru = findFreeRu(devicesInRack(project, rack.id), r.source.ru, rack.heightRu, { fromTop: true });
  if (ru === undefined) return { error: `No free ${r.source.ru}U space in ${rack.name}.` };
  const name = pureDefaultName(
    r.source.model,
    project.devices.map((d) => d.name),
  );
  const device = createPureDevice(r, name, ru, rack.id);
  project.devices.push(device);
  return { device };
}

/** Add a 1U horizontal cable manager directly above or below a device, on the rails of its port face. */
export function addCableManager(project: Project, deviceId: string, where: 'above' | 'below'): { device: Device } | { error: string } {
  const host = project.devices.find((d) => d.id === deviceId);
  if (!host) return { error: 'That device is no longer in the project.' };
  if (isCableManager(host)) return { error: 'Choose a switch, panel or storage system to add a cable manager to.' };
  const rack = project.racks.find((r) => r.id === host.rackId) ?? project.racks[0]!;
  const ru = where === 'above' ? host.ru + host.heightRu : host.ru - 1;
  if (!isRangeFree(devicesInRack(project, rack.id), ru, 1, rack.heightRu)) {
    return { error: `U${ru} ${where} ${host.name} is not free. Move ${host.name} or the device next to it first.` };
  }
  const names = project.devices.map((d) => d.name);
  const base = `HCM-${host.name}`;
  const name = names.some((n) => n.toLowerCase() === base.toLowerCase()) ? nextDeviceName(base, names) : base;
  const device = createCatalogDevice(DEFAULT_CABLE_MANAGER, name, ru, 'other', rack.id);
  device.portsFace = host.portsFace;
  project.devices.push(device);
  return { device };
}
