import { describe, expect, it } from 'vitest';
import { RACK_MODELS, rackModel } from './racks';
import { MM_PER_U } from '../model/physical';

describe('rack cabinet catalog', () => {
  it('has unique ids that resolve', () => {
    expect(new Set(RACK_MODELS.map((m) => m.id)).size).toBe(RACK_MODELS.length);
    for (const m of RACK_MODELS) expect(rackModel(m.id)).toBe(m);
    expect(rackModel('no-such-rack')).toBeUndefined();
  });

  it.each(RACK_MODELS.map((m) => [m.id, m] as const))('%s is self-consistent and sourced', (_id, m) => {
    expect(m.source.length).toBeGreaterThan(0);
    for (const s of m.source) expect(s).toMatch(/^https:\/\//);
    expect(m.heightMm).toBeGreaterThan(m.ru * MM_PER_U);
    expect(m.widthMm).toBeGreaterThanOrEqual(482.6);
    const r = m.railDepth;
    if (r?.minMm !== undefined && r.maxMm !== undefined) expect(r.minMm).toBeLessThanOrEqual(r.maxMm);
    if (r?.defaultMm !== undefined) {
      if (r.minMm !== undefined) expect(r.defaultMm).toBeGreaterThanOrEqual(r.minMm);
      if (r.maxMm !== undefined) expect(r.defaultMm).toBeLessThanOrEqual(r.maxMm);
      expect(r.defaultMm).toBeLessThan(m.depthMm);
    }
    if (m.sideSpaceMm !== undefined) expect(m.sideSpaceMm * 2).toBeLessThanOrEqual(m.widthMm - 482.6);
  });
});
