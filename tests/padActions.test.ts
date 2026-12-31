// Issue #60: what the pad adds to each input frame (src/client/padActions.ts). Pad polls go in
// (from the real reader over fake pads); the per-tick bits come out, through #61's ActionModes
// for sprint, zoom, scoreboard and interact, and merged with the keyboard's move vector.

import { describe, expect, it } from 'vitest';
import { ActionModes } from '../src/client/inputModes';
import { mergeMove, PadActions } from '../src/client/padActions';
import { STD } from '../src/client/padMapping';
import { PadReader } from '../src/client/padReader';
import { defaultAccessPrefs, type AccessPrefs } from '../src/client/profile/accessPrefs';
import { fakePad, type FakePadInput } from './fakePad';

function rig(access: Partial<AccessPrefs> = {}) {
  const modes = new ActionModes({ ...defaultAccessPrefs(), ...access });
  const pad = new PadActions(modes, 'toggle');
  const reader = new PadReader();
  reader.poll([fakePad()]);
  /** One poll of the pad as given, applied while the battle takes input (or not). */
  const poll = (p: FakePadInput = {}, live = true) => pad.apply(reader.poll([fakePad(p)]), live);
  return { modes, pad, poll };
}

describe('pad actions (#60)', () => {
  it('triggers and bumpers are held bits while down', () => {
    const { pad, poll } = rig();
    poll({ buttons: { [STD.LT]: 1, [STD.RT]: 0.6, [STD.RB]: 1 } });
    expect([pad.has('fireL'), pad.has('fireR'), pad.has('device1'), pad.has('device2')]).toEqual([true, true, false, true]);
    pad.endFrame();
    poll();
    expect(pad.has('fireL')).toBe(false);
  });

  it('a tap shorter than a sim tick still counts once', () => {
    const { pad, poll } = rig();
    poll({ buttons: { [STD.LB]: 1 } });
    poll();
    expect(pad.has('device1')).toBe(true);
    pad.endFrame();
    expect(pad.has('device1')).toBe(false);
  });

  it('the D-pad queues weapon toggles 1–4 (up, right, down, left), once per press', () => {
    const { poll } = rig();
    expect(poll({ buttons: { [STD.UP]: 1 } }).toggles).toEqual([1]);
    expect(poll({ buttons: { [STD.UP]: 1 } }).toggles).toEqual([]);
    expect(poll({ buttons: { [STD.RIGHT]: 1, [STD.DOWN]: 1 } }).toggles).toEqual([2, 3]);
    expect(poll({ buttons: { [STD.LEFT]: 1 } }).toggles).toEqual([4]);
  });

  it('Y pings once per press', () => {
    const { poll } = rig();
    expect(poll({ buttons: { [STD.Y]: 1 } }).callout).toBe(true);
    expect(poll({ buttons: { [STD.Y]: 1 } }).callout).toBe(false);
  });

  it('L3 sprint is a toggle by default on the pad, and ends when the robot stops', () => {
    const { pad, poll } = rig();
    poll({ buttons: { [STD.L3]: 1 } });
    poll();
    expect(pad.sprint(true)).toBe(true);
    expect(pad.sprint(true)).toBe(true);
    expect(pad.sprint(false)).toBe(false);
    expect(pad.sprint(true)).toBe(false);
  });

  it('L3 can be set to hold', () => {
    const { pad, poll } = rig();
    pad.setSprintMode('hold');
    poll({ buttons: { [STD.L3]: 1 } });
    expect(pad.sprint(true)).toBe(true);
    poll();
    pad.endFrame();
    expect(pad.sprint(true)).toBe(false);
  });

  it('R3 and View go through the shared hold-or-toggle modes (zoom toggles, scoreboard holds)', () => {
    const { modes, poll } = rig();
    poll({ buttons: { [STD.R3]: 1 } });
    poll();
    expect(modes.zoom).toBe(true);
    poll({ buttons: { [STD.R3]: 1 } });
    expect(modes.zoom).toBe(false);
    poll({ buttons: { [STD.VIEW]: 1 } });
    expect(modes.scoreboard).toBe(true);
    poll();
    expect(modes.scoreboard).toBe(false);
  });

  it('X latches interact through the shared modes when Interact is set to Latch', () => {
    const { modes, pad, poll } = rig({ interact: 'latch' });
    poll({ buttons: { [STD.X]: 1 } });
    poll();
    pad.endFrame();
    expect(modes.interact(pad.has('interact'), true)).toBe(true);
  });

  it('while the battle takes no input nothing counts, and a button held through it must be let go first', () => {
    const { pad, poll } = rig();
    expect(poll({ buttons: { [STD.RT]: 1, [STD.UP]: 1 } }, false).toggles).toEqual([]);
    expect(pad.has('fireR')).toBe(false);
    poll({ buttons: { [STD.RT]: 1 } });
    expect(pad.has('fireR')).toBe(false); // still the same press
    poll();
    poll({ buttons: { [STD.RT]: 1 } });
    expect(pad.has('fireR')).toBe(true);
  });

  it('letting go of a button held through a pause does not undo what the keyboard holds', () => {
    const { modes, poll } = rig({ zoom: 'hold' });
    poll({ buttons: { [STD.R3]: 1 } }, false);
    modes.key('zoom', true); // V held
    poll();
    expect(modes.zoom).toBe(true);
  });

  it('release (focus lost, death): held buttons stop counting until pressed again, the stick stops', () => {
    const { pad, poll } = rig();
    poll({ axes: [0, -1, 0, 0], buttons: { [STD.LT]: 1 } });
    pad.release();
    expect(pad.has('fireL')).toBe(false);
    expect(pad.move).toEqual([0, 0]);
    poll({ axes: [0, -1, 0, 0], buttons: { [STD.LT]: 1 } });
    expect(pad.has('fireL')).toBe(false);
    expect(pad.move[1]).toBe(1); // a stick is a position, not a press: it drives again at once
  });

  it('look is the deadzoned right stick while live, still otherwise', () => {
    const { pad, poll } = rig();
    poll({ axes: [0, 0, 1, 0] });
    expect(pad.look).toEqual([1, 0]);
    poll({ axes: [0, 0, 1, 0] }, false);
    expect(pad.look).toEqual([0, 0]);
  });
});

describe('merging the keyboard and the pad (#60)', () => {
  it('takes the larger move vector', () => {
    expect(mergeMove([0, 0], [0.3, 0.4])).toEqual([0.3, 0.4]);
    expect(mergeMove([1, 0], [0.3, 0.4])).toEqual([1, 0]);
    expect(mergeMove([1, 1], [0, 0.9])).toEqual([1, 1]); // the sim normalises a keyboard diagonal itself
  });

  it('with the pad at rest the keyboard frame is unchanged', () => {
    for (const kb of [[0, 0], [1, 0], [-1, 1], [0, -1]] as const) expect(mergeMove(kb, [0, 0])).toEqual(kb);
  });
});
