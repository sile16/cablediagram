import { describe, expect, it } from 'vitest';
import { emptyProject } from '../model/factory';
import { PROJECT_VERSION } from '../model/types';
import { parseProject, ProjectFormatError, serializeProject } from './persistence';

const saved = () => JSON.parse(serializeProject(emptyProject()));

describe('parseProject', () => {
  it('round-trips a saved project', () => {
    const p = emptyProject();
    expect(parseProject(JSON.parse(serializeProject(p)))).toEqual(p);
  });

  it('refuses other versions', () => {
    expect(() => parseProject({ ...saved(), version: 1 })).toThrow(ProjectFormatError);
    expect(() => parseProject({ ...saved(), version: PROJECT_VERSION + 1 })).toThrow(/newer version/);
  });

  it('defaults new auto options', () => {
    const old = saved();
    delete old.autoOptions.dataSwitchMgmt;
    expect(parseProject(old).autoOptions.dataSwitchMgmt).toBe(false);
  });

  it('keeps valid rack fields and drops invalid ones', () => {
    const base = saved();
    base.racks = [{ id: 'r1', name: 'R1', heightRu: 42, widthMm: 600, depthMm: 1200, x: 10, y: 20, rotation: 90 }];
    expect(parseProject(base).racks).toEqual(base.racks);
    base.racks = [{ id: 'r1', name: 'R1', heightRu: 42, widthMm: -5, depthMm: 'deep', x: 'a', y: 20, rotation: 45 }];
    expect(parseProject(base).racks).toEqual([{ id: 'r1', name: 'R1', heightRu: 42, x: 300, y: 20, rotation: 0 }]);
  });

  it('always has a rack, and moves devices with an unknown rack into the first one', () => {
    const base = saved();
    base.racks = [];
    base.devices = [
      { id: 'd1', name: 'x', role: 'other', kind: 'catalog', model: 'nope', rackId: 'gone', ru: 1, heightRu: 1, width: 100, portsFace: 'rear', ports: [] },
    ];
    const p = parseProject(base);
    expect(p.racks).toHaveLength(1);
    expect(p.devices[0]!.rackId).toBe(p.racks[0]!.id);
  });

  it('keeps trays with at least two valid points', () => {
    const base = saved();
    base.trays = [
      {
        id: 't1',
        name: 'T',
        points: [
          { x: 0, y: 0 },
          { x: 1000, y: 0 },
        ],
        heightMm: 2500,
        widthMm: 300,
      },
      { id: 't2', name: 'bad', points: [{ x: 0, y: 0 }], heightMm: 2500, widthMm: 300 },
    ];
    expect(parseProject(base).trays.map((t) => t.id)).toEqual(['t1']);
  });

  it('keeps zero cable slack', () => {
    expect(parseProject({ ...saved(), cableSlackM: 0 }).cableSlackM).toBe(0);
    expect(parseProject({ ...saved(), cableSlackM: -1 }).cableSlackM).toBeUndefined();
  });
});
