import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { buildRack, cableCount, expect, test } from './fixtures';

const layerCount = async (page: Page, label: string) => {
  await page.getByTestId('left-tab-layers').click();
  const n = Number(await page.locator('.layer-row', { hasText: label }).locator('.badge').innerText());
  return n;
};

test.beforeEach(async ({ page, errors: _errors }) => {
  await page.goto('/');
});

test('empty state offers the quick build', async ({ page }) => {
  await expect(page.getByTestId('quick-build')).toBeVisible();
  await expect(page.getByTestId('build-rack')).toBeEnabled();
});

test('quick build cables a FlashArray FC rack with no issues', async ({ page }) => {
  await buildRack(page);
  const n = await cableCount(page);
  expect(n).toBeGreaterThan(10);

  expect(await layerCount(page, 'Management')).toBe(4); // 2 controllers + mgmt0 of 2 FC switches (Ethernet switch mgmt is opt-in)
  expect(await layerCount(page, 'Fibre Channel')).toBeGreaterThan(0);

  await page.getByTestId('main-tab-portmap').click();
  await expect(page.getByTestId('portmap').locator('tbody tr')).toHaveCount(n);

  await page.getByTestId('main-tab-issues').click();
  await expect(page.getByTestId('issues')).not.toContainText('Error');
});

test('two management cables per controller doubles the controller mgmt links', async ({ page }) => {
  await page.getByTestId('quick-build').getByRole('radiogroup', { name: 'Management cables per controller' }).getByRole('radio', { name: '2' }).click();
  await buildRack(page);
  expect(await layerCount(page, 'Management')).toBe(6); // 4 controller + 2 FC switch mgmt0
});

test('patch panel replaces FC switches', async ({ page }) => {
  await page.getByRole('radiogroup', { name: 'SAN connection' }).getByRole('radio', { name: 'Patch panel' }).click();
  await buildRack(page);
  await page.getByTestId('main-tab-portmap').click();
  await expect(page.getByTestId('portmap')).toContainText('FC-PP');
});

test('Ethernet array onto QSFP-only switches uses breakouts', async ({ page }) => {
  await page.getByRole('radiogroup', { name: 'Host protocol' }).getByRole('radio', { name: 'Ethernet' }).click();
  await page.getByLabel('Data switch model').selectOption('eth-32x100g');
  await buildRack(page);
  await page.getByTestId('main-tab-portmap').click();
  await expect(page.getByTestId('portmap').locator('tbody')).toContainText('lane 4');
  await page.getByTestId('main-tab-issues').click();
  await expect(page.getByTestId('issues')).not.toContainText('Error');
});

test('FlashBlade with external fabric modules', async ({ page }) => {
  await page.getByRole('radiogroup', { name: 'Storage source' }).getByRole('radio', { name: 'FlashBlade' }).click();
  await page.getByText('External fabric modules').click();
  await buildRack(page);
  expect(await layerCount(page, 'Uplink / Interconnect')).toBeGreaterThan(0);
});

test('hovering a cable dims the others', async ({ page }) => {
  await buildRack(page);
  const first = page.locator('[data-conn-id]').first();
  const id = await first.getAttribute('data-conn-id');
  await first.locator('path').last().hover({ force: true });
  await expect(page.locator(`[data-conn-id]:not([data-conn-id="${id}"])`).first()).toHaveAttribute('opacity', '0.16');
});

test('hiding a cable type removes it from the diagram', async ({ page }) => {
  await buildRack(page);
  const before = await cableCount(page);
  const mgmt = await layerCount(page, 'Management');
  await page.locator('.layer-row', { hasText: 'Management' }).click();
  await expect(page.locator('[data-conn-id]')).toHaveCount(before - mgmt);
  await page.locator('.layer-row', { hasText: 'Management' }).click();
  await expect(page.locator('[data-conn-id]')).toHaveCount(before);
});

test('moving a port in the inspector persists and undoes', async ({ page }) => {
  await buildRack(page);
  await page.getByTestId('main-tab-portmap').click();
  const row = page.getByTestId('portmap').locator('tbody tr', { hasText: 'Fibre Channel' }).filter({ hasText: 'FC-SW-A' }).first();
  await row.click();
  const port = page.getByLabel('End B port');
  const original = await port.inputValue();
  const options = await port.locator('option:not([disabled])').evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value));
  const target = options.find((v) => v && v !== original && v.endsWith('/40'))!;
  expect(target).toBeTruthy();
  await port.selectOption(target);
  await expect(page.getByTestId('portmap')).toContainText('fc1/40');

  // Auto re-run keeps the user's edit.
  await page.getByTestId('main-tab-diagram').click();
  await page.keyboard.press('Escape');
  await page.getByTestId('rerun-auto').click();
  await page.getByTestId('main-tab-portmap').click();
  await expect(page.getByTestId('portmap')).toContainText('fc1/40');

  await page.getByRole('button', { name: 'Undo' }).click();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByTestId('portmap')).not.toContainText('fc1/40');
});

test('device names flow into the port map CSV', async ({ page }) => {
  await buildRack(page);
  await page.getByTestId('left-tab-devices').click();
  await page.getByRole('option', { name: /MGMT-SW-A/ }).click();
  const name = page.getByLabel('Name (used in port maps)');
  await name.fill('OOB-LEAF-01');
  await name.press('Enter');
  await page.getByTestId('menu-export').click();
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('menuitem', { name: 'Port map (CSV)' }).click()]);
  const csv = await readFile((await download.path())!, 'utf8');
  expect(csv).toContain('OOB-LEAF-01');
  expect(csv.split('\n')[0]).toContain('Cable ID');
});

test('exports SVG and PNG images', async ({ page }) => {
  await buildRack(page);
  for (const kind of ['SVG', 'PNG']) {
    await page.getByTestId('menu-export').click();
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('menuitem', { name: new RegExp(`Diagram as ${kind}`) }).click()]);
    expect(download.suggestedFilename()).toMatch(new RegExp(`\\.${kind.toLowerCase()}$`));
  }
});

test('front view shows the rack front', async ({ page }) => {
  await buildRack(page);
  await page.getByTestId('face-front').click();
  await expect(page.getByTestId('diagram')).toContainText('FRONT VIEW');
  await page.keyboard.press('r');
  await expect(page.getByTestId('diagram')).toContainText('REAR VIEW');
});

test('autosave restores the rack after reload', async ({ page }) => {
  await buildRack(page);
  const n = await cableCount(page);
  await page.waitForTimeout(1200); // autosave is debounced
  await page.reload();
  await expect(page.locator('[data-conn-id]')).toHaveCount(n);
});

test('share link opens a copy of the rack', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await buildRack(page);
  const n = await cableCount(page);
  await page.getByTestId('share').click();
  const url = await page.evaluate(() => navigator.clipboard.readText());
  expect(url).toContain('#p=');

  const other = await context.newPage();
  const { mockPureApi } = await import('./fixtures');
  await mockPureApi(other);
  await other.goto(url);
  await expect(other.locator('[data-conn-id]')).toHaveCount(n);
});

test('empty-state button builds with the current settings', async ({ page }) => {
  await page.getByTestId('empty-build').click();
  await expect(page.locator('.busy')).toHaveCount(0, { timeout: 30_000 });
  await expect(page.locator('[data-conn-id]').first()).toBeVisible();
});

test('connect tool refuses incompatible ports', async ({ page }) => {
  await buildRack(page);
  const before = await cableCount(page);
  await page.getByTestId('tool-connect').click();
  const click = async (suffix: string) => {
    const box = await page.locator(`[data-port-key$="${suffix}"]`).first().boundingBox();
    await page.mouse.click(box!.x + box!.width / 2, box!.y + box!.height / 2);
  };
  await click('::Gi1/0/20');
  await click('::fc1/20');
  await expect(page.locator('.toast.error')).toContainText("Can't connect these ports");
  expect(await cableCount(page)).toBe(before);
  // A compatible pair still connects.
  await click('::Gi1/0/21');
  await expect(page.locator('[data-conn-id]')).toHaveCount(before + 1);
});
