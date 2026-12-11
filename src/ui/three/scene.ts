/**
 * Builds a three.js scene of the rack from the physical model (layout3d/model3d).
 * World units are millimetres. Mapping from the rack model: three.x = x − 19"/2
 * (centred), three.y = y, three.z = −z, so the rack FRONT faces +z.
 */

import * as THREE from 'three';
import { category } from '../../catalog/categories';
import { cable as cableById } from '../../catalog/media';
import type { CableRoute3D, Rack3D, Vec3 } from '../../layout3d/model3d';
import { FRONT_CLEARANCE_MM, MM_PER_U, RACK_19_MM } from '../../model/physical';
import type { CategoryId, Connection, Project } from '../../model/types';

export interface FaceTextures {
  front?: string;
  rear?: string;
}

export interface SceneOptions {
  showPanels: boolean;
  showLabels: boolean;
  hiddenCategories: CategoryId[];
}

export interface BuiltScene {
  group: THREE.Group;
  /** Cable meshes, with userData.connId. */
  cables: THREE.Mesh[];
  /** Centre of the rack, for camera targeting. */
  center: THREE.Vector3;
  size: THREE.Vector3;
  dispose: () => void;
}

const HALF = RACK_19_MM / 2;
export const toThree = (v: Vec3) => new THREE.Vector3(v.x - HALF, v.y, -v.z);

const CABLE_RADIUS: Record<string, number> = { fiber: 1.6, copper: 2.6, dac: 2.4, aoc: 2.0, sas: 2.6 };
const BEND_MM = 22;

/** Polyline with rounded corners, as a smooth curve. */
export function roundedPath(points: THREE.Vector3[], radius = BEND_MM): THREE.CurvePath<THREE.Vector3> {
  const path = new THREE.CurvePath<THREE.Vector3>();
  if (points.length < 2) return path;
  let cursor = points[0]!.clone();
  for (let i = 1; i < points.length - 1; i++) {
    const prev = points[i - 1]!;
    const cur = points[i]!;
    const next = points[i + 1]!;
    const inLen = cur.distanceTo(prev);
    const outLen = cur.distanceTo(next);
    const r = Math.min(radius, inLen / 2, outLen / 2);
    const p1 = cur.clone().add(prev.clone().sub(cur).normalize().multiplyScalar(r));
    const p2 = cur.clone().add(next.clone().sub(cur).normalize().multiplyScalar(r));
    if (cursor.distanceTo(p1) > 0.01) path.add(new THREE.LineCurve3(cursor, p1));
    path.add(new THREE.QuadraticBezierCurve3(p1, cur.clone(), p2));
    cursor = p2;
  }
  const last = points[points.length - 1]!;
  if (cursor.distanceTo(last) > 0.01) path.add(new THREE.LineCurve3(cursor, last));
  return path;
}

function textCanvas(text: string, opts: { font?: number; color?: string; bg?: string; padding?: number } = {}): HTMLCanvasElement {
  const font = opts.font ?? 44;
  const pad = opts.padding ?? 12;
  const c = document.createElement('canvas');
  const ctx = c.getContext('2d')!;
  ctx.font = `600 ${font}px Arial, sans-serif`;
  const w = Math.ceil(ctx.measureText(text).width) + pad * 2;
  c.width = w;
  c.height = font + pad * 2;
  if (opts.bg) {
    ctx.fillStyle = opts.bg;
    ctx.beginPath();
    ctx.roundRect(0, 0, c.width, c.height, 10);
    ctx.fill();
  }
  ctx.font = `600 ${font}px Arial, sans-serif`;
  ctx.fillStyle = opts.color ?? '#1d2530';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, pad, c.height / 2 + 2);
  return c;
}

export function buildScene(project: Project, model: Rack3D, faces: Map<string, FaceTextures>, opts: SceneOptions, onTexture: () => void): BuiltScene {
  const group = new THREE.Group();
  const disposables: { dispose: () => void }[] = [];
  const track = <T extends { dispose: () => void }>(x: T): T => {
    disposables.push(x);
    return x;
  };
  const loader = new THREE.TextureLoader();
  const { dims } = model;
  const H = dims.heightMm;
  const zFront = FRONT_CLEARANCE_MM; // three z of the front door plane (rack z = -100)
  const zRear = -(dims.depthMm - FRONT_CLEARANCE_MM);
  const outerHalfW = dims.widthMm / 2;

  // ---- Cabinet: frame edges, posts, optional translucent panels.
  const frameMat = track(new THREE.MeshStandardMaterial({ color: 0x2b3038, roughness: 0.7, metalness: 0.4 }));
  const post = track(new THREE.BoxGeometry(40, H + 80, 40));
  for (const x of [-outerHalfW + 20, outerHalfW - 20]) {
    for (const z of [zFront - 20, zRear + 20]) {
      const m = new THREE.Mesh(post, frameMat);
      m.position.set(x, H / 2, z);
      group.add(m);
    }
  }
  const beamW = track(new THREE.BoxGeometry(dims.widthMm, 40, 40));
  const beamD = track(new THREE.BoxGeometry(40, 40, dims.depthMm));
  for (const y of [-20, H + 20]) {
    for (const z of [zFront - 20, zRear + 20]) {
      const m = new THREE.Mesh(beamW, frameMat);
      m.position.set(0, y, z);
      group.add(m);
    }
    for (const x of [-outerHalfW + 20, outerHalfW - 20]) {
      const m = new THREE.Mesh(beamD, frameMat);
      m.position.set(x, y, (zFront + zRear) / 2);
      group.add(m);
    }
  }
  // Mounting rails with U numbers on the front-left and rear-right (left as seen from behind).
  const railMat = track(new THREE.MeshStandardMaterial({ color: 0x5b6573, roughness: 0.5, metalness: 0.6 }));
  const rail = track(new THREE.BoxGeometry(16, H, 4));
  for (const z of [0, -dims.railDepthMm]) {
    for (const x of [-HALF - 8, HALF + 8]) {
      const m = new THREE.Mesh(rail, railMat);
      m.position.set(x, H / 2, z);
      group.add(m);
    }
  }
  const ruCanvas = document.createElement('canvas');
  ruCanvas.width = 64;
  ruCanvas.height = Math.min(16384, project.rack.heightRu * 48);
  {
    const ctx = ruCanvas.getContext('2d')!;
    const step = ruCanvas.height / project.rack.heightRu;
    ctx.fillStyle = '#e8ebef';
    ctx.font = `600 ${Math.floor(step * 0.55)}px Arial, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let u = 1; u <= project.rack.heightRu; u++) ctx.fillText(String(u), 32, ruCanvas.height - (u - 0.5) * step);
  }
  const ruTex = track(new THREE.CanvasTexture(ruCanvas));
  ruTex.colorSpace = THREE.SRGBColorSpace;
  const ruMat = track(new THREE.MeshBasicMaterial({ map: ruTex, transparent: true }));
  const ruGeo = track(new THREE.PlaneGeometry(16, H));
  const ruFront = new THREE.Mesh(ruGeo, ruMat);
  ruFront.position.set(-HALF - 8, H / 2, 2.2);
  group.add(ruFront);
  const ruRear = new THREE.Mesh(ruGeo, ruMat);
  ruRear.rotation.y = Math.PI;
  ruRear.position.set(HALF + 8, H / 2, -dims.railDepthMm - 2.2);
  group.add(ruRear);

  if (opts.showPanels) {
    const panelMat = track(
      new THREE.MeshStandardMaterial({ color: 0x9aa4b2, transparent: true, opacity: 0.1, side: THREE.DoubleSide, depthWrite: false, roughness: 0.9 }),
    );
    const side = track(new THREE.PlaneGeometry(dims.depthMm, H + 80));
    for (const x of [-outerHalfW, outerHalfW]) {
      const m = new THREE.Mesh(side, panelMat);
      m.rotation.y = Math.PI / 2;
      m.position.set(x, H / 2, (zFront + zRear) / 2);
      group.add(m);
    }
    const top = track(new THREE.PlaneGeometry(dims.widthMm, dims.depthMm));
    const t = new THREE.Mesh(top, panelMat);
    t.rotation.x = Math.PI / 2;
    t.position.set(0, H + 40, (zFront + zRear) / 2);
    group.add(t);
  }

  // ---- Devices
  const sideMat = track(new THREE.MeshStandardMaterial({ color: 0x3a3f47, roughness: 0.6, metalness: 0.5 }));
  const faceMaterial = (url: string | undefined, fallback: number) => {
    const mat = track(new THREE.MeshStandardMaterial({ color: url ? 0xffffff : fallback, roughness: 0.55, metalness: 0.2 }));
    if (url) {
      const tex = track(
        loader.load(
          url,
          () => onTexture(),
          undefined,
          () => {
            mat.map = null;
            mat.color.set(fallback);
            mat.needsUpdate = true;
            onTexture();
          },
        ),
      );
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 8;
      mat.map = tex;
    }
    return mat;
  };
  const labelSprites: THREE.Sprite[] = [];
  for (const d of project.devices) {
    const box = model.boxes.get(d.id);
    if (!box) continue;
    const w = box.x1 - box.x0;
    const h = box.y1 - box.y0;
    const depth = box.z1 - box.z0;
    const geo = track(new THREE.BoxGeometry(w, h - 0.6, depth));
    const tex = faces.get(d.id) ?? {};
    // BoxGeometry material order: +x, -x, +y, -y, +z (front), -z (rear).
    const mats = [sideMat, sideMat, sideMat, sideMat, faceMaterial(tex.front, 0x2b2f36), faceMaterial(tex.rear, 0x2b2f36)];
    const mesh = new THREE.Mesh(geo, mats);
    mesh.position.set(0, (box.y0 + box.y1) / 2, -(box.z0 + box.z1) / 2);
    mesh.userData.deviceId = d.id;
    group.add(mesh);

    if (opts.showLabels) {
      const canvas = textCanvas(d.name, { bg: 'rgba(255,255,255,0.92)', color: '#1d2530' });
      const t = track(new THREE.CanvasTexture(canvas));
      t.colorSpace = THREE.SRGBColorSpace;
      const mat = track(new THREE.SpriteMaterial({ map: t, depthTest: false }));
      const s = new THREE.Sprite(mat);
      const sh = 26;
      s.scale.set((sh * canvas.width) / canvas.height, sh, 1);
      s.center.set(1, 0.5);
      s.position.set(-outerHalfW - 30, (box.y0 + box.y1) / 2, zFront - 10);
      s.renderOrder = 10;
      labelSprites.push(s);
      group.add(s);
    }
  }

  // ---- Cables
  const hidden = new Set(opts.hiddenCategories);
  const connById = new Map(project.connections.map((c) => [c.id, c]));
  const cables: THREE.Mesh[] = [];
  for (const r of model.routes) {
    const conn = connById.get(r.connId);
    if (!conn || hidden.has(conn.category)) continue;
    cables.push(cableMesh(r, conn, track));
  }
  for (const c of cables) group.add(c);

  // Frame the populated part of the rack (at least 12U), not empty space.
  let lo = Infinity;
  let hi = -Infinity;
  for (const b of model.boxes.values()) {
    lo = Math.min(lo, b.y0);
    hi = Math.max(hi, b.y1);
  }
  if (!Number.isFinite(lo)) [lo, hi] = [0, H];
  const span = Math.max(hi - lo, 12 * MM_PER_U);
  const mid = Math.min(Math.max((lo + hi) / 2, span / 2), H - span / 2);
  const center = new THREE.Vector3(0, mid, (zFront + zRear) / 2);
  const size = new THREE.Vector3(dims.widthMm + 700, span + 200, dims.depthMm);
  return {
    group,
    cables,
    center,
    size,
    dispose: () => {
      for (const d of disposables) d.dispose();
    },
  };
}

function cableMesh(r: CableRoute3D, conn: Connection, track: <T extends { dispose: () => void }>(x: T) => T): THREE.Mesh {
  const pts = r.points.map(toThree);
  const curve = roundedPath(pts);
  const kind = cableById(conn.cable)?.kind ?? 'fiber';
  const radius = CABLE_RADIUS[kind] ?? 2;
  const segments = Math.min(600, Math.max(24, Math.round(curve.getLength() / 12)));
  const geo = track(new THREE.TubeGeometry(curve, segments, radius, 8, false));
  const mat = track(
    new THREE.MeshStandardMaterial({ color: new THREE.Color(category(conn.category).color), roughness: 0.45, metalness: 0.05, transparent: true }),
  );
  const mesh = new THREE.Mesh(geo, mat);
  mesh.userData.connId = conn.id;
  mesh.userData.baseColor = category(conn.category).color;
  return mesh;
}
