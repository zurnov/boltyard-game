// Online weapon-response check (Stage 7 follow-up): `npm run check:online-fire [lagMs=80]`.
//
// For every barrel (24) plus Twin mechanisms, one online match on a local server (one human,
// nine bots) with the REAL mouse: the page captures the pointer, then presses / holds the
// left button a few times. Measured per weapon:
//   - trigger-to-first-effect: ms and rendered frames from the mousedown to the first fire
//     effect of the local robot handed to the effects module (shot / coneShot / projectile /
//     beamStart / lobLaunch)
//   - rounds the server fired (weapons[0].shotsFired in its snapshots) against rounds shown
//     locally (fire effects, pellets / rockets / Twin barrels counted per round)
//   - Twin: both barrels shown (two distinct muzzle positions per cycle)
// Each weapon gets a server of its own: on a shared one, quick play seats the next pilot in the
// running match (issue #25 backfill), flying a bot's robot instead of the loadout asked for. The
// robot flown is checked against the loadout before anything is measured.
// Fails when an effect takes more than 2 rendered frames at the
// given lag, when shown and server rounds differ, or on console errors.
// Usage: node scripts/online-fire-check.mjs [lagMs=80] [only=comma,separated,ids]
import { chromium } from 'playwright-core';
import { gpuArgs } from './chrome-gpu.ts';
import { spawn } from 'node:child_process';
import { createServer as netServer } from 'node:net';

const lag = Number(process.argv[2] ?? 80);
const only = process.argv[3] ? new Set(process.argv[3].split(',')) : null;

const PILOT = 'Probe';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const freePort = () =>
  new Promise((res) => {
    const s = netServer();
    s.listen(0, '127.0.0.1', () => {
      const p = s.address().port;
      s.close(() => res(p));
    });
  });

// Barrel -> class (by catalog weight) and a fitting basic mechanism.
const BARRELS = {
  L: ['rivet', 'pepper', 'zapper', 'dartline', 'needle', 'fizz', 'spritz', 'sparkler', 'skipper', 'stitch'],
  M: ['hammer', 'furnace', 'lancet', 'volley', 'piercer', 'arc', 'thumper', 'slugger'],
  H: ['longshot', 'haymaker', 'slag', 'churn', 'sunbeam', 'scatterpack'],
};
const MECH = { L: 'grip', M: 'clamp', H: 'yoke' };
const cases = [];
for (const [cls, ids] of Object.entries(BARRELS)) for (const b of ids) cases.push({ id: b, mechanism: MECH[cls], barrel: b });
for (const b of ['arc', 'hammer', 'thumper', 'slugger']) cases.push({ id: `twin+${b}`, mechanism: 'twin', barrel: b });

function loadoutFor(c) {
  return {
    name: PILOT,
    chassis: { frame: 'roller', engine: 'hauler' },
    body: { shell: 'citadel', batteries: ['tank', 'tank'] },
    head: 'bucket',
    weapons: [{ mechanism: c.mechanism, barrels: c.mechanism === 'twin' ? [c.barrel, c.barrel] : [c.barrel] }, null], // a Twin takes a matching pair
    devices: [null, null],
  };
}

/** Stop a server process: SIGTERM, then SIGKILL after 5 s. */
async function stopServer(proc) {
  if (proc.exitCode !== null || proc.signalCode !== null) return;
  const done = new Promise((r) => proc.once('exit', r));
  proc.kill('SIGTERM');
  await Promise.race([done, sleep(5000)]);
  if (proc.exitCode === null && proc.signalCode === null) proc.kill('SIGKILL');
}

/** A fresh game server (one room, no match running yet) for one weapon. */
async function startServer() {
  const port = await freePort();
  const log = [];
  const proc = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts', '--port', String(port), '--lobby', '1', '--mode', 'tdm', '--map', 'foundry2'], { stdio: ['ignore', 'pipe', 'pipe'] });
  proc.stdout.on('data', (d) => log.push(...String(d).split('\n').filter(Boolean)));
  proc.stderr.on('data', (d) => console.log('  [server:err]', String(d).trim()));
  for (let i = 0; i < 200; i++) {
    if (log.some((l) => l.includes('listening'))) return { port, stop: () => stopServer(proc) };
    if (proc.exitCode !== null) break;
    await sleep(100);
  }
  await stopServer(proc);
  throw new Error(`server did not start: ${log.slice(-5).join(' | ')}`);
}

/** The flown robot's build, for comparison with the loadout asked for (upgrades and paint left out). */
const buildOf = (l) =>
  JSON.stringify(
    l && {
      name: l.name,
      chassis: [l.chassis?.frame, l.chassis?.engine],
      body: [l.body?.shell, l.body?.batteries],
      head: l.head,
      weapons: l.weapons?.map((w) => w && [w.mechanism, w.barrels]),
      devices: l.devices,
    },
  );
const { createServer } = await import('vite');
const vite = await createServer({ server: { port: 0, strictPort: false, hmr: false, watch: null }, logLevel: 'warn' });
await vite.listen();
const base = vite.resolvedUrls?.local?.[0] ?? `http://localhost:${vite.config.server.port}/`;

const rows = [];
const failures = [];
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: [...gpuArgs(), '--enable-gpu', '--disable-background-timer-throttling', '--disable-renderer-backgrounding'] });
try {
  for (const c of cases) {
    if (only && !only.has(c.id)) continue;
    let srv = null;
    let ctx = null;
    const errors = [];
    try {
      srv = await startServer();
      ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
      const page = await ctx.newPage();
      page.on('console', (m) => (m.type() === 'error' || m.type() === 'warning') && errors.push(`[${m.type()}] ${m.text()}`));
      page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));
      await page.goto(new URL(`/?name=${PILOT}&lobby=quick&lag=${lag}&server=${encodeURIComponent(`ws://127.0.0.1:${srv.port}`)}`, base).href);
      await page.waitForFunction(() => !!window.__game?.game, null, { timeout: 60000 });
      await page.evaluate((l) => {
        const g = window.__game;
        g.setLoadout(l);
        const p = g.profile.data;
        p.flags.controlsSeen = true;
        p.flags.howtoDismissed = true;
        for (const m of ['tdm', 'batteries', 'bombs', 'hold']) p.flags[`modeCard.${m}`] = true; // the first-time mode card would take the click
        const r = p.robots[p.selectedSlot];
        if (Array.isArray(r?.ammo)) r.ammo = r.ammo.map((a, i) => (i === 0 ? 9999 : a));
        g.game.openOnline(true);
      }, loadoutFor(c));
      await page.waitForFunction(() => window.__game?.state === 'match' && window.__game.world?.mode.phase === 'active', null, { timeout: 90000 });
      await page.waitForTimeout(800);
      await page.mouse.click(640, 400);
      await page.waitForFunction(() => !!document.pointerLockElement, null, { timeout: 5000 });
      const info = await page.evaluate(() => {
        const g = window.__game;
        const me = g.world.getRobot(g.localId);
        const s = me.weaponStats(0);
        const FIRE = new Set(['shot', 'coneShot', 'projectileSpawned', 'beamStart', 'lobLaunch']);
        const st = (window.__fx = { frame: 0, presses: [], events: [], bomblets: new Set() });
        const loop = () => {
          st.frame++;
          requestAnimationFrame(loop);
        };
        requestAnimationFrame(loop);
        document.addEventListener('mousedown', (e) => e.button === 0 && st.presses.push({ t: performance.now(), f: st.frame }), true);
        const vfx = g.game.vfx;
        const orig = vfx.handleEvents.bind(vfx);
        vfx.handleEvents = (events, fx) => {
          const t = performance.now();
          for (const e of events) if (e.type === 'clusterSplit') for (const id of e.bomblets) st.bomblets.add(id);
          for (const e of events) {
            if (e.robotId !== g.localId || !FIRE.has(e.type) || (e.weapon !== undefined && e.weapon !== null && e.weapon !== 0)) continue;
            if (e.type === 'projectileSpawned' && st.bomblets.has(e.projectileId)) continue;
            st.events.push({ t, f: st.frame, type: e.type, from: (e.from ?? e.pos ?? []).map((x) => +x.toFixed(2)) });
          }
          return orig(events, fx);
        };
        return { flown: me.loadout, family: s.family, rate: s.rate, twin: !!s.twin, pellets: Math.max(1, s.pellets), rockets: Math.max(1, s.rockets), fired0: me.weapons[0].shotsFired };
      });
      // The robot flown (the server's spec of it) must be the one asked for: not a bot's taken
      // over, nor the starter.
      const want = buildOf(loadoutFor(c));
      const got = buildOf(info.flown);
      if (got !== want) throw new Error(`flew ${got}, not ${want}`);
      await page.waitForTimeout(Math.max(800, 1000 / info.rate + 300));
      const startFired = await page.evaluate(() => window.__game.world.getRobot(window.__game.localId).weapons[0].shotsFired);
      const startShown = await page.evaluate(() => window.__game.game.netDebug?.stats.fire.shown[0] ?? 0);
      if (process.env.FIREDEBUG)
        await page.evaluate(() => {
          const g = window.__game;
          const d = g.game.driver;
          const log = (window.__srvShots = []);
          const orig = d.onSnapshotData.bind(d);
          d.onSnapshotData = (k, a, dd, ev) => {
            for (const [t, list] of ev) for (const e of list) if (e.robotId === g.localId && (e.type === 'shot' || e.type === 'coneShot')) log.push([t, a, +(performance.now() % 100000).toFixed(0)]);
            return orig(k, a, dd, ev);
          };
        });
      await page.evaluate(() => {
        window.__fx.events.length = 0;
        window.__fx.presses.length = 0;
      });
      const hold = info.family === 'spinup' ? 2500 : info.family === 'beam' ? 900 : info.family === 'burst' ? 60 : 120;
      const gap = Math.max(500, 1000 / info.rate + 250) + (info.family === 'burst' ? 900 : 0);
      for (let k = 0; k < 4; k++) {
        await page.mouse.down();
        await page.waitForTimeout(hold);
        await page.mouse.up();
        await page.waitForTimeout(gap);
      }
      await page.waitForTimeout(1500);
      const res = await page.evaluate(
        ({ startFired, startShown }) => {
          const g = window.__game;
          const me = g.world.getRobot(g.localId);
          const st = window.__fx;
          const delays = st.presses.map((p) => {
            const e = st.events.find((x) => x.t >= p.t - 0.5);
            return e ? { ms: e.t - p.t, frames: e.f - p.f } : null;
          });
          const nd = g.game.netDebug;
          return { delays, events: st.events, alive: me.alive, serverRounds: me.weapons[0].shotsFired - startFired, shownRounds: (nd?.stats.fire.shown[0] ?? 0) - startShown, srv: window.__srvShots, presses: st.presses.map((p) => +(p.t % 100000).toFixed(0)) };
        },
        { startFired, startShown },
      );
      // Rounds shown locally from the effects stream.
      const n = (t) => res.events.filter((e) => e.type === t).length;
      let shown;
      if (info.family === 'beam') shown = res.shownRounds;
      else if (info.family === 'cone') shown = n('coneShot');
      else if (['projectile', 'aoe', 'ricochet', 'lob', 'cluster'].includes(info.family)) shown = n('projectileSpawned') / info.rockets;
      else shown = n('shot') / info.pellets;
      let twinOk = null;
      if (info.twin) {
        const muzzles = new Set(res.events.filter((e) => e.type !== 'lobLaunch').map((e) => e.from.join(',')));
        twinOk = muzzles.size >= 2;
      }
      const ok = res.delays.filter(Boolean);
      const ms = ok.map((d) => d.ms).sort((a, b) => a - b);
      const fr = ok.map((d) => d.frames).sort((a, b) => a - b);
      const row = {
        weapon: c.id,
        family: info.family,
        presses: res.delays.length,
        medianMs: ms.length ? +ms[Math.floor(ms.length / 2)].toFixed(0) : null,
        maxMs: ms.length ? +ms[ms.length - 1].toFixed(0) : null,
        maxFrames: fr.length ? fr[fr.length - 1] : null,
        server: res.serverRounds,
        shown,
        twin: twinOk,
        alive: res.alive,
        errors: errors.length,
      };
      rows.push(row);
      if (process.env.FIREDEBUG) console.log('  presses', JSON.stringify(res.presses), 'server shots [tick, ack, at]', JSON.stringify(res.srv), 'predicted rounds acked', res.shownRounds);
      console.log(JSON.stringify(row));
      if (errors.length) failures.push(`${c.id}: console errors: ${errors.slice(0, 3).join(' | ')}`);
      if (!ok.length || ok.length < res.delays.length) failures.push(`${c.id}: ${res.delays.length - ok.length} presses showed no effect`);
      else if (row.maxFrames > 2) failures.push(`${c.id}: first effect ${row.maxFrames} frames after the trigger`);
      if (shown !== null && shown !== res.serverRounds) failures.push(`${c.id}: server fired ${res.serverRounds} rounds, ${shown} shown`);
      if (twinOk === false) failures.push(`${c.id}: only one Twin barrel shown`);
    } catch (err) {
      failures.push(`${c.id}: ${err.message.split('\n')[0]}`);
      console.log(c.id, 'FAILED', err.message.split('\n')[0]);
    } finally {
      await ctx?.close().catch(() => {});
      await srv?.stop();
    }
  }
} finally {
  await browser.close();
  await vite.close();
}
console.log('\nweapon         family      median ms  max ms  max frames  server/shown  twin');
for (const r of rows) console.log(`${r.weapon.padEnd(15)}${r.family.padEnd(12)}${String(r.medianMs).padStart(9)}${String(r.maxMs).padStart(8)}${String(r.maxFrames).padStart(12)}  ${String(r.server).padStart(5)}/${String(r.shown).padEnd(6)}  ${r.twin ?? ''}`);
const tot = rows.reduce((a, r) => [a[0] + r.server, a[1] + (r.shown ?? r.server)], [0, 0]);
console.log(`total rounds: server ${tot[0]}, shown ${tot[1]}`);
if (failures.length) {
  console.log('\nFAIL:\n  ' + failures.join('\n  '));
  process.exit(1);
}
console.log('\nPASS: every weapon responds within 2 frames and shown rounds match the server');
