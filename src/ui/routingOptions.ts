import type { DataMedia, RoutingStyle } from '../model/types';

export const ROUTING_OPTIONS: { value: RoutingStyle; label: string; title: string }[] = [
  { value: 'orthogonal', label: 'Square', title: 'Right-angle routing through cable managers' },
  { value: 'rounded', label: 'Rounded', title: 'Square routing with rounded bends' },
  { value: 'curvy', label: 'Curvy', title: 'Smooth curves port to port' },
  { value: 'straight', label: 'Straight', title: 'Direct straight lines' },
];

export const DATA_MEDIA_OPTIONS: { value: DataMedia; label: string }[] = [
  { value: 'sr-optics', label: 'SR optics + multimode fiber' },
  { value: 'lr-optics', label: 'LR optics + single-mode fiber' },
  { value: 'bidi', label: 'BiDi optics (QSFP, LC duplex)' },
  { value: 'dac', label: 'DAC copper (≤ 5 m)' },
  { value: 'aoc', label: 'AOC active optical' },
];
