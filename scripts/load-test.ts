// Headless load test (issue #51): `npm run load:test -- --clients=50 [--mix=full|live|10q*2,2c,…]`.
//
// Bot clients play over real WebSockets with permessage-deflate (as browsers negotiate it): each
// says `hello` (the server's join code, and the sim hash from its /config.json), queues quick play
// or creates / joins a custom room as the mix says, sends `loaded`, then sends input frames at the
// real rate (60 a second, one `in` message per wake-up as a browser does per animation frame) in a
// cheap scripted pattern (drive, strafe, turn, fire bursts), applies every snapshot delta and
// pings every 2 s. When a match ends it queues again (quick) or readies up again (custom).
//
// It measures over a window (after every planned room is playing and a warm-up): from the
// server's /status (this machine or the home network only), every tick's cost, the loop's gaps,
// CPU and memory of the server process; from each client, bytes on the socket (compressed,
// framing included), decoded bytes, snapshot gaps and stalls, and ping round trips; and per room.
//
// By default it starts its OWN server: the production bundle (dist-server/serve.mjs, built fresh
// first unless --no-build) on a free port on 127.0.0.1, with a temp DATA_DIR, a random join code
// and limits raised for the run. --server=ws://host:port/ws loads another one instead; it refuses
// port 8080 (the live server on the game's machine) and any internet host unless --i-know.
//
// Options (--k=v or --k v):
//   --clients N        bot clients (20)
//   --mix SPEC         rooms they fill: full (10 per room, quick play), live (1 and 2 per custom
//                      room, as the live telemetry shows) or a list like 10q*2,2c,1c (default full)
//   --per-room K       shorthand for --mix=K
//   --seconds S        the measured window (120); --minutes M is the same in minutes
//   --warmup S         play before the window opens, once every room is playing (20)
//   --server URL       load this server instead of starting one; --join-code CODE (or env
//                      LOAD_JOIN_CODE) when it has one; --i-know to allow 8080 / internet hosts
//   --lobby S          own server: quick-play lobby countdown (LOBBY_SECONDS, 5)
//   --room-cpu P       own server: MAX_ROOM_CPU (issue #54; default 0 = no CPU check, so the run
//                      measures what the rooms cost). With it, rooms past the measured headroom are
//                      refused: those clients count as refused (server-full), not as dropped
//   --workers N        own server: ROOM_WORKERS (issue #53; default the server's: the cores but
//                      one; 0 = every room on the main thread)
//   --mode ID --map ID custom rooms' mode and map (default: the lobby's own)
//   --json FILE        also write the summary as JSON
//   --no-build         own server: use dist-server/serve.mjs as it is

import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createWriteStream, type WriteStream, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { connect as netConnect, createServer, isIP, type Socket } from 'node:net';
import { cpus, tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { connect as tlsConnect } from 'node:tls';
import WebSocket from 'ws';
import { histDiff, histPercentile } from '../server/histogram';
import { LoopMeter } from '../server/LoopMeter';
import { DT } from '../src/shared/constants';
import { Rng } from '../src/shared/rng';
import { STARTER_LOADOUT, cloneLoadout } from '../src/shared/loadout';
import { applyPatch } from '../src/shared/net/delta';
import { decodeServerMessage, encode, MAX_FRAMES_PER_MESSAGE, packInput, PROTOCOL_VERSION, ROOM_SIZE, type ClientMessage, type ServerMessage } from '../src/shared/net/protocol';
import type { LobbyView } from '../src/shared/net/lobby';
import { parseMix, planRooms, targetProblem, type RoomPlan } from './load-test-plan';
import { formatSummary, summarise, type ClientSample, type ServerReading } from './load-test-stats';

// ------------------------------------------------------------------ arguments

const argv = process.argv.slice(2);
function opt(name: string): string | undefined {
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === `--${name}`) return argv[i + 1] !== undefined && !argv[i + 1]!.startsWith('--') ? argv[i + 1] : '';
    if (a.startsWith(`--${name}=`)) return a.slice(name.length + 3);
  }
  return undefined;
}
const num = (name: string, d: number): number => {
  const v = opt(name);
  const n = Number(v);
  if (v === undefined || v === '') return d;
  if (!Number.isFinite(n) || n < 0) throw new Error(`--${name} needs a number, not "${v}"`);
  return n;
};

const CLIENTS = Math.floor(num('clients', 20));
const MIX_SPEC = opt('mix') ?? opt('per-room') ?? 'full';
const MIX = parseMix(MIX_SPEC);
const WINDOW_S = opt('minutes') !== undefined ? num('minutes', 2) * 60 : num('seconds', 120);
const WARMUP_S = num('warmup', 20);
const LOBBY_S = num('lobby', 5);
const ROOM_CPU = num('room-cpu', 0);
const WORKERS = opt('workers') !== undefined ? String(num('workers', 0)) : undefined;
const I_KNOW = opt('i-know') !== undefined;
const MODE = opt('mode');
const MAP = opt('map');
const JSON_OUT = opt('json');
const SETUP_TIMEOUT_MS = 120_000;
const PING_MS = 2000;
/** The test is shutting its own server down (an exit before that is the server dying under load). */
let stopping = false;
let serverDied = false;

// ------------------------------------------------------------------ own server

interface Target {
  url: string;
  code: string | undefined;
  child: ChildProcess | null;
  dir: string | null;
  /** The own server's log file stream. */
  log: WriteStream | null;
}

/** A free TCP port on 127.0.0.1 (never 8080). */
async function freePort(): Promise<number> {
  for (;;) {
    const port = await new Promise<number>((resolve, reject) => {
      const s = createServer();
      s.once('error', reject);
      s.listen(0, '127.0.0.1', () => {
        const p = (s.address() as { port: number }).port;
        s.close(() => resolve(p));
      });
    });
    if (port !== 8080) return port;
  }
}

async function startOwnServer(): Promise<Target> {
  const entry = 'dist-server/serve.mjs';
  if (opt('no-build') === undefined) {
    console.log('building the server bundle (npm run build:server)…');
    const b = spawnSync(process.execPath, ['scripts/build-server.mjs'], { stdio: 'inherit' });
    if (b.status !== 0) throw new Error('the server build failed');
  }
  if (!existsSync(entry)) throw new Error(`${entry} is missing: run npm run build:server (or drop --no-build)`);
  const dir = mkdtempSync(join(tmpdir(), 'boltyard-load-'));
  const data = join(dir, 'data');
  mkdirSync(data);
  const port = await freePort();
  const code = randomBytes(6).toString('hex');
  const room = CLIENTS + 40;
  const env = {
    ...process.env,
    PORT: String(port),
    HOST: '127.0.0.1',
    DATA_DIR: data,
    STATIC_DIR: join(dir, 'static'),
    JOIN_CODE: code,
    MAX_ROOMS: '100',
    MAX_ROOM_CPU: String(ROOM_CPU),
    MAX_CLIENTS: String(room),
    MAX_CONN_PER_IP: String(room),
    LOBBY_SECONDS: String(LOBBY_S),
    LOG_DIR: '',
    // issue #53: unset = the server's default (the cores but one)
    ...(WORKERS !== undefined ? { ROOM_WORKERS: WORKERS } : {}),
  };
  const log = createWriteStream(join(dir, 'server.log'));
  const child = spawn(process.execPath, [entry], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout!.pipe(log);
  child.stderr!.pipe(log);
  child.once('exit', (code, signal) => {
    if (stopping) return;
    serverDied = true;
    console.log(`!! the server exited during the run (code ${code}, signal ${signal}); its log: ${join(dir, 'server.log')}`);
  });
  const url = `ws://127.0.0.1:${port}/ws`;
  const deadline = Date.now() + 30_000;
  for (;;) {
    if (child.exitCode !== null) throw new Error(`the server exited (${child.exitCode}); its log: ${join(dir, 'server.log')}`);
    try {
      const r = await fetch(`http://127.0.0.1:${port}/healthz`);
      if (r.ok) break;
    } catch {
      /* not listening yet */
    }
    if (Date.now() > deadline) throw new Error(`the server did not answer /healthz in 30 s; its log: ${join(dir, 'server.log')}`);
    await sleep(200);
  }
  console.log(`own server: pid ${child.pid}, ${url}, DATA_DIR ${data}, log ${join(dir, 'server.log')}`);
  return { url, code, child, dir, log };
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const httpBase = (wsUrl: string): string => {
  const u = new URL(wsUrl);
  return `${u.protocol === 'wss:' ? 'https:' : 'http:'}//${u.host}`;
};

async function getJson(url: string): Promise<unknown> {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(5000) });
    return r.ok ? await r.json() : null;
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------ bot client

const rng = new Rng(51);
const rand = (): number => rng.next();

class Bot {
  ws: WebSocket | null = null;
  sock: Socket | null = null;
  room: string | null = null;
  inMatch = false;
  private loadedAt: number | null = null;
  private framesSent = 0;
  private seq = 0;
  private state: unknown = null;
  private lastSnap: number | null = null;
  private readonly phase = rand() * Math.PI * 2;
  private readonly yaw0 = rand() * Math.PI * 2;
  private pingTimer: NodeJS.Timeout | null = null;
  private loadTimer: NodeJS.Timeout | null = null;
  /** Custom rooms: `ready` sent since this bot came (back) to the lobby. */
  private readySent = false;
  closed: string | null = null;
  /** The socket's last error (a broken socket closes with 1006 and says why only here). */
  error: string | null = null;
  lastDenied = '';
  /** Issue #54: the server had no room for this client (`server-full`); it stays connected at the room list. */
  refused = false;
  // measured (reset when the window opens)
  w = { down0: 0, up0: 0, rawDown: 0, rawUp: 0, snaps: 0, gaps: [] as number[], rtt: [] as number[], closed: null as string | null };
  waiters: (() => void)[] = [];

  constructor(
    readonly index: number,
    readonly plan: RoomPlan & { host: boolean; group: Group },
  ) {}

  open(url: string, hello: ClientMessage): Promise<void> {
    const secure = url.startsWith('wss:');
    const ws = new WebSocket(url, {
      // As browsers do: every message compressed, the small input messages too (the server inflates each).
      perMessageDeflate: { threshold: 0 },
      // The socket itself, for the bytes on the wire (bytesRead / bytesWritten).
      createConnection: ((o: Record<string, unknown>) => {
        const s = secure ? tlsConnect({ ...o, path: undefined, servername: (o.servername as string | undefined) ?? (isIP(String(o.host)) ? '' : String(o.host)) }) : netConnect({ ...o, path: o.socketPath } as unknown as Parameters<typeof netConnect>[0]);
        this.sock = s;
        return s;
      }) as unknown as typeof import('node:net').createConnection,
    });
    this.ws = ws;
    return new Promise((resolve, reject) => {
      ws.once('open', () => {
        this.send(hello);
        this.pingTimer = setInterval(() => {
          const last = this.w.rtt[this.w.rtt.length - 1];
          this.send(last === undefined ? { t: 'ping', c: performance.now() } : { t: 'ping', c: performance.now(), r: Math.round(last) });
        }, PING_MS);
        resolve();
      });
      ws.on('error', (e) => {
        // before `open`: the connection failed; after: the socket broke (the close that follows says 1006)
        this.error = e.message;
        reject(e);
      });
      ws.on('message', (data, isBinary) => {
        if (isBinary) return;
        const bytes = data as Buffer;
        this.w.rawDown += bytes.length;
        const text = bytes.toString();
        const m = decodeServerMessage(text);
        if (m) this.onMessage(m);
      });
      ws.on('close', (code, reason) => {
        this.closed = `close ${code}${reason.length ? ` ${reason.toString()}` : ''}${this.error ? ` (${this.error})` : ''}`;
        this.w.closed ??= this.closed;
        this.stop();
      });
    });
  }

  send(m: ClientMessage): void {
    if (this.ws?.readyState !== WebSocket.OPEN) return;
    const text = encode(m);
    this.w.rawUp += Buffer.byteLength(text);
    this.ws.send(text);
  }

  private onMessage(m: ServerMessage): void {
    const now = performance.now();
    switch (m.t) {
      case 'rooms':
        this.inMatch = false;
        this.room = null;
        if (this.plan.kind === 'quick') this.send({ t: 'quick' });
        else if (this.plan.host) this.send({ t: 'create', settings: { fill: 'mixed', teamSize: 5, listed: false, ...(MODE ? { mode: MODE } : {}), ...(MAP ? { map: MAP } : {}) } });
        else if (this.plan.group.code) this.send({ t: 'join', room: this.plan.group.code });
        else this.plan.group.onCode.push(() => this.send({ t: 'join', room: this.plan.group.code! }));
        break;
      case 'lobby':
        this.inMatch = false;
        this.onLobby(m.lobby);
        break;
      case 'start':
        this.inMatch = true;
        this.room = m.config.room;
        this.state = null;
        this.lastSnap = null;
        this.loadedAt = null;
        // the battle view takes a moment to build (0.5–2.5 s)
        this.loadTimer = setTimeout(() => {
          this.send({ t: 'loaded' });
          this.loadedAt = performance.now();
          this.framesSent = 0;
        }, 500 + rand() * 2000);
        this.plan.group.started = true;
        this.plan.group.phase = 'match';
        this.notify();
        break;
      case 'snap':
        this.state = applyPatch(this.state, m.d);
        if (this.lastSnap !== null) this.w.gaps.push(now - this.lastSnap);
        this.lastSnap = now;
        this.w.snaps++;
        break;
      case 'end':
        // back to the custom room's lobby next (Ready cleared there), or to the room list
        this.inMatch = false;
        this.loadedAt = null;
        this.lastSnap = null;
        this.readySent = false;
        this.plan.group.phase = 'lobby';
        break;
      case 'pong':
        if (m.c > 0 && now - m.c < 60_000) this.w.rtt.push(now - m.c);
        break;
      case 'denied':
        this.lastDenied = `${m.code}: ${m.message}`;
        if (m.code === 'server-full') {
          this.refused = true;
          this.notify();
        }
        break;
      case 'error':
        this.closed = `error ${m.code}: ${m.message}`;
        this.w.closed ??= this.closed;
        break;
      default:
        break;
    }
  }

  private onLobby(l: LobbyView): void {
    this.room = l.room;
    const g = this.plan.group;
    if (l.kind === 'custom' && l.you === l.host && g.code !== l.room) {
      g.code = l.room;
      for (const f of g.onCode.splice(0)) f();
    }
    const humans = [...l.teams.red, ...l.teams.blue].filter((s) => s.kind === 'human');
    g.seated = humans.length;
    if (l.kind === 'custom') {
      const me = humans.find((s) => s.kind === 'human' && s.id === l.you);
      if (l.you !== l.host && me?.kind === 'human' && !me.ready && !this.readySent) {
        this.readySent = true;
        this.send({ t: 'ready', ready: true });
      }
      if (l.you === l.host && g.phase === 'lobby' && l.blocker === null && humans.length >= this.plan.humans) {
        g.phase = 'starting';
        this.send({ t: 'start' });
      }
    }
    this.notify();
  }

  private notify(): void {
    for (const f of this.waiters.splice(0)) f();
  }

  /** Input frames due by now (60 a second since `loaded`), sent as one `in` per wake-up (at most 10 frames a message). */
  pump(now: number): void {
    if (!this.inMatch || this.loadedAt === null) return;
    const due = Math.floor((now - this.loadedAt) / (DT * 1000)) - this.framesSent;
    if (due <= 0) return;
    const n = Math.min(due, 60);
    if (due > 60) this.framesSent += due - 60; // a long hitch: the browser drops what is past 1 s
    const frames = [];
    for (let i = 0; i < n; i++) frames.push(this.frame((this.framesSent + i) * DT));
    this.framesSent += n;
    for (let i = 0; i < frames.length; i += MAX_FRAMES_PER_MESSAGE) this.send({ t: 'in', f: frames.slice(i, i + MAX_FRAMES_PER_MESSAGE) });
  }

  /** A cheap scripted pilot: drive (reversing now and then), strafe, sweep the aim, fire bursts, sprint. */
  private frame(t: number): ReturnType<typeof packInput> {
    const p = this.phase;
    const s = Math.sin(t * 0.7 + p);
    return packInput({
      seq: ++this.seq,
      moveX: s > 0.6 ? 1 : s < -0.6 ? -1 : 0,
      moveY: (t + p) % 9 < 1 ? -1 : 1,
      aimYaw: this.yaw0 + 0.15 * t + 0.6 * Math.sin(t * 0.25 + p),
      aimPitch: 0.05 * Math.sin(t + p),
      fireL: (t + p) % 4 < 1.2,
      fireR: (t + 2 * p) % 5 < 0.8,
      sprint: (t + p) % 12 < 3,
      device1: false,
      device2: false,
      interact: false,
      zoom: false,
      weaponToggle: 0,
    });
  }

  until(cond: () => boolean, ms: number, what: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`client ${this.index}: timed out waiting for ${what}${this.lastDenied ? ` (last refusal ${this.lastDenied})` : ''}${this.closed ? ` (${this.closed})` : ''}`)), ms);
      const check = (): void => {
        if (cond()) {
          clearTimeout(timer);
          resolve();
        } else if (this.closed) {
          clearTimeout(timer);
          reject(new Error(`client ${this.index}: ${this.closed}`));
        } else this.waiters.push(check);
      };
      check();
    });
  }

  openWindow(): void {
    this.w = { down0: this.sock?.bytesRead ?? 0, up0: this.sock?.bytesWritten ?? 0, rawDown: 0, rawUp: 0, snaps: 0, gaps: [], rtt: [], closed: null };
  }

  sample(): ClientSample {
    return {
      room: this.room,
      kind: this.plan.kind,
      wireDown: (this.sock?.bytesRead ?? 0) - this.w.down0,
      wireUp: (this.sock?.bytesWritten ?? 0) - this.w.up0,
      rawDown: this.w.rawDown,
      rawUp: this.w.rawUp,
      snaps: this.w.snaps,
      snapGapsMs: this.w.gaps,
      rttMs: this.w.rtt,
      closed: this.w.closed,
    };
  }

  stop(): void {
    if (this.pingTimer) clearInterval(this.pingTimer);
    if (this.loadTimer) clearTimeout(this.loadTimer);
    this.pingTimer = this.loadTimer = null;
    this.inMatch = false;
    this.notify();
  }
}

/** The clients of one planned room. */
interface Group {
  plan: RoomPlan;
  code: string | null;
  onCode: (() => void)[];
  seated: number;
  started: boolean;
  /** Custom rooms: whether the host has asked to start this lobby round (one `start` a round). */
  phase: 'lobby' | 'starting' | 'match';
}

// ------------------------------------------------------------------ run

/** Share of all cores busy between two machineCpu() readings (%). */
const busyPct = (a: { idle: number; total: number }, b: { idle: number; total: number }): number => (1 - (b.idle - a.idle) / Math.max(1, b.total - a.total)) * 100;
/** How busy the machine was before the test started (other work on it), %. */
let baselineBusy = 0;

function machineCpu(): { idle: number; total: number } {
  let idle = 0;
  let total = 0;
  for (const c of cpus()) {
    idle += c.times.idle;
    total += c.times.idle + c.times.user + c.times.sys + c.times.irq + c.times.nice;
  }
  return { idle, total };
}

async function main(): Promise<void> {
  const given = opt('server');
  if (given !== undefined) {
    const problem = targetProblem(given, I_KNOW);
    if (problem) {
      console.error(`refusing to load ${given}: ${problem}`);
      process.exit(2);
    }
  }
  if (CLIENTS < 1) throw new Error('--clients must be at least 1');
  const idle0 = machineCpu();
  await sleep(3000);
  baselineBusy = busyPct(idle0, machineCpu());
  const target: Target = given !== undefined ? { url: given, code: opt('join-code') || process.env.LOAD_JOIN_CODE || undefined, child: null, dir: null, log: null } : await startOwnServer();
  const bots: Bot[] = [];
  const stopAll = (): void => {
    stopping = true;
    for (const b of bots) {
      b.stop();
      b.ws?.terminate();
    }
    if (target.child && target.child.exitCode === null) target.child.kill();
  };
  /** Stop everything; the temp dir goes once the server and its log file have closed (Windows keeps open files). */
  const cleanUp = async (): Promise<void> => {
    stopAll();
    if (!target.dir) return;
    if (serverDied) return console.log(`(kept ${target.dir} for its server.log)`);
    const child = target.child;
    if (child && child.exitCode === null && child.signalCode === null) await new Promise((r) => child.once('close', r));
    if (target.log && !target.log.closed) await new Promise((r) => target.log!.once('close', r));
    try {
      rmSync(target.dir, { recursive: true, force: true });
    } catch {
      console.log(`(could not remove ${target.dir})`);
    }
  };
  process.on('SIGINT', () => {
    void cleanUp().finally(() => process.exit(130));
  });
  try {
    await run(target, bots);
  } finally {
    await cleanUp();
  }
}

async function run(target: Target, bots: Bot[]): Promise<void> {
  const base = httpBase(target.url);
  const cfg = (await getJson(`${base}/config.json`)) as { joinCode?: boolean; sim?: string } | null;
  if (cfg?.joinCode && !target.code) throw new Error('this server has a join code: pass --join-code (or set LOAD_JOIN_CODE)');
  const status = async (): Promise<ServerReading | null> => (await getJson(`${base}/status`)) as ServerReading | null;
  if (!(await status())) console.log(`(no /status from ${base}: server figures will be missing; it answers only this machine and the home network)`);

  const rooms = planRooms(CLIENTS, MIX);
  console.log(`${CLIENTS} clients in ${rooms.length} rooms: ${rooms.map((r) => `${r.humans}${r.kind[0]}`).join(' ')}`);
  const groups: Group[] = rooms.map((plan) => ({ plan, code: null, onCode: [], seated: 0, started: false, phase: 'lobby' }));
  for (const g of groups) for (let k = 0; k < g.plan.humans; k++) bots.push(new Bot(bots.length, { ...g.plan, host: k === 0, group: g }));
  const hello = (b: Bot): ClientMessage => ({
    t: 'hello',
    v: PROTOCOL_VERSION,
    name: `Load ${String(b.index + 1).padStart(2, '0')}`,
    loadout: cloneLoadout(STARTER_LOADOUT),
    level: 5,
    ...(target.code ? { code: target.code } : {}),
    ...(cfg?.sim ? { sim: cfg.sim } : {}),
  });

  // The input pump: one pass per wake-up, like a browser's animation frame (its own gaps are the load client's loop lag).
  const pumpMeter = new LoopMeter();
  const pump = setInterval(
    () =>
      pumpMeter.run(performance.now(), (now) => {
        for (const b of bots) b.pump(now);
      }),
    4,
  );

  try {
    // Rooms are filled one after another: a quick room of fewer than ROOM_SIZE would otherwise take
    // the next room's clients too, so the next quick room waits for it to start.
    // A server that cannot seat them all (it falls behind and drops clients) is a result too: the
    // window is measured anyway, from wherever the setup got to.
    const t0 = performance.now();
    try {
      for (const g of groups) {
        const mine = bots.filter((b) => b.plan.group === g);
        for (const b of mine) {
          await b.open(target.url, hello(b));
          await sleep(15);
        }
        const host = mine[0]!;
        // Issue #54: a room the server refuses (server-full) is a result: its clients stay at the room list.
        const refused = (): boolean => mine.some((b) => b.refused);
        if (g.plan.kind === 'custom') await host.until(() => g.seated >= g.plan.humans || refused(), SETUP_TIMEOUT_MS, `${g.plan.humans} in the custom room`);
        else if (g.plan.humans < ROOM_SIZE) await host.until(() => g.started || refused(), SETUP_TIMEOUT_MS, 'the quick room to start');
        if (refused()) for (const b of mine) b.refused = true;
      }
      await Promise.all(bots.map((b) => b.until(() => b.inMatch || b.refused, SETUP_TIMEOUT_MS, 'its match to start')));
      const refusedRooms = groups.filter((g) => bots.some((b) => b.plan.group === g && b.refused)).length;
      console.log(`${groups.length - refusedRooms} rooms playing after ${((performance.now() - t0) / 1000).toFixed(1)} s${refusedRooms ? ` (${refusedRooms} refused: server-full)` : ''}; warming up ${WARMUP_S} s`);
    } catch (e) {
      const playing = groups.filter((g) => g.started).length;
      console.log(`!! setup did not complete after ${((performance.now() - t0) / 1000).toFixed(1)} s (${(e as Error).message}); ${playing} of ${groups.length} rooms had started. Measuring anyway; warming up ${WARMUP_S} s`);
    }
    await sleep(WARMUP_S * 1000);

    // ---------------------------------------------------------------- the window
    const start = await status();
    const m0 = machineCpu();
    const w0 = performance.now();
    for (const b of bots) b.openWindow();
    const bot0 = pumpMeter.status();
    for (let left = WINDOW_S * 1000; left > 0; left = WINDOW_S * 1000 - (performance.now() - w0)) {
      await sleep(Math.min(10_000, left));
      const st = await status();
      const playing = bots.filter((b) => b.inMatch).length;
      const running = st?.rooms.filter((r) => r.state === 'running').length;
      console.log(`  ${((performance.now() - w0) / 1000).toFixed(0)} s: ${playing}/${bots.length} clients in a match${running !== undefined ? `, ${running} rooms running` : ''}`);
    }
    const seconds = (performance.now() - w0) / 1000;
    const end = await status();
    const m1 = machineCpu();
    const bot1 = pumpMeter.status();
    const bg = histDiff(bot1.gapMs, bot0.gapMs);
    const botCpuMs = (bot1.cpuUserUs + bot1.cpuSystemUs - bot0.cpuUserUs - bot0.cpuSystemUs) / 1000;
    const summary = summarise({
      seconds,
      clients: bots.map((b) => b.sample()),
      start,
      end,
      bot: { cpuPct: (botCpuMs / (seconds * 1000)) * 100, loopGap: { p50: histPercentile(bg, 0.5), p99: histPercentile(bg, 0.99), max: bg.max } },
    });
    const machineBusy = busyPct(m0, m1);
    console.log('');
    console.log(formatSummary(summary));
    console.log(`machine          ${cpus().length} logical cores, ${machineBusy.toFixed(0)}% busy over the window (everything on it, this test included); ${baselineBusy.toFixed(0)}% busy in the 3 s before the test`);
    if (JSON_OUT) writeFileSync(JSON_OUT, JSON.stringify({ requested: CLIENTS, mix: MIX_SPEC, machine: { cores: cpus().length, busyPct: machineBusy, busyBeforePct: baselineBusy }, ...summary }, null, 2));
  } finally {
    clearInterval(pump);
    if (target.dir && existsSync(join(target.dir, 'server.log'))) {
      const log = readFileSync(join(target.dir, 'server.log'), 'utf8');
      const errors = log.split('\n').filter((l) => /error|crash|exception/i.test(l));
      if (errors.length) console.log(`server log lines with errors (${errors.length}):\n${errors.slice(-10).join('\n')}`);
      const refused = bots.filter((b) => b.refused);
      if (refused.length) console.log(`${refused.length} clients were refused a room (server-full) and stayed connected: ${refused.filter((b) => !b.closed).length} still connected at the end`);
      const dropped = bots.filter((b) => b.closed).length;
      if (dropped) console.log(`${dropped} clients were dropped; the server log ends:\n${log.trimEnd().split('\n').slice(-25).join('\n')}`);
    }
  }
}

main().catch((e: unknown) => {
  console.error(`load test failed: ${(e as Error).message}`);
  process.exitCode = 1;
});
