import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import { buildDefines, buildInfo } from './scripts/build-info.ts';

/**
 * __BUILD_ID__ ("ab12cd3 2026-11-12", + = built with changed tracked files; telemetry and the
 * garage's "Update available"), __SIM_HASH__ (the rules' fingerprint, sent in hello) and
 * __WHATS_NEW__ (the latest CHANGELOG.md section): scripts/build-info.ts, issue #45.
 */
const root = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  server: { port: 5173, strictPort: true },
  // Issue #46: source maps for the operator's error reports, without the sourceMappingURL comment;
  // scripts/build-server.mjs moves them to dist-server/maps/ (never served).
  build: { target: 'es2022', chunkSizeWarningLimit: 6000, sourcemap: 'hidden' },
  define: buildDefines(buildInfo(root)),
});
