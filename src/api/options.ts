/**
 * Build options by name, shared by every way of driving the app without its
 * forms: URL hash parameters (`#prd=…&dataModel=…`), the command-line tool
 * (`--dataModel …`) and the page API (`cableDiagram.build(link, { dataModel })`).
 * Each option maps onto the Quick build form or a project setting.
 */

import { catalogModel, CATALOG } from '../catalog/devices';
import type { AutoCableOptions, CableRoute, DataMedia, DeviceRole } from '../model/types';
import type { QuickBuildForm } from '../state/quickBuildPrefs';

/** Project settings that aren't part of the Quick build form. */
export interface ProjectSettings {
  cableRoute?: CableRoute;
  cableSlackM?: number;
}

export interface OptionSpec {
  name: string;
  /** Accepted values, for help text. */
  values: string;
  description: string;
  /** Default, for help text (some defaults follow the storage in the link). */
  default: string;
  apply: (value: string, form: QuickBuildForm, settings: ProjectSettings) => void;
}

class OptionError extends Error {}

function oneOf<T extends string>(name: string, value: string, allowed: readonly T[]): T {
  const v = value.trim().toLowerCase();
  const hit = allowed.find((a) => a.toLowerCase() === v);
  if (!hit) throw new OptionError(`${name} must be one of ${allowed.join(', ')} (got "${value}").`);
  return hit;
}

function int(name: string, value: string, min: number, max: number): number {
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) throw new OptionError(`${name} must be a whole number from ${min} to ${max} (got "${value}").`);
  return n;
}

function bool(name: string, value: string): boolean {
  const v = value.trim().toLowerCase();
  if (['1', 'true', 'yes', 'on', ''].includes(v)) return true;
  if (['0', 'false', 'no', 'off'].includes(v)) return false;
  throw new OptionError(`${name} must be true or false (got "${value}").`);
}

function model(name: string, value: string, role: DeviceRole): string {
  const m = catalogModel(value.trim());
  if (!m || !m.roles.includes(role)) {
    const ids = CATALOG.filter((x) => x.roles.includes(role) && !x.hidden).map((x) => x.id);
    throw new OptionError(`${name} must be a ${role} model id: ${ids.join(', ')} (got "${value}").`);
  }
  return m.id;
}

const setAuto = <K extends keyof AutoCableOptions>(form: QuickBuildForm, k: K, v: AutoCableOptions[K]) => {
  form.auto = { ...form.auto, [k]: v };
};

const DATA_MEDIA: DataMedia[] = ['sr-optics', 'lr-optics', 'bidi', 'dac', 'aoc'];

export const BUILD_OPTIONS: OptionSpec[] = [
  { name: 'name', values: 'text', default: 'New rack', description: 'Project name.', apply: (v, f) => void (f.projectName = v.trim() || f.projectName) },
  { name: 'rackHeight', values: '20–60', default: '42', description: 'Rack height in U.', apply: (v, f) => void (f.rackHeight = int('rackHeight', v, 20, 60)) },
  {
    name: 'arrays',
    values: '1–4',
    default: '1',
    description: 'Number of identical storage systems from the link.',
    apply: (v, f) => void (f.arrayCount = int('arrays', v, 1, 4)),
  },
  {
    name: 'mgmt',
    values: '0, 1, 2',
    default: '2',
    description: 'Number of management (1GbE) switches.',
    apply: (v, f) => void (f.mgmtCount = int('mgmt', v, 0, 2) as 0 | 1 | 2),
  },
  {
    name: 'mgmtModel',
    values: 'mgmt model id',
    default: 'mgmt-48x1g-4x10g',
    description: 'Management switch model.',
    apply: (v, f) => void (f.mgmtModel = model('mgmtModel', v, 'mgmt')),
  },
  {
    name: 'data',
    values: '0, 1, 2',
    default: '2',
    description: 'Number of Ethernet data switches.',
    apply: (v, f) => void (f.dataCount = int('data', v, 0, 2) as 0 | 1 | 2),
  },
  {
    name: 'dataModel',
    values: 'data model id',
    default: 'eth-48x25g-8x100g (FlashBlade: eth-32x100g)',
    description: 'Ethernet data switch model.',
    apply: (v, f) => void (f.dataModel = model('dataModel', v, 'data')),
  },
  {
    name: 'san',
    values: 'none, fc-switch, patch',
    default: 'fc-switch for FC FlashArray, else none',
    description: 'Where FlashArray FC ports go: FC switches, an FC patch panel, or nowhere.',
    apply: (v, f) => void (f.sanKind = oneOf('san', v, ['none', 'fc-switch', 'patch'] as const)),
  },
  {
    name: 'sanCount',
    values: '1, 2',
    default: '2',
    description: 'Number of FC switches or patch panels.',
    apply: (v, f) => void (f.sanCount = int('sanCount', v, 1, 2) as 1 | 2),
  },
  {
    name: 'fcModel',
    values: 'fc model id',
    default: 'fc-48x32g',
    description: 'FC switch model.',
    apply: (v, f) => void (f.fcModel = model('fcModel', v, 'fc')),
  },
  {
    name: 'patchModel',
    values: 'patch model id',
    default: 'pp-24lc',
    description: 'FC patch panel model.',
    apply: (v, f) => void (f.patchModel = model('patchModel', v, 'patch')),
  },
  {
    name: 'cableManagers',
    values: 'true, false',
    default: 'false',
    description: 'A 1U horizontal cable manager below each switch and patch panel.',
    apply: (v, f) => void (f.cableManagers = bool('cableManagers', v)),
  },
  {
    name: 'mgmtPerController',
    values: '1, 2',
    default: '1',
    description: 'Management cables per storage controller.',
    apply: (v, f) => setAuto(f, 'mgmtPerController', int('mgmtPerController', v, 1, 2) as 1 | 2),
  },
  {
    name: 'fcPorts',
    values: '0–16',
    default: '0 (all eligible)',
    description: 'FC ports cabled per controller.',
    apply: (v, f) => setAuto(f, 'fcPortsPerController', int('fcPorts', v, 0, 16)),
  },
  {
    name: 'ethPorts',
    values: '0–16',
    default: '0 (all eligible)',
    description: 'Ethernet data ports cabled per controller.',
    apply: (v, f) => setAuto(f, 'ethPortsPerController', int('ethPorts', v, 0, 16)),
  },
  {
    name: 'dataMedia',
    values: DATA_MEDIA.join(', '),
    default: 'sr-optics',
    description: 'Ethernet data media.',
    apply: (v, f) => setAuto(f, 'dataMedia', oneOf('dataMedia', v, DATA_MEDIA)),
  },
  {
    name: 'fiber',
    values: 'om3, om4, om5, os2',
    default: 'om4',
    description: 'Fiber grade.',
    apply: (v, f) => setAuto(f, 'fiber', oneOf('fiber', v, ['om3', 'om4', 'om5', 'os2'] as const)),
  },
  {
    name: 'copper',
    values: 'cat6, cat6a',
    default: 'cat6',
    description: 'Copper grade.',
    apply: (v, f) => setAuto(f, 'copper', oneOf('copper', v, ['cat6', 'cat6a'] as const)),
  },
  {
    name: 'replication',
    values: 'true, false',
    default: 'true',
    description: 'Cable replication ports.',
    apply: (v, f) => setAuto(f, 'includeReplication', bool('replication', v)),
  },
  {
    name: 'shelf',
    values: 'true, false',
    default: 'true',
    description: 'Cable expansion shelves.',
    apply: (v, f) => setAuto(f, 'includeShelf', bool('shelf', v)),
  },
  {
    name: 'switchMgmt',
    values: 'true, false',
    default: 'true',
    description: 'Cable FC switch (and server) management ports.',
    apply: (v, f) => setAuto(f, 'switchMgmt', bool('switchMgmt', v)),
  },
  {
    name: 'dataSwitchMgmt',
    values: 'true, false',
    default: 'false',
    description: 'Cable Ethernet data switch management ports.',
    apply: (v, f) => setAuto(f, 'dataSwitchMgmt', bool('dataSwitchMgmt', v)),
  },
  {
    name: 'cableRoute',
    values: 'overhead, underfloor',
    default: 'overhead',
    description: 'How cables between racks run: overhead trays or under-floor trays.',
    apply: (v, _f, s) => void (s.cableRoute = oneOf('cableRoute', v, ['overhead', 'underfloor'] as const)),
  },
  {
    name: 'slack',
    values: 'metres, 0–5',
    default: '0.5',
    description: 'Extra length added to every routed cable.',
    apply: (v, _f, s) => {
      const n = Number(v);
      if (!Number.isFinite(n) || n < 0 || n > 5) throw new OptionError(`slack must be a number of metres from 0 to 5 (got "${v}").`);
      s.cableSlackM = n;
    },
  },
];

const BY_NAME = new Map(BUILD_OPTIONS.map((o) => [o.name.toLowerCase(), o]));

/** Option names that change cabling of an existing project (not what equipment it has). */
export const PROJECT_FILE_OPTIONS = [
  'mgmtPerController',
  'fcPorts',
  'ethPorts',
  'dataMedia',
  'fiber',
  'copper',
  'replication',
  'shelf',
  'switchMgmt',
  'dataSwitchMgmt',
  'cableRoute',
  'slack',
];

/** Canonical option name for a key as given: case-insensitive, kebab-case accepted (`data-model`). */
export function normalizeOptionName(key: string): string {
  const k = key.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase()).toLowerCase();
  return BY_NAME.get(k)?.name ?? key;
}

/** Option names accepted in the app's link hash besides the build options. */
export const LINK_KEYS = ['prd', 'new'];

/**
 * Apply named options (strings, as from a URL or command line) to a Quick build form.
 * Names are case-insensitive and may be kebab-case (`data-model`). Returns every problem found rather than stopping at the first.
 */
export function applyBuildOptions(
  entries: Iterable<[string, string]>,
  form: QuickBuildForm,
  ignore: string[] = [],
): { form: QuickBuildForm; settings: ProjectSettings; errors: string[] } {
  const next: QuickBuildForm = { ...form, auto: { ...form.auto } };
  const settings: ProjectSettings = {};
  const errors: string[] = [];
  const skip = new Set(ignore.map((k) => k.toLowerCase()));
  for (const [rawKey, value] of entries) {
    const key = normalizeOptionName(rawKey).toLowerCase();
    if (skip.has(key)) continue;
    const spec = BY_NAME.get(key);
    if (!spec) {
      errors.push(`Unknown option "${rawKey}". Options: ${BUILD_OPTIONS.map((o) => o.name).join(', ')}.`);
      continue;
    }
    try {
      spec.apply(String(value), next, settings);
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e));
    }
  }
  return { form: next, settings, errors };
}

/** Options given as an object (page API): values may be numbers or booleans. */
export function optionEntries(options: Record<string, unknown> = {}): [string, string][] {
  return Object.entries(options)
    .filter(([, v]) => v !== undefined && v !== null)
    .map(([k, v]) => [k, String(v)]);
}
