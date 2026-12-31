// Accent lights. Point lights are expensive in forward rendering (every lit pixel of every
// material evaluates each one, with no range limit), so map pieces and dressing only *request*
// them and none is created: the strongest requests, spread out, are baked into additive glow
// pools on the floor below them (one merged decal mesh per colour), on top of the glow sprites,
// emissive bulbs and floor decals the dressing already draws for every lamp.

import * as THREE from 'three';
import { decalMaterial } from './materials';
import { Batch, decalQuad, place } from './shapes';
import { DECAL, decalUV } from './textures';

export interface LightRequest {
  color: string;
  intensity: number;
  distance: number;
  pos: [number, number, number];
  /** Higher wins. */
  priority: number;
  /** 0..1 flicker amplitude. */
  flicker?: number;
}

/** How many requests get a baked pool (High used to light four for real). */
const POOLS = 4;

export class LightBudget {
  readonly requests: LightRequest[] = [];

  request(r: LightRequest): void {
    this.requests.push(r);
  }

  /**
   * Bake the strongest requests (never two within 8 m of each other) into glow pools under
   * `parent`. `floorAt(x, z, belowY)` gives the floor height under a light.
   */
  build(parent: THREE.Object3D, floorAt: (x: number, z: number, belowY: number) => number): void {
    const sorted = [...this.requests].sort((a, b) => b.priority - a.priority);
    const kept: LightRequest[] = [];
    for (const r of sorted) {
      if (kept.length >= POOLS) break;
      if (kept.some((k) => Math.hypot(k.pos[0] - r.pos[0], k.pos[2] - r.pos[2]) < 8)) continue;
      kept.push(r);
    }
    if (!kept.length) return;
    const pools = new Batch(false, false);
    for (const r of kept) {
      const [x, y, z] = r.pos;
      const fy = floorAt(x, z, y);
      // a point light with this range and height lights roughly a disc of ~1.2 × its range
      const size = r.distance * 1.2;
      const strength = Math.min(0.45, (0.05 * r.intensity) / Math.max(1, (y - fy) * 0.5));
      pools.add(decalMaterial('glow', r.color, 1), place(decalQuad(size, size, decalUV(DECAL.softShadow), undefined, strength), [x, fy + 0.035, z]));
    }
    const g = pools.build('light-pools');
    for (const m of g.children) m.renderOrder = 2;
    parent.add(g);
  }

  update(_time: number): void {
    // baked: nothing animates (kept for the WorldView contract)
  }
}
