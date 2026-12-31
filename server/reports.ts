// Error reports and feedback over HTTP (issue #46), for the production server (server/serve.ts
// reads the JSON body and checks the origin, then hands the request here):
//
//   POST /api/report/error     {errors: [...]}  errors a page ran into while no game socket was
//                              open (a garage, an offline battle). The fields are the socket's
//                              `err` telemetry (server/telemetry.ts), picked and clamped the same
//                              way; written to the telemetry log without a pilot name, and one
//                              line in the server log. 404 when the server keeps no telemetry.
//   POST /api/report/feedback  {text, state, mode, map, online, build, perf?}  the "Send feedback"
//                              box (pause menu, results): kept in DATA_DIR/feedback (FEEDBACK_DAYS),
//                              with the pilot's account id and name only when the request carries
//                              a valid session token. The server log says feedback came, never
//                              what it says. 404 when the server keeps no feedback.
//
// Each address has its own limit (in memory only, like every other per-address limit). The page
// says nothing about who it is; nothing it claims about itself is kept.

import { ERROR_BATCH_MAX, REPORT_ERROR_PATH, REPORT_FEEDBACK_PATH } from '../src/shared/net/reports';
import { cleanFeedback, cleanStat, type TelemetryRecord } from './telemetry';

export interface ReportRequest {
  method: string;
  /** Path below the origin, e.g. "/api/report/error". */
  path: string;
  ip: string;
  /** The Authorization header. */
  auth?: string;
  /** The parsed JSON body. */
  body: unknown;
}

export interface ReportResponse {
  status: number;
  body: Record<string, unknown>;
}

export interface ReportDeskOptions {
  /** Where error records go (the telemetry log); null = this server keeps no telemetry. */
  errors: ((r: TelemetryRecord) => void) | null;
  /** Where feedback goes (DATA_DIR/feedback); null = this server keeps no feedback. */
  feedback: ((r: TelemetryRecord) => void) | null;
  /** The signed-in pilot behind an Authorization header (the accounts' session token), or null. */
  whoIs?: (auth: string | undefined) => { id: string; name: string } | null;
  log: (s: string) => void;
  /** The wall clock in ms (tests pass their own). */
  now?: () => number;
}

/** Days feedback is kept when FEEDBACK_DAYS is unset. */
export const DEFAULT_FEEDBACK_DAYS = 90;
/** Size cap of DATA_DIR/feedback together (MB): the oldest days go first. */
export const FEEDBACK_MB = 20;
/** The folder under DATA_DIR. */
export const FEEDBACK_SUBDIR = 'feedback';

/** Error requests per address: this many within ERROR_WINDOW_MS. */
const ERROR_REQUESTS = 5;
const ERROR_WINDOW_MS = 60_000;
/** Feedback per address: this many within FEEDBACK_WINDOW_MS. */
const FEEDBACK_REQUESTS = 3;
const FEEDBACK_WINDOW_MS = 10 * 60_000;
/** Lines the error reports may add to the server log per minute, from every address together. */
const ERROR_LOG_LINES = 30;
/** Addresses remembered at most (a flood of new ones starts the count again). */
const MAX_ADDRESSES = 10_000;

const reply = (status: number, body: Record<string, unknown>): ReportResponse => ({ status, body });
const refuse = (status: number, error: string, message: string, extra: Record<string, unknown> = {}): ReportResponse => reply(status, { error, message, ...extra });

/** Sliding-window counts per key (timestamps). */
class Window {
  private hits = new Map<string, number[]>();
  constructor(
    private readonly max: number,
    private readonly ms: number,
  ) {}
  /** 0 = one more is allowed now (and counted); otherwise the wait in ms. */
  take(key: string, now: number): number {
    const a = (this.hits.get(key) ?? []).filter((t) => now - t < this.ms);
    if (a.length >= this.max) {
      this.hits.set(key, a);
      return a[a.length - this.max]! + this.ms - now;
    }
    a.push(now);
    if (!this.hits.has(key) && this.hits.size >= MAX_ADDRESSES) this.hits.clear();
    this.hits.set(key, a);
    return 0;
  }
}

/** The first line of a text, cut for a log line. */
const firstLine = (s: unknown, max = 160): string => String(s ?? '').split('\n')[0]!.slice(0, max);

/** Takes the reports pages send over HTTP; one per server. */
export class ReportDesk {
  private readonly now: () => number;
  private readonly errorLimit = new Window(ERROR_REQUESTS, ERROR_WINDOW_MS);
  private readonly feedbackLimit = new Window(FEEDBACK_REQUESTS, FEEDBACK_WINDOW_MS);
  private readonly logLimit = new Window(ERROR_LOG_LINES, 60_000);
  private logHeld = 0;

  constructor(private readonly o: ReportDeskOptions) {
    this.now = o.now ?? (() => Date.now());
  }

  handle(req: ReportRequest): ReportResponse {
    if (req.path !== REPORT_ERROR_PATH && req.path !== REPORT_FEEDBACK_PATH) return refuse(404, 'not-found', 'Not found');
    if (req.method !== 'POST') return refuse(405, 'method', 'Use POST');
    return req.path === REPORT_ERROR_PATH ? this.errors(req) : this.feedback(req);
  }

  private feedback(req: ReportRequest): ReportResponse {
    const write = this.o.feedback;
    if (!write) return refuse(404, 'off', 'This server keeps no feedback');
    const clean = cleanFeedback(req.body);
    if (!clean) return refuse(400, 'bad-request', 'Write something first');
    const wait = this.feedbackLimit.take(req.ip, this.now());
    if (wait) return refuse(429, 'rate-limit', 'Thanks — that is a lot of feedback at once. Try again in a few minutes.', { retryAfter: Math.max(1, Math.ceil(wait / 1000)) });
    const pilot = this.o.whoIs?.(req.auth) ?? null;
    write({ kind: 'feedback', ...clean, ...(pilot ? { account: pilot.id, pilot: pilot.name } : {}) });
    this.o.log(`[report] feedback received from ${pilot ? 'a signed-in pilot' : 'a guest'} (${firstLine(clean.mode, 24) || '?'} on ${firstLine(clean.map, 24) || '?'}, ${firstLine(clean.state, 20) || '?'})`);
    return reply(202, { ok: true });
  }

  private errors(req: ReportRequest): ReportResponse {
    const write = this.o.errors;
    if (!write) return refuse(404, 'off', 'This server keeps no error reports');
    const list = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>).errors : undefined;
    if (!Array.isArray(list) || !list.length) return refuse(400, 'bad-request', 'Send {errors: [...]}');
    const now = this.now();
    const wait = this.errorLimit.take(req.ip, now);
    if (wait) return refuse(429, 'rate-limit', 'Too many error reports', { retryAfter: Math.max(1, Math.ceil(wait / 1000)) });
    let kept = 0;
    for (const raw of list.slice(0, ERROR_BATCH_MAX)) {
      const clean = cleanStat('err', raw);
      if (!clean) continue;
      write({ kind: 'err', ...clean });
      kept++;
      this.logError(clean, now);
    }
    return reply(202, { ok: true, kept });
  }

  /** One server log line per error, at most ERROR_LOG_LINES a minute (then one line says how many were left out). */
  private logError(e: Record<string, unknown>, now: number): void {
    if (this.logLimit.take('all', now)) {
      this.logHeld++;
      return;
    }
    const held = this.logHeld ? ` (${this.logHeld} more left out of this log before it)` : '';
    this.logHeld = 0;
    const repeats = typeof e.repeats === 'number' && e.repeats > 1 ? ` ×${e.repeats}` : '';
    this.o.log(`[report] page error on ${firstLine(e.state, 20) || '?'} (build ${firstLine(e.build, 40) || '?'}): ${firstLine(e.what, 20)}: ${firstLine(e.message)}${repeats}${held}`);
  }
}
