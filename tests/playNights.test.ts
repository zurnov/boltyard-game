// Issue #82: play nights (PLAY_NIGHTS), the pure schedule in src/shared/net/playNights.ts: parsed
// from the operator's text, the next session worked out in its IANA time zone (summer time
// included), "on now", the quick-play countdown it extends, and the garage's line in local time.

import { describe, expect, it } from 'vitest';
import { nextPlayNight, parsePlayNights, playNightLabel, PLAY_NIGHT_LOBBY_MS, quickLobbyMs, readPlayNight, type PlayNightSchedule } from '../src/shared/net/playNights';

const OWNER = 'Fri 20:00-23:00 Europe/Sofia';

function schedule(text: string): PlayNightSchedule {
  const r = parsePlayNights(text);
  if (!r.ok) throw new Error(r.error);
  return r.schedule;
}

describe('parsePlayNights (issue #82)', () => {
  it("reads the owner's weekly session and a list of them", () => {
    expect(parsePlayNights(OWNER)).toEqual({ ok: true, schedule: [{ day: 5, start: 20 * 60, end: 23 * 60, zone: 'Europe/Sofia' }] });
    expect(parsePlayNights(' fri 20:00-23:00 Europe/Sofia ; Sunday 18:30-21:00 America/New_York ;')).toEqual({
      ok: true,
      schedule: [
        { day: 5, start: 1200, end: 1380, zone: 'Europe/Sofia' },
        { day: 0, start: 1110, end: 1260, zone: 'America/New_York' },
      ],
    });
  });

  it('refuses what it cannot read, saying which part', () => {
    for (const bad of ['', 'Fri 20:00-23:00', 'Fry 20:00-23:00 Europe/Sofia', 'Fri 25:00-23:00 Europe/Sofia', 'Fri 20:00-20:00 Europe/Sofia', 'Fri 20:00-23:00 Mars/Olympus', 'Fri 8pm-11pm Europe/Sofia']) {
      const r = parsePlayNights(bad);
      expect(r.ok, bad).toBe(false);
      if (!r.ok) expect(r.error.length).toBeGreaterThan(0);
    }
  });
});

describe('nextPlayNight (issue #82)', () => {
  // Monday 16 November 2026, noon UTC: Sofia is on winter time (EET, UTC+2).
  const monday = Date.UTC(2026, 10, 16, 12, 0);

  it('finds the next Friday at 20:00 Sofia time in UTC, winter time', () => {
    expect(nextPlayNight(schedule(OWNER), monday)).toEqual({ start: Date.UTC(2026, 10, 20, 18, 0), end: Date.UTC(2026, 10, 20, 21, 0) });
  });

  it('follows summer time (EEST, UTC+3)', () => {
    const july = Date.UTC(2026, 6, 1, 12, 0); // a Wednesday
    expect(nextPlayNight(schedule(OWNER), july)).toEqual({ start: Date.UTC(2026, 6, 3, 17, 0), end: Date.UTC(2026, 6, 3, 20, 0) });
  });

  it('crosses the clock change: a Sunday session on the day summer time ends', () => {
    // Summer time ends on Sunday 25 October 2026 at 04:00 EEST; the session that evening is on EET.
    const friday = Date.UTC(2026, 9, 23, 12, 0);
    expect(nextPlayNight(schedule('Sun 18:00-21:00 Europe/Sofia'), friday)).toEqual({ start: Date.UTC(2026, 9, 25, 16, 0), end: Date.UTC(2026, 9, 25, 19, 0) });
  });

  it('gives the session on now until it ends, then next week', () => {
    const s = schedule(OWNER);
    const fri = { start: Date.UTC(2026, 10, 20, 18, 0), end: Date.UTC(2026, 10, 20, 21, 0) };
    expect(nextPlayNight(s, Date.UTC(2026, 10, 20, 18, 0))).toEqual(fri);
    expect(nextPlayNight(s, Date.UTC(2026, 10, 20, 20, 59))).toEqual(fri);
    expect(nextPlayNight(s, Date.UTC(2026, 10, 20, 21, 0))).toEqual({ start: Date.UTC(2026, 10, 27, 18, 0), end: Date.UTC(2026, 10, 27, 21, 0) });
  });

  it('a session past midnight ends the next day, and is still on after midnight', () => {
    const s = schedule('Sat 22:00-01:00 Europe/Sofia');
    const sat = { start: Date.UTC(2026, 10, 21, 20, 0), end: Date.UTC(2026, 10, 21, 23, 0) };
    expect(nextPlayNight(s, monday)).toEqual(sat);
    expect(nextPlayNight(s, Date.UTC(2026, 10, 21, 22, 30))).toEqual(sat); // 00:30 Sunday in Sofia
  });

  it('picks the soonest of several sessions', () => {
    const s = schedule('Fri 20:00-23:00 Europe/Sofia; Tue 19:00-21:00 Europe/Sofia');
    expect(nextPlayNight(s, monday)).toEqual({ start: Date.UTC(2026, 10, 17, 17, 0), end: Date.UTC(2026, 10, 17, 19, 0) });
  });

  it('none without a schedule', () => {
    expect(nextPlayNight([], monday)).toBeNull();
  });
});

describe('quickLobbyMs (issue #82)', () => {
  it('waits 60 s during a play night while fewer than 4 humans are queued, else the usual countdown', () => {
    expect(PLAY_NIGHT_LOBBY_MS).toBe(60_000);
    expect(quickLobbyMs(20_000, { playNight: true, humans: 1 })).toBe(60_000);
    expect(quickLobbyMs(20_000, { playNight: true, humans: 3 })).toBe(60_000);
    expect(quickLobbyMs(20_000, { playNight: true, humans: 4 })).toBe(20_000);
    expect(quickLobbyMs(20_000, { playNight: false, humans: 1 })).toBe(20_000);
    // An operator's longer LOBBY_SECONDS is never shortened.
    expect(quickLobbyMs(90_000, { playNight: true, humans: 1 })).toBe(90_000);
  });
});

describe('the garage line in the player\'s own time (issue #82)', () => {
  const fri = { start: Date.UTC(2026, 10, 20, 18, 0), end: Date.UTC(2026, 10, 20, 21, 0) };

  it('shows the next session in local time', () => {
    const london = playNightLabel(fri, Date.UTC(2026, 10, 16, 12, 0), { timeZone: 'Europe/London', locale: 'en-GB' });
    expect(london).toMatch(/^Next play night: /);
    expect(london).toMatch(/Fri/);
    expect(london).toMatch(/18:00/);
    expect(london).toMatch(/21:00/);
    const tokyo = playNightLabel(fri, Date.UTC(2026, 10, 16, 12, 0), { timeZone: 'Asia/Tokyo', locale: 'en-GB' });
    expect(tokyo).toMatch(/Sat/);
    expect(tokyo).toMatch(/03:00/);
  });

  it('says when one is on now', () => {
    const on = playNightLabel(fri, Date.UTC(2026, 10, 20, 19, 0), { timeZone: 'Europe/London', locale: 'en-GB' });
    expect(on).toMatch(/^Play night on now/);
    expect(on).toMatch(/21:00/);
  });

  it("reads the server's session, well-formed only", () => {
    expect(readPlayNight(fri)).toEqual(fri);
    expect(readPlayNight({ start: fri.end, end: fri.start })).toBeNull();
    expect(readPlayNight({ start: 'x', end: 1 })).toBeNull();
    expect(readPlayNight(undefined)).toBeNull();
  });
});
