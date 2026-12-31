// Map thumbnails in the pickers: screenshots of Custom battle, the online lobby's map pool, the
// lobby browser row and the large preview, at 1280 x 720 with device pixel ratio 1 and 2, and
// the draw time of each thumbnail (data-draw-ms on the pictures). Fails on a console error (CSP
// violations included), a pickable map without a drawn thumbnail, map items worked out before a
// picker opens, or pictures kept after Custom battle closes.
//   default  Vite dev server + a game server from source, on free ports
//   --prod   the production build: `npm run build:deploy` (skip with --no-build), then
//            `node dist-server/serve.mjs` on a free port with a join code and a scratch DATA_DIR,
//            under the server's Content-Security-Policy, the worker loaded as the built chunk
// Usage: node scripts/thumb-shots.mjs [outDir=shots/thumbs | shots/thumbs-prod] [--prod] [--no-build]
import { chromium } from 'playwright-core';
import { gpuArgs } from './chrome-gpu.ts';
import { execSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer as netServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const args = process.argv.slice(2);
const prod = args.includes('--prod');
const out = args.find((a) => !a.startsWith('--')) ?? (prod ? 'shots/thumbs-prod' : 'shots/thumbs');
mkdirSync(out, { recursive: true });
const JOIN_CODE = 'thumb-shots-test';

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
let srv;
let vite = null;
let base;
/** Appended to the online pages' URL: the dev pages need the game server's address. */
let serverParam = '';
let dataDir = null;
const attach = (p) => {
  p.stdout.on('data', (d) => serverLog.push(...String(d).split('\n').filter(Boolean)));
  p.stderr.on('data', (d) => console.log('  [server:err]', String(d).trim()));
  return p;
};
if (prod) {
  if (!args.includes('--no-build')) {
    console.log('building: npm run build:deploy');
    execSync('npm run build:deploy', { stdio: ['ignore', 'ignore', 'inherit'] });
  }
  dataDir = mkdtempSync(join(tmpdir(), 'thumb-shots-data-'));
  srv = attach(spawn(process.execPath, ['dist-server/serve.mjs'], { env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', JOIN_CODE, DATA_DIR: dataDir }, stdio: ['ignore', 'pipe', 'pipe'] }));
  base = `http://127.0.0.1:${port}/`;
  const t0 = Date.now();
  for (;;) {
    if (Date.now() - t0 > 30000) throw new Error('production server did not answer /healthz');
    const ok = await fetch(new URL('/healthz', base)).then((r) => r.ok, () => false);
    if (ok) break;
    await new Promise((r) => setTimeout(r, 200));
  }
  console.log('production build served at', base);
} else {
  srv = attach(spawn(process.execPath, ['--import', 'tsx', 'server/index.ts', '--port', String(port)], { stdio: ['ignore', 'pipe', 'pipe'] }));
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
  vite = await createServer({ server: { port: 0, strictPort: false, hmr: false, watch: null }, logLevel: 'warn' });
  await vite.listen();
  base = vite.resolvedUrls?.local?.[0] ?? `http://localhost:${vite.config.server.port}/`;
  serverParam = `&server=${encodeURIComponent(`ws://127.0.0.1:${port}`)}`;
  console.log('vite', base, 'server', port);
}
let exitCode = 1;
const errors = [];
const cspViolations = [];
/** Collects a page's CSP violations before it closes. */
const collectCsp = async (page, name) => cspViolations.push(...(await page.evaluate(() => window.__csp ?? []).catch(() => [])).map((v) => `[${name}] ${v}`));
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: [...gpuArgs(), '--enable-gpu'] });

function assert(cond, msg) {
  if (!cond) throw new Error(`ASSERT: ${msg}`);
  console.log(`  ok  ${msg}`);
}

async function newPage(name, dpr, width = 1280, height = 720) {
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: dpr });
  // The production server wants its join code (remembered as a player's browser would), and any
  // Content-Security-Policy violation is collected.
  await ctx.addInitScript((code) => {
    try {
      localStorage.setItem('boltyard.joinCode', code);
    } catch {}
    window.__csp = [];
    document.addEventListener('securitypolicyviolation', (e) => window.__csp.push(`${e.violatedDirective} ${e.blockedURI}`));
  }, JOIN_CODE);
  const page = await ctx.newPage();
  page.on('console', (m) => m.type() === 'error' && errors.push(`[${name}] ${m.text()}`));
  page.on('pageerror', (e) => errors.push(`[${name}] [pageerror] ${e.message}`));
  return page;
}

async function shot(page, name) {
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${out}/${name}.png` });
  console.log(`  shot ${out}/${name}.png`);
}

/** Every thumbnail image inside `sel` has its picture drawn and loaded. */
async function thumbsDrawn(page, sel) {
  await page.waitForFunction((s) => [...document.querySelectorAll(`${s} img.mt-thumb`)].every((i) => i.dataset.drawn === '1' && i.complete && i.naturalWidth > 1), sel, { timeout: 15000 });
  return page.evaluate((s) => document.querySelectorAll(`${s} img.mt-thumb`).length, sel);
}

try {
  for (const dpr of [1, 2]) {
    const tag = `${dpr}x`;
    // ---- Custom battle (offline)
    const page = await newPage(`custom-${tag}`, dpr);
    await page.goto(new URL('/', base).href);
    await page.waitForFunction(() => window.__game && window.__game.state === 'garage' && !document.getElementById('boot'), null, { timeout: 60000 });
    await page.waitForTimeout(500);
    const builtAtBoot = await page.evaluate(() => performance.getEntriesByName('boltyard:map-items').length);
    assert(builtAtBoot === 0, `no map items worked out before a picker opens (${tag})`);
    await page.locator('[data-action="play"]').first().click();
    await page.locator('[data-play="practice"]').first().click();
    await page.waitForSelector('.g-custom');
    // Scroll the map list through so every card becomes visible and gets drawn.
    const list = page.locator('.g-custom__maps');
    for (let i = 0; i < 6; i++) {
      await list.evaluate((e) => e.scrollBy(0, 200));
      await page.waitForTimeout(150);
    }
    await list.evaluate((e) => e.scrollTo(0, 0));
    const n = await thumbsDrawn(page, '.g-custom__maps');
    const offered = await page.locator('.g-custom__maps [data-k="map"]').count();
    assert(n === offered && n >= 5, `Custom battle: all ${offered} map cards show a drawn thumbnail (${tag})`);
    await shot(page, `custom-battle-${tag}`);
    // Scroll first, then point: scrolling the list closes an open preview.
    const hm = page.locator('.g-custom__maps [data-k="map"][data-v="wrenfield2"]');
    await hm.scrollIntoViewIfNeeded();
    await page.waitForTimeout(300);
    await hm.hover();
    await page.waitForSelector('.mt-preview img.mt-thumb', { timeout: 5000 });
    await thumbsDrawn(page, '.mt-preview');
    await shot(page, `custom-preview-${tag}`);
    if (dpr === 2) {
      // Every map side by side (the Custom battle card pictures, enlarged): can they be told apart?
      await page.mouse.move(5, 5);
      await page.evaluate(() => {
        const sheet = document.createElement('div');
        sheet.id = 'thumb-sheet';
        sheet.style.cssText = 'position:fixed;inset:0;z-index:9999;display:grid;grid-template-columns:repeat(4,1fr);gap:10px;padding:12px;background:#1f1b18;font:800 13px Nunito,sans-serif;color:#fff4dc';
        for (const img of document.querySelectorAll('.g-custom__maps img.mt-thumb')) {
          const cell = document.createElement('div');
          const big = img.cloneNode();
          big.style.cssText = 'width:100%;height:auto';
          cell.append(big, img.closest('.g-mapcard').querySelector('.g-mapcard__name').textContent);
          sheet.appendChild(cell);
        }
        document.body.appendChild(sheet);
      });
      await shot(page, 'all-maps-sheet');
      await page.evaluate(() => document.getElementById('thumb-sheet').remove());
    }
    // Draw times ride on the pictures (data-draw-ms / data-ready-ms): the cards and the preview.
    const times = await page.evaluate(() =>
      [...document.querySelectorAll('img.mt-thumb[data-drawn]')].map((i) => ({ id: i.dataset.thumb, size: i.className.match(/mt-thumb--(\w+)/)[1], draw: Number(i.dataset.drawMs), ready: Number(i.dataset.readyMs) })),
    );
    // Closing the picker frees its pictures: a card's blob URL no longer loads.
    const cardUrl = await page.locator('.g-custom__maps img.mt-thumb[data-drawn]').first().getAttribute('src');
    await page.mouse.move(5, 5);
    await page.keyboard.press('Escape');
    await page.waitForSelector('.g-custom', { state: 'detached', timeout: 5000 });
    const before = errors.length;
    // (Loaded as an image: the production CSP allows blob: images, not blob: fetches.)
    const freed = await page.evaluate(
      (u) =>
        new Promise((res) => {
          const probe = new Image();
          probe.onload = () => res(false);
          probe.onerror = () => res(true);
          probe.src = u;
        }),
      cardUrl,
    );
    await page.waitForTimeout(100);
    errors.splice(before); // the revoked URL's failed fetch is what this proves, not an error
    assert(freed, `closing Custom battle releases its map pictures (${tag})`);
    for (const t of times) if (t.id === 'wrenfield2') console.log(`  wrenfield2/${t.size}@${tag}: draw ${t.draw} ms, ready ${t.ready} ms`);
    const draws = times.map((t) => t.draw);
    console.log(`  ${draws.length} pictures on screen (${tag}): draw max ${Math.max(...draws)} ms, sum ${draws.reduce((a, b) => a + b, 0).toFixed(1)} ms`);
    await collectCsp(page, `custom-${tag}`);
    await page.context().close();

    // ---- Online: lobby browser, create a lobby (host view)
    const host = await newPage(`host-${tag}`, dpr);
    await host.goto(new URL(`/?online=1&name=Host${dpr}${serverParam}`, base).href);
    await host.waitForSelector('[data-net="create"]', { timeout: 30000 });
    // Long tasks (> 50 ms) on the main thread while the lobby opens and its pictures are drawn.
    await host.evaluate(() => {
      window.__longTasks = [];
      new PerformanceObserver((l) => window.__longTasks.push(...l.getEntries().map((e) => Math.round(e.duration)))).observe({ type: 'longtask' });
    });
    await host.locator('[data-net="create"]').click();
    await host.waitForSelector('.net-pool .net-map', { timeout: 15000 });
    // The lobby box scrolls at 720 px: bring the whole pool into view once.
    await host.locator('.net-pool .net-map').last().scrollIntoViewIfNeeded();
    await host.waitForTimeout(300);
    const pn = await thumbsDrawn(host, '.net-pool');
    const pool = await host.locator('.net-pool .net-map').count();
    assert(pn >= pool && pool >= 5, `lobby map pool: all ${pool} maps show a drawn thumbnail (${tag})`);
    console.log(`  long tasks while the lobby opened and drew its pictures (${tag}):`, JSON.stringify(await host.evaluate(() => window.__longTasks)));
    await shot(host, `lobby-picker-${tag}`);
    await host.locator('.net-box').evaluate((e) => e.scrollTo(0, 0));
    await shot(host, `lobby-top-${tag}`);
    await host.locator('.net-pool .net-map').last().scrollIntoViewIfNeeded();
    const hmTile = host.locator('.net-pool .net-map[data-map="wrenfield2"] .net-map__toggle');
    await hmTile.scrollIntoViewIfNeeded();
    await host.waitForTimeout(300);
    await hmTile.hover();
    await host.waitForSelector('.mt-preview img.mt-thumb', { timeout: 5000 });
    await thumbsDrawn(host, '.mt-preview');
    await shot(host, `lobby-preview-${tag}`);
    // Pool of several maps: rotation.
    await host.locator('[data-net="pool-rotation"]').click();
    await host.waitForTimeout(400);

    // ---- A second player sees the room in the browser and joins (read-only view of the map)
    const guest = await newPage(`guest-${tag}`, dpr);
    await guest.goto(new URL(`/?online=1&name=Guest${dpr}${serverParam}`, base).href);
    await guest.waitForSelector('.net-rooms .net-room[data-room]', { timeout: 30000 });
    await thumbsDrawn(guest, '.net-rooms');
    await shot(guest, `lobby-browser-${tag}`);
    await guest.locator('.net-rooms .net-room[data-room] [data-net="join"]').first().click();
    await guest.waitForSelector('.net-lhead', { timeout: 15000 });
    await thumbsDrawn(guest, '.net-lhead');
    await shot(guest, `lobby-guest-${tag}`);
    // A guest's pool cards are read-only (disabled toggles), yet pointing at one shows the preview.
    const guestTile = guest.locator('.net-pool .net-map:not([hidden])').first();
    await guestTile.scrollIntoViewIfNeeded();
    await guest.waitForTimeout(300);
    await guestTile.hover();
    await guest.waitForSelector('.mt-preview img.mt-thumb', { timeout: 5000 });
    assert(true, `a guest's read-only pool card shows the map preview (${tag})`);
    await shot(guest, `lobby-guest-preview-${tag}`);
    await collectCsp(guest, `guest-${tag}`);
    await collectCsp(host, `host-${tag}`);
    await guest.context().close();
    await host.context().close();
  }

  assert(cspViolations.length === 0, `no Content-Security-Policy violations${cspViolations.length ? `: ${cspViolations.join(', ')}` : ''}`);
  assert(errors.length === 0, `no console errors${errors.length ? `:\n${errors.join('\n')}` : ''}`);
  exitCode = 0;
} catch (e) {
  console.error(e);
  if (errors.length) console.error(errors.join('\n'));
} finally {
  await browser.close();
  await vite?.close();
  srv.kill();
  if (dataDir) rmSync(dataDir, { recursive: true, force: true });
}
process.exit(exitCode);
