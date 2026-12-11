import { describe, expect, it } from 'vitest';
import { autoCable } from '../cabling/autocable';
import { orderLength } from '../cabling/lengths';
import { MM_PER_U, RACK_19_MM, rackDims } from '../model/physical';
import { standardProject } from '../test/helpers';
import { computeRack3D, key3d, pathLength } from './model3d';
import type { Project } from '../model/types';

function cabled(): Project {
  const p = standardProject();
  p.connections = autoCable(p).connections;
  return p;
}

describe('computeRack3D', () => {
  it('routes every connection from port to port with an orderable length', () => {
    const p = cabled();
    const m = computeRack3D(p);
    expect(m.routes).toHaveLength(p.connections.length);
    for (const r of m.routes) {
      const c = p.connections.find((x) => x.id === r.connId)!;
      const a = m.ports.get(key3d(c.a.deviceId, c.a.portId))!.pos;
      const b = m.ports.get(key3d(c.b.deviceId, c.b.portId))!.pos;
      expect(r.points[0]).toEqual(a);
      expect(r.points[r.points.length - 1]).toEqual(b);
      // Never shorter than a straight line, and the order length covers the routed length plus slack.
      expect(r.routedMm).toBeGreaterThanOrEqual(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) - 1e-6);
      expect(r.routedMm).toBeCloseTo(pathLength(r.points), 6);
      expect(r.lengthM).toBeGreaterThanOrEqual(r.neededM);
      expect(r.tooLong).toBe(false);
    }
  });

  it('keeps cables in a single rack to a few metres', () => {
    const m = computeRack3D(cabled());
    const max = Math.max(...m.routes.map((r) => r.lengthM));
    expect(max).toBeGreaterThanOrEqual(1);
    expect(max).toBeLessThanOrEqual(5);
  });

  it('mirrors rear-face ports: the left of a rear image is the right of the rack seen from the front', () => {
    const p = standardProject();
    const sw = p.devices.find((d) => d.name === 'DATA-SW-A')!;
    expect(sw.portsFace).toBe('rear');
    const m = computeRack3D(p);
    const first = sw.ports.reduce((a, b) => (b.x < a.x ? b : a));
    expect(m.ports.get(key3d(sw.id, first.id))!.pos.x).toBeGreaterThan(RACK_19_MM / 2);
  });

  it('places devices at their rack units on the right rails', () => {
    const p = standardProject();
    const m = computeRack3D(p);
    const dims = rackDims(p.rack);
    for (const d of p.devices) {
      const b = m.boxes.get(d.id)!;
      expect(b.y0).toBeCloseTo((d.ru - 1) * MM_PER_U);
      expect(b.y1 - b.y0).toBeCloseTo(d.heightRu * MM_PER_U);
      if (d.kind === 'pure') expect(b.z0).toBe(0);
      else expect(b.z1).toBeCloseTo(dims.railDepthMm);
    }
  });

  it('uses the per-connection length override and flags one that is too short', () => {
    const p = cabled();
    const c = p.connections[0]!;
    c.lengthM = 0.5;
    const r = computeRack3D(p).routes.find((x) => x.connId === c.id)!;
    expect(r.override).toBe(true);
    expect(r.lengthM).toBe(0.5);
    expect(r.tooLong).toBe(true);
  });

  it('routes through wider side managers in an 800 mm rack', () => {
    const p = cabled();
    const narrow = computeRack3D(p);
    p.rack.widthMm = 800;
    const wide = computeRack3D(p);
    expect(wide.channelX.left).toBeLessThan(narrow.channelX.left);
    expect(wide.channelX.right).toBeGreaterThan(narrow.channelX.right);
  });
});

describe('orderLength', () => {
  it('rounds up to the next standard length and flags runs beyond the longest', () => {
    expect(orderLength('fiber', 2.2)).toEqual({ lengthM: 3, tooLong: false });
    expect(orderLength('copper', 0.4)).toEqual({ lengthM: 0.5, tooLong: false });
    expect(orderLength('dac', 6)).toEqual({ lengthM: 5, tooLong: true });
    expect(orderLength('dac', 4, 3)).toEqual({ lengthM: 3, tooLong: true });
  });
});
