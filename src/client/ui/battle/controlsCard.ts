// How long the first-battle controls card stays up (issue #117). Pure: BattleOverlay holds the
// clock and Game feeds it one step per battle frame drawn.
//
// The card must not cover the fight for long: it goes when the player captures the mouse, 4 s
// into the fight, or 15 s after it came up, whichever is first (the "Got it" button and leaving
// the battle hide it directly). The seconds are battle frames drawn, not the wall clock: each
// frame counts its real (unscaled) duration but at most FRAME_CREDIT_MAX, so a stalled first frame
// (shader compiles, a busy machine) or a sped-up sim (?speed=20) cannot take the card away before
// it has been on screen. At 4 fps or more that is real time.
//
// It also holds the keys (§2.4) as the card lists them: the first offline battle's card
// (BattleOverlay) and, online, the lobby's card (issue #22: never first shown during an online
// countdown).

import { escKeyLabel } from './escMenu';
import type { PromptContext } from '../../prompts';
import { promptSpan } from '../promptView';

/** Seconds of the fight the card stays for. */
export const CONTROLS_FIGHT_SECONDS = 4;
/** Seconds the card stays at most, fight or not. */
export const CONTROLS_MAX_SECONDS = 15;
/** The most one frame counts, in seconds: a longer frame was a stall, barely seen. */
export const FRAME_CREDIT_MAX = 0.25;

/** Rounding slack: 240 frames of 1/60 s are 4 s. */
const EPS = 1e-9;

/** How long the card has been up. */
export interface ControlsCardClock {
  /** Seconds since the card came up. */
  shownFor: number;
  /** Seconds of the fight (after the countdown) while the card was up. */
  fightFor: number;
}

export interface ControlsCardFrame {
  /** Real seconds since the last battle frame (not scaled by ?speed=). */
  dt: number;
  /** The countdown is over: the fight is on (or over). */
  fightOn: boolean;
  /** The player has captured the mouse: they are ready. */
  mouseCaptured: boolean;
}

/** The clock as the card comes up. */
export function startControlsCard(): ControlsCardClock {
  return { shownFor: 0, fightFor: 0 };
}

/** The clock after one battle frame, or null when the card should hide. */
export function stepControlsCard(clock: ControlsCardClock, f: ControlsCardFrame): ControlsCardClock | null {
  if (f.mouseCaptured) return null;
  const dt = Math.min(FRAME_CREDIT_MAX, Math.max(0, f.dt));
  const next = { shownFor: clock.shownFor + dt, fightFor: clock.fightFor + (f.fightOn ? dt : 0) };
  if (next.fightFor >= CONTROLS_FIGHT_SECONDS - EPS || next.shownFor >= CONTROLS_MAX_SECONDS - EPS) return null;
  return next;
}

/**
 * The controls card's key grid (HTML), with pause labelled for offline or online. Issue #64: each
 * key is a live prompt for `ctx` (the bindings and the device in use); the prompt hub refills it
 * when either changes, so the card shows pad glyphs while the pad is in use.
 */
export function controlsGridHtml(online: boolean, ctx: PromptContext): string {
  const k = (spec: string, what: string): string => `<div class="g-controls__row">${promptSpan(spec, 'by-kbd', ctx)}<span>${what}</span></div>`;
  return `<div class="g-controls__grid">
        ${k('group:move', 'Move')}${k('group:look', 'Aim (with the mouse: click to capture)')}
        ${k('action:fireL', 'Fire left-side guns')}${k('action:fireR', 'Fire right-side guns')}
        ${k('action:sprint', 'Sprint (uses energy)')}${k('group:devices', 'Devices')}
        ${k('group:toggles', 'Switch a weapon off / on')}${k('action:interact', 'Interact (bombs, batteries)')}
        ${k('action:callout', 'Ping for your team')}${k('action:scoreboard', 'Scores')}
        ${k('action:pause', escKeyLabel(online))}
      </div>`;
}
