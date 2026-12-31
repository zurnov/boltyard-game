// Live server metrics (issue #52): what GET /metrics (Prometheus text) and GET /status show about
// the running server, both answered only to callers on this machine or the home network
// (serveConfig.ts localCaller). Pure: rolling windows and counters that the server feeds, and the
// text the endpoint sends. Nothing here leaves the machine; the watchdog (server/watchdog.ts)
// reads it over 127.0.0.1.

import { DT } from '../src/shared/constants';
import { percentile } from '../src/shared/math';

/** A tick's budget, ms: one sim step (16.7 ms at 60 Hz). */
export const TICK_BUDGET_MS = DT * 1000;

/** Median, 99th percentile and worst of a window of tick times (ms); `over` = ticks over TICK_BUDGET_MS. */
export interface TickSummary {
  count: number;
  p50: number;
  p99: number;
  max: number;
  over: number;
}

/** A room's last tick times, ms: the last `capacity` ticks (600 = 10 s of play), oldest dropped first. */
export class TickWindow {
  readonly capacity: number;
  private readonly ring: Float64Array;
  private next = 0;
  private count = 0;

  constructor(capacity = 600) {
    this.capacity = capacity;
    this.ring = new Float64Array(capacity);
  }

  push(ms: number): void {
    this.ring[this.next] = ms;
    this.next = (this.next + 1) % this.capacity;
    if (this.count < this.capacity) this.count++;
  }

  summary(): TickSummary {
    const sorted = Array.from(this.ring.subarray(0, this.count)).sort((a, b) => a - b);
    let over = 0;
    for (const ms of sorted) if (ms > TICK_BUDGET_MS) over++;
    const toMicro = (ms: number): number => Math.round(ms * 1000) / 1000;
    return { count: sorted.length, p50: toMicro(percentile(sorted, 0.5)), p99: toMicro(percentile(sorted, 0.99)), max: toMicro(sorted[sorted.length - 1] ?? 0), over };
  }
}

/** Median, 90th and 99th percentile and worst of a set of values (the pilots' pings, ms). */
export interface Spread {
  count: number;
  p50: number;
  p90: number;
  p99: number;
  max: number;
}

export function spread(values: readonly number[]): Spread {
  const sorted = [...values].sort((a, b) => a - b);
  return { count: sorted.length, p50: percentile(sorted, 0.5), p90: percentile(sorted, 0.9), p99: percentile(sorted, 0.99), max: sorted[sorted.length - 1] ?? 0 };
}

/** What LoopLag reads: perf_hooks.monitorEventLoopDelay()'s histogram (nanoseconds). */
export interface DelayHistogram {
  readonly count: number;
  readonly max: number;
  /** p in (0, 100]. */
  percentile(p: number): number;
  reset(): void;
}

/** Event-loop delay, ms: how late timers ran (a late loop = late ticks for every room). */
export interface LagSummary {
  p50: number;
  p99: number;
  max: number;
}

const ms3 = (ns: number): number => Math.round(ns / 1e3) / 1e3;

/**
 * The event loop's delay over the last window (10 s, rolled by the server): `get()` is the window
 * that ended at the last roll(); before the first roll, the delay so far. Node records the whole
 * gap between runs of its sampling timer (`resolutionMs` apart when the loop is idle), so that
 * interval is taken off: what is left is how late the timer ran. On Windows an idle loop still
 * shows ~5.6 ms, the 15.6 ms timer quantum (issue #55).
 */
export class LoopLag {
  private last: LagSummary | null = null;
  private readonly h: DelayHistogram;
  private readonly resolutionNs: number;

  constructor(h: DelayHistogram, resolutionMs = 0) {
    this.h = h;
    this.resolutionNs = resolutionMs * 1e6;
  }

  roll(): void {
    this.last = this.read();
    this.h.reset();
  }

  get(): LagSummary {
    return this.last ?? this.read();
  }

  private read(): LagSummary {
    if (!this.h.count) return { p50: 0, p99: 0, max: 0 };
    const late = (ns: number): number => ms3(Math.max(0, ns - this.resolutionNs));
    return { p50: late(this.h.percentile(50)), p99: late(this.h.percentile(99)), max: late(this.h.max) };
  }
}

/** What WireCounters reads from a game socket's TCP connection (net.Socket). */
export interface WireSocket {
  readonly bytesWritten: number;
  readonly bytesRead: number;
}

export interface WireTotals {
  /** Bytes the game sockets wrote to the wire since the start: frames after permessage-deflate. */
  bytesOut: number;
  bytesIn: number;
  /** The text the server sent, before compression (what `[stats]` and Client.bytesSent count). */
  payloadBytesOut: number;
  messagesIn: number;
  messagesOut: number;
  /** Game sockets opened since the start, and open now. */
  connections: number;
  open: number;
}

/** Counters for the game sockets since the start; the byte counts are the TCP connections' own. */
export class WireCounters {
  private readonly live = new Set<WireSocket>();
  private closedOut = 0;
  private closedIn = 0;
  private payloadOut = 0;
  private msgsIn = 0;
  private msgsOut = 0;
  private opened = 0;

  open(s: WireSocket): void {
    if (this.live.has(s)) return;
    this.live.add(s);
    this.opened++;
  }

  /** The socket went: its final counts are kept. */
  close(s: WireSocket): void {
    if (!this.live.delete(s)) return;
    this.closedOut += s.bytesWritten;
    this.closedIn += s.bytesRead;
  }

  messageIn(): void {
    this.msgsIn++;
  }

  messageOut(payloadBytes: number): void {
    this.msgsOut++;
    this.payloadOut += payloadBytes;
  }

  totals(): WireTotals {
    let out = this.closedOut;
    let inn = this.closedIn;
    for (const s of this.live) {
      out += s.bytesWritten;
      inn += s.bytesRead;
    }
    return { bytesOut: out, bytesIn: inn, payloadBytesOut: this.payloadOut, messagesIn: this.msgsIn, messagesOut: this.msgsOut, connections: this.opened, open: this.live.size };
  }
}

/** The game's part of the metrics (GameServer.liveMetrics()). */
export interface GameMetrics {
  /** Open game sockets by Client state ('closed' ones are gone). */
  clients: Record<'new' | 'browse' | 'lobby' | 'match' | 'idle', number>;
  rooms: Record<'lobby' | 'starting' | 'running' | 'closed', number>;
  /** Issue #54: the share of the server thread the live rooms take at the measured cost of a room tick (last 10 s). */
  roomLoad: number;
  /** Issue #54: whether a new room may open now (MAX_ROOMS, MAX_ROOM_CPU, the loop on time). */
  admitting: boolean;
  /** Issue #132: overdue room ticks dropped since the start because the loop fell behind. */
  ticksDropped: number;
  parties: number;
  /** Running rooms' last 600 ticks. */
  roomTicks: { room: string; mode: string; map: string; ticks: TickSummary }[];
  /** The ping each pilot in a match last reported, ms. */
  rttMs: Spread;
  /** Pauses in the stream of game updates the players' games reported (`stats` stallsMs) since the start. */
  snapshotStalls: { count: number; ms: number };
}

/** Everything GET /metrics and the `live` part of GET /status show. */
export interface ServerMetrics {
  build: string | null;
  sim: string | null;
  startedAtMs: number;
  uptimeS: number;
  draining: boolean;
  memory: { rss: number; heapUsed: number; heapTotal: number; heapLimit: number; external: number };
  loopLagMs: LagSummary;
  /** MAX_CLIENTS, MAX_ROOMS and MAX_ROOM_CPU / 100 (0 = no CPU check). */
  capacity: { clients: number; rooms: number; maxRoomLoad: number };
  game: GameMetrics;
  wire: WireTotals;
}

const escapeLabel = (v: string): string => v.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n');
const labels = (l: Record<string, string>): string => {
  const parts = Object.entries(l).map(([k, v]) => `${k}="${escapeLabel(v)}"`);
  return parts.length ? `{${parts.join(',')}}` : '';
};
/** ms → seconds, to the microsecond (no float noise such as 0.30000000000000004). */
const sec = (ms: number): number => Math.round(ms * 1000) / 1e6;
const value = (n: number): string => (Number.isNaN(n) ? 'NaN' : n === Infinity ? '+Inf' : n === -Infinity ? '-Inf' : String(n));

/**
 * The Prometheus text exposition format (version 0.0.4): `# HELP` and `# TYPE` for every metric,
 * then its samples. Times in seconds and sizes in bytes, as the format's conventions ask.
 */
export function prometheusText(m: ServerMetrics): string {
  const out: string[] = [];
  const metric = (name: string, type: 'gauge' | 'counter', help: string, samples: [Record<string, string>, number][]): void => {
    out.push(`# HELP ${name} ${help}`, `# TYPE ${name} ${type}`);
    for (const [l, v] of samples) out.push(`${name}${labels(l)} ${value(v)}`);
  };
  const one = (name: string, type: 'gauge' | 'counter', help: string, v: number): void => metric(name, type, help, [[{}, v]]);
  const g = m.game;

  metric('boltyard_build_info', 'gauge', 'The build this server runs.', [[{ build: m.build ?? 'unbuilt', sim: m.sim ?? 'unchecked' }, 1]]);
  one('process_start_time_seconds', 'gauge', 'When the server started (Unix time).', Math.floor(m.startedAtMs / 1000));
  one('boltyard_uptime_seconds', 'gauge', 'Seconds since the server started.', m.uptimeS);
  one('boltyard_draining', 'gauge', '1 while the server drains before an update.', m.draining ? 1 : 0);
  one('process_resident_memory_bytes', 'gauge', 'Resident memory of the server process.', m.memory.rss);
  one('nodejs_heap_size_used_bytes', 'gauge', 'JavaScript heap in use.', m.memory.heapUsed);
  one('nodejs_heap_size_total_bytes', 'gauge', 'JavaScript heap reserved.', m.memory.heapTotal);
  one('nodejs_heap_size_limit_bytes', 'gauge', 'Largest the JavaScript heap may grow (--max-old-space-size).', m.memory.heapLimit);
  one('nodejs_external_memory_bytes', 'gauge', 'Memory held outside the JavaScript heap (buffers, WebAssembly).', m.memory.external);
  one('nodejs_eventloop_lag_p50_seconds', 'gauge', 'Event-loop delay over the last 10 s, median.', sec(m.loopLagMs.p50));
  one('nodejs_eventloop_lag_p99_seconds', 'gauge', 'Event-loop delay over the last 10 s, 99th percentile.', sec(m.loopLagMs.p99));
  one('nodejs_eventloop_lag_max_seconds', 'gauge', 'Event-loop delay over the last 10 s, worst.', sec(m.loopLagMs.max));
  metric('boltyard_clients', 'gauge', 'Game sockets by state (new, browse, lobby, match, idle = garage party socket).', Object.entries(g.clients).map(([state, n]) => [{ state }, n]));
  one('boltyard_clients_max', 'gauge', 'MAX_CLIENTS.', m.capacity.clients);
  metric('boltyard_rooms', 'gauge', 'Rooms by state.', Object.entries(g.rooms).map(([state, n]) => [{ state }, n]));
  one('boltyard_rooms_max', 'gauge', 'MAX_ROOMS.', m.capacity.rooms);
  one('boltyard_room_cpu_ratio', 'gauge', 'Share of the server thread the live rooms take at the measured cost of a room tick (last 10 s).', Math.round(g.roomLoad * 1e4) / 1e4);
  one('boltyard_room_cpu_max_ratio', 'gauge', 'MAX_ROOM_CPU: the share no new room may take the rooms past (0 = no CPU check).', m.capacity.maxRoomLoad);
  one('boltyard_rooms_admitting', 'gauge', '1 while a new room may open (under MAX_ROOMS and MAX_ROOM_CPU, loop on time).', g.admitting ? 1 : 0);
  one('boltyard_room_ticks_dropped_total', 'counter', 'Overdue room ticks dropped because the server loop fell behind.', g.ticksDropped);
  one('boltyard_parties', 'gauge', 'Garage parties.', g.parties);
  const room = (r: GameMetrics['roomTicks'][number]): Record<string, string> => ({ room: r.room, mode: r.mode, map: r.map });
  const tickHelp = "A running room's tick time over its last 600 ticks (10 s),";
  metric('boltyard_room_tick_p50_seconds', 'gauge', `${tickHelp} median.`, g.roomTicks.map((r) => [room(r), sec(r.ticks.p50)]));
  metric('boltyard_room_tick_p99_seconds', 'gauge', `${tickHelp} 99th percentile.`, g.roomTicks.map((r) => [room(r), sec(r.ticks.p99)]));
  metric('boltyard_room_tick_max_seconds', 'gauge', `${tickHelp} worst.`, g.roomTicks.map((r) => [room(r), sec(r.ticks.max)]));
  metric('boltyard_room_ticks_over_budget', 'gauge', "A running room's ticks over 16.7 ms among its last 600.", g.roomTicks.map((r) => [room(r), r.ticks.over]));
  const rttHelp = 'Ping the pilots in matches last reported,';
  one('boltyard_client_rtt_p50_seconds', 'gauge', `${rttHelp} median.`, sec(g.rttMs.p50));
  one('boltyard_client_rtt_p90_seconds', 'gauge', `${rttHelp} 90th percentile.`, sec(g.rttMs.p90));
  one('boltyard_client_rtt_p99_seconds', 'gauge', `${rttHelp} 99th percentile.`, sec(g.rttMs.p99));
  one('boltyard_client_rtt_max_seconds', 'gauge', `${rttHelp} worst.`, sec(g.rttMs.max));
  one('boltyard_client_rtt_pilots', 'gauge', 'Pilots in matches who have reported a ping.', g.rttMs.count);
  one('boltyard_snapshot_stalls_total', 'counter', "Pauses in the stream of game updates that players' games reported.", g.snapshotStalls.count);
  one('boltyard_snapshot_stall_seconds_total', 'counter', 'Length of those pauses, summed.', sec(g.snapshotStalls.ms));
  one('boltyard_ws_bytes_out_total', 'counter', 'Bytes the game sockets wrote to the wire (after compression).', m.wire.bytesOut);
  one('boltyard_ws_bytes_in_total', 'counter', 'Bytes the game sockets read from the wire.', m.wire.bytesIn);
  one('boltyard_ws_payload_bytes_out_total', 'counter', 'Text the server sent on the game sockets, before compression.', m.wire.payloadBytesOut);
  one('boltyard_ws_messages_in_total', 'counter', 'Messages received on the game sockets.', m.wire.messagesIn);
  one('boltyard_ws_messages_out_total', 'counter', 'Messages sent on the game sockets.', m.wire.messagesOut);
  one('boltyard_ws_connections_total', 'counter', 'Game sockets opened.', m.wire.connections);
  one('boltyard_ws_open', 'gauge', 'Game sockets open now.', m.wire.open);
  return out.join('\n') + '\n';
}
