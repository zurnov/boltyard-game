// Issue #53's acceptance checks for room workers, in real time on this machine:
//   npm run check:room-workers [-- rooms=8 seconds=20 workers=N sleep=200 heap=MB]
//
// Runs the real server core (GameServer, real worker threads from server/roomHost.ts) with fake
// sockets: `rooms` custom 5v5 rooms of one pilot each (bots fill the other nine robots) sending
// 60 input frames a second, plus one more room whose worker holds its thread for `sleep` ms once a
// second (RoomFaults: a stand-in for a 200 ms bot route plan). It reports:
//  - the main thread's event-loop delay (monitorEventLoopDelay) over the window: p50 / p99 / max
//  - each room's tick cost from the workers (p50 / p99 / worst over all ticks)
//  - the other rooms' snapshot gaps (nominal 50 ms): how late the slow room made them
//  - memory: rss before the rooms, with them running (and per room), and after they all closed
// workers=0 runs the same rooms on the main thread (no sleeping room then: it would stall them all).

import { existsSync } from 'node:fs';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { availableParallelism } from 'node:os';
import type { Conn } from '../server/Client';
import { GameServer } from '../server/GameServer';
import { workerRoomHosts, type RoomHost, type RoomHostFactory, type WorkerUsage } from '../server/roomHost';
import type { RoomBatch } from '../server/roomProtocol';
import { STARTER_LOADOUT } from '../src/shared/loadout';
import { BATTLE_MAP_IDS } from '../src/shared/maps';
import { packInput, PROTOCOL_VERSION } from '../src/shared/net/protocol';
import { emptyInput } from '../src/shared/types';
import { initPhysics } from '../src/sim/physics';
import { percentile } from '../src/shared/math';
import { histDiff, histPercentile, type HistogramData } from '../server/histogram';

const args = new Map(process.argv.slice(2).map((a) => a.split('=') as [string, string]));
const ROOMS = Number(args.get('rooms') ?? 8);
const SECONDS = Number(args.get('seconds') ?? 20);
const WORKERS = Number(args.get('workers') ?? availableParallelism() - 1);
const SLEEP_MS = Number(args.get('sleep') ?? 200);
const HEAP_MB = args.get('heap') ? Number(args.get('heap')) : undefined;

class GapConn implements Conn {
  bufferedAmount = 0;
  last = 0;
  gaps: number[] = [];
  closed = false;
  starts = 0;
  send(s: string): void {
    if (s.startsWith('{"t":"start"')) this.starts++;
    if (!s.startsWith('{"t":"snap"')) return;
    const t = performance.now();
    if (this.last) this.gaps.push(t - this.last);
    this.last = t;
  }
  close(): void {
    this.closed = true;
  }
}

const mb = (n: number): string => `${Math.round(n / 1048576)} MB`;
const gc = (): void => (globalThis as { gc?: () => void }).gc?.();

await initPhysics();
gc();
const rssBefore = process.memoryUsage().rss;

let slowRoom: string | null = null;
// The built worker (npm run build:server) when there is one: what the server runs, without tsx in every worker.
const built = new URL('../dist-server/roomWorker.mjs', import.meta.url);
const entry = existsSync(built) && args.get('source') === undefined ? built : undefined;
const base: RoomHostFactory | null = WORKERS > 0 ? workerRoomHosts({ ...(HEAP_MB ? { heapMb: HEAP_MB } : {}), ...(entry ? { entry } : {}) }) : null;
console.log(`room worker: ${entry ? 'dist-server/roomWorker.mjs (built)' : 'server/roomWorker.ts through tsx'}`);
// The last room created gets the sleeping fault.
let made = 0;
const hosts: RoomHost[] = [];
const host: RoomHostFactory | null = base
  ? () => {
      const h = base();
      hosts.push(h);
      const slow = SLEEP_MS > 0 && made++ === ROOMS;
      if (!slow) return h;
      const post = h.post.bind(h);
      h.post = (b: RoomBatch) => {
        for (const m of b.msgs) if (m.t === 'init') m.init.faults = { sleepMs: SLEEP_MS, sleepAtTick: 1 };
        post(b);
      };
      return h;
    }
  : null;
const s = new GameServer({ lobbySeconds: 0, log: (l) => (l.includes('CRASH') ? console.log(l) : undefined), random: Math.random, ...(host ? { roomHost: host, roomCores: WORKERS } : {}) });

const pilots: { conn: GapConn; seq: number; loaded: boolean; room: string | null }[] = [];
const total = ROOMS + (host && SLEEP_MS > 0 ? 1 : 0);
for (let i = 0; i < total; i++) {
  const conn = new GapConn();
  const now = performance.now();
  s.connect(conn, now);
  const say = (m: object): void => s.message(conn, JSON.stringify(m), false, performance.now());
  say({ t: 'hello', v: PROTOCOL_VERSION, name: `Check${i}`, loadout: STARTER_LOADOUT, level: 5 });
  say({ t: 'create', settings: { mode: 'tdm', map: BATTLE_MAP_IDS[i % BATTLE_MAP_IDS.length], teamSize: 5, fill: 'mixed', listed: false } });
  say({ t: 'start' });
  pilots.push({ conn, seq: 0, loaded: false, room: s.clients.get(conn)?.room?.id ?? null });
}
if (host && SLEEP_MS > 0) slowRoom = pilots[pilots.length - 1]!.room;

const loop = setInterval(() => {
  const now = performance.now();
  s.update(now);
  for (const p of pilots) {
    const c = s.clients.get(p.conn);
    if (!c || c.state !== 'match') continue;
    if (!p.loaded && p.conn.starts) {
      p.loaded = true;
      s.message(p.conn, JSON.stringify({ t: 'loaded' }), false, now);
    }
  }
}, 4);
// 60 input frames a second per pilot, as a browser sends them
const inputs = setInterval(() => {
  const now = performance.now();
  for (const p of pilots) {
    const c = s.clients.get(p.conn);
    if (!c || c.state !== 'match') continue;
    p.seq++;
    s.message(p.conn, JSON.stringify({ t: 'in', f: [packInput({ ...emptyInput(), seq: p.seq, moveY: 1, moveX: Math.sin(p.seq / 40), aimYaw: (p.seq / 90) % Math.PI, fireL: p.seq % 50 < 10 })] }), false, now);
  }
}, 1000 / 60);

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const t0 = performance.now();
while (pilots.some((p) => p.conn.starts === 0) && performance.now() - t0 < 60_000) await sleep(100);
console.log(`${total} rooms started in ${((performance.now() - t0) / 1000).toFixed(1)} s (${WORKERS ? `${WORKERS} worker cores` : 'on the main thread'})`);
await sleep(5000); // past the countdown into the fight
for (const p of pilots) p.conn.gaps = [];
const tickStart = (s.status() as { tickMs: HistogramData }).tickMs;
const lag = monitorEventLoopDelay({ resolution: 1 });
lag.enable();
const usage = (): Promise<(WorkerUsage | null)[]> => Promise.all(hosts.map((h) => h.usage?.().catch(() => null) ?? null));
const cpu0 = process.cpuUsage();
const u0 = await usage();
const w0 = performance.now();
await sleep(SECONDS * 1000);
lag.disable();
const cpu1 = process.cpuUsage(cpu0);
const u1 = await usage();
const wall = performance.now() - w0;
gc();
const rssRunning = process.memoryUsage().rss;
if (hosts.length) {
  const live = u1.filter((u): u is NonNullable<typeof u> => !!u);
  const workerCpu = live.reduce((a, u, i) => a + (u.cpuUs - (u0[i]?.cpuUs ?? 0)), 0) / 1000;
  const avgOf = (f: (u: (typeof live)[number]) => number): string => mb(live.reduce((a, u) => a + f(u), 0) / Math.max(1, live.length));
  console.log(`room workers: ${live.length}; their CPU ${((workerCpu / wall) * 100).toFixed(0)}% of one core together, the rest of the process (main thread, V8 compiler and GC threads) ${((((cpu1.user + cpu1.system) / 1000 - workerCpu) / wall) * 100).toFixed(0)}%; per worker V8 heap used ${avgOf((u) => u.heapUsed)} of ${avgOf((u) => u.heapTotal)}, malloced ${avgOf((u) => u.mallocedMemory)}, external (Rapier memory, buffers) ${avgOf((u) => u.externalMemory)}`);
}
const status = s.status() as { rooms: { id: string; tickMsAvg: number; ticksTimed: number }[]; tickMs: HistogramData };
const ticks = histDiff(status.tickMs, tickStart);

const ms = (ns: number): string => (ns / 1e6).toFixed(2);
console.log(`main thread event-loop delay over ${SECONDS} s: p50 ${ms(lag.percentile(50))} ms, p99 ${ms(lag.percentile(99))} ms, max ${ms(lag.max)} ms`);
console.log(`process CPU ${(((cpu1.user + cpu1.system) / 1000 / wall) * 100).toFixed(0)}% of one core (${availableParallelism()} cores)`);
const normal = pilots.filter((p) => p.room !== slowRoom);
const gaps = normal.flatMap((p) => p.conn.gaps).sort((a, b) => a - b);
const late = gaps.map((g) => g - 50);
console.log(`snapshot gaps of the ${normal.length} other rooms: p50 ${percentile(gaps, 0.5).toFixed(1)} ms, p99 ${percentile(gaps, 0.99).toFixed(1)} ms, worst ${gaps[gaps.length - 1]?.toFixed(1)} ms (late beyond 50 ms: p99 ${percentile(late.sort((a, b) => a - b), 0.99).toFixed(1)} ms)`);
if (slowRoom) {
  const sg = pilots.find((p) => p.room === slowRoom)!.conn.gaps.sort((a, b) => a - b);
  console.log(`the sleeping room (${SLEEP_MS} ms once a second): snapshot gap worst ${sg[sg.length - 1]?.toFixed(0)} ms`);
}
const avg = status.rooms.filter((r) => r.id !== slowRoom && r.ticksTimed).map((r) => r.tickMsAvg);
console.log(`overdue ticks dropped since the start: ${(status as unknown as { capacity: { ticksDropped: number } }).capacity.ticksDropped}; per room ticks timed: ${status.rooms.map((r) => `${r.id === slowRoom ? '*' : ''}${r.ticksTimed}`).join(' ')}`);
console.log(`room ticks over the window (every room, the slow one too): ${ticks.n} (${(ticks.n / (wall / 1000)).toFixed(0)} a second of ${total * 60} due), p50 ${histPercentile(ticks, 0.5).toFixed(2)} ms, p99 ${histPercentile(ticks, 0.99).toFixed(2)} ms, worst ${ticks.max.toFixed(1)} ms; per-room avg (others) ${(avg.reduce((a, b) => a + b, 0) / Math.max(1, avg.length)).toFixed(3)} ms`);
console.log(`memory: rss ${mb(rssBefore)} before, ${mb(rssRunning)} with ${total} rooms running (+${mb((rssRunning - rssBefore) / total)} a room)`);

clearInterval(inputs);
for (const r of s.rooms.values()) r.close('check over');
s.update(performance.now());
const after: string[] = [];
for (const at of [3, 10, 20]) {
  await sleep((at - (after.length ? [3, 10, 20][after.length - 1]! : 0)) * 1000);
  gc();
  const rss = process.memoryUsage().rss;
  after.push(`${at} s ${mb(rss)} (${rss - rssBefore >= 0 ? '+' : ''}${mb(rss - rssBefore)})`);
}
clearInterval(loop);
console.log(`memory after every room closed (rss, and on the baseline): ${after.join(', ')}`);
process.exit(0);
