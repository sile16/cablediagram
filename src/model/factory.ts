import { catalogModel, layoutCatalogModel } from '../catalog/devices';
import type { PureFetchResult } from '../pure/client';
import { modelDisplayName } from '../pure/url';
import { uid } from './ids';
import { defaultRack } from './racks';
import { DEFAULT_AUTO_OPTIONS, DEFAULT_RACK_ID, DEFAULT_VIEW, PROJECT_VERSION, RACK_WIDTH, type Device, type DeviceRole, type Project } from './types';

export function emptyProject(name = 'New rack'): Project {
  return {
    version: PROJECT_VERSION,
    id: uid('prj'),
    name,
    notes: '',
    racks: [defaultRack()],
    trays: [],
    devices: [],
    connections: [],
    view: { ...DEFAULT_VIEW },
    autoOptions: { ...DEFAULT_AUTO_OPTIONS },
    updatedAt: new Date().toISOString(),
  };
}

export function createCatalogDevice(modelId: string, name: string, ru: number, role?: DeviceRole, rackId: string = DEFAULT_RACK_ID): Device {
  const m = catalogModel(modelId);
  if (!m) throw new Error(`Unknown device model "${modelId}".`);
  const layout = layoutCatalogModel(m);
  return {
    id: uid('dev'),
    name,
    role: role ?? m.roles[0] ?? 'other',
    kind: 'catalog',
    model: m.id,
    rackId,
    ru,
    heightRu: m.heightRu,
    width: layout.width,
    portsFace: m.defaultPortsFace,
    ports: layout.ports,
    portLabels: {},
  };
}

export function createPureDevice(r: PureFetchResult, name: string, ru: number, rackId: string = DEFAULT_RACK_ID): Device {
  return {
    id: uid('dev'),
    name,
    role: 'array',
    kind: 'pure',
    model: r.source.model,
    rackId,
    ru,
    heightRu: r.source.ru,
    width: r.width || RACK_WIDTH,
    portsFace: 'rear',
    ports: r.ports,
    portLabels: {},
    pure: r.source,
  };
}

/** Swap a catalog device to another model, keeping id/name/position; ports re-generated. */
export function changeCatalogModel(d: Device, modelId: string): Device {
  const fresh = createCatalogDevice(modelId, d.name, d.ru, d.role, d.rackId);
  return { ...fresh, id: d.id, portsFace: d.portsFace };
}

/** Suggest a unique device name: "<prefix>-A", "-B", ... then "-1", "-2". */
export function nextDeviceName(prefix: string, existing: string[]): string {
  const taken = new Set(existing.map((n) => n.toLowerCase()));
  for (let i = 0; i < 26; i++) {
    const n = `${prefix}-${String.fromCharCode(65 + i)}`;
    if (!taken.has(n.toLowerCase())) return n;
  }
  for (let i = 1; ; i++) {
    const n = `${prefix}-${i}`;
    if (!taken.has(n.toLowerCase())) return n;
  }
}

export function pureDefaultName(model: string, existing: string[]): string {
  const base = modelDisplayName(model);
  const taken = new Set(existing.map((n) => n.toLowerCase()));
  if (!taken.has(base.toLowerCase())) return base;
  for (let i = 2; ; i++) {
    const n = `${base}-${i}`;
    if (!taken.has(n.toLowerCase())) return n;
  }
}
