// The production server's settings, read from the environment (server/serve.ts lists them),
// the rule for which pages may open the game socket, and (issue #52, localCaller) which callers
// may read /status and /metrics. Pure: no process, no network, so the tests read exactly what
// the server will do with a given run.cmd.

import { isLocalHostname, isLoopbackHostname, isPrivateAddress } from '../src/shared/net/hosts';
import { parsePlayNights, type PlayNightRule } from '../src/shared/net/playNights';

import { DEFAULT_MAX_ROOM_LOAD } from './capacity';
import { DEFAULT_MATCH_DAYS } from './matchHistory';
import { DEFAULT_FEEDBACK_DAYS } from './reports';
import { DEFAULT_LOG_DAYS, DEFAULT_LOG_MB } from './ServerLog';

export type Env = Record<string, string | undefined>;

/** Days a nightly snapshot of the account database is kept when BACKUP_DAYS is unset (issue #32). */
export const DEFAULT_BACKUP_DAYS = 14;

export interface ServeConfig {
  port: number;
  host: string;
  joinCode: string | undefined;
  maxRooms: number;
  maxClients: number;
  /**
   * MAX_ROOM_CPU / 100 (issue #54): a new room opens only while the live rooms and it, at the
   * measured cost of a room tick, take at most this share of the server thread; 0 = no CPU check.
   */
  maxRoomLoad: number;
  /** MAX_IDLE: garage party sockets (issue #120), counted apart from maxClients; 0 = parties off. */
  maxIdle: number;
  maxConnPerIp: number;
  allowedOrigins: string[];
  trustProxy: boolean;
  lobbySeconds: number;
  staticDir: string;
  dataDir: string;
  maxAccounts: number;
  /** BACKUP_DAYS: snapshots of the account database are kept this many days (issue #32); 0 = none taken. */
  backupDays: number;
  /** MATCH_DAYS: finished online matches are kept this many days in the match history (issue #39). */
  matchDays: number;
  /** ACCOUNTS_REQUIRED: only signed-in pilot accounts may play online, no guests (issue #31). */
  accountsRequired: boolean;
  /** CHAT=off: no chat at all; the chat line is hidden (issue #38). */
  chatOff: boolean;
  telemetryDays: number;
  telemetryMB: number;
  /** FEEDBACK_DAYS: feedback from the "Send feedback" box is kept this many days in DATA_DIR/feedback (issue #46); 0 = none kept. */
  feedbackDays: number;
  /** LOG_DIR: the server writes its own rotated log there (server/ServerLog.ts); unset = console. */
  logDir: string | undefined;
  logDays: number;
  logMB: number;
  /**
   * ROOM_WORKERS (issue #53): each match runs in a worker thread of its own, and new rooms open
   * while the rooms take at most MAX_ROOM_CPU % of this many cores. Default: the cores but one
   * (the main thread keeps the sockets); 0 = every room on the main thread.
   */
  roomWorkers: number;
  /** ROOM_WORKER_HEAP_MB (issue #53): each room worker's V8 old-space cap (MB; a worker past it ends its room alone, as a crash). */
  roomWorkerHeapMb: number;
  /** PLAY_NIGHTS (issue #82): the weekly play nights; null = unset or unreadable (then playNightsError says why). */
  playNights: PlayNightRule[] | null;
  playNightsError: string | null;
  /** LOBBY_WEBHOOK_URL (issue #82): where lobby alerts are posted (https only); unset = no alerts, no outside call. */
  lobbyWebhookUrl: string | undefined;
  /** LOBBY_WEBHOOK_URL was set but is not an https:// address (then it is off). */
  lobbyWebhookRefused: boolean;
}

/** Issue #82: PLAY_NIGHTS read, or why not. */
function readPlayNights(v: string | undefined): { rules: PlayNightRule[] | null; error: string | null } {
  const text = (v ?? '').trim();
  if (!text) return { rules: null, error: null };
  const r = parsePlayNights(text);
  return r.ok ? { rules: r.schedule, error: null } : { rules: null, error: r.error };
}

/** Issue #82: LOBBY_WEBHOOK_URL, https only (the address holds the webhook's secret token). */
function readWebhookUrl(v: string | undefined): { url: string | undefined; refused: boolean } {
  const text = (v ?? '').trim();
  if (!text) return { url: undefined, refused: false };
  try {
    if (new URL(text).protocol === 'https:') return { url: text, refused: false };
  } catch {
    /* not a URL */
  }
  return { url: undefined, refused: true };
}

/**
 * Issue #53: a room worker's heap cap by default (MB). A running 5v5 room keeps 22–38 MB live in its
 * worker (npm run check:room-workers); the cap stops a runaway room from taking the machine.
 */
export const DEFAULT_ROOM_WORKER_HEAP_MB = 256;

/** Most room worker cores ROOM_WORKERS may name. */
const MAX_ROOM_WORKERS = 64;

/**
 * Issue #53: the room workers the server can really have. Under `node --permission` a worker
 * thread needs --allow-worker; without it the matches run on the main thread, and the start-up
 * log says so (`note`), rather than every match failing to start.
 */
export function roomWorkersAllowed(wanted: number, permission: { has(scope: string): boolean } | undefined): { workers: number; note: string | null } {
  if (wanted <= 0 || !permission || permission.has('worker')) return { workers: Math.max(0, wanted), note: null };
  return { workers: 0, note: `ROOM_WORKERS=${wanted} but node runs with --permission and without --allow-worker: every match runs on the main thread (add --allow-worker to the node command line)` };
}

const num = (v: string | undefined, d: number, lo = 0, hi = 1e9): number => {
  const n = Number(v);
  return v !== undefined && v !== '' && Number.isFinite(n) ? Math.max(lo, Math.min(hi, Math.floor(n))) : d;
};

/** An origin in one spelling, as listed and as compared: no spaces, no trailing slash, lower case. */
const normaliseOrigin = (s: string): string => s.trim().replace(/\/$/, '').toLowerCase();

/** Settings from the environment; `dirs` are the defaults next to the bundled server file; `cores`: os.availableParallelism() (default 1). */
export function parseServeConfig(env: Env, dirs: { staticDir: string; dataDir: string; cores?: number }): ServeConfig {
  const heap = num(env.ROOM_WORKER_HEAP_MB, DEFAULT_ROOM_WORKER_HEAP_MB, 32, 4096);
  const nights = readPlayNights(env.PLAY_NIGHTS);
  const hook = readWebhookUrl(env.LOBBY_WEBHOOK_URL);
  return {
    playNights: nights.rules,
    playNightsError: nights.error,
    lobbyWebhookUrl: hook.url,
    lobbyWebhookRefused: hook.refused,
    roomWorkers: num(env.ROOM_WORKERS, Math.max(0, (dirs.cores ?? 1) - 1), 0, MAX_ROOM_WORKERS),
    roomWorkerHeapMb: heap,
    port: num(env.PORT, 8080, 1, 65535),
    host: env.HOST?.trim() || '0.0.0.0',
    joinCode: (env.JOIN_CODE ?? '').trim() || undefined,
    maxRooms: num(env.MAX_ROOMS, 8, 1, 100),
    maxClients: num(env.MAX_CLIENTS, 60, 1, 1000),
    maxRoomLoad: num(env.MAX_ROOM_CPU, DEFAULT_MAX_ROOM_LOAD * 100, 0, 100) / 100,
    maxIdle: num(env.MAX_IDLE, 60, 0, 1000),
    maxConnPerIp: num(env.MAX_CONN_PER_IP, 8, 1, 1000),
    allowedOrigins: (env.ALLOWED_ORIGINS ?? '')
      .split(',')
      .map(normaliseOrigin)
      .filter(Boolean),
    trustProxy: env.TRUST_PROXY === '1' || env.TRUST_PROXY === 'true',
    lobbySeconds: num(env.LOBBY_SECONDS, 20, 0, 300),
    staticDir: env.STATIC_DIR || dirs.staticDir,
    dataDir: env.DATA_DIR || dirs.dataDir,
    maxAccounts: num(env.MAX_ACCOUNTS, 50, 0, 100000),
    backupDays: num(env.BACKUP_DAYS, DEFAULT_BACKUP_DAYS, 0, 3650),
    matchDays: num(env.MATCH_DAYS, DEFAULT_MATCH_DAYS, 1, 3650),
    accountsRequired: /^(1|true)$/i.test((env.ACCOUNTS_REQUIRED ?? '').trim()),
    chatOff: /^(off|0|false)$/i.test((env.CHAT ?? '').trim()),
    telemetryDays: num(env.TELEMETRY_DAYS, 30, 0, 3650),
    telemetryMB: num(env.TELEMETRY_MB, 200, 1, 100000),
    feedbackDays: num(env.FEEDBACK_DAYS, DEFAULT_FEEDBACK_DAYS, 0, 3650),
    logDir: (env.LOG_DIR ?? '').trim() || undefined,
    logDays: num(env.LOG_DAYS, DEFAULT_LOG_DAYS, 1, 3650),
    logMB: num(env.LOG_MB, DEFAULT_LOG_MB, 1, 100000),
  };
}

/**
 * Lines for the start-up log when the settings leave a plain path open (issue #41: the game
 * is served over HTTPS and WSS only). Empty for the closed setup.
 */
export function serveConfigWarnings(config: ServeConfig): string[] {
  const warnings: string[] = [];
  for (const o of config.allowedOrigins) {
    let url: URL;
    try {
      url = new URL(o);
    } catch {
      continue;
    }
    if (url.protocol === 'http:' && !isLocalHostname(url.hostname)) {
      warnings.push(`ALLOWED_ORIGINS lists ${o}, a plain-HTTP page on the internet: join codes, pilot codes and session tokens would travel unencrypted. List only https:// origins.`);
    }
  }
  if (config.trustProxy && !isLoopbackHostname(config.host)) {
    warnings.push(`TRUST_PROXY=1 while listening on ${config.host}: anyone who reaches this port directly can fake their address. When the proxy runs on this machine, set HOST=127.0.0.1.`);
  }
  // Issue #82: both stay off rather than half-working; the webhook's address is never shown (it holds its token).
  if (config.playNightsError) warnings.push(`PLAY_NIGHTS is off: ${config.playNightsError}`);
  if (config.lobbyWebhookRefused) warnings.push('LOBBY_WEBHOOK_URL is off: it must be an https:// address');
  return warnings;
}

/** What a socket or API request says about where it came from. */
export interface RequestOrigin {
  origin?: string;
  host?: string;
  forwardedHost?: string;
}

/** May a page from this Origin open the game socket (or call the accounts API)? */
export function originAllowed(req: RequestOrigin, config: Pick<ServeConfig, 'allowedOrigins' | 'trustProxy'>): boolean {
  if (!req.origin) return true; // not a browser (curl, tests): the other limits still apply
  if (config.allowedOrigins.includes('*')) return true;
  const o = normaliseOrigin(req.origin);
  if (config.allowedOrigins.length) return config.allowedOrigins.includes(o);
  // Default: same host as the request (behind a proxy that rewrites Host, X-Forwarded-Host).
  let host = req.host ?? '';
  if (config.trustProxy && req.forwardedHost) host = req.forwardedHost.split(',')[0]!.trim();
  try {
    return new URL(o).host === host.toLowerCase();
  } catch {
    return false;
  }
}

/** Headers a proxy adds when it forwards a request: any of them means the socket's address is the proxy's. */
const PROXY_HEADERS = ['x-forwarded-for', 'forwarded', 'x-real-ip', 'cf-connecting-ip', 'true-client-ip', 'cf-ray'];

/** A request as localCaller needs it: the socket's address and the headers (lower-case names, as Node gives them). */
export interface CallerInfo {
  remoteAddress: string | undefined;
  headers: Record<string, string | string[] | undefined>;
}

const header = (h: CallerInfo['headers'], name: string): string | undefined => {
  const v = h[name];
  return Array.isArray(v) ? v.join(',') : v;
};
const bareIp = (ip: string): string => ip.trim().replace(/^::ffff:/i, '');

/**
 * Issue #52: is this caller on this machine or the home network, so it may read /status and
 * /metrics? Behind the Cloudflare Tunnel every request reaches the server from 127.0.0.1, so the
 * socket's address is not enough. The socket must be private AND, when a proxy forwarded the
 * request, TRUST_PROXY must be on and the visitor the proxy named (the last X-Forwarded-For entry,
 * and CF-Connecting-IP when present) must be private too. A forwarded request with TRUST_PROXY off
 * is refused: that proxy may be the tunnel.
 */
export function localCaller(req: CallerInfo, config: Pick<ServeConfig, 'trustProxy'>): boolean {
  if (!req.remoteAddress || !isPrivateAddress(bareIp(req.remoteAddress))) return false;
  if (!PROXY_HEADERS.some((h) => header(req.headers, h) !== undefined)) return true;
  if (!config.trustProxy) return false;
  const named = (header(req.headers, 'x-forwarded-for') ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const visitor = named[named.length - 1];
  if (!visitor || !isPrivateAddress(bareIp(visitor))) return false;
  const cf = header(req.headers, 'cf-connecting-ip');
  return cf === undefined || isPrivateAddress(bareIp(cf));
}
