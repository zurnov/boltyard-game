// The first-time flow (issue #22), as a pure model: given a profile's one-time flags and how the
// page was opened, which step comes next and which steps are skipped. Game carries the steps out
// (tutorial/FirstRun.ts draws them).
//
//   name      one-field "Pilot name" step (fresh profiles without a pilot account)
//   bootcamp  the offer: "Learn the basics" in the Test Yard, or Skip
//   tour      Boot camp part 2: the garage walkthrough (Workbench → Build → Upgrade → PLAY)
//   firstMatch  "your first battle": PLAY highlighted once
//   lobby     an invite link's room / quick match: go there now (Boot camp waits for later)
//   none      nothing to do
//
// Only profiles created by a build with this flow (flag `newPilot`, set by defaultProfile) take
// it; older saves already know the game. Flags live in ProfileData.flags (no migration needed).

import type { ProfileData } from '../profile/model';

export type OnboardingStep ='name' | 'bootcamp' | 'tour' | 'firstMatch' | 'lobby' | 'none';

/** profile.flags keys the flow reads and writes. */
export const FLAG = {
  /** The profile was created with the first-time flow. */
  newPilot: 'newPilot',
  pilotNamed: 'pilotNamed',
  bootcampDone: 'bootcampDone',
  bootcampSkipped: 'bootcampSkipped',
  /** The Boot camp reward was paid (once per profile, replays pay nothing). */
  bootcampRewarded: 'bootcampRewarded',
  tourDone: 'tourDone',
  /** "Your first battle" was shown, or a real battle was started. */
  firstMatch: 'firstMatch',
  controlsSeen: 'controlsSeen',
} as const;

export interface OnboardingInput {
  flags: Readonly<Record<string, boolean>>;
  /** A pilot account is remembered on this device: its name wins, no name step. */
  hasAccount: boolean;
  /** The page was opened from an invite link / deep link to a room or quick match (first look only). */
  invite: boolean;
  /** Automated page (checks), ?quick=1, ?screen=, ?profile=rich…: no first-time flow at all. */
  suppressed: boolean;
}

export interface OnboardingPlan {
  next: OnboardingStep;
  /** Steps passed over on the way (already done, skipped, or deferred by an invite link). */
  skipped: OnboardingStep[];
}

export function nextOnboardingStep(i: OnboardingInput): OnboardingPlan {
  const f = i.flags;
  const skipped: OnboardingStep[] = [];
  if (i.suppressed || !f[FLAG.newPilot]) return { next: i.invite ? 'lobby' : 'none', skipped: ['name', 'bootcamp', 'tour', 'firstMatch'] };
  if (!f[FLAG.pilotNamed] && !i.hasAccount) return { next: 'name', skipped };
  skipped.push('name');
  // An invite is never trapped in the tutorial: straight on; Boot camp is offered back in the garage.
  if (i.invite) return { next: 'lobby', skipped: [...skipped, 'bootcamp', 'tour', 'firstMatch'] };
  const bootcampDecided = !!f[FLAG.bootcampDone] || !!f[FLAG.bootcampSkipped];
  if (!bootcampDecided) return { next: 'bootcamp', skipped };
  skipped.push('bootcamp');
  if (f[FLAG.bootcampDone] && !f[FLAG.tourDone]) return { next: 'tour', skipped };
  skipped.push('tour');
  if (!f[FLAG.firstMatch]) return { next: 'firstMatch', skipped };
  skipped.push('firstMatch');
  return { next: 'none', skipped };
}

// ------------------------------------------------------------------ Boot camp reward

export const BOOTCAMP_CREDITS = 250;
/** A housing and an inset: the garage walkthrough builds a module from them. */
export const BOOTCAMP_PARTS = ['grip', 'rivet'] as const;

/**
 * The Test Yard part of Boot camp was finished: mark it (the keys were taught, so no controls
 * card later) and pay the reward the first time only. Returns what was paid, or null.
 */
export function completeBootcamp(p: ProfileData): { credits: number; parts: string[] } | null {
  p.flags[FLAG.bootcampDone] = true;
  p.flags[FLAG.bootcampSkipped] = false;
  p.flags[FLAG.controlsSeen] = true;
  if (p.flags[FLAG.bootcampRewarded]) return null;
  p.flags[FLAG.bootcampRewarded] = true;
  p.credits += BOOTCAMP_CREDITS;
  for (const id of BOOTCAMP_PARTS) p.inventory[id] = (p.inventory[id] ?? 0) + 1;
  return { credits: BOOTCAMP_CREDITS, parts: [...BOOTCAMP_PARTS] };
}

// ------------------------------------------------------------------ the first real battle

/**
 * Practice vs bots' choice for a pilot's first real battle: Team Deathmatch against Easy bots
 * (map and team stay as chosen). Null once the pilot has fought a battle.
 */
export function firstBattlePractice(stats: { battles: number }): { mode: 'tdm'; difficulty: 'easy' } | null {
  return stats.battles === 0 ? { mode: 'tdm', difficulty: 'easy' } : null;
}

// ------------------------------------------------------------------ the controls card

/**
 * Whether the controls card (keys) shows here. Never for the first time during an online match
 * (the countdown is too short to read it and the battle does not wait): the lobby shows it. The
 * Test Yard, and Boot camp in it, teach the keys themselves.
 */
export function controlsCardAt(where: 'battle' | 'lobby', s: { controlsSeen: boolean; online: boolean; testYard: boolean }): boolean {
  if (s.controlsSeen) return false;
  if (where === 'lobby') return true;
  return !s.online && !s.testYard;
}

// ------------------------------------------------------------------ mode cards

export interface ModeCard {
  title: string;
  lines: string[];
}

/** First-time explanation per battle mode (the README's "How to play" says the same). */
const MODE_CARDS: Record<string, ModeCard> = {
  tdm: { title: 'Team Deathmatch', lines: ['Destroy the whole enemy team.', 'One life per round: no respawn. Stay near your team and use cover.'] },
  batteries: {
    title: 'Battery Run',
    lines: ['Steal the enemy battery from their base: drive into it to grab it.', 'Bring it to your own stand, twice to win. Carrying slows you down, so bring an escort.', 'Wiping out the enemy team also wins.'],
  },
  bombs: {
    title: 'Bomb Squad',
    lines: ['Carry your bomb to the enemy base and hold {action:interact} for 3 s to plant it.', 'It blows after 40 s unless the enemy defuses it (hold {action:interact} for 5 s).', 'Wiping out the enemy team also wins.'],
  },
  hold: { title: 'King of the Yard', lines: ['Hold the point in the middle: more of your robots on it scores a point a second.', 'First to 60 wins. Wiping out the enemy team also wins.'] },
};

const modeFlag = (modeId: string): string => `modeCard.${modeId}`;

/** The card to show for a battle in `modeId`, or null (seen before, or a mode without one). */
export function modeCard(modeId: string, flags: Readonly<Record<string, boolean>>): ModeCard | null {
  const card = MODE_CARDS[modeId];
  return card && !flags[modeFlag(modeId)] ? card : null;
}

export function markModeCardSeen(modeId: string, flags: Record<string, boolean>): void {
  flags[modeFlag(modeId)] = true;
}
