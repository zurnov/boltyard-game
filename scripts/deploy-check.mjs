// Deployable container check (Stage 8): `npm run check:deploy [-- --no-build] [--no-tls] [--seconds=480]`.
//
// Flags: --no-build (use the existing boltyard:check), --no-tls, --only-tls.
// 1. Builds the image (docker build -t boltyard:check .).
// 2. Runs it on a free localhost port with JOIN_CODE set and checks /healthz, /config.json,
//    caching / compression headers and an unknown socket path.
// 3. Two headless Chrome pages open http://localhost:<port>/ (autoplay pilots): the Online
//    panel must default to ws://localhost:<port>/ws and show the join-code field; a wrong
//    code is refused with a clear message, the right one joins; both play the match to the
//    results screen with the same result and no console error or warning.
//    Meanwhile `docker stats` is sampled: idle, and during the 5v5 match (bots filling).
// 4. Stops the container (SIGTERM — the log must show the graceful stop) and removes it.
// 5. TLS: a second container behind a tiny Node https reverse proxy with a self-signed
//    certificate made by openssl (TRUST_PROXY=1). A page at https://localhost:<proxy>/ must
//    default to wss://localhost:<proxy>/ws, join and start a match with no mixed content;
//    then the container is stopped mid-match and the page must say the server is restarting.
// Every container and process it starts is removed / killed at the end, also on failure.
import { chromium } from 'playwright-core';
import { gpuArgs } from './chrome-gpu.ts';
import { execFile, execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer as createHttps } from 'node:https';
import { request as httpRequest } from 'node:http';
import { connect as netConnect, createServer as netServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const args = process.argv.slice(2);
const build = !args.includes('--no-build');
const tls = !args.includes('--no-tls');
const plain = !args.includes('--only-tls');
const maxSeconds = Number(args.find((a) => a.startsWith('--seconds='))?.slice(10) ?? 480);
const IMAGE = 'boltyard:check';
const CODE = 'bolts-and-friends';
const failures = [];
const containers = [];
const cleanups = [];

const freePort = () =>
  new Promise((res) => {
    const s = netServer();
    s.listen(0, '127.0.0.1', () => {
      const p = s.address().port;
      s.close(() => res(p));
    });
  });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const docker = (...a) => execFileSync('docker', a, { encoding: 'utf8' }).trim();
// Async: the TLS proxy lives in this process and must keep forwarding while docker works.
const dockerAsync = (...a) => new Promise((res, rej) => execFile('docker', a, { encoding: 'utf8' }, (err, out) => (err ? rej(err) : res(out.trim()))));

function runContainer(name, port, env) {
  const e = Object.entries(env).flatMap(([k, v]) => ['-e', `${k}=${v}`]);
  docker('run', '-d', '--init', '--name', name, '-p', `127.0.0.1:${port}:8080`, ...e, IMAGE);
  containers.push(name);
}
async function waitHealthy(base) {
  for (let i = 0; i < 100; i++) {
    try {
      const r = await fetch(`${base}/healthz`);
      if (r.ok) return r.json();
    } catch {
      /* not up yet */
    }
    await sleep(200);
  }
  throw new Error(`${base}/healthz never answered`);
}
function stats(name) {
  const out = docker('stats', '--no-stream', '--format', '{{.CPUPerc}}|{{.MemUsage}}', name);
  const [cpu, mem] = out.split('|');
  const m = /([\d.]+)\s*(KiB|MiB|GiB)/.exec(mem);
  const mib = m ? Number(m[1]) * { KiB: 1 / 1024, MiB: 1, GiB: 1024 }[m[2]] : NaN;
  return { cpu: Number(cpu.replace('%', '')), mib };
}
const summary = (xs, k) => {
  const v = xs.map((x) => x[k]).filter(Number.isFinite);
  if (!v.length) return 'n/a';
  const avg = v.reduce((a, b) => a + b, 0) / v.length;
  return `avg ${avg.toFixed(1)}, max ${Math.max(...v).toFixed(1)}`;
};

async function newPilot(browser, url, name, errors, ctxOpts = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, ...ctxOpts });
  const page = await ctx.newPage();
  errors[name] = [];
  page.on('console', (m) => (m.type() === 'error' || m.type() === 'warning') && errors[name].push(`[${m.type()}] ${m.text()}`));
  page.on('pageerror', (e) => errors[name].push(`[pageerror] ${e.message}`));
  await page.goto(url);
  await page.waitForFunction(() => !!window.__game?.game, null, { timeout: 90000 });
  await page.evaluate(() => {
    window.__game.profile.data.flags.controlsSeen = true;
  });
  await page.click('[data-action="play"]');
  await page.click('[data-play="lobbies"]');
  await page.waitForSelector('.net-modal .net-addr');
  // The address is filled once the page has asked its own origin for /config.json.
  await page.waitForFunction(() => /\/ws$/.test(document.querySelector('.net-addr')?.value ?? ''), null, { timeout: 10000 }).catch(() => {});
  const panel = await page.evaluate(() => ({ addr: document.querySelector('.net-addr').value, codeShown: !document.querySelector('.net-field--code').hidden }));
  return { page, ctx, panel };
}
async function joinWith(page, code) {
  await page.fill('.net-code', code);
  await page.click('.net-modal [data-net="connect"]');
}

// ------------------------------------------------------------------ TLS proxy (inside the check)

function makeCert() {
  const dir = mkdtempSync(join(tmpdir(), 'boltyard-tls-'));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  const key = join(dir, 'key.pem');
  const cert = join(dir, 'cert.pem');
  const r = spawnSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert, '-days', '1', '-subj', '/CN=localhost'], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`openssl failed: ${r.stderr}`);
  return { key: readFileSync(key), cert: readFileSync(cert) };
}

/** HTTPS + WSS on `port`, forwarding to http://127.0.0.1:<target> like a platform router (X-Forwarded-*). */
function startTlsProxy(port, target) {
  const { key, cert } = makeCert();
  const fwd = (req) => ({ ...req.headers, 'x-forwarded-for': [req.headers['x-forwarded-for'], req.socket.remoteAddress].filter(Boolean).join(', '), 'x-forwarded-proto': 'https', 'x-forwarded-host': req.headers.host });
  const server = createHttps({ key, cert }, (req, res) => {
    const up = httpRequest({ host: '127.0.0.1', port: target, path: req.url, method: req.method, headers: fwd(req) }, (r) => {
      res.writeHead(r.statusCode ?? 502, r.headers);
      r.pipe(res);
    });
    up.on('error', () => (res.headersSent ? res.destroy() : (res.writeHead(502), res.end())));
    req.pipe(up);
  });
  server.on('upgrade', (req, socket, head) => {
    const up = netConnect(target, '127.0.0.1', () => {
      const h = fwd(req);
      const lines = [`${req.method} ${req.url} HTTP/1.1`, ...Object.entries(h).flatMap(([k, v]) => (Array.isArray(v) ? v.map((x) => `${k}: ${x}`) : [`${k}: ${v}`]))];
      up.write(lines.join('\r\n') + '\r\n\r\n');
      if (head?.length) up.write(head);
      up.pipe(socket);
      socket.pipe(up);
    });
    // Like a real proxy: a closing side is ended, so queued bytes — the server's last words —
    // still go out.
    // (A container that stops resets its side: still flush what it sent before.)
    up.on('error', () => socket.end());
    socket.on('error', () => up.destroy());
    up.on('end', () => socket.end());
    socket.on('end', () => up.end());
  });
  return new Promise((res) => server.listen(port, '127.0.0.1', () => res(server)));
}

// ------------------------------------------------------------------ run

let browser = null;
let exitCode = 1;
try {
  if (build) {
    console.log('building the image…');
    const t = Date.now();
    execFileSync('docker', ['build', '-t', IMAGE, '.'], { stdio: ['ignore', 'ignore', 'inherit'] });
    console.log(`built ${IMAGE} in ${((Date.now() - t) / 1000).toFixed(0)} s`);
  }
  const img = JSON.parse(docker('image', 'inspect', IMAGE))[0];
  console.log(`image ${IMAGE}: ${(img.Size / 1048576).toFixed(1)} MB (${img.Architecture}), user ${img.Config.User || 'root'}, healthcheck ${img.Config.Healthcheck ? 'yes' : 'no'}`);
  if (!img.Config.User || img.Config.User === 'root') failures.push('image runs as root');
  if (!img.Config.Healthcheck) failures.push('image has no HEALTHCHECK');

  browser = await chromium.launch({ channel: 'chrome', headless: true, args: [...gpuArgs(), '--enable-gpu', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--ignore-certificate-errors'] });
  // ---------------------------------------------------------------- plain http
  if (plain) {
  const port = await freePort();
  const name = `boltyard-check-${process.pid}`;
  runContainer(name, port, { JOIN_CODE: CODE, LOBBY_SECONDS: '6' });
  const base = `http://localhost:${port}`;
  console.log('healthz:', JSON.stringify(await waitHealthy(base)));
  const cfg = await (await fetch(`${base}/config.json`)).json();
  if (cfg.boltyard !== 1 || cfg.ws !== '/ws' || cfg.joinCode !== true) failures.push(`unexpected /config.json ${JSON.stringify(cfg)}`);
  const idx = await fetch(`${base}/`);
  const asset = (await idx.text()).match(/\/assets\/[^"]+\.js/)?.[0];
  const ar = asset ? await fetch(`${base}${asset}`, { headers: { 'accept-encoding': 'br, gzip' } }) : null;
  const headers = { index: idx.headers.get('cache-control'), csp: !!idx.headers.get('content-security-policy'), asset: ar?.headers.get('cache-control'), encoding: ar?.headers.get('content-encoding'), type: ar?.headers.get('content-type') };
  console.log('headers:', JSON.stringify(headers));
  if (headers.index !== 'no-cache' || !/immutable/.test(headers.asset ?? '') || headers.encoding !== 'br' || !/javascript/.test(headers.type ?? '')) failures.push(`static headers wrong: ${JSON.stringify(headers)}`);
  // Stage 11: scenery models ship under dist/models with their manifest and the glTF MIME type
  const mf = await fetch(`${base}/models/manifest.json`);
  const manifest = mf.ok ? await mf.json() : null;
  const first = manifest?.models?.[0];
  const glb = first ? await fetch(`${base}/models/${first.file}`) : null;
  const glbBytes = glb?.ok ? (await glb.arrayBuffer()).byteLength : 0;
  const models = { manifest: mf.status, count: manifest?.models?.length ?? 0, file: first?.file, type: glb?.headers.get('content-type'), bytes: glbBytes };
  console.log('models:', JSON.stringify(models));
  if (!manifest || !first || glb?.headers.get('content-type') !== 'model/gltf-binary' || glbBytes !== first.bytes) failures.push(`scenery models not served right: ${JSON.stringify(models)}`);
  const idle = [];
  for (let i = 0; i < 3; i++) idle.push(stats(name));
  console.log(`idle container: CPU % ${summary(idle, 'cpu')}; memory MiB ${summary(idle, 'mib')}`);

  const errors = {};
  const A = await newPilot(browser, `${base}/?autoplay=1&name=Alpha`, 'Alpha', errors);
  const B = await newPilot(browser, `${base}/?autoplay=1&name=Bravo`, 'Bravo', errors);
  console.log('panel defaults:', JSON.stringify(A.panel), JSON.stringify(B.panel));
  for (const p of [A, B]) {
    if (p.panel.addr !== `ws://localhost:${port}/ws`) failures.push(`panel default ${p.panel.addr}, expected ws://localhost:${port}/ws`);
    if (!p.panel.codeShown) failures.push('join-code field not shown');
  }
  // Wrong code first: refused with a clear message.
  await joinWith(A.page, 'not-the-code');
  await A.page.waitForFunction(() => /join code/i.test(document.querySelector('.net-status')?.textContent ?? ''), null, { timeout: 10000 }).catch(() => {});
  const refused = await A.page.textContent('.net-status');
  console.log('wrong code ->', JSON.stringify(refused));
  if (!/wrong join code/i.test(refused ?? '')) failures.push(`wrong join code not refused clearly: ${refused}`);
  // Right code: both join the same lobby.
  await joinWith(A.page, CODE);
  await joinWith(B.page, CODE);
  await A.page.waitForFunction(() => document.querySelectorAll('.net-lobby__player').length >= 2, null, { timeout: 20000 });
  const remembered = await A.page.evaluate(() => localStorage.getItem('boltyard.joinCode'));
  if (remembered !== CODE) failures.push('join code not remembered after joining');
  console.log('lobby:', await A.page.textContent('.net-lobby'));
  for (const p of [A, B]) await p.page.waitForFunction(() => window.__game?.state === 'match', null, { timeout: 60000 });
  console.log('match started; sampling docker stats…');
  const busy = [];
  const t0 = Date.now();
  let last = '';
  while ((Date.now() - t0) / 1000 < maxSeconds) {
    busy.push(stats(name));
    const st = await Promise.all([A, B].map((p) => p.page.evaluate(() => ({ state: window.__game.state, phase: window.__game.world?.mode.phase ?? null, tick: window.__game.world?.tick ?? 0 }))));
    const line = JSON.stringify(st);
    if (line !== last && busy.length % 6 === 1) console.log(' ', line, JSON.stringify(busy[busy.length - 1]));
    last = line;
    if (st.every((s) => s.state === 'results')) break;
    await sleep(2500);
  }
  console.log(`in-match container (one 5v5 room, 2 humans + 8 bots, ${busy.length} samples): CPU % ${summary(busy, 'cpu')}; memory MiB ${summary(busy, 'mib')}`);
  const res = await Promise.all(
    [A, B].map((p) =>
      p.page.evaluate(() => {
        const r = window.__game.game.lastResults;
        return r && { winner: r.winner, reason: r.reason, rows: r.rows.map((x) => `${x.id}:${x.name}:${x.team}:${x.kills}:${x.damage}:${x.alive}`) };
      }),
    ),
  );
  console.log('results Alpha', JSON.stringify(res[0]));
  console.log('results Bravo', JSON.stringify(res[1]));
  if (!res[0] || !res[1]) failures.push('a page did not reach the results screen');
  else if (JSON.stringify(res[0]) !== JSON.stringify(res[1])) failures.push('the two pages reached different results');
  const hz = await (await fetch(`${base}/healthz`)).json();
  console.log('healthz after the match:', JSON.stringify(hz));
  if (!hz.ok) failures.push('healthz not ok after the match');
  const health = docker('inspect', '--format', '{{.State.Health.Status}}', name);
  console.log('docker health status:', health);
  if (health !== 'healthy' && health !== 'starting') failures.push(`docker health ${health}`);
  for (const n of ['Alpha', 'Bravo']) if (errors[n].length) failures.push(`${n} console issues:\n  ${errors[n].join('\n  ')}`);
  await A.ctx.close();
  await B.ctx.close();
  const t1 = Date.now();
  docker('stop', '-t', '10', name);
  const logs = spawnSync('docker', ['logs', name], { encoding: 'utf8' });
  const out = (logs.stdout + logs.stderr).trim().split('\n');
  console.log(`stopped in ${Date.now() - t1} ms; last log lines:\n    ${out.slice(-4).join('\n    ')}`);
  if (!out.some((l) => l.includes('SIGTERM: stopping'))) failures.push('no graceful stop in the container log');
  docker('rm', '-f', name);
  containers.splice(containers.indexOf(name), 1);
  }

  // ---------------------------------------------------------------- behind a TLS proxy
  if (tls) {
    const port2 = await freePort();
    const pport = await freePort();
    const name2 = `boltyard-check-tls-${process.pid}`;
    runContainer(name2, port2, { TRUST_PROXY: '1', LOBBY_SECONDS: '3' });
    await waitHealthy(`http://localhost:${port2}`);
    const proxy = await startTlsProxy(pport, port2);
    cleanups.push(() => proxy.close());
    const errs = {};
    const T = await newPilot(browser, `https://localhost:${pport}/?autoplay=1&name=Tango`, 'Tango', errs, { ignoreHTTPSErrors: true });
    console.log('https panel default:', JSON.stringify(T.panel));
    if (T.panel.addr !== `wss://localhost:${pport}/ws`) failures.push(`https panel default ${T.panel.addr}, expected wss://localhost:${pport}/ws`);
    if (T.panel.codeShown) failures.push('join-code field shown although the server has no code');
    await T.page.click('.net-modal [data-net="connect"]');
    await T.page.waitForFunction(() => window.__game?.state === 'match' && (window.__game.world?.tick ?? 0) > 60, null, { timeout: 60000 });
    const via = await (await fetch(`http://localhost:${port2}/status`)).json();
    console.log('over wss: match running, server sees', via.clients, 'client(s)');
    await sleep(3000);
    // Redeploy mid-match: the page must be told the server is restarting.
    await T.page.evaluate(() => window.__game.game.driver.client.ws.addEventListener('close', (e) => (window.__close = { code: e.code, reason: e.reason, clean: e.wasClean })));
    await dockerAsync('stop', '-t', '10', name2);
    await T.page.waitForFunction(() => /restarting/i.test(document.body.innerText), null, { timeout: 10000 }).catch(() => {});
    const told = await T.page.evaluate(() => /restarting/i.test(document.body.innerText));
    console.log('page told about the restart:', told, JSON.stringify(await T.page.evaluate(() => window.__close ?? null)));
    if (!told) {
      console.log('  page state:', JSON.stringify(await T.page.evaluate(() => ({ state: window.__game.state, lost: window.__game.game.driver?.lost ?? null, reason: window.__game.game.driver?.lostReason ?? null, text: document.body.innerText.slice(-300) }))));
      const lg = spawnSync('docker', ['logs', name2], { encoding: 'utf8' });
      console.log('  container log tail:', (lg.stdout + lg.stderr).trim().split('\n').slice(-3).join(' | '));
    }
    if (!told) failures.push('page was not told the server is restarting');
    const mixed = errs.Tango.filter((e) => /mixed content|insecure/i.test(e));
    if (mixed.length) failures.push(`mixed content:\n  ${mixed.join('\n  ')}`);
    // The lost connection itself may log a WebSocket error line; anything else is a failure.
    const other = errs.Tango.filter((e) => !/WebSocket connection to .* failed|ERR_CONNECTION/i.test(e));
    if (other.length) failures.push(`TLS page console issues:\n  ${other.join('\n  ')}`);
    await T.ctx.close();
  }
  console.log(failures.length ? `DEPLOY CHECK FAILED:\n- ${failures.join('\n- ')}` : 'DEPLOY CHECK PASSED');
  exitCode = failures.length ? 1 : 0;
} catch (err) {
  console.log('DEPLOY CHECK FAILED:', err);
} finally {
  await browser?.close().catch(() => {});
  for (const c of containers) spawnSync('docker', ['rm', '-f', c]);
  for (const f of cleanups) {
    try {
      f();
    } catch {
      /* ignore */
    }
  }
}
process.exit(exitCode);
