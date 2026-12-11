/**
 * Rack geometry: converts rack-unit positions into world coordinates.
 *
 * The rack is drawn top (highest U) to bottom. Every device / empty run is a
 * "slot"; between consecutive slots (and above the first / below the last)
 * there is a "gap". By default gaps are zero height, so devices sit flush at
 * true RU scale and cables fan over the device edges. With the optional
 * "cable space" view setting, gaps become horizontal cable channels sized from
 * the number of routing lanes the router needs.
 */

import { RACK_WIDTH, RU_HEIGHT, type Device, type ViewSettings } from '../model/types';

export const RAIL_WIDTH = 150;
export const LANE_SPACING = 22;
export const GAP_PAD = 26;
export const MIN_GAP = 70;
export const BREAK_HEIGHT = RU_HEIGHT * 0.55;
export const GUTTER_PAD = 90;

export interface Slot {
  kind: 'device' | 'empty' | 'break';
  topRu: number;
  bottomRu: number;
  y: number;
  h: number;
  deviceId?: string;
}

export interface Gap {
  index: number;
  y0: number;
  y1: number;
}

export interface DeviceBox {
  x: number;
  y: number;
  w: number;
  h: number;
  slot: number;
}

export interface RackGeometry {
  /** x offset of this rack in the drawing (racks are laid out left to right). */
  ox: number;
  slots: Slot[];
  gaps: Gap[];
  boxes: Map<string, DeviceBox>;
  /** Inner rack opening (between rails). */
  rackLeft: number;
  rackRight: number;
  top: number;
  bottom: number;
  /** Y of the center of each visible rack unit, for rail labels. */
  ruMarks: { ru: number; y: number }[];
}

export interface GeometryInput {
  heightRu: number;
  /** Devices in this rack. */
  devices: Device[];
  view: Pick<ViewSettings, 'cableChannels' | 'collapseEmpty'>;
}

/**
 * @param gapLanes routing lanes needed per gap (index = gap index); omitted on the first pass.
 * @param ox x offset of the rack in the drawing.
 */
export function computeGeometry(project: GeometryInput, gapLanes?: number[], ox = 0): RackGeometry {
  const { heightRu } = project;
  const { cableChannels, collapseEmpty } = project.view;

  // Map each U to its device (first device wins; overlaps are reported by validation).
  const at = new Map<number, Device>();
  const sorted = [...project.devices].sort((a, b) => b.ru + b.heightRu - (a.ru + a.heightRu));
  for (const d of sorted) {
    for (let u = d.ru; u < d.ru + d.heightRu; u++) if (!at.has(u)) at.set(u, d);
  }

  // Build slots top-down.
  const raw: Omit<Slot, 'y' | 'h'>[] = [];
  let u = heightRu;
  while (u >= 1) {
    const d = at.get(u);
    if (d && d.ru + d.heightRu - 1 >= u && !raw.some((s) => s.deviceId === d.id)) {
      const bottom = Math.max(1, d.ru);
      raw.push({ kind: 'device', topRu: u, bottomRu: bottom, deviceId: d.id });
      u = bottom - 1;
      continue;
    }
    if (d) {
      // Device already placed (overlap); treat the U as part of it.
      u -= 1;
      continue;
    }
    let bottom = u;
    while (bottom - 1 >= 1 && !at.has(bottom - 1)) bottom--;
    const run = u - bottom + 1;
    raw.push({ kind: collapseEmpty && run >= 3 ? 'break' : 'empty', topRu: u, bottomRu: bottom });
    u = bottom - 1;
  }

  const gapHeight = (i: number): number => {
    if (!cableChannels) return 0;
    const lanes = gapLanes?.[i] ?? 0;
    return Math.max(MIN_GAP, lanes > 0 ? lanes * LANE_SPACING + 2 * GAP_PAD : MIN_GAP);
  };

  const slots: Slot[] = [];
  const gaps: Gap[] = [];
  const boxes = new Map<string, DeviceBox>();
  const ruMarks: { ru: number; y: number }[] = [];
  let y = 0;
  raw.forEach((s, i) => {
    const gh = gapHeight(i);
    gaps.push({ index: i, y0: y, y1: y + gh });
    y += gh;
    const units = s.topRu - s.bottomRu + 1;
    const h = s.kind === 'break' ? BREAK_HEIGHT : units * RU_HEIGHT;
    slots.push({ ...s, y, h });
    if (s.kind !== 'break') {
      for (let k = 0; k < units; k++) ruMarks.push({ ru: s.topRu - k, y: y + (k + 0.5) * RU_HEIGHT });
    }
    if (s.kind === 'device' && s.deviceId) {
      const d = project.devices.find((x) => x.id === s.deviceId)!;
      const w = d.width || RACK_WIDTH;
      boxes.set(d.id, { x: ox + (RACK_WIDTH - w) / 2, y, w, h, slot: i });
    }
    y += h;
  });
  const lastGap = gapHeight(raw.length);
  gaps.push({ index: raw.length, y0: y, y1: y + lastGap });
  y += lastGap;

  // Some Pure images (e.g. //XL) are slightly wider than a standard faceplate; widen the opening to fit.
  let rackLeft = ox;
  let rackRight = ox + RACK_WIDTH;
  for (const b of boxes.values()) {
    rackLeft = Math.min(rackLeft, b.x);
    rackRight = Math.max(rackRight, b.x + b.w);
  }
  return { ox, slots, gaps, boxes, rackLeft, rackRight, top: 0, bottom: y, ruMarks };
}
