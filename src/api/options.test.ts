import { describe, expect, it } from 'vitest';
import { DEFAULT_CABLE_SLACK_M } from '../model/physical';
import { DEFAULT_AUTO_OPTIONS } from '../model/types';
import { DEFAULT_FORM } from '../state/quickBuildPrefs';
import { applyBuildOptions, BUILD_OPTIONS, normalizeOptionName, optionEntries, PROJECT_FILE_OPTIONS } from './options';

describe('build options', () => {
  it('applies names case-insensitively and in kebab-case', () => {
    const r = applyBuildOptions(
      [
        ['data-model', 'eth-32x100g'],
        ['SAN', 'patch'],
        ['rackheight', '48'],
        ['cableManagers', 'yes'],
        ['dataMedia', 'DAC'],
        ['cableRoute', 'underfloor'],
        ['slack', '1.5'],
      ],
      DEFAULT_FORM,
    );
    expect(r.errors).toEqual([]);
    expect(r.form).toMatchObject({ dataModel: 'eth-32x100g', sanKind: 'patch', rackHeight: 48, cableManagers: true });
    expect(r.form.auto.dataMedia).toBe('dac');
    expect(r.settings).toEqual({ cableRoute: 'underfloor', cableSlackM: 1.5 });
    expect(DEFAULT_FORM.dataModel).toBe('eth-48x25g-8x100g');
  });

  it('reports every problem, and checks model ids by role', () => {
    const r = applyBuildOptions(
      [
        ['dataModel', 'fc-48x32g'],
        ['rackHeight', '99'],
        ['fiber', 'om1'],
        ['colour', 'red'],
        ['prd', 'x'],
      ],
      DEFAULT_FORM,
      ['prd'],
    );
    expect(r.errors).toHaveLength(4);
    expect(r.errors[0]).toMatch(/dataModel must be a data model id: .*eth-32x100g/);
    expect(r.errors.join(' ')).toMatch(/Unknown option "colour"/);
  });

  it('documents the real defaults', () => {
    const def = (name: string) => BUILD_OPTIONS.find((o) => o.name === name)!.default;
    expect(def('name')).toBe(DEFAULT_FORM.projectName);
    expect(def('rackHeight')).toBe(String(DEFAULT_FORM.rackHeight));
    expect(def('mgmtModel')).toBe(DEFAULT_FORM.mgmtModel);
    expect(def('fcModel')).toBe(DEFAULT_FORM.fcModel);
    expect(def('patchModel')).toBe(DEFAULT_FORM.patchModel);
    expect(def('dataModel').startsWith(DEFAULT_FORM.dataModel)).toBe(true);
    expect(def('dataMedia')).toBe(DEFAULT_AUTO_OPTIONS.dataMedia);
    expect(def('fiber')).toBe(DEFAULT_AUTO_OPTIONS.fiber);
    expect(def('copper')).toBe(DEFAULT_AUTO_OPTIONS.copper);
    expect(def('dataSwitchMgmt')).toBe(String(DEFAULT_AUTO_OPTIONS.dataSwitchMgmt));
    expect(def('slack')).toBe(String(DEFAULT_CABLE_SLACK_M));
  });

  it('names project-file options that exist, and converts object options', () => {
    for (const n of PROJECT_FILE_OPTIONS) expect(normalizeOptionName(n)).toBe(n);
    expect(optionEntries({ arrays: 2, cableManagers: true, fiber: undefined })).toEqual([
      ['arrays', '2'],
      ['cableManagers', 'true'],
    ]);
  });
});
