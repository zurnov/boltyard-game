// Issue #84: jump pads in fights. Bots already ride pads on routes (A* links); this decides
// whether a bot that is fighting should break off to a nearby pad: onto high ground that keeps
// its target in reach and in sight, out of the fight when it is hurt, or across a gap toward a
// target it cannot reach with its guns. Pure: positions in, a pad index (or none) out; the
// brain supplies the line-of-sight test.

import type { Vec3 } from '../../shared/types';

/** A jump pad near the bot: where to drive onto it and where it lands. */
export interface PadOption {
  /** MapDef.jumpPads index. */
  index: number;
  entry: Vec3;
  exit: Vec3;
}

export interface PadFight {
  me: Vec3;
  target: Vec3;
  pads: readonly PadOption[];
  /** The bot's fighting distance and its guns' reach, metres. */
  pref: number;
  maxRange: number;
  /** Hurt enough that its style backs off (StyleProfile.retreatFrac). */
  hurt: boolean;
  /** Would the bot see the target from this landing point? */
  sees: (exit: Vec3) => boolean;
}

/** Farthest pad entry (ground metres, same floor) a fighting bot breaks off to. */
export const PAD_REACH = 10;
/** Least height gain that counts as high ground, metres. */
export const HIGH_GROUND = 2.5;

const flat = (a: Vec3, b: Vec3): number => Math.hypot(a[0] - b[0], a[2] - b[2]);

/**
 * The pad (MapDef.jumpPads index) to take now, or null. Each candidate's gain is weighed
 * against the drive to it:
 *  - hurt: a landing at least 10 m farther from the target (an escape);
 *  - high ground: a landing at least HIGH_GROUND above the bot, within its fighting band of the
 *    target (half to 1.4× its fighting distance, inside its reach) and with the target in sight;
 *  - closing in: when the target is well beyond its fighting distance, a landing at least 8 m
 *    nearer with the target in sight.
 */
export function combatPad(f: PadFight): number | null {
  const d0 = flat(f.me, f.target);
  let best: number | null = null;
  let bestScore = 3;
  for (const p of f.pads) {
    const run = flat(f.me, p.entry);
    if (run > PAD_REACH || Math.abs(p.entry[1] - f.me[1]) > 1.5) continue;
    const d1 = flat(p.exit, f.target);
    const rise = p.exit[1] - f.me[1];
    let gain = 0;
    if (f.hurt) {
      if (d1 > d0 + 10) gain = d1 - d0;
    } else if (rise >= HIGH_GROUND && d1 >= f.pref * 0.5 && d1 <= Math.min(f.maxRange * 0.9, f.pref * 1.4)) {
      gain = 6 + rise;
    } else if (d0 > f.pref * 1.5 && d1 < d0 - 8) {
      gain = d0 - d1;
    }
    if (gain <= 0) continue;
    const score = gain - run * 0.5;
    if (score > bestScore && (f.hurt || f.sees(p.exit))) {
      bestScore = score;
      best = p.index;
    }
  }
  return best;
}
