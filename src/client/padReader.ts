// The pad reader (issue #60). Pure: one getGamepads() snapshot per frame goes in, and what the
// game needs comes out: the pad in use and its state (padMapping.ts readPad), which actions went
// down or up since the last poll, whether a pad was plugged in or pulled out, and whether the pad
// gave meaningful input (the player picked it up: it becomes the device in use).
//
// Rules:
//   - Only `mapping === 'standard'` pads are used. Any other pad is named once in `unrecognised`
//     (the game says "controller not recognised").
//   - The pad in use is the last standard pad with meaningful input; with none yet, the first
//     standard pad connected. A pad seen for the first time counts its held buttons as presses
//     (Chrome only reveals a pad once a button is pressed, so that press is the player's).
//   - Pulled out: its slot is empty, marked disconnected, or holds a pad with another id. The
//     poll says `lost` once and releases everything it held. Another pad takes over in that poll
//     only if it is being used then (so the game pauses rather than hand the robot to an idle pad);
//     otherwise the next poll picks one up. `plugged` means a pad newly connected came into use:
//     switching between pads already connected is not a plug-in.
//   - Meaningful input: a button newly down (any button, mapped or not; a trigger from its press
//     point), or a stick pushed past STICK_ACTIVE. A worn stick resting at 0.1–0.2 never is, so
//     it can neither take over from the mouse nor keep the cursor hidden.
//   - Each snapshot is read afresh: browsers hand out a new Gamepad object per call.

import { axis, buttonDown, DEFAULT_PAD_LAYOUT, DEFAULT_PAD_TUNING, readPad, STD_AXES, type GamepadLike, type PadAction, type PadLayout, type PadState, type PadTuning } from './padMapping';

/** A stick pushed this far (raw length) is a player's input, not drift. */
export const STICK_ACTIVE = 0.5;

/** What one poll found. */
export interface PadPoll {
  /** A standard pad is in use. */
  connected: boolean;
  /** The pad in use, read through the mapping; at rest when there is none. */
  state: PadState;
  /** Actions that went down since the last poll, in layout order. */
  pressed: PadAction[];
  /** Actions that went up since the last poll (all of them when the pad was pulled out). */
  released: PadAction[];
  /** The pad in use gave meaningful input this poll. */
  active: boolean;
  /** The pad that was in use went away this poll. */
  lost: boolean;
  /** A pad came into use this poll (seen for the first time, or plugged in again). */
  plugged: boolean;
  /** Ids of non-standard pads seen for the first time this poll. */
  unrecognised: string[];
  /**
   * Issue #65: the raw standard buttons of the pad in use, bit i = button i down (STD indices;
   * the triggers by the same press / release points as `state`). Menus read A, B and the rest
   * here, whatever the battle layout binds; 0 with no pad.
   */
  buttons: number;
}

const restState = (): PadState => ({ move: [0, 0], look: [0, 0], held: new Set() });

/**
 * What an idle poll returns (no pad now or before): one shared object, so polling every frame
 * allocates nothing. Frozen all the way down (its empty `held` Set cannot be; nothing adds to a poll's).
 */
const IDLE_POLL: Readonly<PadPoll> = Object.freeze({
  connected: false,
  state: Object.freeze({ move: Object.freeze([0, 0]) as unknown as [number, number], look: Object.freeze([0, 0]) as unknown as [number, number], held: new Set<PadAction>() }),
  pressed: Object.freeze([]) as unknown as PadAction[],
  released: Object.freeze([]) as unknown as PadAction[],
  active: false,
  lost: false,
  plugged: false,
  unrecognised: Object.freeze([]) as unknown as string[],
  buttons: 0,
});

export class PadReader {
  private current: { index: number; id: string } | null = null;
  private held: ReadonlySet<PadAction> = new Set();
  /** Raw button-down states per pad slot after the last poll (meaningful-input edges). */
  private raw = new Map<number, { id: string; down: boolean[] }>();
  private named = new Set<string>();
  private baseline = false;

  constructor(
    private layout: PadLayout = DEFAULT_PAD_LAYOUT,
    private tuning: PadTuning = DEFAULT_PAD_TUNING,
  ) {}

  /**
   * Issue #66: the player rebound the pad. Buttons already down on the next poll are held, not
   * presses (the press that made the binding presses nothing); actions held under the old layout
   * that are not held under the new one are released then.
   */
  setLayout(layout: PadLayout): void {
    this.layout = layout;
    this.baseline = true;
  }

  /** Issue #67: the player's stick tuning (deadzones, inversion, swapped sticks) from the next poll on. */
  setTuning(t: PadTuning): void {
    this.tuning = t;
  }

  /** Slot of the pad in use, or -1. */
  get padIndex(): number {
    return this.current?.index ?? -1;
  }

  /** Gamepad.id of the pad in use, or ''. */
  get padId(): string {
    return this.current?.id ?? '';
  }

  /** A new battle: buttons already down on the next poll are held, not new presses. */
  reset(): void {
    this.baseline = true;
  }

  poll(list: ArrayLike<GamepadLike | null> | null | undefined): PadPoll {
    if (!this.current && this.raw.size === 0 && this.held.size === 0 && allEmpty(list)) {
      this.baseline = false;
      return IDLE_POLL;
    }
    const pads: GamepadLike[] = [];
    const unrecognised: string[] = [];
    for (let i = 0; i < (list?.length ?? 0); i++) {
      const gp = list![i];
      if (!gp || !gp.connected) continue;
      if (gp.mapping === 'standard') pads.push(gp);
      else if (!this.named.has(gp.id)) {
        this.named.add(gp.id);
        unrecognised.push(gp.id);
      }
    }
    // which pads gave meaningful input (and remember every pad's raw buttons for next time)
    const live = new Set<number>();
    const seen = new Map<number, { id: string; down: boolean[] }>();
    for (const gp of pads) {
      const before = this.raw.get(gp.index);
      const prev = before && before.id === gp.id ? before.down : null;
      const down = gp.buttons.map((_, i) => buttonDown(gp, i, prev?.[i] ?? false, this.tuning));
      seen.set(gp.index, { id: gp.id, down });
      if (this.baseline && prev) continue;
      const pushed = Math.max(stick(gp, STD_AXES.LX, STD_AXES.LY), stick(gp, STD_AXES.RX, STD_AXES.RY)) > STICK_ACTIVE;
      if (pushed || down.some((d, i) => d && !prev?.[i])) live.add(gp.index);
    }
    const lastSeen = this.raw;
    this.raw = seen;

    // the pad in use: still there? another pad picked up? A pad pulled out is only replaced by
    // one being used in the same poll (an idle second pad does not stop the pause).
    const was = this.current;
    const stillThere = was ? pads.find((p) => p.index === was.index && p.id === was.id) : undefined;
    const lost = !!was && !stillThere;
    const livePad = pads.find((p) => live.has(p.index));
    const pad = stillThere && live.has(stillThere.index) ? stillThere : (livePad ?? stillThere ?? (lost ? undefined : pads[0]));
    // plugged: it came into use and was not connected on the last poll (switching pads is not plugging)
    const plugged = !!pad && pad !== stillThere && lastSeen.get(pad.index)?.id !== pad.id;
    const prevHeld: ReadonlySet<PadAction> = pad && stillThere === pad ? this.held : new Set();
    const state = pad ? readPad(pad, prevHeld, this.layout, this.tuning) : restState();
    this.current = pad ? { index: pad.index, id: pad.id } : null;
    let buttons = 0;
    const padDown = pad ? seen.get(pad.index)!.down : [];
    for (let i = 0; i < padDown.length && i < 31; i++) if (padDown[i]) buttons |= 1 << i;

    // edges against what the last pad held (a new pad's held buttons are presses, unless baselining)
    const order = Object.keys(this.layout) as PadAction[];
    const before = this.baseline ? state.held : this.held;
    const pressed = order.filter((a) => state.held.has(a) && !before.has(a));
    const released = order.filter((a) => this.held.has(a) && !state.held.has(a));
    this.held = state.held;
    this.baseline = false;
    return { connected: !!pad, state, pressed, released, active: !!pad && live.has(pad.index), lost, plugged, unrecognised, buttons };
  }
}

/** No slot holds a connected pad of any kind. */
function allEmpty(list: ArrayLike<GamepadLike | null> | null | undefined): boolean {
  for (let i = 0; i < (list?.length ?? 0); i++) if (list![i]?.connected) return false;
  return true;
}

/** Raw length of a stick (before any deadzone). */
const stick = (gp: GamepadLike, x: number, y: number): number => Math.hypot(axis(gp, x), axis(gp, y));
