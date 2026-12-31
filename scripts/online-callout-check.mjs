// Online callout check (middle-click team pings): `npm run check:online-callout`.
//
// Starts the online server (team deathmatch on Foundry, short lobby) and a Vite dev server,
// then opens THREE headless Chrome pages (separate browser profiles) that join quick play
// without autoplay. Of the two humans who share a team, one captures the mouse, looks a little
// down and presses the MIDDLE mouse button. Passes (exit 0) when:
//   - the pinger's teammate shows the callout: a world marker on screen, a radar mark (the
//     HUD's callout board holds it) and a "<pinger> pinged … at <area>" line in the feed, the
//     area being the map's named area at the callout (issue #97, MapDef.areas);
//   - the pinger sees its own callout too;
//   - the player on the other team shows none of it (no marker, nothing on its board, no line);
//   - every page names the area its robot is in under the radar (issue #97);
//   - no page logged a console error or warning.
// Screenshots: shots/callouts/online-{pinger,teammate,enemy}.png
// Usage: node scripts/online-callout-check.mjs
import { chromium } from 'playwright-core';
import { gpuArgs } from './chrome-gpu.ts';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { createServer as netServer } from 'node:net';

const out = 'shots/callouts';
mkdirSync(out, { recursive: true });

const freePort = () =>
  new Promise((res) => {
    const s = netServer();
    s.listen(0, '127.0.0.1', () => {
      const p = s.address().port;
      s.close(() => res(p));
    });
  });

const port = await freePort();
const serverLog = [];
const srv = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts', '--port', String(port), '--lobby', '12', '--mode', 'tdm', '--map', 'foundry2'], { stdio: ['ignore', 'pipe', 'pipe'] });
srv.stdout.on('data', (d) => {
  for (const l of String(d).split('\n').filter(Boolean)) {
    serverLog.push(l);
    console.log('  [server]', l);
  }
});
srv.stderr.on('data', (d) => console.log('  [server:err]', String(d).trim()));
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

const { createServer } = await import('vite');
const vite = await createServer({ server: { port: 0, strictPort: false, hmr: false, watch: null }, logLevel: 'warn' });
await vite.listen();
const base = vite.resolvedUrls?.local?.[0] ?? `http://localhost:${vite.config.server.port}/`;
const ws = `ws://127.0.0.1:${port}`;
console.log('vite', base, 'server', ws);

let exitCode = 1;
const failures = [];
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: [...gpuArgs(), '--enable-gpu', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'] });
try {
  const names = ['Alpha', 'Bravo', 'Charlie'];
  const pages = {};
  const errors = {};
  for (const name of names) {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const page = await ctx.newPage();
    errors[name] = [];
    page.on('console', (m) => (m.type() === 'error' || m.type() === 'warning') && errors[name].push(`[${m.type()}] ${m.text()}`));
    page.on('pageerror', (e) => errors[name].push(`[pageerror] ${e.message}`));
    await page.goto(new URL(`/?online=1&lobby=quick&name=${name}&server=${encodeURIComponent(ws)}`, base).href);
    pages[name] = page;
  }
  for (const n of names) {
    await pages[n].waitForFunction(() => window.__game?.state === 'match' && window.__game.world?.mode.phase === 'active', null, { timeout: 90000 });
    await pages[n].evaluate(() => window.__game.game.overlay.hideControls()); // the first-battle card would cover the view
  }
  const teams = {};
  for (const n of names) teams[n] = await pages[n].evaluate(() => window.__game.world.getRobot(window.__game.localId).team);
  console.log('teams', JSON.stringify(teams));
  const pair = names.filter((n) => names.filter((m) => teams[m] === teams[n]).length === 2);
  const lone = names.find((n) => !pair.includes(n));
  if (pair.length !== 2 || !lone) throw new Error(`expected two humans on one team: ${JSON.stringify(teams)}`);
  const [pinger, mate] = pair;
  const P = pages[pinger];
  console.log(`pinger ${pinger}, teammate ${mate}, other team ${lone}`);

  // Capture the mouse, put the controls card away, look a little down, middle click.
  await P.evaluate(() => (window.__game.game.camera.pitch = -0.3));
  // the first-time mode card (issue #22) follows the controls card and would take the click
  await P.evaluate(() => document.querySelector('.g-modecard__ok')?.click());
  await P.mouse.click(640, 400);
  await P.waitForFunction(() => !!document.pointerLockElement, null, { timeout: 5000 });
  await P.waitForTimeout(300);
  await P.mouse.down({ button: 'middle' });
  await P.mouse.up({ button: 'middle' });
  await P.waitForTimeout(1200);

  const seen = (p) =>
    p.evaluate(() => {
      const hud = window.__hud;
      const marks = [...document.querySelectorAll('.co')].filter((e) => getComputedStyle(e).display !== 'none');
      const board = hud?.callouts.board.callouts ?? [];
      const feed = [...document.querySelectorAll('.feed-row')].map((e) => e.textContent).filter((t) => /pinged/.test(t));
      const area = document.querySelector('.area-name')?.textContent ?? '';
      const g = window.__game;
      const pos = [...g.world.getRobot(g.localId).pos];
      return { marks: marks.map((e) => e.textContent), board: board.map((c) => ({ by: c.by, kind: c.kind, pos: c.pos })), feed, area, pos, areas: g.world.map.areas ?? [] };
    });
  // issue #97: the map's named area at a point, worked out here from the page's own map data (an
  // independent copy of the lookup's rule: the first area in order whose band and outline hold it)
  const areaAt = (areas, p) => {
    const inPoly = (poly, x, z) => {
      let inside = false;
      for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const [xi, zi] = poly[i];
        const [xj, zj] = poly[j];
        if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
      }
      return inside;
    };
    return areas.find((a) => (a.minY === undefined || p[1] >= a.minY) && (a.maxY === undefined || p[1] < a.maxY) && inPoly(a.poly, p[0], p[2]))?.name ?? null;
  };
  const got = {};
  for (const n of names) got[n] = await seen(pages[n]);
  console.log('seen', JSON.stringify(got, (k, v) => (k === 'areas' ? undefined : v)));
  await P.screenshot({ path: `${out}/online-pinger.png` });
  await pages[mate].screenshot({ path: `${out}/online-teammate.png` });
  await pages[lone].screenshot({ path: `${out}/online-enemy.png` });

  const pingerId = await P.evaluate(() => window.__game.localId);
  const m = got[mate];
  if (m.board.length !== 1 || m.board[0].by !== pingerId) failures.push(`teammate's HUD does not hold the callout: ${JSON.stringify(m.board)}`);
  if (m.marks.length !== 1) failures.push(`teammate shows ${m.marks.length} callout markers`);
  if (!m.feed.some((t) => t.startsWith(`${pinger} pinged`))) failures.push(`teammate's feed has no "${pinger} pinged" line: ${JSON.stringify(m.feed)}`);
  // issue #97: the line names the map's area at the callout...
  if (m.board.length === 1) {
    const want = areaAt(m.areas, m.board[0].pos);
    if (!want) failures.push(`the callout at ${JSON.stringify(m.board[0].pos)} lies in no area of the map`);
    else if (!m.feed.some((t) => t.endsWith(` at ${want}`))) failures.push(`teammate's feed line does not say "at ${want}": ${JSON.stringify(m.feed)}`);
  }
  // ...and each page names, under its radar, the area its own robot stands in
  for (const n of names) {
    const here = areaAt(got[n].areas, got[n].pos);
    if (!here || got[n].area !== here) failures.push(`${n} shows "${got[n].area}" under the radar, but its robot at ${JSON.stringify(got[n].pos)} is in "${here}"`);
  }
  const own = got[pinger];
  if (own.board.length !== 1 || own.marks.length !== 1 || !own.feed.some((t) => t.startsWith('You pinged'))) failures.push(`pinger does not see its own callout: ${JSON.stringify(own)}`);
  const e = got[lone];
  if (e.board.length || e.marks.length || e.feed.length) failures.push(`the other team saw the callout: ${JSON.stringify(e)}`);
  for (const n of names) if (errors[n].length) failures.push(`${n} console issues:\n  ${errors[n].join('\n  ')}`);
  console.log(failures.length ? `ONLINE CALLOUT CHECK FAILED:\n- ${failures.join('\n- ')}` : 'ONLINE CALLOUT CHECK PASSED');
  exitCode = failures.length ? 1 : 0;
} catch (err) {
  console.log('ONLINE CALLOUT CHECK FAILED:', err);
} finally {
  await browser.close();
  await vite.close();
  srv.kill('SIGTERM');
}
process.exit(exitCode);
