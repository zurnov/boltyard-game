// Every destructible prop of a map merged into one mesh per material (instead of a few meshes
// per prop). A prop that breaks (or is faded by the camera, which then draws the prop's own
// mesh) is hidden by collapsing its vertices in the merged buffers; a rebuilt prop gets them back.

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

interface Range {
  mesh: THREE.Mesh;
  start: number;
  count: number;
}

export class PropBatch {
  readonly root = new THREE.Group();
  private readonly parts = new Map<THREE.Material, { prop: number; geo: THREE.BufferGeometry; cast: boolean }[]>();
  private readonly ranges = new Map<number, Range[]>();
  private readonly rest = new Map<THREE.Mesh, Float32Array>();
  private readonly hidden = new Set<number>();

  constructor() {
    this.root.name = 'props-merged';
  }

  /** Add prop `index`'s meshes (world transforms) under `obj`, except `skip`. Call before build(). */
  add(index: number, obj: THREE.Object3D, skip: THREE.Object3D[] = []): void {
    obj.updateMatrixWorld(true);
    obj.traverse((o) => {
      if (!(o instanceof THREE.Mesh) || Array.isArray(o.material) || skip.includes(o)) return;
      let g = (o.geometry as THREE.BufferGeometry).clone().applyMatrix4(o.matrixWorld);
      if (g.index) g = g.toNonIndexed();
      const list = this.parts.get(o.material) ?? [];
      list.push({ prop: index, geo: g, cast: o.castShadow });
      this.parts.set(o.material, list);
    });
  }

  build(): void {
    for (const [mat, list] of this.parts) {
      const names = Object.keys(list[0]!.geo.attributes).filter((k) => list.every((p) => p.geo.getAttribute(k)));
      for (const p of list) for (const k of Object.keys(p.geo.attributes)) if (!names.includes(k)) p.geo.deleteAttribute(k);
      const merged = mergeGeometries(
        list.map((p) => p.geo),
        false,
      );
      if (!merged) continue;
      const mesh = new THREE.Mesh(merged, mat);
      mesh.castShadow = list.some((p) => p.cast);
      mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false;
      this.root.add(mesh);
      let start = 0;
      for (const p of list) {
        const count = p.geo.getAttribute('position').count;
        const r = this.ranges.get(p.prop) ?? [];
        r.push({ mesh, start, count });
        this.ranges.set(p.prop, r);
        start += count;
        p.geo.dispose();
      }
      this.rest.set(mesh, (merged.getAttribute('position').array as Float32Array).slice());
    }
    this.parts.clear();
  }

  /** Show or hide prop `index` in the merged meshes. */
  setVisible(index: number, visible: boolean): void {
    if (visible === !this.hidden.has(index)) return;
    if (visible) this.hidden.delete(index);
    else this.hidden.add(index);
    for (const r of this.ranges.get(index) ?? []) {
      const pos = r.mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
      const arr = pos.array as Float32Array;
      if (visible) arr.set(this.rest.get(r.mesh)!.subarray(r.start * 3, (r.start + r.count) * 3), r.start * 3);
      else arr.fill(0, r.start * 3, (r.start + r.count) * 3);
      pos.addUpdateRange(r.start * 3, r.count * 3);
      pos.needsUpdate = true;
    }
  }

  dispose(): void {
    for (const c of this.root.children) (c as THREE.Mesh).geometry.dispose();
  }
}
