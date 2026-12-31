// Issue #65: the pad → menu-intent mapper (src/client/ui/nav/menuPad.ts). Pure: each frame the
// raw buttons of the pad in use (padReader.ts `buttons`), its deadzoned sticks and the time go in;
// what the menus should do comes out through a sink: move focus (with auto-repeat), confirm, back,
// switch tabs, scroll, orbit the 3D view.

import { describe, expect, it } from 'vitest';
import { STD } from '../src/client/padMapping';
import { MenuPadMapper, MOVE_REPEAT_DELAY_MS, MOVE_REPEAT_MS, type MenuIntent } from '../src/client/ui/nav/menuPad';

const bit = (...b: number[]): number => b.reduce((m, i) => m | (1 << i), 0);

function rig() {
  const intents: MenuIntent[] = [];
  let scrolled = 0;
  const orbits: [number, number][] = [];
  const m = new MenuPadMapper({ intent: (i) => intents.push(i), scroll: (px) => (scrolled += px), orbit: (x, y) => orbits.push([x, y]) });
  let now = 1000;
  /** One frame `ms` after the last. */
  const step = (buttons: number, move: [number, number] = [0, 0], look: [number, number] = [0, 0], ms = 16) => {
    now += ms;
    m.update(buttons, move, look, now, ms / 1000);
  };
  return { m, intents, orbits, step, scrolled: () => scrolled, take: () => intents.splice(0) };
}

describe('pad → menu intents (#65)', () => {
  it('A confirms and B goes back, once per press', () => {
    const r = rig();
    r.step(0);
    r.step(bit(STD.A));
    r.step(bit(STD.A));
    r.step(0);
    r.step(bit(STD.B));
    r.step(bit(STD.A, STD.B));
    expect(r.take()).toEqual(['confirm', 'back', 'confirm']);
  });

  it('LB / RB switch tabs; Menu, View, X and Y ask for nothing here', () => {
    const r = rig();
    r.step(bit(STD.LB));
    r.step(0);
    r.step(bit(STD.RB));
    r.step(0);
    r.step(bit(STD.MENU, STD.VIEW, STD.X, STD.Y));
    expect(r.take()).toEqual(['tabPrev', 'tabNext']);
  });

  it('a held D-pad direction moves at once, again after the repeat delay, then at the repeat rate', () => {
    const r = rig();
    expect(MOVE_REPEAT_DELAY_MS).toBe(400);
    expect(MOVE_REPEAT_MS).toBe(100);
    r.step(bit(STD.DOWN), [0, 0], [0, 0], 0);
    expect(r.take()).toEqual(['down']);
    r.step(bit(STD.DOWN), [0, 0], [0, 0], 399);
    expect(r.take()).toEqual([]);
    r.step(bit(STD.DOWN), [0, 0], [0, 0], 1);
    expect(r.take()).toEqual(['down']);
    r.step(bit(STD.DOWN), [0, 0], [0, 0], 100);
    r.step(bit(STD.DOWN), [0, 0], [0, 0], 100);
    expect(r.take()).toEqual(['down', 'down']);
    // a long stall never fires a burst: one move, then the rate again
    r.step(bit(STD.DOWN), [0, 0], [0, 0], 1000);
    expect(r.take()).toEqual(['down']);
    r.step(bit(STD.DOWN), [0, 0], [0, 0], 50);
    expect(r.take()).toEqual([]);
  });

  it('changing direction moves at once and starts the delay again; letting go stops', () => {
    const r = rig();
    r.step(bit(STD.DOWN));
    r.step(bit(STD.RIGHT), [0, 0], [0, 0], 300);
    r.step(bit(STD.RIGHT), [0, 0], [0, 0], 300);
    expect(r.take()).toEqual(['down', 'right']);
    r.step(0);
    r.step(0, [0, 0], [0, 0], 1000);
    expect(r.take()).toEqual([]);
    r.step(bit(STD.UP));
    r.step(bit(STD.LEFT));
    expect(r.take()).toEqual(['up', 'left']);
  });

  it('the left stick: pushed past half it is a direction (forward is up), it lets go below 0.3', () => {
    const r = rig();
    r.step(0, [0, 0.4]);
    expect(r.take()).toEqual([]);
    r.step(0, [0, 0.6]);
    expect(r.take()).toEqual(['up']);
    r.step(0, [0, 0.35], [0, 0], 400);
    expect(r.take()).toEqual(['up']); // still held: repeats
    r.step(0, [0, 0.25]);
    r.step(0, [0, 0.6]);
    expect(r.take()).toEqual(['up']); // let go and pushed again
    r.step(0, [0, 0]);
    r.step(0, [-0.7, -0.3]);
    r.step(0, [0, 0]);
    r.step(0, [0.2, -0.7]);
    expect(r.take()).toEqual(['left', 'down']); // the dominant axis
  });

  it('a stick on the diagonal does not flicker between two directions', () => {
    const r = rig();
    r.step(0, [0.5, 0.45]);
    r.step(0, [0.45, 0.5]); // the other axis only just ahead: still right
    r.step(0, [0.4, 0.55]); // well ahead: up
    expect(r.take()).toEqual(['right', 'up']);
  });

  it('after reset, buttons and directions already held do nothing until let go', () => {
    const r = rig();
    r.step(bit(STD.A));
    r.take();
    r.m.reset();
    r.step(bit(STD.A, STD.DOWN, STD.RT));
    r.step(bit(STD.A, STD.DOWN, STD.RT), [0, 0], [0, 0], 1000);
    expect(r.take()).toEqual([]);
    expect(r.scrolled()).toBe(0);
    r.step(0);
    r.step(bit(STD.A, STD.DOWN));
    expect(r.take()).toEqual(['confirm', 'down']);
  });

  it('RT scrolls down and LT up while held, by the frame time', () => {
    const r = rig();
    for (let i = 0; i < 10; i++) r.step(bit(STD.RT), [0, 0], [0, 0], 50);
    const down = r.scrolled();
    expect(down).toBeGreaterThan(300);
    expect(down).toBeLessThan(1500);
    for (let i = 0; i < 10; i++) r.step(bit(STD.LT), [0, 0], [0, 0], 50);
    expect(r.scrolled()).toBeCloseTo(0, 6);
    expect(r.take()).toEqual([]);
  });

  it('the right stick orbits the 3D view in proportion to the frame time; at rest nothing', () => {
    const r = rig();
    r.step(0, [0, 0], [0, 0]);
    expect(r.orbits).toEqual([]);
    r.step(0, [0, 0], [1, 0], 100);
    r.step(0, [0, 0], [1, 0], 200);
    expect(r.orbits).toHaveLength(2);
    expect(r.orbits[1]![0]).toBeCloseTo(r.orbits[0]![0] * 2, 6);
    expect(r.orbits[0]![0]).toBeGreaterThan(0);
    expect(r.orbits[0]![1]).toBe(0);
  });
});
