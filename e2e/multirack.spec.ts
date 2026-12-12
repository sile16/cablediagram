import type { Page } from '@playwright/test';
import { buildRack, cableCount, expect, mockPureApi, test } from './fixtures';

test.beforeEach(async ({ page, errors: _errors }) => {
  await page.goto('/');
});

/** Build the standard rack, add Rack 2 and move DATA-SW-B into it: its cables now run between racks. */
async function twoRacks(page: Page) {
  await buildRack(page);
  await page.getByTestId('left-tab-devices').click();
  await page.getByTestId('devices-panel').getByRole('button', { name: 'Rack', exact: true }).click();
  await expect(page.getByTestId('inspector')).toContainText('Rack 2');
  await page.getByRole('option', { name: /DATA-SW-B/ }).click();
  await page.getByLabel('Device rack').selectOption({ label: 'Rack 2' });
  await expect(page.getByTestId('rack-group-Rack 2')).toContainText('DATA-SW-B');
}

test('a second rack: devices move between racks and cables run over the top', async ({ page }) => {
  await twoRacks(page);
  const n = await cableCount(page);
  await page.getByTestId('main-tab-diagram').click();
  await expect(page.locator('[data-testid="diagram"] [data-rack-id]')).toHaveCount(2);
  // Every cable is still drawn, including those between the racks.
  await expect(page.locator('[data-conn-id]')).toHaveCount(n);

  // Without a tray, Issues asks for one.
  await page.getByTestId('main-tab-issues').click();
  await expect(page.getByTestId('issues')).toContainText('no cable tray');

  // The port map names the rack of each end.
  await page.getByTestId('main-tab-portmap').click();
  await expect(page.getByTestId('portmap')).toContainText('Rack 2 U');
});

test('floor plan: draw a tray over the racks, and the 3D model routes through it', async ({ page }) => {
  await twoRacks(page);
  await page.getByTestId('main-tab-floor').click();
  const r1 = (await page.getByTestId('floor-rack-Rack 1').boundingBox())!;
  const r2 = (await page.getByTestId('floor-rack-Rack 2').boundingBox())!;
  await page.getByRole('button', { name: 'Draw tray' }).click();
  const y = r1.y + r1.height / 2;
  await page.mouse.click(r1.x - 30, y);
  await page.mouse.click(r2.x + r2.width + 30, y);
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('floor-tray-Tray 1')).toBeVisible();
  await expect(page.getByTestId('inspector')).toContainText('Tray 1');

  await page.getByTestId('main-tab-issues').click();
  await expect(page.getByTestId('issues')).not.toContainText('cable tray');

  // Rotate Rack 2 and drag it: positions are saved and undoable.
  await page.getByTestId('main-tab-floor').click();
  await page.mouse.click(r2.x + r2.width / 2, r2.y + r2.height * 0.85);
  await expect(page.getByTestId('inspector')).toContainText('Orientation');
  await page.getByRole('button', { name: 'Rotate' }).click();
  await expect(page.getByLabel('Rack orientation')).toHaveValue('90');
  await page.keyboard.press('Control+z');
  await expect(page.getByLabel('Rack orientation')).toHaveValue('0');

  await page.getByTestId('main-tab-3d').click();
  const summary = page.getByTestId('rack3d-summary');
  await expect(summary).toContainText('2 racks · 1 tray');
  await expect(summary).toContainText('Between racks');
});

test('under-floor routing uses only under-floor trays; joined trays show as one run in 3D', async ({ page }) => {
  await twoRacks(page);
  await page.getByRole('button', { name: 'Close inspector' }).click();
  await page.getByRole('radio', { name: 'Under the floor' }).click();
  await page.getByTestId('main-tab-issues').click();
  await expect(page.getByTestId('issues')).toContainText('no under-floor cable tray');

  // A tray drawn now goes under the floor; two of them with a short gap join up.
  await page.getByTestId('main-tab-floor').click();
  const r1 = (await page.getByTestId('floor-rack-Rack 1').boundingBox())!;
  const r2 = (await page.getByTestId('floor-rack-Rack 2').boundingBox())!;
  const y = r1.y + r1.height / 2;
  const mid = (r1.x + r1.width + r2.x) / 2;
  for (const [x0, x1] of [
    [r1.x - 30, mid - 4],
    [mid + 4, r2.x + r2.width + 30],
  ]) {
    await page.getByRole('button', { name: 'Draw tray' }).click();
    await page.mouse.click(x0!, y);
    await page.mouse.click(x1!, y);
    await page.keyboard.press('Enter');
  }
  await expect(page.getByTestId('floor-tray-Tray 1')).toHaveAttribute('data-level', 'underfloor');
  await expect(page.getByTestId('floor-tray-Tray 2')).toHaveAttribute('data-level', 'underfloor');
  await expect(page.getByTestId('inspector')).toContainText('Depth below floor (mm)');
  await page.getByTestId('main-tab-issues').click();
  await expect(page.getByTestId('issues')).not.toContainText('cable tray');

  // Back to overhead: the under-floor trays are not used.
  await page.getByTestId('main-tab-floor').click();
  await page.getByRole('button', { name: 'Close inspector' }).click();
  await page.getByRole('radio', { name: 'Overhead trays' }).click();
  await expect(page.getByTestId('floor-tray-Tray 1')).toContainText('(not used)');
  await page.getByRole('radio', { name: 'Under the floor' }).click();
  await page.getByTestId('main-tab-3d').click();
  await expect(page.getByTestId('rack3d-summary')).toContainText('2 racks · 2 trays');
  await page.waitForTimeout(1500);
  await page.screenshot({ path: test.info().outputPath('underfloor-3d.png') });
});

test('a multi-rack project survives a share link', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await twoRacks(page);
  const n = await cableCount(page);
  await page.getByTestId('share').click();
  await page.getByTestId('share-copy').click();
  const url = await page.getByTestId('share-link').inputValue();
  const other = await context.newPage();
  await mockPureApi(other);
  await other.goto(url);
  await expect(other.locator('[data-conn-id]')).toHaveCount(n);
  await expect(other.locator('[data-testid="diagram"] [data-rack-id]')).toHaveCount(2);
});

test('floor plan: double-click edits tray corners, and Backspace while drawing never deletes the selection', async ({ page }) => {
  await twoRacks(page);
  await page.getByTestId('main-tab-floor').click();
  const r1 = (await page.getByTestId('floor-rack-Rack 1').boundingBox())!;
  const r2 = (await page.getByTestId('floor-rack-Rack 2').boundingBox())!;
  const y = r1.y + r1.height / 2;
  await page.getByRole('button', { name: 'Draw tray' }).click();
  await page.mouse.click(r1.x - 60, y);
  await page.mouse.click(r2.x + r2.width + 60, y);
  await page.keyboard.press('Enter');
  const vertices = page.locator('[data-vertex]');
  await expect(vertices).toHaveCount(2);

  // Double-click the tray line (left of the racks) to add a corner, then double-click the corner to remove it.
  const line = (await page.getByTestId('floor-tray-hit-Tray 1').boundingBox())!;
  await page.mouse.dblclick(line.x + 25, line.y + line.height / 2);
  await expect(vertices).toHaveCount(3);
  const v = (await vertices.nth(1).boundingBox())!;
  await page.mouse.dblclick(v.x + v.width / 2, v.y + v.height / 2);
  await expect(vertices).toHaveCount(2);

  // Tray 1 is selected; drawing a new tray and pressing Backspace past its points must not delete Tray 1.
  await page.getByRole('button', { name: 'Draw tray' }).click();
  await page.mouse.click(r1.x - 60, y + 80);
  await page.mouse.click(r1.x + 40, y + 80);
  for (let i = 0; i < 4; i++) await page.keyboard.press('Backspace');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('floor-tray-Tray 1')).toBeVisible();
});
