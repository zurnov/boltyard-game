// Issue #82: play nights — set weekly times when players meet, so a quiet server has a time when
// it is not quiet. Pure (no DOM, no Node; Intl only), shared by the server and the browser:
//
// - The operator sets PLAY_NIGHTS="Fri 20:00-23:00 Europe/Sofia; Sun 18:00-21:00 Europe/Sofia":
//   a weekday, a local start and end (24-hour clock; an end before the start ends the next day)
//   and an IANA time zone, so summer time moves with it. Unset = no play nights at all.
// - The server works out the session on now, else the next one, in UTC milliseconds
//   (nextPlayNight) and sends that; the browser shows it in the player's own time (playNightLabel).
// - During a session quick play's countdown waits PLAY_NIGHT_LOBBY_MS while fewer than
//   PLAY_NIGHT_QUICK_HUMANS humans are queued (quickLobbyMs), so pilots find each other before
//   the bots fill the seats.

/** One weekly session: day 0 = Sunday … 6 = Saturday; start and end in minutes after local midnight. */
export interface PlayNightRule {
  day: number;
  start: number;
  end: number;
  zone: string;
}

export type PlayNightSchedule = readonly PlayNightRule[];

/** One session, in UTC milliseconds. */
export interface PlayNightSession {
  start: number;
  end: number;
}

/** Quick play's countdown during a play night… */
export const PLAY_NIGHT_LOBBY_MS = 60_000;
/** …while fewer than this many humans are queued. */
export const PLAY_NIGHT_QUICK_HUMANS = 4;

const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const FULL_DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const DAY_MS = 86_400_000;

const formatters = new Map<string, Intl.DateTimeFormat>();

/** A formatter that gives a zone's local wall time as numbers (null: the zone is unknown). */
function zoneFormatter(zone: string): Intl.DateTimeFormat | null {
  let f = formatters.get(zone);
  if (f) return f;
  try {
    f = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
  } catch {
    return null;
  }
  formatters.set(zone, f);
  return f;
}

/** The zone's local wall time at instant `t`, as if it were UTC (ms). */
function wallTime(f: Intl.DateTimeFormat, t: number): number {
  const p: Record<string, number> = {};
  for (const x of f.formatToParts(new Date(t))) if (x.type !== 'literal') p[x.type] = Number(x.value);
  return Date.UTC(p.year!, p.month! - 1, p.day!, p.hour! % 24, p.minute!, p.second!);
}

/** The UTC instant of a local wall time (given as if UTC) in a zone. A time skipped by a clock change lands after the change (one shift later). */
function wallToUtc(f: Intl.DateTimeFormat, wall: number): number {
  let t = wall - (wallTime(f, wall) - wall);
  t = wall - (wallTime(f, t) - t);
  return t;
}

function clock(s: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(s);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  return h <= 23 && min <= 59 ? h * 60 + min : null;
}

/** The operator's PLAY_NIGHTS text as a schedule, or what is wrong with it. */
export function parsePlayNights(text: string): { ok: true; schedule: PlayNightRule[] } | { ok: false; error: string } {
  const schedule: PlayNightRule[] = [];
  for (const part of text.split(';').map((s) => s.trim()).filter(Boolean)) {
    const m = /^(\S+)\s+(\S+)-(\S+)\s+(\S+)$/.exec(part);
    if (!m) return { ok: false, error: `"${part}": write it as "Fri 20:00-23:00 Europe/Sofia"` };
    const name = m[1]!.toLowerCase();
    const day = DAYS.indexOf(name) >= 0 ? DAYS.indexOf(name) : FULL_DAYS.indexOf(name);
    if (day < 0) return { ok: false, error: `"${part}": unknown weekday "${m[1]}"` };
    const start = clock(m[2]!);
    const end = clock(m[3]!);
    if (start === null || end === null) return { ok: false, error: `"${part}": times are 24-hour, like 20:00-23:00` };
    if (start === end) return { ok: false, error: `"${part}": the session ends when it starts` };
    if (!zoneFormatter(m[4]!)) return { ok: false, error: `"${part}": unknown time zone "${m[4]}" (an IANA name, like Europe/Sofia)` };
    schedule.push({ day, start, end, zone: m[4]! });
  }
  if (!schedule.length) return { ok: false, error: 'no sessions: write them as "Fri 20:00-23:00 Europe/Sofia"' };
  return { ok: true, schedule };
}

/** The session on at `now`, else the next one to start (null: no schedule). */
export function nextPlayNight(schedule: PlayNightSchedule, now: number): PlayNightSession | null {
  let best: PlayNightSession | null = null;
  for (const r of schedule) {
    const f = zoneFormatter(r.zone);
    if (!f) continue;
    const today = Math.floor(wallTime(f, now) / DAY_MS) * DAY_MS;
    // From yesterday (a session past midnight may still be on) to a week ahead.
    for (let k = -1; k <= 7; k++) {
      const midnight = today + k * DAY_MS;
      if (new Date(midnight).getUTCDay() !== r.day) continue;
      const start = wallToUtc(f, midnight + r.start * 60_000);
      const end = wallToUtc(f, midnight + (r.end > r.start ? r.end : r.end + 24 * 60) * 60_000);
      if (end <= now) continue;
      if (!best || start < best.start) best = { start, end };
    }
  }
  return best;
}

/** Whether a session is on at `now`. */
export function playNightOn(s: PlayNightSession | null, now: number): boolean {
  return !!s && s.start <= now && now < s.end;
}

/** Quick play's countdown (ms): PLAY_NIGHT_LOBBY_MS during a play night while few humans are queued, never shorter than the usual one. */
export function quickLobbyMs(baseMs: number, o: { playNight: boolean; humans: number }): number {
  return o.playNight && o.humans < PLAY_NIGHT_QUICK_HUMANS ? Math.max(baseMs, PLAY_NIGHT_LOBBY_MS) : baseMs;
}

/** A session from the server's answer, if well-formed (the browser's check). */
export function readPlayNight(v: unknown): PlayNightSession | null {
  if (!v || typeof v !== 'object') return null;
  const { start, end } = v as Record<string, unknown>;
  if (typeof start !== 'number' || typeof end !== 'number' || !Number.isFinite(start) || !Number.isFinite(end) || end <= start || end - start > 2 * DAY_MS) return null;
  return { start, end };
}

/**
 * The Play panel's line, in the player's own time: "Next play night: Fri 20 Nov, 19:00–22:00" or
 * "Play night on now, until 22:00". `timeZone` and `locale` default to the browser's (tests set them).
 */
export function playNightLabel(s: PlayNightSession, now: number, o: { timeZone?: string; locale?: string } = {}): string {
  const tz = o.timeZone ? { timeZone: o.timeZone } : {};
  const time = new Intl.DateTimeFormat(o.locale, { ...tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const day = new Intl.DateTimeFormat(o.locale, { ...tz, weekday: 'short', day: 'numeric', month: 'short' });
  if (playNightOn(s, now)) return `Play night on now, until ${time.format(s.end)}`;
  return `Next play night: ${day.format(s.start)}, ${time.format(s.start)}–${time.format(s.end)}`;
}
