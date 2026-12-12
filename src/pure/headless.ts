/**
 * Ports-only fetch from the purerackdiagram API, for the command-line tool and
 * other headless use: no images, no IndexedDB, no DOM. The app hydrates the
 * images later from the stored URL when the project is opened.
 */

import type { PureFetchResult, PureImage } from './client';
import { normalizePurePorts, pureScale, type RawPureResponse } from './normalize';
import { jsonUrl, parsePureUrl } from './url';

export type FetchLike = (url: string, init?: { signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>;

/** Fetch a Pure system's ports (and size) from purerackdiagram without its images. */
export async function fetchPurePorts(input: string, fetchImpl: FetchLike = fetch, timeoutMs = 45_000): Promise<PureFetchResult> {
  const parsed = parsePureUrl(input);
  const url = new URL(jsonUrl(parsed.url, 'rear'));
  url.searchParams.set('json_only', 'True');

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let status: number;
  let ok: boolean;
  let text: string;
  try {
    const res = await fetchImpl(url.toString(), { signal: ctrl.signal });
    status = res.status;
    ok = res.ok;
    text = await res.text();
  } catch (e) {
    const aborted = e instanceof Error && e.name === 'AbortError';
    throw new Error(
      aborted ? 'purerackdiagram did not respond in time. Try again in a moment.' : 'Could not reach purerackdiagram. Check the network connection.',
      {
        cause: e,
      },
    );
  } finally {
    clearTimeout(timer);
  }
  let raw: RawPureResponse;
  try {
    raw = JSON.parse(text) as RawPureResponse;
  } catch {
    throw new Error(`purerackdiagram returned an unexpected response (HTTP ${status}).`);
  }
  if (raw.error) throw new Error(`purerackdiagram: ${raw.error}`);
  if (!ok) throw new Error(`purerackdiagram returned HTTP ${status}.`);

  const [width, height] = raw.image_size ?? [0, 0];
  const ru = Number(raw.config?.ru) || Math.max(1, Math.round(height / 260));
  const scale = pureScale(height, ru);
  const model = String(raw.config?.model_str ?? parsed.model).toLowerCase();
  const ports = normalizePurePorts(raw.ports ?? [], { family: parsed.family, model, scale });
  const notes = [...parsed.notes];
  if (ports.length === 0) notes.push('purerackdiagram reported no ports for this configuration.');
  const noImage: PureImage = { href: '', dataUrl: '', width, height };
  return {
    source: { url: parsed.url, family: parsed.family, model, ru, rear: { width, height } },
    ports,
    width: Math.round(width * scale),
    rear: noImage,
    notes,
  };
}
