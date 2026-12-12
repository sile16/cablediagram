import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { autoCable } from '../cabling/autocable';
import { standardProject } from '../test/helpers';
import { listProjects } from './library';
import { loadAutosave, saveAutosave } from './persistence';
import { makeEditableCopy, openInitialProject, startAutosave } from './session';
import { shareHash } from './share';
import { store } from './store';

// Images come from purerackdiagram; unit tests never touch the network.
vi.mock('../pure/client', () => ({
  loadPureImages: vi.fn(async () => ({})),
  fetchPureDevice: vi.fn(async () => {
    throw new Error('offline');
  }),
}));

const AUTOSAVE_KEY = 'cablediagram:project:v2';

function sharedRack() {
  const p = standardProject();
  p.name = 'Shared rack';
  p.connections = autoCable(p, p.autoOptions).connections;
  return p;
}

function localRack() {
  const p = standardProject();
  p.name = 'My own rack';
  return p;
}

const initial = store.getState();
let stopAutosave: (() => void) | undefined;

beforeEach(() => {
  localStorage.clear();
  store.setState(initial, true);
  history.replaceState(null, '', '/');
});

afterEach(() => {
  stopAutosave?.();
  stopAutosave = undefined;
  vi.useRealTimers();
});

describe('opening share links', () => {
  it('view-only links leave the autosave untouched, even after view changes', async () => {
    saveAutosave(localRack());
    const before = localStorage.getItem(AUTOSAVE_KEY);
    history.replaceState(null, '', `/${await shareHash(sharedRack(), 'view')}`);

    await openInitialProject();
    stopAutosave = startAutosave();
    const s = store.getState();
    expect(s.readOnly).toBe(true);
    expect(s.project.name).toBe('Shared rack');
    expect(location.hash).toMatch(/^#view&s=/);

    vi.useFakeTimers();
    s.setView({ face: 'front', hiddenCategories: ['mgmt'] });
    vi.advanceTimersByTime(2000);
    window.dispatchEvent(new Event('beforeunload'));
    expect(localStorage.getItem(AUTOSAVE_KEY)).toBe(before);
    expect(listProjects()).toEqual([]);
  });

  it('refuses edits in view-only mode', async () => {
    history.replaceState(null, '', `/${await shareHash(sharedRack(), 'view')}`);
    await openInitialProject();
    const s = store.getState();
    const project = s.project;
    s.commit((p) => void (p.name = 'changed'));
    s.runAutoCable();
    s.replaceProject(localRack());
    s.setTool('connect');
    expect(store.getState().project).toBe(project);
    expect(store.getState().tool).toBe('select');
  });

  it('making an editable copy keeps the local project in the list and saves the copy', async () => {
    saveAutosave(localRack());
    history.replaceState(null, '', `/${await shareHash(sharedRack(), 'view')}`);
    await openInitialProject();
    stopAutosave = startAutosave();

    makeEditableCopy();
    expect(store.getState().readOnly).toBe(false);
    expect(location.hash).toBe('');
    expect(listProjects().map((e) => e.name)).toEqual(['My own rack']);
    expect(loadAutosave()!.name).toBe('Shared rack');

    vi.useFakeTimers();
    store.getState().commit((p) => void (p.name = 'Edited copy'));
    vi.advanceTimersByTime(1000);
    expect(loadAutosave()!.name).toBe('Edited copy');
  });

  it('edit links open in place of the local project, keep it in the list and clear the hash', async () => {
    saveAutosave(localRack());
    const shared = sharedRack();
    history.replaceState(null, '', `/${await shareHash(shared, 'edit')}`);
    await openInitialProject();
    const s = store.getState();
    expect(s.readOnly).toBe(false);
    expect(s.project.connections).toHaveLength(shared.connections.length);
    expect(location.hash).toBe('');
    expect(listProjects().map((e) => e.name)).toEqual(['My own rack']);
    expect(loadAutosave()!.name).toBe('Shared rack');
  });

  it('removes storage from older versions and keeps the current project, list and Quick build settings', async () => {
    saveAutosave(localRack());
    localStorage.setItem('cablediagram:project:backup:v2', '{}');
    localStorage.setItem('cablediagram:project:v1', '{}');
    localStorage.setItem('cablediagram:quickbuild:v2', '{}');
    localStorage.setItem('cablediagram:library:v2:index', '[]');
    localStorage.setItem('other-app', 'x');
    await openInitialProject();
    expect(Object.keys(localStorage).sort()).toEqual(['cablediagram:library:v2:index', 'cablediagram:project:v2', 'cablediagram:quickbuild:v2', 'other-app']);
    expect(store.getState().project.name).toBe('My own rack');
  });

  it('a damaged link falls back to the local project in edit mode', async () => {
    saveAutosave(localRack());
    history.replaceState(null, '', '/#view&s=3z.damaged');
    await openInitialProject();
    const s = store.getState();
    expect(s.readOnly).toBe(false);
    expect(s.project.name).toBe('My own rack');
    expect(s.toasts.some((t) => t.kind === 'error')).toBe(true);
  });
});
