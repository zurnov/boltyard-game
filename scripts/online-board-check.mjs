// Online scoreboard check (issue #159): `npm run check:online-board`.
//
// Starts the online server with the mode FORCED (default King of the Yard, `hold`, whose team
// headers change every second: "9/60 points") and a Vite dev server, then opens two headless
// Chrome pages (separate browser profiles, autoplay) that join the same quick-play room. Alpha
// opens the Esc menu and, while the battle goes on under it:
//   - the board's Report and Mute buttons for Bravo, and the board's rows, stay the SAME DOM nodes
//     across several seconds of header, damage and ping changes (the board is patched in place,
//     never rebuilt, nor when the menu around it is redrawn), and the focus put on Report (#65
//     MenuNav) stays on it;
//   - the team headers do change meanwhile (the check would prove nothing otherwise, in hold);
//   - a real click on Report opens the report dialog, a reason sends it, and the feed says so;
// then with the menu closed, Tab's scoreboard rows also stay the same nodes while it is up.
// Passes (exit 0) when all hold and no page logged a console error or warning.
// Usage: node scripts/online-board-check.mjs [--mode=hold] (tdm, batteries, bombs, hold; or --mode=all)
import { chromium } from 'playwright-core';
import { gpuArgs } from './chrome-gpu.ts';
import { scriptArgs } from './scriptArgs.mjs';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { createServer as netServer } from 'node:net';

const args = scriptArgs();
const modes = args.mode === 'all' ? ['hold', 'tdm', 'batteries', 'bombs'] : [args.mode ?? 'hold'];
const out = 'shots/online';
mkdirSync(out, { recursive: true });

const freePort = () =>
  new Promise((res) => {
    const s = netServer();
    s.listen(0, '127.0.0.1', () => {
      const p = s.address().port;
      s.close(() => res(p));
    });
  });

const { createServer } = await import('vite');
const vite = await createServer({ server: { port: 0, strictPort: false, hmr: false, watch: null }, logLevel: 'warn' });
await vite.listen();
const base = vite.resolvedUrls?.local?.[0] ?? `http://localhost:${vite.config.server.port}/`;
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: [...gpuArgs(), '--enable-gpu', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'] });

/** Runs in the page: tags the Esc board's nodes that must survive updates, and focuses Report. */
function tagBoard() {
  const q = (s) => document.querySelector(s);
  const report = q('.g-pause__board [data-action="report"][data-pilot="Bravo"]');
  const mute = q('.g-pause__board [data-action="mute"][data-pilot="Bravo"]');
  const rows = [...document.querySelectorAll('.g-pause__board tbody tr')];
  window.__board159 = { report, mute, rows, headers: [[...document.querySelectorAll('.g-pause__board .tn')].map((e) => e.textContent)] };
  report?.focus();
  // every frame: the headers seen, to prove they changed while the nodes stayed
  const watch = () => {
    const w = window.__board159;
    if (!w || w.done) return;
    const now = [...document.querySelectorAll('.g-pause__board .tn')].map((e) => e.textContent);
    if (now.join('|') !== w.headers.at(-1).join('|')) w.headers.push(now);
    requestAnimationFrame(watch);
  };
  requestAnimationFrame(watch);
  return { report: !!report, mute: !!mute, rows: rows.length };
}

/** Runs in the page: whether the tagged nodes are still the board's. */
function boardSurvived() {
  const w = window.__board159;
  w.done = true;
  const q = (s) => document.querySelector(s);
  return {
    reportKept: !!w.report && w.report.isConnected && w.report === q('.g-pause__board [data-action="report"][data-pilot="Bravo"]'),
    muteKept: !!w.mute && w.mute.isConnected && w.mute === q('.g-pause__board [data-action="mute"][data-pilot="Bravo"]'),
    rowsKept: w.rows.filter((r) => r.isConnected).length,
    rows: w.rows.length,
    focusKept: !!w.report && document.activeElement === w.report,
    headers: w.headers,
  };
}

/** One forced-mode match: the failures found. */
async function checkMode(mode) {
  const failures = [];
  const port = await freePort();
  const serverLog = [];
  const srv = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts', '--port', String(port), '--lobby', '4', '--mode', mode, '--workers', '0'], { stdio: ['ignore', 'pipe', 'pipe'] });
  srv.stdout.on('data', (d) => {
    for (const l of String(d).split('\n').filter(Boolean)) {
      serverLog.push(l);
      console.log(`  [server ${mode}]`, l);
    }
  });
  srv.stderr.on('data', (d) => console.log(`  [server ${mode}:err]`, String(d).trim()));
  const contexts = [];
  try {
    await new Promise((res, rej) => {
      const t = setTimeout(() => rej(new Error('server did not start')), 20000);
      const iv = setInterval(() => {
        if (serverLog.some((l) => l.includes('listening'))) {
          clearTimeout(t);
          clearInterval(iv);
          res();
        }
      }, 100);
    });
    const ws = `ws://127.0.0.1:${port}`;
    const pages = {};
    const errors = {};
    for (const name of ['Alpha', 'Bravo']) {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
      contexts.push(ctx);
      const page = await ctx.newPage();
      errors[name] = [];
      page.on('console', (m) => (m.type() === 'error' || m.type() === 'warning') && errors[name].push(`[${m.type()}] ${m.text()}`));
      page.on('pageerror', (e) => errors[name].push(`[pageerror] ${e.message}`));
      await page.goto(new URL(`/?online=1&lobby=quick&autoplay=1&name=${name}&server=${encodeURIComponent(ws)}`, base).href);
      pages[name] = page;
    }
    const A = pages.Alpha;
    for (const p of Object.values(pages)) await p.waitForFunction(() => window.__game?.state === 'match' && window.__game.world?.mode.phase === 'active', null, { timeout: 90000 });
    const got = await A.evaluate(() => window.__game.world.mode.state.id);
    if (got !== mode) failures.push(`${mode}: the match plays ${got}`);
    await A.evaluate(() => {
      window.__game.game.overlay.hideControls();
      document.querySelector('.g-modecard__ok')?.click();
    });
    // King of the Yard: wait until a team holds the point, so the headers count up under the menu.
    if (mode === 'hold') {
      await A.waitForFunction(() => {
        const s = window.__game.world.mode.state;
        return s.objectives[0]?.state === 'held' && s.objectiveScore.red + s.objectiveScore.blue >= 1;
      }, null, { timeout: 90000 });
    }

    // The Esc menu with its board; Report and Mute on Bravo's row.
    await A.keyboard.press('Escape');
    await A.waitForSelector('.g-pause__board [data-action="report"][data-pilot="Bravo"]', { timeout: 5000 });
    const tagged = await A.evaluate(tagBoard);
    // hold's header moves every second; the other modes' rows move with damage and pings
    await A.waitForTimeout(1500);
    // the menu itself redrawn (as when the robot is destroyed or back): the board element is kept
    await A.evaluate(() => {
      const ov = window.__game.game.overlay;
      ov.setMenu({ ...ov.menu, line: `${ov.menu.line} ` }); // the next battle tick draws it back
    });
    await A.waitForTimeout(mode === 'hold' ? 2000 : 1000);
    const kept = await A.evaluate(boardSurvived);
    console.log(`${mode}: Esc board`, JSON.stringify({ tagged, ...kept, headers: kept.headers.length }), JSON.stringify(kept.headers.slice(0, 4)));
    if (!kept.reportKept) failures.push(`${mode}: the Esc board's Report button was replaced while the menu was open`);
    if (!kept.muteKept) failures.push(`${mode}: the Esc board's Mute button was replaced while the menu was open`);
    if (kept.rowsKept !== kept.rows) failures.push(`${mode}: ${kept.rows - kept.rowsKept} of ${kept.rows} Esc board rows were replaced while the menu was open`);
    if (!kept.focusKept) failures.push(`${mode}: the focus on Report did not survive the board's updates`);
    if (mode === 'hold' && kept.headers.length < 2) failures.push(`${mode}: the team headers never changed in ${3.5} s (nothing was tested): ${JSON.stringify(kept.headers)}`);
    // The board patched for seconds reads exactly as one drawn whole now (Vite serves the page's
    // own modules, so this is the page's code: the same view, through the whole-board markup).
    const fresh = await A.evaluate(async () => {
      const { worldBoardView } = await import('/src/client/ui/hud/Hud.ts');
      const { boardViewHtml } = await import('/src/client/ui/hud/boardView.ts');
      const g = window.__game.game;
      g.syncEscMenu();
      const w = g.world;
      const v = worldBoardView(w, { localId: g.localId, modeName: w.mode.state.id, mapName: w.map.name, ...g.boardOnline(), pilots: g.boardPilots() });
      const el = document.querySelector('.g-pause__board');
      const twin = document.createElement('div');
      twin.innerHTML = boardViewHtml(v);
      // the title names the mode as the menu does; compare the teams
      const cols = (e) => e.querySelector('.board-cols')?.innerHTML ?? '';
      return { same: cols(el) === cols(twin), patched: cols(el).slice(0, 300), whole: cols(twin).slice(0, 300) };
    });
    if (!fresh.same) failures.push(`${mode}: the patched Esc board differs from one drawn whole: ${JSON.stringify(fresh)}`);
    await A.screenshot({ path: `${out}/esc-board-${mode}.png` });

    // A real click on Report (Playwright waits for the button to hold still), then a reason.
    try {
      await A.click('.g-pause__board [data-action="report"][data-pilot="Bravo"]', { timeout: 3000 });
      await A.click('.net-report [data-reason="cheating"]', { timeout: 3000 });
      await A.waitForFunction(() => [...document.querySelectorAll('.feed-row')].some((e) => /report was sent/i.test(e.textContent)), null, { timeout: 5000 });
      console.log(`${mode}: Report from the Esc board was sent`);
    } catch (e) {
      failures.push(`${mode}: reporting from the Esc board failed: ${String(e).split('\n')[0].slice(0, 200)}`);
    }
    // Mute toggles in place: the same button now says Unmute.
    const mute = await A.evaluate(async () => {
      const b = document.querySelector('.g-pause__board [data-action="mute"][data-pilot="Bravo"]');
      b?.click();
      await new Promise((r) => setTimeout(r, 300));
      const now = document.querySelector('.g-pause__board [data-action="mute"][data-pilot="Bravo"]');
      return { same: !!b && b === now, text: now?.textContent ?? null, pressed: now?.getAttribute('aria-pressed') ?? null };
    });
    if (mute.text !== 'Unmute' || mute.pressed !== 'true') failures.push(`${mode}: Mute on the Esc board did not turn into Unmute: ${JSON.stringify(mute)}`);
    await A.click('.g-pause [data-action="resume"]').catch(() => undefined);

    // Tab's scoreboard: its rows stay the same nodes while it is up.
    const tab = await A.evaluate(async () => {
      const g = window.__game.game;
      g.input.scoreboard = true;
      await new Promise((r) => setTimeout(r, 400));
      const rows = [...document.querySelectorAll('.hp.board tbody tr')];
      const heads = [...document.querySelectorAll('.hp.board .tn')];
      await new Promise((r) => setTimeout(r, 2500));
      const res = { rows: rows.length, rowsKept: rows.filter((r) => r.isConnected).length, headsKept: heads.filter((h) => h.isConnected).length, heads: heads.length };
      g.input.scoreboard = false;
      return res;
    });
    console.log(`${mode}: Tab board`, JSON.stringify(tab));
    if (tab.rows < 2) failures.push(`${mode}: the Tab scoreboard showed ${tab.rows} rows`);
    if (tab.rowsKept !== tab.rows || tab.headsKept !== tab.heads) failures.push(`${mode}: the Tab scoreboard was rebuilt while up: ${JSON.stringify(tab)}`);

    for (const n of Object.keys(errors)) if (errors[n].length) failures.push(`${mode}: ${n} console issues:\n  ${errors[n].join('\n  ')}`);
  } catch (err) {
    failures.push(`${mode}: ${String(err?.stack ?? err).slice(0, 400)}`);
  } finally {
    for (const c of contexts) await c.close().catch(() => undefined);
    srv.kill('SIGTERM');
  }
  return failures;
}

let exitCode = 1;
try {
  const failures = [];
  for (const m of modes) failures.push(...(await checkMode(m)));
  console.log(failures.length ? `ONLINE BOARD CHECK FAILED:\n- ${failures.join('\n- ')}` : `ONLINE BOARD CHECK PASSED (${modes.join(', ')})`);
  exitCode = failures.length ? 1 : 0;
} catch (err) {
  console.log('ONLINE BOARD CHECK FAILED:', err);
} finally {
  await browser.close();
  await vite.close();
}
process.exit(exitCode);
