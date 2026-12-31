// Top-down plan of a map, drawn from its MapDef and nav grid (Stage 12): outline and size,
// scale bar and a true-size robot, bases / spawns / objectives, walls and cover of the
// level, covered ground (tunnels, rooms, under decks; dashed), upper floors, ramps / lifts /
// pads with arrows, and the long clear sight lines with their lengths (found by ray casts).
// Writes <out>/layout.png (ground level), <out>/layout-upper.png if the map has upper floors
// and <out>/layout-lower.png if it has sunk floors (below -1 m: cuts, pits, underpasses).
// Prints the fairness tables (MapDef.fairness, sim/nav/measure.ts) and every sight line >= 60 m.
// On a map with terrain (issue #92) the levels count from the ground under each point, the
// ground plan tints the terrain by height, draws its contour lines and hatches the slopes nav
// keeps off (> 30°) and the cliffs nobody climbs (> 35°), and its sight lines run between turret
// heights over the ground at both ends instead of level. Test maps (terrainlab) work by id.
// Usage: npx tsx scripts/map-plan.ts [mapId] [--out=shots/<mapId>] [--svg]
import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { MAX_CLIMB_GRADE } from '../src/shared/constants';
import { registerDevMap } from '../src/shared/maps/devMaps';
import { swapTeam } from '../src/shared/maps/kit';
import { bakeTerrain, terrainContains, terrainGradientAt, terrainHeightAt } from '../src/shared/maps/terrain';
import { terrainContours } from '../src/shared/maps/terrainContours';
import { primFootprint, rampEnds, type MapPrimitive } from '../src/shared/maps/types';
import { NAV_TERRAIN_GRADE } from '../src/sim/nav/grid';
import type { FairnessReport } from '../src/sim/nav/measure';
import type { Vec3 } from '../src/shared/types';
import { G_MAP } from '../src/sim/physics';
import { World } from '../src/sim';

const args = process.argv.slice(2);
const id = args.find((a) => !a.startsWith('--')) ?? 'foundry2';
const outDir = args.find((a) => a.startsWith('--out='))?.slice(6) ?? `shots/${id}`;
const keepSvg = args.includes('--svg');

registerDevMap(id);
const w = await World.create({ map: id, mode: 'tdm', players: [], seed: 1 });
const m = w.map;
const g = w.nav;
const ph = w.physics;
const mapOnly = (t: { kind: string }): boolean => t.kind !== 'map';
/** Rays that look for a roof overhead: the terrain under a floor is not one. */
const builtOnly = (t: { kind: string; terrain?: true }): boolean => t.kind !== 'map' || t.terrain === true;

// ---- terrain (issue #92) ----------------------------------------------------------------
const tb = m.terrain ? bakeTerrain(m.terrain) : null;
/** The natural ground at world xz: the terrain's height over its grid, else 0 (the street level). */
const groundUnder = (x: number, z: number): number => (tb && terrainContains(tb, x, z) ? terrainHeightAt(tb, x, z) : 0);
/** Height of a point over the ground under it. */
const relY = (p: readonly number[]): number => p[1]! - groundUnder(p[0]!, p[2]!);

// ---- geometry helpers -------------------------------------------------------------------
const top = (p: MapPrimitive): number => p.pos[1] + p.size[1] / 2;
const bottom = (p: MapPrimitive): number => p.pos[1] - p.size[1] / 2;
const footprint = primFootprint;

// Extents (include the camera bays etc.).
let minX = m.bounds.minX;
let maxX = m.bounds.maxX;
let minZ = m.bounds.minZ;
let maxZ = m.bounds.maxZ;
for (const p of m.primitives) {
  if (p.size[0] > (maxX - minX) * 0.9) continue; // floor slab
  for (const [x, z] of footprint(p)) {
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minZ = Math.min(minZ, z);
    maxZ = Math.max(maxZ, z);
  }
}
const mapW = m.bounds.maxX - m.bounds.minX;
const mapD = m.bounds.maxZ - m.bounds.minZ;

// Levels: ground (< 3.5 m over the ground under it) and the upper floor (most common walkable height ≥ 3.5 m over it).
/** Height of a nav node over the natural ground under it (its height on a map without terrain). */
const nodeRel = (k: number): number => {
  const c = g.centerOf(k);
  return g.height[k]! - groundUnder(c[0], c[2]);
};
const upperHeights = new Map<number, number>();
for (let k = 0; k < g.size; k++) if (g.walkable[k] && nodeRel(k) >= 3.5) upperHeights.set(Math.round(g.height[k]!), (upperHeights.get(Math.round(g.height[k]!)) ?? 0) + 1);
const hasUpper = [...upperHeights.values()].reduce((a, b) => a + b, 0) > 50;
const hUp = hasUpper ? [...upperHeights.entries()].sort((a, b) => b[1] - a[1])[0]![0] : 0;
// Lower level: sunk floors below -1 m (most common walkable height there).
const lowerHeights = new Map<number, number>();
for (let k = 0; k < g.size; k++) if (g.walkable[k] && nodeRel(k) < -1) lowerHeights.set(Math.round(g.height[k]!), (lowerHeights.get(Math.round(g.height[k]!)) ?? 0) + 1);
const hasLower = [...lowerHeights.values()].reduce((a, b) => a + b, 0) > 50;
const hLow = hasLower ? [...lowerHeights.entries()].sort((a, b) => b[1] - a[1])[0]![0] : 0;
/** Heights in labels: a real minus sign. */
const hm = (v: number): string => (v < 0 ? `−${-v}` : `${v}`);

// Mirror symmetry across x = 0 (as tests/maps.test.ts: every primitive has its mirror twin, Red/Blue tags swapped).
const nearM = (a: number, b: number): boolean => Math.abs(a - b) < 1e-3;
const mirrored = m.primitives.every((p) => {
  const swap = swapTeam(p.material);
  const rot = p.rotY ?? 0;
  return m.primitives.some(
    (q) =>
      q.kind === p.kind &&
      q.material === swap &&
      nearM(q.pos[0], -p.pos[0]) &&
      nearM(q.pos[1], p.pos[1]) &&
      nearM(q.pos[2], p.pos[2]) &&
      q.size.every((v, i) => nearM(v, p.size[i]!)) &&
      (nearM(((q.rotY ?? 0) + rot) % 360, 0) || (p.kind !== 'ramp' && nearM(Math.abs((q.rotY ?? 0) + rot), 180)) || p.kind === 'cylinder'),
  );
});

// Fairness (non-mirrored maps): travel times from sim/nav/measure.ts, printed as tables.
let fair: FairnessReport | null = null;
if (m.fairness) {
  try {
    const { fairnessReport } = await import('../src/sim/nav/measure');
    fair = fairnessReport(m, g);
  } catch (e) {
    console.log(`fairness: not measured (${e instanceof Error ? e.message : String(e)})`);
  }
}
function table(title: string, head: string[], rows: (string | number)[][]): void {
  const cells = rows.map((r) => r.map((v) => (typeof v === 'number' ? v.toFixed(1) : v)));
  const wid = head.map((h, c) => Math.max(h.length, ...cells.map((r) => r[c]!.length)));
  const line = (r: string[]): string => r.map((v, c) => (typeof rows[0]?.[c] === 'number' ? v.padStart(wid[c]!) : v.padEnd(wid[c]!))).join('  ');
  console.log(`\n${title}`);
  console.log(line(head));
  console.log(wid.map((n) => '-'.repeat(n)).join('  '));
  for (const r of cells) console.log(line(r));
}
if (fair) {
  console.log(`fairness of ${m.id} (seconds at 9 m/s, fastest spawn; diff = red − blue, negative = red first)`);
  table('contested', ['#', 'name', 'red', 'blue', 'diff'], fair.contested.map((r, n) => [`${n + 1}`, r.name, r.red, r.blue, r.diff]));
  table('entrances (lead = enemy − home)', ['team', 'name', 'home', 'enemy', 'lead'], fair.entrances.map((r) => [r.team, r.name, r.home, r.enemy, r.lead]));
  table('objectives', ['name', 'red', 'blue', 'diff'], fair.objectives.map((r) => [r.name, r.red, r.blue, r.diff]));
  console.log('');
}

// ---- layout of the image ----------------------------------------------------------------
const IMG_W = 1920;
const LEGEND_W = 370;
const PAD = 56;
const S = Math.min((IMG_W - LEGEND_W - PAD * 2) / (maxX - minX), 1000 / (maxZ - minZ));
const IMG_H = Math.ceil((maxZ - minZ) * S + PAD * 2 + 70);
const OX = PAD;
const OY = PAD + 50;
// +Z is drawn up (north), +X right.
const px = (x: number): number => OX + (x - minX) * S;
const py = (z: number): number => OY + (maxZ - z) * S;
const f1 = (v: number): string => v.toFixed(1);
const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');

const C = {
  bg: '#20242a',
  ground: '#d4d8dd',
  covered: '#b4abd8',
  coveredLine: '#5b4e9a',
  upper: '#f0bf62',
  upperLine: '#b07812',
  wall: '#3b4048',
  cover: '#7d848e',
  upperWall: '#8a5a12',
  ramp: '#3fae7e',
  lift: '#f2cc3a',
  pad: '#f2a81d',
  red: '#d9443f',
  blue: '#3f74d9',
  lane: '#e8336b',
  pickup: '#2e9e4f',
  text: '#1d2026',
  faded: '#e6e8eb',
  pit: '#8cc4d8',
  pitCovered: '#5f97ad',
  pitLine: '#1f5568',
};

type Level = 'lower' | 'ground' | 'upper';
/** Level a point at height y belongs to. */
const levelOf = (y: number): Level => (y < -1 ? 'lower' : y < 3.5 ? 'ground' : 'upper');
/** Floor height of a level. */
const floorOf = (level: Level): number => (level === 'lower' ? hLow : level === 'ground' ? 0 : hUp);

function cellRuns(test: (i: number, j: number) => boolean, fill: string, opacity = 1): string {
  const out: string[] = [];
  for (let j = 0; j < g.d; j++) {
    let run = -1;
    for (let i = 0; i <= g.w; i++) {
      const on = i < g.w && test(i, j);
      if (on && run < 0) run = i;
      if (!on && run >= 0) {
        const x0 = g.minX + run;
        const z1 = g.minZ + j + 1;
        out.push(`<rect x="${f1(px(x0))}" y="${f1(py(z1))}" width="${f1((i - run) * S + 0.4)}" height="${f1(S + 0.4)}"/>`);
        run = -1;
      }
    }
  }
  return `<g fill="${fill}" fill-opacity="${opacity}">${out.join('')}</g>`;
}

/** Boundary edges of a cell set as one dashed path. */
function cellOutline(test: (i: number, j: number) => boolean, stroke: string, width = 2.5, dash = '9 6'): string {
  const seg: string[] = [];
  const inside = (i: number, j: number): boolean => i >= 0 && j >= 0 && i < g.w && j < g.d && test(i, j);
  for (let j = 0; j < g.d; j++)
    for (let i = 0; i < g.w; i++) {
      if (!inside(i, j)) continue;
      const x0 = g.minX + i;
      const z0 = g.minZ + j;
      if (!inside(i - 1, j)) seg.push(`M${f1(px(x0))} ${f1(py(z0))}V${f1(py(z0 + 1))}`);
      if (!inside(i + 1, j)) seg.push(`M${f1(px(x0 + 1))} ${f1(py(z0))}V${f1(py(z0 + 1))}`);
      if (!inside(i, j - 1)) seg.push(`M${f1(px(x0))} ${f1(py(z0))}H${f1(px(x0 + 1))}`);
      if (!inside(i, j + 1)) seg.push(`M${f1(px(x0))} ${f1(py(z0 + 1))}H${f1(px(x0 + 1))}`);
    }
  return `<path d="${seg.join('')}" fill="none" stroke="${stroke}" stroke-width="${width}" stroke-dasharray="${dash}" stroke-linecap="butt"/>`;
}

// Per cell: ground node (walkable, -1 <= h < 3.5), covered?, upper node, lower node (h < -1), covered?
const groundAt = new Int32Array(g.w * g.d).fill(-1);
const upperAt = new Int32Array(g.w * g.d).fill(-1);
const lowerAt = new Int32Array(g.w * g.d).fill(-1);
const coveredAt = new Uint8Array(g.w * g.d);
const lowerCoveredAt = new Uint8Array(g.w * g.d);
for (let j = 0; j < g.d; j++)
  for (let i = 0; i < g.w; i++) {
    const x = g.minX + i + 0.5;
    const z = g.minZ + j + 0.5;
    const ground = groundUnder(x, z);
    for (let l = 0; l < g.layers; l++) {
      const k = g.node(i, j, l);
      if (!g.exists[k] || !g.walkable[k]) continue;
      const h = g.height[k]! - ground;
      if (h >= -1 && h < 3.5 && groundAt[j * g.w + i]! < 0) groundAt[j * g.w + i] = k;
      if (h >= 3.5 && upperAt[j * g.w + i]! < 0) upperAt[j * g.w + i] = k;
      if (h < -1 && lowerAt[j * g.w + i]! < 0) lowerAt[j * g.w + i] = k;
    }
    // Covered = something solid within 14 m above the floor.
    const gk = groundAt[j * g.w + i]!;
    if (gk >= 0) {
      const hit = ph.raycast([x, g.height[gk]! + 0.2, z], [0, 1, 0], 14, G_MAP, builtOnly);
      if (hit) coveredAt[j * g.w + i] = 1;
    }
    const lk = lowerAt[j * g.w + i]!;
    if (lk >= 0) {
      const hit = ph.raycast([x, g.height[lk]! + 0.2, z], [0, 1, 0], 14, G_MAP, builtOnly);
      if (hit) lowerCoveredAt[j * g.w + i] = 1;
    }
  }
const isGround = (i: number, j: number): boolean => groundAt[j * g.w + i]! >= 0;
const isCovered = (i: number, j: number): boolean => coveredAt[j * g.w + i] === 1;
const isUpper = (i: number, j: number): boolean => upperAt[j * g.w + i]! >= 0;
const isLower = (i: number, j: number): boolean => lowerAt[j * g.w + i]! >= 0;
const isLowerCovered = (i: number, j: number): boolean => lowerCoveredAt[j * g.w + i] === 1;
const nodeAt = (level: Level, c: number): number => (level === 'lower' ? lowerAt : level === 'ground' ? groundAt : upperAt)[c]!;

// ---- long clear sight lines ------------------------------------------------------------
interface Lane {
  axis: 'x' | 'z';
  a0: number;
  a1: number;
  c0: number;
  c1: number;
  len: number;
}
/** One clear run along a row: `axis`, the row's cross coordinate `c`, from `a0` to `a1` along it. */
type LaneRow = { axis: 'x' | 'z'; c: number; a0: number; a1: number };

/** Visits every row of the bounds, a metre apart, along x and along z; `P` maps a position along the row to world xz. */
function eachRow(visit: (axis: 'x' | 'z', c: number, aMin: number, aMax: number, P: (u: number) => [number, number]) => void): void {
  for (const axis of ['x', 'z'] as const) {
    const cMin = axis === 'x' ? m.bounds.minZ : m.bounds.minX;
    const cMax = axis === 'x' ? m.bounds.maxZ : m.bounds.maxX;
    const aMin = axis === 'x' ? m.bounds.minX : m.bounds.minZ;
    const aMax = axis === 'x' ? m.bounds.maxX : m.bounds.maxZ;
    for (let c = cMin + 0.5; c < cMax; c += 1) visit(axis, c, aMin, aMax, (u) => (axis === 'x' ? [u, c] : [c, u]));
  }
}

/** Level rays at turret height (floor + 2.4 m) between standable floor of the level at both ends; whatever lies below a ray (an open pit) does not break it. */
function levelRows(level: Level): LaneRow[] {
  const eye = floorOf(level) + 2.4;
  const onLevel = (x: number, z: number): boolean => {
    const i = Math.floor(x - g.minX);
    const j = Math.floor(z - g.minZ);
    if (i < 0 || j < 0 || i >= g.w || j >= g.d) return false;
    const k = nodeAt(level, j * g.w + i);
    return k >= 0 && Math.abs(g.height[k]! - floorOf(level)) < 0.6;
  };
  const rows: LaneRow[] = [];
  eachRow((axis, c, aMin, aMax, P) => {
    let a = aMin + 0.5;
    while (a < aMax) {
      if (!onLevel(...P(a))) {
        a += 1;
        continue;
      }
      const [x, z] = P(a);
      const dir: Vec3 = axis === 'x' ? [1, 0, 0] : [0, 0, 1];
      const hit = ph.raycast([x, eye, z], dir, aMax - a, G_MAP, mapOnly);
      let end = hit ? a + hit.distance : aMax - 0.5;
      // Trim the ends back to standable floor of this level.
      while (end > a && !onLevel(...P(end - 0.5))) end -= 1;
      if (end - a >= 60) rows.push({ axis, c, a0: a, a1: end });
      a = (hit ? a + hit.distance : aMax) + 1;
    }
  });
  return rows;
}

/**
 * Terrain (issue #92), ground level: a sight line runs from turret height (2.4 m) over standable
 * ground at one end to turret height over the ground at the other, sloping with the land; a hill
 * between them breaks it, the land falling away under it does not. Grown one metre at a time from
 * each start while the ray stays clear (one ray per metre of row).
 */
function slopedRows(): LaneRow[] {
  const standAt = (x: number, z: number): number => {
    const i = Math.floor(x - g.minX);
    const j = Math.floor(z - g.minZ);
    if (i < 0 || j < 0 || i >= g.w || j >= g.d) return -1;
    return groundAt[j * g.w + i]!;
  };
  const eyeAt = (x: number, z: number): number => {
    const k = standAt(x, z);
    return (k >= 0 ? g.height[k]! : groundUnder(x, z)) + 2.4;
  };
  const rows: LaneRow[] = [];
  eachRow((axis, c, aMin, aMax, P) => {
    let a = aMin + 0.5;
    while (a < aMax) {
      if (standAt(...P(a)) < 0) {
        a += 1;
        continue;
      }
      const [x0, z0] = P(a);
      const from: Vec3 = [x0, eyeAt(x0, z0), z0];
      let b = a + 1;
      for (; b < aMax; b += 1) {
        const [x1, z1] = P(b);
        const d: Vec3 = [x1 - from[0], eyeAt(x1, z1) - from[1], z1 - from[2]];
        const len = Math.sqrt(d[0] * d[0] + d[1] * d[1] + d[2] * d[2]);
        if (ph.raycast(from, [d[0] / len, d[1] / len, d[2] / len], len, G_MAP, mapOnly)) break;
      }
      let end = b - 1;
      while (end > a && standAt(...P(end)) < 0) end -= 1;
      if (end - a >= 60) rows.push({ axis, c, a0: a, a1: end });
      a = b;
    }
  });
  return rows;
}

/** Clear sight lines of a level (levelRows; on terrain, the ground level's slopedRows), grouped into bands. */
function lanes(level: Level): Lane[] {
  const rows = tb !== null && level === 'ground' ? slopedRows() : levelRows(level);
  // Group neighbouring rows with nearly the same span into bands at least 4 m wide.
  const bands: Lane[] = [];
  const used = new Set<number>();
  rows.forEach((r, n) => {
    if (used.has(n)) return;
    let c1 = r.c;
    let a0 = r.a0;
    let a1 = r.a1;
    used.add(n);
    for (;;) {
      const nx = rows.findIndex((q, qi) => !used.has(qi) && q.axis === r.axis && Math.abs(q.c - (c1 + 1)) < 0.01 && Math.abs(q.a0 - r.a0) < 6 && Math.abs(q.a1 - r.a1) < 6);
      if (nx < 0) break;
      used.add(nx);
      c1 = rows[nx]!.c;
      a0 = Math.max(a0, rows[nx]!.a0);
      a1 = Math.min(a1, rows[nx]!.a1);
    }
    if (c1 - r.c >= 3 && a1 - a0 >= 60) bands.push({ axis: r.axis, a0, a1, c0: r.c, c1, len: a1 - a0 });
  });
  // Keep the longest, drop bands that mostly repeat a kept one (mirror copies stay).
  bands.sort((p, q) => q.len - p.len);
  const keep: Lane[] = [];
  for (const b of bands) {
    if (keep.some((k) => k.axis === b.axis && Math.min(k.c1, b.c1) - Math.max(k.c0, b.c0) > -2 && Math.min(k.a1, b.a1) - Math.max(k.a0, b.a0) > 0.5 * b.len)) continue;
    keep.push(b);
  }
  return keep;
}
const laneCache = new Map<Level, Lane[]>();
const lanesOf = (level: Level): Lane[] => {
  if (!laneCache.has(level)) laneCache.set(level, lanes(level));
  return laneCache.get(level)!;
};

function laneSvg(l: Lane): string {
  const c = (l.c0 + l.c1) / 2;
  const [x0, z0, x1, z1] = l.axis === 'x' ? [l.a0, c, l.a1, c] : [c, l.a0, c, l.a1];
  const label = `${Math.round(l.len)} m`;
  const mx = (px(x0) + px(x1)) / 2;
  const my = (py(z0) + py(z1)) / 2;
  const rot = l.axis === 'z' ? ` transform="rotate(-90 ${f1(mx)} ${f1(my)})"` : '';
  return (
    `<line x1="${f1(px(x0))}" y1="${f1(py(z0))}" x2="${f1(px(x1))}" y2="${f1(py(z1))}" stroke="${C.lane}" stroke-width="3" marker-start="url(#lh)" marker-end="url(#lh)" opacity="0.9"/>` +
    `<g${rot}><rect x="${f1(mx - 28)}" y="${f1(my - 11)}" width="56" height="20" rx="4" fill="${C.lane}"/><text x="${f1(mx)}" y="${f1(my + 4)}" font-size="14" font-weight="700" fill="#fff" text-anchor="middle">${label}</text></g>`
  );
}

/** Longest covered ground run along x inside an interior's footprint (the tunnel's length). */
function tunnelLen(r: { min: [number, number]; max: [number, number] }): number {
  const j = Math.floor((r.min[1] + r.max[1]) / 2 - g.minZ);
  let best = 0;
  let run = 0;
  for (let i = Math.floor(r.min[0] - g.minX); i < Math.ceil(r.max[0] - g.minX); i++) {
    run = isGround(i, j) && isCovered(i, j) ? run + 1 : 0;
    best = Math.max(best, run);
  }
  return best;
}

// ---- drawing ----------------------------------------------------------------------------
function primShape(p: MapPrimitive, fill: string, extra = ''): string {
  if (p.kind === 'cylinder') return `<circle cx="${f1(px(p.pos[0]))}" cy="${f1(py(p.pos[2]))}" r="${f1((p.size[0] / 2) * S)}" fill="${fill}" ${extra}/>`;
  const pts = footprint(p).map(([x, z]) => `${f1(px(x))},${f1(py(z))}`).join(' ');
  return `<polygon points="${pts}" fill="${fill}" ${extra}/>`;
}

function arrow(x0: number, z0: number, x1: number, z1: number, color: string, curved = false, width = 3): string {
  const a = `${f1(px(x0))} ${f1(py(z0))}`;
  const b = `${f1(px(x1))} ${f1(py(z1))}`;
  if (!curved) return `<path d="M${a} L${b}" stroke="${color}" stroke-width="${width}" fill="none" marker-end="url(#ah-${color.slice(1)})"/>`;
  const mxp = (px(x0) + px(x1)) / 2;
  const myp = (py(z0) + py(z1)) / 2;
  const dx = px(x1) - px(x0);
  const dy = py(z1) - py(z0);
  const len = Math.hypot(dx, dy) || 1;
  const cx = mxp - (dy / len) * len * 0.25;
  const cy = myp + (dx / len) * len * 0.25;
  return `<path d="M${a} Q${f1(cx)} ${f1(cy)} ${b}" stroke="${color}" stroke-width="${width}" fill="none" stroke-dasharray="7 4" marker-end="url(#ah-${color.slice(1)})"/>`;
}

function label(x: number, z: number, text: string, opts: { size?: number; fill?: string; bg?: string; weight?: number } = {}): string {
  const size = opts.size ?? 14;
  const tw = text.length * size * 0.56 + 10;
  const X = px(x);
  const Y = py(z);
  const bg = opts.bg ? `<rect x="${f1(X - tw / 2)}" y="${f1(Y - size * 0.8)}" width="${f1(tw)}" height="${f1(size * 1.25)}" rx="4" fill="${opts.bg}" fill-opacity="0.92"/>` : '';
  return `${bg}<text x="${f1(X)}" y="${f1(Y + size * 0.3)}" font-size="${size}" font-weight="${opts.weight ?? 700}" fill="${opts.fill ?? C.text}" text-anchor="middle">${esc(text)}</text>`;
}

function markers(level: Level): string {
  const o: string[] = [];
  const onThis = (p: readonly number[]): boolean => levelOf(relY(p)) === level;
  // Objectives sit on the ground plan unless they are down on a sunk floor.
  const objHere = (p: readonly number[]): boolean => (level === 'lower' ? relY(p) < -1 : level === 'ground' && relY(p) >= -1);
  // Elevators.
  for (const e of m.elevators ?? []) {
    if ((level === 'lower') !== relY(e.pos) < -1) continue;
    const p: MapPrimitive = { kind: 'box', pos: e.pos, size: [e.size[0], 1, e.size[2]], rotY: e.rotY, material: 'lift' };
    o.push(primShape(p, C.lift, `stroke="#7a5d00" stroke-width="2"`));
    o.push(label(e.pos[0], e.pos[2], `LIFT ${level === 'ground' ? '↑' : '↓'}${e.rise} m`, { size: 12 }));
  }
  // Jump pads: launch on the ground image, both ends on the upper image.
  for (const p of m.jumpPads ?? []) {
    if (!onThis(p.pos) && !onThis(p.target)) continue;
    o.push(arrow(p.pos[0], p.pos[2], p.target[0], p.target[2], C.pad, true));
    o.push(`<circle cx="${f1(px(p.pos[0]))}" cy="${f1(py(p.pos[2]))}" r="${f1(Math.max(7, (p.radius ?? 1.6) * S))}" fill="${C.pad}" stroke="#6b4300" stroke-width="2"/>`);
    o.push(`<circle cx="${f1(px(p.target[0]))}" cy="${f1(py(p.target[2]))}" r="5" fill="none" stroke="#6b4300" stroke-width="2"/>`);
    o.push(label(p.pos[0], p.pos[2] - 3.2, `PAD →${Math.round(p.target[1])} m`, { size: 11, bg: '#fff3d6' }));
  }
  // Pick-ups and perches.
  for (const p of m.pickups)
    if (onThis(p)) o.push(`<g transform="translate(${f1(px(p[0]))} ${f1(py(p[2]))})"><circle r="7" fill="${C.pickup}"/><path d="M-4 0H4M0 -4V4" stroke="#fff" stroke-width="2.4"/></g>`);
  if (level === 'upper') for (const p of m.perches ?? []) o.push(`<path d="M${f1(px(p[0]))} ${f1(py(p[2]) - 8)} l7 12 h-14z" fill="#6b3fa0" stroke="#fff" stroke-width="1.5"/>`);
  if (level !== 'upper') {
    // Spawns, bases, objectives.
    for (const t of ['red', 'blue'] as const) {
      const col = t === 'red' ? C.red : C.blue;
      const b = m.bases[t];
      if (objHere(b)) o.push(`<circle cx="${f1(px(b[0]))}" cy="${f1(py(b[2]))}" r="${f1(9 * S)}" fill="${col}" fill-opacity="0.13" stroke="${col}" stroke-width="2.5" stroke-dasharray="6 4"/>`);
      m.spawns[t].forEach((s, n) => {
        if (!objHere(s)) return;
        o.push(`<circle cx="${f1(px(s[0]))}" cy="${f1(py(s[2]))}" r="6" fill="${col}" stroke="#fff" stroke-width="1.5"/>`);
        o.push(`<text x="${f1(px(s[0]))}" y="${f1(py(s[2]) + 3.5)}" font-size="9" font-weight="800" fill="#fff" text-anchor="middle">${n + 1}</text>`);
      });
      const bat = m.batteries[t];
      if (objHere(bat)) {
        o.push(`<rect x="${f1(px(bat[0]) - 7)}" y="${f1(py(bat[2]) - 7)}" width="14" height="14" fill="#2a2a2a" stroke="${col}" stroke-width="2.5"/>`);
        o.push(label(bat[0], bat[2] + 3.2, 'BATTERY', { size: 10, fill: col, bg: '#ffffff' }));
      }
      const bs = m.bombSpawns[t];
      if (objHere(bs)) {
        o.push(`<circle cx="${f1(px(bs[0]))}" cy="${f1(py(bs[2]))}" r="7" fill="#222" stroke="${col}" stroke-width="2.5"/>`);
        o.push(label(bs[0], bs[2] - 3.4, 'BOMB', { size: 10, fill: col, bg: '#ffffff' }));
      }
      const bt = m.bombTargets[t];
      if (objHere(bt)) {
        o.push(`<path d="M${f1(px(bt[0]) - 7)} ${f1(py(bt[2]) - 7)}l14 14M${f1(px(bt[0]) + 7)} ${f1(py(bt[2]) - 7)}l-14 14" stroke="${col}" stroke-width="3.5"/>`);
        o.push(label(bt[0], bt[2] + 3.4, 'BOMB TARGET', { size: 10, fill: col, bg: '#ffffff' }));
      }
      if (objHere(b)) o.push(label(b[0] + (t === 'red' ? 2 : -2), b[2] + 11, t === 'red' ? 'RED BASE' : 'BLUE BASE', { size: 15, fill: '#fff', bg: col }));
    }
    // One robot at true size next to red spawn 1 (widest chassis, 2.3 x 2.8 m).
    const s0 = m.spawns.red[0]!;
    if (level === 'ground') o.push(`<rect x="${f1(px(s0[0] + 3) - 1.4 * S)}" y="${f1(py(s0[2]) - 1.15 * S)}" width="${f1(2.8 * S)}" height="${f1(2.3 * S)}" fill="#111" stroke="#fff" stroke-width="1"/>`);
  }
  // Contested ground (MapDef.fairness): numbered markers on the level each point sits on.
  (m.fairness?.contested ?? []).forEach((c, n) => {
    if (levelOf(relY(c.pos)) !== level) return;
    const X = f1(px(c.pos[0]));
    const Y = f1(py(c.pos[2]));
    o.push(`<circle cx="${X}" cy="${Y}" r="11" fill="#ffffff" stroke="#111" stroke-width="2.5"/><circle cx="${X}" cy="${Y}" r="15" fill="none" stroke="#111" stroke-width="1" stroke-dasharray="3 2"/>`);
    o.push(`<text x="${X}" y="${f1(py(c.pos[2]) + 4.5)}" font-size="13" font-weight="800" fill="#111" text-anchor="middle">${n + 1}</text>`);
  });
  return o.join('');
}

// ---- terrain layers of the ground plan (issue #92) --------------------------------------
/** Per nav cell inside the bounds over terrain: 1 open terrain floor, 2 slope nav keeps off (30–35°), 3 cliff (> 35°), 4 gentle but unreachable; else 0. */
const terrainCell = new Uint8Array(g.w * g.d);
const TINTS = ['#e2eadb', '#e5e8d2', '#e8e4c8', '#eaddbb', '#e9d4ad', '#e6c99e'];
const tintAt = new Uint8Array(g.w * g.d);
if (tb) {
  for (let j = 0; j < g.d; j++)
    for (let i = 0; i < g.w; i++) {
      const x = g.minX + i + 0.5;
      const z = g.minZ + j + 0.5;
      if (x < m.bounds.minX || x > m.bounds.maxX || z < m.bounds.minZ || z > m.bounds.maxZ || !terrainContains(tb, x, z)) continue;
      const c = j * g.w + i;
      const gk = groundAt[c]!;
      const [gx, gz] = terrainGradientAt(tb, x, z);
      const grade = Math.sqrt(gx * gx + gz * gz);
      terrainCell[c] = gk >= 0 ? (g.terrain[gk] === 1 ? 1 : 0) : grade > MAX_CLIMB_GRADE ? 3 : grade > NAV_TERRAIN_GRADE ? 2 : 4;
      tintAt[c] = Math.min(TINTS.length - 1, Math.floor(((terrainHeightAt(tb, x, z) - tb.min) / Math.max(1e-6, tb.max - tb.min)) * TINTS.length));
    }
}
/** Contour spacing: 1 m (every 5th bold), or 2 m (every 10 m bold) on terrain spanning more than 30 m. */
const contourStep = tb && tb.max - tb.min > 30 ? 2 : 1;
const contourMajor = contourStep * 5;

function terrainLayers(): string {
  if (!tb) return '';
  const o: string[] = [];
  for (let n = 0; n < TINTS.length; n++) o.push(cellRuns((i, j) => terrainCell[j * g.w + i] === 1 && !isCovered(i, j) && tintAt[j * g.w + i] === n, TINTS[n]!));
  o.push(cellRuns((i, j) => terrainCell[j * g.w + i] === 4, '#c9bfa8'));
  o.push(cellRuns((i, j) => terrainCell[j * g.w + i] === 2, 'url(#steepHatch)'));
  o.push(cellRuns((i, j) => terrainCell[j * g.w + i] === 3, 'url(#cliffHatch)'));
  const minor: string[] = [];
  const major: string[] = [];
  const labels: string[] = [];
  for (const { level, segments } of terrainContours(tb, contourStep)) {
    const isMajor = Math.abs(level / contourMajor - Math.round(level / contourMajor)) < 1e-9;
    const d = segments.map(([x0, z0, x1, z1]) => `M${f1(px(x0))} ${f1(py(z0))}L${f1(px(x1))} ${f1(py(z1))}`).join('');
    (isMajor ? major : minor).push(d);
    if (!isMajor) continue;
    // a few labels per bold line, spread out, inside the bounds
    const placed: [number, number][] = [];
    for (const [x0, z0, x1, z1] of segments) {
      const x = (x0 + x1) / 2;
      const z = (z0 + z1) / 2;
      if (x < m.bounds.minX + 4 || x > m.bounds.maxX - 4 || z < m.bounds.minZ + 4 || z > m.bounds.maxZ - 4) continue;
      if (placed.some(([a, b]) => (a - x) ** 2 + (b - z) ** 2 < 40 * 40)) continue;
      placed.push([x, z]);
      labels.push(label(x, z, `${hm(level)} m`, { size: 10, fill: '#5b4a2a', bg: '#fbf6ea', weight: 700 }));
    }
  }
  o.push(`<g clip-path="url(#playArea)" fill="none" stroke="#6f6248" stroke-linecap="round">`);
  o.push(`<path d="${minor.join('')}" stroke-width="0.8" stroke-opacity="0.45"/>`);
  o.push(`<path d="${major.join('')}" stroke-width="1.7" stroke-opacity="0.85"/>`);
  o.push(`</g>`, labels.join(''));
  return o.join('');
}

function render(level: Level): string {
  const o: string[] = [];
  const W = IMG_W;
  const H = IMG_H;
  o.push(`<rect width="${W}" height="${H}" fill="#f4f5f7"/>`);
  // Out of bounds / walls background.
  o.push(`<rect x="${f1(px(minX))}" y="${f1(py(maxZ))}" width="${f1((maxX - minX) * S)}" height="${f1((maxZ - minZ) * S)}" fill="${C.wall}"/>`);
  /** Sunk floor with no ground level over it, open to the sky. */
  const pitOpen = (i: number, j: number): boolean => isLower(i, j) && !isGround(i, j) && !isLowerCovered(i, j);
  if (level === 'ground') {
    o.push(cellRuns((i, j) => isGround(i, j) && !isCovered(i, j), C.ground));
    o.push(terrainLayers());
    o.push(cellRuns((i, j) => isGround(i, j) && isCovered(i, j), C.covered));
    // Upper-only cells (no ground under them reachable): faded amber.
    o.push(cellRuns((i, j) => isUpper(i, j) && !isGround(i, j), C.upper, 0.45));
    // Sunk floors with nothing at 0 m over them: open below (hatched).
    if (hasLower) o.push(cellRuns((i, j) => isLower(i, j) && !isGround(i, j) && !isUpper(i, j), 'url(#pitHatch)'));
  } else if (level === 'upper') {
    o.push(cellRuns((i, j) => isGround(i, j) || isUpper(i, j) || isLower(i, j), C.faded));
    // terrain too steep to be floor is still ground below, not a wall
    if (tb) o.push(cellRuns((i, j) => terrainCell[j * g.w + i]! >= 2, C.faded, 0.6));
    o.push(cellRuns((i, j) => isUpper(i, j), C.upper));
  } else {
    // Lower level: everything at 0 m and above faint, the sunk floors in full.
    o.push(cellRuns((i, j) => isGround(i, j) || isUpper(i, j) || terrainCell[j * g.w + i]! >= 2, C.faded, 0.55));
    o.push(cellRuns((i, j) => isLower(i, j) && !isLowerCovered(i, j), C.pit));
    o.push(cellRuns((i, j) => isLower(i, j) && isLowerCovered(i, j), C.pitCovered));
  }
  // Solid primitives of this level.
  for (const p of m.primitives) {
    if (p.solid === false || p.kind === 'ramp') continue;
    if (p.size[0] > mapW * 0.9) continue;
    // On terrain a piece's ground and sunk levels count from the ground under it (0 elsewhere).
    const under = level === 'upper' ? 0 : groundUnder(p.pos[0], p.pos[2]);
    const fl = floorOf(level) + under;
    const band: [number, number] = [fl + 0.5, fl + 3];
    const b0 = bottom(p);
    const t0 = top(p);
    if (level === 'ground' && b0 - under >= 3) continue;
    // Lower level: ground slabs around the pits (top at 0, bottom under the pit floor) are the pit edges, already shown by the cells.
    if (level === 'lower' && Math.abs(t0) < 0.3 && b0 < hLow - 0.3) continue;
    if (!(b0 < band[1] && t0 > band[0])) continue;
    const tall = t0 - Math.max(b0, fl) > 3;
    o.push(primShape(p, level === 'upper' ? (tall ? C.upperWall : '#b98a3a') : tall ? C.wall : C.cover));
  }
  // Ramps. A ramp whose top is at about 0 m and bottom below -1 m leads down into a sunk floor.
  for (const p of m.primitives) {
    if (p.kind !== 'ramp' || p.solid === false) continue;
    const [lo, hi] = rampEnds(p);
    const b0 = bottom(p);
    const t0 = top(p);
    const down = b0 < -1;
    // Off-level ramps: faint shape only (the lower plan shows only the ramps into the pits in full; the upper plan shows the pit ramps faint).
    if ((level === 'lower' && !down) || (level === 'upper' && down)) {
      o.push(primShape(p, C.ramp, `fill-opacity="0.3"`));
      continue;
    }
    o.push(primShape(p, C.ramp, `stroke="#1d6b49" stroke-width="1.5" fill-opacity="0.95"`));
    const cx = (lo[0] + hi[0]) / 2;
    // Pit ramps running along x: the label sits beside the arrow, not on it.
    const cz = (lo[1] + hi[1]) / 2 + (down && Math.abs(hi[0] - lo[0]) > Math.abs(hi[1] - lo[1]) ? Math.min(3.5, p.size[0] / 2 - 1.2) : 0);
    if (down && level === 'ground') {
      // Seen from the street: the arrow points downhill, into the pit.
      o.push(arrow(hi[0] + (lo[0] - hi[0]) * 0.12, hi[1] + (lo[1] - hi[1]) * 0.12, hi[0] + (lo[0] - hi[0]) * 0.86, hi[1] + (lo[1] - hi[1]) * 0.86, '#ffffff', false, 3.5));
      o.push(label(cx, cz, `RAMP DOWN ${hm(Math.round(t0))} → ${hm(Math.round(b0))} m`, { size: 11, bg: '#dff0f6' }));
    } else if (down) {
      o.push(arrow(lo[0] + (hi[0] - lo[0]) * 0.12, lo[1] + (hi[1] - lo[1]) * 0.12, lo[0] + (hi[0] - lo[0]) * 0.86, lo[1] + (hi[1] - lo[1]) * 0.86, '#ffffff', false, 3.5));
      o.push(label(cx, cz, `RAMP UP ${hm(Math.round(b0))} → ${hm(Math.round(t0))} m`, { size: 11, bg: '#e1f5ea' }));
    } else {
      o.push(arrow(lo[0] + (hi[0] - lo[0]) * 0.12, lo[1] + (hi[1] - lo[1]) * 0.12, lo[0] + (hi[0] - lo[0]) * 0.86, lo[1] + (hi[1] - lo[1]) * 0.86, '#ffffff', false, 3.5));
      o.push(label(cx, cz, `RAMP ${Math.round(b0)}→${Math.round(t0)} m`, { size: 11, bg: '#e1f5ea' }));
    }
  }
  // Covered ground (tunnels / rooms / under decks): dashed outline; upper floors outline.
  if (level === 'ground') {
    o.push(cellOutline(isCovered, C.coveredLine, 2.5, '8 5'));
    o.push(cellOutline((i, j) => isUpper(i, j), C.upperLine, 2, '3 4'));
    // Sunk floors under something at 0 m (an underpass below a dock): their edge, dashed.
    if (hasLower) o.push(cellOutline((i, j) => isLower(i, j) && (isGround(i, j) || isUpper(i, j)), C.pitLine, 2.5, '4 4'));
  } else if (level === 'upper') {
    o.push(cellOutline((i, j) => isGround(i, j) && isCovered(i, j), C.coveredLine, 1.8, '8 5'));
  } else {
    o.push(cellOutline((i, j) => isLower(i, j) && isLowerCovered(i, j), C.pitLine, 2.5, '8 5'));
    o.push(cellOutline(pitOpen, C.pitLine, 1.5, '1 0'));
  }
  // Lanes.
  for (const l of lanesOf(level).slice(0, 12)) o.push(laneSvg(l));
  o.push(markers(level));
  // Building labels.
  for (const r of m.interiors ?? []) {
    if (r.floors === 0) continue; // overhead decks (balconies, bridges): not buildings
    if ((level === 'lower') !== (r.base ?? 0) < -1) continue; // sunk rooms (underpass): lower plan only
    const cx = (r.min[0] + r.max[0]) / 2;
    const cz = (r.min[1] + r.max[1]) / 2;
    const floors = r.floors ?? 1;
    const name = r.name ?? 'Building';
    const txt = name === 'Tunnel' ? (level === 'ground' ? `TUNNEL ${tunnelLen(r)} m (under terrace)` : 'TERRACE (over tunnel)') : `${name.toUpperCase()} · ${floors} floor${floors > 1 ? 's' : ''}`;
    // Outside the building, on the side away from the map centre line (keeps the inside clear).
    const lz = cz >= 0 ? r.max[1] + 2.6 : r.min[1] - 2.6;
    if (name === 'Tunnel' || level !== 'upper' || floors > 1) o.push(label(cx, lz, txt, { size: 13, bg: level === 'ground' ? '#ece9f9' : level === 'lower' ? '#dff0f6' : '#fff1d0' }));
  }
  // Outline dimensions.
  const bx0 = px(m.bounds.minX);
  const bx1 = px(m.bounds.maxX);
  const by0 = py(m.bounds.maxZ);
  const by1 = py(m.bounds.minZ);
  o.push(`<rect x="${f1(bx0)}" y="${f1(by0)}" width="${f1(bx1 - bx0)}" height="${f1(by1 - by0)}" fill="none" stroke="#111" stroke-width="2"/>`);
  o.push(`<path d="M${f1(bx0)} ${f1(by0 - 18)}H${f1(bx1)}" stroke="#111" stroke-width="1.5" marker-start="url(#dim)" marker-end="url(#dim)"/>`);
  o.push(`<text x="${f1((bx0 + bx1) / 2)}" y="${f1(by0 - 24)}" font-size="15" font-weight="700" text-anchor="middle" fill="#111">${mapW} m</text>`);
  o.push(`<path d="M${f1(bx0 - 18)} ${f1(by0)}V${f1(by1)}" stroke="#111" stroke-width="1.5" marker-start="url(#dim)" marker-end="url(#dim)"/>`);
  o.push(`<text x="${f1(bx0 - 26)}" y="${f1((by0 + by1) / 2)}" font-size="15" font-weight="700" text-anchor="middle" fill="#111" transform="rotate(-90 ${f1(bx0 - 26)} ${f1((by0 + by1) / 2)})">${mapD} m</text>`);
  // Title.
  const lvl = level === 'ground' ? 'GROUND LEVEL' : level === 'upper' ? `UPPER LEVEL (${hUp} m)` : `LOWER LEVEL (${hm(hLow)} m)`;
  o.push(`<text x="${PAD}" y="34" font-size="26" font-weight="800" fill="#111">${esc(m.name)} — ${lvl}</text>`);
  const sym = mirrored ? 'mirror-symmetric' : 'not mirrored · fairness measured';
  o.push(`<text x="${PAD + 640}" y="34" font-size="16" fill="#444">${mapW} × ${mapD} m playable (${Math.round(mapW * mapD).toLocaleString('en')} m²) · ${sym} · north up · drawn from the map data</text>`);
  // Legend.
  const LX = IMG_W - LEGEND_W + 10;
  let LY = OY + 4;
  const row = (sw: string, text: string): void => {
    o.push(`<g transform="translate(${LX} ${LY})">${sw}<text x="44" y="14" font-size="14" fill="#222">${esc(text)}</text></g>`);
    LY += 26;
  };
  const box = (fill: string, extra = ''): string => `<rect x="0" y="2" width="34" height="16" fill="${fill}" ${extra}/>`;
  o.push(`<text x="${LX}" y="${LY - 10}" font-size="17" font-weight="800" fill="#111">Legend</text>`);
  LY += 4;
  if (level === 'ground') {
    row(box(C.ground), 'open ground floor');
    row(box(C.covered, `stroke="${C.coveredLine}" stroke-dasharray="6 4" stroke-width="2"`), 'covered: tunnel / rooms / under deck');
    row(box(C.upper, `fill-opacity="0.45"`), 'upper floor only (no ground below)');
    row(box('none', `stroke="${C.upperLine}" stroke-dasharray="3 4" stroke-width="2"`), `edge of the upper floor overhead`);
    row(box(C.wall), 'wall (taller than a robot)');
    row(box(C.cover), 'low cover (shoot over it)');
    if (hasLower) {
      row(box('url(#pitHatch)'), `open below (${hm(hLow)} m): pit / cut, see lower plan`);
      row(box('none', `stroke="${C.pitLine}" stroke-dasharray="4 4" stroke-width="2.5"`), `edge of a covered floor below (${hm(hLow)} m)`);
    }
    if (tb) {
      const ramp = TINTS.map((c, n) => `<rect x="${(n * 34) / TINTS.length}" y="2" width="${34 / TINTS.length + 0.3}" height="16" fill="${c}"/>`).join('');
      row(ramp, `terrain floor, low → high (${f1(tb.min)} to ${f1(tb.max)} m)`);
      row(`<path d="M0 6H34" stroke="#6f6248" stroke-width="0.8" stroke-opacity="0.6"/><path d="M0 14H34" stroke="#6f6248" stroke-width="1.7"/>`, `contours every ${contourStep} m (${contourMajor} m bold)`);
      row(box('url(#steepHatch)'), 'slope 30–35°: robots climb, nav keeps off');
      row(box('url(#cliffHatch)'), 'cliff > 35°: nobody climbs (robots slide)');
      row(box('#c9bfa8'), 'ground reached only up a cliff (not floor)');
    }
  } else if (level === 'lower') {
    row(box(C.pit, `stroke="${C.pitLine}" stroke-width="1.5"`), `sunk floor ${hm(hLow)} m, open above`);
    row(box(C.pitCovered, `stroke="${C.pitLine}" stroke-dasharray="6 4" stroke-width="2"`), `sunk floor ${hm(hLow)} m, covered (underpass)`);
    row(box(C.faded, `fill-opacity="0.55"`), '0 m and above (faint, for orientation)');
    row(box(C.wall), 'wall / pit side (taller than a robot)');
    row(box(C.cover), 'low cover (shoot over it)');
  } else {
    row(box(C.upper), `upper floor, ${hUp} m (walkable)`);
    row(box(C.faded), 'ground level below');
    row(box(C.upperWall), 'wall on the upper floor');
    row(box('#b98a3a'), 'parapet / low cover');
    row(`<path d="M17 2l7 12h-14z" fill="#6b3fa0"/>`, 'perch (bots hold these)');
  }
  row(box(C.ramp, `stroke="#1d6b49"`) + `<path d="M5 10H28" stroke="#fff" stroke-width="2.5" marker-end="url(#ah-ffffff)"/>`, level === 'ground' && hasLower ? 'ramp, arrow = uphill (DOWN: downhill)' : 'ramp, arrow = uphill');
  row(box(C.lift, `stroke="#7a5d00" stroke-width="2"`), 'lift (6 × 6 m platform)');
  row(`<circle cx="9" cy="10" r="8" fill="${C.pad}" stroke="#6b4300" stroke-width="2"/><path d="M18 10 Q26 0 33 10" stroke="${C.pad}" stroke-width="3" fill="none" stroke-dasharray="5 3"/>`, 'jump pad → landing');
  row(`<path d="M2 10H32" stroke="${C.lane}" stroke-width="3"/><rect x="9" y="3" width="16" height="14" rx="3" fill="${C.lane}"/>`, 'clear sight line ≥ 60 m (length)');
  row(`<circle cx="17" cy="10" r="7" fill="${C.pickup}"/><path d="M13 10H21M17 6V14" stroke="#fff" stroke-width="2.4"/>`, 'pick-up spot');
  if (level === 'ground') {
    row(`<circle cx="9" cy="10" r="6" fill="${C.red}"/><circle cx="25" cy="10" r="6" fill="${C.blue}"/>`, 'spawns (red / blue)');
    row(`<rect x="3" y="3" width="14" height="14" fill="#2a2a2a" stroke="${C.red}" stroke-width="2.5"/>`, 'battery stand (Battery Run)');
    row(`<circle cx="10" cy="10" r="7" fill="#222" stroke="${C.red}" stroke-width="2.5"/><path d="M20 3l12 14M32 3l-12 14" stroke="${C.red}" stroke-width="3"/>`, 'bomb spawn / target (Bomb Squad)');
    row(`<circle cx="17" cy="10" r="9" fill="${C.red}" fill-opacity="0.13" stroke="${C.red}" stroke-dasharray="5 3" stroke-width="2"/>`, 'base (team deathmatch respawn)');
  }
  // Contested ground (fairness): numbers, names, level and (if measured) red / blue times.
  const contested = m.fairness?.contested ?? [];
  if (contested.length) {
    LY += 10;
    o.push(`<text x="${LX}" y="${LY + 4}" font-size="15" font-weight="800" fill="#111">Contested ground</text>`);
    LY += 12;
    contested.forEach((c, n) => {
      const lv = levelOf(relY(c.pos));
      const r = fair?.contested[n];
      const t = r ? ` · R ${r.red.toFixed(1)} / B ${r.blue.toFixed(1)} s` : '';
      const here = lv === level;
      o.push(
        `<g transform="translate(${LX} ${LY})" opacity="${here ? 1 : 0.55}"><circle cx="11" cy="10" r="9" fill="#fff" stroke="#111" stroke-width="2"/><text x="11" y="14" font-size="11" font-weight="800" fill="#111" text-anchor="middle">${n + 1}</text>` +
          `<text x="28" y="14" font-size="13" fill="#222">${esc(`${c.name}${here ? '' : ` (${lv})`}${t}`)}</text></g>`,
      );
      LY += 21;
    });
  }
  // Scale bar + true-size robot.
  LY += 16;
  o.push(`<text x="${LX}" y="${LY}" font-size="15" font-weight="800" fill="#111">Scale</text>`);
  LY += 14;
  // 50 m, or 20 m where 50 m would run out of the legend (small maps drawn large)
  const bar = 50 * S > LEGEND_W - 10 ? 20 : 50;
  for (let n = 0; n < 5; n++) o.push(`<rect x="${f1(LX + ((n * bar) / 5) * S)}" y="${LY}" width="${f1((bar / 5) * S)}" height="10" fill="${n % 2 ? '#fff' : '#111'}" stroke="#111"/>`);
  o.push(`<text x="${LX}" y="${LY + 28}" font-size="13" fill="#222">0</text><text x="${f1(LX + bar * S)}" y="${LY + 28}" font-size="13" fill="#222" text-anchor="middle">${bar} m</text>`);
  LY += 48;
  o.push(`<rect x="${LX}" y="${LY}" width="${f1(2.8 * S)}" height="${f1(2.3 * S)}" fill="#111"/>`);
  o.push(`<text x="${f1(LX + 2.8 * S + 10)}" y="${f1(LY + 2.3 * S - 2)}" font-size="13" fill="#222">one robot at true size (widest chassis, 2.3 × 2.8 m)</text>`);
  LY += Math.max(34, 2.3 * S + 16); // (a small map's robot is drawn taller than the row)
  const notes =
    level === 'ground'
      ? [
          `Ground floor 0 m; upper floor ${hUp} m (decks, terraces,`,
          'bridges, balconies). Covered ground = ceiling within 14 m.',
          'Sight lines: unbroken rays 2.4 m up (turret height),',
          'on standable floor at both ends, ≥ 4 m wide bands.',
          ...(hasLower ? [`Rays over an open pit count (rim to rim).`, `Sunk floors ${hm(hLow)} m: see layout-lower.png.`] : []),
          ...(tb
            ? ['Terrain: levels count from the ground under a point.', 'Sight lines here run 2.4 m over the ground at', 'both ends, sloping with the land.']
            : []),
        ]
      : level === 'upper'
        ? [`Upper floor ${hUp} m: walk / drop (7 m, no damage) to ground.`, `Sight lines at ${f1(hUp + 2.4)} m over the upper floor.`]
        : [
            `Sunk floors ${hm(hLow)} m (cut, pit, underpass): ramps up to 0 m.`,
            'Covered = something solid within 14 m above.',
            `Sight lines at ${hm(Number(f1(hLow + 2.4)))} m (turret height over this floor).`,
          ];
  for (const t of notes) {
    o.push(`<text x="${LX}" y="${LY}" font-size="13" fill="#444">${esc(t)}</text>`);
    LY += 18;
  }
  const defs =
    `<defs>` +
    `<marker id="lh" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="${C.lane}"/></marker>` +
    `<marker id="dim" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="#111"/></marker>` +
    [C.pad, '#ffffff'].map((c) => `<marker id="ah-${c.slice(1)}" viewBox="0 0 10 10" refX="6" refY="5" markerWidth="4" markerHeight="4" orient="auto"><path d="M0 0L10 5L0 10z" fill="${c}"/></marker>`).join('') +
    `<pattern id="pitHatch" patternUnits="userSpaceOnUse" width="9" height="9" patternTransform="rotate(45)"><rect width="9" height="9" fill="${C.pit}"/><path d="M0 0V9" stroke="${C.pitLine}" stroke-width="2.2"/></pattern>` +
    (tb
      ? `<pattern id="steepHatch" patternUnits="userSpaceOnUse" width="8" height="8" patternTransform="rotate(-45)"><rect width="8" height="8" fill="#e3d2b0"/><path d="M0 0V8" stroke="#a5814a" stroke-width="2"/></pattern>` +
        `<pattern id="cliffHatch" patternUnits="userSpaceOnUse" width="6" height="6" patternTransform="rotate(45)"><rect width="6" height="6" fill="#a98a5e"/><path d="M0 0V6M0 3H6" stroke="#5e4424" stroke-width="1.8"/></pattern>` +
        `<clipPath id="playArea"><rect x="${f1(px(m.bounds.minX))}" y="${f1(py(m.bounds.maxZ))}" width="${f1((m.bounds.maxX - m.bounds.minX) * S)}" height="${f1((m.bounds.maxZ - m.bounds.minZ) * S)}"/></clipPath>`
      : '') +
    `</defs>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="Helvetica, Arial, sans-serif">${defs}${o.join('')}</svg>`;
}

mkdirSync(outDir, { recursive: true });
const levels: Level[] = ['ground', ...(hasUpper ? ['upper' as const] : []), ...(hasLower ? ['lower' as const] : [])];
// Every sight line >= 60 m per level (band centre line), so the author can fix them without reading pixels.
console.log('sight lines >= 60 m (level, length, from → to, band width):');
for (const level of levels) {
  for (const l of lanesOf(level)) {
    const c = (l.c0 + l.c1) / 2;
    const [x0, z0, x1, z1] = l.axis === 'x' ? [l.a0, c, l.a1, c] : [c, l.a0, c, l.a1];
    console.log(`  ${level.padEnd(6)}, ${f1(l.len).padStart(5)} m, (${f1(x0)}, ${f1(z0)}) → (${f1(x1)}, ${f1(z1)})  · ${Math.round(l.c1 - l.c0 + 1)} m wide`);
  }
}
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  const page = await browser.newPage({ viewport: { width: IMG_W, height: IMG_H } });
  for (const level of levels) {
    const svg = render(level);
    const name = level === 'ground' ? 'layout' : `layout-${level}`;
    if (keepSvg) writeFileSync(`${outDir}/${name}.svg`, svg);
    await page.setContent(`<!doctype html><html><body style="margin:0">${svg}</body></html>`);
    await page.screenshot({ path: `${outDir}/${name}.png`, clip: { x: 0, y: 0, width: IMG_W, height: IMG_H } });
    console.log(`wrote ${outDir}/${name}.png (${IMG_W}x${IMG_H})`);
  }
} finally {
  await browser.close();
  w.dispose();
}
