// The privacy notice and terms (server/legal.ts, issue #43): the pages /privacy and /terms as
// the production server answers them, the operator's values from the environment (escaped,
// with a clear placeholder when unset), the operator's own text in DATA_DIR/privacy.md, and a
// retention table that always shows the settings the server really runs with. The field lists
// are checked against what the server actually stores, so a new field fails here until the
// notice describes it.

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { Accounts } from '../server/accounts';
import { AccountDb } from '../server/accountStore';
import type { Conn } from '../server/Client';
import { GameServer } from '../server/GameServer';
import { ACCOUNT_FIELD_NOTES, BAN_FIELD_NOTES, BLOCK_FIELD_NOTES, CHAT_LINE_FIELD_NOTES, FEEDBACK_FIELD_NOTES, FEEDBACK_PERF_FIELD_NOTES, FRIENDSHIP_FIELD_NOTES, LegalPages, MATCH_FIELD_NOTES, MATCH_PAYMENT_FIELD_NOTES, MATCH_PLAYER_FIELD_NOTES, MATCH_ROBOT_FIELD_NOTES, OWED_PAYMENT_FIELD_NOTES, legalSettingsFromEnv, PILOT_PAGE_FIELD_NOTES, REPORT_FIELD_NOTES, REPORT_PILOT_FIELD_NOTES, SOCIAL_SETTINGS_FIELD_NOTES, TELEMETRY_FIELD_NOTES, TOKEN_FIELD_NOTES, type LegalSettings } from '../server/legal';
import { Moderation } from '../server/moderation';
import { runAdminCli } from '../server/moderationAdmin';
import { ReportDesk } from '../server/reports';
import { feedbackFieldNames, telemetryFieldNames } from '../server/telemetry';
import { CombatLedger, matchRobotStats } from '../server/combatStats';
import { STARTER_LOADOUT, cloneLoadout } from '../src/shared/loadout';
import { PROTOCOL_VERSION } from '../src/shared/net/protocol';
import { initPhysics } from '../src/sim/physics';

beforeAll(async () => {
  await initPhysics();
});

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
function tempDir(): string {
  const d = mkdtempSync(join(tmpdir(), 'boltyard-legal-'));
  dirs.push(d);
  return d;
}
const SETTINGS: LegalSettings = {
  operatorName: 'Bolt Operator',
  operatorContact: 'privacy@example.test',
  accounts: true,
  telemetryDays: 21,
  telemetryMB: 150,
  logDays: 9,
  logMB: 40,
  backupDays: null,
};
async function page(path: string, s: Partial<LegalSettings> = {}, dataDir = tempDir()): Promise<{ status: number; type: string; body: string; text: string }> {
  const r = await new LegalPages({ dataDir, settings: { ...SETTINGS, ...s } }).handle(path);
  if (!r) throw new Error(`${path} was not answered`);
  // The visible text, roughly: tags dropped, whitespace folded.
  const text = r.body.replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  return { status: r.status, type: r.contentType, body: r.body, text };
}

describe('privacy notice and terms (#43)', () => {
  it('/privacy and /terms are HTML pages; other paths are not answered', async () => {
    const p = await page('/privacy');
    expect(p.status).toBe(200);
    expect(p.type).toBe('text/html; charset=utf-8');
    expect(p.body).toMatch(/^<!doctype html>/);
    expect(p.text).toContain('Privacy notice');
    const t = await page('/terms');
    expect(t.status).toBe(200);
    expect(t.text).toContain('Terms of play');
    expect(await new LegalPages({ dataDir: tempDir(), settings: SETTINGS }).handle('/privacy/x')).toBeNull();
    expect(await new LegalPages({ dataDir: tempDir(), settings: SETTINGS }).handle('/')).toBeNull();
  });

  it('the pages work under the strict CSP: no scripts, no outside resources', async () => {
    for (const path of ['/privacy', '/terms']) {
      const { body } = await page(path);
      // the one <link> is an empty inline icon, so the browser asks for no /favicon.ico
      expect(body).not.toMatch(/<script|<link(?! rel="icon" href="data:,")|<img|<iframe|\son[a-z]+=/i);
      expect(body).not.toMatch(/(src|href)="(https?:)?\/\//i);
    }
  });

  it('names the operator and the contact from the environment; the contact is a mail link', async () => {
    const p = await page('/privacy');
    expect(p.text).toContain('Bolt Operator');
    expect(p.body).toContain('<a href="mailto:privacy@example.test">privacy@example.test</a>');
    const t = await page('/terms');
    expect(t.text).toContain('Bolt Operator');
  });

  it('says plainly when the operator has not configured a name or contact, and invents none', async () => {
    const p = await page('/privacy', { operatorName: undefined, operatorContact: undefined });
    expect(p.text).toContain('Operator name not configured');
    expect(p.text).toContain('Operator contact not configured');
    expect(p.body).not.toContain('mailto:');
  });

  it('escapes the operator values and links only safe contact addresses', async () => {
    const p = await page('/privacy', { operatorName: '<script>alert(1)</script> & Co', operatorContact: 'javascript:alert(1)' });
    expect(p.body).not.toContain('<script>alert(1)');
    expect(p.body).toContain('&lt;script&gt;alert(1)&lt;/script&gt; &amp; Co');
    expect(p.body).not.toMatch(/href="javascript:/i);
    const web = await page('/privacy', { operatorContact: 'https://example.test/contact?a=1&b="2"' });
    expect(web.body).toContain('<a href="https://example.test/contact?a=1&amp;b=&quot;2&quot;">');
  });

  it('the retention table shows the real settings: telemetry, logs, deleted accounts, tokens, backups', async () => {
    const p = await page('/privacy');
    expect(p.text).toMatch(/Telemetry[^.]*21 days/);
    expect(p.text).toContain('150 MB');
    expect(p.text).toMatch(/Server log[^.]*9 days/);
    expect(p.text).toMatch(/7 days/); // a deleted account's file, then removed for good
    expect(p.text).toMatch(/180 days/); // unused sign-in tokens expire
    expect(p.text).toContain('Backup period not configured');
    const other = await page('/privacy', { telemetryDays: 0, logDays: null, logMB: null, backupDays: 30 });
    expect(other.text).toMatch(/Telemetry[^.]*not collected/i);
    expect(other.text).toMatch(/Server log[^.]*retention not configured/i);
    expect(other.text).toMatch(/Backups[^.]*30 days/);
    expect(other.text).not.toContain('21 days');
  });

  it('without accounts the notice does not describe account storage as active', async () => {
    const p = await page('/privacy', { accounts: false });
    expect(p.text).toMatch(/This server keeps no pilot accounts/);
  });

  it('DATA_DIR/privacy.md replaces the text; placeholders fill in the operator and the real retention table', async () => {
    const dir = tempDir();
    writeFileSync(
      join(dir, 'privacy.md'),
      [
        '# Our notice',
        '',
        'Run by {{operator}}, reach us at {{contact}}. **Bold** and a [safe link](https://example.test/a) but not [this](javascript:alert(1)).',
        '',
        'Marks stay out of [addresses](https://example.test/*x*/y) and `*code*`.',
        '',
        '- one <b>item</b>',
        '- two',
        '',
        '{{retention}}',
      ].join('\n'),
    );
    const p = await page('/privacy', {}, dir);
    expect(p.body).toContain('<h1>Our notice</h1>');
    expect(p.text).toContain('Run by Bolt Operator');
    expect(p.body).toContain('<a href="mailto:privacy@example.test">');
    expect(p.body).toContain('<strong>Bold</strong>');
    expect(p.body).toContain('<a href="https://example.test/a">safe link</a>');
    expect(p.body).not.toMatch(/href="javascript:/i);
    expect(p.body).toContain('<a href="https://example.test/*x*/y">addresses</a>');
    expect(p.body).toContain('<code>*code*</code>');
    expect(p.body).toContain('<li>one &lt;b&gt;item&lt;/b&gt;</li>');
    expect(p.text).toMatch(/Telemetry[^.]*21 days/);
    expect(p.text).not.toContain('Privacy notice for'); // the default text is gone
    // An edit shows on the next request (no restart).
    writeFileSync(join(dir, 'privacy.md'), '# Changed');
    expect((await page('/privacy', {}, dir)).body).toContain('<h1>Changed</h1>');
    // terms.md does the same for /terms; without it the default terms stay.
    expect((await page('/terms', {}, dir)).text).toContain('Terms of play');
    writeFileSync(join(dir, 'terms.md'), '# House rules');
    expect((await page('/terms', {}, dir)).body).toContain('<h1>House rules</h1>');
  });

  it('every telemetry field a game may report is described in the notice', async () => {
    const fields = telemetryFieldNames();
    expect(Object.keys(TELEMETRY_FIELD_NOTES).sort()).toEqual(Object.keys(fields).sort());
    for (const [kind, names] of Object.entries(fields)) expect(Object.keys(TELEMETRY_FIELD_NOTES[kind]!).sort(), kind).toEqual([...names].sort());
    // …and the page lists them
    const p = await page('/privacy');
    expect(p.text).toContain(TELEMETRY_FIELD_NOTES.client!.ua!);
  });

  it('issue #83: every field of a robot in the match end record is described, and the notice says no names are in it', async () => {
    // A robot with every field there can be: taken over mid-match by a signed-in pilot with upgraded parts, who left before the end.
    const [full] = matchRobotStats({ robots: [{ id: 1, team: 'red', loadout: { ...cloneLoadout(STARTER_LOADOUT), upgrades: { [STARTER_LOADOUT.head]: 2 } }, kills: 0, deaths: 0, assists: 0, shots: 0, hits: 0, objectives: 0 }], winner: 'red', humans: new Map([[1, { accounts: ['acc-1'], left: true, late: true }]]), ledger: new CombatLedger() });
    expect(Object.keys(MATCH_ROBOT_FIELD_NOTES).sort()).toEqual(Object.keys(full!).sort());
    expect(full!.parts.upgrades).toBeTruthy();
    const p = await page('/privacy');
    expect(p.text).toContain(MATCH_ROBOT_FIELD_NOTES.dmgBy!);
    expect(p.text).toMatch(/balanc/i);
    expect(p.text).toMatch(/no pilot or robot names/i);
  });

  it('every feedback field is described, with how long feedback is kept; errors sent outside a battle are named (#46)', async () => {
    // What the server really stores for a signed-in pilot's feedback with every field filled in.
    const stored: Record<string, unknown>[] = [];
    const desk = new ReportDesk({ errors: null, feedback: (r) => stored.push(r), whoIs: () => ({ id: 'acc-1', name: 'Wrench' }), log: () => {} });
    const { feedback, perf } = feedbackFieldNames();
    const full = (names: string[]): Record<string, unknown> => Object.fromEntries(names.map((n) => [n, n === 'online' ? true : n === 'screen' ? [1, 2, 3] : n === 'perf' ? {} : n === 'text' || n === 'tier' || n === 'gpu' || n === 'state' || n === 'mode' || n === 'map' || n === 'build' ? 'x' : 1]));
    expect(desk.handle({ method: 'POST', path: '/api/report/feedback', ip: '1', auth: 'Bearer t', body: { ...full(feedback), perf: full(perf) } }).status).toBe(202);
    const { kind: _k, perf: storedPerf, ...rec } = stored[0]!;
    expect(Object.keys(FEEDBACK_FIELD_NOTES).sort()).toEqual(['t', 'perf', ...Object.keys(rec)].sort());
    expect(Object.keys(FEEDBACK_PERF_FIELD_NOTES).sort()).toEqual(Object.keys(storedPerf as object).sort());
    const p = await page('/privacy', { feedbackDays: 45 });
    expect(p.text).toContain(FEEDBACK_FIELD_NOTES.text!);
    expect(p.text).toContain(FEEDBACK_PERF_FIELD_NOTES.gpu!);
    expect(p.text).toMatch(/Feedback[^.]*45 days/);
    expect(p.text).toMatch(/outside a battle/);
    const off = await page('/privacy', { feedbackDays: 0 });
    expect(off.text).toMatch(/Feedback[^.]*not kept/i);
    expect(off.text).not.toContain(FEEDBACK_FIELD_NOTES.text!);
  });

  it('every field of a stored account record is described in the notice', async () => {
    const dir = tempDir();
    const a = await Accounts.open({ dir, log: () => undefined, watch: false });
    await a!.handle({ method: 'POST', path: '/api/account/create', ip: '203.0.113.9', body: { name: 'Ace' } });
    await a!.flush();
    a!.close();
    // What the account database holds (issue #32): the record of each account row.
    const db = await AccountDb.open(dir);
    const rows = db.rows();
    db.close();
    expect(rows).toHaveLength(1);
    const rec = JSON.parse(rows[0]!.record) as Record<string, unknown> & { tokens: Record<string, unknown>[] };
    expect(Object.keys(ACCOUNT_FIELD_NOTES).sort()).toEqual(Object.keys(rec).sort());
    expect(Object.keys(TOKEN_FIELD_NOTES).sort()).toEqual(Object.keys(rec.tokens[0]!).sort());
  });

  it('every column of the match history is described in the notice, with how long it is kept (#39)', async () => {
    const db = await AccountDb.open(tempDir());
    const columns = (table: string): string[] => (db.statement(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name).sort();
    const stored = { matches: columns('matches'), players: columns('match_players'), payments: columns('match_payments'), owed: columns('owed_payments') };
    db.close();
    expect(Object.keys(MATCH_FIELD_NOTES).sort()).toEqual(stored.matches);
    expect(Object.keys(MATCH_PLAYER_FIELD_NOTES).sort()).toEqual(stored.players);
    expect(Object.keys(MATCH_PAYMENT_FIELD_NOTES).sort()).toEqual(stored.payments);
    // Issue #118: what a match still owes a pilot account, until it is paid.
    expect(Object.keys(OWED_PAYMENT_FIELD_NOTES).sort()).toEqual(stored.owed);
    const p = await page('/privacy', { matchDays: 90 });
    expect(p.text).toContain(MATCH_PLAYER_FIELD_NOTES.left_early!);
    expect(p.text).toContain(OWED_PAYMENT_FIELD_NOTES.final!);
    expect(p.text).toMatch(/owes[^.]*kept[^.]*until it is paid/i);
    expect(p.text).toMatch(/Match history[^.]*90 days/);
    // without accounts there is no history
    expect((await page('/privacy', { accounts: false })).text).not.toMatch(/Match history/);
  });

  it('every column of the friends tables is described in the notice, with how long each is kept (#123)', async () => {
    const db = await AccountDb.open(tempDir());
    const columns = (table: string): string[] => (db.statement(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name).sort();
    const stored = { friendships: columns('friendships'), settings: columns('social_settings'), blocks: columns('blocks') };
    // Every table of the account database is one the notice describes.
    const tables = (db.statement("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as { name: string }[]).map((t) => t.name);
    db.close();
    expect(tables).toEqual(['accounts', 'blocks', 'deleted_accounts', 'friendships', 'json_imports', 'match_payments', 'match_players', 'matches', 'owed_payments', 'pilot_pages', 'record_backups', 'schema_migrations', 'social_settings']);
    expect(Object.keys(FRIENDSHIP_FIELD_NOTES).sort()).toEqual(stored.friendships);
    expect(Object.keys(SOCIAL_SETTINGS_FIELD_NOTES).sort()).toEqual(stored.settings);
    expect(Object.keys(BLOCK_FIELD_NOTES).sort()).toEqual(stored.blocks);
    const p = await page('/privacy');
    expect(p.text).toContain(FRIENDSHIP_FIELD_NOTES.requested_by!);
    expect(p.text).toContain(BLOCK_FIELD_NOTES.blocked_id!);
    expect(p.text).toMatch(/Friend requests[^.]*30 days/);
    expect(p.text).toMatch(/declined[^.]*7 days/);
    expect(p.text).toMatch(/Blocks between pilot accounts/);
    expect(p.text).toMatch(/guests?[^.]*blocks[^.]*browser|blocks[^.]*guests?[^.]*browser/i);
    expect((await page('/privacy', { accounts: false })).text).not.toMatch(/Friend requests/);
  });

  it('every column of the pilot page settings is described, with what the page shows and how long the history is (#35)', async () => {
    const db = await AccountDb.open(tempDir());
    const stored = (db.statement('PRAGMA table_info(pilot_pages)').all() as { name: string }[]).map((c) => c.name).sort();
    db.close();
    expect(Object.keys(PILOT_PAGE_FIELD_NOTES).sort()).toEqual(stored);
    const p = await page('/privacy');
    expect(p.text).toContain('Your pilot page');
    expect(p.text).toContain(PILOT_PAGE_FIELD_NOTES.visibility!);
    expect(p.text).toMatch(/never shows your pilot code/);
    expect(p.text).toMatch(/At most your last 50 matches/);
    expect((await page('/privacy', { accounts: false })).text).not.toMatch(/Your pilot page/);
  });

  it('every field of a stored report and ban is described in the notice, with how long it is kept (#38)', async () => {
    const dir = tempDir();
    const now = 1_800_000_000_000;
    const m = (await Moderation.open({ dir, log: () => undefined, watch: false, now: () => now }))!;
    const s = new GameServer({ lobbySeconds: 5, log: () => undefined, mode: 'tdm', map: 'foundry2', random: () => 0.42, moderation: m, clock: () => now });
    const hello = (name: string): { sent: string[] } & Conn => {
      const c = { sent: [] as string[], bufferedAmount: 0, ip: '203.0.113.5', send: (x: string) => void c.sent.push(x), close: () => undefined };
      s.connect(c, 1000);
      s.message(c, JSON.stringify({ t: 'hello', v: PROTOCOL_VERSION, name, loadout: cloneLoadout(STARTER_LOADOUT) }), false, 1000);
      return c;
    };
    const a = hello('Alpha');
    s.message(a, JSON.stringify({ t: 'create' }), false, 1000);
    const room = (JSON.parse(a.sent.filter((x) => x.includes('"lobby"')).pop()!) as { lobby: { room: string } }).lobby.room;
    const b = hello('Bravo');
    s.message(b, JSON.stringify({ t: 'join', room }), false, 1000);
    s.message(b, JSON.stringify({ t: 'chat', text: 'hi', team: false }), false, 1000);
    s.message(a, JSON.stringify({ t: 'report', pilot: 'Bravo', reason: 'chat' }), false, 1000);
    await m.flush();
    m.close();
    const report = JSON.parse(readFileSync(join(dir, 'reports.jsonl'), 'utf8').trim()) as Record<string, unknown> & { reporter: Record<string, unknown>; chat: Record<string, unknown>[] };
    expect(Object.keys(REPORT_FIELD_NOTES).sort()).toEqual(Object.keys(report).sort());
    expect(Object.keys(REPORT_PILOT_FIELD_NOTES).sort()).toEqual(Object.keys(report.reporter).sort());
    // `party` is only on party chat lines (issue #120; checked below)
    expect(Object.keys(CHAT_LINE_FIELD_NOTES).filter((k) => k !== 'party').sort()).toEqual(Object.keys(report.chat[0]!).sort());
    const dataDir = tempDir();
    await runAdminCli(dataDir, ['moderation', 'ban', 'Bravo', '3'], () => undefined, () => now);
    const bans = JSON.parse(readFileSync(join(dataDir, 'moderation', 'bans.json'), 'utf8')) as { bans: Record<string, unknown>[] };
    expect(Object.keys(BAN_FIELD_NOTES).sort()).toEqual(Object.keys(bans.bans[0]!).sort());
    // the page says what is kept and for how long, and that chat is kept with a report
    const p = await page('/privacy');
    expect(p.text).toContain(REPORT_FIELD_NOTES.chat!);
    expect(p.text).toMatch(/Reports[^.]*30 days/);
    expect(p.text).toMatch(/Bans[^.]*until the ban ends/i);
    expect(p.text).toMatch(/Chat lines[^.]*kept with a report for 30 days/i);
    expect(p.text).not.toMatch(/The server does not store it/);
  });

  it('describes online status: in memory only, friends your settings allow, the three switches (#124)', async () => {
    const p = await page('/privacy');
    expect(p.text).toMatch(/Online status[^.]*memory only/i);
    expect(p.text).toMatch(/Online status[^<]*only to friends your settings allow/i);
    expect(p.text).toMatch(/Appear offline/);
    expect(p.text).toMatch(/blocked[^.]*never see/i);
    expect(SOCIAL_SETTINGS_FIELD_NOTES.show_online).not.toMatch(/later version/);
    expect((await page('/privacy', { accounts: false })).text).not.toMatch(/Online status/);
  });

  it('describes the player counts, and the lobby alerts only when they are on (#82)', async () => {
    for (const accounts of [true, false]) {
      const p = await page('/privacy', { accounts });
      expect(p.text).toMatch(/Player counts Why:[^.]*\)\. The garage shows[^.]*numbers only, never a name/i);
      expect(p.text).toMatch(/Appear offline[^.]*left out of every count/i);
      expect(p.text).toMatch(/Player counts[^|]*memory only[^.]*never written to disk/i);
    }
    const off = await page('/privacy');
    expect(off.text).toMatch(/posts nothing to outside services/i);
    expect(off.text).toMatch(/Nothing is sent to other companies/);
    const on = await page('/privacy', { lobbyAlerts: true });
    expect(on.text).toMatch(/Lobby alerts/);
    expect(on.text).toMatch(/never[^.]*(name|join code)/i);
    expect(on.text).toMatch(/Appear offline[^.]*not counted/i);
    expect(on.text).not.toMatch(/Nothing is sent to other companies/);
  });

  it('says parties are held in memory only, and describes a report about a party member (#120)', async () => {
    const p = await page('/privacy');
    expect(p.text).toMatch(/Parties[^.]*memory only/i);
    expect(p.text).toMatch(/Parties[^.]*server restarts/i);
    expect(p.text).toMatch(/party token/i);
    expect(p.text).toMatch(/Party chat[^.]*not stored/i);
    const off = await page('/privacy', { chatOff: true });
    expect(off.text).toMatch(/Parties[^.]*memory only/i);
    // A report made from the party strip: its fields and its chat lines are described too.
    const dir = tempDir();
    const now = 1_800_000_000_000;
    const m = (await Moderation.open({ dir, log: () => undefined, watch: false, now: () => now }))!;
    const s = new GameServer({ lobbySeconds: 5, log: () => undefined, random: () => 0.42, moderation: m, clock: () => now });
    const party = (name: string): { sent: string[] } & Conn => {
      const c = { sent: [] as string[], bufferedAmount: 0, ip: '203.0.113.6', send: (x: string) => void c.sent.push(x), close: () => undefined };
      s.connect(c, 1000);
      s.message(c, JSON.stringify({ t: 'hello', v: PROTOCOL_VERSION, name, idle: true }), false, 1000);
      return c;
    };
    const a = party('Alpha');
    s.message(a, JSON.stringify({ t: 'party', op: 'create' }), false, 1000);
    const code = (JSON.parse(a.sent.filter((x) => x.includes('"party"')).pop()!) as { view: { code: string } }).view.code;
    const b = party('Bravo');
    s.message(b, JSON.stringify({ t: 'party', op: 'join', code }), false, 1000);
    s.message(b, JSON.stringify({ t: 'party', op: 'chat', text: 'hi' }), false, 1000);
    s.message(a, JSON.stringify({ t: 'report', pilot: 'Bravo', reason: 'chat' }), false, 1000);
    await m.flush();
    m.close();
    const report = JSON.parse(readFileSync(join(dir, 'reports.jsonl'), 'utf8').trim()) as Record<string, unknown> & { chat: Record<string, unknown>[] };
    expect(Object.keys(REPORT_FIELD_NOTES).sort()).toEqual(Object.keys(report).sort());
    expect(Object.keys(CHAT_LINE_FIELD_NOTES).sort()).toEqual(Object.keys(report.chat[0]!).sort());
    expect(p.text).toContain(CHAT_LINE_FIELD_NOTES.party!);
  });

  it('reads the operator values and retention settings from the environment', () => {
    const s = legalSettingsFromEnv({ OPERATOR_NAME: '  Bolt  ', OPERATOR_CONTACT: '', BACKUP_DAYS: '14' }, { accounts: true, telemetryDays: 30, telemetryMB: 200, logDays: null, logMB: null });
    expect(s.operatorName).toBe('Bolt');
    expect(s.operatorContact).toBeUndefined();
    expect(s.backupDays).toBe(14);
    expect(legalSettingsFromEnv({ BACKUP_DAYS: 'soon' }, { accounts: false, telemetryDays: 0, telemetryMB: 1, logDays: 14, logMB: 50 }).backupDays).toBeNull();
  });
});
