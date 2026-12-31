// Issue #60 acceptance: half stick tilt gives about half speed, offline and online. A fake
// standard Gamepad goes through the pad reader and the pad actions to the move vector of an
// InputFrame; online that frame crosses the wire (packInput → unpackInput, what the server
// reads), and the sim drives a robot with it.

import { describe, expect, it } from 'vitest';
import { ActionModes } from '../src/client/inputModes';
import { mergeMove, PadActions } from '../src/client/padActions';
import { PadReader } from '../src/client/padReader';
import { defaultAccessPrefs } from '../src/client/profile/accessPrefs';
import { deg2rad } from '../src/shared/math';
import { packInput, unpackInput } from '../src/shared/net/protocol';
import type { InputFrame } from '../src/shared/types';
import { input, makeArena, place, run, spec } from './helpers';
import { fakePad } from './fakePad';

/** The move part of the frame a pad with its left stick at `axes` produces (no keys held). */
function padFrame(ly: number): InputFrame {
  const reader = new PadReader();
  const pad = new PadActions(new ActionModes(defaultAccessPrefs()), 'toggle');
  reader.poll([fakePad()]);
  pad.apply(reader.poll([fakePad({ axes: [0, ly, 0, 0] })]), true);
  const [moveX, moveY] = mergeMove([0, 0], pad.move);
  return input({ moveX, moveY });
}

/** Steady forward speed (m/s) of a robot driven by `f` for 2 s, as a share of its top speed. */
async function speedShare(f: InputFrame): Promise<number> {
  const w = await makeArena([spec('A', 'red'), spec('B', 'blue')]);
  place(w, 1, [-36, 0, -4], 90);
  const r = w.getRobot(1)!;
  run(w, 120, { 1: { moveX: f.moveX, moveY: f.moveY, aimYaw: deg2rad(90) } });
  return Math.hypot(r.vel[0], r.vel[2]) / r.stats.topSpeed;
}

describe('half stick tilt (#60)', () => {
  it('offline: about half speed, full tilt full speed', async () => {
    const half = padFrame(-0.5);
    expect(half.moveX).toBe(0);
    expect(half.moveY).toBeGreaterThan(0.4);
    expect(half.moveY).toBeLessThan(0.5);
    const share = await speedShare(half);
    expect(share).toBeGreaterThan(0.38);
    expect(share).toBeLessThan(0.55);
    expect(await speedShare(padFrame(-1))).toBeGreaterThan(0.95);
  });

  it('online: the server reads a moveY below 1 and drives the robot at the same speed', async () => {
    const sent = padFrame(-0.5);
    const got = unpackInput(JSON.parse(JSON.stringify(packInput(sent))))!;
    expect(got.moveY).toBeLessThan(1);
    expect(got.moveY).toBeCloseTo(sent.moveY, 3);
    expect(await speedShare(got)).toBeCloseTo(await speedShare(sent), 2);
  });
});
