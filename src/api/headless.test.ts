import { describe, expect, it } from 'vitest';
import { fixtureFetcher, fixtureLink } from '../test/fixtureFetch';
import { parseShareHash } from '../state/share';
import { buildProject, BuildOptionsError, cablingOptions, catalogList, projectReport, reportText, shareLinks } from './headless';
import { agentGuide } from './guide';
import { BUILD_OPTIONS } from './options';

describe('headless build and report', () => {
  it('builds a cabled FlashArray rack with options and reports it', async () => {
    const fetcher = fixtureFetcher('fa-x70r4-fc');
    const { project } = await buildProject(
      fixtureLink('fa-x70r4-fc'),
      [
        ['dataModel', 'eth-32x100g'],
        ['san', 'patch'],
        ['cableRoute', 'underfloor'],
      ],
      fetcher,
    );
    expect(fetcher.calls).toBe(1);
    expect(project.cableRoute).toBe('underfloor');
    const report = projectReport(project);
    expect(report.summary.errors).toBe(0);
    expect(report.summary.cables).toBeGreaterThan(10);
    expect(report.devices.map((d) => d.model)).toEqual(expect.arrayContaining(['eth-32x100g', 'pp-24lc', 'fa-x70r4']));
    expect(report.devices.some((d) => d.role === 'fc')).toBe(false);
    expect(report.portMap.every((r) => r.aDevice && r.bDevice && r.cable)).toBe(true);
    expect(report.bom.some((l) => l.kind === 'Cable')).toBe(true);
    expect(reportText(report)).toMatch(/0 errors/);
  });

  it('follows the storage: FlashBlade gets no SAN', async () => {
    const { project } = await buildProject(fixtureLink('fb-s200r2'), [], fixtureFetcher('fb-s200r2'));
    const report = projectReport(project);
    expect(report.summary.errors).toBe(0);
    expect(report.devices.some((d) => d.role === 'fc' || d.role === 'patch')).toBe(false);
  });

  it('builds just the network with no storage, cabling the switch management ports', async () => {
    const fetcher = fixtureFetcher('fa-x70r4-fc');
    const { project } = await buildProject('none', [['cableManagers', 'true']], fetcher);
    expect(fetcher.calls).toBe(0);
    const report = projectReport(project);
    expect(report.summary.errors).toBe(0);
    expect(report.devices.some((d) => d.role === 'array')).toBe(false);
    expect(report.devices.filter((d) => d.role === 'mgmt')).toHaveLength(2);
    expect(report.devices.filter((d) => d.role === 'data')).toHaveLength(2);
    // No storage means no FC hosts, so no SAN unless asked for.
    expect(report.devices.some((d) => d.role === 'fc')).toBe(false);
    expect(report.devices.some((d) => d.model === 'hcm-1u')).toBe(true);
    expect(report.summary.cables).toBeGreaterThan(0);
    expect(report.portMap.every((r) => r.aDevice.startsWith('MGMT') || r.bDevice.startsWith('MGMT'))).toBe(true);

    const withSan = await buildProject('', [['san', 'fc-switch']], fetcher);
    expect(projectReport(withSan.project).devices.filter((d) => d.role === 'fc')).toHaveLength(2);
  });

  it('rejects bad options before fetching', async () => {
    const fetcher = fixtureFetcher('fa-x70r4-fc');
    await expect(buildProject(fixtureLink('fa-x70r4-fc'), [['dataModel', 'nope']], fetcher)).rejects.toBeInstanceOf(BuildOptionsError);
    expect(fetcher.calls).toBe(0);
  });

  it('applies only cabling options to an existing project', async () => {
    const { project } = await buildProject(fixtureLink('fa-x70r4-fc'), [], fixtureFetcher('fa-x70r4-fc'));
    expect(cablingOptions(project, [['fiber', 'om3']]).auto.fiber).toBe('om3');
    expect(() => cablingOptions(project, [['dataModel', 'eth-32x100g']])).toThrow(BuildOptionsError);
  });

  it('makes share links that open the project', async () => {
    const { project } = await buildProject(fixtureLink('fb-s200r2'), [], fixtureFetcher('fb-s200r2'));
    const links = (await shareLinks(project, 'https://example.test/app/#old'))!;
    expect(links.edit.startsWith('https://example.test/app/#s=')).toBe(true);
    expect(links.view.startsWith('https://example.test/app/#view&s=')).toBe(true);
    expect(parseShareHash(new URL(links.view).hash)).toBeTruthy();
  });

  it('lists models and documents every option in the guide', () => {
    expect(catalogList('data').every((m) => m.roles.includes('data'))).toBe(true);
    const guide = agentGuide('https://example.test/app');
    expect(guide).toContain('https://example.test/app/cablediagram.mjs');
    for (const o of BUILD_OPTIONS) expect(guide).toContain(`| ${o.name} |`);
    for (const m of catalogList()) expect(guide).toContain(`- ${m.id}:`);
  });
});
