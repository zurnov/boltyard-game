// Audio pipeline guards (sound rework): every shipped sound traces to a CC0 source listed in the
// credits, and the build refuses a source sound without a CC0 record.

import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = join(__dirname, '..');
const credits = JSON.parse(readFileSync(join(root, 'assets-src/audio/credits.json'), 'utf8')) as { packs: Record<string, Record<string, string>> };
const manifestPath = join(root, 'public/audio/manifest.json');

function runBuild(creditsFile: string): ReturnType<typeof spawnSync> {
  return spawnSync(process.execPath, ['scripts/build-audio.mjs'], { cwd: root, env: { ...process.env, AUDIO_CREDITS: creditsFile }, encoding: 'utf8' });
}

describe('audio build licence check', () => {
  it('fails, writing nothing, when a source file has no licence record, or a licence that is not CC0', () => {
    const dir = mkdtempSync(join(tmpdir(), 'boltyard-audio-credits-'));
    const before = existsSync(manifestPath) ? readFileSync(manifestPath, 'utf8') : null;
    try {
      const file = join(dir, 'credits.json');
      const missing = { packs: { ...credits.packs } };
      delete missing.packs['kenney-scifi'];
      writeFileSync(file, JSON.stringify(missing));
      const r = runBuild(file);
      expect(r.status).toBe(1);
      expect(r.stderr).toMatch(/kenney-scifi\/laserSmall_000\.ogg: no licence record/);

      const nonFree = { packs: { ...credits.packs, 'rd-bang': { ...credits.packs['rd-bang'], licence: 'CC-BY-3.0' } } };
      writeFileSync(file, JSON.stringify(nonFree));
      const r2 = runBuild(file);
      expect(r2.status).toBe(1);
      expect(r2.stderr).toMatch(/rd-bang\/shot_01\.ogg: licence "CC-BY-3.0" is not allowed/);

      expect(existsSync(manifestPath) ? readFileSync(manifestPath, 'utf8') : null).toBe(before);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('shipped sounds', () => {
  const ALLOWED = ['CC0-1.0', 'BOLTYARD-own'];
  const recipe = JSON.parse(readFileSync(join(root, 'assets-src/audio/sounds.json'), 'utf8')) as { sounds: Record<string, { variants: { src: string }[] }> };
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as { totalBytes: number; sounds: Record<string, { files: { file: string; bytes: number }[] }> };
  const creditsMd = readFileSync(join(root, 'assets-src/CREDITS.md'), 'utf8');

  it('the manifest has every sound of the recipe, one file per variant, with the right sizes, inside the download budget', () => {
    expect(Object.keys(manifest.sounds).sort()).toEqual(Object.keys(recipe.sounds).sort());
    let total = 0;
    for (const [id, s] of Object.entries(manifest.sounds)) {
      expect(s.files.length, id).toBe(recipe.sounds[id]!.variants.length);
      for (const f of s.files) {
        expect(statSync(join(root, 'public/audio', f.file)).size, f.file).toBe(f.bytes);
        total += f.bytes;
      }
    }
    expect(total).toBe(manifest.totalBytes);
    expect(total).toBeLessThan(3 * 1024 * 1024);
  });

  it('every source a sound is cut from exists and has an allowed licence record listed in CREDITS.md', () => {
    for (const [id, s] of Object.entries(recipe.sounds))
      for (const v of s.variants) {
        const pack = v.src.split('/')[0]!;
        expect(existsSync(join(root, 'assets-src/audio/sources', v.src)), `${id}: ${v.src} missing`).toBe(true);
        expect(ALLOWED, `${v.src}: licence`).toContain(credits.packs[pack]?.licence);
        expect(creditsMd.includes(`\`${pack}\``), `${pack}: not listed in assets-src/CREDITS.md`).toBe(true);
      }
  });
});
