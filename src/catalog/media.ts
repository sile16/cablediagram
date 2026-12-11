import type { PortCage, Speed } from '../model/types';

export type FormFactor = 'sfp' | 'qsfp' | 'qsfpdd' | 'osfp';
export type MediaConnector = 'RJ45' | 'LC' | 'MPO-12' | 'MPO-16' | 'SAS';
export type FiberMedia = 'MMF' | 'SMF' | 'copper';
/** Cable grade that an optic's reach depends on: multimode OM2–OM5, single-mode OS2, twisted pair Cat6 / Cat6A. */
export type CableGrade = 'OM2' | 'OM3' | 'OM4' | 'OM5' | 'OS2' | 'cat6' | 'cat6a';

export interface Optic {
  id: string;
  label: string;
  formFactor: FormFactor;
  protocol: 'eth' | 'fc';
  speed: Speed;
  connector: MediaConnector;
  media: FiberMedia;
  /** Physical-layer type; both ends of a link need the same one (e.g. 10GBASE-SR at both ends, whatever the form factor). */
  phy: string;
  /** Maximum link length in metres per cable grade, from the standard. A grade that is absent is not supported. */
  reachM: Partial<Record<CableGrade, number>>;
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
  /** Fiber or twisted-pair grade (sets optic reach). */
  grade?: CableGrade;
  /** Longest this cable works at, where shorter than its kind's standard lengths (passive DAC). */
  maxLengthM?: number;
  /** ends[0] is the single (trunk) end for breakout cables. */
  ends: [CableEnd, CableEnd];
  breakoutLanes?: number;
}

type OpticBase = Omit<Optic, 'formFactor' | 'phy' | 'reachM'>;
const spec = (o: OpticBase, formFactor: FormFactor): Optic => {
  const sp = OPTIC_SPECS[o.id];
  if (!sp) throw new Error(`No reach spec for optic ${o.id}`);
  return { ...o, formFactor, ...sp };
};
const sfp = (o: OpticBase): Optic => spec(o, 'sfp');
const qsfp = (o: OpticBase): Optic => spec(o, 'qsfp');
const qsfpdd = (o: OpticBase): Optic => spec(o, 'qsfpdd');
const osfp = (o: OpticBase): Optic => spec(o, 'osfp');

/**
 * Physical-layer type and reach per cable grade, in metres, for every optic.
 * Sources: IEEE 802.3 per-PHY reach tables (as published in Cisco / Arista transceiver datasheets),
 * INCITS FC-PI-5/6/7 via Broadcom (Brocade) product briefs, the CWDM4 / PSM4 MSAs, and Cisco datasheets
 * for the non-IEEE BiDi parts and the 10GBASE-T SFP+ module (30 m, Cat6A only). Where sources differ the
 * shorter figure is used: 1000BASE-SX is held at its 550 m OM2 figure on every grade, and 800G 2×SR4 uses
 * the 2×VR4 figures most shipping parts are rated to (30 m OM3, 50 m OM4).
 */
const OPTIC_SPECS: Record<string, Pick<Optic, 'phy' | 'reachM'>> = {
  'sfp-1g-t': { phy: '1000BASE-T', reachM: { cat6: 100, cat6a: 100 } },
  'sfp-10g-t': { phy: '10GBASE-T', reachM: { cat6a: 30 } },
  'sfp-1g-sx': { phy: '1000BASE-SX', reachM: { OM2: 550, OM3: 550, OM4: 550, OM5: 550 } },
  'sfp-10g-sr': { phy: '10GBASE-SR', reachM: { OM2: 82, OM3: 300, OM4: 400, OM5: 400 } },
  'sfp-10g-lr': { phy: '10GBASE-LR', reachM: { OS2: 10000 } },
  'sfp-25g-sr': { phy: '25GBASE-SR', reachM: { OM3: 70, OM4: 100, OM5: 100 } },
  'sfp-25g-lr': { phy: '25GBASE-LR', reachM: { OS2: 10000 } },
  'sfp-50g-sr': { phy: '50GBASE-SR', reachM: { OM3: 70, OM4: 100, OM5: 100 } },
  'sfp-50g-lr': { phy: '50GBASE-LR', reachM: { OS2: 10000 } },
  'sfp-100g-dr': { phy: '100GBASE-DR', reachM: { OS2: 500 } },
  'qsfp-40g-sr4': { phy: '40GBASE-SR4', reachM: { OM3: 100, OM4: 150, OM5: 150 } },
  'qsfp-40g-sr-bd': { phy: '40G SR-BiDi', reachM: { OM2: 30, OM3: 100, OM4: 150, OM5: 150 } },
  'qsfp-40g-lr4': { phy: '40GBASE-LR4', reachM: { OS2: 10000 } },
  'qsfp-100g-sr4': { phy: '100GBASE-SR4', reachM: { OM3: 70, OM4: 100, OM5: 100 } },
  'qsfp-100g-sr-bd': { phy: '100GBASE-SR1.2 BiDi', reachM: { OM3: 70, OM4: 100, OM5: 150 } },
  'qsfp-100g-psm4': { phy: '100G PSM4', reachM: { OS2: 500 } },
  'qsfp-100g-lr4': { phy: '100GBASE-LR4', reachM: { OS2: 10000 } },
  'qsfp-100g-cwdm4': { phy: '100G CWDM4', reachM: { OS2: 2000 } },
  'qsfp-100g-dr': { phy: '100GBASE-DR', reachM: { OS2: 500 } },
  'qsfp-200g-sr4': { phy: '200GBASE-SR4', reachM: { OM3: 70, OM4: 100, OM5: 100 } },
  'qsfpdd-400g-sr8': { phy: '400GBASE-SR8', reachM: { OM3: 70, OM4: 100, OM5: 100 } },
  'qsfpdd-400g-dr4': { phy: '400GBASE-DR4', reachM: { OS2: 500 } },
  'qsfpdd-400g-fr4': { phy: '400GBASE-FR4', reachM: { OS2: 2000 } },
  'osfp-400g-dr4': { phy: '400GBASE-DR4', reachM: { OS2: 500 } },
  'osfp-400g-sr4': { phy: '400GBASE-SR4', reachM: { OM3: 60, OM4: 100, OM5: 100 } },
  'osfp-400g-fr4': { phy: '400GBASE-FR4', reachM: { OS2: 2000 } },
  'osfp-800g-2xdr4': { phy: '800G 2×DR4', reachM: { OS2: 500 } },
  'osfp-800g-2xsr4': { phy: '800G 2×SR4', reachM: { OM3: 30, OM4: 50, OM5: 50 } },
  'osfp-800g-2xfr4': { phy: '800G 2×FR4', reachM: { OS2: 2000 } },
  'fc-16g-sw': { phy: '16GFC SW', reachM: { OM2: 35, OM3: 100, OM4: 125, OM5: 125 } },
  'fc-32g-sw': { phy: '32GFC SW', reachM: { OM3: 70, OM4: 100, OM5: 100 } },
  'fc-32g-lw': { phy: '32GFC LW', reachM: { OS2: 10000 } },
  'fc-64g-sw': { phy: '64GFC SW', reachM: { OM3: 70, OM4: 100, OM5: 100 } },
  'fc-64g-lw': { phy: '64GFC LW', reachM: { OS2: 10000 } },
  'fc-128g-sw': { phy: '128GFC SW', reachM: { OM3: 70, OM4: 100, OM5: 100 } },
};

export const OPTICS: Optic[] = [
  // --- Ethernet SFP family
  sfp({ id: 'sfp-1g-t', label: '1000BASE-T SFP (RJ45)', protocol: 'eth', speed: '1g', connector: 'RJ45', media: 'copper' }),
  sfp({ id: 'sfp-10g-t', label: '10GBASE-T SFP+ (RJ45)', protocol: 'eth', speed: '10g', connector: 'RJ45', media: 'copper' }),
  sfp({ id: 'sfp-1g-sx', label: '1000BASE-SX SFP', protocol: 'eth', speed: '1g', connector: 'LC', media: 'MMF' }),
  sfp({ id: 'sfp-10g-sr', label: '10GBASE-SR SFP+', protocol: 'eth', speed: '10g', connector: 'LC', media: 'MMF' }),
  sfp({ id: 'sfp-10g-lr', label: '10GBASE-LR SFP+', protocol: 'eth', speed: '10g', connector: 'LC', media: 'SMF' }),
  sfp({ id: 'sfp-25g-sr', label: '25GBASE-SR SFP28', protocol: 'eth', speed: '25g', connector: 'LC', media: 'MMF' }),
  sfp({ id: 'sfp-25g-lr', label: '25GBASE-LR SFP28', protocol: 'eth', speed: '25g', connector: 'LC', media: 'SMF' }),
  sfp({ id: 'sfp-50g-sr', label: '50GBASE-SR SFP56', protocol: 'eth', speed: '50g', connector: 'LC', media: 'MMF' }),
  sfp({ id: 'sfp-50g-lr', label: '50GBASE-LR SFP56', protocol: 'eth', speed: '50g', connector: 'LC', media: 'SMF' }),
  sfp({ id: 'sfp-100g-dr', label: '100GBASE-DR (lane of 400G-DR4)', protocol: 'eth', speed: '100g', connector: 'LC', media: 'SMF' }),
  // --- Ethernet QSFP family
  qsfp({
    id: 'qsfp-40g-sr4',
    label: '40GBASE-SR4 QSFP+',
    protocol: 'eth',
    speed: '40g',
    connector: 'MPO-12',
    media: 'MMF',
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
  }),
  qsfp({ id: 'qsfp-40g-lr4', label: '40GBASE-LR4 QSFP+', protocol: 'eth', speed: '40g', connector: 'LC', media: 'SMF' }),
  qsfp({
    id: 'qsfp-100g-sr4',
    label: '100GBASE-SR4 QSFP28',
    protocol: 'eth',
    speed: '100g',
    connector: 'MPO-12',
    media: 'MMF',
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
  }),
  qsfp({
    id: 'qsfp-100g-psm4',
    label: '100G PSM4 QSFP28',
    protocol: 'eth',
    speed: '100g',
    connector: 'MPO-12',
    media: 'SMF',
    lanes: 4,
    laneSpeed: '25g',
    breakoutPeer: 'sfp-25g-lr',
  }),
  qsfp({ id: 'qsfp-100g-lr4', label: '100GBASE-LR4 QSFP28', protocol: 'eth', speed: '100g', connector: 'LC', media: 'SMF' }),
  qsfp({ id: 'qsfp-100g-cwdm4', label: '100G CWDM4 QSFP28', protocol: 'eth', speed: '100g', connector: 'LC', media: 'SMF' }),
  qsfp({ id: 'qsfp-100g-dr', label: '100GBASE-DR QSFP28', protocol: 'eth', speed: '100g', connector: 'LC', media: 'SMF' }),
  qsfp({ id: 'qsfp-200g-sr4', label: '200GBASE-SR4 QSFP56', protocol: 'eth', speed: '200g', connector: 'MPO-12', media: 'MMF' }),
  // --- Ethernet QSFP-DD family
  qsfpdd({ id: 'qsfpdd-400g-sr8', label: '400GBASE-SR8 QSFP-DD', protocol: 'eth', speed: '400g', connector: 'MPO-16', media: 'MMF' }),
  qsfpdd({
    id: 'qsfpdd-400g-dr4',
    label: '400GBASE-DR4 QSFP-DD',
    protocol: 'eth',
    speed: '400g',
    connector: 'MPO-12',
    media: 'SMF',
    lanes: 4,
    laneSpeed: '100g',
    breakoutPeer: 'qsfp-100g-dr',
  }),
  qsfpdd({ id: 'qsfpdd-400g-fr4', label: '400GBASE-FR4 QSFP-DD', protocol: 'eth', speed: '400g', connector: 'LC', media: 'SMF' }),
  // --- Ethernet OSFP family
  osfp({
    id: 'osfp-400g-dr4',
    label: '400GBASE-DR4 OSFP',
    protocol: 'eth',
    speed: '400g',
    connector: 'MPO-12',
    media: 'SMF',
    lanes: 4,
    laneSpeed: '100g',
    breakoutPeer: 'qsfp-100g-dr',
  }),
  osfp({ id: 'osfp-400g-sr4', label: '400GBASE-SR4 OSFP', protocol: 'eth', speed: '400g', connector: 'MPO-12', media: 'MMF' }),
  osfp({ id: 'osfp-400g-fr4', label: '400GBASE-FR4 OSFP', protocol: 'eth', speed: '400g', connector: 'LC', media: 'SMF' }),
  osfp({
    id: 'osfp-800g-2xdr4',
    label: '800G 2×DR4 OSFP (twin MPO-12)',
    protocol: 'eth',
    speed: '800g',
    connector: 'MPO-12',
    media: 'SMF',
    lanes: 8,
    laneSpeed: '100g',
    breakoutPeer: 'qsfp-100g-dr',
  }),
  osfp({ id: 'osfp-800g-2xsr4', label: '800G 2×SR4 OSFP (twin MPO-12)', protocol: 'eth', speed: '800g', connector: 'MPO-12', media: 'MMF' }),
  osfp({ id: 'osfp-800g-2xfr4', label: '800G 2×FR4 OSFP (twin duplex LC)', protocol: 'eth', speed: '800g', connector: 'LC', media: 'SMF' }),
  // --- Fibre Channel
  sfp({ id: 'fc-16g-sw', label: '16G FC SW SFP+', protocol: 'fc', speed: '16g', connector: 'LC', media: 'MMF' }),
  sfp({ id: 'fc-32g-sw', label: '32G FC SW SFP28', protocol: 'fc', speed: '32g', connector: 'LC', media: 'MMF' }),
  sfp({ id: 'fc-32g-lw', label: '32G FC LW SFP28', protocol: 'fc', speed: '32g', connector: 'LC', media: 'SMF' }),
  sfp({ id: 'fc-64g-sw', label: '64G FC SW SFP56', protocol: 'fc', speed: '64g', connector: 'LC', media: 'MMF' }),
  sfp({ id: 'fc-64g-lw', label: '64G FC LW SFP56', protocol: 'fc', speed: '64g', connector: 'LC', media: 'SMF' }),
  qsfp({ id: 'fc-128g-sw', label: '128G FC SW QSFP (ISL)', protocol: 'fc', speed: '128g', connector: 'MPO-12', media: 'MMF' }),
];

const conn = (connector: MediaConnector): CableEnd => ({ type: 'connector', connector });
const plug = (formFactor: FormFactor, speed: Speed): CableEnd => ({ type: 'plug', formFactor, speed });

export const CABLES: Cable[] = [
  { id: 'cat6', label: 'Cat6 RJ45 patch', kind: 'copper', media: 'copper', grade: 'cat6', ends: [conn('RJ45'), conn('RJ45')] },
  { id: 'cat6a', label: 'Cat6A RJ45 patch', kind: 'copper', media: 'copper', grade: 'cat6a', ends: [conn('RJ45'), conn('RJ45')] },
  { id: 'lc-om2', label: 'LC-LC duplex OM2', kind: 'fiber', media: 'MMF', grade: 'OM2', ends: [conn('LC'), conn('LC')] },
  { id: 'lc-om3', label: 'LC-LC duplex OM3', kind: 'fiber', media: 'MMF', grade: 'OM3', ends: [conn('LC'), conn('LC')] },
  { id: 'lc-om4', label: 'LC-LC duplex OM4', kind: 'fiber', media: 'MMF', grade: 'OM4', ends: [conn('LC'), conn('LC')] },
  { id: 'lc-om5', label: 'LC-LC duplex OM5', kind: 'fiber', media: 'MMF', grade: 'OM5', ends: [conn('LC'), conn('LC')] },
  { id: 'lc-os2', label: 'LC-LC duplex OS2', kind: 'fiber', media: 'SMF', grade: 'OS2', ends: [conn('LC'), conn('LC')] },
  { id: 'mpo12-om3', label: 'MPO-12 trunk OM3', kind: 'fiber', media: 'MMF', grade: 'OM3', ends: [conn('MPO-12'), conn('MPO-12')] },
  { id: 'mpo12-om4', label: 'MPO-12 trunk OM4', kind: 'fiber', media: 'MMF', grade: 'OM4', ends: [conn('MPO-12'), conn('MPO-12')] },
  { id: 'mpo12-os2', label: 'MPO-12 trunk OS2', kind: 'fiber', media: 'SMF', grade: 'OS2', ends: [conn('MPO-12'), conn('MPO-12')] },
  { id: 'mpo12x2-om4', label: '2× MPO-12 trunk OM4 (800G twin-port)', kind: 'fiber', media: 'MMF', grade: 'OM4', ends: [conn('MPO-12'), conn('MPO-12')] },
  { id: 'mpo12x2-os2', label: '2× MPO-12 trunk OS2 (800G twin-port)', kind: 'fiber', media: 'SMF', grade: 'OS2', ends: [conn('MPO-12'), conn('MPO-12')] },
  { id: 'lc-os2-x2', label: '2× LC-LC duplex OS2 (800G twin-port)', kind: 'fiber', media: 'SMF', grade: 'OS2', ends: [conn('LC'), conn('LC')] },
  { id: 'mpo16-om4', label: 'MPO-16 trunk OM4', kind: 'fiber', media: 'MMF', grade: 'OM4', ends: [conn('MPO-16'), conn('MPO-16')] },
  {
    id: 'mpo12-4lc-om4',
    label: 'MPO-12 to 4× LC breakout OM4',
    kind: 'fiber',
    media: 'MMF',
    grade: 'OM4',
    ends: [conn('MPO-12'), conn('LC')],
    breakoutLanes: 4,
  },
  {
    id: 'mpo12-4lc-os2',
    label: 'MPO-12 to 4× LC breakout OS2',
    kind: 'fiber',
    media: 'SMF',
    grade: 'OS2',
    ends: [conn('MPO-12'), conn('LC')],
    breakoutLanes: 4,
  },
  {
    id: 'mpo12x2-8lc-os2',
    label: '2× MPO-12 to 8× LC breakout OS2',
    kind: 'fiber',
    media: 'SMF',
    grade: 'OS2',
    ends: [conn('MPO-12'), conn('LC')],
    breakoutLanes: 8,
  },
  { id: 'dac-sfp-10g', label: '10G SFP+ DAC', kind: 'dac', media: 'copper', maxLengthM: 5, ends: [plug('sfp', '10g'), plug('sfp', '10g')] },
  { id: 'dac-sfp28-25g', label: '25G SFP28 DAC', kind: 'dac', media: 'copper', maxLengthM: 5, ends: [plug('sfp', '25g'), plug('sfp', '25g')] },
  { id: 'dac-qsfp-40g', label: '40G QSFP+ DAC', kind: 'dac', media: 'copper', maxLengthM: 5, ends: [plug('qsfp', '40g'), plug('qsfp', '40g')] },
  { id: 'dac-qsfp28-100g', label: '100G QSFP28 DAC', kind: 'dac', media: 'copper', maxLengthM: 5, ends: [plug('qsfp', '100g'), plug('qsfp', '100g')] },
  { id: 'dac-qsfp56-200g', label: '200G QSFP56 DAC', kind: 'dac', media: 'copper', maxLengthM: 3, ends: [plug('qsfp', '200g'), plug('qsfp', '200g')] },
  { id: 'dac-qsfpdd-400g', label: '400G QSFP-DD DAC', kind: 'dac', media: 'copper', maxLengthM: 3, ends: [plug('qsfpdd', '400g'), plug('qsfpdd', '400g')] },
  { id: 'dac-sfp56-50g', label: '50G SFP56 DAC', kind: 'dac', media: 'copper', maxLengthM: 3, ends: [plug('sfp', '50g'), plug('sfp', '50g')] },
  { id: 'dac-osfp-400g', label: '400G OSFP DAC', kind: 'dac', media: 'copper', maxLengthM: 3, ends: [plug('osfp', '400g'), plug('osfp', '400g')] },
  { id: 'dac-osfp-800g', label: '800G OSFP DAC', kind: 'dac', media: 'copper', maxLengthM: 2, ends: [plug('osfp', '800g'), plug('osfp', '800g')] },
  {
    id: 'dac-qsfp-4sfp-10g',
    label: '40G QSFP+ to 4× 10G SFP+ breakout DAC',
    kind: 'dac',
    media: 'copper',
    maxLengthM: 5,
    ends: [plug('qsfp', '40g'), plug('sfp', '10g')],
    breakoutLanes: 4,
  },
  {
    id: 'dac-qsfp28-4sfp28',
    label: '100G QSFP28 to 4× 25G SFP28 breakout DAC',
    kind: 'dac',
    media: 'copper',
    maxLengthM: 5,
    ends: [plug('qsfp', '100g'), plug('sfp', '25g')],
    breakoutLanes: 4,
  },
  {
    id: 'dac-qsfpdd-4qsfp28',
    label: '400G QSFP-DD to 4× 100G QSFP28 breakout DAC',
    kind: 'dac',
    media: 'copper',
    maxLengthM: 3,
    ends: [plug('qsfpdd', '400g'), plug('qsfp', '100g')],
    breakoutLanes: 4,
  },
  { id: 'aoc-sfp28-25g', label: '25G SFP28 AOC', kind: 'aoc', media: 'MMF', maxLengthM: 30, ends: [plug('sfp', '25g'), plug('sfp', '25g')] },
  { id: 'aoc-qsfp28-100g', label: '100G QSFP28 AOC', kind: 'aoc', media: 'MMF', maxLengthM: 30, ends: [plug('qsfp', '100g'), plug('qsfp', '100g')] },
  {
    id: 'aoc-qsfp28-4sfp28',
    label: '100G QSFP28 to 4× 25G SFP28 breakout AOC',
    kind: 'aoc',
    media: 'MMF',
    maxLengthM: 30,
    ends: [plug('qsfp', '100g'), plug('sfp', '25g')],
    breakoutLanes: 4,
  },
  { id: 'sas-minisas-hd', label: 'Mini-SAS HD (SFF-8644)', kind: 'sas', media: 'copper', ends: [conn('SAS'), conn('SAS')] },
];

/** Twisted-pair reach between native RJ45 ports, by link speed and cable grade (TIA-568 / IEEE 802.3). */
export const BASE_T_REACH_M: Record<string, Partial<Record<CableGrade, number>>> = {
  '100m': { cat6: 100, cat6a: 100 },
  '1g': { cat6: 100, cat6a: 100 },
  // 10GBASE-T on Cat6 is 55 m at best (37–55 m depending on alien crosstalk, TIA TSB-155).
  '10g': { cat6: 55, cat6a: 100 },
};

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

const GRADE_LABEL: Record<CableGrade, string> = { OM2: 'OM2', OM3: 'OM3', OM4: 'OM4', OM5: 'OM5', OS2: 'OS2', cat6: 'Cat6', cat6a: 'Cat6A' };

export function gradeLabel(g: CableGrade): string {
  return GRADE_LABEL[g];
}

function metres(m: number): string {
  return m >= 1000 ? `${m / 1000} km` : `${m} m`;
}

/** Reach for display, e.g. "70 m OM3 / 100 m OM4" or "10 km". */
export function reachLabel(o: Optic): string {
  const entries = Object.entries(o.reachM) as [CableGrade, number][];
  if (!entries.length) return '';
  if (new Set(entries.map(([, m]) => m)).size === 1 && (o.media === 'SMF' || entries.length === 1)) return metres(entries[0]![1]);
  return entries.map(([g, m]) => `${metres(m)} ${gradeLabel(g)}`).join(' / ');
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
