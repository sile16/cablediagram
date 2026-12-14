/**
 * Catalog of generic (vendor-neutral) switches, patch panels, servers and horizontal cable managers.
 *
 * Faceplates are generated procedurally: each model is a list of port sections,
 * laid out left-to-right at real-world proportions (~5.6 world units per mm,
 * matching purerackdiagram's ~260 units per RU). The same layout drives both
 * the SVG faceplate drawing and the port coordinates used for cable routing.
 */

import { RACK_WIDTH, RU_HEIGHT, type DeviceRole, type Face, type PortCage, type PortDef, type PortProtocol } from '../model/types';

/** Cage outline sizes in world units (w x h). */
export const CAGE_SIZE: Record<PortCage, { w: number; h: number }> = {
  rj45: { w: 72, h: 60 },
  sfp: { w: 64, h: 40 },
  qsfp: { w: 92, h: 46 },
  qsfpdd: { w: 96, h: 54 },
  osfp: { w: 100, h: 60 },
  lc: { w: 70, h: 52 },
  mpo: { w: 92, h: 38 },
  sas: { w: 86, h: 42 },
};

export interface PortSection {
  /** Port name for the 1-based index within the section. */
  name: (n: number) => string;
  count: number;
  cage: PortCage;
  protocol: PortProtocol;
  speeds: string[];
  /** Rows of ports (1, 2 or 4). Ports are numbered column-major: 1 top-left, 2 below it. */
  rows: number;
  /** Extra gap inserted after every `block` columns. */
  block?: number;
  label?: string;
  services?: string[];
  /** Breakout lanes per port; defaults by cage (QSFP 4, QSFP-DD / OSFP 8). */
  lanes?: number;
}

export interface CatalogModel {
  id: string;
  /** Full generic description, shown on the device and in exports. */
  label: string;
  /**
   * Picker grouping: models with the same family share one dropdown entry and
   * differ by `variant` (speed, cage, port count), offered as a sub-option.
   */
  family: string;
  variant: string;
  /** Shipping vendor models with this port layout (2022 onward), for orientation only. */
  examples?: string;
  /** Kept so saved projects still load, but not offered for new devices. */
  hidden?: boolean;
  roles: DeviceRole[];
  heightRu: number;
  defaultPortsFace: Face;
  /** Default name prefix for new devices of this model. */
  namePrefix: string;
  sections: PortSection[];
  /** Out-of-band mgmt + console block at the left (switches only). */
  oobMgmt?: boolean;
  psus: number;
  fans: number;
  description: string;
  /** A horizontal cable manager: no ports; cables from the devices next to it are dressed through it. */
  cableManager?: boolean;
  /** Typical depth in mm, where it differs from the role default (model/physical.ts). */
  depthMm?: number;
  /** Rails the chassis is fixed to, where it isn't those of its port face (servers: front). */
  mount?: Face;
}

const eth = (n: number) => `Eth1/${n}`;
const fc = (n: number) => `fc1/${n}`;
const gi = (n: number) => `Gi1/0/${n}`;
const te = (n: number) => `Te1/1/${n}`;
const pp = (n: number) => `P${String(n).padStart(2, '0')}`;

/** Services tag for auxiliary switch ports (e.g. 2× 10G SFP+ on spine switches) that auto-cabling leaves alone. */
export const AUX_SERVICE = 'aux';

type SwitchSpec = Omit<CatalogModel, 'defaultPortsFace' | 'psus' | 'fans' | 'oobMgmt' | 'description'> &
  Partial<Pick<CatalogModel, 'psus' | 'fans' | 'oobMgmt' | 'description'>>;

function sw(spec: SwitchSpec): CatalogModel {
  return {
    defaultPortsFace: 'rear',
    psus: 2,
    fans: spec.heightRu >= 2 ? 6 : 4,
    oobMgmt: true,
    description: spec.examples ? `e.g. ${spec.examples}` : '',
    ...spec,
  };
}

function panel(spec: Omit<SwitchSpec, 'roles' | 'namePrefix'>): CatalogModel {
  return sw({ ...spec, roles: ['patch'], namePrefix: 'PP', psus: 0, fans: 0, oobMgmt: false });
}

const nic = (slot: number) => (n: number) => `NIC${slot}-${n}`;
const lom = (n: number) => `LOM${n}`;

/** A generic rack server: drive bays at the front, NICs and the BMC (mgmt0) at the rear. Mounted on the front rails. */
function server(spec: Omit<SwitchSpec, 'roles' | 'namePrefix'>): CatalogModel {
  return sw({ ...spec, roles: ['server'], namePrefix: 'SRV', psus: 2, fans: 0, oobMgmt: true, mount: 'front' } as SwitchSpec);
}

/** A horizontal cable manager: mounts on the rails of the face it serves, next to the switches it dresses. */
function manager(spec: Pick<CatalogModel, 'id' | 'label' | 'variant' | 'heightRu' | 'description'>): CatalogModel {
  return {
    ...spec,
    family: 'Horizontal cable manager',
    roles: ['other'],
    defaultPortsFace: 'rear',
    namePrefix: 'HCM',
    sections: [],
    psus: 0,
    fans: 0,
    oobMgmt: false,
    cableManager: true,
    // Finger ducts stand off the rails by about 3–4 in; an estimate, editable per device.
    depthMm: 100,
  };
}

/** Ethernet port sections numbered consecutively across sections. */
function ethSections(...parts: Omit<PortSection, 'name' | 'protocol'>[]): PortSection[] {
  let base = 0;
  return parts.map((part) => {
    const offset = base;
    base += part.count;
    return { ...part, protocol: 'eth' as const, name: (n: number) => eth(offset + n) };
  });
}

const S25 = ['1g', '10g', '25g'];
const Q100 = ['40g', '100g'];
const DD400 = ['100g', '200g', '400g'];
const DD800 = ['100g', '200g', '400g', '800g'];
const OSFP400 = ['100g', '200g', '400g'];
const OSFP800 = ['100g', '200g', '400g', '800g'];
const AUX = { count: 2, cage: 'sfp' as const, speeds: ['1g', '10g'], rows: 2, label: 'Aux', services: [AUX_SERVICE] };

// Port layouts verified against vendor datasheets (Arista / Cisco), Dec 2026.
export const CATALOG: CatalogModel[] = [
  // ---- Management (1GbE copper)
  sw({
    id: 'mgmt-24x1g-4x10g',
    label: '1GbE Mgmt 24× RJ45 + 4× 10G SFP+ (1U)',
    family: '24× 1G RJ45 + 4× SFP+ uplinks',
    variant: '10G SFP+ uplinks',
    examples: 'Cisco Catalyst 9200L-24T-4X',
    roles: ['mgmt'],
    heightRu: 1,
    namePrefix: 'MGMT-SW',
    sections: [
      { name: gi, count: 24, cage: 'rj45', protocol: 'eth', speeds: ['100m', '1g'], rows: 2, block: 6 },
      { name: te, count: 4, cage: 'sfp', protocol: 'eth', speeds: ['1g', '10g'], rows: 2, label: 'Uplink' },
    ],
    oobMgmt: false,
    psus: 1,
    fans: 2,
  }),
  sw({
    id: 'mgmt-48x1g-4x10g',
    label: '1GbE Mgmt 48× RJ45 + 4× 10G SFP+ (1U)',
    family: '48× 1G RJ45 + 4× SFP uplinks',
    variant: '10G SFP+ uplinks',
    examples: 'Cisco Catalyst 9200L-48T-4X',
    roles: ['mgmt'],
    heightRu: 1,
    namePrefix: 'MGMT-SW',
    sections: [
      { name: gi, count: 48, cage: 'rj45', protocol: 'eth', speeds: ['100m', '1g'], rows: 2, block: 6 },
      { name: te, count: 4, cage: 'sfp', protocol: 'eth', speeds: ['1g', '10g'], rows: 2, label: 'Uplink' },
    ],
    oobMgmt: false,
    fans: 3,
  }),
  sw({
    id: 'mgmt-48x1g-4x25g',
    label: '1GbE Mgmt 48× RJ45 + 4× 25G SFP28 (1U)',
    family: '48× 1G RJ45 + 4× SFP uplinks',
    variant: '25G SFP28 uplinks',
    examples: 'Arista 7010TX-48 / 7010TX-48C',
    roles: ['mgmt'],
    heightRu: 1,
    namePrefix: 'MGMT-SW',
    sections: [
      { name: gi, count: 48, cage: 'rj45', protocol: 'eth', speeds: ['100m', '1g'], rows: 2, block: 6 },
      { name: te, count: 4, cage: 'sfp', protocol: 'eth', speeds: ['1g', '10g', '25g'], rows: 2, label: 'Uplink' },
    ],
    fans: 3,
  }),
  sw({
    id: 'mgmt-48x1g-4x25g-2x100g',
    label: '1GbE Mgmt 48× RJ45 + 4× 25G SFP28 + 2× 100G QSFP28 (1U)',
    family: '48× 1G RJ45 + 4× 25G SFP28 + 2× 100G QSFP28',
    variant: '1U',
    examples: 'Cisco Nexus 9348GC-FX3, 9348GC-FXP',
    roles: ['mgmt'],
    heightRu: 1,
    namePrefix: 'MGMT-SW',
    sections: [
      { name: gi, count: 48, cage: 'rj45', protocol: 'eth', speeds: ['100m', '1g'], rows: 2, block: 6 },
      { name: (n) => eth(48 + n), count: 4, cage: 'sfp', protocol: 'eth', speeds: S25, rows: 2, label: 'Uplink' },
      { name: (n) => eth(52 + n), count: 2, cage: 'qsfp', protocol: 'eth', speeds: Q100, rows: 2, label: 'Uplink' },
    ],
    fans: 3,
  }),

  // ---- Fibre Channel
  sw({
    id: 'fc-24x32g',
    label: 'FC 24× 32G SFP (1U)',
    family: '24-port FC',
    variant: '32G',
    examples: 'Brocade G610',
    roles: ['fc'],
    heightRu: 1,
    namePrefix: 'FC-SW',
    sections: [{ name: fc, count: 24, cage: 'sfp', protocol: 'fc', speeds: ['8g', '16g', '32g'], rows: 2, block: 4 }],
    fans: 3,
  }),
  sw({
    id: 'fc-24x64g',
    label: 'FC 24× 64G SFP (1U)',
    family: '24-port FC',
    variant: '64G',
    examples: 'Cisco MDS 9124V',
    roles: ['fc'],
    heightRu: 1,
    namePrefix: 'FC-SW',
    sections: [{ name: fc, count: 24, cage: 'sfp', protocol: 'fc', speeds: ['16g', '32g', '64g'], rows: 2, block: 4 }],
    fans: 3,
  }),
  sw({
    id: 'fc-48x32g',
    label: 'FC 48× 32G SFP (1U)',
    family: '48-port FC',
    variant: '32G',
    examples: 'Cisco MDS 9148T',
    roles: ['fc'],
    heightRu: 1,
    namePrefix: 'FC-SW',
    sections: [{ name: fc, count: 48, cage: 'sfp', protocol: 'fc', speeds: ['8g', '16g', '32g'], rows: 2, block: 4 }],
  }),
  sw({
    id: 'fc-48x64g',
    label: 'FC 48× 64G SFP (1U)',
    family: '48-port FC',
    variant: '64G',
    examples: 'Cisco MDS 9148V',
    roles: ['fc'],
    heightRu: 1,
    namePrefix: 'FC-SW',
    sections: [{ name: fc, count: 48, cage: 'sfp', protocol: 'fc', speeds: ['16g', '32g', '64g'], rows: 2, block: 4 }],
  }),
  sw({
    id: 'fc-48x64g-4x128g',
    label: 'FC 48× 64G SFP + 4× 128G QSFP ISL (1U)',
    family: '48-port FC',
    variant: '64G + 4× 128G QSFP ISL',
    examples: 'Brocade G720',
    roles: ['fc'],
    heightRu: 1,
    namePrefix: 'FC-SW',
    sections: [
      { name: fc, count: 48, cage: 'sfp', protocol: 'fc', speeds: ['16g', '32g', '64g'], rows: 2, block: 4 },
      { name: (n) => `fc1/${48 + n}`, count: 4, cage: 'qsfp', protocol: 'fc', speeds: ['128g'], rows: 2, label: 'ISL' },
    ],
  }),
  sw({
    id: 'fc-96x32g',
    label: 'FC 96× 32G SFP (2U)',
    family: '96-port FC (2U)',
    variant: '32G',
    examples: 'Cisco MDS 9396T',
    roles: ['fc'],
    heightRu: 2,
    namePrefix: 'FC-SW',
    sections: [{ name: fc, count: 96, cage: 'sfp', protocol: 'fc', speeds: ['8g', '16g', '32g'], rows: 4, block: 4 }],
  }),
  sw({
    id: 'fc-96x64g',
    label: 'FC 96× 64G SFP (2U)',
    family: '96-port FC (2U)',
    variant: '64G',
    examples: 'Cisco MDS 9396V, Brocade G730',
    roles: ['fc'],
    heightRu: 2,
    namePrefix: 'FC-SW',
    sections: [{ name: fc, count: 96, cage: 'sfp', protocol: 'fc', speeds: ['16g', '32g', '64g'], rows: 4, block: 4 }],
  }),

  // ---- Ethernet data: SFP access ports + QSFP uplinks
  sw({
    id: 'eth-48x25g-6x100g',
    label: 'Ethernet 48× 25G SFP28 + 6× 100G QSFP28 (1U)',
    family: '48× SFP + QSFP uplinks',
    variant: '25G + 6× 100G',
    examples: 'Cisco Nexus 93180YC-FX3',
    roles: ['data'],
    heightRu: 1,
    namePrefix: 'DATA-SW',
    sections: ethSections({ count: 48, cage: 'sfp', speeds: S25, rows: 2, block: 6 }, { count: 6, cage: 'qsfp', speeds: Q100, rows: 2 }),
  }),
  sw({
    id: 'eth-48x25g-8x100g',
    label: 'Ethernet 48× 25G SFP28 + 8× 100G QSFP28 (1U)',
    family: '48× SFP + QSFP uplinks',
    variant: '25G + 8× 100G',
    examples: 'Arista 7050SX3-48YC8, 7280SR3-48YC8',
    roles: ['data'],
    heightRu: 1,
    namePrefix: 'DATA-SW',
    sections: ethSections({ count: 48, cage: 'sfp', speeds: S25, rows: 2, block: 6 }, { count: 8, cage: 'qsfp', speeds: Q100, rows: 2 }),
  }),
  sw({
    id: 'eth-48x25g-12x100g',
    label: 'Ethernet 48× 25G SFP28 + 12× 100G QSFP28 (1U)',
    family: '48× SFP + QSFP uplinks',
    variant: '25G + 12× 100G',
    examples: 'Arista 7050SX3-48YC12; Cisco Nexus 93240YC-FX2 (1.2U: leave the U below free)',
    roles: ['data'],
    heightRu: 1,
    namePrefix: 'DATA-SW',
    sections: ethSections({ count: 48, cage: 'sfp', speeds: S25, rows: 2, block: 6 }, { count: 12, cage: 'qsfp', speeds: Q100, rows: 2 }),
  }),
  sw({
    id: 'eth-48x25g-4x400g',
    label: 'Ethernet 48× 25G SFP28 + 4× 400G QSFP-DD (1U)',
    family: '48× SFP + QSFP uplinks',
    variant: '25G + 4× 400G QSFP-DD',
    examples: 'Arista 7050X4-48Y-4DF',
    roles: ['data'],
    heightRu: 1,
    namePrefix: 'DATA-SW',
    sections: ethSections({ count: 48, cage: 'sfp', speeds: S25, rows: 2, block: 6 }, { count: 4, cage: 'qsfpdd', speeds: DD400, rows: 2 }),
  }),
  sw({
    id: 'eth-48x100g-sfpdd-8x400g',
    label: 'Ethernet 48× 100G SFP-DD + 8× 400G QSFP-DD (1U)',
    family: '48× SFP + QSFP uplinks',
    variant: '100G SFP-DD + 8× 400G QSFP-DD',
    examples: 'Arista 7050SDX4-48D8 (SFP-DD), 7050SPX4-48D8 (DSFP)',
    roles: ['data'],
    heightRu: 1,
    namePrefix: 'DATA-SW',
    sections: ethSections(
      { count: 48, cage: 'sfp', speeds: ['10g', '25g', '50g', '100g'], rows: 2, block: 6, label: 'SFP-DD' },
      { count: 8, cage: 'qsfpdd', speeds: DD400, rows: 2 },
    ),
  }),
  sw({
    id: 'eth-48x10g-6x100g',
    label: 'Ethernet 48× 10G SFP+ + 6× 100G QSFP28 (1U)',
    family: '48× SFP + QSFP uplinks',
    variant: '10G + 6× 100G (legacy)',
    hidden: true,
    roles: ['data'],
    heightRu: 1,
    namePrefix: 'DATA-SW',
    sections: ethSections({ count: 48, cage: 'sfp', speeds: ['1g', '10g'], rows: 2, block: 6 }, { count: 6, cage: 'qsfp', speeds: Q100, rows: 2 }),
  }),
  sw({
    id: 'eth-96x25g-12x100g',
    label: 'Ethernet 96× 25G SFP28 + 12× 100G QSFP28 (2U)',
    family: '96× 25G SFP28 + 12× 100G QSFP28 (2U)',
    variant: '2U',
    examples: 'Cisco Nexus 93360YC-FX2',
    roles: ['data'],
    heightRu: 2,
    namePrefix: 'DATA-SW',
    sections: ethSections({ count: 96, cage: 'sfp', speeds: S25, rows: 4, block: 6 }, { count: 12, cage: 'qsfp', speeds: Q100, rows: 4 }),
  }),
  sw({
    id: 'eth-48x10gt-6x100g',
    label: 'Ethernet 48× 10GBASE-T + 6× 100G QSFP28 (1U)',
    family: '48× 10GBASE-T RJ45 + QSFP uplinks',
    variant: '6× 100G uplinks',
    examples: 'Cisco Nexus 93108TC-FX3P',
    roles: ['data'],
    heightRu: 1,
    namePrefix: 'DATA-SW',
    sections: ethSections({ count: 48, cage: 'rj45', speeds: ['100m', '1g', '10g'], rows: 2, block: 6 }, { count: 6, cage: 'qsfp', speeds: Q100, rows: 2 }),
  }),
  sw({
    id: 'eth-48x10gt-8x100g',
    label: 'Ethernet 48× 10GBASE-T + 8× 100G QSFP28 (1U)',
    family: '48× 10GBASE-T RJ45 + QSFP uplinks',
    variant: '8× 100G uplinks',
    examples: 'Arista 7050TX3-48C8',
    roles: ['data'],
    heightRu: 1,
    namePrefix: 'DATA-SW',
    sections: ethSections({ count: 48, cage: 'rj45', speeds: ['100m', '1g', '10g'], rows: 2, block: 6 }, { count: 8, cage: 'qsfp', speeds: Q100, rows: 2 }),
  }),

  // ---- Ethernet data: all-QSFP leaf / spine (1U)
  sw({
    id: 'eth-32x100g',
    label: 'Ethernet 32× 100G QSFP28 (1U)',
    family: '32-port QSFP',
    variant: '100G QSFP28',
    examples: 'Arista 7050CX3-32S / 7050CX3-32C',
    roles: ['data'],
    heightRu: 1,
    namePrefix: 'DATA-SW',
    sections: [...ethSections({ count: 32, cage: 'qsfp', speeds: Q100, rows: 2, block: 4 }), { ...AUX, name: (n) => eth(32 + n), protocol: 'eth' }],
    fans: 5,
  }),
  sw({
    id: 'eth-32x400g',
    label: 'Ethernet 32× 400G QSFP-DD (1U)',
    family: '32-port QSFP',
    variant: '400G QSFP-DD',
    examples: 'Arista 7050DX4-32S, 7060DX5-32; Cisco Nexus 9332D-GX2B',
    roles: ['data'],
    heightRu: 1,
    namePrefix: 'DATA-SW',
    sections: [...ethSections({ count: 32, cage: 'qsfpdd', speeds: DD400, rows: 2, block: 4 }), { ...AUX, name: (n) => eth(32 + n), protocol: 'eth' }],
    fans: 6,
  }),
  sw({
    id: 'eth-32x400g-osfp',
    label: 'Ethernet 32× 400G OSFP (1U)',
    family: '32-port QSFP',
    variant: '400G OSFP',
    examples: 'Arista 7050PX4-32S',
    roles: ['data'],
    heightRu: 1,
    namePrefix: 'DATA-SW',
    sections: [
      ...ethSections({ count: 32, cage: 'osfp', speeds: OSFP400, rows: 2, block: 4, lanes: 4 }),
      { ...AUX, name: (n) => eth(32 + n), protocol: 'eth' },
    ],
    fans: 6,
  }),
  sw({
    id: 'eth-32x800g-osfp',
    label: 'Ethernet 32× 800G OSFP (1U)',
    family: '32-port QSFP',
    variant: '800G OSFP',
    examples: 'Arista 7060X6-32PE, 7060PX5-64E',
    roles: ['data'],
    heightRu: 1,
    namePrefix: 'DATA-SW',
    sections: [...ethSections({ count: 32, cage: 'osfp', speeds: OSFP800, rows: 2, block: 4 }), { ...AUX, name: (n) => eth(32 + n), protocol: 'eth' }],
    fans: 6,
  }),
  sw({
    id: 'eth-32x800g',
    label: 'Ethernet 32× 800G QSFP-DD (1U)',
    family: '32-port QSFP',
    variant: '800G QSFP-DD',
    examples: 'Arista 7060DX5-64E',
    roles: ['data'],
    heightRu: 1,
    namePrefix: 'DATA-SW',
    sections: [...ethSections({ count: 32, cage: 'qsfpdd', speeds: DD800, rows: 2, block: 4 }), { ...AUX, name: (n) => eth(32 + n), protocol: 'eth' }],
    fans: 6,
  }),
  sw({
    id: 'eth-36x100g',
    label: 'Ethernet 36× 100G QSFP28 (1U)',
    family: '36× 100G QSFP28',
    variant: '1U',
    examples: 'Cisco Nexus 9336C-FX2',
    roles: ['data'],
    heightRu: 1,
    namePrefix: 'DATA-SW',
    sections: ethSections({ count: 36, cage: 'qsfp', speeds: Q100, rows: 2, block: 6 }),
    fans: 6,
  }),
  sw({
    id: 'eth-16x400g',
    label: 'Ethernet 16× 400G QSFP-DD (1U)',
    family: '16 / 24-port 400G',
    variant: '16× 400G QSFP-DD',
    examples: 'Cisco Nexus 9316D-GX',
    roles: ['data'],
    heightRu: 1,
    namePrefix: 'DATA-SW',
    sections: ethSections({ count: 16, cage: 'qsfpdd', speeds: DD400, rows: 2, block: 4 }),
  }),
  sw({
    id: 'eth-24x400g',
    label: 'Ethernet 24× 400G QSFP-DD (1U)',
    family: '16 / 24-port 400G',
    variant: '24× 400G QSFP-DD',
    examples: 'Arista 7280DR3-24',
    roles: ['data'],
    heightRu: 1,
    namePrefix: 'DATA-SW',
    sections: ethSections({ count: 24, cage: 'qsfpdd', speeds: DD400, rows: 2, block: 4 }),
  }),
  sw({
    id: 'eth-24x400g-osfp',
    label: 'Ethernet 24× 400G OSFP (1U)',
    family: '16 / 24-port 400G',
    variant: '24× 400G OSFP',
    examples: 'Arista 7280PR3-24',
    roles: ['data'],
    heightRu: 1,
    namePrefix: 'DATA-SW',
    sections: ethSections({ count: 24, cage: 'osfp', speeds: OSFP400, rows: 2, block: 4, lanes: 4 }),
  }),
  sw({
    id: 'eth-28x100g-8x400g',
    label: 'Ethernet 28× 100G QSFP28 + 8× 400G QSFP-DD (1U)',
    family: '100G + 400G mixed',
    variant: '28× 100G + 8× 400G QSFP-DD',
    examples: 'Cisco Nexus 93600CD-GX',
    roles: ['data'],
    heightRu: 1,
    namePrefix: 'DATA-SW',
    sections: ethSections({ count: 28, cage: 'qsfp', speeds: Q100, rows: 2, block: 4 }, { count: 8, cage: 'qsfpdd', speeds: DD400, rows: 2 }),
  }),
  sw({
    id: 'eth-32x100g-4x400g',
    label: 'Ethernet 32× 100G QSFP28 + 4× 400G QSFP-DD (1U)',
    family: '100G + 400G mixed',
    variant: '32× 100G + 4× 400G QSFP-DD',
    examples: 'Arista 7280CR3-32D4',
    roles: ['data'],
    heightRu: 1,
    namePrefix: 'DATA-SW',
    sections: ethSections({ count: 32, cage: 'qsfp', speeds: Q100, rows: 2, block: 4 }, { count: 4, cage: 'qsfpdd', speeds: DD400, rows: 2 }),
  }),
  sw({
    id: 'eth-32x100g-4x400g-osfp',
    label: 'Ethernet 32× 100G QSFP28 + 4× 400G OSFP (1U)',
    family: '100G + 400G mixed',
    variant: '32× 100G + 4× 400G OSFP',
    examples: 'Arista 7280CR3-32P4',
    roles: ['data'],
    heightRu: 1,
    namePrefix: 'DATA-SW',
    sections: ethSections({ count: 32, cage: 'qsfp', speeds: Q100, rows: 2, block: 4 }, { count: 4, cage: 'osfp', speeds: OSFP400, rows: 2, lanes: 4 }),
  }),
  sw({
    id: 'eth-48x100g-8x400g',
    label: 'Ethernet 48× 100G QSFP28 + 8× 400G QSFP-DD (2U)',
    family: '100G + 400G mixed',
    variant: '48× 100G + 8× 400G QSFP-DD (2U)',
    examples: 'Arista 7050CX4M-48D8',
    roles: ['data'],
    heightRu: 2,
    namePrefix: 'DATA-SW',
    sections: [
      ...ethSections({ count: 48, cage: 'qsfp', speeds: Q100, rows: 4, block: 4 }, { count: 8, cage: 'qsfpdd', speeds: DD400, rows: 4 }),
      { ...AUX, name: (n) => eth(56 + n), protocol: 'eth' },
    ],
  }),

  // ---- Ethernet data: high-density spine (2U)
  sw({
    id: 'eth-64x100g',
    label: 'Ethernet 64× 100G QSFP28 (2U)',
    family: 'High-density spine (2U)',
    variant: '64× 100G QSFP28',
    examples: 'Cisco Nexus 9364C-GX',
    roles: ['data'],
    heightRu: 2,
    namePrefix: 'DATA-SW',
    sections: ethSections({ count: 64, cage: 'qsfp', speeds: Q100, rows: 4, block: 4 }),
  }),
  sw({
    id: 'eth-48x400g',
    label: 'Ethernet 48× 400G QSFP-DD (2U)',
    family: 'High-density spine (2U)',
    variant: '48× 400G QSFP-DD',
    examples: 'Cisco Nexus 9348D-GX2A',
    roles: ['data'],
    heightRu: 2,
    namePrefix: 'DATA-SW',
    sections: [...ethSections({ count: 48, cage: 'qsfpdd', speeds: DD400, rows: 4, block: 4 }), { ...AUX, name: (n) => eth(48 + n), protocol: 'eth' }],
  }),
  sw({
    id: 'eth-64x400g',
    label: 'Ethernet 64× 400G QSFP-DD (2U)',
    family: 'High-density spine (2U)',
    variant: '64× 400G QSFP-DD',
    examples: 'Arista 7060DX5-64S; Cisco Nexus 9364D-GX2A',
    roles: ['data'],
    heightRu: 2,
    namePrefix: 'DATA-SW',
    sections: [...ethSections({ count: 64, cage: 'qsfpdd', speeds: DD400, rows: 4, block: 4 }), { ...AUX, name: (n) => eth(64 + n), protocol: 'eth' }],
  }),
  sw({
    id: 'eth-64x800g-osfp',
    label: 'Ethernet 64× 800G OSFP (2U)',
    family: 'High-density spine (2U)',
    variant: '64× 800G OSFP',
    examples: 'Arista 7060X6-64PE; Cisco Nexus N9364E-SG2-O',
    roles: ['data'],
    heightRu: 2,
    namePrefix: 'DATA-SW',
    sections: [...ethSections({ count: 64, cage: 'osfp', speeds: OSFP800, rows: 4, block: 4 }), { ...AUX, name: (n) => eth(64 + n), protocol: 'eth' }],
  }),
  sw({
    id: 'eth-64x800g',
    label: 'Ethernet 64× 800G QSFP-DD (2U)',
    family: 'High-density spine (2U)',
    variant: '64× 800G QSFP-DD',
    examples: 'Cisco Nexus N9364E-SG2-Q',
    roles: ['data'],
    heightRu: 2,
    namePrefix: 'DATA-SW',
    sections: ethSections({ count: 64, cage: 'qsfpdd', speeds: DD800, rows: 4, block: 4 }),
  }),

  // ---- Patch panels (generic)
  panel({
    id: 'pp-12lc',
    label: 'Fiber patch panel 12× LC duplex (1U)',
    family: 'Fiber LC duplex patch panel',
    variant: '12 ports (1U)',
    heightRu: 1,
    sections: [{ name: pp, count: 12, cage: 'lc', protocol: 'passive', speeds: [], rows: 1, block: 6 }],
  }),
  panel({
    id: 'pp-24lc',
    label: 'Fiber patch panel 24× LC duplex (1U)',
    family: 'Fiber LC duplex patch panel',
    variant: '24 ports (1U)',
    heightRu: 1,
    sections: [{ name: pp, count: 24, cage: 'lc', protocol: 'passive', speeds: [], rows: 1, block: 6 }],
  }),
  panel({
    id: 'pp-48lc',
    label: 'Fiber patch panel 48× LC duplex (1U)',
    family: 'Fiber LC duplex patch panel',
    variant: '48 ports (1U)',
    heightRu: 1,
    sections: [{ name: pp, count: 48, cage: 'lc', protocol: 'passive', speeds: [], rows: 2, block: 6 }],
  }),
  panel({
    id: 'pp-72lc',
    label: 'Fiber patch panel 72× LC duplex (1U high density)',
    family: 'Fiber LC duplex patch panel',
    variant: '72 ports (1U high density)',
    heightRu: 1,
    sections: [{ name: pp, count: 72, cage: 'lc', protocol: 'passive', speeds: [], rows: 3, block: 6 }],
  }),
  panel({
    id: 'pp-96lc',
    label: 'Fiber patch panel 96× LC duplex (2U)',
    family: 'Fiber LC duplex patch panel',
    variant: '96 ports (2U)',
    heightRu: 2,
    sections: [{ name: pp, count: 96, cage: 'lc', protocol: 'passive', speeds: [], rows: 4, block: 6 }],
  }),
  panel({
    id: 'pp-144lc',
    label: 'Fiber patch panel 144× LC duplex (2U high density)',
    family: 'Fiber LC duplex patch panel',
    variant: '144 ports (2U high density)',
    heightRu: 2,
    sections: [{ name: pp, count: 144, cage: 'lc', protocol: 'passive', speeds: [], rows: 6, block: 6 }],
  }),
  panel({
    id: 'pp-6mpo',
    label: 'Fiber patch panel 6× MPO (1U)',
    family: 'Fiber MPO patch panel',
    variant: '6 ports (1U)',
    heightRu: 1,
    sections: [{ name: pp, count: 6, cage: 'mpo', protocol: 'passive', speeds: [], rows: 1, block: 6 }],
  }),
  panel({
    id: 'pp-12mpo',
    label: 'Fiber patch panel 12× MPO-12 (1U)',
    family: 'Fiber MPO patch panel',
    variant: '12 ports (1U)',
    heightRu: 1,
    sections: [{ name: pp, count: 12, cage: 'mpo', protocol: 'passive', speeds: [], rows: 1, block: 6 }],
  }),
  panel({
    id: 'pp-24mpo',
    label: 'Fiber patch panel 24× MPO (1U)',
    family: 'Fiber MPO patch panel',
    variant: '24 ports (1U)',
    heightRu: 1,
    sections: [{ name: pp, count: 24, cage: 'mpo', protocol: 'passive', speeds: [], rows: 2, block: 6 }],
  }),
  panel({
    id: 'pp-48mpo',
    label: 'Fiber patch panel 48× MPO (2U)',
    family: 'Fiber MPO patch panel',
    variant: '48 ports (2U)',
    heightRu: 2,
    sections: [{ name: pp, count: 48, cage: 'mpo', protocol: 'passive', speeds: [], rows: 4, block: 6 }],
  }),
  panel({
    id: 'pp-24rj45',
    label: 'Copper patch panel 24× RJ45 (1U)',
    family: 'Copper RJ45 patch panel',
    variant: '24 ports (1U)',
    heightRu: 1,
    sections: [{ name: pp, count: 24, cage: 'rj45', protocol: 'passive', speeds: [], rows: 1, block: 6 }],
  }),
  panel({
    id: 'pp-48rj45',
    label: 'Copper patch panel 48× RJ45 (1U)',
    family: 'Copper RJ45 patch panel',
    variant: '48 ports (1U)',
    heightRu: 1,
    sections: [{ name: pp, count: 48, cage: 'rj45', protocol: 'passive', speeds: [], rows: 2, block: 6 }],
  }),
  panel({
    id: 'pp-96rj45',
    label: 'Copper patch panel 96× RJ45 (2U)',
    family: 'Copper RJ45 patch panel',
    variant: '96 ports (2U)',
    heightRu: 2,
    sections: [{ name: pp, count: 96, cage: 'rj45', protocol: 'passive', speeds: [], rows: 4, block: 6 }],
  }),

  // ---- Servers (generic). Ports are on the rear; cable lengths include a service loop so they can slide out.
  server({
    id: 'srv-1u-2x25g',
    label: 'Server 1U, 2× 25G SFP28 + 2× 1G RJ45',
    family: 'Server 1U',
    variant: '2× 25G SFP28',
    heightRu: 1,
    sections: [
      { name: nic(1), count: 2, cage: 'sfp', protocol: 'eth', speeds: ['10g', '25g'], rows: 1, label: 'NIC 1' },
      { name: lom, count: 2, cage: 'rj45', protocol: 'eth', speeds: ['100m', '1g'], rows: 1, label: 'LOM' },
    ],
  }),
  server({
    id: 'srv-1u-2x100g',
    label: 'Server 1U, 2× 100G QSFP28 + 2× 1G RJ45',
    family: 'Server 1U',
    variant: '2× 100G QSFP28',
    heightRu: 1,
    sections: [
      { name: nic(1), count: 2, cage: 'qsfp', protocol: 'eth', speeds: ['40g', '100g'], rows: 1, label: 'NIC 1' },
      { name: lom, count: 2, cage: 'rj45', protocol: 'eth', speeds: ['100m', '1g'], rows: 1, label: 'LOM' },
    ],
  }),
  server({
    id: 'srv-2u-4x25g',
    label: 'Server 2U, 4× 25G SFP28 + 2× 1G RJ45',
    family: 'Server 2U',
    variant: '4× 25G SFP28',
    heightRu: 2,
    sections: [
      { name: nic(1), count: 2, cage: 'sfp', protocol: 'eth', speeds: ['10g', '25g'], rows: 1, label: 'NIC 1' },
      { name: nic(2), count: 2, cage: 'sfp', protocol: 'eth', speeds: ['10g', '25g'], rows: 1, label: 'NIC 2' },
      { name: lom, count: 2, cage: 'rj45', protocol: 'eth', speeds: ['100m', '1g'], rows: 1, label: 'LOM' },
    ],
  }),
  server({
    id: 'srv-2u-2x25g-2x100g',
    label: 'Server 2U, 2× 25G SFP28 + 2× 100G QSFP28 + 2× 1G RJ45',
    family: 'Server 2U',
    variant: '2× 25G + 2× 100G',
    heightRu: 2,
    sections: [
      { name: nic(1), count: 2, cage: 'sfp', protocol: 'eth', speeds: ['10g', '25g'], rows: 1, label: 'NIC 1' },
      { name: nic(2), count: 2, cage: 'qsfp', protocol: 'eth', speeds: ['40g', '100g'], rows: 1, label: 'NIC 2' },
      { name: lom, count: 2, cage: 'rj45', protocol: 'eth', speeds: ['100m', '1g'], rows: 1, label: 'LOM' },
    ],
  }),

  // ---- Horizontal cable managers (generic)
  manager({
    id: 'hcm-1u',
    label: 'Horizontal cable manager, finger duct (1U)',
    variant: '1U finger duct',
    heightRu: 1,
    description: 'Put it above or below a switch: its cables run through the manager to the vertical manager at the rack post.',
  }),
  manager({
    id: 'hcm-2u',
    label: 'Horizontal cable manager, finger duct (2U)',
    variant: '2U finger duct',
    heightRu: 2,
    description: 'Put it above or below a switch: its cables run through the manager to the vertical manager at the rack post.',
  }),
];

const BY_ID = new Map(CATALOG.map((m) => [m.id, m]));

export function catalogModel(id: string): CatalogModel | undefined {
  return BY_ID.get(id);
}

/** Model id of the default horizontal cable manager. */
export const DEFAULT_CABLE_MANAGER = 'hcm-1u';

/** Whether a device is a horizontal cable manager. */
export function isCableManager(d: { kind: string; model: string }): boolean {
  return d.kind === 'catalog' && !!catalogModel(d.model)?.cableManager;
}

/** Models offered for new devices of a role (legacy models excluded). */
export function modelsForRole(role: DeviceRole): CatalogModel[] {
  return CATALOG.filter((m) => m.roles.includes(role) && !m.hidden);
}

export interface CatalogFamily {
  family: string;
  models: CatalogModel[];
}

/** Picker groups for a role, in catalog order. */
export function familiesForRole(role: DeviceRole): CatalogFamily[] {
  const out: CatalogFamily[] = [];
  for (const m of modelsForRole(role)) {
    const f = out.find((x) => x.family === m.family);
    if (f) f.models.push(m);
    else out.push({ family: m.family, models: [m] });
  }
  return out;
}

/** The family a model belongs to, including legacy models (so an existing device can show its own family). */
export function familyOf(modelId: string): CatalogFamily | undefined {
  const m = catalogModel(modelId);
  if (!m) return undefined;
  return { family: m.family, models: CATALOG.filter((x) => x.family === m.family && (!x.hidden || x.id === m.id) && x.roles.some((r) => m.roles.includes(r))) };
}

/** Ears + bezel margins. */
export const EAR_WIDTH = 95;
const OOB_BLOCK_WIDTH = 150;

interface Spacing {
  section: number;
  block: number;
  col: number;
  margin: number;
}
const NORMAL: Spacing = { section: 50, block: 18, col: 6, margin: 30 };
/** Dense faceplates (e.g. 48× SFP + 12× QSFP in 1U) pack ports tighter, as the real hardware does. */
const COMPACT: Spacing = { section: 26, block: 4, col: 3, margin: 8 };

export interface SectionLayout {
  section: PortSection;
  x0: number;
  x1: number;
  ports: PortDef[];
}

export interface CatalogLayout {
  width: number;
  height: number;
  sections: SectionLayout[];
  /** OOB mgmt / console block. */
  oob?: { x: number; mgmt: PortDef; console: { x: number; y: number } };
  ports: PortDef[];
}

function sectionWidth(s: PortSection, sp: Spacing): number {
  const cols = Math.ceil(s.count / s.rows);
  const { w } = CAGE_SIZE[s.cage];
  const blocks = s.block ? Math.ceil(cols / s.block) - 1 : 0;
  return cols * w + (cols - 1) * sp.col + blocks * sp.block;
}

function totalWidth(m: CatalogModel, sp: Spacing): number {
  return m.sections.reduce((a, s) => a + sectionWidth(s, sp), 0) + sp.section * (m.sections.length - 1);
}

/** Deterministic layout of a catalog model's faceplate. */
export function layoutCatalogModel(m: CatalogModel): CatalogLayout {
  const height = m.heightRu * RU_HEIGHT;
  const width = RACK_WIDTH;
  const inner = width - 2 * EAR_WIDTH;
  const oobW = m.oobMgmt ? OOB_BLOCK_WIDTH : 0;
  const avail = inner - oobW;
  const sp = totalWidth(m, NORMAL) + 2 * NORMAL.margin <= avail ? NORMAL : COMPACT;
  const totalSections = totalWidth(m, sp);
  // Center the port block in the space right of the OOB block.
  let x = EAR_WIDTH + oobW + Math.max(sp.margin, (avail - totalSections) / 2);

  const ports: PortDef[] = [];
  const sections: SectionLayout[] = [];

  for (const s of m.sections) {
    const { w, h } = CAGE_SIZE[s.cage];
    const rowPitch = h + (s.rows > 2 ? 22 : 26);
    const blockH = s.rows * h + (s.rows - 1) * (rowPitch - h);
    const top = (height - blockH) / 2 + (m.heightRu === 1 ? 8 : 0);
    const x0 = x;
    const secPorts: PortDef[] = [];
    for (let i = 0; i < s.count; i++) {
      const col = Math.floor(i / s.rows);
      const row = i % s.rows;
      const blocksBefore = s.block ? Math.floor(col / s.block) : 0;
      const cx = x + col * (w + sp.col) + blocksBefore * sp.block + w / 2;
      const cy = top + row * rowPitch + h / 2;
      const name = s.name(i + 1);
      const port: PortDef = {
        id: name,
        name,
        x: Math.round(cx),
        y: Math.round(cy),
        cage: s.cage,
        protocol: s.protocol,
        speeds: s.speeds,
        services: s.services ?? [],
        row: row % 2 === 0 ? 'top' : 'bottom',
      };
      if (s.cage === 'qsfp') port.lanes = 4;
      if (s.cage === 'qsfpdd' || s.cage === 'osfp') port.lanes = 8;
      if (s.lanes) port.lanes = s.lanes;
      secPorts.push(port);
    }
    x += sectionWidth(s, sp);
    sections.push({ section: s, x0, x1: x, ports: secPorts });
    ports.push(...secPorts);
    x += sp.section;
  }

  let oob: CatalogLayout['oob'];
  if (m.oobMgmt) {
    const ox = EAR_WIDTH + 36;
    const mgmt: PortDef = {
      id: 'mgmt0',
      name: 'mgmt0',
      x: ox + CAGE_SIZE.rj45.w / 2,
      y: Math.round(height / 2 - (m.heightRu === 1 ? 36 : 60)),
      cage: 'rj45',
      protocol: 'eth',
      speeds: ['100m', '1g'],
      services: ['management'],
      row: 'top',
    };
    oob = { x: ox, mgmt, console: { x: ox + CAGE_SIZE.rj45.w / 2, y: Math.round(height / 2 + (m.heightRu === 1 ? 50 : 60)) } };
    ports.unshift(mgmt);
  }

  return { width, height, sections, oob, ports };
}
