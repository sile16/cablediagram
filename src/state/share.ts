/**
 * Full-state share links.
 *
 * A link carries the whole project in its URL fragment (never sent to a server):
 *
 *   #s=2z.<base64url(deflate-raw(json))>        edit link: opens an editable copy
 *   #view&s=2z.<...>                            view-only link
 *
 * "2" is the packed-format version, the next letter the codec: `z` = deflate-raw
 * + base64url (CompressionStream), `l` = lz-string (fallback for browsers
 * without CompressionStream). The packed JSON (format 2) keeps everything,
 * including Pure port lists, so a link opens without calling purerackdiagram for
 * ports. It stays compact by:
 *  - dropping catalog port lists that regenerate identically from the model,
 *  - storing ports as rows against a shared key table,
 *  - referring to devices by index and re-creating device / connection ids,
 *  - storing view settings and auto-cabling options as a diff against the
 *    format's frozen defaults (not the app's current defaults, so a link means
 *    the same thing after defaults change).
 * Fields this module doesn't know about are carried in `x` objects, so newer
 * model fields survive a round trip.
 *
 * Legacy `#p=` links (lz-string JSON without Pure ports) are still read.
 */

import { compressToEncodedURIComponent, decompressFromEncodedURIComponent } from 'lz-string';
import { catalogModel, layoutCatalogModel } from '../catalog/devices';
import { RACK_WIDTH, type Connection, type Device, type Endpoint, type PortDef, type Project, type PureSource } from '../model/types';
import { decodeShare, parseProject, ProjectFormatError } from './persistence';

export type ShareMode = 'edit' | 'view';
export type ShareCodec = 'deflate' | 'lz';

/** Links longer than this are not offered: chat and mail clients truncate them and some browsers refuse them. */
export const SHARE_LINK_MAX_CHARS = 32 * 1024;
/** Links longer than this work but may be cut off by some apps; the Share dialog says so. */
export const SHARE_LINK_WARN_CHARS = 8 * 1024;
/** Human-readable link length, e.g. "1.4 KB". */
export function formatLinkSize(chars: number): string {
  return chars < 1024 ? `${chars} characters` : `${(chars / 1024).toFixed(1).replace(/\.0$/, '')} KB`;
}

/** Guard against decompression bombs in hostile links. */
const MAX_JSON_CHARS = 20_000_000;

const FORMAT = 2;
const DAMAGED = 'The share link is incomplete or damaged. Ask for a new link, or for the project file.';

// Frozen bases for format 2: never change these, add a new format instead.
const V2_VIEW_BASE: Record<string, unknown> = {
  face: 'rear',
  routing: 'orthogonal',
  cableChannels: false,
  collapseEmpty: true,
  hiddenCategories: [],
  showPortLabels: false,
  showCableLabels: false,
  rev: 2,
};
const V2_AUTO_BASE: Record<string, unknown> = {
  mgmtPerController: 1,
  fcPortsPerController: 0,
  ethPortsPerController: 0,
  includeReplication: true,
  includeShelf: true,
  switchMgmt: true,
  dataSwitchMgmt: false,
  dataMedia: 'sr-optics',
  fiber: 'om4',
  copper: 'cat6',
};

// ---------------------------------------------------------------- packed format 2

type Extra = Record<string, unknown>;

interface PackedProject {
  v: typeof FORMAT;
  i?: string;
  n: string;
  o?: string;
  /** [name, height in RU, other rack fields (width, depth, cable slack…)?] */
  r: [string, number, Extra?];
  u?: string;
  w?: Extra;
  ao?: Extra;
  /** Column names for packed port rows. */
  pk?: string[];
  d: PackedDevice[];
  c: PackedConnection[];
  x?: Extra;
}

interface PackedDevice {
  n: string;
  r: string;
  m: string;
  u: number;
  /** Device kind: 'p' = Pure, absent = catalog (any other kind is stored as is). */
  k?: string;
  h?: number;
  w?: number;
  /** Ports face when not 'rear'. */
  f?: string;
  l?: Record<string, string>;
  /** Port rows (absent when the catalog model regenerates them identically). */
  p?: unknown[][];
  s?: PureSource;
  x?: Extra;
}

/** [device index, port id, optic (0 = none), lane?, extra?] */
type PackedEndpoint = [number, string, string | 0, (number | 0)?, Extra?];
/** [a, b, cable, category, auto (1/0), fabric (0 = none), extra?] */
type PackedConnection = [PackedEndpoint, PackedEndpoint, string, string, (0 | 1)?, (string | 0)?, Extra?];

const PROJECT_KEYS = new Set(['version', 'id', 'name', 'notes', 'rack', 'updatedAt', 'view', 'autoOptions', 'devices', 'connections']);
const DEVICE_KEYS = new Set(['id', 'name', 'role', 'kind', 'model', 'ru', 'heightRu', 'width', 'portsFace', 'ports', 'portLabels', 'pure']);
const CONN_KEYS = new Set(['id', 'a', 'b', 'cable', 'category', 'auto', 'fabric']);
const ENDPOINT_KEYS = new Set(['deviceId', 'portId', 'optic', 'lane']);
const RACK_KEYS = new Set(['name', 'heightRu']);

function rest(obj: object, known: Set<string>): Extra | undefined {
  let out: Extra | undefined;
  for (const [k, v] of Object.entries(obj)) {
    if (known.has(k) || v === undefined) continue;
    (out ??= {})[k] = v;
  }
  return out;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function diff(value: object, base: Record<string, unknown>): Extra | undefined {
  let out: Extra | undefined;
  for (const [k, v] of Object.entries(value)) if (v !== undefined && !same(v, base[k])) (out ??= {})[k] = v;
  for (const k of Object.keys(base)) if (!(k in value)) (out ??= {})[k] = null; // explicitly absent
  return out;
}

function undiff(d: Extra | undefined, base: Record<string, unknown>): Extra {
  const out: Extra = structuredClone(base);
  for (const [k, v] of Object.entries(d ?? {})) {
    if (v === null) delete out[k];
    else out[k] = v;
  }
  return out;
}

function trimTrailing<T extends unknown[]>(row: T, isEmpty: (v: unknown) => boolean = (v) => v === undefined): T {
  let n = row.length;
  while (n > 0 && isEmpty(row[n - 1])) n--;
  row.length = n;
  return row;
}

/** Catalog devices whose ports, width and height regenerate identically from the model. */
function catalogRegen(d: Device): { ports: boolean; width: boolean; height: boolean } {
  const m = d.kind === 'catalog' ? catalogModel(d.model) : undefined;
  if (!m) return { ports: false, width: false, height: false };
  const l = layoutCatalogModel(m);
  return { ports: same(d.ports, l.ports), width: d.width === l.width, height: d.heightRu === m.heightRu };
}

/** Pack a project into the compact format-2 object (pure, no I/O). */
export function packProject(p: Project): PackedProject {
  const devIndex = new Map(p.devices.map((d, i) => [d.id, i]));

  // Shared column table for every embedded port list. `id` is stored as 0 when it equals the name.
  const portKeys: string[] = ['id', 'name'];
  const keyIndex = new Map(portKeys.map((k, i) => [k, i]));
  const packPorts = (ports: PortDef[]) =>
    ports.map((port) => {
      const row: unknown[] = [];
      for (const [k, v] of Object.entries(port)) {
        if (v === undefined) continue;
        let i = keyIndex.get(k);
        if (i === undefined) {
          i = portKeys.length;
          portKeys.push(k);
          keyIndex.set(k, i);
        }
        row[i] = k === 'id' && v === port.name ? 0 : v;
      }
      // Holes become null in JSON; trailing ones are dropped.
      return trimTrailing(
        Array.from(row, (v) => (v === undefined ? null : v)),
        (v) => v === null,
      );
    });

  const devices = p.devices.map((d): PackedDevice => {
    const out: PackedDevice = { n: d.name, r: d.role, m: d.model, u: d.ru };
    if (d.kind !== 'catalog') out.k = d.kind === 'pure' ? 'p' : d.kind;
    const regen = catalogRegen(d);
    if (!regen.height) out.h = d.heightRu;
    if (!regen.width) out.w = d.width;
    if (d.portsFace !== 'rear') out.f = d.portsFace;
    if (d.portLabels && Object.keys(d.portLabels).length) out.l = d.portLabels;
    if (!regen.ports) out.p = packPorts(d.ports);
    if (d.pure) out.s = d.pure;
    const x = rest(d, DEVICE_KEYS);
    if (x) out.x = x;
    return out;
  });

  const packEnd = (e: Endpoint): PackedEndpoint => {
    const i = devIndex.get(e.deviceId);
    if (i === undefined) throw new Error(`Connection end references a missing device (${e.deviceId}).`);
    return trimTrailing<PackedEndpoint>([i, e.portId, e.optic ?? 0, e.lane ?? 0, rest(e, ENDPOINT_KEYS)], (v) => v === undefined || v === 0);
  };

  const connections = p.connections
    // A dangling connection can't be drawn or exported; don't let it break sharing.
    .filter((c) => devIndex.has(c.a.deviceId) && devIndex.has(c.b.deviceId))
    .map((c): PackedConnection =>
      trimTrailing<PackedConnection>(
        [packEnd(c.a), packEnd(c.b), c.cable, c.category, c.auto ? 1 : 0, c.fabric ?? 0, rest(c, CONN_KEYS)],
        (v) => v === undefined || v === 0,
      ),
    );

  const rack = rest(p.rack, RACK_KEYS);
  const out: PackedProject = {
    v: FORMAT,
    n: p.name,
    r: rack ? [p.rack.name, p.rack.heightRu, rack] : [p.rack.name, p.rack.heightRu],
    d: devices,
    c: connections,
  };
  if (p.id) out.i = p.id;
  if (p.notes) out.o = p.notes;
  if (p.updatedAt) out.u = p.updatedAt;
  const w = diff(p.view, V2_VIEW_BASE);
  if (w) out.w = w;
  const ao = diff(p.autoOptions, V2_AUTO_BASE);
  if (ao) out.ao = ao;
  if (portKeys.length > 2 || devices.some((d) => d.p)) out.pk = portKeys;
  const x = rest(p, PROJECT_KEYS);
  if (x) out.x = x;
  return out;
}

const isObj = (v: unknown): v is Extra => !!v && typeof v === 'object' && !Array.isArray(v);
function need(ok: unknown): asserts ok {
  if (!ok) throw new ProjectFormatError(DAMAGED);
}

/** Unpack a format-2 object into a validated Project. Throws ProjectFormatError. */
export function unpackProject(value: unknown): Project {
  need(isObj(value) && value.v === FORMAT && Array.isArray(value.d) && Array.isArray(value.c) && Array.isArray(value.r));
  const v = value as unknown as PackedProject;
  const keys = v.pk ?? ['id', 'name'];
  need(Array.isArray(keys) && keys.every((k) => typeof k === 'string'));

  const unpackPorts = (rows: unknown[][]): PortDef[] =>
    rows.map((row) => {
      need(Array.isArray(row));
      const port: Extra = {};
      row.forEach((val, i) => {
        const k = keys[i];
        if (k !== undefined && val !== null && val !== undefined) port[k] = val;
      });
      if (port.id === 0 || port.id === undefined) port.id = port.name;
      need(typeof port.id === 'string');
      return port as unknown as PortDef;
    });

  const devices = v.d.map((pd, i): Device => {
    need(isObj(pd) && typeof pd.n === 'string' && typeof pd.m === 'string' && typeof pd.u === 'number');
    const d: Device = {
      ...(isObj(pd.x) ? pd.x : {}),
      id: `dev_s${i.toString(36)}`,
      name: pd.n,
      role: pd.r as Device['role'],
      kind: (pd.k === undefined ? 'catalog' : pd.k === 'p' ? 'pure' : pd.k) as Device['kind'],
      model: pd.m,
      ru: pd.u,
      heightRu: typeof pd.h === 'number' ? pd.h : 1,
      width: typeof pd.w === 'number' ? pd.w : RACK_WIDTH,
      portsFace: (pd.f ?? 'rear') as Device['portsFace'],
      ports: Array.isArray(pd.p) ? unpackPorts(pd.p) : [],
      portLabels: isObj(pd.l) ? (pd.l as Record<string, string>) : {},
    };
    if (isObj(pd.s)) d.pure = pd.s as unknown as PureSource;
    if (d.kind === 'catalog' && !Array.isArray(pd.p)) {
      // Regenerate ports (and the size, unless stored) from the catalog model.
      const m = catalogModel(d.model);
      if (m) {
        const l = layoutCatalogModel(m);
        d.ports = l.ports;
        if (pd.w === undefined) d.width = l.width;
        if (pd.h === undefined) d.heightRu = m.heightRu;
      }
    }
    return d;
  });

  const unpackEnd = (e: unknown): Endpoint => {
    need(Array.isArray(e) && typeof e[0] === 'number' && typeof e[1] === 'string');
    const [di, portId, optic, lane, x] = e as PackedEndpoint;
    const dev = devices[di];
    need(dev);
    const out: Endpoint = { ...(isObj(x) ? x : {}), deviceId: dev.id, portId, optic: typeof optic === 'string' ? optic : null };
    if (typeof lane === 'number' && lane > 0) out.lane = lane;
    return out;
  };

  const connections = v.c.map((pc, i): Connection => {
    need(Array.isArray(pc) && typeof pc[2] === 'string' && typeof pc[3] === 'string');
    const [a, b, cable, category, auto, fabric, x] = pc;
    const c: Connection = {
      ...(isObj(x) ? x : {}),
      id: `c_s${i.toString(36)}`,
      a: unpackEnd(a),
      b: unpackEnd(b),
      cable,
      category: category as Connection['category'],
      auto: auto === 1,
    };
    if (typeof fabric === 'string') c.fabric = fabric as Connection['fabric'];
    return c;
  });

  return parseProject({
    ...(isObj(v.x) ? v.x : {}),
    version: 1,
    id: typeof v.i === 'string' ? v.i : undefined,
    name: v.n,
    notes: v.o ?? '',
    rack: { ...(isObj(v.r[2]) ? v.r[2] : {}), name: v.r[0], heightRu: v.r[1] },
    devices,
    connections,
    view: undiff(v.w, V2_VIEW_BASE),
    autoOptions: undiff(v.ao, V2_AUTO_BASE),
    updatedAt: v.u,
  });
}

// ---------------------------------------------------------------- codecs

/** True when the browser can deflate (CompressionStream with 'deflate-raw'). */
export function deflateSupported(): boolean {
  try {
    return typeof CompressionStream === 'function' && !!new CompressionStream('deflate-raw');
  } catch {
    return false;
  }
}

function inflateSupported(): boolean {
  try {
    return typeof DecompressionStream === 'function' && !!new DecompressionStream('deflate-raw');
  } catch {
    return false;
  }
}

async function pipe(input: Uint8Array, transform: CompressionStream | DecompressionStream, limit = Infinity): Promise<Uint8Array> {
  const writer = transform.writable.getWriter();
  // Errors surface on the readable side; don't leave these promises unhandled.
  writer.write(input as Uint8Array<ArrayBuffer>).catch(() => undefined);
  writer.close().catch(() => undefined);
  const reader = transform.readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > limit) {
      await reader.cancel().catch(() => undefined);
      throw new ProjectFormatError('The share link is too large to open.');
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

function toBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(s: string): Uint8Array {
  need(/^[A-Za-z0-9_-]*$/.test(s));
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4);
  let bin: string;
  try {
    bin = atob(b64);
  } catch {
    throw new ProjectFormatError(DAMAGED);
  }
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Encode a project as a share payload, e.g. "2z.AbC...". Uses deflate when available, else lz-string. */
export async function encodeSharePayload(p: Project, codec: ShareCodec = deflateSupported() ? 'deflate' : 'lz'): Promise<string> {
  const json = JSON.stringify(packProject(p));
  if (codec === 'deflate') {
    const bytes = await pipe(new TextEncoder().encode(json), new CompressionStream('deflate-raw'));
    return `${FORMAT}z.${toBase64Url(bytes)}`;
  }
  return `${FORMAT}l.${compressToEncodedURIComponent(json)}`;
}

/** Decode a format-2 payload ("2z.…" / "2l.…"). Throws ProjectFormatError. */
export async function decodeSharePayload(payload: string): Promise<Project> {
  const m = /^(\d+)([a-z])\.(.*)$/s.exec(payload);
  if (!m) throw new ProjectFormatError(DAMAGED);
  const [, version, codec, data] = m as unknown as [string, string, string, string];
  if (Number(version) > FORMAT) throw new ProjectFormatError('This share link was made by a newer version of the app. Reload the page and try again.');
  need(Number(version) === FORMAT);
  let json: string | null;
  if (codec === 'z') {
    if (!inflateSupported()) throw new ProjectFormatError('This browser is too old to open this share link. Please update it, or ask for the project file.');
    let bytes: Uint8Array;
    try {
      bytes = await pipe(fromBase64Url(data), new DecompressionStream('deflate-raw'), MAX_JSON_CHARS);
    } catch (e) {
      if (e instanceof ProjectFormatError) throw e;
      throw new ProjectFormatError(DAMAGED, { cause: e });
    }
    json = new TextDecoder().decode(bytes);
  } else if (codec === 'l') {
    json = decompressFromEncodedURIComponent(data);
  } else {
    throw new ProjectFormatError(DAMAGED);
  }
  need(json && json.length <= MAX_JSON_CHARS);
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch (e) {
    throw new ProjectFormatError(DAMAGED, { cause: e });
  }
  try {
    return unpackProject(value);
  } catch (e) {
    throw e instanceof ProjectFormatError ? e : new ProjectFormatError(DAMAGED, { cause: e });
  }
}

// ---------------------------------------------------------------- URLs

export interface ShareLinkInfo {
  /** 1 = legacy `#p=` (Pure ports re-fetched), 2 = full state `#s=`. */
  format: 1 | 2;
  payload: string;
  mode: ShareMode;
}

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/** Find a share link in a location hash ("#s=…", "#view&s=…", legacy "#p=…"). */
export function parseShareHash(hash: string): ShareLinkInfo | undefined {
  const parts = hash.replace(/^#/, '').split('&');
  const mode: ShareMode = parts.includes('view') ? 'view' : 'edit';
  for (const part of parts) {
    if (part.startsWith('s=') && part.length > 2) return { format: 2, payload: safeDecode(part.slice(2)), mode };
    if (part.startsWith('p=') && part.length > 2) return { format: 1, payload: part.slice(2), mode };
  }
  return undefined;
}

/** Decode a share link found by parseShareHash. Throws ProjectFormatError. */
export async function decodeShareLink(info: ShareLinkInfo): Promise<Project> {
  try {
    return info.format === 1 ? decodeShare(info.payload) : await decodeSharePayload(info.payload);
  } catch (e) {
    throw e instanceof ProjectFormatError ? e : new ProjectFormatError(DAMAGED, { cause: e });
  }
}

/** The hash fragment for a project ("#s=…" or "#view&s=…"). */
export async function shareHash(p: Project, mode: ShareMode, codec?: ShareCodec): Promise<string> {
  const payload = await encodeSharePayload(p, codec);
  return mode === 'view' ? `#view&s=${payload}` : `#s=${payload}`;
}

/** Page URL without any fragment: where share links point. */
export function appBaseUrl(loc: Pick<Location, 'origin' | 'pathname' | 'search'> = location): string {
  return `${loc.origin}${loc.pathname}${loc.search}`;
}

export async function shareUrl(p: Project, mode: ShareMode, codec?: ShareCodec): Promise<string> {
  return appBaseUrl() + (await shareHash(p, mode, codec));
}
