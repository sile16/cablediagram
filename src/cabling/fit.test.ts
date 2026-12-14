import { describe, expect, it } from 'vitest';
import { CATALOG } from '../catalog/devices';
import type { DataMedia, Project } from '../model/types';
import { FIXTURES, standardProject } from '../test/helpers';
import { autoCable } from './autocable';
import { changeCable, changeOptic, compatibleCables, opticChoices } from './fit';
import { resolveEndpoint, validateConnection } from './validate';

const MEDIA: DataMedia[] = ['sr-optics', 'lr-optics', 'bidi', 'dac', 'aoc'];

function cabled(p: Project, dataMedia: DataMedia = 'sr-optics'): Project {
  p.connections = autoCable(p, { ...p.autoOptions, dataMedia, dataSwitchMgmt: true }).connections;
  return p;
}

const errorsOf = (p: Project, id: string) =>
  validateConnection(
    p,
    p.connections.find((c) => c.id === id)!,
  ).filter((f) => f.severity === 'error');

describe('compatible cables and optics', () => {
  it('offers every cable and optic that auto-cabling uses, as fitting', () => {
    const dataModels = CATALOG.filter((m) => m.roles.includes('data'));
    for (const fx of Object.keys(FIXTURES) as (keyof typeof FIXTURES)[]) {
      for (const m of dataModels) {
        for (const media of MEDIA) {
          const p = cabled(standardProject(fx, { dataModel: m.id }), media);
          for (const c of p.connections) {
            const ra = resolveEndpoint(p, c.a)!;
            const rb = resolveEndpoint(p, c.b)!;
            const where = `${fx} ${m.id} ${media} ${c.cable} ${ra.port.name}-${rb.port.name}`;
            expect(
              compatibleCables(ra.port, rb.port).map((x) => x.id),
              where,
            ).toContain(c.cable);
            for (const end of ['a', 'b'] as const) {
              expect(opticChoices(p, c, end), where).toContainEqual({ id: c[end].optic ?? null, fit: 'fits' });
            }
          }
        }
      }
    }
  }, 60_000);

  it('never offers a cable that cannot join the ports', () => {
    const p = cabled(standardProject('fa-x70r4-fc'));
    const mgmt = p.connections.find((c) => c.category === 'mgmt')!;
    const ra = resolveEndpoint(p, mgmt.a)!;
    const rb = resolveEndpoint(p, mgmt.b)!;
    const ids = compatibleCables(ra.port, rb.port).map((c) => c.id);
    expect(ids.length).toBeGreaterThan(0);
    expect(ids.every((id) => id.startsWith('cat'))).toBe(true);
  });
});

describe('editing a link keeps it working', () => {
  it('changing the optic to LR switches the cable to single-mode and the far optic to LR', () => {
    const p = cabled(standardProject('fa-x70r4-eth'));
    const c = p.connections.find((x) => x.category === 'eth' && x.cable === 'lc-om4')!;
    const lr = opticChoices(p, c, 'a').find((o) => o.id?.includes('-lr') && o.fit === 'cable')!;
    expect(lr).toBeTruthy();
    const r = changeOptic(p, c.id, 'a', lr.id);
    const after = p.connections.find((x) => x.id === c.id)!;
    expect(r.cableChanged).toBe('lc-os2');
    expect(after.a.optic).toBe(lr.id);
    expect(after.b.optic).toMatch(/-lr/);
    expect(errorsOf(p, c.id)).toEqual([]);
  });

  it('changing the cable to a DAC removes the optics; back to fiber puts them back', () => {
    const p = cabled(standardProject('fa-x70r4-eth'));
    const c = p.connections.find((x) => x.category === 'eth' && x.cable === 'lc-om4')!;
    const ra = resolveEndpoint(p, c.a)!;
    const rb = resolveEndpoint(p, c.b)!;
    const dac = compatibleCables(ra.port, rb.port).find((x) => x.kind === 'dac' && !x.breakoutLanes)!;
    changeCable(p, c.id, dac.id);
    let after = p.connections.find((x) => x.id === c.id)!;
    expect([after.a.optic, after.b.optic]).toEqual([null, null]);
    expect(errorsOf(p, c.id)).toEqual([]);
    changeCable(p, c.id, 'lc-om4');
    after = p.connections.find((x) => x.id === c.id)!;
    expect(after.a.optic).toBeTruthy();
    expect(errorsOf(p, c.id)).toEqual([]);
  });

  it('a straight cable on a breakout leg replaces the other legs; another breakout updates them all', () => {
    const p = cabled(standardProject('fa-x70r4-eth', { dataModel: 'eth-32x100g' }));
    const legs = (id: string) => {
      const c = p.connections.find((x) => x.id === id)!;
      return p.connections.filter((x) => x.b.deviceId === c.b.deviceId && x.b.portId === c.b.portId);
    };
    const first = p.connections.find((x) => x.cable === 'mpo12-4lc-om4')!;
    expect(legs(first.id).length).toBeGreaterThan(1);

    // Another breakout: every leg follows, and stays valid.
    expect(changeCable(p, first.id, 'mpo12-4lc-os2').removed).toBe(0);
    for (const l of legs(first.id)) {
      expect(l.cable).toBe('mpo12-4lc-os2');
      expect(errorsOf(p, l.id)).toEqual([]);
    }

    // A straight cable: one link per port, so the other legs go. (No straight cable joins these
    // 10/25G and 100G ports, so the Inspector wouldn't offer one; the operation still holds.)
    const n = legs(first.id).length;
    expect(changeCable(p, first.id, 'lc-om4').removed).toBe(n - 1);
    const after = p.connections.find((x) => x.id === first.id)!;
    expect(after.a.lane ?? after.b.lane).toBeUndefined();
    expect(legs(first.id)).toHaveLength(1);
  });
});
