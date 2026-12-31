// Canyon rock shared by the large `canyon` theme (dressing/large/themes/canyon.ts): boulders
// and the sandstone beds of its cliffs. (What is left of the old small Gulch map's dressing.)

import * as THREE from 'three';
import { ConvexGeometry } from 'three/addons/geometries/ConvexGeometry.js';
import { finish } from '../shapes';

/** A flattened convex boulder (local origin at its base centre). */
export function boulder(R: () => number, w: number, h: number, d: number, n = 14): THREE.BufferGeometry {
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i < n; i++) {
    const a = R() * Math.PI * 2;
    const t = R();
    const r = (0.6 + R() * 0.4) * (1 - 0.55 * t * t);
    pts.push(new THREE.Vector3(Math.cos(a) * r * w * 0.5, t * h, Math.sin(a) * r * d * 0.5));
  }
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 + R();
    pts.push(new THREE.Vector3(Math.cos(a) * w * 0.5, 0, Math.sin(a) * d * 0.5));
  }
  return finish(new ConvexGeometry(pts), { edgeBoost: 0.12 });
}

// ------------------------------------------------------------------ strata

/**
 * Sandstone beds shared by the canyon theme's cliff faces and the canyon beyond them, so the
 * layers run on at the same heights everywhere: thick soft red beds that weather back, thin
 * hard pale beds that stand out as ledges, ochre between.
 */
export const STRATA_COLORS = ['#b9653f', '#e6caa2', '#cf9358', '#a5533a', '#dcb488', '#c47a4c'];
/** Hardness per colour: hard beds protrude, soft ones recess. */
export const STRATA_HARD = [0.15, 1, 0.55, 0.05, 0.85, 0.35];
let bands: [number, number, number][] | null = null;
export function strataBands(): [number, number, number][] {
  if (bands) return bands;
  let seed = 0x5eed;
  const R = (): number => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const order = [0, 1, 2, 3, 4, 0, 2, 5, 1, 3, 2, 4, 0, 5, 1, 2, 3, 4, 0, 2, 1, 5];
  bands = [];
  let y = -9;
  for (let k = 0; y < 60; k++) {
    const col = order[k % order.length]!;
    const hard = STRATA_HARD[col]!;
    const t = hard > 0.8 ? 0.35 + R() * 0.5 : hard < 0.2 ? 1.2 + R() * 1.4 : 0.8 + R() * 1.0;
    bands.push([y, y + t, col]);
    y += t;
  }
  return bands;
}
