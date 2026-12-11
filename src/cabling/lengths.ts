/**
 * Standard orderable patch-cable lengths per cable kind, and rounding a routed
 * length up to the next one. Lengths are metres.
 */

import type { Cable } from '../catalog/media';

export const STANDARD_LENGTHS_M: Record<Cable['kind'], number[]> = {
  copper: [0.5, 1, 1.5, 2, 3, 5, 7, 10, 15, 20, 30],
  fiber: [1, 2, 3, 5, 7, 10, 15, 20, 30, 50],
  // Passive copper DAC; each cable also has its own maxLengthM (5 m at 25G/100G, 3 m at 50G-lane 200G/400G, 2 m at 800G).
  dac: [0.5, 1, 1.5, 2, 2.5, 3, 5],
  aoc: [1, 2, 3, 5, 7, 10, 15, 20, 30],
  sas: [0.5, 1, 2, 3, 4],
};

export interface OrderLength {
  /** Shortest standard length that covers the need, or the longest available when none does. */
  lengthM: number;
  /** True when even the longest standard length is too short. */
  tooLong: boolean;
}

/** Longest practical length for a specific cable, where it is shorter than its kind's list (e.g. 400G+ DAC). */
export function maxLengthM(c: Pick<Cable, 'kind' | 'ends' | 'maxLengthM'>): number | undefined {
  return c.maxLengthM;
}

export function orderLength(kind: Cable['kind'], neededM: number, maxM?: number): OrderLength {
  const list = STANDARD_LENGTHS_M[kind].filter((l) => maxM === undefined || l <= maxM);
  const fit = list.find((l) => l >= neededM - 1e-9);
  return fit !== undefined ? { lengthM: fit, tooLong: false } : { lengthM: list[list.length - 1]!, tooLong: true };
}

export function formatLength(m: number): string {
  return `${Number.isInteger(m) ? m : m.toFixed(1)} m`;
}
