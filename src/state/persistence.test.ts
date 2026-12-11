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
});
