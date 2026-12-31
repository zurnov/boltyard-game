// Destructible props (map PropDef → mesh + debris templates), modelled per theme:
//   foundry / testyard / default — plank crates (boards with gaps, corner posts, rim boards,
//     diagonal braces, steel corner caps, nail heads, stencils) and dented steel drums;
//   drydock — hard flight cases (rubber corner bumpers, lid seam, latches, handles) and
//     pressure canisters (rubber rings, valve wheel); stacks become mini cargo containers
//     (corrugated sides, doors with locking bars, corner castings);
//   frostworks — the plank crates and drums, painted cold and capped with snow and frost.
// Each prop uses a handful of shared materials (per-plank colour comes from vertex tint), so
// entities.ts can merge it into a few draw calls. Debris templates are recognisable pieces:
// planks, posts, case panels, drum shells, hoops, container panels.

import * as THREE from 'three';
import { glowMaterial, paintMaterial, worldMaterial } from './materials';
import { chamferBox, chamferCylinder, cylinder, finish } from './shapes';
import { canvasTexture, rng } from './textures';
import { surfaceFor, THEMES } from './themes';
import { drawIcon } from './dressing/art';
import { separateFlushMeshes } from '../flushPieces';

export interface PropMesh {
  root: THREE.Group;
  /** Debris chunk templates (geometry + material) for when it breaks. */
  chunks: { geo: THREE.BufferGeometry; mat: THREE.Material }[];
}

type ThemeId = keyof typeof THEMES;
type Rand = () => number;

// ------------------------------------------------------------------ stencils

const STENCIL = { maker: 0, arrows: 1, number: 2, flame: 3, snow: 4, fragile: 5 } as const;
let stencilTex: THREE.CanvasTexture | null = null;
const stencilMats = new Map<string, THREE.MeshStandardMaterial>();

function stencilTexture(): THREE.CanvasTexture {
  if (stencilTex) return stencilTex;
  stencilTex = canvasTexture(768, 256, (g) => {
    g.clearRect(0, 0, 768, 256);
    g.fillStyle = '#fff';
    g.strokeStyle = '#fff';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    const cell = (i: number): [number, number] => [(i % 3) * 256 + 128, Math.floor(i / 3) * 128 + 64];
    // stencil-cut look: bold condensed caps with gaps
    const text = (i: number, t: string, size: number, dy = 0): void => {
      const [x, y] = cell(i);
      g.font = `900 ${size}px Impact, "Arial Black", sans-serif`;
      g.fillText(t, x, y + dy);
    };
    text(STENCIL.maker, 'BOLT & CO', 44, -16);
    g.fillRect(40, 84, 176, 6);
    g.font = '700 22px Arial, sans-serif';
    g.fillText('YARD SUPPLY', 128, 108);
    // two up arrows
    for (const ox of [-46, 46]) {
      const [x, y] = cell(STENCIL.arrows);
      g.beginPath();
      g.moveTo(x + ox, y - 48);
      g.lineTo(x + ox + 30, y - 10);
      g.lineTo(x + ox + 12, y - 10);
      g.lineTo(x + ox + 12, y + 44);
      g.lineTo(x + ox - 12, y + 44);
      g.lineTo(x + ox - 12, y - 10);
      g.lineTo(x + ox - 30, y - 10);
      g.closePath();
      g.fill();
    }
    text(STENCIL.number, 'No.27', 70);
    {
      const [x, y] = cell(STENCIL.flame);
      g.lineWidth = 8;
      g.beginPath();
      g.moveTo(x - 50, y + 46);
      g.lineTo(x, y - 52);
      g.lineTo(x + 50, y + 46);
      g.closePath();
      g.stroke();
      drawIcon(g, 'flame', x, y + 10, 46, '#fff');
    }
    {
      const [x, y] = cell(STENCIL.snow);
      drawIcon(g, 'snow', x - 70, y, 70, '#fff');
      g.font = '900 40px Impact, "Arial Black", sans-serif';
      g.fillText('KEEP', x + 40, y - 20);
      g.fillText('COLD', x + 40, y + 22);
    }
    text(STENCIL.fragile, 'HANDLE', 40, -24);
    text(STENCIL.fragile, 'WITH CARE', 34, 22);
  });
  stencilTex.anisotropy = 4;
  return stencilTex;
}

function stencilMaterial(color: string): THREE.MeshStandardMaterial {
  let m = stencilMats.get(color);
  if (!m) {
    m = new THREE.MeshStandardMaterial({ color: new THREE.Color(color), map: stencilTexture(), transparent: false, alphaTest: 0.45, roughness: 0.85, polygonOffset: true, polygonOffsetFactor: -2 });
    stencilMats.set(color, m);
  }
  return m;
}

/** A stencil quad (local +Z normal) of width w for atlas cell `cell`. */
function stencilQuad(cell: number, w: number): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(w, w / 2);
  const u0 = (cell % 3) / 3;
  const v1 = 1 - Math.floor(cell / 3) / 2;
  const uv = g.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, u0 + uv.getX(i) / 3, v1 - 0.5 + uv.getY(i) / 2);
  return finish(g, { lift: false, edgeBoost: 0 });
}

// ------------------------------------------------------------------ builder helpers

class Kit {
  readonly root = new THREE.Group();
  readonly chunks: PropMesh['chunks'] = [];
  add(g: THREE.BufferGeometry, m: THREE.Material, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, cast = true): THREE.Mesh {
    const o = new THREE.Mesh(g, m);
    o.position.set(x, y, z);
    o.rotation.set(rx, ry, rz);
    o.castShadow = cast;
    o.receiveShadow = true;
    this.root.add(o);
    return o;
  }
  chunk(geo: THREE.BufferGeometry, mat: THREE.Material): void {
    this.chunks.push({ geo, mat });
  }
}

const tint = (r: Rand, lo = 0.8, hi = 1.1): THREE.Color => {
  const k = lo + r() * (hi - lo);
  return new THREE.Color(k * (0.98 + r() * 0.06), k, k * (0.94 + r() * 0.06));
};

/** Wooden plank crate centred at (x, y, z) with yaw `ry`. */
function plankCrate(kit: Kit, r: Rand, w: number, h: number, d: number, x: number, y: number, z: number, ry: number, o: { wood: THREE.Material; metal: THREE.Material; stencil: THREE.Material | null; cells: number[]; braces?: boolean }): void {
  const g = new THREE.Group();
  g.position.set(x, y, z);
  g.rotation.y = ry;
  kit.root.add(g);
  const put = (geo: THREE.BufferGeometry, m: THREE.Material, px: number, py: number, pz: number, rx = 0, ryy = 0, rz = 0, cast = true): void => {
    const mm = new THREE.Mesh(geo, m);
    mm.position.set(px, py, pz);
    mm.rotation.set(rx, ryy, rz);
    mm.castShadow = cast;
    mm.receiveShadow = true;
    g.add(mm);
  };
  const post = Math.min(0.13, Math.min(w, d) * 0.12);
  const fb = Math.min(0.13, h * 0.12);
  const t = 0.05; // board thickness
  // dark core shows through the gaps between boards
  put(chamferBox(w - 0.08, h - 0.06, d - 0.08, 0.02, { tint: new THREE.Color(0.22, 0.16, 0.12) }), o.wood, 0, 0, 0, 0, 0, 0, false);
  const innerH = h - 2 * fb;
  const n = Math.max(2, Math.round(innerH / 0.27));
  const ph = innerH / n;
  // faces: [normal axis, half extent along normal, board length]
  const faces: { nx: number; nz: number; len: number; off: number }[] = [
    { nx: 0, nz: 1, len: w - 2 * post, off: d / 2 - t / 2 },
    { nx: 0, nz: -1, len: w - 2 * post, off: d / 2 - t / 2 },
    { nx: 1, nz: 0, len: d - 2 * post, off: w / 2 - t / 2 },
    { nx: -1, nz: 0, len: d - 2 * post, off: w / 2 - t / 2 },
  ];
  for (const f of faces) {
    const ryF = f.nx !== 0 ? Math.PI / 2 : 0;
    for (let i = 0; i < n; i++) {
      const py = -innerH / 2 + ph * (i + 0.5);
      const b = chamferBox(f.len, ph - 0.03, t, 0.012, { tint: tint(r) });
      put(b, o.wood, f.nx * f.off, py, f.nz * f.off, 0, ryF, 0);
    }
    // rim boards (top and bottom), standing proud
    for (const sy of [-1, 1]) put(chamferBox(f.len + 0.02, fb, t + 0.02, 0.015, { tint: tint(r, 0.72, 0.95) }), o.wood, f.nx * (f.off + 0.012), sy * (h / 2 - fb / 2), f.nz * (f.off + 0.012), 0, ryF, 0);
    // diagonal brace
    if (o.braces !== false && f.len > 0.5) {
      const ang = Math.atan2(innerH, f.len);
      const len = Math.hypot(f.len, innerH) - 0.06;
      put(chamferBox(len, Math.min(0.12, fb), t, 0.012, { tint: tint(r, 0.72, 0.95) }), o.wood, f.nx * (f.off + 0.022), 0, f.nz * (f.off + 0.022), 0, ryF, (f.nz + f.nx > 0 ? 1 : -1) * ang);
    }
    // nail heads along the rim boards
    const nails = Math.max(2, Math.round(f.len / 0.32));
    for (const sy of [-1, 1])
      for (let i = 0; i < nails; i++) {
        const u = -f.len / 2 + (f.len * (i + 0.5)) / nails;
        const lx = f.nx !== 0 ? 0 : u;
        const lz = f.nx !== 0 ? u * -f.nx : 0;
        const nail = cylinder(0.018, 0.018, 0.012, 6);
        put(nail, o.metal, f.nx * (f.off + 0.024) + lx, sy * (h / 2 - fb / 2), f.nz * (f.off + 0.024) + lz, Math.PI / 2, f.nx !== 0 ? Math.PI / 2 : 0, 0, false);
      }
  }
  // lid boards
  const m = Math.max(2, Math.round((d - 2 * post) / 0.3));
  const lw = (d - 2 * post) / m;
  for (let i = 0; i < m; i++) put(chamferBox(w - 2 * post, t, lw - 0.03, 0.012, { tint: tint(r) }), o.wood, 0, h / 2 - t / 2 + 0.005, -d / 2 + post + lw * (i + 0.5));
  // corner posts and steel corner caps
  for (const sx of [-1, 1])
    for (const sz of [-1, 1]) {
      put(chamferBox(post, h, post, 0.02, { tint: tint(r, 0.65, 0.85) }), o.wood, sx * (w / 2 - post / 2 + 0.01), 0, sz * (d / 2 - post / 2 + 0.01));
      for (const sy of [-1, 1]) put(chamferBox(post + 0.05, 0.1, post + 0.05, 0.02), o.metal, sx * (w / 2 - post / 2 + 0.01), sy * (h / 2 - 0.05), sz * (d / 2 - post / 2 + 0.01));
    }
  // stencils: front and right faces
  if (o.stencil && o.cells.length) {
    const sw = Math.min(w - 2 * post - 0.1, innerH * 1.4, 1.2);
    if (sw > 0.3) {
      put(stencilQuad(o.cells[0]!, sw), o.stencil, 0, 0.02, d / 2 + 0.003, 0, 0, 0, false);
      const sw2 = Math.min(d - 2 * post - 0.1, innerH * 1.4, 1.2);
      if (o.cells[1] !== undefined && sw2 > 0.3) put(stencilQuad(o.cells[1], sw2), o.stencil, w / 2 + 0.003, 0.02, 0, 0, Math.PI / 2, 0, false);
    }
  }
  // debris: whole and broken boards, a post, a cap
  const boardLen = Math.max(w, d) - 2 * post;
  kit.chunk(chamferBox(boardLen, ph - 0.03, t, 0.012, { tint: tint(r) }), o.wood);
  kit.chunk(chamferBox(boardLen * 0.6, ph - 0.03, t, 0.012, { tint: tint(r) }), o.wood);
  kit.chunk(chamferBox(boardLen * 0.45, ph - 0.03, t, 0.012, { tint: tint(r) }), o.wood);
  kit.chunk(chamferBox(boardLen * 0.8, fb, t + 0.02, 0.012, { tint: tint(r, 0.72, 0.95) }), o.wood);
  kit.chunk(chamferBox(post, h * 0.7, post, 0.02, { tint: tint(r, 0.65, 0.85) }), o.wood);
  kit.chunk(chamferBox(post + 0.05, 0.1, post + 0.05, 0.02), o.metal);
}

/** Snow cap + frost on top of a box prop. */
function snowCap(kit: Kit, r: Rand, w: number, d: number, top: number, snow: THREE.Material, x = 0, z = 0, ry = 0): void {
  const g = new THREE.Group();
  g.position.set(x, top, z);
  g.rotation.y = ry;
  const slab = new THREE.Mesh(chamferBox(w * 0.94, 0.09, d * 0.92, 0.04), snow);
  slab.position.y = 0.04;
  slab.castShadow = true;
  g.add(slab);
  for (let i = 0; i < 4; i++) {
    const lump = new THREE.Mesh(finish(new THREE.SphereGeometry(0.22 + r() * 0.18, 8, 5)), snow);
    lump.scale.set(1, 0.32, 1 + r() * 0.4);
    lump.position.set((r() - 0.5) * w * 0.6, 0.08, (r() - 0.5) * d * 0.6);
    g.add(lump);
  }
  kit.root.add(g);
}

/** Lathe drum profile with dents; returns a finished geometry. */
function drumGeometry(r: Rand, radius: number, h: number, dents: number): THREE.BufferGeometry {
  const prof: THREE.Vector2[] = [new THREE.Vector2(0, 0), new THREE.Vector2(radius * 0.96, 0), new THREE.Vector2(radius, 0.03)];
  for (let i = 1; i < 12; i++) prof.push(new THREE.Vector2(radius, (i / 12) * h));
  prof.push(new THREE.Vector2(radius, h - 0.03), new THREE.Vector2(radius * 0.96, h), new THREE.Vector2(0, h - 0.02));
  const g = new THREE.LatheGeometry(prof, 22);
  const pos = g.getAttribute('position') as THREE.BufferAttribute;
  const ds = Array.from({ length: dents }, () => ({ a: r() * Math.PI * 2, y: (0.2 + r() * 0.6) * h, s: 0.12 + r() * 0.12, k: 0.04 + r() * 0.05 }));
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const y = pos.getY(i);
    const rr = Math.hypot(x, z);
    if (rr < radius * 0.9) continue;
    const a = Math.atan2(z, x);
    let push = 0;
    for (const dd of ds) {
      let da = Math.abs(a - dd.a);
      da = Math.min(da, Math.PI * 2 - da) * radius;
      const q = (da * da + (y - dd.y) ** 2) / (dd.s * dd.s);
      push += dd.k * Math.exp(-q);
    }
    const s = (rr - push) / rr;
    pos.setXYZ(i, x * s, y, z * s);
  }
  g.computeVertexNormals();
  return finish(g);
}

function drum(kit: Kit, r: Rand, radius: number, h: number, body: THREE.Material, metal: THREE.Material, stencil: THREE.Material | null, cell: number | null): void {
  kit.add(drumGeometry(r, radius, h, 3), body, 0, 0, 0);
  // rolling hoops and rims
  for (const t of [0.33, 0.66]) kit.add(finish(new THREE.TorusGeometry(radius + 0.005, 0.028, 5, 22)), body, 0, t * h, 0, Math.PI / 2);
  for (const t of [0.02, 0.985]) kit.add(finish(new THREE.TorusGeometry(radius - 0.01, 0.03, 5, 22)), metal, 0, t * h, 0, Math.PI / 2);
  // bungs
  kit.add(chamferCylinder(0.07, 0.05, 0.01, 8), metal, radius * 0.5, h + 0.005, 0, 0, 0, 0, false);
  kit.add(chamferCylinder(0.045, 0.04, 0.01, 8), metal, -radius * 0.55, h + 0.005, radius * 0.1, 0, 0, 0, false);
  if (stencil && cell !== null) kit.add(stencilQuad(cell, radius * 0.8), stencil, 0, h * 0.5, radius + 0.012, 0, 0, 0, false);
  // debris: curved shell panels and a hoop
  for (let i = 0; i < 3; i++) kit.chunk(finish(new THREE.CylinderGeometry(radius, radius, h * (0.35 + r() * 0.2), 8, 1, true, 0, 1.4)), body);
  kit.chunk(finish(new THREE.TorusGeometry(radius, 0.03, 5, 18, Math.PI * 1.3)), metal);
  kit.chunk(chamferCylinder(radius, 0.04, 0.01, 14), metal);
}

// ------------------------------------------------------------------ theme sets

function hardCase(kit: Kit, r: Rand, w: number, h: number, d: number, x: number, y: number, z: number, ry: number, color: string, stencil: THREE.Material): void {
  const g = new THREE.Group();
  g.position.set(x, y, z);
  g.rotation.y = ry;
  kit.root.add(g);
  const shell = paintMaterial(color, 0.5);
  const rubber = paintMaterial('#24262b', 0.8);
  const steel = paintMaterial('#b9bec4', 0.35);
  const put = (geo: THREE.BufferGeometry, m: THREE.Material, px: number, py: number, pz: number, ryy = 0, cast = true): void => {
    const mm = new THREE.Mesh(geo, m);
    mm.position.set(px, py, pz);
    mm.rotation.y = ryy;
    mm.castShadow = cast;
    mm.receiveShadow = true;
    g.add(mm);
  };
  put(chamferBox(w, h, d, Math.min(0.1, h * 0.12)), shell, 0, 0, 0);
  // lid seam: a dark band standing slightly proud
  const seamY = h * 0.22;
  put(chamferBox(w + 0.03, 0.05, d + 0.03, 0.015), rubber, 0, seamY, 0, 0, false);
  // raised ribs on the lid and around the base
  for (let i = -1; i <= 1; i++) put(chamferBox(w * 0.82, 0.04, 0.09, 0.015), shell, 0, h / 2 + 0.015, i * d * 0.25, 0, false);
  put(chamferBox(w + 0.02, 0.07, d + 0.02, 0.02), shell, 0, -h / 2 + 0.06, 0, 0, false);
  // rubber corner bumpers
  const cb = Math.min(0.22, Math.min(w, h, d) * 0.28);
  for (const sx of [-1, 1])
    for (const sy of [-1, 1])
      for (const sz of [-1, 1]) put(chamferBox(cb, cb, cb, cb * 0.3), rubber, sx * (w / 2 - cb / 2 + 0.02), sy * (h / 2 - cb / 2 + 0.02), sz * (d / 2 - cb / 2 + 0.02), 0, false);
  // latches on the front and back, handles on the sides
  for (const sz of [-1, 1])
    for (const sx of [-0.28, 0.28]) {
      put(chamferBox(0.14, 0.2, 0.05, 0.015), steel, sx * w, seamY, sz * (d / 2 + 0.02), 0, false);
      put(chamferBox(0.08, 0.06, 0.06, 0.01), rubber, sx * w, seamY + 0.12, sz * (d / 2 + 0.02), 0, false);
    }
  for (const sx of [-1, 1]) {
    put(chamferBox(0.06, 0.07, Math.min(0.5, d * 0.4), 0.015), rubber, sx * (w / 2 + 0.04), h * 0.18, 0, 0, false);
    for (const sz of [-1, 1]) put(chamferBox(0.06, 0.07, 0.06, 0.01), steel, sx * (w / 2 + 0.025), h * 0.18, sz * Math.min(0.25, d * 0.2), 0, false);
  }
  const sw = Math.min(w * 0.6, h * 0.9, 1.1);
  if (sw > 0.3) put(stencilQuad(r() < 0.5 ? STENCIL.fragile : STENCIL.number, sw), stencil, 0, -h * 0.12, d / 2 + 0.004, 0, false);
  // debris: shell panels, a bumper, a latch
  kit.chunk(chamferBox(w * 0.6, h * 0.5, 0.06, 0.02), shell);
  kit.chunk(chamferBox(w * 0.45, h * 0.4, 0.06, 0.02), shell);
  kit.chunk(chamferBox(d * 0.5, h * 0.45, 0.06, 0.02), shell);
  kit.chunk(chamferBox(w * 0.7, 0.06, d * 0.5, 0.02), shell);
  kit.chunk(chamferBox(cb, cb, cb, cb * 0.3), rubber);
  kit.chunk(chamferBox(0.14, 0.2, 0.05, 0.015), steel);
}

function canister(kit: Kit, r: Rand, radius: number, h: number, color: string, explosive: boolean, stencil: THREE.Material): void {
  const body = paintMaterial(explosive ? '#d8402e' : color, 0.4);
  const rubber = paintMaterial('#24262b', 0.8);
  const steel = paintMaterial('#b9bec4', 0.3);
  const bh = h * 0.86;
  kit.add(chamferCylinder(radius, bh, radius * 0.35, 22), body, 0, bh / 2, 0);
  // dished shoulder + neck + valve wheel
  kit.add(cylinder(radius * 0.35, radius * 0.42, h * 0.06, 14), steel, 0, bh + h * 0.03, 0);
  kit.add(cylinder(0.05, 0.05, h * 0.08, 8), steel, 0, bh + h * 0.09, 0);
  kit.add(finish(new THREE.TorusGeometry(radius * 0.3, 0.025, 5, 16)), paintMaterial(explosive ? '#f2c03c' : '#d64534', 0.5), 0, bh + h * 0.13, 0, Math.PI / 2);
  // rubber rings and a label band
  for (const t of [0.18, 0.78]) kit.add(finish(new THREE.TorusGeometry(radius + 0.01, 0.045, 6, 22)), rubber, 0, t * bh, 0, Math.PI / 2);
  kit.add(cylinder(radius + 0.006, radius + 0.006, bh * 0.22, 22, true), paintMaterial(explosive ? '#f2c03c' : '#e8ecf2', 0.5), 0, bh * 0.48, 0);
  kit.add(stencilQuad(explosive ? STENCIL.flame : STENCIL.number, radius * 0.8), stencil, 0, bh * 0.48, radius + 0.012, 0, 0, 0, false);
  if (explosive) {
    const lamp = kit.add(new THREE.SphereGeometry(0.06, 8, 6), glowMaterial('#ff6a3a', 4), radius * 0.55, bh + 0.02, 0, 0, 0, 0, false);
    lamp.name = 'blink';
  }
  for (let i = 0; i < 3; i++) kit.chunk(finish(new THREE.CylinderGeometry(radius, radius, bh * (0.3 + r() * 0.2), 8, 1, true, 0, 1.5)), body);
  kit.chunk(finish(new THREE.TorusGeometry(radius, 0.045, 6, 16, Math.PI * 1.2)), rubber);
  kit.chunk(finish(new THREE.TorusGeometry(radius * 0.3, 0.025, 5, 12)), steel);
}

function container(kit: Kit, r: Rand, w: number, h: number, d: number, stencil: THREE.Material): void {
  const colors = ['#b8432f', '#2f6fa8', '#3f8a52', '#e08a2a', '#7a8590'];
  const body = paintMaterial(colors[Math.floor(r() * colors.length)]!, 0.6);
  const dark = paintMaterial('#2b2e33', 0.6);
  const long = w >= d;
  const L = long ? w : d;
  const S = long ? d : w;
  const g = new THREE.Group();
  g.rotation.y = long ? 0 : Math.PI / 2;
  kit.root.add(g);
  const put = (geo: THREE.BufferGeometry, m: THREE.Material, px: number, py: number, pz: number, ry = 0, cast = true): void => {
    const mm = new THREE.Mesh(geo, m);
    mm.position.set(px, py, pz);
    mm.rotation.y = ry;
    mm.castShadow = cast;
    mm.receiveShadow = true;
    g.add(mm);
  };
  put(chamferBox(L - 0.1, h - 0.1, S - 0.1, 0.02), body, 0, h / 2, 0);
  // corrugation: vertical ribs on the long sides, horizontal on the roof
  const ribs = Math.max(4, Math.round((L - 0.4) / 0.2));
  for (let i = 0; i < ribs; i++) {
    const x = -L / 2 + 0.2 + ((L - 0.4) * (i + 0.5)) / ribs;
    for (const sz of [-1, 1]) put(chamferBox(0.08, h - 0.32, 0.05, 0.015), body, x, h / 2, sz * (S / 2 - 0.04), 0, false);
    put(chamferBox(0.08, 0.04, S - 0.3, 0.015), body, x, h - 0.04, 0, 0, false);
  }
  // frame rails and corner castings
  for (const sy of [0.08, h - 0.08])
    for (const sz of [-1, 1]) put(chamferBox(L, 0.14, 0.1, 0.02), dark, 0, sy, sz * (S / 2 - 0.05), 0, false);
  for (const sx of [-1, 1])
    for (const sz of [-1, 1]) {
      put(chamferBox(0.12, h, 0.12, 0.02), dark, sx * (L / 2 - 0.06), h / 2, sz * (S / 2 - 0.06), 0, false);
      for (const sy of [0.09, h - 0.09]) put(chamferBox(0.18, 0.18, 0.18, 0.02), dark, sx * (L / 2 - 0.06), sy, sz * (S / 2 - 0.06), 0, false);
    }
  // doors on the +X end: two leaves, four locking bars, handles
  const ex = L / 2 - 0.02;
  for (const sz of [-1, 1]) put(chamferBox(0.04, h - 0.3, S / 2 - 0.12, 0.01), body, ex, h / 2, sz * (S / 4), 0, false);
  for (const zz of [-0.36, -0.14, 0.14, 0.36]) {
    put(cylinder(0.025, 0.025, h - 0.24, 6), paintMaterial('#c9ccd0', 0.35), ex + 0.04, h / 2, zz * S, 0, false);
    put(chamferBox(0.05, 0.05, 0.12, 0.01), paintMaterial('#c9ccd0', 0.35), ex + 0.07, h * 0.45, zz * S + 0.04, 0, false);
  }
  const sw = Math.min(L * 0.4, h * 0.8, 1.4);
  put(stencilQuad(STENCIL.maker, sw), stencil, 0, h * 0.6, S / 2 + 0.002, 0, false);
  kit.chunk(chamferBox(L * 0.4, h * 0.5, 0.06, 0.02), body);
  kit.chunk(chamferBox(L * 0.3, h * 0.4, 0.06, 0.02), body);
  kit.chunk(chamferBox(0.04, h * 0.6, S * 0.4, 0.01), body);
  kit.chunk(chamferBox(L * 0.5, 0.14, 0.1, 0.02), dark);
  kit.chunk(chamferBox(0.18, 0.18, 0.18, 0.02), dark);
}

function pallet(kit: Kit, r: Rand, w: number, d: number, wood: THREE.Material): number {
  const ph = 0.15;
  for (let i = 0; i < 5; i++) kit.add(chamferBox(w, 0.03, d / 5 - 0.03, 0.008, { tint: tint(r) }), wood, 0, ph - 0.015, -d / 2 + (d / 5) * (i + 0.5));
  for (const sx of [-1, 0, 1]) kit.add(chamferBox(0.12, ph - 0.03, d, 0.01, { tint: tint(r, 0.6, 0.8) }), wood, sx * (w / 2 - 0.06), (ph - 0.03) / 2, 0);
  return ph;
}

/** A criss-cross stack of creosoted railway sleepers with two steel bands (local base at y 0). */
function sleeperProp(kit: Kit, r: Rand, w: number, h: number, d: number, wood: THREE.Material, metal: THREE.Material): void {
  const dark = paintMaterial('#4a3a2c', 0.85);
  const sh = 0.2;
  const layers = Math.max(2, Math.round(h / sh));
  const lh = h / layers;
  for (let l = 0; l < layers; l++) {
    const across = l % 2 === 1;
    const len = across ? d : w;
    const span = across ? w : d;
    const n = Math.max(2, Math.round(span / 0.3));
    for (let i = 0; i < n; i++) {
      const o = -span / 2 + (i + 0.5) * (span / n);
      const g = chamferBox(across ? span / n - 0.03 : len, lh - 0.015, across ? len : span / n - 0.03, 0.015, { tint: tint(r, 0.65, 1.0) });
      kit.add(g, l % 3 === 0 ? dark : wood, across ? o : (r() - 0.5) * 0.08, lh * (l + 0.5), across ? (r() - 0.5) * 0.08 : o);
    }
  }
  for (const s of [-0.3, 0.3]) kit.add(chamferBox(0.06, h + 0.02, d + 0.04, 0.01), metal, s * w, h / 2, 0, 0, 0, 0, false);
  kit.chunk(chamferBox(w * 0.9, 0.2, 0.24, 0.02), wood);
  kit.chunk(chamferBox(0.24, 0.2, d * 0.9, 0.02), dark);
  kit.chunk(chamferBox(w * 0.5, 0.2, 0.24, 0.02), wood);
}

// ------------------------------------------------------------------ entry point

/**
 * How far (m) a prop piece flush with a different-looking piece is drawn proud of it
 * (render/flushPieces.ts): props are seen from across the map, where the depth step is millimetres.
 */
const PROP_FLUSH_STEP = 0.004;

export function buildProp(kind: string, size: [number, number, number], explosive: boolean, theme: ThemeId, seed = 1): PropMesh {
  const prop = buildPropPieces(kind, size, explosive, theme, seed);
  separateFlushMeshes(prop.root, PROP_FLUSH_STEP);
  return prop;
}

function buildPropPieces(kind: string, size: [number, number, number], explosive: boolean, theme: ThemeId, seed: number): PropMesh {
  const [w, h, d] = size;
  const k = kind.toLowerCase();
  const T = THEMES[theme] ?? THEMES.default;
  const r = rng(seed * 7919 + 13);
  const kit = new Kit();
  const frost = theme === 'frostworks';
  const dock = theme === 'drydock';
  const gulch = theme === 'gulch';
  // gulch crates are sun-bleached grey-brown so they never share the canyon's orange
  const woodColor = frost ? '#8b9aa8' : theme === 'testyard' ? '#b98a4a' : gulch ? '#a98e6c' : '#c4893d';
  const wood = worldMaterial(surfaceFor('crate', T), woodColor);
  const metal = paintMaterial(frost ? '#59626c' : '#3b3634', 0.45);
  const darkStencil = frost ? stencilMaterial('#e9eef3') : stencilMaterial('#2a211b');
  const lightStencil = stencilMaterial('#f1ede4');
  const snow = frost ? worldMaterial(surfaceFor('snow', T), '#f2f7fc') : null;
  const crateCells = (): number[] => {
    const pool: number[] = frost ? [STENCIL.snow, STENCIL.maker, STENCIL.arrows] : [STENCIL.maker, STENCIL.arrows, STENCIL.number, STENCIL.fragile];
    const a = pool[Math.floor(r() * pool.length)]!;
    let b = pool[Math.floor(r() * pool.length)]!;
    if (b === a) b = pool[(pool.indexOf(a) + 1) % pool.length]!;
    return [a, b];
  };

  if (k.includes('barrel') || k.includes('drum') || k.includes('canister')) {
    const radius = Math.min(w, d) / 2;
    if (dock) {
      const cols = ['#e8ecf2', '#2fa2b8', '#f08a24', '#7a8590'];
      canister(kit, r, radius, h, cols[Math.floor(r() * cols.length)]!, explosive, lightStencil);
    } else {
      const cols = frost ? ['#3a6fae', '#2f8a9a', '#5b6878'] : gulch ? ['#3f8f88', '#5d7f96', '#c9a24a', '#6f7a56'] : ['#7d3b2a', '#4f6e3c', '#355f86', '#8a6a2a'];
      const body = worldMaterial(surfaceFor('metal', T), explosive ? '#c8331f' : cols[Math.floor(r() * cols.length)]!);
      drum(kit, r, radius, h, body, metal, explosive ? lightStencil : r() < 0.6 ? lightStencil : null, explosive ? STENCIL.flame : STENCIL.number);
      if (explosive) {
        kit.add(cylinder(radius + 0.012, radius + 0.012, h * 0.16, 22, true), paintMaterial('#f2c03c', 0.5), 0, h * 0.8, 0);
        const lamp = kit.add(new THREE.SphereGeometry(0.06, 8, 6), glowMaterial('#ff6a3a', 4), -radius * 0.4, h + 0.04, 0, 0, 0, 0, false);
        lamp.name = 'blink';
      }
      if (snow) {
        kit.add(chamferCylinder(radius * 0.92, 0.07, 0.03, 18), snow, 0, h + 0.035, 0);
        kit.add(finish(new THREE.SphereGeometry(radius * 0.5, 8, 5)), snow, radius * 0.15, h + 0.05, 0).scale.set(1, 0.3, 1);
      }
    }
    return { root: kit.root, chunks: kit.chunks };
  }

  if (k.includes('sleeper')) {
    sleeperProp(kit, r, w, h, d, wood, metal);
    return { root: kit.root, chunks: kit.chunks };
  }

  if (k.includes('stack')) {
    if (dock) {
      container(kit, r, w, h, d, lightStencil);
      return { root: kit.root, chunks: kit.chunks };
    }
    const ph = pallet(kit, r, w, d, wood);
    const lh = (h - ph) * 0.56;
    plankCrate(kit, r, w * 0.97, lh, d * 0.48, 0, ph + lh / 2, d * 0.25, 0, { wood, metal, stencil: darkStencil, cells: crateCells() });
    plankCrate(kit, r, w * 0.97, lh, d * 0.48, 0, ph + lh / 2, -d * 0.25, Math.PI, { wood, metal, stencil: darkStencil, cells: crateCells() });
    const th = h - ph - lh;
    const tw = Math.min(w, d) * 0.66;
    const yaw = (r() - 0.5) * 0.5;
    plankCrate(kit, r, tw, th, tw, (r() - 0.5) * 0.2, ph + lh + th / 2, 0, yaw, { wood, metal, stencil: darkStencil, cells: crateCells(), braces: false });
    // a ratchet strap over the lower pair
    kit.add(chamferBox(0.06, 0.02, d + 0.02, 0.008), paintMaterial('#d8a02a', 0.6), w * 0.2, ph + lh + 0.01, 0, 0, 0, 0, false);
    if (snow) snowCap(kit, r, tw, tw, h, snow, 0, 0, yaw);
    return { root: kit.root, chunks: kit.chunks };
  }

  // crate (and any unknown kind)
  if (dock) {
    const cols = ['#d9dde3', '#f08a24', '#3f8fa8', '#5b636e', '#e2c23a'];
    hardCase(kit, r, w, h, d, 0, h / 2, 0, 0, cols[Math.floor(r() * cols.length)]!, cols.length && r() < 0.5 ? lightStencil : darkStencil);
    return { root: kit.root, chunks: kit.chunks };
  }
  plankCrate(kit, r, w, h, d, 0, h / 2, 0, 0, { wood, metal, stencil: darkStencil, cells: crateCells() });
  if (snow) {
    snowCap(kit, r, w, d, h, snow);
    // frost creeping up the bottom boards
    kit.add(chamferBox(w + 0.04, 0.12, d + 0.04, 0.04), snow, 0, 0.06, 0, 0, 0, 0, false);
  }
  return { root: kit.root, chunks: kit.chunks };
}
