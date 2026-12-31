// The large-map dressing engine: the look of a large map from its primitives and a theme spec
// (spec.ts). Every piece is classified by the rules in plan.ts (shape, height, the map's floor
// levels, team tag); the spec says which surface and which trims each class gets. Hand-placed
// things are only the spec's name boards and its landmark hook. The Foundry (`ironworks`,
// themes/ironworks.ts) was the first theme.
//
// Readability rules every spec keeps (the blockout's colour coding, carried by materials): level
// by floor surface, team by building surface, cover by shape and finish, drop edges banded,
// ramps chevroned, lifts and pads marked. Nothing here collides. Dressing on pieces of an
// interior (rooms, tunnels, overhead decks) goes into a batch drawn with the cutaway materials,
// so it opens with its room; decals and boards have no cutaway variant, so none go there.
//
// Cost: every finish is a cached shared material and everything is merged per material (three
// batches: near, decals, cut); no point lights; nothing runs per frame except the particles.

import * as THREE from 'three';
import { isInteriorPiece } from '../../../../../shared/maps/interiors';
import { hasFlatTop, offsetOutline, sideFaces } from '../../../../../shared/maps/solids';
import type { MapPrimitive } from '../../../../../shared/maps/types';
import { insidePiece, toWorld, type MapAnalysis } from '../../analysis';
import { decalMaterial, glowMaterial, paintDecalMaterial, worldMaterial } from '../../materials';
import { Batch, chamferBox, chamferCylinder, cylinder, decalQuad, finish, pipe, place, prism, wallQuad, wrapPiece } from '../../shapes';
import { DECAL, decalUV } from '../../textures';
import { LIQUIDS } from '../../themes';
import type { ParticleSystem } from '../ambient';
import { dressBases, dressRamps, dressWalls, farGround, wallLamps } from '../arena';
import { signTexture } from '../art';
import { yawToward, type DressCtx } from '../context';
import { dressFloorDetail } from '../floor';
import { boxFaces, boxPoint, classify, dropEdges, footRuns, inFootprint, layoutOf, levelOf, outOfBoundsFaces, pitWalls, type LayoutInfo, type PieceClass } from './plan';
import type { Finish, LargeThemeSpec, Surface, Surfaces, TeamFinish } from './spec';

// ------------------------------------------------------------------ plan (per map, cached)

interface Plan {
  info: LayoutInfo;
  classes: Map<MapPrimitive, PieceClass>;
  interior: (p: MapPrimitive) => boolean;
}
const plans = new WeakMap<MapAnalysis, Plan>();
function planOf(a: MapAnalysis): Plan {
  let p = plans.get(a);
  if (!p) {
    const info = layoutOf(a.map, a.large?.outOfBoundsTags);
    const rooms = a.map.interiors ?? [];
    const refine = a.large?.refine;
    p = { info, classes: new Map(a.map.primitives.map((q) => [q, refine ? refine(q, classify(q, info)) : classify(q, info)])), interior: (q) => rooms.some((r) => isInteriorPiece(a.map, q, r)) };
    plans.set(a, p);
  }
  return p;
}

/** A piece's class (plan.ts classify) on a map. */
export function classOf(a: MapAnalysis, p: MapPrimitive): PieceClass {
  return planOf(a).classes.get(p) ?? classify(p, planOf(a).info);
}

const teamKey = (cls: PieceClass): 'red' | 'blue' | 'neutral' => cls.team ?? 'neutral';

/** The surface a spec gives a piece (MapView), or null for the default look (pieces that do not collide). */
export function largeSurface(a: MapAnalysis, spec: LargeThemeSpec, p: MapPrimitive): Surface | null {
  const cls = classOf(a, p);
  // a theme's per-piece override is for solid pieces: floor decals and other non-solid pieces
  // (water, slow patches) keep their class surface
  return (spec.pieceSurface && p.solid !== false && cls.role !== 'decal' ? spec.pieceSurface(p, cls) : undefined) ?? surfaceOf(spec.surfaces, cls, p);
}

function surfaceOf(S: Surfaces, cls: PieceClass, p: MapPrimitive): Surface | null {
  switch (cls.role) {
    case 'floor':
      return cls.level === 'sunk' ? S.floor.sunk : cls.level === 'upper' ? (S.floor.upper ?? S.floor.street) : S.floor.street;
    case 'deck':
      if (S.deck.dock && /dock/i.test(p.material)) return S.deck.dock;
      return S.deck[cls.level];
    case 'roof':
      return cls.team ? S.mass[cls.team] : S.deck.upper;
    case 'mass':
    case 'wall':
      return S.mass[teamKey(cls)];
    case 'perimeter':
      return S.perimeter;
    case 'outOfBounds':
      return S.outOfBounds;
    case 'parapet':
      return S.parapet;
    case 'screen':
      return S.screen;
    case 'cover':
      return S.cover;
    case 'block':
      return S.block;
    case 'plinth':
      return S.plinth;
    case 'ramp':
      return S.ramp;
    case 'cylinder':
      return S.cylinder;
    case 'dock':
      return S.spawnDock;
    default:
      return null;
  }
}

/** The arena wall's outer face: nothing of an out-of-bounds mass is drawn past it. */
function outerRect(a: MapAnalysis): { minX: number; maxX: number; minZ: number; maxZ: number } {
  const b = a.map.bounds;
  return { minX: b.minX - 1, maxX: b.maxX + 1, minZ: b.minZ - 1, maxZ: b.maxZ + 1 };
}

/**
 * Geometry for an out-of-bounds piece that sticks out past the arena wall's outer face: its
 * footprint cut there, as a prism (MapView); null when it does not stick out.
 */
export function outOfBoundsGeometry(a: MapAnalysis, p: MapPrimitive): THREE.BufferGeometry | null {
  if (classOf(a, p).role !== 'outOfBounds' || !hasFlatTop(p)) return null;
  const r = outerRect(a);
  const { poly } = outOfBoundsFaces(p, { minX: -Infinity, maxX: Infinity, minZ: -Infinity, maxZ: Infinity });
  if (poly.every(([x, z]) => x >= r.minX - 1e-6 && x <= r.maxX + 1e-6 && z >= r.minZ - 1e-6 && z <= r.maxZ + 1e-6)) return null;
  const cut = outOfBoundsFaces(p, r).poly;
  return prism(cut, p.pos[1] - p.size[1] / 2, p.pos[1] + p.size[1] / 2);
}

// ------------------------------------------------------------------ context for hooks

/** What a spec's backdrop and landmark hooks get. */
export interface LargeCtx {
  c: DressCtx;
  a: MapAnalysis;
  spec: LargeThemeSpec;
  info: LayoutInfo;
  /** The piece's class (plan.ts). */
  cls(p: MapPrimitive): PieceClass;
  /** Whether a piece opens with a room's cutaway. */
  interior(p: MapPrimitive): boolean;
  /** The batch for dressing on a piece: the cutaway batch for interior pieces, else c.near. */
  batch(p: MapPrimitive): Batch;
  /** The cutaway batch. */
  cut: Batch;
  /** The shared material for a finish. */
  mat(f: Finish): THREE.Material;
  /** Particle systems: smoke, steam, embers (add emitters to them). */
  fx: LargeFx;
}

export interface LargeFx {
  smoke: ParticleSystem;
  steam: ParticleSystem;
  embers: ParticleSystem;
}

// ------------------------------------------------------------------ dressing

export function dressLarge(c: DressCtx, spec: LargeThemeSpec, fx: LargeFx): void {
  const a = c.a;
  const plan = planOf(a);
  const prims = a.map.primitives;
  const levels = plan.info.levels;
  const cut = new Batch(true, true, true);
  const B = (p: MapPrimitive): Batch => (plan.interior(p) ? cut : c.near);
  const mat = (f: Finish): THREE.Material => ('paint' in f ? c.mat(f.paint, f.rough ?? 0.7) : worldMaterial(f.look, f.color));
  const tf = (t: TeamFinish | undefined, cls: PieceClass): THREE.Material | null => (t ? mat(t[teamKey(cls)]) : null);
  const cls = (p: MapPrimitive): PieceClass => plan.classes.get(p) ?? classify(p, plan.info);
  const claimed = (p: MapPrimitive): boolean => !!spec.claims?.(p, cls(p));
  const x: LargeCtx = { c, a, spec, info: plan.info, cls, interior: plan.interior, batch: B, cut, mat, fx };
  const SOLID: [number, number, number, number] = (() => {
    const [u0, v0, u1, v1] = decalUV(DECAL.circleSolid);
    const cu = (u0 + u1) / 2;
    const cv = (v0 + v1) / 2;
    return [cu - 0.01, cv - 0.01, cu + 0.01, cv + 0.01];
  })();
  const T = spec.trims ?? {};
  const rect = outerRect(a);

  // ---- masses, walls, roofs ----------------------------------------------------------------
  prims.forEach((p) => {
    if (p.kind === 'cylinder') {
      if (!claimed(p) && cls(p).role === 'cylinder' && T.cylinder) cylinderTrim(p, T.cylinder.cap ? mat(T.cylinder.cap) : null, T.cylinder.foot ? mat(T.cylinder.foot) : null, B(p), a);
      return;
    }
    if (!hasFlatTop(p) || claimed(p)) return;
    const k = cls(p);
    const r = k.role;
    const h = p.size[1];
    const [px, , pz] = p.pos;
    const bottom = p.pos[1] - h / 2;
    const top = p.pos[1] + h / 2;
    const b = B(p);
    /** The piece's own turn: dressing that wraps it (cornices, caps, bands, courses) turns with it. */
    const yaw = p.rotY ?? 0;
    if (r === 'mass' && T.mass) {
      const M = T.mass;
      // cornice, a plinth where it stands on a floor, pilasters or ribs
      const cornice = tf(M.cornice, k);
      if (cornice) b.add(cornice, place(wrapPiece(p, 0.36, 0.45, 0.06), [px, top - 0.1, pz], yaw));
      const standing = a.solids.some((s) => s.prim !== p && Math.abs(s.top - bottom) < 0.1 && insidePiece(s, px, pz));
      const plinth = standing ? tf(M.plinth, k) : null;
      if (plinth) b.add(plinth, place(wrapPiece(p, 0.14, 0.9, 0.05), [px, bottom + 0.45, pz], yaw));
      else if (!standing && M.underBeams && p.kind === 'box') underBeams(b, p, mat(M.underBeams));
      const pil = M.pilasters?.[teamKey(k)];
      if (pil) {
        const pm = mat(pil.finish);
        const foot = plinth ? 0.9 : 0;
        for (const f of p.kind === 'box' ? boxFaces(p) : sideFaces(p)) {
          const n = f.n;
          const kk = Math.floor(f.len / pil.step);
          for (let i = 1; i < kk; i++) {
            const u = -f.len / 2 + (i / kk) * f.len;
            const [qx, qz] = [f.c[0] + -n[1] * u + n[0] * 0.08, f.c[1] + n[0] * u + n[1] * 0.08];
            const ph = top - bottom - foot - 0.3;
            b.add(pm, place(chamferBox(pil.width, ph, 0.16, 0.03), [qx, bottom + foot + ph / 2, qz], yawToward(n)));
          }
        }
      }
      if (M.roof) roofKit(c, b, p, mat(M.roof.vents), mat(M.roof.stacks), M.roof.skylight);
      return;
    }
    if ((r === 'wall' || r === 'perimeter') && T.wall) {
      const capM = tf(T.wall.cap, k);
      if (capM) b.add(capM, place(wrapPiece(p, 0.2, 0.22, 0.05), [px, top + 0.1, pz], yaw));
      if (h > 2 && T.wall.strap) b.add(mat(T.wall.strap), place(wrapPiece(p, 0.12, 0.4, 0.04), [px, bottom + 0.2, pz], yaw));
      return;
    }
    if (r === 'outOfBounds' && T.wall) {
      // as the arena wall's cap and strap, cut at the wall's outer face where the mass sticks out
      const capM = tf(T.wall.cap, k);
      // (its top 2.5 cm under the arena wall cap's, which it runs into: flush, they flickered)
      if (capM) b.add(capM, cutBand(p, rect, 0.1, top + 0.075, 0.22, 0.05));
      if (h > 2 && T.wall.strap) b.add(mat(T.wall.strap), cutBand(p, rect, 0.06, bottom + 0.2, 0.4, 0.04));
      return;
    }
    if (r === 'roof') {
      const R = T.roof?.[teamKey(k)];
      if (!R) return;
      // a building whose roof is an upper floor: a floor skin on the roof, a band round its top and the plinth
      if (R.skin) b.add(mat(R.skin), place(wrapPiece(p, -0.1, 0.04, 0.01), [px, top + 0.02, pz], yaw));
      if (R.band) b.add(mat(R.band), place(wrapPiece(p, 0.12, 0.5, 0.04), [px, top - 0.45, pz], yaw));
      if (R.plinth) b.add(mat(R.plinth), place(wrapPiece(p, 0.12, 0.9, 0.05), [px, bottom + 0.45, pz], yaw));
      return;
    }
    if (r === 'deck' && k.level === 'upper') {
      if (T.deckBeams && p.kind === 'box') underBeams(b, p, mat(T.deckBeams));
      return;
    }
    if (r === 'block' && T.blockCourses) {
      // courses: thin bands proud of the faces every 0.8 m
      const m = mat(T.blockCourses);
      for (let y = bottom + 0.5; y < top - 0.2; y += 0.8) b.add(m, place(wrapPiece(p, 0.1, 0.12, 0.03), [px, y, pz], yaw));
      return;
    }
    if (r === 'screen' && T.screenCap) {
      b.add(mat(T.screenCap), place(wrapPiece(p, 0.12, 0.16, 0.03), [px, top + 0.08, pz], yaw));
      return;
    }
  });

  // ---- drop edges: bands on the face, a painted line on the floor ----------------------------
  if (spec.edges) {
    const E = spec.edges;
    const band = E.band ? mat(E.band) : null;
    const kerb = E.rimKerb ? mat(E.rimKerb) : null;
    const line = E.line ? paintDecalMaterial(E.line.color, E.line.opacity) : null;
    for (const e of dropEdges(prims, { levels })) {
      const p = prims[e.index]!;
      const len = Math.hypot(e.b[0] - e.a[0], e.b[1] - e.a[1]);
      const mx = (e.a[0] + e.b[0]) / 2;
      const mz = (e.a[1] + e.b[1]) / 2;
      const yaw = yawToward(e.n);
      const b = B(p);
      if (levelOf(e.top) === 'upper' || e.top - e.below < 4) {
        // (8 cm proud: a roof band on the same face stands 6 cm out, and shared faces flicker)
        if (band) b.add(band, place(chamferBox(len, 0.32, 0.06, 0.01), [mx + e.n[0] * 0.05, e.top - 0.16, mz + e.n[1] * 0.05], yaw));
      } else if (kerb) {
        // pit rim: a kerb angle
        // (its face 2 cm proud of the wall's, not flush)
        b.add(kerb, place(chamferBox(len, 0.14, 0.18, 0.02), [mx - e.n[0] * 0.07, e.top + 0.03, mz - e.n[1] * 0.07], yaw));
      }
      if (line && b !== cut) c.decals.add(line, place(decalQuad(Math.max(0.2, len - 0.4), 0.16, SOLID), [mx - e.n[0] * 0.45, e.top + 0.02, mz - e.n[1] * 0.45], yaw));
    }
  }

  // ---- pit walls: facings with joints, pipes along the long ones -----------------------------
  if (spec.pitWalls) {
    const P = spec.pitWalls;
    const facing = mat(P.facing);
    const joints = P.joints ? mat(P.joints) : null;
    const brackets = P.brackets ? mat(P.brackets) : null;
    for (const w of pitWalls(prims, { levels, ...(P.allLevels ? {} : { maxTop: -2 }) })) {
      const len = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);
      const h = w.wallTop - w.top;
      const mx = (w.a[0] + w.b[0]) / 2;
      const mz = (w.a[1] + w.b[1]) / 2;
      const yaw = yawToward([-w.n[0], -w.n[1]]);
      c.near.add(facing, place(chamferBox(len, h, 0.1, 0.02), [mx - w.n[0] * 0.05, w.top + h / 2, mz - w.n[1] * 0.05], yaw));
      const k = Math.floor(len / 4);
      for (let i = 1; i < k && joints; i++) {
        const u = i / k;
        const jx = w.a[0] + (w.b[0] - w.a[0]) * u - w.n[0] * 0.13;
        const jz = w.a[1] + (w.b[1] - w.a[1]) * u - w.n[1] * 0.13;
        c.near.add(joints, place(chamferBox(0.3, h, 0.1, 0.02), [jx, w.top + h / 2, jz], yaw));
      }
      if (len >= 10 && P.pipes) {
        for (const [dy, rad, m, out] of [[1.5, 0.22, mat(P.pipes[0]), 0.36], [2.3, 0.14, mat(P.pipes[1]), 0.3]] as const) {
          const ax = w.a[0] + (w.b[0] - w.a[0]) * 0.03 - w.n[0] * out;
          const az = w.a[1] + (w.b[1] - w.a[1]) * 0.03 - w.n[1] * out;
          const bx = w.a[0] + (w.b[0] - w.a[0]) * 0.97 - w.n[0] * out;
          const bz = w.a[1] + (w.b[1] - w.a[1]) * 0.97 - w.n[1] * out;
          c.near.add(m, pipe([ax, w.top + dy, az], [bx, w.top + dy, bz], rad, 10));
          if (!brackets) continue;
          const nb = Math.floor(len / 3);
          for (let i = 0; i <= nb; i++) {
            const u = 0.03 + (i / Math.max(1, nb)) * 0.94;
            const qx = w.a[0] + (w.b[0] - w.a[0]) * u - w.n[0] * out * 0.5;
            const qz = w.a[1] + (w.b[1] - w.a[1]) * u - w.n[1] * out * 0.5;
            c.near.add(brackets, place(chamferBox(0.1, rad * 2 + 0.1, out, 0.02), [qx, w.top + dy, qz], yaw));
          }
        }
      }
    }
  }

  // ---- ramps: stringers, treads, a small chevron (arena.ts), large chevrons up the middle ----
  if (spec.ramps) {
    // a ramp the theme claims (a roof slope robots drive on) is the theme's to draw
    dressRamps(c, mat(spec.ramps.stringers), mat(spec.ramps.treads), claimed);
    const ch = spec.ramps.chevrons;
    if (ch) {
      const chevMat = paintDecalMaterial(ch.color, ch.opacity);
      for (const r of a.ramps) {
        if (claimed(r.prim)) continue;
        const [w, h, l] = r.prim.size;
        const ang = Math.atan2(h, l);
        const k = Math.floor(l / 5);
        const s = Math.min(w * 0.45, 3.4);
        for (let i = 0; i < k; i++) {
          const lz = -l / 2 + ((i + 0.5) / k) * l;
          if (Math.abs(lz) < s * 0.7) continue; // the small chevron sits at the middle
          const [rx, rz] = toWorld(r, 0, lz);
          const y = r.bottom + ((lz + l / 2) / l) * h;
          c.decals.add(chevMat, place(decalQuad(s, s, decalUV(DECAL.chevron)), [rx, y + 0.035, rz], (r.yaw * 180) / Math.PI + 180, new THREE.Euler(ang, 0, 0)));
        }
      }
    }
  }

  // ---- perimeter furniture, bases, far ground, backdrop -------------------------------------
  if (spec.perimeter?.furniture) dressWalls(c, spec.perimeter.furniture.signs);
  if (spec.bases) dressBases(c);
  if (spec.farGround) farGround(c, spec.farGround.style);
  spec.backdrop?.(x);

  // ---- the arena wall's inner faces: pilasters, and a line along the foot on the floor there --
  const footOpts = { levels, maxTop: 0.3, skip: (i: number) => plan.interior(prims[i]!) };
  if (spec.perimeter?.pilasters || spec.perimeter?.line) {
    const pil = spec.perimeter.pilasters;
    const pm = pil ? mat(pil.finish) : null;
    const line = spec.perimeter.line ? paintDecalMaterial(spec.perimeter.line.color, spec.perimeter.line.opacity) : null;
    for (const e of a.wallFaces) {
      const len = Math.hypot(e.b[0] - e.a[0], e.b[1] - e.a[1]);
      const runs = footRuns(prims, e, { ...footOpts, maxTop: e.piece.bottom + 0.3 });
      if (pm && pil) {
        // down to the floor in front where that is lower (a pit along the wall)
        const n = Math.floor(len / pil.step);
        for (let i = 1; i < n; i++) {
          const t = i / n;
          const run = runs.find((r) => t * len >= dist(e.a, r.a) - 1e-6 && t * len <= dist(e.a, r.b) + 1e-6);
          const bottom = run && run.y < e.piece.bottom ? run.y : e.piece.bottom;
          const h = e.piece.top - bottom;
          const px = e.a[0] + (e.b[0] - e.a[0]) * t + e.n[0] * 0.14;
          const pz = e.a[1] + (e.b[1] - e.a[1]) * t + e.n[1] * 0.14;
          c.near.add(pm, place(chamferBox(0.8, h, 0.28, 0.06), [px, bottom + h / 2, pz], yawToward(e.n)));
        }
      }
      if (line) footLines(c, line, SOLID, e, len, runs);
    }
  }

  // ---- landmark (per-map special pieces) -----------------------------------------------------
  spec.landmark?.(x);

  // ---- liquids: a striped kerb, glow, embers / steam -----------------------------------------
  if (spec.liquids) {
    const kerb = spec.liquids.kerb ? paintDecalMaterial(spec.liquids.kerb.color, spec.liquids.kerb.opacity) : null;
    for (const { piece, kind } of a.liquids) {
      const L = LIQUIDS[kind];
      const y = piece.bottom + 0.02;
      const w = piece.hx * 2;
      const d = piece.hz * 2;
      if (kerb) {
        for (const f of boxFaces(piece.prim)) {
          const n = f.n;
          const k = Math.max(1, Math.round(f.len / 0.6));
          for (let i = 0; i < k; i++) {
            const u = -f.len / 2 + ((i + 0.5) / k) * f.len;
            c.decals.add(kerb, place(decalQuad(f.len / k, 0.6, decalUV(DECAL.stripes)), [f.c[0] + -n[1] * u + n[0] * 0.55, y, f.c[1] + n[0] * u + n[1] * 0.55], yawToward(n)));
          }
        }
      }
      if (L.glow > 0) c.decals.add(decalMaterial('glow', L.shallow, 0.4), place(decalQuad(w + 6, d + 6, decalUV(DECAL.softShadow)), [piece.cx, y + 0.01, piece.cz]));
      const n = Math.max(1, Math.round(Math.max(w, d) / 4));
      for (let i = 0; i < n; i++) {
        const t = (i + 0.5) / n - 0.5;
        const pos = new THREE.Vector3(piece.cx + (w >= d ? t * w : 0), piece.top + 0.1, piece.cz + (w >= d ? 0 : t * d));
        if (kind === 'molten') {
          fx.embers.emitters.push({ pos, vel: new THREE.Vector3(0, 1.6, 0), spread: 1.4, rate: 3, life: 2.2, size: [0.35, 0.1] });
          fx.steam.emitters.push({ pos: pos.clone(), vel: new THREE.Vector3(0, 0.8, 0), spread: 0.8, rate: 0.6, life: 3.5, size: [1.2, 3.5] });
        } else if (kind === 'coolant' || kind === 'slush') {
          fx.steam.emitters.push({ pos, vel: new THREE.Vector3(0, 0.3, 0), spread: 0.6, rate: 0.8, life: 4, size: [1.4, 4] });
        }
      }
    }
  }

  // ---- lifts and pads: hazard frames round the shafts, landing rings at the pad targets -----
  if (spec.markings?.liftFrame) {
    const stripes = paintDecalMaterial(spec.markings.liftFrame.color, spec.markings.liftFrame.opacity);
    for (const el of a.map.elevators ?? []) {
      const [ex, ey, ez] = el.pos;
      const hw = el.size[0] / 2 + 0.6;
      const hd = el.size[2] / 2 + 0.6;
      for (const [n, len, cx, cz] of [
        [[0, -1], hw * 2, ex, ez - hd],
        [[0, 1], hw * 2, ex, ez + hd],
        [[-1, 0], hd * 2, ex - hw, ez],
        [[1, 0], hd * 2, ex + hw, ez],
      ] as [[number, number], number, number, number][]) {
        const k = Math.max(1, Math.round(len / 0.5));
        for (let i = 0; i < k; i++) {
          const u = -len / 2 + ((i + 0.5) / k) * len;
          c.decals.add(stripes, place(decalQuad(len / k, 0.5, decalUV(DECAL.stripes)), [cx + -n[1] * u, ey + 0.03, cz + n[0] * u], yawToward(n)));
        }
      }
    }
  }
  if (spec.markings?.padRing) {
    const P = spec.markings.padRing;
    const ring = decalMaterial('glow', P.ring, 0.45, 1.2);
    for (const j of a.map.jumpPads ?? []) {
      c.decals.add(ring, place(decalQuad(4.2, 4.2, decalUV(DECAL.ring)), [j.target[0], j.target[1] + 0.03, j.target[2]]));
      c.decals.add(paintDecalMaterial(P.hatch.color, P.hatch.opacity), place(decalQuad(2, 2, decalUV(DECAL.crossHatch)), [j.target[0], j.target[1] + 0.025, j.target[2]]));
    }
  }

  // ---- lamps under covered floors (rooms, tunnels): glow strips and floor pools -------------
  if (spec.lamps) {
    const lampStrip = glowMaterial(spec.lamps.strip, spec.lamps.intensity);
    const pool = decalMaterial('glow', spec.lamps.pool.color, spec.lamps.pool.opacity);
    for (const r of a.map.interiors ?? []) {
      if ((r.floors ?? 0) < 1) continue;
      const base = r.base ?? 0;
      const w = r.max[0] - r.min[0];
      const d = r.max[1] - r.min[1];
      const alongX = w >= d;
      const rows = Math.max(1, Math.round((alongX ? d : w) / 9));
      for (let i = 0; i < rows; i++) {
        const u = (i + 0.5) / rows;
        const L = (alongX ? w : d) - 4;
        const [cx, cz] = alongX ? [(r.min[0] + r.max[0]) / 2, r.min[1] + u * d] : [r.min[0] + u * w, (r.min[1] + r.max[1]) / 2];
        // in 3 m pieces, only where the ceiling is overhead (not across an atrium or a lift shaft)
        const segs = Math.max(1, Math.round(L / 3));
        for (let k = 0; k < segs; k++) {
          const v = -L / 2 + ((k + 0.5) / segs) * L;
          const [sx, sz] = alongX ? [cx + v, cz] : [cx, cz + v];
          if (!a.solids.some((s) => Math.abs(s.bottom - r.top) < 0.3 && insidePiece(s, sx, sz, -0.5))) continue;
          const sl = L / segs - 0.4;
          cut.add(lampStrip, place(chamferBox(alongX ? sl : 0.25, 0.12, alongX ? 0.25 : sl, 0.02), [sx, r.top - 0.1, sz]));
        }
        const pools = Math.max(1, Math.round(L / 7));
        for (let k = 0; k < pools; k++) {
          const v = -L / 2 + ((k + 0.5) / pools) * L;
          const [qx, qz] = alongX ? [cx + v, cz] : [cx, cz + v];
          if (a.solids.some((s) => s.top > base + 0.5 && s.bottom < base + 3 && insidePiece(s, qx, qz))) continue;
          c.decals.add(pool, place(decalQuad(5, 5, decalUV(DECAL.softShadow)), [qx, base + 0.025, qz]));
        }
      }
    }
  }

  // ---- name boards ---------------------------------------------------------------------------
  if (spec.boards) {
    const boardMat = mat(spec.boards.frame);
    for (const s of spec.boards.list) {
      const [bx, bz] = s.at;
      const behind = a.solids.find((q) => hasFlatTop(q.prim) && insidePiece(q, bx - s.face[0] * 0.5, bz - s.face[1] * 0.5) && q.top >= s.y + 1);
      if (!behind || plan.interior(behind.prim)) continue; // (boards have no cutaway variant)
      const yaw = yawToward(s.face);
      const m = new THREE.MeshStandardMaterial({ map: signTexture(s.sign), roughness: 0.6 });
      m.map!.name = `sign:${s.sign.text}`;
      B(behind.prim).add(boardMat, place(chamferBox(4.3, 2.2, 0.12, 0.03), [bx + s.face[0] * 0.06, s.y, bz + s.face[1] * 0.06], yaw));
      B(behind.prim).add(m, place(wallQuad(4, 2), [bx + s.face[0] * 0.15, s.y, bz + s.face[1] * 0.15], yaw));
    }
  }

  // ---- floors: routes and bays (floor.ts) and wear on every level --------------------------
  if (spec.floor?.detail) dressFloorDetail(c, spec.floor.detail);
  if (spec.floor?.wear) floorWear(c, levels, spec.floor.wear);

  // ---- out-of-bounds masses read as the perimeter: pilasters, the foot line, lamps ----------
  // (after everything that draws random numbers, so the rest of the look does not move)
  if (spec.outOfBounds) {
    const O = spec.outOfBounds;
    const pm = O.pilasters ? mat(O.pilasters.finish) : null;
    const line = O.line ? paintDecalMaterial(O.line.color, O.line.opacity) : null;
    const b = a.map.bounds;
    prims.forEach((p) => {
      if (cls(p).role !== 'outOfBounds' || claimed(p)) return;
      const bottom = p.pos[1] - p.size[1] / 2;
      const top = p.pos[1] + p.size[1] / 2;
      for (const f of outOfBoundsFaces(p, rect).faces) {
        const len = dist(f.a, f.b);
        if (len < 2) continue;
        const runs = footRuns(prims, f, { ...footOpts, maxTop: bottom + 0.3, bounds: b });
        if (!runs.length) continue;
        if (pm && O.pilasters) {
          const n = Math.floor(len / O.pilasters.step);
          for (let i = 1; i < n; i++) {
            const t = i / n;
            const run = runs.find((r) => t * len >= dist(f.a, r.a) + 0.5 && t * len <= dist(f.a, r.b) - 0.5);
            if (!run) continue;
            const y0 = Math.min(run.y, bottom);
            const h = top - y0;
            const px = f.a[0] + (f.b[0] - f.a[0]) * t + f.n[0] * 0.14;
            const pz = f.a[1] + (f.b[1] - f.a[1]) * t + f.n[1] * 0.14;
            B(p).add(pm, place(chamferBox(0.8, h, 0.28, 0.06), [px, y0 + h / 2, pz], yawToward(f.n)));
          }
        }
        if (line) footLines(c, line, SOLID, f, len, runs);
        if (O.lamps) for (const r of runs) if (dist(r.a, r.b) >= 6) wallLamps(c, { a: r.a, b: r.b, n: f.n }, r.y, top - r.y, r.y);
      }
    });
  }

  c.root.add(cut.build('dress-cut', { cut: true }));
}

const dist = (p: [number, number], q: [number, number]): number => Math.hypot(q[0] - p[0], q[1] - p[1]);

/**
 * The painted line along a wall's foot, 1.4 m out, on the floor of each run: 1.4 m short of the
 * face's ends, 0.2 m short where a run ends mid-face (a whole-face run is the old line exactly).
 */
function footLines(c: DressCtx, line: THREE.Material, uv: [number, number, number, number], e: { a: [number, number]; b: [number, number]; n: [number, number] }, len: number, runs: { a: [number, number]; b: [number, number]; y: number }[]): void {
  const yaw = yawToward(e.n);
  for (const r of runs) {
    const s0 = dist(e.a, r.a);
    const s1 = dist(e.a, r.b);
    const whole = s0 < 1e-6 && s1 > len - 1e-6;
    const lo = s0 + (s0 < 1e-6 ? 1.4 : 0.2);
    const hi = s1 - (s1 > len - 1e-6 ? 1.4 : 0.2);
    const L = whole ? Math.max(0.5, len - 2.8) : hi - lo;
    if (L < 0.5) continue;
    const t = (whole ? len / 2 : (lo + hi) / 2) / len;
    const x = e.a[0] + (e.b[0] - e.a[0]) * t + e.n[0] * 1.4;
    const z = e.a[1] + (e.b[1] - e.a[1]) * t + e.n[1] * 1.4;
    c.decals.add(line, place(decalQuad(L, 0.16, uv), [x, r.y + 0.015, z], yaw));
  }
}

/** A band round an out-of-bounds piece (its footprint grown by `grow`), cut at the arena wall's outer face. */
function cutBand(p: MapPrimitive, rect: { minX: number; maxX: number; minZ: number; maxZ: number }, grow: number, y: number, h: number, bevel: number): THREE.BufferGeometry {
  const big: MapPrimitive = { ...p, size: [p.size[0] + grow * 2, h, p.size[2] + grow * 2], ...(p.kind === 'prism' && p.outline ? { outline: offsetOutline(p.outline, grow) } : {}) };
  const { poly } = outOfBoundsFaces(big, { minX: -Infinity, maxX: Infinity, minZ: -Infinity, maxZ: Infinity });
  const inside = poly.every(([x, z]) => x >= rect.minX - 1e-6 && x <= rect.maxX + 1e-6 && z >= rect.minZ - 1e-6 && z <= rect.maxZ + 1e-6);
  if (inside || !hasFlatTop(p)) return place(hasFlatTop(p) ? wrapPiece(p, grow * 2, h, bevel) : chamferCylinder(big.size[0] / 2, h, bevel, 32), [p.pos[0], y, p.pos[2]], p.rotY ?? 0);
  return prism(outOfBoundsFaces(big, rect).poly, y - h / 2, y + h / 2);
}

/** Rings at the top and foot of a cylinder (the foot only where it stands on something). */
function cylinderTrim(p: MapPrimitive, cap: THREE.Material | null, foot: THREE.Material | null, b: Batch, a: MapAnalysis): void {
  const r = p.size[0] / 2;
  const bottom = p.pos[1] - p.size[1] / 2;
  const top = p.pos[1] + p.size[1] / 2;
  const seg = Math.max(16, Math.min(48, Math.round(r * 8)));
  if (cap) b.add(cap, place(cylinder(r + 0.12, r + 0.12, 0.4, seg), [p.pos[0], top - 0.15, p.pos[2]]));
  const standing = a.solids.some((s) => s.prim !== p && Math.abs(s.top - bottom) < 0.1 && inFootprint(s.prim, p.pos[0], p.pos[2]));
  if (foot && standing) b.add(foot, place(cylinder(r + 0.1, r + 0.16, 0.7, seg), [p.pos[0], bottom + 0.35, p.pos[2]]));
}

/** Beams under a slab or a mass that bridges a space (across its short side, every 3 m). */
function underBeams(b: Batch, p: MapPrimitive, m: THREE.Material): void {
  const [sx, h, sz] = p.size;
  const bottom = p.pos[1] - h / 2;
  const alongX = sx >= sz;
  const L = alongX ? sx : sz;
  const k = Math.max(1, Math.floor(L / 3));
  for (let i = 0; i <= k; i++) {
    const u = -L / 2 + 0.3 + (i / k) * (L - 0.6);
    const [bx, bz] = boxPoint(p, alongX ? u : 0, alongX ? 0 : u);
    // 0.24 m deep: the cutaway removes a room's ceiling from 0.3 m under it, beams included
    b.add(m, place(chamferBox(alongX ? 0.3 : sx - 0.2, 0.24, alongX ? sz - 0.2 : 0.3, 0.03), [bx, bottom - 0.12, bz], p.rotY ?? 0));
  }
}

/** Low roof furniture on a mass nobody stands on: vents, stacks, a skylight ridge. */
function roofKit(c: DressCtx, b: Batch, p: MapPrimitive, vents: THREE.Material, stacks: THREE.Material, skylight?: string): void {
  const [sx, h, sz] = p.size;
  const top = p.pos[1] + h / 2;
  const yaw = p.rotY ?? 0;
  const area = sx * sz;
  const n = Math.max(1, Math.round((area / 70) * c.density));
  for (let i = 0; i < n; i++) {
    const [vx, vz] = boxPoint(p, c.range(-sx / 2 + 1.5, sx / 2 - 1.5), c.range(-sz / 2 + 1.5, sz / 2 - 1.5));
    // (the draws above always happen, so a box's roof keeps its furniture; off a prism's roof: skipped)
    const off = p.kind === 'prism' && !inFootprint(p, vx, vz, -1.5);
    if (off) {
      c.R();
      continue;
    }
    if (c.R() < 0.5) b.add(vents, place(chamferBox(c.range(1.2, 2.2), c.range(0.6, 1.1), c.range(1.2, 2.2), 0.06), [vx, top + 0.4, vz], yaw));
    else {
      b.add(stacks, place(chamferCylinder(0.35, 1.2, 0.04, 12), [vx, top + 0.6, vz]));
      b.add(stacks, place(cylinder(0.5, 0.5, 0.12, 12), [vx, top + 1.25, vz]));
    }
  }
  // skylight ridge along the long axis on big roofs
  if (skylight && p.kind === 'box' && Math.min(sx, sz) >= 7 && Math.max(sx, sz) >= 12) {
    const alongX = sx >= sz;
    const L = (alongX ? sx : sz) - 4;
    const ridge = new THREE.CylinderGeometry(0.01, 1.1, L, 3, 1);
    ridge.rotateZ(Math.PI / 2);
    if (!alongX) ridge.rotateY(Math.PI / 2);
    b.add(c.mat(skylight, 0.25), place(finish(ridge), [p.pos[0], top + 0.45, p.pos[2]], yaw));
  }
}

/** Grime, oil and stains on open floor of every level (a few per 100 m²); `sunk`: a stain on sunk floors. */
function floorWear(c: DressCtx, levels: readonly number[], wear: { grime: number; sunk?: { color: string; opacity: number } }): void {
  const a = c.a;
  const b = a.map.bounds;
  const grime = decalMaterial('multiply', '#000000', wear.grime);
  const stain = wear.sunk ? paintDecalMaterial(wear.sunk.color, wear.sunk.opacity) : null;
  const onLevel = (y: number): boolean => levels.some((l) => Math.abs(y - l) <= 0.3);
  const n = Math.round(((b.maxX - b.minX) * (b.maxZ - b.minZ) / 110) * c.density);
  let placed = 0;
  for (let i = 0; i < n * 4 && placed < n; i++) {
    const x = c.range(b.minX + 1, b.maxX - 1);
    const z = c.range(b.minZ + 1, b.maxZ - 1);
    // the floor under (x, z): the highest floor-level top there with nothing standing on it
    let y = -Infinity;
    for (const s of a.solids) if (hasFlatTop(s.prim) && onLevel(s.top) && s.top > y && insidePiece(s, x, z, -0.6)) y = s.top;
    if (y === -Infinity) continue;
    if (a.solids.some((s) => s.top > y + 0.2 && s.bottom < y + 2 && insidePiece(s, x, z, 0.6))) continue;
    if (a.keepClear.some((k) => Math.hypot(k.x - x, k.z - z) < k.r + 0.6)) continue;
    placed++;
    const r = c.R();
    const s = c.range(1.4, 3.8);
    const rot = c.range(0, 360);
    if (stain && levelOf(y) === 'sunk' && r < 0.45) c.decals.add(stain, place(decalQuad(s * 1.3, s, decalUV(DECAL.puddle)), [x, y + 0.016, z], rot));
    else if (r < 0.35) c.decals.add(grime, place(decalQuad(s, s, decalUV(DECAL.oil)), [x, y + 0.015, z], rot));
    else if (r < 0.7) c.decals.add(grime, place(decalQuad(s, s, decalUV(DECAL.grime)), [x, y + 0.015, z], rot));
    else if (r < 0.88) c.decals.add(grime, place(decalQuad(s * 0.8, s * 0.8, decalUV(DECAL.crack)), [x, y + 0.015, z], rot));
    else c.decals.add(grime, place(decalQuad(s * 1.3, s * 1.3, decalUV(DECAL.scorch)), [x, y + 0.015, z], rot));
  }
}
