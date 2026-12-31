// Issue #66 (with #65): a Bindings slot listening for a pad button. Pure: the raw buttons of the
// pad in use (PadPoll.buttons, bit i = standard button i) go in once per frame, from the same poll
// the menus read; the button to bind comes out. A button already down when listening starts (the
// A that pressed the slot) binds nothing until it has been let go.

import { describe, expect, it } from 'vitest';
import { PadCapture } from '../src/client/ui/settings/padCapture';
import { STD } from '../src/client/padMapping';

const bit = (...b: number[]): number => b.reduce((m, i) => m | (1 << i), 0);

describe('pad capture (#66)', () => {
  it('binds the first button pressed after listening starts', () => {
    const c = new PadCapture();
    expect(c.feed(0)).toBeNull();
    expect(c.feed(bit(STD.Y))).toBe(STD.Y);
  });

  it('a button held when listening starts (the A that opened the slot) counts only after it is let go', () => {
    const c = new PadCapture();
    expect(c.feed(bit(STD.A))).toBeNull();
    expect(c.feed(bit(STD.A))).toBeNull();
    expect(c.feed(0)).toBeNull();
    expect(c.feed(bit(STD.A))).toBe(STD.A);
  });

  it('another button pressed while the first is still held binds at once', () => {
    const c = new PadCapture();
    c.feed(bit(STD.A));
    expect(c.feed(bit(STD.A, STD.RT))).toBe(STD.RT);
  });

  it('picks the lowest new button when two go down in the same frame', () => {
    const c = new PadCapture();
    c.feed(0);
    expect(c.feed(bit(STD.RB, STD.X))).toBe(STD.X);
  });
});
