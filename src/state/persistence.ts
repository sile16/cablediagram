/**
 * Saving and loading projects: localStorage autosave, project files (.json)
 * and compressed share links (#p=...). Share links omit Pure port lists (they
 * are re-fetched from purerackdiagram on open) to keep URLs short.
 */

import { compressToEncodedURIComponent, decompressFromEncodedURIComponent } from 'lz-string';
import { catalogModel, layoutCatalogModel } from '../catalog/devices';
import { DEFAULT_AUTO_OPTIONS, DEFAULT_VIEW, type Device, type Project } from '../model/types';

const AUTOSAVE_KEY = 'cablediagram:project:v1';
const BACKUP_KEY = 'cablediagram:project:backup:v1';
export const FILE_EXTENSION = '.cablediagram.json';

export class ProjectFormatError extends Error {}

/** Validate and upgrade an unknown value into a Project. Throws ProjectFormatError. */
export function parseProject(value: unknown): Project {
  if (!value || typeof value !== 'object') throw new ProjectFormatError('The file is not a cable diagram project.');
  const v = value as Partial<Project> & { app?: string };
  if (v.version !== 1 || !Array.isArray(v.devices) || !Array.isArray(v.connections)) {
    throw new ProjectFormatError('The file is not a cable diagram project (or is from an unsupported version).');
  }
  const devices = v.devices.map((d) => rehydrateDevice(d as Device));
  return {
    version: 1,
    id: typeof v.id === 'string' ? v.id : `prj_${Date.now().toString(36)}`,
    name: typeof v.name === 'string' ? v.name : 'New rack',
    notes: typeof v.notes === 'string' ? v.notes : '',
    rack: {
      name: v.rack?.name ?? 'Rack 1',
      heightRu: Math.max(1, Math.min(60, Number(v.rack?.heightRu) || 42)),
    },
    devices,
    connections: v.connections,
    view: upgradeView(v.view),
    autoOptions: { ...DEFAULT_AUTO_OPTIONS, ...(v.autoOptions ?? {}) },
    updatedAt: typeof v.updatedAt === 'string' ? v.updatedAt : new Date().toISOString(),
  };
}

/**
 * View settings saved before layout revision 2 had cable channels on by default,
 * which left gaps between devices. Rev 2 draws the rack flush at true scale.
 */
const VIEW_REV = 2;
function upgradeView(view: Partial<Project['view']> | undefined): Project['view'] {
  const out = { ...DEFAULT_VIEW, ...(view ?? {}), rev: VIEW_REV };
  if ((view?.rev ?? 1) < VIEW_REV) out.cableChannels = false;
  return out;
}

/** Catalog devices are stored without ports in share links; regenerate them from the model. */
function rehydrateDevice(d: Device): Device {
  const out: Device = { ...d, portLabels: d.portLabels ?? {} };
  if (d.kind === 'catalog' && (!Array.isArray(d.ports) || d.ports.length === 0)) {
    const m = catalogModel(d.model);
    if (m) {
      const l = layoutCatalogModel(m);
      out.ports = l.ports;
      out.width = l.width;
      out.heightRu = m.heightRu;
    }
  }
  if (!Array.isArray(out.ports)) out.ports = [];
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

/** Encode a project for a share link: drop regenerable port lists. */
export function encodeShare(p: Project): string {
  const slim = {
    ...p,
    // Catalog ports regenerate from the model; Pure ports are re-fetched from purerackdiagram.
    devices: p.devices.map((d) => ({ ...d, ports: [] })),
  };
  return compressToEncodedURIComponent(JSON.stringify(slim));
}

export function decodeShare(encoded: string): Project {
  const json = decompressFromEncodedURIComponent(encoded);
  if (!json) throw new ProjectFormatError('The share link is incomplete or damaged.');
  return parseProject(JSON.parse(json));
}

export function shareUrl(p: Project): string {
  const base = `${location.origin}${location.pathname}${location.search}`;
  return `${base}#p=${encodeShare(p)}`;
}

/** Read "#p=..." from the current location, if present. */
export function readShareFromLocation(): string | undefined {
  const m = /[#&]p=([^&]+)/.exec(location.hash);
  return m?.[1];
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
