// The telemetry log on disk: one JSON object per line, a file per (UTC) day —
// `<dir>/2026-11-12.jsonl`. It holds what the players' games and the rooms report (frame
// times, ping, corrections, tick times, errors; server/telemetry.ts lists the fields), kept on
// this machine only. Read it with `npm run telemetry`. The same writer keeps the feedback players
// send (issue #46, DATA_DIR/feedback, label 'feedback'; `npm run telemetry -- --feedback`).

import { mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { appendFile, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { telemetryFor, withoutAccount, type TelemetryRecord } from './telemetry';

export interface TelemetryLogOptions {
  dir: string;
  /** The wall clock (tests pass their own). */
  now?: () => Date;
  log?: (s: string) => void;
  /** Days kept (default 30): a file dated more than this many days before today is removed. */
  keepDays?: number;
  /** Size cap of the day files together (default 200 MB): the oldest days go first; a day that fills it alone takes no more. */
  maxBytes?: number;
  /** What its log lines start with (default 'telemetry'). */
  label?: string;
}

const DAY_FILE = /^(\d{4}-\d{2}-\d{2})\.jsonl$/;

/** Lines are gathered for this long before they are appended (ms). */
const FLUSH_MS = 1000;

/** Appends telemetry records to the day files of one folder and keeps the folder within its age and size limits. */
export class TelemetryLog {
  private readonly dir: string;
  private readonly now: () => Date;
  private readonly log: (s: string) => void;
  private readonly label: string;
  /** Lines waiting to be appended, per file name. */
  private pending = new Map<string, string[]>();
  private writing: Promise<void> = Promise.resolve();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly keepDays: number;
  private readonly maxBytes: number;
  /** Bytes in the day files, counting what is queued. */
  private total = 0;
  private fullSaid = '';
  /** The day (file name) of the last record; a new one triggers the clean-up. */
  private day = '';

  private constructor(o: TelemetryLogOptions) {
    this.dir = o.dir;
    this.now = o.now ?? (() => new Date());
    this.log = o.log ?? ((s) => console.log(s));
    this.label = o.label ?? 'telemetry';
    this.keepDays = o.keepDays ?? 30;
    this.maxBytes = o.maxBytes ?? 200 * 1024 * 1024;
  }

  /** Open the log: create / check the folder. Null (telemetry OFF, one log line) when it cannot be written. */
  static open(o: TelemetryLogOptions): TelemetryLog | null {
    const log = o.log ?? ((s: string) => console.log(s));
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
      log(`[${o.label ?? 'telemetry'}] OFF — cannot write ${o.dir} (${(e as NodeJS.ErrnoException).code ?? (e as Error).message})`);
      return null;
    }
    const l = new TelemetryLog(o);
    l.prune();
    return l;
  }

  /**
   * Remove the day files that are too old, then the oldest ones until `extra` more bytes fit
   * under the cap (today's file is never removed). Only files named like a day are touched.
   */
  private prune(extra = 0): void {
    const now = this.now();
    const today = now.toISOString().slice(0, 10);
    const oldest = new Date(now.getTime() - this.keepDays * 86_400_000).toISOString().slice(0, 10);
    try {
      const files = readdirSync(this.dir)
        .map((f) => ({ f, day: DAY_FILE.exec(f)?.[1] ?? '' }))
        .filter((x) => x.day)
        .sort((a, b) => (a.day < b.day ? -1 : 1))
        .map((x) => ({ ...x, size: statSync(join(this.dir, x.f)).size }));
      let total = files.reduce((n, x) => n + x.size, 0) + this.queuedBytes();
      for (const x of files) {
        if (x.day >= today || (x.day >= oldest && total + extra <= this.maxBytes)) continue;
        rmSync(join(this.dir, x.f), { force: true });
        total -= x.size;
      }
      this.total = total;
    } catch (e) {
      this.log(`[${this.label}] clean-up failed: ${(e as Error).message}`);
    }
  }

  private queuedBytes(): number {
    let n = 0;
    for (const list of this.pending.values()) for (const line of list) n += Buffer.byteLength(line) + 1;
    return n;
  }

  /** Queue one record; it is on disk within a second (or after flush()). */
  write(record: TelemetryRecord): void {
    const at = this.now();
    const file = `${at.toISOString().slice(0, 10)}.jsonl`;
    if (file !== this.day) {
      if (this.day) this.prune();
      this.day = file;
    }
    if (this.fullSaid === file) return;
    const line = JSON.stringify({ t: at.toISOString(), ...record });
    const bytes = Buffer.byteLength(line) + 1;
    if (this.total + bytes > this.maxBytes) this.prune(bytes);
    if (this.total + bytes > this.maxBytes) {
      if (this.fullSaid !== file) this.log(`[${this.label}] ${file} has reached the size cap (${this.maxBytes} bytes): records are dropped until tomorrow`);
      this.fullSaid = file;
      return;
    }
    this.total += bytes;
    let list = this.pending.get(file);
    if (!list) this.pending.set(file, (list = []));
    list.push(line);
    if (!this.timer) {
      this.timer = setTimeout(() => void this.flush(), FLUSH_MS);
      this.timer.unref?.();
    }
  }

  /** Append everything queued; resolves when it is on disk. */
  flush(): Promise<void> {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const batch = [...this.pending];
    this.pending = new Map();
    for (const [file, list] of batch) {
      this.writing = this.writing
        .then(() => appendFile(join(this.dir, file), list.join('\n') + '\n'))
        .catch((e: unknown) => this.log(`[${this.label}] could not write ${file}: ${(e as Error).message}`));
    }
    return this.writing;
  }

  close(): Promise<void> {
    return this.flush();
  }

  /** The day files, oldest first. */
  private dayFiles(): string[] {
    try {
      return readdirSync(this.dir)
        .filter((f) => DAY_FILE.test(f))
        .sort();
    } catch {
      return [];
    }
  }

  /**
   * Issue #33 (download my data): every record about one account, oldest first, each cut to that
   * pilot's part (telemetryFor), at most `max`. Waits for queued lines to be on disk first.
   */
  async recordsFor(accountId: string, max = 5000): Promise<Record<string, unknown>[]> {
    await this.flush();
    const out: Record<string, unknown>[] = [];
    for (const f of this.dayFiles()) {
      const text = await readFile(join(this.dir, f), 'utf8').catch(() => '');
      for (const line of text.split('\n')) {
        if (!line.includes(accountId)) continue;
        try {
          const mine = telemetryFor(JSON.parse(line) as Record<string, unknown>, accountId);
          if (mine) out.push(mine);
        } catch {
          // a damaged line
        }
        if (out.length >= max) return out;
      }
    }
    return out;
  }

  /**
   * Issue #33 (a pilot deleted their account): rewrite the day files so no record carries that
   * account id, and the name tied to it reads DELETED_PILOT (withoutAccount). Queued lines are
   * written first; appends wait until the rewrite is done (one write chain).
   */
  async forget(accountId: string): Promise<void> {
    await this.flush();
    let changedFiles = 0;
    const task = this.writing.then(async () => {
      for (const f of this.dayFiles()) {
        const path = join(this.dir, f);
        const text = await readFile(path, 'utf8').catch(() => '');
        if (!text.includes(accountId)) continue;
        let changed = false;
        const lines = text.split('\n').map((line) => {
          if (!line.includes(accountId)) return line;
          try {
            const next = withoutAccount(JSON.parse(line) as Record<string, unknown>, accountId);
            if (!next) return line;
            changed = true;
            return JSON.stringify(next);
          } catch {
            return line;
          }
        });
        if (!changed) continue;
        const tmp = `${path}.${process.pid}.tmp`;
        await writeFile(tmp, lines.join('\n'), 'utf8');
        await rename(tmp, path);
        changedFiles++;
      }
    });
    this.writing = task.catch((e: unknown) => this.log(`[${this.label}] could not remove a deleted pilot's account id: ${(e as Error).message}`));
    await task;
    if (changedFiles) this.prune();
  }
}
