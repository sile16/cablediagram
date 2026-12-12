import { beforeEach, describe, expect, it } from 'vitest';
import { emptyProject } from '../model/factory';
import { standardProject } from '../test/helpers';
import { browserLabel, isBlank, listProjects, readProject, storeProject, withUniqueId } from './library';
import { loadAutosave } from './persistence';
import { deleteCurrentProject, newProject, openAsNewProject, openStoredProject } from './projects';
import { store } from './store';

const named = (name: string, updatedAt = new Date().toISOString()) => ({ ...standardProject(), name, updatedAt, id: `prj_${name}` });

beforeEach(() => {
  localStorage.clear();
  store.getState().loadProject(emptyProject());
});

describe('projects in this browser', () => {
  it('keeps the open project in the list when starting a new one, and skips blank ones', () => {
    store.getState().loadProject(named('Alpha'));
    expect(newProject()).toBe(true);
    expect(store.getState().project.devices).toHaveLength(0);
    expect(loadAutosave()!.id).toBe(store.getState().project.id);
    expect(listProjects().map((e) => e.name)).toEqual(['Alpha']);
    expect(listProjects()[0]).toMatchObject({ racks: 1, devices: 7 });
    // The blank project isn't kept when another is opened.
    expect(isBlank(store.getState().project)).toBe(true);
    newProject();
    expect(listProjects()).toHaveLength(1);
  });

  it('swaps the open project with one from the list', () => {
    storeProject(named('Alpha', '2026-01-01T00:00:00Z'));
    store.getState().loadProject(named('Beta'));
    expect(openStoredProject('prj_Alpha')).toBe(true);
    expect(store.getState().project.name).toBe('Alpha');
    expect(listProjects().map((e) => e.name)).toEqual(['Beta']);
    expect(readProject('prj_Alpha')).toBeUndefined();
  });

  it('deleting the open project opens the most recently edited one, else an empty project', () => {
    storeProject(named('Old', '2026-01-01T00:00:00Z'));
    storeProject(named('Recent', '2026-06-01T00:00:00Z'));
    store.getState().loadProject(named('Doomed'));
    deleteCurrentProject();
    expect(store.getState().project.name).toBe('Recent');
    expect(listProjects().map((e) => e.name)).toEqual(['Old']);
    deleteCurrentProject();
    deleteCurrentProject();
    expect(store.getState().project.devices).toHaveLength(0);
    expect(listProjects()).toEqual([]);
    expect(loadAutosave()!.id).toBe(store.getState().project.id);
  });

  it('a file or link with an id already in the list gets a new id, so it never overwrites one', () => {
    storeProject(named('Alpha'));
    const again = named('Alpha copy');
    again.id = 'prj_Alpha';
    expect(withUniqueId(again).id).not.toBe('prj_Alpha');
    store.getState().loadProject(named('Beta'));
    openAsNewProject(again);
    expect(store.getState().project.id).not.toBe('prj_Alpha');
    expect(
      listProjects()
        .map((e) => e.name)
        .sort(),
    ).toEqual(['Alpha', 'Beta']);
  });

  it('names the browser and OS', () => {
    const mac = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
    expect(browserLabel(mac)).toBe('Chrome on macOS');
    expect(browserLabel('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0')).toBe(
      'Edge on Windows',
    );
    expect(browserLabel('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15')).toBe(
      'Safari on macOS',
    );
    expect(browserLabel('Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0')).toBe('Firefox on Linux');
  });
});
