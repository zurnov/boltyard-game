// The server's own log file, with rotation (production entry, LOG_DIR): the current file is
// `<dir>/server.log`; when a new UTC day starts (or the server starts on a later day) it is
// moved aside as `server-<day>.log`, and a file that reaches a quarter of the size cap is
// moved aside as `server-<day>.<n>.log`. Dated files older than `keepDays` are removed, and
// the oldest go first when the folder would pass `maxBytes`. Only files named like that are
// touched (`console.log` and anything else in the folder are left alone).
//
// Writes are synchronous appends, like console.log to a redirected file, so the last line
// before a crash is on disk. The log holds pilot names (joins, leaves, kicks), which is why its
// retention is part of the privacy notice (server/legal.ts).

import { appendFileSync, mkdirSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export interface ServerLogOptions {
  dir: string;
  /** The wall clock (tests pass their own). */
  now?: () => Date;
  /** Days kept (default 14): a dated file more than this many days before today is removed. */
  keepDays?: number;
  /** Size cap of the log files together (default 50 MB). */
  maxBytes?: number;
  /** Where a line goes when the file cannot be written (default: the console). */
  fallback?: (s: string) => void;
}

export const DEFAULT_LOG_DAYS = 14;
export const DEFAULT_LOG_MB = 50;

const CURRENT = 'server.log';
const DATED = /^server-(\d{4}-\d{2}-\d{2})(?:\.(\d+))?\.log$/;
const dayOf = (d: Date): string => d.toISOString().slice(0, 10);

interface Dated {
  f: string;
  day: string;
  n: number;
  size: number;
}

/** Writes log lines to `server.log` in one folder and keeps the folder within its age and size limits. */
export class ServerLog {
  private readonly dir: string;
  private readonly now: () => Date;
  private readonly keepDays: number;
  private readonly maxBytes: number;
  private readonly fallback: (s: string) => void;
  /** The UTC day the lines in server.log belong to ('' while it is empty or missing). */
  private day = '';
  /** Bytes in server.log. */
  private size = 0;
  /** Bytes in every log file (server.log included). */
  private total = 0;
  private failedSaid = false;
  /**
   * The day a rotation last failed (another program holding server.log open blocks a rename on
   * Windows): no new try until the next day, so a stuck file costs no directory scan per line.
   */
  private stuckDay = '';
  private timer: ReturnType<typeof setInterval> | null = null;

  private constructor(o: ServerLogOptions) {
    this.dir = o.dir;
    this.now = o.now ?? (() => new Date());
    this.keepDays = o.keepDays ?? DEFAULT_LOG_DAYS;
    this.maxBytes = o.maxBytes ?? DEFAULT_LOG_MB * 1024 * 1024;
    this.fallback = o.fallback ?? ((s) => console.log(s));
  }

  /** Open the log: create / check the folder. Null (one line to `fallback`) when it cannot be written. */
  static open(o: ServerLogOptions): ServerLog | null {
    const fallback = o.fallback ?? ((s: string) => console.log(s));
    try {
      try {
        mkdirSync(o.dir);
      } catch {
        // exists already, or its parent is missing too (under Node's permission model a recursive mkdir can be refused where a plain one is not)
        try {
          mkdirSync(o.dir, { recursive: true });
        } catch {
          /* the write test below decides */
        }
      }
      const probe = join(o.dir, `.write-test-${process.pid}`);
      writeFileSync(probe, 'ok');
      rmSync(probe, { force: true });
    } catch (e) {
      fallback(`[log] cannot write ${o.dir} (${(e as NodeJS.ErrnoException).code ?? (e as Error).message}); logging to the console`);
      return null;
    }
    const l = new ServerLog(o);
    try {
      const s = statSync(join(o.dir, CURRENT));
      if (s.isFile() && s.size > 0) {
        l.size = s.size;
        l.day = dayOf(s.mtime);
      }
    } catch {
      /* no server.log yet */
    }
    l.rollover();
    // A quiet server writes no line for hours: the day change and the clean-up still happen.
    l.timer = setInterval(() => l.rollover(), 3600_000);
    l.timer.unref?.();
    return l;
  }

  /** At a new day: move yesterday's server.log aside and remove what is too old. */
  private rollover(): void {
    if (this.day && this.day !== dayOf(this.now())) this.moveAside();
    this.prune();
  }

  /** Stop the hourly clean-up (tests; the server exits instead). */
  close(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** The dated files, oldest first. */
  private dated(): Dated[] {
    return readdirSync(this.dir)
      .map((f) => ({ f, m: DATED.exec(f) }))
      .filter((x): x is { f: string; m: RegExpExecArray } => !!x.m)
      .map(({ f, m }) => ({ f, day: m[1]!, n: m[2] ? Number(m[2]) : 0, size: statSync(join(this.dir, f)).size }))
      .sort((a, b) => (a.day !== b.day ? (a.day < b.day ? -1 : 1) : a.n - b.n));
  }

  /** Move server.log aside under its day's name (numbered when that day already has a file). */
  private moveAside(): void {
    const today = dayOf(this.now());
    if (!this.size || this.stuckDay === today) return;
    const day = this.day || today;
    try {
      const same = this.dated().filter((x) => x.day === day);
      const name = same.length ? `server-${day}.${Math.max(...same.map((x) => x.n)) + 1}.log` : `server-${day}.log`;
      renameSync(join(this.dir, CURRENT), join(this.dir, name));
      this.size = 0;
      this.day = '';
    } catch (e) {
      this.stuckDay = today;
      this.fallback(`[log] could not rotate ${CURRENT} (tried again tomorrow): ${(e as Error).message}`);
    }
  }

  /** Remove dated files that are too old, then the oldest until `extra` more bytes fit under the cap. */
  private prune(extra = 0): void {
    const oldest = dayOf(new Date(this.now().getTime() - this.keepDays * 86_400_000));
    try {
      const files = this.dated();
      let total = files.reduce((n, x) => n + x.size, 0) + this.size;
      for (const x of files) {
        if (x.day >= oldest && total + extra <= this.maxBytes) continue;
        rmSync(join(this.dir, x.f), { force: true });
        total -= x.size;
      }
      this.total = total;
    } catch (e) {
      this.fallback(`[log] clean-up failed: ${(e as Error).message}`);
    }
  }

  /** Append one line (a newline is added). */
  write(line: string): void {
    const today = dayOf(this.now());
    if (this.day && this.day !== today) this.rollover();
    const text = `${line}\n`;
    const bytes = Buffer.byteLength(text);
    if (this.stuckDay !== today) {
      if (this.size > 0 && this.size + bytes > this.maxBytes / 4) this.moveAside();
      if (this.total + bytes > this.maxBytes) this.prune(bytes);
    }
    try {
      appendFileSync(join(this.dir, CURRENT), text);
      this.size += bytes;
      this.total += bytes;
      this.day = today;
      this.failedSaid = false;
    } catch (e) {
      if (!this.failedSaid) this.fallback(`[log] could not write ${CURRENT}: ${(e as Error).message}`);
      this.failedSaid = true;
      this.fallback(line);
    }
  }
}
