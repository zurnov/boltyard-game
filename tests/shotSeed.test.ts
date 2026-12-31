// Issue #138 (weapons T1): every round's spread comes from one per-shot seed shared by the sim
// and the client's FirePredictor, so the tracer or projectile a player sees locally is the shot
// the server fired. Firing no longer draws from the match RNG (world.rng).

import { describe, expect, it } from 'vitest';
import { FirePredictor } from '../src/client/net/FirePredictor';
import { deg2rad } from '../src/shared/math';
import type { InputFrame, Loadout, Vec3 } from '../src/shared/types';
import { emptyInput } from '../src/shared/types';
import type { SimEvent } from '../src/sim/events';
import type { WorldSnapshot } from '../src/sim/World';
import type { World } from '../src/sim/World';
import { loadout, makeArena, place, run, spec, wm } from './helpers';

const SHOOTER = 1;
const TARGET = 2;

function build(weapon: ReturnType<typeof wm>): Loadout {
  return loadout({ chassis: { frame: 'dasher', engine: 'stocker' }, body: { shell: 'keg', batteries: ['cell'] }, weapons: [weapon, null] });
}

const unit = (from: Vec3, to: Vec3): Vec3 => {
  const d: Vec3 = [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
  const l = Math.hypot(d[0], d[1], d[2]);
  return [d[0] / l, d[1] / l, d[2] / l];
};
const angle = (a: Vec3, b: Vec3): number => {
  const la = Math.hypot(...a);
  const lb = Math.hypot(...b);
  return Math.acos(Math.max(-1, Math.min(1, (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / (la * lb))));
};

async function arena(l: Loadout): Promise<World> {
  const w = await makeArena([spec('A', 'red', l), spec('B', 'blue')], 21);
  place(w, SHOOTER, [-30, 0, -20], 90);
  place(w, TARGET, [-8, 0, -18], -90);
  // settle (grounded, upper body on the aim): the predictor's mirror starts from the same state
  run(w, 20, { [SHOOTER]: { aimYaw: deg2rad(90), aimPitch: 0.02 } });
  return w;
}

/**
 * Fire `ticks` ticks on the server world and, one input ahead of each server step, on the
 * client's predictor over a mirror world holding the server's last state (as NetDriver does).
 * Returns the predicted and the server's round directions (hitscan rays and projectile
 * velocities, in firing order).
 */
async function fireBoth(l: Loadout, ticks: number, o: { lag?: number; corruptAt?: number } = {}): Promise<{ predicted: Vec3[]; server: Vec3[] }> {
  const server = await arena(l);
  const mirror = await arena(l);
  const fire = new FirePredictor();
  const predicted: Vec3[] = [];
  const fired: Vec3[] = [];
  const seenPredicted = new Set<number>();
  const seenServer = new Set<number>();
  // snapshots after each input; the client sees the one `lag` inputs old (rounds in flight)
  const snaps: WorldSnapshot[] = [JSON.parse(JSON.stringify(server.snapshot())) as WorldSnapshot];
  const lag = o.lag ?? 0;
  for (let t = 1; t <= ticks; t++) {
    const input: InputFrame = { ...emptyInput(t), aimYaw: deg2rad(90), aimPitch: 0.02, fireL: true };
    // the client: the server's state for the inputs it has applied (ack), then input t
    const ack = Math.max(0, t - 1 - lag);
    mirror.applySnapshot(JSON.parse(JSON.stringify(snaps[ack])) as WorldSnapshot);
    for (const r of mirror.robots) mirror.syncRobotColliders(r);
    mirror.physics.step();
    fire.reconcile(mirror.projectiles, SHOOTER, ack);
    const me = mirror.getRobot(SHOOTER)!;
    fire.resyncBloom(me, Array.from({ length: t - 1 - ack }, (_, k) => ack + 1 + k));
    if (t === o.corruptAt) fire.state(0)!.bloom += 1.5; // as if a round the server refused had been shown
    me.aimYaw = input.aimYaw;
    me.aimPitch = input.aimPitch;
    const ev: SimEvent[] = fire.tick(mirror, me, input, true);
    for (const e of ev) if (e.type === 'shot' && e.robotId === SHOOTER) predicted.push(unit(e.from, e.to));
    for (const p of fire.visibleProjectiles()) {
      if (seenPredicted.has(p.id)) continue;
      seenPredicted.add(p.id);
      predicted.push(p.vel);
    }
    // the server applies input t
    server.step(new Map([[SHOOTER, input]]));
    snaps.push(JSON.parse(JSON.stringify(server.snapshot())) as WorldSnapshot);
    for (const e of server.drainEvents()) if (e.type === 'shot' && e.robotId === SHOOTER) fired.push(unit(e.from, e.to));
    for (const p of server.projectiles) {
      if (seenServer.has(p.id) || p.ownerId !== SHOOTER || p.fuse !== undefined) continue;
      seenServer.add(p.id);
      fired.push(p.vel);
    }
  }
  return { predicted, server: fired };
}

describe('shared per-shot spread seed (issue #138)', () => {
  const cases: [string, ReturnType<typeof wm>][] = [
    ['rivet (rapid)', wm('grip', 'rivet')],
    ['pepper (pellets)', wm('grip', 'pepper')],
    ['stitch (burst)', wm('grip', 'stitch')],
    ['skipper (ricochet)', wm('grip', 'skipper')],
    ['hammer on a Twin', wm('twin', 'hammer')],
    ['piercer (penetrating)', wm('clamp', 'piercer')],
    ['arc (chain)', wm('clamp', 'arc')],
    ['volley (rockets)', wm('clamp', 'volley')],
    ['churn (spin-up)', wm('yoke', 'churn')],
    ['scatterpack (cluster)', wm('yoke', 'scatterpack')],
  ];
  for (const [name, weapon] of cases) {
    it(`the predicted rounds of ${name} go where the server's go`, async () => {
      const { predicted, server } = await fireBoth(build(weapon), 160);
      expect(server.length).toBeGreaterThanOrEqual(2);
      expect(predicted.length).toBe(server.length);
      for (let k = 0; k < server.length; k++) expect(angle(predicted[k]!, server[k]!)).toBeLessThan(1e-6);
    });
  }

  for (const [name, weapon] of [
    ['rivet', wm('grip', 'rivet')],
    ['hammer on a Twin', wm('twin', 'hammer')],
    ['churn', wm('yoke', 'churn')],
  ] as const) {
    it(`with six inputs in flight, the predicted ${name} rounds (and bloom) stay the server's`, async () => {
      const { predicted, server } = await fireBoth(build(weapon), 160, { lag: 6 });
      expect(server.length).toBeGreaterThan(8);
      expect(predicted.length).toBe(server.length);
      for (let k = 0; k < server.length; k++) expect(angle(predicted[k]!, server[k]!)).toBeLessThan(1e-6);
    });
  }

  it('a predicted cone that went wrong (a round the server refused) is put right by the next snapshot', async () => {
    const { predicted, server } = await fireBoth(build(wm('grip', 'rivet')), 120, { lag: 6, corruptAt: 40 });
    expect(predicted.length).toBe(server.length);
    // Rivet fires every 15 ticks; rounds after the corrupted tick (t = 40) must match again
    for (let k = 3; k < server.length; k++) expect(angle(predicted[k]!, server[k]!)).toBeLessThan(1e-6);
  });

  it('a predicted lob shell from a side gun leaves with the server shell\'s velocity', async () => {
    const { predicted, server } = await fireBoth(build(wm('clamp', 'thumper')), 120);
    expect(server.length).toBeGreaterThan(0);
    expect(predicted.length).toBe(server.length);
    for (let k = 0; k < server.length; k++) {
      for (let a = 0; a < 3; a++) expect(predicted[k]![a]).toBeCloseTo(server[k]![a]!, 6);
    }
  });

  it('firing does not draw from the match RNG', async () => {
    const quiet = await arena(build(wm('grip', 'rivet')));
    const shooting = await arena(build(wm('grip', 'pepper')));
    for (let t = 1; t <= 60; t++) {
      quiet.step(new Map([[SHOOTER, { ...emptyInput(t), aimYaw: deg2rad(90) }]]));
      shooting.step(new Map([[SHOOTER, { ...emptyInput(t), aimYaw: deg2rad(90), fireL: true }]]));
    }
    expect(shooting.getRobot(SHOOTER)!.weapons[0]!.shotsFired).toBeGreaterThan(0);
    expect(shooting.rng.state).toBe(quiet.rng.state);
  });
});
