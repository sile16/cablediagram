import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { buildRack, cableCount, expect, FA_ETH, FA_FC, FB_XFM, prdLink, setStorage, test } from './fixtures';

const layerCount = async (page: Page, label: string) => {
  await page.getByTestId('left-tab-layers').click();
  const n = Number(await page.locator('.layer-row', { hasText: label }).locator('.badge').innerText());
  return n;
};

test.beforeEach(async ({ page, errors: _errors }) => {
  await page.goto('/');
});

test('empty state points to purerackdiagram and to pasting a link', async ({ page }) => {
  await expect(page.getByTestId('quick-build')).toBeVisible();
  await expect(page.getByTestId('empty-prd')).toHaveAttribute('href', /purerackdiagram\/ui/);
  await page.getByTestId('empty-build').click();
  await expect(page.locator('#qb-url')).toBeFocused();
  // Building without a link says what to do.
  await page.getByTestId('build-rack').click();
  await expect(page.getByTestId('quick-build')).toContainText('Paste a purerackdiagram link first');
});

test('a new project can start with just the top-of-rack network, no storage', async ({ page }) => {
  await page.getByTestId('empty-network-only').click();
  const qb = page.getByTestId('quick-build');
  await expect(qb.getByTestId('qb-no-storage')).toBeVisible();
  await expect(page.locator('#qb-url')).toHaveCount(0);
  await expect(qb.getByRole('button', { name: 'Build network rack' })).toBeVisible();
  await page.getByTestId('build-rack').click();
  await expect(page.locator('.busy')).toHaveCount(0);
  const report = await page.evaluate(() => window.cableDiagram!.report());
  expect(report.devices.map((d) => d.role).sort()).toEqual(['data', 'data', 'mgmt', 'mgmt']);
  expect(report.summary.cables).toBeGreaterThan(0);
  expect(report.summary.errors).toBe(0);
  await expect(page.locator('[data-conn-id]').first()).toBeVisible();

  // Switching back to purerackdiagram asks for the link again.
  await page.getByRole('radio', { name: 'purerackdiagram' }).click();
  await expect(page.locator('#qb-url')).toBeVisible();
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
  await setStorage(page, FA_ETH);
  await page.getByLabel('Data switch model', { exact: true }).selectOption('32-port QSFP');
  await expect(page.getByLabel('Data switch model option')).toHaveValue('eth-32x100g');
  await expect(page.getByText('e.g. Arista 7050CX3-32S')).toBeVisible();
  await buildRack(page);
  await page.getByTestId('main-tab-portmap').click();
  await expect(page.getByTestId('portmap').locator('tbody')).toContainText('lane 4');
  await page.getByTestId('main-tab-issues').click();
  await expect(page.getByTestId('issues')).not.toContainText('Error');
});

test('FlashBlade with external fabric modules', async ({ page }) => {
  await setStorage(page, FB_XFM);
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

test('the zoom buttons zoom and fit the rack diagram and the floor plan, and say what they do', async ({ page }) => {
  await buildRack(page);
  const scale = async (g: ReturnType<Page['locator']>) => Number(/scale\(([\d.]+)\)/.exec((await g.getAttribute('transform')) ?? '')![1]);
  for (const [tab, viewport] of [
    [null, page.locator('[data-viewport]')],
    ['main-tab-floor', page.getByTestId('floorplan').locator('svg > g').first()],
  ] as const) {
    if (tab) await page.getByTestId(tab).click();
    const fitted = await scale(viewport);
    const zoomIn = page.getByRole('button', { name: 'Zoom in' });
    await expect(zoomIn).toHaveAttribute('data-tip', 'Zoom in (+)');
    await zoomIn.click();
    await expect.poll(() => scale(viewport)).toBeCloseTo(fitted * 1.25, 3);
    await page.getByRole('button', { name: 'Zoom out' }).click();
    await page.getByRole('button', { name: 'Zoom out' }).click();
    await expect.poll(() => scale(viewport)).toBeCloseTo(fitted * 0.8, 3);
    await page.getByRole('button', { name: 'Fit to screen' }).click();
    await expect.poll(() => scale(viewport)).toBeCloseTo(fitted, 3);
  }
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

test('the inspector offers only compatible cables, and an optic change fixes the rest of the link', async ({ page }) => {
  await buildRack(page);
  await page.getByTestId('main-tab-portmap').click();
  await page.getByTestId('portmap').locator('tbody tr').filter({ hasText: 'DATA-SW-A' }).filter({ hasText: 'LC-LC duplex OM4' }).first().click();
  const cable = page.getByLabel('Cable', { exact: true });
  await expect(cable).toHaveValue('lc-om4');
  const cables = await cable.locator('option').allInnerTexts();
  // Between 10/25G SFP ports: no 1G-only Cat6, no 50G DAC, no SAS.
  expect(cables.some((t) => /^Cat6 |SAS|50G/.test(t))).toBe(false);
  expect(cables).toContain('25G SFP28 DAC');
  expect(cables.some((t) => /does not fit/.test(t))).toBe(false);

  // An LR optic needs single-mode fiber: the cable and the far end follow.
  const optic = page.getByLabel('End A optic');
  const lr = await optic
    .locator('optgroup[label="Changes the cable"] option')
    .evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value).find((v) => v.includes('-lr')));
  expect(lr).toBeTruthy();
  await optic.selectOption(lr!);
  await expect(page.locator('.toast.info')).toContainText('Cable changed to LC-LC duplex OS2');
  await expect(cable).toHaveValue('lc-os2');
  await expect(page.getByLabel('End B optic')).toHaveValue(/-lr/);
  await expect(page.getByTestId('inspector').locator('.note.error')).toHaveCount(0);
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

test('horizontal cable managers: one under each switch from Quick build, and one added above the array', async ({ page }) => {
  await setStorage(page, FA_FC);
  await page.getByText('Horizontal cable manager below each switch and patch panel').click();
  await buildRack(page);
  await page.getByTestId('left-tab-devices').click();
  await expect(page.getByRole('option', { name: /HCM-MGMT-SW-A/ })).toBeVisible();
  await expect(page.getByRole('option', { name: /HCM-FC-SW-B/ })).toBeVisible();
  // The array sits under a 1U gap, so a manager fits above it.
  await page
    .getByRole('option', { name: /FA-X70R4|ARRAY|X70/i })
    .first()
    .click();
  await page.getByRole('button', { name: 'Add above' }).click();
  await expect(page.getByRole('option', { name: /HCM-.*X70/i })).toBeVisible();
  // There's no room left above it now.
  await page.getByRole('option', { name: /X70/i }).filter({ hasNotText: 'HCM' }).first().click();
  await page.getByRole('button', { name: 'Add above' }).click();
  await expect(page.getByText(/is not free/)).toBeVisible();
  await page.getByTestId('main-tab-issues').click();
  await expect(page.getByTestId('issues')).not.toContainText('Error');
});

test('floor plan shows the rack posts and rails, and the vertical manager space in a wide rack', async ({ page }) => {
  await buildRack(page);
  await page.getByTestId('main-tab-floor').click();
  const posts = page.getByTestId('floor-posts-Rack 1');
  await expect(posts.locator('polygon', { has: page.locator('title', { hasText: 'Rack post' }) })).toHaveCount(4);
  await expect(posts.locator('polygon', { has: page.locator('title', { hasText: /rail/ }) })).toHaveCount(2);
  await expect(posts.locator('polygon', { has: page.locator('title', { hasText: 'Vertical cable manager space' }) })).toHaveCount(0);
  await page.getByTestId('floor-rack-Rack 1').click();
  await page.getByLabel('Rack size').selectOption('g:800x1200');
  await expect(posts.locator('polygon', { has: page.locator('title', { hasText: 'Vertical cable manager space' }) })).toHaveCount(2);
});

test('servers: add one, it slides out with a service loop; cables between racks can run under the floor', async ({ page }) => {
  await buildRack(page);
  await page.getByTestId('left-tab-devices').click();
  await page.getByRole('button', { name: 'Switch / server' }).click();
  await page.getByRole('radio', { name: 'Server' }).click();
  await page.getByRole('button', { name: 'Add to rack' }).click();
  await expect(page.getByText(/service loop so it can slide out/)).toBeVisible();
  await expect(page.getByRole('checkbox', { name: /Slides out while cabled/ })).toBeChecked();
  await page.screenshot({ path: test.info().outputPath('server.png') });
  // Project setting.
  await page.getByRole('button', { name: 'Close inspector' }).click();
  await page.getByRole('radio', { name: 'Under the floor' }).click();
  await expect(page.getByText('Down the rack and across under the raised floor.')).toBeVisible();
});

test('projects: new, list, open, download, upload and delete', async ({ page }) => {
  await buildRack(page);
  const name = page.getByRole('banner').getByLabel('Project name');
  await name.fill('Rack A');
  await name.press('Enter');
  const file = page.getByTestId('menu-file');

  // New project keeps Rack A in the list.
  await file.click();
  await page.getByRole('menuitem', { name: 'New project' }).click();
  await expect(page.getByText('"Rack A" is in File → Projects.')).toBeVisible();
  await expect(page.getByTestId('quick-build')).toBeVisible();
  await buildRack(page);
  await name.fill('Rack B');
  await name.press('Enter');

  await file.click();
  await page.getByRole('menuitem', { name: 'Projects…' }).click();
  const dialog = page.getByTestId('projects-dialog');
  await expect(dialog.getByTestId('storage-note')).toContainText('Saved in this browser: Chrome on');
  await expect(dialog.getByTestId('project-row-current')).toContainText('Rack B');
  const rowA = dialog.getByTestId('project-row').filter({ hasText: 'Rack A' });
  await expect(rowA).toContainText('1 rack · 7 devices');

  // Download Rack A, then upload it back as a second copy.
  const [download] = await Promise.all([page.waitForEvent('download'), rowA.getByRole('button', { name: 'Download Rack A' }).click()]);
  const path = (await download.path())!;
  expect(download.suggestedFilename()).toMatch(/Rack.A/);
  await dialog.getByTestId('projects-upload').setInputFiles({ name: 'Rack A.json', mimeType: 'application/json', buffer: await readFile(path) });
  await expect(dialog.getByTestId('project-row').filter({ hasText: 'Rack A' })).toHaveCount(2);

  // Open one copy of Rack A: Rack B moves into the list.
  await rowA.first().getByRole('button', { name: 'Open' }).click();
  await expect(name).toHaveValue('Rack A');
  await file.click();
  await page.getByRole('menuitem', { name: 'Projects…' }).click();
  await expect(dialog.getByTestId('project-row').filter({ hasText: 'Rack B' })).toHaveCount(1);
  await page.getByRole('button', { name: 'Close', exact: true }).click();

  // Delete the open project: the most recently edited one opens.
  await file.click();
  await page.getByRole('menuitem', { name: 'Delete project…' }).click();
  await page.getByTestId('confirm-delete-project').click();
  await expect(page.getByText(/Deleted "Rack A"\. Opened "/)).toBeVisible();
  await expect(name).not.toHaveValue('');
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
  await expect(page.getByTestId('share-size')).toContainText('KB');
  await page.getByTestId('share-copy').click();
  await expect(page.getByTestId('share-copy')).toHaveText('Copied');
  const url = await page.evaluate(() => navigator.clipboard.readText());
  expect(url).toContain('#s=3z.');
  expect(url).toBe(await page.getByTestId('share-link').inputValue());

  const other = await context.newPage();
  const { mockPureApi } = await import('./fixtures');
  await mockPureApi(other);
  await other.goto(url);
  await expect(other.locator('[data-conn-id]')).toHaveCount(n);
});

test('empty-state button rebuilds from the last link', async ({ page }) => {
  await page.evaluate((url) => localStorage.setItem('cablediagram:quickbuild:v2', JSON.stringify({ url })), prdLink(FA_FC));
  await page.reload();
  await expect(page.getByTestId('empty-build')).toHaveText('Build with the last link');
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

test('switch families offer speed / cage options, and patch panels come in sizes', async ({ page }) => {
  await setStorage(page, FB_XFM);
  await page.getByLabel('Data switch model', { exact: true }).selectOption('32-port QSFP');
  await page.getByLabel('Data switch model option').selectOption('eth-32x800g-osfp');
  await expect(page.getByText('e.g. Arista 7060X6-32PE')).toBeVisible();
  await buildRack(page);
  await page.getByTestId('main-tab-portmap').click();
  await expect(page.getByTestId('portmap').locator('tbody')).toContainText('lane 8');
  await page.getByTestId('main-tab-issues').click();
  await expect(page.getByTestId('issues')).not.toContainText('Error');
});

test('3D model shows the rack with estimated cable lengths, and lengths flow into the BOM and inspector', async ({ page }) => {
  await buildRack(page);
  const cables = await cableCount(page);
  await page.getByTestId('main-tab-3d').click();
  await expect(page.getByTestId('rack3d-canvas')).toBeVisible({ timeout: 30_000 });
  const summary = page.getByTestId('rack3d-summary');
  await expect(summary).toContainText(`${cables} cables`);
  await expect(summary).toContainText('600 × 1200 mm');

  // A wider rack routes through wider cable managers.
  await page.getByLabel('Rack size').selectOption('g:800x1200');
  await expect(summary).toContainText('800 × 1200 mm');

  // A vendor cabinet brings its own size and rail positions.
  await page.getByLabel('Rack size').selectOption('m:apc-ar3300b2');
  await expect(summary).toContainText('APC AR3300B2');
  await expect(page.getByLabel('Rail depth (mm)')).toHaveAttribute('placeholder', '737');
  await page.getByLabel('Rail depth (mm)').fill('800');
  await page.getByLabel('Rail depth (mm)').press('Enter');
  await expect(page.getByLabel('Rail depth (mm)')).toHaveValue('800');

  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: '3D model (.glb)' }).click();
  expect((await download).suggestedFilename()).toMatch(/\.glb$/);

  await page.getByTestId('main-tab-bom').click();
  await expect(page.locator('body')).toContainText(/LC-LC duplex OM4, \d+ m/);

  await page.getByTestId('main-tab-portmap').click();
  await page.getByTestId('portmap').locator('tbody tr').first().click();
  await expect(page.getByTestId('length-estimate')).toContainText('Estimated run');
});

test.describe('links from purerackdiagram', () => {
  test('with no project, builds a cabled rack around the system', async ({ page }) => {
    await page.goto(`/#prd=${encodeURIComponent(prdLink(FA_FC))}`);
    await expect(page.locator('.busy')).toHaveCount(0, { timeout: 30_000 });
    await expect(page.locator('[data-conn-id]').first()).toBeVisible();
    await expect(page.getByTestId('rack-group-Rack 1').or(page.locator('body'))).toContainText('FA-X70R4');
    // The link is consumed, and Quick build now holds it for rebuilding.
    expect(page.url()).not.toContain('prd=');
    await page.getByTestId('left-tab-build').click();
    await expect(page.locator('#qb-url')).toHaveValue(/model=fa-x70r4&protocol=fc/);
  });

  test('with a project, asks where it goes: a new rack in the current project', async ({ page }) => {
    await buildRack(page);
    const before = await cableCount(page);
    // Same page, new hash: the app reloads to open it.
    await page.goto(`/#prd=${encodeURIComponent(prdLink(FA_ETH))}`);
    await expect(page.getByRole('dialog')).toContainText('FA-X70R4 from purerackdiagram');
    await page.getByRole('dialog').getByLabel('Rack').selectOption({ label: 'New rack' });
    await page.getByTestId('incoming-add').click();
    await expect(page.getByTestId('rack-group-Rack 2')).toContainText('FA-X70R4-2');
    await expect.poll(() => cableCount(page)).toBeGreaterThan(before);
  });

  test('with a project, can start a new project instead', async ({ page }) => {
    await buildRack(page);
    await page.goto(`/#prd=${encodeURIComponent(prdLink(FB_XFM))}`);
    await page.getByRole('dialog').getByRole('radio', { name: 'New project' }).click();
    await page.getByTestId('incoming-new').click();
    await expect(page.locator('.busy')).toHaveCount(0, { timeout: 30_000 });
    await page.getByTestId('left-tab-devices').click();
    await expect(page.getByTestId('devices-panel')).toContainText('FB-S200R2');
    await expect(page.getByTestId('devices-panel')).not.toContainText('FA-X70R4');
  });

  test('refuses links to other hosts', async ({ page }) => {
    await page.goto(`/#prd=${encodeURIComponent('https://example.com/rackdiagram?model=fa-x70r4')}`);
    await expect(page.locator('.toast.error')).toContainText('not from purerackdiagram');
  });

  test('build options and new=1 build a new project without asking', async ({ page }) => {
    await buildRack(page);
    await page.goto(`/#prd=${encodeURIComponent(prdLink(FA_FC))}&dataModel=eth-32x100g&san=patch&name=Options&new=1`);
    // Same page, new hash: the app reloads, builds, then installs the page API.
    await expect.poll(() => page.evaluate(() => window.cableDiagram?.report().name).catch(() => undefined), { timeout: 30_000 }).toBe('Options');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    const report = await page.evaluate(() => window.cableDiagram!.report());
    expect(report.name).toBe('Options');
    expect(report.summary.errors).toBe(0);
    expect(report.devices.map((d) => d.model)).toEqual(expect.arrayContaining(['eth-32x100g', 'pp-24lc']));
    // The project open before is kept in the list.
    await page.getByTestId('menu-file').click();
    await page.getByRole('menuitem', { name: 'Projects…' }).click();
    await expect(page.getByTestId('projects-dialog').getByTestId('project-row')).toHaveCount(1);
  });

  test('refuses invalid build options without fetching', async ({ page }) => {
    await page.goto(`/#prd=${encodeURIComponent(prdLink(FA_FC))}&dataModel=nope`);
    await expect(page.locator('.toast.error')).toContainText('dataModel must be a data model id');
    await expect(page.locator('[data-conn-id]')).toHaveCount(0);
  });
});

test.describe('for agents', () => {
  test('window.cableDiagram builds, reports and links', async ({ page }) => {
    await page.goto('/');
    await page.waitForFunction(() => !!window.cableDiagram);
    const built = await page.evaluate((link) => window.cableDiagram!.build(link, { san: 'none', cableManagers: true }), prdLink(FA_FC));
    expect(built.summary.errors).toBe(0);
    expect(built.devices.some((d) => d.model === 'hcm-1u')).toBe(true);
    expect(built.devices.some((d) => d.role === 'fc')).toBe(false);
    await expect(page.locator('[data-conn-id]').first()).toBeVisible();
    expect(await cableCount(page)).toBe(built.summary.cables);
    const recabled = await page.evaluate(() => window.cableDiagram!.autoCable({ fiber: 'om3' }));
    expect(recabled.bom.some((l) => /OM3/.test(l.item + l.detail))).toBe(true);
    await expect(page.evaluate(() => window.cableDiagram!.autoCable({ dataModel: 'eth-32x100g' }))).rejects.toThrow(/Only cabling options/);
    const link = await page.evaluate(() => window.cableDiagram!.shareLink('view'));
    expect(link).toMatch(/#view&s=3/);
    const project = await page.evaluate(() => window.cableDiagram!.project());
    const reopened = await page.evaluate((p) => window.cableDiagram!.open(p), project);
    expect(reopened.summary.cables).toBe(built.summary.cables);
  });

  test('serves llms.txt and the command-line tool', async ({ page, request }) => {
    const guide = await request.get('/llms.txt');
    expect(guide.ok()).toBe(true);
    expect(await guide.text()).toContain('window.cableDiagram');
    const cli = await request.get('/cablediagram.mjs');
    expect(cli.ok()).toBe(true);
    expect((await cli.text()).startsWith('#!/usr/bin/env node')).toBe(true);
    await page.goto('/');
    await expect(page.locator('link[rel="alternate"][href="./llms.txt"]')).toHaveCount(1);
  });
});
