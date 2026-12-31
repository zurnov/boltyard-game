// HTTPS/WSS only (issue #41): `npm run check:secure-notice` (after `npm run build` and
// `npm run build:server`; nothing is built here).
//
// Runs the BUILT production server (node dist-server/serve.mjs) the way the closed setup does:
// HOST=127.0.0.1, ALLOWED_ORIGINS = one https origin, TRUST_PROXY=1, on a free port. Then:
//   1. the start-up log has no WARNING line; a second start with a plain-HTTP internet origin
//      added does warn;
//   2. the port does not answer on this machine's network addresses (only on 127.0.0.1);
//   3. the game socket refuses the plain-HTTP page's Origin and admits the https one;
//   4. headless Chrome, with a made-up name mapped to 127.0.0.1, opens
//      http://boltyard.test:<port>/#join=… and must show the one-line notice whose link is
//      https://boltyard.test/#join=… (shown without the fragment); http://localhost:<port>/
//      must show none.
// Every process and browser it starts is stopped.
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { connect as netConnect, createServer as netServer } from 'node:net';
import { networkInterfaces, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { WebSocket } from 'ws';

const root = resolve('.');
const NAME = 'boltyard.test';
const ORIGIN = `https://${NAME}`;
const failures = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () =>
  new Promise((res) => {
    const s = netServer();
    s.listen(0, '127.0.0.1', () => {
      const p = s.address().port;
      s.close(() => res(p));
    });
  });
const check = (cond, msg) => {
  if (!cond) failures.push(msg);
  console.log(`${cond ? '  ok ' : '  FAIL'} ${msg}`);
};

for (const f of ['dist/index.html', 'dist-server/serve.mjs']) {
  if (!existsSync(join(root, f))) {
    console.log(`SECURE NOTICE CHECK FAILED: ${f} is missing (npm run build && npm run build:server)`);
    process.exit(1);
  }
}

const dataDir = mkdtempSync(join(tmpdir(), 'boltyard-secure-'));
const port = await freePort();
const processes = [];
let browser = null;
let exitCode = 1;

async function startServer(origins) {
  const env = { ...process.env, PORT: String(port), HOST: '127.0.0.1', ALLOWED_ORIGINS: origins, TRUST_PROXY: '1', DATA_DIR: dataDir, TELEMETRY_DAYS: '0', JOIN_CODE: '' };
  const log = [];
  const p = spawn(process.execPath, [join(root, 'dist-server/serve.mjs')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  processes.push(p);
  p.stdout.on('data', (d) => log.push(...String(d).split('\n').filter(Boolean)));
  p.stderr.on('data', (d) => log.push(...String(d).split('\n').filter(Boolean).map((l) => `[err] ${l}`)));
  p.log = log;
  for (let i = 0; i < 100; i++) {
    // The warnings follow the "serving" line in the same listen callback.
    if (log.some((l) => l.includes('[boltyard] serving'))) return (await sleep(200), p);
    if (p.exitCode !== null) break;
    await sleep(100);
  }
  throw new Error(`server did not start:\n${log.join('\n')}`);
}
async function stopServer(p) {
  if (!p || p.exitCode !== null) return;
  const done = new Promise((r) => p.once('exit', r));
  p.kill('SIGTERM');
  await Promise.race([done, sleep(5000)]);
  if (p.exitCode === null) p.kill('SIGKILL');
}
const answers = (host) =>
  new Promise((res) => {
    const s = netConnect({ host, port, timeout: 1500 });
    s.once('connect', () => (s.destroy(), res(true)));
    s.once('error', () => res(false));
    s.once('timeout', () => (s.destroy(), res(false)));
  });
const socketOpens = (origin) =>
  new Promise((res) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { origin } });
    ws.once('open', () => (ws.close(), res(true)));
    ws.once('unexpected-response', (_req, r) => res(r.statusCode));
    ws.once('error', () => res(false));
  });

try {
  // 1. warnings
  let server = await startServer(`${ORIGIN},http://203.0.113.7:8080`);
  check(server.log.some((l) => l.includes('WARNING') && l.includes('http://203.0.113.7:8080')), 'a plain-HTTP internet origin is warned about at start-up');
  await stopServer(server);
  server = await startServer(ORIGIN);
  check(!server.log.some((l) => l.includes('WARNING')), `the closed setup (127.0.0.1, ${ORIGIN} only, TRUST_PROXY=1) starts without a warning`);

  // 2. loopback only
  check(await answers('127.0.0.1'), `127.0.0.1:${port} answers (where the tunnel connects)`);
  const lan = Object.values(networkInterfaces()).flat().filter((a) => a && a.family === 'IPv4' && !a.internal).map((a) => a.address);
  if (!lan.length) console.log('  --   no network address on this machine to try');
  for (const a of lan) check(!(await answers(a)), `${a}:${port} does not answer (no direct address)`);

  // 3. the socket's origin rule through the real upgrade path
  check((await socketOpens(`http://${NAME}:${port}`)) === 403, 'the game socket refuses the plain-HTTP page (403)');
  check((await socketOpens(ORIGIN)) === true, 'the game socket admits the https page');

  // 4. the notice in a real browser
  browser = await chromium.launch({ channel: 'chrome', headless: true, args: [`--host-resolver-rules=MAP ${NAME} 127.0.0.1`, '--disable-features=HttpsUpgrades'] });
  const page = await (await browser.newContext()).newPage();
  await page.goto(`http://${NAME}:${port}/#join=dummy-code`);
  const bar = await page.waitForSelector('#secure-notice', { timeout: 10000 }).catch(() => null);
  check(!!bar, `http://${NAME}:${port}/ shows the "use the https address" notice`);
  if (bar) {
    const link = await page.$eval('#secure-notice a', (a) => ({ href: a.getAttribute('href'), text: a.textContent }));
    check(link.href === `${ORIGIN}/#join=dummy-code`, `its link keeps the invite fragment and drops the port (${link.href})`);
    check(link.text === `${ORIGIN}/`, `its shown text leaves the join code out (${link.text})`);
    check(await bar.isVisible(), 'the notice is visible');
  }
  await page.goto(`http://localhost:${port}/`);
  await page.waitForFunction(() => !document.getElementById('boot') || document.getElementById('boot').classList.contains('is-done'), null, { timeout: 60000 });
  check(!(await page.$('#secure-notice')), `http://localhost:${port}/ (development) shows no notice`);
  await stopServer(server);

  console.log(failures.length ? `SECURE NOTICE CHECK FAILED:\n- ${failures.join('\n- ')}` : 'SECURE NOTICE CHECK PASSED');
  exitCode = failures.length ? 1 : 0;
} catch (err) {
  console.log('SECURE NOTICE CHECK FAILED:', err);
  for (const p of processes) if (p.log) console.log('server log tail:\n  ' + p.log.slice(-10).join('\n  '));
} finally {
  await browser?.close().catch(() => {});
  for (const p of processes) await stopServer(p);
  rmSync(dataDir, { recursive: true, force: true });
}
process.exit(exitCode);
