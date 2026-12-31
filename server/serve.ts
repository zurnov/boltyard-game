// BOLTYARD production entry (Stage 8): ONE process, ONE port — the built client (dist/) and
// the game WebSocket (/ws) on the same HTTP server, ready for a small internet host behind
// a TLS-terminating proxy. `npm run start` (after `npm run build:deploy`), or the container.
// The development servers are unchanged: `npm run server` / `server:lan` (ws only, :8787).
//
//   GET /            the game (dist/index.html; hashed assets cached for a year, br/gzip)
//   GET /config.json {boltyard:1, ws:"/ws", joinCode, accounts, errors, feedback: bool, build, sim} — the client asks its own
//                    origin and then defaults to this server (wss:// on an https page); build and
//                    sim (issue #45) let an open page see that a newer version is served
//   GET /healthz     200 {ok:true, uptimeS, draining, rooms, clients} while the server runs
//                    (503 while stopping); rooms = lobbies + matches not closed yet
//   GET /status     rooms, players, tick cost (`tickMs`, `process`: issue #51, read by `npm run load:test`), and `live` (the figures /metrics shows, times in
//                    ms) — only for callers on this machine or the home network; 404 for
//                    everyone else, so player names are not readable from the internet
//   GET /metrics    issue #52: live metrics in the Prometheus text format (server/metrics.ts):
//                    event-loop delay, each running room's tick times over its last 10 s,
//                    sockets and rooms by state, wire bytes, the pilots' pings, memory, uptime,
//                    draining, build. Same callers as /status. "This machine or the home
//                    network" is serveConfig.ts localCaller: through the tunnel every request
//                    comes from 127.0.0.1, so a request a proxy forwarded counts only with
//                    TRUST_PROXY=1 and a private visitor address named by the proxy.
//                    deploy/windows/watchdog.cmd.example reads both (server/watchdog.ts)
//   GET /privacy, /terms  the privacy notice and terms of play (server/legal.ts): operator
//                    from OPERATOR_NAME / OPERATOR_CONTACT, retention from the settings below;
//                    DATA_DIR/privacy.md or terms.md replace the text
//   WS  /ws          the game protocol (src/shared/net/protocol.ts)
//   /api/account/create|login|logout, /api/profile, /api/profile/ops   pilot accounts (Stage 9,
//                    server/accounts.ts; progress changes only through ops, issue #37):
//                    JSON, Bearer token, same-origin only; 404 when accounts are off
//   /api/account/rename|regenerate-code|logout-all|delete, GET /api/account/export
//                    the pilot's own account settings (issue #33)
//   GET /api/presence issue #82: {presence: {online, lobby, battle, lobbies}, playNight?: {start, end}}
//                    — how many pilots are on (numbers only, "Appear offline" pilots left out) and,
//                    with PLAY_NIGHTS, the play night on now or next (UTC ms); public. The server
//                    counts once a second; the answer itself is no-store.
//                    /config.json carries the same two fields
//   GET /api/matches the signed-in pilot's recent online matches (issue #39)
//   GET /api/friends, POST /api/friends/request|answer|remove|block|unblock|settings
//                    the signed-in pilot's friends, requests and server-side blocks (issue #123)
//   GET /api/pilot/<name>, POST /api/pilot/settings  a pilot account's profile page as the caller
//                    may see it, public and rate-limited; the pilot's own page switches (issue #35)
//   POST /api/report/error|feedback  errors a page ran into with no game socket open, and the
//                    "Send feedback" box (issue #46, server/reports.ts): JSON, same-origin only,
//                    limited per address; 404 when telemetry / feedback is off
//
// Drain before a deploy (issue #50, server/drainFlag.ts): while DATA_DIR/drain was touched
// after this server started and within the last 5 minutes, no new rooms open, lobbies are
// closed, running matches play to their end, then everyone left is let go and new sockets are
// refused (/healthz: draining true, rooms 0, clients 0). Deleting the file calls it off.
// deploy/windows/drain-update.ps1 does this around the update.
//
// Admin (runs and exits, the server is not started; server/moderationAdmin.ts):
//   node dist-server/serve.mjs accounts list | reset-code <name> | delete <name>
//                                       | rename <name> <new> | suspend <name> <days>
//   node dist-server/serve.mjs moderation reports [days] | bans | ban <name> [days] | unban <name>
//
// Moderation (issue #38, server/moderation.ts): DATA_DIR/moderation holds words.json (the
// operator's block / allow / reserved words for the name and chat filter), bans.json and
// reports.jsonl (30 days); re-read every 10 s, so bans and word changes need no restart.
//
// Environment (all optional):
//   PORT (8080) HOST (0.0.0.0)          where to listen; 127.0.0.1 behind a tunnel or proxy on
//                                       this machine (the production setup, HTTPS/WSS only)
//   JOIN_CODE                           friends only: joins must present this code
//   MAX_ROOMS (8) MAX_CLIENTS (60)      capacity (a room is 10 players; bots fill seats)
//   MAX_ROOM_CPU (50)                   issue #54: a new room opens only while the live rooms and
//                                       it, at the measured cost of a room tick, take at most this
//                                       % of the server thread (and not while the loop drops
//                                       ticks); 0 = MAX_ROOMS alone. Refused: "server-full"
//   ROOM_WORKERS (cores - 1)            issue #53: each match runs in a worker thread of its own;
//                                       MAX_ROOM_CPU is then a share of each of this many cores, and
//                                       a main thread whose event loop runs late (p99 > 50 ms) takes
//                                       no new room. 0 = every room on the main thread. Under
//                                       node --permission it needs --allow-worker (without it: 0)
//   ROOM_WORKER_HEAP_MB (256)           each room worker's V8 heap cap: past it, that room ends alone
//   MAX_IDLE (60)                       garage party sockets (issue #120), counted apart from
//                                       MAX_CLIENTS; 0 = parties off. Parties live in memory only.
//                                       Signed-in pilots with friends keep one open for presence (#124)
//   MAX_CONN_PER_IP (8)                 open game sockets per address
//   ALLOWED_ORIGINS                     comma list of page origins allowed to open /ws
//                                       (default: same host as the request; "*" = any);
//                                       in production only the https:// game domain
//   TRUST_PROXY (0)                     1 = take the client address from X-Forwarded-For
//                                       (only behind a proxy that sets it!)
//   LOBBY_SECONDS (20)                  lobby countdown before bots fill the seats
//   PLAY_NIGHTS                         issue #82: weekly play nights, e.g. "Fri 20:00-23:00 Europe/Sofia;
//                                       Sun 18:00-21:00 Europe/Sofia" (24-hour local times, IANA zone).
//                                       The garage shows the next one in the player's own time; during
//                                       one, quick play waits 60 s while fewer than 4 humans are queued.
//                                       Unset (or unreadable: a WARNING line) = no play nights
//   LOBBY_WEBHOOK_URL                   issue #82: an https Discord-compatible webhook: "a quick-play room
//                                       is waiting (2/10)" at most once per 15 min, and a reminder 30 min
//                                       before each play night, with the quick-play link (the https origin
//                                       in ALLOWED_ORIGINS). Never a join code, room code or name. Unset =
//                                       no posts, no outside call; the address is never logged
//   STATIC_DIR (../dist next to this file)
//   DATA_DIR (../data next to this file) pilot accounts in DATA_DIR/boltyard.db (SQLite; old <id>.json
//                                       files are imported once and left as they are); if it cannot be
//                                       created / written, accounts are off and the game runs as before
//   MAX_ACCOUNTS (50)                   accounts this server keeps
//   ACCOUNTS_REQUIRED (0)               1 = online play only for signed-in pilot accounts: a
//                                       socket without a valid session token is refused (default:
//                                       guests play too, never under a registered name; issue #31)
//   CHAT (on)                           off = no chat at all: the server drops it and the chat line
//                                       is hidden (issue #38)
//   TELEMETRY_DAYS (30) TELEMETRY_MB (200)  the telemetry log in DATA_DIR/telemetry (what players'
//                                       games and the rooms report: frame times, ping, corrections,
//                                       tick times, errors — server/TelemetryLog.ts): days kept and
//                                       size cap; TELEMETRY_DAYS=0 turns it off (and the error reports
//                                       of pages with no game socket open, issue #46)
//   FEEDBACK_DAYS (90)                  the "Send feedback" box (issue #46) in DATA_DIR/feedback, at
//                                       most 20 MB; 0 = no feedback kept (the box is refused)
//   LOG_DIR LOG_DAYS (14) LOG_MB (50)   write the log to LOG_DIR/server.log instead of the console,
//                                       rotated daily (server/ServerLog.ts): days kept and size cap
//   OPERATOR_NAME OPERATOR_CONTACT      who runs this server and how to reach them (/privacy, /terms)
//   BACKUP_DAYS (14)                    a snapshot of the account database each UTC day in
//                                       DATA_DIR/backups, kept this many days (0 = none); shown on
//                                       /privacy, so make your own backups of DATA_DIR keep no longer
//   MATCH_DAYS (180)                    finished online matches are kept this many days in the match
//                                       history (issue #39; in the account database; shown on /privacy)
// Telemetry stays on this machine; no analytics service, no third-party calls (the one outside
// call is LOBBY_WEBHOOK_URL's post, and only when the operator sets it).
// Settings and the origin rule: server/serveConfig.ts. Settings that leave a plain-HTTP path
// open (an http:// origin on the internet, TRUST_PROXY on an open port) are warned about in the log.

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { Socket } from 'node:net';
import { join } from 'node:path';
import { availableParallelism } from 'node:os';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import type { Duplex } from 'node:stream';
import { getHeapStatistics } from 'node:v8';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, type WebSocket } from 'ws';
import { BUILD_ID, SIM_HASH } from '../src/shared/build';
import { MAX_CLIENT_MESSAGE_BYTES } from '../src/shared/net/protocol';
import { initPhysics } from '../src/sim/physics';
import { Accounts, MAX_BODY_BYTES, type PilotRef } from './accounts';
import { Moderation, MODERATION_SUBDIR } from './moderation';
import { runAdminCli } from './moderationAdmin';
import { installCrashGuard } from './crashGuard';
import { DRAIN_FLAG_FILE, DRAIN_FLAG_POLL_MS, drainFlagTime, drainRequested } from './drainFlag';
import { GameServer } from './GameServer';
import { localCaller, originAllowed, parseServeConfig, roomWorkersAllowed, serveConfigWarnings } from './serveConfig';
import { workerRoomHosts } from './roomHost';
import { LoopLag, prometheusText, WireCounters, type ServerMetrics, type WireSocket } from './metrics';
import { compressMessage, DEFLATE_CONCURRENCY, socketAlive } from './socketHealth';
import { LoopMeter } from './LoopMeter';
import { exportNotes, LegalPages, legalSettingsFromEnv } from './legal';
import { ServerLog } from './ServerLog';
import { FEEDBACK_MB, FEEDBACK_SUBDIR, ReportDesk } from './reports';
import { serveStatic } from './static';
import { REPORT_BODY_MAX } from '../src/shared/net/reports';
import { TelemetryLog } from './TelemetryLog';
import { lobbyAlertsFrom } from './lobbyAlerts';
import type { PresenceCounts } from '../src/shared/net/presenceCounts';
import type { PlayNightSession } from '../src/shared/net/playNights';

export const config = parseServeConfig(process.env, {
  staticDir: fileURLToPath(new URL('../dist/', import.meta.url)),
  dataDir: fileURLToPath(new URL('../data/', import.meta.url)),
  cores: availableParallelism(),
});
/** The raw environment, for settings parsed elsewhere (the legal pages). */
const env = process.env;

/**
 * WebSocket keep-alive: a ping this often; by the next one, no pong, no bytes read and reading
 * not paused by ws = dead socket (issue #136, socketHealth.ts). Under the usual 60 s proxy idle timeouts.
 */
const PING_INTERVAL_MS = 25_000;
/** Issue #52: the event-loop delay is reported over windows this long (as the rooms' 600-tick windows). */
const METRICS_WINDOW_MS = 10_000;
/** Issue #52: how often monitorEventLoopDelay samples the loop, ms (Node's default). */
const LOOP_LAG_RESOLUTION_MS = 10;
/** Where log lines go: the console, or (LOG_DIR) the rotated server.log. */
let logSink: (line: string) => void = (line) => console.log(line);
const log = (s: string): void => logSink(`${new Date().toISOString()} ${s}`);

// ------------------------------------------------------------------ security headers

/** CSP for the game page: own scripts (+ the one inline boot script by hash), WebAssembly (physics), sockets. */
function contentSecurityPolicy(): string {
  const hashes: string[] = [];
  try {
    const html = readFileSync(`${config.staticDir}/index.html`, 'utf8');
    for (const m of html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)) {
      hashes.push(`'sha256-${createHash('sha256').update(m[1]!, 'utf8').digest('base64')}'`);
    }
  } catch {
    /* no client build: only the API endpoints work */
  }
  return [
    "default-src 'self'",
    `script-src 'self' 'wasm-unsafe-eval' ${hashes.join(' ')}`.trim(),
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    // ws:/wss: so ?server= can still point at another (friend's) server.
    "connect-src 'self' ws: wss:",
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
  ].join('; ');
}

const SECURITY_HEADERS: Record<string, string> = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'x-frame-options': 'DENY',
  'cross-origin-opener-policy': 'same-origin',
  'content-security-policy': contentSecurityPolicy(),
};

// ------------------------------------------------------------------ helpers

/** The client's address: the socket's, or (TRUST_PROXY=1) the one the proxy appended last to X-Forwarded-For. */
function clientIp(req: IncomingMessage): string {
  if (config.trustProxy) {
    const xff = req.headers['x-forwarded-for'];
    const list = (Array.isArray(xff) ? xff.join(',') : (xff ?? '')).split(',').map((s) => s.trim()).filter(Boolean);
    if (list.length) return list[list.length - 1]!;
  }
  return (req.socket.remoteAddress ?? 'unknown').replace(/^::ffff:/, '');
}

/** Issue #52: a caller on this machine or the home network, who may read /status and /metrics (the rule is serveConfig.ts localCaller). */
function fromLocalCaller(req: IncomingMessage): boolean {
  return localCaller({ remoteAddress: req.socket.remoteAddress, headers: req.headers }, config);
}

/** May a page from this Origin open the game socket? (The rule is in server/serveConfig.ts.) */
function requestOriginAllowed(req: IncomingMessage): boolean {
  const fwd = req.headers['x-forwarded-host'];
  return originAllowed({ origin: req.headers.origin, host: req.headers.host, forwardedHost: Array.isArray(fwd) ? fwd[0] : fwd }, config);
}

function rejectUpgrade(socket: Duplex, status: number, text: string): void {
  socket.end(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Type: text/plain\r\nContent-Length: ${text.length}\r\n\r\n${text}`);
}

// ------------------------------------------------------------------ accounts API

type BodyResult = { ok: true; body: unknown } | { ok: false; status: number; error: string; message: string };

/** Read a JSON request body, refusing more than `max` bytes while it streams in. */
function readJsonBody(req: IncomingMessage, max = MAX_BODY_BYTES): Promise<BodyResult> {
  return new Promise((resolve) => {
    if (req.method === 'GET' || req.method === 'HEAD') return resolve({ ok: true, body: undefined });
    const type = String(req.headers['content-type'] ?? '');
    if (!/^application\/json\b/i.test(type)) {
      req.resume();
      return resolve({ ok: false, status: 415, error: 'bad-request', message: 'Send JSON' });
    }
    if (Number(req.headers['content-length'] ?? 0) > max) {
      req.resume();
      return resolve({ ok: false, status: 413, error: 'too-large', message: 'Request too large' });
    }
    const chunks: Buffer[] = [];
    let size = 0;
    let done = false;
    req.on('data', (c: Buffer) => {
      if (done) return;
      size += c.length;
      if (size > max) {
        done = true;
        chunks.length = 0;
        resolve({ ok: false, status: 413, error: 'too-large', message: 'Request too large' });
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      if (done) return;
      done = true;
      try {
        resolve({ ok: true, body: JSON.parse(Buffer.concat(chunks).toString('utf8')) });
      } catch {
        resolve({ ok: false, status: 400, error: 'bad-request', message: 'Bad JSON' });
      }
    });
    req.on('error', () => {
      if (!done) resolve({ ok: false, status: 400, error: 'bad-request', message: 'Request failed' });
      done = true;
    });
  });
}

/** A JSON API behind serveApi: the accounts, or the report desk (issue #46). */
type ApiHandler = (r: { method: string; path: string; ip: string; auth: string | undefined; body: unknown }) => Promise<{ status: number; body: unknown }> | { status: number; body: unknown };

/**
 * One JSON API request: the origin check, the body (at most `maxBody` bytes, default MAX_BODY_BYTES), then the handler.
 * `handler` null = the accounts are off on this server (404).
 */
async function serveApi(handler: ApiHandler | null, req: IncomingMessage, res: ServerResponse, path: string, maxBody = MAX_BODY_BYTES): Promise<void> {
  const send = (status: number, body: unknown, close = false): void => {
    const s = JSON.stringify(body);
    res.writeHead(status, {
      ...SECURITY_HEADERS,
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'content-length': String(Buffer.byteLength(s)),
      ...(close ? { connection: 'close' } : {}),
    });
    res.end(s);
    // A body cut off mid-stream: drop the connection once the answer is out.
    if (close) res.on('finish', () => req.destroy());
  };
  if (!handler) {
    req.resume();
    return send(404, { error: 'not-found', message: 'This server has no accounts' });
  }
  if (!requestOriginAllowed(req)) {
    req.resume();
    log(`[http] refused API call from origin ${req.headers.origin}`);
    return send(403, { error: 'forbidden', message: 'Forbidden origin' });
  }
  const body = await readJsonBody(req, maxBody);
  if (!body.ok) return send(body.status, { error: body.error, message: body.message }, body.status === 413);
  const auth = req.headers.authorization;
  const r = await handler({ method: req.method ?? 'GET', path, ip: clientIp(req), auth: typeof auth === 'string' ? auth : undefined, body: body.body });
  send(r.status, r.body);
}

/** Telemetry records in one pilot's export (issue #33): at most this many, and the file says when there were more. */
const TELEMETRY_EXPORT_MAX = 5000;

async function telemetryExport(log: TelemetryLog, accountId: string): Promise<{ records: Record<string, unknown>[]; complete: boolean; note?: string }> {
  const records = await log.recordsFor(accountId, TELEMETRY_EXPORT_MAX + 1);
  if (records.length <= TELEMETRY_EXPORT_MAX) return { records, complete: true };
  return { records: records.slice(0, TELEMETRY_EXPORT_MAX), complete: false, note: `Only the oldest ${TELEMETRY_EXPORT_MAX} records are in this file; ask the operator for the rest.` };
}

// ------------------------------------------------------------------ server

async function startServer(): Promise<void> {
  // Errors outside rooms are logged and the server keeps serving; fatal ones still exit (crashGuard.ts).
  const guard = installCrashGuard({ log });
  // LOG_DIR: the server writes its own log there, rotated daily and kept LOG_DAYS / LOG_MB.
  const serverLog = config.logDir ? ServerLog.open({ dir: config.logDir, keepDays: config.logDays, maxBytes: config.logMB * 1024 * 1024 }) : null;
  if (serverLog) {
    console.log(`${new Date().toISOString()} [boltyard] logging to ${join(config.logDir!, 'server.log')} (${config.logDays} days, ${config.logMB} MB)`);
    logSink = (line) => serverLog.write(line);
  }
  await initPhysics();
  const telemetry = config.telemetryDays > 0 ? TelemetryLog.open({ dir: join(config.dataDir, 'telemetry'), keepDays: config.telemetryDays, maxBytes: config.telemetryMB * 1024 * 1024, log }) : null;
  // Issue #46: the "Send feedback" box, kept FEEDBACK_DAYS in DATA_DIR/feedback (the telemetry log's writer).
  const feedback = config.feedbackDays > 0 ? TelemetryLog.open({ dir: join(config.dataDir, FEEDBACK_SUBDIR), keepDays: config.feedbackDays, maxBytes: FEEDBACK_MB * 1024 * 1024, log, label: 'feedback' }) : null;
  // Accounts first: the game socket binds to them (issue #31). Their join-code check is the game
  // server's (one wrong-code limit for both); it is only called on requests, once `game` exists.
  // Moderation (issue #38): word lists, bans and reports in DATA_DIR/moderation; off (built-in
  // filter only) when that folder cannot be written.
  const moderation = await Moderation.open({ dir: join(config.dataDir, MODERATION_SUBDIR), log });
  const accounts = await Accounts.open({
    dir: config.dataDir,
    maxAccounts: config.maxAccounts,
    backupDays: config.backupDays,
    matchDays: config.matchDays,
    log,
    checkJoinCode: (ip, code) => game.checkJoinCodeFor(ip, code, performance.now()),
    // Issue #39: a battle reported for a match still running waits for the server's pay (only called on requests, once `game` exists).
    liveMatch: (match, accountId) => game.liveMatch(match, accountId),
    // Issue #124: friend and privacy changes reach presence at once (only called on requests, once `game` exists).
    socialChanged: (ids) => game.socialChanged(ids),
    // Same as the join code: only called on requests, once `game` exists.
    moderation: {
      nameProblem: (name) => game.accountModeration().nameProblem(name),
      createProblem: (ip) => game.accountModeration().createProblem(ip),
      signInProblem: (p) => game.accountModeration().signInProblem(p),
    },
    // Issue #33: what other stores keep about a pilot, for "download my data" and deletion.
    personalData: [
      { key: 'about', export: () => exportNotes() },
      ...(telemetry ? [{ key: 'telemetry', export: (p: PilotRef) => telemetryExport(telemetry, p.id), forgetNow: (p: PilotRef) => telemetry.forget(p.id) }] : []),
      ...(feedback ? [{ key: 'feedback', export: (p: PilotRef) => telemetryExport(feedback, p.id), forgetNow: (p: PilotRef) => feedback.forget(p.id) }] : []),
      ...(moderation ? [{ key: 'moderation', export: (p: PilotRef) => moderation.aboutPilot(p), forgetForGood: (p: PilotRef) => moderation.forgetAccount(p.id) }] : []),
    ],
  });
  if (config.accountsRequired) log(accounts ? '[accounts] ACCOUNTS_REQUIRED: online play only for signed-in pilots' : '[accounts] ACCOUNTS_REQUIRED but accounts are off: every socket is refused until DATA_DIR is writable');
  // Issue #52: live metrics for /metrics and /status (server/metrics.ts). The event loop's delay
  // is measured in 10-s windows; the game sockets' bytes are their TCP connections' own.
  const lagHistogram = monitorEventLoopDelay({ resolution: LOOP_LAG_RESOLUTION_MS });
  lagHistogram.enable();
  const loopLag = new LoopLag(lagHistogram, LOOP_LAG_RESOLUTION_MS);
  setInterval(() => loopLag.roll(), METRICS_WINDOW_MS).unref();
  const wire = new WireCounters();
  // Issue #53: each match in a worker thread of its own (not under --permission without --allow-worker).
  const rooms = roomWorkersAllowed(config.roomWorkers, process.permission);
  if (rooms.note) log(`[boltyard] WARNING: ${rooms.note}`);
  const game = new GameServer({
    lobbySeconds: config.lobbySeconds,
    joinCode: config.joinCode,
    maxRooms: config.maxRooms,
    maxRoomLoad: config.maxRoomLoad,
    ...(rooms.workers ? { roomHost: workerRoomHosts({ heapMb: config.roomWorkerHeapMb }), roomCores: rooms.workers } : {}),
    maxClients: config.maxClients,
    maxIdle: config.maxIdle,
    log,
    telemetry: telemetry ? (r) => telemetry.write(r) : undefined,
    loopLag: () => loopLag.get(),
    accounts: accounts ?? undefined,
    accountsRequired: config.accountsRequired,
    moderation: moderation ?? undefined,
    chatOff: config.chatOff,
    simHash: SIM_HASH,
    // Issue #82: play nights (PLAY_NIGHTS) and lobby alerts (LOBBY_WEBHOOK_URL); both off when unset.
    playNights: config.playNights,
    lobbyAlerts: lobbyAlertsFrom(config, { fetch: globalThis.fetch, log }),
  });
  if (config.chatOff) log('[moderation] CHAT=off: chat is switched off for everyone');
  let stopping = false;
  const startedAt = Date.now();
  const perIp = new Map<string, number>();
  // Issue #51: the loop's gaps and cost, and the process's CPU and memory, for /status.
  const meter = new LoopMeter();
  // /privacy and /terms (issue #43): the operator from OPERATOR_NAME / OPERATOR_CONTACT, the
  // retention table from the settings above, DATA_DIR/privacy.md or terms.md replace the text.
  const legalSettings = legalSettingsFromEnv(env, {
      accounts: !!accounts,
      telemetryDays: telemetry ? config.telemetryDays : 0,
      telemetryMB: config.telemetryMB,
      logDays: serverLog ? config.logDays : null,
      logMB: serverLog ? config.logMB : null,
      moderation: !!moderation,
      chatOff: config.chatOff,
      matchDays: config.matchDays,
      feedbackDays: feedback ? config.feedbackDays : 0,
      lobbyAlerts: !!config.lobbyWebhookUrl,
  });
  // Issue #46: errors from pages with no game socket open, and the "Send feedback" box.
  const reports = new ReportDesk({
    errors: telemetry ? (r) => telemetry.write(r) : null,
    feedback: feedback ? (r) => feedback.write(r) : null,
    whoIs: (auth) => {
      const token = /^Bearer (\S+)$/.exec(auth ?? '')?.[1];
      const pilot = token ? accounts?.authToken(token) : null;
      return pilot ? { id: pilot.id, name: pilot.name } : null;
    },
    log,
  });
  // Issue #32: with accounts on, the server keeps its own snapshots BACKUP_DAYS (default 14) days.
  if (accounts && legalSettings.backupDays === null) legalSettings.backupDays = config.backupDays;
  const legal = new LegalPages({ dataDir: config.dataDir, settings: legalSettings });

  /** Issue #82: what /api/presence and /config.json say: the counts (numbers only) and, with PLAY_NIGHTS, the play night on now or next. */
  const presenceAnswer = (): { presence: PresenceCounts; playNight?: PlayNightSession } => {
    const night = game.playNight();
    return { presence: game.presenceCounts(), ...(night ? { playNight: night } : {}) };
  };

  /** Issue #52: everything /metrics and /status's `live` show, read now. */
  const metrics = (): ServerMetrics => {
    const mem = process.memoryUsage();
    return {
      build: BUILD_ID,
      sim: SIM_HASH,
      startedAtMs: startedAt,
      uptimeS: Math.round((Date.now() - startedAt) / 1000),
      draining: game.draining,
      memory: { rss: mem.rss, heapUsed: mem.heapUsed, heapTotal: mem.heapTotal, heapLimit: getHeapStatistics().heap_size_limit, external: mem.external },
      loopLagMs: loopLag.get(),
      capacity: { clients: config.maxClients, rooms: config.maxRooms, maxRoomLoad: config.maxRoomLoad },
      game: game.liveMetrics(),
      wire: wire.totals(),
    };
  };

  const http = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    // Accounts (Stage 9) and the reports (issue #46): the only paths that take POST / PUT.
    // Issue #82: /api/presence is a plain public GET, answered below with the other GETs.
    if (url.pathname.startsWith('/api/') && url.pathname !== '/api/presence') {
      const isReport = url.pathname.startsWith('/api/report/');
      const handled = isReport
        ? serveApi((r) => reports.handle(r), req, res, url.pathname, REPORT_BODY_MAX)
        : serveApi(accounts ? (r) => accounts.handle(r) : null, req, res, url.pathname);
      handled.catch((e: unknown) => {
        log(`[${isReport ? 'report' : 'accounts'}] request failed: ${(e as Error).message}`);
        if (!res.headersSent) {
          res.writeHead(500, { ...SECURITY_HEADERS, 'content-type': 'application/json', 'cache-control': 'no-store' });
          res.end('{"error":"server","message":"Server error"}');
        }
      });
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { ...SECURITY_HEADERS, allow: 'GET, HEAD', 'content-type': 'text/plain' });
      res.end('Method not allowed\n');
      return;
    }
    const json = (status: number, body: unknown): void => {
      const s = JSON.stringify(body);
      res.writeHead(status, { ...SECURITY_HEADERS, 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'content-length': String(Buffer.byteLength(s)) });
      res.end(req.method === 'HEAD' ? undefined : s);
    };
    switch (url.pathname) {
      case '/privacy':
      case '/terms':
        legal
          .handle(url.pathname)
          .then((p) => {
            const body = p?.body ?? 'Not found\n';
            res.writeHead(p?.status ?? 404, { ...SECURITY_HEADERS, 'content-type': p?.contentType ?? 'text/plain; charset=utf-8', 'cache-control': 'no-cache', 'content-length': String(Buffer.byteLength(body)) });
            res.end(req.method === 'HEAD' ? undefined : body);
          })
          .catch((e: unknown) => {
            log(`[http] ${url.pathname} failed: ${(e as Error).message}`);
            if (!res.headersSent) res.writeHead(500, { ...SECURITY_HEADERS, 'content-type': 'text/plain' });
            res.end('Server error\n');
          });
        return;
      case '/healthz':
        return json(stopping ? 503 : 200, { ok: !stopping, uptimeS: Math.round((Date.now() - startedAt) / 1000), ...game.health() });
      case '/status':
        if (!fromLocalCaller(req)) break;
        return json(200, { ...(game.status() as Record<string, unknown>), live: metrics(), process: meter.status() });
      case '/metrics': {
        // Issue #52: Prometheus text, for this machine and the home network only (as /status).
        if (!fromLocalCaller(req)) break;
        const body = prometheusText(metrics());
        res.writeHead(200, { ...SECURITY_HEADERS, 'content-type': 'text/plain; version=0.0.4; charset=utf-8', 'cache-control': 'no-store', 'content-length': String(Buffer.byteLength(body)) });
        res.end(req.method === 'HEAD' ? undefined : body);
        return;
      }
      case '/config.json':
        // Issue #45: build and sim tell an open page whether it is the version served now; errors and feedback (issue #46) what the page may send.
        // Issue #82: presence (counts only) and the play night, as /api/presence gives them.
        return json(200, { boltyard: 1, ws: '/ws', joinCode: !!config.joinCode, accounts: !!accounts, errors: !!telemetry, feedback: !!feedback, ...(config.chatOff ? { chat: false } : {}), ...(BUILD_ID ? { build: BUILD_ID } : {}), ...(SIM_HASH ? { sim: SIM_HASH } : {}), ...presenceAnswer() });
      case '/api/presence':
        // Issue #82: the garage's Play panel asks every 30 s while it is open. Counts only, no names; counted once a second.
        return json(200, presenceAnswer());
      default:
        if (serveStatic(req, res, url, { root: config.staticDir, headers: SECURITY_HEADERS })) return;
    }
    res.writeHead(404, { ...SECURITY_HEADERS, 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-cache' });
    res.end('Not found\n');
  });
  // Slow-loris: whole request head (upgrades included) within 10 s, idle keep-alive 5 s.
  http.headersTimeout = 10_000;
  http.requestTimeout = 20_000;
  http.keepAliveTimeout = 5_000;
  http.maxHeadersCount = 64;
  // Far above what ten friends open; a cap so a connection flood cannot exhaust the process.
  http.maxConnections = 512;

  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: MAX_CLIENT_MESSAGE_BYTES,
    // Issue #136: messages are compressed by size in conn.send (ws's threshold needs no context takeover).
    perMessageDeflate: { serverMaxWindowBits: 13, concurrencyLimit: DEFLATE_CONCURRENCY },
  });

  http.on('upgrade', (req, socket, head) => {
    socket.on('error', () => socket.destroy());
    const path = new URL(req.url ?? '/', 'http://x').pathname;
    if (path !== '/ws') return rejectUpgrade(socket, 404, 'Not found');
    if (stopping) return rejectUpgrade(socket, 503, 'Server restarting');
    if (!requestOriginAllowed(req)) {
      log(`[http] refused socket from origin ${req.headers.origin}`);
      return rejectUpgrade(socket, 403, 'Forbidden origin');
    }
    const ip = clientIp(req);
    const open = perIp.get(ip) ?? 0;
    if (open >= config.maxConnPerIp) return rejectUpgrade(socket, 429, 'Too many connections');
    // GameServer refuses over MAX_CLIENTS (play) or MAX_IDLE (parties) with a readable message; this is the hard stop.
    if (game.clients.size >= config.maxClients + config.maxIdle + 4) return rejectUpgrade(socket, 503, 'Server full');
    // Issue #52: the TCP connection's own byte counts (frames after compression, as on the wire).
    const tcp = socket as Partial<Socket>;
    const counted: WireSocket = {
      get bytesWritten() {
        return tcp.bytesWritten ?? 0;
      },
      get bytesRead() {
        return tcp.bytesRead ?? 0;
      },
    };
    wss.handleUpgrade(req, socket, head, (ws) => onSocket(ws, ip, counted, tcp));
  });

  function onSocket(ws: WebSocket, ip: string, counted: WireSocket, tcp: Partial<Socket>): void {
    perIp.set(ip, (perIp.get(ip) ?? 0) + 1);
    wire.open(counted);
    let alive = true;
    ws.on('pong', () => (alive = true));
    const conn = {
      ip,
      send: (s: string) => {
        wire.messageOut(Buffer.byteLength(s));
        ws.send(s, { compress: compressMessage(s) });
      },
      close: (code?: number, reason?: string) => ws.close(code, reason),
      get bufferedAmount() {
        return ws.bufferedAmount;
      },
      // Issue #136: the TCP socket's part of it (bytes the network has not taken), apart from
      // messages waiting for the shared deflate queue.
      get wireBuffered() {
        return tcp.writableLength ?? 0;
      },
    };
    // Issue #136: bytes arriving count as alive too, and a socket the server is behind on reading is not judged (socketHealth.ts).
    let readAtPing = tcp.bytesRead ?? 0;
    const ping = setInterval(() => {
      const readNow = tcp.bytesRead ?? 0;
      if (!socketAlive({ pong: alive, bytesReadBefore: readAtPing, bytesReadNow: readNow, readPaused: tcp.isPaused?.() ?? false })) return ws.terminate();
      readAtPing = readNow;
      alive = false;
      ws.ping();
    }, PING_INTERVAL_MS);
    let gone = false;
    const done = (): void => {
      if (gone) return;
      gone = true;
      clearInterval(ping);
      wire.close(counted);
      const n = (perIp.get(ip) ?? 1) - 1;
      if (n > 0) perIp.set(ip, n);
      else perIp.delete(ip);
      game.disconnect(conn, performance.now());
    };
    ws.on('message', (data, isBinary) => {
      wire.messageIn();
      game.message(conn, isBinary ? new Uint8Array(0) : data.toString(), isBinary, performance.now());
    });
    ws.on('close', done);
    ws.on('error', done);
    game.connect(conn, performance.now());
  }

  const loop = setInterval(() => meter.run(performance.now(), (now) => game.update(now)), 4);

  // Drain before a deploy (issue #50): while DATA_DIR/drain is fresh (server/drainFlag.ts).
  const drainFlag = join(config.dataDir, DRAIN_FLAG_FILE);
  let checkingFlag = false;
  const drainPoll = setInterval(() => {
    if (checkingFlag || stopping) return;
    checkingFlag = true;
    void drainFlagTime(drainFlag)
      .then((mtime) => {
        const want = drainRequested(mtime, Date.now(), startedAt);
        if (want && !game.draining) {
          log(`[boltyard] drain requested (${drainFlag})`);
          game.drain(performance.now());
        } else if (!want && game.draining) game.resume();
      })
      .finally(() => (checkingFlag = false));
  }, DRAIN_FLAG_POLL_MS);
  drainPoll.unref();

  http.listen(config.port, config.host, () => {
    guard.serving();
    log(
      `[boltyard] serving ${config.staticDir} and the game socket /ws on http://${config.host}:${config.port} — ` +
        `join code ${config.joinCode ? 'ON' : 'off'}, max ${config.maxRooms} rooms (${config.maxRoomLoad ? `while room ticks take under ${Math.round(config.maxRoomLoad * 100)}% of ${rooms.workers ? `${rooms.workers} cores` : 'the thread'}` : 'no CPU check'}; ${rooms.workers ? `each match in a worker thread, heap cap ${config.roomWorkerHeapMb} MB` : 'every match on the main thread'}) / ${config.maxClients} players / ${config.maxIdle} party sockets, ${config.maxConnPerIp} sockets per address, ` +
        `origins ${config.allowedOrigins.length ? config.allowedOrigins.join(' ') : 'same host'}, trust proxy ${config.trustProxy ? 'yes' : 'no'}, ` +
        `accounts ${accounts ? `ON (${config.dataDir}, max ${config.maxAccounts}, snapshots ${config.backupDays ? `${config.backupDays} days` : 'off'})` : 'off'}, ` +
        `telemetry ${telemetry ? `ON (${config.telemetryDays} days, ${config.telemetryMB} MB)` : 'off'}, feedback ${feedback ? `ON (${config.feedbackDays} days)` : 'off'}, ` +
        `play nights ${config.playNights ? `ON (${config.playNights.length})` : 'off'}, lobby alerts ${config.lobbyWebhookUrl ? 'ON' : 'off'}, ` +
        `build ${BUILD_ID ?? 'unbuilt'}, sim ${SIM_HASH ?? 'unchecked'}`,
    );
    for (const w of serveConfigWarnings(config)) log(`[boltyard] WARNING: ${w}`);
  });

  // Graceful stop (container restart / redeploy): tell everyone, end the rooms, close.
  function stop(sig: string): void {
    if (stopping) return;
    stopping = true;
    log(`[boltyard] ${sig}: stopping — telling ${game.clients.size} players`);
    game.shutdown('The server is restarting — try again in a minute');
    http.close();
    moderation?.close();
    setTimeout(() => {
      clearInterval(loop);
      for (const ws of wss.clients) ws.terminate();
      wss.close();
      http.closeAllConnections();
      // Files still being written finish first (capped: a stuck disk must not hold the stop). The
      // account database closes last: requests still in flight until now could write to it.
      void Promise.race([Promise.all([accounts?.flush(), moderation?.flush(), telemetry?.close(), feedback?.close()]), new Promise((r) => setTimeout(r, 2000))]).then(() => {
        accounts?.close();
        process.exit(0);
      });
    }, 800).unref();
  }
  process.on('SIGTERM', () => stop('SIGTERM'));
  process.on('SIGINT', () => stop('SIGINT'));
}

if (process.argv[2] === 'accounts' || process.argv[2] === 'moderation') {
  process.exitCode = await runAdminCli(config.dataDir, process.argv.slice(2));
} else {
  await startServer();
}
