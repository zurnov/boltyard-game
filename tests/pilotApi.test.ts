// Issue #35: the pilot profile page's endpoints of the account API (Accounts.handle):
// GET /api/pilot/:name and POST /api/pilot/settings, on a temp DATA_DIR with an injected clock, as
// tests/friendsApi.test.ts drives the friends API. Who sees what is pilotView's rule
// (tests/pilotPage.test.ts); this covers the lookup, blocks, the switches kept in the database,
// the server's own stats and matches, the rate limit and the data download. The HTTP wiring and the
// card in a browser are in scripts/accounts-check.mjs.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Accounts, PILOT_READS_PER_MIN, type ApiResponse } from '../server/accounts';
import type { FinishedMatch } from '../server/matchResult';
import { PUBLIC_HISTORY_DELAY_MS } from '../server/pilotPage';
import { STARTER_LOADOUT, cloneLoadout } from '../src/shared/loadout';

const dirs: string[] = [];
const stores: Accounts[] = [];
afterEach(() => {
  for (const s of stores.splice(0)) s.close();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

let clock = 1_800_000_000_000;
function tempDir(): string {
  const d = mkdtempSync(join(tmpdir(), 'boltyard-papi-'));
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
const codes = new Map<string, string>();
async function pilot(a: Accounts, name: string): Promise<string> {
  const r = await a.handle({ method: 'POST', path: '/api/account/create', ip: `198.51.100.${++ipN % 250}`, body: { name } });
  if (r.status !== 200) throw new Error(`create ${name}: ${JSON.stringify(r.body)}`);
  codes.set(name, String(r.body.pilotCode));
  return String(r.body.token);
}
const call = (a: Accounts, token: string | undefined, method: string, path: string, body?: unknown, ip = '203.0.113.7'): Promise<ApiResponse> => a.handle({ method, path, ip, ...(token ? { auth: `Bearer ${token}` } : {}), body });
const page = (a: Accounts, token: string | undefined, name: string, ip?: string): Promise<ApiResponse> => call(a, token, 'GET', `/api/pilot/${encodeURIComponent(name)}`, undefined, ip);
const view = (r: ApiResponse): Record<string, unknown> => r.body.pilot as Record<string, unknown>;

async function befriend(a: Accounts, x: string, y: string, yName: string, xName: string): Promise<void> {
  await call(a, x, 'POST', '/api/friends/request', { name: yName });
  const list = (await call(a, y, 'GET', '/api/friends')).body.friends as { id: string; name: string }[];
  await call(a, y, 'POST', '/api/friends/answer', { id: list.find((f) => f.name === xName)!.id, accept: true });
}

function finished(id: string, accountId: string, ended: number): FinishedMatch {
  return {
    id,
    room: 'QK12',
    mode: 'tdm',
    map: 'foundry2',
    started: ended - 300_000,
    ended,
    winner: 'red',
    reason: 'All enemies destroyed',
    pilots: [
      {
        seat: 1,
        accountId,
        name: 'Ana',
        team: 'red',
        loadout: cloneLoadout(STARTER_LOADOUT),
        left: false,
        result: { outcome: 'win', damage: 1500, kills: 2, died: false, objectiveActions: 0, shotsFired: 40, shotsHit: 20, durationSec: 240, rank: 1, seed: 7, mode: 'tdm', modulesDestroyed: 3, pickups: 0, deviceUses: 0, crate: true, match: id },
      },
    ],
  };
}

describe('pilot page API (issue #35)', () => {
  it('a signed-in pilot opens another pilot\'s page by name (any casing, spaces encoded): the server\'s stats, matches and showcase', async () => {
    const a = await open();
    const ana = await pilot(a, 'Ana Bolt');
    const bo = await pilot(a, 'Bolt');
    const anaId = a.authToken(ana)!.id;
    a.settleMatch(finished('m-api-0001', anaId, clock - 2 * PUBLIC_HISTORY_DELAY_MS));
    // Stats that just changed are not shown to a stranger (they would say Ana is playing now)…
    expect(view(await page(a, bo, 'Ana Bolt')).stats).toBeUndefined();
    // …an hour later they are.
    clock += PUBLIC_HISTORY_DELAY_MS;
    const r = await page(a, bo, 'ana bolt');
    expect(r.status).toBe(200);
    const v = view(r);
    expect(v).toMatchObject({ name: 'Ana Bolt', relation: 'other', full: true });
    expect(v.matches).toEqual([{ mode: 'tdm', map: 'foundry2', outcome: 'win', kills: 2, deaths: 0, damage: 1500 }]);
    expect((v.stats as Record<string, number>).battles).toBe(1);
    expect((v.showcase as { chassis: unknown }).chassis).toEqual(STARTER_LOADOUT.chassis);
    // Nothing private rides along.
    expect(JSON.stringify(r.body)).not.toMatch(/QK12|m-api|token|settings|credits/);
  });

  it('a name that is no pilot account (a guest, nobody, a deleted account) has no page', async () => {
    const a = await open();
    const bo = await pilot(a, 'Bolt');
    const cy = await pilot(a, 'Cyra');
    expect((await page(a, bo, 'Guest-zed')).status).toBe(404);
    expect((await call(a, cy, 'POST', '/api/account/delete', { confirm: 'Cyra' })).status).toBe(200);
    const gone = await page(a, bo, 'Cyra');
    expect(gone.status).toBe(404);
    expect(gone.body.error).toBe('no-pilot');
  });

  it('a block either way shows nothing, answered exactly as for a name that is no pilot account', async () => {
    const a = await open();
    const ana = await pilot(a, 'Ana');
    const bo = await pilot(a, 'Bolt');
    const cy = await pilot(a, 'Cyra');
    await call(a, ana, 'POST', '/api/friends/block', { name: 'Bolt' });
    const none = await page(a, bo, 'Nobody-here');
    const blocked = await page(a, bo, 'Ana');
    expect({ status: blocked.status, body: blocked.body }).toEqual({ status: none.status, body: { ...none.body, message: none.body.message!.toString().replace('Nobody-here', 'Ana') } });
    // And the blocker does not see the pilot they blocked either.
    expect((await page(a, ana, 'Bolt')).status).toBe(404);
    // Others still do.
    expect((await page(a, cy, 'Ana')).status).toBe(200);
  });

  it('not signed in: name and level only', async () => {
    const a = await open();
    await pilot(a, 'Ana');
    const r = await page(a, undefined, 'Ana');
    expect(r.status).toBe(200);
    expect(view(r)).toEqual({ name: 'Ana', level: 1, relation: 'other', full: false, hidden: 'sign-in' });
  });

  it('the pilot sets who sees their page and which robot shows; kept in the database across a restart', async () => {
    const dir = tempDir();
    let a = await open(dir);
    const ana = await pilot(a, 'Ana');
    const bo = await pilot(a, 'Bolt');
    const cy = await pilot(a, 'Cyra');
    await befriend(a, bo, ana, 'Ana', 'Bolt');
    expect(view(await page(a, ana, 'Ana')).settings).toEqual({ visibility: 'everyone', showcase: null });
    const set = await call(a, ana, 'POST', '/api/pilot/settings', { visibility: 'friends', showcase: 5 });
    expect(set.status).toBe(200);
    expect(set.body.settings).toEqual({ visibility: 'friends', showcase: 5 });
    a.close();
    stores.splice(stores.indexOf(a), 1);
    a = await open(dir);
    expect(view(await page(a, cy, 'Ana'))).toMatchObject({ full: false, hidden: 'private' });
    const friend = view(await page(a, bo, 'Ana'));
    expect(friend).toMatchObject({ relation: 'friend', full: true });
    // Slot 5 holds no robot: no showcase.
    expect(friend.showcase).toBeNull();
    await call(a, ana, 'POST', '/api/pilot/settings', { visibility: 'nobody' });
    expect(view(await page(a, bo, 'Ana'))).toEqual({ name: 'Ana', level: 1, relation: 'friend', full: false, hidden: 'private' });
    // The pilot's own page also carries how pilots who are not friends see it ("View my page").
    const own = await page(a, ana, 'Ana');
    expect(view(own).full).toBe(true);
    expect(own.body.asOthers).toEqual({ name: 'Ana', level: 1, relation: 'other', full: false, hidden: 'private' });
    expect((await page(a, bo, 'Ana')).body.asOthers).toBeUndefined();
  });

  it('settings: only the signed-in pilot, only known values', async () => {
    const a = await open();
    const ana = await pilot(a, 'Ana');
    expect((await call(a, undefined, 'POST', '/api/pilot/settings', { visibility: 'nobody' })).status).toBe(401);
    expect((await call(a, ana, 'POST', '/api/pilot/settings', { visibility: 'maybe' })).status).toBe(400);
    expect((await call(a, ana, 'POST', '/api/pilot/settings', { showcase: -1 })).status).toBe(400);
    expect((await call(a, ana, 'POST', '/api/pilot/settings', {})).status).toBe(400);
  });

  it(`reads are rate-limited: ${PILOT_READS_PER_MIN} a minute per pilot, or per address when not signed in`, async () => {
    const a = await open();
    const ana = await pilot(a, 'Ana');
    await pilot(a, 'Bolt');
    // A second device of the same pilot shares the limit.
    const ana2 = String((await a.handle({ method: 'POST', path: '/api/account/login', ip: '198.51.100.240', body: { name: 'Ana', pilotCode: codes.get('Ana') } })).body.token);
    for (let i = 0; i < PILOT_READS_PER_MIN; i++) expect((await page(a, i % 2 ? ana : ana2, i % 2 ? 'Bolt' : `x${i}`)).status).not.toBe(429);
    expect((await page(a, ana, 'Bolt')).status).toBe(429);
    expect((await page(a, ana2, 'Bolt')).status).toBe(429);
    for (let i = 0; i < PILOT_READS_PER_MIN; i++) await page(a, undefined, 'Bolt', '192.0.2.9');
    expect((await page(a, undefined, 'Bolt', '192.0.2.9')).status).toBe(429);
    expect((await page(a, undefined, 'Bolt', '192.0.2.10')).status).toBe(200);
    clock += 60_000;
    expect((await page(a, ana, 'Bolt')).status).toBe(200);
  });

  it('the data download has the page switches', async () => {
    const a = await open();
    const ana = await pilot(a, 'Ana');
    await call(a, ana, 'POST', '/api/pilot/settings', { visibility: 'nobody', showcase: 1 });
    const r = await call(a, ana, 'GET', '/api/account/export');
    expect(r.status).toBe(200);
    expect(r.body.pilotPage).toEqual({ visibility: 'nobody', showcase: 1 });
  });
});
