/**
 * Floor plan: the racks and overhead cable trays seen from above, in mm.
 * Drag racks to place them (they snap to the 50 mm grid and to neighbouring
 * racks, to build rows), rotate them, and draw trays as polylines. Cables
 * between racks are drawn along their 3D route so tray coverage is visible.
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { category } from '../../catalog/categories';
import { computeModel3D, rackToWorld } from '../../layout3d/model3d';
import { RACK_19_MM, rackDims } from '../../model/physical';
import { footprint, trayInUse } from '../../model/racks';
import type { CableTray, FloorPoint, Project, Rack, RackRotation } from '../../model/types';
import { addRack, addTray } from '../../state/operations';
import { store, useStore } from '../../state/store';
import { Icon } from '../common';

interface ViewXf {
  x: number;
  y: number;
  /** Screen px per mm. */
  k: number;
}

type Drag =
  | { kind: 'pan'; sx: number; sy: number; orig: ViewXf; moved: boolean; onClick?: () => void }
  | { kind: 'rack'; id: string; start: FloorPoint; orig: FloorPoint; pos: FloorPoint; moved: boolean }
  | { kind: 'vertex'; trayId: string; index: number; pos: FloorPoint; moved: boolean }
  | { kind: 'tray'; trayId: string; start: FloorPoint; delta: FloorPoint; moved: boolean };

const GRID_MM = 50;
const TILE_MM = 600;
const MIN_K = 0.01;
const MAX_K = 2;
/** Snap distance in screen pixels. */
const SNAP_PX = 14;

const snap = (v: number) => Math.round(v / GRID_MM) * GRID_MM;

/** Plan polygon (SVG points) of a rack-local rectangle: x across from the left as seen from the front, z from the front rail back. */
function localRect(r: Rack, x0: number, x1: number, z0: number, z1: number): string {
  const dims = rackDims(r);
  return [
    [x0, z0],
    [x1, z0],
    [x1, z1],
    [x0, z1],
  ]
    .map(([x, z]) => {
      const w = rackToWorld(r, dims, { x: x!, y: 0, z: z! });
      return `${w.x},${w.z}`;
    })
    .join(' ');
}

/** The four posts, the front and rear rails between them, and the vertical cable managers in the side space, as plan polygons. */
function postsOf(r: Rack): { posts: string[]; rails: string[]; managers: string[] } {
  const d = rackDims(r);
  const P = 45;
  const posts: string[] = [];
  for (const [x0, x1] of [
    [-P, 0],
    [RACK_19_MM, RACK_19_MM + P],
  ] as const)
    for (const z of [0, d.railDepthMm]) posts.push(localRect(r, x0, x1, z - P / 2, z + P / 2));
  const side = Math.max(0, d.sideSpaceMm - P - 10);
  const managers = side > 10 ? [localRect(r, -P - side, -P, 0, d.railDepthMm), localRect(r, RACK_19_MM + P, RACK_19_MM + P + side, 0, d.railDepthMm)] : [];
  const rails = [0, d.railDepthMm].map((z) => localRect(r, 0, RACK_19_MM, z - 4, z + 4));
  return { posts, rails, managers };
}

/** The front edge of a rack's footprint as a line segment (rotation 0 = bottom edge). */
function frontEdge(r: Rack): [FloorPoint, FloorPoint] {
  const f = footprint(r);
  const hx = f.sx / 2;
  const hy = f.sy / 2;
  switch (r.rotation) {
    case 90:
      return [
        { x: r.x - hx, y: r.y - hy },
        { x: r.x - hx, y: r.y + hy },
      ];
    case 180:
      return [
        { x: r.x - hx, y: r.y - hy },
        { x: r.x + hx, y: r.y - hy },
      ];
    case 270:
      return [
        { x: r.x + hx, y: r.y - hy },
        { x: r.x + hx, y: r.y + hy },
      ];
    default:
      return [
        { x: r.x - hx, y: r.y + hy },
        { x: r.x + hx, y: r.y + hy },
      ];
  }
}

/** Snap a rack centre to the grid and to neighbouring racks (side by side, back to back, same row or column). */
function snapRack(project: Project, rack: Rack, p: FloorPoint, tol: number): FloorPoint {
  const f = footprint(rack);
  let best = { x: snap(p.x), dx: tol, y: snap(p.y), dy: tol };
  for (const o of project.racks) {
    if (o.id === rack.id) continue;
    const of = footprint(o);
    for (const cx of [o.x, o.x - of.sx / 2 - f.sx / 2, o.x + of.sx / 2 + f.sx / 2]) {
      const d = Math.abs(cx - p.x);
      if (d < best.dx) best = { ...best, x: cx, dx: d };
    }
    for (const cy of [o.y, o.y - of.sy / 2 - f.sy / 2, o.y + of.sy / 2 + f.sy / 2]) {
      const d = Math.abs(cy - p.y);
      if (d < best.dy) best = { ...best, y: cy, dy: d };
    }
  }
  return { x: best.x, y: best.y };
}

/** Snap a tray point: to rack centre lines, else the grid; and straight along an axis from the previous point. */
function snapTrayPoint(project: Project, p: FloorPoint, prev: FloorPoint | undefined, tol: number): FloorPoint {
  let x = snap(p.x);
  let y = snap(p.y);
  let dx = tol;
  let dy = tol;
  for (const r of project.racks) {
    if (Math.abs(r.x - p.x) < dx) [x, dx] = [r.x, Math.abs(r.x - p.x)];
    if (Math.abs(r.y - p.y) < dy) [y, dy] = [r.y, Math.abs(r.y - p.y)];
  }
  if (prev) {
    if (Math.abs(p.x - prev.x) < tol) x = prev.x;
    if (Math.abs(p.y - prev.y) < tol) y = prev.y;
  }
  return { x, y };
}

function contentBounds(project: Project): { x0: number; y0: number; x1: number; y1: number } {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const r of project.racks) {
    const f = footprint(r);
    x0 = Math.min(x0, r.x - f.sx / 2);
    x1 = Math.max(x1, r.x + f.sx / 2);
    y0 = Math.min(y0, r.y - f.sy / 2);
    y1 = Math.max(y1, r.y + f.sy / 2);
  }
  for (const t of project.trays)
    for (const q of t.points) {
      x0 = Math.min(x0, q.x);
      x1 = Math.max(x1, q.x);
      y0 = Math.min(y0, q.y);
      y1 = Math.max(y1, q.y);
    }
  if (!Number.isFinite(x0)) return { x0: -1000, y0: -1000, x1: 1000, y1: 1000 };
  return { x0, y0, x1, y1 };
}

export function FloorPlan() {
  const project = useStore((s) => s.project);
  const selection = useStore((s) => s.selection);
  const readOnly = useStore((s) => s.readOnly);
  const fitRequest = useStore((s) => s.fitRequest);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [xf, setXf] = useState<ViewXf>({ x: 0, y: 0, k: 0.15 });
  const [drag, setDrag] = useState<Drag | null>(null);
  const [tool, setTool] = useState<'select' | 'tray'>('select');
  const [draft, setDraft] = useState<FloorPoint[]>([]);
  const [cursor, setCursor] = useState<FloorPoint | null>(null);
  const [showCables, setShowCables] = useState(true);

  const model = useMemo(() => (showCables ? computeModel3D(project) : undefined), [project, showCables]);
  const connById = useMemo(() => new Map(project.connections.map((c) => [c.id, c])), [project.connections]);
  const hidden = project.view.hiddenCategories;

  // ---------- view transform
  const fit = useCallback(() => {
    const el = wrapRef.current;
    if (!el) return;
    const { width, height } = el.getBoundingClientRect();
    if (!width || !height) return;
    const b = contentBounds(store.getState().project);
    const pad = 1200;
    const w = b.x1 - b.x0 + 2 * pad;
    const h = b.y1 - b.y0 + 2 * pad;
    const k = Math.max(MIN_K, Math.min(MAX_K, Math.min(width / w, height / h)));
    setXf({ k, x: width / 2 - ((b.x0 + b.x1) / 2) * k, y: height / 2 - ((b.y0 + b.y1) / 2) * k });
  }, []);
  useLayoutEffect(() => fit(), [fit]);
  useEffect(() => {
    if (fitRequest) fit();
  }, [fitRequest, fit]);

  const toWorld = useCallback(
    (clientX: number, clientY: number): FloorPoint => {
      const r = wrapRef.current!.getBoundingClientRect();
      return { x: (clientX - r.left - xf.x) / xf.k, y: (clientY - r.top - xf.y) / xf.k };
    },
    [xf],
  );
  const zoomAt = useCallback((clientX: number, clientY: number, factor: number) => {
    const r = wrapRef.current!.getBoundingClientRect();
    const sx = clientX - r.left;
    const sy = clientY - r.top;
    setXf((v) => {
      const k = Math.max(MIN_K, Math.min(MAX_K, v.k * factor));
      return { k, x: sx - ((sx - v.x) / v.k) * k, y: sy - ((sy - v.y) / v.k) * k };
    });
  }, []);
  const zoomCentre = (factor: number) => {
    const r = wrapRef.current!.getBoundingClientRect();
    zoomAt(r.left + r.width / 2, r.top + r.height / 2, factor);
  };
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) zoomAt(e.clientX, e.clientY, Math.exp(-e.deltaY * 0.01));
      else setXf((v) => ({ ...v, x: v.x - (e.shiftKey ? e.deltaY : e.deltaX), y: v.y - (e.shiftKey ? 0 : e.deltaY) }));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoomAt]);

  // ---------- tray drawing
  const finishTray = useCallback(
    (points: FloorPoint[]) => {
      const pts = points.filter((q, i) => i === 0 || q.x !== points[i - 1]!.x || q.y !== points[i - 1]!.y);
      setDraft([]);
      setTool('select');
      if (pts.length < 2) return;
      const s = store.getState();
      let id = '';
      s.commit((p) => void (id = addTray(p, pts).id));
      s.select({ type: 'tray', id });
    },
    [setDraft],
  );
  useEffect(() => {
    if (tool !== 'tray') return;
    const onKey = (e: KeyboardEvent) => {
      // Typing in a field (e.g. the Inspector) keeps its own keys.
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
      if (e.key === 'Escape') {
        e.stopImmediatePropagation();
        setDraft([]);
        setTool('select');
      } else if (e.key === 'Enter') {
        e.stopImmediatePropagation();
        finishTray(draft);
      } else if (e.key === 'Backspace' || e.key === 'Delete') {
        // Never fall through to the app's Delete shortcut while drawing: it would delete the selection.
        e.stopImmediatePropagation();
        e.preventDefault();
        if (draft.length) setDraft(draft.slice(0, -1));
      }
    };
    // Capture phase, so the app-wide shortcuts don't also act on these keys.
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [tool, draft, finishTray]);

  // ---------- pointer handling
  const hit = (el: Element | null) => ({
    rack: el?.closest('[data-rack]')?.getAttribute('data-rack'),
    tray: el?.closest('[data-tray]')?.getAttribute('data-tray'),
    vertex: el?.closest('[data-vertex]')?.getAttribute('data-vertex'),
  });
  const tol = SNAP_PX / xf.k;

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0 && e.button !== 1) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const w = toWorld(e.clientX, e.clientY);
    const pan = (onClick?: () => void) => setDrag({ kind: 'pan', sx: e.clientX, sy: e.clientY, orig: xf, moved: false, onClick });
    if (e.button === 1 || e.altKey) return pan();
    if (tool === 'tray' && !readOnly) {
      const prev = draft[draft.length - 1];
      setDraft([...draft, snapTrayPoint(project, w, prev, tol)]);
      return;
    }
    const t = hit(e.target as Element);
    const s = store.getState();
    if (t.vertex && !readOnly) {
      const [trayId, i] = t.vertex.split('|') as [string, string];
      const tray = project.trays.find((x) => x.id === trayId)!;
      setDrag({ kind: 'vertex', trayId, index: Number(i), pos: tray.points[Number(i)]!, moved: false });
      return;
    }
    if (t.rack) {
      const rack = project.racks.find((r) => r.id === t.rack)!;
      s.select({ type: 'rack', id: rack.id });
      if (readOnly) return pan(() => s.select({ type: 'rack', id: rack.id }));
      setDrag({ kind: 'rack', id: rack.id, start: w, orig: { x: rack.x, y: rack.y }, pos: { x: rack.x, y: rack.y }, moved: false });
      return;
    }
    if (t.tray) {
      s.select({ type: 'tray', id: t.tray });
      if (readOnly) return pan(() => s.select({ type: 'tray', id: t.tray! }));
      setDrag({ kind: 'tray', trayId: t.tray, start: w, delta: { x: 0, y: 0 }, moved: false });
      return;
    }
    pan(() => s.select(null));
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const w = toWorld(e.clientX, e.clientY);
    if (tool === 'tray') setCursor(snapTrayPoint(project, w, draft[draft.length - 1], tol));
    if (!drag) return;
    if (drag.kind === 'pan') {
      const dx = e.clientX - drag.sx;
      const dy = e.clientY - drag.sy;
      setXf({ ...drag.orig, x: drag.orig.x + dx, y: drag.orig.y + dy });
      if (!drag.moved && Math.hypot(dx, dy) > 3) setDrag({ ...drag, moved: true });
    } else if (drag.kind === 'rack') {
      const rack = project.racks.find((r) => r.id === drag.id)!;
      const raw = { x: drag.orig.x + w.x - drag.start.x, y: drag.orig.y + w.y - drag.start.y };
      const moved = drag.moved || Math.hypot(w.x - drag.start.x, w.y - drag.start.y) * xf.k > 4;
      setDrag({ ...drag, pos: moved ? snapRack(project, rack, raw, tol) : drag.orig, moved });
    } else if (drag.kind === 'vertex') {
      const tray = project.trays.find((t) => t.id === drag.trayId)!;
      const neighbour = tray.points[drag.index - 1] ?? tray.points[drag.index + 1];
      setDrag({ ...drag, pos: snapTrayPoint(project, w, neighbour, tol), moved: true });
    } else if (drag.kind === 'tray') {
      const moved = drag.moved || Math.hypot(w.x - drag.start.x, w.y - drag.start.y) * xf.k > 4;
      setDrag({ ...drag, delta: moved ? { x: snap(w.x - drag.start.x), y: snap(w.y - drag.start.y) } : { x: 0, y: 0 }, moved });
    }
  };

  const onPointerUp = () => {
    const d = drag;
    setDrag(null);
    if (!d) return;
    const s = store.getState();
    if (d.kind === 'pan') {
      if (!d.moved) d.onClick?.();
    } else if (d.kind === 'rack' && d.moved && (d.pos.x !== d.orig.x || d.pos.y !== d.orig.y)) {
      s.commit((p) => {
        const r = p.racks.find((x) => x.id === d.id)!;
        r.x = Math.round(d.pos.x);
        r.y = Math.round(d.pos.y);
      });
    } else if (d.kind === 'vertex' && d.moved) {
      s.commit((p) => {
        const t = p.trays.find((x) => x.id === d.trayId)!;
        t.points[d.index] = { x: Math.round(d.pos.x), y: Math.round(d.pos.y) };
      });
    } else if (d.kind === 'tray' && d.moved && (d.delta.x || d.delta.y)) {
      s.commit((p) => {
        const t = p.trays.find((x) => x.id === d.trayId)!;
        t.points = t.points.map((q) => ({ x: q.x + d.delta.x, y: q.y + d.delta.y }));
      });
    }
  };

  const onDoubleClick = (e: React.MouseEvent) => {
    if (tool === 'tray') {
      // The two clicks of the double-click already added the last point (twice).
      finishTray(draft);
      return;
    }
    // Hit-test under the cursor: pointer capture makes the wrapper the event target.
    const t = hit(document.elementFromPoint(e.clientX, e.clientY));
    if (t.vertex && !readOnly) {
      const [trayId, i] = t.vertex.split('|') as [string, string];
      const tray = project.trays.find((x) => x.id === trayId)!;
      if (tray.points.length <= 2) {
        store.getState().toast('info', 'A tray needs at least two points. Delete the tray from the Inspector instead.');
        return;
      }
      store.getState().commit((p) => void p.trays.find((x) => x.id === trayId)!.points.splice(Number(i), 1));
    } else if (t.tray && !readOnly) {
      // Insert a point on the clicked segment.
      const tray = project.trays.find((x) => x.id === t.tray)!;
      const w = toWorld(e.clientX, e.clientY);
      let best = { i: 1, d: Infinity };
      for (let i = 1; i < tray.points.length; i++) {
        const a = tray.points[i - 1]!;
        const b = tray.points[i]!;
        const len2 = (b.x - a.x) ** 2 + (b.y - a.y) ** 2 || 1;
        const u = Math.max(0, Math.min(1, ((w.x - a.x) * (b.x - a.x) + (w.y - a.y) * (b.y - a.y)) / len2));
        const d = Math.hypot(a.x + u * (b.x - a.x) - w.x, a.y + u * (b.y - a.y) - w.y);
        if (d < best.d) best = { i, d };
      }
      store.getState().commit((p) => void p.trays.find((x) => x.id === t.tray)!.points.splice(best.i, 0, { x: snap(w.x), y: snap(w.y) }));
    } else if (!t.rack && !t.tray) {
      zoomAt(e.clientX, e.clientY, 1.6);
    }
  };

  // ---------- live geometry (with the drag applied)
  const racks = project.racks.map((r) => (drag?.kind === 'rack' && drag.id === r.id ? { ...r, x: drag.pos.x, y: drag.pos.y } : r));
  const trays: CableTray[] = project.trays.map((t) => {
    if (drag?.kind === 'vertex' && drag.trayId === t.id) return { ...t, points: t.points.map((q, i) => (i === drag.index ? drag.pos : q)) };
    if (drag?.kind === 'tray' && drag.trayId === t.id) return { ...t, points: t.points.map((q) => ({ x: q.x + drag.delta.x, y: q.y + drag.delta.y })) };
    return t;
  });
  const dragging = !!drag && drag.kind !== 'pan' && drag.moved;
  const selRack = selection?.type === 'rack' ? project.racks.find((r) => r.id === selection.id) : undefined;
  const px = (n: number) => n / xf.k;

  const rotateSelected = () => {
    if (!selRack) return;
    store.getState().commit((p) => {
      const r = p.racks.find((x) => x.id === selRack.id)!;
      r.rotation = ((r.rotation + 90) % 360) as RackRotation;
    });
  };

  return (
    <div className="floorplan" data-testid="floorplan">
      <div
        ref={wrapRef}
        className={`canvas-wrap floor-canvas${tool === 'tray' ? ' tool-connect' : ''}${drag?.kind === 'pan' && drag.moved ? ' panning' : ''}`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerLeave={() => setCursor(null)}
        onDoubleClick={onDoubleClick}
      >
        <svg role="img" aria-label={`${project.name} floor plan`}>
          <defs>
            <pattern id="floor-tiles" width={TILE_MM} height={TILE_MM} patternUnits="userSpaceOnUse">
              <rect width={TILE_MM} height={TILE_MM} fill="#f4f5f8" />
              <path d={`M${TILE_MM},0 L0,0 0,${TILE_MM}`} fill="none" stroke="#dfe3e9" strokeWidth={px(1)} />
            </pattern>
          </defs>
          <g transform={`translate(${xf.x},${xf.y}) scale(${xf.k})`}>
            <rect x={-200000} y={-200000} width={400000} height={400000} fill="url(#floor-tiles)" />

            {/* Racks */}
            {racks.map((r) => {
              const f = footprint(r);
              const sel = selection?.type === 'rack' && selection.id === r.id;
              const [fa, fb] = frontEdge(r);
              const turned = r.rotation === 90 || r.rotation === 270;
              const inward = { x: r.x - (fa.x + fb.x) / 2, y: r.y - (fa.y + fb.y) / 2 };
              const il = Math.hypot(inward.x, inward.y) || 1;
              const frontLabel = { x: (fa.x + fb.x) / 2 + (inward.x / il) * 230, y: (fa.y + fb.y) / 2 + (inward.y / il) * 230 };
              return (
                <g key={r.id} data-rack={r.id} data-testid={`floor-rack-${r.name}`} style={{ cursor: readOnly ? 'pointer' : 'move' }}>
                  <rect
                    x={r.x - f.sx / 2}
                    y={r.y - f.sy / 2}
                    width={f.sx}
                    height={f.sy}
                    rx={20}
                    fill={sel ? '#fff4ec' : '#ffffff'}
                    stroke={sel ? '#fe5000' : '#3b414b'}
                    strokeWidth={px(sel ? 2.5 : 1.5)}
                  />
                  {(() => {
                    const { posts, rails, managers } = postsOf(r);
                    return (
                      <g pointerEvents="none" data-testid={`floor-posts-${r.name}`}>
                        {managers.map((pts, i) => (
                          <polygon key={`m${i}`} points={pts} fill="#e8ecf2" stroke="#b4bcc8" strokeWidth={px(1)} strokeDasharray={`${px(4)} ${px(3)}`}>
                            <title>Vertical cable manager space</title>
                          </polygon>
                        ))}
                        {rails.map((pts, i) => (
                          <polygon key={`r${i}`} points={pts} fill="#9aa2ae">
                            <title>{i ? 'Rear rail' : 'Front rail'}</title>
                          </polygon>
                        ))}
                        {posts.map((pts, i) => (
                          <polygon key={`p${i}`} points={pts} fill="#3b414b">
                            <title>Rack post</title>
                          </polygon>
                        ))}
                      </g>
                    );
                  })()}
                  <line x1={fa.x} y1={fa.y} x2={fb.x} y2={fb.y} stroke="#fe5000" strokeWidth={px(4)} strokeLinecap="round" />
                  <text
                    x={frontLabel.x}
                    y={frontLabel.y}
                    fontSize={70}
                    fill="#c04000"
                    textAnchor="middle"
                    dominantBaseline="middle"
                    fontFamily="Arial, sans-serif"
                    letterSpacing={8}
                    transform={turned ? `rotate(${r.rotation === 90 ? -90 : 90} ${frontLabel.x} ${frontLabel.y})` : undefined}
                  >
                    FRONT
                  </text>
                </g>
              );
            })}

            {/* Trays (overhead ones above the racks as seen from above; under-floor ones drawn in blue). Trays of the other level are faded. */}
            {trays.map((t) => {
              const sel = selection?.type === 'tray' && selection.id === t.id;
              const under = t.level === 'underfloor';
              const used = trayInUse(t, project.cableRoute);
              const d = t.points.map((q, i) => `${i ? 'L' : 'M'}${q.x},${q.y}`).join(' ');
              const a = t.points[0]!;
              const b = t.points[1]!;
              const ang = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
              const upright = ang > 90 || ang < -90 ? ang + 180 : ang;
              return (
                <g
                  key={t.id}
                  data-tray={t.id}
                  data-testid={`floor-tray-${t.name}`}
                  data-level={under ? 'underfloor' : 'overhead'}
                  opacity={used || sel ? 1 : 0.4}
                  style={{ cursor: readOnly ? 'pointer' : 'move' }}
                >
                  {/* The band is see-through to the pointer so racks under a tray stay easy to grab; the centre line selects the tray. */}
                  <path
                    d={d}
                    fill="none"
                    pointerEvents="none"
                    stroke={sel ? 'rgba(254,80,0,0.35)' : under ? 'rgba(47,111,219,0.22)' : 'rgba(110,122,140,0.38)'}
                    strokeWidth={t.widthMm}
                    strokeLinejoin="round"
                    strokeLinecap="square"
                  />
                  <path
                    d={d}
                    fill="none"
                    pointerEvents="none"
                    stroke={sel ? '#fe5000' : under ? '#2f6fdb' : '#6e7a8c'}
                    strokeWidth={px(1.2)}
                    strokeDasharray={under ? `${px(2)} ${px(4)}` : `${px(8)} ${px(5)}`}
                  />
                  <path d={d} fill="none" stroke="transparent" strokeWidth={px(12)} pointerEvents="stroke" data-testid={`floor-tray-hit-${t.name}`} />
                  <text
                    pointerEvents="none"
                    x={(a.x + b.x) / 2}
                    y={(a.y + b.y) / 2 - t.widthMm / 2 - 40}
                    fontSize={90}
                    textAnchor="middle"
                    fill="#4a5361"
                    fontFamily="Arial, sans-serif"
                    transform={`rotate(${upright} ${(a.x + b.x) / 2} ${(a.y + b.y) / 2})`}
                  >
                    {t.name} · {under ? `under floor, ${(t.heightMm / 1000).toFixed(2)} m deep` : `${(t.heightMm / 1000).toFixed(2)} m`}
                    {used ? '' : ' (not used)'}
                  </text>
                  {sel &&
                    !readOnly &&
                    t.points.map((q, i) => (
                      <circle
                        key={i}
                        data-vertex={`${t.id}|${i}`}
                        cx={q.x}
                        cy={q.y}
                        r={px(7)}
                        fill="#fff"
                        stroke="#fe5000"
                        strokeWidth={px(2)}
                        style={{ cursor: 'grab' }}
                      />
                    ))}
                </g>
              );
            })}

            {/* Rack names on top of the trays */}
            <g pointerEvents="none">
              {racks.map((r) => {
                const f = footprint(r);
                const fontName = Math.min(f.sx, f.sy) * 0.2;
                return (
                  <g key={r.id}>
                    <text
                      x={r.x}
                      y={r.y}
                      fontSize={fontName}
                      fontWeight={700}
                      textAnchor="middle"
                      fill="#1b2230"
                      stroke="rgba(255,255,255,0.85)"
                      strokeWidth={fontName * 0.14}
                      paintOrder="stroke"
                      fontFamily="Arial, sans-serif"
                    >
                      {r.name}
                    </text>
                    <text x={r.x} y={r.y + fontName * 0.95} fontSize={fontName * 0.6} textAnchor="middle" fill="#5f6b7d" fontFamily="Arial, sans-serif">
                      {r.heightRu}U · {f.w}×{f.d}
                    </text>
                  </g>
                );
              })}
            </g>

            {/* Cables between racks, along their routed path */}
            {model && !dragging && (
              <g pointerEvents="none" data-testid="floor-cables">
                {model.routes
                  .filter((r) => r.crossRack)
                  .map((r) => {
                    const c = connById.get(r.connId);
                    if (!c || hidden.includes(c.category)) return null;
                    return (
                      <polyline
                        key={r.connId}
                        points={r.points.map((q) => `${q.x},${q.z}`).join(' ')}
                        fill="none"
                        stroke={category(c.category).color}
                        strokeOpacity={0.75}
                        strokeWidth={px(1.5)}
                        strokeDasharray={r.trayIds.length ? undefined : `${px(6)} ${px(4)}`}
                      />
                    );
                  })}
              </g>
            )}

            {/* Tray being drawn */}
            {tool === 'tray' && (draft.length > 0 || cursor) && (
              <g pointerEvents="none">
                <polyline
                  points={[...draft, ...(cursor ? [cursor] : [])].map((q) => `${q.x},${q.y}`).join(' ')}
                  fill="none"
                  stroke="rgba(254,80,0,0.35)"
                  strokeWidth={300}
                  strokeLinejoin="round"
                />
                {[...draft, ...(cursor ? [cursor] : [])].map((q, i) => (
                  <circle key={i} cx={q.x} cy={q.y} r={px(5)} fill="#fe5000" />
                ))}
              </g>
            )}
          </g>
        </svg>

        <ScaleBar k={xf.k} />
        <div className="zoom-controls no-print">
          <button type="button" title="Zoom in" aria-label="Zoom in" onClick={() => zoomCentre(1.25)}>
            <Icon name="plus" />
          </button>
          <button type="button" title="Zoom out" aria-label="Zoom out" onClick={() => zoomCentre(0.8)}>
            <Icon name="minus" />
          </button>
          <button type="button" title="Fit to screen (F)" aria-label="Fit to screen" onClick={fit}>
            <Icon name="fit" />
          </button>
        </div>
      </div>

      <div className="floor-toolbar" role="toolbar" aria-label="Floor plan">
        {!readOnly && (
          <>
            <button
              type="button"
              className="btn small"
              onClick={() => {
                const s = store.getState();
                let id = '';
                s.commit((p) => void (id = addRack(p).id));
                s.select({ type: 'rack', id });
              }}
            >
              <Icon name="plus" size={14} /> Rack
            </button>
            <button type="button" className="btn small" disabled={!selRack} onClick={rotateSelected} title="Rotate the selected rack 90° (R)">
              <Icon name="rotate" size={14} /> Rotate
            </button>
            <button
              type="button"
              className={`btn small${tool === 'tray' ? ' primary' : ''}`}
              aria-pressed={tool === 'tray'}
              onClick={() => {
                setDraft([]);
                setTool(tool === 'tray' ? 'select' : 'tray');
              }}
            >
              <Icon name="tray" size={14} /> Draw tray
            </button>
          </>
        )}
        <label className="check inline">
          <input type="checkbox" checked={showCables} onChange={(e) => setShowCables(e.target.checked)} /> Cables between racks
        </label>
      </div>
      {tool === 'tray' ? (
        <div className="canvas-banner">
          <Icon name="tray" size={15} />
          {draft.length === 0 ? 'Click where the tray starts.' : 'Click to add corners. Double-click or press Enter to finish, Esc to cancel.'}
          <button type="button" onClick={() => finishTray(draft)} disabled={draft.length < 2}>
            Finish
          </button>
        </div>
      ) : (
        <div className="canvas-hint">
          {readOnly
            ? 'Click a rack or tray to inspect it · scroll to pan · ctrl+scroll to zoom'
            : 'Drag racks to move them · double-click a tray to add a corner · scroll to pan, ctrl+scroll to zoom'}
        </div>
      )}
    </div>
  );
}

/** A 1 m / 2 m / 5 m… scale bar, sized to the zoom. */
function ScaleBar({ k }: { k: number }) {
  const steps = [250, 500, 1000, 2000, 5000, 10000, 20000, 50000];
  const mm = steps.find((s) => s * k >= 80) ?? steps[steps.length - 1]!;
  const w = mm * k;
  return (
    <div className="floor-scale" aria-hidden>
      <div className="bar" style={{ width: w }} />
      <span>{mm >= 1000 ? `${mm / 1000} m` : `${mm} mm`}</span>
    </div>
  );
}
