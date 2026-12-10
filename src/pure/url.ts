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

export interface FaBuildParams {
  model: string;
  protocol: 'fc' | 'eth';
  datapacks?: string;
  addoncards?: string;
}

export function buildFaUrl(p: FaBuildParams): string {
  const q = new URLSearchParams();
  q.set('model', p.model);
  q.set('protocol', p.protocol);
  q.set('face', 'back');
  if (p.datapacks?.trim()) q.set('datapacks', p.datapacks.trim());
  if (p.addoncards?.trim()) q.set('addoncards', p.addoncards.trim().replace(/\s+/g, ''));
  return `${PRD_API}?${q.toString()}`;
}

export interface FbBuildParams {
  model: string;
  blades: number;
  dfmCount: number;
  dfmSize: string;
  xfm: boolean;
}

export function buildFbUrl(p: FbBuildParams): string {
  const q = new URLSearchParams();
  q.set('model', p.model);
  q.set('face', 'back');
  q.set('no_of_blades', String(p.blades));
  q.set('no_of_drives_per_blade', String(p.dfmCount));
  q.set('drive_size', p.dfmSize);
  if (p.xfm) {
    q.set('xfm', 'TRUE');
    q.set('xfm_model', '8400');
  }
  return `${PRD_API}?${q.toString()}`;
}

/** Model lists mirror purerackdiagram's UI (ui/CONFIG.js). Current generations first. */
export const FA_MODELS: { group: string; models: string[] }[] = [
  {
    group: 'FlashArray//X',
    models: [
      'fa-x20r5',
      'fa-x50r5',
      'fa-x70r5',
      'fa-x90r5',
      'fa-x20r4b',
      'fa-x50r4b',
      'fa-x70r4b',
      'fa-x90r4b',
      'fa-x20r4',
      'fa-x50r4',
      'fa-x70r4',
      'fa-x90r4',
      'fa-rx20',
    ],
  },
  { group: 'FlashArray//XL', models: ['fa-xl130r5', 'fa-xl170r5', 'fa-xl190r5', 'fa-xl130r1', 'fa-xl170r1'] },
  {
    group: 'FlashArray//C',
    models: ['fa-c50r5', 'fa-c70r5', 'fa-c90r5', 'fa-c50r4b', 'fa-c70r4b', 'fa-c90r4b', 'fa-c50r4', 'fa-c70r4', 'fa-c90r4', 'fa-rc20', 'fa-c20'],
  },
  { group: 'FlashArray//E', models: ['fa-Er1b', 'fa-Er1'] },
  {
    group: 'Previous generations',
    models: [
      'fa-x10r3',
      'fa-x20r3',
      'fa-x50r3',
      'fa-x70r3',
      'fa-x90r3',
      'fa-c40r3',
      'fa-c60r3',
      'fa-x10r2',
      'fa-x20r2',
      'fa-x50r2',
      'fa-x70r2',
      'fa-x90r2',
      'fa-m10r2',
      'fa-m20r2',
      'fa-m50r2',
      'fa-m70r2',
    ],
  },
];

export const FB_MODELS: string[] = ['fb-s200r2', 'fb-s500r2', 'fb-s100r1', 'fb-s200r1', 'fb-s500r1', 'fb-er2', 'fb-er1', 'fb-e'];

export const FA_ADDON_CARDS = ['2fc', '4fc', '2ethbaset', '2eth', '2eth25roce', '4eth25', '2eth40', '2eth100', '2eth100roce', '2eth200roce'];

/** Display name for a model string, e.g. "fa-x70r4" -> "FA-X70R4". */
export function modelDisplayName(model: string): string {
  return model.toUpperCase();
}
