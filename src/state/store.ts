import { create } from 'zustand';
import { autoCable } from '../cabling/autocable';
import { emptyProject } from '../model/factory';
import type { AutoCableOptions, Project, ViewSettings } from '../model/types';
import { loadPureImages, type PureImage } from '../pure/client';
import { fetchPureDevice, type PureFetchResult } from '../pure/client';
import { pruneDanglingConnections } from './operations';

export type Selection =
  | { type: 'device'; id: string }
  | { type: 'connection'; id: string }
  | { type: 'port'; deviceId: string; portId: string }
  | { type: 'rack'; id: string }
  | { type: 'tray'; id: string }
  | null;

export type Tool = 'select' | 'connect';
export type MainView = 'diagram' | 'floor' | '3d' | 'portmap' | 'bom' | 'issues';

export interface Toast {
  id: number;
  kind: 'info' | 'success' | 'error';
  message: string;
}

export interface ImageEntry {
  status: 'loading' | 'ready' | 'error';
  rear?: PureImage;
  front?: PureImage;
  error?: string;
}

const HISTORY_LIMIT = 200;
const COALESCE_MS = 1200;

interface State {
  project: Project;
  past: Project[];
  future: Project[];
  lastCommit?: { key: string; at: number };

  selection: Selection;
  hoveredConn: string | null;
  hoveredPort: string | null;
  tool: Tool;
  connectFrom: { deviceId: string; portId: string } | null;
  mainView: MainView;
  images: Record<string, ImageEntry>;
  toasts: Toast[];
  busy: string | null;
  /** A system sent from purerackdiagram, waiting for the user to choose where it goes. */
  incoming: PureFetchResult | null;
  setIncoming: (r: PureFetchResult | null) => void;
  fitRequest: number;
  /** View-only share link: edits are refused and autosave is off (see state/session.ts). */
  readOnly: boolean;

  /** Apply a change with undo history. `coalesceKey` merges rapid edits (typing, dragging). */
  commit: (mutate: (draft: Project) => void, coalesceKey?: string) => void;
  /** Change view settings (not part of undo history). */
  setView: (patch: Partial<ViewSettings>) => void;
  /** Replace the project and clear history (new / open / share link). */
  loadProject: (p: Project) => void;
  /** Replace the project as an undoable step (quick build). */
  replaceProject: (p: Project) => void;
  undo: () => void;
  redo: () => void;

  select: (s: Selection) => void;
  setHoveredConn: (id: string | null) => void;
  setHoveredPort: (key: string | null) => void;
  setTool: (t: Tool) => void;
  setConnectFrom: (p: { deviceId: string; portId: string } | null) => void;
  setMainView: (v: MainView) => void;
  requestFit: () => void;
  setReadOnly: (readOnly: boolean) => void;

  toast: (kind: Toast['kind'], message: string) => void;
  dismissToast: (id: number) => void;
  setBusy: (msg: string | null) => void;

  ensureImages: (url: string) => void;
  /** Re-fetch Pure devices whose ports are missing (share links) - not recorded in history. */
  hydratePureDevices: () => Promise<void>;
  runAutoCable: (opts?: AutoCableOptions) => void;
}

let toastSeq = 0;

function stamp(p: Project): Project {
  return { ...p, updatedAt: new Date().toISOString() };
}

export const useStore = create<State>()((set, get) => ({
  project: emptyProject(),
  past: [],
  future: [],
  selection: null,
  hoveredConn: null,
  hoveredPort: null,
  tool: 'select',
  connectFrom: null,
  mainView: 'diagram',
  images: {},
  toasts: [],
  busy: null,
  incoming: null,
  setIncoming: (incoming) => set({ incoming }),
  fitRequest: 0,
  readOnly: false,

  commit: (mutate, coalesceKey) => {
    const { project, past, lastCommit, readOnly } = get();
    if (readOnly) return;
    const draft = structuredClone(project);
    mutate(draft);
    const now = Date.now();
    const coalesce = !!coalesceKey && lastCommit?.key === coalesceKey && now - lastCommit.at < COALESCE_MS;
    set({
      project: stamp(draft),
      past: coalesce ? past : [...past, project].slice(-HISTORY_LIMIT),
      future: [],
      lastCommit: coalesceKey ? { key: coalesceKey, at: now } : undefined,
    });
  },

  setView: (patch) => set((s) => ({ project: { ...s.project, view: { ...s.project.view, ...patch } } })),

  loadProject: (p) => {
    set({ project: p, past: [], future: [], selection: null, connectFrom: null, hoveredConn: null, lastCommit: undefined });
    for (const d of p.devices) if (d.pure) get().ensureImages(d.pure.url);
    get().requestFit();
  },

  replaceProject: (p) => {
    if (get().readOnly) return;
    get().commit((d) => {
      Object.assign(d, structuredClone(p));
    });
    set({ selection: null, connectFrom: null, hoveredConn: null });
    for (const d of p.devices) if (d.pure) get().ensureImages(d.pure.url);
    get().requestFit();
  },

  undo: () => {
    const { past, project, future, readOnly } = get();
    if (readOnly) return;
    const prev = past[past.length - 1];
    if (!prev) return;
    set({ project: { ...prev, view: project.view }, past: past.slice(0, -1), future: [project, ...future], lastCommit: undefined });
  },

  redo: () => {
    const { past, project, future, readOnly } = get();
    if (readOnly) return;
    const next = future[0];
    if (!next) return;
    set({ project: { ...next, view: project.view }, past: [...past, project], future: future.slice(1), lastCommit: undefined });
  },

  select: (selection) => set({ selection }),
  setHoveredConn: (hoveredConn) => set({ hoveredConn }),
  setHoveredPort: (hoveredPort) => set({ hoveredPort }),
  setTool: (tool) => set((s) => ({ tool: s.readOnly ? 'select' : tool, connectFrom: null })),
  setConnectFrom: (connectFrom) => set({ connectFrom }),
  setMainView: (mainView) => set({ mainView }),
  requestFit: () => set((s) => ({ fitRequest: s.fitRequest + 1 })),
  setReadOnly: (readOnly) => set(readOnly ? { readOnly, tool: 'select', connectFrom: null, past: [], future: [] } : { readOnly }),

  toast: (kind, message) => {
    const id = ++toastSeq;
    // Replace an identical toast instead of stacking duplicates.
    set((s) => ({ toasts: [...s.toasts.filter((t) => t.message !== message).slice(-2), { id, kind, message }] }));
    setTimeout(() => get().dismissToast(id), kind === 'error' ? 9000 : 4500);
  },
  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
  setBusy: (busy) => set({ busy }),

  ensureImages: (url) => {
    const existing = get().images[url];
    if (existing && existing.status !== 'error') return;
    set((s) => ({ images: { ...s.images, [url]: { status: 'loading' } } }));
    const source = get().project.devices.find((d) => d.pure?.url === url)?.pure;
    if (!source) return;
    loadPureImages(source)
      .then((r) => {
        const status = r.rear || r.front ? 'ready' : 'error';
        set((s) => ({
          images: {
            ...s.images,
            [url]: { status, rear: r.rear, front: r.front, error: status === 'error' ? 'Could not load images from purerackdiagram.' : undefined },
          },
        }));
      })
      .catch((e: unknown) => {
        set((s) => ({ images: { ...s.images, [url]: { status: 'error', error: e instanceof Error ? e.message : String(e) } } }));
      });
  },

  hydratePureDevices: async () => {
    const missing = get().project.devices.filter((d) => d.kind === 'pure' && d.pure && d.ports.length === 0);
    if (!missing.length) return;
    get().setBusy('Loading Pure devices from purerackdiagram…');
    try {
      const results = await Promise.allSettled(missing.map((d) => fetchPureDevice(d.pure!.url)));
      const failures: string[] = [];
      set((s) => {
        const project = structuredClone(s.project);
        results.forEach((r, i) => {
          const dev = project.devices.find((d) => d.id === missing[i]!.id);
          if (!dev) return;
          if (r.status === 'fulfilled') {
            dev.ports = r.value.ports;
            dev.width = r.value.width;
            dev.pure = r.value.source;
          } else {
            failures.push(`${dev.name}: ${r.reason instanceof Error ? r.reason.message : String(r.reason)}`);
          }
        });
        return { project };
      });
      for (const d of missing) if (d.pure) get().ensureImages(d.pure.url);
      if (failures.length) get().toast('error', `Some devices could not be loaded. ${failures.join(' ')}`);
    } finally {
      get().setBusy(null);
    }
  },

  runAutoCable: (opts) => {
    const { project, readOnly } = get();
    if (readOnly) return;
    const options = opts ?? project.autoOptions;
    const before = project.connections.filter((c) => c.auto).length;
    const result = autoCable(project, options);
    get().commit((d) => {
      d.autoOptions = options;
      d.connections = result.connections;
      pruneDanglingConnections(d);
    });
    const after = result.connections.filter((c) => c.auto).length;
    const kept = result.connections.length - after;
    get().toast(
      result.notes.length ? 'error' : 'success',
      result.notes.length
        ? `Auto-cabled ${after} links (${kept} manual kept). ${result.notes.length} port(s) could not be placed: ${result.notes.slice(0, 3).join(' ')}${result.notes.length > 3 ? ' …' : ''}`
        : `Auto-cabled ${after} links${before ? ` (replaced ${before})` : ''}${kept ? `, kept ${kept} manual` : ''}.`,
    );
  },
}));

/** Non-hook access for event handlers. */
export const store = useStore;
