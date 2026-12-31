// Issue #37: the server owns the economy. Tested through the account store's API
// (server/accounts.ts Accounts.handle) on a temp folder: whole-profile uploads are refused, the
// server applies operations itself with the shared rules, offline ops from two devices both
// survive, battles reported by the browser are clamped and capped per day, and a guest's
// progress is imported once at creation, capped.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Accounts, type ApiResponse } from '../server/accounts';
import { defaultProfile, type ProfileData } from '../src/client/profile/model';

const dirs: string[] = [];
const stores: Accounts[] = [];
afterEach(async () => {
  for (const s of stores.splice(0)) {
    await s.flush();
    s.close();
  }
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

// 2027-01-15 12:00 UTC
let clock = Date.UTC(2027, 0, 15, 12);
const ip = '203.0.113.20';

async function open(dir?: string): Promise<Accounts> {
  const d = dir ?? mkdtempSync(join(tmpdir(), 'boltyard-ops-'));
  if (!dir) dirs.push(d);
  const a = await Accounts.open({ dir: d, log: () => {}, now: () => clock, watch: false });
  if (!a) throw new Error('store did not open');
  stores.push(a);
  return a;
}
const post = (a: Accounts, path: string, body: unknown, auth?: string): Promise<ApiResponse> => a.handle({ method: 'POST', path, ip, body, auth });
async function account(a: Accounts, name = 'Ace', profile?: unknown): Promise<{ token: string; profile: Record<string, unknown> }> {
  const r = await post(a, '/api/account/create', { name, ...(profile ? { profile } : {}) });
  expect(r.status).toBe(200);
  return { token: String(r.body.token), profile: r.body.profile as Record<string, unknown> };
}
const auth = (token: string): string => `Bearer ${token}`;
const ops = (a: Accounts, token: string, device: string, list: { seq: number; op: unknown }[]) => post(a, '/api/profile/ops', { device, ops: list }, auth(token));
const serverProfile = async (a: Accounts, token: string): Promise<ProfileData> => (await a.handle({ method: 'GET', path: '/api/profile', ip, auth: auth(token) })).body.profile as unknown as ProfileData;
const seqd = (list: unknown[], from = 1) => list.map((op, i) => ({ seq: from + i, op }));
const battle = (over: Record<string, unknown> = {}) => ({ outcome: 'win', damage: 1200, kills: 2, died: false, objectiveActions: 0, shotsFired: 100, shotsHit: 40, durationSec: 240, rank: 1, seed: 7, ...over });

describe('server-owned economy (issue #37)', () => {
  it('a hand-edited upload of more credits, parts or upgrades changes nothing on the server', async () => {
    const a = await open();
    const { token } = await account(a);
    const before = await serverProfile(a, token);
    const edited = { ...before, credits: 999_999, xp: 500_000, inventory: { ...before.inventory, longshot: 9 }, upgrades: { rivet: 10 } };
    const put = await a.handle({ method: 'PUT', path: '/api/profile', ip, auth: auth(token), body: { rev: 1, profile: edited } });
    expect(put.status).toBe(410);
    expect(String(put.body.message)).toMatch(/reload/i);
    // Ops cannot set numbers either: unknown or malformed ops are refused one by one.
    const r = await ops(a, token, 'dev-a', seqd([{ op: 'setCredits', credits: 999_999 }, { op: 'buyPart', partId: 'nope' }, { op: 'upgradePart', partId: 'rivet', level: 10 }]));
    expect(r.status).toBe(200);
    expect((r.body.rejected as unknown[]).length).toBe(3);
    const after = await serverProfile(a, token);
    expect([after.credits, after.xp, after.inventory, after.upgrades]).toEqual([before.credits, before.xp, before.inventory, before.upgrades]);
  });

  it('applies Store, Workbench, Build, Upgrade and Missions operations with the shared rules', async () => {
    const a = await open();
    const { token } = await account(a);
    const r = await ops(
      a,
      token,
      'dev-a',
      seqd([
        { op: 'buyPart', partId: 'rivet' }, // 1500 - price
        { op: 'battle', slot: 0, result: battle({ crate: true }) },
        { op: 'openCrate' },
        { op: 'select', slot: 1 },
        { op: 'flag', key: 'howtoDismissed', value: true },
      ]),
    );
    expect(r.status).toBe(200);
    expect(r.body.rejected).toEqual([]);
    expect(r.body.seq).toBe(5);
    const p = r.body.profile as unknown as ProfileData;
    expect(p.inventory.rivet).toBe(1);
    expect(p.stats.battles).toBe(1);
    expect(p.meta.crate).toBeNull();
    expect(p.selectedSlot).toBe(1);
    expect(p.flags.howtoDismissed).toBe(true);
    // A battle pays by the economy: 1200 damage + 2 kills + win at rank 1 = score 460 → 218 credits, 460 XP.
    expect(p.xp).toBe(460);
    // Buying more than the wallet allows is refused by the same rule as in the browser.
    const broke = await ops(a, token, 'dev-a', seqd([{ op: 'buyPart', partId: 'longshot' }], 6));
    expect((broke.body.rejected as { error: string }[])[0]!.error).toMatch(/Unlocks at player level|Costs/);
  });

  it('two devices buying different parts offline both keep their purchases (no whole-profile overwrite)', async () => {
    const a = await open();
    const { token } = await account(a);
    const start = await serverProfile(a, token);
    const A = await ops(a, token, 'phone', seqd([{ op: 'buyPart', partId: 'rivet' }]));
    const B = await ops(a, token, 'laptop', seqd([{ op: 'buyPart', partId: 'cell' }]));
    expect(A.body.rejected).toEqual([]);
    expect(B.body.rejected).toEqual([]);
    const p = await serverProfile(a, token);
    expect(p.inventory.rivet).toBe((start.inventory.rivet ?? 0) + 1);
    expect(p.inventory.cell).toBe((start.inventory.cell ?? 0) + 1);
    expect(p.credits).toBeLessThan(start.credits);
    expect(B.body.profile).toEqual(p);
  });

  it('a resent batch (its answer was lost) is applied once', async () => {
    const a = await open();
    const { token } = await account(a);
    const batch = seqd([{ op: 'buyPart', partId: 'rivet' }, { op: 'buyPart', partId: 'rivet' }]);
    await ops(a, token, 'dev-a', batch);
    const again = await ops(a, token, 'dev-a', [...batch, { seq: 3, op: { op: 'buyPart', partId: 'rivet' } }]);
    expect(again.body.seq).toBe(3);
    expect((await serverProfile(a, token)).inventory.rivet).toBe(3);
  });

  it('a reported battle is clamped to what one battle can hold', async () => {
    const a = await open();
    const { token } = await account(a);
    const r = await ops(a, token, 'dev-a', seqd([{ op: 'battle', slot: 0, result: battle({ damage: 1e9, kills: 99, objectiveActions: 50, rank: 9 }) }]));
    const p = r.body.profile as unknown as ProfileData;
    // 25,000 damage, 5 kills, 10 objectives, a win at rank 7: (6250 + 150 + 1000 + 100) × 1.6 = 12,000 XP.
    expect(p.xp).toBe(12_000);
    expect(p.stats.kills).toBe(5);
  });

  it('offline battle rewards stop at the daily cap and start again the next UTC day', async () => {
    const a = await open();
    const { token } = await account(a);
    // A maximal report pays 9,450 credits (12,000 XP); the day allows 148,920 credits: 15 fit, the 16th does not.
    const big = (seed: number) => ({ op: 'battle', slot: 0, result: battle({ damage: 1e9, kills: 5, objectiveActions: 10, rank: 7, seed }) });
    const r = await ops(a, token, 'dev-a', seqd(Array.from({ length: 16 }, (_, i) => big(i))));
    const rejected = r.body.rejected as { seq: number; error: string }[];
    expect(rejected.map((x) => x.seq)).toEqual([16]);
    expect(rejected[0]!.error).toMatch(/limit for offline battle rewards/i);
    expect((r.body.profile as unknown as ProfileData).stats.battles).toBe(15);
    clock += 24 * 3600_000;
    const next = await ops(a, token, 'dev-a', seqd([big(99)], 17));
    expect(next.body.rejected).toEqual([]);
  });

  it('a missions day far from the server\'s date, or going back, is refused', async () => {
    const a = await open();
    const { token } = await account(a);
    const r = await ops(a, token, 'dev-a', seqd([{ op: 'day', day: '2027-01-16' }, { op: 'day', day: '2027-01-20' }, { op: 'day', day: '2027-01-14' }]));
    expect((r.body.rejected as { seq: number }[]).map((x) => x.seq)).toEqual([2, 3]);
    expect((r.body.profile as unknown as ProfileData).meta.day).toBe('2027-01-16');
  });

  it('device sequence numbers and the daily tally survive a restart', async () => {
    const a = await open();
    const dir = a.dir;
    const { token } = await account(a);
    await ops(a, token, 'dev-a', seqd([{ op: 'buyPart', partId: 'rivet' }]));
    await a.flush();
    a.close();
    const b = await open(dir);
    const again = await ops(b, token, 'dev-a', seqd([{ op: 'buyPart', partId: 'rivet' }]));
    expect(again.body.seq).toBe(1);
    expect((await serverProfile(b, token)).inventory.rivet).toBe(1);
  });
});

describe('starter import at account creation (issue #37)', () => {
  it('ordinary guest progress is imported as it is', async () => {
    const a = await open();
    const p = defaultProfile();
    p.credits = 6000;
    p.xp = 9000;
    p.inventory.rivet = 2;
    const r = await post(a, '/api/account/create', { name: 'Kit', profile: p });
    expect(r.body.imported).toBe('full');
    const got = r.body.profile as unknown as ProfileData;
    expect([got.credits, got.xp, got.inventory.rivet]).toEqual([6000, 9000, 2]);
  });

  it('more than about two hours of play is capped: level 14, worth 13,600, parts and upgrades within that level', async () => {
    const a = await open();
    const p = defaultProfile();
    p.credits = 250_000;
    p.xp = 78_300; // level 30
    p.components = { gears: 60, plates: 60, coils: 60, chips: 60, circuits: 60 };
    p.inventory.rivet = 1; // level 1 part: kept
    p.inventory.sunbeam = 2; // unlocks at level 18: not imported
    p.upgrades = { rivet: 10, scoot: 3 }; // level 14 allows upgrades up to 7
    p.meta.crate = { outcome: 'win', reward: { credits: 1_000_000, xp: 0, components: { gears: 50 } } };
    const r = await post(a, '/api/account/create', { name: 'Max', profile: p });
    expect(r.status).toBe(200);
    expect(r.body.imported).toBe('capped');
    const got = r.body.profile as unknown as ProfileData;
    expect(got.xp).toBe(18_840);
    expect(got.inventory.sunbeam).toBeUndefined();
    expect(got.inventory.rivet).toBe(1);
    expect(got.upgrades).toEqual({ rivet: 7, scoot: 3 });
    expect(Object.values(got.components).reduce((s, n) => s + n, 0)).toBeLessThanOrEqual(120);
    expect(got.meta.crate?.reward.credits).toBe(60);
    // Worth (credits + parts beyond the starter kit + upgrades paid) ends at the cap.
    expect(got.credits).toBeLessThan(13_600);
    expect(got.credits).toBeGreaterThan(0);
  });
});
