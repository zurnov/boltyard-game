// URL routes, Back and invite links (issue #29): `npm run check:routes`.
//
// Starts the production server entry (server/serve.ts under tsx) on a free port as a friends-only
// server (JOIN_CODE: a random code made for this run, never printed) and a Vite dev server that
// passes /ws, /api and /config.json through to it, so the pages see "their own" server with a join
// code, as on the deployed site. Then, in headless Chrome (separate browser profiles):
//   Host    — the garage writes its screen in the address (#/garage, #/garage/store); Back from the
//             Store returns to the hub, Forward goes to the Store again; Back closes PLAY; through
//             PLAY -> Lobbies (types the join code once) to the lobby list (#/online) and a new lobby
//             (#/lobby/CODE). Back in its lobby only warns (host); a second Back leaves it (#/online).
//             It opens a second lobby, ticks "Include join code" and copies the invite.
//   Guest   — a fresh browser opens that invite: the join code leaves the address bar at once, and
//             it lands seated in the host's lobby with no click and no typing (#/lobby/CODE).
//             It clicks Ready, the host starts the battle (#/battle); Back on either page opens the
//             battle's Esc menu and the page stays in the battle (the address goes back to #/battle).
//   Quick   — `/?lobby=quick#join=<code>` lands in quick play with no click; the deep link has left
//             the address.
// No page's request URL or Referer, and no server log line, may contain the join code. The server's
// own routes are unchanged: /privacy and /config.json answer, an unknown path is 404 (the routes are
// in the fragment, so the server never sees them and needs no SPA fallback).
// Usage: node scripts/route-check.mjs
import { chromium } from 'playwright-core';
import { gpuArgs } from './chrome-gpu.ts';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer as netServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const freePort = () =>
  new Promise((res) => {
    const s = netServer();
    s.listen(0, '127.0.0.1', () => {
      const p = s.address().port;
      s.close(() => res(p));
    });
  });

const JOIN = `route-${randomBytes(6).toString('hex')}`;
const port = await freePort();
const serverLog = [];
const dataDir = mkdtempSync(join(tmpdir(), 'boltyard-routes-'));
const env = { ...process.env, PORT: String(port), HOST: '127.0.0.1', DATA_DIR: dataDir, STATIC_DIR: join(dataDir, 'no-static'), LOBBY_SECONDS: '30', TELEMETRY_DAYS: '0', ALLOWED_ORIGINS: '*', MAX_ROOM_CPU: '0', JOIN_CODE: JOIN };
for (const k of ['LOG_DIR', 'ACCOUNTS_REQUIRED', 'TRUST_PROXY']) delete env[k];
const srv = spawn(process.execPath, ['--import', 'tsx', 'server/serve.ts'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
const keep = (d) => {
  for (const l of String(d).split('\n').filter(Boolean)) {
    serverLog.push(l);
    console.log('  [server]', l.replaceAll(JOIN, '<join code>'));
  }
};
srv.stdout.on('data', keep);
srv.stderr.on('data', keep);
await new Promise((res, rej) => {
  const t = setTimeout(() => rej(new Error('server did not start')), 20000);
  const iv = setInterval(() => {
    if (serverLog.some((l) => l.includes('[boltyard] serving'))) {
      clearTimeout(t);
      clearInterval(iv);
      res();
    }
  }, 100);
});

const { createServer } = await import('vite');
const http = `http://127.0.0.1:${port}`;
const proxy = { '/ws': { target: `ws://127.0.0.1:${port}`, ws: true }, '/api': http, '/config.json': http };
const vite = await createServer({ server: { port: 0, strictPort: false, hmr: false, watch: null, proxy }, logLevel: 'warn' });
await vite.listen();
const base = vite.resolvedUrls?.local?.[0] ?? `http://localhost:${vite.config.server.port}/`;
console.log('vite', base, 'server', http);

const failures = [];
const check = (ok, what) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`);
  if (!ok) failures.push(what);
};

// The server's own routes (no change in issue #29; the game's routes never reach it).
{
  const privacy = await fetch(`${http}/privacy`);
  check(privacy.status === 200 && /privacy/i.test(await privacy.text()), `/privacy answers (${privacy.status})`);
  const cfg = await fetch(`${http}/config.json`).then((r) => r.json());
  check(cfg.joinCode === true, '/config.json says the server needs a join code');
  const unknown = await fetch(`${http}/garage/store`);
  check(unknown.status === 404, `an unknown path stays 404 on the server (${unknown.status})`);
  const devUnknown = await fetch(new URL('/garage/store', base));
  check(devUnknown.status === 200, `the dev server answers an unknown path with the page (${devUnknown.status})`);
}

const browser = await chromium.launch({ channel: 'chrome', headless: true, args: [...gpuArgs(), '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'] });
const leaks = [];
const errors = [];
async function openPage(name) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(base).origin });
  const page = await ctx.newPage();
  page.on('request', (r) => {
    const ref = r.headers().referer ?? '';
    if (r.url().includes(JOIN) || ref.includes(JOIN)) leaks.push(`${name}: ${r.url().replaceAll(JOIN, '<join code>')} (referer ${ref.replaceAll(JOIN, '<join code>')})`);
  });
  page.on('pageerror', (e) => errors.push(`${name}: [pageerror] ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`${name}: [console] ${m.text()}`);
  });
  return page;
}
const hash = (p) => p.evaluate(() => location.hash);
const waitHash = (p, re, timeout = 15000) => p.waitForFunction((src) => new RegExp(src).test(location.hash), re.source, { timeout }).then(
  () => true,
  () => false,
);
const state = (p) => p.evaluate(() => ({ state: window.__game.state, paused: window.__game.game.paused, screen: window.__game.game.garageScreen }));

let exitCode = 1;
try {
  // ------------------------------------------------------------------ Host: garage screens and Back
  const H = await openPage('Host');
  await H.goto(new URL('/?name=Host', base).href);
  await H.waitForFunction(() => window.__game?.state === 'garage', null, { timeout: 90000 });
  check(await waitHash(H, /^#\/garage$/), `the garage hub is #/garage (${await hash(H)})`);
  await H.click('.g-top__tabs [data-tab="store"]');
  check(await waitHash(H, /^#\/garage\/store$/), `the Store is #/garage/store (${await hash(H)})`);
  await H.goBack();
  check(await waitHash(H, /^#\/garage$/), `Back from the Store: #/garage (${await hash(H)})`);
  check((await state(H)).screen === 'hub', `Back from the Store returns to the hub (${(await state(H)).screen})`);
  await H.goForward();
  check(await waitHash(H, /^#\/garage\/store$/), `Forward: #/garage/store again (${await hash(H)})`);
  check((await state(H)).screen === 'store', `Forward opens the Store (${(await state(H)).screen})`);
  await H.click('.g-top__tabs [data-v="hub"]');
  check(await waitHash(H, /^#\/garage$/), `the hub tab: #/garage (${await hash(H)})`);
  await H.click('[data-action="play"]');
  check(await waitHash(H, /^#\/play$/), `PLAY is #/play (${await hash(H)})`);
  await H.goBack();
  check(await waitHash(H, /^#\/garage$/) && !(await H.isVisible('[data-play="quick"]')), `Back closes PLAY (${await hash(H)})`);
  // Esc keeps its jobs (one handler now): Store -> Esc -> hub.
  await H.click('.g-top__tabs [data-tab="store"]');
  await waitHash(H, /^#\/garage\/store$/);
  await H.keyboard.press('Escape');
  check(await waitHash(H, /^#\/garage$/), `Esc on the Store goes to the hub (${await hash(H)})`);

  // PLAY -> Lobbies -> join code -> lobby list -> create a lobby
  await H.click('[data-action="play"]');
  await H.click('[data-play="lobbies"]');
  await H.waitForSelector('.net-code', { state: 'visible', timeout: 20000 });
  check(await waitHash(H, /^#\/online$/), `the Online panel is #/online (${await hash(H)})`);
  await H.fill('.net-code', JOIN);
  await H.click('[data-net="connect"]');
  await H.waitForSelector('[data-net="create"]', { state: 'visible', timeout: 20000 });
  await H.click('[data-net="create"]');
  check(await waitHash(H, /^#\/lobby\/[A-Z0-9]+$/), `the lobby is #/lobby/CODE (${await hash(H)})`);
  const room1 = (await hash(H)).split('/')[2];
  // Back as the host: a warning, still in the lobby; Back again: out of it.
  await H.goBack();
  await H.waitForFunction(() => /host this lobby/i.test(document.querySelector('.net-lobby .net-lfoot__status')?.textContent ?? ''), null, { timeout: 5000 }).catch(() => undefined);
  const warned = await H.evaluate(() => document.querySelector('.net-lobby .net-lfoot__status')?.textContent ?? '');
  check(/host this lobby/i.test(warned) && (await waitHash(H, new RegExp(`^#/lobby/${room1}$`))), `Back as the host only warns: "${warned}" (${await hash(H)})`);
  await H.goBack();
  check(await waitHash(H, /^#\/online$/), `a second Back leaves the lobby: #/online (${await hash(H)})`);
  check(await H.isVisible('[data-net="create"]'), 'the lobby list is on screen again');

  // A second lobby, and an invite carrying the join code.
  await H.click('[data-net="create"]');
  check(await waitHash(H, /^#\/lobby\/[A-Z0-9]+$/), `a new lobby (${await hash(H)})`);
  const room = (await hash(H)).split('/')[2];
  await H.click('[data-net="copy"]');
  const plain = await H.evaluate(() => navigator.clipboard.readText().catch(() => null));
  check(!!plain && !plain.includes(JOIN) && plain.endsWith(`?online=1&room=${room}`), `Copy invite leaves the join code out unless ticked (${plain})`);
  await H.click('[data-net="invite-code"]');
  await H.click('[data-net="copy"]');
  const invite = await H.evaluate(() => navigator.clipboard.readText().catch(() => null));
  check(!!invite && invite.endsWith(`?online=1&room=${room}#join=${encodeURIComponent(JOIN)}`), 'with "Include join code" ticked, the invite carries it in the #join= fragment');

  // ------------------------------------------------------------------ Guest: the invite joins with no typing
  const G = await openPage('Guest');
  await G.goto(invite);
  await G.waitForFunction(() => window.__game?.state === 'garage', null, { timeout: 90000 });
  const firstUrl = G.url();
  check(!firstUrl.includes(JOIN) && !firstUrl.includes('room='), `the join code and the deep link left the address bar (${firstUrl.replaceAll(JOIN, '<join code>')})`);
  check(await waitHash(G, new RegExp(`^#/lobby/${room}$`), 30000), `the invite lands in the host's lobby with no click (${await hash(G)})`);
  check(await G.isVisible('.net-lobby'), 'the guest sees the lobby');
  await G.click('[data-net="ready"]');
  await H.waitForFunction(() => !document.querySelector('.net-lobby [data-net="start"]')?.disabled, null, { timeout: 15000 });
  await H.click('[data-net="start"]');
  for (const [name, p] of [
    ['Host', H],
    ['Guest', G],
  ]) {
    await p.waitForFunction(() => window.__game.state === 'match', null, { timeout: 90000 });
    check(await waitHash(p, /^#\/battle$/), `${name}: the battle is #/battle (${await hash(p)})`);
  }
  for (const [name, p] of [
    ['Guest', G],
    ['Host', H],
  ]) {
    await p.goBack();
    await p.waitForTimeout(800);
    const s = await state(p);
    check(s.state === 'match' && s.paused, `${name}: Back in the battle opens the Esc menu and stays in the battle (${JSON.stringify(s)})`);
    check(await waitHash(p, /^#\/battle$/, 5000), `${name}: the address goes back to #/battle (${await hash(p)})`);
    await p.goBack();
    await p.waitForTimeout(800);
    const again = await state(p);
    check(again.state === 'match' && again.paused, `${name}: Back again keeps the Esc menu open, still in the battle (${JSON.stringify(again)})`);
  }

  // ------------------------------------------------------------------ Quick: ?lobby=quick with no click
  const Q = await openPage('Quick');
  await Q.goto(new URL(`/?lobby=quick&name=Quick#join=${encodeURIComponent(JOIN)}`, base).href);
  await Q.waitForFunction(() => window.__game?.state === 'garage', null, { timeout: 90000 });
  check(await waitHash(Q, /^#\/lobby\/[A-Z0-9]+$/, 30000), `?lobby=quick lands in a quick-play lobby with no click (${await hash(Q)})`);
  const qUrl = Q.url();
  check(!qUrl.includes('lobby=quick') && !qUrl.includes(JOIN), `the deep link left the address bar (${qUrl.replaceAll(JOIN, '<join code>')})`);

  check(leaks.length === 0, `no request URL or Referer carried the join code${leaks.length ? `: ${leaks.join('; ')}` : ''}`);
  check(!serverLog.some((l) => l.includes(JOIN)), 'no server log line carries the join code');
  check(errors.length === 0, `no page errors${errors.length ? `: ${errors.slice(0, 5).join(' | ')}` : ''}`);
  exitCode = failures.length ? 1 : 0;
} catch (e) {
  console.error('route check crashed:', String(e?.stack ?? e).replaceAll(JOIN, '<join code>'));
} finally {
  await browser.close().catch(() => undefined);
  await vite.close().catch(() => undefined);
  srv.kill();
  try {
    rmSync(dataDir, { recursive: true, force: true });
  } catch {
    /* Windows may still hold a file */
  }
}
console.log(failures.length ? `\n${failures.length} failure(s)` : '\nroute check passed');
process.exit(exitCode);
