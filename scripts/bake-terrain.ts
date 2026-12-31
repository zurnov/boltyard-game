// Bake every map's terrain (issue #92): `npm run bake:terrain [-- ids…] [--out=shots/terrain] [--check]`.
// For each map with terrain (registered or a dev map such as terrainlab, or the ids given): bakes
// its features, prints the grid, the height range, how much of it is floor (≤ 30°), climbable
// (30–35°) and cliff (> 35°), the terrainHash against the map's pin, and the time a bake and a
// registration take (cold: a fresh copy of the definition each run, median of 7), then writes
// <out>/<id>.bin (shared/maps/terrainBin.ts). --check exits 1 when a hash differs from its pin.
// The game never reads these files: every side bakes from the map's code (same bytes); the files
// are for tools (the browser editor, #98) and for looking at.
import { mkdirSync, writeFileSync } from 'node:fs';
import { MAX_CLIMB_GRADE } from '../src/shared/constants';
import { registerMap } from '../src/shared/maps';
import { terrainMaps } from '../src/shared/maps/devMaps';
import { bakeTerrain, terrainHash, type BakedTerrain, type TerrainDef } from '../src/shared/maps/terrain';
import { encodeTerrain } from '../src/shared/maps/terrainBin';
import { NAV_TERRAIN_GRADE } from '../src/sim/nav/grid';

const args = process.argv.slice(2);
const ids = args.filter((a) => !a.startsWith('--'));
const outDir = args.find((a) => a.startsWith('--out='))?.slice(6) ?? 'shots/terrain';
const check = args.includes('--check');

const maps = terrainMaps().filter((m) => ids.length === 0 || ids.includes(m.id));
for (const id of ids) if (!maps.some((m) => m.id === id)) throw new Error(`bake-terrain: no map with terrain called "${id}"`);

/** Median milliseconds of `n` runs of `f`. */
function time(n: number, f: () => void): number {
  const t: number[] = [];
  for (let i = 0; i < n; i++) {
    const t0 = performance.now();
    f();
    t.push(performance.now() - t0);
  }
  return t.sort((a, b) => a - b)[n >> 1]!;
}

/** Share of triangles at most `lo`, between, and over `hi` grade. */
function slopes(t: BakedTerrain, lo: number, hi: number): [number, number, number] {
  const out: [number, number, number] = [0, 0, 0];
  const s = t.cols + 1;
  const h = t.heights;
  for (let r = 0; r < t.rows; r++) {
    for (let c = 0; c < t.cols; c++) {
      const i = r * s + c;
      const a = [(h[i + 1]! - h[i]!) / t.cell, (h[i + s]! - h[i]!) / t.cell];
      const b = [(h[i + s + 1]! - h[i + s]!) / t.cell, (h[i + s + 1]! - h[i + 1]!) / t.cell];
      for (const [gx, gz] of [a, b]) {
        const g = Math.sqrt(gx! * gx! + gz! * gz!);
        out[g <= lo ? 0 : g <= hi ? 1 : 2]++;
      }
    }
  }
  const n = 2 * t.cols * t.rows;
  return [out[0] / n, out[1] / n, out[2] / n];
}

mkdirSync(outDir, { recursive: true });
const pct = (v: number): string => `${(v * 100).toFixed(1)}%`;
let bad = 0;
for (const m of maps) {
  const def = m.terrain!;
  const fresh = (): TerrainDef => ({ ...def });
  const t = bakeTerrain(def);
  const hash = terrainHash(t);
  const pin = def.hash ?? '(none)';
  const ok = hash === def.hash;
  if (!ok) bad++;
  const bakeMs = time(7, () => bakeTerrain(fresh()));
  const registerMs = time(7, () => registerMap({ ...m, id: `${m.id}-bake-timing`, terrain: fresh() }));
  const [flat, steep, cliff] = slopes(t, NAV_TERRAIN_GRADE, MAX_CLIMB_GRADE);
  const file = `${outDir}/${m.id}.bin`;
  const bytes = encodeTerrain(t);
  writeFileSync(file, bytes);
  console.log(`${m.id}: ${t.cols} × ${t.rows} cells of ${t.cell} m (${(t.cols + 1) * (t.rows + 1)} heights), ${t.min.toFixed(2)} to ${t.max.toFixed(2)} m`);
  console.log(`  slopes: floor ≤ 30° ${pct(flat)} · climbable 30–35° ${pct(steep)} · cliff > 35° ${pct(cliff)}`);
  console.log(`  hash ${hash} · pin ${pin} · ${ok ? 'ok' : 'DIFFERS: update the pin in the map if the change is meant'}`);
  console.log(`  bake ${bakeMs.toFixed(2)} ms · registration (bake + snap) ${registerMs.toFixed(2)} ms`);
  console.log(`  wrote ${file} (${bytes.byteLength} bytes)`);
}
if (maps.length === 0) console.log('no maps with terrain');
if (check && bad) process.exit(1);
