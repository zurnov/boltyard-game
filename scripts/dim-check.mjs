// Dim check: the 3D view must not go dark in King of the Yard with the point and a close enemy
// in view (the live report of 2026-11-15: "the screen is going dark when I look at a robot").
// The cause was a NaN from the point's fence/beam shader under MSAA, spread over the whole image
// by the bloom blur (holdPoint.ts), so this runs at a preset with MSAA and bloom (high).
// A 1v1 hold match: the local robot and the enemy are held in place every frame (a page loop
// after the game's), the camera facing across the point, and the mean luminance of the 3D canvas
// is compared, per view, between: the enemy away (behind the camera), the enemy close (contesting),
// and the enemy close with the point's mesh hidden (the reference). Fails on a dark view.
// Usage: node scripts/dim-check.mjs [--map=gulch2] [--quality=high] [--dsf=1] [--size=1280x720]
//          [--shots=dir] [--tol=0.1]
// Run alone (one headless Chrome). Starts (and closes) its own Vite server on a free port.
import { chromium } from 'playwright-core';
import { gpuArgs } from './chrome-gpu.ts';
import { scriptArgs } from './scriptArgs.mjs';

const args = scriptArgs();
const map = args.map ?? 'gulch2';
const quality = args.quality ?? 'high';
const dsf = Number(args.dsf ?? 1);
const [W, H] = (args.size ?? '1280x720').split('x').map(Number);
const TOL = Number(args.tol ?? 0.1);

const { createServer } = await import('vite');
const server = await createServer({ server: { port: 0, strictPort: false, hmr: false, watch: null }, logLevel: 'warn' });
await server.listen();
const base = server.resolvedUrls?.local?.[0] ?? `http://localhost:${server.config.server.port}/`;
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: [...gpuArgs(), '--enable-gpu', '--ignore-gpu-blocklist'] });
let failed = false;
try {
  const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: dsf });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  // shader compile errors arrive as console errors
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text().slice(0, 300));
  });
  const q = quality === 'auto' ? '' : `&quality=${quality}`;
  await page.goto(new URL(`/?quick=1&seed=5&mode=hold&map=${map}&teamSize=1&speed=4&dynres=0${q}`, base).href);
  await page.waitForFunction(() => window.__game?.world && window.__game.state === 'match', null, { timeout: 120000 });
  await page.getByText('GOT IT', { exact: false }).first().click({ timeout: 1500 }).catch(() => {});
  await page.waitForFunction(() => window.__game.world?.mode.phase === 'active', null, { timeout: 90000, polling: 500 });
  // the point opens after its delay (sped up), then the battle runs at normal speed
  await page.waitForFunction(() => window.__game.world.mode.state.objectives.find((o) => o.kind === 'hold')?.state !== 'locked', null, { timeout: 90000, polling: 200 });
  await page.evaluate(() => (window.__game.game.timeScale = 1));
  const setup = await page.evaluate(() => {
    const gm = window.__game.game;
    const w = window.__game.world;
    const me = w.getRobot(window.__game.localId);
    const foe = w.robots.find((r) => r.team !== me.team);
    const pt = w.mode.state.objectives.find((o) => o.kind === 'hold');
    if (!foe || !pt) return 'no enemy or no point';
    // a direction across the point with a clear line from one side to the other
    const c = pt.pos;
    let yaw = null;
    for (let k = 0; k < 16 && yaw === null; k++) {
      const a = (k * Math.PI) / 8;
      const d = [Math.sin(a), Math.cos(a)];
      const from = [c[0] - d[0] * 14, c[1] + 1.5, c[2] - d[1] * 14];
      const to = [c[0] + d[0] * 6, c[1] + 1.5, c[2] + d[1] * 6];
      if (w.physics.lineOfSight(from, to)) yaw = a;
    }
    if (yaw === null) return 'no clear direction across the point';
    const meshes = [];
    gm.renderer.scene.traverse((o) => o.name === 'hold-point' && o.isMesh && meshes.push(o));
    if (!meshes.length) return 'no hold-point mesh in the scene';
    // me: `back` m behind the centre; the enemy `ahead` m in front of me, or 30 m behind me
    window.__dim = { id: foe.id, meId: me.id, yaw, c, back: 2, ahead: 4, on: false, r: pt.radius, meshes };
    const loop = () => {
      const h = window.__dim;
      const d = [Math.sin(h.yaw), Math.cos(h.yaw)];
      const m = w.getRobot(h.meId);
      const f = w.getRobot(h.id);
      if (m) {
        m.pos = [h.c[0] - d[0] * h.back, h.c[1], h.c[2] - d[1] * h.back];
        m.vel = [0, 0, 0];
        m.hp = m.stats?.maxHp ?? m.hp;
      }
      if (f && m) {
        const s = h.on ? h.ahead : -30;
        f.pos = [m.pos[0] + d[0] * s, m.pos[1], m.pos[2] + d[1] * s];
        f.vel = [0, 0, 0];
        f.hp = f.stats?.maxHp ?? f.hp;
      }
      gm.camera.yaw = h.yaw;
      gm.camera.pitch = -0.1;
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
    return 'ok';
  });
  if (setup !== 'ok') throw new Error(setup);
  /** Mean luminance (0..255) of the 3D canvas, the darkest of a few frames, and the point's state. */
  const measure = () =>
    page.evaluate(async () => {
      const R = window.__game.game.renderer;
      const gl = R.renderer.getContext();
      const w = gl.drawingBufferWidth;
      const h = gl.drawingBufferHeight;
      const px = new Uint8Array(w * h * 4);
      let worst = Infinity;
      for (let f = 0; f < 4; f++) {
        await new Promise((r) => requestAnimationFrame(r));
        R.render();
        gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
        let sum = 0;
        let n = 0;
        for (let i = 0; i < px.length; i += 16) {
          sum += 0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2];
          n++;
        }
        worst = Math.min(worst, sum / n);
      }
      const wd = window.__game.world;
      const me = wd.getRobot(window.__dim.meId);
      const f = wd.getRobot(window.__dim.id);
      const pt = wd.mode.state.objectives.find((o) => o.kind === 'hold');
      return { lum: worst, dist: Math.hypot(f.pos[0] - me.pos[0], f.pos[2] - me.pos[2]), state: pt.state };
    });
  const set = (o) => page.evaluate((o) => Object.assign(window.__dim, o), o);
  const showPoint = (on) => page.evaluate((on) => window.__dim.meshes.forEach((m) => (m.visible = on)), on);
  const shot = (name) => (args.shots ? page.screenshot({ path: `${args.shots}/${name}.png` }) : null);
  const info = await page.evaluate(() => ({ pipe: window.__game.game.renderer.activePipeline, r: window.__dim.r }));
  console.log(`dim-check ${map}/hold quality=${quality} dsf=${dsf}: point radius ${info.r} m, msaa ${info.pipe.msaa}, bloom ${info.pipe.bloom}, ao ${info.pipe.ao}`);
  // [where I stand: m behind the centre (past the radius = outside the ring), enemy m ahead]
  const cases = [
    [info.r + 3, 6, 'outside the ring looking in'],
    [info.r - 1, 5, 'inside by the rim'],
    [2, 4, 'on the point'],
  ];
  for (const [back, ahead, what] of cases) {
    const tag = what.replace(/[^a-z]+/g, '-');
    await set({ on: false, back, ahead });
    await page.waitForTimeout(600);
    const away = await measure();
    await shot(`${tag}-away`);
    await set({ on: true });
    await page.waitForTimeout(600);
    const close = await measure();
    await shot(`${tag}-close`);
    await showPoint(false);
    const ref = await measure();
    await showPoint(true);
    const vsAway = close.lum / Math.max(1e-6, away.lum);
    const vsRef = close.lum / Math.max(1e-6, ref.lum);
    const awayOk = away.lum / Math.max(1e-6, ref.lum) > 1 - TOL;
    const ok = vsAway > 1 - TOL && vsRef > 1 - TOL && awayOk;
    if (!ok) failed = true;
    console.log(
      `${ok ? 'ok  ' : 'FAIL'} ${what}, enemy ${close.dist.toFixed(1)} m (${away.state} -> ${close.state}): luminance ${close.lum.toFixed(1)}; enemy away ${away.lum.toFixed(1)}, point hidden ${ref.lum.toFixed(1)} (x${vsAway.toFixed(2)}, x${vsRef.toFixed(2)})`,
    );
  }
  if (errors.length) {
    failed = true;
    console.log('page errors:', errors.slice(0, 5));
  }
} catch (e) {
  console.log('dim-check could not run:', e.message);
  failed = 'error';
} finally {
  await browser.close();
  await server.close();
}
console.log(failed ? 'dim-check: FAILED' : 'dim-check: passed');
// exit 125 when it could not run (git bisect run: skip this commit)
process.exit(failed === 'error' ? 125 : failed ? 1 : 0);
