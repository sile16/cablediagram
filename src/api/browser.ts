/**
 * Page API for agents driving the app in a browser: `window.cableDiagram`.
 * Every method returns plain JSON and throws Error with a readable message.
 * Documented in the agent guide (api/guide.ts, served as llms.txt).
 */

import { BUILD_OPTIONS, optionEntries } from './options';
import { agentGuide } from './guide';
import { applySettings, buildProject, BuildOptionsError, cablingOptions, catalogList, projectReport, shareLinks, type Report } from './headless';
import type { DeviceRole, Project } from '../model/types';
import { fetchPureDevice } from '../pure/client';
import { incomingSource } from '../state/incoming';
import { parseProject, serializeProject } from '../state/persistence';
import { openAsNewProject } from '../state/projects';
import { store } from '../state/store';

export interface CableDiagramApi {
  /** link: a purerackdiagram link, or 'none' for just the network equipment. */
  build(link: string, options?: Record<string, unknown>): Promise<Report>;
  report(): Report;
  project(): Project;
  open(project: unknown): Report;
  autoCable(options?: Record<string, unknown>): Report;
  shareLink(mode?: 'edit' | 'view'): Promise<string>;
  models(role?: DeviceRole): ReturnType<typeof catalogList>;
  options(): { name: string; values: string; default: string; description: string }[];
  guide(): string;
}

declare global {
  interface Window {
    cableDiagram?: CableDiagramApi;
  }
}

function appUrl(): string {
  return location.href.replace(/#.*$/, '');
}

function editable(): void {
  if (store.getState().readOnly) throw new Error('This page is a view-only link. Open the app without #view to build or change projects.');
}

function fail(e: unknown): never {
  if (e instanceof BuildOptionsError) throw new Error(`Invalid options: ${e.problems.join(' ')}`, { cause: e });
  throw e instanceof Error ? e : new Error(String(e));
}

function openNew(project: Project): void {
  if (!openAsNewProject(project)) throw new Error('The open project could not be kept in the Projects list (browser storage is full), so nothing was opened.');
  store.getState().setMainView('diagram');
}

export const cableDiagramApi: CableDiagramApi = {
  async build(link, options = {}) {
    editable();
    const s = store.getState();
    s.setBusy('Building…');
    try {
      const none = !link || link.trim().toLowerCase() === 'none';
      const source = none ? 'none' : incomingSource({ url: link });
      const built = await buildProject(source, optionEntries(options), fetchPureDevice);
      openNew(built.project);
      return projectReport(store.getState().project, built.notes);
    } catch (e) {
      fail(e);
    } finally {
      s.setBusy(null);
    }
  },
  report: () => projectReport(store.getState().project),
  project: () => JSON.parse(serializeProject(store.getState().project)) as Project,
  open(value) {
    editable();
    try {
      openNew(parseProject(typeof value === 'string' ? JSON.parse(value) : value));
      return projectReport(store.getState().project);
    } catch (e) {
      fail(e);
    }
  },
  autoCable(options = {}) {
    editable();
    const s = store.getState();
    try {
      const { auto, settings } = cablingOptions(s.project, optionEntries(options));
      if (settings.cableRoute || settings.cableSlackM !== undefined) s.commit((d) => applySettings(d, settings));
      s.runAutoCable(auto);
      return projectReport(store.getState().project);
    } catch (e) {
      fail(e);
    }
  },
  async shareLink(mode = 'edit') {
    const links = await shareLinks(store.getState().project, appUrl());
    if (!links) throw new Error('The project is too large for a link; use project() and save it as a project file instead.');
    return mode === 'view' ? links.view : links.edit;
  },
  models: (role) => catalogList(role),
  options: () => BUILD_OPTIONS.map(({ name, values, default: d, description }) => ({ name, values, default: d, description })),
  guide: () => agentGuide(appUrl()),
};

/** Expose the API on window (called once at start-up). */
export function installPageApi(): void {
  window.cableDiagram = cableDiagramApi;
}
