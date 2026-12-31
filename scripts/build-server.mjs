// Bundle the production server (server/serve.ts + the sim it runs + ws + Rapier) into ONE
// file, dist-server/serve.mjs, so the container needs no node_modules at run time.
// `npm run build:server` (part of `npm run build:deploy`).
// Issue #45: the build id and the sim fingerprint are stamped in as for the page (vite.config.ts),
// so the server can refuse a page built from other rules and tell /config.json readers its build.
// Issue #46: first, the client build's source maps leave dist/ (served) for
// dist-server/maps/<BUILD_ID>/ (not served), where `npm run telemetry` reads them.
import { build } from 'esbuild';
import { buildDefines, buildInfo } from './build-info.ts';
import { keepSourceMaps } from './sourceMaps.ts';

const info = buildInfo(process.cwd());

const maps = keepSourceMaps({ dist: 'dist', maps: 'dist-server/maps', buildId: info.buildId ?? undefined });
if (maps.moved) console.log(`${maps.moved} source maps moved to ${maps.folder}`);

await build({
  entryPoints: ['server/serve.ts'],
  outfile: 'dist-server/serve.mjs',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  // ws's optional native speed-ups: absent is fine (it falls back to JS).
  external: ['bufferutil', 'utf-8-validate'],
  // ws is CommonJS: give the ESM bundle a require().
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  define: buildDefines(info),
  legalComments: 'none',
  logLevel: 'warning',
});
console.log(`dist-server/serve.mjs written (build ${info.buildId}, sim ${info.simHash})`);

// Issue #53: a room worker thread (one running match each), loaded by serve.mjs from next to it.
await build({
  entryPoints: ['server/roomWorker.ts'],
  outfile: 'dist-server/roomWorker.mjs',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  external: ['bufferutil', 'utf-8-validate'],
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  define: buildDefines(info),
  legalComments: 'none',
  logLevel: 'warning',
});
console.log('dist-server/roomWorker.mjs written');

// Issue #52: the watchdog a scheduled task runs every minute (deploy/windows/install-watchdog.ps1),
// shipped with the server it watches.
await build({
  entryPoints: ['server/watchdog.ts'],
  outfile: 'dist-server/watchdog.mjs',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  legalComments: 'none',
  logLevel: 'warning',
});
console.log('dist-server/watchdog.mjs written');
