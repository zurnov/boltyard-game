// Telemetry (what players' games report: frame times, ping, corrections, errors, what they run
// on): the checks on what a client sends. The server never trusts it — every field is picked by name, numbers are
// clamped, text is cut — so the log holds only what is listed here. Writing the log is
// TelemetryLog.ts; the client side is src/client/net/sessionStats.ts.

import { FEEDBACK_TEXT_MAX } from '../src/shared/net/reports';

/** One line of the telemetry log, before the writer adds the time. */
export type TelemetryRecord = Record<string, unknown> & { kind: string };

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
/** A finite number within [lo, hi], rounded to 3 decimals; anything else is left out. */
const num = (lo: number, hi: number) => (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? Math.round(Math.max(lo, Math.min(hi, v)) * 1000) / 1000 : undefined);
const numOrNull = (lo: number, hi: number) => (v: unknown): number | null | undefined => (v === null ? null : num(lo, hi)(v));
const text = (max: number) => (v: unknown): string | undefined => (typeof v === 'string' ? v.slice(0, max) : undefined);
const count = num(0, 1e6);
const ms = num(0, 600_000);

type Field = (v: unknown) => unknown;

/** A stats window (StatWindow in src/client/net/sessionStats.ts, plus the quality level it ran at). */
const WINDOW: Record<string, Field> = {
  secs: num(0, 3600),
  frames: count,
  frameMs: (v) => (isObj(v) ? pick(v, { p50: ms, p95: ms, p99: ms, max: ms }) : undefined),
  hitches: count,
  rttMs: numOrNull(0, 600_000),
  rttMaxMs: numOrNull(0, 600_000),
  snapshots: count,
  corrections: count,
  underruns: count,
  unackedMax: count,
  bigCorrections: (v) => (Array.isArray(v) ? v.slice(0, 20).filter((e) => Array.isArray(e) && e.length === 3 && e.every((x) => typeof x === 'number' && Number.isFinite(x))) : undefined),
  stallsMs: (v) => (Array.isArray(v) ? v.slice(0, 20).filter((x) => typeof x === 'number' && Number.isFinite(x)) : undefined),
  tier: text(12),
  renderScale: num(0, 4),
  /** Issue #70: hash of the graphics settings in use (the level with the player's overrides). */
  gfx: text(8),
};

function pick(d: Record<string, unknown>, fields: Record<string, Field>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, f] of Object.entries(fields)) {
    const v = f(d[k]);
    if (v !== undefined) out[k] = v;
  }
  return out;
}

/**
 * An error the game ran into: `what` = 'error' | 'rejection' | 'contextlost', the screen it was
 * on, how long before it was sent, and how many more times the same error came before it was
 * sent (issue #46). Over the game socket, or (no socket open) POST /api/report/error.
 */
const ERROR: Record<string, Field> = {
  what: text(20),
  message: text(500),
  stack: text(2000),
  state: text(20),
  build: text(40),
  agoSecs: num(0, 1e7),
  repeats: num(1, 1000),
};

/** What the player plays on, once per connection. */
const CLIENT: Record<string, Field> = {
  build: text(40),
  ua: text(300),
  gpu: text(200),
  /** CSS width, height and device pixel ratio. */
  screen: (v) => (Array.isArray(v) && v.length >= 3 && v.slice(0, 3).every((x) => typeof x === 'number' && Number.isFinite(x)) ? v.slice(0, 3) : undefined),
  cores: num(0, 1024),
};

const KINDS: Record<string, Record<string, Field>> = { stats: WINDOW, err: ERROR, client: CLIENT };

// ------------------------------------------------------------------ feedback (issue #46)

/** The feedback text: control characters out (a tab becomes a space, new lines stay), trimmed, cut. */
const feedbackText = (v: unknown): string | undefined => {
  if (typeof v !== 'string') return undefined;
  const t = v
    .replace(/\t/g, ' ')
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f‎‏‪-‮⁦-⁩]/g, '')
    .trim()
    .slice(0, FEEDBACK_TEXT_MAX);
  return t || undefined;
};

/** The performance numbers a player may attach to feedback (the perf overlay's, from the end of their last battle). */
const FEEDBACK_PERF: Record<string, Field> = {
  fps: num(0, 1000),
  frameAvgMs: ms,
  frameWorstMs: ms,
  gpuMs: numOrNull(0, 600_000),
  cpuMs: ms,
  tier: text(12),
  scale: num(0, 4),
  calls: count,
  triangles: num(0, 1e9),
  gpu: text(200),
  screen: CLIENT.screen!,
};

/** What a "Send feedback" box may send (POST /api/report/feedback). */
const FEEDBACK: Record<string, Field> = {
  text: feedbackText,
  /** 'pause' (the battle's Esc menu) or 'results'. */
  state: text(20),
  mode: text(24),
  map: text(24),
  online: (v) => (typeof v === 'boolean' ? v : undefined),
  build: text(40),
  perf: (v) => {
    if (!isObj(v)) return undefined;
    const p = pick(v, FEEDBACK_PERF);
    return Object.keys(p).length ? p : undefined;
  },
};

/** The fields of a feedback request that are kept; null without a text. */
export function cleanFeedback(d: unknown): Record<string, unknown> | null {
  if (!isObj(d)) return null;
  const clean = pick(d, FEEDBACK);
  return clean.text ? clean : null;
}

/** The field names feedback may hold, and those of its performance numbers. The privacy notice must describe each one (tests/legal.test.ts). */
export function feedbackFieldNames(): { feedback: string[]; perf: string[] } {
  return { feedback: Object.keys(FEEDBACK), perf: Object.keys(FEEDBACK_PERF) };
}

/** The field names a game may report, per kind. The privacy notice (server/legal.ts) must describe each one; tests/legal.test.ts checks it. */
export function telemetryFieldNames(): Record<string, string[]> {
  return Object.fromEntries(Object.entries(KINDS).map(([kind, fields]) => [kind, Object.keys(fields)]));
}

// ------------------------------------------------------------------ one pilot's records (issue #33)

/** What a deleted pilot's name becomes in the records that stay. */
export const DELETED_PILOT = 'Deleted pilot';

type Rec = Record<string, unknown>;

/**
 * The part of a logged record (time included) about one account, for that pilot's "download my
 * data", or null: a record of their own as it is; from a room's record (`pilots`) or a match
 * start (`humans` + `accounts`), the room's fields with only their own entry — other pilots'
 * names stay out; from a match end (`robots`, issue #83), the record with only their own robot.
 */
export function telemetryFor(rec: Rec, accountId: string): Rec | null {
  if (rec.account === accountId) return rec;
  if (Array.isArray(rec.pilots)) {
    const mine = (rec.pilots as unknown[]).find((p): p is Rec => isObj(p) && p.account === accountId);
    if (mine) {
      const { pilots: _p, ...rest } = rec;
      return { ...rest, ...mine };
    }
  }
  if (Array.isArray(rec.robots)) {
    // issue #83: a match end's robots — only the robot(s) the pilot flew, with only their own
    // account id (another pilot may have flown it too); bots and other pilots' robots stay out
    const mine = (rec.robots as unknown[]).filter((r): r is Rec => isObj(r) && Array.isArray(r.accounts) && r.accounts.includes(accountId));
    if (mine.length) return { ...rec, robots: mine.map((r) => ({ ...r, accounts: [accountId] })) };
  }
  if (Array.isArray(rec.accounts)) {
    const i = (rec.accounts as unknown[]).indexOf(accountId);
    if (i >= 0) {
      const { accounts: _a, humans, ...rest } = rec;
      const names = Array.isArray(humans) ? humans : [];
      return { ...rest, pilot: names[i] ?? '', account: accountId, humans: names.length };
    }
  }
  return null;
}

/**
 * A logged record with one account taken out (that pilot deleted their account): the account id
 * goes and the name becomes DELETED_PILOT wherever it is tied to that id. Null = nothing about
 * that account in it.
 */
export function withoutAccount(rec: Rec, accountId: string): Rec | null {
  let changed = false;
  const out: Rec = { ...rec };
  if (out.account === accountId) {
    delete out.account;
    out.pilot = DELETED_PILOT;
    changed = true;
  }
  if (Array.isArray(out.pilots)) {
    out.pilots = (out.pilots as unknown[]).map((p) => {
      if (!isObj(p) || p.account !== accountId) return p;
      changed = true;
      const { account: _a, ...rest } = p;
      return { ...rest, pilot: DELETED_PILOT };
    });
  }
  if (Array.isArray(out.robots)) {
    // issue #83: a match end's robots carry no names, so the account id simply goes
    out.robots = (out.robots as unknown[]).map((r) => {
      if (!isObj(r) || !Array.isArray(r.accounts) || !r.accounts.includes(accountId)) return r;
      changed = true;
      const { accounts, ...rest } = r;
      const others = (accounts as unknown[]).filter((a) => a !== accountId);
      return others.length ? { ...rest, accounts: others } : rest;
    });
  }
  if (Array.isArray(out.accounts) && (out.accounts as unknown[]).includes(accountId)) {
    const humans = Array.isArray(out.humans) ? [...(out.humans as unknown[])] : [];
    out.accounts = (out.accounts as unknown[]).map((a, i) => {
      if (a !== accountId) return a;
      if (i < humans.length) humans[i] = DELETED_PILOT;
      return null;
    });
    out.humans = humans;
    changed = true;
  }
  return changed ? out : null;
}

/** The fields of a client's `stat` message that go into the log; null for a kind the server does not know or a message with none of its fields. */
export function cleanStat(kind: unknown, d: unknown): Record<string, unknown> | null {
  const fields = typeof kind === 'string' && Object.hasOwn(KINDS, kind) ? KINDS[kind] : undefined;
  if (!fields || !isObj(d)) return null;
  const clean = pick(d, fields);
  return Object.keys(clean).length ? clean : null;
}
