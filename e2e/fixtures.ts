/**
 * Shared Playwright fixtures. The purerackdiagram API is mocked with the JSON
 * fixtures in src/test/fixtures so the suite is deterministic and works offline.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test as base, expect, type Page } from '@playwright/test';

const FIXTURE_DIR = join(import.meta.dirname, '..', 'src', 'test', 'fixtures');
// 1×1 grey PNG: the app sizes Pure images from image_size, not the bitmap.
const PNG_1X1 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

interface Fixture {
  query: string;
  image_size: [number, number];
  config: { ru: number; model_str?: string };
  ports: unknown[];
}

const fixtures = readdirSync(FIXTURE_DIR)
  .filter((f) => f.endsWith('.json'))
  .map((f) => JSON.parse(readFileSync(join(FIXTURE_DIR, f), 'utf8')) as Fixture);

function pickFixture(q: URLSearchParams): Fixture | undefined {
  const model = q.get('model');
  const xfm = (q.get('xfm') ?? '').toLowerCase() === 'true';
  const candidates = fixtures.filter((f) => {
    const fq = new URLSearchParams(f.query);
    return fq.get('model') === model && ((fq.get('xfm') ?? '').toLowerCase() === 'true') === xfm;
  });
  // Multi-chassis FlashBlade fixtures only answer for their own blade count.
  const blades = q.get('no_of_blades');
  const sameBlades = candidates.filter((f) => new URLSearchParams(f.query).get('no_of_blades') === blades);
  if (sameBlades.length) candidates.splice(0, candidates.length, ...sameBlades);
  else candidates.splice(0, candidates.length, ...candidates.filter((f) => !f.query.includes('no_of_blades=20')));
  const protocol = q.get('protocol');
  return candidates.find((f) => new URLSearchParams(f.query).get('protocol') === protocol && !f.query.includes('datapacks=63-63')) ?? candidates[0];
}

export async function mockPureApi(page: Page): Promise<string[]> {
  const requests: string[] = [];
  await page.route(/rackdiagram\?/, async (route) => {
    const url = new URL(route.request().url());
    requests.push(url.search);
    const fx = pickFixture(url.searchParams);
    if (!fx) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ error: 'Unknown model in test mock' }) });
    const face = url.searchParams.get('face') ?? 'front';
    const body = {
      image_type: 'png',
      image: PNG_1X1,
      image_size: face === 'back' ? fx.image_size : [Math.round(fx.image_size[0] * 1.09), fx.image_size[1]],
      config: { ...fx.config },
      ports: face === 'back' ? fx.ports : [],
    };
    await route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) });
  });
  return requests;
}

/** Collect page errors and console errors (tests assert the list stays empty). */
export function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console: ${m.text()}`);
  });
  return errors;
}

/** Simulate a purerackdiagram outage: every request answers with an API error (no network-level failure, so no console noise). */
export async function failPureApi(page: Page): Promise<string[]> {
  const requests: string[] = [];
  await page.route(/rackdiagram\?/, async (route) => {
    requests.push(new URL(route.request().url()).search);
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*' },
      body: JSON.stringify({ error: 'Simulated outage' }),
    });
  });
  return requests;
}

/** Open the Share dialog, pick who the link is for and return the link. */
export async function getShareLink(page: Page, mode: 'Edit a copy' | 'View only'): Promise<string> {
  await page.getByTestId('share').click();
  const dialog = page.getByTestId('share-dialog');
  await dialog.getByRole('radio', { name: mode }).click();
  const input = dialog.getByTestId('share-link');
  await expect(input).toHaveValue(mode === 'View only' ? /#view&s=3z\./ : /#s=3z\./);
  const url = await input.inputValue();
  await page.getByRole('button', { name: 'Done' }).click();
  return url;
}

export const test = base.extend<{ errors: string[] }>({
  errors: async ({ page }, use) => {
    const errors = watchErrors(page);
    await mockPureApi(page);
    await use(errors);
    expect(errors, 'no console errors').toEqual([]);
  },
});

export { expect };

/** The purerackdiagram API (mocked by mockPureApi). */
export const PRD_API = 'https://61fuj0h54e.execute-api.us-east-1.amazonaws.com/default/rackdiagram';
export const FA_FC = 'model=fa-x70r4&protocol=fc';
export const FA_ETH = 'model=fa-x70r4&protocol=eth';
export const FB_XFM = 'model=fb-s200r2&no_of_blades=10&no_of_drives_per_blade=2&drive_size=48&xfm=TRUE&xfm_model=8400';
export const prdLink = (query: string) => `${PRD_API}?${query}`;

/** Put a purerackdiagram link into Quick build (network defaults follow the storage). */
export async function setStorage(page: Page, query: string) {
  await page.locator('#qb-url').fill(prdLink(query));
}

/** Quick build with the link in the panel (a FlashArray FC by default). */
export async function buildRack(page: Page) {
  if (!(await page.locator('#qb-url').inputValue())) await setStorage(page, FA_FC);
  await page.getByTestId('build-rack').click();
  const replace = page.getByRole('button', { name: 'Replace rack' });
  if (await replace.isVisible().catch(() => false)) await replace.click();
  await expect(page.locator('.busy')).toHaveCount(0, { timeout: 30_000 });
  await expect(page.locator('[data-conn-id]').first()).toBeVisible();
}

export const cableCount = (page: Page) => page.locator('[data-conn-id]').count();
