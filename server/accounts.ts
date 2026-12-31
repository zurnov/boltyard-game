// Pilot accounts (Stage 9): a name + a server-generated pilot code, so each friend keeps one
// progress across browsers, devices and addresses. Production entry only (server/serve.ts);
// the dev server (server/index.ts) has no accounts.
//
// Identity. No user-chosen passwords: chosen when the friends' server still ran plain HTTP,
// where a password would travel in clear; it is HTTPS-only since issue #41, so passwords would
// now be possible, but a chosen password is often reused elsewhere. Creating an account returns a
// random pilot code (12 symbols from a 32-symbol alphabet without 0/O/1/I = 60 bits, shown as
// XXXX-XXXX-XXXX) and a session token (256 bits). The browser keeps both; another device signs
// in with name + pilot code. Stored: a salted scrypt hash of the code and SHA-256 hashes of the
// tokens (cap 8 per account, oldest dropped; expire after 180 days unused). Codes and tokens
// are never logged; a code is returned only by create and regenerate-code (issue #33), a token
// only by create, login and regenerate-code. The browser keeps the token, not the code (#33).
//
// Storage (issue #32). One SQLite database, DATA_DIR/boltyard.db (server/accountStore.ts): a
// row per account holding the account record as JSON, all loaded into memory at start. Each
// change is written at once in its own transaction, synchronously (node:sqlite has no async API;
// WAL, synchronous=NORMAL): measured on the Windows server's PC with 50–1000 accounts, median
// ~35 µs and p99 under 0.2 ms; about once per 1000 writes SQLite's automatic WAL checkpoint
// syncs the disk, 40–55 ms. A killed process loses at most the change being written. A write
// that fails is logged and kept in memory (a new account that cannot be stored is refused).
// Other synchronous work: SHA-256, and once a day the snapshot (VACUUM INTO: 6 ms for 50
// accounts, 27 ms for 1000); the code hash uses async scrypt on the libuv pool. The first start imports the old `<id>.json` files
// exactly as they are and leaves them untouched (the rollback copy; README "Pilot accounts").
// The admin commands (`serve.mjs accounts …`, runAdminCommand below) write the same database
// from their own process; every write bumps the row's `rowver`, and the running server checks
// for other processes' changes every POLL_MS and before each write, then adopts their sign-in
// fields — so a reset code or a deleted account takes effect within seconds, no restart.
// Snapshots: one a day in DATA_DIR/backups, kept BACKUP_DAYS (AccountsOptions.backupDays).
//
// Versions (issue #30). A record carries a record version (`v`, server/accountRecord.ts) and its
// profile a profile version (src/shared/profile/migrations.ts). An older record is migrated in
// memory when it is read and stays as it is in the database until its next save; that first
// save keeps the original text in the record_backups table (tag `v<record>-p<profile>`, never
// overwritten, removed with `accounts delete`). A record from a newer version is never loaded or
// written, and its name stays taken.
//
// The server owns the economy (issue #37). Progress changes only through operations the server
// applies itself with the browser's own pure rules (POST /api/profile/ops; src/client/profile/
// ops.ts): a whole-profile upload is refused, so an edited save changes nothing here. Two
// things still come from the browser and are capped (src/shared/profile/caps.ts): offline
// battle results (clamped per battle, at most DAILY_OFFLINE_CAP per UTC day) and a guest's
// progress, imported once at creation (src/client/profile/starterImport.ts). Accounts that
// existed before the switch keep their progress as it was. Each device numbers its ops; the
// record keeps the last number per device, so a batch sent twice (its answer lost) counts once.
//
// Online matches (issue #39) are paid by the server itself from its own simulation when they end
// (settleMatch, called by GameServer), once per (match, account): the match history tables
// (server/matchHistory.ts) hold the ledger. A battle reported with an online match's id counts
// only for a match the server never paid, and then it marks it paid; matches are kept MATCH_DAYS.
// Issue #118: a settle is all or nothing (ledger, history, account records and the match's owed
// rows in one transaction; the server's memory of each account is put back if it fails), and what
// a match owes is kept (saveOwed) until it is paid: settleOwed pays what is left, at the next start
// or the next retry. A report of a match still owed waits like one still running.
//
// Friends (issue #123, parties phase 4): /api/friends serves the rules of server/friends.ts by
// name and account id, account pilots only. A pilot whose account is deleted (or not loaded) is left
// out of every list at once and comes back with an undelete; the rows go with the account for good.
// Friends ride the account API rather than the game socket: they need no room and no socket.
// Presence (issue #124) goes over the garage socket: the game server asks `social` for a pilot's
// friends and "who sees me online", and `socialChanged` tells it when either changed.

import { createHash, createHmac, randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { mkdir, readdir, readFile, rename, rm, stat, unlink, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { applyBattleResult, readSynced, defaultProfile, robotLoadout, syncedProfile, totalComponents, type ProfileData, type RewardSummary } from '../src/client/profile/model';
import { applyOp, DEVICE_ID_RE, MAX_OPS_PER_REQUEST, ownedLoadoutProblem, parseOp } from '../src/client/profile/ops';
import { capStarterImport } from '../src/client/profile/starterImport';
import { levelFromXp } from '../src/shared/economy';
import type { ShowOnline } from '../src/shared/net/presence';
import { cleanName } from '../src/shared/net/protocol';
import { addToDailyTally, type DailyTally } from '../src/shared/profile/caps';
import { migrate, PROFILE_SCHEMA, type Schema } from '../src/shared/profile/migrations';
import type { Loadout } from '../src/shared/types';
import { RECORD_SCHEMA } from './accountRecord';
import { AccountDb, BACKUP_SUBDIR, DB_FILE, importJsonAccounts, nightlyBackup, restoreSnapshot, takeSnapshot, timeLabel, type Classified, type StoredRow } from './accountStore';
import { FriendStore, MAX_PENDING_OUT, type FriendState, type RequestResult, type SocialSettings } from './friends';
import { DEFAULT_MATCH_DAYS, DELETED_PILOT, MatchHistory, RECENT_MATCHES, type MatchPlayerRow } from './matchHistory';
import { DelayedStats, pagePatch, PilotPageStore, pilotView, type PilotSource, type PilotViewer } from './pilotPage';
import { rewardSlot, type FinishedMatch, type OwedSettlement } from './matchResult';

// ------------------------------------------------------------------ limits

export const NAME_MIN = 3;
export const NAME_MAX = 16;
/** Whole request body (streamed, refused beyond). */
export const MAX_BODY_BYTES = 256 * 1024;
/** The stored profile as JSON. */
export const MAX_PROFILE_BYTES = 128 * 1024;
export const MAX_TOKENS = 8;
export const TOKEN_IDLE_MS = 180 * 24 * 3600_000;
export const CREATES_PER_HOUR = 3;
export const LOGIN_FAILS_PER_MIN = 5;
export const LOGIN_FAILS_PER_ACCOUNT_HOUR = 10;
export const WRITES_PER_MIN = 30;
/** Issue #33: account-settings requests (rename, new code, sign out everywhere, export, delete) per account per hour. */
export const SETTINGS_PER_HOUR = 20;
/** Issue #33: wrong pilot codes typed again for a change (new code, delete) per account per hour. */
export const REAUTH_FAILS_PER_HOUR = 5;
/** Issue #33: a sign-in this recent counts as having just typed the pilot code (a new code needs no second typing). */
export const REAUTH_FRESH_MS = 15 * 60_000;
/** Issue #33: a pilot may rename the account once in this many days; the old name is held for them as long. */
export const RENAME_EVERY_DAYS = 30;
/** Issue #33: "download my data" per account in any 24 hours. */
export const EXPORTS_PER_DAY = 3;
/** Issue #33: the device-proof key, beside the database and never in it (so not in its snapshots). */
export const PROOF_KEY_FILE = 'device-proof.key';
export const READS_PER_MIN = 60;
/** Issue #123: friend requests per account per hour (each one asked, whoever it names). */
export const FRIEND_REQUESTS_PER_HOUR = 10;
/** Issue #123: other friends actions (answer, remove, block, unblock, settings) per account per minute. */
export const FRIEND_ACTIONS_PER_MIN = 30;
/** Issue #35: the pilot page route, GET /api/pilot/<name>. */
const PILOT_PATH = '/api/pilot/';
/** Issue #35: pilot pages read per pilot (signed in) or per address (not signed in) per minute. */
export const PILOT_READS_PER_MIN = 30;
/** Issue #35: changes to the pilot page switches per account per minute. */
export const PILOT_SETTINGS_PER_MIN = 20;
/** Issue #123: an account id as the friends API takes it. */
const ACCOUNT_ID_RE = /^[0-9a-f]{16,32}$/;
/**
 * Devices (page loads) whose last op number a record keeps; the least recently seen is forgotten
 * first. A device needs it only until its queued ops are confirmed, so this is generous.
 */
export const MAX_DEVICES = 64;
export const POLL_MS = 10_000;
/** How often the running server looks whether today's snapshot exists yet (one per UTC day). */
const BACKUP_CHECK_MS = 3600_000;
/** How often the running server removes matches past MATCH_DAYS (issue #39). */
const HISTORY_PRUNE_MS = 3600_000;
/** Issue #39: a reported online battle the server has paid already. */
const ONLINE_PAID = 'That online battle was already paid by the server';
/** Issue #39: a reported online battle still running on the server with this pilot. */
const ONLINE_PENDING = 'That online battle is still running on the server — it pays you when it ends';
/** Issue #118: a reported online battle the server still owes this pilot (its pay was delayed, or the server stopped mid-match). */
const ONLINE_OWED = 'The server still owes you that online battle — it pays it as soon as it can';
/**
 * A deleted account is kept this long, restorable with `accounts undelete <name>`, then removed
 * for good by the running server (privacy notice, server/legal.ts), with any `<id>.json` file it
 * was imported from. The clock starts at the delete. Accounts deleted before issue #32 are
 * `<id>.json.deleted` files (restorable by renaming them back before the next start, which
 * imports them) and go the same way.
 */
export const DELETED_KEEP_DAYS = 7;
const DELETED_SUFFIX = '.json.deleted';
/**
 * Sign-in checks (scrypt, ~16 MiB and tens of ms each) running at once, per address and in
 * all. The wrong-try limits only count a try once its check has finished, so without this a
 * burst of parallel requests could queue hundreds of hashes before the first one is counted.
 */
export const LOGIN_INFLIGHT_PER_IP = 2;
export const LOGIN_INFLIGHT_TOTAL = 8;
/** Pilot-code alphabet: 32 symbols, no 0/O/1/I (5 bits each, 12 symbols = 60 bits). */
export const CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const CODE_LEN = 12;
const SCRYPT = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
/** lastUsed is written to disk at most this often per token (a GET must not cost a write). */
const LAST_USED_WRITE_MS = 24 * 3600_000;

// ------------------------------------------------------------------ records

export interface TokenRecord {
  /** SHA-256 (hex) of the token. */
  hash: string;
  created: number;
  lastUsed: number;
}

export interface AccountRecord {
  /** Record schema version (RECORD_VERSION, server/accountRecord.ts). */
  v: number;
  id: string;
  name: string;
  /** scrypt(code, salt), hex. */
  codeSalt: string;
  codeHash: string;
  tokens: TokenRecord[];
  rev: number;
  /** The synced profile (ProfileData without settings and pendingBattles). */
  profile: Record<string, unknown>;
  created: number;
  updated: number;
  /** Issue #37 (record v2): the last op number applied per device id (a page load of a browser). */
  devices: Record<string, { seq: number; at: number }>;
  /** Issue #37: what reported battles (and their crates) paid on the latest UTC day ('' before the first). */
  daily: DailyTally;
  /**
   * Issue #33: when the pilot last renamed the account (0 = never; once per RENAME_EVERY_DAYS),
   * and the names it gave up, each held for it until `until` so nobody else flies under them.
   * Added without a record version bump: an older build ignores the fields and keeps them when it
   * writes the record (it saves the record object it read); a record without them reads as 0 / [].
   */
  renamed: number;
  formerNames: { name: string; until: number }[];
}

/** A signed-in pilot as the game socket sees it (Accounts.authToken, issue #31). */
export interface AccountPilot {
  id: string;
  name: string;
  /** From the stored progress (XP), 1..MAX_PLAYER_LEVEL — never what the client says. */
  level: number;
}

export interface ApiRequest {
  method: string;
  /** Path below the origin, e.g. "/api/profile". */
  path: string;
  ip: string;
  /** The Authorization header. */
  auth?: string;
  /** Parsed JSON body (undefined when there was none). */
  body?: unknown;
}

export interface ApiResponse {
  status: number;
  body: Record<string, unknown>;
}

export interface AccountsOptions {
  dir: string;
  maxAccounts?: number;
  log?: (s: string) => void;
  /** Clock (tests). */
  now?: () => number;
  /** The game server's join-code gate (shares its per-address wrong-code limit). null = may pass. */
  checkJoinCode?: (ip: string, code: unknown) => { code: string; message: string } | null;
  /** Poll the folder for admin edits (default true; tests call poll() themselves). */
  watch?: boolean;
  /** Profile versions and migrations (default PROFILE_SCHEMA; tests simulate a version bump). */
  profileSchema?: Schema;
  /** Account record versions and migrations (default RECORD_SCHEMA; tests simulate a bump). */
  recordSchema?: Schema;
  /** Moderation (issue #38): each returns a refusal message, or null to let it pass. */
  moderation?: AccountModeration;
  /** Issue #32: take a snapshot of the database each UTC day into DATA_DIR/backups and keep this many days (BACKUP_DAYS). 0 / unset = none. */
  backupDays?: number;
  /** Issue #33: other stores holding data about pilots (telemetry, moderation), for "download my data" and deletion. The match history (#39) is the account database's own and always takes part. */
  personalData?: PersonalDataSource[];
  /** Issue #39: days a finished online match is kept in the history (MATCH_DAYS; default DEFAULT_MATCH_DAYS). */
  matchDays?: number;
  /**
   * Issue #39: whether this account flies in a match still running on the game server (GameServer.liveMatch):
   * a battle reported with that match's id is then refused, the server pays it at the end. Unset = never.
   */
  liveMatch?: (matchId: string, accountId: string) => boolean;
  /**
   * Issue #124: these pilots' friends or social settings changed (a friendship accepted or ended,
   * a block, a switch, an account deleted): the game server reads their presence graph again
   * (GameServer.socialChanged). Unset = nobody is told.
   */
  socialChanged?: (accountIds: string[]) => void;
}

/** Issue #124: what presence needs to know about a pilot account (Accounts.social). */
export interface SocialGraphEntry {
  /** Accepted friends with a live account, none that either side blocked. */
  friends: string[];
  /** Who sees this pilot online. */
  showOnline: ShowOnline;
  /** Issue #125: who can invite this pilot to a party (absent: friends). */
  invites?: 'friends' | 'nobody';
  /** Issue #125: the pilot accounts this pilot blocked (absent: none). */
  blocked?: string[];
}

/** A pilot as the other stores know them: the account id and every name it had lately (current first). */
export interface PilotRef {
  id: string;
  names: string[];
}

/**
 * Issue #33: a store outside the account database that keeps data about pilots (serve.ts wires
 * telemetry and moderation; match history (#39) can add itself the same way).
 */
export interface PersonalDataSource {
  /** Its section in the export. */
  key: string;
  /** What it holds about this pilot, as JSON (only the pilot's own data: withhold other people's). */
  export?(pilot: PilotRef): unknown;
  /** At the delete request: remove or anonymise what an undo of the delete does not need. */
  forgetNow?(pilot: PilotRef): unknown;
  /** When the deleted account is removed for good (DELETED_KEEP_DAYS later). */
  forgetForGood?(pilot: PilotRef): unknown;
}

/** What the account API asks moderation (issue #38; serve.ts wires it to the filter, the bans and the address holds). */
export interface AccountModeration {
  /** A new account's name: refused if it spells something rude or is reserved. */
  nameProblem(name: string): string | null;
  /** Creating an account from this address: refused while a banned pilot's address is held. */
  createProblem(ip: string): string | null;
  /** Signing in to this account: refused while it is banned. */
  signInProblem(pilot: { id: string; name: string }): string | null;
}

interface Schemas {
  record: Schema;
  profile: Schema;
}
const LIVE_SCHEMAS: Schemas = { record: RECORD_SCHEMA, profile: PROFILE_SCHEMA };

// ------------------------------------------------------------------ helpers

const sha256 = (s: string): string => createHash('sha256').update(s, 'utf8').digest('hex');
const scrypt = (code: string, salt: string): Promise<Buffer> =>
  new Promise((res, rej) => scryptCb(code, Buffer.from(salt, 'hex'), 32, SCRYPT, (err, key) => (err ? rej(err) : res(key))));

/** Case-insensitive key for name uniqueness. */
export const nameKey = (name: string): string => name.normalize('NFC').toLowerCase();

/** A cleaned account name, or null if it is not 3–16 allowed characters (cleanName's rules). */
export function cleanAccountName(v: unknown): string | null {
  if (typeof v !== 'string' || v.length > 64) return null;
  const s = cleanName(v, '');
  // cleanName drops disallowed characters; a name that changed beyond trimming is refused so
  // the player sees exactly the name they get.
  if (s !== v.normalize('NFC').replace(/\s+/g, ' ').trim()) return null;
  return s.length >= NAME_MIN && s.length <= NAME_MAX ? s : null;
}

export function newPilotCode(): string {
  const b = randomBytes(CODE_LEN);
  let s = '';
  for (let i = 0; i < CODE_LEN; i++) s += CODE_ALPHABET[b[i]! & 31];
  return formatPilotCode(s);
}

export function formatPilotCode(raw: string): string {
  return raw.replace(/(.{4})(?=.)/g, '$1-');
}

/** What the player typed → the 12 bare symbols (dashes, spaces, case ignored), or null. */
export function normalisePilotCode(v: unknown): string | null {
  if (typeof v !== 'string' || v.length > 40) return null;
  const s = v.toUpperCase().replace(/[\s-]/g, '');
  if (s.length !== CODE_LEN) return null;
  for (const ch of s) if (!CODE_ALPHABET.includes(ch)) return null;
  return s;
}

/** A refusal; `retryMs` (a limit) adds `retryAfter` in whole seconds, so the page can show the wait. */
const err = (status: number, error: string, message: string, retryMs?: number): ApiResponse => ({ status, body: retryMs === undefined ? { error, message } : { error, message, retryAfter: Math.max(1, Math.ceil(retryMs / 1000)) } });

/** Issue #124: the privacy switches a settings request changes, or why it is refused (none given, or a value out of range). */
function socialPatch(b: Record<string, unknown>): Partial<SocialSettings> | string {
  const patch: Partial<SocialSettings> = {};
  if (b.showOnline !== undefined) {
    if (b.showOnline !== 'friends' && b.showOnline !== 'nobody') return 'showOnline must be friends or nobody';
    patch.showOnline = b.showOnline;
  }
  if (b.invites !== undefined) {
    if (b.invites !== 'friends' && b.invites !== 'nobody') return 'invites must be friends or nobody';
    patch.invites = b.invites;
  }
  if (b.requests !== undefined) {
    if (b.requests !== 'everyone' && b.requests !== 'nobody') return 'requests must be everyone or nobody';
    patch.requests = b.requests;
  }
  return Object.keys(patch).length ? patch : 'Which setting? showOnline, invites or requests';
}

/** "40 seconds", "12 minutes" — a wait in plain words (rounded up). */
export function waitText(ms: number): string {
  const s = Math.max(1, Math.ceil(ms / 1000));
  if (s < 90) return `${s} second${s === 1 ? '' : 's'}`;
  const m = Math.ceil(s / 60);
  if (m < 90) return `${m} minutes`;
  const h = Math.ceil(m / 60);
  if (h < 48) return `${h} hours`;
  return `${Math.ceil(h / 24)} days`;
}

/** Sliding-window counters per key (timestamps). */
class Limiter {
  private hits = new Map<string, number[]>();
  constructor(
    private readonly max: number,
    private readonly windowMs: number,
  ) {}
  count(key: string, now: number): number {
    const a = (this.hits.get(key) ?? []).filter((t) => now - t < this.windowMs);
    if (a.length) this.hits.set(key, a);
    else this.hits.delete(key);
    return a.length;
  }
  full(key: string, now: number): boolean {
    return this.count(key, now) >= this.max;
  }
  /** How long until one more is allowed (0 = now). */
  waitMs(key: string, now: number): number {
    const a = (this.hits.get(key) ?? []).filter((t) => now - t < this.windowMs);
    if (a.length < this.max) return 0;
    return a[a.length - this.max]! + this.windowMs - now;
  }
  /** A 429 when full, with the wait in the message (`{wait}` in `message`) and as retryAfter; else null. */
  refusal(key: string, now: number, error: string, message: string): ApiResponse | null {
    const wait = this.waitMs(key, now);
    return wait > 0 ? err(429, error, message.replace('{wait}', waitText(wait)), wait) : null;
  }
  add(key: string, now: number): void {
    const a = (this.hits.get(key) ?? []).filter((t) => now - t < this.windowMs);
    a.push(now);
    this.hits.set(key, a);
    if (this.hits.size > 10_000) this.hits.clear();
  }
  clear(key: string): void {
    this.hits.delete(key);
  }
}

/**
 * Validate an uploaded profile → the synced copy to store, or an error response. An older
 * version is migrated like a stored one (issue #30); only a version newer than this server
 * knows is refused as `old-version` (a page from a newer build talking to an older server).
 */
export function cleanProfile(raw: unknown, name: string, schema: Schema = PROFILE_SCHEMA): { profile: Record<string, unknown> } | ApiResponse {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return err(400, 'bad-profile', 'The progress data is not valid');
  let size = 0;
  try {
    size = Buffer.byteLength(JSON.stringify(raw));
  } catch {
    return err(400, 'bad-profile', 'The progress data is not valid');
  }
  if (size > MAX_PROFILE_BYTES) return err(413, 'too-large', 'The progress data is too large');
  const r = readSynced(defaultProfile(), raw, name, schema);
  // The code stays `old-version` (issue #30 keeps it, and older pages know it); it now means "newer than this server".
  if (r.status === 'newer') return err(400, 'old-version', 'This server runs an older version of the game than this page — progress stays in this browser until the server is updated');
  if (r.status === 'unreadable') return err(400, 'bad-profile', 'The progress data is not valid');
  return { profile: syncedProfile(r.profile) as unknown as Record<string, unknown> };
}

/**
 * Keep only well-formed op numbers and a well-formed day tally (issue #37): a hand-edited or
 * damaged field must not switch the daily cap off (NaN is never over it) or break op numbering.
 */
function cleanOpFields(rec: AccountRecord): void {
  const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;
  const devices: AccountRecord['devices'] = {};
  const raw = rec.devices as unknown;
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    for (const [id, d] of Object.entries(raw as Record<string, { seq?: unknown; at?: unknown }>)) {
      if (DEVICE_ID_RE.test(id) && d && Number.isInteger(d.seq) && fin(d.seq) && fin(d.at)) devices[id] = { seq: d.seq, at: d.at };
    }
  }
  rec.devices = devices;
  const t = rec.daily as unknown as Partial<DailyTally> | undefined;
  if (!(t && typeof t.day === 'string' && fin(t.credits) && fin(t.xp) && fin(t.components))) {
    // Unreadable numbers: that day counts as fully used (a broken tally never adds allowance).
    const day = typeof t?.day === 'string' ? t.day : '';
    const used = day ? Number.MAX_SAFE_INTEGER : 0;
    rec.daily = { day, credits: used, xp: used, components: used };
  }
}

/** Issue #33: well-formed rename fields (missing on records from before, or damaged by hand). */
function cleanNameFields(rec: AccountRecord): void {
  const r = rec as Partial<AccountRecord>;
  rec.renamed = typeof r.renamed === 'number' && Number.isFinite(r.renamed) && r.renamed >= 0 ? r.renamed : 0;
  rec.formerNames = Array.isArray(r.formerNames) ? r.formerNames.filter((f) => !!f && typeof f.name === 'string' && typeof f.until === 'number' && Number.isFinite(f.until)).slice(-8) : [];
}

function isRecord(o: unknown, version: number): o is AccountRecord {
  const r = o as AccountRecord;
  return (
    !!r &&
    typeof r === 'object' &&
    r.v === version &&
    typeof r.id === 'string' &&
    /^[0-9a-f]{16,32}$/.test(r.id) &&
    typeof r.name === 'string' &&
    typeof r.codeSalt === 'string' &&
    typeof r.codeHash === 'string' &&
    Array.isArray(r.tokens) &&
    r.tokens.every((t) => t && typeof t.hash === 'string' && Number.isFinite(t.lastUsed) && Number.isFinite(t.created)) &&
    Number.isInteger(r.rev) &&
    !!r.profile &&
    typeof r.profile === 'object' &&
    Number.isFinite(r.created) &&
    Number.isFinite(r.updated)
  );
}

/** Write a file atomically: temp file in the same folder, then rename over the old one (moderation files too). */
export async function atomicWrite(path: string, text: string): Promise<void> {
  const tmp = `${path}.${randomBytes(4).toString('hex')}.tmp`;
  await writeFile(tmp, text, 'utf8');
  for (let i = 0; ; i++) {
    try {
      await rename(tmp, path);
      return;
    } catch (e) {
      // Windows: a reader (backup, antivirus) can hold the target for a moment.
      const code = (e as NodeJS.ErrnoException).code;
      if (i < 5 && (code === 'EPERM' || code === 'EBUSY' || code === 'EACCES')) {
        await new Promise((r) => setTimeout(r, 40 * (i + 1)));
        continue;
      }
      await unlink(tmp).catch(() => {});
      throw e;
    }
  }
}

/** The original text of a migrated record, kept (record_backups) before its first save. */
interface Backup {
  /** "v<record>-p<profile>" of the original. */
  tag: string;
  text: string;
}

/** An account record written by a newer version of the game: never loaded, never written. */
interface Newer {
  newer: string;
  /** Its name, if readable (kept reserved so nobody else can take it meanwhile). */
  name: unknown;
}

type RecordRead = { rec: AccountRecord; backup: Backup | null } | Newer | 'corrupt';

const isNewer = (r: unknown): r is Newer => !!r && typeof r === 'object' && 'newer' in r;

/**
 * Bring a parsed account file to the current record and profile versions (issue #30). Only a
 * profile of an older, migratable version is rewritten; a current one is kept exactly as
 * stored. A profile this code cannot read (no version, or older than the chain) is loaded as
 * it is, as before, so the pilot can still sign in and upload progress over it. `backupTag`
 * (e.g. "v1-p3") is set whenever the file is not entirely current, so its first save keeps
 * the original beside it.
 */
function upgradeRecord(raw: unknown, s: Schemas): { rec: AccountRecord; backupTag: string | null } | Newer | 'corrupt' {
  const m = migrate(raw, s.record);
  if (!m.ok) return m.reason === 'newer' ? { newer: `record version ${m.version}`, name: (raw as { name?: unknown }).name } : 'corrupt';
  if (!isRecord(m.value, s.record.version)) return 'corrupt';
  const rec = m.value;
  cleanOpFields(rec);
  cleanNameFields(rec);
  const p = readSynced(defaultProfile(), rec.profile, rec.name, s.profile);
  if (p.status === 'newer') return { newer: `profile version ${p.version}`, name: rec.name };
  if (p.status === 'migrated') rec.profile = syncedProfile(p.profile) as unknown as Record<string, unknown>;
  else if (p.status === 'unreadable' && p.version !== undefined && p.version >= s.profile.oldest) return 'corrupt'; // a migration step failed
  const pv = rec.profile.version;
  const current = m.from === s.record.version && p.status === 'current';
  return { rec, backupTag: current ? null : `v${m.from}-p${p.status === 'migrated' ? p.from : Number.isInteger(pv) ? String(pv) : 'x'}` };
}

/** A stored record's text (a database row, or an old account file) → the record at the current versions. */
function parseRecord(text: string, s: Schemas): RecordRead {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return 'corrupt';
  }
  const u = upgradeRecord(raw, s);
  if (u === 'corrupt' || isNewer(u)) return u;
  return { rec: u.rec, backup: u.backupTag ? { tag: u.backupTag, text } : null };
}

/**
 * What an old account file's text is to the JSON import (issue #32, server/accountStore.ts): an
 * account (its id and name key), a record from a newer version (imported as it is, never
 * loaded), or unreadable (not imported).
 */
export function classifyAccountText(text: string, s: Schemas = LIVE_SCHEMAS): Classified {
  const r = parseRecord(text, s);
  if (r === 'corrupt') return { kind: 'corrupt' };
  if (isNewer(r)) return { kind: 'newer', nameKey: typeof r.name === 'string' ? nameKey(r.name) : null, why: r.newer };
  return { kind: 'account', id: r.rec.id, nameKey: nameKey(r.rec.name) };
}

/** Issue #33: the pilot as other stores know them (current name first, then the names given up lately). */
export function pilotRef(rec: Pick<AccountRecord, 'id' | 'name'> & { formerNames?: { name: string }[] }): PilotRef {
  return { id: rec.id, names: [rec.name, ...(rec.formerNames ?? []).map((f) => f.name).filter((n) => nameKey(n) !== nameKey(rec.name))] };
}

/** pilotRef of a stored record's text (just the id when it cannot be read). */
function pilotRefIn(id: string, text: string): PilotRef {
  try {
    const o = JSON.parse(text) as { name?: unknown; formerNames?: unknown };
    if (typeof o.name !== 'string') return { id, names: [] };
    const former = Array.isArray(o.formerNames) ? o.formerNames.filter((f): f is { name: string } => !!f && typeof (f as { name?: unknown }).name === 'string') : [];
    return pilotRef({ id, name: o.name, formerNames: former });
  } catch {
    return { id, names: [] };
  }
}

/** Issue #33: a record as the pilot's export shows it — no code salt or hash, sessions without their token hashes. */
function publicRecord(rec: Record<string, unknown>): Record<string, unknown> {
  const { codeSalt: _s, codeHash: _h, tokens, ...rest } = rec;
  const sessions = Array.isArray(tokens) ? tokens.map((t) => ({ created: (t as TokenRecord).created, lastUsed: (t as TokenRecord).lastUsed })) : [];
  return { ...rest, sessions };
}

/** A stored record's text through publicRecord (an unreadable one is left out). */
function publicRecordText(text: string): Record<string, unknown> | null {
  try {
    const o = JSON.parse(text) as unknown;
    return o && typeof o === 'object' && !Array.isArray(o) ? publicRecord(o as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** The account name in a stored record's text, if readable (for log lines about deleted accounts). */
function nameIn(text: string): string {
  try {
    const n = (JSON.parse(text) as { name?: unknown }).name;
    return typeof n === 'string' ? n : '?';
  } catch {
    return '?';
  }
}

/** The legacy files of an account (issue #30 migration backups `<id>.json.*.bak`; with `all`, also `<id>.json` and `<id>.json.deleted`). */
async function removeLegacyFiles(dir: string, id: string, all: boolean): Promise<void> {
  let files: string[];
  try {
    files = await readdir(dir);
  } catch {
    return;
  }
  const base = `${id}.json`;
  for (const f of files) {
    const bak = f.startsWith(`${base}.`) && f.endsWith('.bak');
    if (bak || (all && (f === base || f === `${base}.deleted`))) await unlink(join(dir, f)).catch(() => {});
  }
}

/**
 * Issue #33, the deletion ledger: `DATA_DIR/deletions.json`, the ids of accounts deleted lately and
 * when — kept beside the database, not in it, so a snapshot restored later (taken before the
 * delete) cannot bring the account back: the next start deletes it again with its first date.
 * Written by the server and the admin commands (delete adds, undelete removes); the server drops
 * entries once no snapshot can still hold the account (DELETED_KEEP_DAYS + the backup days).
 */
export const DELETIONS_FILE = 'deletions.json';

interface Deletion {
  id: string;
  at: number;
}

async function readDeletions(dir: string): Promise<Deletion[]> {
  try {
    const o = JSON.parse(await readFile(join(dir, DELETIONS_FILE), 'utf8')) as unknown;
    return Array.isArray(o) ? o.filter((d): d is Deletion => !!d && typeof d.id === 'string' && /^[0-9a-f]{16,32}$/.test(d.id) && Number.isFinite(d.at)) : [];
  } catch {
    return [];
  }
}

/** Change the ledger (read, change, write back atomically). */
async function editDeletions(dir: string, change: (list: Deletion[]) => Deletion[]): Promise<void> {
  const before = await readDeletions(dir);
  const after = change(before);
  if (JSON.stringify(after) !== JSON.stringify(before)) await atomicWrite(join(dir, DELETIONS_FILE), `${JSON.stringify(after)}\n`);
}

/**
 * How many days the ledger keeps a deleted account's id: until no snapshot can hold the account any
 * more — the grace period, then the snapshot retention (BACKUP_DAYS; at least 14, the default, so
 * snapshots an operator keeps without the server's own still get their time), plus a day.
 */
export const deletionLedgerDays = (backupDays: number | null | undefined): number => DELETED_KEEP_DAYS + Math.max(backupDays ?? 0, 14) + 1;

const noteDeletion = (dir: string, id: string, at: number): Promise<void> => editDeletions(dir, (l) => [...l.filter((d) => d.id !== id), { id, at }]);
const forgetDeletion = (dir: string, id: string): Promise<void> => editDeletions(dir, (l) => l.filter((d) => d.id !== id));

/** Open the database for an admin command (its own process), importing old account files first like a server start. */
async function openForAdmin(dir: string, out: (s: string) => void, now: number): Promise<AccountDb> {
  const db = await AccountDb.open(dir, { now: () => now });
  try {
    const r = await importJsonAccounts(db, dir, (t) => classifyAccountText(t), now);
    if (r.imported.length || r.newer.length) out(`(imported ${r.imported.length + r.newer.length} old account file(s) into ${DB_FILE}; the files are left as they are)`);
  } catch (e) {
    db.close();
    throw e;
  }
  return db;
}

// ------------------------------------------------------------------ the store + API

/** Issue #118: an account as it was before a match settle changed it (put back if the settle's transaction fails). */
interface SettleUndo {
  e: Entry;
  profile: AccountRecord['profile'];
  rev: number;
  updated: number;
  devices: AccountRecord['devices'];
  daily: AccountRecord['daily'];
  rowver: number;
  backup: Backup | null;
}

interface Entry {
  rec: AccountRecord;
  /** The row's rowver as this process last wrote / read it (0 = not in the database yet). */
  rowver: number;
  deleted: boolean;
  /** Loaded from an older version: the original text, kept (record_backups) before the first save. */
  backup: Backup | null;
}

export class Accounts {
  private readonly byId = new Map<string, Entry>();
  private readonly byName = new Map<string, string>();
  private readonly byToken = new Map<string, string>();
  /** Name keys of records from a newer version of the game (not loaded; nobody may take the name). */
  private readonly reserved = new Set<string>();
  /** Rows not loaded (newer version, unreadable, name clash) at the rowver they were seen: looked at again only once they change. */
  private readonly notLoaded = new Map<string, number>();
  private readonly schemas: Schemas;
  private readonly log: (s: string) => void;
  private readonly now: () => number;
  private readonly maxAccounts: number;
  private readonly createLimit = new Limiter(CREATES_PER_HOUR, 3600_000);
  private readonly loginIpLimit = new Limiter(LOGIN_FAILS_PER_MIN, 60_000);
  private readonly loginNameLimit = new Limiter(LOGIN_FAILS_PER_ACCOUNT_HOUR, 3600_000);
  private readonly writeLimit = new Limiter(WRITES_PER_MIN, 60_000);
  private readonly readLimit = new Limiter(READS_PER_MIN, 60_000);
  private readonly settingsLimit = new Limiter(SETTINGS_PER_HOUR, 3600_000);
  private readonly reauthLimit = new Limiter(REAUTH_FAILS_PER_HOUR, 3600_000);
  private readonly exportLimit = new Limiter(EXPORTS_PER_DAY, 86_400_000);
  private readonly friendRequestLimit = new Limiter(FRIEND_REQUESTS_PER_HOUR, 3600_000);
  private readonly friendActionLimit = new Limiter(FRIEND_ACTIONS_PER_MIN, 60_000);
  private readonly pilotReadLimit = new Limiter(PILOT_READS_PER_MIN, 60_000);
  private readonly pilotSettingsLimit = new Limiter(PILOT_SETTINGS_PER_MIN, 60_000);
  /** Issue #33: wrong sign-ins from a device that showed a valid proof, per proof. */
  private readonly loginProofLimit = new Limiter(LOGIN_FAILS_PER_ACCOUNT_HOUR, 3600_000);
  private readonly loginInflight = new Map<string, number>();
  private loginInflightTotal = 0;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private backupTimer: ReturnType<typeof setInterval> | null = null;
  private polling = false;
  /** PRAGMA data_version at the last check: it changes when another process wrote. */
  private seenDataVersion = -1;
  /** A fixed salt for the dummy hash of unknown names (same work as a real check). */
  private readonly dummySalt = randomBytes(16).toString('hex');
  /** Issue #33: the key of the device proofs (PROOF_KEY_FILE; a fresh one voids the proofs, nothing else). */
  private proofKey: Buffer = randomBytes(32);
  /** Issue #33: accounts deleted again at start (a restored snapshot brought them back): their grace runs from the first delete, not from this start. */
  private readonly reapplied = new Set<string>();
  /** Issue #39: finished online matches and the payment ledger, in the same database. */
  private readonly history: MatchHistory;
  /** When the match history was last pruned (wall clock); the friends sweep runs with it. */
  private historyPrunedAt = 0;
  /** Issue #123: friendships, social settings and blocks between accounts, in the same database. */
  private readonly friends: FriendStore;
  /** Issue #35: the pilot page switches, in the same database. */
  private readonly pages: PilotPageStore;
  /** Issue #35: the stats strangers see, never a change younger than an hour (in memory). */
  private readonly delayedStats = new DelayedStats();

  private constructor(
    readonly dir: string,
    private readonly opts: AccountsOptions,
    private readonly db: AccountDb,
  ) {
    this.history = new MatchHistory(db);
    this.friends = new FriendStore(db);
    this.pages = new PilotPageStore(db);
    this.log = opts.log ?? ((s) => console.log(s));
    this.now = opts.now ?? Date.now;
    this.maxAccounts = opts.maxAccounts ?? 50;
    this.schemas = { record: opts.recordSchema ?? RECORD_SCHEMA, profile: opts.profileSchema ?? PROFILE_SCHEMA };
  }

  /** Remember a newer-version record's name so nobody else can create an account with it. */
  private reserve(n: Newer): void {
    if (typeof n.name === 'string') this.reserved.add(nameKey(n.name));
  }

  /**
   * Open the store: create / check the folder, open (create, migrate) the database, import old
   * account files, load every account. Null (accounts OFF, one log line) when the folder cannot
   * be written or the database cannot be opened.
   */
  static async open(opts: AccountsOptions): Promise<Accounts | null> {
    const log = opts.log ?? ((s: string) => console.log(s));
    try {
      await mkdir(opts.dir, { recursive: true }).catch(() => {});
      const probe = join(opts.dir, `.write-test-${process.pid}`);
      await writeFile(probe, 'ok');
      await rm(probe, { force: true });
    } catch (e) {
      log(`[accounts] OFF — cannot write ${opts.dir} (${(e as NodeJS.ErrnoException).code ?? (e as Error).message}); the game runs without accounts`);
      return null;
    }
    let db: AccountDb;
    try {
      db = await AccountDb.open(opts.dir, { now: opts.now });
    } catch (e) {
      log(`[accounts] OFF — cannot open ${join(opts.dir, DB_FILE)} (${(e as Error).message}); the game runs without accounts`);
      return null;
    }
    const a = new Accounts(opts.dir, opts, db);
    await a.loadProofKey();
    await a.importJsonFiles();
    a.seenDataVersion = db.dataVersion();
    a.loadAll();
    await a.reapplyDeletions();
    await a.purgeDeleted(true);
    a.pruneHistory();
    if (opts.backupDays && opts.backupDays > 0) {
      a.backup();
      a.backupTimer = setInterval(() => a.backup(), BACKUP_CHECK_MS);
      a.backupTimer.unref?.();
    }
    if (opts.watch !== false) a.pollTimer = setInterval(() => void a.poll(), POLL_MS);
    a.pollTimer?.unref?.();
    return a;
  }

  get size(): number {
    return this.byId.size;
  }

  /**
   * Issue #33: read the device-proof key, or make one. Kept out of the database so a copy of the
   * database or its snapshots cannot forge proofs. Without it (unreadable, or a new folder) a new
   * key is made: earlier proofs stop counting, and those devices sign in under the normal limits.
   */
  private async loadProofKey(): Promise<void> {
    const path = join(this.dir, PROOF_KEY_FILE);
    try {
      const hex = (await readFile(path, 'utf8')).trim();
      if (/^[0-9a-f]{64}$/.test(hex)) {
        this.proofKey = Buffer.from(hex, 'hex');
        return;
      }
    } catch {
      // not made yet
    }
    try {
      await atomicWrite(path, `${this.proofKey.toString('hex')}\n`);
    } catch (e) {
      this.log(`[accounts] could not write ${PROOF_KEY_FILE} (${(e as NodeJS.ErrnoException).code ?? (e as Error).message}): device proofs last until the next restart`);
    }
  }

  /**
   * Issue #33: delete again any account the deletion ledger says was deleted (a snapshot from
   * before the delete was restored), with its first date, so the grace period does not start over.
   * Then forget ledger entries no snapshot can still hold.
   */
  private async reapplyDeletions(): Promise<void> {
    const list = await readDeletions(this.dir);
    const now = this.now();
    const keepMs = deletionLedgerDays(this.opts.backupDays) * 86_400_000;
    const live = list.filter((d) => now - d.at < keepMs);
    for (const d of live) {
      const e = this.byId.get(d.id);
      if (!e) continue;
      try {
        this.db.deleteAccount(d.id, d.at);
        this.reapplied.add(d.id);
        this.drop(e);
        await removeLegacyFiles(this.dir, d.id, false);
        this.log(`[accounts] ${e.rec.name}: deleted again — it was deleted on ${new Date(d.at).toISOString().slice(0, 10)} and came back with a restored snapshot`);
      } catch (x) {
        this.log(`[accounts] ${e.rec.name}: could not delete again (${(x as Error).message}) — it was deleted on ${new Date(d.at).toISOString().slice(0, 10)}; delete it with "accounts delete"`);
      }
    }
    if (live.length !== list.length) await editDeletions(this.dir, (l) => l.filter((d) => now - d.at < keepMs)).catch(() => {});
  }

  /** Issue #32: bring in the old `<id>.json` files not imported yet (the first start imports them all). */
  private async importJsonFiles(): Promise<void> {
    try {
      const r = await importJsonAccounts(this.db, this.dir, (t) => classifyAccountText(t, this.schemas), this.now());
      for (const s of r.skipped) {
        if (s.reason === 'unreadable') this.log(`[accounts] skipped unreadable account file ${s.file}`);
        else if (s.reason === 'name taken') this.log(`[accounts] skipped ${s.file}: the name is already used by another account`);
        else this.log(`[accounts] skipped ${s.file}: an account with this id is already in ${DB_FILE}`);
      }
      for (const f of r.newer) this.log(`[accounts] imported ${f} as it is: written by a newer version of the game`);
      for (const f of r.changed) this.log(`[accounts] ${f} changed after it was imported — the copy in ${DB_FILE} is used (README "Pilot accounts": importing the files again)`);
      if (r.imported.length) this.log(`[accounts] imported ${r.imported.length} account file(s) into ${DB_FILE}; the .json files are left as they are (the rollback copy)`);
    } catch (e) {
      this.log(`[accounts] importing the old account files failed: ${(e as Error).message} — tried again at the next start`);
    }
  }

  private loadAll(): void {
    for (const row of this.db.rows()) this.loadRow(row, true);
    this.log(`[accounts] ON — ${this.byId.size} account(s) in ${join(this.dir, DB_FILE)}`);
  }

  /** Load one database row (at start, or one another process added). */
  private loadRow(row: StoredRow, atStart: boolean): void {
    const r = parseRecord(row.record, this.schemas);
    if (isNewer(r)) {
      this.reserve(r);
      this.notLoaded.set(row.id, row.rowver);
      if (atStart) this.log(`[accounts] NOT LOADED account ${row.id}: written by a newer version of the game (${r.newer}) — left untouched; update this server before that pilot can sign in`);
      return;
    }
    if (r === 'corrupt' || r.rec.id !== row.id) {
      this.notLoaded.set(row.id, row.rowver);
      this.log(`[accounts] skipped unreadable account ${row.id} in ${DB_FILE}`);
      return;
    }
    if (this.byName.has(nameKey(r.rec.name))) {
      this.notLoaded.set(row.id, row.rowver);
      this.log(`[accounts] skipped account ${row.id}: the name is already used by another account`);
      return;
    }
    this.notLoaded.delete(row.id);
    this.add(r.rec, row.rowver, r.backup);
    if (r.backup) this.log(`[accounts] ${r.rec.name}: older version, read as record v${this.schemas.record.version} / profile version ${this.schemas.profile.version}; the original is kept (${r.backup.tag}) before its first save`);
    if (!atStart) this.log(`[accounts] ${r.rec.name}: account appeared in ${DB_FILE} — loaded`);
  }

  private add(rec: AccountRecord, rowver: number, backup: Backup | null = null): Entry {
    this.pruneTokens(rec);
    const e: Entry = { rec, rowver, deleted: false, backup };
    this.byId.set(rec.id, e);
    this.byName.set(nameKey(rec.name), rec.id);
    for (const t of rec.tokens) this.byToken.set(t.hash, rec.id);
    return e;
  }

  private drop(e: Entry): void {
    e.deleted = true;
    this.byId.delete(e.rec.id);
    if (this.byName.get(nameKey(e.rec.name)) === e.rec.id) this.byName.delete(nameKey(e.rec.name));
    for (const t of e.rec.tokens) this.byToken.delete(t.hash);
  }

  private setTokens(e: Entry, tokens: TokenRecord[]): void {
    for (const t of e.rec.tokens) this.byToken.delete(t.hash);
    e.rec.tokens = tokens;
    for (const t of tokens) this.byToken.set(t.hash, e.rec.id);
  }

  private pruneTokens(rec: AccountRecord): void {
    const now = this.now();
    rec.tokens = rec.tokens.filter((t) => now - t.lastUsed < TOKEN_IDLE_MS).slice(-MAX_TOKENS);
  }

  /**
   * Adopt a newer copy of an account (an admin command changed it): sign-in fields from the
   * database; progress from whichever copy has the higher rev. True when memory still differs
   * from the database (then it is written back).
   */
  private adopt(e: Entry, stored: AccountRecord, rowver: number): boolean {
    e.rowver = rowver;
    const oldKey = nameKey(e.rec.name);
    if (this.byName.get(oldKey) === e.rec.id) this.byName.delete(oldKey);
    e.rec.name = stored.name;
    this.byName.set(nameKey(stored.name), e.rec.id);
    e.rec.codeSalt = stored.codeSalt;
    e.rec.codeHash = stored.codeHash;
    // Issue #33: names go with the name.
    e.rec.renamed = stored.renamed;
    e.rec.formerNames = stored.formerNames;
    // Tokens: an admin reset empties them; otherwise keep only tokens the stored copy also has.
    const kept = new Set(stored.tokens.map((t) => t.hash));
    this.setTokens(e, e.rec.tokens.filter((t) => kept.has(t.hash)));
    if (stored.rev >= e.rec.rev) {
      e.rec.rev = stored.rev;
      e.rec.profile = stored.profile;
      e.rec.updated = stored.updated;
      e.rec.devices = stored.devices;
      e.rec.daily = stored.daily;
      return false;
    }
    return true;
  }

  /** Look for other processes' changes (admin commands): changed, new and removed accounts; then the deleted ones past their grace. */
  async poll(): Promise<void> {
    if (this.polling || this.db.closed) return;
    this.polling = true;
    try {
      const dv = this.db.dataVersion();
      if (dv !== this.seenDataVersion) {
        this.seenDataVersion = dv;
        this.syncFromDb();
      }
      await this.purgeDeleted();
      if (this.now() - this.historyPrunedAt >= HISTORY_PRUNE_MS) this.pruneHistory();
    } catch (e) {
      this.log(`[accounts] database check failed: ${(e as Error).message}`);
    } finally {
      this.polling = false;
    }
  }

  private syncFromDb(): void {
    const versions = this.db.versions();
    for (const e of [...this.byId.values()]) {
      if (!e.rowver) continue; // never stored: its own write is still to come
      const v = versions.get(e.rec.id);
      if (v === undefined) {
        this.log(`[accounts] ${e.rec.name}: account removed from ${DB_FILE} — account deleted`);
        this.drop(e);
        continue;
      }
      if (v === e.rowver) continue;
      const row = this.db.row(e.rec.id);
      if (!row) continue;
      const r = parseRecord(row.record, this.schemas);
      if (r === 'corrupt') {
        // Damaged by hand: keep serving the copy in memory; its next save writes it back over.
        e.rowver = row.rowver;
        this.log(`[accounts] ${e.rec.name}: the stored record became unreadable — the copy in memory is kept and written back at the next change`);
        continue;
      }
      if (isNewer(r)) {
        this.newerStored(e, r);
        continue;
      }
      e.backup ??= r.backup;
      if (this.adopt(e, r.rec, row.rowver)) this.persist(e);
      this.log(`[accounts] ${e.rec.name}: account changed in ${DB_FILE} — reloaded`);
    }
    for (const [id, v] of versions) {
      if (this.byId.has(id) || this.notLoaded.get(id) === v) continue;
      const row = this.db.row(id);
      if (row) this.loadRow(row, false);
    }
    for (const id of this.notLoaded.keys()) if (!versions.has(id)) this.notLoaded.delete(id);
  }

  /**
   * Remove deleted accounts older than DELETED_KEEP_DAYS, with the old files they came from. At
   * start (`atOpen`) one already past that is not removed but given its full grace from now: a
   * delete made while no server ran should not vanish the moment one starts. The same for the
   * `<id>.json.deleted` files of accounts deleted before issue #32 (their clock is the file's
   * modification time, stamped by the old delete).
   */
  private async purgeDeleted(atOpen = false): Promise<void> {
    const now = this.now();
    const limit = now - DELETED_KEEP_DAYS * 86_400_000;
    try {
      for (const d of this.db.deletedRows()) {
        if (d.deletedAt > limit) continue;
        const name = nameIn(d.record);
        if (atOpen && !this.reapplied.has(d.id)) {
          this.db.stampDeleted(d.id, now);
          this.log(`[accounts] deleted account ${name} is kept ${DELETED_KEEP_DAYS} more days from now, then removed for good`);
          continue;
        }
        this.db.removeDeleted(d.id);
        await removeLegacyFiles(this.dir, d.id, true);
        this.log(`[accounts] deleted account removed for good (${name}, deleted over ${DELETED_KEEP_DAYS} days ago)`);
        await this.tellSources('forgetForGood', pilotRefIn(d.id, d.record));
      }
    } catch (e) {
      this.log(`[accounts] could not remove deleted accounts: ${(e as Error).message}`);
    }
    let files: string[] = [];
    try {
      files = (await readdir(this.dir)).filter((f) => f.endsWith(DELETED_SUFFIX));
    } catch {
      return;
    }
    for (const f of files) {
      const path = join(this.dir, f);
      const st = await stat(path).catch(() => null);
      if (!st?.isFile() || st.mtimeMs > limit) continue;
      try {
        if (atOpen) {
          const at = new Date(now);
          await utimes(path, at, at);
          this.log(`[accounts] deleted account file ${f} is kept ${DELETED_KEEP_DAYS} more days from now, then removed for good`);
          continue;
        }
        const text = await readFile(path, 'utf8').catch(() => '');
        await unlink(path);
        this.log(`[accounts] deleted account file removed for good (${f}, deleted over ${DELETED_KEEP_DAYS} days ago)`);
        await this.tellSources('forgetForGood', pilotRefIn(f.slice(0, -DELETED_SUFFIX.length), text));
      } catch (e) {
        this.log(`[accounts] could not remove ${f}: ${(e as Error).message}`);
      }
    }
  }

  /** Today's snapshot (if there is none yet) and the retention (BACKUP_DAYS). */
  private backup(): void {
    if (this.db.closed || !this.opts.backupDays) return;
    try {
      const r = nightlyBackup(this.db, this.dir, this.now(), this.opts.backupDays);
      if (r.made) this.log(`[accounts] snapshot backups/${r.made} written (kept ${this.opts.backupDays} days)`);
      if (r.pruned.length) this.log(`[accounts] removed ${r.pruned.length} snapshot(s) older than ${this.opts.backupDays} days`);
    } catch (e) {
      this.log(`[accounts] snapshot failed: ${(e as Error).message} — tried again within the hour`);
    }
  }

  /**
   * Write this account now, in one transaction. Another process may have changed or removed
   * the row since this one last saw it: that is adopted first (or the account dropped).
   */
  private persist(e: Entry, strict = false): void {
    if (e.deleted) return;
    if (this.db.closed) {
      this.log(`[accounts] ${e.rec.name}: not saved — the store is closed`);
      return;
    }
    try {
      const rowver = this.db.tx((): number | null => {
        const now = this.now();
        if (e.rowver) {
          const row = this.db.row(e.rec.id);
          if (!row) {
            this.log(`[accounts] ${e.rec.name}: account removed from ${DB_FILE} — account deleted`);
            this.drop(e);
            return null;
          }
          if (row.rowver !== e.rowver) {
            const r = parseRecord(row.record, this.schemas);
            if (isNewer(r)) {
              this.newerStored(e, r);
              return null;
            }
            if (r !== 'corrupt') {
              e.backup ??= r.backup;
              this.adopt(e, r.rec, row.rowver);
            }
          }
        }
        // Issue #30: the first save after a migration keeps the original first.
        if (e.backup) this.db.keepBackup(e.rec.id, e.backup.tag, e.backup.text, now);
        const text = JSON.stringify(e.rec);
        return e.rowver ? this.db.update(e.rec.id, nameKey(e.rec.name), text, now) : this.db.insert(e.rec.id, nameKey(e.rec.name), text, now);
      });
      if (rowver !== null) {
        e.rowver = rowver;
        e.backup = null;
      } else if (strict) throw new Error(`${e.rec.name}: account removed or rewritten by a newer build meanwhile — not written`);
    } catch (x) {
      // Strict (issue #118: inside a match settle): the caller's whole transaction fails with it.
      if (strict) throw x;
      this.log(`[accounts] ${e.rec.name}: could not save (${(x as NodeJS.ErrnoException).code ?? (x as Error).message}) — kept in memory, retried on the next change`);
    }
  }

  /** A newer version of the game replaced this account's record: stop serving it, never write it. */
  private newerStored(e: Entry, r: Newer): void {
    this.log(`[accounts] ${e.rec.name}: account was rewritten by a newer version of the game (${r.newer}) — no longer served, left untouched`);
    this.drop(e);
    this.reserve(r);
  }

  /** Every change is written when it is made (issue #32); kept for callers that wait for writes (graceful stop, tests). */
  async flush(): Promise<void> {}

  /** Stop the timers and close the database (a write after this is logged and dropped). */
  close(): void {
    if (this.pollTimer) clearInterval(this.pollTimer);
    if (this.backupTimer) clearInterval(this.backupTimer);
    this.pollTimer = null;
    this.backupTimer = null;
    this.db.close();
  }

  // ---------------------------------------------------------------- auth

  private issueToken(e: Entry): string {
    const token = randomBytes(32).toString('base64url');
    const now = this.now();
    const tokens = [...e.rec.tokens, { hash: sha256(token), created: now, lastUsed: now }];
    tokens.sort((a, b) => a.lastUsed - b.lastUsed);
    this.setTokens(e, tokens.slice(-MAX_TOKENS));
    return token;
  }

  /** The account behind a Bearer token (and touches its lastUsed), or null. */
  private authed(auth: string | undefined): { e: Entry; t: TokenRecord } | null {
    const m = /^Bearer ([A-Za-z0-9_-]{20,100})$/.exec(auth ?? '');
    if (!m) return null;
    const h = sha256(m[1]!);
    const id = this.byToken.get(h);
    const e = id ? this.byId.get(id) : undefined;
    const t = e?.rec.tokens.find((x) => timingSafeEqual(Buffer.from(x.hash, 'hex'), Buffer.from(h, 'hex')));
    if (!e || !t) return null;
    const now = this.now();
    if (now - t.lastUsed >= TOKEN_IDLE_MS) {
      this.setTokens(e, e.rec.tokens.filter((x) => x !== t));
      this.persist(e);
      return null;
    }
    if (now - t.lastUsed > LAST_USED_WRITE_MS) {
      t.lastUsed = now;
      this.persist(e);
    } else t.lastUsed = now;
    return { e, t };
  }

  /**
   * The game socket's sign-in (issue #31): the account a session token belongs to, with the
   * name and the level its stored progress has earned, or null (malformed, unknown, expired
   * or deleted). The same check as the API's Bearer token (authed: SHA-256 lookup, timing-safe
   * compare, idle expiry, touches lastUsed); the token is neither kept nor logged.
   */
  authToken(token: unknown): AccountPilot | null {
    if (typeof token !== 'string' || token.length > 100) return null;
    const a = this.authed(`Bearer ${token}`);
    if (!a || a.e.deleted) return null;
    const xp = a.e.rec.profile.xp;
    return { id: a.e.rec.id, name: a.e.rec.name, level: levelFromXp(typeof xp === 'number' && Number.isFinite(xp) ? xp : 0) };
  }

  /**
   * Whether a name is an account's (or a newer-version file's, still reserved), in any casing
   * or width ("ＷＲＥＮＣＨ" is "Wrench"; NFKC): no guest may fly under it (issue #31). Lookalike
   * letters from other scripts (Cyrillic "А") are not caught here — name filtering is #38.
   */
  isRegisteredName(name: string): boolean {
    return this.nameTaken(name) || this.nameTaken(name.normalize('NFKC'));
  }

  private async codeMatches(rec: AccountRecord | null, code: string | null): Promise<boolean> {
    const key = await scrypt(code ?? 'x', rec?.codeSalt ?? this.dummySalt);
    if (!rec || !code) return false;
    const want = Buffer.from(rec.codeHash, 'hex');
    return want.length === key.length && timingSafeEqual(want, key);
  }

  /**
   * Issue #33, device proofs (OWASP "device cookies"): handed to a device when it signs in (or
   * creates the account, or makes a new code), kept by the browser across sign-outs, and shown at
   * the next sign-in so the per-name wrong-try limit does not hold the pilot's own devices back.
   * `<nonce>.<HMAC-SHA256(proofKey, id|nonce|codeHash)>`. The key is PROOF_KEY_FILE, beside the
   * database and not in it, so a copy of the database or a snapshot cannot forge proofs; the code
   * hash in the message makes a new pilot code void them all. Nothing is stored per proof.
   */
  private newDeviceProof(rec: AccountRecord): string {
    const nonce = randomBytes(16).toString('base64url');
    return `${nonce}.${this.proofMac(rec, nonce)}`;
  }

  private proofMac(rec: AccountRecord, nonce: string): string {
    return createHmac('sha256', this.proofKey).update(`${rec.id}|${nonce}|${rec.codeHash}`).digest('base64url');
  }

  /** The proof itself when it is a valid one for this account (the key of its own limit), else null. */
  private deviceProofOk(rec: AccountRecord, raw: unknown): string | null {
    if (typeof raw !== 'string' || raw.length > 100) return null;
    const m = /^([A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{43})$/.exec(raw);
    if (!m) return null;
    const want = Buffer.from(this.proofMac(rec, m[1]!), 'utf8');
    const got = Buffer.from(m[2]!, 'utf8');
    return want.length === got.length && timingSafeEqual(want, got) ? raw : null;
  }

  // ---------------------------------------------------------------- API

  async handle(req: ApiRequest): Promise<ApiResponse> {
    const route = `${req.method} ${req.path}`;
    if (req.method === 'GET' && req.path.startsWith(PILOT_PATH)) return this.pilotPage(req, req.path.slice(PILOT_PATH.length));
    switch (route) {
      case 'POST /api/account/create':
        return this.create(req);
      case 'POST /api/account/login':
        return this.login(req);
      case 'POST /api/account/logout':
        return this.logout(req);
      case 'POST /api/account/logout-all':
        return this.logoutAll(req);
      case 'GET /api/account/export':
        return this.exportData(req);
      case 'POST /api/account/delete':
        return this.deleteAccount(req);
      case 'POST /api/account/rename':
        return this.rename(req);
      case 'POST /api/account/regenerate-code':
        return this.regenerateCode(req);
      case 'GET /api/profile':
        return this.getProfile(req);
      case 'POST /api/profile/ops':
        return this.applyOps(req);
      case 'GET /api/matches':
        return this.recentMatches(req);
      case 'GET /api/friends':
        return this.friendsList(req);
      case 'POST /api/friends/request':
      case 'POST /api/friends/answer':
      case 'POST /api/friends/remove':
      case 'POST /api/friends/block':
      case 'POST /api/friends/unblock':
      case 'POST /api/friends/settings':
        return this.friendsAction(req, req.path.slice('/api/friends/'.length));
      case 'POST /api/pilot/settings':
        return this.pilotSettings(req);
      case 'PUT /api/profile':
        // Issue #37: whole-profile uploads ended; only a page from before the change sends this.
        return err(410, 'use-ops', 'This page is out of date — reload it to keep saving your progress');
      default:
        return err(404, 'not-found', 'Not found');
    }
  }

  /** Taken by an account, a newer-version record, or held for an account that gave it up (issue #33; `except` = that account may take its own back). */
  private nameTaken(name: string, except?: string): boolean {
    const key = nameKey(name);
    const owner = this.byName.get(key);
    if ((owner && owner !== except) || this.reserved.has(key)) return true;
    const heldFor = this.heldFor(key);
    return heldFor !== null && heldFor !== except;
  }

  /** The account a given-up name is still held for (issue #33), or null. */
  private heldFor(key: string): string | null {
    const now = this.now();
    for (const { rec } of this.byId.values()) if (rec.formerNames.some((f) => f.until > now && nameKey(f.name) === key)) return rec.id;
    return null;
  }

  /**
   * POST /api/account/rename {name, pilotCode?} → {name}: the new-account name rules and the name
   * filter, unique, once per RENAME_EVERY_DAYS; needs the pilot code or a recent sign-in (a token
   * alone must not take the pilot's name). The old name is held for the account that long.
   */
  private async rename(req: ApiRequest): Promise<ApiResponse> {
    const a = this.settingsAuth(req);
    if ('status' in a) return a;
    const b = (req.body ?? {}) as Record<string, unknown>;
    const next = cleanAccountName(b.name);
    if (!next) return err(400, 'bad-name', `Pick a name of ${NAME_MIN}–${NAME_MAX} letters or digits (space - _ . allowed)`);
    const badName = this.opts.moderation?.nameProblem(next) ?? null;
    if (badName) return err(400, 'bad-name', badName);
    const e = a.e;
    if (next === e.rec.name) return err(400, 'bad-name', 'That is your name already');
    if (this.nameTaken(next, e.rec.id)) return err(409, 'name-taken', 'That name is taken — pick another');
    const tooSoon = (): ApiResponse | null => {
      const wait = e.rec.renamed + RENAME_EVERY_DAYS * 86_400_000 - this.now();
      return wait > 0 ? err(429, 'rename-limit', `You can change your name once every ${RENAME_EVERY_DAYS} days — next in ${waitText(wait)}`, wait) : null;
    };
    const early = tooSoon();
    if (early) return early;
    const refused = await this.recentOrCode(req, a, b.pilotCode);
    if (refused) return refused;
    // Re-check after the code check's await (two renames sent together must not both land).
    if (e.deleted) return err(401, 'unauthorized', 'Not signed in');
    const late = tooSoon();
    if (late) return late;
    if (this.nameTaken(next, e.rec.id)) return err(409, 'name-taken', 'That name is taken — pick another');
    const old = e.rec.name;
    const oldKey = nameKey(old);
    const at = this.now();
    const undo = { formerNames: e.rec.formerNames, renamed: e.rec.renamed, profile: e.rec.profile, rev: e.rec.rev, updated: e.rec.updated, rowver: e.rowver };
    e.rec.formerNames = [...e.rec.formerNames.filter((f) => f.until > at && nameKey(f.name) !== nameKey(next) && nameKey(f.name) !== oldKey), { name: old, until: at + RENAME_EVERY_DAYS * 86_400_000 }].slice(-8);
    e.rec.renamed = at;
    e.rec.name = next;
    e.rec.profile = { ...e.rec.profile, name: next };
    e.rec.rev++;
    e.rec.updated = at;
    if (this.byName.get(oldKey) === e.rec.id) this.byName.delete(oldKey);
    this.byName.set(nameKey(next), e.rec.id);
    this.persist(e);
    if (e.deleted) return err(401, 'unauthorized', 'Not signed in');
    if (e.rowver === undo.rowver) {
      // Not stored (an admin command took the name in the database meanwhile, or the write failed): back to the old name.
      this.byName.delete(nameKey(next));
      this.byName.set(oldKey, e.rec.id);
      Object.assign(e.rec, { name: old, formerNames: undo.formerNames, renamed: undo.renamed, profile: undo.profile, rev: undo.rev, updated: undo.updated });
      return err(503, 'not-saved', 'The server could not save the new name — try again in a moment');
    }
    if (e.rec.name !== next) {
      // An admin command changed this account meanwhile: its sign-in fields (name included) won when the write adopted them.
      e.rec.profile = { ...e.rec.profile, name: e.rec.name };
      this.persist(e);
      return err(409, 'changed', 'Your account was changed meanwhile — check your name and try again');
    }
    this.log(`[accounts] ${old} renamed to ${next}`);
    return { status: 200, body: { name: next, rev: e.rec.rev, profile: e.rec.profile } };
  }

  private async create(req: ApiRequest): Promise<ApiResponse> {
    const b = (req.body ?? {}) as Record<string, unknown>;
    const now = this.now();
    const name = cleanAccountName(b.name);
    if (!name) return err(400, 'bad-name', `Pick a name of ${NAME_MIN}–${NAME_MAX} letters or digits (space - _ . allowed)`);
    const gate = this.opts.checkJoinCode?.(req.ip, b.joinCode) ?? null;
    if (gate) return err(gate.code === 'join-code-limit' ? 429 : 403, gate.code, gate.message);
    const held = this.opts.moderation?.createProblem(req.ip) ?? null;
    if (held) return err(403, 'banned', held);
    const badName = this.opts.moderation?.nameProblem(name) ?? null;
    if (badName) return err(400, 'bad-name', badName);
    if (this.createLimit.full(req.ip, now)) return err(429, 'create-limit', 'Too many new accounts from your address — try again in an hour');
    if (this.nameTaken(name)) return err(409, 'name-taken', 'That name is taken — pick another');
    if (this.byId.size >= this.maxAccounts) return err(403, 'accounts-full', 'This server has no room for more accounts — ask whoever runs it');
    let profile = syncedProfile({ ...defaultProfile(), name, version: this.schemas.profile.version }) as unknown as Record<string, unknown>;
    let imported: 'none' | 'full' | 'capped' = 'none';
    if (b.profile !== undefined && b.profile !== null) {
      const c = cleanProfile(b.profile, name, this.schemas.profile);
      if ('status' in c) return c;
      // Issue #37: the guest's progress, once, capped at about two hours of play.
      const guest = readSynced(defaultProfile(), c.profile, name, this.schemas.profile);
      const s = capStarterImport(guest.profile);
      profile = syncedProfile(s.profile) as unknown as Record<string, unknown>;
      imported = s.capped ? 'capped' : 'full';
    }
    const code = newPilotCode();
    const salt = randomBytes(16).toString('hex');
    const hash = (await scrypt(normalisePilotCode(code)!, salt)).toString('hex');
    // Re-check after the await: another request may have taken the name meanwhile.
    if (this.nameTaken(name)) return err(409, 'name-taken', 'That name is taken — pick another');
    if (this.byId.size >= this.maxAccounts) return err(403, 'accounts-full', 'This server has no room for more accounts — ask whoever runs it');
    const rec: AccountRecord = { v: this.schemas.record.version, id: randomBytes(8).toString('hex'), name, codeSalt: salt, codeHash: hash, tokens: [], rev: 1, profile, created: now, updated: now, devices: {}, daily: { day: '', credits: 0, xp: 0, components: 0 }, renamed: 0, formerNames: [] };
    const e = this.add(rec, 0);
    const token = this.issueToken(e);
    this.persist(e);
    // Issue #32: a pilot code is only handed out for an account that is stored (the write can fail,
    // e.g. an admin command brought back a deleted account with this name a moment ago).
    if (!e.rowver) {
      this.drop(e);
      return err(503, 'not-saved', 'The server could not save the new account — try again in a moment');
    }
    this.createLimit.add(req.ip, now);
    this.log(`[accounts] created ${name} (${this.byId.size} accounts)${imported === 'capped' ? ' — guest progress capped (starter import)' : ''}`);
    return { status: 200, body: { name, pilotCode: code, token, deviceProof: this.newDeviceProof(rec), rev: rec.rev, profile: rec.profile, imported } };
  }

  private async login(req: ApiRequest): Promise<ApiResponse> {
    const b = (req.body ?? {}) as Record<string, unknown>;
    const now = this.now();
    const rawName = typeof b.name === 'string' ? b.name.slice(0, 64) : '';
    const key = nameKey(cleanName(rawName, '') || rawName.trim());
    const ipFull = this.loginIpLimit.refusal(req.ip, now, 'login-limit', 'Too many wrong tries — wait {wait} and try again');
    if (ipFull) return ipFull;
    const id = this.byName.get(key);
    const e = id ? this.byId.get(id) : undefined;
    // Issue #33: a device that signed in to this account before shows its proof and is not held
    // back by the per-name limit (a stranger's wrong tries must not lock the pilot out of their own
    // devices; OWASP "device cookies"). It has a limit of its own, and the per-address one still applies.
    const proof = e ? this.deviceProofOk(e.rec, b.deviceProof) : null;
    // Counted per name whether or not the account exists (no hint which names exist).
    const held = proof
      ? this.loginProofLimit.refusal(proof, now, 'login-limit', 'Too many wrong tries — try again in {wait}')
      : this.loginNameLimit.refusal(key, now, 'login-limit', 'Too many wrong tries for this pilot from new devices — try again in {wait}, or from a device you signed in on before');
    if (held) return held;
    const code = normalisePilotCode(b.pilotCode);
    const ok = await this.hashing(req.ip, () => this.codeMatches(e?.rec ?? null, code));
    if (ok === 'busy') return err(429, 'login-limit', 'Busy — try again in a moment');
    if (!ok || !e || e.deleted) {
      this.loginIpLimit.add(req.ip, now);
      if (proof) this.loginProofLimit.add(proof, now);
      else this.loginNameLimit.add(key, now);
      return err(401, 'login-failed', 'That name and pilot code do not match');
    }
    // Only a sign-in from a new device clears the name's count: the pilot's own devices must not
    // reset a stranger's guessing budget either.
    if (!proof) this.loginNameLimit.clear(key);
    // Issue #38: the right code, but the pilot is banned — said plainly (they proved who they are).
    const banned = this.opts.moderation?.signInProblem({ id: e.rec.id, name: e.rec.name }) ?? null;
    if (banned) return err(403, 'banned', banned);
    const token = this.issueToken(e);
    this.persist(e);
    return { status: 200, body: { name: e.rec.name, token, deviceProof: proof ?? this.newDeviceProof(e.rec), rev: e.rec.rev, profile: e.rec.profile } };
  }

  private logout(req: ApiRequest): ApiResponse {
    const a = this.authed(req.auth);
    if (!a) return err(401, 'unauthorized', 'Not signed in');
    this.setTokens(a.e, a.e.rec.tokens.filter((t) => t !== a.t));
    this.persist(a.e);
    return { status: 200, body: { ok: true } };
  }

  // ---------------------------------------------------------------- account settings (issue #33)

  /** A signed-in pilot for an account-settings action, counted against SETTINGS_PER_HOUR. */
  private settingsAuth(req: ApiRequest): { e: Entry; t: TokenRecord } | ApiResponse {
    const a = this.authed(req.auth);
    if (!a) return err(401, 'unauthorized', 'Not signed in');
    const now = this.now();
    const full = this.settingsLimit.refusal(a.e.rec.id, now, 'rate-limit', 'Too many account changes — try again in {wait}');
    if (full) return full;
    this.settingsLimit.add(a.e.rec.id, now);
    return a;
  }

  /**
   * The pilot code typed again for a sensitive change: the same scrypt check as a sign-in, under
   * the same in-flight caps; a wrong one counts against this address (LOGIN_FAILS_PER_MIN) and
   * against the account (only its own signed-in devices can reach this, so no stranger can use
   * it to lock the pilot out). Null = right.
   */
  private async reauth(req: ApiRequest, e: Entry, raw: unknown): Promise<ApiResponse | null> {
    const now = this.now();
    const held = this.loginIpLimit.refusal(req.ip, now, 'login-limit', 'Too many wrong tries — try again in {wait}') ?? this.reauthLimit.refusal(e.rec.id, now, 'login-limit', 'Too many wrong pilot codes — try again in {wait}');
    if (held) return held;
    const ok = await this.hashing(req.ip, () => this.codeMatches(e.rec, normalisePilotCode(raw)));
    if (ok === 'busy') return err(429, 'login-limit', 'Busy — try again in a moment');
    if (!ok || e.deleted) {
      this.loginIpLimit.add(req.ip, now);
      this.reauthLimit.add(e.rec.id, now);
      return err(401, 'code-wrong', 'That is not your pilot code');
    }
    return null;
  }

  /** Run a code check under the in-flight caps (LOGIN_INFLIGHT_*), or 'busy'. */
  private async hashing(ip: string, check: () => Promise<boolean>): Promise<boolean | 'busy'> {
    const mine = this.loginInflight.get(ip) ?? 0;
    if (mine >= LOGIN_INFLIGHT_PER_IP || this.loginInflightTotal >= LOGIN_INFLIGHT_TOTAL) return 'busy';
    this.loginInflight.set(ip, mine + 1);
    this.loginInflightTotal++;
    try {
      return await check();
    } finally {
      this.loginInflightTotal--;
      const left = (this.loginInflight.get(ip) ?? 1) - 1;
      if (left > 0) this.loginInflight.set(ip, left);
      else this.loginInflight.delete(ip);
    }
  }

  /** The code typed again, or a sign-in on this device within REAUTH_FRESH_MS. Null = proven. */
  private async recentOrCode(req: ApiRequest, a: { e: Entry; t: TokenRecord }, raw: unknown): Promise<ApiResponse | null> {
    if (raw === undefined || raw === null || raw === '') {
      if (this.now() - a.t.created <= REAUTH_FRESH_MS) return null;
      return err(403, 'reauth', 'Enter your current pilot code to do this');
    }
    return this.reauth(req, a.e, raw);
  }

  /**
   * POST /api/account/regenerate-code {pilotCode?} → {pilotCode, token}: a new pilot code, shown
   * once. Every session of the account ends, this one too; this device gets a fresh token.
   */
  private async regenerateCode(req: ApiRequest): Promise<ApiResponse> {
    const a = this.settingsAuth(req);
    if ('status' in a) return a;
    const b = (req.body ?? {}) as Record<string, unknown>;
    const refused = await this.recentOrCode(req, a, b.pilotCode);
    if (refused) return refused;
    const code = newPilotCode();
    const salt = randomBytes(16).toString('hex');
    const hash = (await scrypt(normalisePilotCode(code)!, salt)).toString('hex');
    if (a.e.deleted) return err(401, 'unauthorized', 'Not signed in');
    const before = a.e.rowver;
    const oldCode = { codeSalt: a.e.rec.codeSalt, codeHash: a.e.rec.codeHash };
    a.e.rec.codeSalt = salt;
    a.e.rec.codeHash = hash;
    this.setTokens(a.e, []);
    const token = this.issueToken(a.e);
    this.persist(a.e);
    // Only a code that is stored is handed out (as for create): the write can fail, or adopt an
    // admin command's change to the sign-in fields (a reset code) made a moment ago.
    if (a.e.deleted || a.e.rowver === before || a.e.rec.codeHash !== hash) {
      if (a.e.rowver === before) Object.assign(a.e.rec, oldCode); // memory keeps matching the database
      this.log(`[accounts] ${a.e.rec.name}: new pilot code not saved`);
      return err(503, 'not-saved', 'The server could not save a new pilot code — your code is unchanged; this browser may need to sign in again');
    }
    this.log(`[accounts] ${a.e.rec.name}: new pilot code (every device signed out)`);
    return { status: 200, body: { pilotCode: code, token, deviceProof: this.newDeviceProof(a.e.rec) } };
  }

  /**
   * GET /api/account/export → everything stored about the account, as JSON for the pilot to keep
   * (right of access and portability): the record without the code hash and token hashes, the
   * copies kept from before version migrations (stripped the same way), and each other store's
   * part (PersonalDataSource). EXPORTS_PER_DAY per account.
   */
  private async exportData(req: ApiRequest): Promise<ApiResponse> {
    const a = this.settingsAuth(req);
    if ('status' in a) return a;
    const now = this.now();
    const id = a.e.rec.id;
    const full = this.exportLimit.refusal(id, now, 'rate-limit', `You can download your data ${EXPORTS_PER_DAY} times a day — next in {wait}`);
    if (full) return full;
    this.exportLimit.add(id, now);
    const pilot = pilotRef(a.e.rec);
    const body: Record<string, unknown> = {
      exported: new Date(now).toISOString(),
      server: 'BOLTYARD',
      account: publicRecord(a.e.rec as unknown as Record<string, unknown>),
      olderCopies: a.e.rowver && !this.db.closed ? this.db.backups(id).map((b) => ({ tag: b.tag, record: publicRecordText(b.text) })) : [],
    };
    for (const s of this.dataSources) {
      if (!s.export) continue;
      try {
        body[s.key] = await s.export(pilot);
      } catch (e) {
        body[s.key] = { error: 'could not be read just now — try again later' };
        this.log(`[accounts] export: ${s.key} failed (${(e as Error).message})`);
      }
    }
    // Each other store says in its own section what it leaves out (other players' data).
    body.withheld = ['Your pilot code is not stored, only a salted hash of it; that hash and the hashes of your sign-in tokens are left out for security.'];
    this.log(`[accounts] ${a.e.rec.name}: downloaded their data`);
    return { status: 200, body };
  }

  /**
   * POST /api/account/delete {confirm: <the pilot name>} or {pilotCode}: the name typed as a guard
   * against a slip, or the pilot code instead (the issue's rule). Not the code as well: the browser
   * no longer keeps it, and a pilot who lost it must still be able to erase their account; what a
   * stolen token could do here is bounded by the admin's undo. Every session ends at once; the
   * record (without them) is kept DELETED_KEEP_DAYS so the admin can undo it (`accounts
   * undelete`), then removed for good with what other stores hold.
   */
  private async deleteAccount(req: ApiRequest): Promise<ApiResponse> {
    const a = this.settingsAuth(req);
    if ('status' in a) return a;
    const b = (req.body ?? {}) as Record<string, unknown>;
    const e = a.e;
    const typed = typeof b.confirm === 'string' ? b.confirm.normalize('NFC').replace(/\s+/g, ' ').trim() : '';
    if (typed) {
      if (nameKey(typed) !== nameKey(e.rec.name)) return err(400, 'confirm', 'Type your pilot name exactly to confirm');
    } else {
      if (b.pilotCode === undefined || b.pilotCode === null || b.pilotCode === '') return err(400, 'confirm', 'Type your pilot name to confirm');
      const refused = await this.reauth(req, e, b.pilotCode);
      if (refused) return refused;
    }
    if (e.deleted) return err(401, 'unauthorized', 'Not signed in');
    const now = this.now();
    const pilot = pilotRef(e.rec);
    // Issue #124: whose presence graph loses this pilot (read before the account goes).
    let watchers: string[] = [];
    try {
      watchers = this.friends.acceptedFriends(e.rec.id);
    } catch {
      /* the graph's own refresh catches up */
    }
    this.setTokens(e, []);
    try {
      this.db.tx(() => {
        // The sessions go now (stored without them first), the rest after the grace period.
        const before = e.rowver;
        this.persist(e);
        if (e.rowver === before) throw new Error('could not store the signed-out record');
        if (!this.db.deleteAccount(e.rec.id, now)) throw new Error('the account row is gone');
      });
    } catch (x) {
      this.log(`[accounts] ${e.rec.name}: delete failed (${(x as Error).message})`);
      return err(503, 'not-saved', 'The server could not delete the account just now — you are signed out; sign in and try again in a moment');
    }
    this.drop(e);
    await removeLegacyFiles(this.dir, e.rec.id, false);
    await noteDeletion(this.dir, e.rec.id, now).catch((x: unknown) => this.log(`[accounts] could not note the delete in ${DELETIONS_FILE} (${(x as Error).message})`));
    this.log(`[accounts] ${e.rec.name} deleted their account (kept ${DELETED_KEEP_DAYS} days for an undo, then removed for good)`);
    await this.tellSources('forgetNow', pilot);
    this.socialChanged([e.rec.id, ...watchers]);
    return { status: 200, body: { ok: true, removedAfter: new Date(now + DELETED_KEEP_DAYS * 86_400_000).toISOString() } };
  }

  /** Ask every other store to forget a pilot (errors are logged; the account side is done either way). */
  private async tellSources(what: 'forgetNow' | 'forgetForGood', pilot: PilotRef): Promise<void> {
    for (const s of this.dataSources) {
      try {
        await s[what]?.(pilot);
      } catch (x) {
        this.log(`[accounts] ${s.key}: could not forget a deleted pilot (${(x as Error).message})`);
      }
    }
  }

  /** Issue #33: sign out every device of this pilot, this one too. */
  private logoutAll(req: ApiRequest): ApiResponse {
    const a = this.settingsAuth(req);
    if ('status' in a) return a;
    this.setTokens(a.e, []);
    this.persist(a.e);
    this.log(`[accounts] ${a.e.rec.name}: signed out on every device`);
    return { status: 200, body: { ok: true } };
  }

  private getProfile(req: ApiRequest): ApiResponse {
    const a = this.authed(req.auth);
    if (!a) return err(401, 'unauthorized', 'Not signed in');
    const now = this.now();
    if (this.readLimit.full(a.t.hash, now)) return err(429, 'rate-limit', 'Too many requests — slow down');
    this.readLimit.add(a.t.hash, now);
    // Issue #33: a device proof with every read, so a browser signed in before proofs existed (or
    // after a rename) has one for its next sign-in.
    return { status: 200, body: { name: a.e.rec.name, rev: a.e.rec.rev, profile: a.e.rec.profile, deviceProof: this.newDeviceProof(a.e.rec) } };
  }

  /** The account's progress as a full profile the shared rules work on (defaults for this device's parts). */
  private profileOf(rec: AccountRecord): ProfileData {
    const r = readSynced(defaultProfile(), rec.profile, rec.name, this.schemas.profile);
    if (r.status !== 'current' && r.status !== 'migrated') this.log(`[accounts] ${rec.name}: stored progress is ${r.status}; operations start from a fresh profile`);
    return r.profile;
  }

  /**
   * POST /api/profile/ops {device, ops: [{seq, op}]} (issue #37): apply each op the device has
   * not sent before, in order, with the shared rules. A refused op is skipped and reported; the
   * rest still apply. Reported battles are clamped (ops.ts) and capped per UTC day.
   * → {rev, profile, seq (the device's last op number applied), rejected: [{seq, error}]}.
   */
  private applyOps(req: ApiRequest): ApiResponse {
    const a = this.authed(req.auth);
    if (!a) return err(401, 'unauthorized', 'Not signed in');
    const now = this.now();
    if (this.writeLimit.full(a.t.hash, now)) return err(429, 'rate-limit', 'Saving too often — try again in a minute');
    this.writeLimit.add(a.t.hash, now);
    const b = (req.body ?? {}) as Record<string, unknown>;
    if (typeof b.device !== 'string' || !DEVICE_ID_RE.test(b.device)) return err(400, 'bad-request', 'device missing');
    if (!Array.isArray(b.ops)) return err(400, 'bad-request', 'ops missing');
    if (b.ops.length > MAX_OPS_PER_REQUEST) return err(413, 'too-large', `At most ${MAX_OPS_PER_REQUEST} operations at a time`);
    const device = b.device;
    const rec = a.e.rec;
    const devices = { ...rec.devices };
    const lastBefore = devices[device]?.seq ?? 0;
    let last = lastBefore;
    let p = this.profileOf(rec);
    const today = new Date(now).toISOString().slice(0, 10);
    const rejected: { seq: number; error: string }[] = [];
    let applied = 0;
    for (const item of b.ops as unknown[]) {
      const seq = (item as { seq?: unknown } | null)?.seq;
      if (typeof seq !== 'number' || !Number.isInteger(seq) || seq <= last) continue; // sent before (or not numbered)
      last = seq;
      const r = this.applyOne(rec, p, (item as { op?: unknown }).op, today);
      if (r.ok) {
        p = r.profile;
        applied++;
      } else rejected.push({ seq, error: r.error });
    }
    if (last !== lastBefore) {
      devices[device] = { seq: last, at: now };
      const ids = Object.keys(devices).sort((x, y) => devices[y]!.at - devices[x]!.at);
      for (const id of ids.slice(MAX_DEVICES)) delete devices[id];
      rec.devices = devices;
      if (applied) {
        rec.profile = syncedProfile(p) as unknown as Record<string, unknown>;
        rec.rev++;
        rec.updated = now;
      }
      this.persist(a.e);
    }
    return { status: 200, body: { name: rec.name, rev: rec.rev, profile: rec.profile, seq: last, rejected } };
  }

  /**
   * One op from a device, on a copy of the profile: parsed, applied with the shared rules, and
   * kept only if it stays within the day's cap on reported battle rewards (a battle, or the
   * crate one rolled) and the size cap. The day's tally is updated only for a kept op.
   */
  private applyOne(rec: AccountRecord, current: ProfileData, raw: unknown, today: string): { ok: true; profile: ProfileData } | { ok: false; error: string } {
    const op = parseOp(raw);
    if (!op) return { ok: false, error: 'Unknown or malformed operation' };
    // Issue #39: an online battle the server pays itself, once per match and account. A browser
    // that finished one offline (it lost the connection) reports it with the match id: refused
    // when the server paid it or is still running it with this pilot (it pays at the end), and
    // counted (as an offline battle, capped) only for a match the server never paid, which the
    // ledger then marks paid so neither side pays it again.
    const match = op.op === 'battle' ? op.result.match : undefined;
    if (match) {
      const why = this.onlineBattleRefusal(match, rec.id);
      if (why) return { ok: false, error: why };
    }
    const p = JSON.parse(JSON.stringify(current)) as ProfileData;
    const r = applyOp(p, op, { today });
    if (!r.ok) return r;
    let tally = rec.daily;
    if (op.op === 'battle' || op.op === 'openCrate') {
      const t = addToDailyTally(rec.daily, today, { credits: p.credits - current.credits, xp: p.xp - current.xp, components: totalComponents(p) - totalComponents(current) });
      if (!t) return { ok: false, error: "Today's limit for offline battle rewards is reached — it starts again at midnight UTC" };
      tally = t;
    }
    if (Buffer.byteLength(JSON.stringify(syncedProfile(p))) > MAX_PROFILE_BYTES) return { ok: false, error: 'The progress data is too large' };
    if (match) {
      // The claim commits on its own: should the record's write then fail, the record stays in
      // memory and is written with its next change (as for any op), so the claim never strands it.
      try {
        if (!this.history.claimPayment(match, rec.id, 'report', this.now())) return { ok: false, error: ONLINE_PAID };
      } catch (e) {
        this.log(`[accounts] could not write the match ledger: ${(e as Error).message}`);
        return { ok: false, error: 'Online battles cannot be saved right now — try again later' };
      }
    }
    rec.daily = tally;
    return { ok: true, profile: p };
  }

  /** Why a battle reported with this online match id may not count for this account (issue #39), or null. */
  private onlineBattleRefusal(match: string, accountId: string): string | null {
    try {
      if (this.history.paid(match, accountId)) return ONLINE_PAID;
      // Issue #118: the server still owes it (it could not pay it yet, or it stopped mid-match): it pays it soon.
      if (this.history.owes(match, accountId)) return ONLINE_OWED;
    } catch (e) {
      this.log(`[accounts] could not read the match ledger: ${(e as Error).message}`);
      return 'Online battles cannot be saved right now — try again later';
    }
    return this.opts.liveMatch?.(match, accountId) ? ONLINE_PENDING : null;
  }

  /**
   * Issue #39 (GameServer → PilotDirectory.settleMatch): record a finished online match and pay
   * its pilot accounts from the server's own results, with the shared rules (applyBattleResult,
   * the reward counting for the platform holding the flown robot's parts), in one transaction.
   * Each account is paid at most once per match (the ledger: a battle its browser reported for
   * this match first, or an earlier settle, means no pay now). Guests are stored by name only
   * and not paid (their browser pays them). → the accounts paid now, with what each got.
   *
   * Issue #118: all or nothing. The match's owed rows go in the same transaction; an account record
   * that cannot be written fails the whole settle (it is not kept in memory for later, as other
   * changes are), and when the transaction fails the server's copy of each account is put back as
   * it was, so the retry (GameServer) or the next start (settleOwed) pays it exactly once. Throws then.
   */
  settleMatch(m: FinishedMatch): Map<string, RewardSummary> {
    const paid = new Map<string, RewardSummary>();
    if (this.db.closed) {
      this.log(`[accounts] match ${m.id} not recorded — the store is closed`);
      return paid;
    }
    const pending: { e: Entry; profile: ProfileData; summary: RewardSummary }[] = [];
    const before: SettleUndo[] = [];
    const now = this.now();
    try {
      this.settleTx(m, now, pending, before, paid);
    } catch (e) {
      for (const b of before) {
        b.e.rec.profile = b.profile;
        b.e.rec.rev = b.rev;
        b.e.rec.updated = b.updated;
        b.e.rec.devices = b.devices;
        b.e.rec.daily = b.daily;
        b.e.rowver = b.rowver;
        b.e.backup = b.backup;
      }
      paid.clear();
      throw e;
    }
    return paid;
  }

  /** settleMatch's transaction: fills `pending` (who is paid), `before` (each paid account as it was) and `paid`. */
  private settleTx(m: FinishedMatch, now: number, pending: { e: Entry; profile: ProfileData; summary: RewardSummary }[], before: SettleUndo[], paid: Map<string, RewardSummary>): void {
    this.db.tx(() => {
      const rows: MatchPlayerRow[] = [];
      for (const pl of m.pilots) {
        const e = pl.accountId ? this.byId.get(pl.accountId) : undefined;
        const live = e && !e.deleted ? e : undefined;
        let pay: { profile: ProfileData; summary: RewardSummary } | null = null;
        if (live && this.history.claimPayment(m.id, live.rec.id, 'server', now)) {
          const profile = this.profileOf(live.rec);
          const summary = applyBattleResult(profile, rewardSlot(profile, pl.loadout), pl.result);
          pay = { profile, summary };
          pending.push({ e: live, ...pay });
        }
        const r = pl.result;
        rows.push({
          seat: pl.seat,
          accountId: live ? live.rec.id : null,
          name: pl.name,
          team: pl.team,
          kills: r.kills,
          deaths: r.died ? 1 : 0,
          damage: Math.round(r.damage),
          objectives: r.objectiveActions,
          outcome: r.outcome,
          left: pl.left,
          credits: pay ? pay.summary.credits : null,
          xp: pay ? pay.summary.xp : null,
        });
      }
      this.history.record({ id: m.id, room: m.room, mode: m.mode, map: m.map, started: m.started, ended: m.ended, winner: m.winner, reason: m.reason.slice(0, 120) }, rows);
      this.history.clearOwed(m.id);
      // The accounts' records in the same transaction (persist joins it, strict: a record that
      // cannot be written fails the settle, issue #118). What each was is kept first, for a rollback.
      for (const { e, profile, summary } of pending) {
        before.push({ e, profile: e.rec.profile, rev: e.rec.rev, updated: e.rec.updated, devices: e.rec.devices, daily: e.rec.daily, rowver: e.rowver, backup: e.backup });
        e.rec.profile = syncedProfile(profile) as unknown as Record<string, unknown>;
        e.rec.rev++;
        e.rec.updated = now;
        this.persist(e, true);
        paid.set(e.rec.id, summary);
      }
    });
  }

  /**
   * Issue #118 (GameServer → PilotDirectory.saveOwed): keep what this match owes its pilot
   * accounts until it is paid: its last tally while it runs (final false: a hard crash pays a
   * draw from it at the next start), or its real result when paying it failed (final true).
   * Throws when it cannot be written.
   */
  saveOwed(m: FinishedMatch, final: boolean): void {
    if (this.db.closed) return;
    this.history.owe(m, this.now(), final);
  }

  /**
   * Issue #118 (GameServer, at its start and on each retry): pay every match still owed, each in
   * its own settle (settleMatch: once per match and account, whoever paid first), skipping those
   * `skip` names (a match this process is still running, or is about to retry itself).
   * → the matches paid, with each account's pay, and how many could not be paid (left for later).
   */
  settleOwed(skip: (matchId: string) => boolean = () => false): OwedSettlement {
    const out: OwedSettlement = { settled: [], failed: 0 };
    if (this.db.closed) return out;
    let owed: ReturnType<MatchHistory['owedMatches']>;
    try {
      owed = this.history.owedMatches();
    } catch (e) {
      this.log(`[accounts] could not read the owed match pay: ${(e as Error).message}`);
      out.failed = 1;
      return out;
    }
    for (const o of owed) {
      if (skip(o.match.id)) continue;
      try {
        out.settled.push({ match: o.match, paid: this.settleMatch(o.match) });
      } catch (e) {
        out.failed++;
        this.log(`[accounts] match ${o.match.id}: paying what it owes failed: ${(e as Error).message} — tried again later`);
      }
    }
    return out;
  }

  /**
   * Every store with data about pilots (issue #33's hook): the match history (issue #39, in this
   * database) first, then the ones serve.ts wires (telemetry, moderation). The history goes in the
   * data download as `matchHistory`; a delete request scrubs the pilot's name in it, and the
   * removal for good deletes their rows and payments (server/matchHistory.ts).
   */
  private get dataSources(): PersonalDataSource[] {
    const history: PersonalDataSource = {
      key: 'matchHistory',
      export: (p) => this.history.exportFor(p.id),
      forgetNow: (p) => this.history.forgetNow(p.id),
      forgetForGood: (p) => this.history.forgetForGood(p.id),
    };
    // Issue #123: friends need nothing at the delete request — a pilot whose account is deleted is
    // left out of every list at once (friendsView keeps only loaded accounts), and an undelete
    // shows them again; their rows go when the account is removed for good.
    const friends: PersonalDataSource = {
      key: 'friends',
      export: (p) => this.friends.exportFor(p.id, (id) => this.liveEntry(id)?.rec.name ?? DELETED_PILOT),
      forgetForGood: (p) => this.friends.forgetForGood(p.id),
    };
    // Issue #35: the profile page switches; a deleted account has no page (the lookup skips it), and the row goes with it for good.
    const page: PersonalDataSource = {
      key: 'pilotPage',
      export: (p) => this.pages.exportFor(p.id),
      forgetForGood: (p) => this.pages.forgetForGood(p.id),
    };
    return [history, friends, page, ...(this.opts.personalData ?? [])];
  }

  // ---------------------------------------------------------------- friends (issue #123)

  /** A loaded, not deleted account. */
  private liveEntry(id: string): Entry | null {
    const e = this.byId.get(id);
    return e && !e.deleted ? e : null;
  }

  /** The account a pilot name belongs to (any casing or width, as names are unique), or null. */
  private accountNamed(raw: string): Entry | null {
    const name = raw.normalize('NFC').replace(/\s+/g, ' ').trim();
    const id = this.byName.get(nameKey(name)) ?? this.byName.get(nameKey(name.normalize('NFKC')));
    return id ? this.liveEntry(id) : null;
  }

  /** What the Friends panel shows: friends and requests with current names (deleted accounts left out), the pilots you blocked, your settings. */
  private friendsView(e: Entry): Record<string, unknown> {
    const now = this.now();
    const friends: { id: string; name: string; state: FriendState; since: number }[] = [];
    for (const f of this.friends.list(e.rec.id, now)) {
      const o = this.liveEntry(f.id);
      if (o) friends.push({ id: f.id, name: o.rec.name, state: f.state, since: f.since });
    }
    const blocked: { id: string; name: string; since: number }[] = [];
    for (const b of this.friends.blocks(e.rec.id)) {
      const o = this.liveEntry(b.id);
      if (o) blocked.push({ id: b.id, name: o.rec.name, since: b.since });
    }
    return { friends, blocked, settings: this.friends.settings(e.rec.id) };
  }

  /**
   * Issue #124: a pilot account's presence graph (the game server's PilotDirectory.social): its
   * accepted friends with live accounts and no block either way, and who sees it online. Null for
   * an account that is gone or deleted (it watches nobody and nobody sees it). A database that
   * cannot answer throws (logged): the game server then keeps the graph it had.
   */
  social(accountId: string): SocialGraphEntry | null {
    if (!this.liveEntry(accountId)) return null;
    try {
      const friends = this.friends.acceptedFriends(accountId).filter((id) => this.liveEntry(id));
      const settings = this.friends.settings(accountId);
      // Issue #125: invites follow the invite switch, and a block stops invites, asks and Join both ways.
      return { friends, showOnline: settings.showOnline, invites: settings.invites, blocked: this.friends.blocks(accountId).map((b) => b.id) };
    } catch (x) {
      this.log(`[accounts] friends: could not read a presence graph (${(x as Error).message})`);
      throw x;
    }
  }

  /**
   * Issue #125: whether either pilot account blocked the other (the game server's
   * PilotDirectory.blocked: invites, asks and Join stop at a block, also with a party member who
   * is offline, whose presence graph is not held). Throws when the database cannot answer.
   */
  blocked(a: string, b: string): boolean {
    return this.friends.isBlocked(a, b) || this.friends.isBlocked(b, a);
  }

  /** Issue #124: tell the game server whose friends or settings changed (it never throws into a request). */
  private socialChanged(ids: string[]): void {
    try {
      this.opts.socialChanged?.(ids);
    } catch (x) {
      this.log(`[accounts] presence: could not pass on a friends change (${(x as Error).message})`);
    }
  }

  /** GET /api/friends → friendsView. */
  private friendsList(req: ApiRequest): ApiResponse {
    const a = this.authed(req.auth);
    if (!a) return err(401, 'unauthorized', 'Not signed in');
    const now = this.now();
    if (this.readLimit.full(a.t.hash, now)) return err(429, 'rate-limit', 'Too many requests — slow down');
    this.readLimit.add(a.t.hash, now);
    try {
      return { status: 200, body: this.friendsView(a.e) };
    } catch (x) {
      this.log(`[accounts] friends: could not read (${(x as Error).message})`);
      return err(503, 'not-saved', 'Friends cannot be read right now — try again later');
    }
  }

  /**
   * POST /api/friends/<action> → friendsView (plus `result` for a request):
   *   request {name}            ask a pilot by their exact name (FRIEND_REQUESTS_PER_HOUR, shared by every lookup by name)
   *   answer {id, accept}       accept or decline a request sent to you
   *   remove {id}               end a friendship, withdraw your request, or drop one sent to you
   *   block / unblock {id|name} a block between two pilot accounts (the lobby's Block, #38)
   *   settings {showOnline?, invites?, requests?}  the privacy switches (any of them, issue #124):
   *                             who sees you online 'friends' | 'nobody' ("Appear offline"), who can
   *                             invite you 'friends' | 'nobody', who can send you requests 'everyone' | 'nobody'
   * Only signed-in pilots; the other pilot must be a pilot account. A blocked pilot's request is
   * answered exactly like one that was sent.
   */
  private friendsAction(req: ApiRequest, action: string): ApiResponse {
    const a = this.authed(req.auth);
    if (!a) return err(401, 'unauthorized', 'Not signed in');
    const me = a.e;
    const now = this.now();
    const b = (req.body ?? {}) as Record<string, unknown>;
    // The other pilot: by name (a request, or a block from a lobby seat) or by account id (a row of the panel).
    const byName = typeof b.name === 'string' && b.name.length <= 64 && b.name.trim() ? b.name : null;
    const byId = action !== 'request' && typeof b.id === 'string' && ACCOUNT_ID_RE.test(b.id) ? b.id : null;
    // Anything looked up by name counts against the hourly request limit, found or not, so names
    // cannot be probed faster through block or unblock; the rest against the per-minute one.
    const limit = byName ? this.friendRequestLimit : this.friendActionLimit;
    const full = limit.refusal(me.rec.id, now, 'rate-limit', byName ? `You can look up ${FRIEND_REQUESTS_PER_HOUR} pilots by name an hour (friend requests and blocks) — next in {wait}` : 'Too many changes to your friends — try again in {wait}');
    if (full) return full;
    try {
      if (action === 'settings') {
        const patch = socialPatch(b);
        if (typeof patch === 'string') return err(400, 'bad-request', patch);
        limit.add(me.rec.id, now);
        this.friends.setSettings(me.rec.id, patch, now);
        // Issue #125: the invite switch is read by invites, as "who sees me online" is by presence.
        if (patch.showOnline || patch.invites) this.socialChanged([me.rec.id]);
        return { status: 200, body: this.friendsView(me) };
      }
      if (action === 'answer' && typeof b.accept !== 'boolean') return err(400, 'bad-request', 'accept must be true or false');
      if (!byName && !byId) return err(400, 'bad-request', action === 'request' ? 'Type the pilot name' : 'Which pilot?');
      limit.add(me.rec.id, now);
      const o = byName ? this.accountNamed(byName) : this.liveEntry(byId!);
      if (!o) return byName ? err(404, 'no-pilot', `No pilot account is called "${byName.trim().slice(0, 40)}" on this server`) : err(404, 'no-pilot', 'That pilot account is gone');
      const id = o.rec.id;
      const name = o.rec.name;
      if (id === me.rec.id) return err(400, 'self', action === 'request' ? 'That is you — ask another pilot' : 'That is you');
      switch (action) {
        case 'request': {
          const r = this.friends.request(me.rec.id, id, now);
          const refused = this.requestRefusal(r, name, now);
          if (refused) return refused;
          if (r.kind === 'accepted') this.socialChanged([me.rec.id, id]);
          // 'dropped' (they blocked you) reads exactly as 'sent'.
          return { status: 200, body: { result: r.kind === 'accepted' ? 'accepted' : 'sent', ...this.friendsView(me) } };
        }
        case 'answer': {
          const r = this.friends.answer(me.rec.id, id, b.accept === true, now);
          if (r === 'none') return err(404, 'no-request', 'That request is no longer there');
          if (r === 'friends-full') return err(403, 'friends-full', `You or ${name} already have the most friends a pilot can have`);
          if (r === 'accepted') this.socialChanged([me.rec.id, id]);
          return { status: 200, body: this.friendsView(me) };
        }
        case 'remove':
          if (!this.friends.remove(me.rec.id, id)) return err(404, 'no-friend', `${name} is not on your list`);
          this.socialChanged([me.rec.id, id]);
          return { status: 200, body: this.friendsView(me) };
        case 'block':
          this.friends.block(me.rec.id, id, now);
          this.socialChanged([me.rec.id, id]);
          return { status: 200, body: this.friendsView(me) };
        case 'unblock':
          this.friends.unblock(me.rec.id, id);
          this.socialChanged([me.rec.id, id]);
          return { status: 200, body: this.friendsView(me) };
        default:
          return err(404, 'not-found', 'Not found');
      }
    } catch (x) {
      this.log(`[accounts] friends: ${action} failed (${(x as Error).message})`);
      return err(503, 'not-saved', 'The server could not save that just now — try again in a moment');
    }
  }

  /** The refusal for a friend request the store turned down, or null when it went through (sent, accepted, dropped, already sent). */
  private requestRefusal(r: RequestResult, name: string, now: number): ApiResponse | null {
    switch (r.kind) {
      case 'already-friends':
        return err(409, 'already-friends', `${name} is already your friend`);
      case 'cooldown':
        // Neutral on purpose: the decline stays hidden from the asker (design 3.2); only the wait is said.
        return err(429, 'friend-cooldown', `You asked ${name} recently — you can ask again in ${waitText(r.until - now)}`, r.until - now);
      case 'closed':
        return err(403, 'requests-closed', `${name} does not take friend requests`);
      case 'you-blocked':
        return err(409, 'you-blocked', `You blocked ${name} — unblock them first`);
      case 'pending-full':
        return err(429, 'pending-full', `You have ${MAX_PENDING_OUT} requests waiting — wait for answers, or withdraw some`);
      case 'friends-full':
        // Also when the request accepted one from them and either side was full.
        return err(403, 'friends-full', `You or ${name} already have the most friends a pilot can have`);
      case 'self':
        return err(400, 'self', 'That is you — ask another pilot');
      default:
        return null;
    }
  }

  /** GET /api/matches (issue #39): the signed-in pilot's latest online matches, newest first, each with their own row. */
  private recentMatches(req: ApiRequest): ApiResponse {
    const a = this.authed(req.auth);
    if (!a) return err(401, 'unauthorized', 'Not signed in');
    const now = this.now();
    if (this.readLimit.full(a.t.hash, now)) return err(429, 'rate-limit', 'Too many requests — slow down');
    this.readLimit.add(a.t.hash, now);
    return { status: 200, body: { matches: this.history.recent(a.e.rec.id, RECENT_MATCHES) } };
  }

  /**
   * GET /api/pilot/<name> (issue #35) → {pilot: PilotView}: a pilot account's profile page as this
   * viewer may see it (server/pilotPage.ts pilotView); on the pilot's own page also `asOthers`, the
   * page as a signed-in pilot who is not a friend sees it ("View my page"). Public: no token, or one
   * that is no longer valid, reads as not signed in (name and level only). A guest's name, a deleted
   * account, and a block either way all answer the same 404. PILOT_READS_PER_MIN per pilot account,
   * or per address when not signed in.
   */
  private pilotPage(req: ApiRequest, raw: string): ApiResponse {
    const now = this.now();
    const auth = req.auth ? this.authed(req.auth) : null;
    const viewer = auth && !auth.e.deleted ? auth.e.rec.id : null;
    const limitKey = viewer ? `a:${viewer}` : `ip:${req.ip}`;
    const refused = this.pilotReadLimit.refusal(limitKey, now, 'rate-limit', 'Too many pilot pages opened — try again in {wait}');
    if (refused) return refused;
    this.pilotReadLimit.add(limitKey, now);
    let name = '';
    try {
      name = decodeURIComponent(raw);
    } catch {
      /* not a name */
    }
    const noPage = err(404, 'no-pilot', `No pilot account is called "${name.trim().slice(0, 40)}" on this server`);
    const owner = name.trim() && name.length <= 64 ? this.accountNamed(name) : null;
    if (!owner) return noPage;
    try {
      const id = owner.rec.id;
      const p = this.profileOf(owner.rec);
      const settings = this.pages.settings(id);
      const src: PilotSource = {
        name: owner.rec.name,
        level: levelFromXp(p.xp),
        created: owner.rec.created,
        stats: p.stats,
        delayedStats: this.delayedStats.read(id, p.stats, owner.rec.updated, now),
        matches: this.history.recent(id, RECENT_MATCHES),
        showcase: robotLoadout(p, settings.showcase ?? p.selectedSlot),
        settings,
        showOnline: this.friends.settings(id).showOnline,
      };
      const as = this.viewerOf(viewer, id);
      const page = pilotView(src, as, now);
      if (!page) return noPage;
      return { status: 200, body: as === 'self' ? { pilot: page, asOthers: pilotView(src, 'stranger', now) } : { pilot: page } };
    } catch (x) {
      this.log(`[accounts] pilot page: could not read (${(x as Error).message})`);
      return err(503, 'not-saved', 'That pilot page cannot be read right now — try again later');
    }
  }

  /** Issue #35: who is looking at a pilot's page. */
  private viewerOf(viewer: string | null, pilot: string): PilotViewer {
    if (!viewer) return 'anonymous';
    if (viewer === pilot) return 'self';
    if (this.friends.isBlocked(viewer, pilot) || this.friends.isBlocked(pilot, viewer)) return 'blocked';
    return this.friends.acceptedFriends(viewer).includes(pilot) ? 'friend' : 'stranger';
  }

  /**
   * POST /api/pilot/settings {visibility?, showcase?} (issue #35) → {settings}: who sees the pilot's
   * whole page ('everyone' | 'friends' | 'nobody') and which robot slot it shows (null = the robot
   * they fly). PILOT_SETTINGS_PER_MIN per account.
   */
  private pilotSettings(req: ApiRequest): ApiResponse {
    const a = this.authed(req.auth);
    if (!a || a.e.deleted) return err(401, 'unauthorized', 'Not signed in');
    const id = a.e.rec.id;
    const now = this.now();
    const full = this.pilotSettingsLimit.refusal(id, now, 'rate-limit', 'Too many changes to your pilot page — try again in {wait}');
    if (full) return full;
    const patch = pagePatch((req.body ?? {}) as Record<string, unknown>);
    if (typeof patch === 'string') return err(400, 'bad-request', patch);
    this.pilotSettingsLimit.add(id, now);
    try {
      return { status: 200, body: { settings: this.pages.setSettings(id, patch, now) } };
    } catch (x) {
      this.log(`[accounts] pilot page: could not save the settings (${(x as Error).message})`);
      return err(503, 'not-saved', 'The server could not save that just now — try again in a moment');
    }
  }

  /** Remove matches older than MATCH_DAYS (issue #39); at start and about hourly. */
  private pruneHistory(): void {
    const now = this.now();
    this.historyPrunedAt = now;
    try {
      const days = this.opts.matchDays ?? DEFAULT_MATCH_DAYS;
      const r = this.history.prune(now - days * 86_400_000);
      if (r.matches || r.payments) this.log(`[accounts] removed ${r.matches} match(es) older than ${days} days from the history`);
      if (r.owed) this.log(`[accounts] gave up ${r.owed} owed match pay row(s) left unpaid for ${days} days`);
    } catch (e) {
      this.log(`[accounts] pruning the match history failed: ${(e as Error).message}`);
    }
    // Issue #123: friend requests past 30 days and declines past their 7-day cooldown (counts only, no names).
    try {
      const f = this.friends.sweep(now);
      if (f.requests || f.declines) this.log(`[accounts] removed ${f.requests} expired friend request(s) and ${f.declines} finished decline cooldown(s)`);
    } catch (e) {
      this.log(`[accounts] sweeping friend requests failed: ${(e as Error).message}`);
    }
  }

  /**
   * Issue #37: why an account may not fly this robot online — a part it does not own (as many
   * as the robot uses, anywhere in its progress) or an upgrade above its own — or null.
   */
  loadoutProblem(accountId: string, loadout: Loadout): string | null {
    const e = this.byId.get(accountId);
    if (!e || e.deleted) return null; // gone meanwhile: the socket already counts as signed in; nothing to check against
    return ownedLoadoutProblem(this.profileOf(e.rec), loadout);
  }

  // ---------------------------------------------------------------- admin (tests + CLI share these)

  list(): { name: string; rev: number; devices: number; created: number; updated: number; lastSeen: number }[] {
    return [...this.byId.values()]
      .map(({ rec }) => ({ name: rec.name, rev: rec.rev, devices: rec.tokens.length, created: rec.created, updated: rec.updated, lastSeen: Math.max(0, ...rec.tokens.map((t) => t.lastUsed)) }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }
}

// ------------------------------------------------------------------ admin command line

/** The account with this name (any casing) in an account folder, for the moderation commands (issue #38). */
export async function findAccount(dir: string, name: string): Promise<{ id: string; name: string } | null> {
  let db: AccountDb;
  try {
    db = await openForAdmin(dir, () => {}, Date.now());
  } catch {
    return null;
  }
  try {
    for (const row of db.rows()) {
      const r = parseRecord(row.record, LIVE_SCHEMAS);
      if (r === 'corrupt' || isNewer(r)) continue;
      if (nameKey(r.rec.name) === nameKey(name)) return { id: r.rec.id, name: r.rec.name };
    }
    return null;
  } finally {
    db.close();
  }
}

const ADMIN_USAGE =
  'usage: serve.mjs accounts list | reset-code <name> | delete <name> | undelete <name> | rename <name> <new name> | suspend <name> <days> | backup | restore <snapshot>   (DATA_DIR selects the folder; quote names with spaces)';

/**
 * `node dist-server/serve.mjs accounts list | reset-code <name> | delete <name> | undelete <name> |
 * rename <name> <new> | backup | restore <snapshot>` — runs against DATA_DIR and exits without
 * starting the server. Edits are transactions on DATA_DIR/boltyard.db (issue #32); a running
 * server picks them up within POLL_MS. `delete` keeps the account DELETED_KEEP_DAYS (`undelete`
 * brings it back; the list shows them), then the running server removes it for good. `rename`
 * (issue #38) is a forced rename under the new-account rules plus `nameProblem` (the name filter,
 * given by server/moderationAdmin.ts, which also runs `suspend`). `backup` writes a snapshot to
 * DATA_DIR/backups now; `restore` puts one back (the server must be stopped). Returns the process
 * exit code.
 */
export async function runAdminCommand(dir: string, args: string[], out: (s: string) => void = console.log, now: () => number = Date.now, nameProblem: (name: string) => string | null = () => null): Promise<number> {
  const [cmd, ...rest] = args;
  const name = (cmd === 'rename' ? (rest[0] ?? '') : rest.join(' ')).trim();
  if (cmd === 'restore') {
    if (!name) {
      out(ADMIN_USAGE);
      return 2;
    }
    return restoreSnapshot(dir, name, now(), out);
  }
  if (!['list', 'backup', 'reset-code', 'delete', 'undelete', 'rename'].includes(cmd ?? '') || (!name && cmd !== 'list' && cmd !== 'backup')) {
    out(ADMIN_USAGE);
    return 2;
  }
  let db: AccountDb;
  try {
    db = await openForAdmin(dir, out, now());
  } catch (e) {
    out(`cannot open ${join(dir, DB_FILE)}: ${(e as Error).message}`);
    return 1;
  }
  try {
    return await adminOn(db, dir, cmd!, name, rest, out, now, nameProblem);
  } finally {
    db.close();
  }
}

async function adminOn(db: AccountDb, dir: string, cmd: string, name: string, rest: string[], out: (s: string) => void, now: () => number, nameProblem: (name: string) => string | null): Promise<number> {
  const day = (t: number): string => (t ? new Date(t).toISOString().slice(0, 16).replace('T', ' ') : '-');
  if (cmd === 'backup') {
    const file = takeSnapshot(db, dir, now(), `manual-${timeLabel(now())}`);
    out(`snapshot written: ${join(dir, BACKUP_SUBDIR, file)} (restore with "serve.mjs accounts restore ${file}" while the server is stopped)`);
    return 0;
  }
  if (cmd === 'undelete') {
    const hit = db
      .deletedRows()
      .reverse()
      .find((d) => nameKey(nameIn(d.record)) === nameKey(name));
    if (!hit) {
      out(`no deleted account named "${name}"`);
      return 1;
    }
    const was = nameIn(hit.record);
    if (!db.undelete(hit.id, nameKey(was), now())) {
      out(`cannot bring ${was} back: the name is taken by another account meanwhile (rename that one first)`);
      return 1;
    }
    await forgetDeletion(dir, hit.id).catch((x: unknown) => out(`(could not update ${DELETIONS_FILE}: ${(x as Error).message} — remove ${hit.id} from it by hand, or the next start deletes the account again)`));
    out(`${was} is back (code and devices as before; after a delete by the pilot, signed out everywhere); a running server picks this up within about 10 seconds`);
    return 0;
  }
  const recs: { rec: AccountRecord; rowver: number }[] = [];
  for (const row of db.rows()) {
    const r = parseRecord(row.record, LIVE_SCHEMAS);
    if (isNewer(r)) out(`(skipped account ${row.id}: written by a newer version of the game, ${r.newer} — left untouched)`);
    else if (r === 'corrupt') out(`(skipped unreadable account ${row.id})`);
    else recs.push({ rec: r.rec, rowver: row.rowver });
  }
  if (cmd === 'list') {
    out(`${recs.length} account(s) in ${join(dir, DB_FILE)}`);
    for (const { rec } of recs.sort((a, b) => a.rec.name.localeCompare(b.rec.name))) {
      out(`  ${rec.name.padEnd(17)} rev ${String(rec.rev).padStart(5)}  devices ${rec.tokens.length}  created ${day(rec.created)}  last seen ${day(Math.max(0, ...rec.tokens.map((t) => t.lastUsed)))}`);
    }
    const deleted = db.deletedRows();
    if (deleted.length) out(`${deleted.length} deleted account(s), restorable with "accounts undelete <name>" until removed for good:`);
    for (const d of deleted) out(`  (deleted) ${nameIn(d.record).padEnd(17)} removed after ${day(d.deletedAt + DELETED_KEEP_DAYS * 86_400_000)}`);
    return 0;
  }
  const hit = recs.find((r) => nameKey(r.rec.name) === nameKey(name));
  if (!hit) {
    out(`no account named "${name}"`);
    return 1;
  }
  const id = hit.rec.id;
  /** Change the stored record in one transaction, read again inside it (the server may have written meanwhile); the pre-migration original is kept as a save would keep it. */
  const edit = (change: (rec: AccountRecord) => void): boolean =>
    db.tx(() => {
      const row = db.row(id);
      const r = row ? parseRecord(row.record, LIVE_SCHEMAS) : 'corrupt';
      if (r === 'corrupt' || isNewer(r)) return false;
      change(r.rec);
      if (r.backup) db.keepBackup(id, r.backup.tag, r.backup.text, now());
      return db.update(id, nameKey(r.rec.name), JSON.stringify(r.rec), now()) !== null;
    });
  if (cmd === 'rename') {
    // Issue #38: a forced rename (a name that should not be flown). Same rules as a new account.
    const wanted = rest.slice(1).join(' ');
    const next = cleanAccountName(wanted);
    if (!next) {
      out(`"${wanted}" is not a valid pilot name: ${NAME_MIN}–${NAME_MAX} letters or digits (space - _ . allowed)`);
      return 1;
    }
    const problem = nameProblem(next);
    if (problem) {
      out(`"${next}" is refused by the name filter: ${problem}`);
      return 1;
    }
    const owner = db.nameOwner(nameKey(next));
    if (owner && owner !== id) {
      out(`the name "${next}" is taken by another account`);
      return 1;
    }
    const old = hit.rec.name;
    if (!edit((rec) => void (rec.name = next))) {
      out(`${old} changed meanwhile and cannot be renamed — try again`);
      return 1;
    }
    out(`renamed ${old} to ${next}; a running server picks this up within about 10 seconds (the pilot keeps their code and devices)`);
    return 0;
  }
  if (cmd === 'delete') {
    db.deleteAccount(id, now());
    await noteDeletion(dir, id, now()).catch((x: unknown) => out(`(could not note the delete in ${DELETIONS_FILE}: ${(x as Error).message} — a snapshot restored later would bring the account back)`));
    // Migration backups (issue #30) hold this pilot's older progress: they go now, not in 7 days
    // (in the database with the row; old .bak files beside the imported file too).
    await removeLegacyFiles(dir, id, false);
    out(`deleted ${hit.rec.name} (kept ${DELETED_KEEP_DAYS} days: "accounts undelete ${hit.rec.name}" brings it back; then it is removed for good)`);
    return 0;
  }
  const code = newPilotCode();
  const salt = randomBytes(16).toString('hex');
  const codeHash = (await scrypt(normalisePilotCode(code)!, salt)).toString('hex');
  const done = edit((rec) => {
    rec.codeSalt = salt;
    rec.codeHash = codeHash;
    rec.tokens = [];
  });
  if (!done) {
    out(`${hit.rec.name} changed meanwhile — try again`);
    return 1;
  }
  out(`new pilot code for ${hit.rec.name}: ${code}`);
  out('Every device of this pilot is signed out; a running server picks this up within about 10 seconds.');
  return 0;
}
