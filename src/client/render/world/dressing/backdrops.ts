// Per-theme background structures outside the arena bounds (so the skyline is never empty)
// and overhead set pieces, placed in rings around the bounds rectangle.
//   foundry    — brick halls with sawtooth roofs and lit windows, smoking chimneys, silos,
//                a cooling tower, an overhead bridge crane that trundles along the bay
//                (the large `ironworks` theme draws it, without the crane)
//   frost      — snow-capped cliffs, pines, a quarry derrick, ice-block stacks, mountains
//                (the large `quarry` theme)
//   testyard   — the underground hall under the garage: concrete walls, ceiling beams with
//                light panels, target boards, sandbags, range markers

import * as THREE from 'three';
import { ConvexGeometry } from 'three/addons/geometries/ConvexGeometry.js';
import { glowMaterial, worldMaterial } from '../materials';
import { cable, chamferBox, chamferCylinder, cylinder, finish, pipe, place, wallQuad } from '../shapes';
import { surfaceFor } from '../themes';
import { windowsTexture } from './art';
import type { ParticleSystem } from './ambient';
import { yawToward, type DressCtx } from './context';

interface RingSlot {
  x: number;
  z: number;
  /** Inward normal (toward the arena). */
  n: [number, number];
  /** Distance outside the bounds. */
  d: number;
}

/** Positions around the bounds rectangle at `margin` metres outside, every ~`step` m. */
function ring(c: DressCtx, margin: number, step: number, jitter = 0.3): RingSlot[] {
  const b = c.a.map.bounds;
  const out: RingSlot[] = [];
  const minX = b.minX - margin;
  const maxX = b.maxX + margin;
  const minZ = b.minZ - margin;
  const maxZ = b.maxZ + margin;
  const sides: { a: [number, number]; b: [number, number]; n: [number, number] }[] = [
    { a: [minX, minZ], b: [maxX, minZ], n: [0, 1] },
    { a: [maxX, minZ], b: [maxX, maxZ], n: [-1, 0] },
    { a: [maxX, maxZ], b: [minX, maxZ], n: [0, -1] },
    { a: [minX, maxZ], b: [minX, minZ], n: [1, 0] },
  ];
  for (const s of sides) {
    const len = Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1]);
    const n = Math.max(1, Math.round(len / step));
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5 + (c.R() - 0.5) * jitter) / n;
      out.push({ x: s.a[0] + (s.b[0] - s.a[0]) * t, z: s.a[1] + (s.b[1] - s.a[1]) * t, n: s.n, d: margin });
    }
  }
  // Camera bays behind the spawn yards (kit.ts endWallWithBay) reach past the bounds: no
  // backdrop piece stands in or against one (filtered after drawing the jitter, so every other
  // slot keeps its place).
  const bays = c.a.solids.filter((p) => p.cx < b.minX - 1.5 || p.cx > b.maxX + 1.5 || p.cz < b.minZ - 1.5 || p.cz > b.maxZ + 1.5);
  if (!bays.length) return out;
  const KEEP = 6;
  return out.filter((s) => !bays.some((p) => Math.abs(s.x - p.cx) < p.hx + KEEP && Math.abs(s.z - p.cz) < p.hz + KEEP));
}

function tri(c: DressCtx, look: string, color: string, scale?: number): THREE.MeshStandardMaterial {
  return worldMaterial(surfaceFor(look, c.a.theme), color, scale ? { scale } : {});
}

function windowsMat(color: string, seed: number, cols: number, rows: number): THREE.MeshStandardMaterial {
  const t = windowsTexture(color, seed, cols, rows);
  return new THREE.MeshStandardMaterial({ map: t, emissiveMap: t, emissive: new THREE.Color('#ffffff'), emissiveIntensity: 1.6, roughness: 0.8 });
}

// ------------------------------------------------------------------ foundry

/**
 * `scale` grows the halls, chimneys, silos and towers (and their distance) for big maps whose
 * walls are taller; `crane`: the overhead bridge crane (small arenas only). Defaults: The Foundry.
 */
export function foundryBackdrop(c: DressCtx, smoke: ParticleSystem, { scale: sc = 1, crane = true }: { scale?: number; crane?: boolean } = {}): void {
  const brick = tri(c, 'brick', '#9c5a40');
  const brick2 = tri(c, 'brick', '#7e4a3a');
  const roof = tri(c, 'panel', '#4f5a63');
  const iron = tri(c, 'metal', '#5c524c');
  const rust = tri(c, 'metal', '#a4553a');
  const warmWin = windowsMat('#ffc477', 11, 8, 3);
  const y0 = c.a.floorY;
  // Mid ring: factory halls with sawtooth roofs and window bands.
  for (const s of ring(c, 16 * sc, 22 * sc, 0.5)) {
    const w = c.range(14, 22) * sc;
    const h = c.range(9, 15) * sc;
    const d = c.range(9, 13) * sc;
    const yaw = yawToward(s.n);
    const bx = s.x - s.n[0] * (d / 2 + c.range(0, 8) * sc);
    const bz = s.z - s.n[1] * (d / 2 + c.range(0, 8) * sc);
    c.far.add(c.R() < 0.5 ? brick : brick2, place(chamferBox(w, h, d, 0.2), [bx, y0 + h / 2, bz], yaw));
    // sawtooth roof
    const teeth = Math.max(2, Math.round(w / 5));
    for (let i = 0; i < teeth; i++) {
      const lx = -w / 2 + (i + 0.5) * (w / teeth);
      const ox = Math.cos((yaw * Math.PI) / 180) * lx;
      const oz = -Math.sin((yaw * Math.PI) / 180) * lx;
      const tooth = new THREE.CylinderGeometry(0.01, (w / teeth) * 0.62, d, 3, 1);
      tooth.rotateX(Math.PI / 2);
      c.far.add(roof, place(finish(tooth), [bx + ox, y0 + h + 1.1, bz + oz], yaw));
    }
    // window band facing the arena
    const [wx, wz] = [bx + s.n[0] * (d / 2 + 0.05), bz + s.n[1] * (d / 2 + 0.05)];
    c.far.add(warmWin, place(wallQuad(w * 0.8, h * 0.35, [0, 0, w / 6, 1]), [wx, y0 + h * 0.62, wz], yaw));
    // chimney
    if (c.R() < 0.55) {
      const ch = c.range(10, 18) * sc;
      const r = c.range(0.9, 1.4) * sc;
      const cx = bx + c.range(-w / 3, w / 3) * Math.cos((yaw * Math.PI) / 180);
      const cz = bz - c.range(-w / 3, w / 3) * Math.sin((yaw * Math.PI) / 180);
      c.far.add(brick2, place(chamferCylinder(r, ch, 0.1, 14), [cx, y0 + h + ch / 2, cz]));
      for (const t of [0.35, 0.7, 0.98]) c.far.add(iron, place(cylinder(r + 0.12, r + 0.12, 0.4, 14), [cx, y0 + h + ch * t, cz]));
      smoke.emitters.push({ pos: new THREE.Vector3(cx, y0 + h + ch + 0.4, cz), vel: new THREE.Vector3(0.6, 2.2, 0.3), spread: 0.8, rate: 2.2 * c.density + 0.6, life: 9, size: [2.5, 9] });
    }
  }
  // Silos and tanks in the near ring (just behind the walls, peeking over them).
  for (const s of ring(c, 5 * sc, 14 * sc, 0.8)) {
    if (c.R() < 0.4) continue;
    const r = c.range(1.6, 2.8) * sc;
    const h = c.range(7, 12) * sc;
    const x = s.x - s.n[0] * c.range(0, 3);
    const z = s.z - s.n[1] * c.range(0, 3);
    c.far.add(c.R() < 0.5 ? rust : iron, place(chamferCylinder(r, h, 0.15, 18), [x, y0 + h / 2, z]));
    c.far.add(iron, place(cylinder(0.2, r, 1.4, 18), [x, y0 + h + 0.7, z]));
    for (let k = 1; k < 4; k++) c.far.add(iron, place(cylinder(r + 0.06, r + 0.06, 0.18, 18), [x, y0 + (h * k) / 4, z]));
    // ladder
    c.far.add(iron, place(chamferBox(0.5, h, 0.08, 0.01), [x + s.n[0] * (r + 0.05), y0 + h / 2, z + s.n[1] * (r + 0.05)], yawToward(s.n)));
  }
  // Cooling towers on the horizon.
  for (const s of ring(c, 70 * sc, 90 * sc, 0.4)) {
    if (c.R() < 0.35) continue;
    const pts: THREE.Vector2[] = [];
    const H = c.range(30, 45) * sc;
    const R0 = H * 0.42;
    for (let i = 0; i <= 10; i++) {
      const t = i / 10;
      pts.push(new THREE.Vector2(R0 * (0.62 + 0.38 * Math.pow(Math.abs(t - 0.7) / 0.7, 1.6)), t * H));
    }
    const g = new THREE.LatheGeometry(pts, 24);
    c.far.add(tri(c, 'concrete', '#b4a08c'), place(finish(g), [s.x - s.n[0] * 10, y0, s.z - s.n[1] * 10]));
    smoke.emitters.push({ pos: new THREE.Vector3(s.x - s.n[0] * 10, y0 + H, s.z - s.n[1] * 10), vel: new THREE.Vector3(0.8, 2.5, 0), spread: 3, rate: 1.2 * c.density + 0.3, life: 12, size: [10, 26] });
  }
  if (crane) foundryCrane(c);
}

/** A bridge crane spanning the arena's short axis, trundling along the long axis. */
function foundryCrane(c: DressCtx): void {
  const b = c.a.map.bounds;
  const W = b.maxX - b.minX;
  const D = b.maxZ - b.minZ;
  const alongX = W >= D;
  // high above the play space and slim, so it reads as a distant overhead crane (art review 1)
  const y = c.a.floorY + 23;
  const span = (alongX ? D : W) + 6;
  const len = (alongX ? W : D) + 6;
  const yellow = c.mat('#f0b437', 0.5);
  const dark = c.mat('#3a302c', 0.6);
  // rails along both long sides, on posts outside the walls
  for (const side of [-1, 1]) {
    const off = side * (span / 2);
    const [rx, rz] = alongX ? [c.a.center[0], c.a.center[1] + off] : [c.a.center[0] + off, c.a.center[1]];
    c.near.add(dark, place(chamferBox(alongX ? len : 0.6, 0.6, alongX ? 0.6 : len, 0.06), [rx, y, rz]));
    const posts = Math.round(len / 18);
    for (let i = 0; i <= posts; i++) {
      const t = -len / 2 + (i / posts) * len;
      const [px, pz] = alongX ? [c.a.center[0] + t, rz + side * 0.2] : [rx + side * 0.2, c.a.center[1] + t];
      c.far.add(dark, place(chamferBox(0.6, y, 0.6, 0.06), [px, c.a.floorY + y / 2, pz]));
    }
  }
  const bridge = new THREE.Group();
  // twin slim girders instead of one heavy box beam
  for (const o of [-0.45, 0.45]) {
    const beam = new THREE.Mesh(chamferBox(alongX ? 0.35 : span, 0.8, alongX ? span : 0.35, 0.06), yellow);
    beam.position.set(alongX ? o : 0, 0, alongX ? 0 : o);
    beam.castShadow = true;
    bridge.add(beam);
  }
  const trolley = new THREE.Mesh(chamferBox(1.6, 0.8, 1.6, 0.1), dark);
  trolley.position.y = -0.8;
  trolley.castShadow = true;
  bridge.add(trolley);
  const hookLine = new THREE.Mesh(cylinder(0.04, 0.04, 6, 6), dark);
  hookLine.position.y = -4.2;
  bridge.add(hookLine);
  const hook = new THREE.Mesh(chamferBox(0.9, 0.7, 0.5, 0.1), yellow);
  hook.position.y = -7.4;
  hook.castShadow = true;
  bridge.add(hook);
  bridge.position.set(c.a.center[0], y + 0.2, c.a.center[1]);
  const phase = c.range(0, 10);
  c.add(bridge, (t) => {
    const u = Math.sin((t + phase) * 0.05) * (len / 2 - 6);
    const v = Math.sin((t + phase) * 0.11) * (span / 2 - 6);
    if (alongX) {
      bridge.position.x = c.a.center[0] + u;
      trolley.position.z = hookLine.position.z = hook.position.z = v;
    } else {
      bridge.position.z = c.a.center[1] + u;
      trolley.position.x = hookLine.position.x = hook.position.x = v;
    }
    hook.rotation.y = t * 0.2;
  });
}

// ------------------------------------------------------------------ frostworks

function rockGeo(c: DressCtx, w: number, h: number, d: number): THREE.BufferGeometry {
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i < 18; i++) {
    const a = c.R() * Math.PI * 2;
    const t = c.R();
    // radius shrinks with height so masses taper upward (no mushroom silhouettes)
    const r = (0.55 + c.R() * 0.45) * (1 - 0.75 * t);
    pts.push(new THREE.Vector3(Math.cos(a) * r * w * 0.5, t * h, Math.sin(a) * r * d * 0.5));
  }
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    pts.push(new THREE.Vector3(Math.cos(a) * w * 0.5, 0, Math.sin(a) * d * 0.5));
  }
  pts.push(new THREE.Vector3((c.R() - 0.5) * w * 0.2, h, (c.R() - 0.5) * d * 0.2));
  return finish(new ConvexGeometry(pts), { edgeBoost: 0.1 });
}

export function frostBackdrop(c: DressCtx): void {
  const rock = tri(c, 'rock', '#7d7a86', 7);
  const snow = tri(c, 'snow', '#f4f8ff', 6);
  const pine = c.mat('#2f5d4a', 0.9);
  const pineDark = c.mat('#22463a', 0.9);
  const wood = tri(c, 'wood', '#7a5236');
  const red = tri(c, 'metal', '#c4573a');
  const ice = tri(c, 'ice', '#9fd4f0');
  const y0 = c.a.floorY;
  // Cliffs ring with snow caps.
  for (const s of ring(c, 14, 11, 0.6)) {
    const w = c.range(10, 18);
    const h = c.range(9, 20);
    const x = s.x - s.n[0] * c.range(0, 10);
    const z = s.z - s.n[1] * c.range(0, 10);
    c.far.add(rock, place(rockGeo(c, w, h, w * 0.8), [x, y0 - 0.5, z], c.range(0, 360)));
    c.far.add(snow, place(rockGeo(c, w * 0.42, h * 0.32, w * 0.36), [x, y0 + h * 0.7, z], c.range(0, 360)));
  }
  // Pines between the walls and the cliffs.
  for (const s of ring(c, 5, 3.5, 1)) {
    if (c.R() < 0.35) continue;
    const x = s.x - s.n[0] * c.range(0, 7);
    const z = s.z - s.n[1] * c.range(0, 7);
    const h = c.range(5, 10);
    c.far.add(wood, place(cylinder(0.18, 0.28, h * 0.3, 6), [x, y0 + h * 0.15, z]));
    for (let k = 0; k < 3; k++) {
      const r = h * (0.32 - k * 0.07);
      const yy = y0 + h * (0.28 + k * 0.22);
      c.far.add(k % 2 ? pineDark : pine, place(finish(new THREE.ConeGeometry(r, h * 0.38, 7)), [x, yy + h * 0.19, z], c.range(0, 60)));
      c.far.add(snow, place(finish(new THREE.ConeGeometry(r * 0.55, h * 0.16, 7)), [x, yy + h * 0.32, z], c.range(0, 60)));
    }
  }
  // Quarry derricks.
  for (const s of ring(c, 7, 40, 0.3)) {
    const x = s.x - s.n[0] * 2;
    const z = s.z - s.n[1] * 2;
    const h = 16;
    for (const [ox, oz] of [[-1.5, -1.5], [1.5, -1.5], [1.5, 1.5], [-1.5, 1.5]] as const) c.far.add(red, pipe([x + ox, y0, z + oz], [x + ox * 0.3, y0 + h, z + oz * 0.3], 0.18, 6));
    for (let k = 1; k < 5; k++) {
      const t = k / 5;
      const r = 1.5 * (1 - t * 0.7);
      c.far.add(red, place(chamferBox(r * 2, 0.15, r * 2, 0.02), [x, y0 + h * t, z]));
    }
    c.far.add(red, place(chamferBox(12, 0.6, 0.6, 0.05), [x + s.n[0] * 5, y0 + h, z + s.n[1] * 5], yawToward([s.n[1], -s.n[0]])));
    c.far.add(c.mat('#2a2a2a'), cable([x + s.n[0] * 10, y0 + h, z + s.n[1] * 10], [x + s.n[0] * 10, y0 + 5, z + s.n[1] * 10], 0, 0.05));
  }
  // Cut ice-block stacks right behind the walls.
  for (const s of ring(c, 3, 7, 0.8)) {
    if (c.R() < 0.4) continue;
    for (let k = 0; k < 4; k++) {
      const sz = c.range(1.2, 2);
      c.far.add(ice, place(chamferBox(sz, sz, sz, 0.12), [s.x + c.range(-2, 2), y0 + sz / 2 + (k > 2 ? sz : 0), s.z + c.range(-1, 1)], c.range(-15, 15)));
    }
  }
  // Mountains on the horizon.
  for (const s of ring(c, 160, 70, 0.6)) {
    const H = c.range(50, 110);
    const R0 = H * c.range(1.0, 1.5);
    const x = s.x - s.n[0] * c.range(0, 80);
    const z = s.z - s.n[1] * c.range(0, 80);
    const turn = c.range(0, 60);
    c.far.add(tri(c, 'rock', '#8e9ab8', 30), place(finish(new THREE.ConeGeometry(R0, H, 9)), [x, y0 + H / 2 - 2, z], turn));
    // the snow cap turned as the mountain and a little fatter, so it stands off its faces: turned
    // at random, its faces crossed the mountain's near the peak and flickered (the draw is kept
    // so the random numbers after it do not move)
    c.range(0, 60);
    c.far.add(tri(c, 'snow', '#ffffff', 20), place(finish(new THREE.ConeGeometry(R0 * 0.38 * 1.04, H * 0.38, 9)), [x, y0 + H * 0.81 - 2, z], turn));
  }
}

// ------------------------------------------------------------------ testyard

export function testyardBackdrop(c: DressCtx): void {
  const conc = tri(c, 'concrete', '#8a8478', 5);
  const concDark = tri(c, 'concrete', '#5d5850', 5);
  const beam = tri(c, 'metal', '#4d5236');
  const yellow = tri(c, 'trim', '#ffd23a');
  const y0 = c.a.floorY;
  const b = c.a.map.bounds;
  const m = 7;
  const H = 20;
  // Hall walls around the arena.
  const sides: [number, number, number, number, number][] = [
    [(b.minX + b.maxX) / 2, b.minZ - m, b.maxX - b.minX + 2 * m + 2, 2, 0],
    [(b.minX + b.maxX) / 2, b.maxZ + m, b.maxX - b.minX + 2 * m + 2, 2, 0],
    [b.minX - m, (b.minZ + b.maxZ) / 2, 2, b.maxZ - b.minZ + 2 * m + 2, 0],
    [b.maxX + m, (b.minZ + b.maxZ) / 2, 2, b.maxZ - b.minZ + 2 * m + 2, 0],
  ];
  for (const [x, z, w, d] of sides) {
    c.far.add(conc, place(chamferBox(w, H, d, 0.2), [x, y0 + H / 2, z]));
    for (const hy of [3, 9, 15]) c.far.add(concDark, place(chamferBox(w + 0.4, 0.6, d + 0.4, 0.1), [x, y0 + hy, z]));
    c.far.add(yellow, place(chamferBox(w + 0.3, 0.8, d + 0.3, 0.05), [x, y0 + 0.4, z]));
  }
  // Ceiling beams with light panels (no shadows: the key light comes through).
  const W = b.maxX - b.minX + 2 * m;
  const D = b.maxZ - b.minZ + 2 * m;
  const cx = (b.minX + b.maxX) / 2;
  const cz = (b.minZ + b.maxZ) / 2;
  const nb = Math.round(W / 10);
  for (let i = 0; i <= nb; i++) {
    const x = b.minX - m + (i / nb) * W;
    c.far.add(beam, place(chamferBox(0.8, 1.4, D, 0.1), [x, y0 + H - 0.7, cz]));
  }
  const nc = Math.round(D / 12);
  for (let j = 0; j <= nc; j++) {
    const z = b.minZ - m + (j / nc) * D;
    c.far.add(beam, place(chamferBox(W, 1.0, 0.6, 0.1), [cx, y0 + H - 1.2, z]));
  }
  for (let i = 0; i < nb; i++)
    for (let j = 0; j < nc; j++) {
      if ((i + j) % 2) continue;
      const x = b.minX - m + ((i + 0.5) / nb) * W;
      const z = b.minZ - m + ((j + 0.5) / nc) * D;
      c.far.add(glowMaterial('#fff0c8', 1.4), place(chamferBox(4, 0.2, 1.4, 0.05), [x, y0 + H - 1.6, z]));
    }
  // Target boards and sandbags behind the shorter ends.
  const tgt = new THREE.MeshStandardMaterial({ map: targetTexture(), roughness: 0.8 });
  for (const s of ring(c, 3.5, 6, 0.3)) {
    if (c.R() < 0.4) continue;
    const yaw = yawToward(s.n);
    c.far.add(c.mat('#6b5a44'), place(chamferBox(0.15, 3, 0.15, 0.02), [s.x, y0 + 1.5, s.z], yaw));
    c.far.add(tgt, place(wallQuad(2, 2), [s.x + s.n[0] * 0.1, y0 + 2.2, s.z + s.n[1] * 0.1], yaw));
    for (let k = 0; k < 5; k++) c.far.add(c.mat('#9a8a64', 0.95), place(chamferBox(1.0, 0.45, 0.6, 0.2), [s.x + s.n[1] * (k - 2) * 1.0 + s.n[0] * 1.2, y0 + 0.22, s.z - s.n[0] * (k - 2) * 1.0 + s.n[1] * 1.2], yaw + c.range(-8, 8)));
  }
}

let targetTex: THREE.CanvasTexture | null = null;
function targetTexture(): THREE.CanvasTexture {
  if (targetTex) return targetTex;
  const cnv = document.createElement('canvas');
  cnv.width = cnv.height = 256;
  const g = cnv.getContext('2d')!;
  g.fillStyle = '#efe6d2';
  g.fillRect(0, 0, 256, 256);
  for (let r = 5; r > 0; r--) {
    g.fillStyle = r % 2 ? '#d84a32' : '#efe6d2';
    g.beginPath();
    g.arc(128, 128, r * 24, 0, Math.PI * 2);
    g.fill();
  }
  targetTex = new THREE.CanvasTexture(cnv);
  targetTex.colorSpace = THREE.SRGBColorSpace;
  return targetTex;
}

// ------------------------------------------------------------------ default

export function defaultBackdrop(c: DressCtx): void {
  const mat = tri(c, 'panel', '#7d8790');
  const y0 = c.a.floorY;
  for (const s of ring(c, 14, 18, 0.6)) {
    const w = c.range(8, 16);
    const h = c.range(6, 14);
    c.far.add(mat, place(chamferBox(w, h, 8, 0.2), [s.x - s.n[0] * 5, y0 + h / 2, s.z - s.n[1] * 5], yawToward(s.n)));
  }
}

export function dressBackdrop(c: DressCtx): void {
  switch (c.a.theme.id) {
    case 'testyard':
      return testyardBackdrop(c);
    default:
      return defaultBackdrop(c);
  }
}
