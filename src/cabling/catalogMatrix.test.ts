import { describe, expect, it } from 'vitest';
import { CATALOG } from '../catalog/devices';
import { FIXTURES, standardProject } from '../test/helpers';
import { autoCable } from './autocable';
import { validateProject } from './validate';
import type { DataMedia, Project } from '../model/types';

const dataModels = CATALOG.filter((m) => m.roles.includes('data'));
const fcModels = CATALOG.filter((m) => m.roles.includes('fc'));
const fixtures = Object.keys(FIXTURES) as (keyof typeof FIXTURES)[];
const MEDIA: DataMedia[] = ['sr-optics', 'lr-optics', 'bidi', 'dac', 'aoc'];

function cable(p: Project, dataMedia: DataMedia = 'sr-optics') {
  const r = autoCable(p, { ...p.autoOptions, dataMedia, dataSwitchMgmt: true });
  p.connections = r.connections;
  return r;
}

const errors = (p: Project) =>
  validateProject(p)
    .filter((i) => i.severity === 'error')
    .map((i) => i.message);

describe('every catalog switch auto-cables without validation errors', () => {
  for (const m of dataModels) {
    for (const fx of fixtures) {
      it(`${m.id} with ${fx}`, () => {
        for (const media of MEDIA) {
          const p = standardProject(fx, { dataModel: m.id });
          cable(p, media);
          expect(errors(p), media).toEqual([]);
        }
      });
    }
  }
  for (const m of fcModels) {
    it(`${m.id} with fa-x70r4-fc`, () => {
      const p = standardProject('fa-x70r4-fc', { fcModel: m.id });
      cable(p);
      expect(p.connections.some((c) => c.category === 'fc')).toBe(true);
      expect(errors(p)).toEqual([]);
    });
  }
});

describe('new port types', () => {
  it('never uses auxiliary switch ports for auto-cabling', () => {
    const p = standardProject('fa-x70r4-eth', { dataModel: 'eth-32x400g' });
    cable(p);
    const aux = new Set(['Eth1/33', 'Eth1/34']);
    expect(p.connections.filter((c) => aux.has(c.b.portId) || aux.has(c.a.portId))).toEqual([]);
  });

  it('cables 10G-capable SFP ports to a 10GBASE-T switch with 10GBASE-T modules and Cat6A', () => {
    const p = standardProject('fa-x70r4-eth', { dataModel: 'eth-48x10gt-6x100g' });
    cable(p);
    const toRj45 = p.connections.filter((c) => {
      const sw = p.devices.find((d) => d.id === c.b.deviceId)!;
      return sw.role === 'data' && sw.ports.find((x) => x.id === c.b.portId)?.cage === 'rj45';
    });
    for (const c of toRj45) {
      expect(c.a.optic).toBe('sfp-10g-t');
      expect(c.cable).toBe('cat6a');
    }
    expect(errors(p)).toEqual([]);
  });

  it('breaks 100G QSFP28 ports out of 800G OSFP ports, eight lanes per port', () => {
    const p = standardProject('fb-s200r2-xfm', { dataModel: 'eth-32x800g-osfp' });
    cable(p);
    const legs = p.connections.filter((c) => c.cable === 'mpo12x2-8lc-os2');
    if (legs.length) {
      expect(new Set(legs.map((c) => c.b.optic))).toEqual(new Set(['osfp-800g-2xdr4']));
      expect(Math.max(...legs.map((c) => c.b.lane ?? 0))).toBeLessThanOrEqual(8);
    }
    expect(errors(p)).toEqual([]);
  });
});
