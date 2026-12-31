// Issue #45: does this page still match what its server serves? The production server answers
// /config.json with the build id it was built with; the garage asks every few minutes (and on
// coming back to the garage) and, when it differs from the page's own BUILD_ID, shows a small
// "Update available" chip with a reload. A server that refused this page's hello as built from
// other rules (`error` GAME_UPDATED_CODE) turns the chip into "reload needed". Never during a
// battle. The decisions are pure (tests/updateChip.test.ts); UpdateWatcher.ts does the asking
// and ui/garage/UpdateChipView.ts the drawing.

export type UpdateChip = 'available' | 'required' | null;

export interface UpdateState {
  /** This page's build id (null when unbuilt). */
  pageBuild: string | null;
  /** The server's, from its last /config.json answer (null: no answer, or no build in it). */
  serverBuild: string | null;
  /** The server refused this page's hello as built from other rules. */
  refused: boolean;
  /** The garage is on screen (not loading, in or after a battle). */
  inGarage: boolean;
}

/** How often the garage asks the server for its build. */
export const UPDATE_POLL_MS = 5 * 60_000;
/** Back in the garage, ask again when the last answer is at least this old. */
export const GARAGE_RECHECK_MS = 60_000;
const MAX_BUILD_LENGTH = 64;

export function updateChip(s: UpdateState): UpdateChip {
  if (!s.inGarage) return null;
  if (s.refused) return 'required';
  return s.pageBuild && s.serverBuild && s.pageBuild !== s.serverBuild ? 'available' : null;
}

/** The build id in a /config.json answer, or null. */
export function serverBuildOf(json: unknown): string | null {
  if (!json || typeof json !== 'object') return null;
  const b = (json as Record<string, unknown>).build;
  return typeof b === 'string' && b.length > 0 && b.length <= MAX_BUILD_LENGTH ? b : null;
}

/**
 * Whether to ask now: on the timer every UPDATE_POLL_MS while the garage is shown (no requests
 * during a battle); back in the garage after GARAGE_RECHECK_MS.
 */
export function shouldPoll(o: { sinceLastMs: number; visible: boolean; inGarage: boolean; reason: 'timer' | 'garage' }): boolean {
  if (!o.visible || !o.inGarage) return false;
  return o.sinceLastMs >= (o.reason === 'timer' ? UPDATE_POLL_MS : GARAGE_RECHECK_MS);
}
