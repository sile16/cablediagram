/**
 * Switching between the projects kept in this browser: the open project goes
 * into the list (library.ts) whenever another one is opened, so nothing is lost
 * by starting a new project, opening a file or a link.
 */

import { emptyProject } from '../model/factory';
import type { Project } from '../model/types';
import { deleteProject, LibraryFullError, listProjects, readProject, storeProject, takeProject, withUniqueId } from './library';
import { loadAutosave, saveAutosave } from './persistence';
import { store } from './store';

/**
 * Keep `prev` in the list. Returns false (after telling the user) when the browser is out of room,
 * in which case the caller must not replace it.
 */
export function keepInList(prev: Project | undefined): boolean {
  if (!prev) return true;
  try {
    storeProject(prev);
    return true;
  } catch (e) {
    store.getState().toast('error', e instanceof LibraryFullError ? e.message : String(e));
    return false;
  }
}

function open(next: Project): void {
  const s = store.getState();
  s.loadProject(next);
  saveAutosave(next);
}

/** Open a project from outside the list (a file, a link) in place of `prev`, which is kept in the list. */
export function openAsNewProject(next: Project, prev: Project | undefined = store.getState().project): boolean {
  if (!keepInList(prev)) return false;
  open(withUniqueId(next, prev ? [prev.id] : []));
  return true;
}

/** Start an empty project; the open one is kept in the list. */
export function newProject(): boolean {
  return openAsNewProject(emptyProject());
}

/** Open a project from the list; the open one takes its place in the list. */
export function openStoredProject(id: string): boolean {
  const next = readProject(id);
  if (!next) {
    deleteProject(id);
    store.getState().toast('error', 'That project could not be read, so it was removed from the list.');
    return false;
  }
  const prev = store.getState().project;
  deleteProject(id);
  if (!keepInList(prev)) {
    storeProject(next);
    return false;
  }
  open(next);
  return true;
}

/** Delete the open project and open the most recently edited one in the list (or an empty project). */
export function deleteCurrentProject(): void {
  const recent = listProjects()[0];
  const next = (recent && takeProject(recent.id)) ?? emptyProject();
  open(next);
}

/** Before a link replaces the local project while it isn't the one on screen (view-only mode): keep the autosaved project. */
export function keepLocalProject(): boolean {
  return keepInList(loadAutosave());
}
