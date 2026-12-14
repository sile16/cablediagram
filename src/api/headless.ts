/**
 * The app's engine without its user interface: build a cabled project from a
 * purerackdiagram link and named options, and report on any project as plain
 * JSON (devices, port map, bill of materials, issues). Used by the
 * command-line tool and the page API (window.cableDiagram). No DOM, no store.
 */

import { catalogModel, CATALOG } from '../catalog/devices';
import { autoCable } from '../cabling/autocable';
import { validateProject } from '../cabling/validate';
import { buildBom, buildPortMap, type BomLine, type PortMapRow } from '../export/portmap';
import { rackOf } from '../model/racks';
import type { DeviceRole, Project } from '../model/types';
import type { PureFetchResult } from '../pure/client';
import { fetchPurePorts } from '../pure/headless';
import { quickBuild } from '../state/quickBuild';
import { DEFAULT_FORM, formToConfig, NETWORK_ONLY_FORM, withNetworkFor, type QuickBuildForm } from '../state/quickBuildPrefs';
import { shareHash, SHARE_LINK_MAX_CHARS } from '../state/share';
import { applyBuildOptions, normalizeOptionName, PROJECT_FILE_OPTIONS, type ProjectSettings } from './options';

/** Version of the report's JSON shape. */
export const REPORT_FORMAT = 1;

export interface Report {
  app: 'cablediagram';
  reportFormat: number;
  name: string;
  summary: { racks: number; devices: number; cables: number; errors: number; warnings: number };
  devices: { name: string; role: DeviceRole; model: string; description: string; rack: string; ru: number; heightRu: number; ports: number }[];
  portMap: Omit<PortMapRow, 'connId' | 'categoryId'>[];
  bom: BomLine[];
  issues: { severity: 'error' | 'warning'; message: string }[];
  /** Notes from building (e.g. "the equipment needs 44U but the rack is 42U"). */
  notes: string[];
}

export class BuildOptionsError extends Error {
  constructor(readonly problems: string[]) {
    super(problems.join(' '));
  }
}

export interface BuildResult {
  project: Project;
  notes: string[];
}

/** Resolve the Quick build form for a link and options (the link's storage sets network defaults, as in the app). */
export function resolveForm(
  link: string,
  entries: Iterable<[string, string]>,
  base: QuickBuildForm = DEFAULT_FORM,
): { form: QuickBuildForm; settings: ProjectSettings } {
  const r = applyBuildOptions(entries, withNetworkFor(base, link));
  if (r.errors.length) throw new BuildOptionsError(r.errors);
  return r;
}

/** Apply project settings that live outside the Quick build form. */
export function applySettings(project: Project, settings: ProjectSettings): void {
  if (settings.cableRoute === 'underfloor') project.cableRoute = 'underfloor';
  else if (settings.cableRoute === 'overhead') delete project.cableRoute;
  if (settings.cableSlackM !== undefined) project.cableSlackM = settings.cableSlackM;
}

/** Build a cabled project around the system in a purerackdiagram link. */
export async function buildProject(
  link: string,
  entries: Iterable<[string, string]> = [],
  fetcher: (link: string) => Promise<PureFetchResult> = (l) => fetchPurePorts(l),
): Promise<BuildResult> {
  // No link (or "none"): just the network equipment, no storage system.
  const noStorage = !link.trim() || link.trim().toLowerCase() === 'none';
  // Without storage there are no FC hosts, so no SAN unless asked for.
  const { form, settings } = resolveForm(noStorage ? '' : link, entries, noStorage ? NETWORK_ONLY_FORM : DEFAULT_FORM);
  const fetched = noStorage ? undefined : await fetcher(link);
  const built = await quickBuild(formToConfig(form), fetched);
  applySettings(built.project, settings);
  return { project: built.project, notes: built.notes };
}

/** Re-run auto-cabling on a project (cables the user edited are kept). */
/**
 * Cabling options (PROJECT_FILE_OPTIONS) for an existing project: its auto-cabling settings with
 * the options applied, and project settings. Throws BuildOptionsError for any other or invalid option.
 */
export function cablingOptions(project: Project, entries: [string, string][]): { auto: Project['autoOptions']; settings: ProjectSettings } {
  const wrong = entries.filter(([k]) => !PROJECT_FILE_OPTIONS.includes(normalizeOptionName(k)));
  if (wrong.length)
    throw new BuildOptionsError([
      `Only cabling options apply to an existing project (${PROJECT_FILE_OPTIONS.join(', ')}), not ${wrong.map(([k]) => k).join(', ')}. Build again for the rest.`,
    ]);
  const r = applyBuildOptions(entries, { ...DEFAULT_FORM, auto: { ...project.autoOptions } });
  if (r.errors.length) throw new BuildOptionsError(r.errors);
  return { auto: r.form.auto, settings: r.settings };
}

export function autoCableProject(project: Project): string[] {
  const r = autoCable(project, project.autoOptions);
  project.connections = r.connections;
  return r.notes;
}

/** Everything an agent or script usually wants to know about a project, as plain JSON. */
export function projectReport(project: Project, notes: string[] = []): Report {
  const issues = validateProject(project).map((i) => ({ severity: i.severity, message: i.message }));
  return {
    app: 'cablediagram',
    reportFormat: REPORT_FORMAT,
    name: project.name,
    summary: {
      racks: project.racks.length,
      devices: project.devices.length,
      cables: project.connections.length,
      errors: issues.filter((i) => i.severity === 'error').length,
      warnings: issues.filter((i) => i.severity === 'warning').length,
    },
    devices: [...project.devices]
      .sort((a, b) => rackOf(project, a).name.localeCompare(rackOf(project, b).name) || b.ru - a.ru)
      .map((d) => ({
        name: d.name,
        role: d.role,
        model: d.model,
        description: d.kind === 'pure' ? `Pure Storage ${d.model.toUpperCase()}` : (catalogModel(d.model)?.label ?? d.model),
        rack: rackOf(project, d).name,
        ru: d.ru,
        heightRu: d.heightRu,
        ports: d.ports.length,
      })),
    portMap: buildPortMap(project).map(({ connId: _c, categoryId: _k, ...row }) => row),
    bom: buildBom(project),
    issues,
    notes,
  };
}

/** One line per catalog model, for choosing option values. */
export function catalogList(role?: DeviceRole): { id: string; roles: DeviceRole[]; label: string; heightRu: number; examples?: string }[] {
  return CATALOG.filter((m) => !m.hidden && (!role || m.roles.includes(role))).map((m) => ({
    id: m.id,
    roles: m.roles,
    label: m.label,
    heightRu: m.heightRu,
    ...(m.examples ? { examples: m.examples } : {}),
  }));
}

/** A short plain-text summary of a report. */
export function reportText(r: Report): string {
  const lines = [
    `${r.name}: ${r.summary.racks} rack${r.summary.racks === 1 ? '' : 's'}, ${r.summary.devices} devices, ${r.summary.cables} cables, ${r.summary.errors} errors, ${r.summary.warnings} warnings.`,
    '',
    'Devices:',
    ...r.devices.map((d) => `  ${d.rack} U${d.ru + d.heightRu - 1}${d.heightRu > 1 ? `-${d.ru}` : ''}  ${d.name}  (${d.description})`),
  ];
  if (r.issues.length) lines.push('', 'Issues:', ...r.issues.map((i) => `  ${i.severity}: ${i.message}`));
  if (r.notes.length) lines.push('', 'Notes:', ...r.notes.map((n) => `  ${n}`));
  return lines.join('\n');
}

/** Edit and view-only links that open a project in the app, unless the project is too large for a link. */
export async function shareLinks(project: Project, appUrl: string): Promise<{ edit: string; view: string } | undefined> {
  const base = appUrl.replace(/#.*$/, '');
  const edit = base + (await shareHash(project, 'edit'));
  if (edit.length > SHARE_LINK_MAX_CHARS) return undefined;
  return { edit, view: base + (await shareHash(project, 'view')) };
}
