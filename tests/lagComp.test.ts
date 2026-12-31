// Issue #56: server-side lag compensation for hitscan weapons. The seams: the pose history (a
// pure ring buffer of robot hitbox poses per tick), the rewind-time clamps, the ray against a
// rewound hitbox, and the sim itself firing at a moving target as a lagging shooter saw it.

import { describe, expect, it } from 'vitest';
import { clampViewTick, LAGCOMP_MAX_REWIND_TICKS, LAGCOMP_SLACK_TICKS, RttEstimator, VIEW_INTERP_TICKS } from '../src/shared/lagComp';
import { dirToYawPitch, normalize, sub } from '../src/shared/math';
import { decodeClientMessage, packInput, PROTOCOL_VERSION, unpackInput } from '../src/shared/net/protocol';
import type { Vec3 } from '../src/shared/types';
import { emptyInput } from '../src/shared/types';
import { PoseHistory, rayBox, rewindTarget } from '../src/sim/lagComp';
import { G_MAP, initPhysics, Physics } from '../src/sim/physics';
import { getBarrelFamily, registeredBarrelFamilies } from '../src/sim/weapons';
import { aimOrigin } from '../src/sim/weapons/common';
import { input, loadout, makeArena, place, spec, wm } from './helpers';

describe('PoseHistory: robot hitbox poses per tick', () => {
  const pose = (x: number, yaw = 0) => ({ pos: [x, 0, 2] as [number, number, number], hoverHeight: 0.5, chassisYaw: yaw, upperYaw: yaw + 1 });

  it('gives back the pose recorded at a tick', () => {
    const h = new PoseHistory(2, 8);
    h.record(10, 0, pose(1));
    h.record(10, 1, pose(5));
    expect(h.sample(0, 10)).toEqual(pose(1));
    expect(h.sample(1, 10)).toEqual(pose(5));
  });

  it('interpolates between two ticks: position linearly, yaws the short way round', () => {
    const h = new PoseHistory(1, 8);
    h.record(10, 0, { pos: [0, 0, 0], hoverHeight: 0.5, chassisYaw: 3.0, upperYaw: 0 });
    h.record(11, 0, { pos: [0.25, 0, -0.5], hoverHeight: 0.5, chassisYaw: -3.0, upperYaw: 1 });
    const p = h.sample(0, 10.5)!;
    expect(p.pos[0]).toBeCloseTo(0.125);
    expect(p.pos[2]).toBeCloseTo(-0.25);
    expect(p.upperYaw).toBeCloseTo(0.5);
    // 3.0 → −3.0 is 0.283 rad through ±π, not 6 rad through 0
    expect(Math.abs(Math.abs(p.chassisYaw) - Math.PI)).toBeLessThan(0.01);
  });

  it('knows nothing older than its capacity, never recorded, or not yet recorded', () => {
    const h = new PoseHistory(2, 4);
    for (let t = 1; t <= 10; t++) h.record(t, 0, pose(t));
    expect(h.sample(0, 7)).toEqual(pose(7));
    expect(h.sample(0, 6)).toBeNull(); // overwritten: only ticks 7..10 are kept
    expect(h.sample(0, 6.5)).toBeNull();
    expect(h.sample(0, 11)).toBeNull();
    expect(h.sample(1, 9)).toBeNull(); // slot 1 was never recorded
  });

  it('does not interpolate across a teleport (a spawn or a reset): it takes the nearer sample', () => {
    const h = new PoseHistory(1, 8);
    h.record(10, 0, pose(0));
    h.record(11, 0, pose(40));
    expect(h.sample(0, 10.3)!.pos[0]).toBe(0);
    expect(h.sample(0, 10.7)!.pos[0]).toBe(40);
  });
});

describe('a ray against a rewound hitbox (a yawed box, as the Rapier cuboid it stands in for)', () => {
  it('finds the same hits, distances and normals as Rapier for rays from all round', async () => {
    await initPhysics();
    const phys = new Physics();
    const center: Vec3 = [3, 1.2, -2];
    const half: Vec3 = [0.8, 0.5, 1.1];
    const yaw = 0.7;
    phys.createMapBox(center, half, yaw, { kind: 'prop', index: 0 });
    phys.step();
    let hits = 0;
    let misses = 0;
    for (let i = 0; i < 400; i++) {
      // origins on a ring 6 m out at three heights, aimed near the box with varying offsets
      const a = (i / 400) * Math.PI * 2 * 7;
      const o: Vec3 = [center[0] + Math.cos(a) * 6, center[1] + ((i % 3) - 1) * 1.5, center[2] + Math.sin(a) * 6];
      const aimAt: Vec3 = [center[0] + Math.sin(i * 1.3) * 1.6, center[1] + Math.cos(i * 0.9) * 0.9, center[2] + Math.sin(i * 2.1) * 1.6];
      const d = normalize(sub(aimAt, o));
      const ref = phys.raycast(o, d, 20, G_MAP);
      const got = rayBox(o, d, 20, { center, half, yaw });
      if (!ref) {
        expect(got, `ray ${i}`).toBeNull();
        misses++;
        continue;
      }
      hits++;
      expect(got, `ray ${i}`).not.toBeNull();
      expect(got!.distance).toBeCloseTo(ref.distance, 3);
      for (let k = 0; k < 3; k++) expect(got!.normal[k]).toBeCloseTo(ref.normal[k]!, 3);
    }
    expect(hits).toBeGreaterThan(100);
    expect(misses).toBeGreaterThan(50);
    // out of reach, and starting inside (distance 0, as Rapier's solid casts)
    expect(rayBox([center[0], center[1], center[2] - 10], [0, 0, 1], 5, { center, half, yaw })).toBeNull();
    expect(rayBox(center, [1, 0, 0], 5, { center, half, yaw })!.distance).toBe(0);
    phys.free();
  });
});

describe('the sim fires a lagging shooter\'s hitscan at the target it saw', () => {
  const SPEED = 15; // m/s, past the fastest frame (Scoot 11.5 m/s with Sprinter)

  /**
   * A Dartline (precision hitscan) shooter 20 m from a target crossing at 15 m/s. The shooter
   * tracks the target as its client drew it `lagTicks` ago (every frame aims there and says so
   * in viewTick, unless `claim` is false) and pulls the trigger once. Did the shot hit?
   */
  async function trackAndFire(o: { lagComp: boolean; lagTicks: number; claim?: boolean; seed?: number; jumpAt?: number }): Promise<boolean> {
    const w = await makeArena([spec('A', 'red', loadout({ weapons: [wm('grip', 'dartline'), null] })), spec('B', 'blue')], o.seed ?? 7, { lagCompensation: o.lagComp });
    place(w, 1, [0, 0, -20], 0);
    place(w, 2, [-12, 0, 0], 90);
    const a = w.getRobot(1)!;
    const b = w.getRobot(2)!;
    const bodyAt = new Map<number, Vec3>();
    const note = (): void => void bodyAt.set(w.tick, w.moduleBox(b, 'body').center);
    note();
    for (let i = 0; i < 60; i++) {
      // the target slides along x at SPEED (moved between ticks: no input, no momentum)
      b.pos = [b.pos[0] + SPEED / 60 + (i === o.jumpAt ? 8 : 0), b.pos[1], b.pos[2]];
      b.vel = [0, 0, 0];
      // lag 0: where it is about to be simulated
      const seen = o.lagTicks === 0 ? w.moduleBox(b, 'body').center : bodyAt.get(Math.max(0, w.tick + 1 - o.lagTicks))!;
      const aim = dirToYawPitch(sub(seen, aimOrigin(w, a)));
      const fire = i === 50;
      const f = input({ aimYaw: aim.yaw, aimPitch: aim.pitch, fireL: fire, ...(o.claim === false ? {} : { viewTick: w.tick + 1 - o.lagTicks }) });
      w.step(new Map([[1, f]]));
      note();
      if (fire) {
        const shots = w.drainEvents().filter((e) => e.type === 'shot');
        expect(shots).toHaveLength(1);
        return shots[0]!.type === 'shot' && shots[0]!.hit;
      }
    }
    throw new Error('never fired');
  }

  it('without lag compensation a shot aimed 150 ms behind a 15 m/s target misses (today\'s server)', async () => {
    expect(await trackAndFire({ lagComp: false, lagTicks: 0 })).toBe(true); // aimed where it is: a hit
    expect(await trackAndFire({ lagComp: false, lagTicks: 9 })).toBe(false);
  });

  it('with it, the same shot hits: the target is rewound to the moment the shooter drew', async () => {
    expect(await trackAndFire({ lagComp: true, lagTicks: 9 })).toBe(true);
    expect(await trackAndFire({ lagComp: true, lagTicks: 18 })).toBe(true); // at the cap
  });

  it('a frame without a view tick is not rewound (bots, offline play)', async () => {
    expect(await trackAndFire({ lagComp: true, lagTicks: 9, claim: false })).toBe(false);
  });

  it('beyond the cap the rewind stops at 300 ms, and a shot aimed 500 ms behind misses', async () => {
    expect(await trackAndFire({ lagComp: true, lagTicks: 30 })).toBe(false);
  });

  it('a target that jumped (respawned) after the moment drawn is not rewound to before the jump; one that jumped earlier is', async () => {
    // fired on loop 50 with the view 9 ticks back (loop 42): a jump on loop 46 is after it, on loop 30 before
    expect(await trackAndFire({ lagComp: true, lagTicks: 9, jumpAt: 46 })).toBe(false);
    expect(await trackAndFire({ lagComp: true, lagTicks: 9, jumpAt: 30 })).toBe(true);
  });

  it('exactly the hitscan families are rewound: not projectiles, lobs, clusters, ricochets or flame cones', () => {
    const rewound = registeredBarrelFamilies().filter((f) => getBarrelFamily(f).rewound);
    expect(rewound.sort()).toEqual(['beam', 'burst', 'chain', 'pellets', 'penetrating', 'precision', 'rapid', 'spinup']);
  });

  /** Robot 1 fires `barrel` at a target 15 m off for 30 ticks with view tick now − 9; the events and the end state. */
  async function volley(barrel: string, lagComp: boolean): Promise<string> {
    const w = await makeArena([spec('A', 'red', loadout({ weapons: [wm('grip', barrel), null] })), spec('B', 'blue')], 7, { lagCompensation: lagComp });
    place(w, 1, [0, 0, -15], 0);
    place(w, 2, [0, 0, 0], 90);
    const b = w.getRobot(2)!;
    const out: unknown[] = [];
    for (let i = 0; i < 30; i++) {
      b.pos = [b.pos[0] + SPEED / 60, b.pos[1], b.pos[2]];
      w.step(new Map([[1, input({ aimYaw: 0, aimPitch: -0.12, fireL: true, viewTick: w.tick + 1 - 9 })]]));
      out.push(w.drainEvents());
    }
    out.push(w.snapshot());
    return JSON.stringify(out);
  }

  it('projectiles are not rewound: a lag-compensated world fires them exactly as before', async () => {
    const a = await volley('volley', true);
    expect(a).toContain('projectileSpawned');
    expect(a).toBe(await volley('volley', false));
  });

  it('the same input stream gives the same match (the history is the sim\'s own state)', async () => {
    const a = await volley('rivet', true);
    expect(await volley('rivet', true)).toBe(a);
    expect(a).not.toBe(await volley('rivet', false)); // and the rewind did change something
  });
});

describe('on the wire (protocol 7)', () => {
  it('a frame carries its view tick to 1/100 of a tick; a frame without one stays without', () => {
    const f = unpackInput(packInput({ ...emptyInput(9), fireL: true, viewTick: 1234.5678 }))!;
    expect(f.viewTick).toBe(1234.57);
    expect(f.fireL).toBe(true);
    expect(unpackInput(packInput(emptyInput(9)))!.viewTick).toBeUndefined();
    expect(packInput(emptyInput(9))).toHaveLength(7);
    // nonsense in the view tick slot is no view tick; the rest of the frame still counts
    expect(unpackInput([9, 0, 1, 0, 0, 1, 0, 'x'])).toMatchObject({ moveY: 1, fireL: true });
    expect(unpackInput([9, 0, 1, 0, 0, 1, 0, 'x'])!.viewTick).toBeUndefined();
    expect(unpackInput([9, 0, 1, 0, 0, 1, 0, -5])!.viewTick).toBeUndefined();
    expect(unpackInput([9, 0, 1, 0, 0, 1, 0, 1e12])!.viewTick).toBeUndefined();
    expect(unpackInput([9, 0, 1, 0, 0, 1, 0, 5, 6])).toBeNull();
  });

  it('an input message carries the newest snapshot tick the client has (the server times its round trip with it)', () => {
    expect(PROTOCOL_VERSION).toBe(7);
    expect(decodeClientMessage(JSON.stringify({ t: 'in', f: [], k: 300 }))).toEqual({ t: 'in', f: [], k: 300 });
    expect(decodeClientMessage(JSON.stringify({ t: 'in', f: [], k: 'x' }))).toEqual({ t: 'in', f: [] });
  });
});

describe('rewind-time clamps', () => {
  it('the sim rewinds to the claimed view tick, never into the future and never past the cap', () => {
    expect(LAGCOMP_MAX_REWIND_TICKS).toBe(18); // 300 ms at 60 Hz
    expect(rewindTarget(undefined, 100)).toBeNull();
    expect(rewindTarget(100, 100)).toBeNull(); // drawing the present: nothing to rewind
    expect(rewindTarget(104, 100)).toBeNull(); // a claim from the future is no rewind
    expect(rewindTarget(91.5, 100)).toBe(91.5);
    expect(rewindTarget(82, 100)).toBe(82);
    expect(rewindTarget(40, 100)).toBe(82); // 60 ticks back is clamped to 18
  });

  it('the server clamps a claim on arrival to its measured round trip plus the interpolation delay (and a little slack)', () => {
    expect(VIEW_INTERP_TICKS).toBe(6);
    expect(LAGCOMP_SLACK_TICKS).toBe(3);
    // round trip 3 ticks (50 ms): an honest frame drawn 9 ticks back passes as it is
    expect(clampViewTick(1000 - 9, 1000, 3)).toBe(991);
    // a claim older than 6 + 3 + 3 = 12 ticks back is pulled forward to there
    expect(clampViewTick(1000 - 15, 1000, 3)).toBe(988);
    // a high round trip is still capped at 18 ticks in all
    expect(clampViewTick(900, 1000, 30)).toBe(982);
    // the future is the present; no round trip measured yet: interpolation and slack only
    expect(clampViewTick(1003, 1000, 3)).toBe(1000);
    expect(clampViewTick(980, 1000, null)).toBe(991);
    // no claim, or garbage: no view tick at all
    expect(clampViewTick(undefined, 1000, 3)).toBeUndefined();
    expect(clampViewTick(Number.NaN, 1000, 3)).toBeUndefined();
  });

  it('a claim never goes back past the same client\'s last one: no picking an older moment for one shot', () => {
    expect(clampViewTick(990, 1000, 3, 993.5)).toBe(993.5);
    expect(clampViewTick(995, 1000, 3, 993.5)).toBe(995);
    // the last claim never lifts a claim past the present
    expect(clampViewTick(995, 1000, 3, 1004)).toBe(1000);
  });

  it('the round-trip estimate follows a lasting change but not a single spike, and comes down fast', () => {
    const e = new RttEstimator();
    expect(e.ticks).toBeNull();
    e.add(10);
    expect(e.ticks).toBe(10);
    e.add(40); // one late echo
    expect(e.ticks!).toBeLessThan(13);
    for (let i = 0; i < 120; i++) e.add(20); // two seconds of a slower line
    expect(e.ticks!).toBeCloseTo(20, 0);
    for (let i = 0; i < 10; i++) e.add(5);
    expect(e.ticks!).toBeLessThan(6);
  });
});
