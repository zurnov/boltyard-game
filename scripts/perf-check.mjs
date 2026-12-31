// Stage 10 performance safety net, shown in a real browser (npm run check:perf).
// Starts its own Vite dev server and headless Chrome, runs four scenarios one after another
// and prints the numbers over time (one line per second):
//   0. Auto, fresh device: the start-up benchmark runs in the garage; its result and duration.
//   1. Dynamic resolution (manual Medium): a match, then a 5120×2880 viewport (GPU load) → the
//      render scale drops; back to 1920×1080 → it recovers. Then CPU throttling ×6 → drops;
//      throttling off → recovers.
//   2. Auto step-down: Auto on High (stored result), 2560×1440 at device scale 2 plus CPU
//      throttling so even the scale floor is too slow → High → Medium (→ Low), with the notice
//      and the stored record updated.
//   3. Manual High under the same load: the scale goes to its floor, the level stays High.
//   4. Issue #75: target "display rate" on a simulated 120 Hz display (an rAF shim delivering
//      callbacks on an 8.33 ms grid; headless Chrome's own rAF stays at 60) → the controller's
//      budget is 8.3 ms and the pacer never paces down; the default target there keeps 16.7 ms.
//      A 30 fps frame-rate limit on the 60 Hz display renders half the callbacks.
// `--only=benchmark,dynres,stepdown,manual,target` runs some of them.
// Exit 1 if a scenario's expectation fails or the page logs an error; the failed checks are
// repeated just above the verdict. Load-sensitive: run it
// alone on a quiet machine.
import { chromium } from 'playwright-core';
import { gpuArgs } from './chrome-gpu.ts';
import { mkdirSync, writeFileSync } from 'node:fs';

const out = 'shots/perf';
mkdirSync(out, { recursive: true });
const { createServer } = await import('vite');
const server = await createServer({ server: { port: 0, strictPort: false, hmr: false, watch: null }, logLevel: 'warn' });
await server.listen();
const base = server.resolvedUrls?.local?.[0] ?? `http://localhost:${server.config.server.port}/`;
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: [...gpuArgs(), '--enable-gpu'] });

const onlyArg = process.argv.find((a) => a.startsWith('--only='));
const only = onlyArg ? new Set(onlyArg.slice(7).split(',')) : null;
const want = (name) => !only || only.has(name);
const results = [];
const errors = [];
const fail = (name, msg) => {
  results.push({ name, ok: false, msg });
  console.log(`  ✗ ${msg}`);
};
const pass = (name, msg) => {
  results.push({ name, ok: true, msg });
  console.log(`  ✓ ${msg}`);
};

async function newPage({ width = 1920, height = 1080, dsf = 1 } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: dsf });
  const page = await ctx.newPage();
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`[${m.type()}] ${m.text()}`);
  });
  page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));
  const cdp = await ctx.newCDPSession(page);
  return { ctx, page, cdp };
}

const snap = (page) => page.evaluate(() => window.__game.game.perf.debug());
const line = (t, d) =>
  `  t=${String(t).padStart(3)}s  fps ${String(d.fps).padStart(3)}  frame ${d.frameAvgMs.toFixed(1).padStart(5)} ms (worst ${d.frameWorstMs.toFixed(0).padStart(3)})  gpu ${d.gpuMs === null ? '  n/a' : d.gpuMs.toFixed(1).padStart(5)}  cpu ${d.cpuMs.toFixed(1).padStart(5)}  smoothed ${d.smoothedMs.toFixed(1).padStart(5)}  scale ${d.scale.toFixed(2)}  ${String(d.buffer[0]).padStart(4)}×${String(d.buffer[1]).padEnd(4)}  ${d.tier.padEnd(6)} ${d.mode}`;

/** Sample every second for `secs`, printing; returns the samples. */
async function watch(page, t0, secs, label) {
  if (label) console.log(`  -- ${label}`);
  const rows = [];
  for (let i = 0; i < secs; i++) {
    await page.waitForTimeout(1000);
    const d = await snap(page);
    const t = Math.round((Date.now() - t0) / 1000);
    rows.push({ t, ...d });
    console.log(line(t, d));
  }
  return rows;
}

async function startMatch(page, params = '') {
  await page.goto(new URL(`/?quick=1&autoplay=1&seed=5&mode=tdm&map=foundry2&teamSize=5${params}`, base).href);
  await page.waitForFunction(() => window.__game?.world && window.__game.state === 'match', null, { timeout: 60000 });
  await page.getByText('GOT IT', { exact: false }).first().click({ timeout: 1500 }).catch(() => {});
}

/**
 * A simulated `hz` display: requestAnimationFrame callbacks run on a 1000/hz ms grid with the
 * grid time as their timestamp (a frame that runs long misses grid points, as on a real display).
 */
function fakeDisplay(hz) {
  const period = 1000 / hz;
  const t0 = performance.now();
  let queue = [];
  let nextId = 1;
  const pump = () => {
    const now = performance.now();
    const tick = t0 + Math.floor((now - t0) / period) * period;
    const due = queue;
    queue = [];
    for (const { id, cb } of due) if (id) cb(tick);
    setTimeout(pump, Math.max(0, tick + period - performance.now()));
  };
  window.requestAnimationFrame = (cb) => {
    const id = nextId++;
    queue.push({ id, cb });
    return id;
  };
  window.cancelAnimationFrame = (id) => {
    for (const e of queue) if (e.id === id) e.id = 0;
  };
  setTimeout(pump, period);
}

async function seedStorage(page, { quality, autoTier, settings = {} }) {
  // a profile with this quality setting (and, for Auto, a stored benchmark result so it does
  // not run again) — written before the game loads
  await page.goto(new URL('/?quality=low', base).href);
  await page.waitForFunction(() => window.__game?.state, null, { timeout: 60000 });
  await page.evaluate(
    ({ quality, autoTier, settings }) => {
      const g = window.__game;
      g.profile.data.settings.quality = quality;
      Object.assign(g.profile.data.settings, settings);
      g.profile.data.flags.controlsSeen = true;
      g.profile.save();
      if (autoTier) {
        const r = g.game.perf.device.renderer ?? '';
        localStorage.setItem('boltyard.perf.v1', JSON.stringify({ v: 2, renderer: r, tier: autoTier, source: 'benchmark', guess: 'medium', ceiling: 'high', measured: {}, pixels: 0, at: new Date().toISOString() }));
      } else localStorage.removeItem('boltyard.perf.v1');
    },
    { quality, autoTier, settings },
  );
}

const setThrottle = (cdp, rate) => cdp.send('Emulation.setCPUThrottlingRate', { rate });
const setViewport = (cdp, width, height, dsf) => cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: dsf, mobile: false });

let exitCode = 1;
try {
  // ---------------------------------------------------------------- 0. benchmark
  if (want('benchmark')) {
    const name = 'benchmark';
    console.log('\n[0] Auto on a fresh device: start-up benchmark in the garage');
    const { ctx, page } = await newPage();
    await page.goto(base);
    await page.evaluate(() => localStorage.removeItem('boltyard.perf.v1'));
    const t0 = Date.now();
    await page.goto(base);
    await page.waitForFunction(() => window.__game?.state === 'garage', null, { timeout: 60000 });
    const tGarage = Date.now();
    await page.waitForFunction(() => window.__game.game.perf.record && !window.__game.game.perf.debug().benchRunning, null, { timeout: 15000 }).catch(() => {});
    const d = await snap(page);
    for (const l of d.log) console.log(`  ${(l.t / 1000).toFixed(2)}s  ${l.what}`);
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('boltyard.perf.v1') ?? 'null'));
    const start = d.log.find((l) => l.what.startsWith('benchmark start'));
    const done = d.log.find((l) => l.what.startsWith('benchmark done'));
    console.log(`  page load → garage ${tGarage - t0} ms; benchmark ${done && start ? Math.round(done.t - start.t) : '?'} ms; label "${await page.evaluate(() => window.__game.game.perf.autoLabel())}"`);
    console.log(`  stored: ${JSON.stringify(stored)}`);
    if (stored?.tier && done && done.t - start.t < 1500) pass(name, `benchmark picked ${stored.tier} in ${Math.round(done.t - start.t)} ms, stored with the renderer string`);
    else fail(name, 'benchmark did not finish within 1.5 s or nothing was stored');
    await ctx.close();
  }

  // ---------------------------------------------------------------- 1. dynamic resolution
  if (want('dynres')) {
    const name = 'dynres';
    console.log('\n[1] Dynamic resolution, manual Medium');
    const { ctx, page, cdp } = await newPage();
    await seedStorage(page, { quality: 'medium' });
    await startMatch(page, '&perf=1');
    const t0 = Date.now();
    await watch(page, t0, 4, 'no load (1920×1080)');
    await setViewport(cdp, 5120, 2880, 1);
    const load = await watch(page, t0, 12, 'GPU load: viewport 5120×2880');
    await page.screenshot({ path: `${out}/check-dynres-load.png` });
    await setViewport(cdp, 1920, 1080, 1);
    const rec = await watch(page, t0, 18, 'load removed: back to 1920×1080');
    const minLoad = Math.min(...load.map((r) => r.scale));
    const endScale = rec[rec.length - 1].scale;
    if (minLoad < 0.99) pass(name, `GPU load: scale dropped to ${minLoad.toFixed(2)}`);
    else fail(name, 'GPU load: scale never dropped');
    if (endScale > 0.99) pass(name, `recovered to ${endScale.toFixed(2)} after the load went away`);
    else fail(name, `did not recover (scale ${endScale.toFixed(2)})`);

    await setThrottle(cdp, 6);
    const cpu = await watch(page, t0, 10, 'CPU throttling ×6');
    await setThrottle(cdp, 1);
    const cpuRec = await watch(page, t0, 28, 'throttling off');
    const minCpu = Math.min(...cpu.map((r) => r.scale));
    const endCpu = cpuRec[cpuRec.length - 1].scale;
    if (minCpu < 0.99) pass(name, `CPU load: scale dropped to ${minCpu.toFixed(2)}`);
    else fail(name, 'CPU load: scale never dropped');
    if (endCpu > 0.99) pass(name, `recovered to ${endCpu.toFixed(2)}`);
    else fail(name, `did not recover from the CPU load (scale ${endCpu.toFixed(2)})`);
    const tierSame = cpuRec.every((r) => r.tier === 'medium');
    if (tierSame) pass(name, 'manual Medium kept throughout');
    else fail(name, 'manual level changed');
    const d = await snap(page);
    console.log('  log:');
    for (const l of d.log) console.log(`    ${(l.t / 1000).toFixed(1)}s  ${l.what}`);
    await ctx.close();
  }

  // ---------------------------------------------------------------- 2. Auto step-down
  if (want('stepdown')) {
    const name = 'stepdown';
    console.log('\n[2] Auto step-down: Auto on High, 2560×1440 @2x + CPU throttling ×6');
    const { ctx, page, cdp } = await newPage();
    await seedStorage(page, { quality: 'auto', autoTier: 'high' });
    await startMatch(page, '&perf=1');
    const t0 = Date.now();
    const before = await watch(page, t0, 3, 'no load (1920×1080, Auto → High from the stored result)');
    await setViewport(cdp, 2560, 1440, 2);
    await setThrottle(cdp, 6);
    let rows = [];
    let notice = null;
    for (let i = 0; i < 40; i++) {
      rows = rows.concat(await watch(page, t0, 1));
      notice ??= await page.evaluate(() => document.querySelector('.perf-notice')?.textContent ?? null);
      if (notice && i % 1 === 0 && rows[rows.length - 1].tier !== 'high') {
        await page.screenshot({ path: `${out}/check-stepdown-notice.png` });
        break;
      }
    }
    rows = rows.concat(await watch(page, t0, 8, 'still loaded'));
    await setThrottle(cdp, 1);
    await setViewport(cdp, 1920, 1080, 1);
    const after = await watch(page, t0, 10, 'load removed (no step back up during play)');
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('boltyard.perf.v1') ?? 'null'));
    const d = await snap(page);
    console.log('  log:');
    for (const l of d.log) console.log(`    ${(l.t / 1000).toFixed(1)}s  ${l.what}`);
    console.log(`  notice: "${notice}"  stored: ${JSON.stringify({ tier: stored?.tier, source: stored?.source })}`);
    const lastTier = after[after.length - 1].tier;
    if (before[0].tier === 'high' && lastTier !== 'high') pass(name, `Auto stepped down High → ${lastTier}`);
    else fail(name, `no step-down (tiers ${before[0].tier} → ${lastTier})`);
    if (notice) pass(name, `notice shown: "${notice}"`);
    else fail(name, 'no notice');
    if (stored?.source === 'stepdown' && stored.tier === lastTier) pass(name, `remembered: ${stored.tier} (stepdown)`);
    else fail(name, 'step-down not stored');
    if (after.every((r) => r.tier === lastTier)) pass(name, 'no step back up during play');
    else fail(name, 'level went back up during play');
    await ctx.close();
  }

  // ---------------------------------------------------------------- 3. manual left alone
  if (want('manual')) {
    const name = 'manual';
    console.log('\n[3] Manual High under the same load');
    const { ctx, page, cdp } = await newPage();
    await seedStorage(page, { quality: 'high' });
    await startMatch(page, '&perf=1');
    const t0 = Date.now();
    await watch(page, t0, 3, 'no load');
    await setViewport(cdp, 2560, 1440, 2);
    await setThrottle(cdp, 6);
    const rows = await watch(page, t0, 26, 'loaded');
    await setThrottle(cdp, 1);
    const d = await snap(page);
    console.log('  log:');
    for (const l of d.log) console.log(`    ${(l.t / 1000).toFixed(1)}s  ${l.what}`);
    const last = rows[rows.length - 1];
    if (rows.every((r) => r.tier === 'high')) pass(name, 'manual High kept');
    else fail(name, 'manual High was changed');
    if (Math.abs(last.scale - last.floor) < 0.01) pass(name, `scale at its floor ${last.floor.toFixed(2)} (${last.buffer.join('×')})`);
    else fail(name, `scale ${last.scale.toFixed(2)} not at the floor ${last.floor.toFixed(2)}`);
    if (d.log.some((l) => l.what.includes('level kept (manual)'))) pass(name, 'controller asked for a step-down and it was refused (manual)');
    else fail(name, 'no refused step-down logged');
    await ctx.close();
  }

  // ---------------------------------------------------------------- 4. target and limit (#75)
  if (want('target')) {
    const name = 'target';
    const near = (a, b, tol) => typeof a === 'number' && Math.abs(a - b) <= tol;
    for (const [label, graphics] of [['target "display rate"', { fpsTarget: 'display' }], ['default target (60)', {}]]) {
      console.log(`\n[4] ${label}, manual Low, on a simulated 120 Hz display`);
      const { ctx, page } = await newPage();
      await page.addInitScript(fakeDisplay, 120);
      await seedStorage(page, { quality: 'low', settings: { graphics } });
      await startMatch(page, '&perf=1');
      const t0 = Date.now();
      const rows = await watch(page, t0, 8, 'battle');
      const last = rows[rows.length - 1];
      console.log(`  display ${last.pacer.displayMs?.toFixed(2)} ms, target ${last.targetFps.toFixed(1)} fps, budget ${last.budgetMs.toFixed(2)} ms, divisor ${last.pacer.divisor}; ${last.target}`);
      if (!near(last.pacer.displayMs, 1000 / 120, 0.05)) fail(name, `${label}: the shim's 120 Hz grid was not learned (display ${last.pacer.displayMs} ms)`);
      else if (graphics.fpsTarget === 'display') {
        if (near(last.budgetMs, 1000 / 120, 0.01) && near(last.targetFps, 120, 0.5)) pass(name, `${label}: target 120 fps, budget ${last.budgetMs.toFixed(2)} ms`);
        else fail(name, `${label}: budget ${last.budgetMs} ms, target ${last.targetFps} fps (want 8.33 ms, 120)`);
        if (rows.slice(3).every((r) => r.pacer.divisor === 1)) pass(name, `${label}: never paced down (the render scale follows instead: ${last.scale.toFixed(2)})`);
        else fail(name, `${label}: paced down (divisors ${rows.map((r) => r.pacer.divisor).join(' ')})`);
      } else if (near(last.budgetMs, 1000 / 60, 0.01)) pass(name, `${label}: budget stays ${last.budgetMs.toFixed(2)} ms (60 fps) on the 120 Hz display`);
      else fail(name, `${label}: budget ${last.budgetMs} ms (want 16.67)`);
      await ctx.close();
    }

    console.log('\n[4] 30 fps frame-rate limit, manual Low, headless 60 Hz display');
    const { ctx, page } = await newPage();
    await seedStorage(page, { quality: 'low', settings: { frameCap: '30' } });
    await startMatch(page, '&perf=1');
    const t0 = Date.now();
    await watch(page, t0, 4, 'battle, limit 30');
    const a = await snap(page);
    const rows = await watch(page, t0, 5, 'measured');
    const b = rows[rows.length - 1];
    const share = (b.pacer.renders - a.pacer.renders) / Math.max(1, b.pacer.callbacks - a.pacer.callbacks);
    console.log(`  display ${b.pacer.displayMs?.toFixed(2)} ms, divisor ${b.pacer.divisor} (limit ${b.pacer.capDivisor}), rendered ${(share * 100).toFixed(1)} % of callbacks, budget ${b.budgetMs.toFixed(2)} ms; ${b.target}`);
    // (a late frame renders at once in the next callback and a stall drops callbacks, so on a busy
    // machine the share sits a little over 50 %; with no limit it is 100 %)
    const fps = rows.map((r) => r.fps).sort((x, y) => x - y)[Math.floor(rows.length / 2)];
    if (b.pacer.capDivisor === 2 && share >= 0.45 && share <= 0.7 && fps <= 31) pass(name, `limit 30 on 60 Hz: every 2nd callback, ${(share * 100).toFixed(1)} % rendered, median ${fps} fps`);
    else fail(name, `limit 30 on 60 Hz: divisor ${b.pacer.capDivisor}, ${(share * 100).toFixed(1)} % rendered, median ${fps} fps (want 2, about 50 %, at most 31 fps)`);
    if (near(b.budgetMs, 1000 / 30, 0.05)) pass(name, `the controller judges against the limit: budget ${b.budgetMs.toFixed(2)} ms`);
    else fail(name, `budget ${b.budgetMs} ms under the 30 fps limit (want 33.3)`);
    await ctx.close();
  }

  console.log(errors.length ? `\nCONSOLE ERRORS (${errors.length}):\n${errors.join('\n')}` : '\nNO CONSOLE ERRORS');
  writeFileSync(`${out}/check-perf.json`, JSON.stringify({ results, errors }, null, 2));
  const failed = results.filter((r) => !r.ok);
  const ok = failed.length === 0 && errors.length === 0;
  // the per-second tables push a ✗ far above the end of the output: repeat the failures here
  if (failed.length) console.log(`FAILED CHECKS (${failed.length}):\n${failed.map((r) => `  ✗ [${r.name}] ${r.msg}`).join('\n')}`);
  console.log(ok ? `PERF CHECK PASSED (${results.length} checks)` : `PERF CHECK FAILED (${failed.length} of ${results.length} checks failed${errors.length ? `, ${errors.length} console errors` : ''})`);
  exitCode = ok ? 0 : 1;
} finally {
  await browser.close();
  await server.close();
}
process.exit(exitCode);
