import { describe, expect, it } from 'vitest';
import { buildFaUrl, jsonUrl, parsePureUrl, PureUrlError, withFace } from './url';

const API = 'https://61fuj0h54e.execute-api.us-east-1.amazonaws.com/default/rackdiagram';

describe('parsePureUrl', () => {
  it('normalizes a share URL to the back face and strips output flags', () => {
    const r = parsePureUrl(`${API}?model=fa-x70r4&protocol=fc&face=front&datapacks=63&json=True&vssx=True&individual&ports=TRUE`);
    const u = new URL(r.url);
    expect(u.searchParams.get('face')).toBe('back');
    expect(u.searchParams.has('json')).toBe(false);
    expect(u.searchParams.has('vssx')).toBe(false);
    expect(u.searchParams.has('individual')).toBe(false);
    expect(u.searchParams.has('ports')).toBe(false);
    expect(u.searchParams.get('datapacks')).toBe('63');
    expect(r.model).toBe('fa-x70r4');
    expect(r.family).toBe('fa');
    expect(r.notes.length).toBe(2);
  });

  it('accepts a bare query string', () => {
    const r = parsePureUrl('model=fb-s200r2&no_of_blades=10');
    expect(r.family).toBe('fb');
    expect(r.url.startsWith(API)).toBe(true);
  });

  it('rejects input without a model', () => {
    expect(() => parsePureUrl('https://example.com/?foo=1')).toThrow(PureUrlError);
    expect(() => parsePureUrl('')).toThrow(PureUrlError);
  });

  it('derives face and json URLs', () => {
    const r = parsePureUrl(`${API}?model=fa-x70r4&protocol=fc`);
    expect(new URL(withFace(r.url, 'front')).searchParams.get('face')).toBe('front');
    const j = new URL(jsonUrl(r.url, 'rear'));
    expect(j.searchParams.get('json')).toBe('True');
    expect(j.searchParams.get('face')).toBe('back');
  });

  it('builds FA URLs from quick-build options', () => {
    const u = new URL(buildFaUrl({ model: 'fa-x50r4', protocol: 'eth', addoncards: '2eth100, 4fc' }));
    expect(u.searchParams.get('model')).toBe('fa-x50r4');
    expect(u.searchParams.get('addoncards')).toBe('2eth100,4fc');
    expect(u.searchParams.has('datapacks')).toBe(false);
  });
});
