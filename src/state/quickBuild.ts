/**
 * Quick build: turns the dropdown choices into a complete, auto-cabled rack.
 */

import { autoCable } from '../cabling/autocable';
import { catalogModel } from '../catalog/devices';
import { createCatalogDevice, createPureDevice, emptyProject, pureDefaultName } from '../model/factory';
import { autoArrange } from '../model/rack';
import type { AutoCableOptions, Device, DeviceRole, Project } from '../model/types';
import { fetchPureDevice, type PureFetchResult } from '../pure/client';
import { buildFaUrl, buildFbUrl } from '../pure/url';

export interface QuickBuildConfig {
  projectName: string;
  rackHeight: number;
  storage:
    | { source: 'fa'; model: string; protocol: 'fc' | 'eth'; addoncards: string; datapacks: string }
    | { source: 'fb'; model: string; blades: number; dfmCount: number; dfmSize: string; xfm: boolean }
    | { source: 'url'; url: string };
  arrayCount: number;
  mgmt: { count: 0 | 1 | 2; model: string };
  san: { kind: 'none' | 'fc-switch' | 'patch'; count: 1 | 2; model: string };
  data: { count: 0 | 1 | 2; model: string };
  auto: AutoCableOptions;
}

export function storageUrl(c: QuickBuildConfig['storage']): string {
  if (c.source === 'url') return c.url;
  if (c.source === 'fa') return buildFaUrl({ model: c.model, protocol: c.protocol, addoncards: c.addoncards, datapacks: c.datapacks });
  return buildFbUrl({ model: c.model, blades: c.blades, dfmCount: c.dfmCount, dfmSize: c.dfmSize, xfm: c.xfm });
}

function switchesOf(role: DeviceRole, count: number, model: string, prefix?: string): Device[] {
  const m = catalogModel(model);
  if (!m || count <= 0) return [];
  const p = prefix ?? m.namePrefix;
  return Array.from({ length: count }, (_, i) => createCatalogDevice(model, count === 1 ? p : `${p}-${String.fromCharCode(65 + i)}`, 1, role));
}

export interface QuickBuildResult {
  project: Project;
  notes: string[];
  pure: PureFetchResult;
}

export async function quickBuild(cfg: QuickBuildConfig): Promise<QuickBuildResult> {
  const pure = await fetchPureDevice(storageUrl(cfg.storage));
  const project = emptyProject(cfg.projectName.trim() || 'New rack');
  const rack = project.racks[0]!;
  rack.heightRu = cfg.rackHeight;
  project.autoOptions = { ...cfg.auto };

  const devices: Device[] = [
    ...switchesOf('mgmt', cfg.mgmt.count, cfg.mgmt.model),
    ...switchesOf('data', cfg.data.count, cfg.data.model),
    ...(cfg.san.kind === 'fc-switch' ? switchesOf('fc', cfg.san.count, cfg.san.model) : []),
    ...(cfg.san.kind === 'patch' ? switchesOf('patch', cfg.san.count, cfg.san.model, 'FC-PP') : []),
  ];
  const names: string[] = devices.map((d) => d.name);
  for (let i = 0; i < Math.max(1, cfg.arrayCount); i++) {
    const name = pureDefaultName(pure.source.model, names);
    names.push(name);
    devices.push(createPureDevice(pure, name, 1));
  }
  project.devices = devices;

  const placement = autoArrange(devices, rack.heightRu);
  for (const d of devices) d.ru = placement.get(d.id) ?? d.ru;

  const result = autoCable(project, project.autoOptions);
  project.connections = result.connections;

  const notes = [...pure.notes, ...result.notes];
  const needed = devices.reduce((s, d) => s + d.heightRu, 0);
  if (needed > rack.heightRu) notes.push(`The equipment needs ${needed}U but the rack is ${rack.heightRu}U.`);
  return { project, notes, pure };
}
