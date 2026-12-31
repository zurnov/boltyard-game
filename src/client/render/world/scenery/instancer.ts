// Instanced scenery (Stage 11): every copy of a registry kind on the map (scenery/registry.ts)
// is drawn by one InstancedMesh per material part — e.g. all ten cars in four draw calls
// (plus their shadow pass) instead of four per car. Destructible copies are hidden per
// instance (zero matrix) when the sim destroys them; a copy the camera looks through is swapped
// for a stand-alone clone that can fade (fade.ts) and swapped back afterwards. Tintable parts
// get a per-instance colour from the catalog's tint list (stable per copy).

import * as THREE from 'three';
import { applyRobotFade } from '../fade';
import { SCENERY } from './catalog';
import { sceneryVisual, type SceneryVisual } from './registry';

export interface Placement {
  kind: string;
  /** Ground point. */
  pos: [number, number, number];
  /** Degrees. */
  rotY: number;
  /** Collider height (fits the model; 0 = native size). */
  height: number;
  /** Stable per-copy number (picks the tint). */
  seed: number;
}

interface Slot {
  kind: string;
  local: number;
  matrix: THREE.Matrix4;
  hidden: boolean;
  fade: THREE.Group | null;
}

const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);

export class SceneryInstances {
  readonly root = new THREE.Group();
  private readonly meshes = new Map<string, { visual: SceneryVisual; parts: THREE.InstancedMesh[] }>();
  private readonly slots: Slot[] = [];
  private readonly blinks: THREE.InstancedMesh[] = [];

  /** `shadows` false for decoration that should not cast (small or far). */
  constructor(placements: readonly Placement[], name = 'scenery', shadows = true) {
    this.root.name = name;
    const byKind = new Map<string, number[]>();
    placements.forEach((p, i) => {
      const l = byKind.get(p.kind) ?? [];
      l.push(i);
      byKind.set(p.kind, l);
    });
    for (const [kind, idx] of byKind) {
      const first = placements[idx[0]!]!;
      const visual = sceneryVisual(kind, first.height);
      const tints = SCENERY[kind]?.tints;
      const parts = visual.tpl.parts.map((part) => {
        const m = new THREE.InstancedMesh(part.geo, part.mat, idx.length);
        m.name = `${name}-${kind}`;
        m.castShadow = shadows && part.cast;
        m.receiveShadow = true;
        m.frustumCulled = true;
        if (part.blink) this.blinks.push(m);
        if (part.tint) {
          const base = new THREE.Color();
          idx.forEach((pi, j) => {
            const t = tints?.length ? tints[placements[pi]!.seed % tints.length]! : '#ffffff';
            m.setColorAt(j, base.set(t));
          });
          if (m.instanceColor) m.instanceColor.needsUpdate = true;
        }
        return m;
      });
      idx.forEach((pi, j) => {
        const p = placements[pi]!;
        const s = sceneryVisual(kind, p.height).scale;
        const mat = new THREE.Matrix4().compose(new THREE.Vector3(...p.pos), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), (p.rotY * Math.PI) / 180), new THREE.Vector3(s, s, s));
        for (const m of parts) m.setMatrixAt(j, mat);
        this.slots[pi] = { kind, local: j, matrix: mat, hidden: false, fade: null };
      });
      for (const m of parts) {
        m.instanceMatrix.needsUpdate = true;
        m.computeBoundingSphere();
        this.root.add(m);
      }
      this.meshes.set(kind, { visual, parts });
    }
  }

  get size(): number {
    return this.slots.length;
  }

  /** Which visual a kind ended up with ('model' | 'code'), for checks and the report. */
  sources(): Record<string, string> {
    const out: Record<string, string> = {};
    for (const [k, v] of this.meshes) out[k] = v.visual.source;
    return out;
  }

  private write(i: number): void {
    const s = this.slots[i];
    if (!s) return;
    const g = this.meshes.get(s.kind)!;
    const m = s.hidden || s.fade ? ZERO : s.matrix;
    for (const part of g.parts) {
      part.setMatrixAt(s.local, m);
      part.instanceMatrix.needsUpdate = true;
    }
  }

  setVisible(i: number, visible: boolean): void {
    const s = this.slots[i];
    if (!s || s.hidden === !visible) return;
    s.hidden = !visible;
    if (s.fade) s.fade.visible = visible;
    this.write(i);
  }

  isVisible(i: number): boolean {
    return !!this.slots[i] && !this.slots[i]!.hidden;
  }

  /** World bounding box of copy i (debris spawn). */
  box(i: number): THREE.Box3 {
    const s = this.slots[i]!;
    const g = this.meshes.get(s.kind)!;
    return g.visual.tpl.box.clone().applyMatrix4(s.matrix);
  }

  chunks(i: number): SceneryVisual['chunks'] {
    const s = this.slots[i];
    return s ? this.meshes.get(s.kind)!.visual.chunks : [];
  }

  /** Fade copy i (1 = solid: back to the instance). */
  fade(i: number, opacity: number): void {
    const s = this.slots[i];
    if (!s) return;
    if (opacity >= 0.999) {
      if (s.fade) {
        for (const c of s.fade.children) if (c instanceof THREE.Mesh && !this.isShared(c.material as THREE.Material)) (c.material as THREE.Material).dispose();
        this.root.remove(s.fade);
        s.fade = null;
        this.write(i);
      }
      return;
    }
    if (!s.fade) {
      const g = this.meshes.get(s.kind)!;
      const grp = new THREE.Group();
      grp.name = `fade-${s.kind}-${i}`;
      grp.matrixAutoUpdate = false;
      grp.matrix.copy(s.matrix);
      g.visual.tpl.parts.forEach((part, k) => {
        const mesh = new THREE.Mesh(part.geo, part.mat);
        // the faded copy keeps casting what the instance cast (its shadow must not vanish)
        mesh.castShadow = g.parts[k]!.castShadow;
        const col = g.parts[k]!.instanceColor;
        if (part.tint && col) {
          // the tint lives in the instance colour: give the clone its own tinted material
          const c = new THREE.Color().fromBufferAttribute(col, s.local);
          const m = (part.mat as THREE.MeshStandardMaterial).clone();
          m.color.multiply(c);
          mesh.material = m;
        }
        grp.add(mesh);
      });
      grp.visible = !s.hidden;
      s.fade = grp;
      this.root.add(grp);
      this.write(i);
    }
    applyRobotFade(s.fade, opacity);
  }

  update(time: number): void {
    const on = Math.sin(time * 5) > 0;
    for (const b of this.blinks) b.visible = on;
  }

  dispose(): void {
    for (const s of this.slots) if (s?.fade) for (const c of s.fade.children) if (c instanceof THREE.Mesh && c.material !== undefined) {
      const m = c.material as THREE.Material;
      if (!this.isShared(m)) m.dispose();
    }
    for (const g of this.meshes.values()) for (const m of g.parts) m.dispose();
    this.root.clear();
  }

  private isShared(m: THREE.Material): boolean {
    for (const g of this.meshes.values()) for (const p of g.visual.tpl.parts) if (p.mat === m) return true;
    return false;
  }
}
