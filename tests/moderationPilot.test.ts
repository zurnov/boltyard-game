// Issue #33: what the moderation store (server/moderation.ts) keeps about one pilot, for their
// "download my data", and what goes when their account is removed for good. On a temp folder,
// through the store's public methods.

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { BANS_FILE, Moderation, type ReportRecord } from '../server/moderation';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const ACE = 'aaaaaaaaaaaaaaaa';
const BEE = 'bbbbbbbbbbbbbbbb';
const now = 1_800_000_000_000;

async function seeded(): Promise<{ dir: string; m: Moderation }> {
  const dir = mkdtempSync(join(tmpdir(), 'boltyard-modp-'));
  dirs.push(dir);
  writeFileSync(
    join(dir, BANS_FILE),
    JSON.stringify({ v: 1, bans: [
      { id: 'b1', account: ACE, name: 'Ace', until: now + 86_400_000, created: now - 1000 },
      { id: 'b2', account: BEE, name: 'Bee', until: null, created: now - 1000 },
    ] }),
  );
  const m = (await Moderation.open({ dir, log: () => undefined, watch: false, now: () => now }))!;
  const chat = [
    { at: now - 3000, from: 'Ace', team: 0, teamOnly: false, text: 'gg' },
    { at: now - 2000, from: 'Bee', team: 1, teamOnly: false, text: 'you cheat' },
    { at: now - 1000, from: 'Cy', team: 1, teamOnly: true, text: 'report him' },
  ] as unknown as ReportRecord['chat'];
  const base = { v: 1 as const, room: 'R1', mode: 'tdm', map: 'foundry', chat };
  m.report({ ...base, at: now - 500, reason: 'cheating', reporter: { name: 'Cy', account: null }, target: { name: 'Ace', account: ACE } });
  m.report({ ...base, at: now - 400, reason: 'chat', reporter: { name: 'Ace', account: ACE }, target: { name: 'Bee', account: BEE } });
  await m.flush();
  return { dir, m };
}

describe('moderation: one pilot\'s data (issue #33)', () => {
  it('lists their bans, the reports they made and the reports about them, without who reported them or others\' chat', async () => {
    const { m } = await seeded();
    const mine = await m.aboutPilot({ id: ACE, names: ['Ace'] });
    expect(mine.bans).toEqual([{ name: 'Ace', until: now + 86_400_000, created: now - 1000 }]);
    expect(mine.reportsMade).toEqual([{ at: now - 400, room: 'R1', mode: 'tdm', map: 'foundry', reason: 'chat', reported: 'Bee', yourChat: [{ at: now - 3000, text: 'gg' }] }]);
    expect(mine.reportsAbout).toEqual([{ at: now - 500, room: 'R1', mode: 'tdm', map: 'foundry', reason: 'cheating', yourChat: [{ at: now - 3000, text: 'gg' }] }]);
    expect(mine.withheld.join(' ')).toMatch(/who reported you/);
    const text = JSON.stringify(mine);
    for (const other of ['Cy', 'you cheat', 'report him', BEE]) expect(text).not.toContain(other);
  });

  it('a pilot removed for good loses their bans (nothing left to ban); other bans stay', async () => {
    const { dir, m } = await seeded();
    await m.forgetAccount(ACE);
    expect(m.activeBans().map((b) => b.id)).toEqual(['b2']);
    expect(readFileSync(join(dir, BANS_FILE), 'utf8')).not.toContain(ACE);
    expect((await m.aboutPilot({ id: ACE, names: ['Ace'] })).bans).toEqual([]);
  });
});
