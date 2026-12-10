import { useMemo } from 'react';
import { validateProject, type Issue } from '../cabling/validate';
import { computeScene, type Scene } from '../layout/router';
import { useStore } from '../state/store';

export function useScene(): Scene {
  const project = useStore((s) => s.project);
  return useMemo(() => computeScene(project), [project]);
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
      if (i.connectionId) byConn.set(i.connectionId, [...(byConn.get(i.connectionId) ?? []), i]);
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
  other: 'Other',
};

export const ROLE_COLOR: Record<string, string> = {
  array: '#fe5000',
  mgmt: '#00a39a',
  fc: '#c2410c',
  data: '#d90368',
  patch: '#5b6573',
  other: '#2f6fdb',
};
