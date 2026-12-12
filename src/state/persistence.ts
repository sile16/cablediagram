/**
 * Saving and loading projects: localStorage autosave and project files (.json).
 * Share links are in share.ts. Every file carries `version` (PROJECT_VERSION);
 * other versions are refused rather than migrated.
 */

import { catalogModel, layoutCatalogModel } from '../catalog/devices';
import { defaultRack } from '../model/racks';
import {
  DEFAULT_AUTO_OPTIONS,
  DEFAULT_VIEW,
  PROJECT_VERSION,
  RACK_WIDTH,
  type CableTray,
  type Connection,
  type Device,
  type Endpoint,
  type FloorPoint,
  type PortDef,
  type Project,
  type Rack,
  type RackRotation,
} from '../model/types';

const AUTOSAVE_KEY = `cablediagram:project:v${PROJECT_VERSION}`;
const BACKUP_KEY = `cablediagram:project:backup:v${PROJECT_VERSION}`;
export const FILE_EXTENSION = '.cablediagram.json';

export class ProjectFormatError extends Error {}

/** Validate an unknown value into a Project. Throws ProjectFormatError. */
export function parseProject(value: unknown): Project {
  if (!value || typeof value !== 'object') throw new ProjectFormatError('The file is not a cable diagram project.');
  const v = value as Partial<Project> & { version?: unknown };
  if (typeof v.version === 'number' && v.version > PROJECT_VERSION) {
    throw new ProjectFormatError('This project was saved by a newer version of Cable Diagram. Reload the page to update.');
  }
  if (v.version !== PROJECT_VERSION || !Array.isArray(v.devices) || !Array.isArray(v.connections)) {
    throw new ProjectFormatError('The file is not a cable diagram project (or is from an unsupported version).');
  }
  const racks = Array.isArray(v.racks) ? v.racks.map(parseRack).filter((r, i, all) => all.findIndex((o) => o.id === r.id) === i) : [];
  if (!racks.length) racks.push(defaultRack());
  const rackIds = new Set(racks.map((r) => r.id));
  // Damaged entries are dropped rather than crashing the app later (a hand-edited file or a corrupted autosave).
  const devices = v.devices
    .filter(isDeviceLike)
    .filter((d, i, all) => all.findIndex((o) => o.id === d.id) === i)
    .map((d) => rehydrateDevice(d, rackIds.has(d.rackId) ? d.rackId : racks[0]!.id));
  const deviceIds = new Set(devices.map((d) => d.id));
  const connections = v.connections.filter((c): c is Connection => isConnectionLike(c) && deviceIds.has(c.a.deviceId) && deviceIds.has(c.b.deviceId));
  const out: Project = {
    version: PROJECT_VERSION,
    id: typeof v.id === 'string' ? v.id : `prj_${Date.now().toString(36)}`,
    name: typeof v.name === 'string' ? v.name : 'New rack',
    notes: typeof v.notes === 'string' ? v.notes : '',
    racks,
    trays: Array.isArray(v.trays) ? v.trays.map(parseTray).filter((t): t is CableTray => !!t) : [],
    devices,
    connections,
    view: { ...DEFAULT_VIEW, ...(v.view ?? {}) },
    autoOptions: { ...DEFAULT_AUTO_OPTIONS, ...(v.autoOptions ?? {}) },
    updatedAt: typeof v.updatedAt === 'string' ? v.updatedAt : new Date().toISOString(),
  };
  // Zero slack is a valid choice.
  if (typeof v.cableSlackM === 'number' && Number.isFinite(v.cableSlackM) && v.cableSlackM >= 0) out.cableSlackM = v.cableSlackM;
  if (v.cableRoute === 'underfloor') out.cableRoute = 'underfloor';
  return out;
}

const isPositive = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0;
const isFiniteNum = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);
const ROTATIONS: RackRotation[] = [0, 90, 180, 270];

function parseRack(r: Partial<Rack> | undefined, i: number): Rack {
  const rack: Rack = {
    id: typeof r?.id === 'string' && r.id ? r.id : `rack_${i + 1}`,
    name: typeof r?.name === 'string' ? r.name : `Rack ${i + 1}`,
    heightRu: Math.max(1, Math.min(60, Math.round(Number(r?.heightRu)) || 42)),
    x: isFiniteNum(r?.x) ? r.x : 300 + i * 600,
    y: isFiniteNum(r?.y) ? r.y : 600,
    rotation: ROTATIONS.includes(r?.rotation as RackRotation) ? (r!.rotation as RackRotation) : 0,
  };
  if (isPositive(r?.widthMm)) rack.widthMm = r.widthMm;
  if (isPositive(r?.depthMm)) rack.depthMm = r.depthMm;
  if (typeof r?.model === 'string' && r.model) rack.model = r.model;
  if (isPositive(r?.railDepthMm)) rack.railDepthMm = r.railDepthMm;
  if (isFiniteNum(r?.frontSetbackMm) && r.frontSetbackMm >= 0) rack.frontSetbackMm = r.frontSetbackMm;
  return rack;
}

function parseTray(t: Partial<CableTray> | undefined, i: number): CableTray | undefined {
  const points = Array.isArray(t?.points) ? t.points.filter((p: FloorPoint) => p && isFiniteNum(p.x) && isFiniteNum(p.y)).map((p) => ({ x: p.x, y: p.y })) : [];
  if (points.length < 2) return undefined;
  const under = t?.level === 'underfloor';
  const tray: CableTray = {
    id: typeof t?.id === 'string' && t.id ? t.id : `tray_${i + 1}`,
    name: typeof t?.name === 'string' ? t.name : `Tray ${i + 1}`,
    points,
    heightMm: isPositive(t?.heightMm) ? t.heightMm : under ? 300 : 2400,
    widthMm: isPositive(t?.widthMm) ? t.widthMm : 300,
  };
  if (under) tray.level = 'underfloor';
  return tray;
}

function isDeviceLike(d: unknown): d is Device {
  const x = d as Partial<Device> | null;
  return (
    !!x &&
    typeof x === 'object' &&
    typeof x.id === 'string' &&
    !!x.id &&
    (x.kind === 'pure' || x.kind === 'catalog') &&
    typeof x.model === 'string' &&
    isFiniteNum(x.ru) &&
    isPositive(x.heightRu)
  );
}

function isEndpointLike(e: unknown): e is Endpoint {
  const x = e as Partial<Endpoint> | null;
  return !!x && typeof x === 'object' && typeof x.deviceId === 'string' && typeof x.portId === 'string';
}

function isConnectionLike(c: unknown): c is Connection {
  const x = c as Partial<Connection> | null;
  return !!x && typeof x === 'object' && typeof x.id === 'string' && isEndpointLike(x.a) && isEndpointLike(x.b) && typeof x.cable === 'string';
}

function isPortLike(p: unknown): p is PortDef {
  const x = p as Partial<PortDef> | null;
  return !!x && typeof x === 'object' && typeof x.id === 'string' && typeof x.name === 'string' && isFiniteNum(x.x) && isFiniteNum(x.y);
}

/** Catalog devices are stored without ports in share links; regenerate them from the model. */
function rehydrateDevice(d: Device, rackId: string): Device {
  const out: Device = {
    ...d,
    rackId,
    name: typeof d.name === 'string' ? d.name : d.model,
    width: isPositive(d.width) ? d.width : RACK_WIDTH,
    portsFace: d.portsFace === 'front' ? 'front' : 'rear',
    portLabels: d.portLabels && typeof d.portLabels === 'object' ? d.portLabels : {},
    ports: Array.isArray(d.ports)
      ? d.ports
          .filter(isPortLike)
          .map((p) => ({ ...p, speeds: Array.isArray(p.speeds) ? p.speeds : [], services: Array.isArray(p.services) ? p.services : [] }))
      : [],
  };
  if (typeof out.serviceLoop !== 'boolean') delete out.serviceLoop;
  if (d.kind === 'catalog' && out.ports.length === 0) {
    const m = catalogModel(d.model);
    if (m) {
      const l = layoutCatalogModel(m);
      out.ports = l.ports;
      out.width = l.width;
      out.heightRu = m.heightRu;
    }
  }
  return out;
}

export function serializeProject(p: Project): string {
  return JSON.stringify({ ...p, app: 'cablediagram' }, null, 2);
}

export function saveAutosave(p: Project): void {
  try {
    localStorage.setItem(AUTOSAVE_KEY, JSON.stringify(p));
  } catch {
    // Quota or private mode: autosave is best effort.
  }
}

export function loadAutosave(): Project | undefined {
  try {
    const raw = localStorage.getItem(AUTOSAVE_KEY);
    return raw ? parseProject(JSON.parse(raw)) : undefined;
  } catch {
    return undefined;
  }
}

/** Keep the previous local project before replacing it with a shared one. */
export function backupAutosave(): void {
  try {
    const raw = localStorage.getItem(AUTOSAVE_KEY);
    if (raw) localStorage.setItem(BACKUP_KEY, raw);
  } catch {
    // ignore
  }
}

export function loadBackup(): Project | undefined {
  try {
    const raw = localStorage.getItem(BACKUP_KEY);
    return raw ? parseProject(JSON.parse(raw)) : undefined;
  } catch {
    return undefined;
  }
}

export function downloadText(filename: string, text: string, mime: string): void {
  const blob = new Blob([text], { type: mime });
  downloadBlob(filename, blob);
}

export function downloadBlob(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function safeFilename(name: string): string {
  return (name.trim() || 'cable-diagram')
    .replace(/[^\w.-]+/g, '_')
    .replace(/_+/g, '_')
    .slice(0, 80);
}
