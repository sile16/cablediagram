/**
 * Builds a three.js scene of the racks, trays and cables from the physical
 * model (layout3d/model3d). Units are millimetres. Cables and trays are in
 * world coordinates (three.x = floor x, three.y = up, three.z = floor-plan y).
 * Each rack is a group placed and rotated on the floor; inside it, rack-local
 * points map to three.x = x − 19"/2, three.y = y, three.z = −z, so a rack FRONT
 * faces +z before rotation.
 */

import * as THREE from 'three';
import { category } from '../../catalog/categories';
import { cable as cableById } from '../../catalog/media';
import { rackToWorld, type CableRoute3D, type Model3D, type RackModel3D, type TrayJoin, type Vec3 } from '../../layout3d/model3d';
import { MM_PER_U, RACK_19_MM } from '../../model/physical';
import { trayBaseY } from '../../model/racks';
import { trayWalls, type TrayWall } from '../../layout3d/trayWalls';
import { bundleRoutes } from '../../layout3d/bundle';
import type { CableTray, CategoryId, Connection, Project } from '../../model/types';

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
  /** Centre of the populated space, for camera targeting. */
  center: THREE.Vector3;
  size: THREE.Vector3;
  dispose: () => void;
}

const HALF = RACK_19_MM / 2;
/** World point → three. */
export const toThree = (v: Vec3) => new THREE.Vector3(v.x, v.y, v.z);

const CABLE_RADIUS: Record<string, number> = { fiber: 1.6, copper: 2.6, dac: 2.4, aoc: 2.0, sas: 2.6 };
const BEND_MM = 22;

function cableRadius(conn: Connection): number {
  return CABLE_RADIUS[cableById(conn.cable)?.kind ?? 'fiber'] ?? 2;
}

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

type Track = <T extends { dispose: () => void }>(x: T) => T;

export function buildScene(project: Project, model: Model3D, faces: Map<string, FaceTextures>, opts: SceneOptions, onTexture: () => void): BuiltScene {
  const group = new THREE.Group();
  const disposables: { dispose: () => void }[] = [];
  const track: Track = (x) => {
    disposables.push(x);
    return x;
  };
  const loader = new THREE.TextureLoader();
  const mats = {
    frame: track(new THREE.MeshStandardMaterial({ color: 0x2b3038, roughness: 0.7, metalness: 0.4 })),
    rail: track(new THREE.MeshStandardMaterial({ color: 0x5b6573, roughness: 0.5, metalness: 0.6 })),
    side: track(new THREE.MeshStandardMaterial({ color: 0x3a3f47, roughness: 0.6, metalness: 0.5 })),
    panel: track(
      new THREE.MeshStandardMaterial({ color: 0x9aa4b2, transparent: true, opacity: 0.1, side: THREE.DoubleSide, depthWrite: false, roughness: 0.9 }),
    ),
  };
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

  // ---- Racks, each in its own group placed on the floor.
  const devicesByRack = new Map<string, Project['devices']>();
  for (const d of project.devices) {
    const id = model.boxes.get(d.id)?.rackId;
    if (id) devicesByRack.set(id, [...(devicesByRack.get(id) ?? []), d]);
  }
  for (const rm of model.racks) {
    const rg = new THREE.Group();
    const origin = rackToWorld(rm.rack, rm.dims, { x: HALF, y: 0, z: 0 });
    // Group y = 0 is the bottom of U1; the cabinet stands on the floor below it.
    rg.position.set(origin.x, origin.y, origin.z);
    rg.rotation.y = (-rm.rack.rotation * Math.PI) / 180;
    buildCabinet(rg, rm, mats, track, opts.showPanels, model.racks.length > 1 && opts.showLabels);
    for (const d of devicesByRack.get(rm.rack.id) ?? []) {
      const box = model.boxes.get(d.id)!;
      const w = box.x1 - box.x0;
      const tex = faces.get(d.id) ?? {};
      // BoxGeometry material order: +x, -x, +y, -y, +z (front), -z (rear).
      const m = [mats.side, mats.side, mats.side, mats.side, faceMaterial(tex.front, 0x2b2f36), faceMaterial(tex.rear, 0x2b2f36)];
      // A device with sections of different depth (FlashBlade XFMs over the chassis) is one box per section, each
      // showing its slice of the faceplate images.
      for (const part of box.sections ?? [box]) {
        const h = part.y1 - part.y0;
        const geo = track(new THREE.BoxGeometry(w, h - 0.6, part.z1 - part.z0));
        if (box.sections) sliceFaceUvs(geo, (part.y0 - box.y0) / (box.y1 - box.y0), (part.y1 - box.y0) / (box.y1 - box.y0));
        const mesh = new THREE.Mesh(geo, m);
        mesh.position.set(0, (part.y0 + part.y1) / 2, -(part.z0 + part.z1) / 2);
        mesh.userData.deviceId = d.id;
        rg.add(mesh);
      }
      if (opts.showLabels) {
        const sprite = labelSprite(d.name, track, 26, 'rgba(255,255,255,0.92)');
        sprite.center.set(1, 0.5);
        sprite.position.set(-rm.dims.widthMm / 2 - 30, (box.y0 + box.y1) / 2, rm.dims.frontSetbackMm - 10);
        rg.add(sprite);
      }
    }
    group.add(rg);
  }

  // ---- Cable trays
  const trayMat = track(new THREE.MeshStandardMaterial({ color: 0x9da6b3, roughness: 0.55, metalness: 0.55, side: THREE.DoubleSide }));
  for (const t of model.trays) buildTray(group, t, trayMat, track, opts.showLabels);
  for (const j of model.trayJoins) buildTrayJoin(group, j, trayMat, track);
  // Side walls along the outside of the joined tray floors, so meeting trays read as one continuous run.
  for (const w of trayWalls(model.trays, model.trayJoins)) buildTrayWall(group, w, trayMat, track);

  // ---- Cables
  const hidden = new Set(opts.hiddenCategories);
  const connById = new Map(project.connections.map((c) => [c.id, c]));
  const cables: THREE.Mesh[] = [];
  // Cables that share a line are packed side by side, like a real bundle.
  const shown = model.routes.filter((r) => {
    const conn = connById.get(r.connId);
    return conn && !hidden.has(conn.category);
  });
  const bundled = bundleRoutes(shown.map((r) => ({ id: r.connId, points: r.points, radius: cableRadius(connById.get(r.connId)!) })));
  for (const r of shown) cables.push(cableMesh({ ...r, points: bundled.get(r.connId) ?? r.points }, connById.get(r.connId)!, track));
  for (const c of cables) group.add(c);

  // ---- Floor: 600 mm tiles under everything.
  const bounds = new THREE.Box3();
  for (const rm of model.racks) {
    for (const z of [-rm.dims.frontSetbackMm, rm.dims.depthMm - rm.dims.frontSetbackMm]) {
      for (const sx of [-1, 1]) {
        const w = rackToWorld(rm.rack, rm.dims, { x: HALF + (sx * rm.dims.widthMm) / 2, y: 0, z });
        bounds.expandByPoint(new THREE.Vector3(w.x, 0, w.z));
      }
    }
    bounds.expandByPoint(new THREE.Vector3(rm.rack.x, rm.dims.outerHeightMm, rm.rack.y));
  }
  for (const t of model.trays) for (const q of t.points) bounds.expandByPoint(new THREE.Vector3(q.x, trayBaseY(t), q.y));
  if (bounds.isEmpty()) bounds.set(new THREE.Vector3(-300, 0, -600), new THREE.Vector3(300, 2000, 600));
  const tile = 600;
  const span = Math.ceil((Math.max(bounds.max.x - bounds.min.x, bounds.max.z - bounds.min.z) + 3000) / tile / 2) * 2 * tile;
  const grid = new THREE.GridHelper(span, span / tile, 0xc9ced6, 0xdde1e7);
  grid.position.set(Math.round((bounds.min.x + bounds.max.x) / 2 / tile) * tile, -1, Math.round((bounds.min.z + bounds.max.z) / 2 / tile) * tile);
  track(grid.geometry);
  track(grid.material as THREE.Material);
  group.add(grid);

  // Camera framing: with one rack, the populated part of it (at least 12U); otherwise everything.
  let center: THREE.Vector3;
  let size: THREE.Vector3;
  if (model.racks.length === 1) {
    const rm = model.racks[0]!;
    let lo = Infinity;
    let hi = -Infinity;
    for (const b of model.boxes.values()) {
      lo = Math.min(lo, b.y0);
      hi = Math.max(hi, b.y1);
    }
    const H = rm.dims.heightMm;
    if (!Number.isFinite(lo)) [lo, hi] = [0, H];
    const spanY = Math.max(hi - lo, 12 * MM_PER_U);
    const mid = Math.min(Math.max((lo + hi) / 2, spanY / 2), H - spanY / 2);
    center = new THREE.Vector3(rm.rack.x, mid + rm.dims.baseMm, rm.rack.y);
    const turned = rm.rack.rotation === 90 || rm.rack.rotation === 270;
    size = new THREE.Vector3((turned ? rm.dims.depthMm : rm.dims.widthMm) + 700, spanY + 200, turned ? rm.dims.widthMm : rm.dims.depthMm);
  } else {
    center = bounds.getCenter(new THREE.Vector3());
    size = bounds.getSize(new THREE.Vector3()).add(new THREE.Vector3(700, 200, 300));
  }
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

function labelSprite(text: string, track: Track, height: number, bg: string): THREE.Sprite {
  const canvas = textCanvas(text, { bg, color: '#1d2530' });
  const t = track(new THREE.CanvasTexture(canvas));
  t.colorSpace = THREE.SRGBColorSpace;
  const mat = track(new THREE.SpriteMaterial({ map: t, depthTest: false }));
  const s = new THREE.Sprite(mat);
  s.scale.set((height * canvas.width) / canvas.height, height, 1);
  s.renderOrder = 10;
  return s;
}

/** Frame, rails, U numbers and optional panels of one rack, in its local frame. */
function buildCabinet(
  rg: THREE.Group,
  rm: RackModel3D,
  mats: { frame: THREE.Material; rail: THREE.Material; panel: THREE.Material },
  track: Track,
  showPanels: boolean,
  showName: boolean,
) {
  const { dims, rack } = rm;
  const H = dims.heightMm;
  const zFront = dims.frontSetbackMm; // three z of the front door plane (rack z = -frontSetback)
  const zRear = -(dims.depthMm - dims.frontSetbackMm);
  const outerHalfW = dims.widthMm / 2;
  // Local y = 0 is the bottom of U1; the frame runs from the floor (−base) to the cabinet top.
  const yFloor = -dims.baseMm;
  const yTop = dims.outerHeightMm - dims.baseMm;
  const post = track(new THREE.BoxGeometry(40, yTop - yFloor, 40));
  for (const x of [-outerHalfW + 20, outerHalfW - 20]) {
    for (const z of [zFront - 20, zRear + 20]) {
      const m = new THREE.Mesh(post, mats.frame);
      m.position.set(x, (yFloor + yTop) / 2, z);
      rg.add(m);
    }
  }
  const beamW = track(new THREE.BoxGeometry(dims.widthMm, 40, 40));
  const beamD = track(new THREE.BoxGeometry(40, 40, dims.depthMm));
  for (const y of [yFloor + 20, yTop - 20]) {
    for (const z of [zFront - 20, zRear + 20]) {
      const m = new THREE.Mesh(beamW, mats.frame);
      m.position.set(0, y, z);
      rg.add(m);
    }
    for (const x of [-outerHalfW + 20, outerHalfW - 20]) {
      const m = new THREE.Mesh(beamD, mats.frame);
      m.position.set(x, y, (zFront + zRear) / 2);
      rg.add(m);
    }
  }
  // Mounting rails with U numbers on the front-left and rear-right (left as seen from behind).
  const rail = track(new THREE.BoxGeometry(16, H, 4));
  for (const z of [0, -dims.railDepthMm]) {
    for (const x of [-HALF - 8, HALF + 8]) {
      const m = new THREE.Mesh(rail, mats.rail);
      m.position.set(x, H / 2, z);
      rg.add(m);
    }
  }
  const ruCanvas = document.createElement('canvas');
  ruCanvas.width = 64;
  ruCanvas.height = Math.min(16384, rack.heightRu * 48);
  {
    const ctx = ruCanvas.getContext('2d')!;
    const step = ruCanvas.height / rack.heightRu;
    ctx.fillStyle = '#e8ebef';
    ctx.font = `600 ${Math.floor(step * 0.55)}px Arial, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let u = 1; u <= rack.heightRu; u++) ctx.fillText(String(u), 32, ruCanvas.height - (u - 0.5) * step);
  }
  const ruTex = track(new THREE.CanvasTexture(ruCanvas));
  ruTex.colorSpace = THREE.SRGBColorSpace;
  const ruMat = track(new THREE.MeshBasicMaterial({ map: ruTex, transparent: true }));
  const ruGeo = track(new THREE.PlaneGeometry(16, H));
  const ruFront = new THREE.Mesh(ruGeo, ruMat);
  ruFront.position.set(-HALF - 8, H / 2, 2.2);
  rg.add(ruFront);
  const ruRear = new THREE.Mesh(ruGeo, ruMat);
  ruRear.rotation.y = Math.PI;
  ruRear.position.set(HALF + 8, H / 2, -dims.railDepthMm - 2.2);
  rg.add(ruRear);

  if (showPanels) {
    const side = track(new THREE.PlaneGeometry(dims.depthMm, yTop - yFloor));
    for (const x of [-outerHalfW, outerHalfW]) {
      const m = new THREE.Mesh(side, mats.panel);
      m.rotation.y = Math.PI / 2;
      m.position.set(x, (yFloor + yTop) / 2, (zFront + zRear) / 2);
      rg.add(m);
    }
    const top = track(new THREE.PlaneGeometry(dims.widthMm, dims.depthMm));
    const t = new THREE.Mesh(top, mats.panel);
    t.rotation.x = Math.PI / 2;
    t.position.set(0, yTop, (zFront + zRear) / 2);
    rg.add(t);
  }
  if (showName) {
    const s = labelSprite(rack.name, track, 70, 'rgba(255,255,255,0.95)');
    s.position.set(0, yTop + 120, (zFront + zRear) / 2);
    rg.add(s);
  }
}

/** A piece of tray between two trays that meet: a bridge across the gap (sloped if their heights differ) or a drop between crossing trays. */
function buildTrayJoin(group: THREE.Group, j: TrayJoin, mat: THREE.Material, track: Track) {
  const dx = j.b.x - j.a.x;
  const dz = j.b.z - j.a.z;
  const dy = j.b.y - j.a.y;
  const flat = Math.hypot(dx, dz);
  const len = Math.hypot(flat, dy);
  if (len < 1) return;
  // A vertical drop takes its heading from the tray it leaves.
  const yaw = flat > 1 ? -Math.atan2(dz, dx) : -Math.atan2(j.dir.y, j.dir.x);
  const seg = new THREE.Group();
  seg.position.set((j.a.x + j.b.x) / 2, (j.a.y + j.b.y) / 2, (j.a.z + j.b.z) / 2);
  // Pitch about the bridge's own z axis first, then turn it to its heading.
  seg.rotation.set(0, yaw, Math.atan2(dy, flat), 'YZX');
  // Overlap the trays a little so there's no seam.
  const floor = new THREE.Mesh(track(new THREE.BoxGeometry(len + j.widthMm * 0.1, 4, j.widthMm)), mat);
  floor.position.y = -2;
  seg.add(floor);
  // Level bridges get their walls with the trays they join (trayWalls); sloped pieces and drops keep their own.
  if (Math.abs(dy) > 1) {
    const railGeo = track(new THREE.BoxGeometry(len, TRAY_WALL_H, 4));
    for (const sz of [-1, 1]) {
      const r = new THREE.Mesh(railGeo, mat);
      r.position.set(0, TRAY_WALL_H / 2 - 4, (sz * j.widthMm) / 2);
      seg.add(r);
    }
  }
  group.add(seg);
  // Corner plates where the piece meets each tray.
  const plate = track(new THREE.CylinderGeometry(j.widthMm / 2, j.widthMm / 2, 4, 24));
  for (const q of [j.a, j.b]) {
    const c = new THREE.Mesh(plate, mat);
    c.position.set(q.x, q.y - 2, q.z);
    group.add(c);
  }
}

/** Height of a tray's side walls. */
const TRAY_WALL_H = 60;

/** One straight piece of tray side wall. */
function buildTrayWall(group: THREE.Group, w: TrayWall, mat: THREE.Material, track: Track) {
  const len = Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y);
  if (len < 0.5) return;
  // A touch longer than the piece, so faceted curves close without gaps.
  const m = new THREE.Mesh(track(new THREE.BoxGeometry(len + 2, TRAY_WALL_H, 4)), mat);
  m.position.set((w.a.x + w.b.x) / 2, w.y + TRAY_WALL_H / 2 - 4, (w.a.y + w.b.y) / 2);
  m.rotation.y = -Math.atan2(w.b.y - w.a.y, w.b.x - w.a.x);
  group.add(m);
}

/** A tray's floor plates per segment, with corner plates; its walls come from trayWalls. */
function buildTray(group: THREE.Group, t: CableTray, mat: THREE.Material, track: Track, showName: boolean) {
  for (let i = 1; i < t.points.length; i++) {
    const a = t.points[i - 1]!;
    const b = t.points[i]!;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len < 1) continue;
    const seg = new THREE.Group();
    seg.position.set((a.x + b.x) / 2, trayBaseY(t), (a.y + b.y) / 2);
    seg.rotation.y = -Math.atan2(b.y - a.y, b.x - a.x);
    const floor = new THREE.Mesh(track(new THREE.BoxGeometry(len, 4, t.widthMm)), mat);
    floor.position.y = -2;
    seg.add(floor);
    seg.userData.trayId = t.id;
    group.add(seg);
  }
  const corner = track(new THREE.CylinderGeometry(t.widthMm / 2, t.widthMm / 2, 4, 24));
  for (const q of t.points.slice(1, -1)) {
    const c = new THREE.Mesh(corner, mat);
    c.position.set(q.x, trayBaseY(t) - 2, q.y);
    group.add(c);
  }
  if (showName && t.points.length >= 2) {
    const a = t.points[0]!;
    const b = t.points[1]!;
    const s = labelSprite(t.name, track, 50, 'rgba(255,248,225,0.95)');
    s.position.set((a.x + b.x) / 2, trayBaseY(t) + 120, (a.y + b.y) / 2);
    group.add(s);
  }
}

function cableMesh(r: CableRoute3D, conn: Connection, track: Track): THREE.Mesh {
  const pts = r.points.map(toThree);
  const curve = roundedPath(pts);
  const radius = cableRadius(conn);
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

/** Map a box's front and rear faces to the band [v0, v1] (0 = bottom, 1 = top) of their textures. */
function sliceFaceUvs(geo: THREE.BoxGeometry, v0: number, v1: number): void {
  const uv = geo.getAttribute('uv') as THREE.BufferAttribute;
  // Faces are 4 vertices each, in material order; front (+z) and rear (-z) are the 5th and 6th.
  for (let i = 16; i < 24; i++) uv.setY(i, v0 + uv.getY(i) * (v1 - v0));
  uv.needsUpdate = true;
}
