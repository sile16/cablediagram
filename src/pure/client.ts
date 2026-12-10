/**
 * Fetches Pure devices from the purerackdiagram API and caches results.
 *
 * Images are 1-3 MB base64 PNGs, too large for localStorage, so they are cached
 * in IndexedDB keyed by the face-specific URL. Projects store only the URL and
 * normalized ports; images are re-hydrated from cache (or network) on load.
 */

import { get as idbGet, set as idbSet } from 'idb-keyval';
import type { Face, PortDef, PureSource } from '../model/types';
import { jsonUrl, parsePureUrl } from './url';
import { normalizePurePorts, pureScale, type RawPureResponse } from './normalize';

export interface PureImage {
  /** Object URL or data URL usable as an <image href>. */
  href: string;
  /** Data URL, needed for self-contained SVG/PNG export. */
  dataUrl: string;
  width: number;
  height: number;
}

export interface PureFetchResult {
  source: PureSource;
  ports: PortDef[];
  /** Device width in world units. */
  width: number;
  rear: PureImage;
  front?: PureImage;
  notes: string[];
}

interface CachedFace {
  dataUrl: string;
  width: number;
  height: number;
  raw: RawPureResponse;
}

const CACHE_PREFIX = 'prd:v1:';
const memory = new Map<string, Promise<CachedFace>>();

async function fetchWithTimeout(url: string, ms: number): Promise<Response> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(url, { signal: ctrl.signal });
  } finally {
    clearTimeout(t);
  }
}

async function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error ?? new Error('Could not read image.'));
    r.readAsDataURL(blob);
  });
}

async function loadFace(canonicalUrl: string, face: Face): Promise<CachedFace> {
  const key = CACHE_PREFIX + jsonUrl(canonicalUrl, face);
  const hit = memory.get(key);
  if (hit) return hit;

  const p = (async () => {
    try {
      const cached = await idbGet<CachedFace>(key);
      if (cached?.dataUrl) return cached;
    } catch {
      // IndexedDB unavailable (private mode etc.) - fall through to network.
    }

    let res: Response;
    try {
      res = await fetchWithTimeout(jsonUrl(canonicalUrl, face), 45_000);
    } catch (e) {
      const aborted = e instanceof DOMException && e.name === 'AbortError';
      throw new Error(
        aborted ? 'purerackdiagram did not respond in time. Try again in a moment.' : 'Could not reach purerackdiagram. Check your network connection.',
        { cause: e },
      );
    }
    const text = await res.text();
    let raw: RawPureResponse;
    try {
      raw = JSON.parse(text) as RawPureResponse;
    } catch {
      throw new Error(`purerackdiagram returned an unexpected response (HTTP ${res.status}).`);
    }
    if (raw.error) throw new Error(`purerackdiagram: ${raw.error}`);
    if (!res.ok) throw new Error(`purerackdiagram returned HTTP ${res.status}.`);

    let dataUrl: string;
    if (raw.image_type === 'link' && raw.image) {
      const img = await fetchWithTimeout(raw.image, 45_000);
      if (!img.ok) throw new Error('Could not download the diagram image from purerackdiagram.');
      dataUrl = await blobToDataUrl(await img.blob());
    } else if (raw.image) {
      dataUrl = `data:image/png;base64,${raw.image}`;
    } else {
      throw new Error('purerackdiagram returned no image for this configuration.');
    }
    const [width, height] = raw.image_size ?? [0, 0];
    const entry: CachedFace = { dataUrl, width, height, raw: { ...raw, image: null } };
    try {
      await idbSet(key, entry);
    } catch {
      // Cache is best effort.
    }
    return entry;
  })();

  memory.set(key, p);
  p.catch(() => memory.delete(key));
  return p;
}

const objectUrls = new Map<string, string>();

function toImage(face: CachedFace): PureImage {
  let href = objectUrls.get(face.dataUrl.slice(0, 256) + face.dataUrl.length);
  if (!href) {
    try {
      const comma = face.dataUrl.indexOf(',');
      const bin = atob(face.dataUrl.slice(comma + 1));
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      href = URL.createObjectURL(new Blob([bytes], { type: 'image/png' }));
    } catch {
      href = face.dataUrl;
    }
    objectUrls.set(face.dataUrl.slice(0, 256) + face.dataUrl.length, href);
  }
  return { href, dataUrl: face.dataUrl, width: face.width, height: face.height };
}

/** Load a Pure device (rear with ports; front image best-effort). */
export async function fetchPureDevice(input: string): Promise<PureFetchResult> {
  const parsed = parsePureUrl(input);
  const [rearRes, frontRes] = await Promise.allSettled([loadFace(parsed.url, 'rear'), loadFace(parsed.url, 'front')]);
  if (rearRes.status === 'rejected') throw rearRes.reason;
  const rear = rearRes.value;
  const ru = Number(rear.raw.config?.ru) || Math.max(1, Math.round(rear.height / 260));
  const scale = pureScale(rear.height, ru);
  const model = String(rear.raw.config?.model_str ?? parsed.model).toLowerCase();
  const ports = normalizePurePorts(rear.raw.ports ?? [], { family: parsed.family, model, scale });

  const notes = [...parsed.notes];
  let front: PureImage | undefined;
  if (frontRes.status === 'fulfilled') front = toImage(frontRes.value);
  else notes.push('The front image could not be loaded; the front view shows a placeholder.');
  if (ports.length === 0) notes.push('purerackdiagram reported no ports for this configuration.');

  const source: PureSource = {
    url: parsed.url,
    family: parsed.family,
    model,
    ru,
    rear: { width: rear.width, height: rear.height },
  };
  if (frontRes.status === 'fulfilled') {
    source.front = { width: frontRes.value.width, height: frontRes.value.height };
  }

  return { source, ports, width: Math.round(rear.width * scale), rear: toImage(rear), front, notes };
}

/** Images for an already-placed device (re-hydration after reload / share link). */
export async function loadPureImages(source: PureSource): Promise<{ rear?: PureImage; front?: PureImage }> {
  const [r, f] = await Promise.allSettled([loadFace(source.url, 'rear'), loadFace(source.url, 'front')]);
  return {
    rear: r.status === 'fulfilled' ? toImage(r.value) : undefined,
    front: f.status === 'fulfilled' ? toImage(f.value) : undefined,
  };
}
