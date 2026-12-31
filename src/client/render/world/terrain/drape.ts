// Decals draped over terrain (issue #90): a rectangle (a slow or hazard zone, MapPrimitive.drape)
// cut out of the terrain's own triangles (terrainTriangles' split) and lifted a few centimetres,
// so it lies on the ground everywhere. Pure, no three.js; MapView draws the result with the
// decal's ordinary surface.

import type { BakedTerrain } from '../../../../shared/maps/terrain';
import type { MapPrimitive } from '../../../../shared/maps/types';

/** A rectangle laid over the terrain (a slow or hazard zone): the splat (splat.ts) darkens the ground round it too. */
export interface DrapeZone {
  cx: number;
  cz: number;
  hx: number;
  hz: number;
  /** Radians, MapPrimitive rotY convention. */
  yaw: number;
}

export interface DrapedGeometry {
  positions: Float32Array;
  normals: Float32Array;
  index: Uint32Array;
}

/** The rectangle of a draped primitive (MapPrimitive.drape). */
export function zoneOf(p: MapPrimitive): DrapeZone {
  return { cx: p.pos[0], cz: p.pos[2], hx: p.size[0] / 2, hz: p.size[2] / 2, yaw: ((p.rotY ?? 0) * Math.PI) / 180 };
}

type Point = [number, number, number];

/** The part of the terrain under a turned rectangle, `lift` m above it (off-grid parts left out). */
export function drapeOnTerrain(t: BakedTerrain, zone: DrapeZone, lift: number): DrapedGeometry {
  const { cols, rows, cell, heights: h } = t;
  const stride = cols + 1;
  const c = Math.cos(zone.yaw);
  const s = Math.sin(zone.yaw);
  // local frame of the rectangle: lx = dx·cos − dz·sin, lz = dx·sin + dz·cos
  const lx = (p: Point): number => (p[0] - zone.cx) * c - (p[2] - zone.cz) * s;
  const lz = (p: Point): number => (p[0] - zone.cx) * s + (p[2] - zone.cz) * c;
  const planes: ((p: Point) => number)[] = [(p) => zone.hx - lx(p), (p) => zone.hx + lx(p), (p) => zone.hz - lz(p), (p) => zone.hz + lz(p)];
  const ex = Math.abs(zone.hx * c) + Math.abs(zone.hz * s);
  const ez = Math.abs(zone.hx * s) + Math.abs(zone.hz * c);
  const c0 = Math.max(0, Math.floor((zone.cx - ex - t.origin[0]) / cell));
  const c1 = Math.min(cols - 1, Math.floor((zone.cx + ex - t.origin[0]) / cell));
  const r0 = Math.max(0, Math.floor((zone.cz - ez - t.origin[1]) / cell));
  const r1 = Math.min(rows - 1, Math.floor((zone.cz + ez - t.origin[1]) / cell));
  const pos: number[] = [];
  const nor: number[] = [];
  const idx: number[] = [];
  const at = (cc: number, rr: number): Point => [t.origin[0] + cc * cell, h[rr * stride + cc]!, t.origin[1] + rr * cell];
  const tri = (a: Point, b: Point, d: Point): void => {
    let poly: Point[] = [a, b, d];
    for (const f of planes) {
      const out: Point[] = [];
      for (let i = 0; i < poly.length; i++) {
        const p = poly[i]!;
        const q = poly[(i + 1) % poly.length]!;
        const fp = f(p);
        const fq = f(q);
        if (fp >= 0) out.push(p);
        if (fp >= 0 !== fq >= 0) {
          const k = fp / (fp - fq);
          out.push([p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k, p[2] + (q[2] - p[2]) * k]);
        }
      }
      poly = out;
      if (poly.length < 3) return;
    }
    // the triangle's plane normal (facing up: the terrain winds counter-clockwise from above)
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = d[0] - a[0], vy = d[1] - a[1], vz = d[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l;
    ny /= l;
    nz /= l;
    const first = pos.length / 3;
    for (const p of poly) {
      pos.push(p[0], p[1] + lift, p[2]);
      nor.push(nx, ny, nz);
    }
    for (let i = 1; i + 1 < poly.length; i++) idx.push(first, first + i, first + i + 1);
  };
  for (let rr = r0; rr <= r1; rr++) {
    for (let cc = c0; cc <= c1; cc++) {
      tri(at(cc, rr), at(cc, rr + 1), at(cc + 1, rr));
      tri(at(cc + 1, rr), at(cc, rr + 1), at(cc + 1, rr + 1));
    }
  }
  return { positions: new Float32Array(pos), normals: new Float32Array(nor), index: new Uint32Array(idx) };
}
