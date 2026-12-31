// Theme-independent arena dressing generated from the map's features:
//  - structure trims: wall caps and skirting, pilasters, crate straps, cylinder bands,
//    platform edge hazard bands and ribs, ramp stringers / treads / chevrons;
//  - perimeter wall furniture: lamps, pipe runs, vents with spinning fans, signs, banners;
//  - floor: ground beyond the walls, border lines, platform-foot stripes, stains, base emblems.
// Nothing here collides; anything placed inside the arena hugs a wall (within the robots'
// capsule radius) or lies flat on the floor, so it never blocks or fakes cover.

import { hasOutline } from '../../../../shared/maps/solids';
import type { MapPrimitive } from '../../../../shared/maps/types';
import { isThinOccluder } from '../../../camera';
import * as THREE from 'three';
import { TEAM_COLORS } from '../../robotModel';
import { edgesOf, isOpenFloor, toWorld, type Edge, type Piece } from '../analysis';
import { decalMaterial, farMaterial, glowMaterial, glowSpriteMaterial, paintDecalMaterial, WORLD_TIME as WORLD_TIME_REF, worldMaterial } from '../materials';
import { chamferBox, cylinder, decalQuad, finish, pipe, place, wallQuad, wrapPiece } from '../shapes';
import { DECAL, decalUV } from '../textures';
import { surfaceFor } from '../themes';
import { bannerTexture, signTexture, type SignSpec } from './art';
import { yawToward, type DressCtx } from './context';
import { dressFloorDetail } from './floor';

const SOLID_UV = ((): [number, number, number, number] => {
  const [u0, v0, u1, v1] = decalUV(DECAL.circleSolid);
  const cu = (u0 + u1) / 2;
  const cv = (v0 + v1) / 2;
  return [cu - 0.01, cv - 0.01, cu + 0.01, cv + 0.01];
})();

/** Point along a wall face edge at parameter t, offset `out` metres into the arena. */
function along(e: Edge, t: number, out: number): [number, number] {
  return [e.a[0] + (e.b[0] - e.a[0]) * t + e.n[0] * out, e.a[1] + (e.b[1] - e.a[1]) * t + e.n[1] * out];
}

function edgeLen(e: Edge): number {
  return Math.hypot(e.b[0] - e.a[0], e.b[1] - e.a[1]);
}

// ------------------------------------------------------------------ structure trims

export function dressStructure(c: DressCtx): void {
  const a = c.a;
  const k = c.kit;
  const capMat = worldMaterial(surfaceFor('metal', a.theme), k.wallCap);
  const darkMat = worldMaterial(surfaceFor('metal', a.theme), k.dark);
  const stripeMat = worldMaterial(surfaceFor('trim', a.theme), k.trim);
  const strapMat = c.mat(k.dark, 0.5);
  const boltMat = c.mat('#c9c2b4', 0.4);

  // Wall caps + skirting on every wall.
  for (const w of [...a.perimeterWalls, ...a.innerWalls]) {
    const h = w.top - w.bottom;
    // (wrapped round the piece's own footprint: a prism wall's outline, not its box)
    c.near.add(capMat, place(wrapPiece(w.prim, 0.2, 0.2, 0.05), [w.cx, w.top + 0.1, w.cz], (w.yaw * 180) / Math.PI));
    if (h > 1.2) c.near.add(darkMat, place(wrapPiece(w.prim, 0.12, 0.35, 0.04), [w.cx, w.bottom + 0.175 + a.floorY - Math.min(a.floorY, w.bottom), w.cz], (w.yaw * 180) / Math.PI));
  }
  // Pilasters along perimeter wall faces (rhythm; shallow so robots never touch them).
  for (const e of a.wallFaces) {
    const len = edgeLen(e);
    const h = e.piece.top - e.piece.bottom;
    const n = Math.floor(len / 7);
    for (let i = 1; i < n; i++) {
      const [x, z] = along(e, i / n, 0.14);
      c.near.add(capMat, place(chamferBox(0.7, h, 0.28, 0.06), [x, e.piece.bottom + h / 2, z], yawToward(e.n)));
      c.near.add(darkMat, place(chamferBox(0.9, 0.5, 0.34, 0.06), [x, e.piece.bottom + 0.25, z], yawToward(e.n)));
    }
  }
  // Blocks: crates get straps and corner guards; machines get rivet bands.
  for (const b of a.blocks) {
    // (straps, guards and bands are made for a box: a prism or convex block keeps its plain surface)
    if (hasOutline(b.prim)) continue;
    if (b.prim.navIgnore) {
      // roofs / beams: under-side ribs
      const n = Math.floor((b.hx * 2) / 2.5);
      for (let i = 1; i < n; i++) {
        const lx = -b.hx + (i / n) * b.hx * 2;
        const [x, z] = toWorld(b, lx, 0);
        c.near.add(darkMat, place(chamferBox(0.25, 0.35, b.hz * 2, 0.04), [x, b.bottom - 0.17, z], (b.yaw * 180) / Math.PI));
      }
      continue;
    }
    // thin pillars / posts fade as their own mesh when the camera looks through them
    // (camera.ts isThinOccluder): no trims on them, a solid band would float in mid-air
    if (isThinOccluder(b.prim)) continue;
    const tag = b.prim.material.toLowerCase();
    const h = b.top - b.bottom;
    const yaw = (b.yaw * 180) / Math.PI;
    if (/crate|wood|box/.test(tag)) {
      const s = 0.1;
      for (const sx of [-1, 1])
        for (const sz of [-1, 1]) {
          const [x, z] = toWorld(b, sx * (b.hx - s / 2 + 0.02), sz * (b.hz - s / 2 + 0.02));
          c.near.add(strapMat, place(chamferBox(s + 0.04, h + 0.02, s + 0.04, 0.02), [x, b.bottom + h / 2, z], yaw));
        }
      // horizontal straps
      for (const y of [b.bottom + h * 0.2, b.top - h * 0.2]) c.near.add(strapMat, place(chamferBox(b.hx * 2 + 0.04, 0.1, b.hz * 2 + 0.04, 0.02), [b.cx, y, b.cz], yaw));
    } else if (h > 1) {
      for (const y of [b.bottom + 0.3, b.top - 0.3]) c.near.add(darkMat, place(chamferBox(b.hx * 2 + 0.08, 0.22, b.hz * 2 + 0.08, 0.04), [b.cx, y, b.cz], yaw));
      // rivets along the bands
      const per = Math.max(2, Math.round((b.hx * 2) / 0.6));
      for (const sz of [-1, 1])
        for (let i = 0; i <= per; i++) {
          const [x, z] = toWorld(b, -b.hx + (i / per) * b.hx * 2, sz * (b.hz + 0.05));
          c.near.add(boltMat, place(cylinder(0.05, 0.05, 0.04, 6), [x, b.top - 0.3, z], yaw, new THREE.Euler(Math.PI / 2, 0, 0)));
        }
    }
  }
  // Cylinders: rim bands.
  for (const cy of a.cylinders) {
    if (isThinOccluder(cy.prim)) continue;
    const r = cy.hx;
    for (const y of [cy.bottom + 0.15, cy.top - 0.15]) c.near.add(darkMat, place(cylinder(r + 0.07, r + 0.07, 0.22, 24), [cy.cx, y, cy.cz]));
  }
  // Platforms: hazard band along open top edges, ribs on the faces.
  for (const e of a.platformEdges) {
    const len = edgeLen(e);
    const [mx, mz] = along(e, 0.5, 0.025);
    c.near.add(stripeMat, place(chamferBox(len, 0.28, 0.08, 0.02), [mx, e.y - 0.14, mz], yawToward(e.n)));
  }
  for (const pl of a.platforms) {
    for (const e of edgesOf(pl, pl.bottom)) {
      const len = edgeLen(e);
      const n = Math.floor(len / 2.2);
      const h = pl.top - Math.max(pl.bottom, a.floorY) - 0.3;
      if (h < 0.5) continue;
      for (let i = 1; i < n; i++) {
        const [x, z] = along(e, i / n, 0.06);
        c.near.add(darkMat, place(chamferBox(0.22, h, 0.14, 0.03), [x, Math.max(pl.bottom, a.floorY) + h / 2, z], yawToward(e.n)));
      }
    }
    // painted edge line inset on the walkable top
    for (const e of edgesOf(pl, pl.top + 0.01)) {
      const len = edgeLen(e);
      const [x, z] = along(e, 0.5, -0.35);
      c.decals.add(paintDecalMaterial(k.trim, 0.85), place(decalQuad(len - 0.7, 0.12, SOLID_UV), [x, e.y, z], yawToward(e.n)));
    }
  }
  dressRamps(c, stripeMat, strapMat);
}

/** Ramps: side stringers, treads and chevrons pointing uphill. */
/** `skip`: ramps another dresser draws itself (a large theme that claims them, e.g. a roof slope). */
export function dressRamps(c: DressCtx, stripeMat: THREE.Material, strapMat: THREE.Material, skip?: (p: MapPrimitive) => boolean): void {
  const a = c.a;
  const k = c.kit;
  for (const r of a.ramps) {
    if (skip?.(r.prim)) continue;
    const [w, h, l] = r.prim.size;
    const ang = Math.atan2(h, l);
    const slopeLen = Math.hypot(h, l);
    const yaw = (r.yaw * 180) / Math.PI;
    for (const sx of [-1, 1]) {
      // (its inner face 3 cm inside the ramp's edge: a wall along the ramp has its face there)
      const [x, z] = toWorld(r, sx * (w / 2 + 0.04), 0);
      c.near.add(stripeMat, place(chamferBox(0.14, 0.22, slopeLen + 0.1, 0.03), [x, r.bottom + h / 2 + 0.02, z], yaw, new THREE.Euler(-ang, 0, 0)));
    }
    const treads = Math.floor(slopeLen / 0.9);
    for (let i = 1; i < treads; i++) {
      const lz = -l / 2 + (i / treads) * l;
      const y = r.bottom + ((lz + l / 2) / l) * h;
      const [x, z] = toWorld(r, 0, lz);
      c.near.add(strapMat, place(chamferBox(w * 0.86, 0.05, 0.14, 0.015), [x, y + 0.025, z], yaw, new THREE.Euler(-ang, 0, 0)));
    }
    const [cx, cz] = toWorld(r, 0, 0);
    const chev = decalQuad(Math.min(w * 0.6, 2.2), Math.min(w * 0.6, 2.2), decalUV(DECAL.chevron));
    c.decals.add(paintDecalMaterial(k.trim, 0.8), place(chev, [cx, r.bottom + h / 2 + 0.03, cz], yaw + 180, new THREE.Euler(ang, 0, 0)));
  }
}

// ------------------------------------------------------------------ wall furniture

function signsFor(c: DressCtx): SignSpec[] {
  const k = c.kit;
  switch (c.a.theme.id) {
    case 'testyard':
      return [
        { text: 'RANGE 1', sub: 'LIVE FIRE', bg: '#4d5236', fg: '#ffe9a8', icon: 'target' },
        { text: 'TARGETS', bg: '#ffd23a', fg: '#2a2620', stripe: true, icon: 'target' },
        { text: 'PIT LANE', bg: '#35332c', fg: '#ffd23a', icon: 'arrow' },
        { text: 'TEST BAY', sub: 'KEEP LEFT', bg: '#8c2f22', fg: '#fff0d8', icon: 'gear' },
      ];
    default:
      return [
        { text: 'SECTOR 9', bg: '#2d3a45', fg: k.trim, icon: 'gear' },
        { text: 'CAUTION', bg: k.trim, fg: '#2a2620', stripe: true, icon: 'bolt' },
      ];
  }
}

/** Wall furniture on the perimeter's inner faces: lamps, pipe runs, vents with fans, signs (`signs`: a large-map theme's own; by default the theme's). */
export function dressWalls(c: DressCtx, signs: SignSpec[] = signsFor(c)): void {
  const a = c.a;
  const k = c.kit;
  const bracketMat = c.mat(k.dark, 0.5);
  const pipeMat = c.mat(k.pipe, 0.45);
  const pipe2Mat = c.mat(k.pipe2, 0.45);
  const signMats = signs.map((s) => new THREE.MeshStandardMaterial({ map: signTexture(s), roughness: 0.6 }));
  let signIdx = 0;
  let ventCount = 0;

  for (const e of a.wallFaces) {
    const len = edgeLen(e);
    const h = e.piece.top - e.piece.bottom;
    const base = Math.max(e.piece.bottom, a.floorY);
    const yaw = yawToward(e.n);
    wallLamps(c, e, base, h, a.floorY);
    // Pipe runs (one or two) with brackets; they climb over the wall at both ends.
    const runs = h > 3 ? (c.chance(0.9) ? 2 : 1) : 0;
    for (let r = 0; r < runs; r++) {
      const py = base + 1.6 + r * 0.9 + c.range(-0.15, 0.15);
      const out = 0.2 + r * 0.12;
      const rad = r === 0 ? 0.16 : 0.1;
      const mat = r === 0 ? pipeMat : pipe2Mat;
      const t0 = c.range(0.04, 0.2);
      const t1 = c.range(0.8, 0.96);
      const [ax, az] = along(e, t0, out);
      const [bx, bz] = along(e, t1, out);
      c.near.add(mat, pipe([ax, py, az], [bx, py, bz], rad, 10));
      for (const [px, pz] of [[ax, az], [bx, bz]] as const) {
        c.near.add(mat, pipe([px, py, pz], [px, e.piece.top + 0.4, pz], rad, 10));
        c.near.add(mat, place(new THREE.SphereGeometry(rad * 1.25, 10, 8), [px, py, pz]));
        c.near.add(mat, place(new THREE.SphereGeometry(rad * 1.25, 10, 8), [px, e.piece.top + 0.4, pz]));
        c.near.add(mat, pipe([px, e.piece.top + 0.4, pz], [px - e.n[0] * 1.6, e.piece.top + 0.4, pz - e.n[1] * 1.6], rad, 10));
      }
      const brackets = Math.floor((t1 - t0) * len / 2.4);
      for (let i = 0; i <= brackets; i++) {
        const [x, z] = along(e, t0 + (i / Math.max(1, brackets)) * (t1 - t0), out / 2);
        c.near.add(bracketMat, place(chamferBox(0.12, rad * 2 + 0.12, out + 0.1, 0.02), [x, py, z], yaw));
      }
      // valve wheel on the main run
      if (r === 0) {
        const [vx, vz] = along(e, (t0 + t1) / 2 + 0.03, out + rad + 0.08);
        const wheel = new THREE.TorusGeometry(0.22, 0.035, 6, 14);
        c.near.add(c.mat(k.accent, 0.5), place(finish(wheel, { lift: false }), [vx, py, vz], yaw));
      }
    }
    // Vents with spinning fans.
    if (h > 2.2 && ventCount < 6 * c.density + 1 && c.chance(0.7)) {
      ventCount++;
      const t = c.range(0.25, 0.75);
      const vy = base + Math.min(h - 1.0, 2.6);
      const [x, z] = along(e, t, 0.12);
      c.near.add(bracketMat, place(chamferBox(1.5, 1.5, 0.24, 0.06), [x, vy, z], yaw));
      c.near.add(c.mat('#141414', 0.9), place(cylinder(0.6, 0.6, 0.05, 20), [x + e.n[0] * 0.11, vy, z + e.n[1] * 0.11], yaw, new THREE.Euler(Math.PI / 2, 0, 0)));
      const fan = new THREE.Group();
      const bladeMat = c.mat(k.metal, 0.5);
      for (let i = 0; i < 5; i++) {
        const blade = new THREE.Mesh(chamferBox(0.12, 0.52, 0.03, 0.01), bladeMat);
        blade.position.set(Math.sin((i / 5) * Math.PI * 2) * 0.27, Math.cos((i / 5) * Math.PI * 2) * 0.27, 0);
        blade.rotation.z = -(i / 5) * Math.PI * 2;
        blade.rotation.y = 0.5;
        fan.add(blade);
      }
      fan.add(new THREE.Mesh(chamferCyl(0.1, 0.08), bracketMat));
      const holder = new THREE.Group();
      holder.position.set(x + e.n[0] * 0.15, vy, z + e.n[1] * 0.15);
      holder.rotation.y = (yaw * Math.PI) / 180;
      holder.add(fan);
      const speed = c.range(2, 5);
      // turned in the shader with every other fan on the map (one mesh: animated.ts spinMaterial)
      holder.updateMatrixWorld(true);
      const hub = new THREE.Vector3().setFromMatrixPosition(fan.matrixWorld);
      const axis = new THREE.Vector3(0, 0, 1).transformDirection(fan.matrixWorld);
      fan.traverse((o) => {
        if (o instanceof THREE.Mesh) c.spinners.push({ mat: o.material as THREE.Material, geo: (o.geometry as THREE.BufferGeometry).clone().applyMatrix4(o.matrixWorld), center: hub, axis, speed });
      });
      // grille bars
      for (let i = -2; i <= 2; i++) {
        const [gx, gz] = along(e, t, 0.26);
        const off = i * 0.24;
        const dx = (e.b[0] - e.a[0]) / len;
        const dz = (e.b[1] - e.a[1]) / len;
        c.near.add(bracketMat, place(chamferBox(0.04, 1.3, 0.04, 0.01), [gx + dx * off, vy, gz + dz * off], yaw));
      }
    }
    // A sign per long wall face.
    if (len > 8 && h > 2.5 && signMats.length) {
      const t = c.range(0.3, 0.7);
      const sy = base + Math.min(h - 1.1, 3.2);
      const [x, z] = along(e, t, 0.06);
      const sm = signMats[signIdx++ % signMats.length]!;
      c.near.add(bracketMat, place(chamferBox(2.7, 1.4, 0.1, 0.03), [x, sy, z], yaw));
      const [qx, qz] = along(e, t, 0.12);
      c.near.add(sm, place(wallQuad(2.5, 1.25), [qx, sy, qz], yaw));
    }
  }
}

/**
 * Wall lamps every ~11 m along a wall face (segment a → b, normal n into the arena), near the
 * top: a bracket, a bulb, a halo and a pool of light on the floor at `floorY`. `base`: the foot
 * of the face, `h`: its height above the foot.
 */
export function wallLamps(c: DressCtx, e: Pick<Edge, 'a' | 'b' | 'n'>, base: number, h: number, floorY: number): void {
  const k = c.kit;
  const bracketMat = c.mat(k.dark, 0.5);
  const bulbMat = glowMaterial(k.lamp, 4);
  const len = Math.hypot(e.b[0] - e.a[0], e.b[1] - e.a[1]);
  const yaw = yawToward(e.n);
  const at = (t: number, out: number): [number, number] => [e.a[0] + (e.b[0] - e.a[0]) * t + e.n[0] * out, e.a[1] + (e.b[1] - e.a[1]) * t + e.n[1] * out];
  // Lamps every ~11 m, near the top.
  const lamps = Math.max(1, Math.round(len / 11));
  for (let i = 0; i < lamps; i++) {
    const t = (i + 0.5) / lamps;
    const ly = base + Math.min(h - 0.6, 4.2);
    const [x, z] = at(t, 0);
    const [x2, z2] = at(t, 0.55);
    c.near.add(bracketMat, place(chamferBox(0.16, 0.16, 0.6, 0.03), [(x + x2) / 2, ly + 0.25, (z + z2) / 2], yaw));
    c.near.add(bracketMat, place(cylinder(0.12, 0.28, 0.22, 10, true), [x2, ly + 0.12, z2], yaw));
    c.near.add(bulbMat, place(new THREE.SphereGeometry(0.12, 8, 6), [x2, ly, z2]));
    const halo = new THREE.Sprite(glowSpriteMaterial(k.lamp, 0.55));
    halo.position.set(x2, ly - 0.05, z2);
    halo.scale.setScalar(1.6);
    c.add(halo);
    // pool of light on the floor below
    const [fx, fz] = at(t, 1.6);
    c.decals.add(decalMaterial('glow', k.lamp, 0.22), place(decalQuad(4.2, 4.2, decalUV(DECAL.softShadow)), [fx, floorY + 0.02, fz]));
    c.lights.request({ color: k.lamp, intensity: 5, distance: 9, pos: [x2 + e.n[0] * 0.4, ly - 0.3, z2 + e.n[1] * 0.4], priority: 1 });
  }
}

function chamferCyl(r: number, h: number): THREE.BufferGeometry {
  const g = cylinder(r, r, h, 12);
  g.rotateX(Math.PI / 2);
  return g;
}

// ------------------------------------------------------------------ bases

export function dressBases(c: DressCtx): void {
  const a = c.a;
  const m = a.map;
  for (const team of ['red', 'blue'] as const) {
    const col = TEAM_COLORS[team];
    const b = m.bases[team];
    const y = a.floorY + 0.025;
    // Emblem on the floor: glowing ring + painted hatch + star.
    c.decals.add(decalMaterial('glow', col, 0.55, 1.4), place(decalQuad(9, 9, decalUV(DECAL.ring)), [b[0], y + 0.004, b[2]]));
    c.decals.add(paintDecalMaterial(col, 0.5), place(decalQuad(5, 5, decalUV(DECAL.star)), [b[0], y + 0.002, b[2]]));
    // Team banners on the nearest perimeter wall face.
    let best: Edge | null = null;
    let bestD = Infinity;
    for (const e of a.wallFaces) {
      const [px, pz] = closestOnEdge(e, b[0], b[2]);
      const d = Math.hypot(px - b[0], pz - b[2]);
      if (d < bestD) {
        bestD = d;
        best = e;
      }
    }
    if (best && bestD < 25) {
      const e = best;
      const len = edgeLen(e);
      const [px, pz] = closestOnEdge(e, b[0], b[2]);
      const t = Math.hypot(px - e.a[0], pz - e.a[1]) / len;
      const tex = bannerTexture(team === 'red' ? 'Red' : 'Blue', col, team === 'red' ? 'gear' : 'bolt');
      const h = e.piece.top - Math.max(e.piece.bottom, a.floorY);
      for (const dt of [-4.5, 4.5]) {
        const tt = t + dt / len;
        if (tt < 0.05 || tt > 0.95) continue;
        const [x, z] = along(e, tt, 0.18);
        const bh = Math.min(3.4, h - 0.4);
        const banner = new THREE.Mesh(new THREE.PlaneGeometry(1.5, bh, 1, 8), wavingMaterial(tex));
        banner.position.set(x, Math.max(e.piece.bottom, a.floorY) + h - bh / 2 - 0.2, z);
        banner.rotation.y = (yawToward(e.n) * Math.PI) / 180;
        banner.castShadow = true;
        banner.userData.shadowPlain = true; // casts as a plain quad through the shared shadow mesh
        c.add(banner);
        c.near.add(c.mat(c.kit.dark, 0.4), place(cylinder(0.05, 0.05, 1.8, 8), [x, banner.position.y + bh / 2 + 0.05, z], yawToward(e.n), new THREE.Euler(0, 0, Math.PI / 2)));
      }
      // team light strip along the wall top above the base
      const [lx, lz] = along(e, t, 0.08);
      c.near.add(glowMaterial(col, 2.5), place(chamferBox(Math.min(10, len * 0.4), 0.12, 0.08, 0.02), [lx, e.piece.top - 0.25, lz], yawToward(e.n)));
      c.lights.request({ color: col, intensity: 6, distance: 12, pos: [b[0] + e.n[0] * 2, a.floorY + 3.5, b[2] + e.n[1] * 2], priority: 2 });
    }
  }
}

function closestOnEdge(e: Edge, x: number, z: number): [number, number] {
  const dx = e.b[0] - e.a[0];
  const dz = e.b[1] - e.a[1];
  const l2 = dx * dx + dz * dz || 1;
  const t = Math.max(0, Math.min(1, ((x - e.a[0]) * dx + (z - e.a[1]) * dz) / l2));
  return [e.a[0] + dx * t, e.a[1] + dz * t];
}

/** Cloth that waves in the wind (vertex displacement grows downward from the top edge). */
export function wavingMaterial(map: THREE.Texture): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ map, roughness: 0.9, side: THREE.DoubleSide, transparent: true, alphaTest: 0.5 });
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = WORLD_TIME_REF;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        float hang = clamp(0.5 - uv.y + 0.5, 0.0, 1.0);
        transformed.z += sin(uTime * 2.3 + position.y * 1.7 + modelMatrix[3][0]) * 0.12 * hang + sin(uTime * 4.1 + position.x * 3.0) * 0.03 * hang;
        transformed.x += sin(uTime * 1.6 + position.y * 2.0) * 0.04 * hang;`,
      );
  };
  m.customProgramCacheKey = () => 'boltyard-wave';
  return m;
}

// ------------------------------------------------------------------ floor

export function dressFloor(c: DressCtx): void {
  const a = c.a;
  const k = c.kit;
  const y = a.floorY + 0.015;
  farGround(c);
  // Painted safety border inside the perimeter walls.
  const lineMat = paintDecalMaterial(k.trim, 0.8);
  for (const e of a.wallFaces) {
    const len = edgeLen(e);
    const [x, z] = along(e, 0.5, 1.4);
    c.decals.add(lineMat, place(decalQuad(Math.max(0.5, len - 2.8), 0.16, SOLID_UV), [x, y, z], yawToward(e.n)));
  }
  dressFloorRest(c);
}

/** Ground beyond the walls, out to the fog (an unlit picture). `style`: its surface (large-map themes; by default from the theme). */
export function farGround(c: DressCtx, style?: string): void {
  const a = c.a;
  const k = c.kit;
  // Ground beyond the walls, out to the fog. The arena footprint (+1 m, under the perimeter
  // walls) is cut out so floors below floorY (sunk floors, pits) are not covered by it.
  const gb = a.map.bounds;
  const groundShape = new THREE.Shape().absarc(0, 0, 520, 0, Math.PI * 2, false);
  const hx0 = gb.minX - a.center[0] - 1;
  const hx1 = gb.maxX - a.center[0] + 1;
  const hz0 = gb.minZ - a.center[1] - 1;
  const hz1 = gb.maxZ - a.center[1] + 1;
  // shape y = -world z after the rotation below
  groundShape.holes.push(new THREE.Path().moveTo(hx0, -hz1).lineTo(hx0, -hz0).lineTo(hx1, -hz0).lineTo(hx1, -hz1).closePath());
  const ground = new THREE.ShapeGeometry(groundShape, 48);
  ground.rotateX(-Math.PI / 2);
  const groundStyle = style ?? (a.theme.id === 'testyard' ? 'concrete' : 'rubble');
  const gm = new THREE.Mesh(finish(ground, { lift: false }), farMaterial(worldMaterial(surfaceFor(groundStyle, a.theme), k.ground, { scale: 9 })));
  gm.position.set(a.center[0], a.floorY - 0.04, a.center[1]);
  // a picture: unlit, sun and sky baked per vertex, no shadow lookups (materials.ts farTwin)
  gm.name = 'far-ground';
  c.add(gm);
}

/** Floor decals after the border: platform-foot and liquid stripes, routes and bays (floor.ts), stains, base arrows. */
function dressFloorRest(c: DressCtx): void {
  const a = c.a;
  const k = c.kit;
  const y = a.floorY + 0.015;
  // Hazard stripes at the foot of raised platforms and around liquids.
  const stripeMat = paintDecalMaterial(k.trim, 0.85);
  const stripeAround = (pc: Piece, baseY: number, width: number, out: number): void => {
    for (const e of edgesOf(pc, baseY)) {
      const len = edgeLen(e);
      const n = Math.max(1, Math.round(len / width));
      for (let i = 0; i < n; i++) {
        const [x, z] = along(e, (i + 0.5) / n, out);
        c.decals.add(stripeMat, place(decalQuad(len / n, width, decalUV(DECAL.stripes)), [x, baseY + 0.016, z], yawToward(e.n)));
      }
    }
  };
  for (const pl of a.platforms) if (pl.bottom <= a.floorY + 0.1) stripeAround(pl, a.floorY, 0.5, 0.3);
  for (const l of a.liquids) if (l.piece.bottom <= a.floorY + 0.3) stripeAround(l.piece, a.floorY, 0.6, 0.65);
  // Routes, bays, corners, drains, drifts and ice (floor.ts).
  dressFloorDetail(c);
  // Scattered stains, cracks and grime on open floor.
  const n = Math.round(40 * c.density);
  const b = a.map.bounds;
  const grime = decalMaterial('multiply', '#000000', 0.32);
  const paint = paintDecalMaterial('#efe6d2', 0.55);
  let placed = 0;
  for (let i = 0; i < n * 4 && placed < n; i++) {
    const x = c.range(b.minX + 1, b.maxX - 1);
    const z = c.range(b.minZ + 1, b.maxZ - 1);
    if (!isOpenFloor(a, x, z, 0.6)) continue;
    placed++;
    const r = c.R();
    const s = c.range(1.2, 3.5);
    const rot = c.range(0, 360);
    if (r < 0.35) c.decals.add(grime, place(decalQuad(s, s, decalUV(DECAL.oil)), [x, y, z], rot));
    else if (r < 0.6) c.decals.add(grime, place(decalQuad(s, s, decalUV(DECAL.grime)), [x, y, z], rot));
    else if (r < 0.8) c.decals.add(grime, place(decalQuad(s * 0.8, s * 0.8, decalUV(DECAL.crack)), [x, y, z], rot));
    else if (r < 0.88) c.decals.add(paint, place(decalQuad(1.6, 1.6, decalUV(DECAL.numberPlate)), [x, y, z], Math.round(rot / 90) * 90));
    else c.decals.add(grime, place(decalQuad(s * 1.4, s * 1.4, decalUV(DECAL.scorch)), [x, y, z], rot));
  }
  // Direction arrows painted near each base pointing toward the enemy.
  const dirX = a.map.bases.blue[0] - a.map.bases.red[0];
  const dirZ = a.map.bases.blue[2] - a.map.bases.red[2];
  for (const team of ['red', 'blue'] as const) {
    const bp = a.map.bases[team];
    const s = team === 'red' ? 1 : -1;
    const len = Math.hypot(dirX, dirZ) || 1;
    for (let i = 1; i <= 2; i++) {
      const x = bp[0] + (dirX / len) * s * (6 + i * 2.6);
      const z = bp[2] + (dirZ / len) * s * (6 + i * 2.6);
      if (!isOpenFloor(a, x, z, 1)) continue;
      c.decals.add(paintDecalMaterial('#efe6d2', 0.5), place(decalQuad(1.8, 1.8, decalUV(DECAL.arrow)), [x, y, z], (Math.atan2(dirX * s, dirZ * s) * 180) / Math.PI + 180));
    }
  }
}

