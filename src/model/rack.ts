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

const ROLE_ORDER: DeviceRole[] = ['mgmt', 'data', 'fc', 'patch', 'other', 'server', 'array'];

/** Devices kept directly above / below another device when arranging (horizontal cable managers). */
export type Attachments = ReadonlyMap<string, { above?: Device; below?: Device }>;

/**
 * Horizontal cable managers that sit directly above or below another device in the rack, attached to it.
 * A manager between two devices stays with the one above it.
 */
export function attachedManagers(devices: Device[], isManager: (d: Device) => boolean): Map<string, { above?: Device; below?: Device }> {
  const out = new Map<string, { above?: Device; below?: Device }>();
  const taken = new Set<string>();
  const hosts = devices.filter((d) => !isManager(d));
  const managers = devices.filter(isManager);
  for (const h of hosts) {
    const below = managers.find((m) => !taken.has(m.id) && m.ru + m.heightRu === h.ru);
    if (below) {
      taken.add(below.id);
      out.set(h.id, { ...out.get(h.id), below });
    }
  }
  for (const h of hosts) {
    const above = managers.find((m) => !taken.has(m.id) && m.ru === h.ru + h.heightRu);
    if (above) {
      taken.add(above.id);
      out.set(h.id, { ...out.get(h.id), above });
    }
  }
  return out;
}

/**
 * Standard top-of-rack arrangement: switches and panels stacked from the top,
 * then a 1U gap, then arrays. Devices in `attach` keep their cable managers
 * directly above / below them. Returns new RU positions by device id. If the
 * equipment does not fit, devices that do not fit keep their position (and
 * validation reports the overlap).
 */
export function autoArrange(devices: Device[], rackHeight: number, attach: Attachments = new Map()): Map<string, number> {
  const attached = new Set<string>();
  for (const a of attach.values()) for (const d of [a.above, a.below]) if (d) attached.add(d.id);
  const sorted = devices
    .filter((d) => !attached.has(d.id))
    .sort((a, b) => {
      const r = ROLE_ORDER.indexOf(a.role) - ROLE_ORDER.indexOf(b.role);
      if (r !== 0) return r;
      return a.name.localeCompare(b.name, undefined, { numeric: true });
    });
  const total = devices.reduce((s, d) => s + d.heightRu, 0);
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
    const { above, below } = attach.get(d.id) ?? {};
    const aboveRu = above ? top - above.heightRu + 1 : top + 1;
    const ru = aboveRu - d.heightRu;
    const belowRu = below ? ru - below.heightRu : ru;
    if (belowRu < 1) {
      for (const x of [above, d, below]) if (x) out.set(x.id, x.ru);
      continue;
    }
    if (above) out.set(above.id, aboveRu);
    out.set(d.id, ru);
    if (below) out.set(below.id, belowRu);
    top = belowRu - 1;
  }
  return out;
}

/** Topmost occupied U, or 0 for an empty rack. */
export function topOccupied(devices: Device[]): number {
  return devices.reduce((m, d) => Math.max(m, d.ru + d.heightRu - 1), 0);
}
