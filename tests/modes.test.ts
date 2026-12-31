// Battery Run, Bomb Squad and the Test Yard range (§2.8): every rule, driven through the
// public World API (robots are teleported; F is held through InputFrames).

import { describe, expect, it } from 'vitest';
import type { Vec3 } from '../src/shared/types';
import { applyDamage } from '../src/sim/damage';
import type { SimEvent } from '../src/sim/events';
import { BATTERY_RETURN_TIME, NEXT_BATTERY_DELAY, type BatteriesMode } from '../src/sim/modes/batteries';
import { BOMB_CARRY_SPEED, BOMB_RETURN_TIME, DEFUSE_TIME, FUSE_TIME, PLANT_TIME, type BombsMode } from '../src/sim/modes/bombs';
import { speedMultiplier } from '../src/sim/movement';
import { DUMMY_RESPAWN } from '../src/sim/modes/range';
import { buildTestYardRoster } from '../src/sim/ai/roster';
import { World } from '../src/sim/World';
import { FIXTURE_SMALL } from './fixtures/smallMap';
import { loadout, run, spec } from './helpers';

// Robots: 1,2 red; 3,4 blue; 5 red and 6 blue stay parked (so a team is not wiped out).
async function modeWorld(mode: string): Promise<World> {
  const w = await World.create({ map: FIXTURE_SMALL, mode, players: [spec('R1', 'red'), spec('R2', 'red'), spec('B1', 'blue'), spec('B2', 'blue'), spec('R3', 'red'), spec('B3', 'blue')], seed: 5 });
  run(w, 60 * 5 + 2); // countdown
  expect(w.mode.phase).toBe('active');
  w.pickups.forEach((p) => {
    p.kind = null;
    p.respawn = 1e9;
  });
  // Park everyone far from every objective.
  tp(w, 1, [-20, 0, -25]);
  tp(w, 2, [-22, 0, -25]);
  tp(w, 3, [20, 0, -25]);
  tp(w, 4, [22, 0, -25]);
  tp(w, 5, [-30, 0, -20]);
  tp(w, 6, [30, 0, -20]);
  w.drainEvents();
  return w;
}
function tp(w: World, id: number, p: Vec3): void {
  const r = w.getRobot(id)!;
  r.pos = [...p] as Vec3;
  r.vel = [0, 0, 0];
  w.syncRobotColliders(r);
}
const kill = (w: World, id: number, by: number | null = null) => applyDamage(w, w.getRobot(id)!, 'body', 1e7, { robotId: by, weaponId: 'test' });
const msgs = (ev: SimEvent[]) => ev.filter((e): e is Extract<SimEvent, { type: 'modeMessage' }> => e.type === 'modeMessage').map((e) => `${e.team}:${e.text}`);

describe('Battery Run', () => {
  const bm = (w: World) => w.mode as unknown as BatteriesMode;

  it('starts with both batteries home and two delivery points', async () => {
    const w = await modeWorld('batteries');
    const s = w.mode.state;
    expect(s.objectiveGoal).toBe(2);
    expect(s.objectives.map((o) => `${o.id}:${o.state}`)).toEqual(['battery-red:home', 'battery-blue:home', 'base-red:idle', 'base-blue:idle']);
    expect(bm(w).battery('red').pos).toEqual(w.map.batteries.red);
    for (const o of s.objectives) {
      expect(o.progress).toBe(0);
      expect(o.pos).toHaveLength(3);
    }
  });

  it('an enemy steals by touching; owners touching their home battery do nothing', async () => {
    const w = await modeWorld('batteries');
    tp(w, 1, w.map.batteries.red);
    run(w, 3);
    expect(bm(w).battery('red').state).toBe('home');
    tp(w, 1, [-20, 0, -25]);
    tp(w, 3, w.map.batteries.red);
    run(w, 2);
    const b = bm(w).battery('red');
    expect(b.state).toBe('carried');
    expect(b.carrierId).toBe(3);
    expect(w.getRobot(3)!.modeData['carrying']).toBe('battery-red');
    expect(msgs(w.drainEvents())).toContain('blue:Battery stolen');
    // The battery follows its carrier.
    tp(w, 3, [10, 0, 0]);
    run(w, 1);
    expect(bm(w).battery('red').pos[0]).toBeCloseTo(10, 0);
  });

  it('delivering at your own stand scores; the next battery appears only after a pause', async () => {
    const w = await modeWorld('batteries');
    tp(w, 3, w.map.batteries.red);
    run(w, 2);
    tp(w, 3, w.map.batteries.blue);
    run(w, 2);
    const b = bm(w).battery('red');
    expect(w.mode.state.objectiveScore.blue).toBe(1);
    expect(w.getRobot(3)!.objectiveActions).toBe(1);
    expect(w.getRobot(3)!.modeData['carrying']).toBeUndefined();
    expect(b.state).toBe('pending');
    expect(b.timer).toBeGreaterThan(NEXT_BATTERY_DELAY - 0.2);
    expect(msgs(w.drainEvents())).toContain('blue:Battery delivered');
    // While pending, nothing can be stolen from the stand.
    tp(w, 4, w.map.batteries.red);
    run(w, 60 * (NEXT_BATTERY_DELAY - 1));
    expect(b.state).toBe('pending');
    run(w, 70);
    expect(b.state).not.toBe('pending');
    expect(b.label).toContain('2');
    expect(msgs(w.drainEvents())).toContain('red:Second battery is up');
    // Robot 4 stood on the stand, so it grabs battery 2 as soon as it appears.
    expect(b.state).toBe('carried');
    expect(b.carrierId).toBe(4);
    expect(w.mode.phase).toBe('active');
  });

  it('two deliveries win the match by objective', async () => {
    const w = await modeWorld('batteries');
    for (let n = 0; n < 2; n++) {
      tp(w, 1, w.map.batteries.blue);
      run(w, 2);
      tp(w, 1, w.map.batteries.red);
      run(w, 2);
      if (n === 0) {
        tp(w, 1, [-20, 0, -25]);
        run(w, 60 * NEXT_BATTERY_DELAY + 5);
      }
    }
    expect(w.mode.state.objectiveScore.red).toBe(2);
    expect(w.mode.phase).toBe('ended');
    expect(w.mode.state.winner).toBe('red');
    expect(w.mode.state.endReason).toBe('batteries delivered');
    expect(w.getRobot(1)!.objectiveActions).toBe(2);
  });

  it('a destroyed carrier drops it; it returns home by itself after 20 s', async () => {
    const w = await modeWorld('batteries');
    tp(w, 3, w.map.batteries.red);
    run(w, 2);
    tp(w, 3, [-10, 0, -20]);
    run(w, 1);
    kill(w, 3, 1);
    run(w, 1);
    const b = bm(w).battery('red');
    expect(b.state).toBe('dropped');
    expect(b.carrierId).toBeNull();
    expect(b.pos[0]).toBeCloseTo(-10, 0);
    expect(b.pos[1]).toBeCloseTo(0, 1); // on the floor
    expect(msgs(w.drainEvents())).toContain('red:Battery dropped');
    run(w, 60 * (BATTERY_RETURN_TIME - 1));
    expect(b.state).toBe('dropped');
    run(w, 70);
    expect(b.state).toBe('home');
    expect(b.pos).toEqual(w.map.batteries.red);
  });

  it('owners return a dropped battery by touching it; thieves pick it up again', async () => {
    const w = await modeWorld('batteries');
    const b = bm(w).battery('red');
    tp(w, 3, w.map.batteries.red);
    run(w, 2);
    tp(w, 3, [-10, 0, -20]);
    run(w, 1);
    kill(w, 3);
    run(w, 1);
    // Thief teammate (4) picks it up again
    tp(w, 4, [-10, 0, -20]);
    run(w, 2);
    expect(b.state).toBe('carried');
    expect(b.carrierId).toBe(4);
    tp(w, 4, [-12, 0, -18]);
    run(w, 1);
    kill(w, 4);
    run(w, 1);
    expect(b.state).toBe('dropped');
    // An owner touches it: instant return + objective action.
    tp(w, 2, [-12, 0, -18]);
    run(w, 2);
    expect(b.state).toBe('home');
    expect(w.getRobot(2)!.objectiveActions).toBe(1);
    expect(msgs(w.drainEvents())).toContain('red:Battery returned');
  });

  it('eliminating the enemy team also wins; timeout is a draw', async () => {
    const w = await modeWorld('batteries');
    kill(w, 3, 1);
    kill(w, 4, 1);
    kill(w, 6, 1);
    run(w, 1);
    expect(w.mode.state.winner).toBe('red');
    expect(w.mode.state.endReason).toBe('elimination');
    const w2 = await modeWorld('batteries');
    tp(w2, 3, w2.map.batteries.red);
    run(w2, 2);
    w2.mode.state.timer = 0.01;
    run(w2, 2);
    expect(w2.mode.state.winner).toBe('draw');
    expect(w2.mode.state.endReason).toBe('time');
  });

  it('assigns bot roles that re-assign as robots die', async () => {
    const w = await World.create({ map: FIXTURE_SMALL, mode: 'batteries', players: [0, 1, 2, 3, 4].map((i) => spec(`R${i}`, 'red')).concat([0, 1, 2, 3, 4].map((i) => spec(`B${i}`, 'blue'))), seed: 2 });
    run(w, 60 * 5 + 2);
    const roles = () => w.aliveRobots('red').map((r) => w.mode.botTask!(w, r).role);
    expect(roles().filter((x) => x === 'defender')).toHaveLength(2);
    expect(roles().filter((x) => x === 'attacker')).toHaveLength(3);
    // Red steals: carrier + escorts.
    tp(w, 1, w.map.batteries.blue);
    run(w, 2);
    expect(w.mode.botTask!(w, w.getRobot(1)!).role).toBe('carrier');
    expect(roles().filter((x) => x === 'escort').length).toBeGreaterThan(0);
    // Blue: chasers go after the thief.
    const blueRoles = w.aliveRobots('blue').map((r) => w.mode.botTask!(w, r));
    expect(blueRoles.filter((t) => t.role === 'chaser' && t.followId === 1).length).toBe(2);
    // Carrier dies: red roles re-assign, blue sends a returner.
    kill(w, 1, 6);
    run(w, 1);
    expect(roles()).not.toContain('carrier');
    expect(w.aliveRobots('blue').map((r) => w.mode.botTask!(w, r).role)).toContain('returner');
  });

  it('mode state is plain JSON and survives a snapshot', async () => {
    const w = await modeWorld('batteries');
    tp(w, 3, w.map.batteries.red);
    run(w, 2);
    const snap = JSON.parse(JSON.stringify(w.snapshot()));
    expect(snap.mode.objectives[0].state).toBe('carried');
    expect(Array.isArray(snap.mode.messages)).toBe(true);
    expect(snap.mode.messages.some((m: { text: string }) => m.text === 'Battery stolen')).toBe(true);
  });
});

describe('Bomb Squad', () => {
  const bm = (w: World) => w.mode as unknown as BombsMode;
  const blueTarget = (w: World) => w.map.bombTargets.blue;
  const redTarget = (w: World) => w.map.bombTargets.red;

  /** Robot 1 carries the red bomb to the blue target. */
  async function carrying(): Promise<World> {
    const w = await modeWorld('bombs');
    tp(w, 1, w.map.bombSpawns.red);
    run(w, 2);
    expect(bm(w).bomb('red').state).toBe('carried');
    tp(w, 1, blueTarget(w));
    run(w, 1);
    return w;
  }

  it('each team picks up only its own bomb', async () => {
    const w = await modeWorld('bombs');
    tp(w, 3, w.map.bombSpawns.red);
    run(w, 3);
    expect(bm(w).bomb('red').state).toBe('home');
    tp(w, 1, w.map.bombSpawns.red);
    run(w, 2);
    expect(bm(w).bomb('red').carrierId).toBe(1);
    expect(msgs(w.drainEvents())).toContain('red:Bomb picked up');
  });

  it('planting needs F held for 3 s inside the target zone; releasing resets', async () => {
    const w = await carrying();
    const b = bm(w).bomb('red');
    run(w, 60 * 2, { 1: { interact: true } });
    expect(b.progress).toBeGreaterThan(0.6);
    expect(bm(w).target('blue').state).toBe('planting');
    run(w, 2);
    expect(b.progress).toBe(0);
    expect(b.state).toBe('carried');
    // Holding outside the zone does nothing.
    tp(w, 1, [blueTarget(w)[0] - 8, 0, blueTarget(w)[2]]);
    run(w, 60 * 4, { 1: { interact: true } });
    expect(b.state).toBe('carried');
    tp(w, 1, blueTarget(w));
    run(w, 60 * PLANT_TIME + 3, { 1: { interact: true } });
    expect(b.state).toBe('planted');
    expect(b.timer).toBeGreaterThan(FUSE_TIME - 0.5);
    expect(b.pos).toEqual(blueTarget(w));
    expect(bm(w).target('blue').state).toBe('armed');
    expect(w.getRobot(1)!.objectiveActions).toBe(1);
    expect(w.getRobot(1)!.modeData['carrying']).toBeUndefined();
    expect(msgs(w.drainEvents())).toContain('red:Bomb planted');
  });

  it('a planted bomb detonates after 40 s and wins', async () => {
    const w = await carrying();
    run(w, 60 * PLANT_TIME + 3, { 1: { interact: true } });
    tp(w, 1, [-20, 0, -25]);
    run(w, 60 * (FUSE_TIME - 1));
    expect(w.mode.phase).toBe('active');
    expect(bm(w).bomb('red').timer).toBeLessThan(1.1);
    run(w, 70);
    expect(w.mode.phase).toBe('ended');
    expect(w.mode.state.winner).toBe('red');
    expect(w.mode.state.endReason).toBe('bomb detonated');
    const ev = w.drainEvents();
    expect(ev.some((e) => e.type === 'explosion' && e.weaponId === 'bomb')).toBe(true);
  });

  it('defusing takes 5 s of F by an enemy of the bomb; release resets; the bomb goes home', async () => {
    const w = await carrying();
    run(w, 60 * PLANT_TIME + 3, { 1: { interact: true } });
    tp(w, 1, [-20, 0, -25]);
    const b = bm(w).bomb('red');
    // The planting team cannot defuse its own bomb.
    tp(w, 2, blueTarget(w));
    run(w, 60, { 2: { interact: true } });
    expect(b.progress).toBe(0);
    tp(w, 2, [-22, 0, -25]);
    tp(w, 3, blueTarget(w));
    run(w, 60 * 3, { 3: { interact: true } });
    expect(b.progress).toBeGreaterThan(0.5);
    expect(bm(w).target('blue').state).toBe('defusing');
    run(w, 2);
    expect(b.progress).toBe(0);
    run(w, 60 * DEFUSE_TIME + 3, { 3: { interact: true } });
    expect(b.state).toBe('home');
    expect(b.pos).toEqual(w.map.bombSpawns.red);
    expect(w.getRobot(3)!.objectiveActions).toBe(1);
    expect(msgs(w.drainEvents())).toContain('blue:Bomb defused');
    expect(w.mode.phase).toBe('active');
  });

  it('both bombs can be live at once; detonating on the same tick is a draw', async () => {
    const w = await carrying();
    tp(w, 3, w.map.bombSpawns.blue);
    run(w, 2);
    tp(w, 3, redTarget(w));
    run(w, 60 * PLANT_TIME + 3, { 1: { interact: true }, 3: { interact: true } });
    expect(bm(w).bomb('red').state).toBe('planted');
    expect(bm(w).bomb('blue').state).toBe('planted');
    bm(w).bomb('blue').timer = bm(w).bomb('red').timer;
    tp(w, 1, [-20, 0, -25]);
    tp(w, 3, [20, 0, -25]);
    run(w, 60 * (FUSE_TIME + 1));
    expect(w.mode.state.winner).toBe('draw');
    expect(w.mode.state.endReason).toBe('both bombs detonated');
  });

  it('a destroyed carrier drops it: teammates pick it up, enemies (or 25 s) send it home', async () => {
    const w = await carrying();
    const b = bm(w).bomb('red');
    tp(w, 1, [0, 0, -14]);
    run(w, 1);
    kill(w, 1, 3);
    run(w, 1);
    expect(b.state).toBe('dropped');
    tp(w, 2, [0, 0, -14]);
    run(w, 2);
    expect(b.carrierId).toBe(2);
    tp(w, 2, [2, 0, -16]);
    run(w, 1);
    kill(w, 2, 3);
    run(w, 1);
    expect(b.state).toBe('dropped');
    expect(w.mode.phase).toBe('active');
    tp(w, 4, [2, 0, -16]);
    run(w, 2);
    expect(b.state).toBe('home');
    expect(w.getRobot(4)!.objectiveActions).toBe(1);
  });

  it('a dropped bomb returns to its spawn after 25 s untouched', async () => {
    const w = await carrying();
    const b = bm(w).bomb('red');
    tp(w, 1, [0, 0, -14]);
    run(w, 1);
    kill(w, 1);
    run(w, 60 * (BOMB_RETURN_TIME + 1));
    expect(b.state).toBe('home');
  });

  it('overtime: the clock cannot end the match while a bomb is planted', async () => {
    const w = await carrying();
    run(w, 60 * PLANT_TIME + 3, { 1: { interact: true } });
    tp(w, 1, [-20, 0, -25]);
    w.mode.state.timer = 0.05;
    run(w, 10);
    expect(w.mode.phase).toBe('active');
    expect(w.mode.state.overtime).toBe(true);
    run(w, 60 * FUSE_TIME);
    expect(w.mode.state.winner).toBe('red');
    expect(w.mode.state.endReason).toBe('bomb detonated');
    // Without a planted bomb the timeout is a draw.
    const w2 = await modeWorld('bombs');
    w2.mode.state.timer = 0.01;
    run(w2, 2);
    expect(w2.mode.state.winner).toBe('draw');
  });

  it('eliminating the enemy team also wins', async () => {
    const w = await carrying();
    kill(w, 3, 1);
    kill(w, 4, 1);
    kill(w, 6, 1);
    run(w, 1);
    expect(w.mode.state.winner).toBe('red');
    expect(w.mode.state.endReason).toBe('elimination');
  });

  it('bot roles: planter for the carrier, a defuser when the enemy bomb is planted', async () => {
    const w = await carrying();
    const t1 = w.mode.botTask!(w, w.getRobot(1)!);
    expect(t1.role).toBe('planter');
    expect(t1.interact).toBe(true);
    run(w, 60 * PLANT_TIME + 3, { 1: { interact: true } });
    const blue = w.aliveRobots('blue').map((r) => w.mode.botTask!(w, r));
    expect(blue.filter((t) => t.role === 'defuser')).toHaveLength(1);
    expect(blue.find((t) => t.role === 'defuser')!.timeLeft).toBeGreaterThan(30);
    const red = w.aliveRobots('red').map((r) => w.mode.botTask!(w, r).role);
    expect(red).toContain('guard');
  });

  // Stage 7 modes follow-up: the defuser used to be "the nearest robot" every tick, so two
  // robots near the bomb traded the role and defuses restarted.
  it('bot roles: the defuser is sticky while defusing; handed over only when it dies or is driven off', async () => {
    const w = await carrying();
    run(w, 60 * PLANT_TIME + 3, { 1: { interact: true } });
    tp(w, 1, [-20, 0, -25]);
    const t = blueTarget(w);
    const defuserOf = () => w.aliveRobots('blue').find((r) => w.mode.botTask!(w, r).role === 'defuser')?.id;
    tp(w, 3, [t[0] + 2, t[1], t[2]]);
    tp(w, 4, [t[0] + 6, t[1], t[2]]);
    run(w, 2);
    expect(defuserOf()).toBe(3);
    // 3 starts the defuse; 4 walks right onto the bomb — the role stays with 3.
    run(w, 30, { 3: { interact: true } });
    tp(w, 4, [t[0], t[1], t[2] + 0.5]);
    run(w, 30, { 3: { interact: true } });
    expect(defuserOf()).toBe(3);
    expect(bm(w).bomb('red').progress).toBeGreaterThan(0.15);
    // Not started yet and someone is only a little closer: still 3.
    run(w, 2);
    tp(w, 4, [t[0] + 1, t[1], t[2]]);
    tp(w, 3, [t[0] + 3, t[1], t[2]]);
    run(w, 2);
    expect(defuserOf()).toBe(3);
    // Driven off (> 12 m): handed over to 4.
    tp(w, 3, [t[0] + 20, t[1], t[2] - 10]);
    run(w, 2);
    expect(defuserOf()).toBe(4);
    // The defuser dies: handed over.
    kill(w, 4);
    run(w, 2);
    expect(defuserOf()).toBe(3);
  });

  // Stage 5 QA round 2: Bomb Squad rounds ended in ~1:00 because nobody held the home target
  // and a planted bomb was rarely defused.
  it('bot roles: the home target is held, the enemy carrier is chased, a planted bomb pulls cover', async () => {
    const w = await modeWorld('bombs');
    // Three alive per team, nothing carried yet: one red robot holds the red target.
    const redTasks = () => w.aliveRobots('red').map((r) => w.mode.botTask!(w, r));
    expect(redTasks().filter((t) => t.role === 'defender' && t.pos && t.pos[0] === redTarget(w)[0] && t.pos[2] === redTarget(w)[2])).toHaveLength(1);
    // Blue picks up its bomb: red sends a chaser after the carrier and keeps a defender home.
    tp(w, 3, w.map.bombSpawns.blue);
    run(w, 2);
    expect(bm(w).bomb('blue').carrierId).toBe(3);
    const chase = redTasks().filter((t) => t.role === 'chaser');
    expect(chase).toHaveLength(1);
    expect(chase[0]!.followId).toBe(3);
    expect(redTasks().some((t) => t.role === 'defender')).toBe(true);
    // Blue plants at the red target: red gets one defuser and a defender covering it.
    tp(w, 3, redTarget(w));
    run(w, 60 * PLANT_TIME + 3, { 3: { interact: true } });
    expect(bm(w).bomb('blue').state).toBe('planted');
    const roles = redTasks().map((t) => t.role);
    expect(roles.filter((r) => r === 'defuser')).toHaveLength(1);
    expect(roles.filter((r) => r === 'defender').length).toBeGreaterThanOrEqual(1);
  });

  it('a bomb carrier is slowed while carrying, and back to full speed after planting', async () => {
    const w = await carrying();
    const r1 = w.getRobot(1)!;
    expect(BOMB_CARRY_SPEED).toBeLessThan(1);
    expect(speedMultiplier(r1)).toBeCloseTo(BOMB_CARRY_SPEED, 5);
    run(w, 60 * PLANT_TIME + 3, { 1: { interact: true } });
    expect(bm(w).bomb('red').state).toBe('planted');
    expect(speedMultiplier(r1)).toBeCloseTo(1, 5);
  });
});

describe('Test Yard range', () => {
  it('dummies never act and are rebuilt after being destroyed; it never ends by elimination', async () => {
    const players = buildTestYardRoster({ human: { name: 'Me', team: 'red', loadout: loadout() } });
    expect(players).toHaveLength(6);
    expect(players.slice(1).every((p) => p.loadout.weapons.every((x) => x === null))).toBe(true);
    const w = await World.create({ map: 'testyard', mode: 'range', players, seed: 1 });
    run(w, 2);
    expect(w.mode.phase).toBe('active');
    const d = w.getRobot(2)!;
    expect(w.mode.canAct(w, d)).toBe(false);
    expect(w.mode.canAct(w, w.getRobot(1)!)).toBe(true);
    for (let id = 2; id <= 6; id++) kill(w, id, 1);
    run(w, 2);
    expect(w.mode.phase).toBe('active');
    expect(d.alive).toBe(false);
    run(w, 60 * DUMMY_RESPAWN + 5);
    expect(d.alive).toBe(true);
    expect(d.modules.body.hp).toBe(d.modules.body.max);
    expect(w.getRobot(1)!.kills).toBe(5);
  });
});
