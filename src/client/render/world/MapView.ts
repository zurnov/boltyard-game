// Static arena geometry from the same MapDef the sim uses for colliders. Each primitive
// becomes a bevelled piece with a triplanar painted material picked by its material tag and
// the map theme; pieces are merged per material. Liquids get animated surfaces; every solid
// piece gets a soft contact-shadow skirt on the ground around its footprint (laid over the
// terrain where a map has one, issue #90). The terrain itself is terrain/TerrainView.ts.

import * as THREE from 'three';
import { isInteriorPiece } from '../../../shared/maps/interiors';
import type { Face, InteriorDef, MapPrimitive } from '../../../shared/maps/types';
import { edgesOf, type MapAnalysis, type Piece } from './analysis';
import { CUTAWAY, liquidMaterial, worldMaterial } from './materials';
import { Batch, chamferBox, chamferCylinder, chamferPrism, convexHullGeometry, freezeStatic, place, rampGeometry, wrapPiece } from './shapes';
import type { LightBudget } from './lights';
import { LIQUIDS, surfaceFor } from './themes';
import { largeSurface, outOfBoundsGeometry } from './dressing/large/engine';
import { isThinOccluder } from '../../camera';
import { applyRobotFade } from './fade';
import { renderPrimitives } from './flushFaces';
import { terrainContains, terrainHeightAt } from '../../../shared/maps/terrain';
import { buildTerrainView } from './terrain/TerrainView';
import { drapeOnTerrain, zoneOf, type DrapedGeometry } from './terrain/drape';

function colorOf(a: MapAnalysis, p: MapPrimitive): string {
  return p.color ?? a.map.palette.materials[p.material] ?? '#9a948c';
}

export function primitiveGeometry(p: MapPrimitive, bevel: number): THREE.BufferGeometry {
  let g: THREE.BufferGeometry;
  if (p.kind === 'box') g = chamferBox(p.size[0], p.size[1], p.size[2], bevel);
  // big pillars and silos showed facets at 2× pixel density: segments grow with the radius
  else if (p.kind === 'cylinder') g = chamferCylinder(p.size[0] / 2, p.size[1], bevel, Math.max(24, Math.min(64, Math.round((p.size[0] / 2) * 28))));
  else if (p.kind === 'prism' && p.outline) g = chamferPrism(p.outline, p.size[1], bevel);
  else if (p.kind === 'convex' && p.hull) g = convexHullGeometry(p.hull);
  else g = rampGeometry(p.size);
  return place(g, p.pos, p.rotY ?? 0);
}

export class MapView {
  readonly root = new THREE.Group();
  /** Pillars, posts and short wall pieces: own meshes so the camera can fade them (camera.ts isThinOccluder; the default camera fades only the free-standing ones, the old one all). */
  private readonly thin = new Map<number, THREE.Mesh>();
  private readonly faded = new Set<number>();
  constructor(
    readonly analysis: MapAnalysis,
    private readonly lights: LightBudget,
  ) {
    this.root.name = 'map';
    const a = analysis;
    // colour variants of a surface merge into one mesh (Stage 11 draw-call budget)
    const merge = a.theme.id === 'blockout' || !!a.large;
    const batch = new Batch(true, true, merge);
    const floorBatch = new Batch(false, true, merge);
    // enterable houses: their walls and roofs draw with the cutaway materials (own batch)
    const houseBatch = new Batch(true, true, merge);
    const inHouse = (p: MapPrimitive): boolean => (a.map.interiors ?? []).some((r) => isInteriorPiece(a.map, p, r));
    // drawn from render copies with no two faces flush (flushFaces.ts); the colliders stay as they are
    const drawn = renderPrimitives(a.map.primitives);
    a.map.primitives.forEach((p, index) => {
      const liquid = a.liquids.find((l) => l.piece.prim === p);
      if (liquid) return;
      // a large map: surface by kind of piece, level and team, from the theme spec (dressing/large)
      const iron = a.large ? largeSurface(a, a.large, p) : null;
      const look = iron ? iron.look : surfaceFor(p.material, a.theme);
      const isFloor = a.floors.some((f) => f.prim === p);
      // big plates on floors and wide platform tops (not on grates, pads, rock or concrete)
      const plated = iron ? !!iron.plates : (look.style === 'plate' || look.style === 'panel' || look.style === 'tile') && (isFloor || p.size[0] * p.size[2] > 30);
      const mat = worldMaterial(look, iron?.color ?? colorOf(a, p), plated ? { plates: iron?.plates ?? [4, 2] } : {});
      // a decal draped over terrain (MapPrimitive.drape, #89): cut out of the terrain's own triangles, 4 cm up (#90)
      if (p.drape && a.terrain) {
        floorBatch.add(mat, drapedGeometry(drapeOnTerrain(a.terrain, zoneOf(p), 0.04)));
        return;
      }
      const thin = p.size[1] < 0.15;
      const bevel = thin ? 0 : Math.min(look.bevel, p.size[1] * 0.25);
      // (trunks and deck posts sit under canopies, and short house wall pieces are handled by
      // the cutaway: batched, not fadeable)
      if (!isFloor && !thin && p.solid !== false && isThinOccluder(p) && !(merge && /^(tree|post|house)$/.test(p.material)) && !inHouse(p)) {
        const mesh = new THREE.Mesh(primitiveGeometry(drawn[index]!, bevel), mat);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        mesh.name = `map-thin-${index}`;
        this.thin.set(index, mesh);
        this.root.add(mesh);
        return;
      }
      // (a large map's out-of-bounds mass that sticks out past the arena wall is cut at its outer face)
      const geo = (a.large && outOfBoundsGeometry(a, p)) || primitiveGeometry(drawn[index]!, bevel);
      (inHouse(p) ? houseBatch : isFloor || thin ? floorBatch : batch).add(mat, geo);
    });
    this.root.add(batch.build('map-solids'), floorBatch.build('map-floor'));
    // issue #90: the terrain, chunked and splat-blended, one draw call
    const terrain = buildTerrainView(a);
    if (terrain) this.root.add(terrain);
    if (houseBatch.size) this.root.add(houseBatch.build('map-houses', { cut: true }));
    this.buildLiquids();
    this.root.add(this.contactSkirts());
    // static: matrices composed once
    freezeStatic(this.root);
  }

  private cutRoom: InteriorDef | null = null;
  private cutK = 0;

  /**
   * Stage 11 cutaway: while the camera's robot is inside an enterable house, its roof and the
   * walls facing the camera (at most two) are not drawn above the window sills (materials.ts
   * CUTAWAY discards them); the other walls stay full height with their windows and doors.
   * Eases in and out over ~0.25 s so it reads as the house opening up rather than popping.
   */
  updateCutaway(room: InteriorDef | null, dt: number, cam: THREE.Vector3 | null = null, focus: readonly [number, number, number] | null = null): void {
    // moving straight from one interior into another: close the old one first, then open the new
    const switching = !!room && !!this.cutRoom && room !== this.cutRoom && this.cutK > 0.01;
    if (room && !switching) this.cutRoom = room;
    const want = room && !switching ? 1 : 0;
    this.cutK += (want - this.cutK) * (1 - Math.exp(-dt * 14));
    if (Math.abs(want - this.cutK) < 0.01) this.cutK = want;
    const r = this.cutRoom;
    const none = (lo: THREE.Vector3, hi: THREE.Vector3): void => {
      lo.set(1e9, 1e9, 1e9);
      hi.set(-1e9, -1e9, -1e9);
    };
    // the walls between the camera and the room
    const near: Face[] = [];
    if (r && cam) {
      const dx = cam.x < r.min[0] ? r.min[0] - cam.x : cam.x > r.max[0] ? cam.x - r.max[0] : 0;
      const dz = cam.z < r.min[1] ? r.min[1] - cam.z : cam.z > r.max[1] ? cam.z - r.max[1] : 0;
      if (dx > 0) near.push(cam.x < r.min[0] ? '-x' : '+x');
      if (dz > 0) near.push(cam.z < r.min[1] ? '-z' : '+z');
    }
    if (!r || this.cutK <= 0) {
      none(CUTAWAY.wallMin.value, CUTAWAY.wallMax.value);
      none(CUTAWAY.wall2Min.value, CUTAWAY.wall2Max.value);
      none(CUTAWAY.roofMin.value, CUTAWAY.roofMax.value);
      if (!room) this.cutRoom = null;
      return;
    }
    const k = this.cutK;
    const sill = (r.base ?? 0) + 1.3;
    const wallY = r.top + 4 + (sill - (r.top + 4)) * k;
    const roofY = r.top + 9 + (r.top - 0.3 - (r.top + 9)) * k;
    const boxes: [THREE.Vector3, THREE.Vector3][] = [
      [CUTAWAY.wallMin.value, CUTAWAY.wallMax.value],
      [CUTAWAY.wall2Min.value, CUTAWAY.wall2Max.value],
    ];
    if (focus && cam) {
      // Stage 12: cut what stands between the camera and the robot: per axis on which the
      // camera is off to one side, a box from the robot (0.3 m short of it) out past the shell
      // on the camera's side, as wide as the camera–robot span plus 3 m. Inner walls (hallway
      // walls, dividers, a tunnel's end wall) are cut too; walls beside or beyond the robot stay.
      const [fx, , fz] = focus;
      const zs: [number, number] = [Math.max(r.min[1] - 0.8, Math.min(cam.z, fz) - 3), Math.min(r.max[1] + 0.8, Math.max(cam.z, fz) + 3)];
      const xs: [number, number] = [Math.max(r.min[0] - 0.8, Math.min(cam.x, fx) - 3), Math.min(r.max[0] + 0.8, Math.max(cam.x, fx) + 3)];
      const spans: [number, number, number, number][] = [];
      if (Math.abs(cam.x - fx) > 1.5) spans.push(cam.x < fx ? [Math.min(r.min[0], cam.x) - 0.8, fx - 0.3, ...zs] : [fx + 0.3, Math.max(r.max[0], cam.x) + 0.8, ...zs]);
      if (Math.abs(cam.z - fz) > 1.5) spans.push(cam.z < fz ? [...xs, Math.min(r.min[1], cam.z) - 0.8, fz - 0.3] : [...xs, fz + 0.3, Math.max(r.max[1], cam.z) + 0.8]);
      boxes.forEach(([lo, hi], i) => {
        const b = spans[i];
        if (!b) return none(lo, hi);
        lo.set(b[0], wallY, b[2]);
        hi.set(b[1], r.top + 0.5, b[3]);
      });
    } else
      boxes.forEach(([lo, hi], i) => {
        const f = near[i];
        if (!f) return none(lo, hi);
        const [x0, x1] = f === '-x' ? [r.min[0] - 0.8, r.min[0] + 1.15] : f === '+x' ? [r.max[0] - 1.15, r.max[0] + 0.8] : [r.min[0] - 0.8, r.max[0] + 0.8];
        const [z0, z1] = f === '-z' ? [r.min[1] - 0.8, r.min[1] + 1.15] : f === '+z' ? [r.max[1] - 1.15, r.max[1] + 0.8] : [r.min[1] - 0.8, r.max[1] + 0.8];
        lo.set(x0, wallY, z0);
        hi.set(x1, r.top + 0.5, z1);
      });
    CUTAWAY.roofMin.value.set(r.min[0] - 1.25, roofY, r.min[1] - 1.25);
    CUTAWAY.roofMax.value.set(r.max[0] + 1.25, r.top + 12, r.max[1] + 1.25);
  }

  /** Fade pillars / posts listed as `p<index>` (others back to solid). */
  applyFades(fades: ReadonlyMap<string, number>): void {
    for (const i of this.faded) {
      if (fades.has(`p${i}`)) continue;
      const m = this.thin.get(i);
      if (m) applyRobotFade(m, 1);
      this.faded.delete(i);
    }
    for (const [key, v] of fades) {
      if (key[0] !== 'p') continue;
      const i = Number(key.slice(1));
      const m = this.thin.get(i);
      if (!m) continue;
      applyRobotFade(m, v);
      this.faded.add(i);
    }
  }

  private buildLiquids(): void {
    const a = this.analysis;
    const banks = new Batch(true, true);
    for (const { piece, kind } of a.liquids) {
      const p = piece.prim;
      const w = piece.hx * 2;
      const d = piece.hz * 2;
      const flow: [number, number] = d >= w ? [0, 1] : [1, 0];
      // a prism pool by its outline (local x/z; the shape is drawn in x/y, so z goes in as -y)
      const surf = p.kind === 'prism' && p.outline ? new THREE.ShapeGeometry(new THREE.Shape(p.outline.map(([x, z]) => new THREE.Vector2(x, -z)))) : new THREE.PlaneGeometry(w, d, 1, 1);
      surf.rotateX(-Math.PI / 2);
      const mesh = new THREE.Mesh(surf, liquidMaterial(kind, flow));
      mesh.position.set(piece.cx, piece.top + 0.01, piece.cz);
      mesh.rotation.y = piece.yaw;
      mesh.receiveShadow = kind !== 'molten' && kind !== 'coolant';
      mesh.renderOrder = 1;
      this.root.add(mesh);
      // Basin under the surface (dark walls if the pool is raised / visible through water).
      const basinH = Math.max(0.05, p.size[1] - 0.02);
      const L = LIQUIDS[kind];
      const basinMat = worldMaterial(surfaceFor('rock', a.theme), new THREE.Color(L.deep).multiplyScalar(0.6).getStyle());
      banks.add(basinMat, place(wrapPiece(p, 0, basinH, 0), [piece.cx, piece.top - 0.01 - basinH / 2, piece.cz], p.rotY ?? 0));
      // Glow light over hot liquids (one per ~12 m of length).
      if (L.glow > 0.5) {
        const len = Math.max(w, d);
        const n = Math.max(1, Math.round(len / 14));
        for (let i = 0; i < n; i++) {
          const t = (i + 0.5) / n - 0.5;
          const lx = flow[0] ? t * w : 0;
          const lz = flow[1] ? t * d : 0;
          const c = Math.cos(piece.yaw);
          const s = Math.sin(piece.yaw);
          this.lights.request({
            color: L.shallow,
            intensity: 7,
            distance: 10,
            pos: [piece.cx + lx * c + lz * s, piece.top + 1.2, piece.cz - lx * s + lz * c],
            priority: 3,
            flicker: 0.25,
          });
        }
      }
    }
    this.root.add(banks.build('liquid-basins'));
  }

  /** Dark soft gradient skirts on the ground around solid pieces (fake ambient occlusion). */
  private contactSkirts(): THREE.Mesh {
    const a = this.analysis;
    const pos: number[] = [];
    const col: number[] = [];
    const quad = (p0: number[], p1: number[], p2: number[], p3: number[], a0: number, a1: number): void => {
      // p0,p1 inner edge (alpha a0); p3,p2 outer edge (alpha a1)
      for (const [p, al] of [
        [p0, a0], [p1, a0], [p2, a1],
        [p0, a0], [p2, a1], [p3, a1],
      ] as [number[], number][]) {
        pos.push(p[0]!, p[1]!, p[2]!);
        col.push(0, 0, 0, al);
      }
    };
    const bd = a.map.bounds;
    const t = a.terrain;
    /**
     * A piece standing in the terrain (its bottom at or under the ground there): its skirt lies on
     * the ground, in short pieces 4 cm up (issue #90); otherwise its skirt is flat at its bottom.
     */
    const onTerrain = (pc: Piece): boolean => !!t && terrainContains(t, pc.cx, pc.cz) && pc.bottom <= terrainHeightAt(t, pc.cx, pc.cz) + 0.3;
    const ground = (x: number, z: number): number => terrainHeightAt(t!, x, z) + 0.04;
    /** quad() over the terrain: split along and across so it follows the ground. */
    const drapedQuad = (p0: number[], p1: number[], p2: number[], p3: number[], a0: number, a1: number): void => {
      const along = Math.max(1, Math.ceil(Math.hypot(p1[0]! - p0[0]!, p1[2]! - p0[2]!) / t!.cell));
      const across = 2;
      const at = (u: number, v: number): number[] => {
        const x = p0[0]! + (p1[0]! - p0[0]!) * u + (p3[0]! - p0[0]! + (p2[0]! - p1[0]! - (p3[0]! - p0[0]!)) * u) * v;
        const z = p0[2]! + (p1[2]! - p0[2]!) * u + (p3[2]! - p0[2]! + (p2[2]! - p1[2]! - (p3[2]! - p0[2]!)) * u) * v;
        return [x, ground(x, z), z];
      };
      for (let i = 0; i < along; i++)
        for (let j = 0; j < across; j++) {
          const u0 = i / along, u1 = (i + 1) / along, v0 = j / across, v1 = (j + 1) / across;
          quad(at(u0, v0), at(u1, v0), at(u1, v1), at(u0, v1), a0 + (a1 - a0) * v0, a0 + (a1 - a0) * v1);
        }
    };
    const skirt = (pc: Piece, width: number, strength: number): void => {
      const y = pc.bottom + 0.012;
      const q = onTerrain(pc) ? drapedQuad : quad;
      for (const e of edgesOf(pc, y)) {
        // a large map: no skirt beyond the arena wall (an out-of-bounds mass turned across a
        // corner drew its outline on the far ground there)
        const mx = (e.a[0] + e.b[0]) / 2;
        const mz = (e.a[1] + e.b[1]) / 2;
        // (nor on a terrain map, whose ground is drawn only to inside the walls)
        if ((a.large || t) && (mx < bd.minX || mx > bd.maxX || mz < bd.minZ || mz > bd.maxZ)) continue;
        const o = width;
        // extend the outer edge along the edge direction so corners overlap softly
        const dx = e.b[0] - e.a[0];
        const dz = e.b[1] - e.a[1];
        const len = Math.hypot(dx, dz) || 1;
        const tx = (dx / len) * o * 0.7;
        const tz = (dz / len) * o * 0.7;
        q(
          [e.a[0], y, e.a[1]],
          [e.b[0], y, e.b[1]],
          [e.b[0] + e.n[0] * o + tx, y, e.b[1] + e.n[1] * o + tz],
          [e.a[0] + e.n[0] * o - tx, y, e.a[1] + e.n[1] * o - tz],
          strength,
          0,
        );
      }
    };
    for (const pc of [...a.perimeterWalls, ...a.innerWalls, ...a.platforms, ...a.blocks]) {
      if (pc.prim.navIgnore || (!onTerrain(pc) && pc.bottom > a.floorY + 6)) continue;
      // (in the terrain: the height that shows above the ground)
      const h = pc.top - (onTerrain(pc) ? Math.max(pc.bottom, terrainHeightAt(t!, pc.cx, pc.cz)) : pc.bottom);
      if (h < 0.25) continue;
      skirt(pc, Math.min(1.6, 0.5 + h * 0.3), Math.min(0.55, 0.25 + h * 0.06));
    }
    for (const pc of a.cylinders) {
      const y = pc.bottom + 0.012;
      const q = onTerrain(pc) ? drapedQuad : quad;
      const r0 = pc.hx;
      const r1 = pc.hx + Math.min(1.4, 0.4 + (pc.top - pc.bottom) * 0.25);
      for (let i = 0; i < 20; i++) {
        const t0 = (i / 20) * Math.PI * 2;
        const t1 = ((i + 1) / 20) * Math.PI * 2;
        q(
          [pc.cx + Math.cos(t0) * r0, y, pc.cz + Math.sin(t0) * r0],
          [pc.cx + Math.cos(t1) * r0, y, pc.cz + Math.sin(t1) * r0],
          [pc.cx + Math.cos(t1) * r1, y, pc.cz + Math.sin(t1) * r1],
          [pc.cx + Math.cos(t0) * r1, y, pc.cz + Math.sin(t0) * r1],
          0.45,
          0,
        );
      }
    }
    for (const pc of a.ramps) {
      // only along the two long sides
      const es = edgesOf(pc, pc.bottom + 0.012).filter((_, i) => i % 2 === 1);
      const q = onTerrain(pc) ? drapedQuad : quad;
      for (const e of es) {
        const y = e.y;
        q([e.a[0], y, e.a[1]], [e.b[0], y, e.b[1]], [e.b[0] + e.n[0] * 0.8, y, e.b[1] + e.n[1] * 0.8], [e.a[0] + e.n[0] * 0.8, y, e.a[1] + e.n[1] * 0.8], 0.3, 0);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 4));
    const m = new THREE.Mesh(
      g,
      new THREE.MeshBasicMaterial({ color: 0x000000, vertexColors: true, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }),
    );
    m.name = 'contact-skirts';
    m.renderOrder = 1;
    m.matrixAutoUpdate = false;
    return m;
  }

  dispose(): void {
    this.cutK = 0;
    this.updateCutaway(null, 0); // never leave a cut box behind for the garage scene
    this.root.traverse((o) => {
      if (o instanceof THREE.Mesh) o.geometry.dispose();
      // the terrain's own material and splat texture (terrain/TerrainView.ts)
      (o.userData.dispose as (() => void) | undefined)?.();
    });
  }
}

/** A draped decal (drape.ts) as a batch piece: flat white vertex colour, no contact shading. */
function drapedGeometry(d: DrapedGeometry): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(d.positions, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(d.normals, 3));
  g.setIndex(new THREE.BufferAttribute(d.index, 1));
  const flat = g.toNonIndexed();
  g.dispose();
  const n = flat.getAttribute('position').count;
  flat.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(n * 3).fill(1), 3));
  flat.setAttribute('aLift', new THREE.Float32BufferAttribute(new Float32Array(n).fill(2), 1));
  return flat;
}
