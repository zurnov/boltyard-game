// WebSocket connection to the online server, with a latency / loss simulator for testing
// (`?lag=80&loss=2`).
//
// lag  = milliseconds added in EACH direction (so ?lag=80 adds 160 ms to the round trip).
// loss = percent of messages "lost". WebSocket runs over TCP, so a lost packet is never
//        missing — it is retransmitted and everything behind it waits (head-of-line
//        blocking). The simulator models exactly that: a lost message arrives
//        max(200 ms, 2·lag + 40 ms) late and holds back every later message.
// Issue #62 follow-up: a server message that finds nothing sent for 3 s is answered with a ping,
// so a background tab whose timers are starved stays connected (keepAlive.ts).

import { SIM_HASH } from '../../shared/build';
import { decodeServerMessage, encode, PROTOCOL_VERSION, type ClientMessage, type ServerMessage } from '../../shared/net/protocol';
import { KEEP_ALIVE_PROBE, keepAliveDue } from './keepAlive';

export interface NetSimOptions {
  lagMs: number;
  lossPct: number;
}

export interface NetCloseInfo {
  code: number;
  reason: string;
}

export class NetClient {
  readonly url: string;
  readonly sim: NetSimOptions;
  state: 'connecting' | 'open' | 'closed' = 'connecting';
  /** Receives every server message (after the simulated delay). */
  onMessage: ((m: ServerMessage) => void) | null = null;
  onOpen: (() => void) | null = null;
  onClose: ((info: NetCloseInfo) => void) | null = null;
  bytesIn = 0;
  bytesOut = 0;
  messagesIn = 0;
  private ws: WebSocket | null = null;
  private outbox: string[] = [];
  private lastInAt = 0;
  private lastOutAt = 0;
  /** When send() last ran (the keep-alive's clock; the simulated lag does not count). */
  private lastSentAt: number;
  private closedByUs = false;
  /** Messages that arrived (after the simulated delay) while nobody listened. */
  private backlog: ServerMessage[] = [];

  constructor(
    url: string,
    sim: NetSimOptions = { lagMs: 0, lossPct: 0 },
    private readonly now: () => number = () => performance.now(),
  ) {
    this.url = url;
    this.lastSentAt = now();
    this.sim = { lagMs: Math.max(0, Math.min(1000, sim.lagMs || 0)), lossPct: Math.max(0, Math.min(50, sim.lossPct || 0)) };
    try {
      this.ws = new WebSocket(secureForPage(url));
    } catch (err) {
      this.state = 'closed';
      queueMicrotask(() => this.onClose?.({ code: 1006, reason: `Bad server address (${String((err as Error).message ?? err)})` }));
      return;
    }
    this.ws.onopen = () => {
      this.state = 'open';
      for (const s of this.outbox.splice(0)) this.ws!.send(s);
      this.onOpen?.();
    };
    this.ws.onmessage = (ev: MessageEvent) => {
      if (typeof ev.data !== 'string') return;
      const raw = ev.data;
      this.bytesIn += raw.length;
      this.delay('in', () => {
        const m = decodeServerMessage(raw);
        if (!m) return;
        this.messagesIn++;
        // Issue #62 follow-up: kept alive by the server's own traffic when timers are starved (keepAlive.ts).
        if (keepAliveDue(this.now(), this.lastSentAt)) this.send({ t: 'ping', c: KEEP_ALIVE_PROBE });
        if (this.onMessage) this.onMessage(m);
        else this.backlog.push(m);
      });
    };
    this.ws.onclose = (ev: CloseEvent) => {
      const info = { code: ev.code, reason: ev.reason || (ev.code === 1006 ? 'Could not reach the server' : '') };
      this.delay('in', () => {
        this.state = 'closed';
        if (!this.closedByUs) this.onClose?.(info);
      });
    };
    // Errors are followed by a close event; nothing to log (no console noise on a refused connection).
    this.ws.onerror = () => undefined;
  }

  /** Hand over messages that arrived while no listener was set, then deliver directly. */
  listen(fn: (m: ServerMessage) => void): void {
    this.onMessage = fn;
    for (const m of this.backlog.splice(0)) fn(m);
  }

  send(m: ClientMessage): void {
    if (this.state === 'closed' || this.closedByUs) return;
    this.lastSentAt = this.now();
    const s = encode(m);
    this.bytesOut += s.length;
    this.delay('out', () => {
      if (!this.ws || this.closedByUs) return;
      if (this.ws.readyState === WebSocket.OPEN) this.ws.send(s);
      else if (this.ws.readyState === WebSocket.CONNECTING) this.outbox.push(s);
    });
  }

  close(): void {
    if (this.closedByUs) return;
    this.closedByUs = true;
    this.onMessage = null;
    this.onClose = null;
    try {
      this.ws?.close(1000, 'bye');
    } catch {
      /* ignore */
    }
    this.state = 'closed';
  }

  /** Run `fn` now, or after the simulated latency (in order; lost = retransmitted late). */
  private delay(dir: 'in' | 'out', fn: () => void): void {
    const { lagMs, lossPct } = this.sim;
    if (lagMs <= 0 && lossPct <= 0) return fn();
    const now = this.now();
    let at = now + lagMs;
    if (lossPct > 0 && Math.random() * 100 < lossPct) at += Math.max(200, 2 * lagMs + 40);
    const last = dir === 'in' ? this.lastInAt : this.lastOutAt;
    at = Math.max(at, last);
    if (dir === 'in') this.lastInAt = at;
    else this.lastOutAt = at;
    window.setTimeout(fn, Math.max(0, at - now));
  }
}

// ------------------------------------------------------------------ server address

/**
 * What the page's own origin says about a game server next to it (Stage 8): the production
 * entry (server/serve.ts) answers `/config.json` with its socket path; the Vite dev / preview
 * servers serve public/config.json, whose `ws: null` means "no game server here" (a file
 * rather than a 404, so the browser logs no console error).
 */
export interface ServerConfig {
  /** WebSocket path on the page's own origin, e.g. "/ws". */
  ws: string;
  /** The server asks for a join code. */
  joinCode: boolean;
  /** Pilot accounts on this origin (Stage 9, src/client/profile/account.ts). */
  accounts: boolean;
  /** Issue #46: the server takes error reports from pages with no game socket open (POST /api/report/error). */
  errors?: boolean;
  /** Issue #46: the server keeps feedback (POST /api/report/feedback): the "Send feedback" box is offered. */
  feedback?: boolean;
}

let configPromise: Promise<ServerConfig | null> | null = null;
let configUnknown = false;
let configGen = 0;

/** One /config.json request timeout. Generous: over the internet the page may still be pulling
 *  the big chunks from a home connection, and a busy main thread delays the response handler. */
const CONFIG_TIMEOUT_MS = 8000;
/** Waits before the 2nd and 3rd attempt when a request fails or times out. */
const CONFIG_RETRY_MS = [1000, 3000];

/** One request: a config, null (a definite "no game server here"), or 'failed' (no answer). */
async function requestServerConfig(): Promise<ServerConfig | null | 'failed'> {
  const ctl = new AbortController();
  const t = window.setTimeout(() => ctl.abort(), CONFIG_TIMEOUT_MS);
  try {
    const r = await fetch(`${import.meta.env?.BASE_URL ?? '/'}config.json`, { cache: 'no-store', headers: { accept: 'application/json' }, signal: ctl.signal });
    if (r.status >= 500) return 'failed';
    if (!r.ok || !(r.headers.get('content-type') ?? '').includes('json')) return null;
    const j = (await r.json()) as Record<string, unknown>;
    if (j.boltyard !== 1 || typeof j.ws !== 'string' || !j.ws.startsWith('/')) return null;
    return { ws: j.ws, joinCode: j.joinCode === true, accounts: j.accounts === true, errors: j.errors === true, feedback: j.feedback === true };
  } catch {
    return 'failed';
  } finally {
    window.clearTimeout(t);
  }
}

/**
 * Ask the page's origin for /config.json (null = no game server here). A definite answer is
 * kept for the page's lifetime; when every attempt fails (timeout, network error, 5xx) the
 * result is null but NOT kept, so the next call asks again (`serverConfigUnknown()` is true
 * meanwhile). A single slow answer used to hide the join code box and pilot accounts for good.
 */
export function fetchServerConfig(): Promise<ServerConfig | null> {
  if (configPromise) return configPromise;
  const gen = ++configGen;
  configPromise = (async () => {
    if (typeof window === 'undefined' || !/^https?:$/.test(window.location.protocol)) return null;
    for (let i = 0; ; i++) {
      const r = await requestServerConfig();
      if (r !== 'failed') {
        configUnknown = false;
        return r;
      }
      if (i >= CONFIG_RETRY_MS.length) break;
      await new Promise((res) => window.setTimeout(res, CONFIG_RETRY_MS[i]));
    }
    configUnknown = true;
    if (configGen === gen) configPromise = null;
    return null;
  })();
  return configPromise;
}

/** The last config request got no answer at all (so "no server" is not known for sure). */
export function serverConfigUnknown(): boolean {
  return configUnknown;
}

/** Tests only: forget the cached answer. */
export function resetServerConfigForTests(): void {
  configGen++;
  configPromise = null;
  configUnknown = false;
}

const pageIsHttps = (): boolean => typeof window !== 'undefined' && window.location.protocol === 'https:';

/**
 * The game server next to the page:
 *  - the production server answered /config.json → its WebSocket path on this very origin
 *    (`wss://host/ws` over https, `ws://host:port/ws` over http);
 *  - an https page without it → `wss://<page host>/ws` (never ws:// from https);
 *  - otherwise (npm run dev / play:lan) → the page's host on port 8787.
 */
export function pageHostServer(cfg: ServerConfig | null = null): string {
  const loc = typeof window !== 'undefined' ? window.location : null;
  const hostname = loc?.hostname || 'localhost';
  if (cfg && loc) return `${pageIsHttps() ? 'wss' : 'ws'}://${loc.host}${cfg.ws}`;
  if (pageIsHttps()) return `wss://${loc!.host}/ws`;
  return `ws://${hostname.includes(':') ? `[${hostname}]` : hostname}:8787`;
}

/**
 * Default server address: ?server=, then — on a page served by a game server — that server,
 * otherwise the remembered address, then the page's host on the development port.
 * (A remembered address must not beat the page's own server: a friend who once typed the join
 * code into the Server field was stuck with `ws://<join code>:8787` on every visit.)
 */
export function defaultServerAddress(cfg: ServerConfig | null = null): string {
  const q = new URLSearchParams(window.location.search).get('server');
  if (q) return secureForPage(q);
  if (cfg) return pageHostServer(cfg);
  try {
    const s = localStorage.getItem(SERVER_KEY);
    if (s) return secureForPage(s);
  } catch {
    /* storage blocked */
  }
  return pageHostServer(cfg);
}

const SERVER_KEY = 'boltyard.server';
const JOIN_CODE_KEY = 'boltyard.joinCode';

export function rememberServerAddress(addr: string): void {
  try {
    localStorage.setItem(SERVER_KEY, addr);
  } catch {
    /* storage blocked */
  }
}

export function forgetServerAddress(): void {
  try {
    localStorage.removeItem(SERVER_KEY);
  } catch {
    /* storage blocked */
  }
}

/**
 * Text typed into the Server field that is clearly not an address: no scheme, no dot, no port,
 * not "localhost", but words joined by dashes or spaces — what a join code looks like
 * ("BOLT-TEST-CODE", "pick-a-phrase"). A one-word LAN host name ("gamepc") still counts as an
 * address; a dashed one needs its ws:// written out.
 */
export function looksLikeJoinCode(raw: string): boolean {
  const s = raw.trim();
  if (!s || /^(wss?|https?):\/\//i.test(s) || /[.:/[\]]/.test(s) || /^localhost$/i.test(s)) return false;
  return /[-\s]/.test(s);
}

export function rememberedJoinCode(): string {
  try {
    return localStorage.getItem(JOIN_CODE_KEY) ?? '';
  } catch {
    return '';
  }
}

export function rememberJoinCode(code: string): void {
  try {
    if (code) localStorage.setItem(JOIN_CODE_KEY, code);
    else localStorage.removeItem(JOIN_CODE_KEY);
  } catch {
    /* storage blocked */
  }
}

/**
 * Invite links: `https://<host>/#join=CODE` makes CODE this site's remembered join code (so the
 * Online panel and Create-account form show it filled in), then takes the fragment out of the
 * address bar. A fragment never reaches the server, so the code stays out of request logs.
 * Call once at startup, before any UI reads the remembered code.
 */
export function takeInviteJoinCode(): void {
  const m = /^#join=(.*)$/.exec(window.location.hash);
  if (!m) return;
  let code = m[1];
  try {
    code = decodeURIComponent(code);
  } catch {
    /* a stray % — take the text as written */
  }
  code = code.trim();
  if (code) rememberJoinCode(code);
  const { pathname, search } = window.location;
  window.history.replaceState(null, '', pathname + search);
}

/**
 * A room invite (lobby head and the battle's Esc menu): this page with `?online=1&room=CODE`,
 * which opens the Online panel and joins that room. It carries the server's join code only when
 * given one (issue #29: the lobby's "Include join code" box, off by default), and then in the
 * fragment (`#join=`), which no request, server log or Referer ever sees; the page that opens it
 * takes the code out of the address bar at once (takeInviteJoinCode).
 */
export function roomInviteLink(room: string, joinCode = ''): string {
  const { origin, pathname } = window.location;
  const code = joinCode.trim();
  return `${origin}${pathname}?online=1&room=${encodeURIComponent(room)}${code ? `#join=${encodeURIComponent(code)}` : ''}`;
}

/** An https page may only open wss:// (no mixed content). */
export function secureForPage(url: string): string {
  return pageIsHttps() ? url.replace(/^ws:\/\//i, 'wss://') : url;
}

/**
 * WebSocket URL from what the player typed: adds the scheme (wss on an https page) and, for
 * a bare `ws://host` with no path, the development port 8787.
 */
export function normaliseServerAddress(raw: string, cfg: ServerConfig | null = null): string {
  let s = raw.trim();
  if (!s) s = pageHostServer(cfg);
  if (/^https:\/\//i.test(s)) s = s.replace(/^https:/i, 'wss:');
  else if (/^http:\/\//i.test(s)) s = s.replace(/^http:/i, 'ws:');
  else if (!/^wss?:\/\//i.test(s)) s = `${pageIsHttps() ? 'wss' : 'ws'}://${s}`;
  s = secureForPage(s);
  try {
    const u = new URL(s);
    if (!u.port && u.protocol === 'ws:' && (u.pathname === '/' || u.pathname === '')) u.port = '8787';
    return u.toString().replace(/\/$/, '');
  } catch {
    return s;
  }
}

type Hello = Extract<ClientMessage, { t: 'hello' }>;

/** Same WebSocket endpoint (scheme, host, port, path), however it is spelled. */
function sameServer(a: string, b: string): boolean {
  try {
    const x = new URL(a);
    const y = new URL(b);
    return x.protocol === y.protocol && x.host === y.host && x.pathname.replace(/\/$/, '') === y.pathname.replace(/\/$/, '');
  } catch {
    return false;
  }
}

/**
 * The `hello` message for a connection to `url` (issue #31). The pilot account's session
 * token travels only here, in the message body (never in a URL, never logged), and only to the
 * game server of the page's own origin — the one whose accounts API issued it (`cfg.accounts`).
 * Any other address (typed under Advanced, or ?server=) is sent no token: the player joins it
 * as a guest.
 * Issue #45: `sim` (default: this build's SIM_HASH; none when unbuilt) lets the server refuse a
 * page built from other rules.
 */
export function helloMessage(hello: Omit<Hello, 't' | 'v' | 'code' | 'sim'>, o: { url: string; cfg: ServerConfig | null; code?: string; sim?: string | null }): Hello {
  const { token, ...rest } = hello;
  const own = !!o.cfg?.accounts && sameServer(o.url, pageHostServer(o.cfg));
  const sim = o.sim === undefined ? SIM_HASH : o.sim;
  return { t: 'hello', v: PROTOCOL_VERSION, ...rest, ...(o.code ? { code: o.code } : {}), ...(token && own ? { token } : {}), ...(sim ? { sim } : {}) };
}

/** `?lag=` / `?loss=` from the page URL. */
export function netSimFromUrl(): NetSimOptions {
  const p = new URLSearchParams(window.location.search);
  return { lagMs: Number(p.get('lag') ?? 0) || 0, lossPct: Number(p.get('loss') ?? 0) || 0 };
}
