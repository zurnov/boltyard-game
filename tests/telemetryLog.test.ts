// The telemetry log on disk (server/TelemetryLog.ts), on a temp folder: one JSON line per
// record, a file per day, old days removed.

import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { TelemetryLog } from '../server/TelemetryLog';

const dirs: string[] = [];
const logs: TelemetryLog[] = [];
afterEach(async () => {
  for (const l of logs.splice(0)) await l.close();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
function tempDir(): string {
  const d = mkdtempSync(join(tmpdir(), 'boltyard-tel-'));
  dirs.push(d);
  return d;
}
let clock = new Date('2026-11-12T19:30:00.000Z');
function open(dir: string, o: { keepDays?: number; maxBytes?: number } = {}): TelemetryLog {
  const l = TelemetryLog.open({ dir, now: () => clock, log: () => undefined, ...o });
  if (!l) throw new Error('the log did not open');
  logs.push(l);
  return l;
}
const lines = (file: string): unknown[] => readFileSync(file, 'utf8').trimEnd().split('\n').map((s) => JSON.parse(s) as unknown);

describe('telemetry log on disk', () => {
  it('appends one JSON line per record, stamped with the time, to the file of that day', async () => {
    const dir = tempDir();
    const log = open(dir);
    clock = new Date('2026-11-12T19:30:00.000Z');
    log.write({ kind: 'win', pilot: 'Alpha', frames: 600 });
    clock = new Date('2026-11-12T19:30:10.000Z');
    log.write({ kind: 'win', pilot: 'Bravo', frames: 580 });
    await log.flush();
    expect(readdirSync(dir)).toEqual(['2026-11-12.jsonl']);
    expect(lines(join(dir, '2026-11-12.jsonl'))).toEqual([
      { t: '2026-11-12T19:30:00.000Z', kind: 'win', pilot: 'Alpha', frames: 600 },
      { t: '2026-11-12T19:30:10.000Z', kind: 'win', pilot: 'Bravo', frames: 580 },
    ]);
  });

  it('keeps 30 days: older files go when the log opens and when a new day starts; other files are left alone', async () => {
    const dir = tempDir();
    for (const f of ['2026-10-01.jsonl', '2026-10-12.jsonl', '2026-10-13.jsonl', '2026-11-11.jsonl', 'notes.txt']) writeFileSync(join(dir, f), '{}\n');
    clock = new Date('2026-11-12T19:30:00.000Z');
    const log = open(dir);
    await log.flush();
    // 13 October is 30 days before 12 November
    expect(readdirSync(dir).sort()).toEqual(['2026-10-13.jsonl', '2026-11-11.jsonl', 'notes.txt']);
    log.write({ kind: 'win' });
    clock = new Date('2026-11-13T00:00:05.000Z');
    log.write({ kind: 'win' });
    await log.flush();
    expect(readdirSync(dir).sort()).toEqual(['2026-11-11.jsonl', '2026-11-12.jsonl', '2026-11-13.jsonl', 'notes.txt']);
  });

  it('stays under its size cap: the oldest days go first, and once today alone fills it no more is taken', async () => {
    const dir = tempDir();
    for (const f of ['2026-11-09.jsonl', '2026-11-10.jsonl', '2026-11-11.jsonl']) writeFileSync(join(dir, f), 'x'.repeat(400));
    clock = new Date('2026-11-12T19:30:00.000Z');
    const log = open(dir, { maxBytes: 1000 });
    // 1200 bytes on disk, 1000 allowed
    expect(readdirSync(dir).sort()).toEqual(['2026-11-10.jsonl', '2026-11-11.jsonl']);
    // 50 records of about 90 bytes: 4.5 times the cap
    for (let k = 0; k < 50; k++) log.write({ kind: 'win', pad: 'y'.repeat(40) });
    await log.flush();
    expect(readdirSync(dir)).toEqual(['2026-11-12.jsonl']);
    const size = statSync(join(dir, '2026-11-12.jsonl')).size;
    expect(size).toBeLessThanOrEqual(1000);
    expect(size).toBeGreaterThan(800);
  });

  it('a folder that cannot be written turns the log off instead of failing the server', () => {
    const dir = tempDir();
    writeFileSync(join(dir, 'file'), 'not a folder');
    const said: string[] = [];
    expect(TelemetryLog.open({ dir: join(dir, 'file', 'telemetry'), log: (m) => said.push(m) })).toBeNull();
    expect(said.join()).toContain('[telemetry] OFF');
  });
});

describe('a pilot\'s telemetry (issue #33: download my data, delete)', () => {
  const ACE = 'aaaaaaaaaaaaaaaa';
  const BEE = 'bbbbbbbbbbbbbbbb';
  async function seeded(): Promise<{ dir: string; log: TelemetryLog }> {
    const dir = tempDir();
    const log = open(dir);
    clock = new Date('2026-11-11T10:00:00.000Z');
    log.write({ kind: 'client', room: 'R1', tick: 0, pilot: 'Ace', account: ACE, gpu: 'Iris' });
    log.write({ kind: 'match', event: 'start', room: 'R1', mode: 'tdm', map: 'foundry', seed: 7, humans: ['Ace', 'Bee', 'Guest-Cy'], accounts: [ACE, BEE, null], bots: 3 });
    clock = new Date('2026-11-12T10:00:00.000Z');
    log.write({ kind: 'room', room: 'R1', tick: 600, pilots: [{ pilot: 'Ace', account: ACE, missed: 1 }, { pilot: 'Bee', account: BEE, missed: 0 }] });
    log.write({ kind: 'stats', room: 'R1', tick: 600, pilot: 'Bee', account: BEE, frames: 600 });
    // issue #83: what each robot did, a signed-in pilot's by account id (never by name); robot 2 was Ace's, then Bee took it over
    log.write({ kind: 'match', event: 'end', room: 'R1', winner: 'red', robots: [{ seat: 1, human: true, accounts: [ACE], dmg: 40 }, { seat: 2, human: true, accounts: [BEE, ACE], dmg: 7 }, { seat: 3, human: true, dmg: 0 }, { seat: 4, human: false, dmg: 9 }] });
    await log.flush();
    clock = new Date('2026-11-12T10:00:05.000Z');
    log.write({ kind: 'err', room: 'R1', tick: 900, pilot: 'Ace', account: ACE, message: 'boom' }); // still queued
    return { dir, log };
  }

  it('lists what is kept about one account, with only that pilot\'s part of shared records', async () => {
    const { log } = await seeded();
    expect(await log.recordsFor(ACE)).toEqual([
      { t: '2026-11-11T10:00:00.000Z', kind: 'client', room: 'R1', tick: 0, pilot: 'Ace', account: ACE, gpu: 'Iris' },
      { t: '2026-11-11T10:00:00.000Z', kind: 'match', event: 'start', room: 'R1', mode: 'tdm', map: 'foundry', seed: 7, bots: 3, pilot: 'Ace', account: ACE, humans: 3 },
      { t: '2026-11-12T10:00:00.000Z', kind: 'room', room: 'R1', tick: 600, pilot: 'Ace', account: ACE, missed: 1 },
      { t: '2026-11-12T10:00:00.000Z', kind: 'match', event: 'end', room: 'R1', winner: 'red', robots: [{ seat: 1, human: true, accounts: [ACE], dmg: 40 }, { seat: 2, human: true, accounts: [ACE], dmg: 7 }] }, // Bee's account id stays out
      { t: '2026-11-12T10:00:05.000Z', kind: 'err', room: 'R1', tick: 900, pilot: 'Ace', account: ACE, message: 'boom' },
    ]);
  });

  it('forgets an account: its records lose the account id and the name becomes "Deleted pilot"; others are untouched', async () => {
    const { dir, log } = await seeded();
    await log.forget(ACE);
    expect(await log.recordsFor(ACE)).toEqual([]);
    expect(lines(join(dir, '2026-11-11.jsonl'))).toEqual([
      { t: '2026-11-11T10:00:00.000Z', kind: 'client', room: 'R1', tick: 0, pilot: 'Deleted pilot', gpu: 'Iris' },
      { t: '2026-11-11T10:00:00.000Z', kind: 'match', event: 'start', room: 'R1', mode: 'tdm', map: 'foundry', seed: 7, humans: ['Deleted pilot', 'Bee', 'Guest-Cy'], accounts: [null, BEE, null], bots: 3 },
    ]);
    expect(lines(join(dir, '2026-11-12.jsonl'))).toEqual([
      { t: '2026-11-12T10:00:00.000Z', kind: 'room', room: 'R1', tick: 600, pilots: [{ pilot: 'Deleted pilot', missed: 1 }, { pilot: 'Bee', account: BEE, missed: 0 }] },
      { t: '2026-11-12T10:00:00.000Z', kind: 'stats', room: 'R1', tick: 600, pilot: 'Bee', account: BEE, frames: 600 },
      { t: '2026-11-12T10:00:00.000Z', kind: 'match', event: 'end', room: 'R1', winner: 'red', robots: [{ seat: 1, human: true, dmg: 40 }, { seat: 2, human: true, accounts: [BEE], dmg: 7 }, { seat: 3, human: true, dmg: 0 }, { seat: 4, human: false, dmg: 9 }] },
      { t: '2026-11-12T10:00:05.000Z', kind: 'err', room: 'R1', tick: 900, pilot: 'Deleted pilot', message: 'boom' },
    ]);
    expect((await log.recordsFor(BEE)).length).toBe(4);
  });
});
