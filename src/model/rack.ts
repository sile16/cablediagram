import type { Device, DeviceRole } from './types';

/** Is [ru, ru+height) free in the rack, ignoring `ignoreId`? */
export function isRangeFree(devices: Device[], ru: number, heightRu: number, rackHeight: number, ignoreId?: string): boolean {
  if (ru < 1 || ru + heightRu - 1 > rackHeight) return false;
  for (const d of devices) {
    if (d.id === ignoreId) continue;
    const top = d.ru + d.heightRu - 1;
    const newTop = ru + heightRu - 1;
    if (ru <= top && newTop >= d.ru) return false;
  }
  return true;
}

/** Highest free slot (top-down) for a device of `heightRu`, or undefined if the rack is full. */
export function findFreeRu(devices: Device[], heightRu: number, rackHeight: number, opts: { fromTop?: boolean; below?: number } = {}): number | undefined {
  const fromTop = opts.fromTop ?? true;
  const start = Math.min(rackHeight - heightRu + 1, (opts.below ?? rackHeight + 1) - heightRu);
  if (fromTop) {
    for (let ru = start; ru >= 1; ru--) if (isRangeFree(devices, ru, heightRu, rackHeight)) return ru;
    // Nothing below the hint: search the whole rack.
    for (let ru = rackHeight - heightRu + 1; ru >= 1; ru--) if (isRangeFree(devices, ru, heightRu, rackHeight)) return ru;
  } else {
    for (let ru = 1; ru <= rackHeight - heightRu + 1; ru++) if (isRangeFree(devices, ru, heightRu, rackHeight)) return ru;
  }
  return undefined;
}

const ROLE_ORDER: DeviceRole[] = ['mgmt', 'data', 'fc', 'patch', 'other', 'array'];

/**
 * Standard top-of-rack arrangement: switches and panels stacked from the top,
 * then a 1U gap, then arrays. Returns new RU positions by device id. If the
 * equipment does not fit, devices that do not fit keep their position (and
 * validation reports the overlap).
 */
export function autoArrange(devices: Device[], rackHeight: number): Map<string, number> {
  const sorted = [...devices].sort((a, b) => {
    const r = ROLE_ORDER.indexOf(a.role) - ROLE_ORDER.indexOf(b.role);
    if (r !== 0) return r;
    return a.name.localeCompare(b.name, undefined, { numeric: true });
  });
  const total = sorted.reduce((s, d) => s + d.heightRu, 0);
  const hasArrays = sorted.some((d) => d.role === 'array');
  const hasNetwork = sorted.some((d) => d.role !== 'array');
  const gap = hasArrays && hasNetwork && total + 1 <= rackHeight ? 1 : 0;

  const out = new Map<string, number>();
  let top = rackHeight; // next free top U
  let gapUsed = false;
  for (const d of sorted) {
    if (d.role === 'array' && !gapUsed) {
      top -= gap;
      gapUsed = true;
    }
    const ru = top - d.heightRu + 1;
    if (ru < 1) {
      out.set(d.id, d.ru);
      continue;
    }
    out.set(d.id, ru);
    top = ru - 1;
  }
  return out;
}

/** Topmost occupied U, or 0 for an empty rack. */
export function topOccupied(devices: Device[]): number {
  return devices.reduce((m, d) => Math.max(m, d.ru + d.heightRu - 1), 0);
}
