/**
 * Link validation: physical fit (cage / optic / cable end), media type,
 * speed and protocol agreement, breakout lane usage and port double-booking.
 */

import {
  cable as cableById,
  cableEndFor,
  describeEnd,
  formFactorFits,
  isPluggableCage,
  optic as opticById,
  speedValue,
  type Cable,
  type Optic,
} from '../catalog/media';
import { cableLengths } from '../layout3d/model3d';
import { footprint, rackOf } from '../model/racks';
import type { Connection, Device, Endpoint, PortDef, Project } from '../model/types';
import { formatLength } from './lengths';

export type Severity = 'error' | 'warning';

export interface Issue {
  severity: Severity;
  message: string;
  connectionId?: string;
  deviceId?: string;
  portId?: string;
}

export interface Finding {
  severity: Severity;
  message: string;
}

class Findings {
  readonly list: Finding[] = [];
  err(message: string): void {
    this.list.push({ severity: 'error', message });
  }
  warn(message: string): void {
    this.list.push({ severity: 'warning', message });
  }
}

export function portKey(deviceId: string, portId: string): string {
  return `${deviceId}::${portId}`;
}

export interface Resolved {
  device: Device;
  port: PortDef;
}

export function resolveEndpoint(project: Pick<Project, 'devices'>, ep: Endpoint): Resolved | undefined {
  const device = project.devices.find((d) => d.id === ep.deviceId);
  const port = device?.ports.find((p) => p.id === ep.portId);
  return device && port ? { device, port } : undefined;
}

export function portDisplayName(device: Device, port: PortDef): string {
  return device.portLabels[port.id] || port.name;
}

function endLabel(r: Resolved): string {
  return `${r.device.name} ${portDisplayName(r.device, r.port)}`;
}

/** Physical checks for one end of a link. */
function checkEnd(r: Resolved, ep: Endpoint, c: Cable, isTrunk: boolean, isA: boolean, out: Findings): void {
  const { port } = r;
  const where = endLabel(r);
  const end = cableEndFor(c, isTrunk, isA);
  const o = opticById(ep.optic);
  if (ep.optic && !o) out.err(`${where}: unknown optic "${ep.optic}".`);

  if (end.type === 'plug') {
    if (o) out.err(`${where}: ${c.label} has integrated transceivers; remove the ${o.label}.`);
    if (!isPluggableCage(port.cage)) {
      out.err(`${where}: ${port.cage.toUpperCase()} port cannot take a ${describeEnd(end)} plug.`);
    } else if (!formFactorFits(end.formFactor, port.cage)) {
      out.err(`${where}: ${describeEnd(end)} plug does not fit a ${port.cage.toUpperCase()} cage.`);
    } else if (port.speeds.length && !port.speeds.includes(end.speed)) {
      out.warn(`${where}: port does not support ${end.speed.toUpperCase()} (supports ${port.speeds.join('/').toUpperCase()}).`);
    }
    return;
  }

  // Passive connector end (RJ45, LC, MPO, SAS).
  if (port.cage === 'rj45') {
    if (o) out.err(`${where}: RJ45 port takes no optic.`);
    if (end.connector !== 'RJ45') out.err(`${where}: RJ45 port needs an RJ45 cable end, not ${end.connector}.`);
    return;
  }
  if (port.cage === 'sas') {
    if (end.connector !== 'SAS') out.err(`${where}: SAS port needs a SAS cable.`);
    return;
  }
  if (port.cage === 'lc' || port.cage === 'mpo') {
    if (o) out.err(`${where}: patch panel ports take no optic.`);
    const want = port.cage === 'lc' ? ['LC'] : ['MPO-12', 'MPO-16'];
    if (!want.includes(end.connector)) out.err(`${where}: ${port.cage.toUpperCase()} panel port cannot take a ${end.connector} connector.`);
    return;
  }
  // Pluggable cage with a passive cable: needs an optic.
  if (!o) {
    out.err(`${where}: ${port.cage.toUpperCase()} port needs an optic for a ${end.connector} cable.`);
    return;
  }
  if (!formFactorFits(o.formFactor, port.cage)) {
    out.err(`${where}: ${o.label} does not fit a ${port.cage.toUpperCase()} cage.`);
  }
  if (o.connector !== end.connector) {
    out.err(`${where}: ${o.label} has a ${o.connector} connector but the cable end is ${end.connector}.`);
  }
  if (o.media !== 'copper' && c.media !== 'copper' && o.media !== c.media) {
    out.warn(`${where}: ${o.label} is ${o.media} but ${c.label} is ${c.media}.`);
  }
  if (port.protocol !== 'passive' && o.protocol !== port.protocol) {
    out.err(`${where}: ${o.protocol.toUpperCase()} optic in a ${port.protocol.toUpperCase()} port.`);
  }
  if (port.speeds.length && !port.speeds.includes(o.speed)) {
    out.warn(`${where}: port does not support ${o.speed.toUpperCase()} (supports ${port.speeds.join('/').toUpperCase()}).`);
  }
}

/** Effective line rate of one end, for end-to-end speed agreement. */
function endSpeed(ep: Endpoint, c: Cable, isTrunk: boolean, isA: boolean): { speed: string; perLane: boolean } | undefined {
  const end = cableEndFor(c, isTrunk, isA);
  const o: Optic | undefined = opticById(ep.optic);
  if (c.breakoutLanes && isTrunk) {
    if (end.type === 'plug') return { speed: `${speedValue(end.speed) / c.breakoutLanes}g`, perLane: true };
    if (o?.laneSpeed) return { speed: o.laneSpeed, perLane: true };
    return undefined;
  }
  if (end.type === 'plug') return { speed: end.speed, perLane: false };
  return o ? { speed: o.speed, perLane: false } : undefined;
}

export function validateConnection(project: Pick<Project, 'devices'>, conn: Connection): Finding[] {
  const out = new Findings();
  const ra = resolveEndpoint(project, conn.a);
  const rb = resolveEndpoint(project, conn.b);
  if (!ra) out.err('End A refers to a missing device or port.');
  if (!rb) out.err('End B refers to a missing device or port.');
  const c = cableById(conn.cable);
  if (!c) out.err(`Unknown cable type "${conn.cable}".`);
  if (!ra || !rb || !c) return out.list;

  if (ra.device.id === rb.device.id && ra.port.id === rb.port.id) out.err('Both ends are on the same port.');

  const aTrunk = conn.a.lane !== undefined;
  const bTrunk = conn.b.lane !== undefined;
  if (c.breakoutLanes) {
    if (aTrunk === bTrunk) {
      out.err(`${c.label}: set the breakout lane on exactly one end (the ${describeEnd(c.ends[0])} end).`);
      return out.list;
    }
    const lane = (aTrunk ? conn.a.lane : conn.b.lane)!;
    if (lane < 1 || lane > c.breakoutLanes) out.err(`Breakout lane ${lane} is outside 1-${c.breakoutLanes}.`);
  } else if (aTrunk || bTrunk) {
    out.err(`${c.label} is not a breakout cable but a lane is set.`);
  }

  checkEnd(ra, conn.a, c, aTrunk, true, out);
  checkEnd(rb, conn.b, c, bTrunk, false, out);

  // Protocol agreement between active ends.
  const pa = ra.port.protocol;
  const pb = rb.port.protocol;
  if (pa !== 'passive' && pb !== 'passive' && pa !== pb) {
    out.err(`Protocol mismatch: ${pa.toUpperCase()} port connected to ${pb.toUpperCase()} port.`);
  }

  // End-to-end speed (skip when a passive panel is in the middle of the link).
  if (pa !== 'passive' && pb !== 'passive') {
    const sa = endSpeed(conn.a, c, aTrunk, true);
    const sb = endSpeed(conn.b, c, bTrunk, false);
    if (sa && sb && speedValue(sa.speed) !== speedValue(sb.speed)) {
      out.warn(`Speed mismatch: ${sa.speed.toUpperCase()} on end A vs ${sb.speed.toUpperCase()} on end B.`);
    }
  }
  return out.list;
}

/** Map of port -> connections using it. */
export function portUsage(connections: Connection[]): Map<string, { conn: Connection; end: 'a' | 'b' }[]> {
  const m = new Map<string, { conn: Connection; end: 'a' | 'b' }[]>();
  for (const conn of connections) {
    for (const end of ['a', 'b'] as const) {
      const ep = conn[end];
      const k = portKey(ep.deviceId, ep.portId);
      const list = m.get(k) ?? [];
      list.push({ conn, end });
      m.set(k, list);
    }
  }
  return m;
}

export function validateProject(project: Project): Issue[] {
  const issues: Issue[] = [];
  for (const conn of project.connections) {
    for (const f of validateConnection(project, conn)) {
      issues.push({ ...f, connectionId: conn.id });
    }
  }

  // Port occupancy.
  for (const [key, users] of portUsage(project.connections)) {
    if (users.length <= 1) continue;
    const [deviceId, portId] = key.split('::') as [string, string];
    const device = project.devices.find((d) => d.id === deviceId);
    const port = device?.ports.find((p) => p.id === portId);
    const name = device && port ? `${device.name} ${portDisplayName(device, port)}` : key;
    const allTrunk = users.every((u) => u.conn[u.end].lane !== undefined && cableById(u.conn.cable)?.breakoutLanes);
    if (!allTrunk) {
      issues.push({ severity: 'error', message: `${name} has ${users.length} cables plugged into one port.`, deviceId, portId });
      continue;
    }
    const lanes = users.map((u) => u.conn[u.end].lane!);
    const maxLanes = Math.min(...users.map((u) => cableById(u.conn.cable)!.breakoutLanes!));
    if (new Set(lanes).size !== lanes.length) {
      issues.push({ severity: 'error', message: `${name}: two breakout legs use the same lane.`, deviceId, portId });
    }
    if (users.length > maxLanes) {
      issues.push({ severity: 'error', message: `${name}: ${users.length} breakout legs exceed ${maxLanes} lanes.`, deviceId, portId });
    }
    if (new Set(users.map((u) => u.conn.cable)).size > 1) {
      issues.push({ severity: 'error', message: `${name}: breakout legs use different cable types; one breakout cable serves all lanes.`, deviceId, portId });
    }
    if (new Set(users.map((u) => u.conn[u.end].optic ?? '')).size > 1) {
      issues.push({ severity: 'error', message: `${name}: breakout legs specify different optics for the same port.`, deviceId, portId });
    }
  }

  // Cable lengths (estimated from the 3D routing).
  const lengths = cableLengths(project);
  for (const [connId, r] of lengths) {
    // A tray over the middle of two deep racks leaves ~0.5 m at each end; more means the tray doesn't reach the racks.
    if (r.crossRack && (r.trayIds.length === 0 || r.outsideTrayMm > 2000)) {
      issues.push({
        severity: 'warning',
        connectionId: connId,
        message: project.trays.length
          ? `Cable between racks runs ${(r.outsideTrayMm / 1000).toFixed(1)} m outside a cable tray; extend a tray over both racks.`
          : 'Cable between racks has no cable tray; it is routed straight over the top. Add a tray on the Floor plan.',
      });
    }
    if (!r.tooLong) continue;
    const c = cableById(project.connections.find((x) => x.id === connId)?.cable);
    issues.push({
      severity: 'warning',
      connectionId: connId,
      message: r.override
        ? `Cable length ${formatLength(r.lengthM)} is shorter than the estimated run of ${r.neededM.toFixed(1)} m.`
        : `${c?.label ?? 'Cable'} needs about ${r.neededM.toFixed(1)} m, longer than the longest standard ${formatLength(r.lengthM)}; use optics or AOC instead.`,
    });
  }

  // Rack placement.
  const occupied = new Map<string, string>();
  const multi = project.racks.length > 1;
  for (const d of project.devices) {
    const rack = rackOf(project, d);
    if (d.ru < 1 || d.ru + d.heightRu - 1 > rack.heightRu) {
      issues.push({ severity: 'error', message: `${d.name} is outside the ${rack.heightRu}U rack${multi ? ` ${rack.name}` : ''}.`, deviceId: d.id });
    }
    for (let u = d.ru; u < d.ru + d.heightRu; u++) {
      const key = `${rack.id}:${u}`;
      const other = occupied.get(key);
      if (other && other !== d.id) {
        const o = project.devices.find((x) => x.id === other);
        issues.push({ severity: 'error', message: `${d.name} overlaps ${o?.name ?? 'another device'} at U${u}.`, deviceId: d.id });
        break;
      }
      occupied.set(key, d.id);
    }
  }

  // Racks standing in the same floor space.
  for (let i = 0; i < project.racks.length; i++)
    for (let j = i + 1; j < project.racks.length; j++) {
      const a = project.racks[i]!;
      const b = project.racks[j]!;
      const fa = footprint(a);
      const fb = footprint(b);
      // 10 mm tolerance: racks bolted side by side touch.
      if (Math.abs(a.x - b.x) < (fa.sx + fb.sx) / 2 - 10 && Math.abs(a.y - b.y) < (fa.sy + fb.sy) / 2 - 10) {
        issues.push({ severity: 'warning', message: `${a.name} and ${b.name} overlap on the floor plan.` });
      }
    }

  // Unique names (port maps are only useful with unambiguous names).
  const names = new Map<string, number>();
  for (const d of project.devices) names.set(d.name.trim().toLowerCase(), (names.get(d.name.trim().toLowerCase()) ?? 0) + 1);
  for (const d of project.devices) {
    if ((names.get(d.name.trim().toLowerCase()) ?? 0) > 1) {
      issues.push({ severity: 'warning', message: `Device name "${d.name}" is used more than once.`, deviceId: d.id });
    }
  }
  return dedupe(issues);
}

function dedupe(issues: Issue[]): Issue[] {
  const seen = new Set<string>();
  return issues.filter((i) => {
    const k = `${i.severity}|${i.message}|${i.connectionId ?? ''}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}
