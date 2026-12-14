import { describe, expect, it } from 'vitest';
import type { MainView } from '../state/store';
import startupIcon from '../../public/favicon.svg?raw';
import { faviconHref, faviconSvg, setFavicon } from './favicon';

const VIEWS: MainView[] = ['diagram', 'floor', '3d', 'portmap', 'bom', 'issues'];

describe('favicons', () => {
  it('has a different icon for every main tab', () => {
    expect(new Set(VIEWS.map(faviconSvg)).size).toBe(VIEWS.length);
  });

  it('uses the start-up favicon for the rack diagram', () => {
    expect(faviconSvg('diagram')).toBe(startupIcon.trim());
  });

  it('points the page icon at the open tab', () => {
    document.head.innerHTML = '<link rel="icon" type="image/svg+xml" href="./favicon.svg" />';
    setFavicon('bom');
    const links = document.querySelectorAll<HTMLLinkElement>('link[rel="icon"]');
    expect(links).toHaveLength(1);
    expect(links[0]!.getAttribute('href')).toBe(faviconHref('bom'));
  });
});
