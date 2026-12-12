import { compressToEncodedURIComponent } from 'lz-string';
import { describe, expect, it } from 'vitest';
import { autoCable } from '../cabling/autocable';
import { createCatalogDevice, emptyProject } from '../model/factory';
import type { Project } from '../model/types';
import { pureFromFixture, standardProject } from '../test/helpers';
import { newRack } from '../model/racks';
import { ProjectFormatError } from './persistence';
import {
  decodeShareLink,
  decodeSharePayload,
  deflateSupported,
  encodeSharePayload,
  packProject,
  parseShareHash,
  SHARE_LINK_MAX_CHARS,
  shareHash,
  unpackProject,
  type ShareCodec,
} from './share';

const CODECS: ShareCodec[] = ['deflate', 'lz'];

function cabled(p: Project): Project {
  p.connections = autoCable(p, p.autoOptions).connections;
  return p;
}

function faProject(): Project {
  return cabled(standardProject());
}

/** Ethernet array on QSFP-only switches: breakout cables with per-lane endpoints. */
function breakoutProject(): Project {
  return cabled(standardProject('fa-x70r4-eth', { dataModel: 'eth-32x100g' }));
}

function fbProject(): Project {
  const p = emptyProject('FlashBlade rack');
  p.devices = [
    createCatalogDevice('mgmt-48x1g-4x10g', 'MGMT-SW-A', 42),
    createCatalogDevice('eth-32x100g', 'DATA-SW-A', 40),
    createCatalogDevice('eth-32x100g', 'DATA-SW-B', 39),
    pureFromFixture('fb-s200r2-xfm', 'FB-01', 20),
  ];
  return cabled(p);
}

/** Replace device and connection ids (re-created by the link format) with positions, for comparison. */
function canonical(p: Project) {
  const dev = new Map(p.devices.map((d, i) => [d.id, `d${i}`]));
  const rack = new Map(p.racks.map((r, i) => [r.id, `r${i}`]));
  const json = JSON.parse(JSON.stringify(p)) as Project;
  json.racks.forEach((r) => (r.id = rack.get(r.id)!));
  json.trays.forEach((t, i) => (t.id = `t${i}`));
  json.devices.forEach((d) => {
    d.id = dev.get(d.id)!;
    d.rackId = rack.get(d.rackId)!;
  });
  json.connections.forEach((c, i) => {
    c.id = `c${i}`;
    c.a.deviceId = dev.get(c.a.deviceId)!;
    c.b.deviceId = dev.get(c.b.deviceId)!;
  });
  return json;
}

async function roundTrip(p: Project, codec: ShareCodec): Promise<Project> {
  return decodeSharePayload(await encodeSharePayload(p, codec));
}

describe('full-state share links', () => {
  it('deflate is available in the test environment', () => {
    expect(deflateSupported()).toBe(true);
  });

  describe.each(CODECS)('%s codec', (codec) => {
    it('round-trips a cabled FlashArray rack including Pure ports', async () => {
      const p = faProject();
      const out = await roundTrip(p, codec);
      expect(canonical(out)).toEqual(canonical(p));
      const array = out.devices.find((d) => d.kind === 'pure')!;
      expect(array.ports.length).toBeGreaterThan(10);
      expect(array.pure).toEqual(p.devices.find((d) => d.kind === 'pure')!.pure);
    });

    it('round-trips breakout lanes', async () => {
      const p = breakoutProject();
      expect(p.connections.some((c) => c.a.lane || c.b.lane)).toBe(true);
      const out = await roundTrip(p, codec);
      expect(canonical(out)).toEqual(canonical(p));
    });

    it('round-trips a FlashBlade with external fabric modules', async () => {
      const p = fbProject();
      const out = await roundTrip(p, codec);
      expect(canonical(out)).toEqual(canonical(p));
      expect(out.devices.find((d) => d.kind === 'pure')!.ports.some((x) => x.id.startsWith('xfm'))).toBe(true);
    });
  });

  it('keeps names, notes, view settings, auto options, labels and manual edits', async () => {
    const p = faProject();
    p.name = 'Row 7 · Rack “A” & friends';
    p.notes = 'Line one\nLine two — ünïcödé ✓';
    p.racks[0] = { ...p.racks[0]!, name: 'R07', heightRu: 48, widthMm: 800, depthMm: 1070, model: 'some-cabinet', railDepthMm: 740, frontSetbackMm: 120 };
    p.cableSlackM = 0;
    p.cableRoute = 'underfloor';
    p.trays = [
      {
        id: 'tray_u',
        name: 'Under 1',
        points: [
          { x: 0, y: 0 },
          { x: 3000, y: 0 },
        ],
        heightMm: 350,
        widthMm: 450,
        level: 'underfloor',
      },
    ];
    p.view = { ...p.view, face: 'front', routing: 'curvy', hiddenCategories: ['mgmt', 'fc'], showCableLabels: true, collapseEmpty: false };
    p.autoOptions = { ...p.autoOptions, mgmtPerController: 2, fiber: 'om5', dataMedia: 'dac', dataSwitchMgmt: true };
    const arr = p.devices.find((d) => d.kind === 'pure')!;
    arr.portLabels = { 'ct0.fc4': 'Host A HBA0' };
    arr.depthMm = 870;
    arr.mount = 'rear';
    arr.ports[0] = { ...arr.ports[0]!, cage: 'osfp', lanes: 8 };
    p.devices[0]!.portsFace = 'front';
    p.devices[0]!.depthMm = 400;
    p.devices[0]!.mount = 'front';
    p.devices[0]!.serviceLoop = true;
    const c = p.connections[0]!;
    Object.assign(c, { auto: false, label: 'MGMT-001', lengthM: 3, notes: 'Patch via tray' });
    p.connections[1]!.fabric = 'B';
    for (const codec of CODECS) {
      const out = await roundTrip(p, codec);
      expect(canonical(out)).toEqual(canonical(p));
      expect(out.racks[0]).toMatchObject({
        name: 'R07',
        heightRu: 48,
        widthMm: 800,
        depthMm: 1070,
        model: 'some-cabinet',
        railDepthMm: 740,
        frontSetbackMm: 120,
      });
      expect(out.cableSlackM).toBe(0);
      expect(out.devices.find((d) => d.kind === 'pure')).toMatchObject({ depthMm: 870, mount: 'rear' });
      expect(out.autoOptions.dataSwitchMgmt).toBe(true);
    }
  });

  it('carries fields it does not know about', async () => {
    const p = faProject();
    const withExtras = {
      ...p,
      futureProjectField: { a: 1 },
      devices: p.devices.map((d, i) => (i === 0 ? { ...d, futureDeviceField: 'x' } : d)),
      connections: p.connections.map((c, i) => (i === 0 ? { ...c, futureConnField: [1, 2], a: { ...c.a, futureEndField: true } } : c)),
    } as Project;
    const out = (await roundTrip(withExtras, 'deflate')) as unknown as Record<string, unknown> & Project;
    expect(out.devices[0]).toMatchObject({ futureDeviceField: 'x' });
    expect(out.connections[0]).toMatchObject({ futureConnField: [1, 2], a: { futureEndField: true } });
    // Unknown top-level fields are dropped by parseProject, like project files.
    expect(out.futureProjectField).toBeUndefined();
  });

  it('regenerates unchanged catalog ports but embeds ports that differ from the model', () => {
    const p = faProject();
    const packed = packProject(p);
    expect(packed.d.filter((d) => d.p).map((d) => d.n)).toEqual(['ARRAY-01']);
    p.devices[0]!.ports[0]!.name = 'Custom';
    const packed2 = packProject(p);
    expect(packed2.d[0]!.p).toBeDefined();
    expect(unpackProject(JSON.parse(JSON.stringify(packed2))).devices[0]!.ports[0]!.name).toBe('Custom');
  });

  it('drops connections to missing devices instead of failing', async () => {
    const p = faProject();
    p.connections.push({ ...p.connections[0]!, id: 'c_dangling', a: { deviceId: 'dev_gone', portId: 'x', optic: null } });
    const out = await roundTrip(p, 'deflate');
    expect(out.connections).toHaveLength(p.connections.length - 1);
  });

  it('is compact: a typical rack is far below the size limits', async () => {
    const sizes: Record<string, { full: number; naive: number }> = {};
    for (const [name, p] of [
      ['fa', faProject()],
      ['breakout', breakoutProject()],
      ['fb', fbProject()],
    ] as const) {
      const full = (await shareHash(p, 'edit', 'deflate')).length;
      const naive = compressToEncodedURIComponent(JSON.stringify(p)).length;
      sizes[name] = { full, naive };
      expect(full).toBeLessThan(3000);
      expect(full).toBeLessThan(naive / 4);
      expect((await shareHash(p, 'edit', 'lz')).length).toBeLessThan(6000);
    }
    expect(Object.keys(sizes)).toHaveLength(3);
  });

  it('a large multi-array rack still fits in a link', async () => {
    const p = faProject();
    for (let i = 0; i < 4; i++) p.devices.push(pureFromFixture('fa-x70r4-shelf', `ARRAY-${i + 2}`, 2 + i * 6));
    cabled(p);
    const link = await shareHash(p, 'view', 'deflate');
    expect(link.length).toBeLessThan(SHARE_LINK_MAX_CHARS);
  });
});

describe('share link parsing', () => {
  it('reads edit and view-only links', () => {
    expect(parseShareHash('#s=3z.abc')).toEqual({ payload: '3z.abc', mode: 'edit' });
    expect(parseShareHash('#view&s=3z.abc')).toEqual({ payload: '3z.abc', mode: 'view' });
    expect(parseShareHash('#s=3z.abc&view')).toEqual({ payload: '3z.abc', mode: 'view' });
    expect(parseShareHash('#p=N4Ig')).toBeUndefined();
    expect(parseShareHash('')).toBeUndefined();
    expect(parseShareHash('#view')).toBeUndefined();
    expect(parseShareHash('#s=')).toBeUndefined();
  });

  it('builds view-only and edit hashes', async () => {
    const p = faProject();
    const view = await shareHash(p, 'view');
    const edit = await shareHash(p, 'edit');
    expect(view).toMatch(/^#view&s=3z\.[A-Za-z0-9_-]+$/);
    expect(edit).toMatch(/^#s=3z\.[A-Za-z0-9_-]+$/);
    expect(parseShareHash(view)!.mode).toBe('view');
    expect(canonical(await decodeShareLink(parseShareHash(edit)!))).toEqual(canonical(p));
  });

  it('rejects damaged, truncated and unknown links with a readable error', async () => {
    const payload = await encodeSharePayload(faProject(), 'deflate');
    await expect(decodeSharePayload(payload.slice(0, payload.length / 2))).rejects.toBeInstanceOf(ProjectFormatError);
    await expect(decodeSharePayload('3z.!!!')).rejects.toBeInstanceOf(ProjectFormatError);
    await expect(decodeSharePayload('3z.')).rejects.toBeInstanceOf(ProjectFormatError);
    await expect(decodeSharePayload('3l.garbage')).rejects.toBeInstanceOf(ProjectFormatError);
    await expect(decodeSharePayload('3q.abc')).rejects.toBeInstanceOf(ProjectFormatError);
    await expect(decodeSharePayload('hello')).rejects.toBeInstanceOf(ProjectFormatError);
    await expect(decodeSharePayload('9z.abc')).rejects.toThrow(/newer version/);
    await expect(decodeSharePayload('2z.abc')).rejects.toThrow(/older/);
    await expect(decodeSharePayload(`3l.${compressToEncodedURIComponent('{"v":3,"d":"x"}')}`)).rejects.toBeInstanceOf(ProjectFormatError);
  });
});

describe('multiple racks and trays', () => {
  it('round-trips racks, device placement and trays', async () => {
    const p = faProject();
    const r2 = { ...newRack('Rack 2'), x: 900, rotation: 180 as const, depthMm: 1000 };
    p.racks.push(r2);
    p.devices[0]!.rackId = r2.id;
    p.trays.push({
      id: 'tray_a',
      name: 'Main',
      points: [
        { x: 0, y: -200 },
        { x: 1200, y: -200 },
        { x: 1200, y: 600 },
      ],
      heightMm: 2600,
      widthMm: 300,
    });
    p.cableSlackM = 1;
    for (const codec of CODECS) {
      const out = await roundTrip(p, codec);
      expect(canonical(out)).toEqual(canonical(p));
      expect(out.devices[0]!.rackId).toBe(out.racks[1]!.id);
    }
  });
});
