import { describe, expect, it } from 'vitest';
import { pureFromFixture } from '../test/helpers';

describe('normalizePurePorts', () => {
  it('produces unique port ids for every fixture', () => {
    for (const key of ['fa-x70r4-fc', 'fa-x70r4-shelf', 'fb-s200r2-xfm', 'fa-xl170r5-fc'] as const) {
      const d = pureFromFixture(key, 'X', 1);
      const ids = d.ports.map((p) => p.id);
      expect(new Set(ids).size, key).toBe(ids.length);
    }
  });

  it('keeps chassis names and prefixes shelf duplicates', () => {
    const d = pureFromFixture('fa-x70r4-shelf', 'X', 1);
    const chassis = d.ports.find((p) => p.id === 'ct0.eth0')!;
    const shelf = d.ports.find((p) => p.id === 'shelf1.ct0.eth0')!;
    expect(chassis).toBeDefined();
    expect(shelf).toBeDefined();
    // The shelf sits above the chassis (direction=up).
    expect(shelf.y).toBeLessThan(chassis.y);
    expect(shelf.group).toBe('shelf1');
  });

  it('prefixes unprefixed FlashBlade XFM ports per unit', () => {
    const d = pureFromFixture('fb-s200r2-xfm', 'X', 1);
    expect(d.ports.some((p) => p.id === 'xfm0.eth20')).toBe(true);
    expect(d.ports.some((p) => p.id === 'xfm1.eth20')).toBe(true);
    expect(d.ports.find((p) => p.id === 'xfm0.eth20')!.group).toBe('xfm0');
  });

  it('maps connectors, protocols and shipped optic speed (both field spellings)', () => {
    const d = pureFromFixture('fa-x70r4-fc', 'X', 1);
    const fc = d.ports.find((p) => p.id === 'ct0.fc4')!;
    expect(fc.cage).toBe('sfp');
    expect(fc.protocol).toBe('fc');
    expect(fc.shippedOpticSpeed).toBe('32g');
    const eth2 = d.ports.find((p) => p.id === 'ct0.eth2')!; // uses port_sfp_speeds
    expect(eth2.shippedOpticSpeed).toBe('10g');
    const shelfPort = d.ports.find((p) => p.id === 'ct0.eth0')!;
    expect(shelfPort.cage).toBe('qsfp');
    expect(shelfPort.lanes).toBe(4);
    expect(d.ports.find((p) => p.id === 'ct0.eth4')!.cage).toBe('rj45');
  });

  it('scales ports into device bounds', () => {
    const d = pureFromFixture('fa-x70r4-fc', 'X', 1);
    for (const p of d.ports) {
      expect(p.x).toBeGreaterThan(0);
      expect(p.x).toBeLessThan(d.width);
      expect(p.y).toBeGreaterThan(0);
      expect(p.y).toBeLessThan(d.heightRu * 260);
    }
  });
});
