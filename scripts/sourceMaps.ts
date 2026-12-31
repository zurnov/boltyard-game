// Source maps for error reports (issue #46). The production build writes hidden source maps
// (vite.config.ts `sourcemap: 'hidden'`: no sourceMappingURL comment in the scripts). They are
// for the operator only: scripts/build-server.mjs moves them out of dist/ (which is served) into
// dist-server/maps/<build id>/ (which is not; server/static.ts refuses .map files anyway), and
// `npm run telemetry` turns the minified stacks in the error reports back into file:line.
// Node APIs only (node:module's SourceMap reads the maps; nothing to install).

import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { SourceMap, type SourceMapPayload } from 'node:module';
import { dirname, join, relative } from 'node:path';

/** The maps of this many builds are kept (the newest): about 13 MB each, and they travel in every deploy package. */
export const KEEP_BUILDS = 3;

const BUILD_FILE = 'build.txt';

/** A build id as a folder name: "ab12cd3+ 2026-11-15" → "ab12cd3+_2026-11-15". */
const folderName = (build: string): string => build.replace(/[^A-Za-z0-9.+-]/g, '_').slice(0, 80);

function walk(dir: string, out: string[] = []): string[] {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return out;
  }
  for (const n of names) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

export interface KeepOptions {
  /** The client build (dist/). */
  dist: string;
  /** Where the maps are kept (dist-server/maps/). */
  maps: string;
  /** The build's BUILD_ID; used only if the bundle really contains it. */
  buildId?: string;
  keep?: number;
}

/**
 * Move every .map under `dist` to `maps/<build id>/` (same relative paths) with a build.txt
 * naming the build, then remove all but the newest `keep` builds' folders. A build id that does
 * not appear in the bundle's scripts is recorded as "unknown" (the maps are still found by
 * their file names, which carry a content hash).
 */
export function keepSourceMaps(o: KeepOptions): { moved: number; folder: string | null } {
  const files = walk(o.dist);
  const mapFiles = files.filter((f) => f.endsWith('.map'));
  let folder: string | null = null;
  if (mapFiles.length) {
    const id = o.buildId && files.some((f) => /\.m?js$/.test(f) && readFileSync(f, 'utf8').includes(o.buildId!)) ? o.buildId : 'unknown';
    folder = join(o.maps, id === 'unknown' ? `unknown-${Date.now()}` : folderName(id));
    for (const f of mapFiles) {
      const to = join(folder, relative(o.dist, f));
      mkdirSync(dirname(to), { recursive: true });
      rmSync(to, { force: true });
      renameSync(f, to);
    }
    writeFileSync(join(folder, BUILD_FILE), `${id}\n`);
  }
  prune(o.maps, o.keep ?? KEEP_BUILDS);
  return { moved: mapFiles.length, folder };
}

/** The kept build folders, newest first (by when their build.txt was written). */
function buildFolders(root: string): { dir: string; build: string }[] {
  let names: string[];
  try {
    names = readdirSync(root);
  } catch {
    return [];
  }
  return names
    .map((n) => join(root, n))
    .filter((d) => existsSync(join(d, BUILD_FILE)))
    .map((d) => ({ dir: d, build: readFileSync(join(d, BUILD_FILE), 'utf8').trim(), at: statSync(join(d, BUILD_FILE)).mtimeMs }))
    .sort((a, b) => b.at - a.at);
}

function prune(root: string, keep: number): void {
  for (const f of buildFolders(root).slice(keep)) rmSync(f.dir, { recursive: true, force: true });
}

/**
 * The source map of one built script (`index-AbCdEf12.js`), from the kept builds under any of
 * `roots`: that build's folder first, then any other (the content hash in the name makes the
 * file name enough). Null when none has it.
 */
export function findSourceMap(roots: string[], build: string, file: string): SourceMapPayload | null {
  if (!/^[\w.-]+\.m?js$/.test(file)) return null;
  const folders = roots.flatMap(buildFolders).sort((a, b) => (a.build === build ? -1 : 0) - (b.build === build ? -1 : 0));
  for (const f of folders) {
    for (const p of [join(f.dir, 'assets', `${file}.map`), join(f.dir, `${file}.map`)]) {
      if (!existsSync(p)) continue;
      try {
        return JSON.parse(readFileSync(p, 'utf8')) as SourceMapPayload;
      } catch {
        /* a damaged map: try the next */
      }
    }
  }
  return null;
}

/** A place in a built script, as Chrome ("at f (https://h/assets/x.js:1:2)") and Firefox / Safari ("f@https://h/assets/x.js:1:2") write it. */
const PLACE = /(?:(?:https?:)?\/\/[^\s()@]*?)?\/assets\/([\w.-]+\.m?js):(\d+):(\d+)/g;

/** "../../src/client/Game.ts" → "src/client/Game.ts". */
const cleanSource = (s: string): string => s.replace(/\\/g, '/').replace(/^(\.{1,2}\/)+/, '');

/** A stack with each place in a built script replaced by the original file:line:column, where a map is found. */
export function symbolicateStack(stack: string, mapFor: (file: string) => SourceMapPayload | Record<string, unknown> | null): string {
  const maps = new Map<string, SourceMap | null>();
  return stack.replace(PLACE, (whole, file: string, line: string, col: string) => {
    if (!maps.has(file)) {
      const payload = mapFor(file);
      let sm: SourceMap | null = null;
      try {
        sm = payload ? new SourceMap(payload as unknown as SourceMapPayload) : null;
      } catch {
        sm = null;
      }
      maps.set(file, sm);
    }
    const e = maps.get(file)?.findEntry(Number(line) - 1, Number(col) - 1) as { originalSource?: string; originalLine?: number; originalColumn?: number } | undefined;
    if (!e || typeof e.originalSource !== 'string' || typeof e.originalLine !== 'number') return whole;
    return `${cleanSource(e.originalSource)}:${e.originalLine + 1}:${(e.originalColumn ?? 0) + 1}`;
  });
}
