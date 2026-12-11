import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { category } from '../../catalog/categories';
import { CAGE_SIZE, catalogModel } from '../../catalog/devices';
import { cable as cableById, optic as opticById } from '../../catalog/media';
import { compatTier, incompatibilityReason, portsCompatible } from '../../cabling/autocable';
import { portDisplayName, resolveEndpoint } from '../../cabling/validate';
import { buildPortMap, portTypeLabel } from '../../export/portmap';
import { RAIL_WIDTH, type RackGeometry } from '../../layout/geometry';
import type { Route } from '../../layout/router';
import { isRangeFree } from '../../model/rack';
import { devicesInRack } from '../../model/racks';
import type { RackScene, Scene } from '../../layout/router';
import { RACK_WIDTH, RU_HEIGHT, type Connection, type Device, type PortDef } from '../../model/types';
import { connectionsAt, createConnection, moveEndpoint, moveTargetState, type PortState } from '../../state/operations';
import { store, useStore } from '../../state/store';
import { Icon } from '../common';
import { useIssueIndex, useScene } from '../hooks';
import { DeviceView } from './DeviceLayer';
import { RackFrame } from './RackFrame';

interface ViewXf {
  x: number;
  y: number;
  k: number;
}

type Drag =
  | {
      kind: 'pan';
      startX: number;
      startY: number;
      orig: ViewXf;
      moved: boolean;
      /** Run on release without movement instead of clearing the selection (view-only clicks on ports and devices). */
      onClick?: () => void;
    }
  | {
      kind: 'device';
      deviceId: string;
      startY: number;
      anchorRu: number;
      targetRu: number;
      /** Rack under the pointer: devices can be dragged between racks. */
      targetRackId: string;
      moved: boolean;
      startClientX: number;
      startClientY: number;
      /** Pressed on a port: a click (no movement) selects the port / its cable instead of moving. */
      port?: { deviceId: string; portId: string };
    }
  | { kind: 'endpoint'; connId: string; end: 'a' | 'b'; x: number; y: number; over: string | null };

const MIN_K = 0.02;
const MAX_K = 3;

function portBox(p: PortDef) {
  const s = CAGE_SIZE[p.cage] ?? { w: 70, h: 50 };
  return { w: s.w + 10, h: s.h + 10 };
}

/** Rack unit under a world-y coordinate (fractional), using slot geometry. */
function ruAtY(geo: RackGeometry, y: number): number {
  for (const s of geo.slots) {
    if (y >= s.y && y < s.y + s.h) {
      if (s.kind === 'break') {
        const f = (y - s.y) / s.h;
        return s.topRu - f * (s.topRu - s.bottomRu + 1) + 0.5;
      }
      return s.topRu - (y - s.y) / RU_HEIGHT + 1;
    }
  }
  // In a gap: snap to the nearest slot edge.
  let best = { d: Infinity, ru: 1 };
  for (const s of geo.slots) {
    const dTop = Math.abs(y - s.y);
    const dBot = Math.abs(y - (s.y + s.h));
    if (dTop < best.d) best = { d: dTop, ru: s.topRu + 1 };
    if (dBot < best.d) best = { d: dBot, ru: s.bottomRu };
  }
  return best.ru;
}

/** The rack drawn under a world-x coordinate (nearest one between racks). */
function rackSceneAt(scene: Scene, x: number): RackScene {
  let best = scene.racks[0]!;
  let bestD = Infinity;
  for (const r of scene.racks) {
    const d = x < r.x0 ? r.x0 - x : x > r.x1 ? x - r.x1 : 0;
    if (d < bestD) [best, bestD] = [r, d];
  }
  return best;
}

/** World y of the top edge of a rack unit (for drop ghosts). */
function yOfRuTop(geo: RackGeometry, ru: number): number | undefined {
  const m = geo.ruMarks.find((x) => x.ru === ru);
  if (m) return m.y - RU_HEIGHT / 2;
  const s = geo.slots.find((x) => x.kind === 'break' && ru <= x.topRu && ru >= x.bottomRu);
  if (s) return s.y + ((s.topRu - ru) / (s.topRu - s.bottomRu + 1)) * s.h;
  return undefined;
}

export function DiagramCanvas({ svgRef }: { svgRef: React.RefObject<SVGSVGElement | null> }) {
  const project = useStore((s) => s.project);
  const selection = useStore((s) => s.selection);
  const hoveredConn = useStore((s) => s.hoveredConn);
  const hoveredPort = useStore((s) => s.hoveredPort);
  const tool = useStore((s) => s.tool);
  const connectFrom = useStore((s) => s.connectFrom);
  const images = useStore((s) => s.images);
  const fitRequest = useStore((s) => s.fitRequest);
  const readOnly = useStore((s) => s.readOnly);
  const { byConn } = useIssueIndex();
  const scene = useScene();

  const wrapRef = useRef<HTMLDivElement>(null);
  const [xf, setXf] = useState<ViewXf>({ x: 0, y: 0, k: 0.2 });
  const [drag, setDrag] = useState<Drag | null>(null);
  const [tip, setTip] = useState<{ x: number; y: number; content: React.ReactNode } | null>(null);

  const face = project.view.face;
  const devById = useMemo(() => new Map(project.devices.map((d) => [d.id, d])), [project.devices]);
  const cableIds = useMemo(() => new Map(buildPortMap(project).map((r) => [r.connId, r.cableId])), [project]);
  const connById = useMemo(() => new Map(project.connections.map((c) => [c.id, c])), [project.connections]);

  // Load images for Pure devices.
  useEffect(() => {
    for (const d of project.devices) if (d.pure) store.getState().ensureImages(d.pure.url);
  }, [project.devices]);

  // ---------- fit to view
  const fit = useCallback(() => {
    const el = wrapRef.current;
    if (!el) return;
    const { width, height } = el.getBoundingClientRect();
    if (!width || !height) return;
    const b = scene.bounds;
    const k = Math.max(MIN_K, Math.min(MAX_K, Math.min(width / b.w, height / b.h)));
    setXf({ k, x: (width - b.w * k) / 2 - b.x * k, y: (height - b.h * k) / 2 - b.y * k });
  }, [scene.bounds]);

  // Fit on mount (even an empty rack) and again when the first devices arrive.
  const fittedFor = useRef<number | null>(null);
  useLayoutEffect(() => {
    const n = project.devices.length;
    if (fittedFor.current === null || (fittedFor.current === 0 && n > 0)) {
      fittedFor.current = n;
      fit();
    }
  }, [fit, project.devices.length]);

  useEffect(() => {
    if (fitRequest) fit();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitRequest]);

  const toWorld = useCallback(
    (clientX: number, clientY: number) => {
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

  // Wheel: ctrl/cmd (and trackpad pinch) zooms, plain wheel pans.
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) {
        zoomAt(e.clientX, e.clientY, Math.exp(-e.deltaY * 0.01));
      } else {
        const dx = e.shiftKey ? e.deltaY : e.deltaX;
        const dy = e.shiftKey ? 0 : e.deltaY;
        setXf((v) => ({ ...v, x: v.x - dx, y: v.y - dy }));
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoomAt]);

  // Expose zoom controls to keyboard shortcuts.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest('input, textarea, select, [contenteditable]')) return;
      const r = wrapRef.current?.getBoundingClientRect();
      if (!r) return;
      if (e.key === '+' || e.key === '=') zoomAt(r.left + r.width / 2, r.top + r.height / 2, 1.25);
      if (e.key === '-' || e.key === '_') zoomAt(r.left + r.width / 2, r.top + r.height / 2, 0.8);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [zoomAt]);

  // ---------- hit testing helpers
  const targetInfo = (el: Element | null) => {
    const handle = el?.closest('[data-handle]')?.getAttribute('data-handle');
    const port = el?.closest('[data-port-key]')?.getAttribute('data-port-key');
    const conn = el?.closest('[data-conn-id]')?.getAttribute('data-conn-id');
    const device = el?.closest('[data-device-id]')?.getAttribute('data-device-id');
    const rack = el?.closest('[data-rack-id]')?.getAttribute('data-rack-id');
    return { handle, port, conn, device, rack };
  };

  const parsePortKey = (k: string) => {
    const i = k.indexOf('::');
    return { deviceId: k.slice(0, i), portId: k.slice(i + 2) };
  };

  // ---------- pointer handling
  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0 && e.button !== 1) return;
    const t = targetInfo(e.target as Element);
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setTip(null);

    if (e.button === 1 || e.altKey) {
      setDrag({ kind: 'pan', startX: e.clientX, startY: e.clientY, orig: xf, moved: false });
      return;
    }
    if (t.handle && !readOnly) {
      const [connId, end] = t.handle.split('|') as [string, 'a' | 'b'];
      const w = toWorld(e.clientX, e.clientY);
      setDrag({ kind: 'endpoint', connId, end, x: w.x, y: w.y, over: null });
      return;
    }
    if (tool === 'connect') {
      if (t.port) {
        const p = parsePortKey(t.port);
        if (!connectFrom) {
          store.getState().setConnectFrom(p);
        } else if (connectFrom.deviceId === p.deviceId && connectFrom.portId === p.portId) {
          store.getState().setConnectFrom(null);
        } else {
          const s = store.getState();
          const pa = devById.get(connectFrom.deviceId)?.ports.find((x) => x.id === connectFrom.portId);
          const pb = devById.get(p.deviceId)?.ports.find((x) => x.id === p.portId);
          const why = pa && pb ? incompatibilityReason(pa, pb) : 'Port not found.';
          if (why) {
            s.toast('error', `Can't connect these ports. ${why}`);
            return;
          }
          const breakout = !!pa && !!pb && (compatTier(pa, pb, 'data') === 3 || compatTier(pb, pa, 'data') === 3);
          const busy = (x: { deviceId: string; portId: string }) => connectionsAt(s.project, x.deviceId, x.portId).length > 0;
          if (!breakout && (busy(p) || busy(connectFrom))) {
            s.toast('error', 'That port already has a cable. Move or delete it first.');
            return;
          }
          const conn = createConnection(s.project, connectFrom, p);
          if (conn) {
            s.commit((d) => {
              d.connections.push(conn);
            });
            s.select({ type: 'connection', id: conn.id });
            s.setConnectFrom(null);
            s.toast('success', 'Cable added. Adjust optics and cable type in the inspector.');
          }
        }
        return;
      }
      setDrag({ kind: 'pan', startX: e.clientX, startY: e.clientY, orig: xf, moved: false });
      return;
    }
    if (readOnly && t.port && !t.conn) {
      // View only: no device drag. A click selects the port or its cable; a drag pans.
      const p = parsePortKey(t.port);
      const onClick = () => {
        const users = connectionsAt(project, p.deviceId, p.portId);
        if (users.length === 1) store.getState().select({ type: 'connection', id: users[0]!.conn.id });
        else store.getState().select({ type: 'port', ...p });
      };
      setDrag({ kind: 'pan', startX: e.clientX, startY: e.clientY, orig: xf, moved: false, onClick });
      return;
    }
    if (t.port && !t.conn) {
      // Pressing a port may start a device drag; a plain click selects the port (see pointer up).
      const p = parsePortKey(t.port);
      const dev = devById.get(p.deviceId)!;
      const w = toWorld(e.clientX, e.clientY);
      const own = scene.rackOfDevice.get(dev.id)!;
      const anchorRu = dev.ru + dev.heightRu - ruAtY(own.geometry, w.y);
      setDrag({
        kind: 'device',
        deviceId: dev.id,
        startY: e.clientY,
        anchorRu,
        targetRu: dev.ru,
        targetRackId: own.rack.id,
        moved: false,
        startClientX: e.clientX,
        startClientY: e.clientY,
        port: p,
      });
      return;
    }
    if (t.conn) {
      store.getState().select({ type: 'connection', id: t.conn });
      return;
    }
    if (readOnly && t.device) {
      const id = t.device;
      setDrag({ kind: 'pan', startX: e.clientX, startY: e.clientY, orig: xf, moved: false, onClick: () => store.getState().select({ type: 'device', id }) });
      return;
    }
    if (t.device) {
      const dev = devById.get(t.device)!;
      const w = toWorld(e.clientX, e.clientY);
      const own = scene.rackOfDevice.get(dev.id)!;
      const ruUnder = ruAtY(own.geometry, w.y);
      const anchorRu = dev.ru + dev.heightRu - ruUnder; // offset from device top in RU
      setDrag({
        kind: 'device',
        deviceId: dev.id,
        startY: e.clientY,
        anchorRu,
        targetRu: dev.ru,
        targetRackId: own.rack.id,
        moved: false,
        startClientX: e.clientX,
        startClientY: e.clientY,
      });
      store.getState().select({ type: 'device', id: dev.id });
      return;
    }
    if (t.rack) {
      const id = t.rack;
      setDrag({ kind: 'pan', startX: e.clientX, startY: e.clientY, orig: xf, moved: false, onClick: () => store.getState().select({ type: 'rack', id }) });
      return;
    }
    setDrag({ kind: 'pan', startX: e.clientX, startY: e.clientY, orig: xf, moved: false });
  };

  const onPointerMove = (e: React.PointerEvent) => {
    if (!drag) {
      updateHover(e);
      return;
    }
    if (drag.kind === 'pan') {
      const dx = e.clientX - drag.startX;
      const dy = e.clientY - drag.startY;
      setXf({ ...drag.orig, x: drag.orig.x + dx, y: drag.orig.y + dy });
      if (!drag.moved && Math.hypot(dx, dy) > 3) setDrag({ ...drag, moved: true });
    } else if (drag.kind === 'device') {
      const moved = drag.moved || Math.hypot(e.clientX - drag.startClientX, e.clientY - drag.startClientY) > 5;
      const dev = devById.get(drag.deviceId)!;
      const w = toWorld(e.clientX, e.clientY);
      const target = rackSceneAt(scene, w.x);
      const ruUnder = ruAtY(target.geometry, w.y);
      const top = Math.round(ruUnder + drag.anchorRu - 0.5);
      const targetRu = Math.max(1, Math.min(target.rack.heightRu - dev.heightRu + 1, top - dev.heightRu + 1));
      if (moved && !drag.moved && drag.port) store.getState().select({ type: 'device', id: dev.id });
      setDrag({ ...drag, moved, targetRu, targetRackId: target.rack.id });
    } else if (drag.kind === 'endpoint') {
      const w = toWorld(e.clientX, e.clientY);
      const el = document.elementFromPoint(e.clientX, e.clientY);
      const over = targetInfo(el).port ?? null;
      setDrag({ ...drag, x: w.x, y: w.y, over });
    }
  };

  const onPointerUp = (e: React.PointerEvent) => {
    const d = drag;
    setDrag(null);
    if (!d) return;
    if (d.kind === 'pan' && !d.moved && d.onClick) {
      d.onClick();
    } else if (d.kind === 'pan' && !d.moved) {
      store.getState().select(null);
      if (tool === 'connect') store.getState().setConnectFrom(null);
    } else if (d.kind === 'device' && !d.moved && d.port) {
      const users = connectionsAt(project, d.port.deviceId, d.port.portId);
      if (users.length === 1) store.getState().select({ type: 'connection', id: users[0]!.conn.id });
      else store.getState().select({ type: 'port', ...d.port });
    } else if (d.kind === 'device' && d.moved) {
      const dev = devById.get(d.deviceId)!;
      const target = project.racks.find((r) => r.id === d.targetRackId) ?? project.racks[0]!;
      const ownRack = scene.rackOfDevice.get(dev.id)?.rack.id;
      if (d.targetRu !== dev.ru || target.id !== ownRack) {
        if (isRangeFree(devicesInRack(project, target.id), d.targetRu, dev.heightRu, target.heightRu, dev.id)) {
          store.getState().commit((p) => {
            const x = p.devices.find((y) => y.id === dev.id)!;
            x.ru = d.targetRu;
            x.rackId = target.id;
          });
        } else {
          store
            .getState()
            .toast(
              'error',
              `U${d.targetRu}${dev.heightRu > 1 ? `–U${d.targetRu + dev.heightRu - 1}` : ''}${project.racks.length > 1 ? ` in ${target.name}` : ''} is occupied. Drop the device on free rack units.`,
            );
        }
      }
    } else if (d.kind === 'endpoint') {
      const el = document.elementFromPoint(e.clientX, e.clientY);
      const pk = targetInfo(el).port;
      if (pk) {
        const target = parsePortKey(pk);
        const conn = connById.get(d.connId);
        const dev = devById.get(target.deviceId);
        const port = dev?.ports.find((p) => p.id === target.portId);
        if (conn && dev && port) {
          const state = moveTargetState(project, conn, d.end, { device: dev, port });
          if (state === 'incompatible') {
            store.getState().toast('error', `${dev.name} ${portDisplayName(dev, port)} cannot take this cable.`);
          } else {
            store.getState().commit((p) => moveEndpoint(p, d.connId, d.end, target));
            if (state === 'swap') store.getState().toast('info', 'Ports swapped with the cable that was there.');
          }
        }
      }
    }
  };

  const updateHover = (e: React.PointerEvent) => {
    const t = targetInfo(e.target as Element);
    const s = store.getState();
    const hc = t.conn ?? null;
    if (s.hoveredConn !== hc) s.setHoveredConn(hc);
    const hp = t.port ?? null;
    if (s.hoveredPort !== hp) s.setHoveredPort(hp);

    if (hc) {
      const conn = connById.get(hc);
      if (conn)
        setTip({
          x: e.clientX,
          y: e.clientY,
          content: <CableTip conn={conn} cableId={cableIds.get(conn.id) ?? ''} issues={byConn.get(conn.id)?.length ?? 0} />,
        });
    } else if (hp) {
      const info = scene.ports.get(hp);
      if (info) setTip({ x: e.clientX, y: e.clientY, content: <PortTip device={info.device} port={info.port} /> });
    } else if (tip) {
      setTip(null);
    }
  };

  const onPointerLeave = () => {
    if (drag) return;
    setTip(null);
    store.getState().setHoveredConn(null);
    store.getState().setHoveredPort(null);
  };

  // ---------- derived highlight state
  const selectedConnId = selection?.type === 'connection' ? selection.id : null;
  const focusConn = hoveredConn ?? (hoveredPort ? (connectionsAtKey(project.connections, hoveredPort)[0]?.id ?? null) : null);
  const emphasised = focusConn ?? selectedConnId;

  const portStates = useMemo(() => {
    const m = new Map<string, PortState | 'source'>();
    if (drag?.kind === 'endpoint') {
      const conn = connById.get(drag.connId);
      if (conn) {
        for (const [k, info] of scene.ports) m.set(k, moveTargetState(project, conn, drag.end, info));
      }
    } else if (tool === 'connect' && connectFrom) {
      const src = devById.get(connectFrom.deviceId)?.ports.find((p) => p.id === connectFrom.portId);
      for (const [k, info] of scene.ports) {
        if (info.device.id === connectFrom.deviceId && info.port.id === connectFrom.portId) {
          m.set(k, 'source');
          continue;
        }
        if (!src) continue;
        const used = connectionsAt(project, info.device.id, info.port.id).length > 0;
        m.set(k, !portsCompatible(src, info.port) ? 'incompatible' : used ? 'used' : 'compatible');
      }
    }
    return m;
  }, [drag, tool, connectFrom, scene.ports, project, connById, devById]);

  const usedPorts = useMemo(() => {
    const m = new Map<string, Connection[]>();
    for (const c of project.connections) {
      for (const ep of [c.a, c.b]) {
        const k = `${ep.deviceId}::${ep.portId}`;
        m.set(k, [...(m.get(k) ?? []), c]);
      }
    }
    return m;
  }, [project.connections]);

  const hidden = new Set(project.view.hiddenCategories);
  const routes = scene.routes;
  const ordered = useMemo(() => {
    // Draw the emphasised cable last so it sits on top.
    return [...routes].sort((a, b) => Number(a.connId === emphasised) - Number(b.connId === emphasised));
  }, [routes, emphasised]);

  const dragDev = drag?.kind === 'device' && drag.moved ? devById.get(drag.deviceId) : undefined;
  const ghost = (() => {
    if (!dragDev || drag?.kind !== 'device') return null;
    const topRu = drag.targetRu + dragDev.heightRu - 1;
    const target = scene.racks.find((r) => r.rack.id === drag.targetRackId) ?? scene.racks[0]!;
    const geo = target.geometry;
    const y = yOfRuTop(geo, topRu);
    if (y === undefined) return null;
    const box = scene.boxes.get(dragDev.id)!;
    const free = isRangeFree(devicesInRack(project, target.rack.id), drag.targetRu, dragDev.heightRu, target.rack.heightRu, dragDev.id);
    const where = scene.racks.length > 1 ? `${target.rack.name} · ` : '';
    return {
      x: geo.ox + (RACK_WIDTH - box.w) / 2,
      labelX: geo.rackRight + RAIL_WIDTH + 40,
      y,
      w: box.w,
      h: dragDev.heightRu * RU_HEIGHT,
      free,
      label: `${where}U${drag.targetRu}${dragDev.heightRu > 1 ? `–U${topRu}` : ''}`,
    };
  })();

  const cursorClass = drag?.kind === 'pan' && drag.moved ? 'panning' : tool === 'connect' ? 'tool-connect' : '';

  return (
    <div
      ref={wrapRef}
      className={`canvas-wrap ${cursorClass}`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerLeave={onPointerLeave}
      onDoubleClick={(e) => {
        if (!targetInfo(e.target as Element).device) zoomAt(e.clientX, e.clientY, 1.6);
      }}
      data-testid="diagram"
    >
      <svg ref={svgRef} role="img" aria-label={`${project.name} ${face} cabling diagram`}>
        <g data-viewport transform={`translate(${xf.x},${xf.y}) scale(${xf.k})`}>
          {scene.racks.map((r) => (
            <RackFrame key={r.rack.id} rackId={r.rack.id} geo={r.geometry} rackName={r.rack.name} face={face} heightRu={r.rack.heightRu} />
          ))}

          {/* device name column */}
          {project.devices.map((d) => {
            const box = scene.boxes.get(d.id);
            const minRouteX = scene.rackOfDevice.get(d.id)?.labelX;
            if (!box || minRouteX === undefined) return null;
            return (
              <g key={`lbl-${d.id}`} data-device-id={d.id} style={{ cursor: 'pointer' }}>
                <text x={minRouteX} y={box.y + box.h / 2 + 4} fontSize={64} fontWeight={700} textAnchor="end" fill="#1b2230" fontFamily="Arial, sans-serif">
                  {d.name}
                </text>
                <text x={minRouteX} y={box.y + box.h / 2 + 62} fontSize={40} textAnchor="end" fill="#5f6b7d" fontFamily="Arial, sans-serif">
                  U{d.ru}
                  {d.heightRu > 1 ? `–U${d.ru + d.heightRu - 1}` : ''} · {d.kind === 'pure' ? d.model.toUpperCase() : shortModel(d.model)}
                  {d.portsFace !== face ? ' · ports on ' + d.portsFace : ''}
                </text>
              </g>
            );
          })}

          {project.devices.map((d) => {
            const box = scene.boxes.get(d.id);
            if (!box) return null;
            return (
              <DeviceView
                key={d.id}
                device={d}
                box={box}
                face={face}
                entry={d.pure ? images[d.pure.url] : undefined}
                selected={selection?.type === 'device' && selection.id === d.id}
                dragging={!!dragDev && dragDev.id === d.id}
              />
            );
          })}

          {/* port markers */}
          <g>
            {[...scene.ports].map(([k, info]) => {
              const users = usedPorts.get(k);
              const visibleUsers = users?.filter((c) => !hidden.has(c.category));
              const st = portStates.get(k);
              const { w, h } = portBox(info.port);
              const isHover = hoveredPort === k;
              const isSel = selection?.type === 'port' && `${selection.deviceId}::${selection.portId}` === k;
              const isEmph = !!emphasised && !!users?.some((c) => c.id === emphasised);
              const color = visibleUsers?.length ? category(visibleUsers[0]!.category).color : undefined;
              let stroke: string | undefined;
              let fill = 'transparent';
              if (st === 'compatible') {
                stroke = '#1e9e55';
                fill = 'rgba(30,158,85,0.25)';
              } else if (st === 'swap' || st === 'used') {
                stroke = '#d48a00';
                fill = 'rgba(212,138,0,0.18)';
              } else if (st === 'source') {
                stroke = '#fe5000';
                fill = 'rgba(254,80,0,0.3)';
              } else if (st === 'incompatible') {
                fill = 'rgba(20,24,30,0.35)';
              } else if (isHover || isSel || isEmph) {
                stroke = isEmph && color ? color : '#2f6fdb';
              } else if (color) {
                stroke = color;
              }
              return (
                <g key={k} data-port-key={k} style={{ cursor: tool === 'connect' ? 'crosshair' : 'pointer' }}>
                  <rect
                    x={info.x - w / 2}
                    y={info.y - h / 2}
                    width={w}
                    height={h}
                    rx={8}
                    fill={fill}
                    stroke={stroke ?? 'transparent'}
                    strokeWidth={isHover || isEmph || isSel || st ? 3 : 2}
                    vectorEffect="non-scaling-stroke"
                    className={st || isHover || isSel ? 'no-export' : undefined}
                  />
                  {project.view.showPortLabels && (
                    <text
                      x={info.x}
                      y={info.y + h / 2 + 34}
                      fontSize={26}
                      textAnchor="middle"
                      fill="#1b2230"
                      stroke="#fff"
                      strokeWidth={6}
                      paintOrder="stroke"
                      fontFamily="Arial, sans-serif"
                    >
                      {portDisplayName(info.device, info.port).replace(/^ct\d\./, '')}
                    </text>
                  )}
                </g>
              );
            })}
          </g>

          {/* cables */}
          <g>
            {ordered.map((r) => {
              const conn = connById.get(r.connId);
              if (!conn) return null;
              return (
                <CableView
                  key={r.connId}
                  route={r}
                  conn={conn}
                  dim={!!emphasised && emphasised !== r.connId}
                  emphasised={emphasised === r.connId}
                  selected={selectedConnId === r.connId}
                  hasIssue={(byConn.get(r.connId)?.length ?? 0) > 0}
                  label={project.view.showCableLabels ? cableIds.get(r.connId) : undefined}
                  passLabel={r.hiddenEnd ? passThroughLabel(project.devices, conn, r.hiddenEnd) : undefined}
                />
              );
            })}
          </g>

          {/* endpoint handles for the selected cable */}
          {selectedConnId &&
            !readOnly &&
            (() => {
              const r = routes.find((x) => x.connId === selectedConnId);
              if (!r) return null;
              const ends: ('a' | 'b')[] = r.hiddenEnd ? [r.hiddenEnd === 'a' ? 'b' : 'a'] : ['a', 'b'];
              return (
                <g className="no-export">
                  {ends.map((end) => {
                    const p = end === 'a' ? r.a : r.b;
                    return (
                      <g key={end} data-handle={`${selectedConnId}|${end}`} style={{ cursor: 'move' }}>
                        <circle cx={p.x} cy={p.y} r={34} fill="#fff" stroke="#fe5000" strokeWidth={3} vectorEffect="non-scaling-stroke" />
                        <text x={p.x} y={p.y + 14} fontSize={40} fontWeight={700} textAnchor="middle" fill="#fe5000" fontFamily="Arial, sans-serif">
                          {end.toUpperCase()}
                        </text>
                      </g>
                    );
                  })}
                </g>
              );
            })()}

          {drag?.kind === 'endpoint' &&
            (() => {
              const r = routes.find((x) => x.connId === drag.connId);
              if (!r) return null;
              const fixed = drag.end === 'a' ? r.b : r.a;
              return (
                <g className="no-export" pointerEvents="none">
                  <line
                    x1={fixed.x}
                    y1={fixed.y}
                    x2={drag.x}
                    y2={drag.y}
                    stroke="#fe5000"
                    strokeWidth={3}
                    strokeDasharray="10 6"
                    vectorEffect="non-scaling-stroke"
                  />
                  <circle cx={drag.x} cy={drag.y} r={22} fill="#fe5000" />
                </g>
              );
            })()}

          {ghost && (
            <g className="no-export" pointerEvents="none">
              <rect
                x={ghost.x - 10}
                y={ghost.y}
                width={ghost.w + 20}
                height={ghost.h}
                rx={10}
                fill={ghost.free ? 'rgba(30,158,85,0.18)' : 'rgba(198,40,40,0.18)'}
                stroke={ghost.free ? '#1e9e55' : '#c62828'}
                strokeWidth={3}
                vectorEffect="non-scaling-stroke"
                strokeDasharray="10 6"
              />
              <text
                x={ghost.labelX}
                y={ghost.y + ghost.h / 2 + 16}
                fontSize={56}
                fontWeight={700}
                stroke="#fff"
                strokeWidth={10}
                paintOrder="stroke"
                fill={ghost.free ? '#1e7e45' : '#c62828'}
                fontFamily="Arial, sans-serif"
              >
                {ghost.label}
                {ghost.free ? '' : ' (occupied)'}
              </text>
            </g>
          )}
        </g>
      </svg>

      <div className="zoom-controls no-print">
        <button type="button" title="Zoom in (+)" aria-label="Zoom in" onClick={() => zoomCenter(1.25)}>
          <Icon name="plus" />
        </button>
        <button type="button" title="Zoom out (-)" aria-label="Zoom out" onClick={() => zoomCenter(0.8)}>
          <Icon name="minus" />
        </button>
        <button type="button" title="Fit to screen (F)" aria-label="Fit to screen" onClick={fit}>
          <Icon name="fit" />
        </button>
      </div>
      <div className="canvas-hint">
        {readOnly
          ? 'Drag to pan · Ctrl/⌘ + scroll to zoom · hover or click a cable to highlight it'
          : tool === 'connect'
            ? connectFrom
              ? 'Click a second port to connect · Esc to cancel'
              : 'Connect tool: click the first port'
            : selection?.type === 'connection'
              ? 'Drag the A or B handle onto another port to move this cable · Delete removes it'
              : selection?.type === 'device'
                ? 'Drag the device to another rack unit · Delete removes it'
                : 'Drag to pan · Ctrl/⌘ + scroll to zoom · click a cable to move its ports · drag a device to re-rack it'}
      </div>
      {tip && !drag && (
        <div className="tooltip" style={{ left: tip.x + 14, top: tip.y + 14 }}>
          {tip.content}
        </div>
      )}
    </div>
  );

  function zoomCenter(f: number) {
    const r = wrapRef.current!.getBoundingClientRect();
    zoomAt(r.left + r.width / 2, r.top + r.height / 2, f);
  }
}

function shortModel(id: string): string {
  return catalogModel(id)?.label.replace(/\s*\(\d+U\)$/, '') ?? id;
}

function connectionsAtKey(conns: Connection[], key: string): Connection[] {
  return conns.filter((c) => `${c.a.deviceId}::${c.a.portId}` === key || `${c.b.deviceId}::${c.b.portId}` === key);
}

function passThroughLabel(devices: Device[], conn: Connection, hiddenEnd: 'a' | 'b'): string {
  const ep = conn[hiddenEnd];
  const d = devices.find((x) => x.id === ep.deviceId);
  const p = d?.ports.find((x) => x.id === ep.portId);
  if (!d || !p) return '';
  return `to ${d.name} ${portDisplayName(d, p)} (${d.portsFace})`;
}

function CableView({
  route,
  conn,
  dim,
  emphasised,
  selected,
  hasIssue,
  label,
  passLabel,
}: {
  route: Route;
  conn: Connection;
  dim: boolean;
  emphasised: boolean;
  selected: boolean;
  hasIssue: boolean;
  label?: string;
  passLabel?: string;
}) {
  const c = category(conn.category);
  const cb = cableById(conn.cable);
  const width = emphasised || selected ? 5 : 2.4;
  const ends = route.hiddenEnd ? [route.hiddenEnd === 'a' ? route.b : route.a] : [route.a, route.b];
  const lane = conn.a.lane ?? conn.b.lane;
  const trunkPt = conn.b.lane !== undefined ? route.b : conn.a.lane !== undefined ? route.a : undefined;
  return (
    <g data-conn-id={conn.id} data-cable style={{ cursor: 'pointer' }} opacity={dim ? 0.16 : 1}>
      {/* wide invisible hit area */}
      <path d={route.d} fill="none" stroke="transparent" strokeWidth={14} vectorEffect="non-scaling-stroke" className="no-export" />
      {(emphasised || selected) && (
        <path
          d={route.d}
          fill="none"
          stroke={c.color}
          strokeOpacity={0.25}
          strokeWidth={14}
          vectorEffect="non-scaling-stroke"
          strokeLinejoin="round"
          className="no-export"
        />
      )}
      <path d={route.d} fill="none" stroke="#ffffff" strokeWidth={width + 2.2} vectorEffect="non-scaling-stroke" strokeLinejoin="round" strokeLinecap="round" />
      <path d={route.d} fill="none" stroke={c.color} strokeWidth={width} vectorEffect="non-scaling-stroke" strokeLinejoin="round" strokeLinecap="round" />
      {hasIssue && (
        <path
          d={route.d}
          fill="none"
          stroke="#c62828"
          strokeWidth={width}
          vectorEffect="non-scaling-stroke"
          strokeDasharray="6 10"
          strokeLinecap="round"
          className="no-export"
        />
      )}
      {ends.map((p, i) => (
        <circle key={i} cx={p.x} cy={p.y} r={emphasised ? 16 : 12} fill={c.color} stroke="#fff" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
      ))}
      {trunkPt && lane !== undefined && (
        <g>
          <rect x={trunkPt.x + 26} y={trunkPt.y - 58} width={92} height={46} rx={10} fill={c.color} />
          <text x={trunkPt.x + 72} y={trunkPt.y - 25} fontSize={30} fontWeight={700} textAnchor="middle" fill="#fff" fontFamily="Arial, sans-serif">
            L{lane}/{cb?.breakoutLanes ?? 4}
          </text>
        </g>
      )}
      {route.hiddenEnd && passLabel && (
        <g>
          <path d={`M${route.b.x},${route.b.y - 26} l${route.b.x < route.a.x ? -44 : 44},26 l${route.b.x < route.a.x ? 44 : -44},26 z`} fill={c.color} />
          <text
            x={route.b.x + (route.b.x < route.a.x ? -60 : 60)}
            y={route.b.y + 12}
            fontSize={34}
            textAnchor={route.b.x < route.a.x ? 'end' : 'start'}
            fill={c.color}
            fontWeight={700}
            fontFamily="Arial, sans-serif"
            stroke="#fff"
            strokeWidth={6}
            paintOrder="stroke"
          >
            {passLabel}
          </text>
        </g>
      )}
      {label && (
        <text
          x={route.labelAt.x}
          y={route.labelAt.y - 10}
          fontSize={30}
          fontWeight={700}
          textAnchor="middle"
          fill={c.color}
          stroke="#fff"
          strokeWidth={7}
          paintOrder="stroke"
          fontFamily="Arial, sans-serif"
        >
          {label}
        </text>
      )}
    </g>
  );
}

function CableTip({ conn, cableId, issues }: { conn: Connection; cableId: string; issues: number }) {
  const project = store.getState().project;
  const ra = resolveEndpoint(project, conn.a);
  const rb = resolveEndpoint(project, conn.b);
  const c = category(conn.category);
  const cb = cableById(conn.cable);
  const lane = conn.a.lane ?? conn.b.lane;
  return (
    <div>
      <div className="tt-title">
        <span className="swatch" style={{ background: c.color }} />
        {cableId} · {c.label}
        {conn.fabric ? ` · Fabric ${conn.fabric}` : ''}
      </div>
      <div>
        A: {ra ? `${ra.device.name} ${portDisplayName(ra.device, ra.port)}` : '?'}
        {opticById(conn.a.optic) ? <span className="tt-dim"> · {opticById(conn.a.optic)!.label}</span> : null}
      </div>
      <div>
        B: {rb ? `${rb.device.name} ${portDisplayName(rb.device, rb.port)}` : '?'}
        {opticById(conn.b.optic) ? <span className="tt-dim"> · {opticById(conn.b.optic)!.label}</span> : null}
      </div>
      <div className="tt-dim">
        {cb?.label ?? conn.cable}
        {lane !== undefined ? ` · breakout lane ${lane}` : ''}
        {conn.lengthM !== undefined ? ` · ${conn.lengthM} m` : ''}
      </div>
      {issues > 0 && (
        <div style={{ color: '#ffb4b4' }}>
          ⚠ {issues} issue{issues > 1 ? 's' : ''} — select to review
        </div>
      )}
    </div>
  );
}

function PortTip({ device, port }: { device: Device; port: PortDef }) {
  const project = store.getState().project;
  const users = connectionsAt(project, device.id, port.id);
  return (
    <div>
      <div className="tt-title">
        {device.name} · {portDisplayName(device, port)}
      </div>
      <div className="tt-dim">
        {portTypeLabel(port)}
        {port.services.length ? ` · ${port.services.join(', ')}` : ''}
        {port.pciCard ? ` · slot ${port.pciSlot} (${port.pciCard})` : ''}
      </div>
      <div>{users.length ? `${users.length} cable${users.length > 1 ? 's' : ''} connected` : 'Not connected'}</div>
    </div>
  );
}
