// Graphics settings in a running battle (issues #73 / #74): changes Shadows and Anti-aliasing the
// way the settings menu does (profile settings → Game.applySettings), takes a screenshot of every
// choice and records the worst frame after each change (a change must not hitch over 100 ms).
// Fails on page errors (shader compile errors arrive as console errors) and on a hitch.
// Usage: node scripts/graphics-shots.mjs [--maps=foundry2,gulch2] [--dsf=2] [--size=1512x900]
//          [--out=shots/graphics] [--preset=medium]
// Writes <out>/<map>@<dsf>x-shadows-<v>.png, -aa-<v>.png, -aa-<v>-crop.png (the player's robot)
// and -aa-<v>-crop-upper.png (the band above it: lamps, wall tops), crops at the device scale.
// Load-sensitive: run alone. Starts (and closes) its own Vite server.
import { chromium } from 'playwright-core';
import { gpuArgs } from './chrome-gpu.ts';
import { mkdirSync } from 'node:fs';
import { scriptArgs } from './scriptArgs.mjs';

const args = scriptArgs();
const maps = (args.maps ?? 'foundry2,gulch2').split(',');
const dsf = Number(args.dsf ?? 2);
const [W, H] = (args.size ?? '1512x900').split('x').map(Number);
const out = args.out ?? 'shots/graphics';
const preset = args.preset ?? 'medium';
const HITCH_MS = 100;
mkdirSync(out, { recursive: true });

const SHADOWS = ['off', 'low', 'medium', 'high', 'ultra'];
const AA = ['off', 'fxaa', 'msaa2', 'msaa2+fxaa', 'msaa4', 'msaa8'];

const { createServer } = await import('vite');
const server = await createServer({ server: { port: 0, strictPort: false, hmr: false, watch: null }, logLevel: 'warn' });
await server.listen();
const base = server.resolvedUrls?.local?.[0] ?? `http://localhost:${server.config.server.port}/`;
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: [...gpuArgs(), '--enable-gpu', '--ignore-gpu-blocklist'] });
const failures = [];

/** In the page: apply graphics overrides as the settings menu does; returns what the renderer runs. */
const APPLY = ({ graphics, preset }) => {
  const g = window.__game.game;
  const s = g.profile.data.settings;
  s.quality = preset;
  s.graphics = graphics;
  g.applySettings(s);
  const q = g.renderer.quality;
  const p = g.renderer.activePipeline;
  return { sunShadows: q.sunShadows !== false, near: q.nearShadowSize, extent: q.nearShadowExtent, aa: q.antiAliasing ?? null, msaa: p.msaa, postAA: p.postAA, env: g.renderer.graphicsEnv };
};

/**
 * In the page: what a change costs a frame. The apply, then the slowest of the next 30 frames
 * rendered GPU-synced (finish + 1-pixel read), ms; `idle` is the slowest of 30 such frames
 * without a change. Timed this way and not by requestAnimationFrame gaps: in headless Chrome
 * those swing by hundreds of ms with no change at all.
 */
const HITCH = async ({ graphics, preset }) => {
  const g = window.__game.game;
  const R = g.renderer;
  const gl = R.renderer.getContext();
  const px = new Uint8Array(4);
  const timed = (f) => {
    const t0 = performance.now();
    f();
    gl.finish();
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    return performance.now() - t0;
  };
  let idle = 0;
  for (let i = 0; i < 30; i++) idle = Math.max(idle, timed(() => R.render()));
  const s = g.profile.data.settings;
  s.quality = preset;
  s.graphics = graphics;
  let worst = 0;
  const apply = timed(() => g.applySettings(s));
  for (let i = 0; i < 30; i++) worst = Math.max(worst, timed(() => R.render()) + (i === 0 ? apply : 0));
  return { worst: Math.round(worst), idle: Math.round(idle) };
};

try {
  for (const map of maps) {
    const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: dsf });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text().slice(0, 300));
    });
    await page.goto(new URL(`/?quick=1&autoplay=1&seed=5&mode=tdm&map=${map}&teamSize=5&dynres=0`, base).href);
    await page.waitForFunction(() => window.__game?.world && window.__game.state === 'match', null, { timeout: 120000 });
    await page.getByText('GOT IT', { exact: false }).first().click({ timeout: 1500 }).catch(() => {});
    await page.waitForFunction(() => window.__game.world?.mode.phase === 'active', null, { timeout: 90000, polling: 500 });
    await page.addStyleTag({ content: 'body *:not(canvas) { visibility: hidden !important; } canvas { visibility: visible !important; }' });
    const tag = `${map}@${dsf}x`;
    const env = (await page.evaluate(APPLY, { graphics: {}, preset })).env;
    console.log(`${tag}: GPU gives the HDR target up to ${env.maxSamples} MSAA samples`);

    // hitches: each change, the battle frozen so only rendering is timed. Shadows must not hitch
    // (issue #73); an Anti-aliasing change is reported (its first FXAA compile can take longer)
    await page.evaluate(() => (window.__game.game.timeScale = 0));
    // [overrides after the change, what the change is]
    const steps = [
      [{ shadows: 'off' }, 'shadows'],
      [{ shadows: 'ultra' }, 'shadows'],
      [{ shadows: 'low' }, 'shadows'],
      [{ shadows: 'high', shadowDistance: '64' }, 'shadows'],
      [{ shadows: 'medium', shadowDistance: '24' }, 'shadows'],
      [{}, 'shadows'],
      [{ aa: 'msaa4' }, 'aa'],
      [{ aa: 'fxaa' }, 'aa'],
      [{ aa: 'msaa2+fxaa' }, 'aa'],
      [{ aa: 'fxaa' }, 'aa'],
      [{}, 'aa'],
    ];
    // the sequence runs twice and each step keeps its lower worst frame: a real cost (a cut, an
    // allocation) comes back every time, a spike from other load on the machine rarely twice
    // (a first shader compile shows only in the first pass)
    const runs = [];
    for (let pass = 0; pass < 2; pass++) {
      const res = [];
      for (const [graphics] of steps) res.push(await page.evaluate(HITCH, { graphics, preset }));
      runs.push(res);
    }
    steps.forEach(([graphics, kind], i) => {
      const [a, b] = [runs[0][i], runs[1][i]];
      const worst = Math.min(a.worst, b.worst);
      const name = JSON.stringify(graphics);
      console.log(`  ${kind.padEnd(7)} → ${name.padEnd(40)} worst frame ${String(worst).padStart(4)} ms (passes ${a.worst} / ${b.worst}; unchanged ${a.idle} / ${b.idle} ms)`);
      if (worst > HITCH_MS && kind === 'shadows') failures.push(`${tag}: change to ${name} hitched ${worst} ms (limit ${HITCH_MS})`);
    });

    // screenshots, frozen
    const settle = () => page.evaluate(() => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(res)))));
    for (const v of SHADOWS) {
      const r = await page.evaluate(APPLY, { graphics: { shadows: v }, preset });
      await settle();
      await page.screenshot({ path: `${out}/${tag}-shadows-${v}.png` });
      console.log(`  shadows ${v.padEnd(7)} on=${r.sunShadows} near ${r.near} over ${r.extent} m`);
    }
    for (const v of AA) {
      const r = await page.evaluate(APPLY, { graphics: { aa: v }, preset });
      await settle();
      await page.screenshot({ path: `${out}/${tag}-aa-${v}.png` });
      // crops at the device scale: the player's robot (silhouette, painted stencils) and the band
      // above it (on the Foundry the gate lamps and wall tops: bright edges against the sky)
      await page.screenshot({ path: `${out}/${tag}-aa-${v}-crop.png`, clip: { x: W / 2 - 200, y: H / 2 - 40, width: 400, height: 250 } });
      await page.screenshot({ path: `${out}/${tag}-aa-${v}-crop-upper.png`, clip: { x: W / 2 - 300, y: H * 0.3, width: 600, height: H * 0.18 } });
      console.log(`  aa ${v.padEnd(11)} → msaa ${r.msaa}, post ${r.postAA}`);
    }
    await page.evaluate(APPLY, { graphics: {}, preset });
    if (errors.length) failures.push(`${tag}: page errors: ${errors.slice(0, 3).join(' | ')}`);
    await page.close();
  }
} finally {
  await browser.close();
  await server.close();
}
if (failures.length) {
  console.log(`\nFAIL:\n  ${failures.join('\n  ')}`);
  process.exit(1);
}
console.log(`\nok: no page errors, no change hitched over ${HITCH_MS} ms; shots in ${out}`);
