// Read the telemetry log (server/TelemetryLog.ts): `npm run telemetry [-- day=2026-11-12] [-- local] [-- dir=path] [-- --feedback] [-- --balance]`.
//
// Copies the day files from the game server over SSH into data/telemetry-home/ and prints,
// for every match of the chosen day (default: the latest one there is), the server's tick
// times and one row per pilot: ping, frame times, hitches, corrections, stalls, starved ticks.
//
//   local      read this machine's own log (data/telemetry/, written by `npm start`) instead
//   dir=PATH   read the day files in PATH (nothing is copied)
//   day=…      which day (UTC, as the files are named)
//   maps=PATH  where the builds' source maps are (default: dist-server/maps, then data/maps-home)
//   --feedback print the feedback players sent (DATA_DIR/feedback, issue #46) instead: every day
//              there is (or day=…), oldest first; local / dir= work the same way
//   --balance  print balance instead (issue #83): win rate and damage per part, humans and bots
//              apart, from the match end records of every day there is (or day=…); min=N leaves
//              out parts fewer than N robots carried (default 10), mode=… and map=… pick matches.
//              No names or account ids are printed (scripts/telemetryBalance.ts)
//   BOLTYARD_TELEMETRY_FROM   where to copy from (scp source), default the home server's folder;
//   BOLTYARD_FEEDBACK_FROM, BOLTYARD_MAPS_FROM the same for the feedback and the source maps
//
// Error stacks (issue #46) are printed with the original file:line where the source map of the
// build that reported them is found (scripts/sourceMaps.ts; built by `npm run build:deploy` into
// dist-server/maps/<BUILD_ID>/). When copying from the server and a map is missing here, the
// server's maps are copied once into data/maps-home/.

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { findSourceMap, symbolicateStack } from './sourceMaps.ts';
import { balanceLines } from './telemetryBalance.ts';

const args = process.argv.slice(2);
const arg = (name: string): string | undefined => args.find((a) => a.startsWith(`${name}=`))?.slice(name.length + 1);
// scp address of the server's folder, e.g. User@192.168.1.20:C:/boltyard
const HOME = process.env.BOLTYARD_SERVER || 'User@your-server:C:/boltyard';
const FROM = process.env.BOLTYARD_TELEMETRY_FROM || `${HOME}/data/telemetry`;
const FEEDBACK_FROM = process.env.BOLTYARD_FEEDBACK_FROM || `${HOME}/data/feedback`;
const MAPS_FROM = process.env.BOLTYARD_MAPS_FROM || `${HOME}/dist-server/maps`;
const FEEDBACK = args.includes('--feedback');
const BALANCE = args.includes('--balance');
/** Copying from the server (not `local`, not `dir=`). */
const COPYING = !arg('dir') && !args.includes('local');

type Rec = Record<string, unknown> & { t: string; kind: string };
interface Pilot {
  /** This pilot's stats windows, in order. */
  windows: Rec[];
  starved: number;
  trimmed: number;
  queueMax: number;
  client?: Rec;
}
interface Match {
  start: Rec;
  end?: Rec;
  rooms: Rec[];
  pilots: Map<string, Pilot>;
  errors: Rec[];
}

function dir(): string {
  const given = arg('dir');
  if (given) return given;
  const kind = FEEDBACK ? 'feedback' : 'telemetry';
  if (args.includes('local')) return `data/${kind}`;
  const from = FEEDBACK ? FEEDBACK_FROM : FROM;
  const to = `data/${kind}-home`;
  mkdirSync(to, { recursive: true });
  console.log(`copying ${from}/*.jsonl …`);
  try {
    execFileSync('scp', ['-q', '-o', 'ConnectTimeout=8', `${from}/*.jsonl`, `${to}/`], { stdio: ['ignore', 'inherit', 'inherit'] });
  } catch {
    console.log(`nothing copied from ${from}: nothing has been logged there yet, or the server is off or not on this network — showing what was copied before`);
  }
  return to;
}

// ------------------------------------------------------------------ source maps (issue #46)

const MAP_ROOTS = [arg('maps'), 'dist-server/maps', 'data/maps-home'].filter((d): d is string => !!d);
let mapsCopied = false;

/** The source map of one built script for this build; copies the server's maps once when none is here. */
function mapFor(build: string, file: string): ReturnType<typeof findSourceMap> {
  const found = findSourceMap(MAP_ROOTS, build, file);
  if (found || !COPYING || mapsCopied) return found;
  mapsCopied = true;
  mkdirSync('data/maps-home', { recursive: true });
  console.log(`(copying the server's source maps from ${MAPS_FROM} …)`);
  try {
    execFileSync('scp', ['-q', '-r', '-o', 'ConnectTimeout=8', `${MAPS_FROM}/*`, 'data/maps-home/'], { stdio: ['ignore', 'inherit', 'inherit'] });
  } catch {
    console.log(`(no source maps copied from ${MAPS_FROM})`);
  }
  return findSourceMap(MAP_ROOTS, build, file);
}

/** The stack of an error, original file:line where a map is found: up to `frames` places, indented. */
function stackLines(e: Rec, frames = 6): string[] {
  const stack = typeof e.stack === 'string' ? e.stack : '';
  if (!stack) return [];
  const build = String(e.build ?? '');
  const lines = symbolicateStack(stack, (file) => mapFor(build, file))
    .split('\n')
    .filter((l) => /:\d+:\d+\)?\s*$/.test(l))
    .slice(0, frames);
  return lines.map((l) => `      ${l.trim()}`);
}

function read(file: string): Rec[] {
  const out: Rec[] = [];
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try {
      const r = JSON.parse(line) as Rec;
      if (r && typeof r.kind === 'string' && typeof r.t === 'string') out.push(r);
    } catch {
      /* a line cut off by a crash: skip it */
    }
  }
  return out;
}

const n = (v: unknown, d = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const median = (xs: number[]): number => (xs.length ? [...xs].sort((a, b) => a - b)[Math.floor((xs.length - 1) / 2)]! : 0);
const max = (xs: number[]): number => xs.reduce((m, x) => Math.max(m, x), 0);
const sum = (xs: number[]): number => xs.reduce((m, x) => m + x, 0);
const pad = (s: string | number, w: number): string => String(s).padEnd(w);
const clock = (secs: number): string => `${Math.floor(secs / 60)}:${String(Math.round(secs % 60)).padStart(2, '0')}`;

function group(records: Rec[]): { matches: Match[]; loose: Rec[] } {
  const matches: Match[] = [];
  const open = new Map<string, Match>();
  const loose: Rec[] = [];
  const pilotOf = (m: Match, name: string): Pilot => {
    let p = m.pilots.get(name);
    if (!p) m.pilots.set(name, (p = { windows: [], starved: 0, trimmed: 0, queueMax: 0 }));
    return p;
  };
  for (const r of records) {
    const room = typeof r.room === 'string' ? r.room : '';
    if (r.kind === 'match' && r.event === 'start') {
      const m: Match = { start: r, rooms: [], pilots: new Map(), errors: [] };
      for (const h of (r.humans as string[] | undefined) ?? []) pilotOf(m, h);
      matches.push(m);
      open.set(room, m);
      continue;
    }
    const m = open.get(room);
    if (!m) {
      if (r.kind === 'err') loose.push(r);
      continue;
    }
    if (r.kind === 'match') m.end = r;
    else if (r.kind === 'room') {
      m.rooms.push(r);
      for (const p of (r.pilots as Record<string, unknown>[] | undefined) ?? []) {
        const q = pilotOf(m, String(p.pilot));
        q.starved += n(p.starved);
        q.trimmed += n(p.trimmed);
        q.queueMax = Math.max(q.queueMax, n(p.queueMax));
      }
    } else if (r.kind === 'stats') pilotOf(m, String(r.pilot)).windows.push(r);
    else if (r.kind === 'client') pilotOf(m, String(r.pilot)).client = r;
    else if (r.kind === 'err') m.errors.push(r);
  }
  return { matches, loose };
}

/** An error and its stack; one sent outside a battle (no socket, issue #46) has no pilot. */
const errorLine = (e: Rec): string =>
  [
    `  ! ${e.t.slice(11, 19)} ${e.pilot ?? '(page, no battle)'} [${e.state}] ${e.what}: ${String(e.message).split('\n')[0]}${n(e.repeats) > 1 ? ` ×${e.repeats}` : ''} (build ${e.build}${n(e.agoSecs) > 5 ? `, ${Math.round(n(e.agoSecs))} s before it was sent` : ''})`,
    ...stackLines(e),
  ].join('\n');

/** One piece of feedback (issue #46): who, where, the text, and the performance numbers if attached. */
function feedbackLines(r: Rec): string[] {
  const who = typeof r.pilot === 'string' ? `${r.pilot} (signed in)` : 'guest';
  const where = `${r.state ?? '?'}, ${r.mode ?? '?'} on ${r.map ?? '?'}${r.online === true ? ', online' : r.online === false ? ', offline' : ''}`;
  const out = [`${r.t.slice(0, 16).replace('T', ' ')}  ${who}  [${where}]  build ${r.build ?? '?'}`];
  for (const line of String(r.text ?? '').split('\n')) out.push(`    ${line}`);
  const p = r.perf as Record<string, unknown> | undefined;
  if (p && typeof p === 'object') {
    const ms = (v: unknown): string => (typeof v === 'number' ? `${v.toFixed(1)} ms` : 'n/a');
    const screen = Array.isArray(p.screen) ? ` ${p.screen[0]}×${p.screen[1]} @${p.screen[2]}x` : '';
    out.push(
      `    perf: ${n(p.fps)} fps, frame ${ms(p.frameAvgMs)} avg / ${ms(p.frameWorstMs)} worst, GPU ${ms(p.gpuMs)}, CPU ${ms(p.cpuMs)}, ${p.tier ?? '?'} ${Math.round(n(p.scale, 1) * 100)}%, ${n(p.calls)} calls, ${Math.round(n(p.triangles) / 1000)}k tris, ${p.gpu ?? 'GPU unknown'}${screen}`,
    );
  }
  return out;
}

function print(m: Match): void {
  const s = m.start;
  const ticks = sum(m.rooms.map((r) => n(r.ticks)));
  const end = m.end ? `${clock(n(m.end.secs))}, ${m.end.winner} (${m.end.reason || 'ended'})` : `no end recorded, ${clock(ticks / 60)} seen`;
  console.log(`\n${s.t.slice(0, 16).replace('T', ' ')}  room ${s.room}  ${s.mode} on ${s.map}  ${end}  seed ${s.seed}  ${(s.humans as string[]).length} pilot(s) + ${s.bots} bots`);
  if (m.rooms.length) {
    const t = m.rooms.map((r) => r.tickMs as Record<string, number>);
    console.log(`  server ticks: typical ${median(t.map((x) => x.p50)).toFixed(2)} ms, worst 10 s p99 ${max(t.map((x) => x.p99)).toFixed(1)} ms, longest ${max(t.map((x) => x.max)).toFixed(1)} ms; ${sum(m.rooms.map((r) => n(r.over)))} of ${ticks} over 16.7 ms`);
  }
  console.log(`  ${pad('pilot', 14)}${pad('ping med/max', 14)}${pad('frame p50/p95/p99/max ms', 27)}${pad('hitches', 9)}${pad('corr>5cm', 10)}${pad('largest', 9)}${pad('stalls', 12)}${pad('starved', 9)}${pad('trimmed', 9)}quality`);
  for (const [name, p] of m.pilots) {
    const w = p.windows;
    if (!w.length) {
      console.log(`  ${pad(name, 14)}(no stats from this game)${' '.repeat(52)}${pad(p.starved, 9)}${pad(p.trimmed, 9)}`);
      continue;
    }
    const f = w.map((x) => x.frameMs as Record<string, number>);
    const big = w.flatMap((x) => (x.bigCorrections as number[][] | undefined) ?? []);
    const stalls = w.flatMap((x) => (x.stallsMs as number[] | undefined) ?? []);
    const rtts = w.map((x) => x.rttMs).filter((x): x is number => typeof x === 'number');
    const last = w[w.length - 1]!;
    console.log(
      `  ${pad(name, 14)}${pad(rtts.length ? `${median(rtts)} / ${max(w.map((x) => n(x.rttMaxMs)))} ms` : '—', 14)}` +
        `${pad(`${median(f.map((x) => x.p50)).toFixed(1)} / ${max(f.map((x) => x.p95)).toFixed(1)} / ${max(f.map((x) => x.p99)).toFixed(1)} / ${max(f.map((x) => x.max)).toFixed(0)}`, 27)}` +
        `${pad(sum(w.map((x) => n(x.hitches))), 9)}${pad(big.length, 10)}${pad(big.length ? `${max(big.map((b) => b[0]!)).toFixed(2)} m` : '—', 9)}` +
        `${pad(stalls.length ? `${stalls.length} (${(max(stalls) / 1000).toFixed(1)} s)` : '—', 12)}${pad(p.starved, 9)}${pad(p.trimmed, 9)}${last.tier} ${Math.round(n(last.renderScale, 1) * 100)}%`,
    );
  }
  for (const [name, p] of m.pilots) if (p.client) console.log(`  · ${name}: build ${p.client.build}, ${String(p.client.gpu) || 'GPU unknown'}, ${(p.client.screen as number[] | undefined)?.slice(0, 2).join('×')} @${(p.client.screen as number[] | undefined)?.[2]}x`);
  for (const e of m.errors) console.log(errorLine(e));
}

const from = dir();
const days = existsSync(from) ? readdirSync(from).filter((f) => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(f)).sort() : [];
if (!days.length) {
  console.log(`no ${FEEDBACK ? 'feedback' : 'telemetry'} files in ${from}`);
  process.exit(0);
}
if (BALANCE) {
  const picked = arg('day') ? days.filter((d) => d === `${arg('day')}.jsonl`) : days;
  const mode = arg('mode');
  const map = arg('map');
  const min = Math.max(1, Number(arg('min') ?? 10) || 10);
  const ends = picked
    .flatMap((d) => read(join(from, d)))
    .filter((r) => r.kind === 'match' && r.event === 'end' && Array.isArray(r.robots) && (!mode || r.mode === mode) && (!map || r.map === map));
  console.log(`balance: ${ends.length} match(es) with robot records from ${picked.length} day(s) in ${from}${mode ? `, mode ${mode}` : ''}${map ? `, map ${map}` : ''}`);
  for (const line of balanceLines(ends, { min })) console.log(line);
  process.exit(0);
}
if (FEEDBACK) {
  const picked = arg('day') ? days.filter((d) => d === `${arg('day')}.jsonl`) : days;
  const all = picked.flatMap((d) => read(join(from, d))).filter((r) => r.kind === 'feedback');
  console.log(`feedback: ${all.length} from ${picked.length} day(s) in ${from} (times UTC)`);
  for (const r of all) console.log(`\n${feedbackLines(r).join('\n')}`);
  process.exit(0);
}
const day = arg('day') ? `${arg('day')}.jsonl` : days[days.length - 1]!;
if (!days.includes(day)) {
  console.log(`no file for ${day.slice(0, 10)} in ${from}; there are: ${days.map((d) => d.slice(0, 10)).join(', ')}`);
  process.exit(1);
}
const { matches, loose } = group(read(join(from, day)));
console.log(`${day.slice(0, 10)} (UTC): ${matches.length} match(es) — ${join(from, day)}`);
console.log('columns: ping = round trip; frame = typical / worst 10 s window; hitches = frames over 50 ms; corr = times the server moved the robot over 5 cm;');
console.log('         stalls = waits over 150 ms for a snapshot; starved = server ticks run without a fresh input from that pilot; trimmed = inputs dropped from a backlog');
for (const m of matches) print(m);
if (loose.length) {
  console.log('\nerrors outside a match:');
  for (const e of loose) console.log(errorLine(e));
}
