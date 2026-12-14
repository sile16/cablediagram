/**
 * Quick build settings: the form the panel edits, saved between visits, and its
 * mapping to a QuickBuildConfig. Storage always comes from purerackdiagram (a
 * link pasted here, or sent by its "Cable this rack" button); this file only
 * holds the network around it.
 */

import { DEFAULT_AUTO_OPTIONS, type AutoCableOptions } from '../model/types';
import { familyOf } from '../pure/url';
import type { QuickBuildConfig } from './quickBuild';

export const PREFS_KEY = 'cablediagram:quickbuild:v2';

export interface QuickBuildForm {
  projectName: string;
  rackHeight: number;
  /** Storage from purerackdiagram, or none: just the network equipment (top-of-rack switches, panels). */
  storage: 'prd' | 'none';
  /** purerackdiagram link for the storage system. */
  url: string;
  arrayCount: number;
  mgmtCount: 0 | 1 | 2;
  mgmtModel: string;
  sanKind: 'none' | 'fc-switch' | 'patch';
  sanCount: 1 | 2;
  fcModel: string;
  patchModel: string;
  dataCount: 0 | 1 | 2;
  dataModel: string;
  /** A horizontal cable manager below each switch and panel. */
  cableManagers: boolean;
  auto: AutoCableOptions;
}

export const DEFAULT_FORM: QuickBuildForm = {
  projectName: 'New rack',
  rackHeight: 42,
  storage: 'prd',
  url: '',
  arrayCount: 1,
  mgmtCount: 2,
  mgmtModel: 'mgmt-48x1g-4x10g',
  sanKind: 'fc-switch',
  sanCount: 2,
  fcModel: 'fc-48x32g',
  patchModel: 'pp-24lc',
  dataCount: 2,
  dataModel: 'eth-48x25g-8x100g',
  cableManagers: false,
  auto: { ...DEFAULT_AUTO_OPTIONS },
};

/**
 * Network only (no storage): what changes from the usual defaults. No FC hosts means no SAN, and the
 * management switches have only the other switches to serve, so their management ports are cabled.
 */
export function networkOnly(f: QuickBuildForm): QuickBuildForm {
  return { ...f, storage: 'none', sanKind: 'none', auto: { ...f.auto, switchMgmt: true, dataSwitchMgmt: true } };
}

export const NETWORK_ONLY_FORM: QuickBuildForm = networkOnly(DEFAULT_FORM);

export function loadQuickBuildPrefs(): QuickBuildForm {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return DEFAULT_FORM;
    const v = JSON.parse(raw) as Partial<QuickBuildForm>;
    return { ...DEFAULT_FORM, ...v, auto: { ...DEFAULT_AUTO_OPTIONS, ...(v.auto ?? {}) } };
  } catch {
    return DEFAULT_FORM;
  }
}

/** Dispatched on window when the settings are saved from outside the panel (an incoming link). */
export const QUICK_BUILD_PREFS_EVENT = 'cablediagram:quick-build-prefs';

export function saveQuickBuildPrefs(f: QuickBuildForm, notify = false): void {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(f));
  } catch {
    // Private mode or quota: the settings just aren't remembered.
  }
  if (notify) window.dispatchEvent(new Event(QUICK_BUILD_PREFS_EVENT));
}

/** What the link says about the storage: FlashBlade or FlashArray, and the FlashArray host protocol when given. */
function storageKind(url: string): { family: 'fa' | 'fb'; protocol?: string } | undefined {
  const m = /[?&]model=([^&#]+)/i.exec(url);
  if (!m) return undefined;
  const protocol = /[?&]protocol=([^&#]+)/i.exec(url)?.[1]?.toLowerCase();
  return { family: familyOf(decodeURIComponent(m[1]!)), protocol };
}

/**
 * Network defaults that suit a storage link: FlashBlade has no FC and wants 100G data switches;
 * a FlashArray link says whether hosts use FC (FC switches) or Ethernet (no SAN).
 */
export function withNetworkFor(f: QuickBuildForm, url: string): QuickBuildForm {
  const kind = storageKind(url);
  const next = { ...f, url };
  if (!kind) return next;
  // A link means storage from purerackdiagram.
  next.storage = 'prd';
  const prev = storageKind(f.url);
  if (prev && prev.family === kind.family && prev.protocol === kind.protocol) return next;
  if (kind.family === 'fb') return { ...next, sanKind: 'none', dataModel: 'eth-32x100g' };
  return {
    ...next,
    // FC hosts need a SAN (keep a chosen patch panel); Ethernet hosts don't.
    sanKind: kind.protocol === 'eth' ? 'none' : next.sanKind === 'none' ? 'fc-switch' : next.sanKind,
    dataModel: prev?.family === 'fb' ? DEFAULT_FORM.dataModel : next.dataModel,
  };
}

export function formToConfig(f: QuickBuildForm): QuickBuildConfig {
  const none = f.storage === 'none';
  const fb = !none && storageKind(f.url)?.family === 'fb';
  return {
    projectName: f.projectName,
    rackHeight: f.rackHeight,
    storage: none ? { source: 'none' } : { source: 'url', url: f.url },
    arrayCount: f.arrayCount,
    mgmt: { count: f.mgmtCount, model: f.mgmtModel },
    san: { kind: fb ? 'none' : f.sanKind, count: f.sanCount, model: f.sanKind === 'patch' ? f.patchModel : f.fcModel },
    data: { count: f.dataCount, model: f.dataModel },
    cableManagers: f.cableManagers,
    auto: f.auto,
  };
}
