import { describe, expect, it } from 'vitest';
import { autoCable } from './autocable';
import { validateProject } from './validate';
import { pureFromFixture, standardProject } from '../test/helpers';
import { createCatalogDevice, emptyProject } from '../model/factory';
import type { Connection, Project } from '../model/types';

function names(p: Project, c: Connection) {
  const d = (id: string) => p.devices.find((x) => x.id === id)!.name;
  return { a: `${d(c.a.deviceId)} ${c.a.portId}`, b: `${d(c.b.deviceId)} ${c.b.portId}` };
}

function run(p: Project, overrides: Partial<Project['autoOptions']> = {}) {
  const r = autoCable(p, { ...p.autoOptions, ...overrides });
  p.connections = r.connections;
  return r;
}

describe('autoCable - FlashArray FC', () => {
  it('cables management 1 per controller: ct0 -> A, ct1 -> B', () => {
    const p = standardProject();
    run(p);
    const mgmt = p.connections.filter((c) => c.category === 'mgmt' && c.a.portId.startsWith('ct'));
    expect(mgmt.map((c) => names(p, c))).toEqual([
      { a: 'ARRAY-01 ct0.eth4', b: 'MGMT-SW-A Gi1/0/1' },
      { a: 'ARRAY-01 ct1.eth4', b: 'MGMT-SW-B Gi1/0/1' },
    ]);
  });

  it('cables management 2 per controller across both switches', () => {
    const p = standardProject();
    run(p, { mgmtPerController: 2 });
    const mgmt = p.connections.filter((c) => c.category === 'mgmt' && c.a.portId.startsWith('ct'));
    expect(mgmt.map((c) => names(p, c))).toEqual([
      { a: 'ARRAY-01 ct0.eth4', b: 'MGMT-SW-A Gi1/0/1' },
      { a: 'ARRAY-01 ct0.eth5', b: 'MGMT-SW-B Gi1/0/1' },
      { a: 'ARRAY-01 ct1.eth4', b: 'MGMT-SW-A Gi1/0/2' },
      { a: 'ARRAY-01 ct1.eth5', b: 'MGMT-SW-B Gi1/0/2' },
    ]);
  });

  it('alternates FC ports between fabrics A and B on every controller', () => {
    const p = standardProject();
    run(p);
    const fc = p.connections.filter((c) => c.category === 'fc');
    expect(fc).toHaveLength(12);
    const ct0 = fc.filter((c) => c.a.portId.startsWith('ct0'));
    expect(ct0.map((c) => [c.a.portId, c.fabric])).toEqual([
      ['ct0.fc4', 'A'],
      ['ct0.fc5', 'B'],
      ['ct0.fc6', 'A'],
      ['ct0.fc7', 'B'],
      ['ct0.fc12', 'A'],
      ['ct0.fc13', 'B'],
    ]);
    for (const c of fc) {
      expect(c.a.optic).toBe('fc-32g-sw');
      expect(c.b.optic).toBe('fc-32g-sw');
      expect(c.cable).toBe('lc-om4');
    }
  });

  it('honours the FC ports-per-controller limit', () => {
    const p = standardProject();
    run(p, { fcPortsPerController: 2 });
    expect(p.connections.filter((c) => c.category === 'fc')).toHaveLength(4);
  });

  it('cables replication ports to the data switches and switch mgmt0 to mgmt switches', () => {
    const p = standardProject();
    run(p);
    expect(p.connections.filter((c) => c.category === 'replication')).toHaveLength(4);
    const swMgmt = p.connections.filter((c) => c.category === 'mgmt' && c.a.portId === 'mgmt0');
    // Only the FC switches by default; Ethernet switch mgmt is opt-in.
    expect(swMgmt.map((c) => p.devices.find((d) => d.id === c.a.deviceId)?.role).sort()).toEqual(['fc', 'fc']);
  });

  it('cables Ethernet switch mgmt0 only when dataSwitchMgmt is on', () => {
    const p = standardProject();
    run(p, { dataSwitchMgmt: true });
    expect(p.connections.filter((c) => c.category === 'mgmt' && c.a.portId === 'mgmt0')).toHaveLength(4);
    const q = standardProject();
    run(q, { switchMgmt: false });
    expect(q.connections.filter((c) => c.category === 'mgmt' && c.a.portId === 'mgmt0')).toHaveLength(0);
  });

  it('produces a project with no validation errors', () => {
    const p = standardProject();
    run(p);
    const errors = validateProject(p).filter((i) => i.severity === 'error');
    expect(errors).toEqual([]);
  });

  it('uses FC patch panels when there are no FC switches', () => {
    const p = emptyProject();
    p.devices = [createCatalogDevice('pp-24lc', 'PP-A', 42), createCatalogDevice('pp-24lc', 'PP-B', 41), pureFromFixture('fa-x70r4-fc', 'ARRAY', 30)];
    run(p);
    const fc = p.connections.filter((c) => c.category === 'fc');
    expect(fc).toHaveLength(12);
    for (const c of fc) {
      expect(c.b.optic).toBeNull();
      expect(c.cable).toBe('lc-om4');
    }
    expect(validateProject(p).filter((i) => i.severity === 'error')).toEqual([]);
  });

  it('keeps user-edited connections and never reuses their ports', () => {
    const p = standardProject();
    run(p);
    const first = p.connections.find((c) => c.category === 'fc')!;
    first.auto = false;
    first.b.portId = 'fc1/40';
    run(p);
    expect(p.connections.find((c) => c.id === first.id)).toBeDefined();
    const sameTarget = p.connections.filter((c) => c.b.deviceId === first.b.deviceId && c.b.portId === 'fc1/40');
    expect(sameTarget).toHaveLength(1);
    const fromSource = p.connections.filter((c) => c.a.deviceId === first.a.deviceId && c.a.portId === first.a.portId);
    expect(fromSource).toHaveLength(1);
  });
});

describe('autoCable - Ethernet', () => {
  it('cables SFP data ports into SFP28 ports', () => {
    const p = standardProject('fa-x70r4-eth');
    run(p);
    const eth = p.connections.filter((c) => c.category === 'eth');
    expect(eth).toHaveLength(8);
    expect(eth.every((c) => c.b.lane === undefined && c.cable === 'lc-om4')).toBe(true);
    expect(validateProject(p).filter((i) => i.severity === 'error')).toEqual([]);
  });

  it('uses 4x breakouts on a QSFP-only switch, matching the shipped 10G optics', () => {
    const p = standardProject('fa-x70r4-eth', { dataModel: 'eth-32x100g' });
    run(p);
    const eth = p.connections.filter((c) => c.category === 'eth' || c.category === 'replication');
    expect(eth).toHaveLength(12);
    for (const c of eth) {
      expect(c.b.lane).toBeGreaterThanOrEqual(1);
      expect(c.cable).toBe('mpo12-4lc-om4');
      // Pure ships 10G SFPs in these ports, so the trunk is a 40G-SR4 (4x10G).
      expect(c.a.optic).toBe('sfp-10g-sr');
      expect(c.b.optic).toBe('qsfp-40g-sr4');
    }
    // 6 links per switch at 4 lanes per QSFP port = 2 trunk ports per switch.
    const ports = new Set(eth.map((c) => `${c.b.deviceId}/${c.b.portId}`));
    expect(ports.size).toBe(4);
    expect(validateProject(p).filter((i) => i.severity === 'error')).toEqual([]);
  });

  it('uses DAC breakouts when DAC media is selected', () => {
    const p = standardProject('fa-x70r4-eth', { dataModel: 'eth-32x100g' });
    run(p, { dataMedia: 'dac' });
    const eth = p.connections.filter((c) => c.category === 'eth');
    expect(eth.length).toBe(8);
    expect(eth.every((c) => c.cable === 'dac-qsfp-4sfp-10g' && c.a.optic === null && c.b.optic === null)).toBe(true);
    expect(validateProject(p).filter((i) => i.severity === 'error')).toEqual([]);
  });
});

describe('autoCable - breakout grouping', () => {
  it('never mixes lane speeds on one breakout trunk', () => {
    const p = standardProject('fa-x70r4-eth', { dataModel: 'eth-32x100g' });
    // Make the data ports 25G-shipped while replication stays 10G.
    const arr = p.devices.find((d) => d.kind === 'pure')!;
    for (const port of arr.ports) if (port.services[0] === 'data' && port.cage === 'sfp') port.shippedOpticSpeed = '25g';
    run(p);
    const byTrunk = new Map<string, Set<string>>();
    for (const c of p.connections.filter((x) => x.b.lane !== undefined)) {
      const k = `${c.b.deviceId}/${c.b.portId}`;
      byTrunk.set(k, (byTrunk.get(k) ?? new Set()).add(c.b.optic ?? ''));
    }
    for (const optics of byTrunk.values()) expect(optics.size).toBe(1);
    expect(validateProject(p).filter((i) => i.severity === 'error')).toEqual([]);
  });
});

describe('autoCable - shelves and FlashBlade', () => {
  it('cables chassis shelf ports to the shelf', () => {
    const p = standardProject('fa-x70r4-shelf');
    run(p);
    const shelf = p.connections.filter((c) => c.category === 'shelf');
    expect(shelf.map((c) => [c.a.portId, c.b.portId]).sort()).toEqual([
      ['ct0.eth0', 'shelf1.ct0.eth0'],
      ['ct0.eth1', 'shelf1.ct0.eth1'],
      ['ct1.eth0', 'shelf1.ct1.eth0'],
      ['ct1.eth1', 'shelf1.ct1.eth1'],
    ]);
    expect(shelf.every((c) => c.cable === 'dac-qsfp28-100g')).toBe(true);
  });

  it('cables FlashBlade FM data ports to the data switches', () => {
    const p = standardProject('fb-s200r2', { dataModel: 'eth-32x100g' });
    run(p);
    const eth = p.connections.filter((c) => c.category === 'eth');
    expect(eth).toHaveLength(8);
    expect(eth.every((c) => c.b.lane === undefined && c.cable === 'mpo12-om4')).toBe(true);
    const mgmt = p.connections.filter((c) => c.category === 'mgmt' && c.a.portId.startsWith('fm'));
    expect(mgmt.map((c) => c.a.portId)).toEqual(['fm0.eth5', 'fm1.eth5']);
    expect(validateProject(p).filter((i) => i.severity === 'error')).toEqual([]);
  });

  it('cables FlashBlade with XFMs: FM -> XFM uplinks, XFM cross-connects, XFM data -> switches', () => {
    const p = standardProject('fb-s200r2-xfm', { dataModel: 'eth-32x100g' });
    run(p);
    const up = p.connections.filter((c) => c.category === 'uplink');
    const fmToXfm = up.filter((c) => c.a.portId.startsWith('fm'));
    expect(fmToXfm).toHaveLength(8);
    expect(new Set(fmToXfm.map((c) => c.b.portId.split('.')[0]))).toEqual(new Set(['xfm0', 'xfm1']));
    const cross = up.filter((c) => c.a.portId.startsWith('xfm'));
    expect(cross).toHaveLength(2);
    const eth = p.connections.filter((c) => c.category === 'eth');
    expect(eth.every((c) => c.a.portId.startsWith('xfm'))).toBe(true);
    expect(eth).toHaveLength(16);
    expect(validateProject(p).filter((i) => i.severity === 'error')).toEqual([]);
  });

  it('reports when switches run out of ports', () => {
    const p = emptyProject();
    p.devices = [
      createCatalogDevice('fc-24x32g', 'FC-A', 42),
      pureFromFixture('fa-x70r4-fc', 'A1', 30),
      pureFromFixture('fa-x70r4-fc', 'A2', 26),
      pureFromFixture('fa-x70r4-fc', 'A3', 22),
    ];
    const r = run(p);
    expect(p.connections.filter((c) => c.category === 'fc')).toHaveLength(24);
    expect(r.notes.length).toBe(12);
  });
});
