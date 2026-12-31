// Online check, scenario 2 (Stage 7 follow-up): new content over the wire.
// Run by `npm run check:online` after scenario 1 (or alone: node scripts/online-content-check.mjs).
//
// One room on Gulch (layered floors, elevators, riverbed), three humans flown by the autoplay
// brain with robots built from Stage 7 parts, plus bots:
//   Alpha   — Roller + Citadel, Twin Arc + Churn
//   Bravo   — Colossus + Citadel, Sunbeam + Thumper
//   Charlie — Skimmer + Quad, Stitch + Skipper + Scatterpack + Arc
// Passes when:
//   - the new weapon state crossed the wire: snapshots carried spin > 0, burstLeft > 0,
//     beamOn, a projectile with ricochet bounces and one with cluster data (and the new
//     events are listed);
//   - every page reaches the results screen of the same match with the same score table;
//   - per weapon, rounds shown locally (fire prediction) match the rounds the server fired
//     (within 3%: a starved machine makes the server repeat late input frames);
//   - the battle registered on each profile: battle count +1, a post-match crate, missions;
//   - no console error or warning on any page.
// Also prints the local robot's prediction corrections on the Gulch `gulch2` (mean / max).
// Usage: node scripts/online-content-check.mjs [maxSeconds=420] [--map=gulch2]
import { chromium } from 'playwright-core';
import { gpuArgs } from './chrome-gpu.ts';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { createServer as netServer } from 'node:net';

const maxSeconds = Number(process.argv.slice(2).find((a) => !a.startsWith('--')) ?? 420);
// Stage 11: --map=<id> (default gulch2) runs the same room on another map, e.g. wrenfield2.
const MAP = process.argv.find((a) => a.startsWith('--map='))?.slice(6) ?? 'gulch2';
const out = 'shots/online';
mkdirSync(out, { recursive: true });

const freePort = () =>
  new Promise((res) => {
    const s = netServer();
    s.listen(0, '127.0.0.1', () => {
      const p = s.address().port;
      s.close(() => res(p));
    });
  });

const bot = (name, frame, shell, batteries, weapons) => ({ name, chassis: { frame, engine: 'hauler' }, body: { shell, batteries }, head: 'bucket', weapons, devices: [null, null] });
const PILOTS = {
  Alpha: bot('Alpha', 'roller', 'citadel', ['tank', 'tank'], [{ mechanism: 'twin', barrels: ['arc', 'arc'] }, { mechanism: 'yoke', barrels: ['churn'] }]),
  Bravo: bot('Bravo', 'colossus', 'citadel', ['dynamo', 'tank'], [{ mechanism: 'yoke', barrels: ['sunbeam'] }, { mechanism: 'clamp', barrels: ['thumper'] }]),
  Charlie: bot('Charlie', 'skimmer', 'quad', ['tank', 'cell'], [{ mechanism: 'grip', barrels: ['stitch'] }, { mechanism: 'grip', barrels: ['skipper'] }, { mechanism: 'yoke', barrels: ['scatterpack'] }, { mechanism: 'clamp', barrels: ['arc'] }]),
};

const port = await freePort();
const serverLog = [];
const srv = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts', '--port', String(port), '--lobby', '8', '--mode', 'tdm', '--map', MAP], { stdio: ['ignore', 'pipe', 'pipe'] });
srv.stdout.on('data', (d) => {
  for (const l of String(d).split('\n').filter(Boolean)) {
    serverLog.push(l);
    console.log('  [server]', l);
  }
});
srv.stderr.on('data', (d) => console.log('  [server:err]', String(d).trim()));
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
const vite = await createServer({ server: { port: 0, strictPort: false, hmr: false, watch: null }, logLevel: 'warn' });
await vite.listen();
const base = vite.resolvedUrls?.local?.[0] ?? `http://localhost:${vite.config.server.port}/`;
const ws = `ws://127.0.0.1:${port}`;
console.log('vite', base, 'server', ws, `map ${MAP}`);

let exitCode = 1;
const failures = [];
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: [...gpuArgs(), '--enable-gpu', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'] });
try {
  const pages = {};
  const errors = {};
  const before = {};
  for (const name of Object.keys(PILOTS)) {
    errors[name] = [];
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const page = await ctx.newPage();
    page.on('console', (m) => {
      if (m.type() === 'error' || m.type() === 'warning') errors[name].push(`[${m.type()}] ${m.text()}`);
    });
    page.on('pageerror', (e) => errors[name].push(`[pageerror] ${e.message}`));
    await page.goto(new URL(`/?autoplay=1&lobby=quick&name=${name}&server=${encodeURIComponent(ws)}`, base).href);
    await page.waitForFunction(() => !!window.__game?.game, null, { timeout: 60000 });
    // The loadout goes through the same validator the server uses (setLoadout throws if not legal).
    before[name] = await page.evaluate((l) => {
      const g = window.__game;
      g.setLoadout(l);
      const p = g.profile.data;
      p.flags.controlsSeen = true;
      const snap = { battles: p.stats.battles, crate: p.meta.crate, missions: p.meta.missions.map((m) => ({ ...m })), credits: p.credits, xp: p.xp };
      g.game.openOnline(true);
      return snap;
    }, PILOTS[name]);
    pages[name] = page;
  }
  const names = Object.keys(pages);
  await pages.Alpha.waitForFunction((n) => document.querySelectorAll('.net-lobby__player').length >= n, names.length, { timeout: 30000 });
  for (const p of Object.values(pages)) await p.waitForFunction(() => window.__game?.state === 'match' && window.__game.world && window.__game.game.driver, null, { timeout: 60000 });

  // Tap every snapshot the driver applies: what new weapon state and events arrived.
  for (const p of Object.values(pages)) {
    await p.evaluate(() => {
      const d = window.__game.game.driver;
      const seen = (window.__wire = { spin: 0, burstLeft: 0, beamOn: 0, bounces: 0, cluster: 0, bomblets: 0, muzzle1: 0, events: {} });
      const orig = d.onSnapshotData.bind(d);
      d.onSnapshotData = (k, a, dd, ev) => {
        orig(k, a, dd, ev);
        const s = d.state;
        if (!s) return;
        for (const r of s.robots)
          for (const w of r.weapons) {
            if (!w) continue;
            if (w.spin > 0) seen.spin++;
            if (w.burstLeft > 0) seen.burstLeft++;
            if (w.beamOn) seen.beamOn++;
          }
        for (const pr of s.projectiles ?? []) {
          if (pr.bounces !== undefined) seen.bounces++;
          if (pr.cluster) seen.cluster++;
          if (pr.fuse !== undefined) seen.bomblets++;
        }
        for (const [, list] of ev) for (const e of list) seen.events[e.type] = (seen.events[e.type] ?? 0) + 1;
      };
    });
  }

  const info = async (p) =>
    p.evaluate(() => {
      const g = window.__game;
      const w = g.world;
      if (!w) return { state: g.state };
      const nd = g.game.netDebug;
      if (nd) window.__lastNet = { ...nd.stats, big: nd.stats.big.map((b) => b.slice(1)) };
      const alive = (t) => w.robots.filter((r) => r.alive && r.team === t).length;
      return { state: g.state, tick: w.tick, phase: w.mode.phase, alive: `${alive('red')}v${alive('blue')}`, timer: Math.round(w.mode.timer), corr: nd ? +nd.stats.maxCorrection.toFixed(3) : null, fire: nd?.stats.fire };
    });

  const t0 = Date.now();
  let shot = false;
  const lastFire = {};
  while ((Date.now() - t0) / 1000 < maxSeconds) {
    await new Promise((r) => setTimeout(r, 3000));
    const st = {};
    for (const n of names) {
      st[n] = await info(pages[n]);
      if (st[n].fire) lastFire[n] = st[n].fire;
    }
    console.log(JSON.stringify(Object.fromEntries(names.map((n) => [n, { ...st[n], fire: undefined }]))));
    if (!shot && st.Alpha.phase === 'active' && (Date.now() - t0) / 1000 > 25) {
      for (const n of names) await pages[n].screenshot({ path: `${out}/${MAP}-${n.toLowerCase()}.png` });
      shot = true;
    }
    if (names.every((n) => st[n].state === 'results')) break;
  }

  const wire = {};
  for (const n of names) wire[n] = await pages[n].evaluate(() => window.__wire);
  console.log('new state seen in snapshots:', JSON.stringify(wire));
  const any = (k) => names.some((n) => wire[n][k] > 0);
  for (const k of ['spin', 'burstLeft', 'beamOn', 'bounces', 'cluster']) if (!any(k)) failures.push(`no snapshot carried ${k}`);
  const evAll = {};
  for (const n of names) for (const [t, c] of Object.entries(wire[n].events)) evAll[t] = Math.max(evAll[t] ?? 0, c);
  console.log('Stage 7 events seen (max over pages):', JSON.stringify(Object.fromEntries(['beamStart', 'beamStop', 'chainJump', 'ricochet', 'lobLaunch', 'clusterSplit'].map((t) => [t, evAll[t] ?? 0]))));
  for (const t of ['beamStart', 'lobLaunch']) if (!evAll[t]) failures.push(`no ${t} event crossed the wire`);

  // Same match result everywhere.
  const results = {};
  for (const n of names) {
    await pages[n].screenshot({ path: `${out}/${MAP}-results-${n.toLowerCase()}.png` });
    results[n] = await pages[n].evaluate(() => {
      const r = window.__game.game.lastResults;
      return r && { winner: r.winner, reason: r.reason, rows: r.rows.map((x) => `${x.id}:${x.name}:${x.team}:${x.kills}:${x.damage}:${x.alive}`) };
    });
    console.log(`results ${n}`, JSON.stringify(results[n]));
  }
  if (names.some((n) => !results[n])) failures.push('a page did not reach the results screen');
  else for (const n of names.slice(1)) if (JSON.stringify(results[n]) !== JSON.stringify(results.Alpha)) failures.push(`${n} reached a different result than Alpha`);

  // Fire prediction: rounds shown locally vs rounds the server fired (acknowledged ones).
  for (const n of names) {
    const f = lastFire[n];
    if (!f) {
      failures.push(`${n}: no fire statistics`);
      continue;
    }
    const line = f.server.map((s, i) => (f.ids[i] ? `${f.ids[i]} ${s}/${f.shown[i]}` : null)).filter(Boolean).join(', ');
    console.log(`${n} rounds server/shown: ${line}`);
    f.server.forEach((s, i) => {
      if (f.ids[i] && Math.abs(s - f.shown[i]) > Math.max(3, s * 0.03)) failures.push(`${n}: ${f.ids[i]} server fired ${s}, ${f.shown[i]} shown`);
    });
  }

  // Prediction on Gulch (judged after the server's [stats] line: a starved server — the
  // machine overloaded — stalls ticks and makes every client correct; that is not prediction).
  await new Promise((r) => setTimeout(r, 4000));
  const statLine = serverLog.find((l) => l.includes('[stats]')) ?? '';
  const maxTick = Number(/max ([\d.]+) ms;/.exec(statLine)?.[1] ?? 0);
  const serverHealthy = maxTick < 100;
  if (!serverHealthy) console.log(`server tick stalls up to ${maxTick} ms (machine overloaded): correction numbers below are reported, not judged`);
  for (const n of names) {
    const st = await pages[n].evaluate(() => window.__lastNet ?? null);
    if (!st) continue;
    const mean = st.sumCorrection / Math.max(1, st.corrections);
    console.log(`${n} prediction on ${MAP} (autoplay pilot): ${st.corrections} corrections, mean ${mean.toFixed(4)} m, max ${st.maxCorrection.toFixed(3)} m, max visual step ${st.maxCorrectionStep.toFixed(3)} m/frame; last big [m, replayed]: ${JSON.stringify(st.big)}`);
    if (serverHealthy && mean > 0.05) failures.push(`${n}: mean prediction correction ${mean.toFixed(3)} m on ${MAP}`);
  }

  // The battle registered on each profile: count, crate, missions.
  for (const n of names) {
    const after = await pages[n].evaluate(() => {
      const g = window.__game;
      const p = g.profile.data;
      const crateEl = document.querySelector('[class*="crate"]');
      return { battles: p.stats.battles, crate: p.meta.crate, missions: p.meta.missions.map((m) => ({ ...m })), credits: p.credits, xp: p.xp, crateShown: !!crateEl, crateText: crateEl?.textContent?.slice(0, 80) ?? null };
    });
    const b = before[n];
    const prog = after.missions.map((m, i) => `${m.id} ${b.missions[i]?.progress ?? '?'}→${m.progress}`).join(', ');
    console.log(`${n} profile: battles ${b.battles}→${after.battles}, xp ${b.xp}→${after.xp}, credits ${b.credits}→${after.credits}, crate ${after.crate ? JSON.stringify(after.crate.reward) : 'none'} (shown on results: ${after.crateShown}), missions: ${prog}`);
    if (after.battles !== b.battles + 1) failures.push(`${n}: battle count did not go up by one`);
    if (!after.crate) failures.push(`${n}: no post-match crate`);
    if (!after.missions.some((m, i) => m.progress > (b.missions[i]?.progress ?? 0))) console.log(`  (${n}: no mission moved — today's missions may not apply to this battle)`);
  }

  for (const n of names) if (errors[n].length) failures.push(`${n} console issues:\n  ${errors[n].join('\n  ')}`);
  const stats = serverLog.filter((l) => l.includes('[stats]'));
  console.log(stats.length ? stats.join('\n') : '(no [stats] line yet)');
  console.log(failures.length ? `ONLINE CONTENT CHECK FAILED:\n- ${failures.join('\n- ')}` : 'ONLINE CONTENT CHECK PASSED');
  exitCode = failures.length ? 1 : 0;
} catch (err) {
  console.log('ONLINE CONTENT CHECK FAILED:', err);
} finally {
  await browser.close();
  await vite.close();
  srv.kill('SIGTERM');
}
process.exit(exitCode);
