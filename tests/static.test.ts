// Static files of the production server (server/static.ts), over real HTTP. Issue #46: source
// maps are built (sourcemap: 'hidden') but never served, even if one is left in the client folder.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { serveStatic } from '../server/static';

let root = '';
let server: Server;
let base = '';

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'boltyard-static-'));
  mkdirSync(join(root, 'assets'));
  writeFileSync(join(root, 'index.html'), '<!doctype html><title>x</title>');
  writeFileSync(join(root, 'assets', 'index-AbCdEf12.js'), 'console.log(1)\n');
  writeFileSync(join(root, 'assets', 'index-AbCdEf12.js.map'), '{"version":3,"sources":["src/secret.ts"],"mappings":""}');
  writeFileSync(join(root, 'assets', 'index-AbCdEf12.js.map.gz'), 'gz');
  writeFileSync(join(root, 'assets', 'index-AbCdEf12.js.map.br'), 'br');
  server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    if (serveStatic(req, res, url, { root })) return;
    res.writeHead(404);
    res.end('Not found\n');
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise((r) => server.close(r));
  rmSync(root, { recursive: true, force: true });
});

describe('static files (server/static.ts)', () => {
  it('serves the page and its scripts', async () => {
    expect((await fetch(`${base}/`)).status).toBe(200);
    const js = await fetch(`${base}/assets/index-AbCdEf12.js`);
    expect(js.status).toBe(200);
    expect(await js.text()).toContain('console.log');
  });

  it('never serves a source map, in any spelling or precompressed form (#46)', async () => {
    for (const path of [
      '/assets/index-AbCdEf12.js.map',
      '/assets/index-AbCdEf12.js.MAP',
      '/assets/index-AbCdEf12.js%2Emap',
      '/assets/index-AbCdEf12.js.map.gz',
      '/assets/index-AbCdEf12.js.map.br',
      // spellings Windows resolves to the same file
      '/assets/index-AbCdEf12.js.map.',
      '/assets/index-AbCdEf12.js.map%20',
      '/assets/index-AbCdEf12.js.map%20.',
      '/assets/index-AbCdEf12.js.map::$DATA',
      '/assets/index-AbCdEf12.js.map:$DATA',
    ]) {
      const r = await fetch(`${base}${path}`, { headers: { 'accept-encoding': 'br, gzip' } });
      expect(r.status, path).toBe(404);
      expect(await r.text(), path).not.toContain('secret');
    }
    // HEAD too
    expect((await fetch(`${base}/assets/index-AbCdEf12.js.map`, { method: 'HEAD' })).status).toBe(404);
  });
});
