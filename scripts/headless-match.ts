// Headless bot matches in Node: every battle mode on every battle map across seeds, with a
// per-match line and a summary per mode x map (length, how it ended, objective activity).
// Usage: npm run sim [-- options] [seeds...]
//   --modes=tdm,batteries,bombs   --maps=foundry2,gulch2 (default: the rotation)
//   --size=5   --difficulty=normal   --rank=N (bots built to robot rank N; default presets)
//   --quiet (summary only)          seeds default 1..4
//   --cam=old|close (aim origin P0 at that camera variant's height, shared/cameraRig.ts; default new)
//   --swap (issue #88): each seed is played twice, the second time with the two rosters
//     exchanged between red and blue (scripts/side-pairs.ts), and a side table follows the
//     summary per map and mode: red's share of the games (95% Wilson interval) and of the pairs
//     (95% t interval), the paired tests with p adjusted for the number of rows, first contact
//     (when, where, who hit first) and objective timings (scripts/side-stats.ts).
//   --json=<file>: also write every match as JSON (what `npm run eval:maps` collects).
//   --stuckpos: print where each stuck robot was.
// Stage 11 columns: `contact` = seconds from the start whistle to the first robot-on-robot
// damage (the first fight); `stuck` = robots that wanted to move but stayed within 1.5 m for
// 20 s or more at some point while alive and mobile (each robot counted once per match).
// Exits non-zero if any match throws or fails to end.
import { writeFileSync } from 'node:fs';
import { CAMERA_RIGS, type CameraVariant } from '../src/shared/cameraRig';
import { BATTLE_MAP_IDS } from '../src/shared/maps';
import { registerDevMap } from '../src/shared/maps/devMaps';
import type { Difficulty } from '../src/shared/types';
import { buildRoster } from '../src/sim';
import { BATTLE_MODE_IDS } from '../src/sim/modes';
import { type BotMatchResult, type EndClass, playBotMatch } from './bot-match';
import { type MatchJob, planMatches, swapSides } from './side-pairs';
import { objectivesTable, type SideRecord, sidesTable, summarizeSides } from './side-stats';

const args = process.argv.slice(2);
const opt = (k: string, d: string): string => args.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3) ?? d;
const seeds = args.filter((a) => !a.startsWith('--')).map(Number).filter(Number.isFinite);
if (seeds.length === 0) seeds.push(1, 2, 3, 4);
const modes = opt('modes', BATTLE_MODE_IDS.join(',')).split(',');
const maps = opt('maps', BATTLE_MAP_IDS.join(',')).split(',');
// a test map (--maps=terrainlab, issue #89) is registered for this run only
for (const m of maps) registerDevMap(m);
const size = Number(opt('size', '5'));
const difficulty = opt('difficulty', 'normal') as Difficulty;
const rankArg = opt('rank', '');
const quiet = args.includes('--quiet');
const swap = args.includes('--swap');
const jsonOut = opt('json', '');
const aimOriginRise = CAMERA_RIGS[opt('cam', 'new') as CameraVariant]?.rise;
if (aimOriginRise === undefined) throw new Error(`unknown --cam: ${opt('cam', '')}`);

/** One played match: the side record plus what the summary needs. */
type MatchRow = MatchJob & BotMatchResult;
const rows: MatchRow[] = [];
let failed = 0;

for (const job of planMatches({ modes, maps, seeds, swap })) {
  const { mode, map, seed, swapped } = job;
  const t0 = Date.now();
  try {
    const built = buildRoster({ teamSize: size, difficulty, seed, rank: rankArg ? Number(rankArg) : undefined });
    const stuckpos = args.includes('--stuckpos') ? (line: string) => console.log(`      stuck: ${line}`) : undefined;
    const m = await playBotMatch({ map, mode, players: swapped ? swapSides(built) : built, seed, aimOriginRise, onStuck: stuckpos });
    const { firstContact } = m;
    const row: MatchRow = { ...job, ...m };
    rows.push(row);
    if (!quiet) {
      const o = Object.entries(m.obj)
        .map(([k, v]) => `${k}×${v}`)
        .join(', ');
      const fc = firstContact ? ` at ${firstContact.zone} (${firstContact.along.toFixed(2)}, ${firstContact.team} first)` : '';
      console.log(
        `${mode.padEnd(9)} ${map.padEnd(10)} seed ${String(seed).padEnd(3)}${swap ? (swapped ? ' swap' : '     ') : ''} ${fmt(m.time)} ${m.endReason.padEnd(19)} winner=${m.winner.padEnd(5)} kills=${m.score.red}:${m.score.blue} pickups=${m.pickups} pads=${m.pads} props=${m.props} contact=${m.contact.toFixed(1)}s${fc} stuck=${m.stuck}${m.objectiveGoal > 1 ? ` points=${m.objScore.red}:${m.objScore.blue}` : ''} wall=${Date.now() - t0}ms${o ? `\n      objective: ${o}` : ''}`,
      );
    }
    if (!m.ended) failed++;
  } catch (err) {
    failed++;
    console.error(`${mode} ${map} seed ${seed}${swapped ? ' (swapped)' : ''}: EXCEPTION`, err);
  }
}

function fmt(sec: number): string {
  const m = Math.floor(sec / 60);
  return `${m}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
}

console.log('\nsummary (match length excludes the 5 s countdown)');
console.log('mode      map        n  avg   min   max   elim  obj  timeout draw  avgKills objActions pads contact stuck  wins(r:b:d) bothScored');
for (const mode of modes) {
  for (const map of [...maps, '*']) {
    const rs = rows.filter((r) => r.mode === mode && (map === '*' || r.map === map));
    if (rs.length === 0) continue;
    const c = (e: EndClass) => rs.filter((r) => r.end === e).length;
    const avg = rs.reduce((a, r) => a + r.time, 0) / rs.length;
    const objActs = rs.reduce((a, r) => a + (r.obj['Battery delivered'] ?? 0) + (r.obj['Bomb planted'] ?? 0) + (r.obj['Bomb defused'] ?? 0) + (r.obj['Battery returned'] ?? 0) + (r.obj['Point taken'] ?? 0), 0) / rs.length;
    console.log(
      `${mode.padEnd(9)} ${map.padEnd(10)} ${String(rs.length).padEnd(2)} ${fmt(avg)}  ${fmt(Math.min(...rs.map((r) => r.time)))}  ${fmt(Math.max(...rs.map((r) => r.time)))}  ${String(c('elimination')).padEnd(5)} ${String(c('objective')).padEnd(4)} ${String(c('timeout')).padEnd(7)} ${String(c('draw')).padEnd(5)} ${(rs.reduce((a, r) => a + r.score.red + r.score.blue, 0) / rs.length).toFixed(1).padEnd(8)} ${objActs.toFixed(1).padEnd(10)} ${(rs.reduce((a, r) => a + r.pads, 0) / rs.length).toFixed(1).padEnd(4)} ${(rs.reduce((a, r) => a + Math.max(0, r.contact), 0) / rs.length).toFixed(1).padEnd(7)} ${String(rs.reduce((a, r) => a + r.stuck, 0)).padEnd(5)} ${rs.filter((r) => r.winner === 'red').length}:${rs.filter((r) => r.winner === 'blue').length}:${rs.filter((r) => r.winner !== 'red' && r.winner !== 'blue').length}       ${rs.filter((r) => r.objScore.red > 0 && r.objScore.blue > 0).length}`,
    );
  }
}
const n = rows.length;
const inRange = rows.filter((r) => r.time >= 120 && r.time <= 240).length;
const draws = rows.filter((r) => r.end === 'timeout' || r.end === 'draw').length;
console.log(`\n${n} matches: ${inRange} (${Math.round((inRange / Math.max(1, n)) * 100)}%) lasted 2–4 min, ${draws} draw(s)`);
if (swap) {
  const sides = summarizeSides(rows.map(sideRecord));
  console.log(`\nsides (${seeds.length} paired seeds; red share of decisive games with a 95% Wilson interval, and of pairs with a 95% t interval; research/map-balance.md says how to read it)\n${sidesTable(sides)}`);
  console.log(`\nobjective timings (seconds after the whistle, first time per match)\n${objectivesTable(sides)}`);
}
if (jsonOut) writeFileSync(jsonOut, JSON.stringify(rows.map(sideRecord)));
console.log(failed ? `${failed} match(es) FAILED` : `all ${n} matches finished`);
process.exit(failed ? 1 : 0);

/** The row as the side tables take it (the first-contact detail under `contact`), plus where the first fight was, for a closer look at one map. */
function sideRecord(r: MatchRow): SideRecord & { contactPos: MatchRow['firstContactPos'] } {
  return { mode: r.mode, map: r.map, seed: r.seed, swapped: r.swapped, winner: r.winner, contact: r.firstContact, objectives: r.objectives, contactPos: r.firstContactPos };
}
