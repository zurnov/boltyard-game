// Pilot accounts, browser side (Stage 9). The server part is server/accounts.ts.
//
// Active only when the page's own origin reports `accounts: true` in /config.json (the
// production server with a writable DATA_DIR). Dev pages, `?profile=rich` and every other
// origin: nothing here runs and the profile stays local exactly as before (guests unchanged).
//
// localStorage `boltyard.account`: { name, token, rev, queue } — rev is the server
// revision this browser last saw; queue the operations not yet confirmed by the server. The pilot
// code is not kept (issue #33): it is shown once, at creation or when a new one is made; a
// `pilotCode` an older build stored stays only until the pilot has seen it once more (Account
// panel) or signs out. `boltyard.deviceProofs` keeps, per account name, the device proof the
// server handed out at the last sign-in: it lets this browser sign in again while strangers type
// wrong codes for that name (the server's per-name limit does not hold it back). Each op
// is numbered (seq) under the device that made it: a random id per page load, so two tabs never
// number ops alike (the server skips numbers it has seen from a device).
//
// Sync (issue #37: the server owns the economy):
//  - every change to progress is an op (profile/ops.ts). Profile.apply runs it on this copy at
//    once (optimistic) and hands it here; it is queued and sent about 2 s later
//    (POST /api/profile/ops), and on pagehide once more with fetch(keepalive).
//  - the server applies the ops it has not seen from this device, with the same rules, and
//    answers with its copy. This copy becomes the server's plus the ops still queued, replayed
//    (an op the server refused — say the credits were spent on another device — disappears,
//    with a notice). Two devices' offline changes both survive: nothing is overwritten whole.
//  - start (signed in): send the queue, or GET when it is empty; same rebuild.
//  - server unreachable → keep playing locally, keep the queue, retry with backoff. Local
//    progress is never blocked because of the network.
//  - creating an account uploads this browser's progress once (the server caps it at about two
//    hours of play; then the guest save is kept aside too). Signing in replaces it with the
//    account's progress; a guest save is kept under `boltyard.profile.guest` and comes back on
//    sign-out.

import { PILOT_NAME_MAX, PILOT_NAME_MIN, pilotNameProblem } from '../../shared/net/pilotName';
import { fetchServerConfig, rememberedJoinCode, rememberJoinCode, serverConfigUnknown } from '../net/NetClient';
import type { Profile } from './Profile';
import * as M from './model';
import { applyOp, DEVICE_ID_RE, MAX_OPS_PER_REQUEST, type ProfileOp } from './ops';

export const ACCOUNT_KEY = 'boltyard.account';
export const GUEST_KEY = 'boltyard.profile.guest';
export const NUDGE_KEY = 'boltyard.accountNudge';
/** Issue #33: device proofs per account name (see the top of this file). */
export const PROOFS_KEY = 'boltyard.deviceProofs';
const proofKey = (name: string): string => name.normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();
export const NAME_MIN = PILOT_NAME_MIN;
export const NAME_MAX = PILOT_NAME_MAX;
const PUSH_DELAY_MS = 2000;
/** Extra waits before asking for /config.json again when no answer came (then give up). */
const CONFIG_RETRY_WAITS_MS = [5000, 15000, 45000];
const REQUEST_TIMEOUT_MS = 10_000;
/** Browsers refuse keepalive bodies over 64 KiB. */
const KEEPALIVE_MAX = 60_000;

export type SyncState = 'guest' | 'saved' | 'saving' | 'offline' | 'signed-out';

interface QueuedOp {
  /** The page load that made it (DEVICE_ID_RE). */
  device: string;
  seq: number;
  op: ProfileOp;
}

interface Stored {
  name: string;
  /** '' = the server no longer accepts this browser's sign-in (sign in again). */
  token: string;
  /** Only in a save from before issue #33 (then kept until the pilot has seen it once more); never written for new sign-ins. */
  pilotCode?: string;
  rev: number;
  /** Ops applied here and not yet confirmed by the server, oldest first (other tabs' and earlier page loads' too). */
  queue: QueuedOp[];
}

export type AccountResult = { ok: true } | { ok: false; error: string; message: string; field?: 'name' | 'code' | 'joinCode' | 'confirm' };

type ApiReply = { status: number; body: Record<string, unknown> } | null;

/** One of the pilot's recent online matches, as GET /api/matches lists them (issue #39; server/matchHistory.ts RecentMatch). */
export interface RecentMatch {
  match: { id: string; mode: string; map: string; ended: number; winner: 'red' | 'blue' | 'draw'; reason: string };
  you: { team: 'red' | 'blue'; kills: number; deaths: number; damage: number; objectives: number; outcome: 'win' | 'loss' | 'draw'; left: boolean; credits: number | null; xp: number | null };
}

/** What Account needs from the page (tests pass fakes; the defaults are the browser's). */
export interface AccountDeps {
  storage?: () => Storage | null;
  fetch?: typeof fetch;
  config?: () => Promise<{ accounts: boolean; joinCode: boolean } | null>;
}

function browserStore(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function newDeviceId(): string {
  const b = new Uint8Array(12);
  globalThis.crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
}

/** Same rules as the server's account names (shared/net/pilotName.ts, also the issue #22 name step). Null = fine. */
export function nameProblem(raw: string): string | null {
  return pilotNameProblem(raw);
}

/** 12 symbols of the code alphabet (dashes / spaces / case ignored) → "XXXX-XXXX-XXXX", or null. */
export function formatPilotCode(raw: string): string | null {
  const s = raw.toUpperCase().replace(/[\s-]/g, '');
  if (!/^[2-9A-HJ-NP-Z]{12}$/.test(s)) return null;
  return s.replace(/(.{4})(?=.)/g, '$1-');
}

export class Account {
  /** This origin has accounts (and this is the real profile, not ?profile=rich). */
  enabled = false;
  needsJoinCode = false;
  state: SyncState = 'guest';
  /** Short messages for the player (wired to the garage toast). */
  notice: (msg: string, kind?: 'info' | 'good' | 'bad') => void = () => {};
  /** Send queued ops at once instead of after PUSH_DELAY_MS (Game: while seated online, issue #37). */
  urgent: () => boolean = () => false;
  private stored: Stored | null;
  /** This page load's device id and its last op number. */
  private readonly device = newDeviceId();
  private seq = 0;
  /** A save from before issue #37 had changes the server never got (told once, after the first sync). */
  private legacyUnsaved = false;
  private pushTimer = 0;
  private retryTimer = 0;
  private backoff = 0;
  private pulled = false;
  private inFlight: Promise<void> | null = null;
  private again = false;
  private reloginTried = false;
  /** A pilot code made in this page load (create, new code): shown once, never stored. */
  private freshCode = '';
  private listeners = new Set<() => void>();
  private readonly store: () => Storage | null;
  private readonly fetchFn: typeof fetch;
  private readonly config: () => Promise<{ accounts: boolean; joinCode: boolean } | null>;

  constructor(
    private readonly profile: Profile,
    deps: AccountDeps = {},
  ) {
    this.store = deps.storage ?? browserStore;
    this.fetchFn = deps.fetch ?? ((...a) => fetch(...a));
    this.config = deps.config ?? fetchServerConfig;
    const read = this.readStored();
    this.stored = read.stored;
    this.legacyUnsaved = read.legacy;
    // From the start, not after init: a battle left before a reload can resolve before /config.json
    // has answered, and its rewards must reach the account too. ?profile=rich is never an account.
    if (!profile.isRich) profile.onOp((op) => this.queueOp(op));
  }

  private readStored(): { stored: Stored | null; legacy: boolean } {
    const none = { stored: null, legacy: false };
    try {
      const raw = this.store()?.getItem(ACCOUNT_KEY);
      if (!raw) return none;
      const o = JSON.parse(raw) as Partial<Stored> & { dirty?: unknown };
      if (typeof o.name !== 'string' || typeof o.token !== 'string') return none;
      const queue = Array.isArray(o.queue) ? o.queue.filter((q): q is QueuedOp => !!q && typeof q.device === 'string' && DEVICE_ID_RE.test(q.device) && Number.isInteger(q.seq) && !!q.op && typeof q.op === 'object') : [];
      const stored: Stored = { name: o.name, token: o.token, rev: Number.isInteger(o.rev) ? o.rev! : 0, queue };
      if (typeof o.pilotCode === 'string' && o.pilotCode) stored.pilotCode = o.pilotCode;
      // Issue #37: a save from before had whole-profile changes waiting (`dirty`); they cannot be sent as ops.
      return { stored, legacy: o.dirty === true && !Array.isArray(o.queue) };
    } catch {
      return none;
    }
  }

  private save(): void {
    try {
      if (this.stored) {
        // Another tab may have queued ops meanwhile: keep theirs (they are numbered under their own device).
        const other = this.readStored().stored;
        if (other && other.name === this.stored.name) {
          const key = (q: QueuedOp): string => `${q.device}:${q.seq}`;
          const mine = new Set(this.stored.queue.map(key));
          const theirs = other.queue.filter((q) => q.device !== this.device && !this.acked(q) && !mine.has(key(q)));
          if (theirs.length) this.stored.queue = [...this.stored.queue, ...theirs];
        }
      }
      if (this.stored) this.store()?.setItem(ACCOUNT_KEY, JSON.stringify(this.stored));
      else this.store()?.removeItem(ACCOUNT_KEY);
    } catch {
      /* storage blocked */
    }
  }

  // ---------------------------------------------------------------- read

  get signedIn(): boolean {
    return !!this.stored?.token;
  }
  /** An account is remembered (signed in, or signed out by the server and waiting to sign in again). */
  get hasAccount(): boolean {
    return !!this.stored;
  }
  get name(): string {
    return this.stored?.name ?? '';
  }
  /** The session token, for the game socket's `hello` (issue #31; '' when signed out). Never put it in a URL or a log. */
  get sessionToken(): string {
    return this.stored?.token ?? '';
  }
  /** The pilot code, only while this page shows it: just made (create, new code), or still stored by an older build. */
  get pilotCode(): string {
    return this.freshCode || this.stored?.pilotCode || '';
  }
  /** An older build stored the pilot code in this browser (issue #33: shown once more, then forgotten). */
  get storedCode(): string {
    return this.stored?.pilotCode ?? '';
  }
  /** The pilot has seen the stored code (and written it down): stop keeping it. */
  forgetStoredCode(): void {
    if (!this.stored?.pilotCode) return;
    delete this.stored.pilotCode;
    this.save();
    this.emit();
  }
  get rev(): number {
    return this.stored?.rev ?? 0;
  }
  get rememberedJoinCode(): string {
    return rememberedJoinCode();
  }
  /** Local changes that have not reached the server yet. */
  get unsynced(): boolean {
    return !!this.stored && this.stored.queue.length > 0;
  }
  /** Ops waiting for the server (tests, checks). */
  get queued(): number {
    return this.stored?.queue.length ?? 0;
  }
  get showNudge(): boolean {
    if (!this.enabled || this.stored) return false;
    try {
      return !this.store()?.getItem(NUDGE_KEY);
    } catch {
      return false;
    }
  }
  dismissNudge(): void {
    try {
      this.store()?.setItem(NUDGE_KEY, '1');
    } catch {
      /* storage blocked */
    }
    this.emit();
  }

  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  private emit(): void {
    for (const fn of this.listeners) fn();
  }
  private setState(s: SyncState): void {
    if (this.state === s) return;
    this.state = s;
    this.emit();
  }

  private currentJson(): string {
    return JSON.stringify(M.syncedProfile(this.profile.data));
  }

  // ---------------------------------------------------------------- start

  async init(): Promise<void> {
    if (this.profile.isRich) return;
    let cfg = await this.config();
    // No answer at all (slow connection while the game loads, a hiccup): keep asking for a
    // while instead of hiding the pilot account chip for the whole visit.
    for (const wait of CONFIG_RETRY_WAITS_MS) {
      if (cfg || !serverConfigUnknown()) break;
      await new Promise((res) => window.setTimeout(res, wait));
      cfg = await this.config();
    }
    if (!cfg?.accounts) return;
    this.enabled = true;
    this.needsJoinCode = cfg.joinCode;
    window.addEventListener('pagehide', () => this.flushKeepalive());
    window.addEventListener('online', () => this.retryNow());
    if (!this.stored) this.state = 'guest';
    else if (!this.stored.token) this.state = 'signed-out';
    else this.state = 'saving';
    this.emit();
    if (this.signedIn) await this.sync();
  }

  /** An op Profile.apply just ran on this copy: queue it for the account. */
  private queueOp(op: ProfileOp): void {
    const s = this.stored;
    if (!s) return;
    s.queue.push({ device: this.device, seq: ++this.seq, op });
    this.save();
    if (!s.token || !this.enabled) return; // signed out by the server: sent after signing in again; before init: init syncs
    if (this.state !== 'offline') this.setState('saving');
    if (this.urgent() && !this.retryTimer) return void this.sync();
    if (!this.pushTimer && !this.retryTimer) this.pushTimer = window.setTimeout(() => void this.sync(), PUSH_DELAY_MS);
  }

  private retryNow(): void {
    if (!this.signedIn || !this.retryTimer) return;
    window.clearTimeout(this.retryTimer);
    this.retryTimer = 0;
    void this.sync();
  }

  /** Send what is queued now (Game: before going online, and while seated online). */
  syncNow(): Promise<void> {
    if (!this.signedIn) return Promise.resolve();
    window.clearTimeout(this.retryTimer);
    this.retryTimer = 0;
    return this.sync();
  }

  /** Issue #39: the signed-in pilot's latest online matches, newest first; null when signed out or the server cannot be reached. */
  async recentMatches(): Promise<RecentMatch[] | null> {
    if (!this.signedIn) return null;
    const r = await this.api('GET', '/api/matches');
    if (r?.status !== 200 || !Array.isArray(r.body.matches)) return null;
    return r.body.matches as RecentMatch[];
  }

  /**
   * Issue #39: the server changed the account itself (it paid an online match): read its copy
   * again now (with the queued ops replayed on top, as always).
   */
  refresh(): Promise<void> {
    if (!this.signedIn) return Promise.resolve();
    this.pulled = false;
    return this.syncNow();
  }

  /** Read the server's copy once per page load, then send queued ops whenever there are any. */
  sync(): Promise<void> {
    window.clearTimeout(this.pushTimer);
    this.pushTimer = 0;
    if (this.inFlight) {
      this.again = true;
      return this.inFlight;
    }
    this.inFlight = (async () => {
      try {
        do {
          this.again = false;
          if (!this.signedIn || this.profile.outdated !== null) return;
          if (!this.pulled && !this.unsynced) await this.pull();
          else await this.push();
        } while (this.again && this.signedIn && !this.retryTimer);
      } finally {
        this.inFlight = null;
      }
    })();
    return this.inFlight;
  }

  private failed(r: ApiReply): void {
    // Unreachable or a server error: keep everything local, retry with backoff.
    this.setState('offline');
    this.backoff = Math.min(60_000, this.backoff ? this.backoff * 2 : 2000);
    if (r?.status === 429) this.backoff = Math.max(this.backoff, 30_000);
    window.clearTimeout(this.retryTimer);
    this.retryTimer = window.setTimeout(() => {
      this.retryTimer = 0;
      void this.sync();
    }, this.backoff);
  }

  private settled(): void {
    this.backoff = 0;
    this.setState(this.unsynced ? 'saving' : 'saved');
    if (this.legacyUnsaved) {
      this.legacyUnsaved = false;
      this.notice('Your progress now comes from your pilot account; changes this browser had not saved before the update were not kept', 'info');
    }
    if (this.unsynced && !this.pushTimer) this.pushTimer = window.setTimeout(() => void this.sync(), PUSH_DELAY_MS);
  }

  private async pull(): Promise<void> {
    const r = await this.api('GET', '/api/profile');
    if (!r || r.status >= 500 || r.status === 429) return this.failed(r);
    if (r.status === 401) return this.unauthorized();
    if (r.status !== 200) return this.failed(r);
    this.pulled = true;
    this.take(r.body.profile, Number(r.body.rev), r.body.name);
    this.keepProof(this.stored!.name, r.body.deviceProof);
    this.settled();
  }

  /** The next request: the oldest queued ops of one device, in order. */
  private opsBody(s: Stored): { device: string; body: string } {
    const device = s.queue[0]!.device;
    const ops = s.queue.filter((q) => q.device === device).slice(0, MAX_OPS_PER_REQUEST).map(({ seq, op }) => ({ seq, op }));
    return { device, body: JSON.stringify({ device, ops }) };
  }

  /** Op numbers the server confirmed per device (in this page load), so a stale copy in storage cannot bring them back. */
  private readonly done = new Map<string, number>();
  private acked(q: QueuedOp): boolean {
    return q.seq <= (this.done.get(q.device) ?? 0);
  }

  private async push(): Promise<void> {
    const s = this.stored;
    if (!s?.token) return;
    if (!s.queue.length) {
      if (!this.pulled) return this.pull();
      return this.settled();
    }
    this.setState('saving');
    const req = this.opsBody(s);
    const r = await this.api('POST', '/api/profile/ops', req.body);
    if (this.stored !== s) return; // signed out meanwhile
    if (!r || r.status >= 500 || r.status === 429) return this.failed(r);
    if (r.status === 401) return this.unauthorized();
    if (r.status !== 200) {
      // The server refused the request itself: keep the ops local, do not hammer.
      this.notice(`Progress not saved to your account: ${String(r.body.message ?? r.status)}`, 'bad');
      return this.failed({ status: 429, body: {} });
    }
    this.pulled = true;
    const done = Number(r.body.seq);
    if (Number.isInteger(done)) {
      this.done.set(req.device, Math.max(done, this.done.get(req.device) ?? 0));
      s.queue = s.queue.filter((q) => !this.acked(q));
    }
    const rejected = Array.isArray(r.body.rejected) ? (r.body.rejected as { error?: unknown }[]) : [];
    this.take(r.body.profile, Number(r.body.rev), r.body.name);
    if (rejected.length) {
      const first = String(rejected[0]?.error ?? 'refused');
      this.notice(rejected.length === 1 ? `A change was not saved to your account: ${first}` : `${rejected.length} changes were not saved to your account (${first})`, 'bad');
    }
    if (s.queue.length) this.again = true;
    else this.settled();
  }

  /**
   * Use the server's copy plus the ops still queued, replayed with the same rules (keeps this
   * device's settings and pending battles). A queued op that no longer applies is dropped.
   */
  private take(remote: unknown, rev: number, name?: unknown): void {
    const s = this.stored!;
    // Issue #33: the account was renamed (on another device, or by the admin): follow it.
    if (typeof name === 'string' && name && name !== s.name) {
      this.moveProof(s.name, name);
      s.name = name;
      this.emit();
    }
    const r = M.readSynced(this.profile.data, remote, s.name);
    // Issue #30: the account holds progress from a newer version of the game. This page must
    // not send anything over it (and stops saving locally too) until it is reloaded.
    if (r.status === 'newer') return this.profile.markOutdated(r.version);
    if (r.status === 'unreadable') return;
    const merged = r.profile;
    s.queue = s.queue.filter((q) => applyOp(merged, q.op).ok);
    if (Number.isFinite(rev)) s.rev = rev;
    this.save();
    this.profile.replaceData(merged);
  }

  /** The server no longer knows this browser's token (expired, or the code was reset). */
  private async unauthorized(): Promise<void> {
    const s = this.stored!;
    if (!this.reloginTried && s.pilotCode) {
      // A token that expired after months unused: a pilot code an older build remembered signs in again.
      this.reloginTried = true;
      const r = await this.api('POST', '/api/account/login', JSON.stringify({ name: s.name, pilotCode: s.pilotCode, deviceProof: this.proofFor(s.name) }), false);
      if (r?.status === 200 && typeof r.body.token === 'string') {
        s.token = r.body.token;
        this.keepProof(s.name, r.body.deviceProof);
        this.save();
        this.pulled = false;
        this.again = true;
        return;
      }
      if (!r || r.status >= 500) return this.failed(r);
    }
    s.token = '';
    this.save();
    window.clearTimeout(this.retryTimer);
    this.retryTimer = 0;
    this.setState('signed-out');
    this.notice('This browser was signed out of your account — sign in again with your pilot code', 'bad');
  }

  /** Last chance when the page goes away: one keepalive request with the queued ops. */
  private flushKeepalive(): void {
    const s = this.stored;
    if (!s?.token || !this.unsynced || this.profile.outdated !== null) return;
    const { body } = this.opsBody(s);
    if (body.length > KEEPALIVE_MAX) return; // sent on the next visit instead
    try {
      // The answer is lost; the server numbers ops per device, so sending them again later is harmless.
      void this.fetchFn('/api/profile/ops', { method: 'POST', keepalive: true, cache: 'no-store', headers: { 'content-type': 'application/json', authorization: `Bearer ${s.token}` }, body }).catch(() => {});
    } catch {
      /* ignore */
    }
  }

  // ---------------------------------------------------------------- create / sign in / out

  private refusal(r: ApiReply): AccountResult {
    if (!r) return { ok: false, error: 'network', message: 'Cannot reach the server — check the connection and try again' };
    const error = String(r.body.error ?? 'error');
    const message = String(r.body.message ?? `The server said no (${r.status})`);
    const field = error === 'bad-name' || error === 'name-taken' ? 'name' : error.startsWith('join-code') ? 'joinCode' : error === 'login-failed' ? 'code' : undefined;
    return { ok: false, error, message, field };
  }

  private keepGuestSave(): void {
    try {
      const st = this.store();
      if (st && !st.getItem(GUEST_KEY)) st.setItem(GUEST_KEY, JSON.stringify(this.profile.data));
    } catch {
      /* storage full / blocked: the account still works; the guest save stays in memory only */
    }
  }

  async create(name: string, joinCode = ''): Promise<AccountResult> {
    const clean = name.normalize('NFC').replace(/\s+/g, ' ').trim();
    const problem = nameProblem(clean);
    if (problem) return { ok: false, error: 'bad-name', message: problem, field: 'name' };
    const code = joinCode.trim();
    const body = `{"name":${JSON.stringify(clean)},"joinCode":${JSON.stringify(code)},"profile":${this.currentJson()}}`;
    const r = await this.api('POST', '/api/account/create', body, false);
    if (r?.status !== 200 || typeof r.body.token !== 'string') return this.refusal(r);
    if (code) rememberJoinCode(code);
    // Issue #37: more than about two hours of guest play is capped; the full guest save stays aside.
    const capped = r.body.imported === 'capped';
    if (capped) this.keepGuestSave();
    this.freshCode = String(r.body.pilotCode);
    this.keepProof(String(r.body.name), r.body.deviceProof);
    this.begin({ name: String(r.body.name), token: r.body.token, rev: Number(r.body.rev), queue: [] }, r.body.profile);
    if (capped) this.notice('Your account starts with your guest progress capped at about two hours of play; the full guest save comes back if you sign out', 'info');
    this.dismissNudge();
    return { ok: true };
  }

  async login(name: string, pilotCode: string): Promise<AccountResult> {
    const code = formatPilotCode(pilotCode);
    if (!name.trim()) return { ok: false, error: 'bad-name', message: 'Enter your pilot name', field: 'name' };
    if (!code) return { ok: false, error: 'bad-code', message: 'A pilot code is 12 letters and digits, like ABCD-EFGH-JKLM', field: 'code' };
    const r = await this.api('POST', '/api/account/login', JSON.stringify({ name: name.trim(), pilotCode: code, deviceProof: this.proofFor(name) }), false);
    if (r?.status !== 200 || typeof r.body.token !== 'string') return this.refusal(r);
    // Guest progress is set aside, never destroyed: it comes back on sign-out.
    if (!this.stored) this.keepGuestSave();
    const accountName = String(r.body.name);
    // Signing in again to the same account (signed out by the server) keeps what was queued meanwhile.
    const prev = this.stored && this.stored.name.toLowerCase() === accountName.toLowerCase() ? this.stored : null;
    this.freshCode = '';
    this.keepProof(accountName, r.body.deviceProof);
    this.begin({ name: accountName, token: r.body.token, rev: Number(r.body.rev), queue: prev?.queue ?? [] }, r.body.profile);
    this.dismissNudge();
    return { ok: true };
  }

  private begin(s: Stored, profile: unknown): void {
    window.clearTimeout(this.retryTimer);
    this.retryTimer = 0;
    this.backoff = 0;
    this.stored = s;
    this.pulled = true;
    this.reloginTried = false;
    this.legacyUnsaved = false;
    this.take(profile, s.rev);
    this.settled();
    this.emit();
  }

  /** Try to get queued progress to the server (before signing out, before going online); true = nothing left behind. */
  async flush(timeoutMs = 5000): Promise<boolean> {
    if (!this.signedIn || !this.unsynced) return !this.unsynced;
    await Promise.race([this.syncNow(), new Promise((r) => window.setTimeout(r, timeoutMs))]);
    return !this.unsynced;
  }

  /**
   * Sign out on this browser: the account stays on the server; this browser goes back to the
   * guest save kept at sign-in (or a fresh profile). This device's settings are kept.
   */
  async logout(): Promise<void> {
    const s = this.stored;
    if (!s) return;
    if (s.token) await this.api('POST', '/api/account/logout', '{}');
    this.endLocal();
  }

  // ---------------------------------------------------------------- account settings (issue #33)

  private settingsRefusal(r: ApiReply): AccountResult {
    const res = this.refusal(r);
    if (res.ok) return res;
    if (res.error === 'reauth' || res.error === 'code-wrong') res.field = 'code';
    else if (res.error === 'confirm') res.field = 'confirm';
    else if (r?.status === 401) {
      res.message = 'This browser is no longer signed in — sign in again first';
      void this.unauthorized();
    }
    return res;
  }

  /** The code typed for a change, formatted; '' when none was typed (the server may accept a recent sign-in instead). */
  private typedCode(raw: string): string | null {
    if (!raw.trim()) return '';
    return formatPilotCode(raw);
  }

  /** Change the pilot name (the code, or a sign-in in the last 15 minutes). */
  async rename(name: string, pilotCode = ''): Promise<AccountResult> {
    const s = this.stored;
    if (!s?.token) return { ok: false, error: 'unauthorized', message: 'Sign in first' };
    const clean = name.normalize('NFC').replace(/\s+/g, ' ').trim();
    const problem = nameProblem(clean);
    if (problem) return { ok: false, error: 'bad-name', message: problem, field: 'name' };
    const code = this.typedCode(pilotCode);
    if (code === null) return { ok: false, error: 'bad-code', message: 'A pilot code is 12 letters and digits, like ABCD-EFGH-JKLM', field: 'code' };
    const r = await this.api('POST', '/api/account/rename', JSON.stringify({ name: clean, ...(code ? { pilotCode: code } : {}) }));
    if (r?.status !== 200 || typeof r.body.name !== 'string') return this.settingsRefusal(r);
    if (this.stored !== s) return { ok: true };
    this.take(r.body.profile, Number(r.body.rev), r.body.name);
    this.save();
    return { ok: true };
  }

  /** A new pilot code (the current code, or a sign-in in the last 15 minutes): every other device is signed out; shown once by `pilotCode`. */
  async regenerateCode(pilotCode = ''): Promise<AccountResult> {
    const s = this.stored;
    if (!s?.token) return { ok: false, error: 'unauthorized', message: 'Sign in first' };
    const code = this.typedCode(pilotCode);
    if (code === null) return { ok: false, error: 'bad-code', message: 'A pilot code is 12 letters and digits, like ABCD-EFGH-JKLM', field: 'code' };
    const r = await this.api('POST', '/api/account/regenerate-code', JSON.stringify(code ? { pilotCode: code } : {}));
    if (r?.status !== 200 || typeof r.body.token !== 'string' || typeof r.body.pilotCode !== 'string') return this.settingsRefusal(r);
    if (this.stored !== s) return { ok: true };
    s.token = r.body.token;
    delete s.pilotCode;
    this.freshCode = r.body.pilotCode;
    this.keepProof(s.name, r.body.deviceProof);
    this.save();
    this.emit();
    return { ok: true };
  }

  /** Sign out every device of this account, this one too (this browser goes back to its guest save). */
  async logoutAll(): Promise<AccountResult> {
    const s = this.stored;
    if (!s?.token) return { ok: false, error: 'unauthorized', message: 'Sign in first' };
    const r = await this.api('POST', '/api/account/logout-all', '{}');
    if (r?.status !== 200) return this.settingsRefusal(r);
    if (this.stored === s) this.endLocal();
    return { ok: true };
  }

  /** Everything the server keeps about this account, as the JSON text of a file to save, and its file name. */
  async exportData(): Promise<{ ok: true; json: string; filename: string } | Extract<AccountResult, { ok: false }>> {
    const s = this.stored;
    if (!s?.token) return { ok: false, error: 'unauthorized', message: 'Sign in first' };
    const r = await this.api('GET', '/api/account/export');
    if (r?.status !== 200) return this.settingsRefusal(r) as Extract<AccountResult, { ok: false }>;
    const day = new Date().toISOString().slice(0, 10);
    const safe = s.name.replace(/[^A-Za-z0-9_.-]+/g, '-');
    return { ok: true, json: `${JSON.stringify(r.body, null, 2)}\n`, filename: `boltyard-${safe}-${day}.json` };
  }

  /**
   * Delete the account: the name typed again (or, with no name, the pilot code). Every device is
   * signed out; this browser goes back to its guest save.
   */
  async deleteAccount(confirmName: string, pilotCode = ''): Promise<AccountResult> {
    const s = this.stored;
    if (!s?.token) return { ok: false, error: 'unauthorized', message: 'Sign in first' };
    const code = this.typedCode(pilotCode);
    if (code === null) return { ok: false, error: 'bad-code', message: 'A pilot code is 12 letters and digits, like ABCD-EFGH-JKLM', field: 'code' };
    const r = await this.api('POST', '/api/account/delete', JSON.stringify({ confirm: confirmName, ...(code ? { pilotCode: code } : {}) }));
    if (r?.status !== 200) return this.settingsRefusal(r);
    if (this.stored === s) {
      this.dropProof(s.name);
      this.endLocal();
    }
    return { ok: true };
  }

  /**
   * Issue #123: a call to the friends API (`/api/friends…`, profile/friends.ts) as this pilot → the
   * server's answer, or a refusal (a 401 signs this browser out, as for the account settings).
   */
  async friendsCall(method: 'GET' | 'POST', path: string, body?: Record<string, unknown>): Promise<{ ok: true; body: Record<string, unknown> } | Extract<AccountResult, { ok: false }>> {
    if (!this.stored?.token) return { ok: false, error: 'unauthorized', message: 'Sign in to add friends' };
    const r = await this.api(method, path, body === undefined ? undefined : JSON.stringify(body));
    if (r?.status !== 200) return this.settingsRefusal(r) as Extract<AccountResult, { ok: false }>;
    return { ok: true, body: r.body };
  }

  /**
   * Issue #35: a call to the pilot page API (`/api/pilot…`, profile/pilotPage.ts) → the server's
   * status and answer, or null (not reached). A page is public: it goes with this pilot's token when
   * signed in (a page shows more to pilots the server knows), without one otherwise.
   */
  async pilotCall(method: 'GET' | 'POST', path: string, body?: Record<string, unknown>): Promise<{ status: number; body: Record<string, unknown> } | null> {
    if (!this.enabled) return null;
    return this.api(method, path, body === undefined ? undefined : JSON.stringify(body));
  }

  /** The code shown after create / a new code has been seen: stop showing it. */
  forgetFreshCode(): void {
    this.freshCode = '';
  }

  // ---------------------------------------------------------------- device proofs (issue #33)

  private proofs(): Record<string, string> {
    try {
      const o = JSON.parse(this.store()?.getItem(PROOFS_KEY) ?? '{}') as unknown;
      return o && typeof o === 'object' && !Array.isArray(o) ? (o as Record<string, string>) : {};
    } catch {
      return {};
    }
  }

  private writeProofs(p: Record<string, string>): void {
    try {
      // A handful at most: the accounts this browser signed in to.
      const keys = Object.keys(p).slice(-8);
      this.store()?.setItem(PROOFS_KEY, JSON.stringify(Object.fromEntries(keys.map((k) => [k, p[k]!]))));
    } catch {
      /* storage blocked: sign-ins work, only without the proof */
    }
  }

  private proofFor(name: string): string | undefined {
    const v = this.proofs()[proofKey(name)];
    return typeof v === 'string' ? v : undefined;
  }

  private keepProof(name: string, proof: unknown): void {
    if (typeof proof !== 'string' || !proof) return;
    const p = this.proofs();
    delete p[proofKey(name)];
    p[proofKey(name)] = proof;
    this.writeProofs(p);
  }

  private moveProof(from: string, to: string): void {
    const p = this.proofs();
    const v = p[proofKey(from)];
    if (!v) return;
    delete p[proofKey(from)];
    p[proofKey(to)] = v;
    this.writeProofs(p);
  }

  private dropProof(name: string): void {
    const p = this.proofs();
    if (!(proofKey(name) in p)) return;
    delete p[proofKey(name)];
    this.writeProofs(p);
  }

  /** This browser stops being signed in (the account stays, or was deleted): back to the guest save. */
  private endLocal(): void {
    this.freshCode = '';
    window.clearTimeout(this.pushTimer);
    window.clearTimeout(this.retryTimer);
    this.pushTimer = this.retryTimer = 0;
    this.stored = null;
    this.pulled = false;
    this.save();
    const settings = this.profile.data.settings;
    let next: M.ProfileData | null = null;
    try {
      const raw = this.store()?.getItem(GUEST_KEY);
      const r = raw ? M.readProfile(JSON.parse(raw)) : null;
      // Issue #30: a guest save from a newer version stays where it is (this page stops saving).
      if (r?.status === 'newer') this.profile.markOutdated(r.version);
      else {
        if (r?.status === 'current' || r?.status === 'migrated') next = r.profile;
        this.store()?.removeItem(GUEST_KEY);
      }
    } catch {
      next = null;
    }
    next ??= M.defaultProfile();
    next.settings = settings;
    this.state = 'guest';
    this.profile.replaceData(next);
    this.emit();
  }

  /** True when a guest save is waiting for sign-out. */
  get hasGuestSave(): boolean {
    try {
      return !!this.store()?.getItem(GUEST_KEY);
    } catch {
      return false;
    }
  }

  // ---------------------------------------------------------------- transport

  private async api(method: string, path: string, body?: string, auth = true): Promise<ApiReply> {
    const ctl = new AbortController();
    const t = window.setTimeout(() => ctl.abort(), REQUEST_TIMEOUT_MS);
    try {
      const headers: Record<string, string> = { accept: 'application/json' };
      if (body !== undefined) headers['content-type'] = 'application/json';
      if (auth && this.stored?.token) headers.authorization = `Bearer ${this.stored.token}`;
      const r = await this.fetchFn(path, { method, headers, body, cache: 'no-store', signal: ctl.signal });
      let j: Record<string, unknown> = {};
      try {
        j = (await r.json()) as Record<string, unknown>;
      } catch {
        /* not JSON */
      }
      return { status: r.status, body: j && typeof j === 'object' ? j : {} };
    } catch {
      return null;
    } finally {
      window.clearTimeout(t);
    }
  }
}
