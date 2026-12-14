/**
 * A favicon per main tab, so browser tabs show which view is open. Same palette as
 * public/favicon.svg (the Rack diagram icon, also the one before start-up).
 */

import type { MainView } from '../state/store';

const DARK = '#2d3748';
const ORANGE = '#fe5000';
const TEAL = '#00b2a9';

const ICONS: Record<MainView, string> = {
  // Two rack units with cables between them.
  diagram: `<rect x="3" y="5" width="26" height="8" rx="1.5" fill="${DARK}"/><rect x="3" y="19" width="26" height="8" rx="1.5" fill="${DARK}"/><path d="M8 13 C8 17, 24 15, 24 19" stroke="${ORANGE}" stroke-width="2.5" fill="none"/><path d="M14 13 C14 16, 11 16, 11 19" stroke="${TEAL}" stroke-width="2.5" fill="none"/>`,
  // Racks seen from above, joined by an overhead tray.
  floor: `<rect x="2" y="2" width="28" height="28" rx="3" fill="none" stroke="${DARK}" stroke-width="2"/><rect x="6" y="17" width="7" height="9" rx="1" fill="${DARK}"/><rect x="19" y="17" width="7" height="9" rx="1" fill="${DARK}"/><path d="M9.5 17 V10 H22.5 V17" stroke="${ORANGE}" stroke-width="2.5" fill="none"/><circle cx="16" cy="10" r="2" fill="${TEAL}"/>`,
  // A rack cabinet as a cube.
  '3d': `<path d="M16 3 L28 9 V23 L16 29 L4 23 V9 Z" fill="${DARK}"/><path d="M16 3 L28 9 L16 15 L4 9 Z" fill="#4a5568"/><path d="M16 15 V29" stroke="#1a202c" stroke-width="1.2"/><path d="M7 14 L13 17 M7 18 L13 21" stroke="${TEAL}" stroke-width="2"/><path d="M19 17 L25 14 M19 21 L25 18" stroke="${ORANGE}" stroke-width="2"/>`,
  // A table of port pairs.
  portmap: `<rect x="3" y="4" width="26" height="24" rx="2.5" fill="${DARK}"/><path d="M3 11 H29 M3 17.5 H29 M3 24 H29" stroke="#4a5568" stroke-width="1.2"/><circle cx="8" cy="14.2" r="2" fill="${TEAL}"/><circle cx="8" cy="20.8" r="2" fill="${TEAL}"/><path d="M11 14.2 H21 M11 20.8 H21" stroke="${ORANGE}" stroke-width="2"/><circle cx="24" cy="14.2" r="2" fill="${TEAL}"/><circle cx="24" cy="20.8" r="2" fill="${TEAL}"/><rect x="3" y="4" width="26" height="7" rx="2.5" fill="#4a5568"/>`,
  // A clipboard list.
  bom: `<rect x="5" y="4" width="22" height="26" rx="2.5" fill="${DARK}"/><rect x="11" y="2" width="10" height="5" rx="1.5" fill="${ORANGE}"/><path d="M10 13 H22 M10 18.5 H22 M10 24 H18" stroke="#e2e8f0" stroke-width="2" stroke-linecap="round"/>`,
  // A warning sign.
  issues: `<path d="M16 3 L30 28 H2 Z" fill="${ORANGE}" stroke="${ORANGE}" stroke-width="2" stroke-linejoin="round"/><path d="M16 11 V19" stroke="#fff" stroke-width="3" stroke-linecap="round"/><circle cx="16" cy="23.5" r="1.8" fill="#fff"/>`,
};

export function faviconSvg(view: MainView): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">${ICONS[view]}</svg>`;
}

export function faviconHref(view: MainView): string {
  return `data:image/svg+xml,${encodeURIComponent(faviconSvg(view))}`;
}

/** Point the page's icon link at the icon for `view`. */
export function setFavicon(view: MainView): void {
  let link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  if (!link) {
    link = document.createElement('link');
    link.rel = 'icon';
    document.head.appendChild(link);
  }
  link.type = 'image/svg+xml';
  link.href = faviconHref(view);
}
