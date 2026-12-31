// Issue #89: robots and shots on terrain, through the sim's public loop (World.step). The
// controller climbs to MAX_SLOPE_DEG (35°): the 20° hill and the 32° bank of Terrain Lab are
// climbable, its 40° mesa is not (nav, tests/terrainNav.test.ts, keeps to 30°, so it never asks
// for a climb the robot cannot make). Uphill is slower (slopeSpeedFactor, the controller's own). The kill
// planes sit below the lowest ground, so deep terrain is not "out of the world".

import { describe, expect, it } from 'vitest';
import { span } from '../src/shared/maps/kit';
import { bakeTerrain, slopeSpeedFactor, snapToTerrain, terrainHeightAt } from '../src/shared/maps/terrain';
import { TERRAINLAB } from '../src/shared/maps/terrainlab';
import type { MapDef } from '../src/shared/maps/types';
import type { Vec3 } from '../src/shared/types';
import { spawnProjectile } from '../src/sim/projectiles';
import { firePenetratingRay } from '../src/sim/weapons/common';
import { World } from '../src/sim/World';
import { TERRAIN_SLOPE } from './fixtures/terrainSlope';
import { loadout, place, run, spec, wm } from './helpers';

async function worldOn(map: MapDef): Promise<World> {
  const w = await World.create({ map, mode: 'tdm', players: [spec('A', 'red'), spec('B', 'blue')], seed: 3 });
  w.mode.state.phase = 'active';
  w.mode.state.timer = 300;
  w.pickups.forEach((p) => {
    p.kind = null;
    p.respawn = 1e9;
  });
  w.drainEvents();
  return w;
}

const lab = bakeTerrain(TERRAINLAB.terrain!);
const onLab = (x: number, z: number): Vec3 => [x, terrainHeightAt(lab, x, z), z];

/** Drive robot 1 forward (yaw degrees) for up to `ticks`, stopping early when `until` holds; returns its positions. */
function drive(w: World, yaw: number, ticks: number, until: (p: Vec3) => boolean = () => false): Vec3[] {
  const out: Vec3[] = [];
  for (let n = 0; n < ticks; n++) {
    run(w, 1, { 1: { moveY: 1, aimYaw: (yaw * Math.PI) / 180 } });
    const p = w.getRobot(1)!.pos;
    out.push([...p] as Vec3);
    if (until(p)) break;
  }
  return out;
}

describe('robots on terrain', () => {
  it('drive up the 20° hill onto its plateau', async () => {
    const w = await worldOn(TERRAINLAB);
    place(w, 2, onLab(50, 30), -90);
    place(w, 1, onLab(-32, -28), 90);
    const path = drive(w, 90, 600, (p) => p[0] > -4);
    const end = path[path.length - 1]!;
    expect(end[0]).toBeGreaterThan(-4);
    expect(end[1]).toBeCloseTo(6, 0);
    w.dispose();
  });

  it('climb the 32° bank (the controller allows 35°; nav keeps off it)', async () => {
    const w = await worldOn(TERRAINLAB);
    place(w, 2, onLab(50, 30), -90);
    place(w, 1, onLab(-6, 10), 0);
    const path = drive(w, 0, 600, (p) => p[2] > 30);
    expect(path[path.length - 1]![1]).toBeGreaterThan(8.5);
    w.dispose();
  });

  it('cannot climb the 40° cliffs of the mesa', async () => {
    const w = await worldOn(TERRAINLAB);
    place(w, 2, onLab(50, 30), -90);
    place(w, 1, onLab(-20, 0.5), 90);
    const path = drive(w, 90, 300);
    expect(Math.max(...path.map((p) => p[1]))).toBeLessThan(2);
    expect(path[path.length - 1]![0]).toBeLessThan(-7.5);
    w.dispose();
  });

  it('stay where they are left on the 32° bank (ground up to 40° holds a robot)', async () => {
    const w = await worldOn(TERRAINLAB);
    place(w, 2, onLab(50, 30), -90);
    place(w, 1, onLab(-6, 20), 0);
    run(w, 120, { 1: {} });
    const end = w.getRobot(1)!.pos;
    expect(end[0]).toBeCloseTo(-6, 3);
    expect(end[2]).toBeCloseTo(20, 3);
    expect(w.getRobot(1)!.grounded).toBe(true);
    w.dispose();
  });

  it('slide down the 40° cliffs when left on them', async () => {
    const w = await worldOn(TERRAINLAB);
    place(w, 2, onLab(50, 30), -90);
    const start = onLab(7.5, 0.5);
    place(w, 1, start, 90);
    run(w, 180, { 1: {} });
    const end = w.getRobot(1)!.pos;
    expect(end[1]).toBeLessThan(start[1] - 1);
    expect(end[0]).toBeGreaterThan(start[0] + 1);
    w.dispose();
  });

  it('drive up terrain at cos² of their level speed across the ground (slope policy), down it at full speed', async () => {
    const w = await worldOn(TERRAIN_SLOPE);
    place(w, 2, [25, 6, 6], -90);
    place(w, 1, [-28, 0, 0.5], 90);
    const path = drive(w, 90, 900, (p) => p[0] > 20);
    const speedAt = (x: number): number => {
      const i = path.findIndex((p) => p[0] > x);
      const a = path[i - 30]!;
      const b = path[i]!;
      return Math.hypot(b[0] - a[0], b[2] - a[2]) / (30 / 60);
    };
    const level = speedAt(-4);
    const up = speedAt(10);
    // grade 3/8: cos² = 64/73 = 0.877
    expect(Math.abs(up / level - slopeSpeedFactor(0.375))).toBeLessThan(0.01);
    // back down the slope: no faster and no slower than on the level
    const back = drive(w, -90, 900, (p) => p[0] < -20);
    const i = back.findIndex((p) => p[0] < 6);
    const down = Math.hypot(back[i]![0] - back[i - 30]![0], back[i]![2] - back[i - 30]![2]) / 0.5;
    expect(down / level).toBeGreaterThan(0.95);
    expect(down / level).toBeLessThan(1.05);
    w.dispose();
  });
});

// Issue #156: the character controller no longer sees the terrain (the sim stands robots on it,
// sim/terrainContact.ts), but it still carries them over built pieces placed on it.
describe('built pieces on terrain', () => {
  it('drive up the ramp onto the deck on the shelf, stand on it, and drive off its side back onto the ground', async () => {
    const w = await worldOn(TERRAINLAB);
    place(w, 2, onLab(50, 30), -90);
    place(w, 1, onLab(-35, 26.2), 0);
    drive(w, 0, 300, (p) => p[2] > 34);
    const r = w.getRobot(1)!;
    run(w, 20, { 1: {} });
    expect(r.pos[2]).toBeGreaterThan(33);
    expect(r.pos[1]).toBeCloseTo(10.05, 1); // the deck's top, 1 m over the shelf
    expect(r.grounded).toBe(true);
    drive(w, -90, 300, (p) => p[0] < -43);
    run(w, 30, { 1: {} });
    expect(r.pos[0]).toBeLessThan(-41);
    expect(r.pos[1]).toBeCloseTo(9.05, 1); // the shelf
    expect(r.grounded).toBe(true);
    w.dispose();
  });

  it('a jump pad on the ground launches a robot onto the shelf, where it lands on the ground', async () => {
    const w = await worldOn(TERRAINLAB);
    place(w, 2, onLab(50, 30), -90);
    const pad = TERRAINLAB.jumpPads![0]!;
    place(w, 1, onLab(pad.pos[0], pad.pos[2] - 3), 0);
    drive(w, 0, 60, () => w.getRobot(1)!.launch !== null);
    run(w, 240, { 1: {} });
    const r = w.getRobot(1)!;
    expect(r.pos[2]).toBeGreaterThan(pad.target[2] - 3);
    expect(r.pos[1]).toBeCloseTo(9.05, 1);
    expect(r.grounded).toBe(true);
    w.dispose();
  });

  // Issue #91: a deck (top at 0) over a channel whose sides dip before its ends and fall away under
  // them, so the ground beside each end is lower than the deck (the Gulch's bridge on its banks; a
  // 0.35 m sink into the deck before the fix). Driving on, the robot's capsule hangs over the deck's
  // end while its centre is still over that lower ground: the snap down onto the ground must stop at
  // the deck, not pull the robot into it.
  it('drive over a deck whose ends stand over lower ground, on its top all the way', async () => {
    const COLS = TERRAIN_SLOPE.terrain!.cols;
    const ROWS = TERRAIN_SLOPE.terrain!.rows;
    const channel: MapDef = snapToTerrain({
      ...TERRAIN_SLOPE,
      id: 'fixture-terrain-channel',
      terrain: {
        ...TERRAIN_SLOPE.terrain!,
        heights: () => {
          const out = new Float32Array((COLS + 1) * (ROWS + 1));
          // 0 beyond 6 m off the centre line, dipping 0.6 per metre to -0.6 at the deck's ends (x ±5,
          // mid-cell) and -1.2 under them, then 45° down to -3
          const h = (x: number): number => (x >= 6 ? 0 : x >= 4 ? -0.6 * (6 - x) : Math.max(-3, -1.2 - (4 - x)));
          for (let r = 0; r <= ROWS; r++) for (let c = 0; c <= COLS; c++) out[r * (COLS + 1) + c] = h(Math.abs(-32 + 2 * c));
          return out;
        },
      },
      primitives: [...TERRAIN_SLOPE.primitives, span(-5, 5, -6, 6, 1, 'deck', -1)],
      palette: { ...TERRAIN_SLOPE.palette, materials: { ...TERRAIN_SLOPE.palette.materials, deck: '#e3b25c' } },
    });
    for (const [from, yaw] of [
      [-12, 90],
      [12, -90],
    ] as const) {
      const w = await worldOn(channel);
      place(w, 2, [25, 0, 8], -90);
      place(w, 1, [from, 0, 0], yaw);
      const path = drive(w, yaw, 300, (p) => Math.abs(p[0]) > 12 && Math.sign(p[0]) !== Math.sign(from));
      const over = path.filter((p) => Math.abs(p[0]) < 5);
      expect(over.length, `from x ${from}: crossed the deck`).toBeGreaterThan(20);
      expect(Math.min(...over.map((p) => p[1])), `from x ${from}: lowest point over the deck`).toBeGreaterThan(-0.05);
      w.dispose();
    }
  });

  it('ride the lift on the levelled ground up to the east deck', async () => {
    const w = await worldOn(TERRAINLAB);
    place(w, 2, onLab(-50, 30), 90);
    const lift = TERRAINLAB.elevators![0]!;
    place(w, 1, onLab(lift.pos[0], lift.pos[2]), 0);
    const r = w.getRobot(1)!;
    let top = -Infinity;
    for (let i = 0; i < 600; i++) {
      run(w, 1, { 1: {} });
      top = Math.max(top, r.pos[1]);
    }
    expect(top).toBeGreaterThan(lift.pos[1] + lift.rise - 0.5);
    w.dispose();
  });
});

describe('shots and terrain', () => {
  it('a penetrating shot stops in a hill instead of passing through it', async () => {
    const w = await World.create({ map: TERRAINLAB, mode: 'tdm', players: [spec('A', 'red', loadout({ weapons: [wm('clamp', 'piercer'), null] })), spec('B', 'blue')], seed: 3 });
    w.mode.state.phase = 'active';
    // A west of the south hill, B behind it to the east, level with A's gun
    place(w, 1, onLab(-30, -28), 90);
    place(w, 2, [30, terrainHeightAt(lab, -30, -28), -28], -90);
    w.drainEvents();
    const r = w.getRobot(1)!;
    const res = firePenetratingRay({ world: w, robot: r, index: 0, stats: r.weaponStats(0)!, state: r.weapons[0]!, trigger: true, zoom: false, dt: 1 / 60, round: 0 }, [1, 0, 0], 90, 12);
    expect(res.hit?.tag).toMatchObject({ kind: 'map', terrain: true });
    expect(res.obstacles).toBe(0);
    expect(w.drainEvents().some((e) => e.type === 'damage')).toBe(false);
    w.dispose();
  });
});

describe('kill planes below deep terrain', () => {
  const slope = bakeTerrain(TERRAIN_SLOPE.terrain!);
  const DEEP: MapDef = snapToTerrain({
    ...TERRAIN_SLOPE,
    id: 'fixture-terrain-deep',
    terrain: { ...TERRAIN_SLOPE.terrain!, heights: () => slope.heights.map((h) => h - 40) },
    primitives: TERRAIN_SLOPE.primitives.map((p) => ({ ...p, pos: [p.pos[0], p.pos[1] - 40, p.pos[2]] as Vec3 })),
    spawns: { red: TERRAIN_SLOPE.spawns.red.map((p) => [p[0], -40, p[2]] as Vec3), blue: TERRAIN_SLOPE.spawns.blue.map((p) => [p[0], -40, p[2]] as Vec3) },
  });

  it('a robot standing on ground 40 m down is not sent back to its spawn', async () => {
    const w = await worldOn(DEEP);
    place(w, 1, [-10, -40, 0.5], 90);
    run(w, 30, { 1: {} });
    const p = w.getRobot(1)!.pos;
    expect(p[0]).toBeCloseTo(-10, 1);
    expect(p[1]).toBeCloseTo(-40, 0);
    w.dispose();
  });

  it('a shot fired down at that ground hits it instead of fizzling', async () => {
    const w = await worldOn(DEEP);
    spawnProjectile(w, { ownerId: 1, team: 'red', weaponId: 'test', pos: [-10, -30, 4], vel: [0, -40, 0], gravity: 0, damage: 0, splashDamage: 0, splashRadius: 0, maxRange: 100 });
    w.drainEvents();
    run(w, 30, {});
    const ev = w.drainEvents();
    expect(ev.some((e) => e.type === 'projectileExpired')).toBe(false);
    const boom = ev.find((e) => e.type === 'explosion');
    expect(boom).toBeDefined();
    expect((boom as { pos: Vec3 }).pos[1]).toBeCloseTo(-40 + 0.15, 0);
    w.dispose();
  });
});
