import { describe, expect, it } from 'vitest';
import { pureFromFixture } from '../test/helpers';
import { pureRu } from './normalize';

describe('normalizePurePorts', () => {
  it('produces unique port ids for every fixture', () => {
    for (const key of ['fa-x70r4-fc', 'fa-x70r4-shelf', 'fb-s200r2-xfm', 'fb-s200r2-xfm-2ch', 'fa-xl170r5-fc'] as const) {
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

  it('numbers multi-chassis FlashBlade FIOM ports per chassis, top to bottom', () => {
    const d = pureFromFixture('fb-s200r2-xfm-2ch', 'X', 1);
    const ch1 = d.ports.find((p) => p.id === 'ch1.fm0.eth1')!;
    const ch2 = d.ports.find((p) => p.id === 'ch2.fm0.eth1')!;
    expect(ch1.group).toBe('ch1.fm0');
    expect(ch2.group).toBe('ch2.fm0');
    expect(ch1.y).toBeLessThan(ch2.y);
    expect(d.ports.some((p) => p.id === 'fm0.eth1')).toBe(false);
    // A single chassis keeps the plain names.
    expect(pureFromFixture('fb-s200r2-xfm', 'X', 1).ports.some((p) => p.id === 'fm0.eth1')).toBe(true);
  });

  it('takes rack units from the image when purerackdiagram undercounts them', () => {
    expect(pureRu(7, 3104)).toBe(12); // two FlashBlade chassis + XFMs reported as 7 U
    expect(pureRu(5, 1288)).toBe(5);
    expect(pureRu(undefined, 781)).toBe(3);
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
