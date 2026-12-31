// The server's own log file (server/ServerLog.ts), on a temp folder: the current file is
// `server.log`; a new UTC day or a full file moves it aside under a dated name, and old or
// excess files are removed — so the log's retention is what LOG_DAYS / LOG_MB say.

import { mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ServerLog } from '../server/ServerLog';

const dirs: string[] = [];
const logs: ServerLog[] = [];
afterEach(() => {
  for (const l of logs.splice(0)) l.close();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
function tempDir(): string {
  const d = mkdtempSync(join(tmpdir(), 'boltyard-log-'));
  dirs.push(d);
  return d;
}
let clock = new Date('2026-11-14T10:00:00.000Z');
function open(dir: string, o: { keepDays?: number; maxBytes?: number } = {}): ServerLog {
  const l = ServerLog.open({ dir, now: () => clock, ...o });
  if (!l) throw new Error('the log did not open');
  logs.push(l);
  return l;
}
const files = (dir: string): string[] => readdirSync(dir).sort();

describe('server log file', () => {
  it('appends each line to server.log as it is written', () => {
    const dir = tempDir();
    clock = new Date('2026-11-14T10:00:00.000Z');
    const log = open(dir);
    log.write('first line');
    log.write('second line');
    expect(files(dir)).toEqual(['server.log']);
    expect(readFileSync(join(dir, 'server.log'), 'utf8')).toBe('first line\nsecond line\n');
  });

  it('moves the day aside when a new UTC day starts, also across a restart', () => {
    const dir = tempDir();
    clock = new Date('2026-11-14T23:59:00.000Z');
    let log = open(dir);
    log.write('late on the 14th');
    clock = new Date('2026-11-15T00:00:05.000Z');
    log.write('early on the 15th');
    expect(files(dir)).toEqual(['server-2026-11-14.log', 'server.log']);
    expect(readFileSync(join(dir, 'server-2026-11-14.log'), 'utf8')).toBe('late on the 14th\n');
    expect(readFileSync(join(dir, 'server.log'), 'utf8')).toBe('early on the 15th\n');
    // A server started on a later day finds yesterday's server.log and moves it aside first.
    utimesSync(join(dir, 'server.log'), new Date('2026-11-15T12:00:00Z'), new Date('2026-11-15T12:00:00Z'));
    clock = new Date('2026-11-16T08:00:00.000Z');
    log = open(dir);
    log.write('on the 16th');
    expect(files(dir)).toEqual(['server-2026-11-14.log', 'server-2026-11-15.log', 'server.log']);
    expect(readFileSync(join(dir, 'server.log'), 'utf8')).toBe('on the 16th\n');
  });

  it('keeps LOG_DAYS days: older dated files go when the log opens and when a day starts; other files stay', () => {
    const dir = tempDir();
    for (const f of ['server-2026-10-01.log', 'server-2026-10-31.log', 'server-2026-11-01.log', 'console.log', 'notes.txt']) writeFileSync(join(dir, f), 'x\n');
    clock = new Date('2026-11-14T10:00:00.000Z');
    const log = open(dir, { keepDays: 14 });
    // 31 October is 14 days before 14 November
    expect(files(dir)).toEqual(['console.log', 'notes.txt', 'server-2026-10-31.log', 'server-2026-11-01.log']);
    log.write('a');
    clock = new Date('2026-11-15T00:00:01.000Z');
    log.write('b');
    expect(files(dir)).toEqual(['console.log', 'notes.txt', 'server-2026-11-01.log', 'server-2026-11-14.log', 'server.log']);
  });

  it('stays under its size cap: a full server.log is moved aside and the oldest files go first', () => {
    const dir = tempDir();
    for (const f of ['server-2026-11-11.log', 'server-2026-11-12.log', 'server-2026-11-13.log']) writeFileSync(join(dir, f), 'x'.repeat(300));
    clock = new Date('2026-11-14T10:00:00.000Z');
    const log = open(dir, { maxBytes: 1000 });
    // 900 bytes on disk, 1000 allowed: nothing to remove yet
    expect(files(dir)).toEqual(['server-2026-11-11.log', 'server-2026-11-12.log', 'server-2026-11-13.log']);
    for (let k = 0; k < 40; k++) log.write(`line ${String(k).padStart(2, '0')} ${'y'.repeat(40)}`);
    const all = files(dir);
    const total = all.reduce((n, f) => n + readFileSync(join(dir, f)).length, 0);
    expect(total).toBeLessThanOrEqual(1000);
    // the newest lines are all still there
    expect(readFileSync(join(dir, 'server.log'), 'utf8')).toContain('line 39');
    // the oldest day went first
    expect(all).not.toContain('server-2026-11-11.log');
    // today's earlier part is kept under a numbered name
    expect(all.some((f) => /^server-2026-11-14\.\d+\.log$/.test(f))).toBe(true);
  });

  it('a folder that cannot be written gives no log (the server falls back to the console)', () => {
    const dir = tempDir();
    writeFileSync(join(dir, 'file'), 'not a folder');
    const said: string[] = [];
    expect(ServerLog.open({ dir: join(dir, 'file', 'logs'), fallback: (m) => said.push(m) })).toBeNull();
    expect(said.join()).toContain('[log] cannot write');
  });
});
