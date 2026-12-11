import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { buildRack, cableCount, expect, failPureApi, getShareLink, mockPureApi, test, watchErrors } from './fixtures';

const AUTOSAVE_KEY = 'cablediagram:project:v1';
const BACKUP_KEY = 'cablediagram:project:backup:v1';

const storageItem = (page: Page, key: string) => page.evaluate((k) => localStorage.getItem(k), key);

const nameInput = (page: Page) => page.getByRole('banner').getByLabel('Project name');

async function renameProject(page: Page, name: string) {
  const input = nameInput(page);
  await input.fill(name);
  await input.press('Enter');
}

/** Wait until the debounced autosave holds a project with this name. */
async function waitForAutosave(page: Page, name: string) {
  await expect.poll(async () => JSON.parse((await storageItem(page, AUTOSAVE_KEY)) ?? '{}').name).toBe(name);
}

const deviceList = (page: Page) => page.getByRole('listbox', { name: 'Devices' }).innerText();

test.beforeEach(async ({ page, errors: _errors }) => {
  await page.goto('/');
});

test('view-only link is read only and leaves the viewer’s own project alone', async ({ page, context }) => {
  await buildRack(page);
  const n = await cableCount(page);
  await renameProject(page, 'My rack');
  await waitForAutosave(page, 'My rack');
  const url = await getShareLink(page, 'View only');
  const before = await storageItem(page, AUTOSAVE_KEY);

  const viewer = await context.newPage();
  const errors = watchErrors(viewer);
  await mockPureApi(viewer);
  await viewer.goto(url);

  await expect(viewer.getByTestId('view-banner')).toContainText('Viewing a shared rack — read only');
  await expect(viewer.locator('[data-conn-id]')).toHaveCount(n);
  await expect(viewer.getByTestId('project-name')).toHaveText('My rack');

  // Editing controls are gone.
  await expect(viewer.getByTestId('left-tab-build')).toHaveCount(0);
  await expect(viewer.getByTestId('quick-build')).toHaveCount(0);
  await expect(viewer.getByRole('button', { name: 'Undo' })).toHaveCount(0);
  await expect(viewer.getByTestId('tool-connect')).toHaveCount(0);
  await expect(nameInput(viewer)).toHaveCount(0);
  await expect(viewer.getByRole('button', { name: /Pure system/ })).toHaveCount(0);
  await expect(viewer.locator('.readonly-fieldset')).toHaveAttribute('disabled', '');

  // Selecting a cable highlights it but offers no endpoint handles; Delete does nothing.
  await viewer.locator('[data-conn-id] path').last().click({ force: true });
  await expect(viewer.locator('[data-handle]')).toHaveCount(0);
  await viewer.keyboard.press('Delete');
  await viewer.keyboard.press('c');
  await expect(viewer.locator('[data-conn-id]')).toHaveCount(n);

  // Devices can't be dragged to other rack units.
  const devicesBefore = await deviceList(viewer);
  const box = (await viewer.locator('[data-device-id]').first().boundingBox())!;
  await viewer.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await viewer.mouse.down();
  await viewer.mouse.move(box.x + box.width / 2, box.y + box.height / 2 + 250, { steps: 8 });
  await viewer.mouse.up();
  expect(await deviceList(viewer)).toBe(devicesBefore);

  // Viewing controls still work.
  await viewer.getByTestId('face-front').click();
  await expect(viewer.getByTestId('diagram')).toContainText('FRONT VIEW');
  await viewer.getByTestId('left-tab-layers').click();
  await viewer.locator('.layer-row', { hasText: 'Management' }).click();
  await expect(viewer.locator('[data-conn-id]')).not.toHaveCount(n);

  await viewer.getByTestId('main-tab-portmap').click();
  await viewer.getByTestId('menu-export').click();
  const [download] = await Promise.all([viewer.waitForEvent('download'), viewer.getByRole('menuitem', { name: 'Port map (CSV)' }).click()]);
  expect(await readFile((await download.path())!, 'utf8')).toContain('Cable ID');

  // Nothing was written to the shared localStorage, even after the debounce.
  await viewer.waitForTimeout(1000);
  expect(await storageItem(viewer, AUTOSAVE_KEY)).toBe(before);
  expect(await storageItem(viewer, BACKUP_KEY)).toBeNull();
  // A reload shows the same read-only rack.
  expect(viewer.url()).toContain('#view&s=');
  await viewer.reload();
  await expect(viewer.getByTestId('view-banner')).toBeVisible();
  await expect(viewer.locator('[data-conn-id]')).toHaveCount(n);
  expect(errors).toEqual([]);
});

test('make an editable copy switches to editing and keeps a backup', async ({ page, context }) => {
  await buildRack(page);
  await renameProject(page, 'Shared rack');
  const url = await getShareLink(page, 'View only');
  await renameProject(page, 'My rack');
  await waitForAutosave(page, 'My rack');

  const viewer = await context.newPage();
  const errors = watchErrors(viewer);
  await mockPureApi(viewer);
  await viewer.goto(url);
  await expect(viewer.getByTestId('view-banner')).toBeVisible();
  await viewer.getByTestId('make-editable-copy').click();

  await expect(viewer.getByTestId('view-banner')).toHaveCount(0);
  await expect(viewer.getByTestId('left-tab-build')).toBeVisible();
  await expect(viewer.getByTestId('tool-connect')).toBeVisible();
  await expect(nameInput(viewer)).toHaveValue('Shared rack');
  expect(new URL(viewer.url()).hash).toBe('');
  expect(JSON.parse((await storageItem(viewer, AUTOSAVE_KEY))!).name).toBe('Shared rack');
  expect(JSON.parse((await storageItem(viewer, BACKUP_KEY))!).name).toBe('My rack');

  // The copy is editable and autosaves.
  await renameProject(viewer, 'Edited copy');
  await waitForAutosave(viewer, 'Edited copy');

  // The previous local project can be restored.
  await viewer.getByTestId('menu-file').click();
  await viewer.getByRole('menuitem', { name: 'Restore previous local project' }).click();
  await expect(nameInput(viewer)).toHaveValue('My rack');
  expect(errors).toEqual([]);
});

test('full-state link renders every cable while purerackdiagram is down', async ({ page, browser }) => {
  await buildRack(page);
  const n = await cableCount(page);
  const url = await getShareLink(page, 'Edit a copy');

  // A fresh browser profile: no image cache, no autosave.
  const ctx = await browser.newContext();
  try {
    const other = await ctx.newPage();
    const errors = watchErrors(other);
    await failPureApi(other);
    await other.goto(url);
    await expect(other.locator('[data-conn-id]')).toHaveCount(n);
    await expect(other.getByTestId('view-banner')).toHaveCount(0);
    // Ports come from the link, not the API: no "could not be loaded" error.
    await expect(other.locator('.toast.error')).toHaveCount(0);
    await other.getByTestId('main-tab-portmap').click();
    await expect(other.getByTestId('portmap').locator('tbody tr')).toHaveCount(n);
    await other.getByTestId('main-tab-issues').click();
    await expect(other.getByTestId('issues')).not.toContainText('Error');
    expect(errors).toEqual([]);
  } finally {
    await ctx.close();
  }
});

// Made by the app before full-state links; customer links like this must keep opening.
const LEGACY_LINK =
  'N4IgbgpgTgzglgewHYgFwEYA0I4BM0gAOUAVgPoA2EA5gIYDGAniNkrQLYQEAyNDjAAigMA1ixBIEAFwgwC44fTGpQbTgQBKogenEALCHGp6pGgK5oALACYAvtlwQwcerLQBtUHgKOwZWuJqXKggALIA4qEAKgC0AMoA6jEAggoIVATs1OxS4iJwSPgh9LRStBQI1OLsCI4UmdlSMZYAHAAe6NTNHQAMVdhQFqg22AZGJuZoWCAA7nhSemjWAGzWAKzYhAhQUjAAYgzBIFAQtFDiWztyqO4AupvbUty0AEYQFNfAtvZeRSC+ZBegQ4Rwi0XiSQAQmkMiEsjk8gU-iUyhV+iAanUGjlmu1Ot10H0FENLNMxsZTENpnNcAslqsNkRHvtDgQTmcLsyPPcmTtnm8PmgvrYefRkEgIPQpIgkNdPDhkWRdNgAip-k4XBAAJJ-AEBB47HUEcJwdAAeh6ZuVIAQhGl9DQSDMFAo9hAQLVvk1RpCAKBBqkPpAJvNluttvtjudruwJResJAKOW4hRNG2zDhjXEtDMUgQaAAZuUYBBsBRXu8CAANXQi7DOCAzIUgIuuNmnc4DBC5gpVEKPPSVZDlFOvKgAYT0tCQEsFqCLH1LifS5cIJYAouw7RmpIMl3o8I4kOPSmmoHA3DceTBBzMAAqPfnva4LkvYG8IGYn+MQJ9z19LicYBLG6OZ5gA8naMqfBijR3tA47ILuK7QFM2AFvQD5XPBUCIUgyEuqhqA9NgEALFhuw4XhBFUOcxHYAU9AUGYjgaBAhAUC4pQymgu5mEujHMY4cQGBQBa8Xu75zFI9B6KEWaoHxS64KUtBxNJsnyQi87FspqmhBAuBwKqIAwFAMQRi4cjoXAbx0Ta7CWCmtqEERialMmbpmIQKkyLgyS5CE1g9CsMQ9OgYXWFEPQAMzEZYxFrAAdD0qUAFogLYQA';

test('legacy #p= links still open', async ({ context }) => {
  const other = await context.newPage();
  const errors = watchErrors(other);
  await mockPureApi(other);
  await other.goto(`/#p=${LEGACY_LINK}`);
  await expect(other.locator('[data-conn-id]')).toHaveCount(1);
  await expect(nameInput(other)).toHaveValue('Legacy rack');
  expect(new URL(other.url()).hash).toBe('');
  expect(errors).toEqual([]);
});
