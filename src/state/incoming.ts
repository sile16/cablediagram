/**
 * Links from purerackdiagram's "Cable this rack" button: `#prd=<purerackdiagram API URL>`.
 *
 * With no local project (or an empty one) the system is built straight into a new, cabled
 * rack with the saved Quick build switch settings. Otherwise the user chooses in a dialog:
 * add it to a rack of the current project, or start a new project (the current one is kept
 * in the Projects list).
 *
 * The hash may also carry build options (`&dataModel=…&san=none`, see api/options.ts), which
 * override the saved Quick build settings for a new project, and `&new=1`, which builds a new
 * project without asking (the current one is kept in the Projects list).
 */

import { applySettings, BuildOptionsError, resolveForm } from '../api/headless';
import { LINK_KEYS } from '../api/options';
import { emptyProject } from '../model/factory';
import { fetchPureDevice, type PureFetchResult } from '../pure/client';
import { parsePureUrl, PRD_API, PureUrlError } from '../pure/url';
import { loadAutosave, saveAutosave } from './persistence';
import { keepInList } from './projects';
import { quickBuild } from './quickBuild';
import { formToConfig, loadQuickBuildPrefs, saveQuickBuildPrefs } from './quickBuildPrefs';
import { store } from './store';

export interface IncomingLink {
  url: string;
  /** Build options from the hash, as given (validated when opened). */
  options: [string, string][];
  /** `new=1`: build a new project without asking. */
  newProject: boolean;
}

/** The purerackdiagram link in a `#prd=` hash, if any, with its build options. */
export function parseIncomingHash(hash: string): IncomingLink | undefined {
  const params = new URLSearchParams(hash.replace(/^#/, ''));
  const url = params.get('prd');
  if (!url) return undefined;
  const flag = params.get('new');
  return {
    url,
    options: [...params].filter(([k]) => !LINK_KEYS.includes(k.toLowerCase())),
    newProject: flag !== null && !['0', 'false', 'no'].includes(flag.toLowerCase()),
  };
}

/** Build options of the link waiting in the incoming dialog, for its New project choice. */
let pendingOptions: [string, string][] = [];

/** Whether the link waiting in the incoming dialog carried build options (they apply to a new project only). */
export function incomingHasOptions(): boolean {
  return pendingOptions.length > 0;
}

/** Validate an incoming link: a purerackdiagram API URL (or bare query), on the configured API host only. */
export function incomingSource(link: Pick<IncomingLink, 'url'>): string {
  const parsed = parsePureUrl(link.url);
  if (new URL(parsed.url).origin !== new URL(PRD_API).origin) {
    throw new PureUrlError('That link is not from purerackdiagram, so it was not opened.');
  }
  return parsed.url;
}

/**
 * Build a new cabled project around a fetched system, using the saved Quick build settings
 * overridden by any build options (which throw BuildOptionsError when invalid).
 */
export async function buildNewProject(r: PureFetchResult, options: [string, string][] = []): Promise<void> {
  const s = store.getState();
  const { form, settings } = resolveForm(r.source.url, options, loadQuickBuildPrefs());
  saveQuickBuildPrefs(form, true);
  const built = await quickBuild(formToConfig(form), r);
  applySettings(built.project, settings);
  s.replaceProject(built.project);
  s.setMainView('diagram');
  s.toast(
    built.notes.length ? 'info' : 'success',
    `Built ${built.project.devices.length} devices with ${built.project.connections.length} cables around ${r.source.model.toUpperCase()}. Change the switches in Quick build and build again if needed.${built.notes.length ? ' ' + built.notes.join(' ') : ''}`,
  );
}

/** Open an incoming purerackdiagram link (called at start-up, after any local project is loaded). */
export async function openIncoming(link: IncomingLink, clearHash: () => void): Promise<void> {
  const s = store.getState();
  clearHash();
  let source: string;
  try {
    source = incomingSource(link);
    // Check the options before fetching anything.
    resolveForm(source, link.options, loadQuickBuildPrefs());
  } catch (e) {
    s.toast('error', errorText(e));
    return;
  }
  s.setBusy('Loading from purerackdiagram…');
  try {
    const r = await fetchPureDevice(source);
    const local = loadAutosave();
    if (!local || local.devices.length === 0 || link.newProject) {
      if (local && local.devices.length > 0 && !keepInList(s.project)) return;
      if (link.newProject) s.loadProject(emptyProject());
      s.setBusy('Cabling the rack…');
      await buildNewProject(r, link.options);
      saveAutosave(store.getState().project);
    } else {
      pendingOptions = link.options;
      s.setIncoming(r);
    }
  } catch (e) {
    s.toast('error', e instanceof Error ? errorText(e) : 'Could not load the system from purerackdiagram.');
  } finally {
    s.setBusy(null);
  }
}

/** "New project" in the incoming dialog: keep the current project in the Projects list, then build. */
export async function startNewProjectWith(r: PureFetchResult): Promise<void> {
  const s = store.getState();
  if (!keepInList(s.project)) return;
  // Build into a fresh project, not over the one just kept.
  s.loadProject(emptyProject());
  s.setBusy('Cabling the rack…');
  try {
    await buildNewProject(r, pendingOptions);
  } finally {
    pendingOptions = [];
    s.setBusy(null);
  }
}

function errorText(e: unknown): string {
  if (e instanceof BuildOptionsError) return `The link's build options are not valid: ${e.problems.join(' ')}`;
  return e instanceof Error ? e.message : String(e);
}
