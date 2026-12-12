/**
 * Projects kept in this browser.
 *
 * The open project is the autosave (persistence.ts). Every other project lives
 * here: one localStorage entry per project plus an index with the summary the
 * Projects list shows. Switching projects stores the open one here and takes
 * the chosen one out, so a project is always in exactly one place.
 */

import { uid } from '../model/ids';
import { PROJECT_VERSION, type Project } from '../model/types';
import { parseProject } from './persistence';

export const LIBRARY_PREFIX = `cablediagram:library:v${PROJECT_VERSION}`;
const PREFIX = LIBRARY_PREFIX;
const INDEX_KEY = `${PREFIX}:index`;
const projectKey = (id: string) => `${PREFIX}:${id}`;

export interface LibraryEntry {
  id: string;
  name: string;
  updatedAt: string;
  racks: number;
  devices: number;
  cables: number;
  /** Size of the stored project, in bytes (UTF-16 in localStorage). */
  bytes: number;
}

export function summarize(p: Project, json = JSON.stringify(p)): LibraryEntry {
  return {
    id: p.id,
    name: p.name,
    updatedAt: p.updatedAt,
    racks: p.racks.length,
    devices: p.devices.length,
    cables: p.connections.length,
    bytes: json.length * 2,
  };
}

/** A project with nothing in it is not worth keeping in the list. */
export function isBlank(p: Project): boolean {
  return p.devices.length === 0 && p.connections.length === 0 && p.trays.length === 0 && p.racks.length <= 1 && !p.notes.trim();
}

function readIndex(): LibraryEntry[] {
  try {
    const v = JSON.parse(localStorage.getItem(INDEX_KEY) ?? '[]') as unknown;
    return Array.isArray(v) ? v.filter((e): e is LibraryEntry => !!e && typeof e === 'object' && typeof (e as LibraryEntry).id === 'string') : [];
  } catch {
    return [];
  }
}

function writeIndex(entries: LibraryEntry[]): void {
  localStorage.setItem(INDEX_KEY, JSON.stringify(entries));
}

/** Stored projects, most recently edited first. */
export function listProjects(): LibraryEntry[] {
  return readIndex().sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export class LibraryFullError extends Error {
  constructor() {
    super('This browser has no room left to keep another project. Download projects you need as files, then delete some from the list.');
  }
}

/** Keep a project in the list (replacing one with the same id). Blank projects are dropped. Throws LibraryFullError when storage is full. */
export function storeProject(p: Project): LibraryEntry | undefined {
  if (isBlank(p)) return undefined;
  const json = JSON.stringify(p);
  const entry = summarize(p, json);
  try {
    localStorage.setItem(projectKey(p.id), json);
    writeIndex([...readIndex().filter((e) => e.id !== p.id), entry]);
  } catch {
    localStorage.removeItem(projectKey(p.id));
    throw new LibraryFullError();
  }
  return entry;
}

/** Read a stored project without removing it. */
export function readProject(id: string): Project | undefined {
  try {
    const raw = localStorage.getItem(projectKey(id));
    return raw ? parseProject(JSON.parse(raw)) : undefined;
  } catch {
    return undefined;
  }
}

export function deleteProject(id: string): void {
  try {
    localStorage.removeItem(projectKey(id));
    writeIndex(readIndex().filter((e) => e.id !== id));
  } catch {
    // ignore
  }
}

/** Take a project out of the list to open it. Undefined (and dropped from the list) if it can't be read. */
export function takeProject(id: string): Project | undefined {
  const p = readProject(id);
  deleteProject(id);
  return p;
}

/** A project coming from outside (a file, a link) gets a new id if the list already has its id, so it never overwrites one. */
export function withUniqueId(p: Project, alsoTaken: string[] = []): Project {
  const taken = new Set([...readIndex().map((e) => e.id), ...alsoTaken]);
  return taken.has(p.id) ? { ...p, id: uid('prj') } : p;
}

/** Approximate bytes this app holds in localStorage. */
export function storageUsedBytes(): number {
  let n = 0;
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i)!;
      if (k.startsWith('cablediagram:')) n += (k.length + (localStorage.getItem(k)?.length ?? 0)) * 2;
    }
  } catch {
    // ignore
  }
  return n;
}

/** "Chrome on macOS" etc., for telling people where their projects are kept. */
export function browserLabel(ua: string = navigator.userAgent): string {
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /OPR\/|Opera/.test(ua)
      ? 'Opera'
      : /Firefox\//.test(ua)
        ? 'Firefox'
        : /Chrome\//.test(ua)
          ? 'Chrome'
          : /Safari\//.test(ua)
            ? 'Safari'
            : 'this browser';
  const os = /iPhone|iPad/.test(ua)
    ? 'iOS'
    : /Mac OS X|Macintosh/.test(ua)
      ? 'macOS'
      : /Windows/.test(ua)
        ? 'Windows'
        : /Android/.test(ua)
          ? 'Android'
          : /CrOS/.test(ua)
            ? 'ChromeOS'
            : /Linux/.test(ua)
              ? 'Linux'
              : '';
  return os ? `${browser} on ${os}` : browser;
}
