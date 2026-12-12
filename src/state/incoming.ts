/**
 * Links from purerackdiagram's "Cable this rack" button: `#prd=<purerackdiagram API URL>`.
 *
 * With no local project (or an empty one) the system is built straight into a new, cabled
 * rack with the saved Quick build switch settings. Otherwise the user chooses in a dialog:
 * add it to a rack of the current project, or start a new project (the current one is kept
 * in the Projects list).
 */

import { emptyProject } from '../model/factory';
import { fetchPureDevice, type PureFetchResult } from '../pure/client';
import { parsePureUrl, PRD_API, PureUrlError } from '../pure/url';
import { loadAutosave, saveAutosave } from './persistence';
import { keepInList } from './projects';
import { quickBuild } from './quickBuild';
import { formToConfig, loadQuickBuildPrefs, saveQuickBuildPrefs, withNetworkFor } from './quickBuildPrefs';
import { store } from './store';

export interface IncomingLink {
  url: string;
}

/** The purerackdiagram link in a `#prd=` hash, if any. */
export function parseIncomingHash(hash: string): IncomingLink | undefined {
  const params = new URLSearchParams(hash.replace(/^#/, ''));
  const url = params.get('prd');
  return url ? { url } : undefined;
}

/** Validate an incoming link: a purerackdiagram API URL (or bare query), on the configured API host only. */
export function incomingSource(link: IncomingLink): string {
  const parsed = parsePureUrl(link.url);
  if (new URL(parsed.url).origin !== new URL(PRD_API).origin) {
    throw new PureUrlError('That link is not from purerackdiagram, so it was not opened.');
  }
  return parsed.url;
}

/** Build a new cabled project around a fetched system, using the saved Quick build settings. */
export async function buildNewProject(r: PureFetchResult): Promise<void> {
  const s = store.getState();
  const form = withNetworkFor(loadQuickBuildPrefs(), r.source.url);
  saveQuickBuildPrefs(form, true);
  const built = await quickBuild(formToConfig(form), r);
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
  } catch (e) {
    s.toast('error', e instanceof Error ? e.message : String(e));
    return;
  }
  s.setBusy('Loading from purerackdiagram…');
  try {
    const r = await fetchPureDevice(source);
    const local = loadAutosave();
    if (!local || local.devices.length === 0) {
      s.setBusy('Cabling the rack…');
      await buildNewProject(r);
      saveAutosave(store.getState().project);
    } else {
      s.setIncoming(r);
    }
  } catch (e) {
    s.toast('error', e instanceof Error ? e.message : 'Could not load the system from purerackdiagram.');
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
    await buildNewProject(r);
  } finally {
    s.setBusy(null);
  }
}
