// Issue #122 (parties 3/6, "party survives drops and tabs"): how the garage's party connection
// (PartyLink) comes back after a drop or a reload. The server keeps a dropped member `away` for
// 5 minutes and re-attaches them at their next party hello (by account, or by the guest party
// token), so this side only has to:
//   - remember, per tab (sessionStorage), that it is in a party: the server's boot id and whether
//     it led; never the party code. A reload reconnects when it finds this.
//   - read the first answer after coming back (resumeAnswer): still in, or ended (a new boot id:
//     the server restarted, parties are memory only; the same one: the grace ran out).
//   - tell a drop worth retrying from one that ends the party (partyClosed): 4000 (another tab or
//     device took it) is never retried, nor a restart, nor a refusal; a drained server (#50) is.
//   - retry with backoff (PartyRetry, connectionState's RetryRun on timers) for about the grace.
// Pure apart from the Storage and timers passed in.

import { SEAT_REPLACED_CLOSE, SERVER_UPDATING_CODE } from '../../shared/net/protocol';
import type { PartyView } from '../../shared/net/party';
import { canAutoRetry, RetryRun } from './connectionState';

/**
 * The waits (ms) before each party reconnect attempt: quick at first (a Wi-Fi blip), then every
 * 30 s. The last is due 270.5 s after the drop before jitter, inside the server's 5-minute grace.
 */
export const PARTY_RETRY_MS: readonly number[] = [500, 1000, 2000, 4000, 8000, 15_000, 30_000, 30_000, 30_000, 30_000, 30_000, 30_000, 30_000, 30_000];
/** A party socket that has heard nothing this long (a ping goes every 25 s and is answered) is given up and reconnected. */
export const PARTY_SILENT_MS = 40_000;

const KEY = 'boltyard.party';

/** What a tab remembers about the party it is in. */
export interface RememberedParty {
  /** The server run the party lives in (PartyDesk.boot). */
  boot: string;
  /** Whether this pilot led it (a leader whose party ended is offered "Make a new party"). */
  lead: boolean;
}

export function readParty(storage: Storage | null): RememberedParty | null {
  try {
    const raw = storage?.getItem(KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<RememberedParty>;
    return typeof v.boot === 'string' && typeof v.lead === 'boolean' ? { boot: v.boot, lead: v.lead } : null;
  } catch {
    return null;
  }
}

export function rememberParty(storage: Storage | null, r: RememberedParty): void {
  try {
    storage?.setItem(KEY, JSON.stringify({ boot: r.boot, lead: r.lead }));
  } catch {
    /* storage blocked: a reload will not find the party */
  }
}

export function forgetParty(storage: Storage | null): void {
  try {
    storage?.removeItem(KEY);
  } catch {
    /* storage blocked */
  }
}

export const PARTY_RESTARTED_TEXT = 'Your party ended (server restarted)';
export const PARTY_AWAY_ENDED_TEXT = 'Your party ended while you were away';

export type ResumeAnswer = { kind: 'in' } | { kind: 'ended'; text: string; wasLeader: boolean } | { kind: 'none' };

/** The first `party` answer after a reload or reconnect, against what the tab remembered. */
export function resumeAnswer(remembered: RememberedParty | null, reply: { view: PartyView | null; boot?: string }): ResumeAnswer {
  if (reply.view) return { kind: 'in' };
  if (!remembered) return { kind: 'none' };
  const restarted = reply.boot !== undefined && reply.boot !== remembered.boot;
  return { kind: 'ended', text: restarted ? PARTY_RESTARTED_TEXT : PARTY_AWAY_ENDED_TEXT, wasLeader: remembered.lead };
}

/**
 * What a closed party socket means:
 *  retry      the network dropped while in a party, or a drained server let it go: reconnect (the server keeps the place)
 *  moved      another tab or device took the party (close 4000): let go, never retry
 *  restarted  the server is restarting: the party is over
 *  over       a refusal, or not in a party: nothing to come back to
 */
export type PartyClose = 'retry' | 'moved' | 'restarted' | 'over';

export function partyClosed(f: { closeCode: number | null; refusal: string | null; inParty: boolean }): PartyClose {
  if (f.closeCode === SEAT_REPLACED_CLOSE) return 'moved';
  // A drained server (#50) lets everyone go before the deploy; parties live on until the restart
  // itself, and a called-off deploy keeps them, so this is retried (a restart then answers with a new boot id).
  if (f.refusal === SERVER_UPDATING_CODE) return f.inParty ? 'retry' : 'over';
  if (f.refusal === 'restarting' || f.closeCode === 1012) return 'restarted';
  if (f.refusal !== null || !f.inParty) return 'over';
  return canAutoRetry(f.closeCode) ? 'retry' : 'over';
}

export interface PartyRetryHooks {
  now(): number;
  set(fn: () => void, ms: number): number;
  clear(id: number): void;
  /** Start one attempt now; answer with succeeded() or failed(). */
  attempt(): void;
  /** No attempt is left (or a refusal was final). */
  gaveUp(): void;
  random?: () => number;
}

/** connectionState's RetryRun driven by timers: one reconnect attempt at a time, on the plan. */
export class PartyRetry {
  private run: RetryRun | null = null;
  private timer: number | null = null;

  constructor(
    private readonly plan: readonly number[],
    private readonly hooks: PartyRetryHooks,
  ) {}

  /** A run is under way (waiting or attempting). */
  get active(): boolean {
    return this.run !== null;
  }

  /** Which attempt is under way or next, for the strip ("attempt 2 of 14"). */
  get progress(): { attempt: number; of: number } | null {
    return this.run?.progress ?? null;
  }

  start(): void {
    this.stop();
    this.run = new RetryRun(this.plan, this.hooks.now(), this.hooks.random);
    this.schedule();
  }

  failed(final = false): void {
    const run = this.run;
    if (!run) return;
    run.failed(this.hooks.now(), final);
    if (run.exhausted) {
      this.stop();
      return this.hooks.gaveUp();
    }
    this.schedule();
  }

  succeeded(): void {
    this.run?.succeeded();
    this.stop();
  }

  /** The network is back (the browser's `online`): the waiting attempt starts now. */
  hurry(): void {
    if (!this.run) return;
    this.run.hurry(this.hooks.now());
    this.schedule();
  }

  /** Cancel the run (left the party, another tab took it). */
  stop(): void {
    if (this.timer !== null) this.hooks.clear(this.timer);
    this.timer = null;
    this.run = null;
  }

  private schedule(): void {
    const run = this.run;
    if (!run) return;
    if (this.timer !== null) this.hooks.clear(this.timer);
    this.timer = null;
    const ms = run.msUntilNext(this.hooks.now());
    if (ms === null) return;
    const fire = (): void => {
      this.timer = null;
      if (this.run === run && run.due(this.hooks.now())) this.hooks.attempt();
    };
    if (ms === 0) return fire();
    this.timer = this.hooks.set(fire, ms);
  }
}
