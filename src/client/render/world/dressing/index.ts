// Set dressing entry point: non-colliding decoration generated relative to the map's
// features (see analysis.ts), plus theme accents and ambient particles.

import * as THREE from 'three';
import type { MapAnalysis } from '../analysis';
import type { LightBudget } from '../lights';
import { decalMaterial, glowMaterial } from '../materials';
import { chamferBox, decalQuad, freezeStatic, place } from '../shapes';
import { DECAL, decalUV } from '../textures';
import { LIQUIDS } from '../themes';
import { mergeTagged, spinMaterial } from '../animated';
import { mergeSprites } from '../billboards';
import { DriftField, ParticleSystem } from './ambient';
import { dressBases, dressFloor, dressStructure, dressWalls } from './arena';
import { dressBackdrop } from './backdrops';
import { DressCtx } from './context';
import { dressLarge } from './large/engine';

export interface Dressing {
  root: THREE.Group;
  update(time: number, dt: number): void;
  dispose(): void;
}

export function buildDressing(a: MapAnalysis, lights: LightBudget, density: number): Dressing {
  const c = new DressCtx(a, lights, density);
  const large = a.large;
  const smoke = new ParticleSystem(Math.round(260 * density + 60), { color: large?.particles?.smoke ?? '#e8eef6', buoyancy: 0.25, drag: 0.15, fadeIn: 0.1 });
  const steam = new ParticleSystem(Math.round(160 * density + 40), { color: '#ffffff', buoyancy: 0.6, drag: 0.6, fadeIn: 0.2 });
  const embers = new ParticleSystem(Math.round(140 * density + 20), { color: '#ffb35a', additive: true, glow: true, buoyancy: 0.8, drag: 0.3, fadeIn: 0.05 });
  const systems = [smoke, steam, embers];
  const drifts: DriftField[] = [];

  const blockout = a.theme.id === 'blockout';
  if (blockout) {
    // Stage 12 blockout: plain shapes only, no dressing at all.
  } else if (large) {
    // a large map: rules per kind of piece, levels and teams read from the map, the look from
    // the theme spec (large/engine.ts, large/registry.ts)
    c.near.tintMerge = c.far.tintMerge = true;
    dressLarge(c, large, { smoke, steam, embers });
  } else {
    dressStructure(c);
    dressWalls(c);
    dressFloor(c);
    dressBases(c);
    dressBackdrop(c);
  }
  if (!blockout && !large) themeAccents(c, steam, embers);

  const b = a.map.bounds;
  const box = { min: new THREE.Vector3(b.minX - 10, a.floorY, b.minZ - 10), max: new THREE.Vector3(b.maxX + 10, a.floorY + 18, b.maxZ + 10) };
  if (blockout) {
    /* no particles */
  } else if (large) {
    // the spec's motes, from the lowest floor up past the decks
    const m = large.particles?.motes;
    const lowY = Math.min(a.floorY, ...a.solids.map((s) => s.top));
    if (m) drifts.push(new DriftField(Math.round(m.count * density), { min: box.min.clone().setY(lowY), max: box.max.clone().setY(a.floorY + m.top) }, m.drift));
  } else drifts.push(new DriftField(Math.round(400 * density), { ...box, max: box.max.clone().setY(a.floorY + 9) }, { color: '#ffe8c0', size: 0.06, fall: 0.08, sway: 0.35, additive: true, opacity: 0.45 }));

  c.root.add(c.near.build('dress-near'), c.far.build('dress-far', { far: true }), c.decals.build('dress-decals'));
  for (const s of systems) c.root.add(s.points);
  for (const d of drifts) c.root.add(d.points);
  c.root.name = 'dressing';
  const spin = new Map<THREE.Material, typeof c.spinners>();
  for (const sp of c.spinners) spin.set(sp.mat, [...(spin.get(sp.mat) ?? []), sp]);
  for (const [mat, parts] of spin) {
    const geo = mergeTagged(parts.map((p) => ({ geo: p.geo, phase: p.speed, center: p.center, axis: p.axis })));
    if (!geo) continue;
    const mesh = new THREE.Mesh(geo, spinMaterial(mat));
    mesh.name = 'fans';
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    c.root.add(mesh);
  }
  // the static lamp halos: one billboard mesh instead of a sprite (draw call) each
  mergeSprites(c.root, (sp) => sp.userData.animated === true);
  freezeStatic(c.root, (o) => o.userData.animated === true);
  return {
    root: c.root,
    update(time, dt) {
      for (const f of c.anims) f(time, dt);
      for (const s of systems) s.update(dt);
      for (const d of drifts) d.update(time, dt);
    },
    dispose() {
      c.root.traverse((o) => {
        if (o instanceof THREE.Mesh || o instanceof THREE.Points) o.geometry.dispose();
      });
    },
  };
}

/** Theme-specific touches inside the arena: steam and embers over liquids, the Test Yard's distance boards. */
function themeAccents(c: DressCtx, steam: ParticleSystem, embers: ParticleSystem): void {
  const a = c.a;
  for (const { piece, kind } of a.liquids) {
    const L = LIQUIDS[kind];
    const len = Math.max(piece.hx, piece.hz) * 2;
    const n = Math.max(1, Math.round((len / 6) * c.density));
    const alongZ = piece.hz >= piece.hx;
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n - 0.5;
      const lx = alongZ ? 0 : t * piece.hx * 2;
      const lz = alongZ ? t * piece.hz * 2 : 0;
      const cs = Math.cos(piece.yaw);
      const sn = Math.sin(piece.yaw);
      const pos = new THREE.Vector3(piece.cx + lx * cs + lz * sn, piece.top + 0.1, piece.cz - lx * sn + lz * cs);
      if (kind === 'molten') {
        embers.emitters.push({ pos, vel: new THREE.Vector3(0, 1.6, 0), spread: 1.4, rate: 3, life: 2.2, size: [0.35, 0.1] });
        steam.emitters.push({ pos: pos.clone(), vel: new THREE.Vector3(0, 0.8, 0), spread: 0.8, rate: 0.6, life: 3.5, size: [1.2, 3.5] });
      } else if (kind === 'coolant' || kind === 'slush') {
        steam.emitters.push({ pos, vel: new THREE.Vector3(0, 0.3, 0), spread: 0.6, rate: 0.8, life: 4, size: [1.4, 4] });
      }
    }
    if (L.glow > 0) {
      // hot halo decal around the liquid on the floor
      const w = piece.hx * 2 + 3;
      const d = piece.hz * 2 + 3;
      const q = decalQuad(w, d, decalUV(DECAL.softShadow));
      c.decals.add(decalMaterial('glow', L.shallow, 0.35), place(q, [piece.cx, a.floorY + 0.02, piece.cz], (piece.yaw * 180) / Math.PI));
    }
  }
  if (a.theme.id === 'testyard') {
    // Distance boards along the long walls.
    const mat = glowMaterial('#ffd23a', 1.2);
    for (const e of a.wallFaces) {
      const len = Math.hypot(e.b[0] - e.a[0], e.b[1] - e.a[1]);
      const n = Math.floor(len / 10);
      for (let i = 1; i < n; i++) {
        const t = i / n;
        const x = e.a[0] + (e.b[0] - e.a[0]) * t + e.n[0] * 0.1;
        const z = e.a[1] + (e.b[1] - e.a[1]) * t + e.n[1] * 0.1;
        c.near.add(mat, place(chamferBox(0.12, 1.2, 0.06, 0.01), [x, a.floorY + 0.8, z], (Math.atan2(e.n[0], e.n[1]) * 180) / Math.PI));
      }
    }
  }
}
