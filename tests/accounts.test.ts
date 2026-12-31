// Stage 9 pilot accounts (server/accounts.ts): the store and its API without HTTP, on a temp
// folder. The HTTP wiring (body cap, origin, routes) is covered by scripts/accounts-check.mjs.

import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  Accounts,
  cleanAccountName,
  CODE_ALPHABET,
  DELETED_KEEP_DAYS,
  LOGIN_FAILS_PER_ACCOUNT_HOUR,
  LOGIN_FAILS_PER_MIN,
  MAX_TOKENS,
  newPilotCode,
  normalisePilotCode,
  runAdminCommand,
  TOKEN_IDLE_MS,
  WRITES_PER_MIN,
  type ApiResponse,
} from '../server/accounts';
import { defaultProfile, mergeSynced, syncedProfile } from '../src/client/profile/model';

const dirs: string[] = [];
const stores: Accounts[] = [];
afterEach(async () => {
  // Queued account writes must land before the temp folder goes (else rmSync races a rename).
  for (const s of stores.splice(0)) {
    await s.flush();
    s.close();
  }
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

let clock = 1_800_000_000_000;
function tempDir(): string {
  const d = mkdtempSync(join(tmpdir(), 'boltyard-acc-'));
  dirs.push(d);
  return d;
}
async function open(dir = tempDir(), extra: Partial<Parameters<typeof Accounts.open>[0]> = {}): Promise<Accounts> {
  const logs: string[] = [];
  const a = await Accounts.open({ dir, log: (s) => logs.push(s), now: () => clock, watch: false, ...extra });
  if (!a) throw new Error(`store did not open: ${logs.join(' | ')}`);
  stores.push(a);
  (a as unknown as { logs: string[] }).logs = logs;
  return a;
}
const logsOf = (a: Accounts): string[] => (a as unknown as { logs: string[] }).logs;
/** The deleted (still restorable) accounts `accounts list` shows. */
async function deletedListed(dir: string): Promise<string[]> {
  const out: string[] = [];
  await runAdminCommand(dir, ['list'], (s) => out.push(s));
  return out.flatMap((l) => /^\s+\(deleted\) (\S+)/.exec(l)?.[1] ?? []);
}

const ip = '203.0.113.7';
const post = (a: Accounts, path: string, body: unknown, from = ip): Promise<ApiResponse> => a.handle({ method: 'POST', path, ip: from, body });
const create = (a: Accounts, name: string, extra: Record<string, unknown> = {}, from = ip) => post(a, '/api/account/create', { name, ...extra }, from);
const login = (a: Accounts, name: string, pilotCode: string, from = ip) => post(a, '/api/account/login', { name, pilotCode }, from);
const bearer = (t: unknown): string => `Bearer ${String(t)}`;
const getProfile = (a: Accounts, token: unknown) => a.handle({ method: 'GET', path: '/api/profile', ip, auth: bearer(token) });
const putProfile = (a: Accounts, token: unknown, rev: unknown, profile: unknown) => a.handle({ method: 'PUT', path: '/api/profile', ip, auth: bearer(token), body: { rev, profile } });
const opsOf = (a: Accounts, token: unknown, ops: unknown, device = 'test-device') => a.handle({ method: 'POST', path: '/api/profile/ops', ip, auth: bearer(token), body: { device, ops } });

function progress(credits: number): Record<string, unknown> {
  const p = defaultProfile();
  p.credits = credits;
  p.inventory.rivet = 2;
  p.settings.quality = 'high';
  return p as unknown as Record<string, unknown>;
}

describe('pilot accounts (Stage 9)', () => {
  it('names and pilot codes', () => {
    expect(cleanAccountName('Ace')).toBe('Ace');
    expect(cleanAccountName('  Ace  Pilot ')).toBe('Ace Pilot');
    expect(cleanAccountName('Al')).toBeNull();
    expect(cleanAccountName('x'.repeat(17))).toBeNull();
    expect(cleanAccountName('Bad<name>')).toBeNull();
    expect(cleanAccountName(42)).toBeNull();
    const code = newPilotCode();
    expect(code).toMatch(/^[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}$/);
    for (const ch of code.replace(/-/g, '')) expect(CODE_ALPHABET).toContain(ch);
    expect(CODE_ALPHABET.length).toBe(32); // 12 symbols x 5 bits = 60 bits
    expect(new Set(Array.from({ length: 200 }, newPilotCode)).size).toBe(200);
    expect(normalisePilotCode(code.toLowerCase().replace(/-/g, ' '))).toBe(code.replace(/-/g, ''));
    expect(normalisePilotCode('0000-1111-OOOO')).toBeNull();
  });

  it('create: returns code + token, uploads the given progress without settings / pending battles', async () => {
    const a = await open();
    const r = await create(a, 'Ace', { profile: progress(4321) });
    expect(r.status).toBe(200);
    expect(r.body.name).toBe('Ace');
    expect(String(r.body.pilotCode)).toMatch(/^.{4}-.{4}-.{4}$/);
    expect(String(r.body.token).length).toBeGreaterThanOrEqual(40);
    expect(r.body.rev).toBe(1);
    const prof = r.body.profile as Record<string, unknown>;
    expect(prof.credits).toBe(4321);
    expect(prof.name).toBe('Ace');
    expect(prof.settings).toBeUndefined();
    expect(prof.pendingBattles).toBeUndefined();
    const g = await getProfile(a, r.body.token);
    expect(g.status).toBe(200);
    expect((g.body.profile as Record<string, unknown>).credits).toBe(4321);
    // Nothing secret on disk in clear: in no file of the folder (the database and its WAL, issue #32).
    await a.flush();
    const files = readdirSync(a.dir);
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) {
      const text = readFileSync(join(a.dir, f), 'latin1');
      expect(text, f).not.toContain(String(r.body.pilotCode).replace(/-/g, ''));
      expect(text, f).not.toContain(String(r.body.pilotCode));
      expect(text, f).not.toContain(String(r.body.token));
    }
    // ...and nothing in the log.
    expect(logsOf(a).join('\n')).not.toContain(String(r.body.token));
  });

  it('create without progress starts from the default profile', async () => {
    const a = await open();
    const r = await create(a, 'Fresh');
    expect(r.status).toBe(200);
    expect((r.body.profile as Record<string, unknown>).credits).toBe(defaultProfile().credits);
  });

  it('duplicate names (case-insensitive) and bad names are refused', async () => {
    const a = await open();
    expect((await create(a, 'Ace')).status).toBe(200);
    const dup = await create(a, 'aCE', {}, '198.51.100.2');
    expect(dup.status).toBe(409);
    expect(dup.body.error).toBe('name-taken');
    for (const bad of ['Al', '', 'x'.repeat(17), 'no<html>', null]) {
      const r = await create(a, bad as string, {}, '198.51.100.3');
      expect(r.status).toBe(400);
      expect(r.body.error).toBe('bad-name');
    }
  });

  it('join code gate: needed, wrong, right', async () => {
    const want = 'friends';
    const a = await open(undefined, { checkJoinCode: (_ip, code) => (code === want ? null : code ? { code: 'join-code', message: 'Wrong join code — ask whoever runs the server' } : { code: 'join-code', message: 'This server needs a join code' }) });
    const none = await create(a, 'Ace');
    expect(none.status).toBe(403);
    expect(none.body.message).toMatch(/needs a join code/);
    const wrong = await create(a, 'Ace', { joinCode: 'nope' });
    expect(wrong.body.message).toMatch(/Wrong join code/);
    expect((await create(a, 'Ace', { joinCode: want })).status).toBe(200);
  });

  it('limits: creations per address per hour, MAX_ACCOUNTS', async () => {
    const a = await open(undefined, { maxAccounts: 4 });
    for (const n of ['One', 'Two', 'Three']) expect((await create(a, n)).status).toBe(200);
    const fourth = await create(a, 'Four');
    expect(fourth.status).toBe(429);
    expect(fourth.body.error).toBe('create-limit');
    expect((await create(a, 'Four', {}, '198.51.100.9')).status).toBe(200);
    const full = await create(a, 'Five', {}, '198.51.100.10');
    expect(full.status).toBe(403);
    expect(full.body.error).toBe('accounts-full');
    clock += 3600_000;
    expect((await create(a, 'Six')).body.error).toBe('accounts-full');
  });

  it('login: right code works, unknown name and wrong code give the same answer, limits', async () => {
    const a = await open();
    const c = await create(a, 'Ace', { profile: progress(999) });
    const code = String(c.body.pilotCode);
    const ok = await login(a, 'ace', code.toLowerCase());
    expect(ok.status).toBe(200);
    expect(ok.body.name).toBe('Ace');
    expect((ok.body.profile as Record<string, unknown>).credits).toBe(999);
    expect(ok.body.token).not.toBe(c.body.token);
    const wrong = await login(a, 'Ace', 'ZZZZ-ZZZZ-ZZZZ', '198.51.100.20');
    const unknown = await login(a, 'Nobody', code, '198.51.100.21');
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(wrong.body).toEqual(unknown.body);

    // Per address: 5 wrong tries a minute, then even the right code waits.
    const from = '198.51.100.30';
    for (let i = 0; i < LOGIN_FAILS_PER_MIN; i++) expect((await login(a, `Guess${i}`, 'ZZZZ-ZZZZ-ZZZZ', from)).status).toBe(401);
    const blocked = await login(a, 'Ace', code, from);
    expect(blocked.status).toBe(429);
    expect(blocked.body.message).toMatch(/wait \d+ seconds/);
    clock += 61_000;
    expect((await login(a, 'Ace', code, from)).status).toBe(200);

    // Per account: 10 wrong an hour from many addresses, then a wait for that pilot.
    const b = await open();
    const cb = await create(b, 'Bee');
    for (let i = 0; i < LOGIN_FAILS_PER_ACCOUNT_HOUR; i++) await login(b, 'Bee', 'ZZZZ-ZZZZ-ZZZZ', `10.9.0.${i}`);
    const locked = await login(b, 'Bee', String(cb.body.pilotCode), '10.9.1.1');
    expect(locked.status).toBe(429);
    expect(locked.body.message).toMatch(/try again in \d+ minutes/);
    // An unknown name is limited the same way (no hint which names exist).
    for (let i = 0; i < LOGIN_FAILS_PER_ACCOUNT_HOUR; i++) await login(b, 'Ghost', 'ZZZZ-ZZZZ-ZZZZ', `10.8.0.${i}`);
    expect((await login(b, 'Ghost', 'ZZZZ-ZZZZ-ZZZZ', '10.8.1.1')).body).toEqual(locked.body);
    clock += 3600_000;
    expect((await login(b, 'Bee', String(cb.body.pilotCode), '10.9.1.1')).status).toBe(200);
  });

  it('token auth: missing, malformed, wrong and logged-out tokens are refused', async () => {
    const a = await open();
    const c = await create(a, 'Ace');
    expect((await a.handle({ method: 'GET', path: '/api/profile', ip })).status).toBe(401);
    expect((await a.handle({ method: 'GET', path: '/api/profile', ip, auth: 'Basic abc' })).status).toBe(401);
    expect((await getProfile(a, 'A'.repeat(43))).status).toBe(401);
    expect((await getProfile(a, c.body.token)).status).toBe(200);
    expect((await a.handle({ method: 'POST', path: '/api/account/logout', ip, auth: bearer(c.body.token) })).status).toBe(200);
    expect((await getProfile(a, c.body.token)).status).toBe(401);
    expect((await a.handle({ method: 'DELETE', path: '/api/profile', ip })).status).toBe(404);
  });

  it('no more whole-profile saves (issue #37): PUT is refused, a second device\'s ops apply on top', async () => {
    const a = await open();
    const c = await create(a, 'Ace', { profile: progress(1000) });
    const l = await login(a, 'Ace', String(c.body.pilotCode));
    expect((await putProfile(a, c.body.token, 1, progress(200))).status).toBe(410);
    const w = await opsOf(a, l.body.token, [{ seq: 1, op: { op: 'buyPart', partId: 'rivet' } }]);
    expect(w.status).toBe(200);
    expect(w.body.rev).toBe(2);
    expect((w.body.profile as Record<string, unknown>).credits).toBe(800);
    expect((await opsOf(a, c.body.token, 'x')).status).toBe(400);
  });

  it('profile validation at creation: size cap, shape, old version; op batches are rate limited', async () => {
    const a = await open();
    const big = progress(1);
    (big.flags as Record<string, boolean>) = Object.fromEntries(Array.from({ length: 9000 }, (_, i) => [`flag-number-${i}`, true]));
    expect((await create(a, 'Big', { profile: big }, '198.51.100.40')).status).toBe(413);
    expect((await create(a, 'Arr', { profile: [1, 2] }, '198.51.100.41')).status).toBe(400);
    expect((await create(a, 'Txt', { profile: 'text' }, '198.51.100.42')).status).toBe(400);
    // Issue #30: only a version newer than the server knows is `old-version`; 2 predates the migration chain.
    expect((await create(a, 'New', { profile: { ...progress(1), version: 5 } }, '198.51.100.43')).body.error).toBe('old-version');
    expect((await create(a, 'Old', { profile: { ...progress(1), version: 2 } }, '198.51.100.44')).body.error).toBe('bad-profile');
    // Hand-edited numbers are repaired by the shared normaliser.
    const odd = await create(a, 'Odd', { profile: { ...progress(1), credits: -50, xp: 'lots' } }, '198.51.100.45');
    expect(odd.status).toBe(200);
    const g = await getProfile(a, odd.body.token);
    expect((g.body.profile as Record<string, unknown>).credits).toBe(0);
    expect((g.body.profile as Record<string, unknown>).xp).toBe(0);
    let limited = false;
    for (let i = 0; i < WRITES_PER_MIN + 2; i++) {
      const w = await opsOf(a, odd.body.token, [{ seq: i + 1, op: { op: 'flag', key: 'x', value: i % 2 === 0 } }]);
      if (w.status === 429) limited = true;
    }
    expect(limited).toBe(true);
  });

  it('reload from disk: accounts, tokens and progress survive a restart', async () => {
    const dir = tempDir();
    const a = await open(dir);
    const c = await create(a, 'Ace', { profile: progress(700) });
    await opsOf(a, c.body.token, [{ seq: 1, op: { op: 'buyPart', partId: 'rivet' } }]);
    await a.flush();
    a.close();
    const b = await open(dir);
    expect(b.size).toBe(1);
    const g = await getProfile(b, c.body.token);
    expect(g.status).toBe(200);
    expect(g.body.rev).toBe(2);
    expect((g.body.profile as Record<string, unknown>).credits).toBe(500);
    expect((await login(b, 'ACE', String(c.body.pilotCode))).status).toBe(200);
    // No temp files left behind (atomic writes).
    expect(readdirSync(dir).filter((f) => f.endsWith('.tmp'))).toEqual([]);
  });

  it('a corrupt file is skipped with a log line; the rest loads', async () => {
    const dir = tempDir();
    const a = await open(dir);
    await create(a, 'Ace');
    await a.flush();
    writeFileSync(join(dir, '0123456789abcdef.json'), '{"v":1,"id":"0123');
    writeFileSync(join(dir, 'fedcba9876543210.json'), JSON.stringify({ hello: 'world' }));
    const b = await open(dir);
    expect(b.size).toBe(1);
    expect(logsOf(b).filter((l) => l.includes('skipped unreadable')).length).toBe(2);
  });

  it('tokens expire after 180 days unused and are capped at 8 per account', async () => {
    const a = await open();
    const c = await create(a, 'Ace');
    const code = String(c.body.pilotCode);
    const tokens = [c.body.token];
    for (let i = 0; i < MAX_TOKENS + 2; i++) {
      clock += 1000;
      tokens.push((await login(a, 'Ace', code)).body.token);
    }
    const alive = [];
    for (const t of tokens) alive.push((await getProfile(a, t)).status === 200);
    expect(alive.filter(Boolean).length).toBe(MAX_TOKENS);
    expect(alive.slice(0, 3)).toEqual([false, false, false]); // oldest dropped
    const last = tokens[tokens.length - 1];
    clock += TOKEN_IDLE_MS - 1000;
    expect((await getProfile(a, last)).status).toBe(200); // used: the clock restarts
    clock += TOKEN_IDLE_MS + 1;
    expect((await getProfile(a, last)).status).toBe(401);
  });

  it('admin: list, reset-code (old code and tokens stop working, the running store adopts it), delete', async () => {
    const dir = tempDir();
    const a = await open(dir);
    const c = await create(a, 'Ace', { profile: progress(555) });
    await create(a, 'Bee', {}, '198.51.100.50');
    await a.flush();
    const out: string[] = [];
    expect(await runAdminCommand(dir, ['list'], (s) => out.push(s))).toBe(0);
    expect(out.join('\n')).toMatch(/2 account\(s\)/);
    expect(out.join('\n')).toContain('Ace');
    expect(out.join('\n')).not.toContain(String(c.body.pilotCode));
    out.length = 0;
    // mtime resolution: make sure the admin write lands with a different mtime.
    await new Promise((r) => setTimeout(r, 20));
    expect(await runAdminCommand(dir, ['reset-code', 'ace'], (s) => out.push(s))).toBe(0);
    const newCode = /new pilot code for Ace: (\S+)/.exec(out.join('\n'))?.[1];
    expect(newCode).toMatch(/^.{4}-.{4}-.{4}$/);
    await a.poll();
    expect((await getProfile(a, c.body.token)).status).toBe(401);
    expect((await login(a, 'Ace', String(c.body.pilotCode))).status).toBe(401);
    const l = await login(a, 'Ace', newCode!);
    expect(l.status).toBe(200);
    expect((l.body.profile as Record<string, unknown>).credits).toBe(555);
    // A fresh store (server restart) sees the same.
    await a.flush();
    const b = await open(dir);
    expect((await login(b, 'Ace', newCode!, '10.1.1.1')).status).toBe(200);
    b.close();
    expect(await runAdminCommand(dir, ['delete', 'Bee'], () => {}, () => clock)).toBe(0);
    await a.poll();
    expect(a.list().map((x) => x.name)).toEqual(['Ace']);
    expect(await deletedListed(dir)).toEqual(['Bee']);
    expect(await runAdminCommand(dir, ['reset-code', 'Nobody'], () => {})).toBe(1);
    expect(await runAdminCommand(dir, ['bogus'], () => {})).toBe(2);
  });

  it(`a deleted account is kept for ${DELETED_KEEP_DAYS} days (restorable), then removed for good`, async () => {
    const dir = tempDir();
    const a = await open(dir);
    await create(a, 'Ace');
    await create(a, 'Bee', {}, '198.51.100.50');
    await a.flush();
    const deletedAt = clock;
    expect(await runAdminCommand(dir, ['delete', 'Bee'], () => {}, () => deletedAt)).toBe(0);
    const kept = (): Promise<string[]> => deletedListed(dir);
    expect(await kept()).toHaveLength(1);
    clock = deletedAt + (DELETED_KEEP_DAYS - 1) * 86_400_000;
    await a.poll();
    expect(await kept()).toHaveLength(1);
    expect(a.list().map((x) => x.name)).toEqual(['Ace']);
    clock = deletedAt + DELETED_KEEP_DAYS * 86_400_000 + 60_000;
    await a.poll();
    expect(await kept()).toHaveLength(0);
    expect(logsOf(a).join('\n')).toMatch(/deleted account removed for good \(Bee/);
    // the live account is untouched
    expect(a.list().map((x) => x.name)).toEqual(['Ace']);
    const listed: string[] = [];
    await runAdminCommand(dir, ['list'], (s) => listed.push(s));
    expect(listed[0]).toMatch(/^1 account\(s\)/);
    // An account that is already past the grace when a server starts (deleted while no server
    // ran) gets its full grace from then; it is not removed at once.
    expect(await runAdminCommand(dir, ['delete', 'Ace'], () => {}, () => deletedAt)).toBe(0);
    const b = await open(dir);
    expect(b.size).toBe(0);
    expect(await kept()).toHaveLength(1);
    const started = clock;
    clock = started + (DELETED_KEEP_DAYS - 1) * 86_400_000;
    await b.poll();
    expect(await kept()).toHaveLength(1);
    clock = started + DELETED_KEEP_DAYS * 86_400_000 + 60_000;
    await b.poll();
    expect(await kept()).toHaveLength(0);
  });

  it('undelete brings a deleted account back with its code, devices and progress (issue #32)', async () => {
    const dir = tempDir();
    const a = await open(dir);
    const c = await create(a, 'Ace', { profile: progress(777) });
    expect(await runAdminCommand(dir, ['delete', 'ace'], () => {}, () => clock)).toBe(0);
    await a.poll();
    expect((await getProfile(a, c.body.token)).status).toBe(401);
    const out: string[] = [];
    expect(await runAdminCommand(dir, ['undelete', 'ACE'], (s) => out.push(s), () => clock)).toBe(0);
    expect(out.join('\n')).toMatch(/Ace is back/);
    await a.poll();
    const g = await getProfile(a, c.body.token);
    expect(g.status).toBe(200);
    expect((g.body.profile as Record<string, unknown>).credits).toBe(777);
    expect(await deletedListed(dir)).toEqual([]);
    expect(await runAdminCommand(dir, ['undelete', 'Ace'], () => {}, () => clock)).toBe(1);
  });

  it('a new account that cannot be stored is refused, not handed a pilot code (issue #32)', async () => {
    const dir = tempDir();
    const a = await open(dir);
    expect((await create(a, 'Ace')).status).toBe(200);
    expect(await runAdminCommand(dir, ['delete', 'Ace'], () => {}, () => clock)).toBe(0);
    await a.poll();
    // Brought back by an admin command; this server has not looked yet, so the name looks free here.
    expect(await runAdminCommand(dir, ['undelete', 'Ace'], () => {}, () => clock)).toBe(0);
    const r = await create(a, 'ace', {}, '198.51.100.61');
    expect(r.status).toBe(503);
    expect(r.body.pilotCode).toBeUndefined();
    await a.poll();
    expect(a.list().map((x) => x.name)).toEqual(['Ace']);
  });

  it('an unwritable folder turns accounts off instead of failing', async () => {
    const dir = tempDir();
    const file = join(dir, 'not-a-folder');
    writeFileSync(file, 'x');
    const logs: string[] = [];
    const a = await Accounts.open({ dir: join(file, 'data'), log: (s) => logs.push(s), watch: false });
    expect(a).toBeNull();
    expect(logs.join('\n')).toMatch(/OFF/);
  });

  it('client merge keeps this device\'s settings and pending battles', () => {
    const local = defaultProfile();
    local.settings.sensitivity = 0.9;
    const remote = syncedProfile({ ...defaultProfile(), credits: 12345 });
    const merged = mergeSynced(local, remote, 'Ace')!;
    expect(merged.credits).toBe(12345);
    expect(merged.settings.sensitivity).toBe(0.9);
    expect(merged.name).toBe('Ace');
    expect(mergeSynced(local, { version: 1 })).toBeNull();
    expect(mergeSynced(local, null)).toBeNull();
  });

  it('a burst of parallel sign-ins from one address is cut off before the hashing queue grows', async () => {
    const a = await open();
    const made = await post(a, '/api/account/create', { name: 'Burst' });
    expect(made.status).toBe(200);
    const tries = await Promise.all(Array.from({ length: 12 }, () => post(a, '/api/account/login', { name: 'Burst', pilotCode: 'AAAA-AAAA-AAAA' })));
    expect(tries.filter((r) => r.status === 401).length).toBe(2);
    expect(tries.filter((r) => r.status === 429 && /Busy/.test(String(r.body.message))).length).toBe(10);
    // The slots are free again afterwards: the right code signs in.
    const ok = await post(a, '/api/account/login', { name: 'Burst', pilotCode: made.body.pilotCode });
    expect(ok.status).toBe(200);
  });
});
