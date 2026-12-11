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

  it('rejects multimode optics on single-mode fiber, and flags speed and optic-type mismatches', () => {
    const p = cabled();
    const c = p.connections.find((x) => x.category === 'fc')!;
    c.cable = 'lc-os2';
    c.b.optic = 'fc-16g-sw';
    const f = validateConnection(p, c);
    expect(f.some((x) => x.severity === 'error' && /needs multimode fiber but .* is single-mode/.test(x.message))).toBe(true);
    expect(f.some((x) => x.severity === 'warning' && /Speed mismatch/.test(x.message))).toBe(true);
    expect(f.some((x) => x.severity === 'error' && /Optics don't match/.test(x.message))).toBe(true);
  });

  it('requires the same optic type at both ends, and the breakout peer on a lane', () => {
    const p = cabled();
    const c = p.connections.find((x) => x.category === 'fc')!;
    expect(validateConnection(p, c).filter((x) => x.severity === 'error')).toEqual([]);
    c.cable = 'lc-os2';
    c.a.optic = 'fc-32g-lw';
    c.b.optic = 'fc-32g-sw';
    expect(validateConnection(p, c).some((x) => /Optics don't match: 32GFC LW at end A, 32GFC SW at end B/.test(x.message))).toBe(true);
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
  it('groups cables with no tray into one issue that still marks each cable, and says when trays exist but do not connect', () => {
    const p = cabled();
    const r2 = { ...newRack('Rack 2'), x: p.racks[0]!.x + 600 };
    p.racks.push(r2);
    const sw = p.devices.find((d) => d.name === 'DATA-SW-B')!;
    sw.rackId = r2.id;
    const cross = p.connections.filter((c) => c.a.deviceId === sw.id || c.b.deviceId === sw.id).map((c) => c.id);
    expect(cross.length).toBeGreaterThan(1);
    let tray = validateProject(p).filter((i) => /between racks/.test(i.message));
    expect(tray).toHaveLength(1);
    expect(tray[0]!.connectionIds).toEqual(expect.arrayContaining(cross));
    expect(tray[0]!.message).toMatch(/Add a tray/);
    // One tray over each rack, not joined: no route between them.
    const r1 = p.racks[0]!;
    p.racks[1]!.x = r1.x + 4000;
    const over = (x: number, id: string) => ({
      id,
      name: id,
      points: [
        { x: x - 400, y: r1.y },
        { x: x + 400, y: r1.y },
      ],
      heightMm: 2600,
      widthMm: 300,
    });
    p.trays.push(over(r1.x, 't1'), over(r1.x + 4000, 't2'));
    tray = validateProject(p).filter((i) => /between racks/.test(i.message));
    expect(tray[0]!.message).toMatch(/Extend or join the trays/);
  });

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

describe('reach and cable grade', () => {
  it('rejects an optic on a fiber grade it is not specified for', () => {
    const p = cabled();
    const c = p.connections.find((x) => x.category === 'fc')!;
    c.cable = 'lc-om2';
    expect(validateConnection(p, c).some((f) => f.severity === 'error' && /32G FC SW SFP28 is not specified over OM2/.test(f.message))).toBe(true);
  });

  it('warns when a cable is longer than the optic reaches on its grade', () => {
    const p = cabled();
    const c = p.connections.find((x) => x.category === 'fc')!;
    c.cable = 'lc-om3';
    const reach = () => validateProject(p).filter((i) => i.connectionId === c.id && /reach of/.test(i.message));
    expect(reach()).toEqual([]);
    c.lengthM = 80;
    expect(reach()[0]?.message).toMatch(/beyond the 70 m reach of 32GFC SW on OM3/);
    c.cable = 'lc-om4';
    expect(reach()).toEqual([]);
  });

  it('applies twisted-pair limits between RJ45 ports', () => {
    const p = cabled();
    const c = p.connections.find((x) => x.category === 'mgmt')!;
    c.cable = 'cat6';
    c.lengthM = 120;
    expect(validateProject(p).some((i) => i.connectionId === c.id && /beyond the 100 m reach of 1000BASE-T on Cat6/.test(i.message))).toBe(true);
  });
});
