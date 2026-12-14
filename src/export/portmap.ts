import { CATEGORIES, category } from '../catalog/categories';
import { catalogModel } from '../catalog/devices';
import { cable as cableById, optic as opticById, reachLabel } from '../catalog/media';
import { portDisplayName, resolveEndpoint } from '../cabling/validate';
import { formatLength } from '../cabling/lengths';
import { cableLengths } from '../layout3d/model3d';
import { naturalCompare } from '../model/ids';
import { rackOf } from '../model/racks';
import type { Connection, Device, PortDef, Project } from '../model/types';

const ROLE_NAME: Record<string, string> = {
  array: 'storage',
  mgmt: 'management switch',
  fc: 'FC switch',
  data: 'data switch',
  patch: 'patch panel',
  other: 'device',
};

const CABLE_KIND_NAME: Record<string, string> = {
  copper: 'Copper patch',
  fiber: 'Fiber patch',
  dac: 'Direct-attach copper',
  aoc: 'Active optical',
  sas: 'SAS',
};

export interface PortMapRow {
  connId: string;
  cableId: string;
  category: string;
  categoryId: Connection['category'];
  fabric: string;
  aDevice: string;
  aRu: string;
  aPort: string;
  aPortType: string;
  aOptic: string;
  bDevice: string;
  bRu: string;
  bPort: string;
  bPortType: string;
  bOptic: string;
  lane: string;
  cable: string;
  lengthM: string;
  notes: string;
}

export function portTypeLabel(p: PortDef): string {
  const cage = { rj45: 'RJ45', sfp: 'SFP', qsfp: 'QSFP', qsfpdd: 'QSFP-DD', osfp: 'OSFP', lc: 'LC patch panel', mpo: 'MPO patch panel', sas: 'SAS' }[p.cage];
  const proto = p.protocol === 'fc' ? 'FC ' : '';
  const speeds = p.speeds.length ? ` ${p.speeds.map((s) => s.toUpperCase()).join('/')}` : '';
  return `${proto}${cage}${speeds}`;
}

const CAT_ORDER = new Map(CATEGORIES.map((c, i) => [c.id, i]));

/** Deterministic cable IDs (C001...) ordered by category, A device, A port. User labels override. */
export function buildPortMap(project: Project): PortMapRow[] {
  const rows: (PortMapRow & { sortA: string; sortCat: number })[] = [];
  const lengths = cableLengths(project);
  // With several racks the RU column names the rack too.
  const where = (d: Device) => (project.racks.length > 1 ? `${rackOf(project, d).name} U${d.ru}` : `U${d.ru}`);
  for (const c of project.connections) {
    const ra = resolveEndpoint(project, c.a);
    const rb = resolveEndpoint(project, c.b);
    const lane = c.b.lane ?? c.a.lane;
    rows.push({
      connId: c.id,
      cableId: '',
      category: category(c.category).label,
      categoryId: c.category,
      fabric: c.fabric ?? '',
      aDevice: ra?.device.name ?? '(missing)',
      aRu: ra ? where(ra.device) : '',
      aPort: ra ? portDisplayName(ra.device, ra.port) : c.a.portId,
      aPortType: ra ? portTypeLabel(ra.port) : '',
      aOptic: opticById(c.a.optic)?.label ?? '',
      bDevice: rb?.device.name ?? '(missing)',
      bRu: rb ? where(rb.device) : '',
      bPort: rb ? portDisplayName(rb.device, rb.port) : c.b.portId,
      bPortType: rb ? portTypeLabel(rb.port) : '',
      bOptic: opticById(c.b.optic)?.label ?? '',
      lane: lane !== undefined ? `${c.b.lane !== undefined ? 'B' : 'A'} lane ${lane}` : '',
      cable: cableById(c.cable)?.label ?? c.cable,
      lengthM: String(lengths.get(c.id)?.lengthM ?? c.lengthM ?? ''),
      notes: c.notes ?? '',
      sortA: `${ra?.device.name ?? ''}\u0000${ra?.port.name ?? ''}`,
      sortCat: CAT_ORDER.get(c.category) ?? 99,
    });
  }
  rows.sort((x, y) => x.sortCat - y.sortCat || naturalCompare(x.sortA, y.sortA));
  return rows.map((r, i) => {
    const conn = project.connections.find((c) => c.id === r.connId)!;
    const { sortA: _a, sortCat: _c, ...row } = r;
    return { ...row, cableId: conn.label?.trim() || `C${String(i + 1).padStart(3, '0')}` };
  });
}

export const PORTMAP_COLUMNS: { key: keyof PortMapRow; label: string }[] = [
  { key: 'cableId', label: 'Cable ID' },
  { key: 'category', label: 'Type' },
  { key: 'fabric', label: 'Fabric' },
  { key: 'aDevice', label: 'Device A' },
  { key: 'aRu', label: 'RU A' },
  { key: 'aPort', label: 'Port A' },
  { key: 'aPortType', label: 'Port A type' },
  { key: 'aOptic', label: 'Optic A' },
  { key: 'bDevice', label: 'Device B' },
  { key: 'bRu', label: 'RU B' },
  { key: 'bPort', label: 'Port B' },
  { key: 'bPortType', label: 'Port B type' },
  { key: 'bOptic', label: 'Optic B' },
  { key: 'lane', label: 'Breakout' },
  { key: 'cable', label: 'Cable' },
  { key: 'lengthM', label: 'Length (m)' },
  { key: 'notes', label: 'Notes' },
];

function csvCell(v: string): string {
  // Neutralise spreadsheet formula injection, then quote.
  const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return /[",\n\r]/.test(safe) || safe !== v ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function toCsv(header: string[], rows: string[][]): string {
  // BOM so Excel opens UTF-8 correctly.
  return '﻿' + [header, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

export function portMapCsv(project: Project): string {
  const rows = buildPortMap(project);
  return toCsv(
    PORTMAP_COLUMNS.map((c) => c.label),
    rows.map((r) => PORTMAP_COLUMNS.map((c) => r[c.key])),
  );
}

export interface BomLine {
  kind: 'Device' | 'Optic' | 'Cable';
  item: string;
  detail: string;
  qty: number;
}

export function buildBom(project: Project): BomLine[] {
  const lines: BomLine[] = [];
  const devices = new Map<string, { item: string; detail: string; qty: number }>();
  for (const d of project.devices) {
    const label = d.kind === 'pure' ? d.model.toUpperCase() : (catalogModel(d.model)?.label ?? d.model);
    const detail = d.kind === 'pure' ? `Pure Storage, ${d.heightRu}U` : `${d.heightRu}U ${ROLE_NAME[d.role] ?? d.role}`;
    const e = devices.get(label) ?? { item: label, detail, qty: 0 };
    e.qty++;
    devices.set(label, e);
  }
  for (const e of devices.values()) lines.push({ kind: 'Device', ...e });

  // Optics: one per port, even when several breakout legs share a trunk port.
  const opticPorts = new Map<string, Set<string>>();
  // Cables: breakout cables are one physical cable per trunk port. Grouped by type and length.
  const cablePieces = new Map<string, Map<string, number>>();
  const lengths = cableLengths(project);
  for (const c of project.connections) {
    for (const end of ['a', 'b'] as const) {
      const ep = c[end];
      if (!ep.optic) continue;
      const set = opticPorts.get(ep.optic) ?? new Set<string>();
      set.add(`${ep.deviceId}::${ep.portId}`);
      opticPorts.set(ep.optic, set);
    }
    const cb = cableById(c.cable);
    const trunk = c.a.lane !== undefined ? c.a : c.b.lane !== undefined ? c.b : undefined;
    const pieceKey = cb?.breakoutLanes && trunk ? `trunk:${trunk.deviceId}::${trunk.portId}` : c.id;
    const pieces = cablePieces.get(c.cable) ?? new Map<string, number>();
    // A breakout is as long as its longest leg.
    const len = lengths.get(c.id)?.lengthM ?? c.lengthM ?? 0;
    pieces.set(pieceKey, Math.max(pieces.get(pieceKey) ?? 0, len));
    cablePieces.set(c.cable, pieces);
  }
  for (const [id, set] of [...opticPorts].sort((a, b) => naturalCompare(a[0], b[0]))) {
    const o = opticById(id);
    lines.push({ kind: 'Optic', item: o?.label ?? id, detail: o ? [o.connector, o.media, reachLabel(o)].filter(Boolean).join(', ') : '', qty: set.size });
  }
  for (const [id, pieces] of [...cablePieces].sort((a, b) => naturalCompare(a[0], b[0]))) {
    const cb = cableById(id);
    const byLength = new Map<number, number>();
    for (const len of pieces.values()) byLength.set(len, (byLength.get(len) ?? 0) + 1);
    for (const [len, qty] of [...byLength].sort((a, b) => a[0] - b[0])) {
      lines.push({
        kind: 'Cable',
        item: len > 0 ? `${cb?.label ?? id}, ${formatLength(len)}` : (cb?.label ?? id),
        detail: cb?.breakoutLanes ? `${cb.breakoutLanes}-way breakout` : cb ? (CABLE_KIND_NAME[cb.kind] ?? cb.kind) : '',
        qty,
      });
    }
  }
  return lines;
}

export function bomCsv(project: Project): string {
  const lines = buildBom(project);
  return toCsv(
    ['Kind', 'Item', 'Detail', 'Quantity'],
    lines.map((l) => [l.kind, l.item, l.detail, String(l.qty)]),
  );
}
