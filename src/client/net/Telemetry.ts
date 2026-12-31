// What this player's game tells the server's telemetry log (server/TelemetryLog.ts, kept on
// the server's own disk): a stats window about every 10 s of an online battle (frame times,
// ping, corrections — sessionStats.ts), what it runs on (once per connection), and errors
// (uncaught exceptions, rejected promises, a lost WebGL context). In an online battle all of it
// goes over the game socket as `stat` messages. An error with no battle socket open (garage,
// battles against bots) goes within a few seconds to the page's own server, POST
// /api/report/error (issue #46), when the page came from a game server that takes them; on a
// static host, or while that fails, it waits (a few are kept, also across a reload) and goes
// with the next battle. errorReport.ts decides what goes out in one report.

import { BUILD_ID } from '../../shared/build';
import type { ClientMessage } from '../../shared/net/protocol';
import { REPORT_ERROR_PATH } from '../../shared/net/reports';
import { takeErrorBatch, type PendingError, type ReportedError } from './errorReport';
import type { NetStats } from './NetDriver';
import { SessionStats } from './sessionStats';

/** What the records name as this client's build (shared/build.ts); 'dev' when run unbuilt. */
const RECORD_BUILD: string = BUILD_ID ?? 'dev';

/** A stats window this often (ms). */
const WINDOW_MS = 10_000;
/** Errors kept while there is no connection (the server takes 6 reports at once: these and the client record). */
const MAX_WAITING = 4;
/** Errors reported per page load; a fault in the frame loop would otherwise repeat for ever. */
const MAX_ERRORS = 30;
/**
 * Longest error text sent (characters) — what the server keeps (server/telemetry.ts). Cut here,
 * not only there: a message over the socket's 8 KiB limit would close the connection.
 */
const MAX_MESSAGE = 500;
const MAX_STACK = 2000;
const STORE_KEY = 'boltyard.errors';
/** An error with no socket open is sent this long after it happened (ms), so a burst goes in one report. */
const HTTP_DELAY_MS = 1500;
/** Reports over HTTP at least this far apart (ms); the server takes 5 a minute from one address. */
const HTTP_GAP_MS = 12_000;
/** After a failed report (no answer, busy, over the limit), the next try (ms). */
const HTTP_RETRY_MS = 30_000;

/** What Telemetry asks the game for. */
export interface TelemetryHost {
  /** The screen the game is on ('garage', 'match'…), noted with an error. */
  state(): string;
  /** Graphics quality level, render scale and the resolved settings' hash (issue #70) right now. */
  quality(): { tier: string; renderScale: number; gfx: string };
  /** The graphics card's name, if the browser tells. */
  gpu(): string | null;
  /** Issue #46: the page's own server takes error reports over HTTP (its /config.json says `errors: true`). */
  reportErrors(): Promise<boolean>;
}

type Send = (m: ClientMessage) => void;

/** The client's side of the telemetry log: one per page; Game tells it when an online battle starts, draws a frame and ends. */
export class Telemetry {
  private send: Send | null = null;
  private stats: SessionStats | null = null;
  private windowEndsAt = 0;
  private lastFrameAt: number | null = null;
  private waiting: PendingError[] = [];
  private errors = 0;
  private lastMessage = '';
  private lastMessageAt = 0;
  /** Issue #46: the next report over HTTP is due (0 = none planned). */
  private httpTimer = 0;
  private httpLastAt = 0;
  private httpBusy = false;
  /** The server said it keeps no error reports (404): none more this page load. */
  private httpOff = false;

  constructor(private readonly host: TelemetryHost) {
    try {
      const saved = JSON.parse(localStorage.getItem(STORE_KEY) ?? '[]') as unknown;
      if (Array.isArray(saved)) this.waiting = (saved as PendingError[]).filter((e) => e && typeof e.message === 'string').slice(0, MAX_WAITING);
    } catch {
      /* no storage, or not ours: start empty */
    }
  }

  /** Listen for the page's errors and the canvas losing its WebGL context. */
  install(canvas: HTMLCanvasElement): void {
    window.addEventListener('error', (e) => this.note('error', e.message || String(e.error), (e.error as Error | undefined)?.stack ?? `${e.filename}:${e.lineno}:${e.colno}`));
    window.addEventListener('unhandledrejection', (e) => {
      const r = e.reason as { message?: unknown; stack?: unknown } | undefined;
      this.note('rejection', String(r?.message ?? e.reason), typeof r?.stack === 'string' ? r.stack : '');
    });
    canvas.addEventListener('webglcontextlost', () => this.note('contextlost', 'WebGL context lost', ''));
    // A frame time measured across a hidden tab is not a hitch.
    document.addEventListener('visibilitychange', () => (this.lastFrameAt = null));
    // Errors kept from before a reload go out now if this page's server takes them.
    if (this.waiting.length) this.planHttp(3000);
  }

  private note(what: PendingError['what'], message: string, stack: string): void {
    const now = Date.now();
    if (this.errors >= MAX_ERRORS) return;
    if (message === this.lastMessage && now - this.lastMessageAt < 10_000) {
      // The same error again at once (a fault in the frame loop): counted on the one still waiting, if any.
      const same = this.waiting.find((e) => e.what === what && e.message === message.slice(0, MAX_MESSAGE));
      if (same) {
        same.repeats = Math.min(1000, (same.repeats ?? 1) + 1);
        this.store();
      }
      return;
    }
    this.errors++;
    this.lastMessage = message;
    this.lastMessageAt = now;
    const e: PendingError = { what, message: message.slice(0, MAX_MESSAGE), stack: stack.slice(0, MAX_STACK), state: this.host.state(), build: RECORD_BUILD, at: now };
    if (this.send) return this.sendErrors([e]);
    if (this.waiting.length < MAX_WAITING) this.waiting.push(e);
    this.store();
    this.planHttp(HTTP_DELAY_MS);
  }

  private sendErrors(list: PendingError[]): void {
    for (const d of takeErrorBatch(list, Date.now(), list.length).batch) this.send?.({ t: 'stat', k: 'err', d: { ...d } });
  }

  /** Plan a report over HTTP in `delayMs` (later if the last one was too recent). */
  private planHttp(delayMs: number): void {
    if (this.httpTimer || this.httpOff || typeof window === 'undefined') return;
    const wait = Math.max(delayMs, this.httpLastAt + HTTP_GAP_MS - Date.now());
    this.httpTimer = window.setTimeout(() => {
      this.httpTimer = 0;
      void this.reportHttp();
    }, wait);
  }

  /** Issue #46: send the waiting errors to the page's own server, when no game socket is open. */
  private async reportHttp(): Promise<void> {
    if (this.send || this.httpBusy || this.httpOff || !this.waiting.length) return;
    this.httpBusy = true;
    try {
      // A static host or a server without telemetry: they wait for the next online battle.
      if (!(await this.host.reportErrors().catch(() => false)) || this.send) return;
      const { batch, rest } = takeErrorBatch(this.waiting, Date.now());
      const sent = new Set(this.waiting.filter((e) => !rest.includes(e)));
      this.httpLastAt = Date.now();
      const status = await postErrors(batch);
      if (status === 404) this.httpOff = true;
      if ((status >= 200 && status < 300) || status === 400) {
        // Sent (or refused as not readable, so never sendable): what came in meanwhile stays.
        this.waiting = this.waiting.filter((e) => !sent.has(e));
        this.store();
        if (this.waiting.length) this.planHttp(HTTP_GAP_MS);
      } else if (!this.httpOff) this.planHttp(HTTP_RETRY_MS);
    } finally {
      this.httpBusy = false;
    }
  }

  private store(): void {
    try {
      if (this.waiting.length) localStorage.setItem(STORE_KEY, JSON.stringify(this.waiting));
      else localStorage.removeItem(STORE_KEY);
    } catch {
      /* no storage: the errors wait in memory only */
    }
  }

  /** An online battle starts on this connection: say what we run on, hand over the errors that waited, start measuring. */
  matchStart(send: Send, nowMs: number): void {
    this.send = send;
    send({
      t: 'stat',
      k: 'client',
      d: { build: RECORD_BUILD, ua: navigator.userAgent, gpu: this.host.gpu() ?? '', screen: [window.innerWidth, window.innerHeight, window.devicePixelRatio], cores: navigator.hardwareConcurrency ?? 0 },
    });
    this.sendErrors(this.waiting.splice(0));
    this.store();
    this.stats = new SessionStats(nowMs);
    this.windowEndsAt = nowMs + WINDOW_MS;
    this.lastFrameAt = null;
  }

  /** Once per drawn frame of the battle. `nowMs` is performance.now(), the clock of the driver's figures. */
  frame(nowMs: number, net: NetStats): void {
    const s = this.stats;
    if (!s) return;
    if (this.lastFrameAt !== null && !document.hidden) s.frame(nowMs - this.lastFrameAt);
    this.lastFrameAt = nowMs;
    s.sample(net);
    if (nowMs >= this.windowEndsAt) this.closeWindow(nowMs, net);
  }

  private closeWindow(nowMs: number, net: NetStats): void {
    if (!this.stats) return;
    this.send?.({ t: 'stat', k: 'stats', d: { ...this.stats.close(nowMs, net), ...this.host.quality() } });
    this.windowEndsAt = nowMs + WINDOW_MS;
  }

  /** The battle is over or left: send what the last, shorter window gathered. Errors wait (or go over HTTP) again from here. */
  matchEnd(nowMs: number, net: NetStats): void {
    if (this.stats) this.closeWindow(nowMs, net);
    this.stats = null;
    this.send = null;
  }
}

/** POST one batch to the page's own server; the status, or 0 when no answer came. */
async function postErrors(batch: ReportedError[]): Promise<number> {
  try {
    // keepalive: an error just before the tab closes still gets out.
    const r = await fetch(REPORT_ERROR_PATH, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ errors: batch }), cache: 'no-store', credentials: 'same-origin', keepalive: true });
    return r.status;
  } catch {
    return 0;
  }
}
