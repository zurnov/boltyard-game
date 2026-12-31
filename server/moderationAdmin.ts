// The admin command line (runs and exits, the server is not started; DATA_DIR selects the
// folder): `node dist-server/serve.mjs accounts …` (server/accounts.ts runAdminCommand) and,
// issue #38, the moderation commands:
//
//   moderation reports [days]        the kept reports, newest last, with their chat lines
//                                    (default: all kept, i.e. the last REPORT_KEEP_DAYS)
//   moderation bans                  the bans in force
//   moderation ban <name> [days]     ban a pilot: their account if one has that name (by id, so
//                                    a rename does not lift it), otherwise that name for guests;
//                                    no days = until lifted
//   moderation unban <name>          lift every ban on that pilot (account or name)
//   accounts suspend <name> <days>   ban an account for some days (it must exist)
//   accounts rename <name> <new>     forced rename (the name filter applies; quote names with spaces)
//
// Edits are atomic file writes (bans.json) and transactions on the account database (issue #32);
// a running server re-reads both within about 10 seconds, lets a newly banned pilot go and lets
// an unbanned one back in.

import { randomBytes } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { atomicWrite, findAccount, runAdminCommand } from './accounts';
import { banLength, BANS_FILE, utcMinute, MODERATION_SUBDIR, parseBans, REPORTS_FILE, REPORT_KEEP_DAYS, WORDS_FILE, type BanRecord, type BansFile, type ReportRecord } from './moderation';
import { TextFilter, type WordLists } from './textFilter';
import { pilotKey } from '../src/shared/net/protocol';

const DAY_MS = 86_400_000;
const USAGE = 'usage: serve.mjs moderation reports [days] | bans | ban <name> [days] | unban <name>   (DATA_DIR selects the folder)';

/** The name filter with the operator's word lists, for a forced rename. */
async function filterFor(modDir: string): Promise<TextFilter> {
  try {
    const raw = JSON.parse(await readFile(join(modDir, WORDS_FILE), 'utf8')) as WordLists;
    return new TextFilter(raw);
  } catch {
    return new TextFilter();
  }
}

async function readBans(modDir: string): Promise<BanRecord[]> {
  try {
    return parseBans(await readFile(join(modDir, BANS_FILE), 'utf8'));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw e;
  }
}

async function writeBans(modDir: string, bans: BanRecord[], now: number): Promise<void> {
  const file: BansFile = { v: 1, bans: bans.filter((b) => b.until === null || b.until > now) };
  await mkdir(modDir, { recursive: true });
  await atomicWrite(join(modDir, BANS_FILE), `${JSON.stringify(file, null, 2)}\n`);
}

/** Parse a day count: a positive number (fractions allowed), or null when absent. 'bad' when given but not a number. */
function days(v: string | undefined): number | null | 'bad' {
  if (v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) && n > 0 && n <= 36_500 ? n : 'bad';
}

async function ban(dataDir: string, name: string, d: number | null, accountOnly: boolean, out: (s: string) => void, now: number): Promise<number> {
  const modDir = join(dataDir, MODERATION_SUBDIR);
  const acct = await findAccount(dataDir, name);
  if (accountOnly && !acct) {
    out(`no account named "${name}"`);
    return 1;
  }
  const rec: BanRecord = { id: randomBytes(4).toString('hex'), account: acct?.id ?? null, name: acct?.name ?? name, until: d === null ? null : Math.round(now + d * DAY_MS), created: now };
  // One ban per pilot: a new one replaces the old (a longer or shorter one, as asked).
  const bans = (await readBans(modDir)).filter((b) => !(acct ? b.account === acct.id : b.account === null && pilotKey(b.name) === pilotKey(name)));
  bans.push(rec);
  await writeBans(modDir, bans, now);
  out(`banned ${rec.name} ${acct ? '(pilot account)' : '(guest name)'} ${banLength(rec)}${d === null ? ' (permanent until unban)' : ''}; a running server lets them go within about 10 seconds`);
  return 0;
}

async function unban(dataDir: string, name: string, out: (s: string) => void, now: number): Promise<number> {
  const modDir = join(dataDir, MODERATION_SUBDIR);
  const acct = await findAccount(dataDir, name);
  const all = await readBans(modDir);
  const left = all.filter((b) => !(pilotKey(b.name) === pilotKey(name) || (acct && b.account === acct.id)));
  if (left.length === all.length) {
    out(`no ban on "${name}"`);
    return 1;
  }
  await writeBans(modDir, left, now);
  out(`lifted ${all.length - left.length} ban(s) on ${acct?.name ?? name}; a running server lets them back in within about 10 seconds`);
  return 0;
}

async function reports(dataDir: string, d: number | null, out: (s: string) => void, now: number): Promise<number> {
  let text = '';
  try {
    text = await readFile(join(dataDir, MODERATION_SUBDIR, REPORTS_FILE), 'utf8');
  } catch {
    /* none yet */
  }
  const since = d === null ? 0 : now - d * DAY_MS;
  const list: ReportRecord[] = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      const r = JSON.parse(line) as ReportRecord;
      if (typeof r.at === 'number' && r.at >= since) list.push(r);
    } catch {
      /* a damaged line is skipped */
    }
  }
  out(`${list.length} report(s)${d === null ? ` (kept ${REPORT_KEEP_DAYS} days)` : ` in the last ${d} day(s)`}`);
  for (const r of list) {
    const who = (p: ReportRecord['reporter']): string => `${p.name}${p.account ? ' ✓' : ' (guest)'}`;
    out(`${utcMinute(r.at)}  room ${r.room} (${r.mode} on ${r.map})  ${who(r.reporter)} reported ${who(r.target)} for ${r.reason}`);
    for (const l of r.chat ?? []) out(`    ${utcMinute(l.at).slice(11)} ${l.party ? '[party] ' : l.teamOnly ? `[team ${l.team}] ` : ''}${l.from}: ${l.text}`);
  }
  return 0;
}

async function listBans(dataDir: string, out: (s: string) => void, now: number): Promise<number> {
  const bans = (await readBans(join(dataDir, MODERATION_SUBDIR))).filter((b) => b.until === null || b.until > now);
  out(`${bans.length} ban(s) in force`);
  for (const b of bans) out(`  ${b.name.padEnd(17)} ${b.account ? 'pilot account' : 'guest name   '}  ${banLength(b)}  (since ${utcMinute(b.created)})`);
  return 0;
}

/** `serve.mjs accounts …` and `serve.mjs moderation …`. Returns the process exit code. */
export async function runAdminCli(dataDir: string, argv: string[], out: (s: string) => void = console.log, clock: () => number = Date.now): Promise<number> {
  const [area, cmd, ...rest] = argv;
  const now = clock();
  try {
    if (area === 'accounts' && cmd === 'suspend') {
      const d = days(rest[rest.length - 1]);
      const name = rest.slice(0, -1).join(' ').trim();
      if (!name || d === null || d === 'bad') {
        out('usage: serve.mjs accounts suspend <name> <days>');
        return 2;
      }
      return await ban(dataDir, name, d, true, out, now);
    }
    if (area === 'accounts') {
      const filter = await filterFor(join(dataDir, MODERATION_SUBDIR));
      return await runAdminCommand(dataDir, [cmd ?? '', ...rest], out, clock, (n) => (filter.checkName(n) === 'ok' ? null : 'it spells something rude or is a reserved name'));
    }
    if (area !== 'moderation') {
      out(USAGE);
      return 2;
    }
    if (cmd === 'reports') {
      const d = days(rest[0]);
      if (d === 'bad') {
        out(USAGE);
        return 2;
      }
      return await reports(dataDir, d, out, now);
    }
    if (cmd === 'bans') return await listBans(dataDir, out, now);
    if (cmd === 'ban') {
      // The last word is the day count when it is a number: "ban Big Bertha 7".
      const last = rest[rest.length - 1];
      const d = last !== undefined && /^\d+(\.\d+)?$/.test(last) ? days(last) : null;
      const name = (d === null ? rest : rest.slice(0, -1)).join(' ').trim();
      if (!name || d === 'bad') {
        out(USAGE);
        return 2;
      }
      return await ban(dataDir, name, d, false, out, now);
    }
    if (cmd === 'unban') {
      const name = rest.join(' ').trim();
      if (!name) {
        out(USAGE);
        return 2;
      }
      return await unban(dataDir, name, out, now);
    }
    out(USAGE);
    return 2;
  } catch (e) {
    out(`failed: ${(e as Error).message}`);
    return 1;
  }
}
