import type { DataMedia, RoutingStyle } from '../model/types';

export const ROUTING_OPTIONS: { value: RoutingStyle; label: string; title: string }[] = [
  { value: 'rounded', label: 'Rounded', title: 'Right-angle routing through the cable managers, with rounded bends' },
  { value: 'curvy', label: 'Curvy', title: 'Smooth curves port to port' },
];

export const DATA_MEDIA_OPTIONS: { value: DataMedia; label: string }[] = [
  { value: 'sr-optics', label: 'SR optics + multimode fiber' },
  { value: 'lr-optics', label: 'LR optics + single-mode fiber' },
  { value: 'bidi', label: 'BiDi optics (QSFP, LC duplex)' },
  { value: 'dac', label: 'DAC copper (≤ 5 m)' },
  { value: 'aoc', label: 'AOC active optical' },
];
