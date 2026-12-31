// The account database (issue #32): DATA_DIR/boltyard.db, SQLite through Node's built-in
// `node:sqlite` (no native add-on, so it runs under `node --permission` without --allow-addons).
// server/accounts.ts keeps the accounts in memory and writes each change through here, one
// transaction per change; this file knows rows and files, not what is in a record.
//
// - WAL journal, synchronous=NORMAL: a commit survives the process being killed at any moment
//   (only a power cut can lose the last commits); readers never wait for the writer. A second
//   process (the admin commands) may write at the same time; busy_timeout makes each wait for
//   the other instead of failing.
// - Numbered schema migrations (server/accountSchema.ts) run at open, each in a transaction.
//   A database made by a newer build is refused, never written.
// - The old one-file-per-account store is imported once (importJsonAccounts): each file's text
//   is stored exactly as it is, and the files are left untouched as the rollback copy.
// - Snapshots: `VACUUM INTO DATA_DIR/backups/boltyard-<UTC day>.db`, one per day, removed after
//   BACKUP_DAYS (nightlyBackup); `serve.mjs accounts restore <file>` puts one back.
//
// node:sqlite and the permission model: Node does not check SQLite's own file access against
// --allow-fs-read / --allow-fs-write (nodejs.org/api/permissions.html: the model "does not
// guarantee that users will not be able to access the file system through other means, such as
// through the node:sqlite module"). So every path given to SQLite here is built from DATA_DIR by
// this file, or is the snapshot an operator names on the restore command line; never anything
// from a request. Run-time extensions stay off (the default, and refused under --permission).
// Snapshots run synchronously on the server's thread (VACUUM INTO, once a day): 6 ms for 50
// accounts, 27 ms for 1000 (measured on the Windows server's PC).

import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import type { DatabaseSync, StatementSync } from 'node:sqlite';
import { DB_MIGRATIONS, DB_VERSION } from './accountSchema';

export const DB_FILE = 'boltyard.db';
export const BACKUP_SUBDIR = 'backups';
/** How long a write waits for another process's write before it fails. */
const BUSY_TIMEOUT_MS = 5000;
const DAY_MS = 86_400_000;

type Sqlite = typeof import('node:sqlite');
let sqliteModule: Sqlite | null = null;
/** Loaded on first use, so a Node without node:sqlite (older than 22.13) still runs the game, without accounts. */
async function loadSqlite(): Promise<Sqlite> {
  sqliteModule ??= await import('node:sqlite');
  return sqliteModule;
}

export interface StoredRow {
  id: string;
  /** Goes up by one on every write, by anyone. */
  rowver: number;
  /** The account record, as JSON text. */
  record: string;
}

export interface DeletedRow {
  id: string;
  record: string;
  deletedAt: number;
}

export interface AccountDbOptions {
  now?: () => number;
  /** Another database file, relative to the folder (a snapshot). Default boltyard.db. */
  file?: string;
  /** Open without writing anything (no migrations): for reading a snapshot. */
  readOnly?: boolean;
}

/** A database whose schema is newer than this build: never opened for writing. */
export class NewerDatabaseError extends Error {
  constructor(readonly version: number) {
    super(`the account database has schema version ${version}, this build knows up to ${DB_VERSION} — it was written by a newer build`);
  }
}

export class AccountDb {
  private inTx = false;
  private isClosed = false;
  private readonly st: Record<string, StatementSync> = {};

  private constructor(
    /** The database file. */
    readonly path: string,
    private readonly db: DatabaseSync,
  ) {}

  /** Open (and create, and migrate) the database in this folder. Throws when it cannot. */
  static async open(dir: string, opts: AccountDbOptions = {}): Promise<AccountDb> {
    const sqlite = await loadSqlite();
    // Node 26 names the class Database (DatabaseSync stays as an alias); Node 22 and 24 only have DatabaseSync.
    const Ctor = (sqlite as unknown as { Database?: typeof DatabaseSync }).Database ?? sqlite.DatabaseSync;
    const path = join(dir, opts.file ?? DB_FILE);
    const db = new Ctor(path, opts.readOnly ? { readOnly: true } : {});
    const a = new AccountDb(path, db);
    try {
      db.exec(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS}`);
      if (opts.readOnly) {
        const v = a.schemaVersion();
        if (v > DB_VERSION) throw new NewerDatabaseError(v);
        if (v < 1) throw new Error('not a BOLTYARD account database');
      } else {
        const mode = (db.prepare('PRAGMA journal_mode = WAL').get() as { journal_mode: string }).journal_mode;
        if (mode !== 'wal') throw new Error(`could not switch the database to WAL (journal mode ${mode})`);
        db.exec('PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON');
        a.migrate((opts.now ?? Date.now)());
      }
    } catch (e) {
      a.close();
      throw e;
    }
    return a;
  }

  get closed(): boolean {
    return this.isClosed;
  }

  private stmt(sql: string): StatementSync {
    return (this.st[sql] ??= this.db.prepare(sql));
  }

  /** A prepared statement (cached) for the stores that keep their own tables here (server/matchHistory.ts, issue #39). */
  statement(sql: string): StatementSync {
    return this.stmt(sql);
  }

  private schemaVersion(): number {
    const has = this.db.prepare("SELECT 1 AS x FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'").get();
    if (!has) return 0;
    return (this.db.prepare('SELECT max(version) AS v FROM schema_migrations').get() as { v: number | null }).v ?? 0;
  }

  private migrate(now: number): void {
    this.db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied INTEGER NOT NULL) STRICT');
    for (const m of DB_MIGRATIONS) {
      // Re-read inside the transaction: another process may be opening the same database.
      this.tx(() => {
        const have = this.schemaVersion();
        if (have > DB_VERSION) throw new NewerDatabaseError(have);
        if (m.version <= have) return;
        this.db.exec(m.sql);
        this.db.prepare('INSERT INTO schema_migrations (version, name, applied) VALUES (?, ?, ?)').run(m.version, m.name, now);
      });
    }
  }

  /** Run fn in one write transaction (BEGIN IMMEDIATE … COMMIT; rolled back if it throws). Nested calls join the outer one. */
  tx<T>(fn: () => T): T {
    if (this.inTx) return fn();
    this.db.exec('BEGIN IMMEDIATE');
    this.inTx = true;
    try {
      const r = fn();
      this.db.exec('COMMIT');
      return r;
    } catch (e) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // no transaction left to roll back
      }
      throw e;
    } finally {
      this.inTx = false;
    }
  }

  // ---------------------------------------------------------------- accounts

  rows(): StoredRow[] {
    return this.stmt('SELECT id, rowver, record FROM accounts ORDER BY id').all() as unknown as StoredRow[];
  }

  /** Every account's id and rowver (what a running server compares each poll). */
  versions(): Map<string, number> {
    const rows = this.stmt('SELECT id, rowver FROM accounts').all() as unknown as { id: string; rowver: number }[];
    return new Map(rows.map((r) => [r.id, r.rowver]));
  }

  row(id: string): StoredRow | null {
    return (this.stmt('SELECT id, rowver, record FROM accounts WHERE id = ?').get(id) as unknown as StoredRow | undefined) ?? null;
  }

  /** The id of the account holding this name key, or null. */
  nameOwner(nameKey: string): string | null {
    return (this.stmt('SELECT id FROM accounts WHERE name_key = ?').get(nameKey) as { id: string } | undefined)?.id ?? null;
  }

  /** A new account row → its rowver (1). */
  insert(id: string, nameKey: string | null, record: string, saved: number): number {
    this.stmt('INSERT INTO accounts (id, name_key, record, rowver, saved) VALUES (?, ?, ?, 1, ?)').run(id, nameKey, record, saved);
    return 1;
  }

  /** Replace an account's record → its new rowver, or null when the row is gone. */
  update(id: string, nameKey: string | null, record: string, saved: number): number | null {
    const r = this.stmt('UPDATE accounts SET name_key = ?, record = ?, rowver = rowver + 1, saved = ? WHERE id = ? RETURNING rowver').get(nameKey, record, saved, id) as { rowver: number } | undefined;
    return r?.rowver ?? null;
  }

  /** Keep a record's text from before a version migration (issue #30), once per tag: never overwritten. */
  keepBackup(id: string, tag: string, text: string, saved: number): void {
    this.stmt('INSERT OR IGNORE INTO record_backups (account_id, tag, text, saved) VALUES (?, ?, ?, ?)').run(id, tag, text, saved);
  }

  backups(id: string): { tag: string; text: string }[] {
    return this.stmt('SELECT tag, text FROM record_backups WHERE account_id = ? ORDER BY tag').all(id) as unknown as { tag: string; text: string }[];
  }

  // ---------------------------------------------------------------- deleted accounts

  /** Move an account to the deleted ones (its record backups go now). */
  deleteAccount(id: string, at: number): boolean {
    return this.tx(() => {
      const r = this.row(id);
      if (!r) return false;
      this.stmt('INSERT OR REPLACE INTO deleted_accounts (id, record, deleted_at) VALUES (?, ?, ?)').run(id, r.record, at);
      this.stmt('DELETE FROM accounts WHERE id = ?').run(id);
      return true;
    });
  }

  deletedRows(): DeletedRow[] {
    return this.stmt('SELECT id, record, deleted_at AS deletedAt FROM deleted_accounts ORDER BY deleted_at').all() as unknown as DeletedRow[];
  }

  /** Bring a deleted account back → false when it is gone or its name is taken meanwhile. */
  undelete(id: string, nameKey: string, saved: number): boolean {
    return this.tx(() => {
      const d = this.stmt('SELECT record FROM deleted_accounts WHERE id = ?').get(id) as { record: string } | undefined;
      if (!d || this.row(id) || this.nameOwner(nameKey)) return false;
      this.insert(id, nameKey, d.record, saved);
      this.stmt('DELETE FROM deleted_accounts WHERE id = ?').run(id);
      return true;
    });
  }

  stampDeleted(id: string, at: number): void {
    this.stmt('UPDATE deleted_accounts SET deleted_at = ? WHERE id = ?').run(at, id);
  }

  removeDeleted(id: string): void {
    this.stmt('DELETE FROM deleted_accounts WHERE id = ?').run(id);
  }

  // ---------------------------------------------------------------- the JSON import ledger

  imports(): Map<string, { accountId: string; sha256: string; imported: number }> {
    const rows = this.stmt('SELECT file, account_id AS accountId, sha256, imported FROM json_imports').all() as unknown as { file: string; accountId: string; sha256: string; imported: number }[];
    return new Map(rows.map(({ file, ...r }) => [file, r]));
  }

  private addImport(file: string, accountId: string, sha256: string, at: number): void {
    this.stmt('INSERT INTO json_imports (file, account_id, sha256, imported) VALUES (?, ?, ?, ?)').run(file, accountId, sha256, at);
  }

  /** Store an imported file's text as an account row and remember the file (in the caller's transaction). */
  importRow(file: string, id: string, nameKey: string | null, text: string, sha256: string, at: number): void {
    this.insert(id, nameKey, text, at);
    this.addImport(file, id, sha256, at);
  }

  // ---------------------------------------------------------------- housekeeping

  /** Changes when ANOTHER connection (an admin command) committed since the last call. */
  dataVersion(): number {
    return (this.db.prepare('PRAGMA data_version').get() as { data_version: number }).data_version;
  }

  /** A complete, consistent copy of the database in one file (VACUUM INTO; the target must not exist). */
  vacuumInto(target: string): void {
    this.db.prepare('VACUUM INTO ?').run(target);
  }

  /** Move the WAL into the database file and empty it. */
  checkpoint(): void {
    this.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  }

  integrity(): string {
    return (this.db.prepare('PRAGMA integrity_check').get() as { integrity_check: string }).integrity_check;
  }

  close(): void {
    if (this.isClosed) return;
    this.isClosed = true;
    this.db.close();
  }
}

// ------------------------------------------------------------------ the one-time JSON import

/** What the account rules make of a file's text (server/accounts.ts classifyAccountText). */
export type Classified = { kind: 'account'; id: string; nameKey: string } | { kind: 'newer'; nameKey: string | null; why: string } | { kind: 'corrupt' };

export interface ImportReport {
  /** Files stored as accounts. */
  imported: string[];
  /** Files from a newer build: stored as they are (their names stay taken), never loaded. */
  newer: string[];
  /** Files not imported, with why; tried again at the next start. */
  skipped: { file: string; reason: 'unreadable' | 'name taken' | 'already in the database' }[];
  /** Imported files whose text changed since (a rollback build wrote them): the database copy stays. */
  changed: string[];
}

const sha256 = (s: string): string => createHash('sha256').update(s, 'utf8').digest('hex');
const ID_FILE = /^([0-9a-f]{16,32})\.json$/;

/**
 * Import the `<id>.json` files of the one-file-per-account store into the database: each
 * readable file's text is stored exactly as it is (any record version; the record migrations
 * run when it is loaded, as they did for files) and remembered by name, so a second run imports
 * nothing twice. The files are only read. One transaction: an interrupted import leaves nothing
 * half done and runs again at the next start.
 */
export async function importJsonAccounts(db: AccountDb, dir: string, classify: (text: string) => Classified, now: number): Promise<ImportReport> {
  const report: ImportReport = { imported: [], newer: [], skipped: [], changed: [] };
  let files: string[];
  try {
    files = (await readdir(dir)).filter((f) => f.endsWith('.json')).sort();
  } catch {
    return report;
  }
  const done = db.imports();
  const todo: { file: string; text: string; sha: string }[] = [];
  for (const file of files) {
    let text: string;
    try {
      text = await readFile(join(dir, file), 'utf8');
    } catch {
      continue; // gone meanwhile, or not a file
    }
    const sha = sha256(text);
    const was = done.get(file);
    if (was) {
      if (was.sha256 !== sha) report.changed.push(file);
      continue;
    }
    todo.push({ file, text, sha });
  }
  if (!todo.length) return report;
  db.tx(() => {
    for (const { file, text, sha } of todo) {
      const id = ID_FILE.exec(file)?.[1];
      const c = classify(text);
      if (!id || c.kind === 'corrupt' || (c.kind === 'account' && c.id !== id)) {
        report.skipped.push({ file, reason: 'unreadable' });
        continue;
      }
      if (db.row(id)) {
        report.skipped.push({ file, reason: 'already in the database' });
        continue;
      }
      if (c.kind === 'account') {
        if (db.nameOwner(c.nameKey)) {
          report.skipped.push({ file, reason: 'name taken' });
          continue;
        }
        db.importRow(file, id, c.nameKey, text, sha, now);
        report.imported.push(file);
      } else {
        db.importRow(file, id, c.nameKey && !db.nameOwner(c.nameKey) ? c.nameKey : null, text, sha, now);
        report.newer.push(file);
      }
    }
  });
  return report;
}

// ------------------------------------------------------------------ snapshots

const SNAPSHOT_RE = /^boltyard-(\d{4}-\d{2}-\d{2})(-[a-z0-9-]+)?\.db$/;
const utcDay = (at: number): string => new Date(at).toISOString().slice(0, 10);

/** The UTC time of day as HHMMSS, for snapshot labels. */
export const timeLabel = (at: number): string => new Date(at).toISOString().slice(11, 19).replace(/:/g, '');

/** `boltyard-<UTC day>[-label].db` */
export const snapshotName = (at: number, label?: string): string => `boltyard-${utcDay(at)}${label ? `-${label}` : ''}.db`;

/** Write a snapshot of the database into DATA_DIR/backups (whole, or not at all) → its file name. */
export function takeSnapshot(db: AccountDb, dir: string, at: number, label?: string): string {
  const folder = join(dir, BACKUP_SUBDIR);
  mkdirSync(folder, { recursive: true });
  const name = snapshotName(at, label);
  const tmp = join(folder, `${name}.tmp`);
  rmSync(tmp, { force: true });
  db.vacuumInto(tmp);
  renameSync(tmp, join(folder, name));
  return name;
}

/** Remove the snapshots (of any label) from `days` or more UTC days before `at` → their names. */
export function pruneSnapshots(dir: string, at: number, days: number): string[] {
  const folder = join(dir, BACKUP_SUBDIR);
  let files: string[];
  try {
    files = readdirSync(folder);
  } catch {
    return [];
  }
  const today = Date.parse(utcDay(at));
  const pruned: string[] = [];
  for (const f of files.sort()) {
    const m = SNAPSHOT_RE.exec(f);
    if (!m || (today - Date.parse(m[1]!)) / DAY_MS < days) continue;
    rmSync(join(folder, f), { force: true });
    pruned.push(f);
  }
  return pruned;
}

/** The nightly backup: today's snapshot unless there is one, then the retention. */
export function nightlyBackup(db: AccountDb, dir: string, at: number, days: number): { made: string | null; pruned: string[] } {
  const made = existsSync(join(dir, BACKUP_SUBDIR, snapshotName(at))) ? null : takeSnapshot(db, dir, at);
  return { made, pruned: pruneSnapshots(dir, at, days) };
}

/**
 * `serve.mjs accounts restore <file>`: put a snapshot (a name in DATA_DIR/backups, or a path)
 * back as DATA_DIR/boltyard.db. The server must be stopped: refused while another process has
 * the database open. The database it replaces is kept first as a snapshot of its own
 * (`boltyard-<day>-before-restore-<time>.db`), so a restore can be undone the same way.
 * Returns the process exit code.
 */
export async function restoreSnapshot(dir: string, file: string, at: number, out: (s: string) => void): Promise<number> {
  const src = isAbsolute(file) || /[\\/]/.test(file) ? resolve(file) : join(dir, BACKUP_SUBDIR, file);
  if (!existsSync(src)) {
    out(`no snapshot ${src}`);
    return 1;
  }
  let accounts = 0;
  try {
    const snap = await AccountDb.open(dirname(src), { file: basename(src), readOnly: true, now: () => at });
    try {
      const ok = snap.integrity();
      if (ok !== 'ok') throw new Error(`integrity check: ${ok}`);
      accounts = snap.rows().length;
    } finally {
      snap.close();
    }
  } catch (e) {
    out(`${src} is not a usable account database (${(e as Error).message}) — nothing changed`);
    return 1;
  }
  const live = join(dir, DB_FILE);
  let kept: string | null = null;
  if (existsSync(live)) {
    let cur: AccountDb;
    try {
      cur = await AccountDb.open(dir, { now: () => at });
    } catch (e) {
      // A database from a newer build, or a damaged one: move it aside by hand, then restore.
      out(`cannot open the current ${live} (${(e as Error).message}) — move it out of the folder first; nothing changed`);
      return 1;
    }
    try {
      kept = takeSnapshot(cur, dir, at, `before-restore-${timeLabel(at)}`);
      cur.checkpoint();
    } finally {
      cur.close();
    }
    // The last connection to close removes the WAL files: if they are still there, the server
    // (or another admin command) has the database open.
    if (existsSync(`${live}-wal`) || existsSync(`${live}-shm`)) {
      rmSync(join(dir, BACKUP_SUBDIR, kept), { force: true });
      out('the account database is open in another process — stop the server first (nothing changed)');
      return 1;
    }
  }
  const tmp = `${live}.restore.tmp`;
  copyFileSync(src, tmp);
  renameSync(tmp, live);
  out(`restored ${accounts} account(s) from ${src}${kept ? `; the database it replaced is kept as ${join(BACKUP_SUBDIR, kept)}` : ''}. Start the server.`);
  return 0;
}
