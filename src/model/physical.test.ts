import { describe, expect, it } from 'vitest';
import { RACK_MODELS } from '../catalog/racks';
import { MM_PER_U, rackDims, railDepthRange } from './physical';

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
