// Issue #26: what the battle's connection banner says. Pure (no DOM, no socket, no clock of its
// own): Game gathers the facts each frame from the match driver (snapshot gaps, round trip,
// socket, autopilot, close code) and from its reconnect run, and draws the answer
// (ConnectionBannerView).

import { ALREADY_CONNECTED_CODE, SEAT_REPLACED_CLOSE, SEAT_REPLACED_MESSAGE } from '../../shared/net/protocol';

/** No snapshot for longer than this (ms) and the connection is called unstable. */
export const UNSTABLE_MS = 500;
/** ...and kept up this long (ms) after snapshots resume, so a stuttering stream does not make it flicker. */
export const UNSTABLE_HOLD_MS = 1000;
/** A round trip this long (ms) or longer is called unstable too: every hit lands that late. */
export const SLOW_RTT_MS = 400;

/** What the connection is doing right now. */
export interface ConnectionFacts {
  socket: 'open' | 'closed';
  /** How the socket closed (null while open, or when this client dropped it itself). */
  closeCode: number | null;
  /** Milliseconds since the last snapshot arrived; null before the first. */
  msSinceSnapshot: number | null;
  /** The last stall (a wait of over 150 ms between snapshots): when it ended (ms ago) and how long it was (ms). */
  lastStall: { endedMsAgo: number; gapMs: number } | null;
  /** Latest round trip (ms); null before the first. */
  rttMs: number | null;
  /** A bot flies the local robot (the pilot was idle, issue #25). */
  autopilot: boolean;
  /** The reconnect attempt under way (1-based) and how many there are; null when none is. */
  retry: { attempt: number; of: number } | null;
  /** Milliseconds left to rejoin the battle (0 = the window has closed or there is none). */
  msLeft: number;
}

/**
 * What the banner says:
 *  none          nothing to say
 *  unstable      snapshots are late (stalledMs: for how long, 0 once they flow again) or the round trip is long
 *  autopilot     a bot flies the robot (the pilot was idle): moving takes it back
 *  reconnecting  the socket closed; reconnect attempt `attempt` of `of` is under way
 *  lost          the socket closed and no attempt is under way: Rejoin battle while msLeft lasts
 *  replaced      another tab or device took the robot (close code 4000): this page lets go, no retry
 *  gone          closed and the rejoin window is over: bots finish the battle offline
 */
export type ConnectionBanner =
  | { kind: 'none' }
  | { kind: 'unstable'; stalledMs: number; rttMs: number | null }
  | { kind: 'autopilot' }
  | { kind: 'reconnecting'; attempt: number; of: number; msLeft: number }
  | { kind: 'lost'; msLeft: number }
  | { kind: 'replaced' }
  | { kind: 'gone' };

export function connectionBanner(f: ConnectionFacts): ConnectionBanner {
  if (f.socket === 'closed') {
    if (f.closeCode === SEAT_REPLACED_CLOSE) return { kind: 'replaced' };
    if (f.msLeft <= 0) return { kind: 'gone' };
    return f.retry ? { kind: 'reconnecting', attempt: f.retry.attempt, of: f.retry.of, msLeft: f.msLeft } : { kind: 'lost', msLeft: f.msLeft };
  }
  const gap = f.msSinceSnapshot;
  if (gap !== null && gap > UNSTABLE_MS) return { kind: 'unstable', stalledMs: gap, rttMs: f.rttMs };
  const s = f.lastStall;
  const justStalled = !!s && s.gapMs > UNSTABLE_MS && s.endedMsAgo < UNSTABLE_HOLD_MS;
  if (justStalled || (f.rttMs !== null && f.rttMs >= SLOW_RTT_MS)) return { kind: 'unstable', stalledMs: 0, rttMs: f.rttMs };
  return f.autopilot ? { kind: 'autopilot' } : { kind: 'none' };
}

/**
 * Close codes worth reconnecting after by itself: the network dropped (1006, no close frame),
 * closed without a status (1005), going away (1001), a server restart (1012), a bad gateway
 * (1014), and null, this client's own drop of a silent socket. Never SEAT_REPLACED_CLOSE (4000:
 * another tab took the robot, and two tabs would take it from each other in turn), nor a
 * deliberate close (1000: the room ended), a refusal (1008), a room that failed (1011) or "try
 * again later" (1013, which the IANA registry says to retry on the user's action).
 */
const RETRY_CLOSE_CODES: ReadonlySet<number> = new Set([1001, 1005, 1006, 1012, 1014]);

export function canAutoRetry(closeCode: number | null): boolean {
  return closeCode === null || RETRY_CLOSE_CODES.has(closeCode);
}

/**
 * Issue #127: a server refusal (`error` code) worth another attempt by itself. Only "already
 * connected": a signed-in pilot's dropped socket is still held by the server until it has been
 * silent a few seconds, after which the next attempt replaces it. Every other refusal stands.
 */
export function retryableRefusal(code: string): boolean {
  return code === ALREADY_CONNECTED_CODE;
}

/** An open socket that has brought no snapshot for this long (ms) is given up and reconnected; the server drops a silent one after 15 s. */
export const GIVE_UP_SOCKET_MS = 8000;

export function socketGivenUp(msSinceSnapshot: number | null): boolean {
  return msSinceSnapshot !== null && msSinceSnapshot >= GIVE_UP_SOCKET_MS;
}

/** In battle: the waits (ms) before each reconnect attempt. 15 to 22 s in all with the jitter, plus up to 5 s per attempt, inside the 60 s rejoin window. */
export const BATTLE_RETRY_MS: readonly number[] = [500, 1000, 2000, 4000, 8000];
/** In the lobby: the waits (ms) before each attempt; the last comes at least 11 s after the drop, so a server back within 10 s is found. */
export const LOBBY_RETRY_MS: readonly number[] = [1000, 3000, 7000];
/**
 * Each wait is lengthened by up to this fraction at random (jitter), so clients dropped together
 * do not all come back at once. Never shortened: the plan's times are the earliest an attempt
 * comes, which keeps the lobby's last attempt after the 10 s a restarting server may take.
 */
const JITTER = 0.4;

/**
 * A bounded run of reconnect attempts with backoff. No clock or timer of its own: the caller asks
 * `due(now)` (each frame, or from a timer) and reports how the attempt went. One attempt at a time.
 */
export class RetryRun {
  private started = 0;
  private dueAt: number | null;
  private busy = false;
  private stopped = false;

  constructor(
    private readonly plan: readonly number[],
    startedAt: number,
    private readonly random: () => number = Math.random,
  ) {
    this.dueAt = plan.length ? startedAt + this.wait(0) : null;
    if (!plan.length) this.stopped = true;
  }

  private wait(i: number): number {
    return Math.round(this.plan[i]! * (1 + JITTER * this.random()));
  }

  /** True when the next attempt should start now (it then counts as under way). */
  due(now: number): boolean {
    if (this.stopped || this.busy || this.dueAt === null || now < this.dueAt) return false;
    this.started++;
    this.busy = true;
    this.dueAt = null;
    return true;
  }

  /** The attempt under way failed; `final`: an answer that will not change (a refusal), so no more attempts. */
  failed(now: number, final = false): void {
    this.busy = false;
    if (final || this.started >= this.plan.length) {
      this.stopped = true;
      return;
    }
    this.dueAt = now + this.wait(this.started);
  }

  /** The browser says the network is back (`online`): the waiting attempt starts at once. */
  hurry(now: number): void {
    if (this.dueAt !== null) this.dueAt = Math.min(this.dueAt, now);
  }

  /** The attempt under way got through: the run is over. */
  succeeded(): void {
    this.busy = false;
    this.stopped = true;
  }

  /** No attempt is under way and none will come. */
  get exhausted(): boolean {
    return this.stopped;
  }

  /** How many attempts have been made. */
  get tried(): number {
    return this.started;
  }

  /** The attempt under way, or the next one while waiting for it (what "Reconnecting… attempt n of N" shows); null once the run is over. */
  get progress(): { attempt: number; of: number } | null {
    if (this.stopped) return null;
    return { attempt: this.busy ? this.started : this.started + 1, of: this.plan.length };
  }

  /** Milliseconds until the next attempt; null when none will come or one is under way. */
  msUntilNext(now: number): number | null {
    return this.dueAt === null ? null : Math.max(0, this.dueAt - now);
  }
}

/** A button on the banner: Rejoin battle (another attempt) or back to the garage (the seat is kept for the window). */
export type BannerAction = 'rejoin' | 'garage';

/** The banner as words: a headline, a detail line, its colour, a spinner, and its buttons. */
export interface BannerCopy {
  text: string;
  detail: string;
  tone: 'info' | 'warn' | 'bad';
  spinner: boolean;
  actions: BannerAction[];
}

/** Whole seconds left, rounded up (a countdown never shows 0 while there is time). */
const secsLeft = (ms: number): number => Math.ceil(ms / 1000);

/** What the banner says for each state; null hides it. */
export function bannerCopy(b: ConnectionBanner): BannerCopy | null {
  const copy = (text: string, detail: string, tone: BannerCopy['tone'], spinner = false, actions: BannerAction[] = []): BannerCopy => ({ text, detail, tone, spinner, actions });
  switch (b.kind) {
    case 'none':
    case 'gone':
      return null;
    case 'unstable': {
      if (b.stalledMs >= 1000) return copy('Connection unstable…', `Waiting for the server · ${Math.floor(b.stalledMs / 1000)} s`, 'warn', true);
      return copy('Connection unstable…', b.stalledMs === 0 && b.rttMs !== null && b.rttMs >= SLOW_RTT_MS ? `Ping ${Math.round(b.rttMs)} ms` : '', 'warn');
    }
    case 'autopilot':
      return copy('A bot is flying your robot', 'Move or shoot to take it back', 'warn');
    case 'reconnecting':
      return copy(`Reconnecting… attempt ${b.attempt} of ${b.of}`, `A bot flies your robot meanwhile · ${secsLeft(b.msLeft)} s left to rejoin`, 'bad', true, ['garage']);
    case 'lost':
      return copy('Connection lost', `A bot flies your robot until you rejoin · ${secsLeft(b.msLeft)} s left`, 'bad', false, ['rejoin', 'garage']);
    case 'replaced':
      return copy(SEAT_REPLACED_MESSAGE, '', 'info', false, ['garage']);
  }
}

/** The garage's Rejoin battle button, counting down: "Rejoin battle · 48 s", "Rejoin battle · 1:05". */
export function rejoinLabel(msLeft: number): string {
  const s = secsLeft(msLeft);
  return `Rejoin battle · ${s < 60 ? `${s} s` : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`}`;
}
