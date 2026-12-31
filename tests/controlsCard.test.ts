// How long the first-battle controls card stays up (src/client/ui/battle/controlsCard.ts, issue #117).
// It counts battle frames drawn, not the wall clock: a stalled first frame or a sped-up sim
// (?speed=20) must not take it away before the player has seen it.
import { describe, expect, it } from 'vitest';
import { startControlsCard, stepControlsCard, type ControlsCardClock, type ControlsCardFrame } from '../src/client/ui/battle/controlsCard';

const frame60: ControlsCardFrame = { dt: 1 / 60, fightOn: false, mouseCaptured: false };

/** Runs frames until the card hides; returns how many ran (Infinity if it never hid). */
function framesUntilHidden(frames: Iterable<ControlsCardFrame>): number {
  let clock: ControlsCardClock | null = startControlsCard();
  let n = 0;
  for (const f of frames) {
    n++;
    clock = stepControlsCard(clock, f);
    if (!clock) return n;
  }
  return Infinity;
}

function* repeat(f: ControlsCardFrame, count: number): Generator<ControlsCardFrame> {
  for (let i = 0; i < count; i++) yield f;
}

describe('controls card', () => {
  it('stays up through the countdown and goes 4 s into the fight', () => {
    // 5 s countdown, then the fight: at 60 fps it hides after 240 fight frames
    const frames = [...repeat(frame60, 300), ...repeat({ ...frame60, fightOn: true }, 400)];
    expect(framesUntilHidden(frames)).toBe(300 + 240);
  });

  it('goes at once when the player captures the mouse', () => {
    expect(framesUntilHidden([frame60, frame60, { ...frame60, mouseCaptured: true }])).toBe(3);
  });

  it('a stalled frame counts for little: 2 s frames do not take it away in two frames', () => {
    const stalled = { dt: 2, fightOn: true, mouseCaptured: false };
    expect(framesUntilHidden(repeat(stalled, 100))).toBe(16);
  });

  it('on a slow PC (5 fps) it still goes 4 s into the fight', () => {
    expect(framesUntilHidden(repeat({ dt: 0.2, fightOn: true, mouseCaptured: false }, 100))).toBe(20);
  });

  it('frames with no time (dt 0) do not move it', () => {
    expect(framesUntilHidden(repeat({ dt: 0, fightOn: true, mouseCaptured: false }, 1000))).toBe(Infinity);
  });

  it('never stays more than 15 s, even if the fight never starts', () => {
    expect(framesUntilHidden(repeat(frame60, 2000))).toBe(900);
  });

  it('joining a fight already on: 4 s', () => {
    expect(framesUntilHidden(repeat({ ...frame60, fightOn: true }, 1000))).toBe(240);
  });
});
