// The music's step clock (issue #62, src/client/audio/sequencer.ts): it schedules sixteenth
// notes a little ahead of the audio clock from a repeating timer. Held (the game muted in the
// background), it schedules nothing; released, it starts cleanly at a bar with no burst of the
// notes it missed. Driven here by a fake audio clock and fake timers (a background tab's timers
// fire about once a second).

import { describe, expect, it } from 'vitest';
import { Sequencer, type Timers } from '../src/client/audio/sequencer';

function rig() {
  let clock = 10;
  const live = new Set<() => void>();
  const timers: Timers = {
    every(fn) {
      live.add(fn);
      return () => live.delete(fn);
    },
  };
  const steps: { step: number; time: number; at: number }[] = [];
  const seq = new Sequencer(() => clock, timers, (step, time) => steps.push({ step, time, at: clock }));
  /** Moves the clock to `until`, firing the timers every `tickMs`. */
  const run = (until: number, tickMs = 60): void => {
    while (clock < until - 1e-9) {
      clock = Math.min(until, clock + tickMs / 1000);
      for (const fn of [...live]) fn();
    }
  };
  return { seq, steps, run, live, now: () => clock, set: (t: number) => (clock = t) };
}

// 120 bpm: a sixteenth is 0.125 s, a bar (16 steps) 2 s
const S16 = 0.125;

describe('Sequencer', () => {
  it('schedules the steps a quarter second ahead, evenly spaced, never in the past', () => {
    const r = rig();
    r.seq.start(120);
    // at 10.0: steps at 10.1 and 10.225 (the next, 10.35, is past the 0.25 s look-ahead)
    expect(r.steps.length).toBe(2);
    expect(r.steps[0]!.time).toBeCloseTo(10.1, 9);
    expect(r.steps[1]!.time).toBeCloseTo(10.225, 9);
    r.run(14);
    for (let i = 1; i < r.steps.length; i++) expect(r.steps[i]!.time - r.steps[i - 1]!.time).toBeCloseTo(S16, 9);
    for (const s of r.steps) expect(s.time).toBeGreaterThanOrEqual(s.at);
    expect(r.steps.map((s) => s.step)).toEqual(r.steps.map((_, i) => i));
  });

  it('held, it schedules nothing and stops its timer', () => {
    const r = rig();
    r.seq.start(120);
    r.run(11);
    r.seq.setHeld(true);
    const n = r.steps.length;
    r.run(40, 1000);
    expect(r.steps.length).toBe(n);
    expect(r.live.size).toBe(0);
  });

  it('released after 30 s, it starts at the next bar from now, with no burst of missed notes', () => {
    const r = rig();
    r.seq.start(120);
    r.run(11.3); // steps 0–11 are scheduled (11.475 < 11.55); step 12 would be next
    r.seq.setHeld(true);
    r.run(41.3, 1000);
    const n = r.steps.length;
    r.seq.setHeld(false);
    const fresh = r.steps.slice(n);
    // the next bar: step 16, a tenth of a second from now
    expect(fresh[0]!.step).toBe(16);
    expect(fresh[0]!.time).toBeCloseTo(41.4, 9);
    expect(fresh.length).toBe(2);
    r.run(43);
    for (const s of r.steps.slice(n)) expect(s.time).toBeGreaterThanOrEqual(s.at);
  });

  it('with the background look-ahead, once-a-second timers leave no gaps', () => {
    const r = rig();
    r.seq.start(120);
    r.seq.setLookAhead(1.5);
    r.run(30, 1000);
    for (let i = 1; i < r.steps.length; i++) expect(r.steps[i]!.time - r.steps[i - 1]!.time).toBeCloseTo(S16, 9);
    expect(r.steps.at(-1)!.time).toBeGreaterThan(30);
  });

  it('a timer that comes far too late restarts at the next bar instead of playing late notes', () => {
    const r = rig();
    r.seq.start(120);
    r.run(10.5); // steps 0–5 are scheduled (10.725 < 10.75)
    const n = r.steps.length;
    r.set(13.2); // 2.7 s without a tick
    r.run(13.26);
    const fresh = r.steps.slice(n);
    expect(fresh[0]!.step).toBe(16);
    expect(fresh[0]!.time).toBeCloseTo(13.26 + 0.05, 9);
    for (const s of fresh) expect(s.time).toBeGreaterThanOrEqual(s.at);
  });

  it('stop ends the timer; start begins again at step 0', () => {
    const r = rig();
    r.seq.start(120);
    r.run(12);
    r.seq.stop();
    expect(r.live.size).toBe(0);
    const n = r.steps.length;
    r.run(13);
    expect(r.steps.length).toBe(n);
    r.seq.start(88);
    expect(r.steps[n]!.step).toBe(0);
    expect(r.live.size).toBe(1);
  });

  it('a track started while held waits for the release', () => {
    const r = rig();
    r.seq.setHeld(true);
    r.seq.start(120);
    expect(r.steps.length).toBe(0);
    expect(r.live.size).toBe(0);
    r.run(15, 1000);
    r.seq.setHeld(false);
    expect(r.steps[0]!.step).toBe(0);
    expect(r.steps[0]!.time).toBeCloseTo(15.1, 9);
  });
});
