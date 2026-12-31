// Issue #123 (parties phase 4, friends list): the friends store (server/friends.ts) through its
// public API, on a real account database in a temp folder: schema step 3 from a schema-2
// database, requests by account id, accept / decline / remove, the 30-day expiry and the 7-day
// cooldown after a decline (an injected clock), server-side blocks between account pilots, the
// request privacy switch, and what an account delete exports and removes.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DB_MIGRATIONS } from '../server/accountSchema';
import { AccountDb } from '../server/accountStore';
import { FriendStore, MAX_FRIENDS, MAX_PENDING_OUT } from '../server/friends';

const dirs: string[] = [];
const dbs: AccountDb[] = [];
afterEach(() => {
  for (const d of dbs.splice(0)) d.close();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function folder(): string {
  const dir = mkdtempSync(join(tmpdir(), 'boltyard-friends-'));
  dirs.push(dir);
  return dir;
}

const DAY = 86_400_000;
const T0 = 1_800_000_000_000;
const ANA = 'aaaa000000000001';
const BO = 'bbbb000000000002';
const CY = 'cccc000000000003';

async function open(dir = folder()): Promise<FriendStore> {
  const db = await AccountDb.open(dir, { now: () => T0 });
  dbs.push(db);
  return new FriendStore(db);
}

describe('friends store (issue #123)', () => {
  it('a database made by the previous build (schema 2) gains the friends tables and keeps its accounts and matches', async () => {
    const dir = folder();
    const sqlite = await import('node:sqlite');
    const raw = new sqlite.DatabaseSync(join(dir, 'boltyard.db'));
    raw.exec('CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied INTEGER NOT NULL) STRICT');
    for (const m of DB_MIGRATIONS.slice(0, 2)) {
      raw.exec(m.sql);
      raw.prepare('INSERT INTO schema_migrations VALUES (?, ?, 1)').run(m.version, m.name);
    }
    raw.prepare(`INSERT INTO accounts VALUES ('${ANA}', 'ana', '{}', 3, 1)`).run();
    raw.prepare("INSERT INTO matches VALUES ('m-keep-0001', 'QK12', 'tdm', 'foundry2', 1, 2, 'red', 'x')").run();
    raw.close();
    const db = await AccountDb.open(dir, { now: () => T0 });
    dbs.push(db);
    expect(db.row(ANA)?.rowver).toBe(3);
    expect(db.statement('SELECT count(*) AS n FROM matches').get()).toEqual({ n: 1 });
    const f = new FriendStore(db);
    expect(f.request(ANA, BO, T0)).toEqual({ kind: 'sent' });
    expect(f.list(BO, T0)).toEqual([{ id: ANA, state: 'pending-in', since: T0 }]);
  });

  it('two pilots befriend each other: a request, then an accept, shows them as friends on both sides', async () => {
    const f = await open();
    expect(f.request(ANA, BO, T0)).toEqual({ kind: 'sent' });
    expect(f.list(ANA, T0)).toEqual([{ id: BO, state: 'pending-out', since: T0 }]);
    // Only the asked pilot can answer.
    expect(f.answer(ANA, BO, true, T0 + 1)).toBe('none');
    expect(f.answer(BO, ANA, true, T0 + 5)).toBe('accepted');
    expect(f.list(ANA, T0 + 5)).toEqual([{ id: BO, state: 'accepted', since: T0 + 5 }]);
    expect(f.list(BO, T0 + 5)).toEqual([{ id: ANA, state: 'accepted', since: T0 + 5 }]);
    expect(f.request(ANA, BO, T0 + 6)).toEqual({ kind: 'already-friends' });
  });

  it('asking a pilot who already asked you makes you friends at once; asking twice is one request', async () => {
    const f = await open();
    f.request(ANA, BO, T0);
    expect(f.request(ANA, BO, T0 + 1)).toEqual({ kind: 'already-sent' });
    expect(f.request(BO, ANA, T0 + 2)).toEqual({ kind: 'accepted' });
    expect(f.list(ANA, T0 + 2)).toEqual([{ id: BO, state: 'accepted', since: T0 + 2 }]);
    expect(f.request(ANA, ANA, T0)).toEqual({ kind: 'self' });
  });

  it('a declined request vanishes from both lists, and the asker cannot ask again for 7 days', async () => {
    const f = await open();
    f.request(CY, ANA, T0);
    expect(f.answer(ANA, CY, false, T0 + DAY)).toBe('declined');
    expect(f.list(ANA, T0 + DAY)).toEqual([]);
    expect(f.list(CY, T0 + DAY)).toEqual([]);
    expect(f.request(CY, ANA, T0 + 2 * DAY)).toEqual({ kind: 'cooldown', until: T0 + 8 * DAY });
    expect(f.request(CY, ANA, T0 + 8 * DAY - 1)).toEqual({ kind: 'cooldown', until: T0 + 8 * DAY });
    // The pilot who declined may still ask; 7 days on, so may the asker.
    expect(f.request(CY, ANA, T0 + 8 * DAY)).toEqual({ kind: 'sent' });
    expect(f.list(ANA, T0 + 8 * DAY)).toEqual([{ id: CY, state: 'pending-in', since: T0 + 8 * DAY }]);
  });

  it('the pilot who declined can change their mind and ask the other one themselves', async () => {
    const f = await open();
    f.request(CY, ANA, T0);
    f.answer(ANA, CY, false, T0);
    expect(f.request(ANA, CY, T0 + DAY)).toEqual({ kind: 'sent' });
    expect(f.list(CY, T0 + DAY)).toEqual([{ id: ANA, state: 'pending-in', since: T0 + DAY }]);
  });

  it('a request nobody answers expires after 30 days; asking again then is a fresh request', async () => {
    const f = await open();
    f.request(ANA, BO, T0);
    expect(f.list(BO, T0 + 30 * DAY - 1)).toHaveLength(1);
    expect(f.list(BO, T0 + 30 * DAY)).toEqual([]);
    expect(f.list(ANA, T0 + 30 * DAY)).toEqual([]);
    expect(f.answer(BO, ANA, true, T0 + 31 * DAY)).toBe('none');
    expect(f.request(ANA, BO, T0 + 31 * DAY)).toEqual({ kind: 'sent' });
    expect(f.list(BO, T0 + 31 * DAY)).toEqual([{ id: ANA, state: 'pending-in', since: T0 + 31 * DAY }]);
  });

  it('the sweep deletes requests past 30 days and declines past 7; friends stay', async () => {
    const f = await open();
    f.request(ANA, BO, T0); // expires
    f.request(CY, ANA, T0);
    f.answer(ANA, CY, false, T0 + 25 * DAY); // cooldown still running at day 31
    f.request(BO, CY, T0);
    f.answer(CY, BO, true, T0 + DAY);
    expect(f.sweep(T0 + 31 * DAY)).toEqual({ requests: 1, declines: 0 });
    expect(f.request(CY, ANA, T0 + 31 * DAY)).toEqual({ kind: 'cooldown', until: T0 + 32 * DAY });
    expect(f.sweep(T0 + 32 * DAY)).toEqual({ requests: 0, declines: 1 });
    expect(f.list(BO, T0 + 32 * DAY)).toEqual([{ id: CY, state: 'accepted', since: T0 + DAY }]);
  });

  it('remove: either friend ends the friendship; the asker can withdraw a request, and the asked pilot can drop it', async () => {
    const f = await open();
    f.request(ANA, BO, T0);
    f.answer(BO, ANA, true, T0);
    expect(f.remove(BO, ANA)).toBe(true);
    expect(f.list(ANA, T0)).toEqual([]);
    expect(f.remove(BO, ANA)).toBe(false);
    f.request(ANA, CY, T0);
    expect(f.remove(ANA, CY)).toBe(true);
    expect(f.list(CY, T0)).toEqual([]);
    // Removing is no decline: asking again works at once.
    expect(f.request(ANA, CY, T0 + 1)).toEqual({ kind: 'sent' });
    // A decline cannot be removed away by the asker to dodge the cooldown.
    f.answer(CY, ANA, false, T0 + 2);
    expect(f.remove(ANA, CY)).toBe(false);
    expect(f.request(ANA, CY, T0 + 3).kind).toBe('cooldown');
  });

  it('a block ends the friendship; the blocked pilot\'s requests are dropped silently (they see a request waiting, the blocker sees nothing)', async () => {
    const f = await open();
    f.request(ANA, BO, T0);
    f.answer(BO, ANA, true, T0);
    f.block(ANA, BO, T0 + 1);
    expect(f.list(ANA, T0 + 1)).toEqual([]);
    expect(f.list(BO, T0 + 1)).toEqual([]);
    expect(f.isBlocked(ANA, BO)).toBe(true);
    expect(f.isBlocked(BO, ANA)).toBe(false);
    expect(f.blocks(ANA)).toEqual([{ id: BO, since: T0 + 1 }]);
    expect(f.request(BO, ANA, T0 + 2)).toEqual({ kind: 'dropped' });
    expect(f.list(BO, T0 + 2)).toEqual([{ id: ANA, state: 'pending-out', since: T0 + 2 }]);
    expect(f.list(ANA, T0 + 2)).toEqual([]);
    expect(f.answer(ANA, BO, true, T0 + 3)).toBe('none');
    // The blocker must unblock before asking; an unblock does not bring a dropped request back.
    expect(f.request(ANA, BO, T0 + 3)).toEqual({ kind: 'you-blocked' });
    expect(f.unblock(ANA, BO)).toBe(true);
    expect(f.list(BO, T0 + 4)).toEqual([]);
    expect(f.list(ANA, T0 + 4)).toEqual([]);
    expect(f.request(BO, ANA, T0 + 5)).toEqual({ kind: 'sent' });
    expect(f.list(ANA, T0 + 5)).toEqual([{ id: BO, state: 'pending-in', since: T0 + 5 }]);
    expect(f.unblock(ANA, BO)).toBe(false);
  });

  it('who can send requests: everyone by default; "nobody" turns requests away (asking back someone who asked you still works)', async () => {
    const f = await open();
    expect(f.settings(ANA)).toEqual({ showOnline: 'friends', invites: 'friends', requests: 'everyone' });
    f.request(ANA, CY, T0);
    f.setSettings(ANA, { requests: 'nobody' }, T0);
    expect(f.settings(ANA)).toEqual({ showOnline: 'friends', invites: 'friends', requests: 'nobody' });
    expect(f.request(BO, ANA, T0 + 1)).toEqual({ kind: 'closed' });
    expect(f.list(ANA, T0 + 1)).toEqual([{ id: CY, state: 'pending-out', since: T0 }]);
    expect(f.request(CY, ANA, T0 + 2)).toEqual({ kind: 'accepted' });
    f.setSettings(ANA, { requests: 'everyone' }, T0 + 3);
    expect(f.request(BO, ANA, T0 + 4)).toEqual({ kind: 'sent' });
  });

  it('limits: at most 30 requests waiting from one pilot and 100 friends', async () => {
    const f = await open();
    const id = (n: number): string => `ffff${String(n).padStart(12, '0')}`;
    for (let n = 1; n <= MAX_PENDING_OUT; n++) expect(f.request(ANA, id(n), T0).kind).toBe('sent');
    expect(f.request(ANA, BO, T0)).toEqual({ kind: 'pending-full' });
    // Accepting a request someone sent you is not limited by your own requests.
    f.request(CY, ANA, T0);
    expect(f.answer(ANA, CY, true, T0)).toBe('accepted');
    for (let n = 1; n <= MAX_FRIENDS; n++) {
      f.request(id(1000 + n), BO, T0);
      expect(f.answer(BO, id(1000 + n), true, T0)).toBe('accepted');
    }
    f.request(ANA, BO, T0 + 30 * DAY); // ANA's old requests have expired
    expect(f.answer(BO, ANA, true, T0 + 30 * DAY)).toBe('friends-full');
    expect(f.request(BO, CY, T0 + 30 * DAY)).toEqual({ kind: 'friends-full' });
  });

  it('what a pilot downloads: their friendships and requests (the other side by name), the blocks they made and their settings; not who blocked them', async () => {
    const f = await open();
    f.request(ANA, BO, T0);
    f.answer(BO, ANA, true, T0 + 1);
    f.request(CY, ANA, T0 + 2);
    f.block(CY, BO, T0 + 3);
    f.setSettings(ANA, { requests: 'nobody' }, T0 + 4);
    const names: Record<string, string> = { [ANA]: 'Ana', [BO]: 'Bo', [CY]: 'Cy' };
    expect(f.exportFor(ANA, (id) => names[id]!)).toEqual({
      friendships: [
        { pilot: 'Bo', state: 'accepted', askedBy: 'you', created: T0, updated: T0 + 1 },
        { pilot: 'Cy', state: 'pending', askedBy: 'them', created: T0 + 2, updated: T0 + 2 },
      ],
      blocked: [],
      settings: { showOnline: 'friends', invites: 'friends', requests: 'nobody' },
    });
    expect(f.exportFor(BO, (id) => names[id]!).blocked).toEqual([]);
    expect(f.exportFor(CY, (id) => names[id]!).blocked).toEqual([{ pilot: 'Bo', since: T0 + 3 }]);
  });

  it('an account removed for good takes its friendships, its blocks (made and against it) and its settings with it', async () => {
    const f = await open();
    f.request(ANA, BO, T0);
    f.answer(BO, ANA, true, T0);
    f.request(CY, ANA, T0);
    f.block(ANA, CY, T0);
    f.block(BO, ANA, T0);
    f.request(BO, CY, T0);
    f.setSettings(ANA, { requests: 'nobody' }, T0);
    f.forgetForGood(ANA);
    expect(f.list(BO, T0)).toEqual([{ id: CY, state: 'pending-out', since: T0 }]);
    expect(f.isBlocked(BO, ANA)).toBe(false);
    expect(f.blocks(ANA)).toEqual([]);
    expect(f.settings(ANA)).toEqual({ showOnline: 'friends', invites: 'friends', requests: 'everyone' });
    expect(f.exportFor(ANA, () => '?')).toEqual({ friendships: [], blocked: [], settings: { showOnline: 'friends', invites: 'friends', requests: 'everyone' } });
  });
});
