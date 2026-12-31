// Issue #82: lobby alerts (LOBBY_WEBHOOK_URL, server/lobbyAlerts.ts): a Discord-compatible post
// when a quick-play room waits for pilots, at most once per 15 minutes, and a reminder 30 minutes
// before each play night. The desk is given a fake post and a clock: no network here.
// Through GameServer (and "unset = nothing posted"): tests/presenceCountsServer.test.ts.

import { describe, expect, it } from 'vitest';
import { LOBBY_ALERT_GAP_MS, LobbyAlerts, lobbyAlertPayload, lobbyAlertsFrom, playNightReminderPayload, PLAY_NIGHT_REMINDER_MS, webhookLink, type WebhookBody } from '../server/lobbyAlerts';
import { parsePlayNights } from '../src/shared/net/playNights';

const LINK = 'https://game.example.com/?lobby=quick';

function desk(o: { schedule?: string; link?: string | null; fail?: boolean } = {}): { alerts: LobbyAlerts; posts: WebhookBody[]; logs: string[] } {
  const posts: WebhookBody[] = [];
  const logs: string[] = [];
  const parsed = o.schedule ? parsePlayNights(o.schedule) : null;
  const alerts = new LobbyAlerts({
    post: async (body) => {
      posts.push(body);
      return o.fail ? { ok: false, status: 429 } : { ok: true, status: 204 };
    },
    link: o.link === undefined ? LINK : o.link,
    schedule: parsed?.ok ? parsed.schedule : null,
    log: (s) => logs.push(s),
  });
  return { alerts, posts, logs };
}

const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

describe('the posts (issue #82)', () => {
  it('a waiting quick-play room: the seats taken and the quick-play link, nothing else', () => {
    const p = lobbyAlertPayload({ humans: 2, seats: 10, link: LINK });
    expect(p.content).toBe('A quick-play room is waiting (2/10). Join: <https://game.example.com/?lobby=quick>');
    // Discord-compatible, and never pings anyone.
    expect(p.username).toBe('BOLTYARD');
    expect(p.allowed_mentions).toEqual({ parse: [] });
    expect(lobbyAlertPayload({ humans: 1, seats: 10, link: null }).content).toBe('A quick-play room is waiting (1/10) on the BOLTYARD server.');
  });

  it('the play-night reminder gives the time as a Discord timestamp, shown in each reader\'s own time', () => {
    const start = Date.UTC(2026, 10, 20, 18, 0);
    const p = playNightReminderPayload({ start, end: start + 3 * 3600_000, link: LINK });
    expect(p.content).toBe(`Play night starts <t:${start / 1000}:R> (<t:${start / 1000}:t>–<t:${start / 1000 + 10800}:t> your time). Join: <https://game.example.com/?lobby=quick>`);
  });

  it('the link is the game page\'s origin with ?lobby=quick: a query or path (a code pasted in) is dropped, only https', () => {
    expect(webhookLink(['https://game.example.com'])).toBe(LINK);
    expect(webhookLink(['http://localhost:8080', 'https://Game.Example.com/?code=SECRET#x'])).toBe(LINK);
    expect(webhookLink(['*'])).toBeNull();
    expect(webhookLink(['http://game.example.com'])).toBeNull();
    expect(webhookLink([])).toBeNull();
  });
});

describe('lobbyAlertsFrom: the server\'s settings (issue #82)', () => {
  const calls: { url: string; init: RequestInit }[] = [];
  const fakeFetch = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(null, { status: 204 });
  }) as unknown as typeof fetch;

  it('LOBBY_WEBHOOK_URL unset: no desk at all, so nothing is ever posted', async () => {
    calls.length = 0;
    expect(lobbyAlertsFrom({ lobbyWebhookUrl: undefined, allowedOrigins: ['https://game.example.com'], playNights: null }, { fetch: fakeFetch, log: () => undefined })).toBeNull();
    expect(calls).toEqual([]);
  });

  it('set: posts JSON to that address, with the link from ALLOWED_ORIGINS', async () => {
    calls.length = 0;
    const a = lobbyAlertsFrom({ lobbyWebhookUrl: 'https://discord.com/api/webhooks/1/abc', allowedOrigins: ['https://game.example.com'], playNights: null }, { fetch: fakeFetch, log: () => undefined });
    a!.observe({ humans: 2, seats: 10 }, Date.UTC(2026, 10, 16, 12, 0));
    await settle();
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('https://discord.com/api/webhooks/1/abc');
    expect(calls[0]!.init.method).toBe('POST');
    expect((calls[0]!.init.headers as Record<string, string>)['content-type']).toBe('application/json');
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual(lobbyAlertPayload({ humans: 2, seats: 10, link: LINK }));
  });
});

describe('LobbyAlerts (issue #82)', () => {
  const t0 = Date.UTC(2026, 10, 16, 12, 0);

  it('posts when a quick-play room waits for pilots, at most once per 15 minutes', async () => {
    const { alerts, posts } = desk();
    alerts.observe(null, t0);
    expect(posts).toEqual([]);
    alerts.observe({ humans: 1, seats: 10 }, t0);
    await settle();
    expect(posts.map((p) => p.content)).toEqual(['A quick-play room is waiting (1/10). Join: <https://game.example.com/?lobby=quick>']);
    alerts.observe({ humans: 2, seats: 10 }, t0 + 60_000);
    alerts.observe({ humans: 1, seats: 10 }, t0 + LOBBY_ALERT_GAP_MS - 1);
    await settle();
    expect(posts).toHaveLength(1);
    alerts.observe({ humans: 3, seats: 10 }, t0 + LOBBY_ALERT_GAP_MS);
    await settle();
    expect(posts.map((p) => p.content)).toEqual(['A quick-play room is waiting (1/10). Join: <https://game.example.com/?lobby=quick>', 'A quick-play room is waiting (3/10). Join: <https://game.example.com/?lobby=quick>']);
  });

  it('a room nobody visible waits in (no humans counted) is not posted', async () => {
    const { alerts, posts } = desk();
    alerts.observe({ humans: 0, seats: 10 }, t0);
    await settle();
    expect(posts).toEqual([]);
  });

  it('a failed post counts against the limit too (no hammering), and is logged without the address', async () => {
    const { alerts, posts, logs } = desk({ fail: true });
    alerts.observe({ humans: 1, seats: 10 }, t0);
    await settle();
    alerts.observe({ humans: 1, seats: 10 }, t0 + 1000);
    await settle();
    expect(posts).toHaveLength(1);
    expect(logs.join('\n')).toMatch(/HTTP 429/);
    expect(logs.join('\n')).not.toMatch(/https?:\/\//);
  });

  it('reminds once, 30 minutes before each play night', async () => {
    const { alerts, posts } = desk({ schedule: 'Fri 20:00-23:00 Europe/Sofia' });
    const start = Date.UTC(2026, 10, 20, 18, 0);
    alerts.observe(null, t0);
    alerts.observe(null, start - PLAY_NIGHT_REMINDER_MS - 1);
    await settle();
    expect(posts).toEqual([]);
    alerts.observe(null, start - PLAY_NIGHT_REMINDER_MS);
    alerts.observe(null, start - 60_000);
    alerts.observe(null, start + 60_000); // on now: no more reminders
    await settle();
    expect(posts.map((p) => p.content)).toEqual([playNightReminderPayload({ start, end: start + 3 * 3600_000, link: LINK }).content]);
    // Next week's session gets its own reminder.
    alerts.observe(null, start + 7 * 86_400_000 - 10 * 60_000);
    await settle();
    expect(posts).toHaveLength(2);
  });

  it('a lobby alert and a reminder do not hold each other back', async () => {
    const { alerts, posts } = desk({ schedule: 'Fri 20:00-23:00 Europe/Sofia' });
    const start = Date.UTC(2026, 10, 20, 18, 0);
    alerts.observe({ humans: 1, seats: 10 }, start - 20 * 60_000);
    await settle();
    expect(posts).toHaveLength(2);
  });

  it('no schedule: no reminders, ever', async () => {
    const { alerts, posts } = desk();
    for (let t = t0; t < t0 + 8 * 86_400_000; t += 10 * 60_000) alerts.observe(null, t);
    await settle();
    expect(posts).toEqual([]);
  });
});
