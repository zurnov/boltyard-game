// What the pad adds to each input frame (issue #60). Pure: Input (input.ts) hands it every pad
// poll (padReader.ts) and reads the bits when it builds a frame, merging them with the keyboard
// and mouse: the larger move vector wins and the buttons are OR-ed. The server sees the same
// InputFrame either way; only moveX / moveY can now be fractions (the sim keeps them analog).
//
//   Held bits   triggers (guns), bumpers (devices), X (interact): down now, or pressed and let go
//               since the last frame (a tap shorter than a sim tick still counts once).
//   Edges       D-pad → weapon toggles 1–4 and Y → a callout, once per press (returned by apply).
//   Modes       #61's ActionModes: R3 (zoom), View (scoreboard) and X (an interact latch) go
//               through the SAME modes as V, Tab and F, so either device can undo the other's
//               toggle. L3 sprint has its own ActionModes, because the pad's sprint is a toggle
//               by default while Shift holds (settings.pad.sprint).
//   Released    While the battle takes no input (paused, dead, garage) nothing counts, and a
//               button held through it, or through a release (focus lost), must be let go before
//               it counts again, like a key. The sticks are positions: they drive again at once.

import { ActionModes } from './inputModes';
import { TOGGLE_SLOT, type PadAction, type Stick } from './padMapping';
import type { PadPoll } from './padReader';
import { defaultAccessPrefs, type HoldOrToggle, type InputModeKey } from './profile/accessPrefs';

/** What a poll asks for once: weapon toggles (1–4, in order) and a callout. */
export interface PadEdges {
  toggles: number[];
  callout: boolean;
}

/** Actions that go through the shared hold-or-toggle modes, and the mode each feeds. */
const SHARED: Readonly<Partial<Record<PadAction, InputModeKey>>> = { zoom: 'zoom', scoreboard: 'scoreboard', interact: 'interact' };

export class PadActions {
  private held: ReadonlySet<PadAction> = new Set();
  private tapped = new Set<PadAction>();
  /** Held through a pause or a release: ignored until let go. */
  private blocked = new Set<PadAction>();
  private _move: [number, number] = [0, 0];
  private _look: [number, number] = [0, 0];
  private readonly sprintModes: ActionModes;

  constructor(
    private readonly shared: ActionModes,
    sprintMode: HoldOrToggle,
  ) {
    this.sprintModes = new ActionModes({ ...defaultAccessPrefs(), sprint: sprintMode });
  }

  /** Settings → Controls: L3 sprint holds or toggles. */
  setSprintMode(m: HoldOrToggle): void {
    this.sprintModes.setModes({ ...defaultAccessPrefs(), sprint: m });
  }

  /** One pad poll. `live`: the battle takes input now. → what it asks for once. */
  apply(p: PadPoll, live: boolean): PadEdges {
    const edges: PadEdges = { toggles: [], callout: false };
    // a button held through a pause never pressed anything here, so its release undoes nothing
    const wasBlocked = new Set(this.blocked);
    for (const a of this.blocked) if (!p.state.held.has(a)) this.blocked.delete(a);
    if (!live) {
      for (const a of p.state.held) this.blocked.add(a);
      this.held = p.state.held;
      this._move = [0, 0];
      this._look = [0, 0];
      return edges;
    }
    for (const a of p.pressed) {
      if (this.blocked.has(a)) continue;
      this.tapped.add(a);
      const slot = TOGGLE_SLOT[a];
      const mode = SHARED[a];
      if (slot) edges.toggles.push(slot);
      else if (a === 'callout') edges.callout = true;
      else if (a === 'sprint') this.sprintModes.key('sprint', true);
      else if (mode) this.shared.key(mode, true);
    }
    for (const a of p.released) {
      if (wasBlocked.has(a)) continue;
      const mode = SHARED[a];
      if (a === 'sprint') this.sprintModes.key('sprint', false);
      else if (mode) this.shared.key(mode, false);
    }
    this.held = p.state.held;
    this._move = [...p.state.move];
    this._look = [...p.state.look];
    return edges;
  }

  /** The action counts for the next frame: held now, or tapped since the last frame. */
  has(a: PadAction): boolean {
    return (this.held.has(a) && !this.blocked.has(a)) || this.tapped.has(a);
  }

  /** The sprint bit (L3) for the next frame; `moving`: the merged frame asks for movement. */
  sprint(moving: boolean): boolean {
    return this.sprintModes.sprint(this.has('sprint'), moving);
  }

  /** Left stick: x right, y forward (0..1 long). */
  get move(): Stick {
    return this._move;
  }

  /** Right stick, deadzoned, before the look curve (padMapping.ts lookDelta). */
  get look(): Stick {
    return this._look;
  }

  /** A frame was built: taps are spent. */
  endFrame(): void {
    this.tapped.clear();
  }

  /** Focus lost, the pointer lock lost, death, a battle starting: nothing held counts until let go. */
  release(): void {
    for (const a of this.held) this.blocked.add(a);
    this.tapped.clear();
    this._move = [0, 0];
    this._look = [0, 0];
    this.sprintModes.release();
  }
}

/** The larger of the keyboard's and the pad's move vectors (a keyboard diagonal counts as length 1). */
export function mergeMove(kb: Stick, pad: Stick): [number, number] {
  const k = Math.min(1, Math.hypot(kb[0], kb[1]));
  const p = Math.hypot(pad[0], pad[1]);
  return p > k ? [pad[0], pad[1]] : [kb[0], kb[1]];
}
