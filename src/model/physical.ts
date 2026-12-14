/**
 * Physical dimensions for the 3D rack model and cable-length estimates.
 * All values are millimetres. Defaults are typical figures; customers can
 * override rack size per project and depth / mounting per device.
 */

import { rackModel } from '../catalog/racks';
import { catalogModel } from '../catalog/devices';
import type { Device, Face, Rack } from './types';

export const MM_PER_U = 44.45;
/** Width of a 19-inch device including rack ears. */
export const RACK_19_MM = 482.6;
/** Front door to front rail clearance, when the rack model doesn't say. */
export const FRONT_CLEARANCE_MM = 100;
/** Bottom of U1 above the floor (plinth / casters), when the rack model doesn't say. */
const BASE_MM = 100;
/** Frame above the top U. */
const TOP_MM = 40;
/** Rear rail to rear door clearance, minimum. */
const REAR_CLEARANCE_MM = 150;
/** Deepest rail spacing we model (36"). */
const MAX_RAIL_DEPTH_MM = 915;

export interface RackSizePreset {
  widthMm: number;
  depthMm: number;
  label: string;
}

export const RACK_SIZE_PRESETS: RackSizePreset[] = [
  { widthMm: 600, depthMm: 1000, label: '600 × 1000 mm' },
  { widthMm: 600, depthMm: 1200, label: '600 × 1200 mm' },
  { widthMm: 750, depthMm: 1200, label: '750 × 1200 mm' },
  { widthMm: 800, depthMm: 1000, label: '800 × 1000 mm' },
  { widthMm: 800, depthMm: 1200, label: '800 × 1200 mm' },
];

export const DEFAULT_RACK_WIDTH_MM = 600;
export const DEFAULT_RACK_DEPTH_MM = 1200;
export const DEFAULT_CABLE_SLACK_M = 0.5;

export interface RackDims {
  widthMm: number;
  depthMm: number;
  /** Height of the U space. */
  heightMm: number;
  /** Outer cabinet height. */
  outerHeightMm: number;
  /** Bottom of U1 above the floor. */
  baseMm: number;
  /** Front of the cabinet to the front mounting rail. */
  frontSetbackMm: number;
  /** Rail-to-rail depth: front rail at z = 0, rear rail at z = railDepthMm. */
  railDepthMm: number;
  /** Space each side between the 19" opening and the cabinet side, for vertical cable managers. */
  sideSpaceMm: number;
  slackM: number;
}

export const RACK_WIDTH_RANGE = { min: 520, max: 1200 };
export const RACK_DEPTH_RANGE = { min: 600, max: 1400 };

type RackShape = Pick<Rack, 'heightRu' | 'widthMm' | 'depthMm' | 'model' | 'railDepthMm' | 'frontSetbackMm'>;

/**
 * Resolved cabinet dimensions. Each value comes from, in order: the rack's own
 * setting, its vendor model (catalog/racks.ts), then a generic estimate.
 */
/** Shallowest rail spacing assumed when the cabinet doesn't say. */
const MIN_RAIL_DEPTH_MM = 300;

export function rackDims(rack: RackShape, slackM?: number): RackDims {
  const m = rackModel(rack.model);
  const widthMm = clamp(rack.widthMm ?? m?.widthMm ?? DEFAULT_RACK_WIDTH_MM, RACK_WIDTH_RANGE.min, RACK_WIDTH_RANGE.max);
  const depthMm = clamp(rack.depthMm ?? m?.depthMm ?? DEFAULT_RACK_DEPTH_MM, RACK_DEPTH_RANGE.min, RACK_DEPTH_RANGE.max);
  const heightMm = rack.heightRu * MM_PER_U;
  const frontSetbackMm = clamp(rack.frontSetbackMm ?? m?.frontSetbackMm ?? FRONT_CLEARANCE_MM, 0, depthMm / 2);
  const maxRail = Math.min(m?.railDepth?.maxMm ?? Infinity, depthMm - frontSetbackMm - 50);
  const railDepthMm = clamp(
    rack.railDepthMm ?? m?.railDepth?.defaultMm ?? Math.min(MAX_RAIL_DEPTH_MM, depthMm - frontSetbackMm - REAR_CLEARANCE_MM),
    Math.min(m?.railDepth?.minMm ?? MIN_RAIL_DEPTH_MM, maxRail),
    maxRail,
  );
  // Vendor heights include the frame; without one, assume a plinth below and a frame above the U space.
  const outerHeightMm = m && m.ru === rack.heightRu ? Math.max(m.heightMm, heightMm + TOP_MM) : heightMm + BASE_MM + TOP_MM;
  return {
    widthMm,
    depthMm,
    heightMm,
    outerHeightMm,
    baseMm: outerHeightMm - heightMm - TOP_MM,
    frontSetbackMm,
    railDepthMm,
    sideSpaceMm: m?.sideSpaceMm && widthMm === m.widthMm ? m.sideSpaceMm : (widthMm - RACK_19_MM) / 2,
    slackM: Math.max(0, slackM ?? DEFAULT_CABLE_SLACK_M),
  };
}

/** Adjustable rail-depth range for a rack (vendor range, else what fits in the cabinet). */
export function railDepthRange(rack: RackShape): { min: number; max: number } {
  const m = rackModel(rack.model);
  const d = rackDims(rack);
  const max = Math.min(m?.railDepth?.maxMm ?? Infinity, d.depthMm - d.frontSetbackMm - 50);
  // Same clamp as rackDims: in a shallow cabinet the minimum gives way to what fits.
  return { min: Math.min(m?.railDepth?.minMm ?? MIN_RAIL_DEPTH_MM, max), max };
}

/** Drop a rack's vendor model but keep its geometry: size and the vendor's rail positions become overrides. */
export function detachCabinetModel(r: Rack): void {
  const m = rackModel(r.model);
  if (!m) return void delete r.model;
  r.widthMm ??= m.widthMm;
  r.depthMm ??= m.depthMm;
  if (m.railDepth?.defaultMm !== undefined) r.railDepthMm ??= m.railDepth.defaultMm;
  if (m.frontSetbackMm !== undefined) r.frontSetbackMm ??= m.frontSetbackMm;
  delete r.model;
}

/** Clear rail overrides that no longer fit the rack (after a size or setback change). */
export function dropInvalidRailOverrides(r: Rack): void {
  if (r.frontSetbackMm !== undefined && r.frontSetbackMm > rackDims(r).depthMm / 2) delete r.frontSetbackMm;
  const range = railDepthRange(r);
  if (r.railDepthMm !== undefined && (r.railDepthMm < range.min || r.railDepthMm > range.max)) delete r.railDepthMm;
}

/**
 * Pure Storage chassis depths, rack-mount surface (front rail) to rear panel, from the technical specifications:
 *  - FlashArray//X R2–R5 (and the //C and //E, same 3U chassis): 755 mm (//XR2, //XR3 Technical Specifications, Table 2;
 *    the //XR4 HW FAQ says Chassis Gen2 dimensions are unchanged).
 *  - FlashArray//XL and the DirectFlash Shelf: 29.7 in. = 754 mm (FlashArray//XL R5 data sheet).
 *  - FlashBlade//S (and //E, same 5U chassis): 81.3 cm (FlashBlade//S Technical Specifications 50-0028-04, Table 2.1).
 *  - XFM-8400: 65.8 cm (same document, Table 3.1), so a pair of XFMs is shallower than the chassis below.
 *  - First-generation FlashBlade: 76.9 cm (FlashBlade Technical Specifications 40-0124-05, Table 1).
 */
export const PURE_DEPTH_MM = { faX: 755, faXL: 754, fbS: 813, fb: 769, xfm: 658, other: 760 } as const;

/** Chassis depth of a Pure model id (purerackdiagram's model, e.g. "fa-xl170r5", "fb-s200r2"). */
export function pureChassisDepthMm(model: string): number {
  const m = model.toLowerCase();
  if (m.startsWith('fa-xl')) return PURE_DEPTH_MM.faXL;
  if (m.startsWith('fa-')) return PURE_DEPTH_MM.faX;
  if (m.startsWith('fb-s') || m.startsWith('fb-e')) return PURE_DEPTH_MM.fbS;
  if (m === 'fb' || m.startsWith('fb-1')) return PURE_DEPTH_MM.fb;
  return PURE_DEPTH_MM.other;
}

/** A band of a device's rack units with its own depth (rack units counted from the top of the device). */
export interface DepthSection {
  topRu: number;
  heightRu: number;
  depthMm: number;
}

/**
 * Depth sections of a device, top to bottom. One section unless it's a FlashBlade whose purerackdiagram drawing
 * includes its XFMs: those rows are XFM-deep, the chassis rows chassis-deep. A depth the user set covers the whole device.
 */
export function depthSections(d: Device, ruHeight: number): DepthSection[] {
  const depth = deviceDepthMm(d);
  if (d.kind !== 'pure' || (d.depthMm && d.depthMm > 0)) return [{ topRu: 0, heightRu: d.heightRu, depthMm: depth }];
  const xfmRows = new Set<number>();
  for (const p of d.ports) if (/^xfm\d+$/.test(p.group ?? '')) xfmRows.add(Math.floor(p.y / ruHeight));
  if (!xfmRows.size) return [{ topRu: 0, heightRu: d.heightRu, depthMm: depth }];
  const out: DepthSection[] = [];
  for (let r = 0; r < d.heightRu; r++) {
    const rowDepth = xfmRows.has(r) ? PURE_DEPTH_MM.xfm : depth;
    const last = out[out.length - 1];
    if (last && last.depthMm === rowDepth) last.heightRu++;
    else out.push({ topRu: r, heightRu: 1, depthMm: rowDepth });
  }
  return out;
}

/** Typical chassis depth by device kind / role. */
export function defaultDepthMm(d: Pick<Device, 'kind' | 'role' | 'heightRu'> & Partial<Pick<Device, 'model'>>): number {
  if (d.kind === 'pure') return pureChassisDepthMm(d.model ?? '');
  switch (d.role) {
    case 'mgmt':
      return 300;
    case 'patch':
      return 120;
    case 'server':
      // A typical 1U / 2U two-socket server (an estimate; set the model's depth for exact lengths).
      return 750;
    case 'fc':
      return 440;
    case 'data':
      return d.heightRu >= 2 ? 600 : 520;
    default:
      return 500;
  }
}

/** Typical depth for the device's model (catalog), else for its role. */
export function typicalDepthMm(d: Pick<Device, 'kind' | 'role' | 'heightRu' | 'model'>): number {
  return (d.kind === 'catalog' ? catalogModel(d.model)?.depthMm : undefined) ?? defaultDepthMm(d);
}

export function deviceDepthMm(d: Device): number {
  return d.depthMm && d.depthMm > 0 ? d.depthMm : typicalDepthMm(d);
}

/** Pure systems and servers mount on the front rails; switches and panels on the rails of the face their ports are on. */
export function deviceMount(d: Device): Face {
  if (d.mount) return d.mount;
  if (d.kind === 'pure') return 'front';
  return catalogModel(d.model)?.mount ?? d.portsFace;
}

/** Extra cable a device that slides out on its rails while cabled needs at each of its cables: 3 ft. */
export const SERVICE_LOOP_M = 0.9;

/** Whether a device slides out while cabled (servers by default). */
export function slidesOut(d: Pick<Device, 'role' | 'serviceLoop'>): boolean {
  return d.serviceLoop ?? d.role === 'server';
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, Number.isFinite(v) ? v : lo));
}
