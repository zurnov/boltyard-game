// Issue #60: the pad reader (src/client/padReader.ts), a state machine over getGamepads()
// snapshots: which pad is in use, plugging in and pulling out, button edges, non-standard pads,
// and the difference between a drifting stick and a player picking the pad up.

import { describe, expect, it } from 'vitest';
import { STD } from '../src/client/padMapping';
import { PadReader } from '../src/client/padReader';
import { fakePad } from './fakePad';

describe('pad reader (#60)', () => {
  it('no pads (or no API): nothing connected, nothing held', () => {
    const r = new PadReader();
    for (const list of [[], [null, null], null, undefined]) {
      const p = r.poll(list);
      expect(p).toMatchObject({ connected: false, active: false, lost: false, plugged: false, pressed: [], released: [] });
      expect(p.state.move).toEqual([0, 0]);
    }
  });

  it('a pad plugged in mid-match comes into use; the press that woke it counts', () => {
    const r = new PadReader();
    r.poll([null]);
    const p = r.poll([fakePad({ buttons: { [STD.MENU]: 1 } })]);
    expect(p).toMatchObject({ connected: true, plugged: true, active: true, pressed: ['pause'] });
    expect(r.poll([fakePad({ buttons: { [STD.MENU]: 1 } })])).toMatchObject({ plugged: false, pressed: [] });
  });

  it('button edges: pressed once on the way down, released once on the way up', () => {
    const r = new PadReader();
    r.poll([fakePad()]);
    expect(r.poll([fakePad({ buttons: { [STD.X]: 1 } })]).pressed).toEqual(['interact']);
    expect(r.poll([fakePad({ buttons: { [STD.X]: 1 } })]).pressed).toEqual([]);
    const up = r.poll([fakePad()]);
    expect(up.pressed).toEqual([]);
    expect(up.released).toEqual(['interact']);
  });

  it('pulling the pad out: lost once, and everything it held is released', () => {
    const r = new PadReader();
    r.poll([fakePad({ buttons: { [STD.RT]: 1 } })]);
    const p = r.poll([null]);
    expect(p).toMatchObject({ connected: false, lost: true, released: ['fireR'] });
    expect(p.state.held.size).toBe(0);
    expect(r.poll([null]).lost).toBe(false);
  });

  it('a pad reported but marked disconnected is gone too; plugging it back brings it back', () => {
    const r = new PadReader();
    r.poll([fakePad()]);
    expect(r.poll([fakePad({ connected: false })]).lost).toBe(true);
    expect(r.poll([fakePad()])).toMatchObject({ connected: true, plugged: true });
  });

  it('another pad in the same slot (a different id) is a pull-out; the new pad comes into use after', () => {
    const r = new PadReader();
    r.poll([fakePad({ id: 'pad A' })]);
    expect(r.poll([fakePad({ id: 'pad B' })])).toMatchObject({ lost: true, connected: false });
    expect(r.poll([fakePad({ id: 'pad B' })])).toMatchObject({ lost: false, connected: true });
    // a press on the new pad in the same poll as the pull-out carries straight on
    const q = new PadReader();
    q.poll([fakePad({ id: 'pad A' })]);
    expect(q.poll([fakePad({ id: 'pad B', buttons: { [STD.MENU]: 1 } })])).toMatchObject({ lost: true, plugged: true, connected: true, pressed: ['pause'] });
  });

  it('a drifting stick at rest is never meaningful input; a real push or a button is', () => {
    const r = new PadReader();
    r.poll([fakePad()]);
    expect(r.poll([fakePad({ axes: [0.11, -0.1, 0.1, 0.12] })]).active).toBe(false);
    expect(r.poll([fakePad({ axes: [0.3, 0, 0.3, 0] })]).active).toBe(false); // past the deadzone: moves, but no device switch
    expect(r.poll([fakePad({ axes: [0, 0, 0.8, 0] })]).active).toBe(true);
    expect(r.poll([fakePad({ buttons: { [STD.A]: 1 } })]).active).toBe(true); // A is unmapped, still a sign of life
    expect(r.poll([fakePad({ buttons: { [STD.A]: 1 } })]).active).toBe(false); // held, not new
  });

  it('a pad that is not "standard" mapping is not used, and is named once', () => {
    const r = new PadReader();
    const odd = fakePad({ mapping: '', id: 'Odd stick' });
    const p = r.poll([odd]);
    expect(p).toMatchObject({ connected: false, unrecognised: ['Odd stick'] });
    expect(r.poll([odd]).unrecognised).toEqual([]);
    expect(r.poll([odd, fakePad({ index: 1, buttons: { [STD.RT]: 1 } })])).toMatchObject({ connected: true });
  });

  it('two pads: the last one with meaningful input is the one in use', () => {
    const r = new PadReader();
    r.poll([fakePad({ index: 0, id: 'one' }), fakePad({ index: 1, id: 'two' })]);
    const p = r.poll([fakePad({ index: 0, id: 'one' }), fakePad({ index: 1, id: 'two', buttons: { [STD.LT]: 1 } })]);
    expect(p.state.held.has('fireL')).toBe(true);
    expect(r.padIndex).toBe(1);
    // the first pad drifting does not take over
    expect(r.poll([fakePad({ index: 0, id: 'one', axes: [0.2, 0, 0, 0] }), fakePad({ index: 1, id: 'two', buttons: { [STD.LT]: 1 } })]).state.held.has('fireL')).toBe(true);
  });

  it('switching between two connected pads is not a plug-in', () => {
    const r = new PadReader();
    r.poll([fakePad({ index: 0, id: 'one' }), fakePad({ index: 1, id: 'two' })]);
    const p = r.poll([fakePad({ index: 0, id: 'one' }), fakePad({ index: 1, id: 'two', buttons: { [STD.A]: 1 } })]);
    expect(r.padIndex).toBe(1);
    expect(p.plugged).toBe(false);
  });

  it('the pad in use pulled out while another sits idle: lost and not connected (the game pauses)', () => {
    const r = new PadReader();
    r.poll([fakePad({ index: 0, id: 'one' }), fakePad({ index: 1, id: 'two' })]);
    expect(r.padIndex).toBe(0);
    const p = r.poll([null, fakePad({ index: 1, id: 'two' })]);
    expect(p).toMatchObject({ lost: true, connected: false });
    // ...but if the other pad is being used in that same poll, it carries on
    const q = new PadReader();
    q.poll([fakePad({ index: 0, id: 'one' }), fakePad({ index: 1, id: 'two' })]);
    expect(q.poll([null, fakePad({ index: 1, id: 'two', buttons: { [STD.RT]: 1 } })])).toMatchObject({ lost: true, connected: true, plugged: false });
  });

  it('reset (a new battle): buttons already down are held but not new presses', () => {
    const r = new PadReader();
    r.poll([fakePad()]);
    r.reset();
    const p = r.poll([fakePad({ buttons: { [STD.UP]: 1 } })]);
    expect(p.pressed).toEqual([]);
    expect(p.state.held.has('toggle1')).toBe(true);
  });

  it('the state is the snapshot read through the mapping (half tilt, triggers)', () => {
    const r = new PadReader();
    const p = r.poll([fakePad({ axes: [0, -0.5, 0, 0], buttons: { [STD.LT]: 0.5, [STD.RT]: 0.1 } })]);
    expect(p.state.move[1]).toBeGreaterThan(0.4);
    expect([...p.state.held]).toEqual(['fireL']);
  });

  it('issue #65: the raw standard buttons of the pad in use, as a bitmask (A and B have no battle action)', () => {
    const r = new PadReader();
    const p = r.poll([fakePad({ buttons: { [STD.A]: 1, [STD.B]: 1, [STD.RT]: 0.5, [STD.LT]: 0.1 } })]);
    expect(p.buttons).toBe((1 << STD.A) | (1 << STD.B) | (1 << STD.RT));
    expect(r.poll([fakePad()]).buttons).toBe(0);
    expect(r.poll([null]).buttons).toBe(0);
  });

  it('issue #65: an idle poll (no pad, none before) hands back the same at-rest poll, allocating nothing', () => {
    const r = new PadReader();
    const a = r.poll([null, null, null, null]);
    const b = r.poll([null, null, null, null]);
    expect(b).toBe(a);
    expect(b).toMatchObject({ connected: false, buttons: 0, pressed: [], released: [] });
    // a pad showing up afterwards is read as usual
    expect(r.poll([fakePad({ buttons: { [STD.MENU]: 1 } })])).toMatchObject({ connected: true, plugged: true, pressed: ['pause'] });
  });

  it('a new layout (#66): the rebound button drives its new action; what was held under the old one is released', () => {
    const r = new PadReader();
    r.poll([fakePad()]);
    r.poll([fakePad({ buttons: { [STD.X]: 1 } })]);
    r.setLayout({ interact: STD.A, callout: STD.X, pause: STD.MENU });
    // X still down: it is held as callout, not a fresh press; interact lets go
    const p = r.poll([fakePad({ buttons: { [STD.X]: 1 } })]);
    expect(p.pressed).toEqual([]);
    expect(p.released).toEqual(['interact']);
    expect([...p.state.held]).toEqual(['callout']);
    r.poll([fakePad()]);
    expect(r.poll([fakePad({ buttons: { [STD.A]: 1 } })]).pressed).toEqual(['interact']);
  });

  it('names the pad in use', () => {
    const r = new PadReader();
    expect(r.padId).toBe('');
    r.poll([fakePad({ id: 'Pro Controller (STANDARD GAMEPAD Vendor: 057e Product: 2009)' })]);
    expect(r.padId).toBe('Pro Controller (STANDARD GAMEPAD Vendor: 057e Product: 2009)');
  });
});
