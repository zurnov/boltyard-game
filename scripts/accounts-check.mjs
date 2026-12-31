// Pilot accounts end-to-end (Stage 9): `node scripts/accounts-check.mjs [--no-build] [--no-permission] [--no-shots]`
// (part of `npm run check:deploy`).
//
// Runs the BUILT production server (`npm run build:deploy` → node dist-server/serve.mjs) on a
// free localhost port with a join code and a temp DATA_DIR — by default under Node's
// permission model with only the rights the Windows deployment documents (network, read
// dist/ and dist-server/, read + write DATA_DIR) — and drives headless Chrome:
//   A (empty storage)  guest → changes progress (profile API on window.__game: credits, xp,
//                      inventory; real UI: buys a robot platform) → creates an account in the
//                      real dialog (bad name, missing / wrong join code first) → reads the
//                      pilot code → waits for "Saved".
//   ops (#37)          A buys a part (Profile.apply → queued op → "Saved"); a hand edit of the
//                      browser's copy never reaches the server and is replaced by its answer;
//                      PUT /api/profile is refused (410).
//   B (empty storage)  wrong pilot code refused → signs in with name + code in the real dialog
//                      → same credits / robots / inventory; changes settings → A's settings
//                      unchanged after a reload.
//   two devices (#37)  A and B buy different parts at the same time → both purchases are kept.
//   restart            the server process is stopped (SIGTERM) and started again on the same
//                      folder → A still has the progress.
//   sign-out           B signs out → its guest save comes back.
//   admin              `serve.mjs accounts list` / `reset-code` while the server runs → the
//                      server adopts it, A's browser is signed out, the new code signs in.
//   database (#32)     DATA_DIR starts with an account file of the old store (a literal fixture):
//                      the first start imports it, its pilot code and session token still sign in,
//                      the file is left untouched; the start-up snapshot is in DATA_DIR/backups.
//                      Restore drill: `accounts backup`, a delete after it, `accounts restore`
//                      refused while the server runs, then (stopped) restored -> both accounts back,
//                      the one deleted after the snapshot deleted again (#33), `undelete` brings it back.
//   friends (#123)     DATA_DIR also starts with a schema-2 database (the build before friends): the
//                      first start migrates it to schema 3. A guest's Friends panel is disabled with
//                      a sign-in hint; A asks Wrench by name, Wrench declines, A's second request is
//                      refused for 7 days; A blocks Wrench on the server (as the lobby's Block does),
//                      Wrench's request then reads as sent but never reaches A; unblocked, Wrench asks
//                      again and A accepts; the request switch is kept. Later: A's data download lists
//                      Wrench, A's delete takes A off Wrench's list at once, `undelete` brings it back.
//   presence (#124)    A and Wrench see each other in the garage (their garage sockets stay open);
//                      Appear offline shows on A's screen within 2 s of Wrench's click, and back
//                      again; the switches are kept; a browser status (practising) reaches A; A's
//                      data download holds the three switches; /privacy describes online status.
//   invites (#125)     Wrench's invite to A (whose switch is invite: Nobody) reads as sent and never
//                      shows; A's invite from the Friends panel reaches Wrench's hidden tab as a toast
//                      with "(1) Party invite · BOLTYARD" in the title, and reads "Invite expired"
//                      after 60 s; Party up by Wrench on A's results screen (a signed-in teammate
//                      who is a friend; a non-friend gets none) invites again and Wrench's Join puts
//                      him in A's party; Join on A's friend row seats Wrench in A's party, then, A
//                      alone in a listed lobby, in that lobby.
//   pilot page (#35)   Profile on Wrench's lobby seat opens his card over the lobby (Esc closes only
//                      the card). Wrench paints his robot and sees his page switches in Pilot record;
//                      on A's results screen signed-in names (not A's, not a bot's) open cards: Wrench's
//                      shows name, level, the friend mark, joined day, stats and his robot painted (the
//                      picture's pixels); a name with no account has no page. Wrench goes private: A's
//                      card from the friend row shows name and level only. Not signed in: name and
//                      level over HTTP; a guest's Pilot record has the local totals and the account
//                      hint. A's data download holds the switches.
//   settings (#33)     a second device D signs in (token + device proof kept, not the code); A's
//                      Account panel: rename (D follows), a second rename refused with the wait,
//                      download my data (no code / hash / token in it), new pilot code (D signed
//                      out, old code refused), sign out all devices, delete (wrong name refused).
//   privacy (#43)      /privacy and /terms over HTTP (CSP, escaped OPERATOR_NAME, mail link,
//                      retention), the age line + links in the create dialog, the links in
//                      Settings and the Online panel, the notice in Chrome without console
//                      errors; a second server with LOG_DIR writes its own server.log.
// Screenshots (chip, nudge, create dialog, pilot code, signed-in menu at 1024×576 and
// 1920×1080) go to shots/accounts/. Every process and browser it starts is stopped.
import { chromium } from 'playwright-core';
import { gpuArgs } from './chrome-gpu.ts';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer as netServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { WRENCH_CODE, WRENCH_ID, WRENCH_TOKEN, WRENCH_V2 } from '../tests/fixtures/legacyAccounts.ts';
import { DB_MIGRATIONS } from '../server/accountSchema.ts';

const args = process.argv.slice(2);
const build = !args.includes('--no-build');
const usePermission = !args.includes('--no-permission');
const shots = !args.includes('--no-shots');
const CODE = 'bolts-and-friends';
const root = resolve('.');
const outDir = join(root, 'shots/accounts');
const failures = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () =>
  new Promise((res) => {
    const s = netServer();
    s.listen(0, '127.0.0.1', () => {
      const p = s.address().port;
      s.close(() => res(p));
    });
  });
const check = (cond, msg) => {
  if (!cond) failures.push(msg);
  console.log(`${cond ? '  ok ' : '  FAIL'} ${msg}`);
};

const dataDir = mkdtempSync(join(tmpdir(), 'boltyard-accounts-'));
const port = await freePort();
const base = `http://localhost:${port}`;
let server = null;
let browser = null;
let exitCode = 1;

function nodeArgs(extra = []) {
  const perm = usePermission
    ? ['--permission', '--allow-worker', '--allow-net', `--allow-fs-read=${join(root, 'dist')}/*`, `--allow-fs-read=${join(root, 'dist-server')}/*`, `--allow-fs-read=${dataDir}/*`, `--allow-fs-write=${dataDir}/*`, '--disable-warning=ExperimentalWarning', '--disable-warning=PERM0006']
    : [];
  return [...perm, join(root, 'dist-server/serve.mjs'), ...extra];
}
// Operator values for /privacy and /terms (issue #43): made up, with characters that must be escaped.
const OPERATOR = 'Test <Operator> & Co';
const CONTACT = 'privacy@example.test';
const env = { ...process.env, PORT: String(port), HOST: '127.0.0.1', JOIN_CODE: CODE, DATA_DIR: dataDir, LOBBY_SECONDS: '5', OPERATOR_NAME: OPERATOR, OPERATOR_CONTACT: CONTACT };
delete env.LOG_DIR;

async function startServer() {
  const log = [];
  const p = spawn(process.execPath, nodeArgs(), { env, stdio: ['ignore', 'pipe', 'pipe'] });
  p.stdout.on('data', (d) => log.push(...String(d).split('\n').filter(Boolean)));
  p.stderr.on('data', (d) => log.push(...String(d).split('\n').filter(Boolean).map((l) => `[err] ${l}`)));
  p.log = log;
  for (let i = 0; i < 100; i++) {
    if (log.some((l) => l.includes('[boltyard] serving'))) return p;
    if (p.exitCode !== null) break;
    await sleep(100);
  }
  throw new Error(`server did not start:\n${log.join('\n')}`);
}
async function stopServer(p) {
  if (!p || p.exitCode !== null) return;
  const done = new Promise((r) => p.once('exit', r));
  p.kill('SIGTERM');
  await Promise.race([done, sleep(5000)]);
  if (p.exitCode === null) p.kill('SIGKILL');
}
function admin(...a) {
  return execFileSync(process.execPath, nodeArgs(['accounts', ...a]), { env, encoding: 'utf8' }).trim();
}

// 400 and 429 on purpose too (issue #33): a delete with the wrong name typed, a second rename within 30 days.
const EXPECTED_HTTP = /status of (400|401|403|409|429)\b/;
async function newPage(name, viewport = { width: 1280, height: 720 }) {
  const ctx = await browser.newContext({ viewport });
  const page = await ctx.newPage();
  page.errors = [];
  page.on('console', (m) => {
    if (m.type() !== 'error' && m.type() !== 'warning') return;
    if (EXPECTED_HTTP.test(m.text())) return; // wrong code / join code / 409 on purpose
    if (/status of 404\b/.test(m.text()) && (m.location()?.url ?? '').includes('/api/pilot/')) return; // #35: a name with no pilot page, on purpose
    page.errors.push(`[${name} ${m.type()}] ${m.text()}`);
  });
  page.on('pageerror', (e) => page.errors.push(`[${name} pageerror] ${e.message}`));
  await page.goto(base);
  await ready(page);
  return { ctx, page };
}
async function ready(page) {
  await page.waitForFunction(() => !!window.__game?.game && window.__game.account?.enabled === true, null, { timeout: 90000 });
  await page.waitForSelector('.g-acct__chip', { timeout: 10000 });
}
const acct = (page) =>
  page.evaluate(() => {
    const a = window.__game.account;
    const p = window.__game.profile.data;
    return {
      state: a.state,
      signedIn: a.signedIn,
      name: a.name,
      rev: a.rev,
      unsynced: a.unsynced,
      chip: document.querySelector('.g-acct__chip')?.textContent.replace(/\s+/g, ' ').trim(),
      credits: p.credits,
      xp: p.xp,
      robots: p.robots.length,
      inventory: JSON.stringify(Object.entries(p.inventory).sort()),
      pilot: p.name,
      settings: JSON.stringify(p.settings),
    };
  });
const waitSaved = (page, ms = 15000) => page.waitForFunction(() => window.__game.account.state === 'saved' && !window.__game.account.unsynced && /Saved/.test(document.querySelector('.g-acct__chip')?.textContent ?? ''), null, { timeout: ms });
const commit = (page, fn) => page.evaluate(`(() => { const p = window.__game.profile; (${fn})(p.data); p.commit(); })()`);
/** A change to progress the way the garage makes it (issue #37: an op). */
const apply = (page, op) => page.evaluate((o) => window.__game.profile.apply(o), op);
async function openMenu(page, item) {
  await page.click('.g-acct__chip');
  await page.click(`.g-acct__menu [data-acct="${item}"]`);
}
async function shot(page, file) {
  if (!shots) return;
  await page.waitForTimeout(450); // dialogs fade in
  await page.screenshot({ path: join(outDir, file) });
  console.log(`  shot ${file}`);
}

try {
  if (build) {
    console.log('building (npm run build:deploy)…');
    execFileSync('npm', ['run', 'build:deploy'], { stdio: ['ignore', 'ignore', 'inherit'] });
  }
  if (shots) mkdirSync(outDir, { recursive: true });
  // Issue #32: an account of the old one-file-per-account store, as the live server has them.
  writeFileSync(join(dataDir, `${WRENCH_ID}.json`), WRENCH_V2);
  // Issue #123: a database at schema 2, as the build before friends left it; the first start migrates it.
  {
    const raw = new DatabaseSync(join(dataDir, 'boltyard.db'));
    raw.exec('CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied INTEGER NOT NULL) STRICT');
    for (const m of DB_MIGRATIONS.filter((x) => x.version <= 2)) {
      raw.exec(m.sql);
      raw.prepare('INSERT INTO schema_migrations VALUES (?, ?, 1)').run(m.version, m.name);
    }
    raw.close();
  }
  server = await startServer();
  console.log(`server on ${base}, DATA_DIR ${dataDir}${usePermission ? ', under node --permission (net + read dist, dist-server, data + write data, worker threads)' : ''}`);
  const cfg = await (await fetch(`${base}/config.json`)).json();
  check(cfg.accounts === true && cfg.joinCode === true, `/config.json reports accounts + join code: ${JSON.stringify(cfg)}`);
  // Issue #53: as run.cmd.example, --allow-worker lets each match run in a worker thread under the permission model.
  if (usePermission) check(server.log.some((l) => l.includes('[boltyard] serving') && l.includes('each match in a worker thread')), 'under --permission with --allow-worker, matches run in worker threads (start-up line)');

  // ---------------------------------------------------------------- the old account file (#32)
  console.log('account database: the old account file is imported');
  check(server.log.some((l) => /imported 1 account file\(s\) into boltyard\.db/.test(l)), 'first start imported the old account file');
  const legacyProfile = await fetch(`${base}/api/profile`, { headers: { authorization: `Bearer ${WRENCH_TOKEN}` } });
  check(legacyProfile.status === 200 && (await legacyProfile.json()).profile?.credits === 2650, `its session token still works with the same progress (${legacyProfile.status})`);
  const legacyLogin = await fetch(`${base}/api/account/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Wrench', pilotCode: WRENCH_CODE }) });
  check(legacyLogin.status === 200, `its pilot code still signs in (${legacyLogin.status})`);
  check(readFileSync(join(dataDir, `${WRENCH_ID}.json`), 'utf8') === WRENCH_V2, 'the old file is left exactly as it was (the rollback copy)');
  const today = new Date().toISOString().slice(0, 10);
  check(existsSync(join(dataDir, 'backups', `boltyard-${today}.db`)), `the start-up snapshot backups/boltyard-${today}.db exists`);
  {
    // Issue #123: the schema-2 database it started on was migrated to schema 3 (the friends tables).
    const ro = new DatabaseSync(join(dataDir, 'boltyard.db'), { readOnly: true });
    const versions = ro.prepare('SELECT version FROM schema_migrations ORDER BY version').all().map((r) => r.version);
    const tables = ro.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('friendships', 'social_settings', 'blocks') ORDER BY name").all().map((r) => r.name);
    ro.close();
    // Every later step too (#118's owed pay is step 4): the whole chain this build knows.
    const want = DB_MIGRATIONS.map((m) => m.version).join();
    check(versions.join() === want && tables.join() === 'blocks,friendships,social_settings', `a schema-2 database is migrated to the latest schema at start (versions ${versions.join()}, want ${want}; tables ${tables.join()})`);
  }

  // ---------------------------------------------------------------- privacy notice + terms (#43)
  console.log('privacy notice and terms');
  for (const path of ['/privacy', '/terms']) {
    const r = await fetch(`${base}${path}`);
    const body = await r.text();
    check(r.status === 200 && /^text\/html/.test(r.headers.get('content-type') ?? ''), `${path}: 200 text/html without signing in (${r.status})`);
    check(/default-src 'self'/.test(r.headers.get('content-security-policy') ?? ''), `${path}: served with the strict CSP`);
    check(body.includes('Test &lt;Operator&gt; &amp; Co') && !body.includes(OPERATOR), `${path}: operator name from OPERATOR_NAME, escaped`);
    check(body.includes(`href="mailto:${CONTACT}"`), `${path}: contact from OPERATOR_CONTACT as a mail link`);
    check(!/<script/i.test(body), `${path}: no scripts`);
  }
  const notice = await (await fetch(`${base}/privacy`)).text();
  check(/Telemetry log<\/td><td>30 days/.test(notice), '/privacy: telemetry kept 30 days (TELEMETRY_DAYS default)');
  check(/Server log retention not configured/.test(notice), '/privacy: server log without LOG_DIR says retention not configured');
  check(/<h3>Online status<\/h3><p>[^<]*memory only/.test(notice) && /Appear offline/.test(notice), '/privacy: online status is described as memory only, with Appear offline (#124)');
  const head = await fetch(`${base}/privacy`, { method: 'HEAD' });
  check(head.status === 200 && (await head.text()) === '', 'HEAD /privacy: 200, no body');

  browser = await chromium.launch({ channel: 'chrome', headless: true, args: [...gpuArgs(), '--enable-gpu', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'] });

  // ---------------------------------------------------------------- A: guest → account
  console.log('A: guest');
  const A = await newPage('A');
  let a = await acct(A.page);
  check(a.state === 'guest' && /Guest/.test(a.chip ?? ''), `A starts as a guest (chip "${a.chip}")`);
  check(await A.page.isVisible('.g-acctnudge'), 'guest nudge card shown on the hub');
  // Progress through the profile API (window.__game.profile)…
  await commit(A.page, (d) => {
    d.credits = 9000;
    d.xp = 2345;
    d.inventory.rivet = (d.inventory.rivet ?? 0) + 3;
  });
  // …and through the real UI: buy a robot platform.
  const robotsBefore = (await acct(A.page)).robots;
  await A.page.click('[data-action="buy-slot"]');
  await A.page.click('.g-modal [data-m="ok"]');
  await A.page.waitForFunction((n) => window.__game.profile.data.robots.length === n + 1, robotsBefore);
  a = await acct(A.page);
  check(a.robots === robotsBefore + 1, `A bought a platform in the UI (robots ${robotsBefore} → ${a.robots})`);
  const guestA = a;

  console.log('A: create account (real dialog)');
  await openMenu(A.page, 'create');
  await A.page.waitForSelector('.g-acctdlg [data-f="name"]');
  check(await A.page.isVisible('.g-acctdlg [data-f="join"]'), 'create dialog shows the join-code field (server needs one)');
  const age = (await A.page.textContent('.g-acctdlg__age').catch(() => '')) ?? '';
  check(/13 or older \(16 in some EU countries\)/.test(age) && (await A.page.isVisible('.g-acctdlg__age a[href="/privacy"]')), `create dialog shows the age line with a link to the notice: "${age.trim()}"`);
  check(await A.page.isVisible('.g-acctdlg .g-legal a[href="/terms"]'), 'create dialog links the terms');
  await A.page.fill('.g-acctdlg [data-f="name"]', 'A!');
  const inlineErr = await A.page.textContent('[data-err="name"]');
  check(/Letters, digits/.test(inlineErr ?? ''), `inline name validation: "${inlineErr}"`);
  await A.page.fill('.g-acctdlg [data-f="name"]', 'Ace Pilot');
  await A.page.fill('.g-acctdlg [data-f="join"]', 'wrong-code');
  await A.page.click('.g-acctdlg [data-dlg="ok"]');
  await A.page.waitForFunction(() => /join code/i.test(document.querySelector('.g-acctdlg__status')?.textContent ?? ''), null, { timeout: 10000 }).catch(() => {});
  const joinMsg = await A.page.textContent('.g-acctdlg__status');
  check(/wrong join code/i.test(joinMsg ?? ''), `wrong join code refused: "${joinMsg}"`);
  await A.page.fill('.g-acctdlg [data-f="join"]', CODE);
  await A.page.click('.g-acctdlg [data-dlg="ok"]');
  await A.page.waitForSelector('.g-acctcode__value', { timeout: 15000 });
  const pilotCode = await A.page.inputValue('.g-acctcode__value');
  check(/^[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}$/.test(pilotCode), `pilot code shown: ${pilotCode.slice(0, 4)}-****-****`);
  const warn = await A.page.textContent('.g-acctcode__warn');
  check(/write this down/i.test(warn ?? ''), 'pilot code screen says to write it down');
  await A.page.click('[data-dlg="done"]');
  await waitSaved(A.page);
  a = await acct(A.page);
  check(a.signedIn && a.name === 'Ace Pilot' && a.pilot === 'Ace Pilot', `A signed in as "${a.name}", pilot name follows (${a.pilot}); chip "${a.chip}"`);
  check(a.credits === guestA.credits && a.robots === guestA.robots && a.inventory === guestA.inventory, 'creating kept the guest progress (credits, robots, inventory)');
  check(await A.page.evaluate(() => localStorage.getItem('boltyard.joinCode')) === CODE, 'join code remembered after creating');
  check(!(await A.page.isVisible('.g-acctnudge')), 'nudge gone once signed in');

  // Issue #37: A buys a part → the op is queued, sent ~2 s later → "Saved".
  const creditsBefore = a.credits;
  await apply(A.page, { op: 'buyPart', partId: 'rivet' });
  await A.page.waitForFunction(() => window.__game.account.state === 'saving', null, { timeout: 3000 }).catch(() => {});
  const sawSaving = (await acct(A.page)).chip;
  await waitSaved(A.page);
  a = await acct(A.page);
  console.log(`  chip while saving: "${sawSaving}", after: "${a.chip}" (rev ${a.rev})`);
  check(a.credits === creditsBefore - 200 && a.rev >= 2, `A's purchase saved (credits ${a.credits}, rev ${a.rev})`);
  const tokenA = await A.page.evaluate(() => JSON.parse(localStorage.getItem('boltyard.account')).token);
  const serverOf = async () => (await (await fetch(`${base}/api/profile`, { headers: { authorization: `Bearer ${tokenA}` } })).json()).profile;
  let serverCopy = await serverOf();
  check(serverCopy.credits === a.credits && serverCopy.settings === undefined, 'server holds A\'s progress without settings');
  // A hand edit of the browser's copy is never sent; the next answer from the server replaces it.
  await commit(A.page, (d) => {
    d.credits = 999999;
    d.upgrades.rivet = 10;
  });
  await apply(A.page, { op: 'select', slot: 0 });
  await waitSaved(A.page);
  a = await acct(A.page);
  serverCopy = await serverOf();
  check(serverCopy.credits === creditsBefore - 200 && !serverCopy.upgrades.rivet && a.credits === serverCopy.credits, `a hand-edited save changes nothing on the server and is undone in the browser (server ${serverCopy.credits}, browser ${a.credits})`);
  const put = await fetch(`${base}/api/profile`, { method: 'PUT', headers: { 'content-type': 'application/json', authorization: `Bearer ${tokenA}` }, body: JSON.stringify({ rev: a.rev, profile: { ...serverCopy, credits: 999999 } }) });
  check(put.status === 410 && (await serverOf()).credits === serverCopy.credits, `a whole-profile upload is refused (${put.status})`);

  // ---------------------------------------------------------------- B: sign in elsewhere
  console.log('B: fresh browser, sign in');
  const B = await newPage('B');
  await openMenu(B.page, 'login');
  await B.page.fill('.g-acctdlg [data-f="name"]', 'ace pilot');
  await B.page.fill('.g-acctdlg [data-f="code"]', 'ZZZZ-ZZZZ-ZZZZ');
  await B.page.click('.g-acctdlg [data-dlg="ok"]');
  await B.page.waitForFunction(() => /match/i.test(document.querySelector('.g-acctdlg__status')?.textContent ?? ''), null, { timeout: 10000 }).catch(() => {});
  const wrongMsg = await B.page.textContent('.g-acctdlg__status');
  check(/do not match/i.test(wrongMsg ?? ''), `wrong pilot code refused: "${wrongMsg}"`);
  await B.page.fill('.g-acctdlg [data-f="code"]', pilotCode.toLowerCase().replace(/-/g, ''));
  await B.page.click('.g-acctdlg [data-dlg="ok"]');
  await B.page.waitForFunction(() => window.__game.account.signedIn, null, { timeout: 10000 });
  await waitSaved(B.page);
  let b = await acct(B.page);
  a = await acct(A.page);
  check(b.name === 'Ace Pilot' && b.credits === a.credits && b.xp === a.xp && b.robots === a.robots && b.inventory === a.inventory, `B sees A's progress (credits ${b.credits}, xp ${b.xp}, robots ${b.robots}, inventory same: ${b.inventory === a.inventory})`);
  check(await B.page.evaluate(() => !!localStorage.getItem('boltyard.profile.guest')), 'B\'s guest save kept aside under boltyard.profile.guest');
  // Settings are per device.
  await commit(B.page, (d) => {
    d.settings.sensitivity = 0.33;
    d.settings.quality = 'low';
  });
  await sleep(2600);
  await A.page.reload();
  await ready(A.page);
  await waitSaved(A.page);
  a = await acct(A.page);
  check(!a.settings.includes('0.33') && !a.settings.includes('"low"'), 'settings changed in B do not appear in A');

  // ---------------------------------------------------------------- two devices (#37)
  console.log('two devices: A and B buy different parts at the same time');
  const both = (await acct(A.page)).credits;
  await apply(A.page, { op: 'buyPart', partId: 'cell' });
  await apply(B.page, { op: 'buyPart', partId: 'scoot' });
  await waitSaved(A.page);
  await waitSaved(B.page);
  await apply(A.page, { op: 'select', slot: 0 }); // one more round trip brings B's purchase to A
  await waitSaved(A.page);
  a = await acct(A.page);
  b = await acct(B.page);
  const finalCredits = both - 150 - 400;
  check(a.credits === finalCredits && JSON.parse(a.inventory).some(([id]) => id === 'scoot') && JSON.parse(a.inventory).some(([id]) => id === 'cell'), `A has both purchases (credits ${a.credits}, inventory ${a.inventory})`);
  check(b.credits === finalCredits, `B has both purchases too (credits ${b.credits})`);
  check(b.settings.includes('0.33'), 'B kept its own settings when taking the server copy');

  // ---------------------------------------------------------------- restart
  console.log('restart the server process');
  await stopServer(server);
  check(server.log.some((l) => l.includes('SIGTERM: stopping')), 'graceful stop logged');
  server = await startServer();
  check(server.log.some((l) => /\[accounts\] ON — 2 account/.test(l)), `reloaded from disk: ${server.log.find((l) => l.includes('[accounts] ON'))?.replace(dataDir, '<data>')}`);
  await A.page.reload();
  await ready(A.page);
  await waitSaved(A.page);
  a = await acct(A.page);
  check(a.signedIn && a.credits === finalCredits && a.robots === guestA.robots, `after the restart A still has the progress (credits ${a.credits}, robots ${a.robots})`);
  const wrongApi = await fetch(`${base}/api/account/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Ace Pilot', pilotCode: 'ZZZZ-ZZZZ-ZZZZ' }) });
  check(wrongApi.status === 401, `wrong code refused by the API after the restart (${wrongApi.status})`);

  // ---------------------------------------------------------------- sign-out
  console.log('B: sign out');
  await openMenu(B.page, 'logout');
  await B.page.waitForSelector('.g-modal [data-m="ok"]');
  const confirmText = await B.page.textContent('.g-modal');
  // Issue #33: the browser no longer keeps the pilot code, so the confirmation says where to get a new one.
  check(!confirmText.includes(pilotCode) && /does not keep it/.test(confirmText) && /Account/.test(confirmText), 'sign-out confirmation: the code is not kept here, a new one is under Account');
  await B.page.click('.g-modal [data-m="ok"]');
  await B.page.waitForFunction(() => window.__game.account.state === 'guest', null, { timeout: 10000 });
  b = await acct(B.page);
  check(b.credits === 1500 && /Guest/.test(b.chip ?? '') && b.settings.includes('0.33'), `B is a guest again with its guest save (credits ${b.credits}) and its settings`);
  check(await B.page.evaluate(() => !localStorage.getItem('boltyard.profile.guest') && !localStorage.getItem('boltyard.account')), 'guest stash and account cleared from B\'s storage');

  // ---------------------------------------------------------------- admin
  console.log('admin: list + reset-code while the server runs');
  const list = admin('list');
  console.log('  ' + list.split('\n').join('\n  '));
  check(/2 account/.test(list) && list.includes('Ace Pilot') && !list.includes(pilotCode), 'accounts list shows the pilot, no code');
  const reset = admin('reset-code', 'ace pilot');
  const newCode = /new pilot code for Ace Pilot: (\S+)/.exec(reset)?.[1];
  check(!!newCode, 'reset-code printed a new code');
  // The running server picks the change up within its 10 s folder check; A's next sync is refused.
  await sleep(11000);
  await apply(A.page, { op: 'buyPart', partId: 'rivet' });
  await A.page.waitForFunction(() => window.__game.account.state === 'signed-out', null, { timeout: 15000 }).catch(() => {});
  a = await acct(A.page);
  check(a.state === 'signed-out' && /Signed out/.test(a.chip ?? ''), `A signed out after the reset (chip "${a.chip}")`);
  check(server.log.some((l) => /account changed in boltyard\.db — reloaded/.test(l)), 'server log: account reloaded from the database');
  await openMenu(A.page, 'login');
  await A.page.fill('.g-acctdlg [data-f="name"]', 'Ace Pilot');
  await A.page.fill('.g-acctdlg [data-f="code"]', newCode ?? '');
  await A.page.click('.g-acctdlg [data-dlg="ok"]');
  await A.page.waitForFunction(() => window.__game.account.signedIn, null, { timeout: 10000 }).catch(() => {});
  await waitSaved(A.page).catch(() => {});
  a = await acct(A.page);
  check(a.signedIn && a.credits === finalCredits - 200, `the new code signs A in; the purchase made while signed out is saved too (credits ${a.credits})`);

  // ---------------------------------------------------------------- restore drill (#32)
  console.log('restore drill: backup, a delete after it, restore (refused while running), restart');
  const snap = /snapshot written: .*[\\/](boltyard-\S+\.db)/.exec(admin('backup'))?.[1];
  check(!!snap, `accounts backup wrote a snapshot (${snap})`);
  check(/deleted Wrench/.test(admin('delete', 'Wrench')), 'Wrench deleted after the snapshot');
  let refused = '';
  try {
    admin('restore', snap ?? 'none');
  } catch (e) {
    refused = String(e.stdout ?? e);
  }
  check(/stop the server first/.test(refused), `restore refused while the server runs (${refused.trim()})`);
  await stopServer(server);
  const restored = admin('restore', snap ?? 'none');
  check(/restored 2 account\(s\)/.test(restored) && /before-restore/.test(restored), `restore: ${restored.replaceAll(dataDir, '<data>')}`);
  server = await startServer();
  check(server.log.some((l) => /\[accounts\] ON — 2 account/.test(l)), 'after the restore the server loads both accounts');
  // Issue #33: a delete made after the snapshot is applied again (the deletion ledger); undelete brings it back.
  check(server.log.some((l) => /Wrench: deleted again/.test(l)), 'a restored snapshot does not bring back an account deleted after it');
  const wrenchLogin = () => fetch(`${base}/api/account/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Wrench', pilotCode: WRENCH_CODE }) });
  check((await wrenchLogin()).status === 401, 'Wrench stays deleted after the restore');
  check(/Wrench is back/.test(admin('undelete', 'Wrench')), 'accounts undelete brings Wrench back');
  await sleep(11000);
  const afterRestore = await wrenchLogin();
  check(afterRestore.status === 200, `Wrench signs in again after the undelete (${afterRestore.status})`);

  // ---------------------------------------------------------------- friends (#123)
  console.log('friends (#123): guest panel, request, decline + cooldown, a blocked pilot\'s request dropped, accept');
  const friendsStatus = (page) => page.textContent('.g-friends__status').then((t) => (t ?? '').trim());
  const waitFriendsStatus = (page, re) => page.waitForFunction((src) => new RegExp(src).test(document.querySelector('.g-friends__status')?.textContent ?? ''), re.source, { timeout: 10000 }).catch(() => {});
  const rowsOf = (page, cls = '.g-friends__row') => page.$$eval(cls, (els) => els.map((e) => `${e.dataset.friend}:${e.querySelector('.g-friends__sub')?.textContent ?? ''}`));
  // A friend's row has no sub text since issue #150 ("friend" in a list titled Friends): its class marks it.
  const friendRowsOf = (page) => rowsOf(page, '.g-friends__row--friend');
  const tokenOf = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('boltyard.account') ?? '{}').token);
  const friendsApi = (token, path, body) => fetch(`${base}/api/friends${path}`, body === undefined ? { headers: { authorization: `Bearer ${token}` } } : { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, body: await r.json() }));
  {
    const G = await newPage('G');
    await openMenu(G.page, 'friends');
    await G.page.waitForSelector('.g-friends', { timeout: 10000 });
    check((await G.page.isDisabled('.g-friends [data-f="friend-name"]')) && /Sign in to add friends/.test((await G.page.textContent('.g-friends')) ?? ''), 'a guest sees the Friends panel disabled with "Sign in to add friends"');
    if (shots) await shot(G.page, 'friends-guest.png');
    await G.page.click('.g-friends [data-fr="login"]');
    check(await G.page.isVisible('.g-acctdlg [data-f="code"]'), 'the guest panel\'s Sign in opens the sign-in dialog');
    if (G.page.errors.length) failures.push(`console issues:\n  ${G.page.errors.join('\n  ')}`);
    await G.ctx.close();
  }
  const W = await newPage('W');
  await openMenu(W.page, 'login');
  await W.page.fill('.g-acctdlg [data-f="name"]', 'Wrench');
  await W.page.fill('.g-acctdlg [data-f="code"]', WRENCH_CODE);
  await W.page.click('.g-acctdlg [data-dlg="ok"]');
  await W.page.waitForFunction(() => window.__game.account.signedIn, null, { timeout: 10000 }).catch(() => {});
  // A asks Wrench by name (any casing) in the panel.
  await openMenu(A.page, 'friends');
  await A.page.waitForSelector('.g-friends [data-fr="send"]:not([disabled])', { timeout: 10000 });
  await A.page.fill('.g-friends [data-f="friend-name"]', 'wrench');
  await A.page.click('.g-friends [data-fr="send"]');
  await waitFriendsStatus(A.page, /Request sent/);
  check(/Request sent to Wrench/.test(await friendsStatus(A.page)) && (await rowsOf(A.page)).includes('Wrench:request sent'), `A's request to Wrench is sent ("${await friendsStatus(A.page)}")`);
  // Wrench declines it; A cannot ask again for 7 days.
  await openMenu(W.page, 'friends');
  await W.page.waitForSelector('.g-friends__row[data-friend="Ace Pilot"] [data-fr="decline"]', { timeout: 10000 });
  check((await rowsOf(W.page)).includes('Ace Pilot:wants to be friends'), 'Wrench sees the request from Ace Pilot');
  await W.page.click('.g-friends__row[data-friend="Ace Pilot"] [data-fr="decline"]');
  await waitFriendsStatus(W.page, /Declined/);
  check((await rowsOf(W.page)).length === 0, 'declined: the request is gone from Wrench\'s panel');
  await A.page.fill('.g-friends [data-f="friend-name"]', 'Wrench');
  await A.page.click('.g-friends [data-fr="send"]');
  await waitFriendsStatus(A.page, /ask again/);
  const cooldownText = await friendsStatus(A.page);
  check(/You asked Wrench recently — you can ask again in 7 days/.test(cooldownText) && !/declin/i.test(cooldownText), `A cannot ask again for 7 days, and is not told it was declined ("${cooldownText}")`);
  // A blocks Wrench (the lobby's Block on a verified seat sends this): Wrench's request then reads as sent but never reaches A.
  const aToken = await tokenOf(A.page);
  const wToken = await tokenOf(W.page);
  check((await friendsApi(aToken, '/block', { name: 'Wrench' })).status === 200, 'A blocks Wrench on the server (by name, as the lobby\'s Block does)');
  await W.page.fill('.g-friends [data-f="friend-name"]', 'Ace Pilot');
  await W.page.click('.g-friends [data-fr="send"]');
  await waitFriendsStatus(W.page, /Request sent/);
  check(/Request sent to Ace Pilot/.test(await friendsStatus(W.page)), `a blocked pilot's request reads as sent ("${await friendsStatus(W.page)}")`);
  await A.page.click('.g-friends [data-fr="close"]');
  await openMenu(A.page, 'friends');
  await A.page.waitForSelector('.g-friends__row[data-friend="Wrench"]', { timeout: 10000 });
  check((await rowsOf(A.page)).join() === 'Wrench:blocked', `…and never reaches A: A's panel shows only the block (${(await rowsOf(A.page)).join()})`);
  await A.page.click('.g-friends__row[data-friend="Wrench"] [data-fr="unblock"]');
  await waitFriendsStatus(A.page, /unblocked/);
  check((await rowsOf(A.page)).length === 0 && ((await friendsApi(wToken, '')).body.friends ?? []).length === 0, 'unblocked in the panel: the dropped request stays dropped');
  // Wrench asks again (the decline's cooldown binds only A); A accepts: friends on both sides.
  await W.page.fill('.g-friends [data-f="friend-name"]', 'Ace Pilot');
  await W.page.click('.g-friends [data-fr="send"]');
  await waitFriendsStatus(W.page, /Request sent/);
  await A.page.click('.g-friends [data-fr="close"]');
  await openMenu(A.page, 'friends');
  await A.page.waitForSelector('.g-friends__row[data-friend="Wrench"] [data-fr="accept"]', { timeout: 10000 });
  check((await A.page.textContent('.g-acct__badge').catch(() => null)) === '1', 'the account chip shows a badge for the request waiting for A');
  await A.page.click('.g-friends__row[data-friend="Wrench"] [data-fr="accept"]');
  await waitFriendsStatus(A.page, /friends now/);
  check((await rowsOf(A.page)).join() === 'Wrench:' && (await friendRowsOf(A.page)).join() === 'Wrench:', `A accepts Wrench: friends (${(await rowsOf(A.page)).join()})`);
  check(!(await A.page.$('.g-acct__badge')), 'accepted: the badge is gone');
  await W.page.click('.g-friends [data-fr="close"]');
  await openMenu(W.page, 'friends');
  await W.page.waitForSelector('.g-friends__row[data-friend="Ace Pilot"]', { timeout: 10000 });
  check((await rowsOf(W.page)).join() === 'Ace Pilot:' && (await friendRowsOf(W.page)).join() === 'Ace Pilot:', 'Wrench sees Ace Pilot as a friend');
  // Who can send requests: the switch is kept.
  await W.page.click('.g-friends [data-fr="requests"][data-id="nobody"]');
  await waitFriendsStatus(W.page, /Nobody/);
  await W.page.click('.g-friends [data-fr="close"]');
  await openMenu(W.page, 'friends');
  await W.page.waitForSelector('.g-friends [data-fr="requests"][data-id="nobody"].is-active', { timeout: 10000 }).catch(() => {});
  check(await W.page.isVisible('.g-friends [data-fr="requests"][data-id="nobody"].is-active'), '"Who can send you requests: Nobody" is kept');
  await W.page.click('.g-friends [data-fr="requests"][data-id="everyone"]');
  await waitFriendsStatus(W.page, /Everyone/);
  await W.page.keyboard.press('Escape');
  check(!(await W.page.isVisible('.g-friends')), 'Esc closes the Friends panel');
  await A.page.click('.g-friends [data-fr="close"]');

  // ---------------------------------------------------------------- presence and privacy (#124)
  console.log('presence and privacy (#124): a friend in the garage, Appear offline within 2 s, practising, the switches kept');
  const presenceOf = (page, name) => page.$eval(`.g-friends__row[data-friend="${name}"] .g-friends__presence`, (e) => `${e.dataset.presence}:${e.textContent}`).catch(() => null);
  const waitPresence = (page, name, state, timeout = 10000) => page.waitForSelector(`.g-friends__row[data-friend="${name}"] [data-presence="${state}"]`, { timeout }).then(() => true, () => false);
  // Wrench signed in on a page that never typed this server's join code, which every socket needs
  // (the garage's too): its garage socket waits for one, as if typed in the online panel now.
  await W.page.evaluate((c) => localStorage.setItem('boltyard.joinCode', c), CODE);
  await openMenu(A.page, 'friends');
  await A.page.waitForSelector('.g-friends__row[data-friend="Wrench"]', { timeout: 10000 });
  // Both signed in with a friend: each garage keeps its socket open, and Wrench shows in the garage.
  check(await waitPresence(A.page, 'Wrench', 'garage'), `A sees Wrench in the garage (${await presenceOf(A.page, 'Wrench')})`);
  check(/1 online/.test((await A.page.textContent('.g-friends__online').catch(() => '')) ?? ''), 'the Friends header counts 1 online');
  // Appear offline: A's screen says offline within 2 s of Wrench's click, while Wrench stays connected.
  await openMenu(W.page, 'friends');
  await W.page.waitForSelector('.g-friends [data-fr="showOnline"][data-id="nobody"]', { timeout: 10000 });
  let t0 = Date.now();
  await W.page.click('.g-friends [data-fr="showOnline"][data-id="nobody"]');
  const hidden = await waitPresence(A.page, 'Wrench', 'offline', 5000);
  const hideMs = Date.now() - t0;
  check(hidden && hideMs <= 2000, `Appear offline: A sees Wrench offline ${hideMs} ms after the click (≤ 2000)`);
  await waitFriendsStatus(W.page, /appear offline/);
  check(await W.page.isVisible('.g-friends [data-fr="showOnline"][data-id="nobody"].is-active'), 'Wrench\'s panel shows "Appear offline" chosen');
  check((await waitPresence(W.page, 'Ace Pilot', 'garage')), 'appearing offline, Wrench still sees A in the garage');
  // The switches are kept: closed and opened again (read from the server).
  await W.page.click('.g-friends [data-fr="invites"][data-id="nobody"]');
  await waitFriendsStatus(W.page, /Nobody can invite/);
  await W.page.click('.g-friends [data-fr="close"]');
  await openMenu(W.page, 'friends');
  await W.page.waitForSelector('.g-friends [data-fr="showOnline"][data-id="nobody"].is-active', { timeout: 10000 }).catch(() => {});
  check((await W.page.isVisible('.g-friends [data-fr="showOnline"][data-id="nobody"].is-active')) && (await W.page.isVisible('.g-friends [data-fr="invites"][data-id="nobody"].is-active')), '"Appear offline" and "invite: Nobody" are kept');
  const wSettings = (await friendsApi(wToken, '')).body.settings;
  check(wSettings?.showOnline === 'nobody' && wSettings?.invites === 'nobody' && wSettings?.requests === 'everyone', `the server keeps Wrench's switches: ${JSON.stringify(wSettings)}`);
  // Visible again: back on A's screen within 2 s.
  t0 = Date.now();
  await W.page.click('.g-friends [data-fr="showOnline"][data-id="friends"]');
  const back = await waitPresence(A.page, 'Wrench', 'garage', 5000);
  const backMs = Date.now() - t0;
  check(back && backMs <= 2000, `visible again: A sees Wrench in the garage ${backMs} ms after the click (≤ 2000)`);
  await W.page.click('.g-friends [data-fr="invites"][data-id="friends"]');
  await waitFriendsStatus(W.page, /can invite you/);
  // What the server cannot see comes from the browser: Wrench practising (setPractice, as an offline battle or the Test Yard sets it).
  await W.page.evaluate(() => window.__game.game.party.setPractice(true));
  check(await waitPresence(A.page, 'Wrench', 'practice', 5000), `the browser's status reaches A: ${await presenceOf(A.page, 'Wrench')}`);
  if (shots) await shot(A.page, 'friends-presence.png');
  await W.page.evaluate(() => window.__game.game.party.setPractice(false));
  // A chooses who can invite them: in the download of A's data below.
  await A.page.click('.g-friends [data-fr="invites"][data-id="nobody"]');
  await waitFriendsStatus(A.page, /Nobody can invite/);
  await A.page.click('.g-friends [data-fr="close"]');
  await W.page.click('.g-friends [data-fr="close"]');

  // ---------------------------------------------------------------- invites and joining a friend (#125)
  console.log('invites (#125): a dropped invite, a toast and title badge in a hidden tab, "Invite expired", Party up and Join from the toast, Join from the Friends panel (party, then a listed lobby)');
  const toasts = (page) => page.$$eval('.inv-toast', (els) => els.map((e) => `${e.dataset.state}:${e.querySelector('.inv-toast__text')?.textContent ?? ''}`)).catch(() => []);
  const waitToast = (page, state, re, timeout = 10000) =>
    page.waitForFunction(([s, src]) => [...document.querySelectorAll(`.inv-toast[data-state="${s}"] .inv-toast__text`)].some((e) => new RegExp(src).test(e.textContent ?? '')), [state, re.source], { timeout }).then(() => true, () => false);
  const partyOf = (page) => page.evaluate(() => (window.__game.game.party.view?.members ?? []).map((m) => m.name).join());
  const waitParty = (page, names, timeout = 10000) => page.waitForFunction((n) => (window.__game.game.party.view?.members ?? []).map((m) => m.name).join() === n, names, { timeout }).then(() => true, () => false);
  const hideTab = (page, hidden) =>
    page.evaluate((h) => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (h ? 'hidden' : 'visible') });
      document.dispatchEvent(new Event('visibilitychange'));
    }, hidden);
  // A takes no invites (set above): Wrench's invite reads as sent and never reaches A.
  await openMenu(W.page, 'friends');
  await W.page.waitForSelector('.g-friends__row[data-friend="Ace Pilot"] [data-fr="invite"]', { timeout: 10000 });
  await W.page.click('.g-friends__row[data-friend="Ace Pilot"] [data-fr="invite"]');
  await waitFriendsStatus(W.page, /Invite sent/);
  check(/Invite sent to Ace Pilot/.test(await friendsStatus(W.page)), `an invite to a pilot taking none reads as sent ("${await friendsStatus(W.page)}")`);
  await sleep(2500);
  check((await toasts(A.page)).length === 0, `A (invite: Nobody) never sees Wrench's invite (${(await toasts(A.page)).join(' | ')})`);
  await W.page.click('.g-friends [data-fr="close"]');
  await W.page.evaluate(() => window.__game.game.party.leave());
  // A's invite from the Friends panel: a toast in Wrench's hidden tab, with the title badge.
  await hideTab(W.page, true);
  await openMenu(A.page, 'friends');
  await A.page.waitForSelector('.g-friends__row[data-friend="Wrench"] [data-fr="invite"]:not([disabled])', { timeout: 10000 });
  await A.page.click('.g-friends__row[data-friend="Wrench"] [data-fr="invite"]');
  await waitFriendsStatus(A.page, /Invite sent/);
  check(/Invite sent to Wrench/.test(await friendsStatus(A.page)), `A's invite from the Friends panel is sent ("${await friendsStatus(A.page)}")`);
  const invitedAt = Date.now();
  check(await waitToast(W.page, 'live', /^Ace Pilot invites you to their party \(1\/5\)$/), `Wrench gets a toast with Join / Dismiss (${(await toasts(W.page)).join(' | ')})`);
  check((await W.page.isVisible('.inv-toast[data-state="live"] [data-inv="join"]')) && (await W.page.isVisible('.inv-toast[data-state="live"] [data-inv="dismiss"]')), 'the toast has Join and Dismiss');
  const badge = await W.page.title();
  check(badge === '(1) Party invite · BOLTYARD', `the hidden tab's title shows the invite: "${badge}"`);
  if (shots) await shot(W.page, 'invite-toast.png');
  await hideTab(W.page, false);
  check((await W.page.title()) === 'BOLTYARD', `back on the tab the title is plain again ("${await W.page.title()}")`);
  await A.page.click('.g-friends [data-fr="close"]');
  // Not answered within 60 s: "Invite expired".
  const expired = await waitToast(W.page, 'over', /^Invite expired$/, 75000);
  const expiredAfter = Math.round((Date.now() - invitedAt) / 1000);
  check(expired && expiredAfter >= 58, `an unanswered invite reads "Invite expired" after ${expiredAfter} s (${(await toasts(W.page)).join(' | ')})`);
  // Party up on A's results screen (an online battle's, drawn from a hand-made result): only by
  // Wrench, a signed-in teammate who is a friend; not by a signed-in stranger, a bot or an enemy.
  const resultRow = (id, name, team, extra = {}) => ({ id, name, team, level: 3, rank: 2, kills: 1, damage: 200, alive: true, isMe: false, mvp: false, bot: false, ...extra });
  await A.page.evaluate((rows) => window.__game.game.showResults({ outcome: 'win', winner: 'red', reason: 'elimination', myTeam: 'red', modeName: 'Team Deathmatch', mapName: 'Foundry', rows, durationSec: 120, accuracy: 0.4, myKills: 1, myDamage: 300, reward: null, testYard: false }), [
    resultRow(1, 'Ace Pilot', 'red', { isMe: true, verified: true }),
    resultRow(2, 'Wrench', 'red', { verified: true }),
    resultRow(3, 'Stranger', 'red', { verified: true }),
    resultRow(4, 'Bolt-B2', 'red', { bot: true }),
    resultRow(5, 'Rival', 'blue', { verified: true }),
  ]);
  await A.page.waitForSelector('.g-results .g-res__partyup', { timeout: 10000 }).catch(() => {});
  const ups = await A.page.$$eval('.g-res__partyup', (els) => els.map((e) => e.closest('.g-res__row')?.querySelector('.g-res__name')?.textContent?.replace('Party up', '').trim()));
  check(ups.join() === 'Wrench', `Party up shows by friends among signed-in teammates only (${ups.join() || 'none'})`);
  if (shots) await shot(A.page, 'results-party-up.png');
  await A.page.click('.g-res__partyup');
  check(await waitToast(W.page, 'live', /^Ace Pilot invites you to their party/), `Party up reaches Wrench as an invite (${(await toasts(W.page)).join(' | ')})`);
  await W.page.click('.inv-toast[data-state="live"] [data-inv="join"]');
  check((await waitParty(W.page, 'Ace Pilot,Wrench')) && (await waitParty(A.page, 'Ace Pilot,Wrench')), `Wrench's Join puts him in A's party (Wrench: ${await partyOf(W.page)}; A: ${await partyOf(A.page)})`);
  await A.page.click('.g-results [data-choice="continue"]').catch(() => {});
  // Join from the Friends panel: A in a party of one, open to friends; Wrench's Join seats him in it.
  await W.page.evaluate(() => window.__game.game.party.leave());
  await waitParty(W.page, '');
  await openMenu(W.page, 'friends');
  const joinBtn = '.g-friends__row[data-friend="Ace Pilot"] [data-fr="join"]';
  check(await W.page.waitForSelector(joinBtn, { timeout: 10000 }).then(() => true, () => false), 'Wrench sees Join on A (an open party with a free slot)');
  await W.page.click(joinBtn);
  check(await waitParty(W.page, 'Ace Pilot,Wrench'), `Join from the Friends panel seats Wrench in A's party (${await partyOf(W.page)})`);
  await W.page.click('.g-friends [data-fr="close"]').catch(() => {});
  // A alone in a listed custom lobby: Wrench's Join seats him in that lobby.
  await W.page.evaluate(() => window.__game.game.party.leave());
  await A.page.evaluate(() => window.__game.game.party.leave());
  await waitParty(A.page, '');
  await A.page.evaluate(() => window.__game.game.openOnline(true, { kind: 'browse' }));
  await A.page.click('[data-net="create"]', { timeout: 30000 });
  await A.page.waitForSelector('.net-code-chip b', { timeout: 15000 });
  await A.page.click('[data-net="set"][data-k="listed"][data-v="1"]').catch(() => {});
  const lobbyRoom = (await A.page.textContent('.net-code-chip b'))?.trim();
  await openMenu(W.page, 'friends');
  const roomBtn = '.g-friends__row[data-friend="Ace Pilot"] [data-fr="joinroom"]';
  check(await W.page.waitForSelector(roomBtn, { timeout: 10000 }).then(() => true, () => false), `Wrench sees Join on A alone in a listed lobby (${await presenceOf(W.page, 'Ace Pilot')})`);
  await W.page.click(roomBtn).catch(() => {});
  const inLobby = await W.page.waitForFunction((code) => document.querySelector('.net-code-chip b')?.textContent?.trim() === code, lobbyRoom, { timeout: 15000 }).then(() => true, () => false);
  check(inLobby, `Join from the Friends panel seats Wrench in A's lobby ${lobbyRoom}`);
  if (shots) await shot(W.page, 'join-friend-lobby.png');
  // Issue #35: Profile on a signed-in pilot's lobby seat opens their pilot card over the lobby; Esc closes only the card.
  if (inLobby) {
    const seatBtn = '.net-lobby__player:not(.is-you) [data-net="pilot"]';
    const hasProfile = await A.page.waitForSelector(seatBtn, { timeout: 10000 }).then(() => true, () => false);
    if (hasProfile) await A.page.click(seatBtn);
    const lobbyCard = hasProfile && (await A.page.waitForSelector('.g-pilot [data-pilot-state="full"]', { timeout: 10000 }).then(() => true, () => false));
    check(lobbyCard && (await A.page.textContent('.g-pilot [data-pilot-name]'))?.trim() === 'Wrench', 'a lobby seat\'s Profile opens the pilot\'s card (#35)');
    if (shots && lobbyCard) await shot(A.page, 'pilot-card-lobby.png');
    await A.page.keyboard.press('Escape');
    check(!(await A.page.$('.g-pilot')) && (await A.page.isVisible('.net-code-chip')), 'Esc closes the pilot card and leaves the lobby open');
  }
  for (const p of [W.page, A.page]) {
    await p.click('[data-net="leave"]').catch(() => {});
    await p.evaluate(() => window.__game.game.onlineFlow.close());
  }

  // ---------------------------------------------------------------- pilot page (#35)
  console.log('pilot page (#35): Pilot record switches, the card from results and a friend row, the showcase painted, private, guests');
  const pilotApi = (token, name) => fetch(`${base}/api/pilot/${encodeURIComponent(name)}`, token ? { headers: { authorization: `Bearer ${token}` } } : {}).then(async (r) => ({ status: r.status, body: await r.json() }));
  const cardState = (page) => page.waitForSelector('.g-pilot [data-pilot-state]:not([data-pilot-state="loading"])', { timeout: 10000 }).then((e) => e.getAttribute('data-pilot-state'), () => null);
  const GREEN = '#22dd44';
  {
    // Wrench paints his robot green and keeps "The robot I fly" as the showcase.
    await apply(W.page, { op: 'paint', slot: 0, key: 'all', color: GREEN });
    await waitSaved(W.page).catch(() => {});
    // Wrench's Pilot record: the switches, read from the server (Everyone by default).
    await W.page.evaluate(() => window.__game.game.garage.show('stats'));
    const sw = await W.page.waitForSelector('[data-pilot-page="everyone"]', { timeout: 10000 }).then(() => true, () => false);
    check(sw && /Pilot record/.test((await W.page.textContent('.g-sub .by-tab.is-active').catch(() => '')) ?? ''), 'a signed-in pilot\'s Pilot record shows "Show my pilot page to: Everyone" and the showcase choice');
    if (shots) await shot(W.page, 'pilot-record.png');
    // A opens Wrench's card from a hand-made online results screen: signed-in names are buttons, a bot's is not; a name with no account has no page.
    const row = (id, name, team, extra = {}) => ({ id, name, team, level: 3, rank: 2, kills: 1, damage: 200, alive: true, isMe: false, mvp: false, bot: false, ...extra });
    await A.page.evaluate((rows) => window.__game.game.showResults({ outcome: 'win', winner: 'red', reason: 'elimination', myTeam: 'red', modeName: 'Team Deathmatch', mapName: 'Foundry', rows, durationSec: 120, accuracy: 0.4, myKills: 1, myDamage: 300, reward: null, testYard: false }), [
      row(1, 'Ace Pilot', 'red', { isMe: true, verified: true }),
      row(2, 'Wrench', 'red', { verified: true }),
      row(3, 'Bolt-B2', 'red', { bot: true }),
      row(4, 'Nobody Here', 'blue', { verified: true }),
    ]);
    const names = await A.page.$$eval('.g-results [data-view-pilot]', (els) => els.map((e) => e.dataset.viewPilot).sort());
    check(names.join() === 'Nobody Here,Wrench', `results: other signed-in pilots' names open their card, not yours or a bot's (${names.join()})`);
    await A.page.click('.g-results [data-view-pilot="Wrench"]');
    check((await cardState(A.page)) === 'full', 'results → Wrench\'s card shows his whole page');
    const card = await A.page.evaluate(() => ({ title: document.querySelector('.g-pilot__title')?.textContent?.replace(/\s+/g, ' ').trim(), stats: document.querySelectorAll('.g-pilot .g-statcard').length, joined: document.querySelector('.g-pilot__facts')?.textContent ?? '' }));
    check(/Wrench/.test(card.title ?? '') && /Level \d+/.test(card.title ?? '') && /Friend/.test(card.title ?? '') && card.stats >= 8 && /Pilot since \d{4}-\d{2}-\d{2}/.test(card.joined), `the card has name, level, the friend mark, joined day and stats (${card.title}; ${card.stats} cards)`);
    // The showcase: the server's loadout carries Wrench's paint, and the picture is green where his paint is.
    const page35 = await pilotApi(aToken, 'Wrench');
    check(page35.body.pilot?.showcase?.paint?.all === GREEN && page35.body.pilot.showcase.name === '' && !page35.body.pilot.showcase.upgrades, `the showcase is Wrench's robot with his paint only (${JSON.stringify(page35.body.pilot?.showcase?.paint)})`);
    const green = await A.page.evaluate(async () => {
      const img = document.querySelector('.g-pilot [data-pilot-showcase]');
      if (!img) return -1;
      await img.decode().catch(() => {});
      const c = document.createElement('canvas');
      c.width = img.naturalWidth;
      c.height = img.naturalHeight;
      const g = c.getContext('2d');
      g.drawImage(img, 0, 0);
      const d = g.getImageData(0, 0, c.width, c.height).data;
      let opaque = 0;
      let greenish = 0;
      for (let i = 0; i < d.length; i += 4) {
        if (d[i + 3] < 200) continue;
        opaque++;
        if (d[i + 1] > d[i] + 40 && d[i + 1] > d[i + 2] + 40) greenish++;
      }
      return opaque ? greenish / opaque : 0;
    });
    check(green > 0.15, `the showcase picture is painted (green share of the robot ${(green * 100).toFixed(0)}%, want > 15%)`);
    if (shots) await shot(A.page, 'pilot-card-results.png');
    check(!JSON.stringify(page35.body).match(/token|pilotCode|codeHash|"ip"|"room"/i), 'the page carries no token, code, address or room');
    await A.page.keyboard.press('Escape');
    check(!(await A.page.$('.g-pilot')) && (await A.page.isVisible('.g-results')), 'Esc closes the card and leaves the results open');
    await A.page.click('.g-results [data-view-pilot="Nobody Here"]');
    check((await cardState(A.page)) === 'missing', 'a name with no pilot account has no page ("guests have none")');
    await A.page.click('.g-pilot [data-pc="close"]');
    await A.page.click('.g-results [data-choice="continue"]').catch(() => {});
    // Wrench makes his page private in the Pilot record: A's card, from the friend row, shows name and level only.
    await W.page.click('[data-ps="visibility"][data-v="nobody"]');
    await W.page.waitForSelector('[data-pilot-page="nobody"]', { timeout: 10000 }).catch(() => {});
    // "View my page" shows Wrench his page as other pilots see it: private, so name and level only.
    await W.page.click('[data-ps="view"]');
    const ownState = await cardState(W.page);
    check(ownState === 'private' && !!(await W.page.$('.g-pilot [data-pilot-as="others"]')), `View my page shows the page as others see it (${ownState})`);
    await W.page.keyboard.press('Escape');
    await openMenu(A.page, 'friends');
    const profileBtn = '.g-friends__row[data-friend="Wrench"] [data-fr="profile"]';
    await A.page.waitForSelector(profileBtn, { timeout: 10000 }).catch(() => {});
    await A.page.click(profileBtn).catch(() => {});
    const privateState = await cardState(A.page);
    check(privateState === 'private' && /Level \d+/.test((await A.page.textContent('.g-pilot__title').catch(() => '')) ?? '') && !(await A.page.$('.g-pilot .g-statcard')), `a friend row's Profile opens the card; a private page shows only name and level (${privateState})`);
    if (shots) await shot(A.page, 'pilot-card-private.png');
    await A.page.keyboard.press('Escape');
    check(await A.page.isVisible('.g-friends'), 'Esc on the card leaves the Friends panel open');
    await A.page.click('.g-friends [data-fr="close"]');
    check((await pilotApi(wToken, 'Wrench')).body.pilot?.settings?.visibility === 'nobody', 'the server keeps Wrench\'s "Nobody"');
    await W.page.click('[data-ps="visibility"][data-v="everyone"]');
    await W.page.waitForSelector('[data-pilot-page="everyone"]', { timeout: 10000 }).catch(() => {});
    // Not signed in: name and level only, over HTTP and in a guest's card; a guest's Pilot record keeps the local totals with the hint.
    const anon = await pilotApi(null, 'Wrench');
    check(anon.status === 200 && JSON.stringify(Object.keys(anon.body.pilot ?? {}).sort()) === JSON.stringify(['full', 'hidden', 'level', 'name', 'relation']), `not signed in, a page is name and level only (${JSON.stringify(anon.body.pilot)})`);
    const G2 = await newPage('G2');
    await G2.page.evaluate(() => window.__game.game.garage.show('stats'));
    await G2.page.waitForFunction(() => /Make a pilot account/.test(document.querySelector('[data-matches="none"]')?.textContent ?? ''), null, { timeout: 10000 }).catch(() => {});
    const hint = await G2.page.textContent('[data-matches="none"]').catch(() => '');
    check(/Make a pilot account/.test(hint ?? '') && !(await G2.page.$('[data-pilot-page]')), `a guest's Pilot record: local totals and "Make a pilot account…" (${(hint ?? '').slice(0, 60)})`);
    await G2.page.evaluate(() => window.__game.game.pilotCard.open('Wrench'));
    check((await cardState(G2.page)) === 'sign-in', 'a guest opening a card is asked to sign in for more');
    if (G2.page.errors.length) failures.push(`console issues:\n  ${G2.page.errors.join('\n  ')}`);
    await G2.ctx.close();
    await W.page.evaluate(() => window.__game.game.garage.show('hub'));
  }

  // ---------------------------------------------------------------- account settings (#33)
  console.log('account settings (#33): rename, download my data, new pilot code, sign out all devices, delete');
  const D = await newPage('D');
  await openMenu(D.page, 'login');
  await D.page.fill('.g-acctdlg [data-f="name"]', 'Ace Pilot');
  await D.page.fill('.g-acctdlg [data-f="code"]', newCode ?? '');
  await D.page.click('.g-acctdlg [data-dlg="ok"]');
  await D.page.waitForFunction(() => window.__game.account.signedIn, null, { timeout: 10000 }).catch(() => {});
  await waitSaved(D.page).catch(() => {});
  const stored = await D.page.evaluate(() => ({ account: JSON.parse(localStorage.getItem('boltyard.account') ?? '{}'), proofs: JSON.parse(localStorage.getItem('boltyard.deviceProofs') ?? '{}') }));
  check(stored.account.token && !('pilotCode' in stored.account) && typeof stored.proofs['ace pilot'] === 'string', 'a sign-in keeps the token and a device proof, not the pilot code');
  // Rename in the Account panel (A signed in a moment ago: no code needed).
  await openMenu(A.page, 'settings');
  await A.page.waitForSelector('.g-acctset [data-f="name"]');
  await A.page.fill('.g-acctset [data-f="name"]', 'Ace Racer');
  await A.page.click('.g-acctset [data-set="rename"]');
  await A.page.waitForFunction(() => window.__game.account.name === 'Ace Racer', null, { timeout: 10000 }).catch(() => {});
  a = await acct(A.page);
  check(a.name === 'Ace Racer' && a.pilot === 'Ace Racer' && /Ace Racer/.test(a.chip ?? ''), `renamed in the Account panel: "${a.name}", pilot "${a.pilot}", chip "${a.chip}"`);
  await A.page.fill('.g-acctset [data-f="name"]', 'Ace Third');
  await A.page.click('.g-acctset [data-set="rename"]');
  await A.page.waitForFunction(() => /30 days/.test(document.querySelector('.g-acctset__status')?.textContent ?? ''), null, { timeout: 10000 }).catch(() => {});
  const again = await A.page.textContent('.g-acctset__status');
  check(/once every 30 days — next in \d+ days/.test(again ?? ''), `a second rename is refused with the wait: "${again}"`);
  await apply(D.page, { op: 'select', slot: 0 });
  await waitSaved(D.page).catch(() => {});
  check((await acct(D.page)).name === 'Ace Racer', 'the other device follows the new name on its next save');
  // Download my data: a JSON file with the account, nothing secret.
  const [download] = await Promise.all([A.page.waitForEvent('download', { timeout: 10000 }), A.page.click('.g-acctset [data-set="export"]')]);
  const exportPath = join(dataDir, '..', `${dataDir.split(/[\\/]/).pop()}-export.json`);
  await download.saveAs(exportPath);
  const exportText = readFileSync(exportPath, 'utf8');
  rmSync(exportPath, { force: true });
  const exported = JSON.parse(exportText);
  const tokenNow = await A.page.evaluate(() => JSON.parse(localStorage.getItem('boltyard.account')).token);
  check(/^boltyard-Ace-Racer-\d{4}-\d{2}-\d{2}\.json$/.test(download.suggestedFilename()) && exported.account?.name === 'Ace Racer' && exported.account.profile?.credits === a.credits && Array.isArray(exported.account.sessions) && exported.about && exported.moderation, `download my data: ${download.suggestedFilename()} with the account, its sessions, notes and moderation part`);
  check(![newCode, (newCode ?? '').replace(/-/g, ''), tokenNow, 'codeHash', 'codeSalt', '"hash"'].some((s) => s && exportText.includes(s)), 'the export holds no pilot code, hash or token');
  check((exported.friends?.friendships ?? []).some((f) => f.pilot === 'Wrench' && f.state === 'accepted'), `download my data lists the friends (#123): ${JSON.stringify(exported.friends?.friendships ?? null)}`);
  check(JSON.stringify(exported.friends?.settings) === JSON.stringify({ showOnline: 'friends', invites: 'nobody', requests: 'everyone' }), `download my data holds the three privacy switches (#124): ${JSON.stringify(exported.friends?.settings ?? null)}`);
  check(exported.pilotPage && exported.pilotPage.visibility === 'everyone' && exported.pilotPage.showcase === null && typeof exported.about?.pilotPage === 'string', `download my data holds the pilot page switches (#35): ${JSON.stringify(exported.pilotPage ?? null)}`);
  // New pilot code (the current code typed): shown once; the other device is signed out at its next request; the old code fails.
  await A.page.fill('.g-acctset [data-f="code"]', newCode ?? '');
  await A.page.click('.g-acctset [data-set="newcode"]');
  await A.page.waitForSelector('.g-acctcode__value', { timeout: 10000 });
  const code3 = await A.page.inputValue('.g-acctcode__value');
  check(/^[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}$/.test(code3) && code3 !== newCode, `new pilot code shown once: ${code3.slice(0, 4)}-****-****`);
  await A.page.click('[data-dlg="done"]');
  check(!(await A.page.evaluate(() => localStorage.getItem('boltyard.account') ?? '')).includes(code3.slice(5)), 'the new code is not kept in the browser');
  await apply(D.page, { op: 'select', slot: 0 });
  await D.page.waitForFunction(() => window.__game.account.state === 'signed-out', null, { timeout: 10000 }).catch(() => {});
  check((await acct(D.page)).state === 'signed-out', 'the other device is signed out at its next request');
  const loginApi = (name, code) => fetch(`${base}/api/account/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, pilotCode: code }) });
  check((await loginApi('Ace Racer', newCode)).status === 401, 'the old code no longer signs in');
  await apply(A.page, { op: 'select', slot: 0 });
  await waitSaved(A.page).catch(() => {});
  check((await acct(A.page)).state === 'saved', 'this device keeps saving with its fresh token');
  // Sign out all devices: this browser too.
  await openMenu(A.page, 'settings');
  await A.page.click('.g-acctset [data-set="logoutall"]');
  await A.page.waitForSelector('.g-modal [data-m="ok"]');
  await A.page.click('.g-modal [data-m="ok"]');
  await A.page.waitForFunction(() => window.__game.account.state === 'guest', null, { timeout: 10000 }).catch(() => {});
  check((await acct(A.page)).state === 'guest', 'sign out all devices signs this browser out too');
  // Delete: sign in (fresh: no code needed), type the name, delete.
  await openMenu(A.page, 'login');
  await A.page.fill('.g-acctdlg [data-f="name"]', 'Ace Racer');
  await A.page.fill('.g-acctdlg [data-f="code"]', code3);
  await A.page.click('.g-acctdlg [data-dlg="ok"]');
  await A.page.waitForFunction(() => window.__game.account.signedIn, null, { timeout: 10000 }).catch(() => {});
  await openMenu(A.page, 'settings');
  await A.page.waitForSelector('.g-acctset [data-f="confirm"]');
  await A.page.fill('.g-acctset [data-f="confirm"]', 'Ace Pilot');
  await A.page.click('.g-acctset [data-set="delete"]');
  await A.page.waitForFunction(() => /exactly/.test(document.querySelector('.g-acctset__status')?.textContent ?? ''), null, { timeout: 10000 }).catch(() => {});
  check(/exactly/.test((await A.page.textContent('.g-acctset__status')) ?? ''), 'delete refuses a name that is not the pilot\'s');
  await A.page.fill('.g-acctset [data-f="confirm"]', 'ace racer');
  await A.page.click('.g-acctset [data-set="delete"]');
  await A.page.waitForFunction(() => window.__game.account.state === 'guest', null, { timeout: 10000 }).catch(() => {});
  a = await acct(A.page);
  check(a.state === 'guest' && /Guest/.test(a.chip ?? ''), `deleted from the Account panel: A is a guest (chip "${a.chip}")`);
  check((await loginApi('Ace Racer', code3)).status === 401, 'the deleted account no longer signs in');
  const listed = admin('list');
  check(/\(deleted\) Ace Racer/.test(listed) && !listed.includes(code3), 'accounts list shows the deleted account (kept 7 days for an undo), no code');
  check(server.log.some((l) => /Ace Racer deleted their account/.test(l)) && !server.log.some((l) => l.includes(code3) || l.includes(newCode ?? '-')), 'server log: the delete is logged, no pilot code');
  // Issue #123: the deleted pilot leaves Wrench's friends list at once; accounts undelete brings them back.
  const wFriends = async () => ((await friendsApi(wToken, '')).body.friends ?? []).map((f) => `${f.name}:${f.state}`).join();
  check((await wFriends()) === '', `deleting the account removes the pilot from friends' lists at once (Wrench's list: "${await wFriends()}")`);
  check(/Ace Racer is back/.test(admin('undelete', 'Ace Racer')), 'accounts undelete brings Ace Racer back');
  await sleep(11000);
  check((await wFriends()) === 'Ace Racer:accepted', `…and with it the friendship (Wrench's list: "${await wFriends()}")`);
  if (W.page.errors.length) failures.push(`console issues:\n  ${W.page.errors.join('\n  ')}`);
  await W.ctx.close();
  if (D.page.errors.length) failures.push(`console issues:\n  ${D.page.errors.join('\n  ')}`);
  await D.ctx.close();

  // ---------------------------------------------------------------- links to the notice (#43)
  console.log('links to the privacy notice and terms');
  const L = await newPage('L');
  await L.page.click('[data-action="settings"]');
  check(await L.page.isVisible('.g-settings .g-legal a[href="/privacy"]') && (await L.page.isVisible('.g-settings .g-legal a[href="/terms"]')), 'Settings footer links the notice and the terms');
  await L.page.click('.g-settings [data-m="close"]');
  await L.page.click('[data-action="play"]');
  await L.page.click('[data-play="lobbies"]');
  await L.page.waitForSelector('.net-view:not([hidden]) .net-legal a[href="/privacy"]', { timeout: 10000 }).catch(() => {});
  check(await L.page.isVisible('.net-legal a[href="/privacy"]'), 'Online panel links the notice');
  await L.page.keyboard.press('Escape');
  // The notice itself in Chrome: it renders under the CSP without a console error.
  const P = await L.ctx.newPage();
  const noticeErrors = [];
  P.on('console', (m) => (m.type() === 'error' || m.type() === 'warning') && noticeErrors.push(m.text()));
  await P.goto(`${base}/privacy`);
  const h1 = await P.textContent('h1');
  check(/Privacy notice/.test(h1 ?? '') && noticeErrors.length === 0, `/privacy renders in Chrome without console errors ("${h1}", ${noticeErrors.length} errors${noticeErrors.length ? `: ${noticeErrors.join(' | ')}` : ''})`);
  if (shots) await P.screenshot({ path: join(outDir, 'privacy-notice.png'), fullPage: true });
  await P.close();
  if (L.page.errors.length) failures.push(`console issues:\n  ${L.page.errors.join('\n  ')}`);
  await L.ctx.close();

  for (const p of [A.page, B.page]) if (p.errors.length) failures.push(`console issues:\n  ${p.errors.join('\n  ')}`);

  // ---------------------------------------------------------------- the server's own log (LOG_DIR)
  console.log('LOG_DIR: a second server writes its own rotated log (under the same permission flags + logs/)');
  {
    const logDir = join(dataDir, '..', `${dataDir.split(/[\\/]/).pop()}-logs`);
    mkdirSync(logDir, { recursive: true });
    const logPort = await freePort();
    const perm = usePermission ? [`--allow-fs-read=${logDir}/*`, `--allow-fs-write=${logDir}/*`] : [];
    const a = nodeArgs();
    const p = spawn(process.execPath, [...a.slice(0, -1), ...perm, a[a.length - 1]], { env: { ...env, PORT: String(logPort), LOG_DIR: logDir, LOG_DAYS: '10' }, stdio: ['ignore', 'pipe', 'pipe'] });
    const out = [];
    p.stdout.on('data', (d) => out.push(String(d)));
    p.stderr.on('data', (d) => out.push(String(d)));
    const logFile = join(logDir, 'server.log');
    let text = '';
    for (let i = 0; i < 100 && !text.includes('[boltyard] serving'); i++) {
      await sleep(100);
      try {
        text = readFileSync(logFile, 'utf8');
      } catch {
        /* not yet */
      }
    }
    check(text.includes('[boltyard] serving'), `server.log in LOG_DIR holds the start line (console: ${out.join('').trim().replace(logDir, '<logs>').slice(0, 160)})`);
    const n = await (await fetch(`http://localhost:${logPort}/privacy`)).text().catch(() => '');
    check(/Server log<\/td><td>10 days/.test(n), '/privacy: server log kept LOG_DAYS (10) days');
    await stopServer(p);
    rmSync(logDir, { recursive: true, force: true });
  }
  await A.ctx.close();
  await B.ctx.close();

  // ---------------------------------------------------------------- screenshots
  if (shots) {
    for (const vp of [
      { width: 1024, height: 576 },
      { width: 1920, height: 1080 },
    ]) {
      const tag = `${vp.width}x${vp.height}`;
      const S = await newPage(`shots-${tag}`, vp);
      await shot(S.page, `${tag}-guest-hub.png`);
      await S.page.click('.g-acct__chip');
      await shot(S.page, `${tag}-guest-menu.png`);
      await S.page.click('.g-acct__menu [data-acct="create"]');
      await S.page.fill('.g-acctdlg [data-f="name"]', 'x!');
      await shot(S.page, `${tag}-create-dialog.png`);
      await S.page.click('.g-acctdlg [data-tab="login"]');
      await S.page.waitForSelector('.g-acctdlg [data-f="code"]');
      await shot(S.page, `${tag}-signin-dialog.png`);
      await S.page.click('.g-acctdlg [data-tab="create"]');
      await S.page.fill('.g-acctdlg [data-f="name"]', `Pilot ${vp.width}`);
      await S.page.fill('.g-acctdlg [data-f="join"]', CODE);
      await S.page.click('.g-acctdlg [data-dlg="ok"]');
      await S.page.waitForSelector('.g-acctcode__value', { timeout: 15000 });
      await shot(S.page, `${tag}-pilot-code.png`);
      await S.page.click('[data-dlg="done"]');
      await waitSaved(S.page);
      await shot(S.page, `${tag}-signed-in-chip.png`);
      await S.page.click('.g-acct__chip');
      await shot(S.page, `${tag}-signed-in-menu.png`);
      await S.page.keyboard.press('Escape');
      check(!(await S.page.isVisible('.g-acct__menu')), `${tag}: Esc closes the account menu`);
      await openMenu(S.page, 'settings');
      await S.page.waitForSelector('.g-acctset');
      await shot(S.page, `${tag}-account-panel.png`);
      await S.page.keyboard.press('Escape');
      check(!(await S.page.isVisible('.g-acctset')), `${tag}: Esc closes the Account panel`);
      // Issue #123: the Friends panel, with a request waiting (sent by Wrench over the API).
      await friendsApi(wToken, '/request', { name: `Pilot ${vp.width}` });
      await openMenu(S.page, 'friends');
      await S.page.waitForSelector('.g-friends__row', { timeout: 10000 }).catch(() => {});
      await shot(S.page, `${tag}-friends-panel.png`);
      await S.page.keyboard.press('Escape');
      if (S.page.errors.length) failures.push(`console issues:\n  ${S.page.errors.join('\n  ')}`);
      await S.ctx.close();
    }
  }
  const leftovers = readdirSync(dataDir).filter((f) => f.endsWith('.tmp'));
  check(leftovers.length === 0, 'no temp files left in DATA_DIR');
  console.log(failures.length ? `ACCOUNTS CHECK FAILED:\n- ${failures.join('\n- ')}` : 'ACCOUNTS CHECK PASSED');
  exitCode = failures.length ? 1 : 0;
} catch (err) {
  console.log('ACCOUNTS CHECK FAILED:', err);
  if (server?.log) console.log('server log tail:\n  ' + server.log.slice(-15).join('\n  '));
} finally {
  await browser?.close().catch(() => {});
  await stopServer(server);
  rmSync(dataDir, { recursive: true, force: true });
}
process.exit(exitCode);
