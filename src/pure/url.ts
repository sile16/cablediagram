/**
 * purerackdiagram URLs.
 *
 * The purerackdiagram web UI "share" link is the API URL itself, e.g.
 *   https://<api>/default/rackdiagram?model=fa-x70r4&protocol=fc&face=back&datapacks=63
 * Adding `json=True` returns { image (base64 PNG or S3 link), ports, config, ... }.
 * Ports are only reported for face=back, so we normalize every source URL to the
 * rear face and derive the front-face URL from it.
 */

import type { Face } from '../model/types';

export const PRD_API: string =
  (import.meta.env?.VITE_PRD_API as string | undefined) ?? 'https://61fuj0h54e.execute-api.us-east-1.amazonaws.com/default/rackdiagram';

/** purerackdiagram's web UI, where storage systems are designed (its "Cable this rack" button links back here). */
export const PRD_UI: string = (import.meta.env?.VITE_PRD_UI as string | undefined) ?? 'https://sile16.github.io/purerackdiagram/ui/';

/** Params that control output format rather than the hardware; stripped from stored URLs. */
const OUTPUT_PARAMS = ['json', 'json_only', 'vssx', 'individual', 'ports', 'face'];

export interface ParsedPureUrl {
  /** Canonical rear-face URL to store. */
  url: string;
  model: string;
  family: 'fa' | 'fb';
  notes: string[];
}

export class PureUrlError extends Error {}

export function familyOf(model: string): 'fa' | 'fb' {
  return model.toLowerCase().startsWith('fb') ? 'fb' : 'fa';
}

/**
 * Accepts a purerackdiagram share/API URL (or a bare query string) and returns
 * a canonical rear-face URL. Throws PureUrlError with a user-facing message.
 */
export function parsePureUrl(input: string): ParsedPureUrl {
  const raw = input.trim();
  if (!raw) throw new PureUrlError('Paste a purerackdiagram share URL.');

  let url: URL;
  try {
    if (/^https?:\/\//i.test(raw)) {
      url = new URL(raw);
    } else {
      // Bare query string such as "model=fa-x70r4&protocol=fc"
      url = new URL(PRD_API);
      url.search = raw.replace(/^\?/, '');
    }
  } catch {
    throw new PureUrlError('That does not look like a URL.');
  }

  const model = url.searchParams.get('model');
  if (!model) {
    throw new PureUrlError('The URL has no "model" parameter. Use the image URL shown under the diagram in purerackdiagram.');
  }

  const notes: string[] = [];
  const face = url.searchParams.get('face');
  if (face && face.toLowerCase() !== 'back') {
    notes.push('The link was for the front face; ports come from the back face, and the front image is loaded too.');
  }
  if (url.searchParams.has('individual')) {
    notes.push('"individual" mode was removed; the device is loaded as one image.');
  }

  const kept = new URLSearchParams();
  for (const [k, v] of url.searchParams) {
    if (!OUTPUT_PARAMS.includes(k.toLowerCase())) kept.append(k, v);
  }
  kept.set('face', 'back');
  const canonical = `${url.origin}${url.pathname}?${kept.toString()}`;

  return { url: canonical, model: model.toLowerCase(), family: familyOf(model), notes };
}

/** Same hardware, other face. */
export function withFace(canonicalUrl: string, face: Face): string {
  const u = new URL(canonicalUrl);
  u.searchParams.set('face', face === 'rear' ? 'back' : 'front');
  return u.toString();
}

export function jsonUrl(canonicalUrl: string, face: Face): string {
  const u = new URL(withFace(canonicalUrl, face));
  u.searchParams.set('json', 'True');
  return u.toString();
}

/** Display name for a model string, e.g. "fa-x70r4" -> "FA-X70R4". */
export function modelDisplayName(model: string): string {
  return model.toUpperCase();
}
