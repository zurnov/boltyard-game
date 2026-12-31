// Picker timings (map thumbnails, 2026-11-13): runs unchanged on a tree with or without map
// thumbnails, so a base and a branch can be compared. Per run, in a fresh headless Chrome page at
// 1280 x 720 (device pixel ratio 2 = Retina):
//   garage   page load → garage ready (boot screen gone)
//   custom   click Custom battle → its box painted (two frames later); customJs = the click's script time
//   lobby    click Create lobby → the lobby screen painted (two frames later)
//   *Thumbs  the same click → every map picture on screen drawn (only with thumbnails)
//   *Long    long tasks (> 50 ms) in the 2 s after the click, ms each
// Prints every run, then best and median. Starts its own game server and Vite on free ports.
// Usage: node scripts/picker-timing.mjs [runs=5]
import { chromium } from 'playwright-core';
import { gpuArgs } from './chrome-gpu.ts';
import { spawn } from 'node:child_process';
import { createServer as netServer } from 'node:net';

const runs = Number(process.argv[2] ?? 5);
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
const srv = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts', '--port', String(port)], { stdio: ['ignore', 'pipe', 'pipe'] });
srv.stdout.on('data', (d) => log.push(String(d)));
await new Promise((res, rej) => {
  const t = setTimeout(() => rej(new Error('server did not start')), 20000);
  const iv = setInterval(() => log.join('').includes('listening') && (clearTimeout(t), clearInterval(iv), res()), 100);
});
const { createServer } = await import('vite');
const vite = await createServer({ server: { port: 0, strictPort: false, hmr: false, watch: null }, logLevel: 'warn' });
await vite.listen();
const base = vite.resolvedUrls?.local?.[0] ?? `http://localhost:${vite.config.server.port}/`;
const ws = `ws://127.0.0.1:${port}`;
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: [...gpuArgs(), '--enable-gpu'] });

/** In the page: watch long tasks from now on. */
const watchLong = () => {
  window.__long = [];
  new PerformanceObserver((l) => window.__long.push(...l.getEntries().map((e) => Math.round(e.duration)))).observe({ type: 'longtask' });
};
/** In the page: ms from `t0` until `sel` is visible and two frames have been painted. */
const paintedAfter = (sel) =>
  new Promise((res) => {
    const t0 = window.__t0;
    const tick = () => {
      const e = document.querySelector(sel);
      if (e && e.offsetParent !== null) requestAnimationFrame(() => requestAnimationFrame(() => res(Math.round(performance.now() - t0))));
      else requestAnimationFrame(tick);
    };
    tick();
  });
/** In the page: ms from `t0` until every map picture inside `sel` that is on screen is drawn (null without thumbnails). */
const thumbsAfter = (sel) =>
  new Promise((res) => {
    const t0 = window.__t0;
    const end = performance.now() + 8000;
    const tick = () => {
      const imgs = [...document.querySelectorAll(`${sel} img.mt-thumb`)].filter((i) => {
        const r = i.getBoundingClientRect();
        return i.offsetParent !== null && r.bottom > 0 && r.top < innerHeight;
      });
      if (!imgs.length && !document.querySelector(`${sel} img.mt-thumb`)) return res(null);
      if (imgs.every((i) => i.dataset.drawn === '1' && i.complete)) return res(Math.round(performance.now() - t0));
      if (performance.now() > end) return res(-1);
      requestAnimationFrame(tick);
    };
    tick();
  });

const rows = [];
let exitCode = 1;
try {
  for (let r = 0; r < runs; r++) {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 2 });
    const page = await ctx.newPage();
    const row = {};
    // garage
    const t0 = Date.now();
    await page.goto(new URL(`/?name=Timer${r}`, base).href);
    await page.waitForFunction(() => window.__game && window.__game.state === 'garage' && !document.getElementById('boot'), null, { timeout: 60000, polling: 20 });
    row.garage = Date.now() - t0;
    await page.waitForTimeout(1500); // let the garage settle
    // custom battle
    await page.evaluate(watchLong);
    await page.click('[data-action="play"]');
    row.customJs = await page.evaluate(() => {
      window.__t0 = performance.now();
      document.querySelector('[data-play="practice"]').click();
      return Math.round((performance.now() - window.__t0) * 10) / 10;
    });
    row.custom = await page.evaluate(paintedAfter, '.g-custom');
    row.customThumbs = await page.evaluate(thumbsAfter, '.g-custom');
    await page.waitForTimeout(2000);
    row.customLong = await page.evaluate(() => window.__long);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    // online lobby (the panel connects first; the timing starts at Create lobby)
    await page.goto(new URL(`/?online=1&name=Timer${r}&server=${encodeURIComponent(ws)}`, base).href);
    await page.waitForSelector('[data-net="create"]', { timeout: 60000 });
    await page.waitForTimeout(1500);
    await page.evaluate(watchLong);
    await page.evaluate(() => {
      window.__t0 = performance.now();
      document.querySelector('[data-net="create"]').click();
    });
    row.lobby = await page.evaluate(paintedAfter, '.net-lobby .net-pool');
    row.lobbyThumbs = await page.evaluate(thumbsAfter, '.net-lobby');
    await page.waitForTimeout(2000);
    row.lobbyLong = await page.evaluate(() => window.__long);
    rows.push(row);
    console.log(`run ${r + 1}:`, JSON.stringify(row));
    await ctx.close();
  }
  const stat = (k) => {
    const v = rows.map((x) => x[k]).filter((x) => typeof x === 'number' && x >= 0).sort((a, b) => a - b);
    return v.length ? `best ${v[0]} ms, median ${v[Math.floor(v.length / 2)]} ms` : 'n/a';
  };
  for (const k of ['garage', 'customJs', 'custom', 'customThumbs', 'lobby', 'lobbyThumbs']) console.log(`${k.padEnd(13)} ${stat(k)}`);
  for (const k of ['customLong', 'lobbyLong']) console.log(`${k.padEnd(13)} ${rows.map((x) => `[${x[k].join(',')}]`).join(' ')}`);
  exitCode = 0;
} catch (e) {
  console.error(e);
} finally {
  await browser.close();
  await vite.close();
  srv.kill();
}
process.exit(exitCode);
