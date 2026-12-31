// Issue #52: the watchdog that a scheduled task runs every minute on the Windows host. It reads
// /healthz and /metrics over 127.0.0.1 and decides what to tell the owner: an alert line in its
// log (and, only if the owner set ALERT_WEBHOOK_URL, a Discord message). The decisions are pure.

import { describe, expect, it } from 'vitest';
import { alertLine, decide, DEFAULT_LIMITS, emptyState, limitsFromEnv, parsePrometheus, readState, webhookFailure, webhookRequest, type Observation, type WatchEvent, type WatchState } from '../server/watchdogRules';

const MIN = 60_000;
const healthy = { status: 200, body: '{"ok":true,"uptimeS":100,"draining":false,"rooms":1,"clients":3}' };
const goodMetrics = { status: 200, body: 'nodejs_eventloop_lag_p99_seconds 0.012\nnodejs_heap_size_used_bytes 50000000\nnodejs_heap_size_limit_bytes 335544320\n' };
const up: Observation = { health: healthy, metrics: goodMetrics, publicHealth: null };
const refused: Observation = { health: { error: 'connection refused' }, metrics: { error: 'connection refused' }, publicHealth: null };

/** Runs the watchdog over a list of observations, one a minute; the events of each run. */
function runs(obs: Observation[], start: WatchState = emptyState(), t0 = 1_000_000): { events: WatchEvent[][]; state: WatchState } {
  let state = start;
  const events: WatchEvent[][] = [];
  obs.forEach((o, i) => {
    const r = decide(state, o, t0 + i * MIN, DEFAULT_LIMITS);
    state = r.state;
    events.push(r.events);
  });
  return { events, state };
}

describe('the watchdog: is the game server up?', () => {
  it('one failed check is a restart, not an alert; the second in a row is', () => {
    const { events } = runs([up, refused, refused]);
    expect(events[0]).toEqual([]);
    expect(events[1]).toEqual([]);
    expect(events[2]).toEqual([{ level: 'ALERT', check: 'down', message: 'the game server does not answer on /healthz: connection refused (2 checks in a row)' }]);
  });

  it('stays quiet while it stays down, says so again after an hour, and says when it is back', () => {
    const obs = [refused, refused, ...Array.from({ length: 59 }, () => refused), refused, up];
    const { events } = runs(obs);
    expect(events[1]).toHaveLength(1);
    expect(events.slice(2, 61).flat()).toEqual([]);
    expect(events[61]).toEqual([{ level: 'STILL', check: 'down', message: 'the game server does not answer on /healthz: connection refused (down for 61 min)' }]);
    expect(events[62]).toEqual([{ level: 'RECOVERED', check: 'down', message: 'the game server answers again (it was down for 62 min)' }]);
  });

  it('503 (stopping) and an answer that is not ok count as down', () => {
    const stopping: Observation = { ...up, health: { status: 503, body: '{"ok":false}' } };
    expect(runs([stopping, stopping]).events[1]).toEqual([{ level: 'ALERT', check: 'down', message: 'the game server does not answer on /healthz: HTTP 503 (2 checks in a row)' }]);
    const odd: Observation = { ...up, health: { status: 200, body: 'hello' } };
    expect(runs([odd, odd]).events[1]![0]!.message).toBe('the game server does not answer on /healthz: not a health answer (2 checks in a row)');
  });

  it('draining before an update is not down', () => {
    const draining: Observation = { ...up, health: { status: 200, body: '{"ok":true,"draining":true,"rooms":0,"clients":0}' } };
    expect(runs([draining, draining, draining]).events.flat()).toEqual([]);
  });
});

describe('the watchdog: is the game server slow?', () => {
  const withMetrics = (body: string): Observation => ({ ...up, metrics: { status: 200, body } });
  const laggy = withMetrics('nodejs_eventloop_lag_p99_seconds 0.142\nnodejs_heap_size_used_bytes 50000000\nnodejs_heap_size_limit_bytes 335544320\n');

  it('a late event loop for three checks in a row (one is a hiccup)', () => {
    const { events } = runs([laggy, laggy, up, laggy, laggy, laggy, up]);
    expect(events.slice(0, 5).flat()).toEqual([]);
    expect(events[5]).toEqual([{ level: 'ALERT', check: 'loop', message: 'event-loop delay p99 142 ms (limit 100 ms) (3 checks in a row)' }]);
    expect(events[6]).toEqual([{ level: 'RECOVERED', check: 'loop', message: 'the event-loop delay is back under the limit (after 3 min)' }]);
  });

  it('the slowest running room over its tick budget', () => {
    const slow = withMetrics(
      [
        'nodejs_eventloop_lag_p99_seconds 0.02',
        'boltyard_room_tick_p99_seconds{room="A1",mode="tdm",map="foundry2"} 0.009',
        'boltyard_room_tick_p99_seconds{room="Q7",mode="hold",map="highmark"} 0.0213',
      ].join('\n'),
    );
    expect(runs([slow, slow, slow]).events[2]).toEqual([{ level: 'ALERT', check: 'tick', message: 'room Q7 (hold on highmark) tick p99 21.3 ms (limit 16.7 ms) (3 checks in a row)' }]);
  });

  it('a heap close to its limit', () => {
    const full = withMetrics('nodejs_eventloop_lag_p99_seconds 0.02\nnodejs_heap_size_used_bytes 304087040\nnodejs_heap_size_limit_bytes 335544320\n');
    expect(runs([full, full, full]).events[2]).toEqual([{ level: 'ALERT', check: 'memory', message: 'JavaScript heap 290 of 320 MB in use (91%, limit 85%) (3 checks in a row)' }]);
  });

  it('/metrics that cannot be read while /healthz answers', () => {
    const hidden: Observation = { ...up, metrics: { status: 404, body: 'Not found\n' } };
    expect(runs([hidden, hidden, hidden]).events[2]).toEqual([{ level: 'ALERT', check: 'metrics', message: '/metrics cannot be read: HTTP 404 (3 checks in a row)' }]);
  });

  it('while the server is down, the slow checks are not made: no recovery is claimed and their state is kept', () => {
    const { events, state } = runs([laggy, laggy, laggy, refused]);
    expect(events[2]![0]!.check).toBe('loop');
    expect(events[3]).toEqual([]);
    expect(state.checks.loop).toMatchObject({ active: true, bad: 3 });
  });
});

describe('the watchdog: does the game domain answer through the tunnel?', () => {
  const tunnelDown: Observation = { ...up, publicHealth: { status: 502, body: 'Bad gateway' } };
  it('alerted after two checks in a row when the server itself is fine', () => {
    const { events } = runs([tunnelDown, tunnelDown, { ...up, publicHealth: healthy }]);
    expect(events[1]).toEqual([{ level: 'ALERT', check: 'tunnel', message: 'the game domain does not answer through the tunnel: HTTP 502 (2 checks in a row)' }]);
    expect(events[2]).toEqual([{ level: 'RECOVERED', check: 'tunnel', message: 'the game domain answers again through the tunnel (it was down for 2 min)' }]);
  });

  it('not checked when the server itself is down (that alert says it all)', () => {
    const bothDown: Observation = { ...refused, publicHealth: { status: 502, body: '' } };
    expect(runs([bothDown, bothDown]).events[1]!.map((e) => e.check)).toEqual(['down']);
  });
});

describe('telling the owner', () => {
  const alert: WatchEvent = { level: 'ALERT', check: 'down', message: 'the game server does not answer on /healthz: connection refused (2 checks in a row)' };
  const back: WatchEvent = { level: 'RECOVERED', check: 'down', message: 'the game server answers again (it was down for 3 min)' };

  it('one line per event in the log', () => {
    expect(alertLine(alert, new Date(Date.UTC(2026, 10, 15, 4, 5, 6)))).toBe('2026-11-15T04:05:06.000Z ALERT down: the game server does not answer on /healthz: connection refused (2 checks in a row)');
  });

  it('a Discord webhook only when the owner set an https:// ALERT_WEBHOOK_URL', () => {
    expect(webhookRequest(undefined, [alert], 'PC1')).toBeNull();
    expect(webhookRequest('', [alert], 'PC1')).toBeNull();
    expect(webhookRequest('http://discord.com/api/webhooks/1/abc', [alert], 'PC1')).toBeNull();
    expect(webhookRequest('not a url', [alert], 'PC1')).toBeNull();
    expect(webhookRequest('https://discord.com/api/webhooks/1/abc', [], 'PC1')).toBeNull();
    const r = webhookRequest('https://discord.com/api/webhooks/1/abc', [alert, back], 'PC1')!;
    expect(r.url).toBe('https://discord.com/api/webhooks/1/abc');
    expect(JSON.parse(r.body)).toEqual({
      username: 'BOLTYARD watchdog',
      content: 'PC1: ALERT down: the game server does not answer on /healthz: connection refused (2 checks in a row)\nPC1: RECOVERED down: the game server answers again (it was down for 3 min)',
      allowed_mentions: { parse: [] },
    });
  });

  it('a long message is cut to what Discord takes', () => {
    const long: WatchEvent = { ...alert, message: 'x'.repeat(5000) };
    expect((JSON.parse(webhookRequest('https://discord.com/api/webhooks/1/abc', [long], 'PC1')!.body) as { content: string }).content.length).toBeLessThanOrEqual(2000);
  });

  it('what a failed post says never holds the webhook address (it is a secret)', () => {
    const url = 'https://discord.com/api/webhooks/123/s3cr3t-token';
    const err = Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error(`getaddrinfo ENOTFOUND for ${url}`), { code: 'ENOTFOUND' }) });
    expect(webhookFailure(err)).toBe('ENOTFOUND');
    expect(webhookFailure(new Error(`bad ${url}`))).toBe('Error');
    expect(webhookFailure({ status: 404 })).toBe('HTTP 404');
    expect(webhookFailure({ name: url, code: url })).toBe('error');
  });
});

describe('the state kept between runs', () => {
  it('read back as written; a missing, broken or foreign file starts afresh', () => {
    const { state } = runs([refused, refused]);
    expect(readState(JSON.stringify(state))).toEqual(state);
    expect(readState(null)).toEqual(emptyState());
    expect(readState('{"v":1,"checks":')).toEqual(emptyState());
    expect(readState('{"v":2,"checks":{}}')).toEqual(emptyState());
    expect(readState('{"v":1,"checks":{"down":{"bad":"x"}}}')).toEqual(emptyState());
  });
});

describe('the owner’s limits (watchdog.cmd)', () => {
  it('read from the environment, the defaults for anything unset or unreadable', () => {
    expect(limitsFromEnv({})).toEqual(DEFAULT_LIMITS);
    expect(DEFAULT_LIMITS).toEqual({ downAfter: 2, slowAfter: 3, repeatMs: 3_600_000, loopLagP99Ms: 100, roomTickP99Ms: 16.7, heapShare: 0.85 });
    expect(
      limitsFromEnv({ WATCHDOG_DOWN_AFTER: '3', WATCHDOG_SLOW_AFTER: '5', WATCHDOG_REPEAT_MINUTES: '30', WATCHDOG_LOOP_P99_MS: '60', WATCHDOG_TICK_P99_MS: '12.5', WATCHDOG_HEAP_SHARE: '0.9' }),
    ).toEqual({ downAfter: 3, slowAfter: 5, repeatMs: 1_800_000, loopLagP99Ms: 60, roomTickP99Ms: 12.5, heapShare: 0.9 });
    expect(limitsFromEnv({ WATCHDOG_DOWN_AFTER: '0', WATCHDOG_HEAP_SHARE: '7', WATCHDOG_LOOP_P99_MS: 'soon' })).toEqual({ ...DEFAULT_LIMITS, downAfter: 1, heapShare: 1 });
  });
});

describe('reading the /metrics text', () => {
  it('samples with their labels and values; help, type and blank lines skipped', () => {
    const text = [
      '# HELP nodejs_eventloop_lag_p99_seconds Event-loop delay.',
      '# TYPE nodejs_eventloop_lag_p99_seconds gauge',
      'nodejs_eventloop_lag_p99_seconds 0.021',
      '',
      'boltyard_room_tick_p99_seconds{room="Q7",mode="tdm",map="highmark"} 0.008',
      'boltyard_room_tick_p99_seconds{room="a\\"b\\\\c\\nd,e",mode="x",map="y"} 1e-3',
      'boltyard_x NaN',
      'garbage line',
    ].join('\n');
    expect(parsePrometheus(text)).toEqual([
      { name: 'nodejs_eventloop_lag_p99_seconds', labels: {}, value: 0.021 },
      { name: 'boltyard_room_tick_p99_seconds', labels: { room: 'Q7', mode: 'tdm', map: 'highmark' }, value: 0.008 },
      { name: 'boltyard_room_tick_p99_seconds', labels: { room: 'a"b\\c\nd,e', mode: 'x', map: 'y' }, value: 0.001 },
      { name: 'boltyard_x', labels: {}, value: NaN },
    ]);
  });
});
