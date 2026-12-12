import { describe, expect, it } from 'vitest';
import { PRD_API } from '../pure/url';
import { incomingSource, parseIncomingHash } from './incoming';
import { DEFAULT_FORM, formToConfig, withNetworkFor } from './quickBuildPrefs';

describe('incoming purerackdiagram links', () => {
  it('reads #prd= and validates the host', () => {
    const url = `${PRD_API}?model=fa-x70r4&protocol=fc`;
    expect(parseIncomingHash(`#prd=${encodeURIComponent(url)}`)).toEqual({ url, options: [], newProject: false });
    expect(parseIncomingHash('#s=3z.abc')).toBeUndefined();
    expect(incomingSource({ url })).toMatch(/model=fa-x70r4.*face=back/);
    expect(incomingSource({ url: 'model=fb-s200r2' })).toContain(PRD_API);
    expect(() => incomingSource({ url: 'https://example.com/rackdiagram?model=fa-x70r4' })).toThrow(/not from purerackdiagram/);
  });

  it('reads build options and new=1 from the hash', () => {
    const url = `${PRD_API}?model=fa-x70r4&protocol=fc`;
    expect(parseIncomingHash(`#prd=${encodeURIComponent(url)}&dataModel=eth-32x100g&san=none&new=1`)).toEqual({
      url,
      options: [
        ['dataModel', 'eth-32x100g'],
        ['san', 'none'],
      ],
      newProject: true,
    });
    expect(parseIncomingHash(`#prd=${encodeURIComponent(url)}&new=0`)?.newProject).toBe(false);
    expect(parseIncomingHash(`#prd=${encodeURIComponent(url)}&new`)?.newProject).toBe(true);
  });
});

describe('Quick build network defaults', () => {
  const link = (q: string) => `${PRD_API}?${q}`;
  it('follows the storage in the link', () => {
    const fb = withNetworkFor(DEFAULT_FORM, link('model=fb-s200r2'));
    expect(fb).toMatchObject({ sanKind: 'none', dataModel: 'eth-32x100g' });
    expect(formToConfig(fb).san.kind).toBe('none');
    const eth = withNetworkFor(DEFAULT_FORM, link('model=fa-x70r4&protocol=eth'));
    expect(eth.sanKind).toBe('none');
    const fc = withNetworkFor(eth, link('model=fa-x70r4&protocol=fc'));
    expect(fc.sanKind).toBe('fc-switch');
  });

  it("keeps the user's choices when the storage kind is unchanged, and a chosen patch panel for FC", () => {
    const patched = { ...DEFAULT_FORM, sanKind: 'patch' as const };
    expect(withNetworkFor(patched, link('model=fa-x70r4&protocol=fc')).sanKind).toBe('patch');
    const custom = { ...withNetworkFor(DEFAULT_FORM, link('model=fa-x70r4&protocol=fc')), dataModel: 'eth-32x100g' };
    expect(withNetworkFor(custom, link('model=fa-x50r4&protocol=fc')).dataModel).toBe('eth-32x100g');
  });
});
