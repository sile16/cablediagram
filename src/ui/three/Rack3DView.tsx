import { useEffect, useMemo, useRef, useState } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { category } from '../../catalog/categories';
import { cable as cableById } from '../../catalog/media';
import { formatLength } from '../../cabling/lengths';
import { portDisplayName, resolveEndpoint } from '../../cabling/validate';
import { buildPortMap } from '../../export/portmap';
import { computeModel3D, type CableRoute3D } from '../../layout3d/model3d';
import { rackModel } from '../../catalog/racks';
import { RACK_SIZE_PRESETS, rackDims } from '../../model/physical';
import { RACK_WIDTH, RU_HEIGHT, type Device, type Project } from '../../model/types';
import { downloadBlob, safeFilename } from '../../state/persistence';
import { store, useStore, type ImageEntry } from '../../state/store';
import { Icon } from '../common';
import { Faceplate } from '../diagram/Faceplate';
import { buildScene, type BuiltScene, type FaceTextures } from './scene';

type CameraPreset = 'iso' | 'front' | 'rear' | 'side' | 'top';

function faceplateSvg(d: Device, showPorts: boolean): string {
  const h = d.heightRu * RU_HEIGHT;
  const px = 2048;
  const svg = renderToStaticMarkup(
    <svg xmlns="http://www.w3.org/2000/svg" viewBox={`0 0 ${RACK_WIDTH} ${h}`} width={px} height={Math.round((px * h) / RACK_WIDTH)}>
      <rect width={RACK_WIDTH} height={h} fill="#23272e" />
      <Faceplate modelId={d.model} showPorts={showPorts} />
    </svg>,
  );
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function faceTextures(project: Project, images: Record<string, ImageEntry>): Map<string, FaceTextures> {
  const out = new Map<string, FaceTextures>();
  for (const d of project.devices) {
    if (d.kind === 'pure') {
      const e = d.pure ? images[d.pure.url] : undefined;
      out.set(d.id, { front: e?.front?.href, rear: e?.rear?.href });
    } else {
      out.set(d.id, { front: faceplateSvg(d, d.portsFace === 'front'), rear: faceplateSvg(d, d.portsFace === 'rear') });
    }
  }
  return out;
}

function webglAvailable(): boolean {
  try {
    const c = document.createElement('canvas');
    return !!(c.getContext('webgl2') || c.getContext('webgl'));
  } catch {
    return false;
  }
}

export default function Rack3DView() {
  const project = useStore((s) => s.project);
  const images = useStore((s) => s.images);
  const selection = useStore((s) => s.selection);
  const hiddenCategories = project.view.hiddenCategories;
  const hostRef = useRef<HTMLDivElement>(null);
  const [showPanels, setShowPanels] = useState(true);
  const [showLabels, setShowLabels] = useState(true);
  const [hover, setHover] = useState<{ connId: string; x: number; y: number } | null>(null);
  const [supported] = useState(webglAvailable);

  const model = useMemo(() => computeModel3D(project), [project]);
  const routeById = useMemo(() => new Map(model.routes.map((r) => [r.connId, r])), [model]);
  const cableIds = useMemo(() => new Map(buildPortMap(project).map((r) => [r.connId, r.cableId])), [project]);

  // Long-lived three.js objects.
  const three = useRef<{
    renderer: THREE.WebGLRenderer;
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    controls: OrbitControls;
    built?: BuiltScene;
    dirty: boolean;
    /** The camera has been aimed at a built scene (per renderer instance). */
    aimed: boolean;
  } | null>(null);

  // Set up renderer / camera / controls once.
  useEffect(() => {
    const host = hostRef.current;
    if (!host || !supported) return;
    const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.domElement.setAttribute('data-testid', 'rack3d-canvas');
    host.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0xeef1f5);
    scene.add(new THREE.HemisphereLight(0xffffff, 0x8a94a3, 1.6));
    const key = new THREE.DirectionalLight(0xffffff, 1.6);
    key.position.set(1500, 3500, 2500);
    scene.add(key);
    const back = new THREE.DirectionalLight(0xffffff, 0.9);
    back.position.set(-1500, 2000, -3000);
    scene.add(back);
    const camera = new THREE.PerspectiveCamera(35, 1, 10, 200000);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.12;
    controls.addEventListener('change', () => {
      if (three.current) three.current.dirty = true;
    });
    three.current = { renderer, scene, camera, controls, dirty: true, aimed: false };

    const resize = () => {
      const w = host.clientWidth;
      const h = host.clientHeight;
      if (!w || !h) return;
      renderer.setSize(w, h, false);
      renderer.domElement.style.width = `${w}px`;
      renderer.domElement.style.height = `${h}px`;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      if (three.current) three.current.dirty = true;
    };
    const ro = new ResizeObserver(resize);
    ro.observe(host);
    resize();

    let raf = 0;
    const tick = () => {
      raf = requestAnimationFrame(tick);
      const t = three.current;
      if (!t) return;
      const moved = t.controls.update();
      if (moved || t.dirty) {
        t.renderer.render(t.scene, t.camera);
        t.dirty = false;
      }
    };
    tick();
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      controls.dispose();
      three.current?.built?.dispose();
      renderer.dispose();
      renderer.domElement.remove();
      three.current = null;
    };
  }, [supported]);

  // (Re)build the rack whenever the project, images or display options change.
  useEffect(() => {
    const t = three.current;
    if (!t) return;
    const faces = faceTextures(project, images);
    const built = buildScene(project, model, faces, { showPanels, showLabels, hiddenCategories }, () => {
      if (three.current) three.current.dirty = true;
    });
    if (t.built) {
      t.scene.remove(t.built.group);
      t.built.dispose();
    }
    t.scene.add(built.group);
    t.built = built;
    t.dirty = true;
    if (!t.aimed) {
      t.aimed = true;
      aimCamera(t.camera, t.controls, built, 'iso');
    }
  }, [project, images, model, showPanels, showLabels, hiddenCategories]);

  // Highlight the hovered or selected cable; dim the rest.
  const focus = hover?.connId ?? (selection?.type === 'connection' ? selection.id : null);
  useEffect(() => {
    const t = three.current;
    if (!t?.built) return;
    applyFocus(t.built, focus);
    t.dirty = true;
  }, [focus, model, showPanels, showLabels, hiddenCategories, images]);

  // Pointer: hover tooltips and click-to-select.
  useEffect(() => {
    const t = three.current;
    if (!t) return;
    const el = t.renderer.domElement;
    const ray = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    let down: { x: number; y: number } | null = null;
    const pick = (e: PointerEvent): string | null => {
      if (!t.built) return null;
      const r = el.getBoundingClientRect();
      ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      ray.setFromCamera(ndc, t.camera);
      const hit = ray.intersectObjects(t.built.cables, false)[0];
      return (hit?.object.userData.connId as string | undefined) ?? null;
    };
    let pending = 0;
    const move = (e: PointerEvent) => {
      if (e.buttons) return;
      cancelAnimationFrame(pending);
      pending = requestAnimationFrame(() => {
        const id = pick(e);
        const r = el.getBoundingClientRect();
        setHover(id ? { connId: id, x: e.clientX - r.left, y: e.clientY - r.top } : null);
        el.style.cursor = id ? 'pointer' : 'grab';
      });
    };
    const leave = () => setHover(null);
    const pdown = (e: PointerEvent) => (down = { x: e.clientX, y: e.clientY });
    const up = (e: PointerEvent) => {
      if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4) return;
      const id = pick(e);
      store.getState().select(id ? { type: 'connection', id } : null);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerleave', leave);
    el.addEventListener('pointerdown', pdown);
    el.addEventListener('pointerup', up);
    return () => {
      cancelAnimationFrame(pending);
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerleave', leave);
      el.removeEventListener('pointerdown', pdown);
      el.removeEventListener('pointerup', up);
    };
  }, [supported]);

  const view = (p: CameraPreset) => {
    const t = three.current;
    if (t?.built) {
      aimCamera(t.camera, t.controls, t.built, p);
      t.dirty = true;
    }
  };

  const exportPng = () => {
    const t = three.current;
    if (!t) return;
    t.renderer.render(t.scene, t.camera);
    t.renderer.domElement.toBlob((b) => b && downloadBlob(`${safeFilename(project.name)}-3d.png`, b), 'image/png');
  };

  const exportGlb = () => {
    const t = three.current;
    if (!t?.built) return;
    new GLTFExporter().parse(
      t.built.group,
      (result) => {
        const blob =
          result instanceof ArrayBuffer ? new Blob([result], { type: 'model/gltf-binary' }) : new Blob([JSON.stringify(result)], { type: 'model/gltf+json' });
        downloadBlob(`${safeFilename(project.name)}-3d.${result instanceof ArrayBuffer ? 'glb' : 'gltf'}`, blob);
      },
      (err) => store.getState().toast('error', `3D export failed: ${err instanceof Error ? err.message : String(err)}`),
      { binary: true },
    );
  };

  const dims = rackDims(project.racks[0]!);
  const preset = RACK_SIZE_PRESETS.find((r) => r.widthMm === dims.widthMm && r.depthMm === dims.depthMm);
  const cabinet = rackModel(project.racks[0]!.model);
  const rackLabel =
    project.racks.length === 1
      ? `${project.racks[0]!.heightRu}U · ${cabinet ? `${cabinet.brand} ${cabinet.sku}` : (preset?.label ?? `${dims.widthMm} × ${dims.depthMm} mm`)}`
      : `${project.racks.length} racks · ${project.trays.length} tray${project.trays.length === 1 ? '' : 's'}`;
  const visibleRoutes = model.routes.filter((r) => {
    const c = project.connections.find((x) => x.id === r.connId);
    return c && !hiddenCategories.includes(c.category);
  });

  const summary = <LengthSummary project={project} routes={visibleRoutes} rackLabel={rackLabel} />;
  if (!supported) {
    return (
      <div className="rack3d" data-testid="rack3d">
        <div className="rack3d-unsupported">
          <Icon name="rack" size={32} />
          <p>The 3D view needs WebGL, which this browser has turned off. Cable lengths are still estimated: see the summary, port map and bill of materials.</p>
        </div>
        {summary}
      </div>
    );
  }

  return (
    <div className="rack3d" data-testid="rack3d">
      <div className="rack3d-canvas" ref={hostRef} />
      <div className="rack3d-toolbar">
        <div className="seg small" role="radiogroup" aria-label="Camera">
          {(
            [
              ['iso', '3D'],
              ['front', 'Front'],
              ['rear', 'Rear'],
              ['side', 'Side'],
              ['top', 'Top'],
            ] as [CameraPreset, string][]
          ).map(([id, label]) => (
            <button key={id} type="button" onClick={() => view(id)}>
              {label}
            </button>
          ))}
        </div>
        <label className="check inline">
          <input type="checkbox" checked={showPanels} onChange={(e) => setShowPanels(e.target.checked)} /> Cabinet panels
        </label>
        <label className="check inline">
          <input type="checkbox" checked={showLabels} onChange={(e) => setShowLabels(e.target.checked)} /> Labels
        </label>
        <span className="spacer" />
        <button type="button" className="btn small" onClick={exportPng}>
          <Icon name="download" size={14} /> PNG
        </button>
        <button type="button" className="btn small" onClick={exportGlb} title="3D model for Blender, SketchUp, Windows 3D Viewer…">
          <Icon name="download" size={14} /> 3D model (.glb)
        </button>
      </div>
      {summary}
      {hover && <CableTooltip project={project} route={routeById.get(hover.connId)} cableId={cableIds.get(hover.connId)} x={hover.x} y={hover.y} />}
      <div className="canvas-hint">Drag to orbit · right-drag to pan · scroll to zoom · click a cable to inspect it</div>
    </div>
  );
}

/** Emphasise one cable (hovered or selected) and fade the rest. */
function applyFocus(built: BuiltScene, focus: string | null) {
  for (const m of built.cables) {
    const mat = m.material as THREE.MeshStandardMaterial;
    const on = !focus || m.userData.connId === focus;
    mat.opacity = on ? 1 : 0.12;
    mat.depthWrite = on;
    mat.emissive.set(focus && m.userData.connId === focus ? 0x333333 : 0x000000);
  }
}

function aimCamera(camera: THREE.PerspectiveCamera, controls: OrbitControls, built: BuiltScene, preset: CameraPreset) {
  const c = built.center;
  const fov = (camera.fov * Math.PI) / 180;
  const fit = Math.max(built.size.y, built.size.x / Math.max(0.5, camera.aspect)) / 2 / Math.tan(fov / 2);
  const d = fit * 1.15 + built.size.z / 2;
  const dirs: Record<CameraPreset, THREE.Vector3> = {
    iso: new THREE.Vector3(0.75, 0.32, 1),
    front: new THREE.Vector3(0, 0, 1),
    rear: new THREE.Vector3(0, 0, -1),
    side: new THREE.Vector3(1, 0, 0),
    top: new THREE.Vector3(0.0001, 1, 0.35),
  };
  const dir = dirs[preset].normalize();
  camera.position.copy(c.clone().add(dir.multiplyScalar(d)));
  controls.target.copy(c);
  camera.updateProjectionMatrix();
  controls.update();
}

function LengthSummary({ project, routes, rackLabel }: { project: Project; routes: CableRoute3D[]; rackLabel: string }) {
  const byKind = new Map<string, { count: number; total: number }>();
  let total = 0;
  let warnings = 0;
  for (const r of routes) {
    const c = project.connections.find((x) => x.id === r.connId);
    const kind = cableById(c?.cable)?.kind ?? 'other';
    const e = byKind.get(kind) ?? { count: 0, total: 0 };
    e.count++;
    e.total += r.lengthM;
    byKind.set(kind, e);
    total += r.lengthM;
    if (r.tooLong) warnings++;
  }
  const longest = routes.reduce<CableRoute3D | undefined>((a, b) => (!a || b.neededM > a.neededM ? b : a), undefined);
  const between = routes.filter((r) => r.crossRack).length;
  const KIND: Record<string, string> = { copper: 'Copper', fiber: 'Fiber', dac: 'DAC', aoc: 'AOC', sas: 'SAS', other: 'Other' };
  return (
    <div className="rack3d-summary" data-testid="rack3d-summary">
      <div className="title">{rackLabel}</div>
      <div className="big">
        {routes.length} cables · {formatLength(Math.round(total * 10) / 10)}
      </div>
      <dl>
        {[...byKind].map(([k, v]) => (
          <div key={k} className="kv-row">
            <dt>{KIND[k] ?? k}</dt>
            <dd>
              {v.count} · {formatLength(Math.round(v.total * 10) / 10)}
            </dd>
          </div>
        ))}
        {between > 0 && (
          <div className="kv-row">
            <dt>Between racks</dt>
            <dd>{between}</dd>
          </div>
        )}
        {longest && (
          <div className="kv-row">
            <dt>Longest run</dt>
            <dd>{longest.neededM.toFixed(1)} m</dd>
          </div>
        )}
      </dl>
      {warnings > 0 && <div className="warn-text">{warnings} cable(s) too long for their type: see Issues.</div>}
      <div className="hint">Lengths are estimates: routed path + slack, rounded up to standard lengths.</div>
    </div>
  );
}

function CableTooltip({ project, route, cableId, x, y }: { project: Project; route?: CableRoute3D; cableId?: string; x: number; y: number }) {
  if (!route) return null;
  const c = project.connections.find((v) => v.id === route.connId);
  if (!c) return null;
  const ra = resolveEndpoint(project, c.a);
  const rb = resolveEndpoint(project, c.b);
  const end = (r: typeof ra) => (r ? `${r.device.name} ${portDisplayName(r.device, r.port)}` : '?');
  return (
    <div className="rack3d-tooltip" style={{ left: x + 14, top: y + 14 }} data-testid="rack3d-tooltip">
      <div className="t-head">
        <span className="dot" style={{ background: category(c.category).color }} />
        {cableId} · {category(c.category).label}
      </div>
      <div>
        {end(ra)} → {end(rb)}
      </div>
      <div className="muted">{cableById(c.cable)?.label ?? c.cable}</div>
      <div>
        <strong>{formatLength(route.lengthM)}</strong> {route.override ? '(set by you)' : `(run ≈ ${route.neededM.toFixed(1)} m)`}
        {route.tooLong && <span className="warn-text"> · too short</span>}
      </div>
    </div>
  );
}
