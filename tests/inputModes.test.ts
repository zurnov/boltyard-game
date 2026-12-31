// Issue #61: hold-or-toggle input modes (src/client/inputModes.ts). Key presses and the frame's
// context in, the held flag bits the server receives out (sprint, interact) plus the client-only
// zoom and scoreboard state.

import { describe, expect, it } from 'vitest';
import { ActionModes } from '../src/client/inputModes';
import { defaultAccessPrefs, type AccessPrefs } from '../src/client/profile/accessPrefs';

const modes = (p: Partial<AccessPrefs> = {}): ActionModes => new ActionModes({ ...defaultAccessPrefs(), ...p });

describe('sprint (#61)', () => {
  it('Hold: sprints exactly while Shift is held', () => {
    const m = modes();
    expect(m.sprint(true, true)).toBe(true);
    expect(m.sprint(false, true)).toBe(false);
  });

  it('Toggle: a press starts it, it stays on with Shift up, and a second press stops it', () => {
    const m = modes({ sprint: 'toggle' });
    m.key('sprint', true);
    m.key('sprint', false);
    expect(m.sprint(false, true)).toBe(true);
    expect(m.sprint(false, true)).toBe(true);
    m.key('sprint', true);
    expect(m.sprint(true, true)).toBe(false);
  });

  it('Toggle: stopping cancels it, so moving again walks', () => {
    const m = modes({ sprint: 'toggle' });
    m.key('sprint', true);
    expect(m.sprint(false, true)).toBe(true);
    expect(m.sprint(false, false)).toBe(false);
    expect(m.sprint(false, true)).toBe(false);
  });
});

describe('zoom and scoreboard (#61)', () => {
  it('zoom Toggle (default): V flips it; Hold: zoomed while V is down', () => {
    const t = modes();
    t.key('zoom', true);
    t.key('zoom', false);
    expect(t.zoom).toBe(true);
    t.key('zoom', true);
    expect(t.zoom).toBe(false);
    const h = modes({ zoom: 'hold' });
    h.key('zoom', true);
    expect(h.zoom).toBe(true);
    h.key('zoom', false);
    expect(h.zoom).toBe(false);
  });

  it('the wheel sets zoom in either mode', () => {
    const h = modes({ zoom: 'hold' });
    h.setZoom(true);
    expect(h.zoom).toBe(true);
    h.setZoom(false);
    expect(h.zoom).toBe(false);
  });

  it('scoreboard Hold (default): shown while Tab is down; Toggle: Tab flips it', () => {
    const h = modes();
    h.key('scoreboard', true);
    expect(h.scoreboard).toBe(true);
    h.key('scoreboard', false);
    expect(h.scoreboard).toBe(false);
    const t = modes({ scoreboard: 'toggle' });
    t.key('scoreboard', true);
    t.key('scoreboard', false);
    expect(t.scoreboard).toBe(true);
    t.key('scoreboard', true);
    expect(t.scoreboard).toBe(false);
  });
});

describe('interact (#61)', () => {
  it('Hold: interacts exactly while F is held', () => {
    const m = modes();
    expect(m.interact(true, true)).toBe(true);
    expect(m.interact(false, true)).toBe(false);
  });

  it('Latch: one tap in the zone keeps it held until F is tapped again', () => {
    const m = modes({ interact: 'latch' });
    m.key('interact', true);
    m.key('interact', false);
    for (let i = 0; i < 300; i++) expect(m.interact(false, true)).toBe(true);
    m.key('interact', true);
    expect(m.interact(true, true)).toBe(false);
  });

  it('Latch: leaving the zone, dying or the objective completing (no spot any more) releases it for good', () => {
    const m = modes({ interact: 'latch' });
    m.key('interact', true);
    expect(m.interact(false, true)).toBe(true);
    expect(m.interact(false, false)).toBe(false);
    expect(m.interact(false, true)).toBe(false);
  });

  it('Latch: a tap away from any spot does not wait to latch later', () => {
    const m = modes({ interact: 'latch' });
    m.key('interact', true);
    expect(m.interact(false, false)).toBe(false);
    expect(m.interact(false, true)).toBe(false);
  });
});

describe('release (#61)', () => {
  it('focus loss drops toggles, the latch, the scoreboard and a held zoom; a toggled zoom stays', () => {
    const m = modes({ sprint: 'toggle', scoreboard: 'toggle', interact: 'latch' });
    m.key('sprint', true);
    m.key('scoreboard', true);
    m.key('interact', true);
    m.key('zoom', true);
    m.release();
    expect(m.sprint(false, true)).toBe(false);
    expect(m.scoreboard).toBe(false);
    expect(m.interact(false, true)).toBe(false);
    expect(m.zoom).toBe(true);
    const h = modes({ zoom: 'hold' });
    h.key('zoom', true);
    h.release();
    expect(h.zoom).toBe(false);
  });

  it('a mode change takes effect at once and drops what the old mode held', () => {
    const m = modes({ sprint: 'toggle' });
    m.key('sprint', true);
    m.setModes({ ...defaultAccessPrefs(), sprint: 'hold' });
    expect(m.sprint(false, true)).toBe(false);
    m.setModes({ ...defaultAccessPrefs(), sprint: 'toggle' });
    expect(m.sprint(false, true)).toBe(false);
  });
});
