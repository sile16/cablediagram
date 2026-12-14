/**
 * Auto-cabling rules for Pure Storage FlashArray / FlashBlade.
 *
 * Rules (applied per Pure device, controllers in natural order):
 *  - Management: the first N management RJ45 ports per controller go to the
 *    management switches. With 1 per controller, ct0 -> switch A and ct1 -> switch B;
 *    with 2 per controller, port 1 -> A and port 2 -> B on every controller.
 *  - Fibre Channel: data FC ports alternate fabric A / B per controller
 *    (ct0.fc0 -> A, ct0.fc1 -> B, ...), going to FC switches or, if there are
 *    none, to patch panels.
 *  - Ethernet data and replication: same A / B alternation onto the data switches.
 *    A 10/25G SFP port uses a QSFP switch port with a 4x breakout when no SFP port is free.
 *  - Shelves: a shelf port "shelfN.ct0.eth0" is cabled to chassis port "ct0.eth0".
 *  - FlashBlade, single chassis: FIOM ports 1-4 alternate data switch A / B
 *    (ETH1 -> A, ETH2 -> B, ...) and each FIOM's management port goes to management.
 *  - FlashBlade with XFMs (multi-chassis, FB-S-MC-Accessory-Kit, 1x100G): each
 *    chassis' FIOM ports go to fixed XFM ports (see `xfmPortFor`), the ISL ports
 *    (ETH31, ETH32) are cabled between the XFM pair, XFM uplinks (ETH21-28) alternate
 *    data switch A / B, and only the XFMs' management ports are cabled: the FIOMs'
 *    are left empty.
 *  - Switch OOB "mgmt0" ports go to the management switches.
 *
 * Connections the user edited (auto=false) are kept. Their ports are never reused,
 * so re-running auto-cabling only adds or replaces the auto-generated links.
 */

import { AUX_SERVICE } from '../catalog/devices';
import { cable as cableById } from '../catalog/media';
import { naturalCompare, uid } from '../model/ids';
import type { AutoCableOptions, CategoryId, Connection, Device, PortDef, Project } from '../model/types';
import { chooseBreakoutMedia, chooseMedia } from './media';
import { portKey } from './validate';

export interface AutoCableResult {
  connections: Connection[];
  notes: string[];
}

class PortAllocator {
  private used = new Set<string>();
  private lanes = new Map<string, Set<number>>();
  /** Breakout signature (cable + trunk optic) per trunk port: all legs must match. */
  private sigs = new Map<string, string>();

  constructor(existing: Connection[]) {
    for (const c of existing) {
      for (const ep of [c.a, c.b]) {
        const k = portKey(ep.deviceId, ep.portId);
        if (ep.lane !== undefined && cableById(c.cable)?.breakoutLanes) {
          const s = this.lanes.get(k) ?? new Set<number>();
          s.add(ep.lane);
          this.lanes.set(k, s);
          this.sigs.set(k, `${c.cable}|${ep.optic ?? ''}`);
        } else {
          this.used.add(k);
        }
      }
    }
  }

  isFree(d: Device, p: PortDef): boolean {
    const k = portKey(d.id, p.id);
    return !this.used.has(k) && !this.lanes.has(k);
  }

  take(d: Device, p: PortDef): void {
    this.used.add(portKey(d.id, p.id));
  }

  /** Next free lane on a breakout port, or undefined. Only ports already used as breakouts or completely free qualify. */
  nextLane(d: Device, p: PortDef, laneCount: number, sig: string): number | undefined {
    const k = portKey(d.id, p.id);
    if (this.used.has(k)) return undefined;
    const existing = this.sigs.get(k);
    if (existing !== undefined && existing !== sig) return undefined;
    const s = this.lanes.get(k) ?? new Set<number>();
    for (let l = 1; l <= laneCount; l++) if (!s.has(l)) return l;
    return undefined;
  }

  hasOpenBreakout(d: Device, p: PortDef, laneCount: number): boolean {
    const k = portKey(d.id, p.id);
    const s = this.lanes.get(k);
    return !!s && s.size > 0 && s.size < laneCount && !this.used.has(k);
  }

  takeLane(d: Device, p: PortDef, lane: number, sig: string): void {
    const k = portKey(d.id, p.id);
    this.sigs.set(k, sig);
    const s = this.lanes.get(k) ?? new Set<number>();
    s.add(lane);
    this.lanes.set(k, s);
  }
}

const primaryService = (p: PortDef) => p.services[0]?.toLowerCase() ?? '';
const hasService = (p: PortDef, s: string) => p.services.some((x) => x.toLowerCase() === s);

export function isMgmtPort(p: PortDef): boolean {
  return p.cage === 'rj45' && hasService(p, 'management') && !hasService(p, 'data');
}

function groupOf(p: PortDef): string {
  return p.group ?? p.name.split('.')[0] ?? '';
}

/** A FlashBlade FIOM port: group "fm0" (single chassis) or "ch2.fm1" (multi-chassis). */
const FIOM_GROUP = /^(?:ch(\d+)\.)?fm(\d+)$/;
const isFiomPort = (p: PortDef) => FIOM_GROUP.test(groupOf(p));

/** Chassis served by the 1x100G kit (FB-S-MC-Accessory-Kit); larger systems use 2x100G splitter cables. */
const XFM_1X100G_MAX_CHASSIS = 5;

/**
 * The XFM port a FIOM port is cabled to, in the 1-5 chassis 1x100G layout of the
 * FlashBlade//S multi-chassis install guide (also the "Multi-Chassis Cabling Assignment
 * Quick Reference"). For chassis N (1-based), FIOM f (1, 2) and FIOM port e (1-4):
 * odd ports go to XFM1 and even ports to XFM2, on XFM port 2N - 2 + f, plus 10 for ports 3 and 4.
 * E.g. CH1.FM1.ETH1 -> XFM1.ETH1, CH1.FM2.ETH1 -> XFM1.ETH2, CH1.FM1.ETH3 -> XFM1.ETH11,
 * CH1.FM1.ETH2 -> XFM2.ETH1. purerackdiagram numbers XFM ports from 0 ("eth0" is ETH1).
 * Returns undefined for ports outside the layout.
 */
export function xfmPortFor(fiomPort: PortDef): { xfm: number; port: string } | undefined {
  const g = FIOM_GROUP.exec(groupOf(fiomPort));
  const e = /\.eth(\d+)$/.exec(fiomPort.name);
  if (!g || !e) return undefined;
  const chassis = Number(g[1] ?? 1);
  const fiom = Number(g[2]) + 1;
  const eth = Number(e[1]);
  if (chassis < 1 || chassis > XFM_1X100G_MAX_CHASSIS || fiom > 2 || eth < 1 || eth > 4) return undefined;
  const xfmEth = 2 * chassis - 2 + fiom + (eth >= 3 ? 10 : 0);
  return { xfm: (eth - 1) % 2, port: `eth${xfmEth - 1}` };
}

/** Ports grouped by controller / module, groups and ports in natural order. */
function byController(ports: PortDef[]): PortDef[][] {
  const m = new Map<string, PortDef[]>();
  for (const p of ports) {
    const g = groupOf(p);
    m.set(g, [...(m.get(g) ?? []), p]);
  }
  return [...m.keys()].sort(naturalCompare).map((g) => m.get(g)!.sort((a, b) => naturalCompare(a.name, b.name)));
}

function limit<T>(list: T[], n: number): T[] {
  return n > 0 ? list.slice(0, n) : list;
}

interface Placement {
  port: PortDef;
  lane?: number;
  tier: number;
}

/** Ports of `target` that `src` can plug into, best tier first. */
function breakoutSig(src: PortDef, tp: PortDef, opts: AutoCableOptions): string {
  const m = chooseBreakoutMedia(src, tp, opts);
  return `${m.cable}|${m.opticB ?? ''}`;
}

function findTargetPort(target: Device, src: PortDef, alloc: PortAllocator, purpose: 'mgmt' | 'data', opts: AutoCableOptions): Placement | undefined {
  const candidates: Placement[] = [];
  for (const tp of target.ports) {
    // A switch's own OOB port and its auxiliary ports are never targets.
    if (target.kind === 'catalog' && (tp.id === 'mgmt0' || tp.services.includes(AUX_SERVICE))) continue;
    const tier = compatTier(src, tp, purpose);
    if (tier === undefined) continue;
    if (tier === 3) {
      // Breakout onto a QSFP-family port: as many lanes as the breakout cable has legs.
      const lanes = Math.min(tp.lanes ?? 4, cableById(chooseBreakoutMedia(src, tp, opts).cable)?.breakoutLanes ?? 4);
      const lane = alloc.nextLane(target, tp, lanes, breakoutSig(src, tp, opts));
      if (lane === undefined) continue;
      // Prefer finishing an open breakout before starting a new one.
      const t = alloc.hasOpenBreakout(target, tp, lanes) ? 2.5 : 3;
      candidates.push({ port: tp, lane, tier: t });
    } else if (alloc.isFree(target, tp)) {
      candidates.push({ port: tp, tier });
    }
  }
  candidates.sort((a, b) => a.tier - b.tier || target.ports.indexOf(a.port) - target.ports.indexOf(b.port));
  return candidates[0];
}

const hasSpeed = (p: PortDef, s: string) => p.speeds.some((x) => x.toLowerCase() === s);

/** An RJ45 port and an SFP port that can run 10GBASE-T together (10G SFP+ with a 10GBASE-T module). */
function runs10gBaseT(rj45: PortDef, sfp: PortDef): boolean {
  return rj45.protocol === 'eth' && sfp.protocol === 'eth' && hasSpeed(rj45, '10g') && hasSpeed(sfp, '10g');
}

/** Whether a link between two ports is management (RJ45 at 1G) or data. RJ45 ports that run 10G are data ports. */
export function linkPurpose(p: PortDef, q: PortDef): 'mgmt' | 'data' {
  if (p.cage !== 'rj45' && q.cage !== 'rj45') return 'data';
  const [rj, other] = p.cage === 'rj45' ? [p, q] : [q, p];
  return other.cage === 'sfp' && runs10gBaseT(rj, other) && !isMgmtPort(rj) ? 'data' : 'mgmt';
}

/** Is `multi` -> `single` a breakout (one lane of a multi-lane port)? */
export function isBreakoutPair(multi: PortDef, single: PortDef): boolean {
  return compatTier(multi, single, 'data') === 3;
}

/**
 * Compatibility tier of plugging `src` into `tp`:
 * 1 = natural fit, 2 = works with an adapter optic, 3 = breakout lane, undefined = no.
 */
export function compatTier(src: PortDef, tp: PortDef, purpose: 'mgmt' | 'data'): number | undefined {
  if (tp.protocol === 'passive') {
    if (src.cage === 'rj45') return tp.cage === 'rj45' ? 1 : undefined;
    if (src.cage === 'sfp') return tp.cage === 'lc' ? 1 : undefined;
    if (src.cage === 'qsfp' || src.cage === 'qsfpdd' || src.cage === 'osfp') return tp.cage === 'mpo' ? 1 : tp.cage === 'lc' ? 2 : undefined;
    return undefined;
  }
  if (src.protocol !== tp.protocol && src.protocol !== 'passive') return undefined;
  const overlap = (a: PortDef, b: PortDef) => !a.speeds.length || !b.speeds.length || a.speeds.some((s) => b.speeds.includes(s));
  if (src.cage === 'rj45') {
    if (tp.cage === 'rj45') return 1;
    // 1000BASE-T SFP in an uplink port, only where that port runs at 1G.
    if (tp.cage === 'sfp' && purpose === 'mgmt' && (!tp.speeds.length || hasSpeed(tp, '1g'))) return 2;
    // 10GBASE-T SFP+ in a 10G SFP port (10GBASE-T data switches).
    if (tp.cage === 'sfp' && purpose === 'data' && runs10gBaseT(src, tp)) return 2;
    return undefined;
  }
  if (purpose === 'mgmt') return undefined;
  if (src.cage === 'sfp') {
    if (tp.cage === 'sfp') return overlap(src, tp) ? 1 : 2;
    if (tp.cage === 'rj45') return runs10gBaseT(tp, src) ? 2 : undefined;
    if ((tp.cage === 'qsfp' || tp.cage === 'qsfpdd') && src.protocol === 'eth') return 3;
    return undefined;
  }
  if (src.cage === 'qsfp') {
    if (tp.cage === 'qsfp') return overlap(src, tp) ? 1 : 2;
    if (tp.cage === 'qsfpdd') return 2;
    // OSFP takes no QSFP module: 100G links break out of a 400G / 800G OSFP port.
    if (tp.cage === 'osfp' && src.protocol === 'eth' && hasSpeed(src, '100g')) return 3;
    return undefined;
  }
  if (src.cage === 'qsfpdd') return tp.cage === 'qsfpdd' ? 1 : undefined;
  if (src.cage === 'osfp') return tp.cage === 'osfp' ? (overlap(src, tp) ? 1 : 2) : undefined;
  if (src.cage === 'sas') return tp.cage === 'sas' ? 1 : undefined;
  return undefined;
}

/** Can a cable join these two ports in either direction (with suitable optics)? */
export function portsCompatible(p: PortDef, q: PortDef): boolean {
  return incompatibilityReason(p, q) === undefined;
}

/** Why `p` and `q` cannot be cabled together, or undefined when they can. */
export function incompatibilityReason(p: PortDef, q: PortDef): string | undefined {
  const purpose = linkPurpose(p, q);
  if ((compatTier(p, q, purpose) ?? compatTier(q, p, purpose)) !== undefined) return undefined;
  if (p.cage === 'rj45' && q.cage === 'rj45') return undefined;
  const proto = (x: PortDef) => (x.protocol === 'fc' ? 'Fibre Channel' : x.protocol === 'passive' ? 'patch' : x.cage === 'rj45' ? 'RJ45' : 'Ethernet');
  if (p.protocol !== q.protocol && p.protocol !== 'passive' && q.protocol !== 'passive') return `${proto(p)} and ${proto(q)} ports can't be cabled together.`;
  if (p.cage === 'rj45' || q.cage === 'rj45') return 'An RJ45 port only connects to RJ45, or to an SFP port at a speed both support (1G or 10GBASE-T).';
  if (p.cage === 'osfp' || q.cage === 'osfp') return 'An OSFP port connects to OSFP, or breaks out to 100G QSFP28 ports.';
  return `A ${p.cage.toUpperCase()} port can't connect to a ${q.cage.toUpperCase()} port.`;
}

export function autoCable(project: Project, opts: AutoCableOptions = project.autoOptions): AutoCableResult {
  const kept = project.connections.filter((c) => !c.auto);
  const alloc = new PortAllocator(kept);
  const out: Connection[] = [];
  const notes: string[] = [];

  const sortByName = (a: Device, b: Device) => naturalCompare(a.name, b.name);
  const ofRole = (r: Device['role']) => project.devices.filter((d) => d.role === r).sort(sortByName);
  const mgmtSw = ofRole('mgmt');
  const fcSw = ofRole('fc');
  const dataSw = ofRole('data');
  const panels = ofRole('patch');
  const arrays = project.devices.filter((d) => d.kind === 'pure').sort(sortByName);
  const fcTargets = fcSw.length ? fcSw : panels;

  const link = (srcDev: Device, src: PortDef, targets: Device[], targetIdx: number, category: CategoryId, purpose: 'mgmt' | 'data'): void => {
    if (!alloc.isFree(srcDev, src) || targets.length === 0) return;
    // Preferred target first, then fall back to the others.
    const order = targets.map((_, i) => targets[(targetIdx + i) % targets.length]!);
    for (const target of order) {
      const placement = findTargetPort(target, src, alloc, purpose, opts);
      if (!placement) continue;
      const fabricIdx = targets.indexOf(target);
      const fabric = targets.length === 2 && category !== 'mgmt' ? (fabricIdx === 0 ? 'A' : 'B') : undefined;
      let conn: Connection;
      if (placement.lane !== undefined) {
        const m = chooseBreakoutMedia(src, placement.port, opts);
        alloc.takeLane(target, placement.port, placement.lane, `${m.cable}|${m.opticB ?? ''}`);
        conn = {
          id: uid('c'),
          a: { deviceId: srcDev.id, portId: src.id, optic: m.opticA },
          b: { deviceId: target.id, portId: placement.port.id, optic: m.opticB, lane: placement.lane },
          cable: m.cable,
          category,
          auto: true,
        };
      } else {
        const m = chooseMedia(src, placement.port, opts);
        alloc.take(target, placement.port);
        conn = {
          id: uid('c'),
          a: { deviceId: srcDev.id, portId: src.id, optic: m.opticA },
          b: { deviceId: target.id, portId: placement.port.id, optic: m.opticB },
          cable: m.cable,
          category,
          auto: true,
        };
      }
      if (fabric) conn.fabric = fabric;
      alloc.take(srcDev, src);
      out.push(conn);
      return;
    }
    notes.push(`No free compatible port for ${srcDev.name} ${src.name} on ${targets.map((t) => t.name).join(' / ')}.`);
  };

  /** Direct link between two ports of known devices (shelves, XFM interconnects). */
  const direct = (da: Device, pa: PortDef, db: Device, pb: PortDef, category: CategoryId): void => {
    if (!alloc.isFree(da, pa) || !alloc.isFree(db, pb)) return;
    const qsfpish = (p: PortDef) => p.cage === 'qsfp' || p.cage === 'qsfpdd';
    const m = qsfpish(pa) && qsfpish(pb) ? { opticA: null, opticB: null, cable: 'dac-qsfp28-100g' } : chooseMedia(pa, pb, opts);
    alloc.take(da, pa);
    alloc.take(db, pb);
    out.push({
      id: uid('c'),
      a: { deviceId: da.id, portId: pa.id, optic: m.opticA },
      b: { deviceId: db.id, portId: pb.id, optic: m.opticB },
      cable: m.cable,
      category,
      auto: true,
    });
  };

  for (const arr of arrays) {
    const ports = arr.ports;
    const hasXfm = ports.some((p) => hasService(p, 'chassis uplink'));

    // --- Shelves / back-end
    if (opts.includeShelf) {
      for (const sp of ports.filter((p) => p.group?.startsWith('shelf') && hasService(p, 'shelf'))) {
        const chassisName = sp.name.slice(sp.name.indexOf('.') + 1);
        const cp = ports.find((p) => p.name === chassisName && hasService(p, 'shelf'));
        if (cp) direct(arr, cp, arr, sp, 'shelf');
      }
    }

    // --- FlashBlade FIOMs -> XFM chassis ports (fixed layout), XFM ISLs
    if (hasXfm) {
      const xfmGroups = [...new Set(ports.filter((p) => hasService(p, 'chassis uplink')).map(groupOf))].sort(naturalCompare);
      const fiomData = ports.filter((p) => isFiomPort(p) && p.cage !== 'rj45' && primaryService(p) === 'data');
      let beyond = 0;
      for (const p of fiomData.sort((a, b) => naturalCompare(a.name, b.name))) {
        const at = xfmPortFor(p);
        const group = at && xfmGroups[at.xfm];
        const up = group && ports.find((u) => u.id === `${group}.${at.port}` && hasService(u, 'chassis uplink'));
        if (up) direct(arr, p, arr, up, 'uplink');
        else if (!at) beyond++;
      }
      if (beyond) {
        notes.push(
          `${arr.name}: ${beyond} FIOM ports were left for you to cable. Auto-cabling follows the 1-${XFM_1X100G_MAX_CHASSIS} chassis layout; larger systems use 2x100G splitter cables (FB-XFM8400-MC-Accessory-Kit).`,
        );
      }
      const cross = ports.filter((p) => hasService(p, 'cross connect'));
      const byBase = new Map<string, PortDef[]>();
      for (const p of cross) {
        const base = p.name.slice(p.name.indexOf('.') + 1);
        byBase.set(base, [...(byBase.get(base) ?? []), p]);
      }
      for (const pair of byBase.values()) {
        if (pair.length === 2) direct(arr, pair[0]!, arr, pair[1]!, 'uplink');
      }
    }

    // --- Management
    if (mgmtSw.length) {
      // With XFMs only the XFMs' management ports are cabled; the FIOMs' stay empty.
      const ctrls = byController(ports.filter((p) => isMgmtPort(p) && !(hasXfm && isFiomPort(p))));
      ctrls.forEach((ctrl, ci) => {
        limit(ctrl, opts.mgmtPerController).forEach((p, pi) => {
          const idx = opts.mgmtPerController === 1 ? ci : pi;
          link(arr, p, mgmtSw, idx % mgmtSw.length, 'mgmt', 'mgmt');
        });
      });
    }

    // --- Fibre Channel
    if (fcTargets.length) {
      const ctrls = byController(ports.filter((p) => p.protocol === 'fc' && hasService(p, 'data')));
      for (const ctrl of ctrls) {
        limit(ctrl, opts.fcPortsPerController).forEach((p, pi) => link(arr, p, fcTargets, pi % fcTargets.length, 'fc', 'data'));
      }
    }

    // --- Ethernet data (skip FIOM ports that feed XFMs)
    if (dataSw.length) {
      const dataPorts = ports.filter((p) => p.protocol === 'eth' && p.cage !== 'rj45' && primaryService(p) === 'data' && !(hasXfm && isFiomPort(p)));
      for (const ctrl of byController(dataPorts)) {
        limit(ctrl, opts.ethPortsPerController).forEach((p, pi) => link(arr, p, dataSw, pi % dataSw.length, 'eth', 'data'));
      }
      if (opts.includeReplication) {
        const repl = ports.filter((p) => p.protocol === 'eth' && p.cage !== 'rj45' && primaryService(p) === 'replication');
        for (const ctrl of byController(repl)) {
          ctrl.forEach((p, pi) => link(arr, p, dataSw, pi % dataSw.length, 'replication', 'data'));
        }
      }
    }
  }

  // --- Switch OOB management ports
  if ((opts.switchMgmt || opts.dataSwitchMgmt) && mgmtSw.length) {
    const managed = [
      ...(opts.dataSwitchMgmt ? dataSw : []),
      ...(opts.switchMgmt ? [...fcSw, ...project.devices.filter((d) => (d.role === 'other' || d.role === 'server') && d.kind === 'catalog')] : []),
    ];
    managed.forEach((sw, i) => {
      const p = sw.ports.find((x) => x.id === 'mgmt0');
      if (p) link(sw, p, mgmtSw, i % mgmtSw.length, 'mgmt', 'mgmt');
    });
  }

  return { connections: [...kept, ...out], notes };
}
