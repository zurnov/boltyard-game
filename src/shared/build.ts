// Issue #45: what this bundle was built from, stamped in at build time by vite.config.ts (the
// page) and scripts/build-server.mjs (the server), both from scripts/build-info.ts. Unbuilt code
// (tests, `npm run server`, scripts run with tsx) has neither: null.

declare const __BUILD_ID__: string | undefined;
declare const __SIM_HASH__: string | undefined;

/** "ab12cd3 2026-11-12" (+ = built with changed tracked files), or null when run unbuilt. */
export const BUILD_ID: string | null = typeof __BUILD_ID__ === 'string' ? __BUILD_ID__ : null;

/**
 * Content hash of src/sim/** and src/shared/** (the rules both sides run), or null when run
 * unbuilt. Sent in `hello`; a server built from other rules refuses the page ("The game was updated").
 */
export const SIM_HASH: string | null = typeof __SIM_HASH__ === 'string' ? __SIM_HASH__ : null;
