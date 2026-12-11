import { describe, expect, it } from 'vitest';
import { autoCable } from './autocable';
import { validateConnection, validateProject } from './validate';
import { standardProject } from '../test/helpers';
import { createCatalogDevice } from '../model/factory';
import { newRack } from '../model/racks';

function cabled() {
  const p = standardProject();
  p.connections = autoCable(p).connections;
  return p;
}

describe('validateConnection', () => {
  it('flags an optic that does not fit the cage', () => {
    const p = cabled();
    const c = p.connections.find((x) => x.category === 'fc')!;
    c.b.optic = 'qsfp-100g-sr4';
    const msgs = validateConnection(p, c)
      .map((f) => f.message)
      .join('\n');
    expect(msgs).toMatch(/does not fit a SFP cage/);
  });

  it('flags connector mismatch between optic and cable', () => {
    const p = cabled();
    const c = p.connections.find((x) => x.category === 'fc')!;
    c.cable = 'mpo12-om4';
    expect(validateConnection(p, c).some((f) => /MPO-12/.test(f.message))).toBe(true);
  });

  it('warns on fiber type mismatch and speed mismatch', () => {
    const p = cabled();
    const c = p.connections.find((x) => x.category === 'fc')!;
    c.cable = 'lc-os2';
    c.b.optic = 'fc-16g-sw';
    const f = validateConnection(p, c);
    expect(f.some((x) => x.severity === 'warning' && /MMF but/.test(x.message))).toBe(true);
    expect(f.some((x) => x.severity === 'warning' && /Speed mismatch/.test(x.message))).toBe(true);
  });

  it('flags RJ45 ports given an optic and protocol mismatch', () => {
    const p = cabled();
    const mgmt = p.connections.find((x) => x.category === 'mgmt')!;
    mgmt.a.optic = 'sfp-10g-sr';
    expect(validateConnection(p, mgmt).some((f) => /RJ45 port takes no optic/.test(f.message))).toBe(true);
  });

  it('requires the breakout lane on exactly one end', () => {
    const p = cabled();
    const c = p.connections.find((x) => x.category === 'replication')!;
    c.cable = 'mpo12-4lc-om4';
    expect(validateConnection(p, c).some((f) => /breakout lane/.test(f.message))).toBe(true);
  });
});

describe('validateProject', () => {
  it('detects two cables on one port', () => {
    const p = cabled();
    const [c1, c2] = p.connections.filter((x) => x.category === 'fc');
    c2!.b = { ...c1!.b };
    expect(validateProject(p).some((i) => /cables plugged into one port/.test(i.message))).toBe(true);
  });

  it('detects rack overlaps and duplicate names', () => {
    const p = cabled();
    p.devices[1]!.ru = 42;
    p.devices[1]!.name = p.devices[0]!.name;
    const msgs = validateProject(p)
      .map((i) => i.message)
      .join('\n');
    expect(msgs).toMatch(/overlaps/);
    expect(msgs).toMatch(/used more than once/);
  });
});

describe('multiple racks', () => {
  it('checks rack units per rack and flags racks that overlap on the floor', () => {
    const p = standardProject();
    const r2 = { ...newRack('Rack 2'), x: p.racks[0]!.x + 600 };
    p.racks.push(r2);
    // Same U as a device in rack 1, but in rack 2: no overlap.
    const sw = createCatalogDevice('eth-48x25g-8x100g', 'SPINE', 42, 'data', r2.id);
    p.devices.push(sw);
    expect(validateProject(p).filter((i) => /overlap/.test(i.message))).toEqual([]);
    r2.x = p.racks[0]!.x + 300;
    expect(validateProject(p).some((i) => i.message === 'Rack 1 and Rack 2 overlap on the floor plan.')).toBe(true);
  });
});

describe('physical fit', () => {
  it('flags a chassis deeper than the cabinet leaves room for', () => {
    const p = standardProject();
    const deep = () => validateProject(p).filter((i) => /mm deep/.test(i.message));
    expect(deep()).toEqual([]);
    p.racks[0]!.depthMm = 600;
    const fa = p.devices.find((d) => d.kind === 'pure')!;
    expect(deep().some((i) => i.deviceId === fa.id && i.message.includes('from its front rail to the rear door'))).toBe(true);
  });

  it('flags a tray that runs through the top of a rack', () => {
    const p = standardProject();
    const r = p.racks[0]!;
    p.trays.push({
      id: 't',
      name: 'Tray 1',
      points: [
        { x: r.x - 2000, y: r.y },
        { x: r.x + 2000, y: r.y },
      ],
      heightMm: 1500,
      widthMm: 300,
    });
    expect(validateProject(p).some((i) => i.rackId === r.id && /Tray 1 runs over Rack 1/.test(i.message))).toBe(true);
    p.trays[0]!.heightMm = 2600;
    expect(validateProject(p).some((i) => /runs over/.test(i.message))).toBe(false);
    // A tray beside the rack may be low.
    p.trays[0]!.heightMm = 1500;
    p.trays[0]!.points = p.trays[0]!.points.map((q) => ({ ...q, y: q.y + 2000 }));
    expect(validateProject(p).some((i) => /runs over/.test(i.message))).toBe(false);
  });
});
