// Issue #32: the account database (server/accountStore.ts). Two seams: the one-time import of the
// old one-file-per-account store (literal files from tests/fixtures/legacyAccounts.ts, kept byte
// for byte; the files themselves are never touched), and the nightly snapshot with its retention
// (an injected clock). Sign-in after the import goes through the store's public API.

import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Accounts, classifyAccountText, type ApiResponse } from '../server/accounts';
import { AccountDb, importJsonAccounts, nightlyBackup, restoreSnapshot } from '../server/accountStore';
import { BOLT_ID, BOLT_V1, DIAL_ID, DIAL_NEWER, WRENCH_CODE, WRENCH_ID, WRENCH_TOKEN, WRENCH_V2 } from './fixtures/legacyAccounts';

const dirs: string[] = [];
const open: { close(): void }[] = [];
afterEach(() => {
  for (const o of open.splice(0)) o.close();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
function tempDir(): string {
  const d = mkdtempSync(join(tmpdir(), 'boltyard-db-'));
  dirs.push(d);
  return d;
}
async function db(dir: string): Promise<AccountDb> {
  const d = await AccountDb.open(dir, { now: () => 1_800_000_000_000 });
  open.push(d);
  return d;
}
const DAY = 86_400_000;

/** The old store's folder as the live server has it: accounts of two record versions, a newer-build file, a migration backup, a deleted account, a damaged file. */
function legacyFolder(): { dir: string; files: Record<string, string> } {
  const dir = tempDir();
  const files: Record<string, string> = {
    [`${WRENCH_ID}.json`]: WRENCH_V2,
    [`${BOLT_ID}.json`]: BOLT_V1,
    [`${DIAL_ID}.json`]: DIAL_NEWER,
    [`${WRENCH_ID}.json.v1-p3.bak`]: 'Wrench before issue #37',
    'eeeeeeeeeeeeeeee.json.deleted': '{"v":2,"id":"eeeeeeeeeeeeeeee"}',
    'ffffffffffffffff.json': '{"v":2,"id":"ffff',
  };
  for (const [f, text] of Object.entries(files)) writeFileSync(join(dir, f), text);
  return { dir, files };
}

describe('importing the one-file-per-account store (issue #32)', () => {
  it('imports every readable account file exactly as it is, leaves the files untouched, and imports nothing twice', async () => {
    const { dir, files } = legacyFolder();
    const before = Object.fromEntries(Object.keys(files).map((f) => [f, statSync(join(dir, f)).mtimeMs]));
    const store = await db(dir);
    const first = await importJsonAccounts(store, dir, (t) => classifyAccountText(t), 1_800_000_000_000);
    expect(first.imported.sort()).toEqual([`${WRENCH_ID}.json`, `${BOLT_ID}.json`].sort());
    expect(first.newer).toEqual([`${DIAL_ID}.json`]);
    expect(first.skipped).toEqual([{ file: 'ffffffffffffffff.json', reason: 'unreadable' }]);
    // Byte for byte: the stored record is the file's text, whatever its record version.
    const rows = Object.fromEntries(store.rows().map((r) => [r.id, r.record]));
    expect(rows).toEqual({ [WRENCH_ID]: WRENCH_V2, [BOLT_ID]: BOLT_V1, [DIAL_ID]: DIAL_NEWER });
    // The old files stay as the rollback copy: same names, same text, not even touched.
    expect(readdirSync(dir).filter((f) => !f.startsWith('boltyard.db')).sort()).toEqual(Object.keys(files).sort());
    for (const [f, text] of Object.entries(files)) {
      expect(readFileSync(join(dir, f), 'utf8')).toBe(text);
      expect(statSync(join(dir, f)).mtimeMs).toBe(before[f]);
    }
    // A second start finds them all imported.
    const second = await importJsonAccounts(store, dir, (t) => classifyAccountText(t), 1_800_000_100_000);
    expect(second.imported).toEqual([]);
    expect(second.newer).toEqual([]);
    expect(store.rows()).toHaveLength(3);
  });

  it('a file edited after its import (a rollback ran meanwhile) is reported, not imported over the database copy', async () => {
    const { dir } = legacyFolder();
    const store = await db(dir);
    await importJsonAccounts(store, dir, (t) => classifyAccountText(t), 1_800_000_000_000);
    writeFileSync(join(dir, `${BOLT_ID}.json`), BOLT_V1.replace('"rev":3', '"rev":4'));
    const again = await importJsonAccounts(store, dir, (t) => classifyAccountText(t), 1_800_000_100_000);
    expect(again.imported).toEqual([]);
    expect(again.changed).toEqual([`${BOLT_ID}.json`]);
    expect(store.rows().find((r) => r.id === BOLT_ID)?.record).toBe(BOLT_V1);
  });

  it('after the import the same pilot code and session token still sign in, with the same progress', async () => {
    const { dir } = legacyFolder();
    const logs: string[] = [];
    const a = await Accounts.open({ dir, log: (s) => logs.push(s), now: () => 1_800_000_000_000, watch: false });
    if (!a) throw new Error(logs.join(' | '));
    open.push(a);
    expect(a.list().map((x) => [x.name, x.rev])).toEqual([
      ['Bolt', 3],
      ['Wrench', 17],
    ]);
    const ip = '203.0.113.20';
    const viaToken: ApiResponse = await a.handle({ method: 'GET', path: '/api/profile', ip, auth: `Bearer ${WRENCH_TOKEN}` });
    expect(viaToken.status).toBe(200);
    // Issue #81: the stored v3 profile is served migrated to v4 (empty part mastery), nothing else changed.
    expect(viaToken.body.profile).toEqual({ ...(JSON.parse(WRENCH_V2) as { profile: object }).profile, version: 4, mastery: {} });
    const login = await a.handle({ method: 'POST', path: '/api/account/login', ip, body: { name: 'wrench', pilotCode: WRENCH_CODE.toLowerCase() } });
    expect(login).toMatchObject({ status: 200, body: { name: 'Wrench', rev: 17 } });
    // The newer build's account is kept and its name stays taken.
    expect((await a.handle({ method: 'POST', path: '/api/account/create', ip, body: { name: 'DIAL' } })).body.error).toBe('name-taken');
    expect(logs.some((l) => /imported 2 account file/.test(l))).toBe(true);
  });
});

describe('durability (issue #32)', () => {
  it('a process killed while writing loses at most the transaction in flight; the database stays whole', async () => {
    const dir = tempDir();
    const child = spawn(process.execPath, ['--import', 'tsx', join('tests', 'fixtures', 'killedWriter.ts'), dir], { stdio: ['ignore', 'pipe', 'pipe'] });
    let committed = 0;
    let err = '';
    child.stderr.on('data', (d) => (err += String(d)));
    await new Promise<void>((res, rej) => {
      const timer = setTimeout(() => rej(new Error(`the writer did not get going: ${err}`)), 30_000);
      child.stdout.on('data', (d) => {
        for (const n of String(d).split('\n').filter(Boolean)) committed = Math.max(committed, Number(n));
        if (committed >= 300) {
          clearTimeout(timer);
          res();
        }
      });
      child.on('exit', () => rej(new Error(`the writer stopped by itself: ${err}`)));
    });
    child.removeAllListeners('exit');
    const exited = new Promise((r) => child.on('exit', r));
    child.kill('SIGKILL'); // mid-write: it never stops writing on its own
    await exited;
    const store = await db(dir);
    expect(store.integrity()).toBe('ok');
    const rows = store.rows();
    // Every transaction it reported as committed is there; at most the one in flight is not.
    expect(rows.length).toBeGreaterThanOrEqual(committed);
    for (const r of rows) expect((JSON.parse(r.record) as { padding: string }).padding).toHaveLength(2000);
  });
});

describe('nightly snapshots and their retention (issue #32)', () => {
  it('takes one snapshot per UTC day, readable on its own, and removes those older than the retention', async () => {
    const dir = tempDir();
    const store = await db(dir);
    store.tx(() => store.insert(WRENCH_ID, 'wrench', WRENCH_V2, 1));
    const day0 = Date.UTC(2027, 0, 10, 2, 30);
    expect(nightlyBackup(store, dir, day0, 3)).toEqual({ made: 'boltyard-2027-01-10.db', pruned: [] });
    // Later the same day: nothing new.
    expect(nightlyBackup(store, dir, day0 + 5 * 3600_000, 3)).toEqual({ made: null, pruned: [] });
    // A snapshot is a complete database by itself.
    const copy = await AccountDb.open(dir, { now: () => day0, file: join('backups', 'boltyard-2027-01-10.db'), readOnly: true });
    open.push(copy);
    expect(copy.rows().map((r) => r.record)).toEqual([WRENCH_V2]);
    copy.close();
    // Days 1, 2, 3: on day 3 the day-0 snapshot is 3 days old, past a 3-day retention.
    expect(nightlyBackup(store, dir, day0 + DAY, 3).made).toBe('boltyard-2027-01-11.db');
    expect(nightlyBackup(store, dir, day0 + 2 * DAY, 3).made).toBe('boltyard-2027-01-12.db');
    expect(nightlyBackup(store, dir, day0 + 3 * DAY, 3)).toEqual({ made: 'boltyard-2027-01-13.db', pruned: ['boltyard-2027-01-10.db'] });
    expect(readdirSync(join(dir, 'backups')).filter((f) => f.endsWith('.db')).sort()).toEqual(['boltyard-2027-01-11.db', 'boltyard-2027-01-12.db', 'boltyard-2027-01-13.db']);
    // Files that are not snapshots are left alone.
    writeFileSync(join(dir, 'backups', 'notes.txt'), 'mine');
    nightlyBackup(store, dir, day0 + 30 * DAY, 3);
    expect(readdirSync(join(dir, 'backups')).sort()).toEqual(['boltyard-2027-02-09.db', 'notes.txt']);
  });

  it('a restore puts a snapshot back and keeps the database it replaced; refused while the database is open elsewhere', async () => {
    const dir = tempDir();
    const store = await db(dir);
    store.tx(() => store.insert(WRENCH_ID, 'wrench', WRENCH_V2, 1));
    const day0 = Date.UTC(2027, 0, 10, 2, 30);
    nightlyBackup(store, dir, day0, 14);
    store.tx(() => store.insert(BOLT_ID, 'bolt', BOLT_V1, 2));
    const out: string[] = [];
    // The server still has it open: refused, nothing changed.
    expect(await restoreSnapshot(dir, 'boltyard-2027-01-10.db', day0 + 3600_000, (s) => out.push(s))).toBe(1);
    expect(out.join('\n')).toMatch(/stop the server/i);
    expect(store.rows()).toHaveLength(2);
    store.close();
    out.length = 0;
    expect(await restoreSnapshot(dir, 'boltyard-2027-01-10.db', day0 + 3600_000, (s) => out.push(s))).toBe(0);
    const back = await db(dir);
    expect(back.rows().map((r) => r.id)).toEqual([WRENCH_ID]);
    back.close();
    // The replaced database is kept as a snapshot of its own (so a restore can be undone).
    const kept = readdirSync(join(dir, 'backups')).filter((f) => f.includes('before-restore'));
    expect(kept).toHaveLength(1);
    const undo = await AccountDb.open(dir, { now: () => day0, file: join('backups', kept[0]!), readOnly: true });
    expect(undo.rows().map((r) => r.id).sort()).toEqual([BOLT_ID, WRENCH_ID].sort());
    undo.close();
    // A file that is not a database is refused.
    mkdirSync(join(dir, 'junk'));
    writeFileSync(join(dir, 'junk', 'x.db'), 'not a database');
    expect(await restoreSnapshot(dir, join(dir, 'junk', 'x.db'), day0, () => {})).toBe(1);
  });
});
