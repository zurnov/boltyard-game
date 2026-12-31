// Static files for the production entry (server/serve.ts): the built client in `dist/`.
//  - MIME types for everything Vite emits (js, css, html, woff/woff2, wasm, images, json,
//    glTF models: .glb / .gltf / .bin from public/models, Stage 11; .mp3 sounds from public/audio)
//  - precompressed `.br` / `.gz` siblings (scripts/precompress.mjs) chosen by Accept-Encoding
//  - hashed assets (`/assets/…-<hash>.ext`) cached for a year, immutable; index.html and
//    anything unhashed revalidated every time (ETag)
//  - GET / HEAD only; no directory listings; no path can leave the root
//  - never a source map (issue #46: they are built for the operator's error reports, kept in
//    dist-server/maps/ and not meant for players; one left in the client folder is refused too)
// Node APIs only; imports nothing from the game.

import { createReadStream, statSync, type Stats } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname, join, normalize, sep } from 'node:path';

export const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.wasm': 'application/wasm',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.bin': 'application/octet-stream',
  '.mp3': 'audio/mpeg',
  '.txt': 'text/plain; charset=utf-8',
};

/**
 * A source map, also precompressed (`x.js.map`, `x.js.map.br`): never served. Trailing dots and
 * spaces count too: Windows opens `x.js.map.` and `x.js.map ` as `x.js.map`.
 */
const SOURCE_MAP = /\.map(\.(br|gz))?[.\s]*$/i;

const HASHED = /^\/assets\/.+-[A-Za-z0-9_-]{8,}\.[a-z0-9]+$/;

interface Variant {
  file: string;
  stat: Stats;
  encoding: 'br' | 'gzip' | null;
}

function fileStat(path: string): Stats | null {
  try {
    const s = statSync(path);
    return s.isFile() ? s : null;
  } catch {
    return null;
  }
}

function accepts(req: IncomingMessage, enc: string): boolean {
  const h = req.headers['accept-encoding'];
  const v = Array.isArray(h) ? h.join(',') : (h ?? '');
  return v.split(',').some((part) => {
    const [name, ...params] = part.trim().split(';');
    if (name!.trim().toLowerCase() !== enc) return false;
    const q = params.map((p) => p.trim()).find((p) => p.startsWith('q='));
    return !q || Number(q.slice(2)) > 0;
  });
}

export interface StaticOptions {
  root: string;
  /** Extra headers on every response (security headers). */
  headers?: Record<string, string>;
}

/** Serve `req` from the root if a file matches; returns false when nothing was found (caller sends 404). */
export function serveStatic(req: IncomingMessage, res: ServerResponse, url: URL, o: StaticOptions): boolean {
  let path: string;
  try {
    path = decodeURIComponent(url.pathname);
  } catch {
    return false;
  }
  // A colon is never in a built file's name; on Windows `x::$DATA` would open the file x itself.
  if (path.includes('\0') || path.includes(':') || SOURCE_MAP.test(path)) return false;
  if (path === '/' || path === '') path = '/index.html';
  const rel = normalize(path).replace(/^([/\\])+/, '');
  const full = join(o.root, rel);
  if (!full.startsWith(o.root.endsWith(sep) ? o.root : o.root + sep)) return false;
  const base = fileStat(full);
  if (!base) return false;
  const type = MIME[extname(full).toLowerCase()] ?? 'application/octet-stream';
  // Precompressed variants, best first.
  let v: Variant = { file: full, stat: base, encoding: null };
  for (const [enc, ext] of [['br', '.br'], ['gzip', '.gz']] as const) {
    if (!accepts(req, enc)) continue;
    const s = fileStat(full + ext);
    if (s && s.mtimeMs >= base.mtimeMs - 1000) {
      v = { file: full + ext, stat: s, encoding: enc };
      break;
    }
  }
  const etag = `"${base.size.toString(36)}-${Math.floor(base.mtimeMs).toString(36)}${v.encoding ? `-${v.encoding}` : ''}"`;
  const headers: Record<string, string> = {
    ...o.headers,
    'content-type': type,
    'cache-control': HASHED.test(path) ? 'public, max-age=31536000, immutable' : 'no-cache',
    etag,
    'last-modified': base.mtime.toUTCString(),
    vary: 'Accept-Encoding',
  };
  if (v.encoding) headers['content-encoding'] = v.encoding;
  const inm = req.headers['if-none-match'];
  if (inm && inm.split(',').some((t) => t.trim() === etag)) {
    res.writeHead(304, headers);
    res.end();
    return true;
  }
  headers['content-length'] = String(v.stat.size);
  res.writeHead(200, headers);
  if (req.method === 'HEAD') {
    res.end();
    return true;
  }
  const stream = createReadStream(v.file);
  stream.on('error', () => res.destroy());
  res.on('close', () => stream.destroy());
  stream.pipe(res);
  return true;
}
