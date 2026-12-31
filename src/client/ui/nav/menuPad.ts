// Pad → menu intents (issue #65). Pure: MenuNav.ts hands it, once per frame while a menu is on
// screen, the raw buttons of the pad in use (padReader.ts `buttons`, the same poll the battle
// reads: nothing is polled twice), its deadzoned sticks and the time. What the menus should do
// comes out through a sink, without allocating:
//
//   D-pad / left stick   move the focus: at once, again after 400 ms, then every 100 ms
//                        (Unity's UI module and Windows key repeat sit at 500 ms / 10–30 per s;
//                        a shorter first delay suits short game menus). No acceleration: long
//                        lists page with the triggers. A new direction starts the delay again.
//   Left stick           a direction from half deflection, let go below 0.3; the dominant axis
//                        picks it, and on a diagonal the other axis must lead by 15% to take over.
//   A / B                confirm / back (B is Esc's job).
//   LB / RB              previous / next tab.
//   LT / RT              scroll up / down while held, by the frame time.
//   Right stick          orbit the 3D view (garage, workbench), radians by the frame time.
//
// Rules are fixed to the standard face buttons (A confirms, B backs out on every console), not
// the battle layout, so rebinding battle actions (#66) never strands a player in a menu.
// After reset() (a menu comes up), whatever is already held does nothing until let go.

import { STD, type Stick } from '../../padMapping';

export type MenuIntent = 'up' | 'down' | 'left' | 'right' | 'confirm' | 'back' | 'tabPrev' | 'tabNext';
type Dir = 'up' | 'down' | 'left' | 'right';

export interface MenuIntentSink {
  intent(i: MenuIntent): void;
  /** Scroll by this many CSS px (+ down). */
  scroll(px: number): void;
  /** Turn the 3D view: right stick x and y (down +), in radians. */
  orbit(dx: number, dy: number): void;
}

export const MOVE_REPEAT_DELAY_MS = 400;
export const MOVE_REPEAT_MS = 100;
const STICK_PRESS = 0.5;
const STICK_RELEASE = 0.3;
/** On a diagonal the other axis must be this much larger to take the direction over. */
const AXIS_SWITCH = 1.15;
const SCROLL_PX_PER_S = 1200;
const ORBIT_RAD_PER_S = 3;

const EDGES: readonly [number, MenuIntent][] = [
  [STD.A, 'confirm'],
  [STD.B, 'back'],
  [STD.LB, 'tabPrev'],
  [STD.RB, 'tabNext'],
];
const DPAD: readonly [number, Dir][] = [
  [STD.UP, 'up'],
  [STD.DOWN, 'down'],
  [STD.LEFT, 'left'],
  [STD.RIGHT, 'right'],
];

export class MenuPadMapper {
  private prev = 0;
  /** Buttons held through a reset: ignored until let go. */
  private blocked = 0;
  private baselineDue = false;
  private dir: Dir | null = null;
  /** The held direction came through a reset: it moves nothing until let go. */
  private dirBlocked = false;
  private stickDir: Dir | null = null;
  private nextAt = 0;

  constructor(private readonly sink: MenuIntentSink) {}

  /** A menu came up: what is held now does nothing until let go. */
  reset(): void {
    this.baselineDue = true;
  }

  /** One frame: `move` is x right / y forward, `look` x right / y down; `now` ms, `dt` s. */
  update(buttons: number, move: Stick, look: Stick, now: number, dt: number): void {
    const dir = this.direction(buttons, move);
    if (this.baselineDue) {
      this.baselineDue = false;
      this.blocked = buttons;
      this.prev = buttons;
      this.dir = dir;
      this.dirBlocked = dir !== null;
      return;
    }
    this.blocked &= buttons;
    const fresh = buttons & ~this.prev & ~this.blocked;
    this.prev = buttons;
    for (let i = 0; i < EDGES.length; i++) if (fresh & (1 << EDGES[i]![0])) this.sink.intent(EDGES[i]![1]);

    if (dir !== this.dir) {
      this.dir = dir;
      this.dirBlocked = false;
      if (dir) {
        this.sink.intent(dir);
        this.nextAt = now + MOVE_REPEAT_DELAY_MS;
      }
    } else if (dir && !this.dirBlocked && now >= this.nextAt) {
      this.sink.intent(dir);
      // after a stall, one move and then the rate again (never a burst)
      this.nextAt = now - this.nextAt > MOVE_REPEAT_MS ? now + MOVE_REPEAT_MS : this.nextAt + MOVE_REPEAT_MS;
    }

    const live = buttons & ~this.blocked;
    const scroll = (live & (1 << STD.RT) ? 1 : 0) - (live & (1 << STD.LT) ? 1 : 0);
    if (scroll) this.sink.scroll(scroll * SCROLL_PX_PER_S * dt);
    if (look[0] !== 0 || look[1] !== 0) this.sink.orbit(look[0] * ORBIT_RAD_PER_S * dt, look[1] * ORBIT_RAD_PER_S * dt);
  }

  /** The direction held now: the D-pad first, else the left stick (with its hysteresis). */
  private direction(buttons: number, move: Stick): Dir | null {
    const stick = this.stickDirection(move);
    let pad: Dir | null = null;
    for (let i = 0; i < DPAD.length; i++) {
      const b = DPAD[i]![0];
      const d = DPAD[i]![1];
      if (!(buttons & (1 << b))) continue;
      if (d === this.dir) return d; // keep a direction still held when another joins it
      pad ??= d;
    }
    return pad ?? stick;
  }

  private stickDirection(move: Stick): Dir | null {
    const [x, y] = move;
    const len = Math.hypot(x, y);
    if (len < (this.stickDir ? STICK_RELEASE : STICK_PRESS)) return (this.stickDir = null);
    const ax = Math.abs(x);
    const ay = Math.abs(y);
    const cur = this.stickDir;
    const horizontal = cur === 'left' || cur === 'right' ? ay <= ax * AXIS_SWITCH : cur ? ax > ay * AXIS_SWITCH : ax > ay;
    return (this.stickDir = horizontal ? (x > 0 ? 'right' : 'left') : y > 0 ? 'up' : 'down');
  }
}
