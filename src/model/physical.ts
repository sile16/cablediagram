/**
 * Physical dimensions for the 3D rack model and cable-length estimates.
 * All values are millimetres. Defaults are typical figures; customers can
 * override rack size per project and depth / mounting per device.
 */

import type { Device, Face, Rack } from './types';

export const MM_PER_U = 44.45;
/** Width of a 19-inch device including rack ears. */
export const RACK_19_MM = 482.6;
/** Front door to front rail clearance. */
export const FRONT_CLEARANCE_MM = 100;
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
  heightMm: number;
  /** Rail-to-rail depth: front rail at z = 0, rear rail at z = railDepthMm. */
  railDepthMm: number;
  /** Space each side between the 19" opening and the cabinet side, for vertical cable managers. */
  sideSpaceMm: number;
  slackM: number;
}

export function rackDims(rack: Pick<Rack, 'heightRu' | 'widthMm' | 'depthMm'>, slackM?: number): RackDims {
  const widthMm = clamp(rack.widthMm ?? DEFAULT_RACK_WIDTH_MM, 520, 1200);
  const depthMm = clamp(rack.depthMm ?? DEFAULT_RACK_DEPTH_MM, 600, 1400);
  return {
    widthMm,
    depthMm,
    heightMm: rack.heightRu * MM_PER_U,
    railDepthMm: Math.min(MAX_RAIL_DEPTH_MM, depthMm - FRONT_CLEARANCE_MM - REAR_CLEARANCE_MM),
    sideSpaceMm: (widthMm - RACK_19_MM) / 2,
    slackM: Math.max(0, slackM ?? DEFAULT_CABLE_SLACK_M),
  };
}

/** Typical chassis depth by device kind / role. */
export function defaultDepthMm(d: Pick<Device, 'kind' | 'role' | 'heightRu'>): number {
  if (d.kind === 'pure') return 760;
  switch (d.role) {
    case 'mgmt':
      return 300;
    case 'patch':
      return 120;
    case 'fc':
      return 440;
    case 'data':
      return d.heightRu >= 2 ? 600 : 520;
    default:
      return 500;
  }
}

export function deviceDepthMm(d: Device): number {
  return d.depthMm && d.depthMm > 0 ? d.depthMm : defaultDepthMm(d);
}

/** Pure systems mount on the front rails; switches and panels on the rails of the face their ports are on. */
export function deviceMount(d: Device): Face {
  return d.mount ?? (d.kind === 'pure' ? 'front' : d.portsFace);
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, Number.isFinite(v) ? v : lo));
}
