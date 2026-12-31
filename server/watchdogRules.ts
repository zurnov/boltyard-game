// The watchdog's decisions (issue #52), pure: no clock, no network, no files. server/watchdog.ts
// runs every minute on the Windows host (a scheduled task: deploy/windows/install-watchdog.ps1),
// reads /healthz and /metrics over 127.0.0.1, feeds what it saw to decide() with the state it
// kept from the last run, and writes the events decide() returns to its log (and, only when the
// owner set ALERT_WEBHOOK_URL, to that Discord webhook).

import { TICK_BUDGET_MS } from './metrics';

/** What one HTTP request gave: an answer (any status), or why there was none. */
export type Probe = { status: number; body: string } | { error: string };

/** What one run saw. `publicHealth`: the game domain's /healthz through the tunnel, when WATCHDOG_PUBLIC_URL is set. */
export interface Observation {
  health: Probe;
  metrics: Probe | null;
  publicHealth: Probe | null;
}

/** What the watchdog watches: down (no /healthz), metrics (no /metrics), loop / tick / memory (slow), tunnel. */
export type Check = 'down' | 'metrics' | 'loop' | 'tick' | 'memory' | 'tunnel';

export interface WatchLimits {
  /** Failed /healthz checks in a row before "down" (one is a restart). */
  downAfter: number;
  /** Checks in a row over a limit before "slow" (or "metrics") is alerted. */
  slowAfter: number;
  /** While a problem lasts, it is said again this often. */
  repeatMs: number;
  /** Event-loop delay, 99th percentile over the server's last 10 s. */
  loopLagP99Ms: number;
  /** A running room's tick time, 99th percentile over its last 600 ticks. */
  roomTickP99Ms: number;
  /** JavaScript heap in use, share of its limit (--max-old-space-size). */
  heapShare: number;
}

export const DEFAULT_LIMITS: WatchLimits = {
  downAfter: 2,
  slowAfter: 3,
  repeatMs: 60 * 60_000,
  loopLagP99Ms: 100,
  roomTickP99Ms: Math.round(TICK_BUDGET_MS * 10) / 10,
  heapShare: 0.85,
};

/** The limits from watchdog.cmd's environment (WATCHDOG_*), the defaults for anything unset or unreadable. */
export function limitsFromEnv(env: Record<string, string | undefined>): WatchLimits {
  const num = (name: string, d: number, lo: number, hi: number): number => {
    const v = env[name];
    const n = Number(v);
    return v !== undefined && v.trim() !== '' && Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : d;
  };
  const d = DEFAULT_LIMITS;
  return {
    downAfter: Math.round(num('WATCHDOG_DOWN_AFTER', d.downAfter, 1, 60)),
    slowAfter: Math.round(num('WATCHDOG_SLOW_AFTER', d.slowAfter, 1, 60)),
    repeatMs: num('WATCHDOG_REPEAT_MINUTES', d.repeatMs / 60_000, 1, 24 * 60) * 60_000,
    loopLagP99Ms: num('WATCHDOG_LOOP_P99_MS', d.loopLagP99Ms, 1, 60_000),
    roomTickP99Ms: num('WATCHDOG_TICK_P99_MS', d.roomTickP99Ms, 0.1, 60_000),
    heapShare: num('WATCHDOG_HEAP_SHARE', d.heapShare, 0.05, 1),
  };
}

interface CheckState {
  /** Bad checks in a row. */
  bad: number;
  /** When the first of them was. */
  since: number | null;
  /** Alerted and not recovered yet. */
  active: boolean;
  alertedAt: number | null;
}

/** What the watchdog keeps between runs (a small JSON file next to its log). */
export interface WatchState {
  v: 1;
  checks: Partial<Record<Check, CheckState>>;
}

export const emptyState = (): WatchState => ({ v: 1, checks: {} });

const isTime = (v: unknown): boolean => v === null || (typeof v === 'number' && Number.isFinite(v));

/** The state file's text (null: no file) as a state; anything unreadable starts afresh. */
export function readState(text: string | null): WatchState {
  if (text === null) return emptyState();
  try {
    const s = JSON.parse(text) as { v?: unknown; checks?: Record<string, Partial<CheckState>> };
    if (s?.v !== 1 || !s.checks || typeof s.checks !== 'object') return emptyState();
    const checks: WatchState['checks'] = {};
    for (const [k, c] of Object.entries(s.checks)) {
      if (!(CHECKS as string[]).includes(k)) continue;
      if (!c || !Number.isInteger(c.bad) || !isTime(c.since) || typeof c.active !== 'boolean' || !isTime(c.alertedAt)) return emptyState();
      checks[k as Check] = { bad: c.bad!, since: c.since!, active: c.active, alertedAt: c.alertedAt! };
    }
    return { v: 1, checks };
  } catch {
    return emptyState();
  }
}

export interface WatchEvent {
  level: 'ALERT' | 'STILL' | 'RECOVERED';
  check: Check;
  message: string;
}

/** One check's verdict this run: fine, bad (and why), or unknown (null: e.g. no metrics while the server is down). */
type Finding = { bad: false } | { bad: true; detail: string } | null;

const answered = (p: Probe | null): p is { status: number; body: string } => !!p && 'status' in p;
const why = (p: Probe): string => ('error' in p ? p.error : `HTTP ${p.status}`);

function healthFinding(p: Probe): Finding {
  if (!answered(p) || p.status !== 200) return { bad: true, detail: why(p) };
  try {
    const h = JSON.parse(p.body) as { ok?: unknown };
    if (h && h.ok === true) return { bad: false };
  } catch {
    /* below */
  }
  return { bad: true, detail: 'not a health answer' };
}

const round1 = (n: number): number => Math.round(n * 10) / 10;
const minutes = (ms: number): number => Math.round(ms / 60_000);

/** Each check's verdict from what this run saw. */
function findings(obs: Observation, limits: WatchLimits): Record<Check, Finding> {
  const health = healthFinding(obs.health);
  const down: Finding = health && health.bad ? { bad: true, detail: `the game server does not answer on /healthz: ${health.detail}` } : { bad: false };
  const publicHealth = obs.publicHealth ? healthFinding(obs.publicHealth) : null;
  const tunnel: Finding = down.bad || !publicHealth ? null : publicHealth.bad ? { bad: true, detail: `the game domain does not answer through the tunnel: ${publicHealth.detail}` } : { bad: false };
  const none = { down, tunnel, metrics: null, loop: null, tick: null, memory: null };
  if (down.bad) return none;
  if (!obs.metrics) return none;
  if (!answered(obs.metrics) || obs.metrics.status !== 200) return { ...none, metrics: { bad: true, detail: `/metrics cannot be read: ${why(obs.metrics)}` } };
  const samples = parsePrometheus(obs.metrics.body);
  const one = (name: string): number | undefined => samples.find((s) => s.name === name)?.value;
  const lagS = one('nodejs_eventloop_lag_p99_seconds');
  if (lagS === undefined) return { ...none, metrics: { bad: true, detail: '/metrics cannot be read: no event-loop delay in it' } };
  const lagMs = lagS * 1000;
  const loop: Finding = lagMs > limits.loopLagP99Ms ? { bad: true, detail: `event-loop delay p99 ${round1(lagMs)} ms (limit ${limits.loopLagP99Ms} ms)` } : { bad: false };
  let worst: Sample | null = null;
  for (const s of samples) if (s.name === 'boltyard_room_tick_p99_seconds' && (!worst || s.value > worst.value)) worst = s;
  const tick: Finding =
    worst && worst.value * 1000 > limits.roomTickP99Ms
      ? { bad: true, detail: `room ${worst.labels.room ?? '?'} (${worst.labels.mode ?? '?'} on ${worst.labels.map ?? '?'}) tick p99 ${round1(worst.value * 1000)} ms (limit ${limits.roomTickP99Ms} ms)` }
      : { bad: false };
  const used = one('nodejs_heap_size_used_bytes');
  const cap = one('nodejs_heap_size_limit_bytes');
  const memory: Finding =
    used === undefined || !cap ? null : used / cap > limits.heapShare ? { bad: true, detail: `JavaScript heap ${Math.round(used / 2 ** 20)} of ${Math.round(cap / 2 ** 20)} MB in use (${Math.round((used / cap) * 100)}%, limit ${Math.round(limits.heapShare * 100)}%)` } : { bad: false };
  return { down, tunnel, metrics: { bad: false }, loop, tick, memory };
}

/** Per check: which limit says how many bad checks in a row make an alert, how a reminder says how long, and what its end says. */
const RULES: Record<Check, { after: 'downAfter' | 'slowAfter'; lasting: string; recovered: (min: number) => string }> = {
  down: { after: 'downAfter', lasting: 'down for', recovered: (m) => `the game server answers again (it was down for ${m} min)` },
  tunnel: { after: 'downAfter', lasting: 'down for', recovered: (m) => `the game domain answers again through the tunnel (it was down for ${m} min)` },
  metrics: { after: 'slowAfter', lasting: 'for', recovered: (m) => `/metrics answers again (after ${m} min)` },
  loop: { after: 'slowAfter', lasting: 'for', recovered: (m) => `the event-loop delay is back under the limit (after ${m} min)` },
  tick: { after: 'slowAfter', lasting: 'for', recovered: (m) => `room ticks are back under the limit (after ${m} min)` },
  memory: { after: 'slowAfter', lasting: 'for', recovered: (m) => `heap use is back under the limit (after ${m} min)` },
};
const CHECKS = Object.keys(RULES) as Check[];

/**
 * One run: each check's verdict, against the state kept from the last run. A problem is alerted
 * once it lasted `downAfter` (down, tunnel) or `slowAfter` (the others) checks in a row, said
 * again every `repeatMs` while it lasts, and its end is said once. A check that cannot be made
 * this run (no metrics while the server is down) keeps its state.
 */
export function decide(prev: WatchState, obs: Observation, now: number, limits: WatchLimits): { state: WatchState; events: WatchEvent[] } {
  const found = findings(obs, limits);
  const checks: WatchState['checks'] = {};
  const events: WatchEvent[] = [];
  for (const check of CHECKS) {
    const was: CheckState = prev.checks[check] ?? { bad: 0, since: null, active: false, alertedAt: null };
    const f = found[check];
    if (f === null) {
      if (prev.checks[check]) checks[check] = was;
      continue;
    }
    if (!f.bad) {
      if (was.active) events.push({ level: 'RECOVERED', check, message: RULES[check].recovered(minutes(now - (was.since ?? now))) });
      continue;
    }
    const rule = RULES[check];
    const s: CheckState = { bad: was.bad + 1, since: was.since ?? now, active: was.active, alertedAt: was.alertedAt };
    if (!s.active && s.bad >= limits[rule.after]) {
      s.active = true;
      s.alertedAt = now;
      events.push({ level: 'ALERT', check, message: `${f.detail} (${s.bad} checks in a row)` });
    } else if (s.active && now - (s.alertedAt ?? now) >= limits.repeatMs) {
      s.alertedAt = now;
      events.push({ level: 'STILL', check, message: `${f.detail} (${rule.lasting} ${minutes(now - s.since!)} min)` });
    }
    checks[check] = s;
  }
  return { state: { v: 1, checks }, events };
}

/** The event as a line of the watchdog's log. */
export const alertLine = (e: WatchEvent, at: Date): string => `${at.toISOString()} ${e.level} ${e.check}: ${e.message}`;

/** Discord takes at most 2000 characters of content. */
const DISCORD_MAX = 2000;

/**
 * The Discord webhook post for these events, or null: no events, or ALERT_WEBHOOK_URL unset,
 * unreadable or not https:// (the address is a secret; it never travels in clear). `host` names
 * the machine in each line. Mentions are switched off, so nothing in a message can ping anyone.
 */
export function webhookRequest(url: string | undefined, events: readonly WatchEvent[], host: string): { url: string; body: string } | null {
  if (!url || !events.length) return null;
  try {
    if (new URL(url).protocol !== 'https:') return null;
  } catch {
    return null;
  }
  let content = events.map((e) => `${host}: ${e.level} ${e.check}: ${e.message}`).join('\n');
  if (content.length > DISCORD_MAX) content = `${content.slice(0, DISCORD_MAX - 1)}…`;
  return { url, body: JSON.stringify({ username: 'BOLTYARD watchdog', content, allowed_mentions: { parse: [] } }) };
}

/**
 * Why a webhook post failed, for the log: an error code (ENOTFOUND), an HTTP status, or the kind
 * of error, never its message, which can hold the webhook address (a secret).
 */
export function webhookFailure(err: unknown): string {
  const o = (err ?? {}) as { status?: unknown; cause?: { code?: unknown }; code?: unknown; name?: unknown };
  if (typeof o.status === 'number') return `HTTP ${o.status}`;
  for (const code of [o.cause?.code, o.code]) if (typeof code === 'string' && /^[A-Z][A-Z0-9_]*$/.test(code)) return code;
  // Letters only: a code or a name cannot hold the address.
  return typeof o.name === 'string' && /^[A-Za-z]+$/.test(o.name) ? o.name : 'error';
}

/** One sample from the Prometheus text. */
export interface Sample {
  name: string;
  labels: Record<string, string>;
  value: number;
}

const unescape = (s: string): string => s.replace(/\\(["\\n])/g, (_, c: string) => (c === 'n' ? '\n' : c));

/** The samples in a Prometheus text exposition (what server/metrics.ts prometheusText writes); lines it cannot read are skipped. */
export function parsePrometheus(text: string): Sample[] {
  const out: Sample[] = [];
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const m = /^([a-zA-Z_:][a-zA-Z0-9_:]*)(\{((?:[^"}]|"(?:[^"\\]|\\.)*")*)\})?\s+(\S+)(\s+\S+)?$/.exec(line);
    if (!m) continue;
    const labels: Record<string, string> = {};
    for (const l of (m[3] ?? '').matchAll(/([a-zA-Z_][a-zA-Z0-9_]*)="((?:[^"\\]|\\.)*)"/g)) labels[l[1]!] = unescape(l[2]!);
    const v = m[4]!;
    const value = v === 'NaN' ? NaN : v === '+Inf' ? Infinity : v === '-Inf' ? -Infinity : Number(v);
    if (Number.isNaN(value) && v !== 'NaN') continue;
    out.push({ name: m[1]!, labels, value });
  }
  return out;
}
