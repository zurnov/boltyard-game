// Map thumbnails: the pure plan of a map picture, worked out from the MapDef itself so a picture
// can never go stale while the maps are being reworked. No DOM here: mapThumbs.ts draws the
// shapes on a canvas; tests/mapThumbs.test.ts checks them.
//
// The picture is a top-down plan, +X right and +Z up (as scripts/map-plan.ts), fitted to the
// map bounds plus a small margin with the aspect ratio kept. Primitives are drawn lowest top
// first (painter's order), so upper floors cover what is under them. Colours come from the
// map's own palette, lighter the higher a surface is and darker below ground, so the levels read;
// tall thin solids (walls) are darkened instead, and raised pieces cast a short shadow
// down-right. On top: jump pads, the two bases in team colours and, on the large preview, the
// objectives (battery stands, bomb targets).

import { primFootprint, rampEnds, type ElevatorDef, type MapDef, type MapPrimitive } from '../../../shared/maps';
import { minWidthOf } from '../../../shared/maps/solids';

export type ThumbShape =
  /**
   * Filled polygon; `pts` are flat x, y pairs in picture pixels. `grad` (ramps): a linear
   * gradient [x0, y0, x1, y1, colour0, colour1] from the low end to the high end.
   */
  | { t: 'poly'; pts: number[]; fill: string; grad?: [number, number, number, number, string, string]; stroke?: string; lw?: number }
  /** Circle (cylinders, markers); `stroke` + `lw` outline it. */
  | { t: 'circle'; x: number; y: number; r: number; fill: string; stroke?: string; lw?: number };

/** Metres of margin round the map bounds (perimeter walls stand just outside them). */
const MARGIN_M = 2;
/** Height at which a surface is drawn half-way to white. */
const LIGHT_AT = 14;
/** Depth at which a surface is drawn half-way to black. */
const DARK_AT = 8;
/** How much the walls are darkened. */
const WALL_DARKEN = 0.45;
/** Shadow offset in metres per metre of height (capped at 10 m of height). */
const SHADOW_K = 0.2;
const SHADOW = 'rgba(0,0,0,0.3)';
const LIFT = '#f2cc3a';
const EDGE = '#1c1f24';
const PAD = '#f2a81d';
/** Team colours (theme.css --by-team-red / --by-team-blue) and their translucent fills. */
const TEAM = { red: ['#ff5a47', 'rgba(255,90,71,0.35)'], blue: ['#3fa3ff', 'rgba(63,163,255,0.35)'] } as const;
/** Base ring radius: this share of the picture height, kept within 4..14 px. */
const BASE_RING = 0.07;
/** Pictures at least this tall (the large preview) also mark the objectives. */
const OBJECTIVES_FROM = 200;

function hex(c: string): [number, number, number] {
  const n = parseInt(c.slice(1, 7), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function mix(c: string, to: number, t: number): string {
  return `#${hex(c)
    .map((v) => Math.round(v + (to - v) * t).toString(16).padStart(2, '0'))
    .join('')}`;
}

/** A surface colour at height `top`. */
function shade(c: string, top: number): string {
  if (top > 0) return mix(c, 255, (Math.min(top, LIGHT_AT) / LIGHT_AT) * 0.5);
  if (top < 0) return mix(c, 0, (Math.min(-top, DARK_AT) / DARK_AT) * 0.5);
  return c;
}

const topOf = (p: MapPrimitive): number => p.pos[1] + p.size[1] / 2;

/** A wall rather than a floor: a solid thinner than 1.6 m (across its outline) and at least 1.5 m tall. */
const isWall = (p: MapPrimitive): boolean => p.kind !== 'ramp' && p.solid !== false && minWidthOf(p) < 1.6 && p.size[1] >= 1.5;

/** The shapes of `def`'s picture at w x h pixels, in drawing order. */
export function thumbShapes(def: MapDef, w: number, h: number): ThumbShape[] {
  const b = def.bounds;
  const minX = b.minX - MARGIN_M;
  const maxZ = b.maxZ + MARGIN_M;
  const vw = b.maxX - b.minX + MARGIN_M * 2;
  const vh = b.maxZ - b.minZ + MARGIN_M * 2;
  const scale = Math.min(w / vw, h / vh);
  const ox = (w - vw * scale) / 2;
  const oy = (h - vh * scale) / 2;
  const px = (x: number): number => ox + (x - minX) * scale;
  const py = (z: number): number => oy + (maxZ - z) * scale;

  const out: ThumbShape[] = [];
  const outline = (p: Pick<MapPrimitive, 'pos' | 'size' | 'rotY'>): number[] => primFootprint(p).flatMap(([x, z]) => [px(x), py(z)]);
  /** Shadow offset down-right of a raised piece, 0 for one at or below the ground. */
  const shadow = (p: MapPrimitive, top: number): number => (top > 0.3 ? Math.min(p.size[1], 10) * scale * SHADOW_K : 0);

  // Painter's order over primitives and lifts (a lift at its top stop, after the primitives of
  // the same height).
  type Item = { top: number; i: number } & ({ prim: MapPrimitive } | { lift: ElevatorDef });
  const items: Item[] = def.primitives.map((prim, i) => ({ top: topOf(prim), i, prim }));
  for (const lift of def.elevators ?? []) items.push({ top: lift.pos[1] + lift.rise, i: items.length, lift });
  items.sort((a, b) => a.top - b.top || a.i - b.i);
  for (const item of items) {
    if ('lift' in item) {
      out.push({ t: 'poly', pts: outline(item.lift), fill: LIFT, stroke: EDGE, lw: 1 });
      continue;
    }
    const { prim: p, top } = item;
    const base = p.color ?? def.palette.materials[p.material] ?? '#808080';
    const d = shadow(p, top);
    if (p.kind === 'cylinder') {
      const x = px(p.pos[0]);
      const y = py(p.pos[2]);
      const r = (p.size[0] / 2) * scale;
      if (d) out.push({ t: 'circle', x: x + d, y: y + d, r, fill: SHADOW });
      out.push({ t: 'circle', x, y, r, fill: shade(base, top) });
    } else if (p.kind === 'ramp') {
      const [[lx, lz], [hx, hz]] = rampEnds(p);
      const low = shade(base, top - p.size[1]);
      out.push({ t: 'poly', pts: outline(p), fill: low, grad: [px(lx), py(lz), px(hx), py(hz), low, shade(base, top)] });
    } else {
      const pts = outline(p);
      if (d) out.push({ t: 'poly', pts: pts.map((v) => v + d), fill: SHADOW });
      out.push({ t: 'poly', pts, fill: isWall(p) ? mix(base, 0, WALL_DARKEN) : shade(base, top) });
    }
  }

  // Markers on top: jump pads, then the bases.
  for (const pad of def.jumpPads ?? []) out.push({ t: 'circle', x: px(pad.pos[0]), y: py(pad.pos[2]), r: Math.max(2, (pad.radius ?? 1.6) * scale), fill: PAD, stroke: EDGE, lw: 1 });
  const ring = Math.min(14, Math.max(4, h * BASE_RING));
  for (const team of ['red', 'blue'] as const) {
    const [line, fill] = TEAM[team];
    out.push({ t: 'circle', x: px(def.bases[team][0]), y: py(def.bases[team][2]), r: ring, fill, stroke: line, lw: 2 });
  }
  if (h >= OBJECTIVES_FROM) {
    // Battery stands (Battery Run) as team squares, bomb targets (Bomb Squad) as ringed dots.
    for (const team of ['red', 'blue'] as const) {
      const x = px(def.batteries[team][0]);
      const y = py(def.batteries[team][2]);
      out.push({ t: 'poly', pts: [x - 4, y - 4, x + 4, y - 4, x + 4, y + 4, x - 4, y + 4], fill: TEAM[team][0], stroke: EDGE, lw: 1 });
    }
    for (const team of ['red', 'blue'] as const) out.push({ t: 'circle', x: px(def.bombTargets[team][0]), y: py(def.bombTargets[team][2]), r: 5, fill: EDGE, stroke: TEAM[team][0], lw: 2 });
  }
  return out;
}
