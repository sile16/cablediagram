import type { PortCage, Speed } from '../model/types';

export type FormFactor = 'sfp' | 'qsfp' | 'qsfpdd' | 'osfp';
export type MediaConnector = 'RJ45' | 'LC' | 'MPO-12' | 'MPO-16' | 'SAS';
export type FiberMedia = 'MMF' | 'SMF' | 'copper';

export interface Optic {
  id: string;
  label: string;
  formFactor: FormFactor;
  protocol: 'eth' | 'fc';
  speed: Speed;
  connector: MediaConnector;
  media: FiberMedia;
  reach: string;
  /** Breakout-capable optics: number of lanes and per-lane speed. */
  lanes?: number;
  laneSpeed?: Speed;
  /** The optic used on the far (multi) side of a breakout from this optic. */
  breakoutPeer?: string;
}

export type CableEnd = { type: 'connector'; connector: MediaConnector } | { type: 'plug'; formFactor: FormFactor; speed: Speed };

export interface Cable {
  id: string;
  label: string;
  kind: 'copper' | 'fiber' | 'dac' | 'aoc' | 'sas';
  media: FiberMedia;
  /** ends[0] is the single (trunk) end for breakout cables. */
  ends: [CableEnd, CableEnd];
  breakoutLanes?: number;
}

const sfp = (o: Omit<Optic, 'formFactor'>): Optic => ({ ...o, formFactor: 'sfp' });
const qsfp = (o: Omit<Optic, 'formFactor'>): Optic => ({ ...o, formFactor: 'qsfp' });
const qsfpdd = (o: Omit<Optic, 'formFactor'>): Optic => ({ ...o, formFactor: 'qsfpdd' });
const osfp = (o: Omit<Optic, 'formFactor'>): Optic => ({ ...o, formFactor: 'osfp' });

export const OPTICS: Optic[] = [
  // --- Ethernet SFP family
  sfp({ id: 'sfp-1g-t', label: '1000BASE-T SFP (RJ45)', protocol: 'eth', speed: '1g', connector: 'RJ45', media: 'copper', reach: '100 m' }),
  sfp({ id: 'sfp-10g-t', label: '10GBASE-T SFP+ (RJ45)', protocol: 'eth', speed: '10g', connector: 'RJ45', media: 'copper', reach: '30 m' }),
  sfp({ id: 'sfp-1g-sx', label: '1000BASE-SX SFP', protocol: 'eth', speed: '1g', connector: 'LC', media: 'MMF', reach: '550 m' }),
  sfp({ id: 'sfp-10g-sr', label: '10GBASE-SR SFP+', protocol: 'eth', speed: '10g', connector: 'LC', media: 'MMF', reach: '400 m OM4' }),
  sfp({ id: 'sfp-10g-lr', label: '10GBASE-LR SFP+', protocol: 'eth', speed: '10g', connector: 'LC', media: 'SMF', reach: '10 km' }),
  sfp({ id: 'sfp-25g-sr', label: '25GBASE-SR SFP28', protocol: 'eth', speed: '25g', connector: 'LC', media: 'MMF', reach: '100 m OM4' }),
  sfp({ id: 'sfp-25g-lr', label: '25GBASE-LR SFP28', protocol: 'eth', speed: '25g', connector: 'LC', media: 'SMF', reach: '10 km' }),
  sfp({ id: 'sfp-50g-sr', label: '50GBASE-SR SFP56', protocol: 'eth', speed: '50g', connector: 'LC', media: 'MMF', reach: '100 m OM4' }),
  sfp({ id: 'sfp-50g-lr', label: '50GBASE-LR SFP56', protocol: 'eth', speed: '50g', connector: 'LC', media: 'SMF', reach: '10 km' }),
  sfp({ id: 'sfp-100g-dr', label: '100GBASE-DR (lane of 400G-DR4)', protocol: 'eth', speed: '100g', connector: 'LC', media: 'SMF', reach: '500 m' }),
  // --- Ethernet QSFP family
  qsfp({
    id: 'qsfp-40g-sr4',
    label: '40GBASE-SR4 QSFP+',
    protocol: 'eth',
    speed: '40g',
    connector: 'MPO-12',
    media: 'MMF',
    reach: '150 m OM4',
    lanes: 4,
    laneSpeed: '10g',
    breakoutPeer: 'sfp-10g-sr',
  }),
  qsfp({
    id: 'qsfp-40g-sr-bd',
    label: '40G SR-BiDi QSFP+ (Cisco-style BiDi)',
    protocol: 'eth',
    speed: '40g',
    connector: 'LC',
    media: 'MMF',
    reach: '150 m OM4',
  }),
  qsfp({ id: 'qsfp-40g-lr4', label: '40GBASE-LR4 QSFP+', protocol: 'eth', speed: '40g', connector: 'LC', media: 'SMF', reach: '10 km' }),
  qsfp({
    id: 'qsfp-100g-sr4',
    label: '100GBASE-SR4 QSFP28',
    protocol: 'eth',
    speed: '100g',
    connector: 'MPO-12',
    media: 'MMF',
    reach: '100 m OM4',
    lanes: 4,
    laneSpeed: '25g',
    breakoutPeer: 'sfp-25g-sr',
  }),
  qsfp({
    id: 'qsfp-100g-sr-bd',
    label: '100G SR1.2 BiDi QSFP28 (Cisco-style BiDi)',
    protocol: 'eth',
    speed: '100g',
    connector: 'LC',
    media: 'MMF',
    reach: '100 m OM4',
  }),
  qsfp({
    id: 'qsfp-100g-psm4',
    label: '100G PSM4 QSFP28',
    protocol: 'eth',
    speed: '100g',
    connector: 'MPO-12',
    media: 'SMF',
    reach: '500 m',
    lanes: 4,
    laneSpeed: '25g',
    breakoutPeer: 'sfp-25g-lr',
  }),
  qsfp({ id: 'qsfp-100g-lr4', label: '100GBASE-LR4 QSFP28', protocol: 'eth', speed: '100g', connector: 'LC', media: 'SMF', reach: '10 km' }),
  qsfp({ id: 'qsfp-100g-cwdm4', label: '100G CWDM4 QSFP28', protocol: 'eth', speed: '100g', connector: 'LC', media: 'SMF', reach: '2 km' }),
  qsfp({ id: 'qsfp-100g-dr', label: '100GBASE-DR QSFP28', protocol: 'eth', speed: '100g', connector: 'LC', media: 'SMF', reach: '500 m' }),
  qsfp({ id: 'qsfp-200g-sr4', label: '200GBASE-SR4 QSFP56', protocol: 'eth', speed: '200g', connector: 'MPO-12', media: 'MMF', reach: '100 m OM4' }),
  // --- Ethernet QSFP-DD family
  qsfpdd({ id: 'qsfpdd-400g-sr8', label: '400GBASE-SR8 QSFP-DD', protocol: 'eth', speed: '400g', connector: 'MPO-16', media: 'MMF', reach: '100 m OM4' }),
  qsfpdd({
    id: 'qsfpdd-400g-dr4',
    label: '400GBASE-DR4 QSFP-DD',
    protocol: 'eth',
    speed: '400g',
    connector: 'MPO-12',
    media: 'SMF',
    reach: '500 m',
    lanes: 4,
    laneSpeed: '100g',
    breakoutPeer: 'qsfp-100g-dr',
  }),
  qsfpdd({ id: 'qsfpdd-400g-fr4', label: '400GBASE-FR4 QSFP-DD', protocol: 'eth', speed: '400g', connector: 'LC', media: 'SMF', reach: '2 km' }),
  // --- Ethernet OSFP family
  osfp({
    id: 'osfp-400g-dr4',
    label: '400GBASE-DR4 OSFP',
    protocol: 'eth',
    speed: '400g',
    connector: 'MPO-12',
    media: 'SMF',
    reach: '500 m',
    lanes: 4,
    laneSpeed: '100g',
    breakoutPeer: 'qsfp-100g-dr',
  }),
  osfp({ id: 'osfp-400g-sr4', label: '400GBASE-SR4 OSFP', protocol: 'eth', speed: '400g', connector: 'MPO-12', media: 'MMF', reach: '100 m OM4' }),
  osfp({ id: 'osfp-400g-fr4', label: '400GBASE-FR4 OSFP', protocol: 'eth', speed: '400g', connector: 'LC', media: 'SMF', reach: '2 km' }),
  osfp({
    id: 'osfp-800g-2xdr4',
    label: '800G 2×DR4 OSFP (twin MPO-12)',
    protocol: 'eth',
    speed: '800g',
    connector: 'MPO-12',
    media: 'SMF',
    reach: '500 m',
    lanes: 8,
    laneSpeed: '100g',
    breakoutPeer: 'qsfp-100g-dr',
  }),
  osfp({ id: 'osfp-800g-2xsr4', label: '800G 2×SR4 OSFP (twin MPO-12)', protocol: 'eth', speed: '800g', connector: 'MPO-12', media: 'MMF', reach: '50 m OM4' }),
  osfp({ id: 'osfp-800g-2xfr4', label: '800G 2×FR4 OSFP (twin duplex LC)', protocol: 'eth', speed: '800g', connector: 'LC', media: 'SMF', reach: '2 km' }),
  // --- Fibre Channel
  sfp({ id: 'fc-16g-sw', label: '16G FC SW SFP+', protocol: 'fc', speed: '16g', connector: 'LC', media: 'MMF', reach: '125 m OM4' }),
  sfp({ id: 'fc-32g-sw', label: '32G FC SW SFP28', protocol: 'fc', speed: '32g', connector: 'LC', media: 'MMF', reach: '100 m OM4' }),
  sfp({ id: 'fc-32g-lw', label: '32G FC LW SFP28', protocol: 'fc', speed: '32g', connector: 'LC', media: 'SMF', reach: '10 km' }),
  sfp({ id: 'fc-64g-sw', label: '64G FC SW SFP56', protocol: 'fc', speed: '64g', connector: 'LC', media: 'MMF', reach: '100 m OM4' }),
  sfp({ id: 'fc-64g-lw', label: '64G FC LW SFP56', protocol: 'fc', speed: '64g', connector: 'LC', media: 'SMF', reach: '10 km' }),
  qsfp({ id: 'fc-128g-sw', label: '128G FC SW QSFP (ISL)', protocol: 'fc', speed: '128g', connector: 'MPO-12', media: 'MMF', reach: '100 m OM4' }),
];

const conn = (connector: MediaConnector): CableEnd => ({ type: 'connector', connector });
const plug = (formFactor: FormFactor, speed: Speed): CableEnd => ({ type: 'plug', formFactor, speed });

export const CABLES: Cable[] = [
  { id: 'cat6', label: 'Cat6 RJ45 patch', kind: 'copper', media: 'copper', ends: [conn('RJ45'), conn('RJ45')] },
  { id: 'cat6a', label: 'Cat6A RJ45 patch', kind: 'copper', media: 'copper', ends: [conn('RJ45'), conn('RJ45')] },
  { id: 'lc-om3', label: 'LC-LC duplex OM3', kind: 'fiber', media: 'MMF', ends: [conn('LC'), conn('LC')] },
  { id: 'lc-om4', label: 'LC-LC duplex OM4', kind: 'fiber', media: 'MMF', ends: [conn('LC'), conn('LC')] },
  { id: 'lc-om5', label: 'LC-LC duplex OM5', kind: 'fiber', media: 'MMF', ends: [conn('LC'), conn('LC')] },
  { id: 'lc-os2', label: 'LC-LC duplex OS2', kind: 'fiber', media: 'SMF', ends: [conn('LC'), conn('LC')] },
  { id: 'mpo12-om3', label: 'MPO-12 trunk OM3', kind: 'fiber', media: 'MMF', ends: [conn('MPO-12'), conn('MPO-12')] },
  { id: 'mpo12-om4', label: 'MPO-12 trunk OM4', kind: 'fiber', media: 'MMF', ends: [conn('MPO-12'), conn('MPO-12')] },
  { id: 'mpo12-os2', label: 'MPO-12 trunk OS2', kind: 'fiber', media: 'SMF', ends: [conn('MPO-12'), conn('MPO-12')] },
  { id: 'mpo12x2-om4', label: '2× MPO-12 trunk OM4 (800G twin-port)', kind: 'fiber', media: 'MMF', ends: [conn('MPO-12'), conn('MPO-12')] },
  { id: 'mpo12x2-os2', label: '2× MPO-12 trunk OS2 (800G twin-port)', kind: 'fiber', media: 'SMF', ends: [conn('MPO-12'), conn('MPO-12')] },
  { id: 'lc-os2-x2', label: '2× LC-LC duplex OS2 (800G twin-port)', kind: 'fiber', media: 'SMF', ends: [conn('LC'), conn('LC')] },
  { id: 'mpo16-om4', label: 'MPO-16 trunk OM4', kind: 'fiber', media: 'MMF', ends: [conn('MPO-16'), conn('MPO-16')] },
  { id: 'mpo12-4lc-om4', label: 'MPO-12 to 4× LC breakout OM4', kind: 'fiber', media: 'MMF', ends: [conn('MPO-12'), conn('LC')], breakoutLanes: 4 },
  { id: 'mpo12-4lc-os2', label: 'MPO-12 to 4× LC breakout OS2', kind: 'fiber', media: 'SMF', ends: [conn('MPO-12'), conn('LC')], breakoutLanes: 4 },
  { id: 'mpo12x2-8lc-os2', label: '2× MPO-12 to 8× LC breakout OS2', kind: 'fiber', media: 'SMF', ends: [conn('MPO-12'), conn('LC')], breakoutLanes: 8 },
  { id: 'dac-sfp-10g', label: '10G SFP+ DAC', kind: 'dac', media: 'copper', ends: [plug('sfp', '10g'), plug('sfp', '10g')] },
  { id: 'dac-sfp28-25g', label: '25G SFP28 DAC', kind: 'dac', media: 'copper', ends: [plug('sfp', '25g'), plug('sfp', '25g')] },
  { id: 'dac-qsfp-40g', label: '40G QSFP+ DAC', kind: 'dac', media: 'copper', ends: [plug('qsfp', '40g'), plug('qsfp', '40g')] },
  { id: 'dac-qsfp28-100g', label: '100G QSFP28 DAC', kind: 'dac', media: 'copper', ends: [plug('qsfp', '100g'), plug('qsfp', '100g')] },
  { id: 'dac-qsfp56-200g', label: '200G QSFP56 DAC', kind: 'dac', media: 'copper', ends: [plug('qsfp', '200g'), plug('qsfp', '200g')] },
  { id: 'dac-qsfpdd-400g', label: '400G QSFP-DD DAC', kind: 'dac', media: 'copper', ends: [plug('qsfpdd', '400g'), plug('qsfpdd', '400g')] },
  { id: 'dac-sfp56-50g', label: '50G SFP56 DAC', kind: 'dac', media: 'copper', ends: [plug('sfp', '50g'), plug('sfp', '50g')] },
  { id: 'dac-osfp-400g', label: '400G OSFP DAC', kind: 'dac', media: 'copper', ends: [plug('osfp', '400g'), plug('osfp', '400g')] },
  { id: 'dac-osfp-800g', label: '800G OSFP DAC', kind: 'dac', media: 'copper', ends: [plug('osfp', '800g'), plug('osfp', '800g')] },
  {
    id: 'dac-qsfp-4sfp-10g',
    label: '40G QSFP+ to 4× 10G SFP+ breakout DAC',
    kind: 'dac',
    media: 'copper',
    ends: [plug('qsfp', '40g'), plug('sfp', '10g')],
    breakoutLanes: 4,
  },
  {
    id: 'dac-qsfp28-4sfp28',
    label: '100G QSFP28 to 4× 25G SFP28 breakout DAC',
    kind: 'dac',
    media: 'copper',
    ends: [plug('qsfp', '100g'), plug('sfp', '25g')],
    breakoutLanes: 4,
  },
  {
    id: 'dac-qsfpdd-4qsfp28',
    label: '400G QSFP-DD to 4× 100G QSFP28 breakout DAC',
    kind: 'dac',
    media: 'copper',
    ends: [plug('qsfpdd', '400g'), plug('qsfp', '100g')],
    breakoutLanes: 4,
  },
  { id: 'aoc-sfp28-25g', label: '25G SFP28 AOC', kind: 'aoc', media: 'MMF', ends: [plug('sfp', '25g'), plug('sfp', '25g')] },
  { id: 'aoc-qsfp28-100g', label: '100G QSFP28 AOC', kind: 'aoc', media: 'MMF', ends: [plug('qsfp', '100g'), plug('qsfp', '100g')] },
  {
    id: 'aoc-qsfp28-4sfp28',
    label: '100G QSFP28 to 4× 25G SFP28 breakout AOC',
    kind: 'aoc',
    media: 'MMF',
    ends: [plug('qsfp', '100g'), plug('sfp', '25g')],
    breakoutLanes: 4,
  },
  { id: 'sas-minisas-hd', label: 'Mini-SAS HD (SFF-8644)', kind: 'sas', media: 'copper', ends: [conn('SAS'), conn('SAS')] },
];

const OPTIC_BY_ID = new Map(OPTICS.map((o) => [o.id, o]));
const CABLE_BY_ID = new Map(CABLES.map((c) => [c.id, c]));

export function optic(id: string | null | undefined): Optic | undefined {
  return id ? OPTIC_BY_ID.get(id) : undefined;
}

export function cable(id: string | null | undefined): Cable | undefined {
  return id ? CABLE_BY_ID.get(id) : undefined;
}

/** Can a module/plug of this form factor be inserted into this cage? (QSFP-DD cages accept QSFP.) */
export function formFactorFits(ff: FormFactor, cage: PortCage): boolean {
  if (ff === 'sfp') return cage === 'sfp';
  if (ff === 'qsfp') return cage === 'qsfp' || cage === 'qsfpdd';
  return cage === ff;
}

/** Cages that take a pluggable transceiver. */
export function isPluggableCage(cage: PortCage): boolean {
  return cage === 'sfp' || cage === 'qsfp' || cage === 'qsfpdd' || cage === 'osfp';
}

/** The cable end that terminates at a given endpoint. For breakouts, the end with a lane is the trunk end (ends[0]). */
export function cableEndFor(c: Cable, isTrunkEnd: boolean, isEndA: boolean): CableEnd {
  if (c.breakoutLanes) return isTrunkEnd ? c.ends[0] : c.ends[1];
  return isEndA ? c.ends[0] : c.ends[1];
}

export function describeEnd(e: CableEnd): string {
  return e.type === 'connector' ? e.connector : `${e.formFactor.toUpperCase()} ${e.speed}`;
}

/** Numeric value of a speed string, e.g. "25g" -> 25. Unknown -> 0. */
export function speedValue(s: Speed | undefined): number {
  if (!s) return 0;
  const m = /^(\d+(?:\.\d+)?)\s*([mg])/i.exec(s);
  if (!m) return 0;
  const n = parseFloat(m[1]!);
  return m[2]!.toLowerCase() === 'm' ? n / 1000 : n;
}

export function formatSpeed(s: Speed): string {
  return s.toUpperCase();
}
