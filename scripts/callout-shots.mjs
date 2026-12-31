// Callout screenshots (middle-click team pings), offline: `node scripts/callout-shots.mjs [map=foundry2]`.
//
// Starts an offline team deathmatch in headless Chrome, captures the mouse and, through the
// real input path (camera turned, then a MIDDLE click), calls out a pick-up the player can see
// and an enemy robot placed 22 m ahead of it. Writes shots/callouts/offline-{pickup,enemy}.png
// (world marker + radar mark + feed line) and prints what each page holds. Fails (exit 1) when
// a callout does not appear or the page logs an error.
import { chromium } from 'playwright-core';
import { gpuArgs } from './chrome-gpu.ts';
import { mkdirSync } from 'node:fs';

const map = process.argv[2] ?? 'foundry2';
const out = 'shots/callouts';
mkdirSync(out, { recursive: true });

const { createServer } = await import('vite');
const vite = await createServer({ server: { port: 0, strictPort: false, hmr: false, watch: null }, logLevel: 'warn' });
await vite.listen();
const base = vite.resolvedUrls?.local?.[0] ?? `http://localhost:${vite.config.server.port}/`;

let exitCode = 1;
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: [...gpuArgs(), '--enable-gpu', '--disable-background-timer-throttling', '--disable-renderer-backgrounding'] });
try {
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 2 })).newPage();
  const errors = [];
  page.on('console', (m) => (m.type() === 'error' || m.type() === 'warning') && errors.push(`[${m.type()}] ${m.text()}`));
  page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));
  await page.goto(new URL('/', base).href);
  await page.waitForFunction(() => !!window.__game?.game, null, { timeout: 60000 });
  await page.evaluate((m) => window.__game.startMatch({ map: m, mode: 'tdm', teamSize: 3, difficulty: 'easy' }), map);
  await page.waitForFunction(() => window.__game?.state === 'match' && window.__game.world?.mode.phase === 'active', null, { timeout: 60000 });
  await page.evaluate(() => window.__game.game.overlay.hideControls());
  await page.waitForTimeout(2500); // let the FIGHT banner clear
  await page.mouse.click(640, 400);
  await page.waitForFunction(() => !!document.pointerLockElement, null, { timeout: 5000 });

  /** Turn the camera so the crosshair lies on `pick` ('pickup' | 'enemy'); returns what a callout there would mark. */
  const aim = (pick) =>
    page.evaluate(async (pick) => {
      const { aimOrigin } = await import('/src/sim/weapons/common.ts');
      const { resolveCallout } = await import('/src/sim/callouts.ts');
      const g = window.__game;
      const w = g.world;
      const me = w.getRobot(g.localId);
      const o = aimOrigin(w, me);
      const angles = (p) => {
        const d = [p[0] - o[0], p[1] - o[1], p[2] - o[2]];
        return { yaw: Math.atan2(d[0], d[2]), pitch: Math.atan2(d[1], Math.hypot(d[0], d[2])) };
      };
      let target = null;
      if (pick === 'pickup') {
        const spots = w.pickups.filter((s) => s.kind).sort((a, b) => Math.hypot(a.pos[0] - me.pos[0], a.pos[2] - me.pos[2]) - Math.hypot(b.pos[0] - me.pos[0], b.pos[2] - me.pos[2]));
        target = spots.map((s) => angles([s.pos[0], s.pos[1] + 0.3, s.pos[2]])).find((a) => resolveCallout(w, me, a)?.targetId !== null && resolveCallout(w, me, a)?.kind !== 'here') ?? null;
      } else {
        // an enemy 22 m ahead of the player, a little to the right (offline: the world is ours to arrange)
        const foe = w.robots.find((r) => r.team !== me.team && r.alive);
        const f = [Math.sin(me.aimYaw), Math.cos(me.aimYaw)];
        w.spawnRobotAt(foe, [me.pos[0] + f[0] * 22 - f[1] * 4, me.pos[1], me.pos[2] + f[1] * 22 + f[0] * 4], me.aimYaw + Math.PI);
        w.physics.step();
        target = angles(w.moduleBox(foe, 'body').center);
      }
      if (!target) return null;
      g.game.camera.yaw = target.yaw;
      g.game.camera.pitch = target.pitch;
      return resolveCallout(w, me, target);
    }, pick);

  const held = () => page.evaluate(() => ({ board: window.__hud.callouts.board.callouts.map((c) => c.kind), marks: [...document.querySelectorAll('.co')].filter((e) => getComputedStyle(e).display !== 'none').map((e) => e.textContent), feed: [...document.querySelectorAll('.feed-row')].map((e) => e.textContent).filter((t) => /pinged/.test(t)) }));
  const ping = async () => {
    await page.mouse.down({ button: 'middle' });
    await page.mouse.up({ button: 'middle' });
    await page.waitForTimeout(700);
  };

  const failures = [];
  const p = await aim('pickup');
  console.log('aimed at pick-up:', JSON.stringify(p));
  if (!p) failures.push('no pick-up in sight to call out');
  else {
    await ping();
    await page.screenshot({ path: `${out}/offline-pickup.png` });
    const h = await held();
    console.log('after the pick-up callout:', JSON.stringify(h));
    if (!h.board.includes(p.kind)) failures.push(`pick-up callout (${p.kind}) not on the HUD`);
  }
  const e = await aim('enemy');
  console.log('aimed at enemy:', JSON.stringify(e));
  await ping();
  await page.screenshot({ path: `${out}/offline-enemy.png` });
  const h = await held();
  console.log('after the enemy callout:', JSON.stringify(h));
  if (e?.kind !== 'enemy' || !h.board.includes('enemy')) failures.push('enemy callout not on the HUD');
  // Cost of the callout layer per frame, idle and with 10 callouts up (a full team of 5 at the cap of 2 each).
  const cost = await page.evaluate(() => {
    const g = window.__game;
    const layer = window.__hud.callouts;
    const cam = g.game.renderer.camera;
    const me = g.world.getRobot(g.localId);
    const ctx = document.createElement('canvas').getContext('2d');
    const time = (n, f) => {
      for (let i = 0; i < 200; i++) f(i); // warm up
      const t0 = performance.now();
      for (let i = 0; i < n; i++) f(i);
      return ((performance.now() - t0) / n) * 1000; // µs per call
    };
    const nodes = () => document.querySelectorAll('.wl *').length;
    const t = 1e6;
    layer.board.callouts = [];
    layer.update(cam, me.pos, 1, t);
    const idle = { updateUs: time(5000, (i) => layer.update(cam, me.pos, 1, t + i * 1e-6)), radarUs: time(5000, () => layer.drawRadar(ctx, me.pos, 0, 42, 312)), wlNodes: nodes() };
    for (let i = 0; i < 10; i++) layer.add({ id: 1000 + i, by: 100 + (i >> 1), team: me.team, kind: ['here', 'enemy', 'ammo', 'danger', 'objective'][i % 5], pos: [me.pos[0] + 10 * Math.sin(i), me.pos[1], me.pos[2] + 10 * Math.cos(i)], targetId: null, at: 0 });
    const busy = { updateUs: time(2000, (i) => layer.update(cam, me.pos, 1, t + i * 1e-6)), radarUs: time(2000, () => layer.drawRadar(ctx, me.pos, 0, 42, 312)), wlNodes: nodes(), markers: document.querySelectorAll('.co').length };
    layer.board.callouts = [];
    layer.update(cam, me.pos, 1, t + 1);
    return { idle, busy, afterClear: { wlNodes: nodes(), markers: document.querySelectorAll('.co').length } };
  });
  console.log('callout layer cost (µs per frame):', JSON.stringify(cost));
  if (cost.afterClear.markers !== 0) failures.push('markers left behind after the callouts expired');
  if (errors.length) failures.push(`console issues:\n  ${errors.join('\n  ')}`);
  console.log(failures.length ? `CALLOUT SHOTS FAILED:\n- ${failures.join('\n- ')}` : `CALLOUT SHOTS OK: ${out}/offline-pickup.png, ${out}/offline-enemy.png`);
  exitCode = failures.length ? 1 : 0;
} catch (err) {
  console.log('CALLOUT SHOTS FAILED:', err);
} finally {
  await browser.close();
  await vite.close();
}
process.exit(exitCode);
