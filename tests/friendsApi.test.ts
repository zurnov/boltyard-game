// Issue #123 (parties phase 4, friends list): the friends endpoints of the account API
// (Accounts.handle, /api/friends…) on a temp DATA_DIR with an injected clock, as
// tests/accountSettings.test.ts drives the account settings. The store's own rules are in
// tests/friends.test.ts; the HTTP wiring and the Friends panel in scripts/accounts-check.mjs.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Accounts, DELETED_KEEP_DAYS, FRIEND_REQUESTS_PER_HOUR, runAdminCommand, type ApiResponse } from '../server/accounts';

const dirs: string[] = [];
const stores: Accounts[] = [];
afterEach(() => {
  for (const s of stores.splice(0)) s.close();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const DAY = 86_400_000;
let clock = 1_800_000_000_000;
function tempDir(): string {
  const d = mkdtempSync(join(tmpdir(), 'boltyard-fapi-'));
  dirs.push(d);
  return d;
}
async function open(dir = tempDir()): Promise<Accounts> {
  const a = await Accounts.open({ dir, log: () => undefined, now: () => clock, watch: false, maxAccounts: 500 });
  if (!a) throw new Error('store did not open');
  stores.push(a);
  return a;
}

let ipN = 0;
/** A new account (each from its own address: 3 new accounts per address an hour) → its token. */
async function pilot(a: Accounts, name: string): Promise<string> {
  const r = await a.handle({ method: 'POST', path: '/api/account/create', ip: `198.51.100.${++ipN % 250}`, body: { name } });
  if (r.status !== 200) throw new Error(`create ${name}: ${JSON.stringify(r.body)}`);
  return String(r.body.token);
}
const call = (a: Accounts, token: string | undefined, method: string, path: string, body?: unknown): Promise<ApiResponse> => a.handle({ method, path, ip: '203.0.113.7', ...(token ? { auth: `Bearer ${token}` } : {}), body });
const friends = (a: Accounts, token: string): Promise<ApiResponse> => call(a, token, 'GET', '/api/friends');
const ask = (a: Accounts, token: string, name: string): Promise<ApiResponse> => call(a, token, 'POST', '/api/friends/request', { name });
type Listed = { id: string; name: string; state: string; since: number };
const listOf = (r: ApiResponse): { name: string; state: string }[] => (r.body.friends as Listed[]).map(({ name, state }) => ({ name, state }));
const idOf = (r: ApiResponse, name: string): string => (r.body.friends as Listed[]).find((f) => f.name === name)!.id;

describe('friends API (issue #123)', () => {
  it('two pilots befriend each other by exact name (any casing); a third is declined and cannot ask again for 7 days', async () => {
    const a = await open();
    const ana = await pilot(a, 'Ana');
    const bo = await pilot(a, 'Bo Gear');
    const cy = await pilot(a, 'Cyra');
    const sent = await ask(a, ana, 'bo gear');
    expect(sent.status).toBe(200);
    expect(sent.body.result).toBe('sent');
    expect(listOf(sent)).toEqual([{ name: 'Bo Gear', state: 'pending-out' }]);
    const boView = await friends(a, bo);
    expect(listOf(boView)).toEqual([{ name: 'Ana', state: 'pending-in' }]);
    const yes = await call(a, bo, 'POST', '/api/friends/answer', { id: idOf(boView, 'Ana'), accept: true });
    expect(yes.status).toBe(200);
    expect(listOf(yes)).toEqual([{ name: 'Ana', state: 'accepted' }]);
    expect(listOf(await friends(a, ana))).toEqual([{ name: 'Bo Gear', state: 'accepted' }]);

    await ask(a, cy, 'Ana');
    const anaView = await friends(a, ana);
    const no = await call(a, ana, 'POST', '/api/friends/answer', { id: idOf(anaView, 'Cyra'), accept: false });
    expect(listOf(no)).toEqual([{ name: 'Bo Gear', state: 'accepted' }]);
    expect(listOf(await friends(a, cy))).toEqual([]);
    clock += 6 * DAY;
    const again = await ask(a, cy, 'Ana');
    expect(again.status).toBe(429);
    expect(again.body.error).toBe('friend-cooldown');
    expect(again.body.message).toMatch(/Ana/);
    // The decline itself stays hidden from the asker (design 3.2): the refusal only says when to ask again.
    expect(again.body.message).not.toMatch(/declin/i);
    expect(again.body.retryAfter).toBe(DAY / 1000);
    clock += DAY;
    expect((await ask(a, cy, 'Ana')).body.result).toBe('sent');
  });

  it('friends are for pilot accounts: guests (no sign-in) are refused, unknown names and yourself are refused', async () => {
    const a = await open();
    const ana = await pilot(a, 'Ana');
    expect((await call(a, undefined, 'GET', '/api/friends')).status).toBe(401);
    expect((await call(a, undefined, 'POST', '/api/friends/request', { name: 'Ana' })).status).toBe(401);
    const nobody = await ask(a, ana, 'Ghost');
    expect(nobody.status).toBe(404);
    expect(nobody.body.error).toBe('no-pilot');
    expect((await ask(a, ana, 'ANA')).body.error).toBe('self');
    expect((await call(a, ana, 'POST', '/api/friends/request', { name: 42 })).status).toBe(400);
  });

  it('a block from a lobby seat (by name) is kept on the server: the friendship ends and the blocked pilot\'s request reads as sent but never arrives', async () => {
    const a = await open();
    const ana = await pilot(a, 'Ana');
    const bo = await pilot(a, 'Bolt');
    await ask(a, ana, 'Bolt');
    const boView = await friends(a, bo);
    await call(a, bo, 'POST', '/api/friends/answer', { id: idOf(boView, 'Ana'), accept: true });
    const blocked = await call(a, ana, 'POST', '/api/friends/block', { name: 'bolt' });
    expect(blocked.status).toBe(200);
    expect(listOf(blocked)).toEqual([]);
    expect((blocked.body.blocked as Listed[]).map((b) => b.name)).toEqual(['Bolt']);
    expect(listOf(await friends(a, bo))).toEqual([]);
    const sent = await ask(a, bo, 'Ana');
    expect(sent.status).toBe(200);
    expect(sent.body.result).toBe('sent');
    expect(listOf(sent)).toEqual([{ name: 'Ana', state: 'pending-out' }]);
    expect(listOf(await friends(a, ana))).toEqual([]);
    // The blocker must unblock (here from the panel, by id) before asking.
    expect((await ask(a, ana, 'Bolt')).body.error).toBe('you-blocked');
    const bid = (blocked.body.blocked as Listed[])[0]!.id;
    const un = await call(a, ana, 'POST', '/api/friends/unblock', { id: bid });
    expect(un.body.blocked).toEqual([]);
    expect(listOf(un)).toEqual([]);
    expect((await ask(a, ana, 'Bolt')).body.result).toBe('sent');
  });

  it('who can send requests: "nobody" turns requests away with a plain message', async () => {
    const a = await open();
    const ana = await pilot(a, 'Ana');
    const bo = await pilot(a, 'Bolt');
    const set = await call(a, ana, 'POST', '/api/friends/settings', { requests: 'nobody' });
    // Issue #124: the view carries all three privacy switches (the others at their defaults).
    expect(set.body.settings).toEqual({ showOnline: 'friends', invites: 'friends', requests: 'nobody' });
    const r = await ask(a, bo, 'Ana');
    expect(r.status).toBe(403);
    expect(r.body.error).toBe('requests-closed');
    expect((await call(a, ana, 'POST', '/api/friends/settings', { requests: 'maybe' })).status).toBe(400);
  });

  it(`at most ${FRIEND_REQUESTS_PER_HOUR} friend requests an hour per pilot (unknown names count too)`, async () => {
    const a = await open();
    const ana = await pilot(a, 'Ana');
    await pilot(a, 'Bolt');
    for (let i = 0; i < FRIEND_REQUESTS_PER_HOUR; i++) expect((await ask(a, ana, `Nobody${i}`)).status).toBe(404);
    const r = await ask(a, ana, 'Bolt');
    expect(r.status).toBe(429);
    expect(r.body.error).toBe('rate-limit');
    clock += 3600_000;
    expect((await ask(a, ana, 'Bolt')).body.result).toBe('sent');
  });

  it('a block or unblock addressed by name counts against the same hourly limit (names cannot be probed past it)', async () => {
    const a = await open();
    const ana = await pilot(a, 'Ana');
    await pilot(a, 'Bolt');
    for (let i = 0; i < FRIEND_REQUESTS_PER_HOUR; i++) await call(a, ana, 'POST', i % 2 ? '/api/friends/unblock' : '/api/friends/block', { name: `Nobody${i}` });
    expect((await ask(a, ana, 'Bolt')).status).toBe(429);
    expect((await call(a, ana, 'POST', '/api/friends/unblock', { name: 'Bolt' })).status).toBe(429);
  });

  it('deleting the account takes the pilot off friends\' lists at once; accounts undelete brings them back; removal for good deletes the rows', async () => {
    const dir = tempDir();
    const a = await open(dir);
    const ana = await pilot(a, 'Ana');
    const bo = await pilot(a, 'Bolt');
    await ask(a, ana, 'Bolt');
    await call(a, bo, 'POST', '/api/friends/answer', { id: idOf(await friends(a, bo), 'Ana'), accept: true });
    // Download my data lists the friend.
    const exp = await call(a, ana, 'GET', '/api/account/export');
    expect((exp.body.friends as { friendships: { pilot: string; state: string }[] }).friendships).toEqual([expect.objectContaining({ pilot: 'Bolt', state: 'accepted', askedBy: 'you' })]);
    expect((await call(a, ana, 'POST', '/api/account/delete', { confirm: 'Ana' })).status).toBe(200);
    expect(listOf(await friends(a, bo))).toEqual([]);
    expect(await runAdminCommand(dir, ['undelete', 'Ana'], () => undefined, () => clock)).toBe(0);
    await a.poll();
    expect(listOf(await friends(a, bo))).toEqual([{ name: 'Ana', state: 'accepted' }]);
    // Deleted again (by the admin this time), then removed for good after the grace period: the friendship is gone for good.
    expect(await runAdminCommand(dir, ['delete', 'Ana'], () => undefined, () => clock)).toBe(0);
    await a.poll();
    expect(listOf(await friends(a, bo))).toEqual([]);
    clock += (DELETED_KEEP_DAYS + 1) * DAY;
    await a.poll();
    const boExport = await call(a, bo, 'GET', '/api/account/export');
    expect((boExport.body.friends as { friendships: unknown[] }).friendships).toEqual([]);
  });
});
