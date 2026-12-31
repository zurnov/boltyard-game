// Online feel check with REAL keyboard / mouse input and simulated latency (Stage 6):
// `npm run check:online-input [-- lagMs lossPct map]` (default ?lag=80 each way, 0% loss, foundry2).
//
// One headless Chrome page joins an online match (bots fill both teams) with ?lag=N. Once
// the fight starts it captures the mouse (pointer lock), holds W for 3 s and samples the
// rendered position of the local robot every animation frame; then moves the mouse and
// samples the camera / aim. Reports:
//   - frames and ms from the W key press to the first frame the robot moved on screen
//   - the largest prediction correction (server vs. prediction) and the largest per-frame
//     visual move caused by smoothing that correction away, during the run
//   - frames from a mouse move to the camera turning, and to the robot's aim turning
//   - issue #61: a toggled sprint and a held interact in the frames sent to the server
// Fails (exit 1) when movement or aim waits more than one frame, a correction above 0.5 m
// happens with no other robot within 4 m (or above 2 m at all), or the page logs a console
// error / warning. Close to another robot a correction can happen: the bots here start beside
// the player and cross its path, and where a robot will be a round trip ahead is only its
// last velocity carried on. That case is measured in tests/netPrediction.test.ts, without the
// chance of who drives where. Screenshot: shots/online/lag-input.png
import { chromium } from 'playwright-core';
import { gpuArgs } from './chrome-gpu.ts';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { createServer as netServer } from 'node:net';

const lag = Number(process.argv[2] ?? 80);
const loss = Number(process.argv[3] ?? 0);
const map = process.argv[4] ?? 'foundry2';
/** Extra query string for the page, e.g. `pace=off`. */
const extra = process.argv[5] ? `&${process.argv[5]}` : '';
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
const port = await freePort();
const log = [];
const srv = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts', '--port', String(port), '--lobby', '1', '--mode', 'tdm', '--map', map], { stdio: ['ignore', 'pipe', 'pipe'] });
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
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const errors = [];
  page.on('console', (m) => (m.type() === 'error' || m.type() === 'warning') && errors.push(`[${m.type()}] ${m.text()}`));
  page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));
  // Through the real garage UI: PLAY -> Quick match.
  await page.goto(new URL(`/?name=Tester&lobby=quick&lag=${lag}&loss=${loss}${extra}&server=${encodeURIComponent(`ws://127.0.0.1:${port}`)}`, base).href);
  await page.waitForSelector('[data-action="play"]:not([disabled])', { timeout: 60000 });
  // PLAY -> Quick match (enabled: ?server= names one) connects and joins quick play by itself.
  await page.click('[data-action="play"]');
  await page.click('[data-play="quick"]');
  await page.waitForFunction(() => window.__game?.state === 'match' && window.__game.world?.mode.phase === 'active', null, { timeout: 90000 });
  // The first-battle controls card goes away 4 s into the fight.
  await page.waitForTimeout(4500);
  // Capture the mouse like a player: click the battle view (above the first-time mode card,
  // which sits over the centre for a new pilot).
  await page.mouse.click(640, 250);
  await page.waitForFunction(() => !!document.pointerLockElement, null, { timeout: 5000 });
  await page.waitForTimeout(300);
  // Per-frame sampler of what is rendered, plus input event timestamps.
  await page.evaluate(() => {
    const s = (window.__samples = { frames: [], key: null, mouse: null });
    window.addEventListener('keydown', (e) => e.code === 'KeyW' && s.key === null && (s.key = performance.now()), true);
    window.addEventListener('mousemove', () => s.mouse === null && window.__trackMouse && (s.mouse = performance.now()), true);
    const loop = (t) => {
      const d = window.__game.game.netDebug;
      if (d) s.frames.push({ t, pos: d.localPos, cam: d.cameraYaw, aim: d.robotAimYaw });
      if (s.frames.length < 20000) requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
    window.__game.game.resetNetStats();
  });
  await page.waitForTimeout(400);
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${out}/lag-input.png` });
  await page.waitForTimeout(1500);
  await page.keyboard.up('KeyW');
  await page.waitForTimeout(800);
  const runStats = await page.evaluate(() => window.__game.game.netDebug.stats);
  const keyAt = await page.evaluate(() => window.__samples.key);
  console.log('corrections > 5 cm (ms after W, m, replayed, m to the nearest robot):', JSON.stringify(runStats.big.map(([t, m, n, d]) => [Math.round(t - keyAt), m, n, d])));
  // Mouse: turn the camera.
  const lockedBefore = await page.evaluate(() => {
    window.__trackMouse = true;
    window.__moves = 0;
    window.addEventListener('mousemove', (e) => (window.__moves += Math.abs(e.movementX)), true);
    return !!document.pointerLockElement;
  });
  await page.mouse.move(640 + 120, 400, { steps: 4 });
  await page.waitForTimeout(500);
  console.log('mouse:', JSON.stringify(await page.evaluate((l) => ({ lockedBefore: l, lockedAfter: !!document.pointerLockElement, movementX: window.__moves, state: window.__game.state, paused: window.__game.game.paused }), lockedBefore)));

  const res = await page.evaluate(() => {
    const s = window.__samples;
    const f = s.frames;
    const dist = (a, b) => Math.hypot(a[0] - b[0], a[2] - b[2]);
    const iKey = f.findIndex((x) => x.t >= s.key);
    const p0 = f[Math.max(0, iKey - 1)].pos;
    // The first tick moves the robot ~5 mm and the drawn pose is interpolated between ticks, so
    // the first frame can show a few hundredths of a millimetre: that is already the robot
    // moving (the tick with the key press ran).
    const iMove = f.findIndex((x, i) => i >= iKey && dist(x.pos, p0) > 1e-6);
    const iMouse = f.findIndex((x) => x.t >= s.mouse);
    const c0 = f[Math.max(0, iMouse - 1)];
    const iCam = f.findIndex((x, i) => i >= iMouse && Math.abs(x.cam - c0.cam) > 1e-4);
    const iAim = f.findIndex((x, i) => i >= iMouse && Math.abs(x.aim - c0.aim) > 1e-4);
    // Smoothness while driving: frame-to-frame speed (m/s) variation after the first second.
    const run = f.filter((x) => x.t > s.key + 1000 && x.t < s.key + 2900);
    let maxJerk = 0;
    for (let i = 2; i < run.length; i++) {
      const v1 = dist(run[i - 1].pos, run[i - 2].pos) / ((run[i - 1].t - run[i - 2].t) / 1000);
      const v2 = dist(run[i].pos, run[i - 1].pos) / ((run[i].t - run[i - 1].t) / 1000);
      maxJerk = Math.max(maxJerk, Math.abs(v2 - v1));
    }
    const travelled = dist(f[f.length - 1].pos, p0);
    return {
      keyToMoveFrames: iMove - iKey + 1,
      keyToMoveMs: +(f[iMove].t - s.key).toFixed(1),
      firstFrameMove: +dist(f[iMove].pos, p0).toFixed(4),
      // how far it had moved in the first frame after the key (m)
      keyFrameMove: +dist(f[iKey].pos, p0).toFixed(5),
      travelled: +travelled.toFixed(2),
      mouseToCameraFrames: iCam - iMouse + 1,
      mouseToAimFrames: iAim - iMouse + 1,
      maxFrameSpeedChange: +maxJerk.toFixed(2),
      frames: f.length,
      // longest gaps between rendered frames from the key press on: [ms after W, gap ms]
      longFrames: f.map((x, i) => [Math.round(x.t - s.key), i ? Math.round(x.t - f[i - 1].t) : 0]).filter((g) => g[0] > -500 && g[1] > 40).slice(0, 8),
    };
  });
  console.log(`lag ${lag} ms each way (RTT +${2 * lag} ms), loss ${loss}%, map ${map}`);
  console.log('input:', JSON.stringify(res));
  console.log('pacing:', JSON.stringify(await page.evaluate(() => window.__game.game.perf.debug().pacer)));
  console.log("corrections during the W run:", JSON.stringify({ count: runStats.corrections, kept: runStats.kept, maxCorrection_m: +runStats.maxCorrection.toFixed(4), meanCorrection_m: +(runStats.sumCorrection / Math.max(1, runStats.corrections)).toFixed(4), maxCorrectionStepPerFrame_m: +runStats.maxCorrectionStep.toFixed(4), replayedMax: runStats.replayedMax, unacked: runStats.unacked }));
  // Issue #61: hold-or-toggle settings online, read from the frames the client sends the server
  // (NetDriver keeps each one as packed: packInput → unpackInput). Sprint on Toggle: one Shift tap
  // while driving sprints with Shift up; stopping ends it. Interact on Hold: F down sets the bit.
  const sent = () => page.evaluate(() => {
    const h = window.__game.game.driver.history;
    const f = h[h.length - 1];
    return { sprint: f.sprint, interact: f.interact };
  });
  const access = (k, v) => page.evaluate(([key, val]) => {
    const g = window.__game;
    g.profile.data.settings.access[key] = val;
    g.profile.commit();
    g.game.applySettings(g.profile.data.settings);
  }, [k, v]);
  await access('sprint', 'toggle');
  await page.keyboard.down('KeyW');
  await page.keyboard.press('ShiftLeft');
  await page.waitForTimeout(250);
  const sprintSent = (await sent()).sprint;
  await page.keyboard.up('KeyW');
  await page.waitForTimeout(150);
  const stoppedSent = (await sent()).sprint;
  await access('sprint', 'hold');
  await page.keyboard.down('KeyF');
  await page.waitForTimeout(150);
  const interactSent = (await sent()).interact;
  await page.keyboard.up('KeyF');
  await page.waitForTimeout(150);
  const releasedSent = (await sent()).interact;
  const modes = { sprintSent, stoppedSent, interactSent, releasedSent };
  console.log('issue #61 frames sent:', JSON.stringify(modes));
  const fails = [];
  if (!(sprintSent === true && stoppedSent === false && interactSent === true && releasedSent === false)) fails.push(`hold-or-toggle bits in the sent frames: ${JSON.stringify(modes)}`);
  if (!(res.keyToMoveFrames <= 1)) fails.push(`robot moved only after ${res.keyToMoveFrames} frames`);
  if (res.travelled < 5) fails.push(`robot travelled only ${res.travelled} m in 3 s`);
  if (!(res.mouseToCameraFrames <= 1)) fails.push(`camera turned after ${res.mouseToCameraFrames} frames`);
  if (!(res.mouseToAimFrames <= 2)) fails.push(`aim turned after ${res.mouseToAimFrames} frames`);
  const alone = Math.max(0, ...runStats.big.filter((b) => b[3] >= 4).map((b) => b[1]));
  if (alone > 0.5) fails.push(`correction of ${alone.toFixed(3)} m with no robot near`);
  if (runStats.maxCorrection > 2) fails.push(`correction of ${runStats.maxCorrection.toFixed(3)} m`);
  if (errors.length) fails.push(`console issues:\n  ${errors.join('\n  ')}`);
  console.log(fails.length ? `ONLINE INPUT CHECK FAILED:\n- ${fails.join('\n- ')}` : 'ONLINE INPUT CHECK PASSED');
  exitCode = fails.length ? 1 : 0;
} catch (err) {
  console.log('ONLINE INPUT CHECK FAILED:', err);
} finally {
  await browser.close();
  await vite.close();
  srv.kill('SIGTERM');
}
process.exit(exitCode);
