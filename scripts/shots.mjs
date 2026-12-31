// Screenshot runner for art review (`npm run shots`). Starts its own Vite dev server on a
// free port (never 5173), launches the local Google Chrome headless (playwright-core, no
// browser download), then runs every module in scripts/shots/*.mjs in alphabetical order.
// Each module exports `default async ({ browser, base, out })`:
//   browser  playwright Browser       base  server URL ending in "/"
//   out      absolute directory shots/<module name>/ (created, emptied first)
// Usage: npm run shots [-- name1 name2 ...]   (optional module-name filter)
import { chromium } from 'playwright-core';
import { gpuArgs } from './chrome-gpu.ts';
import { mkdirSync, readdirSync, rmSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = resolve(import.meta.dirname, '..');
const dir = join(root, 'scripts', 'shots');
const only = process.argv.slice(2);
const files = readdirSync(dir)
  .filter((f) => f.endsWith('.mjs'))
  .sort()
  .filter((f) => only.length === 0 || only.includes(basename(f, '.mjs')));

const { createServer } = await import('vite');
// HMR and file watching off: other agents edit files while shots run.
const server = await createServer({ root, server: { port: 0, strictPort: false, host: '127.0.0.1', hmr: false, watch: null }, logLevel: 'warn' });
await server.listen();
const addr = server.httpServer?.address();
const base = typeof addr === 'object' && addr ? `http://127.0.0.1:${addr.port}/` : (server.resolvedUrls?.local?.[0] ?? '');
if (/:5173\//.test(base)) throw new Error('shots must not use port 5173');
console.log('shots server', base);

let failed = 0;
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: [...gpuArgs(), '--enable-gpu', '--ignore-gpu-blocklist'] });
try {
  for (const f of files) {
    const name = basename(f, '.mjs');
    const out = join(root, 'shots', name);
    rmSync(out, { recursive: true, force: true });
    mkdirSync(out, { recursive: true });
    const t0 = Date.now();
    try {
      const mod = await import(pathToFileURL(join(dir, f)).href);
      await mod.default({ browser, base, out });
      console.log(`✓ ${name} (${((Date.now() - t0) / 1000).toFixed(1)} s) → shots/${name}/`);
    } catch (e) {
      failed++;
      console.error(`✗ ${name}:`, e instanceof Error ? e.stack : e);
    }
  }
} finally {
  await browser.close();
  await server.close();
}
process.exit(failed ? 1 : 0);
