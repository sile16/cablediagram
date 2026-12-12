import { useMemo } from 'react';
import { validateProject, type Issue } from '../cabling/validate';
import { computeScene, type Scene } from '../layout/router';
import { rackOf } from '../model/racks';
import type { Project } from '../model/types';
import { useStore, type Selection } from '../state/store';

export function useScene(): Scene {
  const project = useStore((s) => s.project);
  return useMemo(() => computeScene(project), [project]);
}

/** The rack new devices go into: the selected rack, or the rack of the selected device, else the first rack. */
export function activeRackId(project: Project, selection: Selection): string {
  if (selection?.type === 'rack' && project.racks.some((r) => r.id === selection.id)) return selection.id;
  const devId = selection?.type === 'device' ? selection.id : selection?.type === 'port' ? selection.deviceId : undefined;
  const dev = devId ? project.devices.find((d) => d.id === devId) : undefined;
  return dev ? rackOf(project, dev).id : project.racks[0]!.id;
}

export function useIssues(): Issue[] {
  const project = useStore((s) => s.project);
  return useMemo(() => validateProject(project), [project]);
}

/** Issues indexed by connection id / device id for quick lookups in the diagram. */
export function useIssueIndex() {
  const issues = useIssues();
  return useMemo(() => {
    const byConn = new Map<string, Issue[]>();
    const byDevice = new Map<string, Issue[]>();
    for (const i of issues) {
      for (const id of new Set([...(i.connectionId ? [i.connectionId] : []), ...(i.connectionIds ?? [])])) byConn.set(id, [...(byConn.get(id) ?? []), i]);
      if (i.deviceId) byDevice.set(i.deviceId, [...(byDevice.get(i.deviceId) ?? []), i]);
    }
    return { issues, byConn, byDevice };
  }, [issues]);
}

export const ROLE_LABEL: Record<string, string> = {
  array: 'Storage',
  mgmt: 'Management switch',
  fc: 'FC switch',
  data: 'Data switch',
  patch: 'Patch panel',
  server: 'Server',
  other: 'Other',
};

export const ROLE_COLOR: Record<string, string> = {
  array: '#fe5000',
  mgmt: '#00a39a',
  fc: '#c2410c',
  data: '#d90368',
  patch: '#5b6573',
  server: '#7c3aed',
  other: '#2f6fdb',
};
