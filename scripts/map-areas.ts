// Issue #97: the named areas of a map (MapDef.areas) over its nav grid, for authoring them.
// Prints how many walkable nav nodes each area holds and every patch of walkable floor no area
// claims (as boxes of world x / z with their heights), and writes one PNG per nav layer: each
// walkable node coloured by its area (darker = lower), unclaimed nodes magenta, a 10 m grid with
// world coordinates, and each area's name over its nodes.
// Usage: npx tsx scripts/map-areas.ts [mapId] [--out=shots/<mapId>-areas] [--no-png]
import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { areaAt } from '../src/shared/maps/areas';
import { registerDevMap } from '../src/shared/maps/devMaps';
import type { MapArea } from '../src/shared/maps/types';
import { World } from '../src/sim';

const args = process.argv.slice(2);
const id = args.find((a) => !a.startsWith('--')) ?? 'foundry2';
const outDir = args.find((a) => a.startsWith('--out='))?.slice(6) ?? `shots/${id}-areas`;
const png = !args.includes('--no-png');

registerDevMap(id);
const w = await World.create({ map: id, mode: 'tdm', players: [], seed: 1 });
const m = w.map;
const g = w.nav;
const areas = m.areas ?? [];
const indexOf = new Map<MapArea, number>(areas.map((a, i) => [a, i]));

/** Per node: area index, -1 unclaimed, -2 not walkable. */
const owner = new Int32Array(g.size).fill(-2);
const counts = new Array<number>(areas.length).fill(0);
let walkable = 0;
for (let k = 0; k < g.size; k++) {
  if (!g.walkable[k]) continue;
  walkable++;
  const c = g.centerOf(k);
  const a = areaAt(m, c[0], c[1], c[2]);
  const i = a ? indexOf.get(a)! : -1;
  owner[k] = i;
  if (i >= 0) counts[i]!++;
}

// unclaimed patches: 4-connected within a layer
const seen = new Uint8Array(g.size);
const patches: { n: number; x0: number; x1: number; z0: number; z1: number; y0: number; y1: number; layer: number }[] = [];
for (let k = 0; k < g.size; k++) {
  if (owner[k] !== -1 || seen[k]) continue;
  const layer = g.layerOf(k);
  const p = { n: 0, x0: Infinity, x1: -Infinity, z0: Infinity, z1: -Infinity, y0: Infinity, y1: -Infinity, layer };
  const stack = [k];
  seen[k] = 1;
  while (stack.length) {
    const q = stack.pop()!;
    const c = g.centerOf(q);
    p.n++;
    p.x0 = Math.min(p.x0, c[0]);
    p.x1 = Math.max(p.x1, c[0]);
    p.z0 = Math.min(p.z0, c[2]);
    p.z1 = Math.max(p.z1, c[2]);
    p.y0 = Math.min(p.y0, c[1]);
    p.y1 = Math.max(p.y1, c[1]);
    const [i, j] = g.ijOf(q);
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      if (!g.inBounds(i + di, j + dj)) continue;
      const n = g.node(i + di, j + dj, layer);
      if (owner[n] === -1 && !seen[n]) {
        seen[n] = 1;
        stack.push(n);
      }
    }
  }
  patches.push(p);
}
patches.sort((a, b) => b.n - a.n);

const unclaimed = patches.reduce((s, p) => s + p.n, 0);
console.log(`${m.name} (${id}): ${areas.length} areas, ${walkable} walkable nav nodes, ${unclaimed} unclaimed`);
for (const [i, a] of areas.entries()) {
  const band = a.minY === undefined && a.maxY === undefined ? '' : ` [${a.minY ?? '-∞'}, ${a.maxY ?? '∞'})`;
  console.log(`  ${String(counts[i]).padStart(6)}  ${a.name}${band}`);
}
const f = (v: number): string => v.toFixed(1);
for (const p of patches.slice(0, 40)) console.log(`  unclaimed ${String(p.n).padStart(5)} nodes, layer ${p.layer}: x ${f(p.x0)}..${f(p.x1)}, z ${f(p.z0)}..${f(p.z1)}, y ${f(p.y0)}..${f(p.y1)}`);
if (patches.length > 40) console.log(`  … and ${patches.length - 40} more patches`);

if (png) {
  mkdirSync(outDir, { recursive: true });
  const S = 6;
  const W = g.w * S;
  const H = g.d * S;
  const PAD = 40;
  const hue = (i: number): number => (i * 137.508) % 360;
  let lo = Infinity;
  let hi = -Infinity;
  for (let k = 0; k < g.size; k++) {
    if (!g.walkable[k]) continue;
    lo = Math.min(lo, g.height[k]!);
    hi = Math.max(hi, g.height[k]!);
  }
  // north (+z) up, as in the plans: row j is drawn from the top at d - 1 - j
  const sx = (x: number): number => PAD + (x - g.minX) * S;
  const sz = (z: number): number => PAD + (g.d - (z - g.minZ)) * S;
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await browser.newPage({ viewport: { width: W + PAD * 2, height: H + PAD * 2 } });
  for (let l = 0; l < g.layers; l++) {
    const parts: string[] = [];
    const sums = new Map<number, { x: number; z: number; n: number; y: number }>();
    let any = false;
    for (let j = 0; j < g.d; j++) {
      for (let i = 0; i < g.w; i++) {
        const k = g.node(i, j, l);
        const x = PAD + i * S;
        const y = PAD + (g.d - 1 - j) * S;
        if (owner[k] === -2) {
          if (l === 0) parts.push(`<rect x="${x}" y="${y}" width="${S}" height="${S}" fill="#2a2d33"/>`);
          continue;
        }
        any = true;
        const o = owner[k]!;
        const t = hi > lo ? (g.height[k]! - lo) / (hi - lo) : 0.5;
        const fill = o < 0 ? '#ff00d4' : `hsl(${hue(o).toFixed(0)},70%,${(30 + t * 45).toFixed(0)}%)`;
        parts.push(`<rect x="${x}" y="${y}" width="${S}" height="${S}" fill="${fill}"/>`);
        if (o >= 0) {
          const c = g.centerOf(k);
          const s = sums.get(o) ?? { x: 0, z: 0, n: 0, y: 0 };
          s.x += c[0];
          s.z += c[2];
          s.y += c[1];
          s.n++;
          sums.set(o, s);
        }
      }
    }
    if (!any) continue;
    for (let x = Math.ceil(g.minX / 10) * 10; x <= g.minX + g.w; x += 10) parts.push(`<line x1="${sx(x)}" y1="${PAD}" x2="${sx(x)}" y2="${PAD + H}" stroke="#000" stroke-opacity="${x === 0 ? 0.6 : 0.18}"/><text x="${sx(x)}" y="${PAD - 8}" font-size="11" text-anchor="middle">${x}</text>`);
    for (let z = Math.ceil(g.minZ / 10) * 10; z <= g.minZ + g.d; z += 10) parts.push(`<line x1="${PAD}" y1="${sz(z)}" x2="${PAD + W}" y2="${sz(z)}" stroke="#000" stroke-opacity="${z === 0 ? 0.6 : 0.18}"/><text x="${PAD - 6}" y="${sz(z) + 4}" font-size="11" text-anchor="end">${z}</text>`);
    for (const [o, s] of sums) {
      const a = areas[o]!;
      parts.push(`<polygon points="${a.poly.map(([x, z]) => `${sx(x)},${sz(z)}`).join(' ')}" fill="none" stroke="hsl(${hue(o).toFixed(0)},80%,25%)" stroke-width="2" stroke-dasharray="6 4"/>`);
      const label = `${a.name} (${f(s.y / s.n)})`;
      parts.push(`<text x="${sx(s.x / s.n)}" y="${sz(s.z / s.n)}" font-size="13" font-weight="700" text-anchor="middle" fill="#fff" stroke="#000" stroke-width="3" paint-order="stroke">${label}</text>`);
    }
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W + PAD * 2}" height="${H + PAD * 2}" font-family="sans-serif"><rect width="100%" height="100%" fill="#f4f5f7"/>${parts.join('')}<text x="${PAD}" y="16" font-size="14" font-weight="700">${m.name} — nav layer ${l} (heights ${f(lo)}..${f(hi)} m; magenta = no area)</text></svg>`;
    await page.setContent(`<!doctype html><html><body style="margin:0">${svg}</body></html>`);
    const file = `${outDir}/areas-layer${l}.png`;
    await page.screenshot({ path: file });
    writeFileSync(`${outDir}/areas-layer${l}.svg`, svg);
    console.log(`wrote ${file}`);
  }
  await browser.close();
}
