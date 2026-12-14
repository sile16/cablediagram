import { describe, expect, it } from 'vitest';
import { fixtureFetcher, fixtureLink } from '../test/fixtureFetch';
import { run, type Io } from './main';

function io(files: Record<string, string> = {}) {
  const out: string[] = [];
  const err: string[] = [];
  const t: Io & { out: (s: string) => void; stdout: () => string; stderr: () => string; files: Record<string, string> } = {
    out: (s) => void out.push(s),
    err: (s) => void err.push(s),
    readFile: async (p) => {
      if (!(p in files)) throw new Error(`ENOENT: ${p}`);
      return files[p]!;
    },
    writeFile: async (p, s) => void (files[p] = s),
    fetchPure: fixtureFetcher('fa-x70r4-fc'),
    stdout: () => out.join('\n'),
    stderr: () => err.join('\n'),
    files,
  };
  return t;
}

const link = fixtureLink('fa-x70r4-fc');

describe('command-line tool', () => {
  it('builds and prints the JSON report with links', async () => {
    const t = io();
    expect(await run(['build', link, '--dataModel', 'eth-32x100g'], t)).toBe(0);
    const report = JSON.parse(t.stdout());
    expect(report).toMatchObject({ app: 'cablediagram', reportFormat: 1, summary: { errors: 0 } });
    expect(report.links.edit).toMatch(/^https:\/\/sile16\.github\.io\/cablediagram\/#s=3/);
    expect(report.devices.some((d: { model: string }) => d.model === 'eth-32x100g')).toBe(true);
  });

  it('builds just the network with "none"', async () => {
    const t = io();
    expect(await run(['build', 'none', '--data', '1', '--format', 'summary'], t)).toBe(0);
    expect(t.stdout()).toMatch(/0 errors/);
    expect(t.stdout()).not.toMatch(/FA-|FB-/);
  });

  it('prints CSV and text formats', async () => {
    const t = io();
    expect(await run(['build', link, '--format', 'portmap'], t)).toBe(0);
    expect(t.stdout().split('\n')[0]).toMatch(/,/);
    const s = io();
    expect(await run(['build', link, '--format=summary', '--san', 'none'], s)).toBe(0);
    expect(s.stdout()).toMatch(/0 errors/);
  });

  it('reports a saved project file, re-cabled with cabling options', async () => {
    const t = io();
    expect(await run(['build', link, '--format', 'project', '--out', 'p.json'], t)).toBe(0);
    expect(t.stderr()).toMatch(/^Wrote p\.json\./);
    const r = io(t.files);
    expect(await run(['report', 'p.json', '--autocable', '--fiber', 'om3', '--format', 'json'], r)).toBe(0);
    expect(JSON.parse(r.stdout()).bom.some((l: { item: string; detail: string }) => /OM3/.test(l.item + l.detail))).toBe(true);
    const bad = io(t.files);
    expect(await run(['report', 'p.json', '--dataModel', 'eth-32x100g'], bad)).toBe(1);
    expect(bad.stderr()).toMatch(/Only cabling options/);
  });

  it('exits 1 with a message on bad input', async () => {
    const t = io();
    expect(await run(['build', link, '--bogus', '1', '--rackHeight', '7'], t)).toBe(1);
    expect(t.stderr()).toMatch(/Unknown option "bogus"/);
    expect(t.stderr()).toMatch(/rackHeight must be/);
    expect((t.fetchPure as ReturnType<typeof fixtureFetcher>).calls).toBe(0);
    expect(await run(['frobnicate'], io())).toBe(1);
    expect(await run([], io())).toBe(1);
    expect(await run(['report', 'missing.json'], io())).toBe(1);
  });

  it('lists models, options and the guide', async () => {
    const m = io();
    expect(await run(['models', '--role', 'fc', '--json'], m)).toBe(0);
    expect(JSON.parse(m.stdout()).every((x: { roles: string[] }) => x.roles.includes('fc'))).toBe(true);
    const o = io();
    expect(await run(['options'], o)).toBe(0);
    expect(o.stdout()).toMatch(/--dataModel </);
    const g = io();
    expect(await run(['guide', '--app-url', 'https://example.test/x/'], g)).toBe(0);
    expect(g.stdout()).toContain('curl -fsSLO https://example.test/x/cablediagram.mjs');
  });
});
