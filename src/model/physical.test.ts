import { describe, expect, it } from 'vitest';
import { RACK_MODELS } from '../catalog/racks';
import { RU_HEIGHT, type Rack } from './types';
import { pureFromFixture } from '../test/helpers';
import { MM_PER_U, PURE_DEPTH_MM, depthSections, detachCabinetModel, dropInvalidRailOverrides, pureChassisDepthMm, rackDims, railDepthRange } from './physical';

describe('rackDims', () => {
  it('uses generic defaults without a model or overrides', () => {
    const d = rackDims({ heightRu: 42 });
    expect(d.widthMm).toBe(600);
    expect(d.depthMm).toBe(1200);
    expect(d.frontSetbackMm).toBe(100);
    expect(d.railDepthMm).toBe(915);
    expect(d.heightMm).toBeCloseTo(42 * MM_PER_U);
    expect(d.baseMm).toBeGreaterThan(0);
    expect(d.outerHeightMm).toBeCloseTo(d.baseMm + d.heightMm + 40);
    expect(d.sideSpaceMm).toBeCloseTo((600 - 482.6) / 2);
  });

  it('applies per-rack rail depth and front setback, clamped to the cabinet', () => {
    expect(rackDims({ heightRu: 42, railDepthMm: 740, frontSetbackMm: 150 })).toMatchObject({ railDepthMm: 740, frontSetbackMm: 150 });
    // Rails can't run past the back of an 800 mm deep cabinet.
    expect(rackDims({ heightRu: 42, depthMm: 800, railDepthMm: 2000 }).railDepthMm).toBe(800 - 100 - 50);
    expect(rackDims({ heightRu: 42, railDepthMm: 10 }).railDepthMm).toBe(300);
  });

  it('clamps width and depth to the supported range', () => {
    const d = rackDims({ heightRu: 42, widthMm: 100, depthMm: 99999 });
    expect(d.widthMm).toBe(520);
    expect(d.depthMm).toBe(1400);
  });

  it('gives a rail range that contains the resolved rail depth', () => {
    for (const r of [{ heightRu: 42 }, { heightRu: 48, depthMm: 600 }, ...RACK_MODELS.map((m) => ({ heightRu: m.ru, model: m.id }))]) {
      const range = railDepthRange(r);
      const d = rackDims(r).railDepthMm;
      expect(range.min).toBeLessThanOrEqual(d);
      expect(range.max).toBeGreaterThanOrEqual(d);
    }
  });

  it('takes vendor dimensions from the cabinet model, with overrides on top', () => {
    for (const m of RACK_MODELS) {
      const d = rackDims({ heightRu: m.ru, model: m.id });
      expect(d.widthMm).toBe(m.widthMm);
      expect(d.depthMm).toBe(m.depthMm);
      expect(d.outerHeightMm).toBeGreaterThanOrEqual(m.ru * MM_PER_U);
      if (m.railDepth?.defaultMm) expect(d.railDepthMm).toBe(m.railDepth.defaultMm);
      if (m.frontSetbackMm !== undefined) expect(d.frontSetbackMm).toBe(m.frontSetbackMm);
      expect(rackDims({ heightRu: m.ru, model: m.id, depthMm: 1000 }).depthMm).toBe(1000);
    }
  });
});

describe('rail overrides', () => {
  const rack = (r: Partial<Rack>): Rack => ({ id: 'r', name: 'R', heightRu: 42, x: 0, y: 0, rotation: 0, ...r });

  it('keeps the range usable in a shallow cabinet with a deep setback', () => {
    const range = railDepthRange(rack({ depthMm: 600, frontSetbackMm: 300 }));
    expect(range.min).toBeLessThanOrEqual(range.max);
  });

  it('drops a rail override that a bigger setback pushes out of range', () => {
    const r = rack({ depthMm: 1000, railDepthMm: 840, frontSetbackMm: 300 });
    dropInvalidRailOverrides(r);
    expect(r.railDepthMm).toBeUndefined();
    const ok = rack({ depthMm: 1000, railDepthMm: 600, frontSetbackMm: 300 });
    dropInvalidRailOverrides(ok);
    expect(ok.railDepthMm).toBe(600);
  });

  it('keeps a vendor cabinet geometry when its model is dropped', () => {
    const m = RACK_MODELS.find((x) => x.railDepth?.defaultMm && x.frontSetbackMm !== undefined)!;
    const r = rack({ heightRu: m.ru, model: m.id });
    const before = rackDims(r);
    detachCabinetModel(r);
    expect(r.model).toBeUndefined();
    const after = rackDims(r);
    for (const k of ['widthMm', 'depthMm', 'railDepthMm', 'frontSetbackMm'] as const) expect(after[k]).toBe(before[k]);
  });
});

describe('Pure depths', () => {
  it('uses the chassis depth from each technical specification', () => {
    expect(pureChassisDepthMm('fa-x70r4')).toBe(755);
    expect(pureChassisDepthMm('fa-c50r4')).toBe(755);
    expect(pureChassisDepthMm('fa-xl170r5')).toBe(754);
    expect(pureChassisDepthMm('fb-s200r2')).toBe(813);
    expect(pureChassisDepthMm('fb-e')).toBe(813);
  });

  it('gives a FlashBlade drawn with its XFMs an XFM-deep band over the chassis', () => {
    const fb = pureFromFixture('fb-s200r2-xfm', 'FB', 10);
    expect(depthSections(fb, RU_HEIGHT)).toEqual([
      { topRu: 0, heightRu: 2, depthMm: PURE_DEPTH_MM.xfm },
      { topRu: 2, heightRu: 5, depthMm: PURE_DEPTH_MM.fbS },
    ]);
    expect(depthSections(pureFromFixture('fb-s200r2-xfm-2ch', 'FB', 10), RU_HEIGHT).map((s) => s.heightRu)).toEqual([2, 10]);
    // A depth the user set covers the whole device.
    expect(depthSections({ ...fb, depthMm: 700 }, RU_HEIGHT)).toEqual([{ topRu: 0, heightRu: 7, depthMm: 700 }]);
    expect(depthSections(pureFromFixture('fa-x70r4-fc', 'FA', 10), RU_HEIGHT)).toEqual([{ topRu: 0, heightRu: 3, depthMm: 755 }]);
  });
});
