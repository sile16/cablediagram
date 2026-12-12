/**
 * Start-up and session wiring: open a share link or the autosaved project,
 * keep the autosave up to date, and switch a view-only link to an editable copy.
 *
 * Edit links open as the current project; the previous one is kept in the Projects list.
 * View-only links never read or write the autosave: the viewer's own project
 * stays untouched until they choose "Make an editable copy".
 */

import { openIncoming, parseIncomingHash } from './incoming';
import { AUTOSAVE_KEY, loadAutosave, saveAutosave } from './persistence';
import { PREFS_KEY } from './quickBuildPrefs';
import { keepLocalProject } from './projects';
import { LIBRARY_PREFIX, withUniqueId } from './library';
import { decodeShareLink, parseShareHash } from './share';
import { store } from './store';

const AUTOSAVE_DELAY_MS = 400;

function clearHash(): void {
  history.replaceState(history.state, '', location.pathname + location.search);
}

/**
 * Remove this app's localStorage entries that the current version doesn't use
 * (other format versions, the old single backup). Older data is never upgraded.
 */
export function removeStaleStorage(): void {
  try {
    const keep = (k: string) => k === AUTOSAVE_KEY || k === PREFS_KEY || k.startsWith(`${LIBRARY_PREFIX}:`);
    const stale: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i)!;
      if (k.startsWith('cablediagram:') && !keep(k)) stale.push(k);
    }
    for (const k of stale) localStorage.removeItem(k);
  } catch {
    // Storage unavailable: nothing to clean.
  }
}

/** Load the project for this page: a share link in the URL, else the autosave. */
export async function openInitialProject(): Promise<void> {
  const s = store.getState();
  removeStaleStorage();
  const link = parseShareHash(location.hash);
  if (!link) {
    const local = loadAutosave();
    if (local) s.loadProject(local);
    const incoming = parseIncomingHash(location.hash);
    if (incoming) await openIncoming(incoming, clearHash);
    return;
  }

  // Set the mode first so the page never flashes editing controls for a view-only link.
  if (link.mode === 'view') s.setReadOnly(true);
  s.setBusy('Opening shared rack…');
  try {
    const p = await decodeShareLink(link);
    if (link.mode === 'view') {
      // Keep the link in the address bar so a reload shows the same rack.
      s.loadProject(p);
    } else {
      const local = loadAutosave();
      if (!keepLocalProject()) {
        if (local) s.loadProject(local);
        clearHash();
        return;
      }
      const opened = withUniqueId(p, local ? [local.id] : []);
      s.loadProject(opened);
      saveAutosave(opened);
      clearHash();
      s.toast('info', `Opened shared rack "${p.name}".${local ? ` "${local.name}" is in File → Projects.` : ''}`);
    }
  } catch (e) {
    s.setReadOnly(false);
    s.toast('error', e instanceof Error ? e.message : 'Could not open the shared link.');
    const local = loadAutosave();
    if (local) s.loadProject(local);
  } finally {
    s.setBusy(null);
  }
}

/** Debounced autosave of every project change, except in view-only mode. Returns a stop function. */
export function startAutosave(): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const save = () => {
    const st = store.getState();
    if (!st.readOnly) saveAutosave(st.project);
  };
  const unsubscribe = store.subscribe((state, prev) => {
    if (state.readOnly || state.project === prev.project) return;
    clearTimeout(timer);
    timer = setTimeout(save, AUTOSAVE_DELAY_MS);
  });
  window.addEventListener('beforeunload', save);
  return () => {
    clearTimeout(timer);
    unsubscribe();
    window.removeEventListener('beforeunload', save);
  };
}

/** Opening another share or purerackdiagram link in this tab only changes the hash: reload to open it. */
export function watchShareLinks(): () => void {
  const onHash = () => {
    if (parseShareHash(location.hash) || parseIncomingHash(location.hash)) location.reload();
  };
  window.addEventListener('hashchange', onHash);
  return () => window.removeEventListener('hashchange', onHash);
}

/** Leave view-only mode: the shared rack becomes the local, autosaved project. */
export function makeEditableCopy(): void {
  const s = store.getState();
  if (!s.readOnly) return;
  const local = loadAutosave();
  if (!keepLocalProject()) return;
  s.setReadOnly(false);
  const copy = withUniqueId(s.project, local ? [local.id] : []);
  if (copy !== s.project) s.loadProject(copy);
  saveAutosave(copy);
  clearHash();
  s.toast('info', `"${copy.name}" is now your editable copy.${local ? ` "${local.name}" is in File → Projects.` : ''}`);
}
