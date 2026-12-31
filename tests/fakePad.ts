// A fake Gamepad for the pad tests (issue #60): a "standard" mapping pad with 17 buttons and
// 4 axes, every input at rest unless given.

import type { GamepadLike } from '../src/client/padMapping';

export interface FakePadInput {
  index?: number;
  id?: string;
  mapping?: string;
  connected?: boolean;
  axes?: readonly number[];
  /** Button index → value 0..1. */
  buttons?: Readonly<Record<number, number>>;
}

export function fakePad(p: FakePadInput = {}): GamepadLike {
  // Chrome marks a trigger pressed from 30/255; other buttons are 0 or 1
  const buttons = Array.from({ length: 17 }, (_, i) => {
    const v = p.buttons?.[i] ?? 0;
    return { pressed: v > 0.118, value: v };
  });
  return { index: p.index ?? 0, id: p.id ?? 'Fake pad (STANDARD GAMEPAD)', mapping: p.mapping ?? 'standard', connected: p.connected ?? true, axes: p.axes ?? [0, 0, 0, 0], buttons };
}
