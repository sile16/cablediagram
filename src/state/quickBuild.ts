/**
 * Quick build: turns the dropdown choices into a complete, auto-cabled rack.
 */

import { autoCable } from '../cabling/autocable';
import { DEFAULT_CABLE_MANAGER, catalogModel } from '../catalog/devices';
import { createCatalogDevice, createPureDevice, emptyProject, pureDefaultName } from '../model/factory';
import { autoArrange } from '../model/rack';
import type { AutoCableOptions, Device, DeviceRole, Project } from '../model/types';
import { fetchPureDevice, type PureFetchResult } from '../pure/client';

export interface QuickBuildConfig {
  projectName: string;
  rackHeight: number;
  /** Storage comes from purerackdiagram (its link), or there is none: just the network equipment. */
  storage: { source: 'url'; url: string } | { source: 'none' };
  arrayCount: number;
  mgmt: { count: 0 | 1 | 2; model: string };
  san: { kind: 'none' | 'fc-switch' | 'patch'; count: 1 | 2; model: string };
  data: { count: 0 | 1 | 2; model: string };
  /** A 1U horizontal cable manager below each switch and panel. */
  cableManagers?: boolean;
  auto: AutoCableOptions;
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
  /** The storage system, unless the build had none. */
  pure?: PureFetchResult;
}

/**
 * Build the rack. `fetched` reuses a device already loaded from purerackdiagram (an incoming link).
 * With no storage it builds just the network equipment; auto-cabling then cables the switches' management ports.
 */
export async function quickBuild(cfg: QuickBuildConfig, fetched?: PureFetchResult): Promise<QuickBuildResult> {
  const pure = fetched ?? (cfg.storage.source === 'url' ? await fetchPureDevice(cfg.storage.url) : undefined);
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
  for (let i = 0; pure && i < Math.max(1, cfg.arrayCount); i++) {
    const name = pureDefaultName(pure.source.model, names);
    names.push(name);
    devices.push(createPureDevice(pure, name, 1));
  }
  const attach = new Map<string, { below: Device }>();
  if (cfg.cableManagers) {
    for (const d of devices.filter((x) => x.kind === 'catalog')) {
      const m = createCatalogDevice(DEFAULT_CABLE_MANAGER, `HCM-${d.name}`, 1);
      m.portsFace = d.portsFace;
      attach.set(d.id, { below: m });
    }
    devices.push(...[...attach.values()].map((a) => a.below));
  }
  project.devices = devices;

  const placement = autoArrange(devices, rack.heightRu, attach);
  for (const d of devices) d.ru = placement.get(d.id) ?? d.ru;

  const result = autoCable(project, project.autoOptions);
  project.connections = result.connections;

  const notes = [...(pure?.notes ?? []), ...result.notes];
  if (devices.length === 0) notes.push('Nothing to build: choose some switches or panels.');
  const needed = devices.reduce((s, d) => s + d.heightRu, 0);
  if (needed > rack.heightRu) notes.push(`The equipment needs ${needed}U but the rack is ${rack.heightRu}U.`);
  return { project, notes, pure };
}
