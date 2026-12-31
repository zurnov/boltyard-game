// Right-stick feel harness: `npm run check:padfeel [-- url|path] [--hz=60,120,144] [--pad-hz=250] [--json=file] [--quick]`.
//
// Headless Chrome plays an offline battle with a FAKE standard gamepad (as check:gamepad does) on
// a FAKE display: requestAnimationFrame is replaced by a vsync grid at the chosen rate, so each
// callback gets the grid time as its timestamp, as a real browser hands out the frame's vsync time,
// and a frame that overruns the interval misses the next vsync, as on a real display. The pad's
// data is latched at its own report rate (--pad-hz; Chrome polls pads at 250 Hz) and its timestamp
// moves only when the data changes, as Chrome's does. The right stick is driven by a program that
// runs inside the page (no round trips): fixed deflections, a step and a sine.
//
// Every drawn frame records the frame time, the camera's yaw and pitch, the local robot's drawn
// upper-body yaw and the page time it read the pad; a segment's frames are those that read the pad
// during it (a late callback's vsync time can fall inside a hold it never saw). Reported per display rate:
//   - fine aim: the turn rate (°/s) at deflections 0.10–0.30 (a tiny push must turn the view)
//   - constant deflections 0.5 and 1.0: the mean rate, its jitter (coefficient of variation of
//     the per-frame rate), the RMS of the camera yaw about a straight line (°), the robot shake
//     (RMS of camera yaw minus drawn upper-body yaw about its trend, °) and how far the drawn
//     upper body is behind the camera at the end (°; the sim caps its turn rate per shell class)
//   - full tilt held 1.2 s: the rate in the first 0.1 s and in the last 0.3 s (turn acceleration)
//   - a step to 0.6: the latency from the step to the first turned frame and to 90 % of the rate
//   - a sine sweep (±0.7 at 1.5 Hz): roughness, the RMS of the per-frame rate's second difference
//     as a % of the peak rate (a pad reporting slower than the display shows here as steps)
// `--dump=prefix` writes the raw per-frame log and the segments to prefix-<rate>.json.
//   - pacer: rendered frame interval mean and its spread (frames that missed a vsync)
// `--hz=120h` runs a 120 Hz display with ?pace=half (the frame pacer at 60 on 120). `--load=ms`
// adds that much busy CPU time to every frame (a machine that cannot hold the display's rate).
// `--query=padtune=…` passes extra page parameters (e.g. the old defaults:
// `--query=padtune=inner:0.12,outer:0.95,curve:exponential,pitch:140,accel:0`).
// With --check, fails (exit 1) unless the fine-aim pushes 0.15 / 0.2 / 0.25 turn at least
// 3 / 6 / 10°/s and at most 10 % of the full rate, steadily (jitter under 3 %), and the jitter at
// 0.5 and full tilt stays under 3 %.
import { chromium } from 'playwright-core';
import { gpuArgs } from './chrome-gpu.ts';
import { writeFileSync } from 'node:fs';

const opt = Object.fromEntries(process.argv.slice(2).filter((a) => a.startsWith('--')).map((a) => { const i = a.indexOf('='); return i < 0 ? [a.slice(2), '1'] : [a.slice(2, i), a.slice(i + 1)]; }));
const pos = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const arg = pos[0] ?? '/?quick=1&map=testyard&mode=bootcamp&teamSize=1&difficulty=easy&seed=7&onboarding=0';
const rates = (opt.hz ?? '60,120,144,120h').split(',');
const padHz = Number(opt['pad-hz'] ?? 250);
const extra = opt.query ? `&${opt.query}` : '';

let server = null;
let url = arg;
if (!/^https?:/.test(arg)) {
  const { createServer } = await import('vite');
  server = await createServer({ server: { port: 0, strictPort: false, hmr: false, watch: null }, logLevel: 'warn' });
  await server.listen();
  url = new URL(arg, server.resolvedUrls?.local?.[0] ?? `http://localhost:${server.config.server.port}/`).href;
}

/** Runs in the page before the game: the fake display and the fake pad. */
function install({ hz, padHz }) {
  // --- the display: callbacks on a vsync grid, each given its grid time
  const period = 1000 / hz;
  const t0 = performance.now();
  let queue = [];
  let waiting = false;
  let lastK = -1;
  const slot = (now) => Math.floor((now - t0) / period);
  // Issue #155: the grid waits by polling through a MessageChannel, not with setTimeout. On
  // Windows a timer can fire several ms late, so a setTimeout grid missed ~43 % of its own 120 and
  // 144 Hz vsyncs on an empty page, and the frame pacer rightly paced the game down to 60 for it.
  // The cost: one core spins in the page between frames (fine for a check script).
  let target = 0;
  const mc = new MessageChannel();
  const poll = () => (performance.now() >= target ? tick() : mc.port2.postMessage(0));
  mc.port1.onmessage = poll;
  const schedule = () => {
    if (waiting) return;
    const k = Math.max(slot(performance.now()) + 1, lastK + 1);
    target = t0 + k * period;
    waiting = true;
    poll();
  };
  function tick() {
    waiting = false;
    const k = slot(performance.now() + 0.05);
    if (k <= lastK) return schedule();
    lastK = k;
    const q = queue;
    queue = [];
    for (const cb of q) {
      try {
        cb(t0 + k * period);
      } catch (e) {
        setTimeout(() => { throw e; });
      }
    }
    if (queue.length) schedule();
  }
  let id = 0;
  const ids = new Map();
  window.requestAnimationFrame = (cb) => {
    const n = ++id;
    const wrapped = (t) => { if (ids.delete(n)) cb(t); };
    ids.set(n, wrapped);
    queue.push(wrapped);
    schedule();
    return n;
  };
  window.cancelAnimationFrame = (n) => ids.delete(n);

  // --- the pad: the stick program, latched at the pad's report rate
  const padPeriod = 1000 / padHz;
  window.__prog = { kind: 'const', x: 0, y: 0, start: 0 };
  window.__padOn = false;
  const program = (t) => {
    const p = window.__prog;
    const s = (t - p.start) / 1000;
    if (p.kind === 'sine') return [p.amp * Math.sin(2 * Math.PI * p.freq * s), 0];
    if (p.kind === 'step') return s >= 0 ? [p.x, 0] : [0, 0];
    return [p.x, p.y ?? 0];
  };
  let key = '';
  let ts = 0;
  const buttons = new Array(17).fill(0);
  const snapshot = () => {
    if (!window.__padOn) return [null, null, null, null];
    const sampleT = Math.floor(performance.now() / padPeriod) * padPeriod;
    const [x, y] = program(sampleT);
    // a real pad reports at a finite resolution (16-bit axes); keep that
    const q = (v) => Math.round(Math.max(-1, Math.min(1, v)) * 32767) / 32767;
    const axes = [0, 0, q(x), q(y)];
    const k = `${axes.join()}|${buttons.join()}`;
    if (k !== key) {
      key = k;
      ts = sampleT;
    }
    return [{ index: 0, id: 'Fake pad (STANDARD GAMEPAD Vendor: 045e Product: 0b13)', mapping: 'standard', connected: true, timestamp: ts, axes, buttons: buttons.map((v) => ({ pressed: v > 0.5, touched: v > 0, value: v })) }, null, null, null];
  };
  window.__buttons = buttons;
  Object.defineProperty(Navigator.prototype, 'getGamepads', { value: snapshot, configurable: true, writable: true });
}

/** Runs in the page once the battle is on: a log entry per drawn frame. */
function instrument() {
  const gm = window.__game.game;
  window.__log = [];
  let upper = NaN;
  const hookView = () => {
    const v = gm.robotViews?.get(gm.localId);
    if (!v || v.model.__hooked) return;
    const set = v.model.setPose.bind(v.model);
    v.model.setPose = (p) => {
      upper = p.upperYaw;
      return set(p);
    };
    v.model.__hooked = true;
  };
  const adv = gm.advance.bind(gm);
  gm.advance = (now) => {
    hookView();
    // --load: busy CPU time per frame (a machine that cannot hold the display's rate)
    const until = performance.now() + (window.__load ?? 0);
    while (performance.now() < until);
    // the page time the frame reads the pad (advance polls it first): the frame's vsync time `now`
    // can be well before that when the callback runs late (issue #154)
    const read = performance.now();
    adv(now);
    const me = window.__game.world?.getRobot(window.__game.localId);
    window.__log.push([now, gm.camera.yaw, gm.camera.pitch, upper, me?.alive ? 1 : 0, performance.now(), read]);
  };
}

const DEG = 180 / Math.PI;
const mean = (a) => a.reduce((s, v) => s + v, 0) / Math.max(1, a.length);
const sd = (a) => { const m = mean(a); return Math.sqrt(mean(a.map((v) => (v - m) ** 2))); };
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

/**
 * Frames that read the pad between page times a and b (ms) → per-frame rows with dt (s) and yaw
 * rate (°/s, + = right). A segment's bounds are page times of the stick program (when it was set
 * and when its hold was read as over), so frames are picked by when they read the pad, not by
 * their vsync time: a callback that runs late (a main-thread stall) has a vsync time inside the
 * hold but reads the stick already let go, and a turn of 0 there is right, not jitter (issue #154).
 */
function frames(log, a, b) {
  const rows = [];
  for (let i = 1; i < log.length; i++) {
    const [t, yaw, , up, , , read = t] = log[i];
    const [tp, yawp] = log[i - 1];
    if (read < a || read > b) continue;
    const dt = (t - tp) / 1000;
    if (dt <= 0) continue;
    rows.push({ t, dt, dyaw: -wrap(yaw - yawp) * DEG, rate: (-wrap(yaw - yawp) * DEG) / dt, yaw: yaw * DEG, rel: wrap(yaw - up) * DEG });
  }
  return rows;
}

/** RMS of the values `ys` (at times `ts`) about their least-squares straight line. */
function offLine(ts, ys) {
  const tm = mean(ts);
  const ym = mean(ys);
  const slope = ts.reduce((s, t, i) => s + (t - tm) * (ys[i] - ym), 0) / Math.max(1e-9, ts.reduce((s, t) => s + (t - tm) ** 2, 0));
  return Math.sqrt(mean(ys.map((y, i) => (y - (ym + slope * (ts[i] - tm))) ** 2)));
}

function constStats(rows) {
  const r = rows.map((x) => x.rate);
  const m = mean(r);
  // camera yaw about a straight line through the frames (what a smooth pan would show)
  const ts = rows.map((x) => x.t / 1000);
  let acc = 0;
  const ys = rows.map((x) => (acc += x.dyaw));
  const lineRms = offLine(ts, ys);
  // the drawn upper body against the camera: its wobble about its own trend (a torso that cannot
  // keep up with the turn falls behind steadily; that is lag, reported apart, not shake)
  const relRows = rows.filter((x) => Number.isFinite(x.rel));
  let shake = NaN;
  let lag = NaN;
  if (relRows.length > 2) {
    let prev = relRows[0].rel;
    let off = 0;
    const rel = relRows.map((x) => { let v = x.rel + off; if (v - prev > 180) { off -= 360; v -= 360; } else if (v - prev < -180) { off += 360; v += 360; } prev = v; return v; });
    shake = offLine(relRows.map((x) => x.t / 1000), rel);
    lag = Math.abs(rel[rel.length - 1]);
  }
  return { rate: m, cv: m ? sd(r) / Math.abs(m) : 0, lineRms, shake, lag, frames: rows.length, dtMs: mean(rows.map((x) => x.dt * 1000)), dtSd: sd(rows.map((x) => x.dt * 1000)) };
}

const f2 = (v, d = 1) => (Number.isFinite(v) ? v.toFixed(d) : '—');

async function run(browser, rate) {
  const half = rate.endsWith('h');
  const hz = Number(rate.replace('h', ''));
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(install, { hz, padHz });
  await page.goto(url + (half ? '&pace=half' : '') + extra);
  await page.waitForFunction(() => window.__game?.state === 'match' && window.__game.world?.mode.phase === 'active', null, { timeout: 120000 });
  // plug the pad in and press A so it becomes the device in use
  await page.evaluate(() => { window.__padOn = true; window.__buttons[0] = 1; });
  await page.waitForTimeout(150);
  await page.evaluate(() => (window.__buttons[0] = 0));
  await page.waitForTimeout(150);
  await page.evaluate(instrument);
  await page.evaluate((ms) => (window.__load = ms), Number(opt.load ?? 0));
  // let the frame pacer learn the display (2 s of callbacks)
  await page.waitForTimeout(2500);

  const set = (p) => page.evaluate((p) => { window.__prog = { ...p, start: performance.now() + (p.delay ?? 0) }; return window.__prog.start; }, p);
  const now = () => page.evaluate(() => performance.now());
  const res = { hz: rate, padHz };
  const segs = [];
  const hold = async (name, p, ms) => {
    const s = await set(p);
    await page.waitForTimeout(ms);
    const e = await now();
    segs.push({ name, s, e, p });
    await set({ kind: 'const', x: 0 });
    await page.waitForTimeout(150);
  };
  for (const x of [0.1, 0.15, 0.2, 0.25, 0.3]) await hold(`fine${x}`, { kind: 'const', x }, 700);
  await hold('c0.5', { kind: 'const', x: 0.5 }, 1200);
  await hold('c1', { kind: 'const', x: 1 }, 1400);
  await hold('step', { kind: 'step', x: 0.6, delay: 200 }, 900);
  await hold('sine', { kind: 'sine', amp: 0.7, freq: 1.5 }, 2000);
  const log = await page.evaluate(() => window.__log);
  // --dump=prefix: the raw per-frame log and the segments, one file per display rate
  if (opt.dump) writeFileSync(`${opt.dump}-${rate}.json`, JSON.stringify({ segs, log }));
  const deaths = log.filter((r) => !r[4]).length;

  const seg = (n) => segs.find((s) => s.name === n);
  res.fine = {};
  res.fineCv = {};
  for (const x of [0.1, 0.15, 0.2, 0.25, 0.3]) {
    const s = seg(`fine${x}`);
    const c = constStats(frames(log, s.s + 250, s.e));
    res.fine[x] = c.rate;
    res.fineCv[x] = c.cv;
  }
  for (const n of ['c0.5', 'c1']) {
    const s = seg(n);
    res[n] = constStats(frames(log, s.s + 600, s.e));
  }
  {
    const s = seg('c1');
    res.fullEarly = constStats(frames(log, s.s + 60, s.s + 160)).rate;
    res.fullLate = constStats(frames(log, s.e - 300, s.e)).rate;
  }
  {
    const s = seg('step');
    const t0 = s.s; // the step's page time
    const rows = frames(log, t0 - 100, s.e);
    const steady = constStats(frames(log, s.e - 300, s.e)).rate;
    const first = rows.find((r) => r.t >= t0 && Math.abs(r.rate) > 0.5);
    const ninety = rows.find((r) => r.t >= t0 && Math.abs(r.rate) >= 0.9 * Math.abs(steady));
    res.step = { steady, firstMs: first ? first.t - t0 : NaN, ninetyMs: ninety ? ninety.t - t0 : NaN };
  }
  {
    const s = seg('sine');
    const rows = frames(log, s.s + 300, s.e);
    // the rate the stick asks for at each frame's time, through the current curve: fitted from the
    // fixed deflections would be curve-specific, so compare against the frame's own neighbourhood:
    // RMS of the second difference of the per-frame rate (jerk-like roughness), % of the peak rate
    const peak = Math.max(...rows.map((r) => Math.abs(r.rate)));
    const d2 = [];
    for (let i = 1; i < rows.length - 1; i++) d2.push(rows[i + 1].rate - 2 * rows[i].rate + rows[i - 1].rate);
    res.sine = { peak, roughPct: (100 * Math.sqrt(mean(d2.map((v) => v * v)))) / Math.max(1e-9, peak) };
  }
  const all = frames(log, 0, Infinity);
  res.pacer = { dtMs: mean(all.map((r) => r.dt * 1000)), missed: all.filter((r) => r.dt * 1000 > 1.5 * (half ? 2000 / hz : 1000 / hz)).length, frames: all.length };
  res.deaths = deaths;
  res.errors = errors;
  await page.close();
  return res;
}

const browser = await chromium.launch({ channel: 'chrome', headless: true, args: [...gpuArgs(), '--enable-gpu', '--disable-background-timer-throttling', '--disable-renderer-backgrounding'] });
const results = [];
try {
  for (const r of rates) {
    const res = await run(browser, r);
    results.push(res);
    console.log(`\n=== display ${res.hz} Hz${res.hz.endsWith('h') ? ' (paced to half)' : ''}, pad ${padHz} Hz ===`);
    console.log(`pacer: mean frame ${f2(res.pacer.dtMs, 2)} ms, ${res.pacer.missed}/${res.pacer.frames} frames missed a vsync${res.deaths ? `, robot dead for ${res.deaths} frames` : ''}`);
    console.log(`fine aim (°/s, jitter): ${Object.entries(res.fine).map(([x, v]) => `${x} → ${f2(v)} (${f2(res.fineCv[x] * 100, 1)} %)`).join(', ')}`);
    for (const n of ['c0.5', 'c1']) {
      const c = res[n];
      console.log(`deflection ${n.slice(1)}: ${f2(c.rate)} °/s, jitter (CV) ${f2(c.cv * 100, 2)} %, yaw off a straight pan ${f2(c.lineRms, 3)}° RMS, robot shake ${f2(c.shake, 2)}° RMS, torso behind the camera ${f2(c.lag, 0)}°, frame ${f2(c.dtMs, 2)} ± ${f2(c.dtSd, 2)} ms`);
    }
    console.log(`full tilt: ${f2(res.fullEarly)} °/s in the first 0.1 s, ${f2(res.fullLate)} °/s after 1.1 s`);
    console.log(`step to 0.6: first turned frame ${f2(res.step.firstMs)} ms, 90 % of ${f2(res.step.steady)} °/s at ${f2(res.step.ninetyMs)} ms`);
    console.log(`sine ±0.7 @1.5 Hz: peak ${f2(res.sine.peak)} °/s, roughness ${f2(res.sine.roughPct, 2)} % of peak`);
    if (res.errors.length) console.log('page errors:', res.errors.slice(0, 3).join(' | '));
  }
} finally {
  await browser.close();
  await server?.close();
}
if (opt.json) writeFileSync(opt.json, JSON.stringify(results, null, 2));
if (opt.check) {
  const bad = [];
  for (const r of results) {
    for (const [x, min] of [[0.15, 3], [0.2, 6], [0.25, 10]]) {
      const v = Math.abs(r.fine[x]);
      if (!(v >= min && v <= 0.1 * r.c1.rate)) bad.push(`${r.hz}: a ${x} push turns ${f2(v)} °/s (want ${min}…${f2(0.1 * r.c1.rate)})`);
      if (!(r.fineCv[x] < 0.03)) bad.push(`${r.hz}: jitter at a ${x} push ${f2(r.fineCv[x] * 100, 2)} %`);
    }
    for (const n of ['c0.5', 'c1']) if (!(r[n].cv < 0.03)) bad.push(`${r.hz}: jitter at ${n} ${f2(r[n].cv * 100, 2)} %`);
  }
  for (const b of bad) console.log('FAIL', b);
  process.exit(bad.length ? 1 : 0);
}
