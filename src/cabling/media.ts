/**
 * Picks sensible default optics + cable for a link between two ports.
 * Used by auto-cabling and by the manual "connect" tool. Users can override
 * every choice afterwards; validation then reports any incompatibility.
 */

import { OPTICS, optic as opticById, speedValue } from '../catalog/media';
import type { AutoCableOptions, PortDef, Speed } from '../model/types';

export interface MediaChoice {
  opticA: string | null;
  opticB: string | null;
  cable: string;
}

const isPassive = (p: PortDef) => p.protocol === 'passive';
const isQsfpFamily = (p: PortDef) => p.cage === 'qsfp' || p.cage === 'qsfpdd';

/** Highest speed both ports support; prefers the storage-side shipped optic speed. */
export function commonSpeed(a: PortDef, b: PortDef): Speed | undefined {
  const aSpeeds = a.speeds.length ? a.speeds : b.speeds;
  const bSpeeds = b.speeds.length ? b.speeds : a.speeds;
  if (a.shippedOpticSpeed && bSpeeds.includes(a.shippedOpticSpeed)) return a.shippedOpticSpeed;
  const common = aSpeeds.filter((s) => bSpeeds.includes(s));
  const pool = common.length ? common : aSpeeds;
  return [...pool].sort((x, y) => speedValue(y) - speedValue(x))[0];
}

function mmGrade(opts: AutoCableOptions): 'om3' | 'om4' | 'om5' {
  return opts.fiber === 'os2' ? 'om4' : opts.fiber;
}

function fcOptic(speed: Speed | undefined, smf: boolean): string {
  const v = speedValue(speed);
  const candidates = OPTICS.filter((o) => o.protocol === 'fc' && o.formFactor === 'sfp' && o.media === (smf ? 'SMF' : 'MMF'));
  const exact = candidates.find((o) => speedValue(o.speed) === v);
  if (exact) return exact.id;
  // Nearest supported speed not above the requested one, else the slowest.
  const below = candidates.filter((o) => speedValue(o.speed) <= v).sort((x, y) => speedValue(y.speed) - speedValue(x.speed));
  return (below[0] ?? candidates[0]!).id;
}

/** Media for a breakout: `single` is the QSFP trunk end, `multi` the SFP lane end. */
export function chooseBreakoutMedia(multi: PortDef, single: PortDef, opts: AutoCableOptions): MediaChoice & { multiIsA: true } {
  const lane = speedValue(commonLaneSpeed(multi, single));
  const is10 = lane > 0 && lane <= 10;
  if (opts.dataMedia === 'dac') {
    return { opticA: null, opticB: null, cable: is10 ? 'dac-qsfp-4sfp-10g' : 'dac-qsfp28-4sfp28', multiIsA: true };
  }
  if (opts.dataMedia === 'aoc' && !is10) {
    return { opticA: null, opticB: null, cable: 'aoc-qsfp28-4sfp28', multiIsA: true };
  }
  if (opts.dataMedia === 'lr-optics' && !is10) {
    return { opticA: 'sfp-25g-lr', opticB: 'qsfp-100g-psm4', cable: 'mpo12-4lc-os2', multiIsA: true };
  }
  return is10
    ? { opticA: 'sfp-10g-sr', opticB: 'qsfp-40g-sr4', cable: 'mpo12-4lc-om4', multiIsA: true }
    : { opticA: 'sfp-25g-sr', opticB: 'qsfp-100g-sr4', cable: 'mpo12-4lc-om4', multiIsA: true };
}

function commonLaneSpeed(multi: PortDef, single: PortDef): Speed {
  // QSFP28 breaks out to 4x25G, QSFP+ to 4x10G.
  const singleMax = Math.max(0, ...single.speeds.map(speedValue));
  const want = multi.shippedOpticSpeed ?? [...multi.speeds].sort((x, y) => speedValue(y) - speedValue(x))[0] ?? '25g';
  if (singleMax >= 100 && speedValue(want) >= 25) return '25g';
  return '10g';
}

/** Default media for a straight (non-breakout) link. `a` is the storage/source side. */
export function chooseMedia(a: PortDef, b: PortDef, opts: AutoCableOptions): MediaChoice {
  // Copper RJ45 (management) - including RJ45 into an SFP cage via 1000BASE-T SFP.
  if (a.cage === 'rj45' || b.cage === 'rj45') {
    return {
      opticA: a.cage === 'sfp' ? 'sfp-1g-t' : null,
      opticB: b.cage === 'sfp' ? 'sfp-1g-t' : null,
      cable: opts.copper,
    };
  }
  if (a.cage === 'sas' || b.cage === 'sas') return { opticA: null, opticB: null, cable: 'sas-minisas-hd' };

  const speed = commonSpeed(a, b);
  const smf = opts.dataMedia === 'lr-optics' || opts.fiber === 'os2';

  // Fibre Channel (always pluggable optics + LC duplex).
  if (a.protocol === 'fc' || b.protocol === 'fc') {
    const o = fcOptic(speed, smf);
    const isQ = (p: PortDef) => p.cage === 'qsfp';
    return {
      opticA: isPassive(a) ? null : isQ(a) ? 'fc-128g-sw' : o,
      opticB: isPassive(b) ? null : isQ(b) ? 'fc-128g-sw' : o,
      cable: isQ(a) || isQ(b) ? 'mpo12-om4' : smf ? 'lc-os2' : `lc-${mmGrade(opts)}`,
    };
  }

  const v = speedValue(speed);
  const passiveEnd = isPassive(a) || isPassive(b);
  const bothPluggable = !passiveEnd;

  // Ethernet, QSFP family on both ends (or QSFP to a passive panel).
  if ((isQsfpFamily(a) || isPassive(a)) && (isQsfpFamily(b) || isPassive(b)) && (isQsfpFamily(a) || isQsfpFamily(b))) {
    const dd = v >= 400 && a.cage === 'qsfpdd' && b.cage === 'qsfpdd';
    if (bothPluggable && opts.dataMedia === 'dac') {
      return { opticA: null, opticB: null, cable: dd ? 'dac-qsfpdd-400g' : v >= 200 ? 'dac-qsfp56-200g' : v >= 100 ? 'dac-qsfp28-100g' : 'dac-qsfp-40g' };
    }
    if (bothPluggable && opts.dataMedia === 'aoc' && v >= 100 && !dd) {
      return { opticA: null, opticB: null, cable: 'aoc-qsfp28-100g' };
    }
    let o: string;
    let c: string;
    if (dd) {
      [o, c] = smf ? ['qsfpdd-400g-fr4', 'lc-os2'] : ['qsfpdd-400g-sr8', 'mpo16-om4'];
    } else if (opts.dataMedia === 'lr-optics') {
      [o, c] = [v >= 100 ? 'qsfp-100g-lr4' : 'qsfp-40g-lr4', 'lc-os2'];
    } else if (opts.dataMedia === 'bidi' || (passiveEnd && (a.cage === 'lc' || b.cage === 'lc'))) {
      [o, c] = [v >= 100 ? 'qsfp-100g-sr-bd' : 'qsfp-40g-sr-bd', `lc-${mmGrade(opts)}`];
    } else {
      [o, c] = [v >= 200 ? 'qsfp-200g-sr4' : v >= 100 ? 'qsfp-100g-sr4' : 'qsfp-40g-sr4', `mpo12-${mmGrade(opts) === 'om5' ? 'om4' : mmGrade(opts)}`];
    }
    return { opticA: isPassive(a) ? null : o, opticB: isPassive(b) ? null : o, cable: c };
  }

  // Ethernet SFP family.
  if (bothPluggable && opts.dataMedia === 'dac' && a.cage === 'sfp' && b.cage === 'sfp') {
    return { opticA: null, opticB: null, cable: v >= 25 ? 'dac-sfp28-25g' : 'dac-sfp-10g' };
  }
  if (bothPluggable && opts.dataMedia === 'aoc' && v >= 25 && a.cage === 'sfp' && b.cage === 'sfp') {
    return { opticA: null, opticB: null, cable: 'aoc-sfp28-25g' };
  }
  const lr = smf;
  const sfpOptic = v <= 1 ? 'sfp-1g-sx' : v <= 10 ? (lr ? 'sfp-10g-lr' : 'sfp-10g-sr') : lr ? 'sfp-25g-lr' : 'sfp-25g-sr';
  const pick = (p: PortDef): string | null => {
    if (isPassive(p)) return null;
    if (p.cage === 'sfp') return sfpOptic;
    // SFP on the other end but QSFP here (no breakout): best effort.
    return opticById(sfpOptic)?.speed === '10g' ? 'qsfp-40g-sr4' : 'qsfp-100g-sr4';
  };
  return { opticA: pick(a), opticB: pick(b), cable: lr && sfpOptic !== 'sfp-1g-sx' ? 'lc-os2' : `lc-${mmGrade(opts)}` };
}
