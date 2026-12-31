// Bot difficulty profiles. Easy, Normal and Hard differ in aim (error, tracking speed,
// leading), reaction time and decision quality (how often they re-think, whether they focus
// fire, use cover, aim for chassis, manage weapon toggles and use devices smartly).

import type { Difficulty } from '../../shared/types';

export interface DifficultyProfile {
  /** Seconds from first seeing a target to the first shot. */
  reaction: number;
  /** Std-dev of aim error, degrees (re-rolled every ~0.6 s). */
  errorDeg: number;
  /** Max aim turn speed, degrees per second (smooth tracking). */
  trackDegPerSec: number;
  /** Fraction of the correct lead applied to projectile weapons. */
  leadSkill: number;
  /** Chance per re-roll to compensate reversed controls (after 2.5 s of confusion). */
  adapt: number;
  /** Seconds between tactical re-decisions (target, cover, needs). */
  decisionInterval: number;
  /** Prefer enemies a teammate is already shooting. */
  focusFire: boolean;
  /** Chance to take cover and peek when it makes sense. */
  useCover: number;
  /** Switch out-of-range / wasteful weapons off (keys 1–4). */
  toggleDiscipline: boolean;
  /** Can aim for a module on purpose (the style picks which: chassis, weapons); else the body. */
  aimModules: boolean;
  /** Chance a device decision follows the smart rules (else used at random in fights). */
  deviceSmart: number;
  /** Fraction of time the trigger is randomly released (nerves). */
  triggerSlack: number;
}

// Stage 7 single crosshair: aim errors were 6.5 / 3.2 / 1.4°. With side guns parallel every
// bot also missed by its 1.15 m mount offset, a common miss term that hid most of Hard's aim
// advantage; with convergence it is gone, so the errors are compressed (measured with
// `balance.ts --proxy`) to keep the Easy / Normal / Hard win rates near the Stage 5 QA table.
// Issue #145 (weapons T7): once lasers and precision guns went exact (#139) and automatics got a
// near-exact first shot (#143), the weapons stopped adding their own misses, which helped the
// worse aims most and narrowed the skill gaps (bot-eval K/D Hard v Normal 2.06 -> 1.70, Normal v
// Easy 4.20 -> 3.39). Easy 7.2 -> 8.4° and Normal 4.3 -> 4.7° restore them (2.03 and 4.00).
export const DIFFICULTY_PROFILES: Record<Difficulty, DifficultyProfile> = {
  easy: {
    reaction: 0.8,
    errorDeg: 8.4,
    trackDegPerSec: 150,
    leadSkill: 0.35,
    adapt: 0.3,
    decisionInterval: 1.3,
    focusFire: false,
    useCover: 0.1,
    toggleDiscipline: false,
    aimModules: false,
    deviceSmart: 0.35,
    triggerSlack: 0.3,
  },
  normal: {
    reaction: 0.42,
    errorDeg: 4.7,
    trackDegPerSec: 260,
    leadSkill: 0.75,
    adapt: 0.55,
    decisionInterval: 0.75,
    focusFire: true,
    useCover: 0.45,
    toggleDiscipline: true,
    aimModules: true,
    deviceSmart: 0.75,
    triggerSlack: 0.1,
  },
  hard: {
    reaction: 0.2,
    errorDeg: 3.6,
    trackDegPerSec: 420,
    leadSkill: 0.95,
    adapt: 0.8,
    decisionInterval: 0.4,
    focusFire: true,
    useCover: 0.8,
    toggleDiscipline: true,
    aimModules: true,
    deviceSmart: 1,
    triggerSlack: 0,
  },
};

/** Stage 2 compatible view (reaction / error / adapt). */
export const DIFFICULTY: Record<Difficulty, { reaction: number; errorDeg: number; adapt: number }> = {
  easy: { reaction: DIFFICULTY_PROFILES.easy.reaction, errorDeg: DIFFICULTY_PROFILES.easy.errorDeg, adapt: DIFFICULTY_PROFILES.easy.adapt },
  normal: { reaction: DIFFICULTY_PROFILES.normal.reaction, errorDeg: DIFFICULTY_PROFILES.normal.errorDeg, adapt: DIFFICULTY_PROFILES.normal.adapt },
  hard: { reaction: DIFFICULTY_PROFILES.hard.reaction, errorDeg: DIFFICULTY_PROFILES.hard.errorDeg, adapt: DIFFICULTY_PROFILES.hard.adapt },
};

/**
 * A bot's own copy of its skill profile, varied ±15% in aim error, reaction and tracking so
 * bots of one level are not clones (some Normals are sharper than others). Deterministic for
 * the brain's Rng.
 */
export function personalProfile(base: DifficultyProfile, rng: { next(): number }): DifficultyProfile {
  const v = (k: number): number => 1 + (rng.next() * 2 - 1) * k;
  return {
    ...base,
    errorDeg: base.errorDeg * v(0.15),
    reaction: base.reaction * v(0.15),
    trackDegPerSec: base.trackDegPerSec * v(0.12),
  };
}
