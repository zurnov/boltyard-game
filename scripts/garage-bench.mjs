// Garage render benchmark: GPU-synced frame time of the garage hub (robot on its turntable)
// per quality tier and device scale, plus an optional breakdown of what each feature costs.
// Method as perf-bench.mjs: ?quality=<tier> pins the level (dynamic resolution off); once the
// garage is up, 90 frames are rendered back to back, each followed by gl.finish() + a 1-pixel
// readPixels, so the time includes the GPU work. Mean / p95 reported, best of --runs.
// Usage: node scripts/garage-bench.mjs [--q=low,medium,high] [--size=1920x1080] [--dsf=1,2]
//          [--pipes=shipped,none,fxaa,msaa4,… [--rounds=3] [--scale=0.7] [--shots]]
//          [--breakdown] [--runs=2] [--url=http://…] [--angle=metal|d3d11|default] [--headed]
// Load-sensitive: run alone on a quiet machine. Starts (and closes) its own Vite server.
import { chromium } from 'playwright-core';
import { mkdirSync, writeFileSync } from 'node:fs';

const args = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const [k, v] = a.replace(/^--/, '').split('=');
    return [k, v ?? '1'];
  }),
);
const qualities = (args.q ?? 'low,medium,high').split(',').filter(Boolean);
const [W, H] = (args.size ?? '1920x1080').split('x').map(Number);
const dsfs = (args.dsf ?? '1').split(',').map(Number);
const runs = Number(args.runs ?? 2);
const out = args.out ?? 'shots/perf';
mkdirSync(out, { recursive: true });

let server = null;
let base = args.url;
if (!base) {
  const { createServer } = await import('vite');
  server = await createServer({ server: { port: 0, strictPort: false, hmr: false, watch: null }, logLevel: 'warn' });
  await server.listen();
  base = server.resolvedUrls?.local?.[0] ?? `http://localhost:${server.config.server.port}/`;
}

const angle = args.angle ?? (process.platform === 'darwin' ? 'metal' : process.platform === 'win32' ? 'd3d11' : 'default');
const launchArgs = ['--enable-gpu', '--ignore-gpu-blocklist', '--disable-gpu-vsync', '--disable-frame-rate-limit'];
if (angle !== 'default') launchArgs.push(`--use-angle=${angle}`);
const browser = await chromium.launch({ channel: args.channel ?? 'chrome', headless: !args.headed, args: launchArgs });

const MEASURE = async () => {
  const r = window.__game.game.renderer;
  const gl = r.renderer.getContext();
  const px = new Uint8Array(4);
  for (let i = 0; i < 10; i++) {
    r.render();
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
  }
  const times = [];
  for (let i = 0; i < 90; i++) {
    const t0 = performance.now();
    r.render();
    gl.finish();
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    times.push(performance.now() - t0);
    if (i % 10 === 0) await new Promise((res) => setTimeout(res, 0));
  }
  times.sort((a, b) => a - b);
  const mean = times.reduce((a, b) => a + b, 0) / times.length;
  const dbg = gl.getExtension('WEBGL_debug_renderer_info');
  return {
    ms: +mean.toFixed(2),
    p95: +times[Math.floor(times.length * 0.95)].toFixed(2),
    calls: r.renderer.info.render.calls,
    tris: r.renderer.info.render.triangles,
    buffer: r.sceneSize ? [r.sceneSize.width, r.sceneSize.height] : [r.renderer.domElement.width, r.renderer.domElement.height],
    tier: r.quality.level,
    gpu: dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
  };
};

/** Toggle garage / render features in place (the breakdown). */
const VARIANT = async (v) => {
  const g = window.__game.game;
  const r = g.renderer;
  const scene = r.activeScene;
  if (v.quality) {
    r.quality = { ...r.quality, ...v.quality };
    r.applyShadowQuality();
    r.buildComposer();
    r.resize();
  }
  if (v.pixelRatio) {
    r.quality = { ...r.quality, maxPixelRatio: v.pixelRatio };
    r.resize();
  }
  scene.traverse((o) => {
    if (v.noPointLights && o.isPointLight) o.visible = false;
    if (v.noShadows && o.isLight && o.castShadow) o.castShadow = false;
    if (v.noPoints && o.isPoints) o.visible = false;
    if (v.noSprites && o.isSprite) o.visible = false;
    if (v.noOutlines && o.userData?.isOutline) o.visible = false;
    if (v.noRobot && o.userData?.robotRoot) o.visible = false;
  });
  if (v.noReceive) scene.traverse((o) => o.isMesh && (o.receiveShadow = false));
  // force program recompiles for light count changes
  scene.traverse((o) => {
    const m = o.material;
    if (m) for (const mm of Array.isArray(m) ? m : [m]) mm.needsUpdate = true;
  });
  return true;
};

async function openGarage(quality, dsf) {
  const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: dsf });
  await page.goto(new URL(`/?quality=${quality}`, base).href);
  await page.waitForFunction(() => window.__game?.state === 'garage', null, { timeout: 60000 });
  await page.waitForTimeout(2500);
  return page;
}

async function bench(name, quality, dsf, variant) {
  const res = [];
  for (let i = 0; i < runs; i++) {
    const page = await openGarage(quality, dsf);
    if (variant) await page.evaluate(VARIANT, variant);
    res.push(await page.evaluate(MEASURE));
    if (args.shots && i === 0) await page.screenshot({ path: `${out}/garage-${name.replace(/[^a-z0-9]+/gi, '-')}.png` });
    await page.close();
  }
  res.sort((a, b) => a.ms - b.ms);
  const row = { name, dsf, ...res[0] };
  console.log(`${name.padEnd(46)} dsf ${dsf}  ${String(row.ms).padStart(6)} ms  p95 ${String(row.p95).padStart(6)}  ${row.buffer.join('×').padEnd(10)} calls ${row.calls}  tris ${row.tris}`);
  return row;
}

/** Pipeline presets for --pipes (Renderer.setPipelineOverride), compared in the same page. */
const PIPES = {
  shipped: null,
  none: { postAA: 'none', msaa: 0 },
  fxaa: { postAA: 'fxaa', msaa: 0 },
  msaa2: { postAA: 'none', msaa: 2 },
  msaa4: { postAA: 'none', msaa: 4 },
  ao: { ao: true, aoScale: 0.5 },
  noao: { ao: false, aoScale: 0 },
  ss15: { supersample: 1.5 },
  ss1: { supersample: 1 },
  ss15msaa4: { supersample: 1.5, msaa: 4, postAA: 'none' },
  ss1msaa4: { supersample: 1, msaa: 4, postAA: 'none' },
  sh0: { sharpen: 0 },
  sh25: { sharpen: 0.25 },
  sh50: { sharpen: 0.5 },
  sh100: { sharpen: 1 },
  ss15only: { supersample: 1.5, msaa: 0, postAA: 'none' },
  ss15msaa2: { supersample: 1.5, msaa: 2, postAA: 'none' },
  ss15noao: { supersample: 1.5, msaa: 0, postAA: 'none', ao: false, aoScale: 0 },
};

/**
 * --pipes=a,b,c: in ONE page (same scene, same moment) measure each preset back to back,
 * `rounds` times interleaved, and keep each preset's best mean: other load on the machine
 * only ever adds time, and interleaving spreads it over all presets.
 */
async function comparePipes(page, names, rounds = 3, shotPrefix = null) {
  const best = {};
  for (let r = 0; r < rounds; r++)
    for (const n of names) {
      await page.evaluate(({ o, scale }) => {
        const rr = window.__game.game.renderer;
        rr.setPipelineOverride(o);
        if (scale) rr.setRenderScale(scale);
      }, { o: PIPES[n] ?? null, scale: args.scale ? Number(args.scale) : 0 });
      const m = await page.evaluate(MEASURE);
      if (!best[n] || m.ms < best[n].ms) best[n] = m;
      if (shotPrefix && r === 0) {
        const data = await page.evaluate(() => {
          const g = window.__game.game;
          g.renderer.render();
          return g.renderer.renderer.domElement.toDataURL('image/png');
        });
        writeFileSync(`${shotPrefix}-${n}.png`, Buffer.from(data.split(',')[1], 'base64'));
      }
    }
  for (const n of names) {
    const b = best[n];
    console.log(`  pipe ${n.padEnd(10)} ${String(b.ms).padStart(6)} ms  p95 ${String(b.p95).padStart(6)}  calls ${b.calls}  buffer ${b.buffer.join('×')}`);
  }
  return best;
}

const rows = [];
try {
  if (args.pipes) {
    // pipeline A/B in one page per tier and device scale (see comparePipes)
    for (const dsf of dsfs)
      for (const q of qualities) {
        console.log(`${q} dsf ${dsf}:`);
        const page = await openGarage(q, dsf);
        await page.evaluate(() => (window.__game.game.timeScale = 0)); // same turntable angle for every preset
        const best = await comparePipes(page, args.pipes.split(','), Number(args.rounds ?? 3), args.shots ? `${out}/garage-${q}-${W}x${H}@${dsf}` : null);
        for (const [n, b] of Object.entries(best)) rows.push({ name: `${q}: ${n}`, dsf, ...b });
        await page.close();
      }
  } else for (const dsf of dsfs) for (const q of qualities) rows.push(await bench(`${q} (as shipped)`, q, dsf));
  if (args.breakdown) {
    const q = args.bq ?? 'high';
    const dsf = dsfs[dsfs.length - 1];
    const only = args.only ? new RegExp(args.only) : null;
    const variants = [
      ['GTAO off', { quality: { ao: false } }],
      ['GTAO at 0.5 CSS', { quality: { aoScale: 0.5 } }],
      ['GTAO at 1.0 CSS', { quality: { aoScale: 1 } }],
      ['MSAA off (FXAA)', { quality: { msaa: 0 } }],
      ['bloom off', { quality: { bloomScale: 0 } }],
      ['point lights off', { noPointLights: true }],
      ['shadows off', { noShadows: true }],
      ['dust points off', { noPoints: true }],
      ['sprites off', { noSprites: true }],
      ['outlines off', { noOutlines: true }],
      ['pixel ratio 1', { pixelRatio: 1 }],
      ['pixel ratio 1.5', { pixelRatio: 1.5 }],
      ['GTAO+MSAA off', { quality: { ao: false, msaa: 0 } }],
    ];
    for (const [name, v] of variants) if (!only || only.test(name)) rows.push(await bench(`${q}: ${name}`, q, dsf, v));
  }
  console.log(`GPU: ${rows[0]?.gpu}`);
  writeFileSync(`${out}/garage-bench-${process.platform}.json`, JSON.stringify({ size: [W, H], angle, rows }, null, 2));
} finally {
  await browser.close();
  await server?.close();
}
