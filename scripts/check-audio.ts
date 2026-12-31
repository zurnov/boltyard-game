// npm run check:audio — measures every built sound in public/audio/ (decoded by ffmpeg, as a
// browser would play it) against its category's bounds in scripts/audio-levels.ts: loudness
// within the target ± tolerance, peak under the ceiling, little energy above 6 kHz, length.
// Reports the total download and fails above the budget. Not part of `npm test` (needs ffmpeg).
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CATEGORIES, checkLevels, measure } from './audio-levels.ts';

const DIR = 'public/audio';
const SR = 32000;
/** Total download budget for all sounds (the owner's target for the sound rework: under about 3 MB). */
const BUDGET_BYTES = 3 * 1024 * 1024;
const FF = process.env.FFMPEG ?? (existsSync('/opt/homebrew/bin/ffmpeg') ? '/opt/homebrew/bin/ffmpeg' : 'ffmpeg');

interface Manifest {
  totalBytes: number;
  sounds: Record<string, { category: string; loop: boolean; files: { file: string; bytes: number }[] }>;
}

const manifest = JSON.parse(readFileSync(join(DIR, 'manifest.json'), 'utf8')) as Manifest;
let bad = 0;
let total = 0;
const perCat: Record<string, number> = {};
for (const [id, s] of Object.entries(manifest.sounds)) {
  for (const f of s.files) {
    const buf = execFileSync(FF, ['-v', 'error', '-i', join(DIR, f.file), '-ac', '1', '-ar', String(SR), '-f', 'f32le', '-'], { maxBuffer: 1 << 26 });
    let x = new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length));
    if (s.loop) {
      // the encoder pads both ends with near-silence; the game loops between the first and last audible sample
      let a = 0;
      let b = x.length - 1;
      while (a < b && Math.abs(x[a]!) < 1e-4) a++;
      while (b > a && Math.abs(x[b]!) < 1e-4) b--;
      x = x.slice(a, b + 1);
    }
    const m = measure(x, SR, s.loop);
    const problems = checkLevels(s.category, m);
    const bytes = readFileSync(join(DIR, f.file)).length;
    total += bytes;
    perCat[s.category] = (perCat[s.category] ?? 0) + bytes;
    const line = `${f.file.padEnd(20)} ${s.category.padEnd(10)} loud ${m.loudDb.toFixed(1).padStart(6)} (target ${String(CATEGORIES[s.category]?.target).padStart(3)})  peak ${m.peakDb.toFixed(1).padStart(5)}  hf ${m.hfDb.toFixed(1).padStart(6)}  ${m.seconds.toFixed(2)} s`;
    if (problems.length) {
      bad++;
      console.log(`BAD ${line}  ${problems.join('; ')}`);
    } else if (process.argv.includes('--all')) console.log(`ok  ${line}`);
  }
  if (!s.files.length) {
    bad++;
    console.log(`BAD ${id}: no files`);
  }
}
const kb = (n: number): string => `${(n / 1024).toFixed(0)} KB`;
console.log(`check:audio: ${Object.keys(manifest.sounds).length} sounds, total download ${kb(total)} (budget ${kb(BUDGET_BYTES)}); by category: ${Object.entries(perCat).map(([c, n]) => `${c} ${kb(n)}`).join(', ')}`);
if (total > BUDGET_BYTES) {
  console.log('check:audio: FAILED — over the download budget');
  process.exit(1);
}
if (bad) {
  console.log(`check:audio: FAILED — ${bad} file(s) outside their bounds`);
  process.exit(1);
}
console.log('check:audio: all files within bounds');
