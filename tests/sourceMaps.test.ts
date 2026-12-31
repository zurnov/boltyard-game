// Source maps for error reports (scripts/sourceMaps.ts, issue #46): the production build's maps
// leave dist/ (never served) for dist-server/maps/<build>/, and `npm run telemetry` turns a
// minified stack back into the original file:line through them.

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { transform } from 'esbuild';
import { afterEach, describe, expect, it } from 'vitest';
import { findSourceMap, keepSourceMaps, symbolicateStack } from '../scripts/sourceMaps.ts';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const tempDir = (): string => {
  const d = mkdtempSync(join(tmpdir(), 'boltyard-maps-'));
  dirs.push(d);
  return d;
};

// `throw` sits at line 3, column 5 of the original file.
const SOURCE = ['export function hello(name: string): void {', '  if (name.length > 3) {', '    throw new Error(`boom ${name}`);', '  }', '}', ''].join('\n');

/** The source minified as Vite would, with its map; where `throw` ended up (1-based). */
async function minified(): Promise<{ code: string; map: Record<string, unknown>; line: number; col: number }> {
  const r = await transform(SOURCE, { loader: 'ts', minify: true, sourcemap: 'external', sourcefile: '../../src/client/boom.ts', format: 'esm' });
  const lines = r.code.split('\n');
  const line = lines.findIndex((l) => l.includes('throw'));
  return { code: r.code, map: JSON.parse(r.map) as Record<string, unknown>, line: line + 1, col: lines[line]!.indexOf('throw') + 1 };
}

describe('symbolicateStack (#46)', () => {
  it('a Chrome stack from the production build reads the original file:line', async () => {
    const m = await minified();
    const stack = `Error: boom Wrench\n    at hello (https://game.example/assets/index-AbCdEf12.js:${m.line}:${m.col})\n    at https://game.example/assets/vendor-ZzZz9999.js:1:50`;
    const out = symbolicateStack(stack, (file) => (file === 'index-AbCdEf12.js' ? m.map : null));
    expect(out.split('\n')).toEqual(['Error: boom Wrench', '    at hello (src/client/boom.ts:3:5)', '    at https://game.example/assets/vendor-ZzZz9999.js:1:50']);
  });

  it('a Firefox / Safari stack too', async () => {
    const m = await minified();
    const out = symbolicateStack(`hello@https://game.example/assets/index-AbCdEf12.js:${m.line}:${m.col}`, () => m.map);
    expect(out).toBe('hello@src/client/boom.ts:3:5');
  });

  it('a stack with no known place is left as it is', () => {
    expect(symbolicateStack('Error: x\n    at <anonymous>', () => null)).toBe('Error: x\n    at <anonymous>');
  });
});

describe('keepSourceMaps / findSourceMap (#46)', () => {
  function build(dist: string, build: string, name: string): void {
    mkdirSync(join(dist, 'assets'), { recursive: true });
    writeFileSync(join(dist, 'index.html'), '<!doctype html>');
    writeFileSync(join(dist, 'assets', `${name}.js`), `const B="${build}";console.log(B)`);
    writeFileSync(join(dist, 'assets', `${name}.js.map`), JSON.stringify({ version: 3, sources: ['x'], mappings: '', build }));
  }

  it('moves every map out of the client folder into maps/<build>/, with the build id', () => {
    const root = tempDir();
    const dist = join(root, 'dist');
    const maps = join(root, 'dist-server', 'maps');
    build(dist, 'ab12cd3 2026-11-15', 'index-AbCdEf12');
    const r = keepSourceMaps({ dist, maps, buildId: 'ab12cd3 2026-11-15' });
    expect(r.moved).toBe(1);
    expect(existsSync(join(dist, 'assets', 'index-AbCdEf12.js.map'))).toBe(false);
    expect(existsSync(join(dist, 'assets', 'index-AbCdEf12.js'))).toBe(true);
    expect(readFileSync(join(r.folder!, 'build.txt'), 'utf8').trim()).toBe('ab12cd3 2026-11-15');
    expect(findSourceMap([maps], 'ab12cd3 2026-11-15', 'index-AbCdEf12.js')).toMatchObject({ build: 'ab12cd3 2026-11-15' });
  });

  it('a build id that is not in the bundle is not trusted', () => {
    const root = tempDir();
    const dist = join(root, 'dist');
    build(dist, 'ab12cd3 2026-11-15', 'index-AbCdEf12');
    const r = keepSourceMaps({ dist, maps: join(root, 'maps'), buildId: 'ffffff0 2026-01-01' });
    expect(readFileSync(join(r.folder!, 'build.txt'), 'utf8').trim()).toBe('unknown');
  });

  it('finds a map by its file name in any kept build when the build id is not known; null when none has it', () => {
    const root = tempDir();
    const maps = join(root, 'maps');
    for (const [b, n] of [['aaaaaaa 2026-11-01', 'index-11111111'], ['bbbbbbb 2026-11-02', 'index-22222222']] as const) {
      const dist = join(root, `dist-${n}`);
      build(dist, b, n);
      keepSourceMaps({ dist, maps, buildId: b });
    }
    expect(findSourceMap([maps], 'not a build', 'index-11111111.js')).toMatchObject({ build: 'aaaaaaa 2026-11-01' });
    expect(findSourceMap([join(root, 'nowhere'), maps], 'bbbbbbb 2026-11-02', 'index-22222222.js')).toMatchObject({ build: 'bbbbbbb 2026-11-02' });
    expect(findSourceMap([maps], 'aaaaaaa 2026-11-01', 'index-33333333.js')).toBeNull();
    expect(findSourceMap([maps], 'x', '../../secret.js')).toBeNull();
  });

  it('keeps the maps of the newest builds only', () => {
    const root = tempDir();
    const maps = join(root, 'maps');
    for (let i = 0; i < 4; i++) {
      const dist = join(root, `dist${i}`);
      const id = `${String(i).repeat(7)} 2026-11-1${i}`;
      build(dist, id, `index-${String(i).repeat(8)}`);
      const r = keepSourceMaps({ dist, maps, buildId: id, keep: 2 });
      // each build a minute apart, long ago (the newest is the one just kept, until it is dated too)
      const t = new Date(Date.UTC(2020, 0, 1, 12, i));
      utimesSync(join(r.folder!, 'build.txt'), t, t);
    }
    keepSourceMaps({ dist: join(root, 'empty'), maps, keep: 2 });
    expect(findSourceMap([maps], '', 'index-00000000.js')).toBeNull();
    expect(findSourceMap([maps], '', 'index-11111111.js')).toBeNull();
    expect(findSourceMap([maps], '', 'index-22222222.js')).not.toBeNull();
    expect(findSourceMap([maps], '', 'index-33333333.js')).not.toBeNull();
  });
});
