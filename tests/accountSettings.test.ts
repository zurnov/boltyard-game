// Issue #33, self-service account settings: rename, new pilot code, sign out everywhere,
// download my data, delete — through the account API (Accounts.handle) on a temp DATA_DIR, as
// tests/accounts.test.ts does. The HTTP wiring and the browser panel are covered by
// scripts/accounts-check.mjs.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Accounts, DELETED_KEEP_DAYS, EXPORTS_PER_DAY, LOGIN_FAILS_PER_ACCOUNT_HOUR, REAUTH_FAILS_PER_HOUR, REAUTH_FRESH_MS, RENAME_EVERY_DAYS, runAdminCommand, SETTINGS_PER_HOUR, type ApiResponse } from '../server/accounts';

const dirs: string[] = [];
const stores: Accounts[] = [];
afterEach(() => {
  for (const s of stores.splice(0)) s.close();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

let clock = 1_800_000_000_000;
function tempDir(): string {
  const d = mkdtempSync(join(tmpdir(), 'boltyard-acs-'));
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

const ip = '203.0.113.7';
const bearer = (t: unknown): string => `Bearer ${String(t)}`;
const post = (a: Accounts, path: string, body: unknown, from = ip): Promise<ApiResponse> => a.handle({ method: 'POST', path, ip: from, body });
const authPost = (a: Accounts, token: unknown, path: string, body: unknown = {}, from = ip): Promise<ApiResponse> => a.handle({ method: 'POST', path, ip: from, auth: bearer(token), body });
const create = (a: Accounts, name: string, from = ip) => post(a, '/api/account/create', { name }, from);
const login = (a: Accounts, name: string, pilotCode: unknown, from = ip, extra: Record<string, unknown> = {}) => post(a, '/api/account/login', { name, pilotCode, ...extra }, from);
const getProfile = (a: Accounts, token: unknown) => a.handle({ method: 'GET', path: '/api/profile', ip, auth: bearer(token) });

describe('account settings (issue #33)', () => {
  it('sign out everywhere: every device of the pilot, this one too, is signed out at once', async () => {
    const a = await open();
    const c = await create(a, 'Ace');
    const other = await login(a, 'Ace', c.body.pilotCode);
    const r = await authPost(a, c.body.token, '/api/account/logout-all');
    expect(r.status).toBe(200);
    expect((await getProfile(a, c.body.token)).status).toBe(401);
    expect((await getProfile(a, other.body.token)).status).toBe(401);
    expect((await authPost(a, c.body.token, '/api/account/logout-all')).status).toBe(401);
    // The code still signs in.
    expect((await login(a, 'Ace', c.body.pilotCode)).status).toBe(200);
  });

  it('new pilot code: needs the current code (or a fresh sign-in); the old code and every other device stop working', async () => {
    const a = await open();
    const c = await create(a, 'Ace');
    const oldCode = String(c.body.pilotCode);
    const phone = await login(a, 'Ace', oldCode);
    clock += REAUTH_FRESH_MS + 1000;
    // A session that signed in a while ago must show the code.
    const bare = await authPost(a, c.body.token, '/api/account/regenerate-code');
    expect(bare.status).toBe(403);
    expect(bare.body.error).toBe('reauth');
    const wrong = await authPost(a, c.body.token, '/api/account/regenerate-code', { pilotCode: 'ZZZZ-ZZZZ-ZZZZ' });
    expect(wrong.status).toBe(401);
    expect(wrong.body.error).toBe('code-wrong');
    const r = await authPost(a, c.body.token, '/api/account/regenerate-code', { pilotCode: oldCode.toLowerCase() });
    expect(r.status).toBe(200);
    const newCode = String(r.body.pilotCode);
    expect(newCode).toMatch(/^[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}$/);
    expect(newCode).not.toBe(oldCode);
    // A fresh token for this device; every earlier one (this device's too) is gone within one request.
    expect(r.body.token).toEqual(expect.any(String));
    expect((await getProfile(a, r.body.token)).status).toBe(200);
    expect((await getProfile(a, c.body.token)).status).toBe(401);
    expect((await getProfile(a, phone.body.token)).status).toBe(401);
    expect((await login(a, 'Ace', oldCode, '198.51.100.9')).status).toBe(401);
    expect((await login(a, 'Ace', newCode, '198.51.100.9')).status).toBe(200);
    // Just signed in: no code needed for a while.
    const fresh = await login(a, 'Ace', newCode, '198.51.100.9');
    expect((await authPost(a, fresh.body.token, '/api/account/regenerate-code')).status).toBe(200);
    expect(logsOf(a).join('\n')).not.toContain(newCode);
  });

  it('a stranger spamming wrong codes for a pilot\'s name cannot lock the pilot out of a device they already use', async () => {
    const a = await open();
    const c = await create(a, 'Ace');
    const code = String(c.body.pilotCode);
    // The pilot's laptop signed in once (and has signed out since); it keeps its device proof.
    const laptop = await login(a, 'Ace', code, '198.51.100.40');
    expect(laptop.body.deviceProof).toEqual(expect.any(String));
    await authPost(a, laptop.body.token, '/api/account/logout');
    for (let i = 0; i < LOGIN_FAILS_PER_ACCOUNT_HOUR; i++) await login(a, 'Ace', 'ZZZZ-ZZZZ-ZZZZ', `10.9.0.${i}`);
    // A new device is held back for the name, and told how long.
    const locked = await login(a, 'Ace', code, '10.9.1.1');
    expect(locked.status).toBe(429);
    expect(locked.body.retryAfter).toBeGreaterThan(3000);
    expect(locked.body.retryAfter).toBeLessThanOrEqual(3600);
    expect(locked.body.message).toMatch(/try again in \d+ minutes/);
    // The pilot's own devices are not.
    expect((await login(a, 'Ace', code, '198.51.100.40', { deviceProof: laptop.body.deviceProof })).status).toBe(200);
    expect((await login(a, 'Ace', code, '198.51.100.41', { deviceProof: c.body.deviceProof })).status).toBe(200);
    // A forged or another pilot's proof does not help.
    const bee = await create(a, 'Bee', '198.51.100.60');
    expect((await login(a, 'Ace', code, '10.9.1.2', { deviceProof: bee.body.deviceProof })).status).toBe(429);
    expect((await login(a, 'Ace', code, '10.9.1.3', { deviceProof: 'x'.repeat(40) })).status).toBe(429);
    // A new pilot code voids every proof (the device that made it gets a new one).
    const r = await authPost(a, (await login(a, 'Ace', code, '198.51.100.42', { deviceProof: laptop.body.deviceProof })).body.token, '/api/account/regenerate-code', {}, '198.51.100.42');
    expect(r.status).toBe(200);
    expect((await login(a, 'Ace', r.body.pilotCode, '198.51.100.43', { deviceProof: laptop.body.deviceProof })).status).toBe(429);
    expect((await login(a, 'Ace', r.body.pilotCode, '198.51.100.43', { deviceProof: r.body.deviceProof })).status).toBe(200);
    // Proofs outlive a restart (their key is kept beside the database, not in it).
    a.close();
    const b = await open(a.dir);
    for (let i = 0; i < LOGIN_FAILS_PER_ACCOUNT_HOUR; i++) await login(b, 'Ace', 'ZZZZ-ZZZZ-ZZZZ', `10.7.0.${i}`);
    expect((await login(b, 'Ace', r.body.pilotCode, '198.51.100.44', { deviceProof: r.body.deviceProof })).status).toBe(200);
  });

  it('download my data: everything stored about the account, nothing secret; other stores add their part', async () => {
    const asked: string[] = [];
    const a = await open(tempDir(), {
      personalData: [{ key: 'telemetry', export: (p) => (asked.push(p.id), [{ kind: 'stats', pilot: p.names[0] }]) }],
    });
    const c = await create(a, 'Ace');
    const code = String(c.body.pilotCode);
    const other = await login(a, 'Ace', code);
    const r = await a.handle({ method: 'GET', path: '/api/account/export', ip, auth: bearer(other.body.token) });
    expect(r.status).toBe(200);
    const acct = r.body.account as Record<string, unknown>;
    expect(acct).toMatchObject({ name: 'Ace', renamed: 0, formerNames: [] });
    expect(acct.id).toMatch(/^[0-9a-f]{16}$/);
    expect((acct.profile as Record<string, unknown>).name).toBe('Ace');
    expect(acct.sessions).toEqual([expect.objectContaining({ created: expect.any(Number), lastUsed: expect.any(Number) }), expect.anything()]);
    expect(r.body.telemetry).toEqual([{ kind: 'stats', pilot: 'Ace' }]);
    expect(asked).toEqual([acct.id]);
    expect(r.body.exported).toEqual(expect.any(String));
    expect(r.body.withheld).toEqual(expect.arrayContaining([expect.stringMatching(/pilot code/)]));
    // Nothing secret: no code, no hash, no token.
    const text = JSON.stringify(r.body);
    for (const secret of [code, code.replace(/-/g, ''), String(c.body.token), String(other.body.token), 'codeHash', 'codeSalt', '"hash"']) expect(text).not.toContain(secret);
    // Rate limited per account.
    for (let i = 1; i < EXPORTS_PER_DAY; i++) expect((await a.handle({ method: 'GET', path: '/api/account/export', ip, auth: bearer(c.body.token) })).status).toBe(200);
    const limited = await a.handle({ method: 'GET', path: '/api/account/export', ip, auth: bearer(c.body.token) });
    expect(limited.status).toBe(429);
    expect(limited.body.retryAfter).toEqual(expect.any(Number));
    expect((await a.handle({ method: 'GET', path: '/api/account/export', ip })).status).toBe(401);
  });

  it(`delete: confirmed with the name and the code; every device signed out; other stores forget; gone for good after ${DELETED_KEEP_DAYS} days`, async () => {
    const dir = tempDir();
    const now: string[] = [];
    const forGood: string[] = [];
    const a = await open(dir, { personalData: [{ key: 'telemetry', forgetNow: (p) => void now.push(p.names.join('/')), forgetForGood: (p) => void forGood.push(p.id) }] });
    const c = await create(a, 'Ace');
    const code = String(c.body.pilotCode);
    const phone = await login(a, 'Ace', code);
    const del = (body: Record<string, unknown>) => authPost(a, c.body.token, '/api/account/delete', body);
    // The name typed (or, instead, the pilot code); a wrong name is refused even with the code.
    expect((await del({})).body.error).toBe('confirm');
    expect((await del({ confirm: 'Bee', pilotCode: code })).body.error).toBe('confirm');
    expect((await del({ pilotCode: 'ZZZZ-ZZZZ-ZZZZ' })).body.error).toBe('code-wrong');
    clock += REAUTH_FRESH_MS + 1000; // no recent sign-in needed: a lost code must not block erasure
    const r = await del({ confirm: ' ace ' });
    expect(r.status).toBe(200);
    expect(r.body.removedAfter).toEqual(expect.any(String));
    // Signed out everywhere, at once; the code no longer signs in.
    expect((await getProfile(a, c.body.token)).status).toBe(401);
    expect((await getProfile(a, phone.body.token)).status).toBe(401);
    expect((await login(a, 'Ace', code, '198.51.100.70')).status).toBe(401);
    expect(now).toEqual(['Ace']);
    expect(logsOf(a).join('\n')).toMatch(/Ace deleted their account/);
    // Kept (without its sessions) for the grace period: the admin can bring it back.
    const out: string[] = [];
    await runAdminCommand(dir, ['list'], (s) => out.push(s));
    expect(out.join('\n')).toMatch(/\(deleted\) Ace/);
    clock += (DELETED_KEEP_DAYS - 1) * 86_400_000;
    await a.poll();
    expect(forGood).toEqual([]);
    clock += 86_400_000 + 60_000;
    await a.poll();
    expect(forGood).toEqual([expect.stringMatching(/^[0-9a-f]{16}$/)]);
    out.length = 0;
    await runAdminCommand(dir, ['list'], (s) => out.push(s));
    expect(out.join('\n')).not.toMatch(/Ace/);
  });

  it('an account deleted by mistake comes back with the admin undelete, signed out but with its code', async () => {
    const dir = tempDir();
    const a = await open(dir);
    const c = await create(a, 'Ace');
    expect((await authPost(a, c.body.token, '/api/account/delete', { confirm: 'Ace' })).status).toBe(200);
    expect(await runAdminCommand(dir, ['undelete', 'Ace'], () => {}, () => clock)).toBe(0);
    await a.poll();
    expect((await getProfile(a, c.body.token)).status).toBe(401);
    expect((await login(a, 'Ace', c.body.pilotCode)).status).toBe(200);
  });

  it('delete with the pilot code instead of the name', async () => {
    const a = await open();
    const c = await create(a, 'Ace');
    expect((await authPost(a, c.body.token, '/api/account/delete', { pilotCode: c.body.pilotCode })).status).toBe(200);
    expect((await getProfile(a, c.body.token)).status).toBe(401);
  });

  it(`limits: ${SETTINGS_PER_HOUR} account changes an hour; ${REAUTH_FAILS_PER_HOUR} wrong codes an hour per account, from any address`, async () => {
    const a = await open();
    const c = await create(a, 'Ace');
    const code = String(c.body.pilotCode);
    clock += REAUTH_FRESH_MS + 1000;
    for (let i = 0; i < REAUTH_FAILS_PER_HOUR; i++) expect((await authPost(a, c.body.token, '/api/account/regenerate-code', { pilotCode: 'ZZZZ-ZZZZ-ZZZZ' }, `10.6.0.${i}`)).body.error).toBe('code-wrong');
    const held = await authPost(a, c.body.token, '/api/account/regenerate-code', { pilotCode: code }, '10.6.1.1');
    expect(held.status).toBe(429);
    expect(held.body.message).toMatch(/wrong pilot codes — try again in \d+ minutes/);
    // Sign-in is not affected (that limit counts strangers per name; this one only the pilot's own devices).
    expect((await login(a, 'Ace', code, '10.6.1.2')).status).toBe(200);
    clock += 3600_000;
    const b = await open();
    const d = await create(b, 'Bee');
    for (let i = 0; i < SETTINGS_PER_HOUR; i++) expect((await authPost(b, d.body.token, '/api/account/rename', { name: 'Al' })).status).toBe(400);
    const limited = await authPost(b, d.body.token, '/api/account/rename', { name: 'Bee Two' });
    expect(limited.status).toBe(429);
    expect(limited.body).toMatchObject({ error: 'rate-limit', retryAfter: expect.any(Number) });
    expect((await authPost(b, d.body.token, '/api/account/logout-all')).status).toBe(429);
  });

  it('a device signed in before proofs existed gets one with its next read of the progress', async () => {
    const a = await open();
    const c = await create(a, 'Ace');
    const g = await getProfile(a, c.body.token);
    expect(g.body.deviceProof).toEqual(expect.any(String));
    for (let i = 0; i < LOGIN_FAILS_PER_ACCOUNT_HOUR; i++) await login(a, 'Ace', 'ZZZZ-ZZZZ-ZZZZ', `10.5.0.${i}`);
    expect((await login(a, 'Ace', c.body.pilotCode, '10.5.1.1', { deviceProof: g.body.deviceProof })).status).toBe(200);
  });

  it('two renames sent together: only one lands', async () => {
    const a = await open();
    const c = await create(a, 'Ace');
    const [r1, r2] = await Promise.all([authPost(a, c.body.token, '/api/account/rename', { name: 'Ace One' }), authPost(a, c.body.token, '/api/account/rename', { name: 'Ace Two', pilotCode: c.body.pilotCode })]);
    expect([r1.status, r2.status].sort()).toEqual([200, 429]);
  });

  it('a snapshot restored after a delete does not bring the account back', async () => {
    const dir = tempDir();
    const a = await open(dir);
    const c = await create(a, 'Ace');
    await create(a, 'Bee', '198.51.100.80');
    const out: string[] = [];
    expect(await runAdminCommand(dir, ['backup'], (s) => out.push(s), () => clock)).toBe(0);
    const snapshot = /backups[\\/](\S+\.db)/.exec(out.join('\n'))![1]!;
    expect((await authPost(a, c.body.token, '/api/account/delete', { confirm: 'Ace' })).status).toBe(200);
    clock += (DELETED_KEEP_DAYS + 1) * 86_400_000;
    await a.poll(); // removed for good
    a.close();
    expect(await runAdminCommand(dir, ['restore', snapshot], () => {}, () => clock)).toBe(0);
    const b = await open(dir);
    expect(b.list().map((x) => x.name)).toEqual(['Bee']);
    expect((await login(b, 'Ace', c.body.pilotCode)).status).toBe(401);
    expect(logsOf(b).join('\n')).toMatch(/deleted again/);
    out.length = 0;
    await runAdminCommand(dir, ['list'], (s) => out.push(s));
    expect(out.join('\n')).not.toMatch(/Ace/);
  });

  it(`rename: name rules and filter, unique, once per ${RENAME_EVERY_DAYS} days; the old name stays held that long`, async () => {
    const dir = tempDir();
    const a = await open(dir, { moderation: { nameProblem: (n) => (/admin/i.test(n) ? 'That name is not allowed' : null), createProblem: () => null, signInProblem: () => null } });
    const c = await create(a, 'Ace');
    const code = String(c.body.pilotCode);
    await create(a, 'Bee', '198.51.100.50');
    const rename = (name: unknown, extra: Record<string, unknown> = {}, token = c.body.token) => authPost(a, token, '/api/account/rename', { name, ...extra });
    expect((await rename('Al')).body.error).toBe('bad-name');
    expect((await rename('Admin Ace')).body).toMatchObject({ error: 'bad-name', message: 'That name is not allowed' });
    expect((await rename('bee')).status).toBe(409);
    clock += REAUTH_FRESH_MS + 1000;
    expect((await rename('Ace Pilot')).body.error).toBe('reauth');
    expect((await rename('Ace Pilot', { pilotCode: 'ZZZZ-ZZZZ-ZZZZ' })).body.error).toBe('code-wrong');
    const r = await rename('Ace Pilot', { pilotCode: code });
    expect(r.status).toBe(200);
    expect(r.body.name).toBe('Ace Pilot');
    // Every device sees the new name with the progress (it is the profile's name too).
    const g = await getProfile(a, c.body.token);
    expect(g.body.name).toBe('Ace Pilot');
    expect((g.body.profile as Record<string, unknown>).name).toBe('Ace Pilot');
    expect((await login(a, 'ace pilot', code, '198.51.100.51')).status).toBe(200);
    expect((await login(a, 'Ace', code, '198.51.100.52')).status).toBe(401);
    // The old name is held: no new account and no guest takes it for a while.
    expect((await create(a, 'ACE', '198.51.100.53')).status).toBe(409);
    expect(a.isRegisteredName('ace')).toBe(true);
    // Once per period, with the wait said.
    const again = await rename('Ace Two', { pilotCode: code });
    expect(again.status).toBe(429);
    expect(again.body.error).toBe('rename-limit');
    expect(again.body.retryAfter).toBeGreaterThan((RENAME_EVERY_DAYS - 1) * 86_400);
    // All of it survives a restart.
    a.close();
    const b = await open(dir);
    expect(b.isRegisteredName('Ace')).toBe(true);
    expect((await authPost(b, c.body.token, '/api/account/rename', { name: 'Ace Two', pilotCode: code })).body.error).toBe('rename-limit');
    clock += RENAME_EVERY_DAYS * 86_400_000;
    await b.poll();
    expect(b.isRegisteredName('Ace')).toBe(false);
    expect((await create(b, 'Ace', '198.51.100.54')).status).toBe(200);
    expect((await authPost(b, c.body.token, '/api/account/rename', { name: 'Ace Two', pilotCode: code })).status).toBe(200);
  });
});
