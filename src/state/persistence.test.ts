import { describe, expect, it } from 'vitest';
import { emptyProject } from '../model/factory';
import { parseProject, serializeProject } from './persistence';

describe('parseProject', () => {
  it('turns off cable channels for projects saved before the flush layout', () => {
    const old = JSON.parse(serializeProject(emptyProject()));
    old.view.cableChannels = true;
    delete old.view.rev;
    const p = parseProject(old);
    expect(p.view.cableChannels).toBe(false);
    expect(p.view.rev).toBe(2);
  });

  it('keeps cable channels when chosen under the current layout revision', () => {
    const cur = JSON.parse(serializeProject(emptyProject()));
    cur.view.cableChannels = true;
    expect(parseProject(cur).view.cableChannels).toBe(true);
  });

  it('defaults new auto options for older saves', () => {
    const old = JSON.parse(serializeProject(emptyProject()));
    delete old.autoOptions.dataSwitchMgmt;
    expect(parseProject(old).autoOptions.dataSwitchMgmt).toBe(false);
  });

  it('keeps valid rack dimensions and cable slack, and drops invalid ones', () => {
    const base = JSON.parse(serializeProject(emptyProject()));
    base.rack = { name: 'R1', heightRu: 42, widthMm: 600, depthMm: 1200, cableSlackM: 0 };
    expect(parseProject(base).rack).toEqual({ name: 'R1', heightRu: 42, widthMm: 600, depthMm: 1200, cableSlackM: 0 });
    base.rack = { name: 'R1', heightRu: 42, widthMm: -5, depthMm: 'deep', cableSlackM: Number.NaN };
    expect(parseProject(base).rack).toEqual({ name: 'R1', heightRu: 42 });
  });
});
