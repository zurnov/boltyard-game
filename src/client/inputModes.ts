// Hold-or-toggle input modes (issue #61). Pure: key presses for sprint, zoom, scoreboard and
// interact plus each frame's context go in; the held bits come out. Input (input.ts) feeds it
// from the DOM; the server only ever sees the resulting sprint / interact flag bits.
//
//   Sprint      Hold: while Shift is held. Toggle: a press starts it, a press stops it, and it
//               ends as soon as the robot stops moving (moving again walks).
//   Zoom        Toggle: V flips it. Hold: zoomed while V is down. The wheel sets it either way.
//   Scoreboard  Hold: while Tab is down. Toggle: Tab flips it.
//   Interact    Hold: while F is held. Latch: a tap where interact does something (a bomb target
//               while carrying the bomb, an enemy bomb to defuse) keeps it held until F is tapped
//               again or that spot goes away: the robot leaves the zone or dies, or the objective
//               completes (the bomb is planted or defused). A tap anywhere else does nothing.

import type { AccessPrefs, HoldOrToggle, InputModeKey } from './profile/accessPrefs';

export type InputModeSettings = Pick<AccessPrefs, InputModeKey>;

const modesOf = (m: InputModeSettings): InputModeSettings => ({ sprint: m.sprint, zoom: m.zoom, scoreboard: m.scoreboard, interact: m.interact });

export class ActionModes {
  private modes: InputModeSettings;
  private sprintOn = false;
  private zoomOn = false;
  private boardOn = false;
  private latched = false;

  constructor(modes: InputModeSettings) {
    this.modes = modesOf(modes);
  }

  /** New modes from Settings. An action whose mode changed drops what the old mode held. */
  setModes(m: InputModeSettings): void {
    if (m.sprint !== this.modes.sprint) this.sprintOn = false;
    if (m.scoreboard !== this.modes.scoreboard) this.boardOn = false;
    if (m.interact !== this.modes.interact) this.latched = false;
    if (m.zoom !== this.modes.zoom) this.zoomOn = false;
    this.modes = modesOf(m);
  }

  /** An action's key went down or up (callers skip auto-repeat). */
  key(action: InputModeKey, down: boolean): void {
    switch (action) {
      case 'sprint':
        if (down && this.modes.sprint === 'toggle') this.sprintOn = !this.sprintOn;
        break;
      case 'zoom':
        this.zoomOn = next(this.modes.zoom, this.zoomOn, down);
        break;
      case 'scoreboard':
        this.boardOn = next(this.modes.scoreboard, this.boardOn, down);
        break;
      case 'interact':
        if (down && this.modes.interact === 'latch') this.latched = !this.latched;
        break;
    }
  }

  /** The mouse wheel: forward zooms in, back zooms out (in either zoom mode). */
  setZoom(on: boolean): void {
    this.zoomOn = on;
  }

  /** Show or hide the scoreboard directly (browser checks), whatever the mode. */
  setScoreboard(on: boolean): void {
    this.boardOn = on;
  }

  get zoom(): boolean {
    return this.zoomOn;
  }

  get scoreboard(): boolean {
    return this.boardOn;
  }

  /**
   * The sprint bit for the next frame. `keyHeld`: Shift is down or was tapped since the last
   * frame. `moving`: the frame asks for movement.
   */
  sprint(keyHeld: boolean, moving: boolean): boolean {
    if (this.modes.sprint === 'hold') return keyHeld;
    if (!moving) this.sprintOn = false;
    return this.sprintOn;
  }

  /**
   * The interact bit for the next frame. `keyHeld`: F is down or was tapped since the last frame.
   * `atSpot`: the robot is alive where interact does something (sim/modes/interactSpot.ts).
   */
  interact(keyHeld: boolean, atSpot: boolean): boolean {
    if (this.modes.interact === 'hold') return keyHeld;
    if (!atSpot) this.latched = false;
    return this.latched;
  }

  /** Focus loss, a hidden tab, a lost pointer lock or death: nothing toggled stays on (a toggled zoom may). */
  release(): void {
    this.sprintOn = false;
    this.boardOn = false;
    this.latched = false;
    if (this.modes.zoom === 'hold') this.zoomOn = false;
  }

  /** Battle start or end: everything off, zoom too. */
  reset(): void {
    this.release();
    this.zoomOn = false;
  }
}

function next(mode: HoldOrToggle, on: boolean, down: boolean): boolean {
  if (mode === 'hold') return down;
  return down ? !on : on;
}
