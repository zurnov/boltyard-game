// npm run record:audio — "listening" without ears: records what the game actually sends to the
// speakers (the final stereo mix, after the limiter) in headless Chrome, and measures it.
//
//   sweep  the real Sfx on the audition page with a fixed listener: one sound played at 8
//          directions × 5 distances. Reports the level in each ear, so you can see how sound
//          falls off with distance and how far it leans left or right.
//   match  a real autoplay match in the game: records the mix for N seconds and logs every voice
//          (sound, position, distance from the camera and from your robot, gain and pan).
//
// Writes into <out>/: <scenario>.wav (stereo 16-bit, the mix as heard), <scenario>.json (the voice
// log and the measurements) and <scenario>-spectrum.png (left and right channels drawn separately,
// via ffmpeg). Not part of `npm test`; needs Chrome and ffmpeg.
//
// usage: node scripts/audio-record.mjs [sweep|match|both] [--seconds 60] [--out audio-record] [--seed 7] [--map id]
import { chromium } from 'playwright-core';
import { gpuArgs } from './chrome-gpu.ts';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : def;
};
const scenario = args.find((a) => ['sweep', 'match', 'both'].includes(a)) ?? 'both';
const seconds = Number(opt('seconds', 60));
const out = opt('out', 'audio-record');
/** The same seed and map replay (nearly) the same match, so two builds can be compared by ear. */
const seed = Number(opt('seed', 7));
const map = opt('map', '');
const FF = process.env.FFMPEG ?? (existsSync('/opt/homebrew/bin/ffmpeg') ? '/opt/homebrew/bin/ffmpeg' : 'ffmpeg');
mkdirSync(out, { recursive: true });

// --- in-page recorder: taps the node that feeds the speakers and keeps every sample ---------
function installRecorder() {
  const connect = AudioNode.prototype.connect;
  AudioNode.prototype.connect = function (dest, ...rest) {
    if (dest instanceof AudioDestinationNode && !(this instanceof GainNode && this.__recSink) && !this.context.__rec) {
      const ctx = this.context;
      const rec = { L: [], R: [], on: false, start: -1 };
      ctx.__rec = rec;
      window.__rec = rec;
      window.__recCtx = ctx;
      const sp = ctx.createScriptProcessor(1024, 2, 2);
      sp.channelCountMode = 'explicit';
      sp.channelInterpretation = 'speakers';
      sp.onaudioprocess = (e) => {
        if (!rec.on) return;
        if (rec.start < 0) rec.start = e.playbackTime - 1024 / ctx.sampleRate;
        rec.L.push(new Float32Array(e.inputBuffer.getChannelData(0)));
        rec.R.push(new Float32Array(e.inputBuffer.getChannelData(1)));
      };
      const sink = ctx.createGain();
      sink.__recSink = true;
      sink.gain.value = 0;
      connect.call(this, sp);
      connect.call(sp, sink);
      connect.call(sink, ctx.destination);
    }
    return connect.call(this, dest, ...rest);
  };
}

/** Stops the recorder and returns { sampleRate, start, L, R } with the channels as base64 int16. */
async function takeRecording(page) {
  return page.evaluate(() => {
    const rec = window.__rec;
    rec.on = false;
    const join = (chunks) => {
      const n = chunks.reduce((a, c) => a + c.length, 0);
      const i16 = new Int16Array(n);
      let o = 0;
      for (const c of chunks) for (let i = 0; i < c.length; i++) i16[o++] = Math.max(-32768, Math.min(32767, Math.round(c[i] * 32767)));
      let s = '';
      const u8 = new Uint8Array(i16.buffer);
      for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
      return btoa(s);
    };
    return { sampleRate: window.__recCtx.sampleRate, start: rec.start, L: join(rec.L), R: join(rec.R) };
  });
}

function decode(b64) {
  const b = Buffer.from(b64, 'base64');
  return new Int16Array(b.buffer, b.byteOffset, b.length / 2);
}

function writeWav(path, L, R, sr) {
  const n = Math.min(L.length, R.length);
  const buf = Buffer.alloc(44 + n * 4);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + n * 4, 4);
  buf.write('WAVEfmt ', 8);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(2, 22);
  buf.writeUInt32LE(sr, 24);
  buf.writeUInt32LE(sr * 4, 28);
  buf.writeUInt16LE(4, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(n * 4, 40);
  for (let i = 0; i < n; i++) {
    buf.writeInt16LE(L[i], 44 + i * 4);
    buf.writeInt16LE(R[i], 46 + i * 4);
  }
  writeFileSync(path, buf);
}

const db = (x) => (x > 1e-9 ? 20 * Math.log10(x) : -120);
/** RMS (0..1) of a channel between two times in seconds. */
function rms(ch, sr, t0, t1) {
  const a = Math.max(0, Math.floor(t0 * sr));
  const b = Math.min(ch.length, Math.floor(t1 * sr));
  let s = 0;
  for (let i = a; i < b; i++) s += (ch[i] / 32768) ** 2;
  return b > a ? Math.sqrt(s / (b - a)) : 0;
}

function spectrum(wav, png) {
  try {
    execFileSync(FF, ['-v', 'error', '-y', '-i', wav, '-lavfi', 'showspectrumpic=s=1400x360:mode=separate:legend=1:scale=log:stop=16000', png]);
  } catch (e) {
    console.log(`  (no spectrogram: ${e.message.split('\n')[0]})`);
  }
}

/** Integrated loudness, loudness range and true peak (ffmpeg's EBU R128 summary, printed on stderr). */
function loudnessOf(wav) {
  const s = execFileSync('sh', ['-c', `"${FF}" -hide_banner -nostats -i "${wav}" -af ebur128=peak=true -f null - 2>&1`], { encoding: 'utf8' });
  const summary = s.slice(s.lastIndexOf('Summary:'));
  return {
    integratedLufs: Number(/I:\s+(-?[\d.]+) LUFS/.exec(summary)?.[1]),
    rangeLu: Number(/LRA:\s+([\d.]+) LU/.exec(summary)?.[1]),
    truePeakDb: Number(/Peak:\s+(-?[\d.]+) dBFS/.exec(summary)?.[1]),
  };
}

/** Left/right balance of the whole recording, 50 ms windows above −50 dB. */
function balance(L, R, sr) {
  const w = Math.floor(sr * 0.05);
  const diffs = [];
  for (let i = 0; i + w <= L.length; i += w) {
    let sl = 0;
    let sr2 = 0;
    for (let j = i; j < i + w; j++) {
      sl += (L[j] / 32768) ** 2;
      sr2 += (R[j] / 32768) ** 2;
    }
    const l = db(Math.sqrt(sl / w));
    const r = db(Math.sqrt(sr2 / w));
    if (Math.max(l, r) > -50) diffs.push(l - r);
  }
  diffs.sort((a, b) => a - b);
  const q = (p) => (diffs.length ? Number(diffs[Math.min(diffs.length - 1, Math.floor(p * diffs.length))].toFixed(1)) : 0);
  const share = (lim) => (diffs.length ? Number(((diffs.filter((d) => Math.abs(d) > lim).length / diffs.length) * 100).toFixed(1)) : 0);
  return { windows: diffs.length, p1: q(0.01), p10: q(0.1), median: q(0.5), p90: q(0.9), p99: q(0.99), maxAbs: Number(Math.max(...diffs.map(Math.abs), 0).toFixed(1)), over6dbPct: share(6), over12dbPct: share(12) };
}

async function startServer() {
  const { createServer } = await import('vite');
  const server = await createServer({ server: { port: 0, strictPort: false, hmr: false, watch: null }, logLevel: 'warn' });
  await server.listen();
  return { server, base: server.resolvedUrls?.local?.[0] ?? `http://localhost:${server.config.server.port}/` };
}

// --- sweep -----------------------------------------------------------------------------------
const SWEEP_SOUND = 'hitMetal';
const ANGLES = [0, 45, 90, 135, 180, 225, 270, 315]; // 0 = straight ahead, 90 = right
const DISTANCES = [3, 12, 25, 45, 70];

async function sweep(browser, base) {
  const page = await browser.newPage();
  await page.addInitScript(installRecorder);
  await page.goto(new URL('/src/client/audio/bench.html', base).href);
  await page.click('body');
  await page.waitForFunction(() => window.__audioBench && window.__audioBench.sfx && window.__audioBench.sfx.bank, null, { timeout: 20000 });
  await page.evaluate(() => window.__audioBench.ready);
  const plan = await page.evaluate(
    async ({ ANGLES, DISTANCES, SWEEP_SOUND }) => {
      const sfx = window.__audioBench.sfx;
      sfx.setMusic(null);
      // listener facing −z, right = +x (a camera with the identity rotation)
      // camera 12 m behind the origin (one boom), so the listener point sits at the origin
      const cam = { matrixWorld: { elements: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 12, 1] } };
      sfx.setListener(cam);
      const ctx = window.__recCtx;
      window.__rec.on = true;
      await new Promise((r) => setTimeout(r, 400));
      const plan = [];
      for (const d of DISTANCES) {
        for (const a of ANGLES) {
          const rad = (a * Math.PI) / 180;
          const pos = [Math.sin(rad) * d, 0, -Math.cos(rad) * d];
          sfx.setListener(cam);
          plan.push({ angle: a, dist: d, t: ctx.currentTime });
          sfx.playVariant(SWEEP_SOUND, 0, { pos });
          await new Promise((r) => setTimeout(r, 650));
        }
      }
      await new Promise((r) => setTimeout(r, 500));
      return plan;
    },
    { ANGLES, DISTANCES, SWEEP_SOUND },
  );
  const rec = await takeRecording(page);
  await page.close();
  const L = decode(rec.L);
  const R = decode(rec.R);
  const sr = rec.sampleRate;
  const rows = plan.map((p) => {
    const t0 = p.t - rec.start;
    const l = db(rms(L, sr, t0, t0 + 0.45));
    const r = db(rms(R, sr, t0, t0 + 0.45));
    const both = db(Math.sqrt((rms(L, sr, t0, t0 + 0.45) ** 2 + rms(R, sr, t0, t0 + 0.45) ** 2) / 2));
    return { angle: p.angle, dist: p.dist, leftDb: Number(l.toFixed(1)), rightDb: Number(r.toFixed(1)), levelDb: Number(both.toFixed(1)), leftMinusRight: Number((l - r).toFixed(1)) };
  });
  const wav = join(out, 'sweep.wav');
  writeWav(wav, L, R, sr);
  spectrum(wav, join(out, 'sweep-spectrum.png'));
  writeFileSync(join(out, 'sweep.json'), JSON.stringify({ sound: SWEEP_SOUND, sampleRate: sr, rows }, null, 1));
  console.log(`\nSWEEP (${SWEEP_SOUND}, listener at the origin facing ahead): level in dB, then left − right in dB`);
  console.log(`dist   ${ANGLES.map((a) => `${a}°`.padStart(13)).join('')}`);
  for (const d of DISTANCES) {
    const cells = ANGLES.map((a) => {
      const r = rows.find((x) => x.angle === a && x.dist === d);
      return `${r.levelDb.toFixed(0).padStart(5)} ${(r.leftMinusRight >= 0 ? '+' : '') + r.leftMinusRight.toFixed(1)}`.padStart(13);
    });
    console.log(`${String(d).padStart(3)} m ${cells.join('')}`);
  }
  return rows;
}

// --- match -----------------------------------------------------------------------------------
async function match(browser, base) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const errors = [];
  page.on('console', (m) => {
    // (the recorder's own ScriptProcessorNode is deprecated; that warning is ours, not the game's)
    if ((m.type() === 'error' || m.type() === 'warning') && !m.text().includes('ScriptProcessorNode')) errors.push(`[${m.type()}] ${m.text()}`);
  });
  await page.addInitScript(installRecorder);
  await page.goto(new URL(`/?quick=1&autoplay=1&speed=1&seed=${seed}${map ? `&map=${map}` : ''}`, base).href);
  await page.waitForFunction(() => window.__game && window.__game.state === 'match' && window.__game.world, null, { timeout: 40000 });
  await page.evaluate(async () => {
    const sfx = window.__game.game.sfx;
    sfx.ensure();
    if (sfx.bank) await sfx.bank.ready;
    // log every voice the mixer is asked for, with where it came from
    const log = (window.__voices = []);
    const play = sfx.play.bind(sfx);
    sfx.play = (name, o = {}) => {
      const ctx = sfx.context;
      const g = window.__game;
      const me = g.world?.getRobot?.(g.localId);
      const L = sfx.listener;
      const e = { t: ctx ? ctx.currentTime : 0, name, own: !!o.priority };
      if (o.pos) {
        const s = sfx.spatialAt(o.pos[0], o.pos[1], o.pos[2]);
        e.heardDist = Number(s.dist.toFixed(1));
        e.gain = Number(s.gain.toFixed(3));
        e.pan = Number(s.pan.toFixed(2));
        if (me) e.robotDist = Number(Math.hypot(o.pos[0] - me.pos[0], o.pos[1] - me.pos[1], o.pos[2] - me.pos[2]).toFixed(1));
        e.listener = [L.x, L.y, L.z].map((v) => Number(v.toFixed(1)));
        if (typeof sfx.blocked === 'function') e.walled = sfx.blocked(o.pos[0], o.pos[1], o.pos[2], s.dist);
      }
      log.push(e);
      const t0 = performance.now();
      const r = play(name, o);
      e.ms = performance.now() - t0;
      return r;
    };
    window.__rec.on = true;
  });
  const t0 = Date.now();
  while ((Date.now() - t0) / 1000 < seconds) {
    await page.waitForTimeout(1000);
    const st = await page.evaluate(() => window.__game.state);
    if (st !== 'match') break;
  }
  const voices = await page.evaluate(() => window.__voices);
  const rec = await takeRecording(page);
  await page.close();
  const L = decode(rec.L);
  const R = decode(rec.R);
  const sr = rec.sampleRate;
  for (const v of voices) v.t = Number((v.t - rec.start).toFixed(3));
  const wav = join(out, 'match.wav');
  writeWav(wav, L, R, sr);
  spectrum(wav, join(out, 'match-spectrum.png'));
  const loud = loudnessOf(wav);
  const bal = balance(L, R, sr);
  // does each clearly-panned voice actually lean the way it should? (overlaps blur this a little)
  let agree = 0;
  let judged = 0;
  for (const v of voices) {
    if (v.pan === undefined || Math.abs(v.pan) < 0.3 || v.gain < 0.2) continue;
    const l = rms(L, sr, v.t, v.t + 0.08);
    const r = rms(R, sr, v.t, v.t + 0.08);
    if (Math.max(l, r) < 0.003) continue;
    judged++;
    if (Math.sign(db(r) - db(l)) === Math.sign(v.pan)) agree++;
  }
  // how sound travels: level the mixer gave each positional voice, by distance from your robot
  const bands = [0, 10, 20, 30, 45, 60, 80, 1e9];
  const travel = [];
  for (let i = 0; i < bands.length - 1; i++) {
    const vs = voices.filter((v) => v.robotDist !== undefined && v.robotDist >= bands[i] && v.robotDist < bands[i + 1]);
    if (!vs.length) continue;
    const mean = (k) => Number((vs.reduce((a, v) => a + v[k], 0) / vs.length).toFixed(2));
    travel.push({ fromRobot: `${bands[i]}–${bands[i + 1] > 1e8 ? '∞' : bands[i + 1]} m`, voices: vs.length, meanGain: mean('gain'), meanHeardDist: mean('heardDist'), meanAbsPan: Number((vs.reduce((a, v) => a + Math.abs(v.pan), 0) / vs.length).toFixed(2)), walledPct: Number(((vs.filter((v) => v.walled).length / vs.length) * 100).toFixed(0)) });
  }
  const ms = voices.map((v) => v.ms ?? 0).sort((a, b) => a - b);
  const playMs = { mean: Number((ms.reduce((a, b) => a + b, 0) / Math.max(1, ms.length)).toFixed(3)), p99: Number((ms[Math.floor(ms.length * 0.99)] ?? 0).toFixed(3)), max: Number((ms[ms.length - 1] ?? 0).toFixed(3)) };
  const counts = {};
  for (const v of voices) counts[v.name] = (counts[v.name] ?? 0) + 1;
  const result = { seed, map: map || 'default', seconds: L.length / sr, sampleRate: sr, loudness: loud, balance: bal, panCheck: { judged, agree }, travel, playMs, counts, errors, voices };
  writeFileSync(join(out, 'match.json'), JSON.stringify(result, null, 1));
  console.log(`\nMATCH: ${(L.length / sr).toFixed(1)} s recorded, ${voices.length} voices; loudness ${loud.integratedLufs} LUFS, range ${loud.rangeLu} LU, true peak ${loud.truePeakDb} dBFS`);
  console.log(`  left − right per 50 ms (dB): p1 ${bal.p1}, p10 ${bal.p10}, median ${bal.median}, p90 ${bal.p90}, p99 ${bal.p99}, max |${bal.maxAbs}|; over 6 dB ${bal.over6dbPct}% of the time, over 12 dB ${bal.over12dbPct}%`);
  console.log(`  panned voices leaning the right way: ${agree}/${judged}; play() ${playMs.mean} ms mean, p99 ${playMs.p99}, max ${playMs.max}`);
  console.log('  travel (by distance from your robot):');
  for (const b of travel) console.log(`    ${b.fromRobot.padEnd(9)} ${String(b.voices).padStart(4)} voices  mean gain ${b.meanGain}  heard from ${b.meanHeardDist} m  |pan| ${b.meanAbsPan}  behind a wall ${b.walledPct}%`);
  if (errors.length) console.log(`  console: ${errors.slice(0, 5).join(' | ')}`);
  return result;
}

const { server, base } = await startServer();
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--autoplay-policy=no-user-gesture-required', ...gpuArgs(), '--enable-gpu'] });
try {
  if (scenario === 'sweep' || scenario === 'both') await sweep(browser, base);
  if (scenario === 'match' || scenario === 'both') await match(browser, base);
  console.log(`\nwritten to ${out}/`);
} finally {
  await browser.close();
  await server.close();
}
