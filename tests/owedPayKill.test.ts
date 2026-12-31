// Issue #118: a server process killed mid-match (SIGKILL: no graceful stop, no settle) — the next
// start pays the signed-in pilot a draw from the last tally it kept, exactly once. The match runs in
// a child process (tests/fixtures/killedMatch.ts), as #32's durability test does; this process
// then starts a new account store and GameServer on the same DATA_DIR, as the next run would.

import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { Accounts } from '../server/accounts';
import { GameServer, OWED_TALLY_REASON } from '../server/GameServer';
import { initPhysics } from '../src/sim/physics';

beforeAll(async () => {
  await initPhysics();
});

const dirs: string[] = [];
const stores: Accounts[] = [];
afterEach(() => {
  for (const s of stores.splice(0)) s.close();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

/** Run the match in a child process until it has kept a tally with the pilot's counters, then kill it outright. */
async function killedMidMatch(dir: string): Promise<{ token: string; match: string }> {
  const child = spawn(process.execPath, ['--import', 'tsx', join('tests', 'fixtures', 'killedMatch.ts'), dir], { stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  let err = '';
  child.stderr.on('data', (d) => (err += String(d)));
  const ready = await new Promise<{ token: string; match: string }>((res, rej) => {
    const timer = setTimeout(() => rej(new Error(`the match did not get going: ${err}`)), 60_000);
    child.stdout.on('data', (d) => {
      out += String(d);
      const line = out.split('\n').find((l) => l.startsWith('{'));
      if (line) {
        clearTimeout(timer);
        res(JSON.parse(line) as { token: string; match: string });
      }
    });
    child.on('exit', () => rej(new Error(`the match process stopped by itself: ${err}`)));
  });
  child.removeAllListeners('exit');
  // Let it play on (and keep writing tallies) a moment, then kill it mid-match.
  await new Promise((r) => setTimeout(r, 300));
  const exited = new Promise((r) => child.on('exit', r));
  child.kill('SIGKILL');
  await exited;
  return ready;
}

describe('a hard kill mid-match (issue #118)', () => {
  it('the next start pays the pilot account a draw from the last kept tally, exactly once', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'boltyard-killed-'));
    dirs.push(dir);
    const { token, match } = await killedMidMatch(dir);
    const logs: string[] = [];
    const a = await Accounts.open({ dir, log: (l) => logs.push(l), watch: false });
    if (!a) throw new Error('account store did not open');
    stores.push(a);
    const profile = async (): Promise<{ credits: number; xp: number; stats: { battles: number }; meta: { crate: unknown } }> =>
      (await a.handle({ method: 'GET', path: '/api/profile', ip: '198.51.100.9', auth: `Bearer ${token}` })).body.profile as never;
    // Killed: nothing was paid.
    expect((await profile()).stats.battles).toBe(0);
    new GameServer({ lobbySeconds: 1, log: (l) => logs.push(l), accounts: a });
    // A draw (rank-1 robot, 1,000 damage, 2 kills, 1 objective): 178 credits, 410 XP; still flying: the crate.
    const p = await profile();
    expect([p.credits, p.xp, p.stats.battles]).toEqual([1500 + 178, 410, 1]);
    expect(p.meta.crate).toBeTruthy();
    const hist = (await a.handle({ method: 'GET', path: '/api/matches', ip: '198.51.100.9', auth: `Bearer ${token}` })).body.matches as { match: { id: string; winner: string; reason: string } }[];
    expect(hist).toMatchObject([{ match: { id: match, winner: 'draw', reason: OWED_TALLY_REASON } }]);
    // The start after that pays nothing more.
    new GameServer({ lobbySeconds: 1, log: (l) => logs.push(l), accounts: a });
    expect((await profile()).credits).toBe(1500 + 178);
  }, 90_000);
});
