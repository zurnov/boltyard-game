// `npm run sim` once per rotation map, all at the same time (one process per map), so the bot
// matches use every core. CI runs it: the gate's smoke test (seeds 1 2) and the nightly
// fairness runs (more seeds). Each map's output is printed whole, in map order, and saved to
// <out>/sim-<map>.txt with --out. Exits 1 if any map's run failed (a match threw or did not end).
// Usage: npm run sim:parallel -- [--out=<dir>] [npm run sim options and seeds, except --maps]
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { BATTLE_MAP_IDS } from '../src/shared/maps';

const argv = process.argv.slice(2);
const out = argv.find((a) => a.startsWith('--out='))?.slice('--out='.length);
const simArgs = argv.filter((a) => !a.startsWith('--out='));
if (simArgs.some((a) => a.startsWith('--maps='))) throw new Error('sim-parallel plays every rotation map; leave out --maps (or use npm run sim)');
const sim = fileURLToPath(new URL('./headless-match.ts', import.meta.url));

interface Result {
  map: string;
  code: number;
  output: string;
}

function run(map: string): Promise<Result> {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, ['--import', 'tsx', sim, `--maps=${map}`, ...simArgs], { stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    p.stdout.on('data', (d) => (output += d));
    p.stderr.on('data', (d) => (output += d));
    p.on('error', (e) => resolve({ map, code: 1, output: `${output}\n${e.stack ?? e}` }));
    p.on('close', (code) => resolve({ map, code: code ?? 1, output }));
  });
}

const t0 = Date.now();
const results = await Promise.all(BATTLE_MAP_IDS.map(run));
if (out) mkdirSync(out, { recursive: true });
for (const r of results) {
  console.log(`\n===== ${r.map} (exit ${r.code})\n${r.output.trimEnd()}`);
  if (out) writeFileSync(`${out}/sim-${r.map}.txt`, r.output);
}
const failed = results.filter((r) => r.code !== 0).map((r) => r.map);
console.log(`\n${results.length} maps in ${Math.round((Date.now() - t0) / 1000)} s: ${failed.length ? `FAILED on ${failed.join(', ')}` : 'all finished'}`);
process.exit(failed.length ? 1 : 0);
