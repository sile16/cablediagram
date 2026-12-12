/**
 * Multi-rack helpers: which rack a device is in, default floor placement for
 * new racks, and rack-local device lists.
 */

import { uid } from './ids';
import { rackDims } from './physical';
import { DEFAULT_RACK_ID, type CableRoute, type CableTray, type Device, type Project, type Rack } from './types';

/** Gap left between neighbouring racks when placing them in a row. */
const ROW_GAP_MM = 0;

export function newRack(name: string, id: string = uid('rack')): Rack {
  return { id, name, heightRu: 42, x: 300, y: 600, rotation: 0 };
}

export function defaultRack(): Rack {
  return newRack('Rack 1', DEFAULT_RACK_ID);
}

/** The rack a device is in. Devices with an unknown rack id belong to the first rack. */
export function rackOf(project: Pick<Project, 'racks'>, device: Pick<Device, 'rackId'>): Rack {
  return project.racks.find((r) => r.id === device.rackId) ?? project.racks[0]!;
}

export function devicesInRack(project: Pick<Project, 'racks' | 'devices'>, rackId: string): Device[] {
  const first = project.racks[0]?.id;
  const known = new Set(project.racks.map((r) => r.id));
  return project.devices.filter((d) => d.rackId === rackId || (rackId === first && !known.has(d.rackId)));
}

/** Footprint on the floor plan (w along the rack's own width, d its depth), allowing for rotation. */
export function footprint(rack: Rack): { w: number; d: number; sx: number; sy: number } {
  const dims = rackDims(rack);
  const turned = rack.rotation === 90 || rack.rotation === 270;
  return { w: dims.widthMm, d: dims.depthMm, sx: turned ? dims.depthMm : dims.widthMm, sy: turned ? dims.widthMm : dims.depthMm };
}

/** Next free spot in the row to the right of the existing racks, facing the same way as the last one. */
export function nextRackPlacement(racks: Rack[], widthMm = 600, depthMm = 1200): Pick<Rack, 'x' | 'y' | 'rotation'> {
  if (!racks.length) return { x: widthMm / 2, y: depthMm / 2, rotation: 0 };
  const right = racks.reduce((best, r) => (r.x + footprint(r).sx / 2 > best.x + footprint(best).sx / 2 ? r : best));
  const f = footprint(right);
  const turned = right.rotation === 90 || right.rotation === 270;
  return { x: right.x + f.sx / 2 + ROW_GAP_MM + (turned ? depthMm : widthMm) / 2, y: right.y, rotation: right.rotation };
}

/** Name like "Rack 3" that isn't taken. */
export function nextRackName(racks: Rack[]): string {
  const used = new Set(racks.map((r) => r.name.trim().toLowerCase()));
  for (let i = racks.length + 1; ; i++) if (!used.has(`rack ${i}`)) return `Rack ${i}`;
}

export function nextTrayName(trays: CableTray[]): string {
  const used = new Set(trays.map((t) => t.name.trim().toLowerCase()));
  for (let i = trays.length + 1; ; i++) if (!used.has(`tray ${i}`)) return `Tray ${i}`;
}

/** Default tray height: about 300 mm above the tallest rack. */
/** Default depth of an under-floor tray's bottom below the tile surface. */
export const DEFAULT_UNDERFLOOR_TRAY_DEPTH_MM = 300;

/** Height of a tray's bottom relative to the floor surface (negative under the floor). */
export function trayBaseY(t: Pick<CableTray, 'heightMm' | 'level'>): number {
  return t.level === 'underfloor' ? -t.heightMm : t.heightMm;
}

/** Whether a tray carries cables for the project's routing (overhead or under the floor). */
export function trayInUse(t: Pick<CableTray, 'level'>, route: CableRoute | undefined): boolean {
  return (t.level === 'underfloor') === (route === 'underfloor');
}

export function defaultTrayHeightMm(racks: Rack[]): number {
  const tallest = racks.reduce((m, r) => Math.max(m, rackDims(r).outerHeightMm), 0);
  return Math.ceil((tallest + 300) / 50) * 50;
}

/** Racks in left-to-right order for the elevation drawing: by floor row (y), then x. */
export function racksInElevationOrder(racks: Rack[]): Rack[] {
  return [...racks].sort((a, b) => Math.round(a.y / 400) - Math.round(b.y / 400) || a.x - b.x);
}

export function trayLengthM(t: CableTray): number {
  let mm = 0;
  for (let i = 1; i < t.points.length; i++) mm += Math.hypot(t.points[i]!.x - t.points[i - 1]!.x, t.points[i]!.y - t.points[i - 1]!.y);
  return mm / 1000;
}
