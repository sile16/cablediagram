/**
 * Catalog of generic (vendor-neutral) switches and patch panels.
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
}

export interface CatalogModel {
  id: string;
  label: string;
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
}

const eth = (n: number) => `Eth1/${n}`;
const fc = (n: number) => `fc1/${n}`;
const gi = (n: number) => `Gi1/0/${n}`;
const te = (n: number) => `Te1/1/${n}`;
const pp = (n: number) => `P${String(n).padStart(2, '0')}`;

export const CATALOG: CatalogModel[] = [
  // ---- Management (1GbE)
  {
    id: 'mgmt-24x1g-4x10g',
    label: '1GbE Mgmt 24× RJ45 + 4× 10G SFP+ (1U)',
    roles: ['mgmt'],
    heightRu: 1,
    defaultPortsFace: 'rear',
    namePrefix: 'MGMT-SW',
    sections: [
      { name: gi, count: 24, cage: 'rj45', protocol: 'eth', speeds: ['100m', '1g'], rows: 2, block: 6 },
      { name: te, count: 4, cage: 'sfp', protocol: 'eth', speeds: ['1g', '10g'], rows: 2, label: 'Uplink' },
    ],
    oobMgmt: false,
    psus: 1,
    fans: 2,
    description: 'Compact out-of-band management switch.',
  },
  {
    id: 'mgmt-48x1g-4x10g',
    label: '1GbE Mgmt 48× RJ45 + 4× 10G SFP+ (1U)',
    roles: ['mgmt'],
    heightRu: 1,
    defaultPortsFace: 'rear',
    namePrefix: 'MGMT-SW',
    sections: [
      { name: gi, count: 48, cage: 'rj45', protocol: 'eth', speeds: ['100m', '1g'], rows: 2, block: 6 },
      { name: te, count: 4, cage: 'sfp', protocol: 'eth', speeds: ['1g', '10g'], rows: 2, label: 'Uplink' },
    ],
    oobMgmt: false,
    psus: 2,
    fans: 3,
    description: 'High-density out-of-band management switch.',
  },
  {
    id: 'mgmt-48x1g-4x25g',
    label: '1GbE Mgmt 48× RJ45 + 4× 25G SFP28 (1U)',
    roles: ['mgmt'],
    heightRu: 1,
    defaultPortsFace: 'rear',
    namePrefix: 'MGMT-SW',
    sections: [
      { name: gi, count: 48, cage: 'rj45', protocol: 'eth', speeds: ['100m', '1g'], rows: 2, block: 6 },
      { name: te, count: 4, cage: 'sfp', protocol: 'eth', speeds: ['10g', '25g'], rows: 2, label: 'Uplink' },
    ],
    oobMgmt: true,
    psus: 2,
    fans: 3,
    description: 'Management switch with 25G uplinks and dedicated OOB port.',
  },
  // ---- Fibre Channel
  {
    id: 'fc-24x32g',
    label: 'FC 24× 32G SFP (1U)',
    roles: ['fc'],
    heightRu: 1,
    defaultPortsFace: 'rear',
    namePrefix: 'FC-SW',
    sections: [{ name: fc, count: 24, cage: 'sfp', protocol: 'fc', speeds: ['8g', '16g', '32g'], rows: 2, block: 4 }],
    oobMgmt: true,
    psus: 2,
    fans: 3,
    description: 'Entry FC switch.',
  },
  {
    id: 'fc-48x32g',
    label: 'FC 48× 32G SFP (1U)',
    roles: ['fc'],
    heightRu: 1,
    defaultPortsFace: 'rear',
    namePrefix: 'FC-SW',
    sections: [{ name: fc, count: 48, cage: 'sfp', protocol: 'fc', speeds: ['8g', '16g', '32g'], rows: 2, block: 4 }],
    oobMgmt: true,
    psus: 2,
    fans: 4,
    description: 'Mid-range FC switch.',
  },
  {
    id: 'fc-48x64g-4x128g',
    label: 'FC 48× 64G SFP + 4× 128G QSFP ISL (1U)',
    roles: ['fc'],
    heightRu: 1,
    defaultPortsFace: 'rear',
    namePrefix: 'FC-SW',
    sections: [
      { name: fc, count: 48, cage: 'sfp', protocol: 'fc', speeds: ['16g', '32g', '64g'], rows: 2, block: 4 },
      { name: (n) => `fc1/${48 + n}`, count: 4, cage: 'qsfp', protocol: 'fc', speeds: ['128g'], rows: 2, label: 'ISL' },
    ],
    oobMgmt: true,
    psus: 2,
    fans: 4,
    description: 'Gen 7 FC switch with QSFP ISL ports.',
  },
  {
    id: 'fc-96x64g',
    label: 'FC 96× 64G SFP (2U)',
    roles: ['fc'],
    heightRu: 2,
    defaultPortsFace: 'rear',
    namePrefix: 'FC-SW',
    sections: [{ name: fc, count: 96, cage: 'sfp', protocol: 'fc', speeds: ['16g', '32g', '64g'], rows: 4, block: 4 }],
    oobMgmt: true,
    psus: 2,
    fans: 6,
    description: 'High-density FC switch.',
  },
  // ---- Ethernet data
  {
    id: 'eth-48x25g-8x100g',
    label: 'Ethernet 48× 25G SFP28 + 8× 100G QSFP28 (1U)',
    roles: ['data'],
    heightRu: 1,
    defaultPortsFace: 'rear',
    namePrefix: 'DATA-SW',
    sections: [
      { name: eth, count: 48, cage: 'sfp', protocol: 'eth', speeds: ['1g', '10g', '25g'], rows: 2, block: 6 },
      { name: (n) => eth(48 + n), count: 8, cage: 'qsfp', protocol: 'eth', speeds: ['40g', '100g'], rows: 2 },
    ],
    oobMgmt: true,
    psus: 2,
    fans: 4,
    description: 'Top-of-rack 25G leaf.',
  },
  {
    id: 'eth-48x10g-6x100g',
    label: 'Ethernet 48× 10G SFP+ + 6× 100G QSFP28 (1U)',
    roles: ['data'],
    heightRu: 1,
    defaultPortsFace: 'rear',
    namePrefix: 'DATA-SW',
    sections: [
      { name: eth, count: 48, cage: 'sfp', protocol: 'eth', speeds: ['1g', '10g'], rows: 2, block: 6 },
      { name: (n) => eth(48 + n), count: 6, cage: 'qsfp', protocol: 'eth', speeds: ['40g', '100g'], rows: 2 },
    ],
    oobMgmt: true,
    psus: 2,
    fans: 4,
    description: 'Top-of-rack 10G leaf.',
  },
  {
    id: 'eth-32x100g',
    label: 'Ethernet 32× 100G QSFP28 (1U)',
    roles: ['data'],
    heightRu: 1,
    defaultPortsFace: 'rear',
    namePrefix: 'DATA-SW',
    sections: [{ name: eth, count: 32, cage: 'qsfp', protocol: 'eth', speeds: ['40g', '100g'], rows: 2, block: 4 }],
    oobMgmt: true,
    psus: 2,
    fans: 5,
    description: '100G leaf / spine. Supports 4× 25G breakout.',
  },
  {
    id: 'eth-32x400g',
    label: 'Ethernet 32× 400G QSFP-DD (1U)',
    roles: ['data'],
    heightRu: 1,
    defaultPortsFace: 'rear',
    namePrefix: 'DATA-SW',
    sections: [{ name: eth, count: 32, cage: 'qsfpdd', protocol: 'eth', speeds: ['100g', '200g', '400g'], rows: 2, block: 4 }],
    oobMgmt: true,
    psus: 2,
    fans: 6,
    description: '400G leaf / spine. QSFP-DD cages accept QSFP28.',
  },
  {
    id: 'eth-64x100g',
    label: 'Ethernet 64× 100G QSFP28 (2U)',
    roles: ['data'],
    heightRu: 2,
    defaultPortsFace: 'rear',
    namePrefix: 'DATA-SW',
    sections: [{ name: eth, count: 64, cage: 'qsfp', protocol: 'eth', speeds: ['40g', '100g'], rows: 4, block: 4 }],
    oobMgmt: true,
    psus: 2,
    fans: 6,
    description: 'High-density 100G switch.',
  },
  // ---- Patch panels
  {
    id: 'pp-24lc',
    label: 'Fiber patch panel 24× LC duplex (1U)',
    roles: ['patch'],
    heightRu: 1,
    defaultPortsFace: 'rear',
    namePrefix: 'PP',
    sections: [{ name: pp, count: 24, cage: 'lc', protocol: 'passive', speeds: [], rows: 1, block: 6 }],
    psus: 0,
    fans: 0,
    description: 'LC duplex fiber panel.',
  },
  {
    id: 'pp-48lc',
    label: 'Fiber patch panel 48× LC duplex (1U)',
    roles: ['patch'],
    heightRu: 1,
    defaultPortsFace: 'rear',
    namePrefix: 'PP',
    sections: [{ name: pp, count: 48, cage: 'lc', protocol: 'passive', speeds: [], rows: 2, block: 6 }],
    psus: 0,
    fans: 0,
    description: 'High-density LC duplex fiber panel.',
  },
  {
    id: 'pp-12mpo',
    label: 'Fiber patch panel 12× MPO-12 (1U)',
    roles: ['patch'],
    heightRu: 1,
    defaultPortsFace: 'rear',
    namePrefix: 'PP',
    sections: [{ name: pp, count: 12, cage: 'mpo', protocol: 'passive', speeds: [], rows: 1, block: 6 }],
    psus: 0,
    fans: 0,
    description: 'MPO trunk panel.',
  },
  {
    id: 'pp-24rj45',
    label: 'Copper patch panel 24× RJ45 (1U)',
    roles: ['patch'],
    heightRu: 1,
    defaultPortsFace: 'rear',
    namePrefix: 'PP',
    sections: [{ name: pp, count: 24, cage: 'rj45', protocol: 'passive', speeds: [], rows: 1, block: 6 }],
    psus: 0,
    fans: 0,
    description: 'Cat6/6A copper panel.',
  },
  {
    id: 'pp-48rj45',
    label: 'Copper patch panel 48× RJ45 (1U)',
    roles: ['patch'],
    heightRu: 1,
    defaultPortsFace: 'rear',
    namePrefix: 'PP',
    sections: [{ name: pp, count: 48, cage: 'rj45', protocol: 'passive', speeds: [], rows: 2, block: 6 }],
    psus: 0,
    fans: 0,
    description: 'High-density copper panel.',
  },
];

const BY_ID = new Map(CATALOG.map((m) => [m.id, m]));

export function catalogModel(id: string): CatalogModel | undefined {
  return BY_ID.get(id);
}

export function modelsForRole(role: DeviceRole): CatalogModel[] {
  return CATALOG.filter((m) => m.roles.includes(role));
}

/** Ears + bezel margins. */
export const EAR_WIDTH = 95;
const SECTION_GAP = 50;
const BLOCK_GAP = 18;
const COL_GAP = 6;
const OOB_BLOCK_WIDTH = 150;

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

function sectionWidth(s: PortSection): number {
  const cols = Math.ceil(s.count / s.rows);
  const { w } = CAGE_SIZE[s.cage];
  const blocks = s.block ? Math.ceil(cols / s.block) - 1 : 0;
  return cols * w + (cols - 1) * COL_GAP + blocks * BLOCK_GAP;
}

/** Deterministic layout of a catalog model's faceplate. */
export function layoutCatalogModel(m: CatalogModel): CatalogLayout {
  const height = m.heightRu * RU_HEIGHT;
  const width = RACK_WIDTH;
  const inner = width - 2 * EAR_WIDTH;
  const totalSections = m.sections.reduce((a, s) => a + sectionWidth(s), 0) + SECTION_GAP * (m.sections.length - 1);
  const oobW = m.oobMgmt ? OOB_BLOCK_WIDTH : 0;
  // Center the port block in the space right of the OOB block.
  const avail = inner - oobW;
  let x = EAR_WIDTH + oobW + Math.max(30, (avail - totalSections) / 2);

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
      const cx = x + col * (w + COL_GAP) + blocksBefore * BLOCK_GAP + w / 2;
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
      if (s.cage === 'qsfpdd') port.lanes = 8;
      secPorts.push(port);
    }
    x += sectionWidth(s);
    sections.push({ section: s, x0, x1: x, ports: secPorts });
    ports.push(...secPorts);
    x += SECTION_GAP;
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
