// Telemetry end to end: `npm run check:telemetry [-- lagMs WIDTHxHEIGHT]` (default ?lag=80 each way, 1280x720).
//
// One headless Chrome page plays 25 s of an online match against the dev server started with
// --telemetry <temp folder>, with the network readout switched on, and throws one error on
// purpose. Then the log on disk must hold: the match start, what the client runs on, stats
// windows with frames and a ping near the simulated round trip, room reports with tick times,
// and that error. The readout must show that ping too. Finally `npm run telemetry` reads the
// folder (its table is printed). Screenshot: shots/online/telemetry.png
import { chromium } from 'playwright-core';
import { gpuArgs } from './chrome-gpu.ts';
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { createServer as netServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const lag = Number(process.argv[2] ?? 80);
const [width, height] = (process.argv[3] ?? '1280x720').split('x').map(Number);
const out = 'shots/online';
mkdirSync(out, { recursive: true });
const dir = mkdtempSync(join(tmpdir(), 'boltyard-telcheck-'));
const BOOM = 'telemetry check: thrown on purpose';
/** Far over the socket's 8 KiB message limit: the game must cut it, or sending it would close the connection. */
const LONG = 'x'.repeat(20_000);

const freePort = () =>
  new Promise((res) => {
    const s = netServer();
    s.listen(0, '127.0.0.1', () => {
      const p = s.address().port;
      s.close(() => res(p));
    });
  });
const port = await freePort();
const log = [];
const srv = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts', '--port', String(port), '--lobby', '1', '--mode', 'tdm', '--map', 'foundry2', '--telemetry', dir], { stdio: ['ignore', 'pipe', 'pipe'] });
srv.stdout.on('data', (d) => log.push(...String(d).split('\n').filter(Boolean)));
srv.stderr.on('data', (d) => console.log('[server:err]', String(d).trim()));
await new Promise((res) => {
  const iv = setInterval(() => log.some((l) => l.includes('listening')) && (clearInterval(iv), res()), 100);
});
const { createServer } = await import('vite');
const vite = await createServer({ server: { port: 0, strictPort: false, hmr: false, watch: null }, logLevel: 'warn' });
await vite.listen();
const base = vite.resolvedUrls?.local?.[0] ?? `http://localhost:${vite.config.server.port}/`;

let exitCode = 1;
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: [...gpuArgs(), '--enable-gpu'] });
try {
  const page = await browser.newPage({ viewport: { width, height } });
  const errors = [];
  page.on('console', (m) => (m.type() === 'error' || m.type() === 'warning') && !m.text().includes(BOOM) && errors.push(`[${m.type()}] ${m.text()}`));
  page.on('pageerror', (e) => e.message.includes(BOOM) || errors.push(`[pageerror] ${e.message}`));
  await page.goto(new URL(`/?name=Tester&lobby=quick&lag=${lag}&server=${encodeURIComponent(`ws://127.0.0.1:${port}`)}`, base).href);
  await page.waitForSelector('[data-action="play"]:not([disabled])', { timeout: 60000 });
  // the setting, as the Settings toggle stores it
  await page.evaluate(() => (window.__game.profile.data.settings.netOverlay = true));
  // an error before any connection: it has to wait and go with the battle
  await page.evaluate((msg) => setTimeout(() => { throw new Error(msg); }, 0), BOOM + LONG);
  // PLAY -> Quick match (enabled: ?server= names one) connects and joins quick play by itself.
  await page.click('[data-action="play"]');
  await page.click('[data-play="quick"]');
  await page.waitForFunction(() => window.__game?.state === 'match' && window.__game.world?.mode.phase === 'active', null, { timeout: 90000 });
  await page.waitForTimeout(4500);
  await page.mouse.click(width / 2, height / 2);
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(12000);
  await page.keyboard.up('KeyW');
  const readout = await page.evaluate(() => document.querySelector('.net-ov')?.innerText ?? null);
  await page.screenshot({ path: `${out}/telemetry.png` });
  await page.waitForTimeout(12000);
  const fails = [];
  // ---- on screen
  console.log('readout:', JSON.stringify(readout));
  const shownPing = Number(/Ping\s+(\d+) ms/.exec(readout ?? '')?.[1] ?? NaN);
  if (!(shownPing >= 2 * lag && shownPing <= 2 * lag + 60)) fails.push(`the readout shows a ping of ${shownPing} ms; the simulated round trip is ${2 * lag} ms`);
  // ---- in the log (the server appends within a second)
  await page.waitForTimeout(1500);
  const files = readdirSync(dir).filter((f) => f.endsWith('.jsonl'));
  const recs = files.flatMap((f) => readFileSync(join(dir, f), 'utf8').trim().split('\n').map((l) => JSON.parse(l)));
  const of = (k) => recs.filter((r) => r.kind === k);
  console.log('records:', JSON.stringify(Object.fromEntries(['match', 'client', 'stats', 'room', 'err'].map((k) => [k, of(k).length]))));
  const start = of('match').find((r) => r.event === 'start');
  if (!start || start.humans?.[0] !== 'Tester' || start.map !== 'foundry2') fails.push(`no match start for Tester on foundry2: ${JSON.stringify(start)}`);
  const client = of('client')[0];
  console.log('client:', JSON.stringify(client));
  if (!client?.build || !client.ua?.includes('Chrome') || !Array.isArray(client.screen)) fails.push('the client record lacks the build, browser or screen');
  const wins = of('stats');
  console.log('windows:', JSON.stringify(wins.map((w) => ({ secs: w.secs, frames: w.frames, frameMs: w.frameMs, hitches: w.hitches, rttMs: w.rttMs, snapshots: w.snapshots, corrections: w.corrections, bigCorrections: w.bigCorrections.length, tier: w.tier, renderScale: w.renderScale }))));
  if (wins.length < 2) fails.push(`${wins.length} stats window(s) in 25 s; one is due every 10 s`);
  for (const w of wins) {
    if (w.pilot !== 'Tester' || w.room !== start?.room) fails.push(`a window is not stamped with the pilot and room: ${w.pilot} ${w.room}`);
    if (!(w.frames > 100 && w.frameMs.p50 > 2 && w.frameMs.p50 < 50)) fails.push(`window frames ${w.frames}, median ${w.frameMs?.p50} ms`);
    if (!(w.rttMs >= 2 * lag && w.rttMs <= 2 * lag + 60)) fails.push(`window ping ${w.rttMs} ms; the simulated round trip is ${2 * lag} ms`);
    // 20 snapshots a second
    if (Math.abs(w.snapshots - w.secs * 20) > 12) fails.push(`${w.snapshots} snapshots in ${w.secs} s`);
  }
  const rooms = of('room');
  console.log('room:', JSON.stringify(rooms.map((r) => ({ ticks: r.ticks, tickMs: r.tickMs, over: r.over, pilots: r.pilots }))));
  if (!rooms.length || rooms[0].ticks !== 600 || !(rooms[0].tickMs.p50 > 0)) fails.push('no room report of 600 ticks with tick times');
  if (rooms[1] && rooms[1].pilots[0]?.starved > 60) fails.push(`the server ran ${rooms[1].pilots[0].starved} of 600 ticks without a fresh input from a healthy client`);
  const err = of('err').find((e) => String(e.message).includes(BOOM));
  console.log('error:', JSON.stringify(err && { what: err.what, messageLength: String(err.message).length, state: err.state, agoSecs: err.agoSecs, build: err.build, stack: String(err.stack).split('\n')[0] }));
  if (!err) fails.push('the error thrown in the garage did not reach the log');
  else if (err.state !== 'garage') fails.push(`the error says it happened in "${err.state}", not the garage`);
  else if (String(err.message).length > 500) fails.push(`the error text was logged ${String(err.message).length} characters long`);
  if (await page.evaluate(() => window.__game.state !== 'match')) fails.push('the page is no longer in the match (was the connection closed?)');
  // ---- the reader
  const table = spawnSync(process.execPath, ['--import', 'tsx', 'scripts/telemetry.ts', `dir=${dir}`], { encoding: 'utf8' });
  console.log(table.stdout.trimEnd());
  if (table.status !== 0 || !table.stdout.includes('Tester')) fails.push(`npm run telemetry failed or shows no row for the pilot: ${table.stderr}`);
  if (errors.length) fails.push(`console issues:\n  ${errors.join('\n  ')}`);
  console.log(fails.length ? `TELEMETRY CHECK FAILED:\n- ${fails.join('\n- ')}` : 'TELEMETRY CHECK PASSED');
  exitCode = fails.length ? 1 : 0;
} catch (err) {
  console.log('TELEMETRY CHECK FAILED:', err);
} finally {
  await browser.close();
  await vite.close();
  srv.kill('SIGTERM');
  rmSync(dir, { recursive: true, force: true });
}
process.exit(exitCode);
