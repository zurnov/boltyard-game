// Issue #56: the numbers and clamps of lag compensation, shared by the sim (src/sim/lagComp.ts),
// the server (which clamps what clients claim) and the client (which draws the other robots
// VIEW_INTERP_TICKS behind its estimate of the server clock). Pure: no DOM, no Node APIs.
//
// Why these numbers:
// - LAGCOMP_MAX_REWIND_TICKS = 18 (300 ms) in all, counted from the tick the shot is simulated:
//   our 100 ms of interpolation plus 200 ms for the network. An honest rewind is about
//   VIEW_INTERP_TICKS (100 ms) + the round trip + the server's input queue (17–50 ms), so this
//   covers round trips up to about 150–180 ms in full — the strangers at 60–120 ms the issue names,
//   with room. Shipped games leave about the same 200 ms for the network on top of a smaller
//   interpolation: CS:GO / CS2 servers run with sv_maxunlag at 200 ms (cut down from more to fight
//   "backtrack" cheats; the Source SDK's own default is 1 s) over 16–31 ms of lerp, and Overwatch
//   stopped fully favouring the shooter past a 250 ms rewind over ~60 ms of interpolation. The
//   issue's 250 ms was measured too short for its
//   own test: at 83 ms each way every shot was clamped (an honest 17–18 ticks back, cut to 15) and
//   the server agreed with 94% of the shots the pilot saw land. Beyond the cap the shooter has to
//   lead (11.5 m/s × each 17 ms over = 0.2 m), so a high-ping player never shoots round a corner
//   for long.
// - LAGCOMP_SLACK_TICKS = 3 (50 ms): what an honest claim may stray past round trip + interpolation
//   on arrival — the client's clock estimate settles above the fastest snapshot, a frame waits
//   for the next render frame before it is sent, and the round trip estimate sits near the
//   fastest. Source accepts claims within 200 ms of its own estimate, the window the "backtrack"
//   cheat lived in; 2–4 ticks is what an honest client needs.
//
// What the clamp can and cannot stop: the round trip is timed on the server's clock from the
// snapshot tick a client echoes. A client cannot make it look shorter than it is, but it can make
// it look longer by echoing old ticks — as it could by delaying any probe, or by really holding
// its packets back. That only buys what a genuinely laggy player gets, a steady rewind no deeper
// than the cap. What it cannot do any more is pick, shot by shot, the moment that showed its
// target best: claims never go back past the last one (clampViewTick's `prev`), and the estimate
// rises only slowly. The price: after one late message whose claim was pulled forward, the next
// few honest claims are held at it until their drawn tick catches up (at most the lateness).

import { DT } from './constants';

/** The client draws other robots this many ticks behind its estimate of the server clock (100 ms). */
export const VIEW_INTERP_TICKS = 6;
/** Longest rewind of a hitscan shot, in ticks (300 ms). */
export const LAGCOMP_MAX_REWIND_TICKS = Math.round(0.3 / DT);
/** How far past round trip + interpolation a claimed view tick may be on arrival (50 ms). */
export const LAGCOMP_SLACK_TICKS = 3;
/** Ticks of robot poses the sim keeps: the cap plus the tick on each side of a blend. */
export const LAGCOMP_HISTORY_TICKS = LAGCOMP_MAX_REWIND_TICKS + 3;

/**
 * The view tick the server lets a frame keep, decided when the frame arrives (`arrivalTick`, the
 * room's fractional sim tick then): not in the future, and no further back than the measured
 * round trip (`rttTicks`, null before the first measurement) plus interpolation plus slack,
 * and never past the cap; and not before `prev`, the client's last kept claim, since an honest
 * client's drawn moment only moves forward (the "backtrack" cheat picks, shot by shot, whichever
 * older moment showed its target best). undefined when the frame claims none (or nonsense).
 */
export function clampViewTick(claim: number | undefined, arrivalTick: number, rttTicks: number | null, prev?: number): number | undefined {
  if (claim === undefined || !Number.isFinite(claim)) return undefined;
  const back = Math.min(LAGCOMP_MAX_REWIND_TICKS, VIEW_INTERP_TICKS + (rttTicks ?? 0) + LAGCOMP_SLACK_TICKS);
  const floor = Math.max(arrivalTick - back, prev ?? -Infinity);
  return Math.min(arrivalTick, Math.max(floor, claim));
}

/**
 * The server's estimate of one client's round trip, in ticks, from echo samples (how long after
 * the server simulated a tick a message arrives saying its snapshot was the newest the client
 * had). It falls quickly and rises slowly, so it sits near the fastest recent round trips: a
 * late message or a held-back echo cannot buy a single shot a longer rewind; only a slower line
 * that lasts (about half a second of messages) raises it.
 */
export class RttEstimator {
  private value: number | null = null;

  get ticks(): number | null {
    return this.value;
  }

  add(sampleTicks: number): void {
    if (!Number.isFinite(sampleTicks) || sampleTicks < 0) return;
    if (this.value === null) this.value = sampleTicks;
    else this.value += (sampleTicks - this.value) * (sampleTicks < this.value ? 0.25 : 1 / 32);
  }
}
