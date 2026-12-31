// King of the Yard (mode `hold`): every rule, driven through a real World on a tiny hand-made
// map with a hold point (robots are teleported; the world is stepped; w.mode.state is read).

import { describe, expect, it } from 'vitest';
import { span } from '../src/shared/maps/kit';
import type { MapDef } from '../src/shared/maps/types';
import { emptyInput, type Vec3 } from '../src/shared/types';
import { BotController } from '../src/sim/ai/BotBrain';
import { applyDamage } from '../src/sim/damage';
import { canDeployAt, useDevice } from '../src/sim/devices';
import type { SimEvent } from '../src/sim/events';
import { modeFitsMap } from '../src/sim/modes';
import { HOLD_OPEN_DELAY } from '../src/sim/modes/hold';
import { BattleTally } from '../src/sim/tally';
import { World } from '../src/sim/World';
import { loadout, run, spec } from './helpers';
import { CENTRE, holdPinned as hold_, holdWorld, HOLD_YARD, PARK, RADIUS, tp } from './holdYard';

const hold = (w: World) => w.mode.state.objectives.find((o) => o.kind === 'hold')!;
const pts = (w: World) => w.mode.state.objectiveScore;
const exact = (w: World) => w.mode.state.extra['points'] as { red: number; blue: number };
const kill = (w: World, id: number) => applyDamage(w, w.getRobot(id)!, 'body', 1e7, { robotId: null, weaponId: 'test' });
const msgs = (ev: SimEvent[]) => ev.filter((e): e is Extract<SimEvent, { type: 'modeMessage' }> => e.type === 'modeMessage').map((e) => `${e.team}:${e.text}`);

describe('King of the Yard', () => {
  it('is locked for 12 s after the start whistle; nobody scores until it opens', async () => {
    const w = await holdWorld({ open: false });
    const o = hold(w);
    expect(o.state).toBe('locked');
    expect(o.team).toBeNull();
    expect(o.radius).toBe(RADIUS);
    expect(o.pos).toEqual(CENTRE);
    expect(o.timer!).toBeGreaterThan(HOLD_OPEN_DELAY - 0.1);
    expect(o.timer!).toBeLessThanOrEqual(HOLD_OPEN_DELAY);
    expect(w.mode.state.objectiveGoal).toBe(60);
    w.drainEvents();
    // A fast robot alone on the point during the lock gains nothing.
    hold_(w, HOLD_OPEN_DELAY - 0.5, { 1: [2, 0, 0] });
    expect(hold(w).state).toBe('locked');
    expect(hold(w).timer!).toBeCloseTo(0.5, 1);
    expect(pts(w)).toEqual({ red: 0, blue: 0 });
    expect(exact(w).red).toBe(0);
    hold_(w, 1, { 1: [2, 0, 0] });
    expect(hold(w).state).toBe('held');
    expect(hold(w).timer).toBeNull();
    expect(msgs(w.drainEvents())).toContain('null:The point is open');
  });

  it('one team alone on the point holds it and gains 1 point per second', async () => {
    const w = await holdWorld();
    expect(hold(w).state).toBe('empty');
    hold_(w, 10, { 1: [3, 0, 2], 2: [-RADIUS + 0.5, 0, 0] });
    const o = hold(w);
    expect(o.state).toBe('held');
    expect(o.team).toBe('red');
    expect(w.mode.state.extra['onPoint']).toEqual({ red: 2, blue: 0 });
    expect(exact(w).red).toBeCloseTo(10, 5);
    expect(pts(w)).toEqual({ red: 10, blue: 0 });
    expect(o.progress).toBeCloseTo(10 / 60, 5);
    hold_(w, 0.5, { 1: [3, 0, 2] });
    expect(exact(w).red).toBeCloseTo(10.5, 5);
    expect(pts(w).red).toBe(10); // whole points
    expect(msgs(w.drainEvents())).toEqual(['red:Point taken']);
  });

  it('only robots inside the radius and within 2.6 m of its height count', async () => {
    const w = await holdWorld();
    hold_(w, 2, { 1: [RADIUS + 0.3, 0, 0] });
    expect(hold(w).state).toBe('empty');
    expect(pts(w).red).toBe(0);
    hold_(w, 2, { 1: [0, 2.7, 0] }); // hovering over it, too high (no floor there: pinned each tick)
    expect(hold(w).state).toBe('empty');
    expect(pts(w).red).toBe(0);
  });

  it('more robots beat fewer: the bigger team holds it and only it scores', async () => {
    const w = await holdWorld();
    hold_(w, 5, { 1: [2, 0, 0], 2: [-2, 0, 0], 3: [0, 0, 3] });
    expect(hold(w).state).toBe('held');
    expect(hold(w).team).toBe('red');
    expect(w.mode.state.extra['onPoint']).toEqual({ red: 2, blue: 1 });
    expect(exact(w).red).toBeCloseTo(5, 5);
    expect(exact(w).blue).toBe(0);
  });

  it('equal numbers on the point freeze both scores (contested)', async () => {
    const w = await holdWorld();
    hold_(w, 4, { 1: [2, 0, 0] });
    hold_(w, 6, { 1: [2, 0, 0], 3: [-2, 0, 0] });
    expect(hold(w).state).toBe('contested');
    expect(hold(w).team).toBeNull();
    expect(hold(w).progress).toBe(0);
    expect(exact(w).red).toBeCloseTo(4, 5);
    expect(exact(w).blue).toBe(0);
    hold_(w, 3, { 1: [2, 0, 0], 2: [0, 0, 2], 3: [-2, 0, 0], 4: [0, 0, -2] });
    expect(hold(w).state).toBe('contested');
    expect(exact(w).red).toBeCloseTo(4, 5);
    expect(msgs(w.drainEvents())).toEqual(['red:Point taken', 'null:Point contested']);
  });

  it('leaving stops the scoring and keeps the points; points never go down', async () => {
    const w = await holdWorld();
    hold_(w, 7, { 3: [1, 0, 1] });
    expect(pts(w).blue).toBe(7);
    hold_(w, 5, { 3: PARK[3]! });
    expect(hold(w).state).toBe('empty');
    expect(hold(w).team).toBeNull();
    expect(exact(w).blue).toBeCloseTo(7, 5);
    expect(pts(w).blue).toBe(7);
    // Red takes it over; blue's points stay.
    hold_(w, 3, { 1: [1, 0, 1] });
    expect(pts(w)).toEqual({ red: 3, blue: 7 });
    expect(msgs(w.drainEvents())).toEqual(['blue:Point taken', 'blue:Point lost', 'red:Point taken']);
  });

  it('a dead robot on the point does not count', async () => {
    const w = await holdWorld();
    tp(w, 1, [2, 0, 0]);
    tp(w, 3, [-2, 0, 0]);
    kill(w, 1);
    hold_(w, 3, { 3: [-2, 0, 0] });
    expect(w.getRobot(1)!.alive).toBe(false);
    expect(hold(w).state).toBe('held');
    expect(hold(w).team).toBe('blue');
    expect(w.mode.state.extra['onPoint']).toEqual({ red: 0, blue: 1 });
    expect(pts(w).blue).toBe(3);
  });

  it('a flicker at the edge does not spam banners: one message per settled change', async () => {
    const w = await holdWorld();
    for (let i = 0; i < 20; i++) hold_(w, 0.25, { 1: i % 2 ? [RADIUS + 1, 0, 0] : [RADIUS - 1, 0, 0] });
    expect(msgs(w.drainEvents())).toEqual([]);
    hold_(w, 1.5, { 1: [0, 0, 0] });
    expect(msgs(w.drainEvents())).toEqual(['red:Point taken']);
  });

  it('first team to 60 points wins by objective; 30 and 10 to go are announced once', async () => {
    const w = await holdWorld();
    hold_(w, 59.5, { 2: [0, 0, 1] });
    expect(w.mode.phase).toBe('active');
    const ev = msgs(w.drainEvents());
    expect(ev.filter((m) => m === 'red:30 points to go')).toHaveLength(1);
    expect(ev.filter((m) => m === 'red:10 points to go')).toHaveLength(1);
    expect(ev.indexOf('red:30 points to go')).toBeLessThan(ev.indexOf('red:10 points to go'));
    hold_(w, 0.6, { 2: [0, 0, 1] });
    const s = w.mode.state;
    expect(s.phase).toBe('ended');
    expect(s.winner).toBe('red');
    expect(s.endReason).toBe('objective');
    expect(s.objectiveScore.red).toBe(60);
    expect(hold(w).progress).toBe(1);
  });

  it('eliminating the enemy team still wins', async () => {
    const w = await holdWorld();
    hold_(w, 5, { 3: [0, 0, 0] });
    for (const id of [3, 4, 6]) kill(w, id);
    run(w, 2);
    expect(w.mode.state.phase).toBe('ended');
    expect(w.mode.state.winner).toBe('red');
    expect(w.mode.state.endReason).toBe('elimination');
  });

  it('at time-out the team with more points wins; equal points is a draw', async () => {
    const w = await holdWorld();
    hold_(w, 5, { 3: [0, 0, 0] });
    hold_(w, 3, { 3: PARK[3]!, 1: [0, 0, 0] });
    w.mode.state.timer = 1 / 60;
    run(w, 2);
    expect(w.mode.state.phase).toBe('ended');
    expect(w.mode.state.winner).toBe('blue');
    expect(w.mode.state.endReason).toBe('time');

    const d = await holdWorld();
    hold_(d, 4, { 3: [0, 0, 0] });
    hold_(d, 4, { 3: PARK[3]!, 1: [0, 0, 0] });
    tp(d, 1, PARK[1]!);
    d.mode.state.timer = 1 / 60;
    run(d, 2);
    expect(d.mode.state.objectiveScore).toEqual({ red: 4, blue: 4 });
    expect(d.mode.state.phase).toBe('ended');
    expect(d.mode.state.winner).toBe('draw');
    expect(d.mode.state.endReason).toBe('time');
  });
  it('no device can be deployed on the point (radius + 1 m), but one can just outside it', async () => {
    const w = await holdWorld();
    expect(canDeployAt(w, [0, 0.02, 0])).toBe(false);
    expect(canDeployAt(w, [RADIUS + 0.9, 0.02, 0])).toBe(false);
    expect(canDeployAt(w, [0, 0.02, -(RADIUS + 0.9)])).toBe(false);
    expect(canDeployAt(w, [RADIUS + 1.2, 0.02, 0])).toBe(true);
    expect(canDeployAt(w, [-20, 0.02, 10])).toBe(true);
    // Through a robot: a mine dropped on the point is refused (no energy spent); just outside it works.
    const m = await World.create({ map: HOLD_YARD, mode: 'hold', players: [spec('R', 'red', loadout({ devices: ['mine', 'ping'] })), spec('B', 'blue')], seed: 3 });
    run(m, 60 * 5 + 1);
    const r = m.getRobot(1)!;
    tp(m, 1, [3, 0, 0]);
    run(m, 1);
    expect(useDevice(m, r, 0)).toBe(false);
    expect(m.devices).toHaveLength(0);
    expect(r.energy).toBe(r.stats.energyCapacity);
    tp(m, 1, [RADIUS + 2, 0, 0]);
    run(m, 1);
    expect(useDevice(m, r, 0)).toBe(true);
    expect(m.devices).toHaveLength(1);
  });
  it("issue #81: each robot's time on the point, points scored there and captures reach its BattleTally", async () => {
    const w = await holdWorld();
    const t1 = new BattleTally();
    const t3 = new BattleTally();
    const phase = (seconds: number, pinned: Record<number, Vec3>): void => {
      hold_(w, seconds, pinned);
      const ev = w.drainEvents();
      t1.feed(ev, 1);
      t3.feed(ev, 3);
    };
    const facts = (t: BattleTally) => ({ seconds: t.pointSeconds, points: t.pointScore, captures: t.pointCaptures });
    phase(4, { 1: [2, 0, 0] }); // red 1 alone: takes it and scores 4
    phase(6, { 1: [2, 0, 0], 3: [-2, 0, 0] }); // contested: both stand on it, nobody scores
    expect(facts(t1)).toEqual({ seconds: 10, points: 4, captures: 1 });
    expect(facts(t3)).toEqual({ seconds: 6, points: 0, captures: 0 });
    phase(3, { 1: PARK[1]!, 3: [-2, 0, 0] }); // blue 3 alone: takes it
    phase(2, { 1: [2, 0, 0], 2: [0, 0, 2], 3: [-2, 0, 0] }); // red 1 and 2 outnumber it: red takes it back
    expect(facts(t1)).toEqual({ seconds: 12, points: 6, captures: 2 });
    expect(facts(t3)).toEqual({ seconds: 11, points: 3, captures: 1 });
    expect(pts(w)).toEqual({ red: 6, blue: 3 });
  });

  it('the mode state is plain JSON and survives a snapshot round trip', async () => {
    const w = await holdWorld();
    hold_(w, 5, { 1: [1, 0, 0], 3: [-1, 0, 0], 4: [0, 0, 2] });
    const st = w.mode.state;
    expect(JSON.parse(JSON.stringify(st))).toEqual(st);
    const snap = JSON.parse(JSON.stringify(w.snapshot()));
    hold_(w, 3, { 1: [1, 0, 0], 3: PARK[3]!, 4: PARK[4]! });
    expect(pts(w)).toEqual({ red: 3, blue: 5 });
    w.applySnapshot(snap);
    expect(w.mode.state).toEqual(snap.mode);
    expect(hold(w).state).toBe('held');
    expect(hold(w).team).toBe('blue');
    expect(hold(w).radius).toBe(RADIUS);
    expect(exact(w).blue).toBeCloseTo(5, 5);
    // ...and it plays on from there.
    hold_(w, 2, { 1: PARK[1]!, 3: [-1, 0, 0], 4: PARK[4]! });
    expect(pts(w)).toEqual({ red: 0, blue: 7 });
  });
  it('needs a map with a hold point: World.create refuses it elsewhere, and modeFitsMap says so', async () => {
    const bare: MapDef = { ...HOLD_YARD, id: 'holdyard-bare', holdPoint: undefined };
    await expect(World.create({ map: bare, mode: 'hold', players: [spec('R', 'red'), spec('B', 'blue')], seed: 1 })).rejects.toThrow(/hold point/);
    expect(modeFitsMap('hold', bare)).toBe(false);
    expect(modeFitsMap('hold', HOLD_YARD)).toBe(true);
    for (const id of ['tdm', 'batteries', 'bombs']) expect(modeFitsMap(id, bare)).toBe(true);
    expect(modeFitsMap('no-such-mode', HOLD_YARD)).toBe(false);
    // Other modes still run on a map without a point.
    const w = await World.create({ map: bare, mode: 'tdm', players: [spec('R', 'red'), spec('B', 'blue')], seed: 1 });
    w.dispose();
  });
});

describe('King of the Yard bots', () => {
  /** HOLD_YARD with blue shut in a pen at its end (6 m walls): red has nothing to do but the point. */
  const PEN: MapDef = { ...HOLD_YARD, id: 'holdpen', primitives: [...HOLD_YARD.primitives, span(22, 23, -12, 12, 6, 'wall'), span(22, 30, -12, -11, 6, 'wall'), span(22, 30, 11, 12, 6, 'wall')] };

  /** Steps bots for n seconds; robots for which `idle` is true get no input. */
  function play(w: World, bots: BotController, seconds: number, idle: (id: number) => boolean): void {
    for (let i = 0; i < seconds * 60; i++) {
      const m = bots.computeInputs(w);
      for (const id of [...m.keys()]) if (idle(id)) m.set(id, emptyInput());
      w.step(m);
      w.drainEvents();
    }
  }
  const onPoint = (w: World, team: 'red' | 'blue') => w.robots.filter((r) => r.alive && r.team === team && Math.hypot(r.pos[0] - hold(w).pos[0], r.pos[2] - hold(w).pos[2]) <= hold(w).radius! && Math.abs(r.pos[1] - hold(w).pos[1]) < 2.6);

  it('a bot team with nothing else to do goes onto the point and spreads out on it', async () => {
    const players = [...[1, 2, 3, 4, 5].map((i) => spec(`R${i}`, 'red')), spec('B1', 'blue')];
    const w = await World.create({ map: PEN, mode: 'hold', players, seed: 11 });
    const bots = BotController.forWorld(w);
    play(w, bots, 5 + HOLD_OPEN_DELAY + 8, (id) => w.getRobot(id)!.team === 'blue');
    const reds = onPoint(w, 'red');
    expect(reds.length).toBeGreaterThanOrEqual(4);
    expect(hold(w).team).toBe('red');
    expect(pts(w).red).toBeGreaterThan(0);
    // Spread out, not stacked on the centre.
    const c = hold(w).pos;
    const d = reds.map((r) => Math.hypot(r.pos[0] - c[0], r.pos[2] - c[2]));
    expect(d.filter((x) => x < 1.5).length).toBeLessThanOrEqual(1);
    // Each robot's nearest teammate on the point is a few metres away on average (robots are 1.8 m wide).
    const nearest = reds.map((a) => Math.min(...reds.filter((b) => b !== a).map((b) => Math.hypot(a.pos[0] - b.pos[0], a.pos[2] - b.pos[2]))));
    expect(nearest.reduce((x, y) => x + y, 0) / nearest.length).toBeGreaterThanOrEqual(2.5);
    expect(Math.min(...nearest)).toBeGreaterThan(1.2);
    w.dispose();
  });

  it('roles: two overlook a perch while five live; they come down when outnumbered; near the end everyone holds the point', async () => {
    const players = [...[1, 2, 3, 4, 5].map((i) => spec(`R${i}`, 'red')), ...[1, 2, 3, 4, 5].map((i) => spec(`B${i}`, 'blue'))];
    const w = await World.create({ map: 'frostworks2', mode: 'hold', players, seed: 4 });
    run(w, 60 * (5 + HOLD_OPEN_DELAY) + 2);
    expect(hold(w).state).toBe('empty');
    const o = hold(w);
    const R = o.radius!;
    const inCircle = (p: Vec3 | null) => !!p && Math.hypot(p[0] - o.pos[0], p[2] - o.pos[2]) < R - 1 && Math.abs(p[1] - o.pos[1]) < 0.5;
    const tasks = () => w.robots.filter((r) => r.team === 'red' && r.alive).map((r) => w.mode.botTask!(w, r));
    let t = tasks();
    const guards = t.filter((x) => x.role === 'guard');
    expect(guards).toHaveLength(2);
    for (const g of guards) expect(w.map.perches!.some((p) => p[0] === g.pos![0] && p[1] === g.pos![1] && p[2] === g.pos![2])).toBe(true);
    const holders = t.filter((x) => x.role !== 'guard');
    expect(holders).toHaveLength(3);
    for (const h of holders) expect(inCircle(h.pos), JSON.stringify(h)).toBe(true);
    expect(new Set(holders.map((h) => h.pos!.join())).size).toBe(3); // each on its own spot
    // Outnumbered on the point: the overlookers come down.
    tp(w, 6, o.pos);
    tp(w, 7, [o.pos[0] + 2, o.pos[1], o.pos[2]]);
    tp(w, 1, [o.pos[0] - 2, o.pos[1], o.pos[2]]);
    run(w, 1);
    expect(w.mode.state.extra['onPoint']).toEqual({ red: 1, blue: 2 });
    t = tasks();
    expect(t.filter((x) => x.role === 'guard')).toHaveLength(0);
    for (const x of t) expect(inCircle(x.pos)).toBe(true);
    // The enemy is close to winning: everyone alive onto the point and stays (leashed defenders).
    for (const id of [6, 7, 1]) tp(w, id, w.map.spawns[w.getRobot(id)!.team][0]!);
    run(w, 60 * 6);
    exact(w).blue = 50;
    run(w, 1);
    t = tasks();
    expect(t.map((x) => x.role)).toEqual(['defender', 'defender', 'defender', 'defender', 'defender']);
    for (const x of t) expect(inCircle(x.pos)).toBe(true);
    w.dispose();
  });
});
