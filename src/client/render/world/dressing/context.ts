// Shared state for set-dressing generators: batches (merged per material), the light
// budget, animation hooks and the theme kit (colours of dressing elements).

import * as THREE from 'three';
import type { MapAnalysis } from '../analysis';
import type { LightBudget } from '../lights';
import { paintMaterial } from '../materials';
import { Batch } from '../shapes';
import { hashString, rng } from '../textures';
import type { BuiltinThemeId } from '../themes';

export interface Kit {
  metal: string;
  dark: string;
  trim: string;
  accent: string;
  pipe: string;
  pipe2: string;
  lamp: string;
  wallCap: string;
  ground: string;
}

/** Kits of the built-in themes a map is dressed with (large-map themes carry their own). */
export const KITS: Partial<Record<BuiltinThemeId, Kit>> & { default: Kit } = {
  testyard: { metal: '#8a8a5c', dark: '#35332c', trim: '#ffd23a', accent: '#e8462e', pipe: '#6f7b5a', pipe2: '#9a8f74', lamp: '#fff0c8', wallCap: '#77756c', ground: '#4a4440' },
  blockout: { metal: '#9aa0a8', dark: '#3a3f46', trim: '#ece8de', accent: '#ffd23f', pipe: '#8d939b', pipe2: '#8d939b', lamp: '#fff0c8', wallCap: '#8d939b', ground: '#b4b9bf' },
  default: { metal: '#8b8f96', dark: '#34363c', trim: '#f2c03c', accent: '#e85a2e', pipe: '#b07a4a', pipe2: '#7d8790', lamp: '#ffd38a', wallCap: '#6d6a66', ground: '#6a5a4c' },
};

export type AnimFn = (time: number, dt: number) => void;

export class DressCtx {
  /** Arena-level dressing: casts and receives shadows. */
  readonly near = new Batch(true, true);
  /** Background structures: no shadow casting. */
  readonly far = new Batch(false, false);
  /** Decals (transparent, no shadows). */
  readonly decals = new Batch(false, false);
  readonly root = new THREE.Group();
  readonly anims: AnimFn[] = [];
  /** Spinning parts (world-space geometry, hub, axis, rad/s): merged and turned in the shader. */
  readonly spinners: { mat: THREE.Material; geo: THREE.BufferGeometry; center: THREE.Vector3; axis: THREE.Vector3; speed: number }[] = [];
  readonly R: () => number;
  readonly kit: Kit;

  constructor(
    readonly a: MapAnalysis,
    readonly lights: LightBudget,
    readonly density: number,
  ) {
    this.R = rng(hashString(a.map.id) ^ 0x9e3779b9);
    // large-map themes carry their own kit (dressing/large/spec.ts)
    this.kit = a.large?.kit ?? KITS[a.theme.id as BuiltinThemeId] ?? KITS.default;
  }

  mat(color: string, roughness = 0.7): THREE.MeshStandardMaterial {
    return paintMaterial(color, roughness);
  }

  /** Random in [lo, hi). */
  range(lo: number, hi: number): number {
    return lo + (hi - lo) * this.R();
  }

  pick<T>(list: readonly T[]): T {
    return list[Math.floor(this.R() * list.length)]!;
  }

  /** Probability gate scaled by quality density. */
  chance(p: number): boolean {
    return this.R() < p * this.density;
  }

  /**
   * Add an object; with `anim`, an animated one (keeps updating its matrix and casts its own
   * shadow; the rest of the dressing is frozen once built and casts through one shadow-only
   * mesh). `shadowStill`: the motion is too small to see in its shadow (swaying leaves, signal
   * arms), so it casts through the shared mesh too.
   */
  add(o: THREE.Object3D, anim?: AnimFn, shadowStill = false): void {
    this.root.add(o);
    if (anim) {
      this.anims.push(anim);
      o.userData.animated = true;
      o.userData.shadowStill = shadowStill;
      if (!o.name) o.name = 'animated';
    }
  }
}

/** Yaw (degrees) that turns local +Z to face direction n (xz). */
export function yawToward(n: [number, number]): number {
  return (Math.atan2(n[0], n[1]) * 180) / Math.PI;
}
