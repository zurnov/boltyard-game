// Issue #51, the load test's summary (pure): what the bot clients measured over the window and
// the two /status readings that bracket it, boiled down to the figures #53 (a worker per room)
// and #54 (caps from measured headroom) need, and printed as one table.

import { histDiff, histPercentile, type HistogramData } from '../server/histogram';
import type { LoopStatus } from '../server/LoopMeter';
import { freshFeedFigures, type SnapshotFeedFigures } from '../server/snapshotFeed';
import { TICK_RATE } from '../src/shared/constants';

/** What one bot client measured over the window. */
export interface ClientSample {
  /** The room code it played in (null: never got into one). */
  room: string | null;
  kind: 'quick' | 'custom';
  /** Bytes on the socket (compressed frames, WebSocket framing included). */
  wireDown: number;
  wireUp: number;
  /** Message text received and sent, before deflate (what it shrank). */
  rawDown: number;
  rawUp: number;
  snaps: number;
  /** Time between one snapshot's arrival and the next (ms). */
  snapGapsMs: number[];
  /** Ping → pong round trips (ms). */
  rttMs: number[];
  /** Why its socket closed during the window, or null. */
  closed: string | null;
}

/** The parts of /status the summary reads (`process` only from servers with issue #51's meter). */
export interface ServerReading {
  tickMs?: HistogramData;
  /** `ticksTimed` / `tickMsTotal`: this match's timed ticks so far (issue #51's servers), for the window's own average. */
  rooms: { id: string; kind: string; state: string; humans: number; robots: unknown[]; tickMsAvg: number; snapshotBytesAvg: number; ticksTimed?: number; tickMsTotal?: number; snapshotFeed?: SnapshotFeedFigures }[];
  process?: LoopStatus;
}

export interface Spread {
  p50: number;
  p95: number;
  p99: number;
  max: number;
}

export interface Summary {
  seconds: number;
  server: {
    /** CPU time over wall time, % of one core. */
    cpuPct: number | null;
    tick: Spread & { n: number; avg: number };
    /** Ticks run a second over the window, and what the rooms running at its start or end (the more) owe, 60 each. */
    ticksPerSec: number;
    ticksDuePerSec: number;
    loopGap: Spread;
    update: Spread;
    rssMB: number | null;
    heapMB: number | null;
  } | null;
  clients: {
    n: number;
    downKBs: { avg: number; max: number };
    upKBs: { avg: number; max: number };
    /** Message bytes over wire bytes, received and sent. */
    deflateRatio: number;
    upDeflateRatio: number;
    snapsPerSec: number;
    snapGap: Spread;
    /** Each client's own snapshot gap p99: the typical (median) client's and the worst client's. */
    snapGapClientP99: { p50: number; max: number };
    /** Snapshot gaps over STALL_MS. */
    stalls: number;
    rtt: Spread;
    closed: string[];
  };
  /**
   * Issue #136, over the window (rooms in both readings; a room new in it counts in full): snapshots
   * skipped for sockets backed up, and the snapshot messages sent, average bytes each: deltas on the
   * view's chain, catch-up deltas from an older base, full states. Null: a server without the counters.
   */
  snapshotFeed: { skipped: number; delta: SendAvg; catchUp: SendAvg; full: SendAvg } | null;
  /** `tickMsAvg`: over the window when both readings saw the same match, else the match's average so far. */
  rooms: { id: string; kind: string; clients: number; humans: number; robots: number; downKBs: number; tickMsAvg: number; snapshotBytesAvg: number }[];
  /** The load client's own process (its lag skews the round trips it measures). */
  bot?: { cpuPct: number; loopGap: { p50: number; p99: number; max: number } };
}

/** A snapshot gap longer than this is a stall (snapshots are due every 50 ms). */
export const STALL_MS = 150;

/** Nearest-rank percentile of samples already sorted ascending (0 when there are none). */
function rank(sorted: readonly number[], p: number): number {
  if (!sorted.length) return 0;
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1))]!;
}

const ascending = (xs: readonly number[]): number[] => [...xs].sort((a, b) => a - b);
/** One sort for all four figures (and no Math.max(...xs): a long run has more samples than a call takes arguments). */
function spread(xs: readonly number[]): Spread {
  const s = ascending(xs);
  return { p50: rank(s, 0.5), p95: rank(s, 0.95), p99: rank(s, 0.99), max: s.length ? s[s.length - 1]! : 0 };
}
const histSpread = (h: HistogramData): Spread => ({ p50: histPercentile(h, 0.5), p95: histPercentile(h, 0.95), p99: histPercentile(h, 0.99), max: h.max });
const EMPTY: HistogramData = { n: 0, sum: 0, max: 0, b: [] };
const MB = 2 ** 20;
const kbs = (bytes: number, seconds: number): number => bytes / 1000 / seconds;

function serverPart(start: ServerReading, end: ServerReading, seconds: number): Summary['server'] {
  const tick = histDiff(end.tickMs ?? EMPTY, start.tickMs ?? EMPTY);
  const a = start.process;
  const b = end.process;
  const wall = a && b ? b.uptimeMs - a.uptimeMs : 0;
  return {
    cpuPct: a && b && wall > 0 ? ((b.cpuUserUs + b.cpuSystemUs - a.cpuUserUs - a.cpuSystemUs) / 1000 / wall) * 100 : null,
    tick: { ...histSpread(tick), n: tick.n, avg: tick.n ? tick.sum / tick.n : 0 },
    ticksPerSec: tick.n / seconds,
    // Rooms that close in the window (everyone dropped) still owed their ticks while they ran. Approximate:
    // a room between matches at one reading is counted as owing for the whole window.
    ticksDuePerSec: Math.max(...[start, end].map((r) => r.rooms.filter((x) => x.state === 'running').length)) * TICK_RATE,
    loopGap: histSpread(a && b ? histDiff(b.gapMs, a.gapMs) : EMPTY),
    update: histSpread(a && b ? histDiff(b.updateMs, a.updateMs) : EMPTY),
    rssMB: b ? b.rssBytes / MB : null,
    heapMB: b ? b.heapUsedBytes / MB : null,
  };
}

/** Snapshot messages of one kind over the window, and their average size. */
export interface SendAvg {
  n: number;
  avgB: number;
}

const SEND_KINDS = ['delta', 'catchUp', 'full'] as const;

function feedPart(start: ServerReading | null, end: ServerReading | null): Summary['snapshotFeed'] {
  const rooms = (end?.rooms ?? []).filter((r) => r.snapshotFeed);
  if (!rooms.length) return null;
  const before = new Map((start?.rooms ?? []).map((r) => [r.id, r.snapshotFeed]));
  const sum = freshFeedFigures();
  for (const r of rooms) {
    const b = r.snapshotFeed!;
    const a = before.get(r.id);
    // The same match in both readings when no counter went down (a new match starts them at 0).
    const same = a !== undefined && b.skipped >= a.skipped && SEND_KINDS.every((k) => b[k].sends >= a[k].sends);
    sum.skipped += b.skipped - (same ? a.skipped : 0);
    for (const k of SEND_KINDS) {
      sum[k].sends += b[k].sends - (same ? a[k].sends : 0);
      sum[k].bytes += b[k].bytes - (same ? a[k].bytes : 0);
    }
  }
  const avg = (k: (typeof SEND_KINDS)[number]): SendAvg => ({ n: sum[k].sends, avgB: sum[k].sends ? Math.round(sum[k].bytes / sum[k].sends) : 0 });
  return { skipped: sum.skipped, delta: avg('delta'), catchUp: avg('catchUp'), full: avg('full') };
}

export function summarise(o: { seconds: number; clients: readonly ClientSample[]; start: ServerReading | null; end: ServerReading | null; bot?: Summary['bot'] }): Summary {
  const { seconds, clients } = o;
  const down = clients.map((c) => kbs(c.wireDown, seconds));
  const up = clients.map((c) => kbs(c.wireUp, seconds));
  const avg = (xs: number[]): number => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : 0);
  const wireDown = clients.reduce((s, c) => s + c.wireDown, 0);
  const wireUp = clients.reduce((s, c) => s + c.wireUp, 0);
  const gaps = clients.flatMap((c) => c.snapGapsMs);
  const byRoom = new Map<string, ClientSample[]>();
  for (const c of clients) if (c.room) byRoom.set(c.room, [...(byRoom.get(c.room) ?? []), c]);
  const serverRooms = new Map((o.end?.rooms ?? []).map((r) => [r.id, r]));
  const startRooms = new Map((o.start?.rooms ?? []).map((r) => [r.id, r]));
  const clientP99 = ascending(clients.filter((c) => c.snapGapsMs.length).map((c) => rank(ascending(c.snapGapsMs), 0.99)));
  /** The window's own tick average when both readings saw the same match (its timed ticks only grew), else the match's so far. */
  const windowTickMs = (id: string): number => {
    const a = startRooms.get(id);
    const b = serverRooms.get(id);
    if (!b) return 0;
    const dn = (b.ticksTimed ?? 0) - (a?.ticksTimed ?? 0);
    return a?.ticksTimed !== undefined && b.ticksTimed !== undefined && dn > 0 && a.ticksTimed > 0 ? ((b.tickMsTotal ?? 0) - (a.tickMsTotal ?? 0)) / dn : b.tickMsAvg;
  };
  const ids = [...new Set([...byRoom.keys(), ...serverRooms.keys()])].sort();
  return {
    seconds,
    server: o.start && o.end ? serverPart(o.start, o.end, seconds) : null,
    clients: {
      n: clients.length,
      downKBs: { avg: avg(down), max: down.length ? Math.max(...down) : 0 },
      upKBs: { avg: avg(up), max: up.length ? Math.max(...up) : 0 },
      deflateRatio: wireDown ? clients.reduce((s, c) => s + c.rawDown, 0) / wireDown : 0,
      upDeflateRatio: wireUp ? clients.reduce((s, c) => s + c.rawUp, 0) / wireUp : 0,
      snapsPerSec: clients.length ? clients.reduce((s, c) => s + c.snaps, 0) / clients.length / seconds : 0,
      snapGap: spread(gaps),
      snapGapClientP99: { p50: rank(clientP99, 0.5), max: clientP99.length ? clientP99[clientP99.length - 1]! : 0 },
      stalls: gaps.filter((g) => g > STALL_MS).length,
      rtt: spread(clients.flatMap((c) => c.rttMs)),
      closed: clients.flatMap((c) => (c.closed ? [c.closed] : [])),
    },
    snapshotFeed: feedPart(o.start, o.end),
    rooms: ids.map((id) => {
      const mine = byRoom.get(id) ?? [];
      const sr = serverRooms.get(id);
      return {
        id,
        kind: sr?.kind ?? mine[0]?.kind ?? '?',
        clients: mine.length,
        humans: sr?.humans ?? 0,
        robots: sr?.robots.length ?? 0,
        downKBs: avg(mine.map((c) => kbs(c.wireDown, seconds))),
        tickMsAvg: windowTickMs(id),
        snapshotBytesAvg: sr?.snapshotBytesAvg ?? 0,
      };
    }),
    ...(o.bot ? { bot: o.bot } : {}),
  };
}

const f = (x: number, d = 2): string => x.toFixed(d);
const line = (label: string, s: Spread, d = 2): string => `${label.padEnd(16)} p50 ${f(s.p50, d)}  p95 ${f(s.p95, d)}  p99 ${f(s.p99, d)}  worst ${f(s.max, d)}`;

export function formatSummary(s: Summary): string {
  const out: string[] = [`window ${f(s.seconds, 0)} s, ${s.clients.n} clients, ${s.rooms.length} rooms`];
  if (s.server) {
    const v = s.server;
    out.push(`server CPU       ${v.cpuPct === null ? 'n/a (server without the issue #51 meter)' : `${f(v.cpuPct, 1)}% of one core`}`);
    out.push(`${line('tick ms', v.tick)}  avg ${f(v.tick.avg, 3)}  (${v.tick.n} ticks)`);
    const behind = v.ticksPerSec < 0.95 * v.ticksDuePerSec;
    out.push(`ticks a second   ${f(v.ticksPerSec, 0)} run of ${v.ticksDuePerSec} due${behind ? `  BEHIND: ${f(v.ticksPerSec, 0)} of ${v.ticksDuePerSec} ticks a second run (the server cannot keep up)` : ''}`);
    out.push(line('loop gap ms', v.loopGap));
    out.push(line('loop update ms', v.update));
    out.push(`server memory    ${v.rssMB === null ? 'n/a' : `rss ${f(v.rssMB, 0)} MB, heap ${f(v.heapMB!, 0)} MB`}`);
  } else out.push('server           no /status readings (not on this machine or the home network?)');
  const c = s.clients;
  out.push(`wire down        ${f(c.downKBs.avg, 1)} KB/s per client (max ${f(c.downKBs.max, 1)}), deflate ${f(c.deflateRatio, 1)}x`);
  out.push(`wire up          ${f(c.upKBs.avg, 1)} KB/s per client (max ${f(c.upKBs.max, 1)}), deflate ${f(c.upDeflateRatio, 1)}x`);
  out.push(`${line('snapshot gap ms', c.snapGap, 0)}  (${f(c.snapsPerSec, 1)}/s, ${c.stalls} stalls > ${STALL_MS} ms)`);
  out.push(`                 per-client p99 typical ${f(c.snapGapClientP99.p50, 0)} worst ${f(c.snapGapClientP99.max, 0)}`);
  const sf = s.snapshotFeed;
  if (sf) {
    const due = sf.delta.n + sf.catchUp.n + sf.full.n + sf.skipped;
    out.push(`snapshots held   ${sf.skipped} skipped for backed-up sockets (${f(due ? (100 * sf.skipped) / due : 0, 1)}% of those due)`);
    out.push(`snapshots sent   deltas ${sf.delta.n} avg ${sf.delta.avgB} B, catch-up ${sf.catchUp.n} avg ${sf.catchUp.avgB} B, full ${sf.full.n} avg ${sf.full.avgB} B`);
  }
  out.push(line('round trip ms', c.rtt, 1));
  if (c.closed.length) out.push(`closed           ${c.closed.length}: ${[...new Set(c.closed)].join('; ')}`);
  if (s.bot) out.push(`load client CPU ${f(s.bot.cpuPct, 1)}% of one core, its loop gap p50 ${f(s.bot.loopGap.p50, 1)} p99 ${f(s.bot.loopGap.p99, 1)} worst ${f(s.bot.loopGap.max, 1)} ms`);
  out.push('', 'room   kind    clients humans robots  KB/s/client  tick ms avg  snapshot B avg   (tick avg: over the window when the match ran through it)');
  for (const r of s.rooms) out.push(`${r.id.padEnd(6)} ${r.kind.padEnd(7)} ${String(r.clients).padStart(7)} ${String(r.humans).padStart(6)} ${String(r.robots).padStart(6)}  ${f(r.downKBs, 1).padStart(11)}  ${f(r.tickMsAvg, 3).padStart(11)}  ${f(r.snapshotBytesAvg, 0).padStart(14)}`);
  return out.join('\n');
}
