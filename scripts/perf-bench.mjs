// Render benchmark (Stage 10): GPU-synced frame time of the battle scene per quality tier,
// map and screen size, plus an optional breakdown of what each High feature costs.
// Method: a 5v5 autoplay match is started with ?quality=<tier>&dynres=0 (dynamic resolution
// off so the numbers are for the full render scale); once the match is active, 90 frames are
// rendered back to back, each followed by gl.finish() + a 1-pixel readPixels so the time
// includes the GPU work (not just command submission). Mean and p95 are reported.
// --q takes tiers with graphics settings too (scripts/graphicsTier.mjs), e.g.
// --q=medium,medium+shadows=off,medium+shadows=ultra,medium+aa=msaa4 (issues #73 / #74).
// Usage: node scripts/perf-bench.mjs [--q=low,medium,high] [--maps=foundry2,gulch2]
//          [--size=1920x1080] [--dsf=1] [--breakdown] [--auto] [--runs=2] [--url=http://…]
//          [--pipes=shipped,none,fxaa,msaa4,… [--rounds=3] [--scale=0.7] [--shots]]  (one match per
//          tier, frozen; each pipeline preset measured back to back in it)
// Load-sensitive: run alone on a quiet machine. Starts (and closes) its own Vite server.
import { chromium } from 'playwright-core';
import { gpuArgs } from './chrome-gpu.ts';
import { mkdirSync, writeFileSync } from 'node:fs';
import { tierQuery } from './graphicsTier.mjs';
import { scriptArgs } from './scriptArgs.mjs';

const args = scriptArgs();
const qualities = (args.q ?? 'low,medium,high').split(',').filter(Boolean);
const maps = (args.maps ?? 'foundry2,gulch2').split(',');
const [W, H] = (args.size ?? '1920x1080').split('x').map(Number);
const dsf = Number(args.dsf ?? 1);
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

const browser = await chromium.launch({ channel: 'chrome', headless: true, args: [...gpuArgs(), '--enable-gpu'] });

/** Measure the current scene: 90 GPU-synced renders. */
const MEASURE = async () => {
  const g = window.__game.game;
  const r = g.renderer;
  const gl = r.renderer.getContext();
  const px = new Uint8Array(4);
  for (let i = 0; i < 8; i++) {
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
  return {
    ms: +mean.toFixed(2),
    p95: +times[Math.floor(times.length * 0.95)].toFixed(2),
    calls: r.renderer.info.render.calls,
    tris: r.renderer.info.render.triangles,
    buffer: r.sceneSize ? [r.sceneSize.width, r.sceneSize.height] : [r.renderer.domElement.width, r.renderer.domElement.height],
    tier: r.quality.level,
    scale: +(r.renderScale ?? 1).toFixed(2),
  };
};

async function openMatch(map, quality, extra = '') {
  const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: dsf });
  if (quality === 'auto') {
    // Auto as a new player gets it: the garage first (the start-up benchmark), then the match
    await page.goto(base);
    await page.waitForFunction(() => window.__game?.game?.perf?.record, null, { timeout: 30000 }).catch(() => {});
  }
  const q = quality === 'auto' ? '' : `&${tierQuery(quality)}&dynres=0`;
  await page.goto(new URL(`/?quick=1&autoplay=1&seed=5&mode=tdm&map=${map}&teamSize=5${q}${extra}`, base).href);
  await page.waitForFunction(() => window.__game?.world && window.__game.state === 'match', null, { timeout: 60000 });
  await page.getByText('GOT IT', { exact: false }).first().click({ timeout: 1500 }).catch(() => {});
  await page.evaluate(() => (window.__game.game.timeScale = 4));
  await page.waitForFunction(() => window.__game.world?.mode.phase === 'active', null, { timeout: 60000 }).catch(() => {});
  await page.evaluate(() => (window.__game.game.timeScale = 1));
  // Auto: let dynamic resolution settle during play before measuring
  await page.waitForTimeout(quality === 'auto' ? 12000 : 1500);
  return page;
}

async function measure(map, quality) {
  const res = [];
  for (let i = 0; i < runs; i++) {
    const page = await openMatch(map, quality);
    res.push(await page.evaluate(MEASURE));
    await page.close();
  }
  // best of the runs: other load on the machine only ever adds time
  res.sort((a, b) => a.ms - b.ms);
  return res[0];
}

/** Change render features of the current level in place (the feature breakdown). */
const VARIANT = async ({ change }) => {
  const r = window.__game.game.renderer;
  r.quality = { ...r.quality, ...change };
  r.applyShadowQuality();
  r.buildComposer();
  r.resize();
  if (change.noShadows) r.sun.castShadow = false;
  return true;
};

async function breakdown(map) {
  const MED = { maxPixelRatio: 1, shadowMapSize: 2048, shadowRadius: 2.5, bloomScale: 0.5, msaa: 0, ao: false };
  const variants = [
    ['High (as shipped)', 'high', {}],
    ['High, GTAO off', 'high', { ao: false }],
    ['High, MSAA 4 → off (FXAA)', 'high', { msaa: 0 }],
    ['High, shadow map 4096 → 2048', 'high', { shadowMapSize: 2048, shadowRadius: 2.5 }],
    ['High, bloom full res (before Stage 10)', 'high', { bloomScale: 1 }],
    ['High, bloom half res (Stage 10)', 'high', { bloomScale: 0.5 }],
    ['High, sun shadows off', 'high', { noShadows: true }],
    ['High, all render features at Medium values', 'high', { ...MED }],
    ['Medium (as shipped)', 'medium', {}],
    ['Medium + GTAO', 'medium', { ao: true }],
    ['Medium + MSAA 4', 'medium', { msaa: 4 }],
    ['Medium + 4096 shadows', 'medium', { shadowMapSize: 4096, shadowRadius: 3 }],
    ['Medium + full-res bloom', 'medium', { bloomScale: 1 }],
    ['Low (as shipped)', 'low', {}],
  ];
  const rows = [];
  for (const [name, tier, change] of variants) {
    const res = [];
    for (let i = 0; i < runs; i++) {
      const page = await openMatch(map, tier);
      if (Object.keys(change).length) await page.evaluate(VARIANT, { change });
      res.push(await page.evaluate(MEASURE));
      await page.close();
    }
    res.sort((a, b) => a.ms - b.ms);
    rows.push({ name, ...res[0] });
    console.log(`${name.padEnd(46)} ${String(res[0].ms).padStart(6)} ms  p95 ${String(res[0].p95).padStart(6)}  calls ${res[0].calls}  buffer ${res[0].buffer.join('×')}`);
  }
  return rows;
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
  // shadow presets (Renderer.setShadowOverride): near-map splits and PCF radius
  near4096: { shadow: { nearShadowSize: 4096 } },
  near4096x40: { shadow: { nearShadowSize: 4096, nearShadowExtent: 40 } },
  pcf15: { shadow: { shadowRadius: 1.5 } },
  // graphics settings (issues #73 / #74) on top of the tier's level, as the settings menu folds them in
  'shadows-off': { gfx: { shadows: 'off' } },
  'shadows-low': { gfx: { shadows: 'low' } },
  'shadows-medium': { gfx: { shadows: 'medium' } },
  'shadows-high': { gfx: { shadows: 'high' } },
  'shadows-ultra': { gfx: { shadows: 'ultra' } },
  'dist-24': { gfx: { shadowDistance: '24' } },
  'dist-64': { gfx: { shadowDistance: '64' } },
  'aa-off': { gfx: { aa: 'off' } },
  'aa-fxaa': { gfx: { aa: 'fxaa' } },
  'aa-msaa2': { gfx: { aa: 'msaa2' } },
  'aa-msaa2fxaa': { gfx: { aa: 'msaa2+fxaa' } },
  'aa-msaa4': { gfx: { aa: 'msaa4' } },
  'aa-msaa8': { gfx: { aa: 'msaa8' } },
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
      await page.evaluate(async ({ o, scale }) => {
        const rr = window.__game.game.renderer;
        const { shadow, gfx, ...pipe } = o ?? {};
        // graphics settings: the tier's level with them folded in (the page is pinned by ?quality=,
        // which ignores setQualityConfig, so the config is swapped in place); none = the plain level
        const { resolveQuality } = await import('/src/client/render/world/graphicsSettings.ts');
        rr.quality = resolveQuality(rr.quality.level, gfx ?? {});
        rr.applyShadowQuality();
        rr.setPipelineOverride(o && Object.keys(pipe).length ? pipe : null);
        rr.setShadowOverride?.(shadow ?? null);
        if (scale) rr.setRenderScale(scale);
        // settle: a new near box size is cut into tiles over a few dozen frames (SunShadows)
        for (let i = 0; i < 60; i++) rr.render();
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

const result = { size: `${W}x${H}`, dsf, runs, at: new Date().toISOString(), tiers: {} };
try {
  const gpu = await (async () => {
    const page = await browser.newPage();
    await page.goto(base);
    const s = await page.evaluate(() => {
      const c = document.createElement('canvas').getContext('webgl2');
      const ext = c?.getExtension('WEBGL_debug_renderer_info');
      return ext ? c.getParameter(ext.UNMASKED_RENDERER_WEBGL) : c?.getParameter(c.RENDERER);
    });
    await page.close();
    return s;
  })();
  result.gpu = gpu;
  console.log(`renderer: ${gpu}  viewport ${W}×${H} @${dsf}x  best of ${runs}`);
  if (args.pipes) {
    // pipeline A/B in one match per tier (see comparePipes): the same frame state for every preset
    result.pipes = {};
    for (const map of maps)
      for (const q of qualities) {
        console.log(`${map} ${q}:`);
        const page = await openMatch(map, q);
        await page.evaluate(() => (window.__game.game.timeScale = 0));
        result.pipes[`${map}-${q}`] = await comparePipes(page, args.pipes.split(','), Number(args.rounds ?? 3), args.shots ? `${out}/battle-${map}-${q}-${W}x${H}@${dsf}` : null);
        await page.close();
      }
  } else if (args.breakdown) {
    result.breakdown = await breakdown(maps[0]);
  } else {
    for (const map of maps) {
      result.tiers[map] = {};
      for (const q of qualities) {
        const r = await measure(map, q);
        result.tiers[map][q] = r;
        console.log(`${map.padEnd(9)} ${q.padEnd(7)} ${String(r.ms).padStart(6)} ms  p95 ${String(r.p95).padStart(6)}  calls ${r.calls}  tris ${r.tris}  buffer ${r.buffer.join('×')}  tier ${r.tier}  scale ${r.scale}`);
      }
    }
  }
  const name = `${out}/bench-${args.pipes ? 'pipes' : args.breakdown ? 'breakdown' : 'tiers'}-${W}x${H}@${dsf}${args.tag ? `-${args.tag}` : ''}.json`;
  writeFileSync(name, JSON.stringify(result, null, 2));
  console.log('wrote', name);
} finally {
  await browser.close();
  await server?.close();
}
process.exit(0);
