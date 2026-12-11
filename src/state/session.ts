/**
 * Start-up and session wiring: open a share link or the autosaved project,
 * keep the autosave up to date, and switch a view-only link to an editable copy.
 *
 * Edit links replace the local project (the previous one is kept as a backup).
 * View-only links never read or write the autosave: the viewer's own project
 * stays untouched until they choose "Make an editable copy".
 */

import { openIncoming, parseIncomingHash } from './incoming';
import { backupAutosave, loadAutosave, saveAutosave } from './persistence';
import { decodeShareLink, parseShareHash } from './share';
import { store } from './store';

const AUTOSAVE_DELAY_MS = 400;

function clearHash(): void {
  history.replaceState(history.state, '', location.pathname + location.search);
}

/** Load the project for this page: a share link in the URL, else the autosave. */
export async function openInitialProject(): Promise<void> {
  const s = store.getState();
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
      backupAutosave();
      s.loadProject(p);
      saveAutosave(p);
      clearHash();
      s.toast('info', `Opened shared rack "${p.name}". Your previous local project is under File → Restore previous local project.`);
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
  backupAutosave();
  s.setReadOnly(false);
  saveAutosave(s.project);
  clearHash();
  s.toast('info', `"${s.project.name}" is now your editable copy. Your previous local project is under File → Restore previous local project.`);
}
