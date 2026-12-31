// Sound asset build (sound rework): source sounds in assets-src/audio/sources/<pack>/ cut by
// the recipe in assets-src/audio/sounds.json → mono MP3s in public/audio/ (shipped by Vite to
// dist/audio/) plus public/audio/manifest.json, which the client's SampleBank reads.
//
// Per variant: decode with ffmpeg (trim, build-time pitch, high-pass 40 Hz, category low-pass,
// mono, 32 kHz) → trim leading/trailing silence → short fades at both ends (loops: crossfade the
// end into the start) → gain to the category's loudness target (scripts/audio-levels.ts) →
// look-ahead limiter at the category's peak ceiling → MP3 (VBR, mono). The manifest records
// every sound's category, loop flag and files (with bytes and length) and the total size.
//
// Fails (exit 1), writing nothing, when a source file's pack has no entry in
// assets-src/audio/credits.json, the entry lacks a field, its licence is not on the allow-list,
// a referenced source file is missing, a source file is not used by any sound, or a source is
// too bright to tame with at most a 12 dB high shelf. The licence rule is scripts/licences.mjs.
// Run: npm run build:audio (AUDIO_CREDITS=<file> points it at another licence record; tests
// use it to prove the failure). Needs ffmpeg (FFMPEG=<path>, default: ffmpeg on PATH, then
// /opt/homebrew/bin/ffmpeg).
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CATEGORIES, measure } from './audio-levels.ts';
import { licenceProblems } from './licences.mjs';

const SRC = 'assets-src/audio/sources';
const RECIPE = 'assets-src/audio/sounds.json';
const CREDITS = process.env.AUDIO_CREDITS ?? 'assets-src/audio/credits.json';

const packs = JSON.parse(readFileSync(CREDITS, 'utf8')).packs ?? {};
const sounds = JSON.parse(readFileSync(RECIPE, 'utf8')).sounds;

function walk(dir) {
  const out = [];
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (!f.startsWith('.')) out.push(p.slice(SRC.length + 1));
  }
  return out;
}

const errors = [];
const onDisk = new Set(walk(SRC));
const used = new Set();
for (const s of Object.values(sounds)) for (const v of s.variants) used.add(v.src);
for (const src of [...used].sort()) if (!onDisk.has(src)) errors.push(`${src}: referenced by sounds.json but missing from ${SRC}`);
for (const src of [...onDisk].sort()) if (!used.has(src)) errors.push(`${src}: not used by any sound (delete it, or use it)`);
for (const src of [...new Set([...used, ...onDisk])].sort()) {
  const pack = src.split('/')[0];
  const c = packs[pack];
  if (!c) {
    errors.push(`${src}: no licence record for pack "${pack}" in ${CREDITS}`);
    continue;
  }
  for (const p of licenceProblems(`licence record of "${pack}"`, c)) errors.push(`${src}: ${p}`);
}
if (errors.length) {
  for (const e of errors) console.error(`build-audio: ${e}`);
  console.error('build-audio: FAILED — nothing written');
  process.exit(1);
}
for (const [id, s] of Object.entries(sounds)) if (!CATEGORIES[s.category]) errors.push(`${id}: unknown category "${s.category}"`);
if (errors.length) {
  for (const e of errors) console.error(`build-audio: ${e}`);
  process.exit(1);
}

// ------------------------------------------------------------------ processing

const OUT = 'public/audio';
const TMP = 'public/audio.tmp';
const SR = 32000;
const FF = process.env.FFMPEG ?? (existsSync('/opt/homebrew/bin/ffmpeg') ? '/opt/homebrew/bin/ffmpeg' : 'ffmpeg');

/** Decode `seconds` of a source from `start` at build pitch `rate`, filtered, mono 32 kHz. */
function decode(src, start, seconds, rate, lowpass) {
  const af = ['aresample=48000', ...(rate !== 1 ? [`asetrate=${Math.round(48000 * rate)}`] : []), `aresample=${SR}`, 'highpass=f=40', `lowpass=f=${lowpass}`, `lowpass=f=${lowpass}`].join(',');
  const buf = execFileSync(FF, ['-v', 'error', ...(start > 0 ? ['-ss', String(start)] : []), '-t', String(seconds * rate), '-i', join(SRC, src), '-ac', '1', '-af', af, '-f', 'f32le', '-'], { maxBuffer: 1 << 28 });
  return new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length));
}

const peakOf = (x) => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0);

/** One-shot: cut from just before the onset, at most `dur` s, trailing silence trimmed, faded. */
function oneShot(x, dur, trimDb) {
  const peak = peakOf(x);
  const thr = peak * 10 ** (trimDb / 20);
  let a = 0;
  while (a < x.length && Math.abs(x[a]) < thr) a++;
  a = Math.max(0, a - Math.round(SR * 0.002));
  let b = Math.min(x.length, a + Math.round(SR * dur)) - 1;
  const tail = peak * 10 ** (Math.min(trimDb, -45) / 20);
  while (b > a && Math.abs(x[b]) < tail) b--;
  b = Math.min(x.length - 1, a + Math.round(SR * dur) - 1, b + Math.round(SR * 0.02));
  const y = x.slice(a, b + 1);
  const fin = Math.min(y.length, Math.round(SR * 0.003));
  for (let i = 0; i < fin; i++) y[i] *= i / fin;
  const fout = Math.min(y.length, Math.round(SR * Math.max(0.03, Math.min(0.12, (y.length / SR) * 0.3))));
  for (let i = 0; i < fout; i++) y[y.length - 1 - i] *= (i / fout) ** 2;
  return y;
}

/** Loop: `len` samples whose end runs seamlessly into the start (equal-power crossfade). */
function loop(x, len) {
  const X = Math.min(Math.round(SR * 0.25), Math.floor(len / 4), x.length - len);
  if (X < 64) throw new Error('loop source too short for its crossfade');
  const y = x.slice(0, len);
  for (let i = 0; i < X; i++) {
    const t = i / X;
    y[i] = x[i] * Math.sin((t * Math.PI) / 2) + x[len + i] * Math.cos((t * Math.PI) / 2);
  }
  return y;
}

/** RBJ high-shelf biquad (S = 1) at f0 Hz, gain in dB (negative = cut). */
function highShelf(x, f0, gainDb) {
  const A = 10 ** (gainDb / 40);
  const w = (2 * Math.PI * f0) / SR;
  const cw = Math.cos(w);
  const al = Math.sin(w) / Math.SQRT2;
  const sa = 2 * Math.sqrt(A) * al;
  const a0 = A + 1 - (A - 1) * cw + sa;
  const b0 = (A * (A + 1 + (A - 1) * cw + sa)) / a0;
  const b1 = (-2 * A * (A - 1 + (A + 1) * cw)) / a0;
  const b2 = (A * (A + 1 + (A - 1) * cw - sa)) / a0;
  const a1 = (2 * (A - 1 - (A + 1) * cw)) / a0;
  const a2 = (A + 1 - (A - 1) * cw - sa) / a0;
  const y = new Float32Array(x.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = x[i];
    const o = b0 * v + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = v; y2 = y1; y1 = o;
    y[i] = o;
  }
  return y;
}

/** Look-ahead peak limiter: never above `limit`, 3 ms look-ahead, 25 ms release. */
function limit(x, limitLin) {
  const LA = Math.round(SR * 0.003);
  const need = new Float32Array(x.length);
  for (let i = 0; i < x.length; i++) need[i] = Math.min(1, limitLin / Math.max(1e-9, Math.abs(x[i])));
  const rel = Math.exp(-1 / (SR * 0.025));
  let g = 1;
  const y = new Float32Array(x.length);
  for (let i = 0; i < x.length; i++) {
    let m = 1;
    for (let j = i; j <= Math.min(x.length - 1, i + LA); j++) m = Math.min(m, need[j]);
    g = m < g ? m : m + (g - m) * rel;
    y[i] = x[i] * Math.min(g, need[i]);
  }
  return y;
}

rmSync(TMP, { recursive: true, force: true });
mkdirSync(TMP, { recursive: true });
const shelves = [];
const tooBright = [];
const manifest = { generated: 'scripts/build-audio.mjs — do not edit by hand', format: 'mp3', sampleRate: SR, totalBytes: 0, sounds: {} };
for (const [id, s] of Object.entries(sounds)) {
  const cat = CATEGORIES[s.category];
  const files = [];
  s.variants.forEach((v, n) => {
    const rate = v.rate ?? 1;
    const lp = v.lowpass ?? cat.lowpass;
    let y;
    if (s.loop) {
      const len = Math.round(SR * v.dur);
      y = loop(decode(v.src, v.start ?? 0, v.dur + 0.3, rate, lp), len);
    } else {
      y = oneShot(decode(v.src, v.start ?? 0, (v.dur ?? cat.maxSeconds) + 0.3, rate, lp), v.dur ?? cat.maxSeconds, v.trimDb ?? -40);
    }
    // tame the top end: a high shelf from 4.5 kHz, deepened (at most 12 dB) until the high band is
    // under the cap; a source that needs more is the wrong pick, and the build says so
    let shelf = 0;
    while (measure(y, SR, !!s.loop).hfDb > cat.hfMax - 1.5 && shelf > -12) {
      shelf -= 3;
      y = highShelf(y, 4500, -3);
    }
    const hf = measure(y, SR, !!s.loop).hfDb;
    if (hf > cat.hfMax - 0.5) tooBright.push(`${id}-${n} (${v.src}): ${hf.toFixed(1)} dB above 6 kHz even after a ${shelf} dB shelf; pick a darker source`);
    // loudness to the category target; the limiter holds the peak ceiling (MP3 adds up to ~1 dB)
    const lim = 10 ** ((cat.ceiling - 1) / 20);
    for (let pass = 0; pass < 6; pass++) {
      const m = measure(y, SR, !!s.loop);
      if (Math.abs(m.loudDb - cat.target) < 0.25 && m.peakDb <= cat.ceiling - 1) break;
      const gain = 10 ** ((cat.target - m.loudDb) / 20);
      for (let i = 0; i < y.length; i++) y[i] *= gain;
      y = limit(y, lim);
    }
    if (shelf) shelves.push(`${id}-${n} ${shelf} dB`);
    // one-shots start with 3 ms and end with 15 ms of silence, so the codec's ringing around
    // the fades dies out before the first and after the last sample
    if (!s.loop) {
      const pre = Math.round(SR * 0.003);
      const padded = new Float32Array(pre + y.length + Math.round(SR * 0.015));
      padded.set(y, pre);
      y = padded;
    }
    const file = `${id}-${n}.mp3`;
    execFileSync(FF, ['-v', 'error', '-y', '-f', 'f32le', '-ar', String(SR), '-ac', '1', '-i', '-', '-c:a', 'libmp3lame', '-q:a', '5', join(TMP, file)], { input: Buffer.from(y.buffer, y.byteOffset, y.byteLength) });
    const bytes = statSync(join(TMP, file)).size;
    manifest.totalBytes += bytes;
    files.push({ file, bytes, seconds: Number((y.length / SR).toFixed(3)) });
  });
  manifest.sounds[id] = { category: s.category, loop: !!s.loop, files };
  console.log(`${id.padEnd(14)} ${s.category.padEnd(10)} ${files.length} file(s) ${files.reduce((a, f) => a + f.bytes, 0)} bytes`);
}
if (tooBright.length) {
  for (const e of tooBright) console.error(`build-audio: too bright: ${e}`);
  console.error('build-audio: FAILED — nothing written');
  rmSync(TMP, { recursive: true, force: true });
  process.exit(1);
}
writeFileSync(join(TMP, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
rmSync(OUT, { recursive: true, force: true });
renameSync(TMP, OUT);
if (shelves.length) console.log(`high shelf (4.5 kHz) applied: ${shelves.join(', ')}`);
console.log(`build-audio: ${Object.keys(manifest.sounds).length} sounds, ${Object.values(manifest.sounds).reduce((a, s) => a + s.files.length, 0)} files, ${(manifest.totalBytes / 1024).toFixed(0)} KB; wrote ${OUT}/manifest.json`);
