// A Bindings slot listening for a pad button (issue #66, with #65's menus). Pure: Game hands it,
// once per frame, the raw buttons of the pad in use (PadPoll.buttons: bit i = standard button i
// down, triggers from their press point), from the one poll the menus also read, so nothing reads
// the pads twice. The first frame is the baseline: a button already down then (the A that pressed
// the slot) binds nothing until it has been let go. The first button to go down after that is the
// binding (the lowest index if several go down in one frame).

/** Standard buttons a frame can report (the mask is built from indices below 31). */
const MAX_BUTTONS = 31;

export class PadCapture {
  /** Buttons down at the start, not yet let go; null before the first frame. */
  private base: number | null = null;

  /** One frame's buttons → the button to bind, or null while there is none yet. */
  feed(buttons: number): number | null {
    if (this.base === null) {
      this.base = buttons;
      return null;
    }
    this.base &= buttons;
    const fresh = buttons & ~this.base;
    if (!fresh) return null;
    for (let i = 0; i < MAX_BUTTONS; i++) if (fresh & (1 << i)) return i;
    return null;
  }
}
