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

export const test = base.extend<{ errors: string[] }>({
  errors: async ({ page }, use) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(`console: ${m.text()}`);
    });
    await mockPureApi(page);
    await use(errors);
    expect(errors, 'no console errors').toEqual([]);
  },
});

export { expect };

export async function buildRack(page: Page) {
  await page.getByTestId('build-rack').click();
  const replace = page.getByRole('button', { name: 'Replace rack' });
  if (await replace.isVisible().catch(() => false)) await replace.click();
  await expect(page.locator('.busy')).toHaveCount(0, { timeout: 30_000 });
  await expect(page.locator('[data-conn-id]').first()).toBeVisible();
}

export const cableCount = (page: Page) => page.locator('[data-conn-id]').count();
