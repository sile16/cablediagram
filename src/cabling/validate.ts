/**
 * Link validation: physical fit (cage / optic / cable end), media type,
 * speed and protocol agreement, breakout lane usage and port double-booking.
 */

import {
  BASE_T_REACH_M,
  cable as cableById,
  cableEndFor,
  describeEnd,
  formFactorFits,
  gradeLabel,
  isPluggableCage,
  optic as opticById,
  reachLabel,
  speedValue,
  type Cable,
  type Optic,
} from '../catalog/media';
import { cableLengths } from '../layout3d/model3d';
import { deviceDepthMm, deviceMount, rackDims } from '../model/physical';
import { rackModel } from '../catalog/racks';
import { footprint, rackOf, trayInUse } from '../model/racks';
import type { Connection, Device, Endpoint, PortDef, Project } from '../model/types';
import { formatLength } from './lengths';

export type Severity = 'error' | 'warning';

export interface Issue {
  severity: Severity;
  message: string;
  connectionId?: string;
  deviceId?: string;
  portId?: string;
  /** Floor-plan issues: the rack to select there. */
  rackId?: string;
  /** Every cable a grouped issue is about (counted on each cable's hover tip). */
  connectionIds?: string[];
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

/**
 * The shortest reach that limits a link: each end's optic on this cable grade, or the twisted-pair
 * limit between two native RJ45 ports at their common speed.
 */
function reachLimit(project: Pick<Project, 'devices'>, conn: Connection, c: Cable): { m: number; what: string } | undefined {
  if (!c.grade) return undefined;
  const grade = gradeLabel(c.grade);
  let best: { m: number; what: string } | undefined;
  const consider = (m: number | undefined, what: string) => {
    if (m !== undefined && (!best || m < best.m)) best = { m, what };
  };
  for (const ep of [conn.a, conn.b]) {
    const o = opticById(ep.optic);
    if (o) consider(o.reachM[c.grade], `${o.phy} on ${grade}`);
  }
  const ra = resolveEndpoint(project, conn.a);
  const rb = resolveEndpoint(project, conn.b);
  if (ra?.port.cage === 'rj45' && rb?.port.cage === 'rj45') {
    const top = (p: PortDef) => Math.max(0, ...p.speeds.map(speedValue));
    const speed = Math.min(top(ra.port), top(rb.port));
    const key = Object.keys(BASE_T_REACH_M).find((k) => speedValue(k) === speed);
    if (key) consider(BASE_T_REACH_M[key]![c.grade], `${speed === 0.1 ? '100BASE-TX' : speed === 1 ? '1000BASE-T' : `${speed}GBASE-T`} on ${grade}`);
  }
  return best;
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
    const kind = (m: string) => (m === 'MMF' ? 'multimode' : 'single-mode');
    out.err(`${where}: ${o.label} needs ${kind(o.media)} fiber but ${c.label} is ${kind(c.media)}.`);
  } else if (c.grade && o.reachM[c.grade] === undefined && Object.keys(o.reachM).length) {
    out.err(`${where}: ${o.label} is not specified over ${gradeLabel(c.grade)} (${reachLabel(o)}).`);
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

  // The optics at the two ends must be the same type (SR with SR, LR with LR); a breakout's legs use the trunk optic's peer.
  if (pa !== 'passive' && pb !== 'passive') {
    const oa = opticById(conn.a.optic);
    const ob = opticById(conn.b.optic);
    if (oa && ob) {
      const [trunk, leg] = c.breakoutLanes ? (aTrunk ? [oa, ob] : [ob, oa]) : [undefined, undefined];
      if (trunk && leg) {
        const peer = opticById(trunk.breakoutPeer);
        if (peer && peer.phy !== leg.phy) out.err(`Optics don't match: ${trunk.label} breaks out to ${peer.phy}, but the lane end has ${leg.phy}.`);
      } else if (oa.phy !== ob.phy) {
        out.err(`Optics don't match: ${oa.phy} at end A, ${ob.phy} at end B.`);
      }
    }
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
  const cableName = (connId: string): string => {
    const c = project.connections.find((x) => x.id === connId);
    const a = c && resolveEndpoint(project, c.a);
    const b = c && resolveEndpoint(project, c.b);
    return a && b ? `${endLabel(a)} → ${endLabel(b)}` : 'Cable';
  };
  const noTray: string[] = [];
  const under = project.cableRoute === 'underfloor';
  for (const [connId, r] of lengths) {
    if (r.crossRack && r.trayIds.length === 0) noTray.push(connId);
    // A tray over the middle of two deep racks leaves ~0.5 m at each end; more means the tray doesn't reach the racks.
    else if (r.crossRack && r.outsideTrayMm > 2000) {
      issues.push({
        severity: 'warning',
        connectionId: connId,
        message: `${cableName(connId)} runs ${(r.outsideTrayMm / 1000).toFixed(1)} m outside a cable tray; extend ${under ? 'an under-floor tray beneath' : 'a tray over'} both racks.`,
      });
    }
    const conn = project.connections.find((x) => x.id === connId);
    const c = cableById(conn?.cable);
    const limit = conn && c && reachLimit(project, conn, c);
    const runM = r.override ? r.lengthM : r.neededM;
    if (limit && runM > limit.m) {
      issues.push({
        severity: 'warning',
        connectionId: connId,
        message: `${cableName(connId)}: about ${runM.toFixed(1)} m, beyond the ${limit.m} m reach of ${limit.what}. Use a better fiber grade, a longer-reach optic, or move the devices closer.`,
      });
    }
    if (!r.tooLong) continue;
    const advice =
      c?.kind === 'fiber'
        ? 'order a custom length or add a patch panel'
        : c?.kind === 'aoc'
          ? 'use optics and fiber instead'
          : 'use optics and fiber or an AOC instead';
    issues.push({
      severity: 'warning',
      connectionId: connId,
      message: r.override
        ? `${cableName(connId)}: ${formatLength(r.lengthM)} is shorter than the estimated run of ${r.neededM.toFixed(1)} m.`
        : `${cableName(connId)}: ${c?.label ?? 'cable'} needs about ${r.neededM.toFixed(1)} m, longer than the longest standard ${formatLength(r.lengthM)}; ${advice}.`,
    });
  }
  if (noTray.length) {
    const first = project.connections.find((x) => x.id === noTray[0]);
    const dev = first && project.devices.find((d) => d.id === first.a.deviceId);
    const n = noTray.length;
    const what = n === 1 ? `${cableName(noTray[0]!)} runs` : `${n} cables run`;
    issues.push({
      severity: 'warning',
      rackId: dev?.rackId,
      connectionIds: noTray,
      message: under
        ? project.trays.some((t) => trayInUse(t, project.cableRoute))
          ? `${what} between racks that no connected under-floor tray links, so ${n === 1 ? 'it lies' : 'they lie'} loose under the floor. Extend or join the under-floor trays on the Floor plan (tray ends within 0.6 m join).`
          : `${what} between racks with no under-floor cable tray, so ${n === 1 ? 'it lies' : 'they lie'} loose under the floor. Add an under-floor tray on the Floor plan.`
        : project.trays.some((t) => trayInUse(t, project.cableRoute))
          ? `${what} between racks that no connected cable tray links, so ${n === 1 ? 'it is' : 'they are'} routed straight over the top. Extend or join the trays on the Floor plan (tray ends within 0.6 m join).`
          : `${what} between racks with no cable tray, so ${n === 1 ? 'it is' : 'they are'} routed straight over the top. Add a tray on the Floor plan.`,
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

  // Chassis that don't fit the cabinet's depth (door to door, from the rail they're fixed to).
  for (const d of project.devices) {
    const rack = rackOf(project, d);
    const dims = rackDims(rack);
    const depth = deviceDepthMm(d);
    const front = deviceMount(d) === 'front';
    // Room from the mounting rail to the far door, less ~20 mm for the door itself.
    const room = front ? dims.depthMm - dims.frontSetbackMm - 20 : dims.frontSetbackMm + dims.railDepthMm - 20;
    const maxEq = rackModel(rack.model)?.maxEquipmentDepthMm;
    const where = multi ? ` ${rack.name}` : ' the rack';
    if (depth > room) {
      issues.push({
        severity: 'warning',
        deviceId: d.id,
        message: `${d.name} is ${depth} mm deep but${where} has ${Math.round(room)} mm from its ${front ? 'front' : 'rear'} rail to the ${front ? 'rear' : 'front'} door. Use a deeper rack or move the rails.`,
      });
    } else if (maxEq && depth > maxEq) {
      issues.push({
        severity: 'warning',
        deviceId: d.id,
        message: `${d.name} is ${depth} mm deep; the ${rack.name} cabinet takes equipment up to ${maxEq} mm.`,
      });
    }
  }

  // Trays must clear the top of the racks they pass over.
  for (const t of project.trays.filter((x) => x.level !== 'underfloor'))
    for (const rack of project.racks) {
      const f = footprint(rack);
      const top = rackDims(rack).outerHeightMm;
      if (t.heightMm >= top) continue;
      const over = t.points.some((q, i) => {
        const prev = t.points[i - 1];
        if (!prev) return false;
        const steps = Math.max(1, Math.ceil(Math.hypot(q.x - prev.x, q.y - prev.y) / 25));
        for (let k = 0; k <= steps; k++) {
          const x = prev.x + ((q.x - prev.x) * k) / steps;
          const y = prev.y + ((q.y - prev.y) * k) / steps;
          if (Math.abs(x - rack.x) < f.sx / 2 && Math.abs(y - rack.y) < f.sy / 2) return true;
        }
        return false;
      });
      if (over) {
        issues.push({
          severity: 'warning',
          rackId: rack.id,
          message: `${t.name} runs over ${rack.name} at ${(t.heightMm / 1000).toFixed(2)} m, below the top of the rack (${(top / 1000).toFixed(2)} m). Raise the tray.`,
        });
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
        issues.push({ severity: 'warning', rackId: b.id, message: `${a.name} and ${b.name} overlap on the floor plan.` });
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
