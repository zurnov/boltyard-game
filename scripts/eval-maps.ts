// Map side balance from side-swapped paired bot matches (issue #88): every mode on every rotation
// map, each seed played twice with the rosters exchanged between red and blue, written as a
// markdown report (per map and mode: per-side wins, red's share with a 95% Wilson interval over
// games and a 95% t interval over pairs, the paired tests, first contact, objective timings).
// Usage: npm run eval:maps -- [--seeds=32] [--first=1] [--maps=…] [--modes=…] [--jobs=N]
//                             [--chunk=8] [--out=research/map-balance.md] [--json=<file>]
//        npm run eval:maps -- --from=<file> [--out=…]   (re-write the report from saved matches)
// It runs `npm run sim -- --swap --json` in child processes, a few seeds of one map and mode
// each, at most --jobs at a time (default half the cores, so other work on the machine keeps its
// share). --json keeps every match. Exits 1 if any match threw or failed to end (the report is
// still written).
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BATTLE_MAP_IDS } from '../src/shared/maps';
import { BATTLE_MODE_IDS } from '../src/sim/modes';
import { LEAN_ALPHA, leanOf, objectivesTable, type SideRecord, sidesTable, summarizeSides } from './side-stats';

const argv = process.argv.slice(2);
const opt = (k: string, d: string): string => argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3) ?? d;
const from = opt('from', '');
const out = opt('out', 'research/map-balance.md');
const jsonOut = opt('json', '');

interface Saved {
  seeds: number[];
  maps: string[];
  modes: string[];
  jobs: number;
  seconds: number;
  commit: string;
  date: string;
  failures: string[];
  records: SideRecord[];
}

const saved: Saved = from ? (JSON.parse(readFileSync(from, 'utf8')) as Saved) : await play();
if (jsonOut) writeFileSync(jsonOut, JSON.stringify(saved));
writeFileSync(out, report(saved));
console.log(`${saved.records.length} matches in ${saved.seconds} s on ${saved.jobs} processes; report written to ${out}`);
for (const f of saved.failures) console.error(`FAILED ${f}`);
process.exit(saved.failures.length ? 1 : 0);

async function play(): Promise<Saved> {
  const nSeeds = Number(opt('seeds', '32'));
  const first = Number(opt('first', '1'));
  const maps = opt('maps', BATTLE_MAP_IDS.join(',')).split(',');
  const modes = opt('modes', BATTLE_MODE_IDS.join(',')).split(',');
  const jobs = Math.max(1, Number(opt('jobs', String(Math.max(1, Math.floor(availableParallelism() / 2))))));
  const chunk = Math.max(1, Number(opt('chunk', '8')));
  const seeds = Array.from({ length: nSeeds }, (_, i) => first + i);
  const sim = fileURLToPath(new URL('./headless-match.ts', import.meta.url));
  const tmp = mkdtempSync(join(tmpdir(), 'boltyard-eval-maps-'));

  interface Task {
    map: string;
    mode: string;
    seeds: number[];
    file: string;
  }
  const tasks: Task[] = [];
  for (const map of maps)
    for (const mode of modes)
      for (let i = 0; i < seeds.length; i += chunk) tasks.push({ map, mode, seeds: seeds.slice(i, i + chunk), file: join(tmp, `${map}-${mode}-${i}.json`) });

  const t0 = Date.now();
  const failures: string[] = [];
  let done = 0;
  const run = (t: Task): Promise<void> =>
    new Promise((resolve) => {
      const p = spawn(process.execPath, ['--import', 'tsx', sim, `--maps=${t.map}`, `--modes=${t.mode}`, '--swap', '--quiet', `--json=${t.file}`, ...t.seeds.map(String)], { stdio: ['ignore', 'pipe', 'pipe'] });
      let output = '';
      p.stdout.on('data', (d) => (output += d));
      p.stderr.on('data', (d) => (output += d));
      let finished = false;
      const finish = (code: number | null, err?: Error): void => {
        if (finished) return;
        finished = true;
        done++;
        if (code !== 0) failures.push(`${t.map} ${t.mode} seeds ${t.seeds.join(',')} (exit ${code}):\n${output.trimEnd()}${err ? `\n${err.stack}` : ''}`);
        process.stdout.write(`\r${done}/${tasks.length} runs, ${Math.round((Date.now() - t0) / 1000)} s`);
        resolve();
      };
      p.on('error', (e) => finish(1, e));
      p.on('close', (code) => finish(code));
    });

  const queue = [...tasks];
  const records: SideRecord[] = [];
  try {
    await Promise.all(
      Array.from({ length: Math.min(jobs, tasks.length) }, async () => {
        for (let t = queue.shift(); t; t = queue.shift()) await run(t);
      }),
    );
    for (const t of tasks) {
      try {
        records.push(...(JSON.parse(readFileSync(t.file, 'utf8')) as SideRecord[]));
      } catch {
        /* that run failed before writing; it is listed in failures */
      }
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
  const seconds = Math.round((Date.now() - t0) / 1000);
  console.log('');
  const commit = await new Promise<string>((resolve) => {
    const p = spawn('git', ['rev-parse', '--short', 'HEAD'], { stdio: ['ignore', 'pipe', 'ignore'] });
    let s = '';
    p.stdout.on('data', (d) => (s += d));
    p.on('close', () => resolve(s.trim() || 'unknown'));
    p.on('error', () => resolve('unknown'));
  });
  return { seeds, maps, modes, jobs, seconds, commit, date: new Date().toISOString().slice(0, 10), failures, records };
}

function report(s: Saved): string {
  const { seeds, maps, modes } = s;
  const rank = (r: SideRecord): number[] => [maps.indexOf(r.map), modes.indexOf(r.mode), r.seed, r.swapped ? 1 : 0];
  const records = [...s.records].sort((a, b) => {
    const [x, y] = [rank(a), rank(b)];
    for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i]! - y[i]!;
    return 0;
  });
  const rows = summarizeSides(records);
  const flagged = rows.flatMap((r) => {
    const lean = leanOf(r);
    return lean ? [`${r.map} ${r.mode} (leans ${lean.side}${lean.adjusted ? '' : ', unadjusted'})`] : [];
  });
  return `# Map side balance (bot matches, sides swapped)

Generated by \`npm run eval:maps\` (issue #88) on ${s.date} at commit \`${s.commit}\`:
${seeds.length} paired seeds (${seeds[0]}–${seeds[seeds.length - 1]}) × ${modes.length} modes × ${maps.length} maps = ${records.length} matches of 5v5 normal bots, ${s.seconds} s on ${s.jobs} processes.
Each seed is played twice: once with the rosters as built (\`buildRoster\`), once with the same two rosters exchanged between red and blue (\`npm run sim -- --swap\`), on the same world seed. A roster's strength therefore counts once for each side, and what is left over is the side.

How to read it:

- **Red share of pairs** is the headline. Each pair scores red's points over its two matches (a win 1, a draw ½) divided by 2: 0, ¼, ½, ¾ or 1. The share is their mean, with a 95% t interval over the pairs and **p (pairs)**, the t test of "½". The pair is the unit, so this holds however the two matches of a pair depend on each other. In a pooled row (\`all\`) a seed's pairs from the different modes are averaged first, because a seed deals the same rosters in every mode: the interval runs over seeds.
- **Red share of games** is red's share of the decisive matches (draws left out) with its 95% Wilson interval, as issue #88 asked. It counts the matches as independent. The swap makes a strong roster add one win to each side, so this interval tends to be a little wide.
- **Pairs to red / blue / neither**: pairs red won from both ends (or won one and drew one), the same for blue, and the rest (the same roster won from both ends, or two draws). Only the first two say anything about the map. **Sign p** is the exact sign test (exact McNemar) of the first two: a check on p (pairs).
- **p adjusted** allows for the number of rows: a Benjamini–Hochberg q-value across all ${rows.filter((r) => r.mode !== 'all').length} map-mode rows, and Holm across the ${rows.filter((r) => r.mode === 'all').length} pooled rows (\`all\`, one per map). **Verdict**: **leans** when p adjusted is under ${LEAN_ALPHA.mode} for a map-mode row or under ${LEAN_ALPHA.pooled} for a pooled row; "(unadjusted)" when only a 95% interval leaves out 50% (by chance alone about one row in twenty does).
- **What the sample can see**: a rough guide from a simulation made for this design (sides as a share of games won; rosters of mixed strength, so many pairs go "neither"; pair t test at 0.05): with 32 pairs a 70 : 30 side is found about nine times in ten, 65 : 35 two times in three, 60 : 40 one time in three; 60 : 40 needs about 100 pairs for four in five. ${seeds.length === 32 ? 'So here no' : `This run has ${seeds.length} pairs per row. At 32 pairs no`} verdict means "no lean larger than about 2 : 1", not "fair". A flagged map is confirmed with a fresh batch of 100–200 new seeds (\`--first=1001 --seeds=150\`) tested on its own, not by adding seeds to this run.
- **First contact**: the first robot-on-robot damage. Median seconds after the whistle; median position along the line from red's base (0) to blue's (1), so 0.5 is halfway; the commonest contested point within 20 m (\`MapDef.fairness\`, else "elsewhere") and its share; and how often red hit first.

## Results

${sidesTable(rows)}

${flagged.length ? `Rows with a verdict: ${flagged.join(', ')}.` : 'No row has a verdict.'}

## Objective timings

When each side first did each objective action in a match: median seconds after the whistle, over the matches where it happened (count in brackets).

${objectivesTable(rows)}
${s.failures.length ? `\n## Failed runs\n\n${s.failures.map((f) => `- ${f.split('\n')[0]}`).join('\n')}\n` : ''}`;
}
