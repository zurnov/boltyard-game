// Issue #37, browser side: a signed-in pilot's changes are ops, applied to the browser's copy at
// once (optimistic), queued, and replayed against the server, which owns the economy. The
// "server" here is a real account store (server/accounts.ts) on a temp folder behind a fake
// fetch that can go offline or lose an answer. Through the public surface only: Profile.apply
// and Account (init, create, login, syncNow). Account and Profile are imported through a runtime
// path (they touch DOM types), so the node tsconfig does not typecheck client code.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { Accounts } from '../server/accounts';
import { defaultProfile, type ProfileData, type Result } from '../src/client/profile/model';
import type { ProfileOp } from '../src/client/profile/ops';

/** The public surface used here (src/client/profile/Profile.ts, account.ts). */
interface Profile {
  data: ProfileData;
  apply(op: ProfileOp): Result<unknown>;
  commit(): void;
}
interface Account {
  state: string;
  queued: number;
  sessionToken: string;
  pilotCode: string;
  notice: (m: string) => void;
  init(): Promise<void>;
  create(name: string): Promise<{ ok: boolean }>;
  login(name: string, code: string): Promise<{ ok: boolean }>;
  syncNow(): Promise<void>;
}
type Ctor<T> = new (...a: unknown[]) => T;
const PROFILE_DIR = '../src/client/profile/';
const client = async (): Promise<{ Profile: Ctor<Profile>; Account: Ctor<Account> }> => ({
  Profile: ((await import(/* @vite-ignore */ `${PROFILE_DIR}Profile`)) as { Profile: Ctor<Profile> }).Profile,
  Account: ((await import(/* @vite-ignore */ `${PROFILE_DIR}account`)) as { Account: Ctor<Account> }).Account,
});

beforeAll(() => {
  // The bits of `window` Account uses. Timers never fire by themselves: tests call syncNow().
  (globalThis as unknown as { window: unknown }).window = { setTimeout: () => 1, clearTimeout: () => {}, addEventListener: () => {} };
});

const dirs: string[] = [];
const stores: Accounts[] = [];
afterEach(async () => {
  for (const s of stores.splice(0)) {
    await s.flush();
    s.close();
  }
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

class MemoryStorage {
  private m = new Map<string, string>();
  getItem(k: string): string | null {
    return this.m.get(k) ?? null;
  }
  setItem(k: string, v: string): void {
    this.m.set(k, v);
  }
  removeItem(k: string): void {
    this.m.delete(k);
  }
}

interface FakeServer {
  accounts: Accounts;
  offline: boolean;
  /** The next answer is lost after the server handled the request. */
  loseNext: boolean;
  /** Runs while the server handles the next request (the player clicking meanwhile). */
  during?: () => void;
  calls: string[];
}

async function fakeServer(): Promise<FakeServer> {
  const dir = mkdtempSync(join(tmpdir(), 'boltyard-sync-'));
  dirs.push(dir);
  const accounts = await Accounts.open({ dir, log: () => {}, watch: false });
  if (!accounts) throw new Error('store did not open');
  stores.push(accounts);
  return { accounts, offline: false, loseNext: false, calls: [] };
}

/** A browser: its own storage and profile, talking to the fake server. */
async function browser(srv: FakeServer, ip = '198.51.100.60', storage = new MemoryStorage()): Promise<{ profile: Profile; account: Account; notices: string[] }> {
  const { Profile, Account } = await client();
  const profile = new Profile({ data: defaultProfile() });
  const fetchFn = (async (path: string, init: RequestInit = {}) => {
    srv.calls.push(`${init.method ?? 'GET'} ${path}`);
    if (srv.offline) throw new TypeError('Failed to fetch');
    const headers = (init.headers ?? {}) as Record<string, string>;
    const during = srv.during;
    srv.during = undefined;
    during?.();
    const r = await srv.accounts.handle({ method: init.method ?? 'GET', path, ip, auth: headers.authorization, body: init.body ? JSON.parse(String(init.body)) : undefined });
    if (srv.loseNext) {
      srv.loseNext = false;
      throw new TypeError('Failed to fetch');
    }
    return { status: r.status, json: async () => r.body } as Response;
  }) as typeof fetch;
  const account = new Account(profile, { storage: () => storage as unknown as Storage, fetch: fetchFn, config: async () => ({ accounts: true, joinCode: false }) });
  const notices: string[] = [];
  account.notice = (m) => notices.push(m);
  await account.init();
  return { profile, account, notices };
}

async function serverProfile(srv: FakeServer, account: Account): Promise<Record<string, unknown>> {
  const r = await srv.accounts.handle({ method: 'GET', path: '/api/profile', ip: '198.51.100.99', auth: `Bearer ${account.sessionToken}` });
  return r.body.profile as Record<string, unknown>;
}

describe('ops queued and replayed against the server (issue #37)', () => {
  it('a purchase shows at once, is queued, and is confirmed by the server', async () => {
    const srv = await fakeServer();
    const A = await browser(srv);
    expect((await A.account.create('Ace')).ok).toBe(true);
    const r = A.profile.apply({ op: 'buyPart', partId: 'rivet' });
    expect(r).toEqual({ ok: true, value: 200 });
    expect(A.profile.data.credits).toBe(1300);
    expect(A.account.queued).toBe(1);
    expect(A.account.state).toBe('saving');
    await A.account.syncNow();
    expect(A.account.queued).toBe(0);
    expect(A.account.state).toBe('saved');
    const p = await serverProfile(srv, A.account);
    expect([p.credits, (p.inventory as Record<string, number>).rivet]).toEqual([1300, 1]);
  });

  it('offline, every garage action keeps working; the queue is sent when the server is back', async () => {
    const srv = await fakeServer();
    const A = await browser(srv);
    await A.account.create('Ace');
    srv.offline = true;
    expect(A.profile.apply({ op: 'buyPart', partId: 'rivet' }).ok).toBe(true);
    expect(A.profile.apply({ op: 'buyPart', partId: 'grip' }).ok).toBe(true);
    const made = A.profile.apply({ op: 'assemble', housing: 'grip', insets: ['rivet'] });
    expect(made.ok).toBe(true);
    expect(A.profile.apply({ op: 'battle', slot: 0, result: { outcome: 'win', damage: 800, kills: 1, died: false, objectiveActions: 0, shotsFired: 50, shotsHit: 20, durationSec: 200, rank: 1, seed: 3, crate: true } }).ok).toBe(true);
    expect(A.profile.apply({ op: 'openCrate' }).ok).toBe(true);
    expect(A.profile.apply({ op: 'select', slot: 1 }).ok).toBe(true);
    const local = JSON.parse(JSON.stringify(A.profile.data)) as Record<string, unknown>;
    await A.account.syncNow();
    expect(A.account.state).toBe('offline');
    expect(A.account.queued).toBe(6);
    srv.offline = false;
    await A.account.syncNow();
    expect(A.account.queued).toBe(0);
    const p = await serverProfile(srv, A.account);
    for (const k of ['credits', 'xp', 'components', 'inventory', 'modules', 'selectedSlot', 'stats']) expect(p[k], k).toEqual(local[k]);
    expect(A.profile.data.credits).toBe(local.credits);
  });

  it('two devices buying different parts offline both keep their purchases after sync', async () => {
    const srv = await fakeServer();
    const A = await browser(srv, '198.51.100.61');
    await A.account.create('Ace');
    const B = await browser(srv, '198.51.100.62');
    expect((await B.account.login('Ace', A.account.pilotCode)).ok).toBe(true);
    srv.offline = true;
    A.profile.apply({ op: 'buyPart', partId: 'rivet' });
    B.profile.apply({ op: 'buyPart', partId: 'cell' });
    srv.offline = false;
    await A.account.syncNow();
    await B.account.syncNow();
    expect(B.profile.data.inventory).toMatchObject({ rivet: 1, cell: 1 });
    expect(B.profile.data.credits).toBe(1500 - 200 - 150);
    const p = await serverProfile(srv, A.account);
    expect(p.inventory).toMatchObject({ rivet: 1, cell: 1 });
  });

  it('two tabs of one browser buying offline both keep their purchases (each page load numbers its own ops)', async () => {
    const srv = await fakeServer();
    const storage = new MemoryStorage();
    const T1 = await browser(srv, '198.51.100.65', storage);
    await T1.account.create('Ace');
    const T2 = await browser(srv, '198.51.100.65', storage);
    expect(T2.account.state).toBe('saved');
    srv.offline = true;
    T1.profile.apply({ op: 'buyPart', partId: 'rivet' });
    T2.profile.apply({ op: 'buyPart', partId: 'cell' });
    srv.offline = false;
    await T1.account.syncNow();
    await T2.account.syncNow();
    expect(T2.notices).toEqual([]);
    const p = await serverProfile(srv, T1.account);
    expect(p.inventory).toMatchObject({ rivet: 1, cell: 1 });
    expect(T2.profile.data.inventory).toMatchObject({ rivet: 1, cell: 1 });
  });

  it('every Store, Workbench, Build, Upgrade and Missions action goes through the queue and lands the same on the server', async () => {
    const srv = await fakeServer();
    const A = await browser(srv);
    // A guest with some progress (well inside the starter import): level 5, 6,000 credits, components.
    A.profile.data.credits = 6000;
    A.profile.data.xp = 2000;
    A.profile.data.components = { gears: 3, plates: 3, coils: 3, chips: 3, circuits: 3 };
    await A.account.create('Ace');
    srv.offline = true;
    const day = new Date().toISOString().slice(0, 10);
    const won = (mode: string, seed: number) => ({ op: 'battle', slot: 0, result: { outcome: 'win', mode, damage: 5000, kills: 5, died: false, objectiveActions: 3, shotsFired: 100, shotsHit: 60, durationSec: 280, rank: 1, seed, modulesDestroyed: 15, pickups: 3, deviceUses: 5, day } }) as ProfileOp;
    const steps: ProfileOp[] = [
      { op: 'day', day },
      { op: 'buyPart', partId: 'grip' },
      { op: 'buyPart', partId: 'rivet' },
      { op: 'buyPart', partId: 'cell' },
      { op: 'sellPart', partId: 'cell' },
      { op: 'assemble', housing: 'grip', insets: ['rivet'] },
      { op: 'upgradePart', partId: 'rivet' },
      { op: 'unmount', slot: 0, target: 'weapon0' },
      { op: 'buySlot' },
      { op: 'rename', slot: 0, name: 'Patchy' },
      { op: 'paint', slot: 0, key: 'all', color: '#3f8fd8' },
      { op: 'unmount', slot: 0, target: 'device0' },
      { op: 'mountPart', slot: 0, partId: 'mine', deviceIndex: 1 },
      { op: 'rerollMission', index: 2 },
      won('tdm', 1),
      won('batteries', 2),
      won('bombs', 3),
      { op: 'claimMission', index: 0, id: '' },
      { op: 'claimAchievement', id: 'module1' },
      { op: 'claimAllAchievements' },
      { op: 'openCrate' },
      { op: 'flag', key: 'howtoDismissed', value: true },
      { op: 'select', slot: 3 },
    ];
    for (const op of steps) {
      // the mission to claim is whichever the day put first; mount the module just assembled
      if (op.op === 'claimMission') op.id = A.profile.data.meta.missions[0]!.id;
      const r = A.profile.apply(op);
      expect(r.ok, `${op.op}: ${r.ok ? '' : r.error}`).toBe(true);
      if (op.op === 'unmount' && op.target === 'weapon0') {
        const m = A.profile.data.modules.find((x) => x.housing === 'grip')!;
        expect(A.profile.apply({ op: 'mountModule', slot: 0, module: { uid: m.uid, housing: m.housing, insets: [...m.insets] }, weaponIndex: 0 }).ok).toBe(true);
      }
    }
    const local = JSON.parse(JSON.stringify(A.profile.data)) as Record<string, unknown>;
    srv.offline = false;
    await A.account.syncNow();
    expect(A.notices).toEqual([]);
    expect(A.account.queued).toBe(0);
    const p = await serverProfile(srv, A.account);
    for (const k of ['credits', 'xp', 'components', 'inventory', 'modules', 'robots', 'upgrades', 'selectedSlot', 'stats', 'flags', 'meta', 'mastery']) expect(p[k], k).toEqual(local[k]);
    expect((p.upgrades as Record<string, number>).rivet).toBe(1);
    // Issue #81: the three battles count for part mastery on the server's copy too.
    expect((p.mastery as Record<string, { battles: number }>).scoot?.battles).toBe(3);
    expect((p.robots as unknown[]).length).toBe(4);
  });

  it('an offline purchase the server refuses (credits spent on another device) disappears, with a notice', async () => {
    const srv = await fakeServer();
    const A = await browser(srv, '198.51.100.63');
    await A.account.create('Ace');
    const B = await browser(srv, '198.51.100.64');
    await B.account.login('Ace', A.account.pilotCode);
    srv.offline = true;
    for (let i = 0; i < 3; i++) A.profile.apply({ op: 'buyPart', partId: 'scoot' }); // 3 × 400
    for (let i = 0; i < 2; i++) B.profile.apply({ op: 'buyPart', partId: 'scoot' }); // 2 × 400
    srv.offline = false;
    await A.account.syncNow();
    await B.account.syncNow();
    expect(B.profile.data.credits).toBe(300);
    expect(B.profile.data.inventory.scoot).toBe(3);
    expect(B.notices.join(' ')).toMatch(/2 changes were not saved to your account \(Costs 400 credits\)/);
  });

  it('an answer lost on the way is harmless: the ops are sent again and applied once', async () => {
    const srv = await fakeServer();
    const A = await browser(srv);
    await A.account.create('Ace');
    A.profile.apply({ op: 'buyPart', partId: 'rivet' });
    srv.loseNext = true;
    await A.account.syncNow();
    expect(A.account.queued).toBe(1);
    await A.account.syncNow();
    expect(A.account.queued).toBe(0);
    expect(((await serverProfile(srv, A.account)).inventory as Record<string, number>).rivet).toBe(1);
    expect(A.profile.data.inventory.rivet).toBe(1);
  });

  it("a change made while a save is on its way is kept on top of the server's answer", async () => {
    const srv = await fakeServer();
    const A = await browser(srv);
    await A.account.create('Ace');
    A.profile.apply({ op: 'buyPart', partId: 'rivet' });
    srv.during = () => {
      A.profile.apply({ op: 'buyPart', partId: 'cell' });
      srv.offline = true; // ...and the connection drops before it is sent
    };
    srv.offline = false;
    await A.account.syncNow();
    expect(A.account.queued).toBe(1);
    expect(A.profile.data.inventory).toMatchObject({ rivet: 1, cell: 1 });
    expect(A.profile.data.credits).toBe(1150);
    expect(((await serverProfile(srv, A.account)).inventory as Record<string, number>).cell).toBeUndefined();
  });

  it('a hand-edited local copy never reaches the server, and the next answer replaces it', async () => {
    const srv = await fakeServer();
    const A = await browser(srv);
    await A.account.create('Ace');
    A.profile.data.credits = 999_999;
    A.profile.data.upgrades.rivet = 10;
    A.profile.commit();
    A.profile.apply({ op: 'buyPart', partId: 'rivet' });
    await A.account.syncNow();
    const p = await serverProfile(srv, A.account);
    expect([p.credits, p.upgrades]).toEqual([1300, {}]);
    expect([A.profile.data.credits, A.profile.data.upgrades]).toEqual([1300, {}]);
  });

  it('guests are unchanged: progress stays in the browser and nothing is sent', async () => {
    const srv = await fakeServer();
    const G = await browser(srv);
    expect(G.account.state).toBe('guest');
    expect(G.profile.apply({ op: 'buyPart', partId: 'rivet' }).ok).toBe(true);
    expect(G.profile.data.credits).toBe(1300);
    expect(G.account.queued).toBe(0);
    await G.account.syncNow();
    expect(srv.calls).toEqual([]);
  });
});
