// Stage 11 asset pipeline guards: every model the game ships (public/models/manifest.json) has
// its file, an allowed licence and a matching entry in the licence record; every model the
// scenery catalog asks for exists; and the build refuses a model without a licence entry.
// (No model ships today — the pipeline and these guards hold for zero models too.)

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SCENERY } from '../src/client/render/world/scenery/catalog';

const root = join(__dirname, '..');
const ALLOWED = ['CC0-1.0', 'BOLTYARD-own'];

interface Entry {
  id: string;
  file: string;
  triangles: number;
  bytes: number;
  name: string;
  author: string;
  source: string;
  licence: string;
  fetched: string;
}

const manifest = JSON.parse(readFileSync(join(root, 'public/models/manifest.json'), 'utf8')) as { models: Entry[] };
const credits = JSON.parse(readFileSync(join(root, 'assets-src/credits.json'), 'utf8')).models as Record<string, Record<string, string>>;
const creditsMd = readFileSync(join(root, 'assets-src/CREDITS.md'), 'utf8');

describe('scenery asset pipeline', () => {
  it('every manifest entry has its file, size, allowed licence and a licence record', () => {
    for (const m of manifest.models) {
      const file = join(root, 'public/models', m.file);
      expect(existsSync(file), `${m.id}: ${m.file} missing`).toBe(true);
      expect(statSync(file).size, `${m.id}: bytes`).toBe(m.bytes);
      expect(ALLOWED, `${m.id}: licence ${m.licence}`).toContain(m.licence);
      expect(m.triangles).toBeGreaterThan(0);
      for (const k of ['name', 'author', 'source', 'fetched']) expect((m as unknown as Record<string, string>)[k], `${m.id}: ${k}`).toBeTruthy();
      const c = credits[m.id];
      expect(c, `${m.id}: no entry in assets-src/credits.json`).toBeTruthy();
      expect(c!.licence).toBe(m.licence);
      expect(creditsMd.includes(`\`${m.id}\``), `${m.id}: not listed in assets-src/CREDITS.md`).toBe(true);
      expect(existsSync(join(root, 'assets-src/models', `${m.id}.glb`)) || existsSync(join(root, 'assets-src/models', `${m.id}.gltf`)), `${m.id}: source missing`).toBe(true);
    }
    // and nothing is credited that does not ship
    const ids = new Set(manifest.models.map((m) => m.id));
    for (const id of Object.keys(credits)) expect(ids.has(id), `${id}: credited but not in the manifest`).toBe(true);
  });

  it('every model the catalog asks for is in the manifest', () => {
    const ids = new Set(manifest.models.map((m) => m.id));
    for (const [kind, e] of Object.entries(SCENERY)) if (e.model) expect(ids.has(e.model), `${kind} -> ${e.model}`).toBe(true);
  });

  it('the build fails, writing nothing, when a model lacks its licence entry', () => {
    const dir = mkdtempSync(join(tmpdir(), 'boltyard-credits-'));
    try {
      // a source folder with one model (the licence checks run on the file names, before any model is read)
      const src = join(dir, 'models');
      mkdirSync(src);
      writeFileSync(join(src, 'probe.glb'), 'not read');
      const file = join(dir, 'credits.json');
      writeFileSync(file, JSON.stringify({ models: { ...credits } }));
      const env = { ...process.env, ASSETS_CREDITS: file, ASSETS_SRC: src };
      const before = readFileSync(join(root, 'public/models/manifest.json'), 'utf8');
      const r = spawnSync(process.execPath, ['scripts/build-assets.mjs'], { cwd: root, env, encoding: 'utf8' });
      expect(r.status).toBe(1);
      expect(r.stderr).toMatch(/no licence entry/);
      expect(readFileSync(join(root, 'public/models/manifest.json'), 'utf8')).toBe(before);
      // and a non-permissive licence is refused too
      const bad = { models: { ...credits, probe: { name: 'Probe', author: 'Someone', source: 'https://example.invalid/probe', licence: 'CC-BY-NC-4.0', fetched: '2026-11-13' } } };
      writeFileSync(file, JSON.stringify(bad));
      const r2 = spawnSync(process.execPath, ['scripts/build-assets.mjs'], { cwd: root, env, encoding: 'utf8' });
      expect(r2.status).toBe(1);
      expect(r2.stderr).toMatch(/not allowed/);
      expect(readFileSync(join(root, 'public/models/manifest.json'), 'utf8')).toBe(before);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
