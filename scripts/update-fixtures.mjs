// Refreshes test fixtures from the live purerackdiagram API (images stripped).
// Usage: npm run fixtures:update
import { writeFile, mkdir } from 'node:fs/promises';

const API = process.env.VITE_PRD_API ?? 'https://61fuj0h54e.execute-api.us-east-1.amazonaws.com/default/rackdiagram';
const FIXTURES = {
  'fa-x70r4-fc': 'model=fa-x70r4&protocol=fc&face=back&datapacks=63',
  'fa-x70r4-eth': 'model=fa-x70r4&protocol=eth&face=back&datapacks=63',
  'fa-x70r4-shelf': 'model=fa-x70r4&protocol=fc&face=back&datapacks=63-63',
  'fa-xl170r5-fc': 'model=fa-xl170r5&protocol=fc&face=back&datapacks=183/183',
  'fa-x20r5-fc': 'model=fa-x20r5&protocol=fc&face=back&datapacks=63',
  'fb-s200r2': 'model=fb-s200r2&face=back&no_of_blades=10&no_of_drives_per_blade=2&drive_size=48',
  'fb-s200r2-xfm': 'model=fb-s200r2&face=back&no_of_blades=10&no_of_drives_per_blade=2&drive_size=48&xfm=TRUE&xfm_model=8400',
  'fb-s200r2-xfm-2ch': 'model=fb-s200r2&face=back&no_of_blades=20&no_of_drives_per_blade=2&drive_size=48&xfm=TRUE&xfm_model=8400',
};

await mkdir(new URL('../src/test/fixtures/', import.meta.url), { recursive: true });
for (const [name, q] of Object.entries(FIXTURES)) {
  const res = await fetch(`${API}?${q}&json_only=True`);
  const data = await res.json();
  if (data.error) throw new Error(`${name}: ${data.error}`);
  const out = { query: q, image_size: data.image_size, config: { ru: data.config.ru, model_str: data.config.model_str }, ports: data.ports };
  await writeFile(new URL(`../src/test/fixtures/${name}.json`, import.meta.url), JSON.stringify(out, null, 1) + '\n');
  console.log(`${name}: ${data.ports.length} ports`);
}
