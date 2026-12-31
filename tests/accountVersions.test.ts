// Issue #30: account records of an older version are migrated, never skipped or wiped; records of
// a newer version are left untouched. Tested through the store's public load / API (server/
// accounts.ts) on a temp folder. The live versions are record v2 (issue #37) and profile 4 (issue #81); the
// fixture is a literal record v1 file. A further "bump" is simulated by giving the store test-only
// schemas with one more step. Since issue #32 the records live in DATA_DIR/boltyard.db: an account
// file put in the folder is imported at the next start exactly as it is (and left untouched), and
// what is stored is read back through the database module (server/accountStore.ts).

import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Accounts, runAdminCommand, type AccountsOptions, type ApiResponse } from '../server/accounts';
import { RECORD_SCHEMA } from '../server/accountRecord';
import { AccountDb } from '../server/accountStore';
import { PROFILE_SCHEMA, type Migration, type Schema } from '../src/shared/profile/migrations';
import { ACCOUNT_FILE_V1 } from './fixtures/savesV3';

const dirs: string[] = [];
const stores: Accounts[] = [];
afterEach(async () => {
  for (const s of stores.splice(0)) {
    await s.flush();
    s.close();
  }
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const clock = 1_800_000_000_000;
const TOKEN = 'test-token-0123456789-abcdefghij';
const ID = ACCOUNT_FILE_V1.id;
const ip = '203.0.113.9';

function tempDir(): string {
  const d = mkdtempSync(join(tmpdir(), 'boltyard-accv-'));
  dirs.push(d);
  return d;
}
/** The literal v1 account file, with a token this test knows. */
function accountFile(over: Record<string, unknown> = {}): string {
  const tokens = [{ hash: createHash('sha256').update(TOKEN).digest('hex'), created: clock, lastUsed: clock }];
  return JSON.stringify({ ...ACCOUNT_FILE_V1, tokens, ...over });
}
async function open(dir: string, extra: Partial<AccountsOptions> = {}): Promise<Accounts & { logs: string[] }> {
  const logs: string[] = [];
  const a = await Accounts.open({ dir, log: (s) => logs.push(s), now: () => clock, watch: false, ...extra });
  if (!a) throw new Error(`store did not open: ${logs.join(' | ')}`);
  stores.push(a);
  return Object.assign(a, { logs });
}
/** What the database holds (its own connection, closed again): records by id, and the kept pre-migration originals. */
async function stored(dir: string): Promise<{ record: (id: string) => string | undefined; backups: (id: string) => { tag: string; text: string }[] }> {
  const db = await AccountDb.open(dir);
  try {
    const records = new Map(db.rows().map((r) => [r.id, r.record]));
    const backups = new Map([...records.keys()].map((id) => [id, db.backups(id)]));
    return { record: (id) => records.get(id), backups: (id) => backups.get(id) ?? [] };
  } finally {
    db.close();
  }
}
/** The folder's files other than the database's own. */
const filesIn = (dir: string): string[] => readdirSync(dir).filter((f) => !f.startsWith('boltyard.db') && f !== 'device-proof.key' && f !== 'deletions.json').sort();
const auth = `Bearer ${TOKEN}`;
const getProfile = (a: Accounts): Promise<ApiResponse> => a.handle({ method: 'GET', path: '/api/profile', ip, auth });
/** A save through the API (issue #37: an operation; a whole profile can no longer be uploaded). */
let seq = 0;
const save = (a: Accounts, op: unknown = { op: 'flag', key: 'touched', value: true }): Promise<ApiResponse> => a.handle({ method: 'POST', path: '/api/profile/ops', ip, auth, body: { device: 'test-device', ops: [{ seq: ++seq, op }] } });

/** Test-only profile v5: every robot gets a `favourite` flag. */
const profileV5: Migration = {
  from: 4,
  to: 5,
  up: (p) => ({ ...p, robots: (p.robots as Record<string, unknown>[]).map((r) => ({ ...r, favourite: false })) }),
};
const bumpedProfile: Schema = { ...PROFILE_SCHEMA, version: 5, migrations: [...PROFILE_SCHEMA.migrations, profileV5] };
/** Test-only record v3: the record gets a `notes` field. */
const recordV3: Migration = { from: 2, to: 3, up: (r) => ({ ...r, notes: '' }) };
/** The fixture's v3 profile as the live server serves it: migrated to v4 (issue #81: empty part mastery), nothing else changed. */
const SERVED_V3 = { ...ACCOUNT_FILE_V1.profile, version: 4, mastery: {} };
const bumpedRecord: Schema = { ...RECORD_SCHEMA, version: 3, migrations: [...RECORD_SCHEMA.migrations, recordV3] };

describe('account files across versions (issue #30)', () => {
  it('a v1 account file (from before issue #37) keeps its progress as it was; its first save writes v2 after a backup', async () => {
    const dir = tempDir();
    const text = accountFile();
    writeFileSync(join(dir, `${ID}.json`), text);
    const a = await open(dir);
    expect(a.list().map((x) => [x.name, x.rev])).toEqual([['Ace', 41]]);
    const g = await getProfile(a);
    expect(g.body.profile).toEqual(SERVED_V3);
    // Reading changes nothing stored (the record is the file's text) and the file is left alone.
    await a.flush();
    expect(filesIn(dir)).toEqual([`${ID}.json`]);
    expect(readFileSync(join(dir, `${ID}.json`), 'utf8')).toBe(text);
    expect((await stored(dir)).record(ID)).toBe(text);
    // Grandfathered: operations apply on top of the stored progress.
    expect(await save(a, { op: 'buyPart', partId: 'rivet' })).toMatchObject({ status: 200, body: { rev: 42, rejected: [] } });
    await a.flush();
    const s = await stored(dir);
    expect(s.backups(ID)).toEqual([{ tag: 'v1-p3', text }]);
    const disk = JSON.parse(s.record(ID)!) as { v: number; devices: Record<string, { seq: number }>; profile: { credits: number } };
    expect([disk.v, disk.devices['test-device']?.seq, disk.profile.credits]).toEqual([2, seq, 18220]);
    // The imported file stays as it was: the copy an older server would still read.
    expect(readFileSync(join(dir, `${ID}.json`), 'utf8')).toBe(text);
  });

  it('a damaged day tally or op numbers in a file never switch the daily cap off', async () => {
    const dir = tempDir();
    const today = new Date(clock).toISOString().slice(0, 10);
    const crate = { outcome: 'win', reward: { credits: 20, xp: 0, components: {} } };
    const profile = { ...ACCOUNT_FILE_V1.profile, meta: { ...(ACCOUNT_FILE_V1.profile.meta as object), crate } };
    writeFileSync(join(dir, `${ID}.json`), accountFile({ v: 2, profile, devices: { 'test-device': { seq: 'x' }, '<bad>': { seq: 1, at: 1 } }, daily: { day: today, credits: 'lots' } }));
    const a = await open(dir);
    const battle = { op: 'battle', slot: 0, result: { outcome: 'win', damage: 100, kills: 0, died: false, objectiveActions: 0, shotsFired: 1, shotsHit: 1, durationSec: 60, rank: 1, seed: 1 } };
    const r = await save(a, battle);
    expect((r.body.rejected as { error: string }[])[0]?.error).toMatch(/limit for offline battle rewards/);
    // A crate a battle rolled is part of the battle's pay: it counts against the day too.
    const c = await save(a, { op: 'openCrate' });
    expect((c.body.rejected as { error: string }[])[0]?.error).toMatch(/limit for offline battle rewards/);
    expect((c.body.profile as { meta: { crate: unknown } }).meta.crate).toEqual(crate);
  });

  it('after a profile bump the server serves a v3 account migrated, and backs the old file up before its first write', async () => {
    const dir = tempDir();
    const text = accountFile();
    writeFileSync(join(dir, `${ID}.json`), text);
    const a = await open(dir, { profileSchema: bumpedProfile });
    const g = await getProfile(a);
    expect(g.status).toBe(200);
    const p = g.body.profile as Record<string, unknown>;
    expect(p.version).toBe(5);
    expect(p.credits).toBe(18420);
    expect(p.xp).toBe(5160);
    expect(p.inventory).toEqual({ rivet: 2, cell: 1, visor: 1, mine: 1 });
    expect(p.upgrades).toEqual({ rivet: 3, scoot: 2 });
    expect((p.robots as { name: string; favourite: boolean }[]).map((r) => [r.name, r.favourite])).toEqual([
      ['Patch', false],
      ['Empty platform', false],
      ['Empty platform', false],
    ]);
    // Read-only use leaves the stored record as it was (an older server could still read it).
    await a.flush();
    expect((await stored(dir)).record(ID)).toBe(text);

    const w = await save(a, { op: 'buyPart', partId: 'rivet' });
    expect(w).toMatchObject({ status: 200, body: { rev: 42, rejected: [] } });
    await a.flush();
    const s = await stored(dir);
    expect(s.backups(ID)).toEqual([{ tag: 'v1-p3', text }]);
    const disk = JSON.parse(s.record(ID)!) as { v: number; rev: number; profile: Record<string, unknown> };
    expect(disk).toMatchObject({ v: 2, rev: 42, profile: { version: 5, credits: 18220 } });
    expect(filesIn(dir)).toEqual([`${ID}.json`]);
  });

  it('after a profile bump a guest upload from an older page is migrated at creation; only a newer one is old-version', async () => {
    const a = await open(tempDir(), { profileSchema: bumpedProfile });
    const create = (name: string, profile: unknown) => a.handle({ method: 'POST', path: '/api/account/create', ip, body: { name, profile } });
    const v3 = { ...ACCOUNT_FILE_V1.profile, credits: 9000, xp: 4000 };
    const r = await create('Older', v3);
    expect(r.status).toBe(200);
    const p = r.body.profile as { version: number; credits: number; robots: { favourite: boolean }[] };
    expect([p.version, p.credits, p.robots[0]!.favourite]).toEqual([5, 9000, false]);
    expect(await create('Newer', { ...v3, version: 6 })).toMatchObject({ status: 400, body: { error: 'old-version' } });
    expect(await create('Oldest', { ...v3, version: 2 })).toMatchObject({ status: 400, body: { error: 'bad-profile' } });
  });

  it('after a record bump a v1 file loads, and its first save writes the new record version after a backup', async () => {
    const dir = tempDir();
    const text = accountFile();
    writeFileSync(join(dir, `${ID}.json`), text);
    const a = await open(dir, { recordSchema: bumpedRecord });
    expect(a.list().map((x) => x.name)).toEqual(['Ace']);
    expect((await getProfile(a)).body.profile).toEqual(SERVED_V3);
    expect(await save(a)).toMatchObject({ status: 200 });
    await a.flush();
    const s = await stored(dir);
    expect(s.backups(ID)).toEqual([{ tag: 'v1-p3', text }]);
    expect(JSON.parse(s.record(ID)!)).toMatchObject({ v: 3, devices: {}, notes: '', rev: 42, name: 'Ace' });
    // ...and the next start reads the v3 record as current: no second backup.
    a.close();
    const b = await open(dir, { recordSchema: bumpedRecord });
    expect(b.list().map((x) => [x.name, x.rev])).toEqual([['Ace', 42]]);
    expect(b.logs.some((l) => l.includes('older version'))).toBe(false);
  });

  it('files from a newer version are never loaded or written, and their names stay taken', async () => {
    const dir = tempDir();
    const newerRecord = accountFile({ v: 3, notes: 'from the future' });
    const newerProfile = JSON.stringify({ ...JSON.parse(accountFile()), id: 'fedcba9876543210', name: 'Bolt', profile: { ...ACCOUNT_FILE_V1.profile, name: 'Bolt', version: 5 } });
    writeFileSync(join(dir, `${ID}.json`), newerRecord);
    writeFileSync(join(dir, 'fedcba9876543210.json'), newerProfile);
    const a = await open(dir);
    expect(a.size).toBe(0);
    expect(a.logs.filter((l) => l.includes('NOT LOADED')).length).toBe(2);
    expect((await getProfile(a)).status).toBe(401);
    const taken = await a.handle({ method: 'POST', path: '/api/account/create', ip, body: { name: 'ace' } });
    expect(taken.body.error).toBe('name-taken');
    expect((await a.handle({ method: 'POST', path: '/api/account/create', ip, body: { name: 'BOLT' } })).body.error).toBe('name-taken');
    await a.poll();
    await a.flush();
    // Imported as they are (a newer build sharing this database reads them), never rewritten.
    const s = await stored(dir);
    expect([s.record(ID), s.record('fedcba9876543210')]).toEqual([newerRecord, newerProfile]);
    expect(readFileSync(join(dir, `${ID}.json`), 'utf8')).toBe(newerRecord);
    expect(readFileSync(join(dir, 'fedcba9876543210.json'), 'utf8')).toBe(newerProfile);
    expect(filesIn(dir)).toEqual([`${ID}.json`, 'fedcba9876543210.json']);
    const lines: string[] = [];
    expect(await runAdminCommand(dir, ['list'], (s) => lines.push(s))).toBe(0);
    expect(lines.some((l) => /^0 account\(s\)/.test(l))).toBe(true);
    expect(lines.filter((l) => l.includes('newer version')).length).toBe(2);
  });

  it('a profile older than the chain still loads (as before) but is backed up before a save replaces it', async () => {
    const dir = tempDir();
    const text = accountFile({ profile: { ...ACCOUNT_FILE_V1.profile, version: 2 } });
    writeFileSync(join(dir, `${ID}.json`), text);
    const a = await open(dir);
    expect(a.list().map((x) => x.name)).toEqual(['Ace']);
    expect(await save(a)).toMatchObject({ status: 200 });
    await a.flush();
    expect((await stored(dir)).backups(ID)).toEqual([{ tag: 'v1-p2', text }]);
  });

  it('deleting an account also removes its migration backups (they hold its progress too)', async () => {
    const dir = tempDir();
    writeFileSync(join(dir, `${ID}.json`), accountFile());
    // as a migration earlier left them: .bak files from before issue #32, and one in the database
    writeFileSync(join(dir, `${ID}.json.v1-p2.bak`), 'Ace before an older bump');
    writeFileSync(join(dir, 'fedcba9876543210.json.v1-p3.bak'), 'another pilot');
    const a = await open(dir);
    expect(await save(a)).toMatchObject({ status: 200 });
    a.close();
    expect((await stored(dir)).backups(ID)).toHaveLength(1);
    expect(await runAdminCommand(dir, ['delete', 'Ace'], () => {}, () => clock)).toBe(0);
    expect((await stored(dir)).backups(ID)).toEqual([]);
    // The imported file stays until the account is removed for good (DELETED_KEEP_DAYS).
    expect(filesIn(dir)).toEqual([`${ID}.json`, 'fedcba9876543210.json.v1-p3.bak']);
  });

  it('a loaded account whose record a newer version rewrites is dropped and never written over', async () => {
    const dir = tempDir();
    writeFileSync(join(dir, `${ID}.json`), accountFile());
    const a = await open(dir);
    expect(a.size).toBe(1);
    const newer = accountFile({ v: 3, rev: 50 });
    // A newer build sharing the database rewrites the row.
    const other = await AccountDb.open(dir);
    other.tx(() => other.update(ID, 'ace', newer, clock));
    other.close();
    // A save arriving before the database check: the write re-reads the row first and stops.
    expect((await save(a)).status).toBe(200);
    await a.flush();
    expect((await stored(dir)).record(ID)).toBe(newer);
    expect(a.size).toBe(0);
    expect((await getProfile(a)).status).toBe(401);
  });
});
