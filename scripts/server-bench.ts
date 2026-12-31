// Online server cost (Stage 6, issue #129):
//   npm run bench:server [-- seconds=180 rooms=1,4,8,16 ticks=1200 maps=foundry2,gulch2 mode=tdm]
//   (maps may name a test map such as terrainlab, shared/maps/devMaps.ts)
//
// Runs full 5v5 rooms through the real server core (GameServer + Room) with fake sockets,
// as fast as possible: one human per room whose InputFrames come from a bot brain packed and
// sent as real `in` messages, the other nine robots bot-driven.
//
// 1) One quick-play room alone (random rotation mode and map): server CPU time per 60 Hz tick
//    (sim + bots + snapshot encode + sends), snapshot size and bytes per second per client (raw
//    JSON, and deflated per message as an upper bound for the permessage-deflate the server
//    negotiates with browsers).
// 2) For each rotation map and each room count, that many rooms ticking together (the server
//    loop runs every room each tick): per-room tick cost (median / p95 / p99 / worst) and the
//    whole loop's cost per tick. Timed: the human's `in` message and Room.tick; not timed: the
//    bot brain standing in for the human. Measured after the countdown, so in the fight.
//    The window is the opening of the fight, the costliest part of a match (bots plan their
//    routes; the first active tick plans all of them at once), and every room starts within a
//    few ticks of the others, so the loop's p99 / worst stack those spikes: a worst case for a
//    live server, whose matches start at different times. "Loop" sums the timed parts only.
//
// Every pilot reports `loaded` once its match starts (issue #23: a room holds its countdown
// until every pilot's battle view is loaded), as tests/helpers.ts reportLoaded does in tests.
// The multi-room half seats each pilot in a custom room of its own: a second `quick` would take
// over a bot in the first room instead (issue #25 backfill), which crashed this bench (#129).

import { deflateRawSync } from 'node:zlib';
import { GameServer } from '../server/GameServer';
import type { Room } from '../server/Room';
import type { Conn } from '../server/Client';
import { STARTER_LOADOUT } from '../src/shared/loadout';
import { VIEW_INTERP_TICKS } from '../src/shared/lagComp';
import { BATTLE_MAP_IDS } from '../src/shared/maps';
import { registerDevMap } from '../src/shared/maps/devMaps';
import { packInput, PROTOCOL_VERSION } from '../src/shared/net/protocol';
import { BotBrain } from '../src/sim/ai/BotBrain';
import { initPhysics } from '../src/sim/physics';
import { parseBenchArgs, tickSummary, type TickSummary } from './bench-stats';

const args = parseBenchArgs(process.argv.slice(2));
const TICK_MS = 1000 / 60;

class CountingConn implements Conn {
  bytes = 0;
  deflated = 0;
  snaps = 0;
  snapBytes = 0;
  msgs = 0;
  bufferedAmount = 0;
  sampleDeflate = false;
  kept: string[] = [];
  send(s: string): void {
    this.bytes += s.length;
    this.msgs++;
    if (s.startsWith('{"t":"snap"')) {
      this.snaps++;
      this.snapBytes += s.length;
    }
    if (this.sampleDeflate) this.kept.push(s);
  }
  /** Deflate what was sent (outside the timed loop). */
  deflate(): void {
    for (const s of this.kept.splice(0)) this.deflated += s.length < 256 ? s.length : deflateRawSync(s, { windowBits: 13 }).length;
  }
  close(): void {}
}

interface Pilot {
  conn: CountingConn;
  room: Room;
  brain: BotBrain;
  seq: number;
}

await initPhysics();
let now = 1000;
const newServer = (): GameServer => new GameServer({ lobbySeconds: 0, log: () => undefined, random: Math.random });

/**
 * One bench pilot in a running 5v5 room of its own: quick play (map null: a random rotation pick)
 * or a custom room on `map`, started by its host at once. Reports `loaded` once the match starts.
 */
async function seatPilot(server: GameServer, map: string | null, seed: number, sampleDeflate = false): Promise<Pilot> {
  const conn = new CountingConn();
  conn.sampleDeflate = sampleDeflate;
  server.connect(conn, now);
  const send = (m: object): void => server.message(conn, JSON.stringify(m), false, now);
  send({ t: 'hello', v: PROTOCOL_VERSION, name: `Bench${seed}`, loadout: STARTER_LOADOUT, level: 5 });
  if (map === null) send({ t: 'quick' });
  else {
    send({ t: 'create', settings: { mode: args.mode, map, teamSize: 5, fill: 'mixed', listed: false } });
    send({ t: 'start' });
  }
  const client = server.clients.get(conn)!;
  if (client.state !== 'lobby' && client.state !== 'match') throw new Error(`bench pilot not seated (${client.state}): ${conn.kept.at(-1) ?? 'no reply kept'}`);
  for (let i = 0; i < 500 && !(client.state === 'match' && client.room?.config); i++) {
    now += 20;
    server.update(now);
    await new Promise((r) => setImmediate(r));
  }
  const room = client.room;
  if (client.state !== 'match' || !room?.config || !room.world) throw new Error(`bench room on ${map ?? 'quick play'} did not start (pilot ${client.state}, room ${room?.state})`);
  if (map !== null && room.map !== map) throw new Error(`asked for ${map}, got ${room.map}`);
  send({ t: 'loaded' });
  return { conn, room, brain: new BotBrain(room.config.humans[0]!, 'normal', seed), seq: 0 };
}

/** Issue #56: the bench pilot's round trip, in ticks (67 ms). */
const BENCH_RTT_TICKS = 4;

/**
 * The human's input for this tick, as the message the game would send: since issue #56 with the
 * tick it drew the others at (interpolation plus the round trip back) and the newest snapshot
 * tick it has (a round trip back), so its hitscan shots take the server's rewind path.
 */
function inputMessage(p: Pilot): string {
  const w = p.room.world!;
  const f = p.brain.think(w);
  const viewTick = Math.max(0, w.tick - VIEW_INTERP_TICKS - BENCH_RTT_TICKS);
  return JSON.stringify({ t: 'in', f: [packInput({ ...f, seq: ++p.seq, viewTick })], k: Math.max(0, w.tick - BENCH_RTT_TICKS) });
}

const live = (p: Pilot): boolean => p.room.state === 'running' && p.room.world!.mode.phase !== 'ended';

// ---- 1) one room, measured alone
{
  const server = newServer();
  const solo = await seatPilot(server, null, 99, true);
  const room = solo.room;
  const ticks = args.seconds * 60;
  const t0 = performance.now();
  const bytesAtStart = solo.conn.bytes;
  solo.conn.kept = [];
  for (let i = 0; i < ticks && live(solo); i++) {
    server.message(solo.conn, inputMessage(solo), false, now);
    room.tick();
    now += TICK_MS;
  }
  const wall = performance.now() - t0;
  const s = room.stats;
  const simSeconds = s.ticks / 60;
  const tickMs = s.tickMsTotal / s.ticks;
  console.log(`one 5v5 room (${room.mode} on ${room.map}): ${s.ticks} ticks (${simSeconds.toFixed(0)} s of play, ended: ${room.world?.mode.phase === 'ended'}) in ${(wall / 1000).toFixed(1)} s wall`);
  console.log(`  server CPU per tick: avg ${tickMs.toFixed(3)} ms, max ${s.tickMsMax.toFixed(2)} ms (incl. bots, sim, snapshot every 3rd tick)`);
  console.log(`  rooms that fit in a 16.7 ms tick (one core): ${Math.floor(TICK_MS / tickMs)}`);
  console.log(`  snapshot: avg ${Math.round(s.snapshotBytesTotal / s.snapshots)} B, max ${s.snapshotBytesMax} B (first one is the full state)`);
  const sent = solo.conn.bytes - bytesAtStart;
  solo.conn.deflate();
  console.log(`  server->client: ${Math.round(sent / simSeconds)} B/s raw JSON, <= ${Math.round(solo.conn.deflated / simSeconds)} B/s deflated per message`);
  console.log(`  client->server (60 input msgs/s): ~${Math.round(JSON.stringify({ t: 'in', f: [packInput({ seq: 12345, moveX: 1, moveY: 0.5, aimYaw: 1.2345, aimPitch: -0.1234, fireL: true, fireR: false, sprint: false, device1: false, device2: false, interact: false, zoom: false, weaponToggle: 0 })] }).length * 60)} B/s`);
  server.shutdown();
}

// ---- 2) many rooms ticking together, per map and room count

/** Tick every live room once; the timed part is each room's `in` message and Room.tick. */
function tickAll(server: GameServer, pilots: Pilot[], perRoom: number[] | null): number {
  let loop = 0;
  for (const p of pilots) {
    if (!live(p)) continue;
    const msg = inputMessage(p);
    const a = performance.now();
    server.message(p.conn, msg, false, now);
    p.room.tick();
    const ms = performance.now() - a;
    perRoom?.push(ms);
    loop += ms;
  }
  now += TICK_MS;
  return loop;
}

interface Run {
  map: string;
  rooms: number;
  perRoom: TickSummary;
  loop: TickSummary;
  ended: number;
}

async function measure(map: string, count: number): Promise<Run> {
  const server = newServer();
  const pilots: Pilot[] = [];
  for (let k = 0; k < count; k++) pilots.push(await seatPilot(server, map, k));
  // The countdown first (and the full first snapshot): measure the fight.
  for (let i = 0; i < 60 * 30 && pilots.some((p) => live(p) && p.room.world!.mode.phase !== 'active'); i++) tickAll(server, pilots, null);
  const perRoom: number[] = [];
  const loop: number[] = [];
  for (let i = 0; i < args.ticks; i++) loop.push(tickAll(server, pilots, perRoom));
  const run = { map, rooms: count, perRoom: tickSummary(perRoom), loop: tickSummary(loop), ended: pilots.filter((p) => !live(p)).length };
  server.shutdown();
  return run;
}

const f2 = (ms: number): string => ms.toFixed(2).padStart(6);
/** One table row: per-room tick ms, the loop's ms for all rooms, and rooms one core fits at the per-room mean. */
const row = (label: string, rooms: number, room: TickSummary, loop: TickSummary): string =>
  `${label.padEnd(12)} ${String(rooms).padStart(5)} | ${f2(room.avg)} ${f2(room.median)} ${f2(room.p95)} ${f2(room.p99)} ${f2(room.worst)} | ${f2(loop.avg)} ${f2(loop.median)} ${f2(loop.p99)} ${f2(loop.worst)} | ${String(Math.floor(TICK_MS / room.avg)).padStart(4)}`;
const header = 'map          rooms | room:avg median    p95    p99  worst | loop:avg median    p99  worst |  fit';
const maps = args.maps ?? [...BATTLE_MAP_IDS];
// a test map (maps=terrainlab, issue #89) is registered for this run only
for (const m of maps) registerDevMap(m);
const runs: Run[] = [];
console.log(`\n${args.mode} 5v5, ${args.ticks} ticks per run after the countdown. Room: ms per room tick (its \`in\` + Room.tick).`);
console.log('Loop: ms per server tick for all the rooms. Fit: rooms one core runs at 60 Hz at the room mean.');
console.log(header);
for (const map of maps) {
  for (const count of args.rooms) {
    const r = await measure(map, count);
    runs.push(r);
    console.log(row(map, count, r.perRoom, r.loop) + (r.ended ? `  (${r.ended} room(s) ended early)` : ''));
  }
}
// Across maps, for the caps (#54): each column's figure on the map where it is highest.
console.log('\nall maps: each column on the map where it is highest');
console.log(header);
for (const count of args.rooms) {
  const rs = runs.filter((r) => r.rooms === count);
  const top = (pick: (r: Run) => TickSummary): TickSummary => {
    const out = { ...pick(rs[0]!) };
    for (const k of ['avg', 'median', 'p95', 'p99', 'worst'] as const) out[k] = Math.max(...rs.map((r) => pick(r)[k]));
    return out;
  };
  console.log(row('any', count, top((r) => r.perRoom), top((r) => r.loop)));
}
process.exit(0);
