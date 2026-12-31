// The static world for the near sun shadow (shadow pass): every static caster's triangles, in world
// space, clipped at the lines of a square grid in the light's own space (cells line up with the
// near shadow box: a box of side 2 × cell overlaps at most 3 × 3 of them) and merged per cell,
// whatever source they came from: one position-only mesh per cell on the layer only the near
// light's shadow camera sees. select() shows exactly the cells the near box overlaps (three's own
// sphere culling would draw ~4× the area). The near
// map then draws a handful of calls for the static world around the player, whatever the
// world's own batching (whole-map shadow meshes, prop batches, instanced scenery).

import * as THREE from 'three';
import type { LightBasis } from './shadowPlan';

interface Source {
  version: number;
  visible: boolean;
  /** cell key → flat triangle positions */
  cells: Map<string, number[]>;
  seen: boolean;
}

const _a = new THREE.Vector3();

/** Sutherland–Hodgman: keep the part of polygon `pts` where sign × (p[axis] − at) ≥ 0 (vertices: x, y, z, lightX, lightY). */
function clip(pts: number[][], axis: number, at: number, sign: number): number[][] {
  const out: number[][] = [];
  for (let k = 0; k < pts.length; k++) {
    const a = pts[k]!;
    const b = pts[(k + 1) % pts.length]!;
    const da = sign * (a[axis]! - at);
    const db = sign * (b[axis]! - at);
    if (da >= 0) out.push(a);
    if ((da >= 0) !== (db >= 0)) {
      const t = da / (da - db);
      out.push(a.map((v, q) => v + (b[q]! - v) * t));
    }
  }
  return out;
}
/** Triangles cut between checks of the deadline (a background cut, StaticTiles.add). */
const CUT_STEP = 2048;

export class StaticTiles {
  readonly root = new THREE.Group();
  private readonly sources = new Map<THREE.Object3D, Source>();
  private readonly meshes = new Map<string, THREE.Mesh>();
  private readonly dirtyCells = new Set<string>();
  private readonly material = new THREE.MeshBasicMaterial({ colorWrite: false });
  /** Sources being cut across frames (add() with a deadline): the cut so far and how to go on. */
  private readonly jobs = new Map<THREE.Object3D, { version: number; cells: Map<string, number[]>; steps: Generator<void, void>; seen: boolean }>();
  /** A source this frame stopped at its deadline before it was cut whole. */
  private missed = false;
  private wasComplete = false;

  constructor(
    private readonly layer: number,
    private basis: LightBasis,
    private cell: number,
  ) {
    this.root.name = 'near-shadow-tiles';
    this.root.matrixAutoUpdate = false;
  }

  /** A new light direction or cell size: everything is cut again. */
  reset(basis: LightBasis, cell: number): void {
    this.basis = basis;
    this.cell = cell;
    for (const m of this.meshes.values()) {
      m.removeFromParent();
      m.geometry.dispose();
    }
    this.meshes.clear();
    this.sources.clear();
    this.jobs.clear();
    this.dirtyCells.clear();
    this.wasComplete = false;
  }

  /** Free the cell meshes (a set of tiles replaced by one cut for another box size). */
  dispose(): void {
    this.reset(this.basis, this.cell);
    this.root.removeFromParent();
  }

  /** Start of a frame's traversal. */
  begin(): void {
    for (const s of this.sources.values()) s.seen = false;
    for (const j of this.jobs.values()) j.seen = false;
    this.missed = false;
  }

  /**
   * A static caster this frame; its triangles are cut again when `version` changes. `deadline`
   * (a performance.now() time): stop cutting there and carry on in the next frame's add() (a set
   * of tiles cut in the background, SunShadows); the source joins the tiles once it is cut whole.
   */
  add(src: THREE.Mesh, visible: boolean, version: number, deadline = Infinity): void {
    let s = this.sources.get(src);
    if (s && s.version === version) {
      s.seen = true;
      if (s.visible !== visible) {
        s.visible = visible;
        for (const k of s.cells.keys()) this.dirtyCells.add(k);
      }
      return;
    }
    let job = this.jobs.get(src);
    if (!job || job.version !== version) {
      const cells = new Map<string, number[]>();
      job = { version, cells, steps: this.cutSteps(src, cells), seen: true };
      this.jobs.set(src, job);
    }
    job.seen = true;
    while (!job.steps.next().done)
      if (performance.now() > deadline) {
        this.missed = true;
        return;
      }
    this.jobs.delete(src);
    if (s) for (const k of s.cells.keys()) this.dirtyCells.add(k);
    s = { version, visible, cells: job.cells, seen: true };
    this.sources.set(src, s);
    for (const k of s.cells.keys()) this.dirtyCells.add(k);
  }

  /** Side of a cell, metres (half the near box side it was cut for). */
  get cellSize(): number {
    return this.cell;
  }

  /** True after a frame (begin … end) in which every source given to add() was cut whole. */
  get complete(): boolean {
    return this.wasComplete;
  }

  /** Show only the cells overlapping the light-space square centre (cx, cy), half side `half`. */
  select(cx: number, cy: number, half: number): void {
    const c = this.cell;
    for (const m of this.meshes.values()) {
      const [i, j] = m.userData.cell as [number, number];
      m.visible = i * c < cx + half && (i + 1) * c > cx - half && j * c < cy + half && (j + 1) * c > cy - half;
    }
  }

  /** All of a source's triangles (world space), as cut. */
  positionsOf(src: THREE.Object3D): Float32Array {
    const s = this.sources.get(src);
    if (!s) return new Float32Array(0);
    let n = 0;
    for (const l of s.cells.values()) n += l.length;
    const arr = new Float32Array(n);
    let o = 0;
    for (const l of s.cells.values()) for (let i = 0; i < l.length; i++) arr[o++] = l[i]!;
    return arr;
  }

  /** End of the traversal: sources not seen are dropped, changed cells rebuilt. */
  end(): void {
    for (const [src, j] of this.jobs) if (!j.seen) this.jobs.delete(src);
    this.wasComplete = !this.missed;
    for (const [src, s] of this.sources)
      if (!s.seen) {
        for (const k of s.cells.keys()) this.dirtyCells.add(k);
        this.sources.delete(src);
      }
    if (!this.dirtyCells.size) return;
    for (const key of this.dirtyCells) {
      let n = 0;
      for (const s of this.sources.values()) if (s.visible) n += s.cells.get(key)?.length ?? 0;
      let mesh = this.meshes.get(key);
      if (!n) {
        if (mesh) {
          mesh.removeFromParent();
          mesh.geometry.dispose();
          this.meshes.delete(key);
        }
        continue;
      }
      const arr = new Float32Array(n);
      let o = 0;
      for (const s of this.sources.values()) {
        const list = s.visible ? s.cells.get(key) : undefined;
        if (!list) continue;
        for (let i = 0; i < list.length; i++) arr[o++] = list[i]!;
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(arr, 3));
      geo.computeBoundingSphere();
      if (!mesh) {
        mesh = new THREE.Mesh(geo, this.material);
        mesh.name = `tile ${key}`;
        mesh.layers.set(this.layer);
        mesh.castShadow = true;
        mesh.receiveShadow = false;
        mesh.matrixAutoUpdate = false;
        mesh.frustumCulled = false;
        mesh.userData.nearShadowTile = true;
        mesh.userData.cell = key.split(',').map(Number);
        this.meshes.set(key, mesh);
        this.root.add(mesh);
        mesh.updateMatrixWorld();
      } else {
        mesh.geometry.dispose();
        mesh.geometry = geo;
      }
    }
    this.dirtyCells.clear();
  }

  /** Cut a source's triangles into `cells`, pausing every CUT_STEP triangles (a cut can span frames). */
  private *cutSteps(src: THREE.Mesh, cells: Map<string, number[]>): Generator<void, void> {
    src.updateWorldMatrix(true, false);
    const pos = src.geometry.getAttribute('position') as THREE.BufferAttribute | undefined;
    if (!pos) return;
    const index = src.geometry.index;
    const n = index ? index.count : pos.count;
    const inst = (src as THREE.InstancedMesh).isInstancedMesh ? (src as THREE.InstancedMesh) : null;
    const count = inst ? inst.count : 1;
    const { x: bx, y: by } = this.basis;
    // own matrices: another source's cut may run while this one is paused
    const m = new THREE.Matrix4();
    const im = new THREE.Matrix4();
    let tris = 0;
    for (let k = 0; k < count; k++) {
      if (inst) {
        inst.getMatrixAt(k, im);
        if (Math.abs(im.determinant()) < 1e-12) continue; // hidden instance (zero matrix)
        m.multiplyMatrices(src.matrixWorld, im);
      } else m.copy(src.matrixWorld);
      for (let t = 0; t + 2 < n; t += 3) {
        if (++tris % CUT_STEP === 0) yield;
        const poly: number[][] = [];
        let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
        for (let j = 0; j < 3; j++) {
          _a.fromBufferAttribute(pos, index ? index.getX(t + j) : t + j).applyMatrix4(m);
          const lx = _a.x * bx[0] + _a.y * bx[1] + _a.z * bx[2];
          const ly = _a.x * by[0] + _a.y * by[1] + _a.z * by[2];
          poly.push([_a.x, _a.y, _a.z, lx, ly]);
          x0 = Math.min(x0, lx);
          x1 = Math.max(x1, lx);
          y0 = Math.min(y0, ly);
          y1 = Math.max(y1, ly);
        }
        const i0 = Math.floor(x0 / this.cell), i1 = Math.floor(x1 / this.cell);
        const j0 = Math.floor(y0 / this.cell), j1 = Math.floor(y1 / this.cell);
        for (let i = i0; i <= i1; i++)
          for (let j = j0; j <= j1; j++) {
            // the part of the triangle inside cell (i, j): clipped by its four lines (light-space x, y)
            let pts = poly;
            if (i0 !== i1) pts = clip(clip(pts, 3, i * this.cell, 1), 3, (i + 1) * this.cell, -1);
            if (j0 !== j1) pts = clip(clip(pts, 4, j * this.cell, 1), 4, (j + 1) * this.cell, -1);
            if (pts.length < 3) continue;
            const key = `${i},${j}`;
            let list = cells.get(key);
            if (!list) cells.set(key, (list = []));
            for (let k = 1; k + 1 < pts.length; k++) {
              const p0 = pts[0]!, p1 = pts[k]!, p2 = pts[k + 1]!;
              list.push(p0[0]!, p0[1]!, p0[2]!, p1[0]!, p1[1]!, p1[2]!, p2[0]!, p2[1]!, p2[2]!);
            }
          }
      }
    }
  }
}
