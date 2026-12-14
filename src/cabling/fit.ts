/**
 * Which cables and optics can physically join two ports, and edits that keep a link
 * working: change the cable or an optic, and the rest of the link (the other optic,
 * the cable, the breakout lane, the other legs of a breakout) follows where it can.
 * A cable end fits a port directly (RJ45, LC, MPO, SAS, DAC/AOC plug) or through an
 * optic that fits the cage, protocol, port speed, connector and fiber; the optics at the
 * two ends must talk (same PHY; a breakout trunk's peer PHY on the leg).
 * Pure functions on a project draft: no React, no store.
 */

import {
  CABLES,
  OPTICS,
  cable as cableById,
  cableEndFor,
  formFactorFits,
  isPluggableCage,
  optic as opticById,
  type Cable,
  type CableEnd,
  type Optic,
} from '../catalog/media';
import type { Connection, PortDef, Project } from '../model/types';
import { isBreakoutPair } from './autocable';
import { resolveEndpoint } from './validate';

/** How one cable end meets a port: directly (no optic), through one of these optics, or not at all. */
type EndFit = { direct: true } | { direct: false; optics: Optic[] } | null;

/** Which end carries the breakout trunk (none for a straight cable). */
export type Trunk = 'a' | 'b' | undefined;

const speedOk = (port: PortDef, speed: string) => port.speeds.length === 0 || (port.speeds as string[]).includes(speed);

/** Optics that fit the port and take this cable end (connector, fiber type and grade). */
export function opticsFor(port: PortDef, c: Cable, end: CableEnd, isTrunk = false): Optic[] {
  if (end.type !== 'connector' || !isPluggableCage(port.cage)) return [];
  return OPTICS.filter(
    (o) =>
      formFactorFits(o.formFactor, port.cage) &&
      // A breakout trunk optic may run below the port's listed speeds (e.g. 40G-SR4 for 4×10G in a 400G port; Issues warns).
      (isTrunk ? !!o.breakoutPeer : speedOk(port, o.speed)) &&
      (port.protocol === 'passive' || o.protocol === port.protocol) &&
      o.connector === end.connector &&
      (o.media === 'copper' || c.media === 'copper' || o.media === c.media) &&
      (!c.grade || Object.keys(o.reachM).length === 0 || o.reachM[c.grade] !== undefined),
  );
}

function endFit(port: PortDef, c: Cable, end: CableEnd, isTrunk = false): EndFit {
  if (end.type === 'plug')
    return isPluggableCage(port.cage) && formFactorFits(end.formFactor, port.cage) && (isTrunk || speedOk(port, end.speed)) ? { direct: true } : null;
  switch (port.cage) {
    case 'rj45':
      return end.connector === 'RJ45' ? { direct: true } : null;
    case 'sas':
      return end.connector === 'SAS' ? { direct: true } : null;
    case 'lc':
      return end.connector === 'LC' ? { direct: true } : null;
    case 'mpo':
      return end.connector === 'MPO-12' || end.connector === 'MPO-16' ? { direct: true } : null;
  }
  if (!isPluggableCage(port.cage)) return null;
  const optics = opticsFor(port, c, end, isTrunk);
  return optics.length ? { direct: false, optics } : null;
}

/** Whether optic x at end A and optic y at end B talk. */
function agree(x: Optic, y: Optic, trunk: Trunk): boolean {
  if (trunk === 'a') return opticById(x.breakoutPeer)?.phy === y.phy;
  if (trunk === 'b') return opticById(y.breakoutPeer)?.phy === x.phy;
  return x.phy === y.phy;
}

/** The ways a cable can lie between the ports: a straight cable either way round, a breakout with its trunk at either end. */
function layouts(c: Cable): { trunk: Trunk; swap: boolean }[] {
  return c.breakoutLanes
    ? [
        { trunk: 'a', swap: false },
        { trunk: 'b', swap: false },
      ]
    : [
        { trunk: undefined, swap: false },
        { trunk: undefined, swap: true },
      ];
}

function endsFor(c: Cable, trunk: Trunk, swap: boolean): [CableEnd, CableEnd] {
  if (c.breakoutLanes) return [cableEndFor(c, trunk === 'a', true), cableEndFor(c, trunk === 'b', false)];
  return swap ? [c.ends[1], c.ends[0]] : [c.ends[0], c.ends[1]];
}

/**
 * Whether the cable joins a to b with this trunk end, optionally with a given optic (null = none) required at one end.
 */
function fitsWith(c: Cable, a: PortDef, b: PortDef, trunk: Trunk, need?: { end: 'a' | 'b'; optic: string | null }): boolean {
  return layouts(c)
    .filter((l) => l.trunk === trunk)
    .some(({ swap }) => {
      const [ea, eb] = endsFor(c, trunk, swap);
      const fa = endFit(a, c, ea, trunk === 'a');
      const fb = endFit(b, c, eb, trunk === 'b');
      if (!fa || !fb) return false;
      const pickA = need?.end === 'a' ? only(fa, need.optic) : fa;
      const pickB = need?.end === 'b' ? only(fb, need.optic) : fb;
      if (!pickA || !pickB) return false;
      if (pickA.direct || pickB.direct) return true;
      return pickA.optics.some((x) => pickB.optics.some((y) => agree(x, y, trunk)));
    });
}

/** An end fit narrowed to one optic choice (null = no optic, so the cable must plug in directly). */
function only(f: Exclude<EndFit, null>, optic: string | null): EndFit {
  if (optic === null) return f.direct ? f : null;
  if (f.direct) return null;
  const o = f.optics.filter((x) => x.id === optic);
  return o.length ? { direct: false, optics: o } : null;
}

/** Every way each cable can lie between two ports, with what fits at each end. Computed once per pair of ports. */
interface Combo {
  cable: Cable;
  trunk: Trunk;
  fa: Exclude<EndFit, null>;
  fb: Exclude<EndFit, null>;
}

function combos(a: PortDef, b: PortDef): Combo[] {
  const out: Combo[] = [];
  for (const c of CABLES) {
    for (const { trunk, swap } of layouts(c)) {
      const [ea, eb] = endsFor(c, trunk, swap);
      const fa = endFit(a, c, ea, trunk === 'a');
      const fb = fa && endFit(b, c, eb, trunk === 'b');
      if (fa && fb) out.push({ cable: c, trunk, fa, fb });
    }
  }
  return out;
}

/** Whether a combo works, optionally with a given optic (null = none) at one end. */
function comboWorks(k: Combo, need?: { end: 'a' | 'b'; optic: string | null }): boolean {
  const pickA = need?.end === 'a' ? only(k.fa, need.optic) : k.fa;
  const pickB = need?.end === 'b' ? only(k.fb, need.optic) : k.fb;
  if (!pickA || !pickB) return false;
  if (pickA.direct || pickB.direct) return true;
  return pickA.optics.some((x) => pickB.optics.some((y) => agree(x, y, k.trunk)));
}

/** Whether a cable can join port a to port b in any layout. */
export function cableFits(c: Cable, a: PortDef, b: PortDef): boolean {
  return layouts(c).some((l) => fitsWith(c, a, b, l.trunk));
}

/** Every cable that can join the two ports. */
export function compatibleCables(a: PortDef, b: PortDef): Cable[] {
  const ok = new Set(
    combos(a, b)
      .filter((k) => comboWorks(k))
      .map((k) => k.cable),
  );
  return CABLES.filter((c) => ok.has(c));
}

/** The trunk end of a connection as it stands. */
export function trunkOf(conn: Connection): Trunk {
  return conn.a.lane !== undefined ? 'a' : conn.b.lane !== undefined ? 'b' : undefined;
}

/** Trunk end for a breakout cable newly put on a link: the end with the multi-lane port. */
function trunkFor(c: Cable, a: PortDef, b: PortDef): Trunk {
  const prefer: Trunk = isBreakoutPair(b, a) ? 'b' : 'a';
  const other: Trunk = prefer === 'a' ? 'b' : 'a';
  return fitsWith(c, a, b, prefer) ? prefer : fitsWith(c, a, b, other) ? other : prefer;
}

/** Optic choices for one end, for the Inspector. */
export interface OpticChoice {
  /** null = no optic (DAC / AOC / RJ45 / panel). */
  id: string | null;
  /** 'fits': works with the current cable; 'cable': picking it changes the cable; 'broken': the current choice, which doesn't fit. */
  fit: 'fits' | 'cable' | 'broken';
}

/** The optic choices at one end of a link: what fits the current cable, then what fits with another cable. */
export function opticChoices(project: Pick<Project, 'devices'>, conn: Connection, end: 'a' | 'b'): OpticChoice[] {
  const ra = resolveEndpoint(project, conn.a);
  const rb = resolveEndpoint(project, conn.b);
  const current = conn[end].optic ?? null;
  if (!ra || !rb) return [{ id: current, fit: 'broken' }];
  const port = end === 'a' ? ra.port : rb.port;
  const c = cableById(conn.cable);
  const trunk = trunkOf(conn);
  const candidates: (string | null)[] = [null, ...OPTICS.filter((o) => isPluggableCage(port.cage) && formFactorFits(o.formFactor, port.cage)).map((o) => o.id)];
  const all = combos(ra.port, rb.port);
  const mine = all.filter((k) => k.cable === c && k.trunk === trunk);
  const out: OpticChoice[] = [];
  for (const id of candidates) {
    const need = { end, optic: id };
    if (mine.some((k) => comboWorks(k, need))) out.push({ id, fit: 'fits' });
    else if (all.some((k) => comboWorks(k, need))) out.push({ id, fit: 'cable' });
    else if (id === current) out.push({ id, fit: 'broken' });
  }
  return out;
}

/** The cable to switch to so that an optic choice works: same breakout-ness and kind as the current cable where possible. */
function bestCableFor(a: PortDef, b: PortDef, conn: Connection, need: { end: 'a' | 'b'; optic: string | null }): { cable: Cable; trunk: Trunk } | undefined {
  const cur = cableById(conn.cable);
  const curTrunk = trunkOf(conn);
  let best: { cable: Cable; trunk: Trunk; score: number } | undefined;
  for (const k of combos(a, b)) {
    if (!comboWorks(k, need)) continue;
    const c = k.cable;
    const score =
      (!!c.breakoutLanes === !!cur?.breakoutLanes ? 8 : 0) +
      (k.trunk === curTrunk ? 4 : 0) +
      (c.kind === cur?.kind ? 2 : 0) +
      (c.grade && c.grade === cur?.grade ? 1 : 0);
    if (!best || score > best.score) best = { cable: c, trunk: k.trunk, score };
  }
  return best && { cable: best.cable, trunk: best.trunk };
}

/** Pick optics for both ends that work with the connection's cable, keeping current choices (above all the `keep` end's) where they still fit. */
function fixOptics(project: Pick<Project, 'devices'>, conn: Connection, keep?: 'a' | 'b'): void {
  const ra = resolveEndpoint(project, conn.a);
  const rb = resolveEndpoint(project, conn.b);
  const c = cableById(conn.cable);
  if (!ra || !rb || !c) return;
  const trunk = trunkOf(conn);
  const layout = layouts(c).find(
    (l) =>
      l.trunk === trunk &&
      (() => {
        const [ea, eb] = endsFor(c, trunk, l.swap);
        return endFit(ra.port, c, ea, trunk === 'a') && endFit(rb.port, c, eb, trunk === 'b');
      })(),
  );
  if (!layout) return;
  const [ea, eb] = endsFor(c, trunk, layout.swap);
  const fits = { a: endFit(ra.port, c, ea, trunk === 'a'), b: endFit(rb.port, c, eb, trunk === 'b') };
  const first = keep ?? 'a';
  const second = first === 'a' ? 'b' : 'a';
  const ordered = (list: Optic[], id: string | null | undefined) => {
    const cur = list.find((o) => o.id === id);
    return cur ? [cur, ...list.filter((o) => o !== cur)] : list;
  };
  const talks = (x: Optic, y: Optic, xEnd: 'a' | 'b') => (xEnd === 'a' ? agree(x, y, trunk) : agree(y, x, trunk));
  const f1 = fits[first]!;
  const f2 = fits[second]!;
  let o1: Optic | undefined;
  if (!f1.direct) {
    const list = ordered(f1.optics, conn[first].optic);
    o1 = list.find((x) => f2.direct || f2.optics.some((y) => talks(x, y, first))) ?? list[0];
  }
  conn[first] = { ...conn[first], optic: o1?.id ?? null };
  let o2: Optic | undefined;
  if (!f2.direct) {
    const list = ordered(f2.optics, conn[second].optic);
    o2 = list.find((y) => !o1 || talks(o1, y, first)) ?? list[0];
  }
  conn[second] = { ...conn[second], optic: o2?.id ?? null };
}

function nextFreeLane(project: Project, conn: Connection, end: 'a' | 'b'): number {
  const ep = conn[end];
  const used = new Set(
    project.connections
      .filter((x) => x.id !== conn.id)
      .flatMap((x) => (['a', 'b'] as const).filter((e) => x[e].deviceId === ep.deviceId && x[e].portId === ep.portId).map((e) => x[e].lane))
      .filter((l): l is number => l !== undefined),
  );
  for (let l = 1; l <= 8; l++) if (!used.has(l)) return l;
  return 1;
}

/** The other breakout legs sharing this connection's trunk port. */
function siblingLegs(project: Project, conn: Connection): { conn: Connection; end: 'a' | 'b' }[] {
  const t = trunkOf(conn);
  if (!t) return [];
  const ep = conn[t];
  return project.connections
    .filter((x) => x.id !== conn.id)
    .flatMap((x) =>
      (['a', 'b'] as const)
        .filter((e) => x[e].deviceId === ep.deviceId && x[e].portId === ep.portId && x[e].lane !== undefined)
        .map((e) => ({ conn: x, end: e })),
    );
}

export interface LinkEdit {
  /** Cables removed because they could no longer share the port (other legs of a breakout). */
  removed: number;
  /** The cable was changed to make an optic choice work. */
  cableChanged?: string;
}

function setCable(project: Project, conn: Connection, c: Cable, trunk: Trunk): LinkEdit {
  const oldTrunk = trunkOf(conn);
  const legs = siblingLegs(project, conn);
  conn.cable = c.id;
  let removed = 0;
  if (!c.breakoutLanes) {
    delete conn.a.lane;
    delete conn.b.lane;
    conn.a = { ...conn.a };
    conn.b = { ...conn.b };
    // One straight cable per port: the other legs of the old breakout can't stay.
    if (legs.length) {
      const gone = new Set(legs.map((l) => l.conn.id));
      project.connections = project.connections.filter((x) => !gone.has(x.id));
      removed = gone.size;
    }
  } else if (trunk !== oldTrunk) {
    const lane = trunk ? nextFreeLane(project, conn, trunk) : 1;
    conn.a = { ...conn.a };
    conn.b = { ...conn.b };
    delete conn.a.lane;
    delete conn.b.lane;
    if (trunk) conn[trunk].lane = lane;
  }
  conn.auto = false;
  return { removed };
}

/** Keep the other legs on the trunk port in step: same cable and trunk optic, leg optics that talk to it. */
function syncLegs(project: Project, conn: Connection): void {
  const t = trunkOf(conn);
  if (!t) return;
  for (const leg of siblingLegs(project, conn)) {
    leg.conn.cable = conn.cable;
    leg.conn[leg.end] = { ...leg.conn[leg.end], optic: conn[t].optic };
    fixOptics(project, leg.conn, leg.end);
    leg.conn.auto = false;
  }
}

/** Change a link's cable; the optics follow, a breakout gets its lane, and a straight cable replaces the other legs of a breakout. */
export function changeCable(project: Project, connId: string, cableId: string): LinkEdit {
  const conn = project.connections.find((x) => x.id === connId);
  const c = cableById(cableId);
  const ra = conn && resolveEndpoint(project, conn.a);
  const rb = conn && resolveEndpoint(project, conn.b);
  if (!conn || !c || !ra || !rb) return { removed: 0 };
  const cur = trunkOf(conn);
  const trunk: Trunk = c.breakoutLanes ? (cur && fitsWith(c, ra.port, rb.port, cur) ? cur : trunkFor(c, ra.port, rb.port)) : undefined;
  const r = setCable(project, conn, c, trunk);
  fixOptics(project, conn);
  syncLegs(project, conn);
  return r;
}

/** Change the optic at one end (null = none); the cable and the other end follow so the link keeps working where possible. */
export function changeOptic(project: Project, connId: string, end: 'a' | 'b', opticId: string | null): LinkEdit {
  const conn = project.connections.find((x) => x.id === connId);
  const ra = conn && resolveEndpoint(project, conn.a);
  const rb = conn && resolveEndpoint(project, conn.b);
  if (!conn || !ra || !rb) return { removed: 0 };
  conn[end] = { ...conn[end], optic: opticId };
  conn.auto = false;
  const need = { end, optic: opticId };
  const c = cableById(conn.cable);
  let r: LinkEdit = { removed: 0 };
  if (!c || !fitsWith(c, ra.port, rb.port, trunkOf(conn), need)) {
    const best = bestCableFor(ra.port, rb.port, conn, need);
    // Nothing makes this optic work: leave the link as chosen; Issues shows what's wrong.
    if (!best) return r;
    r = { ...setCable(project, conn, best.cable, best.trunk), cableChanged: best.cable.id };
  }
  fixOptics(project, conn, end);
  syncLegs(project, conn);
  return r;
}
