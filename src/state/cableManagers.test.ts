import { describe, expect, it } from 'vitest';
import { isCableManager } from '../catalog/devices';
import { validateProject } from '../cabling/validate';
import { createCatalogDevice } from '../model/factory';
import { attachedManagers, autoArrange } from '../model/rack';
import type { PureFetchResult } from '../pure/client';
import { pureFromFixture, standardProject } from '../test/helpers';
import { addCableManager } from './operations';
import { quickBuild } from './quickBuild';
import { DEFAULT_FORM, formToConfig } from './quickBuildPrefs';

function fetched(): PureFetchResult {
  const d = pureFromFixture('fa-x70r4-fc', 'X', 1);
  const img = { href: '', dataUrl: '', width: d.pure!.rear.width, height: d.pure!.rear.height };
  return { source: d.pure!, ports: d.ports, width: d.width, rear: img, notes: [] };
}

describe('horizontal cable managers', () => {
  it('adds one above or below a device on its port face, and refuses an occupied U', () => {
    const p = standardProject();
    const array = p.devices.find((d) => d.kind === 'pure')!;
    const below = addCableManager(p, array.id, 'below');
    expect('device' in below && below.device).toMatchObject({ ru: array.ru - 1, heightRu: 1, name: `HCM-${array.name}`, portsFace: 'rear', role: 'other' });
    // The second one gets a new name.
    const above = addCableManager(p, array.id, 'above');
    expect('device' in above && above.device.name).toBe(`HCM-${array.name}-A`);
    // The switches are stacked with no gap.
    const sw = p.devices.find((d) => d.name === 'DATA-SW-A')!;
    expect(addCableManager(p, sw.id, 'below')).toEqual({ error: expect.stringMatching(/is not free/) });
    expect(validateProject(p).filter((i) => i.severity === 'error')).toEqual([]);
  });

  it('keeps managers next to their devices when arranging', () => {
    const p = standardProject();
    const sw = p.devices.find((d) => d.name === 'MGMT-SW-B')!;
    const array = p.devices.find((d) => d.kind === 'pure')!;
    const m1 = createCatalogDevice('hcm-1u', 'HCM-1', 1);
    const m2 = createCatalogDevice('hcm-2u', 'HCM-2', 1);
    // HCM-1 directly below MGMT-SW-B (after shuffling the stack), HCM-2 directly above the array.
    for (const d of p.devices) if (d.ru < sw.ru) d.ru -= 1;
    m1.ru = sw.ru - 1;
    m2.ru = array.ru + array.heightRu;
    p.devices.push(m1, m2);
    const attach = attachedManagers(p.devices, isCableManager);
    expect(attach.get(sw.id)?.below?.id).toBe(m1.id);
    expect(attach.get(array.id)?.above?.id).toBe(m2.id);
    const pos = autoArrange(p.devices, 42, attach);
    expect(pos.get(m1.id)).toBe(pos.get(sw.id)! - 1);
    expect(pos.get(m2.id)).toBe(pos.get(array.id)! + array.heightRu);
  });

  it('Quick build can put one below each switch and panel', async () => {
    const cfg = formToConfig({ ...DEFAULT_FORM, cableManagers: true, sanKind: 'patch' });
    const { project } = await quickBuild(cfg, fetched());
    const managers = project.devices.filter(isCableManager);
    const network = project.devices.filter((d) => d.kind === 'catalog' && !isCableManager(d));
    expect(managers).toHaveLength(network.length);
    for (const d of network) expect(managers.some((m) => m.ru + m.heightRu === d.ru && m.name === `HCM-${d.name}`)).toBe(true);
    expect(validateProject(project).filter((i) => i.severity === 'error')).toEqual([]);
    const without = await quickBuild(formToConfig(DEFAULT_FORM), fetched());
    expect(without.project.devices.some(isCableManager)).toBe(false);
  });
});
