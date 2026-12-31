// Presence load test (issue #124, #36's acceptance): `npm run check:presence [-- seconds=360]`.
//
// 50 pilot accounts with 10 friends each (a ring: every pilot befriends the next five), on a real
// account store in a temp DATA_DIR, each with a garage socket on the real server core (fake
// sockets); 20 of them also open a play socket (room list, quick-play lobbies, custom lobbies) and
// 10 sit in parties. Every simulated second 10 pilots change their status, a play socket moves,
// and every 10 s a friendship is removed and made again (graphs read again). The server loop runs
// at 60 Hz of simulated time; each loop is timed.
//
// Presence costs nothing on a loop without a flush, so its cost is the flush (once a second),
// timed on its own. The friend graphs are read outside it (at hello and in the API request that
// changed a friendship) and are timed apart; the run lasts past GRAPH_REFRESH_MS (5 min), so the
// refresh reads the flush does make are in it. The test passes when presence per 60 Hz tick (the
// flush shared over the second's ticks: the design's "under 1% of a tick") stays under 1% of the tick
// budget (0.167 ms), and so does a typical (median) flush within the one tick it lands in. p95, p99
// and the worst are printed too: on a busy machine they follow the plain loop's own tail (other
// processes, garbage collection), which is printed beside them.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Accounts } from '../server/accounts';
import type { Conn } from '../server/Client';
import { GameServer } from '../server/GameServer';
import { TICK_RATE } from '../src/shared/constants';
import { STARTER_LOADOUT, cloneLoadout } from '../src/shared/loadout';
import { PROTOCOL_VERSION } from '../src/shared/net/protocol';
import { initPhysics } from '../src/sim/physics';

const arg = (k: string, d: number): number => Number(process.argv.find((a) => a.startsWith(`${k}=`))?.split('=')[1] ?? d);
const SECONDS = arg('seconds', 360);
const PILOTS = arg('pilots', 50);
const FRIENDS = arg('friends', 10);
const TICK_MS = 1000 / TICK_RATE;
/** Seconds at the start whose flushes are reported apart (the JIT is still compiling). */
const WARMUP_S = 30;
const BUDGET_MS = TICK_MS * 0.01;

class CountingConn implements Conn {
  bufferedAmount = 0;
  presence = 0;
  bytes = 0;
  constructor(readonly ip: string) {}
  send(s: string): void {
    if (s.startsWith('{"t":"presence"')) {
      this.presence++;
      this.bytes += s.length;
    }
  }
  close(): void {}
}

let seed = 7;
const rnd = (): number => ((seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32);
const pick = <T>(a: readonly T[]): T => a[Math.floor(rnd() * a.length)]!;
const pct = (xs: number[], p: number): number => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))] ?? 0;
};
const median = (xs: number[]): number => pct(xs, 50);

async function main(): Promise<void> {
  await initPhysics();
  const dir = mkdtempSync(join(tmpdir(), 'boltyard-presence-load-'));
  let wallClock = 1_800_000_000_000;
  let game: GameServer | null = null;
  const accounts = await Accounts.open({ dir, log: () => undefined, now: () => wallClock, watch: false, maxAccounts: PILOTS + 10, socialChanged: (ids) => game?.socialChanged(ids) });
  if (!accounts) throw new Error('the account store did not open');
  try {
    // ---------------------------------------------------------------- accounts and friendships
    const t0 = performance.now();
    const pilots: { name: string; token: string; id: string }[] = [];
    for (let i = 0; i < PILOTS; i++) {
      const name = `Pilot ${String(i).padStart(2, '0')}`;
      const r = await accounts.handle({ method: 'POST', path: '/api/account/create', ip: `198.51.${100 + Math.floor(i / 200)}.${i % 200}`, body: { name } });
      if (r.status !== 200) throw new Error(`create ${name}: ${JSON.stringify(r.body)}`);
      const token = String(r.body.token);
      pilots.push({ name, token, id: accounts.authToken(token)!.id });
    }
    const api = (token: string, path: string, body: unknown) => accounts.handle({ method: 'POST', path, ip: '203.0.113.7', auth: `Bearer ${token}`, body });
    const half = FRIENDS / 2;
    for (let i = 0; i < PILOTS; i++) for (let k = 1; k <= half; k++) await api(pilots[i]!.token, '/api/friends/request', { name: pilots[(i + k) % PILOTS]!.name });
    wallClock += 61_000; // the per-minute action allowance
    for (let i = 0; i < PILOTS; i++) for (let k = 1; k <= half; k++) await api(pilots[i]!.token, '/api/friends/answer', { id: pilots[(i - k + PILOTS) % PILOTS]!.id, accept: true });
    const counts = pilots.map((p) => accounts.social(p.id)?.friends.length ?? 0);
    if (counts.some((n) => n !== FRIENDS)) throw new Error(`expected ${FRIENDS} friends each, got ${[...new Set(counts)].join('/')}`);
    console.log(`${PILOTS} accounts with ${FRIENDS} friends each, set up in ${((performance.now() - t0) / 1000).toFixed(1)} s`);

    // ---------------------------------------------------------------- sockets
    let now = 1000;
    game = new GameServer({ lobbySeconds: 3600, log: () => undefined, random: rnd, accounts });
    const s = game;
    const send = (c: Conn, m: unknown): void => s.message(c, JSON.stringify(m), false, now);
    const garage = pilots.map((p, i) => {
      const c = new CountingConn(`10.0.${Math.floor(i / 250)}.${i % 250}`);
      s.connect(c, now);
      send(c, { t: 'hello', v: PROTOCOL_VERSION, name: p.name, idle: true, token: p.token });
      return c;
    });
    // Parties: pilots 0–9 in five parties of two.
    for (let i = 0; i < 10; i += 2) {
      send(garage[i]!, { t: 'party', op: 'create' });
      const code = (s as unknown as { clients: Map<Conn, { party: { code: string } | null }> }).clients.get(garage[i]!)!.party!.code;
      send(garage[i + 1]!, { t: 'party', op: 'join', code });
    }
    // Play sockets: pilots 20–39 (room list, then quick or custom lobbies as the run goes).
    const play = pilots.slice(20, 40).map((p, i) => {
      const c = new CountingConn(`10.1.0.${i}`);
      s.connect(c, now);
      send(c, { t: 'hello', v: PROTOCOL_VERSION, name: p.name, loadout: cloneLoadout(STARTER_LOADOUT), level: 3, token: p.token });
      return c;
    });

    // ---------------------------------------------------------------- run
    // The flush itself is timed (wrapped); the warm-up seconds apart.
    const desk = (s as unknown as { presence: { flush: (clients: Iterable<unknown>, now: number) => void; source: { social: (id: string) => unknown } } }).presence;
    const flushMs: number[] = [];
    /** Each friend graph read (SQLite), wherever it happens. */
    const graphReads: number[] = [];
    const realSocial = desk.source.social.bind(desk.source);
    desk.source.social = (id) => {
      const t1 = performance.now();
      const r = realSocial(id);
      graphReads.push(performance.now() - t1);
      return r;
    };
    /** Flushes in the first WARMUP_S seconds (the code is still being compiled), kept apart. */
    const warmMs: number[] = [];
    const real = desk.flush.bind(desk);
    desk.flush = (clients, at) => {
      const t1 = performance.now();
      real(clients, at);
      const dt = performance.now() - t1;
      (at - 1000 < WARMUP_S * 1000 ? warmMs : flushMs).push(dt);
    };
    const loopMs: number[] = [];
    let lastSecond = 0;
    const ticks = SECONDS * TICK_RATE;
    for (let t = 0; t < ticks; t++) {
      now += TICK_MS;
      const second = Math.floor((now - 1000) / 1000);
      if (second !== lastSecond) {
        lastSecond = second;
        for (let k = 0; k < 10; k++) send(pick(garage), { t: 'status', s: pick(['garage', 'practice', 'away'] as const) });
        const c = pick(play);
        send(c, pick([{ t: 'quick' }, { t: 'create' }, { t: 'leave' }, { t: 'leave' }]));
        if (second % 10 === 0) {
          const a = pilots[second % PILOTS]!;
          const b = pilots[(second + 1) % PILOTS]!;
          await api(a.token, '/api/friends/remove', { id: b.id });
          await api(b.token, '/api/friends/request', { name: a.name });
          await api(a.token, '/api/friends/answer', { id: b.id, accept: true });
          wallClock += 10_000;
        }
      }
      const t1 = performance.now();
      s.update(now);
      loopMs.push(performance.now() - t1);
    }

    const cold = warmMs[0] ?? 0;
    const p50 = median(flushMs);
    const p95 = pct(flushMs, 95);
    const p99 = pct(flushMs, 99);
    const max = Math.max(...flushMs);
    const batches = garage.reduce((n, c) => n + c.presence, 0);
    const bytes = garage.reduce((n, c) => n + c.bytes, 0);
    const mean = flushMs.reduce((a, b) => a + b, 0) / flushMs.length;
    // One flush a second: presence's time per 60 Hz tick is the flush shared over the second's ticks.
    const perTick = mean / TICK_RATE;
    const pctOfTick = (ms: number): string => `${((ms / TICK_MS) * 100).toFixed(3)}%`;
    console.log(`ran ${SECONDS} s of server time: ${warmMs.length + flushMs.length} flushes (the first ${WARMUP_S} s apart: worst ${Math.max(0, ...warmMs.slice(1)).toFixed(4)} ms while the code warms up), ${batches} presence batches (${(batches / SECONDS).toFixed(1)}/s, ${(bytes / SECONDS / 1024).toFixed(2)} KiB/s to ${PILOTS} sockets)`);
    console.log(`whole server loop (60 Hz, no rooms running): median ${median(loopMs).toFixed(4)} ms, p99 ${pct(loopMs, 99).toFixed(4)} ms, worst ${Math.max(...loopMs).toFixed(4)} ms (the machine's own noise shows here too)`);
    console.log(`presence flush: median ${p50.toFixed(4)} ms, p95 ${p95.toFixed(4)} ms, p99 ${p99.toFixed(4)} ms, worst ${max.toFixed(4)} ms; first flush (all ${PILOTS} watchers in full, cold code) ${cold.toFixed(4)} ms`);
    console.log(`friend graph reads (in the API requests that changed them and at hello, not in the flush): ${graphReads.length}, median ${(median(graphReads) * 1000).toFixed(1)} µs`);
    console.log(`tick budget at ${TICK_RATE} Hz: ${TICK_MS.toFixed(2)} ms, 1% = ${BUDGET_MS.toFixed(3)} ms. Presence per tick (one flush a second): ${perTick.toFixed(5)} ms = ${pctOfTick(perTick)}; one median flush = ${pctOfTick(p50)} of the tick it lands in (p95 ${pctOfTick(p95)}, p99 ${pctOfTick(p99)})`);
    const ok = perTick < BUDGET_MS && p50 < BUDGET_MS;
    if (p95 >= BUDGET_MS) console.log(`note: the slowest 5% of flushes took over 1% of their tick; compare the plain loop's tail above (other processes on this machine, or a garbage collection)`);
    console.log(ok ? 'PASS: presence stays under 1% of the tick budget' : 'FAIL: presence is over 1% of the tick budget');
    if (!ok) process.exitCode = 1;
  } finally {
    accounts.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

void main().catch((e: unknown) => {
  console.error(e);
  process.exitCode = 1;
});
