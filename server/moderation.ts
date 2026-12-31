// Moderation store (issue #38): the operator's word lists, the ban list and the reports, in
// DATA_DIR/moderation/. Production entry only (server/serve.ts); the dev server uses the
// built-in filter and keeps nothing.
//
//   words.json    {"block": [], "allow": [], "reserved": []} — the operator's tuning of the name
//                 and chat filter (server/textFilter.ts). An empty one is written at the first
//                 start so there is something to edit. Re-read when it changes (POLL_MS).
//   bans.json     {"v": 1, "bans": [...]} — written by the admin commands (`serve.mjs moderation
//                 ban|unban`, `accounts suspend`); the running server re-reads it within POLL_MS
//                 and removes bans that have run out.
//   reports.jsonl one line per report: time, room, reason, reporter, target and the room's last
//                 REPORT_CHAT_LINES chat lines. Lines older than REPORT_KEEP_DAYS are removed
//                 (at start and hourly); past REPORTS_MAX_BYTES new reports are refused (logged).
//
// No network addresses are ever written here (the privacy notice promises it): an address held
// against a banned guest lives in GameServer's memory only.

import { appendFile, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pilotKey, type ReportReason } from '../src/shared/net/protocol';
import type { Team } from '../src/shared/types';
import { atomicWrite } from './accounts';
import type { ModerationDesk } from './GameServer';
import { TextFilter, type WordLists } from './textFilter';

export const MODERATION_SUBDIR = 'moderation';
export const WORDS_FILE = 'words.json';
export const BANS_FILE = 'bans.json';
export const REPORTS_FILE = 'reports.jsonl';
/** How long a report (with its chat lines) is kept (privacy notice, server/legal.ts). */
export const REPORT_KEEP_DAYS = 30;
/** Chat lines of the room kept with a report. */
export const REPORT_CHAT_LINES = 20;
/** reports.jsonl stops growing here (a flood of reports must not fill the disk). */
export const REPORTS_MAX_BYTES = 20 * 1024 * 1024;
export const POLL_MS = 10_000;
/**
 * An address a banned pilot was using refuses new guests (and new accounts) this long at most,
 * or for the ban's length if shorter (GameServer). Memory only: never written to disk, gone on a
 * restart, lifted with the ban. Signed-in pilots who are not banned still get in (a household).
 */
export const ADDRESS_HOLD_MS = 24 * 3600_000;
const PRUNE_EVERY_MS = 3600_000;
const DAY_MS = 86_400_000;

/** One chat line as the room saw it (kept in memory per room; written only with a report). */
export interface ChatLine {
  at: number;
  from: string;
  team: Team;
  teamOnly: boolean;
  /** Issue #120: a line of party chat (then team / teamOnly mean nothing). */
  party?: true;
  /** As typed (after the character clean-up), before masking: the operator needs to see it. */
  text: string;
}

export interface ReportPilot {
  name: string;
  /** The pilot account's id, or null for a guest. */
  account: string | null;
}

/** One line of reports.jsonl. */
export interface ReportRecord {
  v: 1;
  at: number;
  room: string;
  mode: string;
  map: string;
  reason: ReportReason;
  reporter: ReportPilot;
  target: ReportPilot;
  chat: ChatLine[];
}

/** One entry of bans.json. */
export interface BanRecord {
  /** Random id (the admin command shows it). */
  id: string;
  /** The pilot account banned, or null for a ban by name (a guest). */
  account: string | null;
  /** The pilot name when banned (a name ban matches it in any casing or width). */
  name: string;
  /** When it ends (ms since 1970), or null = until lifted. */
  until: number | null;
  /** When it was made. */
  created: number;
}

export interface BansFile {
  v: 1;
  bans: BanRecord[];
}


/** Whether a ban applies to this pilot at this time. */
export function banMatches(b: BanRecord, pilot: { accountId: string | null; name: string }, now: number): boolean {
  if (b.until !== null && b.until <= now) return false;
  if (b.account !== null) return b.account === pilot.accountId;
  return pilotKey(b.name) === pilotKey(pilot.name);
}

/** bans.json as read: unknown or malformed entries are dropped. */
export function parseBans(text: string): BanRecord[] {
  const raw = JSON.parse(text) as { bans?: unknown };
  if (!Array.isArray(raw.bans)) return [];
  return raw.bans.filter(
    (b): b is BanRecord =>
      !!b &&
      typeof b === 'object' &&
      typeof (b as BanRecord).id === 'string' &&
      typeof (b as BanRecord).name === 'string' &&
      ((b as BanRecord).account === null || typeof (b as BanRecord).account === 'string') &&
      ((b as BanRecord).until === null || Number.isFinite((b as BanRecord).until)) &&
      Number.isFinite((b as BanRecord).created),
  );
}

/** "2027-01-18 08:00" (UTC). */
export const utcMinute = (t: number): string => new Date(t).toISOString().slice(0, 16).replace('T', ' ');

/** "until 2027-01-18 08:00 UTC" or "permanently". */
export function banLength(b: Pick<BanRecord, 'until'>): string {
  return b.until === null ? 'permanently' : `until ${utcMinute(b.until)} UTC`;
}

export interface ModerationOptions {
  /** DATA_DIR/moderation. */
  dir: string;
  log?: (s: string) => void;
  /** Wall clock (tests). */
  now?: () => number;
  /** Poll the folder for admin edits (default true; tests call poll() themselves). */
  watch?: boolean;
}

export class Moderation implements ModerationDesk {
  private currentFilter = new TextFilter();
  private readonly log: (s: string) => void;
  private readonly now: () => number;
  /** Serialised writes to reports.jsonl (appends and pruning). */
  private chain: Promise<void> = Promise.resolve();
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private polling = false;
  private wordsMtime = -1;
  private bansMtime = -1;
  private bans: BanRecord[] = [];
  private bansSeen = 0;
  private lastPrune = 0;

  private constructor(
    readonly dir: string,
    opts: ModerationOptions,
  ) {
    this.log = opts.log ?? ((s) => console.log(s));
    this.now = opts.now ?? Date.now;
  }

  /**
   * Open the store: create the folder (an empty words.json in it), read the lists, prune old
   * reports. Null (one log line) when the folder cannot be written: the server then runs with
   * the built-in filter and keeps no reports or bans.
   */
  static async open(opts: ModerationOptions): Promise<Moderation | null> {
    const log = opts.log ?? ((s: string) => console.log(s));
    try {
      await mkdir(opts.dir, { recursive: true });
      const words = join(opts.dir, WORDS_FILE);
      await writeFile(words, `${JSON.stringify({ block: [], allow: [], reserved: [] }, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' }).catch((e: NodeJS.ErrnoException) => {
        if (e.code !== 'EEXIST') throw e;
      });
    } catch (e) {
      log(`[moderation] OFF — cannot write ${opts.dir} (${(e as NodeJS.ErrnoException).code ?? (e as Error).message}); built-in filter only, no reports or bans`);
      return null;
    }
    const m = new Moderation(opts.dir, opts);
    await m.poll();
    if (opts.watch !== false) m.pollTimer = setInterval(() => void m.poll(), POLL_MS);
    m.pollTimer?.unref?.();
    return m;
  }

  get filter(): TextFilter {
    return this.currentFilter;
  }

  /** Goes up whenever the ban list is re-read (GameServer then checks who is connected). */
  get bansVersion(): number {
    return this.bansSeen;
  }

  /** The ban that applies to this pilot now, or null. */
  banOf(pilot: { accountId: string | null; name: string }): BanRecord | null {
    const now = this.now();
    return this.bans.find((b) => banMatches(b, pilot, now)) ?? null;
  }

  banInForce(id: string): boolean {
    const now = this.now();
    return this.bans.some((b) => b.id === id && (b.until === null || b.until > now));
  }

  /** Every ban in force now. */
  activeBans(): BanRecord[] {
    const now = this.now();
    return this.bans.filter((b) => b.until === null || b.until > now);
  }

  private async loadBans(): Promise<void> {
    const path = join(this.dir, BANS_FILE);
    const st = await stat(path).catch(() => null);
    const mtime = st?.mtimeMs ?? 0;
    if (mtime !== this.bansMtime) {
      this.bansMtime = mtime;
      try {
        this.bans = st ? parseBans(await readFile(path, 'utf8')) : [];
      } catch (e) {
        this.log(`[moderation] ${BANS_FILE} is not valid JSON (${(e as Error).message}) — the bans read before stay in force`);
        return;
      }
      this.bansSeen++;
      this.log(`[moderation] ban list read: ${this.activeBans().length} in force`);
    }
    // Bans that have run out are removed from the file (kept no longer than the ban, privacy notice).
    const now = this.now();
    const live = this.bans.filter((b) => b.until === null || b.until > now);
    if (live.length === this.bans.length) return;
    try {
      // Re-read first: an admin command may have written the file since.
      const fresh = await stat(path).catch(() => null);
      if ((fresh?.mtimeMs ?? 0) !== this.bansMtime) return; // picked up on the next check
      const file: BansFile = { v: 1, bans: live };
      await atomicWrite(path, `${JSON.stringify(file, null, 2)}\n`);
      this.bansMtime = (await stat(path)).mtimeMs;
      this.log(`[moderation] ${this.bans.length - live.length} ban(s) ran out and were removed`);
      this.bans = live;
    } catch (e) {
      this.log(`[moderation] could not remove ended bans: ${(e as Error).message}`);
    }
  }

  /** Re-read what the admin commands or the operator changed; prune old reports (hourly). */
  async poll(): Promise<void> {
    if (this.polling) return;
    this.polling = true;
    try {
      await this.loadWords();
      await this.loadBans();
      if (this.now() - this.lastPrune >= PRUNE_EVERY_MS) {
        this.lastPrune = this.now();
        await this.pruneReports();
      }
    } catch (e) {
      this.log(`[moderation] folder check failed: ${(e as Error).message}`);
    } finally {
      this.polling = false;
    }
  }

  private async loadWords(): Promise<void> {
    const path = join(this.dir, WORDS_FILE);
    const st = await stat(path).catch(() => null);
    const mtime = st?.mtimeMs ?? 0;
    if (mtime === this.wordsMtime) return;
    this.wordsMtime = mtime;
    let lists: WordLists = {};
    if (st) {
      try {
        const raw = JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>;
        const arr = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
        lists = { block: arr(raw.block), allow: arr(raw.allow), reserved: arr(raw.reserved) };
      } catch (e) {
        this.log(`[moderation] ${WORDS_FILE} is not valid JSON (${(e as Error).message}) — built-in lists only until it is fixed`);
      }
    }
    this.currentFilter = new TextFilter(lists);
    const n = (lists.block?.length ?? 0) + (lists.allow?.length ?? 0) + (lists.reserved?.length ?? 0);
    if (n) this.log(`[moderation] word lists loaded: ${lists.block?.length ?? 0} blocked, ${lists.allow?.length ?? 0} allowed, ${lists.reserved?.length ?? 0} reserved`);
  }

  /** Append a report (async, serialised). */
  report(r: ReportRecord): void {
    const path = join(this.dir, REPORTS_FILE);
    this.chain = this.chain.then(async () => {
      try {
        const size = (await stat(path).catch(() => null))?.size ?? 0;
        if (size > REPORTS_MAX_BYTES) {
          this.log(`[moderation] ${REPORTS_FILE} is over ${REPORTS_MAX_BYTES >> 20} MB — report not kept; read and clear the old ones`);
          return;
        }
        await appendFile(path, `${JSON.stringify(r)}\n`, 'utf8');
        this.log(`[moderation] report: ${r.reporter.name} reported ${r.target.name} (${r.reason}) in room ${r.room}`);
      } catch (e) {
        this.log(`[moderation] could not save a report (${(e as NodeJS.ErrnoException).code ?? (e as Error).message})`);
      }
    });
  }

  /** Remove report lines older than REPORT_KEEP_DAYS (and unreadable ones). */
  private pruneReports(): Promise<void> {
    const path = join(this.dir, REPORTS_FILE);
    this.chain = this.chain.then(async () => {
      let text: string;
      try {
        text = await readFile(path, 'utf8');
      } catch {
        return;
      }
      const limit = this.now() - REPORT_KEEP_DAYS * DAY_MS;
      const lines = text.split('\n').filter(Boolean);
      const kept = lines.filter((l) => {
        try {
          const at = (JSON.parse(l) as { at?: unknown }).at;
          return typeof at === 'number' && at >= limit;
        } catch {
          return false;
        }
      });
      if (kept.length === lines.length) return;
      try {
        await atomicWrite(path, kept.length ? `${kept.join('\n')}\n` : '');
        this.log(`[moderation] removed ${lines.length - kept.length} report(s) older than ${REPORT_KEEP_DAYS} days`);
      } catch (e) {
        this.log(`[moderation] could not prune ${REPORTS_FILE}: ${(e as Error).message}`);
      }
    });
    return this.chain;
  }

  /**
   * Issue #33 (download my data): what is kept about one pilot account — its bans, the reports it
   * made and the reports about it — each with only that pilot's own chat lines. Who reported them
   * and other players' chat stay out (other people's data, and reporters must stay safe); the
   * `withheld` lines say so.
   */
  async aboutPilot(pilot: { id: string; names: string[] }): Promise<{ bans: { name: string; until: number | null; created: number }[]; reportsMade: unknown[]; reportsAbout: unknown[]; withheld: string[] }> {
    await this.chain;
    const names = new Set(pilot.names.map((n) => n.normalize('NFC').toLowerCase()));
    const own = (chat: ChatLine[]): { at: number; text: string }[] => (Array.isArray(chat) ? chat.filter((c) => names.has(String(c.from).normalize('NFC').toLowerCase())).map((c) => ({ at: c.at, text: c.text })) : []);
    const reportsMade: unknown[] = [];
    const reportsAbout: unknown[] = [];
    let text = '';
    try {
      text = await readFile(join(this.dir, REPORTS_FILE), 'utf8');
    } catch {
      // no reports yet
    }
    for (const line of text.split('\n')) {
      if (!line.includes(pilot.id)) continue;
      let r: ReportRecord;
      try {
        r = JSON.parse(line) as ReportRecord;
      } catch {
        continue;
      }
      const where = { at: r.at, room: r.room, mode: r.mode, map: r.map, reason: r.reason };
      if (r.reporter?.account === pilot.id) reportsMade.push({ ...where, reported: r.target?.name, yourChat: own(r.chat) });
      if (r.target?.account === pilot.id) reportsAbout.push({ ...where, yourChat: own(r.chat) });
    }
    const bans = this.bans.filter((b) => b.account === pilot.id).map((b) => ({ name: b.name, until: b.until, created: b.created }));
    const withheld = [`Reports are kept ${REPORT_KEEP_DAYS} days with the room's last chat lines; only your own lines are shown here.`];
    if (reportsAbout.length) withheld.push(`${reportsAbout.length} report(s) about you: who reported you and other players' chat lines are left out to protect other players.`);
    return { bans, reportsMade, reportsAbout, withheld };
  }

  /** Issue #33: a pilot account removed for good — its bans go (a ban on an account that no longer exists keeps nobody out). */
  async forgetAccount(id: string): Promise<void> {
    const path = join(this.dir, BANS_FILE);
    const task = this.chain.then(async () => {
      await this.loadBans();
      const kept = this.bans.filter((b) => b.account !== id);
      if (kept.length === this.bans.length) return;
      const file: BansFile = { v: 1, bans: kept };
      await atomicWrite(path, `${JSON.stringify(file, null, 2)}\n`);
      this.bansMtime = (await stat(path)).mtimeMs;
      this.log(`[moderation] ${this.bans.length - kept.length} ban(s) of a deleted account removed`);
      this.bans = kept;
      this.bansSeen++;
    });
    this.chain = task.catch((e: unknown) => this.log(`[moderation] could not remove a deleted account's bans: ${(e as Error).message}`));
    await task;
  }

  /** Wait for queued writes (graceful stop, tests). */
  async flush(): Promise<void> {
    await this.chain;
  }

  close(): void {
    if (this.pollTimer) clearInterval(this.pollTimer);
    this.pollTimer = null;
  }
}
