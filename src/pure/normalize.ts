/**
 * Converts purerackdiagram's raw port list into our PortDef model.
 *
 * Quirks handled here (all observed in live API responses):
 *  - Port names are not unique: expansion shelves repeat controller port names
 *    ("ct0.eth0" on both chassis and shelf) and multi-XFM/FIOM FlashBlades repeat
 *    unprefixed names ("eth20" on each fabric module). Multi-chassis FlashBlades
 *    repeat FIOM names ("fm0.eth1" on every chassis): they become "ch1.fm0.eth1",
 *    "ch2.fm0.eth1", ... numbered top to bottom.
 *  - `config.ru` undercounts multi-chassis FlashBlades (7 U for two chassis and
 *    a pair of XFMs); `pureRu` trusts the image height when they disagree.
 *  - The shipped-optic speed field is spelled both `port_sfp_speed` and `port_sfp_speeds`.
 *  - Connectors are reported as "qsfp" and "qsfp28".
 *  - Coordinates are image pixels; we scale them so the device is RU_HEIGHT per rack unit.
 */

import { RU_HEIGHT, type PortCage, type PortDef, type PortProtocol } from '../model/types';
import { naturalCompare } from '../model/ids';

export interface RawPurePort {
  name?: string;
  loc: [number, number];
  port_type?: string;
  port_connector?: string | null;
  port_speeds?: string[];
  port_sfp_present?: boolean;
  port_sfp_speed?: string[];
  port_sfp_speeds?: string[];
  services?: string[];
  pci_slot?: number;
  pci_card?: string;
  controller?: string;
}

export interface RawPureResponse {
  image_type?: 'png' | 'link' | 'json_only';
  image?: string | null;
  image_size?: [number, number];
  ports?: RawPurePort[] | null;
  config?: { ru?: number; model_str?: string } & Record<string, unknown>;
  error?: string | null;
}

function cageOf(connector: string | null | undefined, portType: string | undefined): PortCage {
  const c = (connector ?? '').toLowerCase();
  if (c === 'rj45') return 'rj45';
  if (c === 'sfp') return 'sfp';
  if (c.startsWith('qsfpdd') || c === 'qsfp-dd') return 'qsfpdd';
  if (c.startsWith('osfp')) return 'osfp';
  if (c.startsWith('qsfp')) return 'qsfp';
  if (c === 'sas' || portType === 'sas') return 'sas';
  return portType === 'fc' ? 'sfp' : 'rj45';
}

function protocolOf(portType: string | undefined): PortProtocol {
  if (portType === 'fc') return 'fc';
  if (portType === 'sas') return 'sas';
  return 'eth';
}

/** Rear images are about this many pixels per rack unit. */
const PX_PER_RU = 260;

/** Rack units of a rear image: purerackdiagram's `config.ru`, unless the image height says otherwise. */
export function pureRu(configRu: unknown, imageHeight: number): number {
  const fromImage = Math.max(1, Math.round(imageHeight / PX_PER_RU));
  const ru = Number(configRu);
  if (!ru || ru <= 0) return fromImage;
  return imageHeight && Math.abs(ru - imageHeight / PX_PER_RU) >= 1 ? fromImage : ru;
}

/** Scale factor that maps image pixels to world units for a device of `ru` rack units. */
export function pureScale(imageHeight: number, ru: number | undefined): number {
  if (!ru || ru <= 0 || !imageHeight) return 1;
  return (ru * RU_HEIGHT) / imageHeight;
}

export function normalizePurePorts(raw: RawPurePort[], opts: { family: 'fa' | 'fb'; model: string; scale: number }): PortDef[] {
  const valid = raw.filter((p) => Array.isArray(p.loc) && p.loc.length === 2);

  // Group by name to find duplicates.
  const byName = new Map<string, RawPurePort[]>();
  for (const p of valid) {
    const name = p.name ?? 'port';
    const list = byName.get(name) ?? [];
    list.push(p);
    byName.set(name, list);
  }

  const unprefixedUnit = opts.family === 'fb' ? (opts.model === 'fb' ? 'fiom' : 'xfm') : 'unit';
  const result: PortDef[] = [];

  // Median y of non-shelf ports per controller group: identifies which duplicate is on the chassis.
  const chassisY = new Map<string, number>();
  {
    const ys = new Map<string, number[]>();
    for (const p of valid) {
      const name = p.name ?? '';
      if (!name.includes('.') || (p.services ?? []).includes('shelf')) continue;
      const g = name.split('.')[0]!;
      ys.set(g, [...(ys.get(g) ?? []), p.loc[1]]);
    }
    for (const [g, list] of ys) {
      const sorted = [...list].sort((a, b) => a - b);
      chassisY.set(g, sorted[Math.floor(sorted.length / 2)]!);
    }
  }

  for (const [name, occurrences] of byName) {
    const sorted = [...occurrences].sort((a, b) => a.loc[1] - b.loc[1] || a.loc[0] - b.loc[0]);
    const prefixed = name.includes('.');
    const baseGroup = prefixed ? name.split('.')[0]! : undefined;

    if (sorted.length === 1) {
      const p = sorted[0]!;
      result.push(toPortDef(p, name, baseGroup ?? (opts.family === 'fb' ? unprefixedUnit : undefined), opts.scale));
      continue;
    }

    if (prefixed && opts.family === 'fb' && /^fm\d+$/.test(baseGroup!)) {
      // One FIOM port per chassis, chassis stacked top to bottom.
      sorted.forEach((p, i) => {
        const group = `ch${i + 1}.${baseGroup}`;
        result.push(toPortDef(p, `ch${i + 1}.${name}`, group, opts.scale));
      });
    } else if (prefixed) {
      // Shelf duplicates: the occurrence nearest the chassis' own ports keeps the plain name.
      const cy = chassisY.get(baseGroup!);
      let chassisIdx = -1;
      if (cy !== undefined) {
        let best = Infinity;
        sorted.forEach((p, i) => {
          const d = Math.abs(p.loc[1] - cy);
          if (d < best) {
            best = d;
            chassisIdx = i;
          }
        });
      }
      let shelfN = 0;
      sorted.forEach((p, i) => {
        if (i === chassisIdx) {
          result.push(toPortDef(p, name, baseGroup, opts.scale));
        } else {
          shelfN += 1;
          const isShelf = (p.services ?? []).includes('shelf');
          const label = isShelf ? `shelf${shelfN}.${name}` : `${name}#${shelfN + 1}`;
          result.push(toPortDef(p, label, isShelf ? `shelf${shelfN}` : baseGroup, opts.scale));
        }
      });
    } else {
      sorted.forEach((p, i) => {
        const unit = `${unprefixedUnit}${i}`;
        result.push(toPortDef(p, `${unit}.${name}`, unit, opts.scale));
      });
    }
  }

  return result.sort((a, b) => naturalCompare(a.name, b.name));
}

function toPortDef(p: RawPurePort, name: string, group: string | undefined, scale: number): PortDef {
  const cage = cageOf(p.port_connector, p.port_type);
  const shipped = p.port_sfp_present ? (p.port_sfp_speed ?? p.port_sfp_speeds ?? [])[0] : undefined;
  const def: PortDef = {
    id: name,
    name,
    x: Math.round(p.loc[0] * scale * 10) / 10,
    y: Math.round(p.loc[1] * scale * 10) / 10,
    cage,
    protocol: protocolOf(p.port_type),
    speeds: (p.port_speeds ?? []).map((s) => s.toLowerCase()),
    services: p.services ?? [],
  };
  if (group) def.group = group;
  if (shipped) def.shippedOpticSpeed = shipped.toLowerCase();
  if (cage === 'qsfp') def.lanes = 4;
  if (cage === 'qsfpdd' || cage === 'osfp') def.lanes = 8;
  if (p.pci_slot !== undefined) def.pciSlot = p.pci_slot;
  if (p.pci_card) def.pciCard = p.pci_card;
  return def;
}
