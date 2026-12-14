import { normalizePurePorts, pureRu, pureScale, type RawPurePort } from '../pure/normalize';
import { createCatalogDevice, emptyProject } from '../model/factory';
import { uid } from '../model/ids';
import { DEFAULT_RACK_ID, type Device, type Project } from '../model/types';
import faX70Fc from './fixtures/fa-x70r4-fc.json';
import faX70Eth from './fixtures/fa-x70r4-eth.json';
import faX70Shelf from './fixtures/fa-x70r4-shelf.json';
import faXl from './fixtures/fa-xl170r5-fc.json';
import faX20r5 from './fixtures/fa-x20r5-fc.json';
import fbS from './fixtures/fb-s200r2.json';
import fbSXfm from './fixtures/fb-s200r2-xfm.json';
import fbSXfm2 from './fixtures/fb-s200r2-xfm-2ch.json';

interface Fixture {
  query: string;
  image_size: number[];
  config: { ru: number; model_str?: string };
  ports: unknown[];
}

export const FIXTURES = {
  'fa-x70r4-fc': faX70Fc,
  'fa-x70r4-eth': faX70Eth,
  'fa-x70r4-shelf': faX70Shelf,
  'fa-xl170r5-fc': faXl,
  'fa-x20r5-fc': faX20r5,
  'fb-s200r2': fbS,
  'fb-s200r2-xfm': fbSXfm,
  'fb-s200r2-xfm-2ch': fbSXfm2,
} as unknown as Record<string, Fixture>;

export function pureFromFixture(key: keyof typeof FIXTURES, name: string, ru: number, rackId: string = DEFAULT_RACK_ID): Device {
  const f = FIXTURES[key]!;
  const [w, h] = f.image_size as [number, number];
  const model = (f.config.model_str ?? new URLSearchParams(f.query).get('model') ?? '').toLowerCase();
  const family = model.startsWith('fb') ? 'fb' : 'fa';
  const heightRu = pureRu(f.config.ru, h);
  const scale = pureScale(h, heightRu);
  return {
    id: uid('dev'),
    name,
    role: 'array',
    kind: 'pure',
    model,
    rackId,
    ru,
    heightRu,
    width: Math.round(w * scale),
    portsFace: 'rear',
    ports: normalizePurePorts(f.ports as RawPurePort[], { family, model, scale }),
    portLabels: {},
    pure: {
      url: `https://example.test/rackdiagram?${f.query}`,
      family,
      model,
      ru: heightRu,
      rear: { width: w, height: h },
    },
  };
}

/** Standard FlashArray rack: 2 mgmt, 2 data, 2 FC switches + one array. */
export function standardProject(fixture: keyof typeof FIXTURES = 'fa-x70r4-fc', opts: { dataModel?: string; fcModel?: string } = {}): Project {
  const p = emptyProject('Test');
  // Stack switches down from U42 by their real height, so 2U models don't overlap.
  let top = 42;
  const next = (model: string, name: string) => {
    const d = createCatalogDevice(model, name, 1);
    d.ru = top - d.heightRu + 1;
    top = d.ru - 1;
    return d;
  };
  p.devices = [
    next('mgmt-48x1g-4x10g', 'MGMT-SW-A'),
    next('mgmt-48x1g-4x10g', 'MGMT-SW-B'),
    next(opts.dataModel ?? 'eth-48x25g-8x100g', 'DATA-SW-A'),
    next(opts.dataModel ?? 'eth-48x25g-8x100g', 'DATA-SW-B'),
    next(opts.fcModel ?? 'fc-48x32g', 'FC-SW-A'),
    next(opts.fcModel ?? 'fc-48x32g', 'FC-SW-B'),
  ];
  const array = pureFromFixture(fixture, 'ARRAY-01', 30);
  array.ru = Math.min(30, top - array.heightRu + 1);
  p.devices.push(array);
  return p;
}
