// Issue #82: lobby alerts — an optional webhook (LOBBY_WEBHOOK_URL, Discord-compatible: a JSON
// `content` line) that tells a community channel when a quick-play room is waiting for pilots, at
// most once every LOBBY_ALERT_GAP_MS, and reminds it PLAY_NIGHT_REMINDER_MS before each play night
// (PLAY_NIGHTS). Off unless the operator sets the address: the server then makes no outside call.
//
// What a post holds: the seats taken ("2/10"), and the game page's quick-play link (the https
// origin from ALLOWED_ORIGINS with ?lobby=quick). Never the join code, a room code, a name or
// anything else about a pilot; a pilot who appears offline (#124) is not in the seat count, and a
// room only they wait in is not posted (GameServer counts the humans the same way as the garage's
// presence counts). The log says whether a post went through (HTTP status), never the address,
// which holds the webhook's secret token.
//
// GameServer calls `observe` about once a second with the waiting quick-play room (or null).
// Kept in memory only: a restart inside the 30 minutes before a play night may remind again.

import { nextPlayNight, type PlayNightSchedule } from '../src/shared/net/playNights';

/** At most one lobby alert this often. */
export const LOBBY_ALERT_GAP_MS = 15 * 60_000;
/** The play-night reminder goes this long before the session starts. */
export const PLAY_NIGHT_REMINDER_MS = 30 * 60_000;
/** A post that has not answered by then is given up. */
export const WEBHOOK_TIMEOUT_MS = 10_000;

/** A quick-play room waiting for pilots: the humans counted in it (appear-offline pilots left out) and its seats. */
export interface QuickWaiting {
  humans: number;
  seats: number;
}

/** A Discord-compatible webhook body: one line from "BOLTYARD" that pings nobody (@everyone included). */
export interface WebhookBody {
  username: 'BOLTYARD';
  content: string;
  allowed_mentions: { parse: [] };
}

/** Sends one body to the webhook (serve.ts: fetch); resolves to the answer, or rejects (network). */
export type WebhookPost = (body: WebhookBody) => Promise<{ ok: boolean; status: number }>;

const body = (content: string): WebhookBody => ({ username: 'BOLTYARD', content, allowed_mentions: { parse: [] } });

/** "A quick-play room is waiting (2/10). Join: <link>" (the angle brackets keep Discord from adding a preview). */
export function lobbyAlertPayload(o: QuickWaiting & { link: string | null }): WebhookBody {
  const seats = `(${o.humans}/${o.seats})`;
  return body(o.link ? `A quick-play room is waiting ${seats}. Join: <${o.link}>` : `A quick-play room is waiting ${seats} on the BOLTYARD server.`);
}

/** The reminder, with Discord timestamps (each reader sees their own time). */
export function playNightReminderPayload(o: { start: number; end: number; link: string | null }): WebhookBody {
  const s = Math.floor(o.start / 1000);
  const e = Math.floor(o.end / 1000);
  const when = `Play night starts <t:${s}:R> (<t:${s}:t>–<t:${e}:t> your time).`;
  return body(o.link ? `${when} Join: <${o.link}>` : `${when} Open BOLTYARD and pick Quick match.`);
}

/**
 * The link posts carry: the first https:// page origin in ALLOWED_ORIGINS, as an origin only (a
 * path, query or fragment pasted in, which could hold a code, is dropped) with ?lobby=quick.
 * Null when there is none: the posts then go without a link.
 */
export function webhookLink(allowedOrigins: readonly string[]): string | null {
  for (const o of allowedOrigins) {
    let url: URL;
    try {
      url = new URL(o);
    } catch {
      continue;
    }
    if (url.protocol === 'https:') return `${url.origin}/?lobby=quick`;
  }
  return null;
}

export interface LobbyAlertsOptions {
  post: WebhookPost;
  /** webhookLink's answer. */
  link: string | null;
  /** PLAY_NIGHTS (null: no reminders). */
  schedule: PlayNightSchedule | null;
  log: (s: string) => void;
}

/**
 * The desk from the server's settings (serve.ts), or null when LOBBY_WEBHOOK_URL is unset: then
 * nothing is ever posted. `fetch` is the global one in production.
 */
export function lobbyAlertsFrom(
  config: { lobbyWebhookUrl: string | undefined; allowedOrigins: readonly string[]; playNights: PlayNightSchedule | null },
  deps: { fetch: typeof fetch; log: (s: string) => void },
): LobbyAlerts | null {
  const url = config.lobbyWebhookUrl;
  if (!url) return null;
  return new LobbyAlerts({
    post: async (b) => {
      const r = await deps.fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b), signal: AbortSignal.timeout(WEBHOOK_TIMEOUT_MS) });
      await r.body?.cancel().catch(() => undefined); // the answer's body is not read: let the connection go
      return { ok: r.ok, status: r.status };
    },
    link: webhookLink(config.allowedOrigins),
    schedule: config.playNights,
    log: deps.log,
  });
}

export class LobbyAlerts {
  private nextLobbyAlert = -Infinity;
  /** The start of the last play night reminded of. */
  private reminded: number | null = null;

  constructor(private readonly o: LobbyAlertsOptions) {}

  /**
   * About once a second (GameServer): the quick-play room waiting now, with the humans counted in
   * it (appear-offline pilots left out) and its seats, or null; `now` is the wall clock (ms).
   */
  observe(quick: QuickWaiting | null, now: number): void {
    if (quick && quick.humans > 0 && now >= this.nextLobbyAlert) {
      this.nextLobbyAlert = now + LOBBY_ALERT_GAP_MS;
      this.send('lobby alert', lobbyAlertPayload({ ...quick, link: this.o.link }));
    }
    if (this.o.schedule) {
      const s = nextPlayNight(this.o.schedule, now);
      if (s && now < s.start && s.start - now <= PLAY_NIGHT_REMINDER_MS && this.reminded !== s.start) {
        this.reminded = s.start;
        this.send('play-night reminder', playNightReminderPayload({ ...s, link: this.o.link }));
      }
    }
  }

  private send(what: string, b: WebhookBody): void {
    void this.o.post(b).then(
      (r) => this.o.log(r.ok ? `[alerts] ${what} posted` : `[alerts] ${what} not delivered: HTTP ${r.status}`),
      (e: unknown) => this.o.log(`[alerts] ${what} not delivered: ${(e as Error)?.name === 'TimeoutError' ? 'no answer' : 'network error'}`),
    );
  }
}
