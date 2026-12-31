// Large-scale floor storytelling (art review 1), all flat decals on the main floor, generated
// from the map layout so it follows any redesign:
//  - main routes (base → base and two flanks): a worn band, tyre tracks, and painted lane
//    edges along long open stretches — routes read clearer, not busier;
//  - bay markings with painted numbers along the perimeter walls;
//  - grime and wet puddles in wall corners and along wall feet, scorch near pick-ups;
//  - frost floors: snow drifted against walls and corners, exposed glossy ice patches;
//  - drain grates near wall feet.
// The big plate layout itself is in the floor shader (materials.ts `plates`).

import * as THREE from 'three';
import { type Edge, hasMainFloorAt, insidePiece } from '../analysis';
import { decalMaterial, paintDecalMaterial } from '../materials';
import { decalQuad, place } from '../shapes';
import { DECAL, decalTexture, decalUV } from '../textures';
import type { DressCtx } from './context';

const wetCache = new Map<string, THREE.MeshStandardMaterial>();

/** Glossy decal (puddles, ice): low roughness so it catches lamp and sun highlights. */
function glossDecal(color: string, opacity: number, roughness: number): THREE.MeshStandardMaterial {
  const key = `${color}|${opacity}|${roughness}`;
  let m = wetCache.get(key);
  if (!m) {
    m = new THREE.MeshStandardMaterial({ map: decalTexture(), color: new THREE.Color(color), roughness, metalness: 0.1, transparent: true, opacity, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
    wetCache.set(key, m);
  }
  return m;
}

const SOLID = ((): [number, number, number, number] => {
  const [u0, v0, u1, v1] = decalUV(DECAL.circleSolid);
  const cu = (u0 + u1) / 2;
  const cv = (v0 + v1) / 2;
  return [cu - 0.01, cv - 0.01, cu + 0.01, cv + 0.01];
})();

/** `style`: the floor kind (large-map themes pass theirs; by default industrial). */
export function dressFloorDetail(c: DressCtx, style?: 'industrial' | 'frost' | 'dry'): void {
  const a = c.a;
  const frost = style === 'frost';
  // dry packed dirt — wagon ruts yes; painted lanes, drains, puddles and bays no
  const dry = style === 'dry';
  const y = a.floorY + 0.012;
  const b = a.map.bounds;
  /** Open main floor (no solids / liquids), ignoring spawn keep-clear zones. */
  const open = (x: number, z: number, r: number): boolean => {
    if (x < b.minX + r || x > b.maxX - r || z < b.minZ + r || z > b.maxZ - r) return false;
    if (!hasMainFloorAt(a, x, z)) return false;
    for (const s of a.solids) if (s.top > a.floorY + 0.05 && insidePiece(s, x, z, r)) return false;
    for (const l of a.liquids) if (insidePiece(l.piece, x, z, r)) return false;
    return true;
  };
  const deg = (dx: number, dz: number): number => (Math.atan2(dx, dz) * 180) / Math.PI;

  // ---- main routes
  const red = a.map.bases.red;
  const blue = a.map.bases.blue;
  let ux = blue[0] - red[0];
  let uz = blue[2] - red[2];
  const L = Math.hypot(ux, uz) || 1;
  ux /= L;
  uz /= L;
  const px = -uz;
  const pz = ux;
  const across = Math.abs(px) * (b.maxX - b.minX) + Math.abs(pz) * (b.maxZ - b.minZ);
  const wear = decalMaterial('multiply', '#000000', frost ? 0.1 : 0.16);
  const tyre = decalMaterial('multiply', '#000000', frost ? 0.16 : 0.22);
  const lane = paintDecalMaterial(c.kit.trim, 0.55);
  const step = 1.6;
  for (const off of [0, -across * 0.3, across * 0.3]) {
    const ox = (red[0] + blue[0]) / 2 + px * off;
    const oz = (red[2] + blue[2]) / 2 + pz * off;
    const half = L / 2 + 6;
    let run: [number, number][] = [];
    const flushLane = (): void => {
      // painted lane edges only along long open stretches
      if (run.length * step >= 9 && off !== 0 && !dry) {
        const [x0, z0] = run[0]!;
        const [x1, z1] = run[run.length - 1]!;
        const len = Math.hypot(x1 - x0, z1 - z0);
        for (const side of [-1, 1]) {
          const lx = (x0 + x1) / 2 + px * side * 2.3;
          const lz = (z0 + z1) / 2 + pz * side * 2.3;
          c.decals.add(lane, place(decalQuad(0.14, len, SOLID), [lx, y + 0.002, lz], deg(ux, uz)));
        }
      }
      run = [];
    };
    const wob = c.range(0, 6);
    for (let t = -half; t <= half; t += step) {
      const w = Math.sin(t * 0.13 + wob) * 0.6;
      const x = ox + ux * t + px * w;
      const z = oz + uz * t + pz * w;
      if (!open(x, z, 1.4)) {
        flushLane();
        continue;
      }
      run.push([x, z]);
      // worn band (soft grime stretched along the route)
      if (c.chance(0.85)) c.decals.add(wear, place(decalQuad(2.6, step * 2.2, decalUV(DECAL.grime)), [x, y, z], deg(ux, uz) + c.range(-8, 8)));
      // two tyre tracks
      for (const side of [-1, 1]) {
        const tx = x + px * side * 0.75;
        const tz = z + pz * side * 0.75;
        c.decals.add(tyre, place(decalQuad(0.22, step * 1.05, decalUV(DECAL.dashes)), [tx, y + 0.001, tz], deg(ux, uz) + side * 1.5));
      }
    }
    flushLane();
  }

  // ---- along the perimeter walls: bays, drains, corner grime / puddles / drifts
  const paint = paintDecalMaterial('#efe6d2', 0.5);
  const grime = decalMaterial('multiply', '#000000', 0.3);
  const puddle = glossDecal('#1b2128', 0.62, 0.06);
  const drift = paintDecalMaterial('#f4f8fc', 0.92);
  const ice = glossDecal('#8fd3f5', 0.6, 0.08);
  const drain = decalMaterial('multiply', '#000000', 0.55);
  const at = (e: Edge, t: number, out: number): [number, number] => [e.a[0] + (e.b[0] - e.a[0]) * t + e.n[0] * out, e.a[1] + (e.b[1] - e.a[1]) * t + e.n[1] * out];
  for (const e of a.wallFaces) {
    const len = Math.hypot(e.b[0] - e.a[0], e.b[1] - e.a[1]);
    const ex = (e.b[0] - e.a[0]) / len;
    const ez = (e.b[1] - e.a[1]) / len;
    const yaw = deg(e.n[0], e.n[1]);
    // corners: both ends of each wall face
    for (const t of [0, 1]) {
      const [x, z] = at(e, t === 0 ? Math.min(0.5, 1.2 / len) : 1 - Math.min(0.5, 1.2 / len), 1.0);
      if (!open(x, z, 0.4)) continue;
      if (frost) c.decals.add(drift, place(decalQuad(3.6, 2.6, decalUV(DECAL.puddle)), [x, y + 0.004, z], yaw + c.range(-20, 20)));
      else {
        c.decals.add(grime, place(decalQuad(3.2, 3.2, decalUV(DECAL.grime)), [x, y, z], c.range(0, 360)));
        if (!dry && c.chance(0.7)) c.decals.add(puddle, place(decalQuad(2.2, 1.6, decalUV(DECAL.puddle)), [x + e.n[0] * 0.6, y + 0.004, z + e.n[1] * 0.6], c.range(0, 360)));
      }
    }
    // runs along the wall foot
    const n = Math.floor(len / 4);
    let bay = 1 + Math.floor(c.range(0, 9));
    for (let i = 1; i < n; i++) {
      const t = i / n;
      const [x, z] = at(e, t, 1.4);
      if (frost) {
        // snow drifted against the wall foot, in long overlapping lobes
        const [dx, dz] = at(e, t, 0.7);
        if (open(dx, dz, 0.3) && c.chance(0.85)) c.decals.add(drift, place(decalQuad(1.8 + c.range(0, 1), 4.6, decalUV(DECAL.puddle)), [dx, y + 0.004, dz], yaw + 90 + c.range(-6, 6)));
        continue;
      }
      // drain grate at every few metres of open wall foot
      if (i % 3 === 1 && open(x, z, 0.5) && !dry) {
        const [gx, gz] = at(e, t, 0.75);
        c.decals.add(drain, place(decalQuad(0.9, 0.5, decalUV(DECAL.stripes)), [gx, y + 0.003, gz], yaw));
        if (c.chance(0.5)) c.decals.add(puddle, place(decalQuad(1.4, 1.0, decalUV(DECAL.puddle)), [gx + e.n[0] * 0.4, y + 0.004, gz + e.n[1] * 0.4], c.range(0, 360)));
      }
    }
    // bay markings: open rectangles against the wall with a number
    if (!frost && !dry && len > 10) {
      const bays = Math.floor((len - 4) / 7);
      for (let i = 0; i < bays; i++) {
        const t = (2 + 3.5 + i * 7) / len;
        const [cx, cz] = at(e, t, 2.2);
        // whole bay must be open floor
        let ok = true;
        for (const [s, o] of [[-1.5, 0.6], [1.5, 0.6], [-1.5, 3.6], [1.5, 3.6], [0, 2.2]] as const) {
          const [qx, qz] = at(e, t + s / len, o);
          if (!open(qx, qz, 0.3)) ok = false;
        }
        if (!ok || !c.chance(0.75)) continue;
        for (const s of [-1, 1]) {
          const [sx, sz] = [cx + ex * s * 1.5, cz + ez * s * 1.5];
          c.decals.add(paint, place(decalQuad(0.12, 3.2, SOLID), [sx, y + 0.003, sz], yaw));
        }
        const [fx, fz] = at(e, t, 3.8);
        c.decals.add(paint, place(decalQuad(3.12, 0.12, SOLID), [fx, y + 0.003, fz], yaw));
        c.decals.add(paint, place(decalQuad(1.3, 1.3, decalUV(DECAL.numberPlate)), [cx, y + 0.003, cz], yaw + 180));
        bay++;
      }
    }
  }

  // ---- open floor patches: scorch near pick-ups (fights happen there), ice in the quarry
  for (const p of a.map.pickups) {
    if (Math.abs(p[1] - a.floorY) > 0.3) continue;
    for (let i = 0; i < 2; i++) {
      const x = p[0] + c.range(-3, 3);
      const z = p[2] + c.range(-3, 3);
      if (Math.hypot(x - p[0], z - p[2]) < 1.6 || !open(x, z, 0.8)) continue;
      if (frost) c.decals.add(decalMaterial('multiply', '#000000', 0.14), place(decalQuad(1.8, 1.8, decalUV(DECAL.scorch)), [x, y + 0.002, z], c.range(0, 360)));
      else c.decals.add(decalMaterial('multiply', '#000000', 0.42), place(decalQuad(2.4, 2.4, decalUV(DECAL.scorch)), [x, y + 0.002, z], c.range(0, 360)));
    }
  }
  if (frost) {
    const n = Math.round(22 * c.density);
    let placed = 0;
    for (let i = 0; i < n * 6 && placed < n; i++) {
      const x = c.range(b.minX + 2, b.maxX - 2);
      const z = c.range(b.minZ + 2, b.maxZ - 2);
      const s = c.range(2.2, 4.5);
      if (!open(x, z, s * 0.45)) continue;
      placed++;
      c.decals.add(ice, place(decalQuad(s * 1.4, s, decalUV(DECAL.puddle)), [x, y + 0.005, z], c.range(0, 360)));
      // a snow rim on one side of the ice
      c.decals.add(drift, place(decalQuad(s * 1.2, s * 0.5, decalUV(DECAL.puddle)), [x + c.range(-0.5, 0.5) * s, y + 0.004, z + c.range(-0.5, 0.5) * s], c.range(0, 360)));
    }
  }
}
