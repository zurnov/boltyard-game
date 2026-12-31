// Battle camera (src/client/camera.ts, PLAN §2.4): the boom only shortens along the one fixed
// aim line. These tests drive the real ThirdPersonCamera.update on small hand-made maps in a
// real World (physics + nav), and check what can be seen from where the camera ends up.

import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { ThirdPersonCamera } from '../src/client/camera';
import { CAMERA_RIGS, type CameraVariant } from '../src/shared/cameraRig';
import { arenaWalls, ramp, sunkenGround, type Pit } from '../src/shared/maps/kit';
import type { MapDef, MapPrimitive } from '../src/shared/maps/types';
import { deg2rad } from '../src/shared/math';
import { CAMERA_BOOM, ROBOT_VISUAL_TOP } from '../src/shared/robotLayout';
import type { Vec3 } from '../src/shared/types';
import { G_MAP, MASK_WORLD } from '../src/sim/physics';
import { World } from '../src/sim/World';
import { aimOriginFor } from '../src/sim/weapons/common';
import { TEST_ARENA } from './arena';
import { spec } from './helpers';

const W = 80;
const D = 50;
/** A pit x -20..20, z -10..10, floor at -6 (its walls are the 6 m sides of the ground around it). */
const PIT: Pit = { x0: -20, x1: 20, z0: -10, z1: 10, floor: -6 };

let mapSerial = 0;
/** An 80 x 50 m map with sunk pits and extra pieces; unique id (nav grids are cached by id). */
function camMap(pits: Pit[], extra: MapPrimitive[] = []): MapDef {
  const side = (x: number): Vec3[] => [-16, -8, 0, 8, 16].map((z) => [x, 0, z] as Vec3);
  return {
    ...TEST_ARENA,
    id: `campit${++mapSerial}`,
    name: 'Camera Pit',
    bounds: { minX: -W / 2, maxX: W / 2, minZ: -D / 2, maxZ: D / 2 },
    primitives: [...sunkenGround(W, D, pits), ...arenaWalls(W, D, 8), ...extra],
    spawns: { red: side(-37), blue: side(37) },
    bases: { red: [-37, 0, 0], blue: [37, 0, 0] },
    batteries: { red: [-38, 0, 0], blue: [38, 0, 0] },
    bombSpawns: { red: [-36, 0, -20], blue: [36, 0, 20] },
    bombTargets: { red: [-36, 0, 20], blue: [36, 0, -20] },
    pickups: [[-30, 0, 20], [30, 0, -20]],
    jumpPads: [],
    elevators: [],
    props: [],
    interiors: [],
  };
}

async function worldOn(map: MapDef): Promise<World> {
  return World.create({ map, mode: 'tdm', players: [spec('A', 'red'), spec('B', 'blue')], seed: 1 });
}

interface Run {
  cam: ThirdPersonCamera;
  pos: Vec3;
  booms: number[];
}

/** Follow a robot standing still at `ground` with fixed aim angles for `seconds` (60 Hz). */
function follow(w: World, ground: Vec3, yawDeg: number, pitch: number, seconds = 2, head?: string, variant: CameraVariant = 'new'): Run {
  const three = new THREE.PerspectiveCamera(62, 16 / 9, 0.1, 900);
  const cam = new ThirdPersonCamera(three, variant);
  cam.yaw = deg2rad(yawDeg);
  cam.pitch = pitch;
  const booms: number[] = [];
  const dt = 1 / 60;
  for (let t = 0; t < seconds; t += dt) {
    cam.update(ground, 0, w, dt, 0, { head });
    booms.push(cam.boom);
  }
  return { cam, pos: [three.position.x, three.position.y, three.position.z], booms };
}

/**
 * The body points that must be in clear view: the waist (1.4 m) and the top (visual top − 0.3 m),
 * both on the robot's centre line. Not the feet: kerbs, parapets and the edge of the floor the
 * robot stands on may hide the wheels without the robot being lost.
 */
function bodyPoints(ground: Vec3, top = ROBOT_VISUAL_TOP): Vec3[] {
  return [
    [ground[0], ground[1] + 1.4, ground[2]],
    [ground[0], ground[1] + top - 0.3, ground[2]],
  ];
}

function hiddenPoints(w: World, from: Vec3, ground: Vec3): string[] {
  return bodyPoints(ground)
    .filter((p) => !w.physics.lineOfSight(from, p, G_MAP))
    .map((p) => `${p[1].toFixed(2)}`);
}

/**
 * The boom the camera settled on BEFORE the body check (the hand-tuned rule, PLAN §2.4): a sphere
 * cast (centre + four offsets at 0.85 × the 0.3 m radius) from P0 back along the aim line, full
 * length when nothing is hit within boom + radius, else the free distance − 0.12 m margin. Used for
 * spots in the open where nothing comes near the lens (no near-plane step).
 */
function oldRuleBoom(w: World, cam: ThirdPersonCamera, full = CAMERA_BOOM): number {
  const P0 = cam.origin;
  const dir: Vec3 = [-cam.fwd.x, -cam.fwd.y, -cam.fwd.z];
  const R = 0.3;
  const up: Vec3 = Math.abs(dir[1]) > 0.95 ? [1, 0, 0] : [0, 1, 0];
  let side: Vec3 = [dir[1] * up[2] - dir[2] * up[1], dir[2] * up[0] - dir[0] * up[2], dir[0] * up[1] - dir[1] * up[0]];
  const sl = Math.hypot(...side);
  side = [side[0] / sl, side[1] / sl, side[2] / sl];
  const vup: Vec3 = [side[1] * dir[2] - side[2] * dir[1], side[2] * dir[0] - side[0] * dir[2], side[0] * dir[1] - side[1] * dir[0]];
  let best = full + R;
  for (const [a, c] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
    const o: Vec3 = [0, 1, 2].map((k) => P0[k]! + (side[k]! * a + vup[k]! * c) * R * 0.85) as Vec3;
    const hit = w.physics.raycast(o, dir, full + R, MASK_WORLD);
    if (hit && hit.distance < best) best = hit.distance;
  }
  const free = best - R;
  return Math.min(full, Math.max(0.3, free >= full ? full : free - 0.12));
}

/** Camera spot at boom b on the camera's current aim line. */
function spotAt(cam: ThirdPersonCamera, b: number): Vec3 {
  return [cam.origin[0] - cam.fwd.x * b, cam.origin[1] - cam.fwd.y * b, cam.origin[2] - cam.fwd.z * b];
}

describe('battle camera: the robot body stays in view', () => {
  it('in a pit 8 m in front of the pit wall, looking away from it: waist and top in clear view', async () => {
    const w = await worldOn(camMap([PIT]));
    const g: Vec3 = [-12, -6, 0]; // 8 m east of the west wall (x = -20), facing east
    const r = follow(w, g, 90, -0.12);
    expect(hiddenPoints(w, r.pos, g)).toEqual([]);
    // only as short as needed: the camera stays in the pit just inside the wall (~7.8 m)
    expect(r.cam.boom).toBeGreaterThan(7);
    w.dispose();
  });

  it('in a pit 3 m in front of the pit wall, looking away from it: waist and top in clear view', async () => {
    const w = await worldOn(camMap([PIT]));
    const g: Vec3 = [-17, -6, 0];
    const r = follow(w, g, 90, -0.12);
    expect(hiddenPoints(w, r.pos, g)).toEqual([]);
    w.dispose();
  });

  it('on a pit floor beside a ramp out of the pit, ramp between the full-boom camera and the robot: in clear view', async () => {
    // Like Foundry2's slag-island spot: a 1:3 ramp x 2..10 rising north (+z) from the pit floor
    // to the north rim at z = 10; the robot 2 m west of it, facing south-west, so the full-boom
    // camera hangs over the ramp north-east of it with the ramp's surface in between.
    const RAMP = ramp(6, 1, 8, 18, 6, '+z', 'ramp', -6);
    const w = await worldOn(camMap([PIT], [RAMP]));
    const g: Vec3 = [0, -6, 1];
    // the camera at full boom (nothing on the P0 line) would not see the body
    const three = new THREE.PerspectiveCamera();
    const c0 = new ThirdPersonCamera(three);
    c0.yaw = deg2rad(-130);
    c0.pitch = -0.2;
    c0.update(g, 0, w, 0);
    const P0 = c0.origin;
    const full: Vec3 = [P0[0] - c0.fwd.x * CAMERA_BOOM, P0[1] - c0.fwd.y * CAMERA_BOOM, P0[2] - c0.fwd.z * CAMERA_BOOM];
    expect(w.physics.lineOfSight(P0, full, G_MAP)).toBe(true);
    expect(hiddenPoints(w, full, g).length).toBeGreaterThan(0);
    const r = follow(w, g, -130, -0.2);
    expect(hiddenPoints(w, r.pos, g)).toEqual([]);
    w.dispose();
  });

  it('at street level beside a ramp rising behind it (Foundry\'s crane bay): the robot\'s waist, chest and top stay in clear view', async () => {
    // A 7 m ramp x -12..-4, z -10..11, rising north; the robot 4 m east of its side, facing east,
    // so the camera hangs over the ramp and the ramp's 4 m side stands between it and the robot.
    // (Points near the top alone peek over the ramp's edge while the robot is lost behind it.)
    const w = await worldOn(camMap([], [ramp(-8, 0.5, 8, 21, 7, '+z')]));
    const g: Vec3 = [0, 0, 2];
    const r = follow(w, g, 90, -0.15);
    for (const y of [1.4, 2, ROBOT_VISUAL_TOP - 0.3]) expect(w.physics.lineOfSight(r.pos, [g[0], g[1] + y, g[2]], G_MAP), `${y}`).toBe(true);
    w.dispose();
  });

  it('in the open on flat ground: the full boom at aim pitches -0.6 to +0.35 rad', async () => {
    // up to +0.35: above that the camera end of the line drops under the ground 12 m back (the
    // boom ray itself hits the floor, as before this change)
    const w = await worldOn(camMap([]));
    const g: Vec3 = [0, 0, 0];
    for (const pitch of [-0.6, -0.35, -0.12, 0, 0.2, 0.35]) {
      for (const yaw of [90, -90, 0, 45]) {
        const r = follow(w, g, yaw, pitch, 1);
        expect(r.cam.boom, `yaw ${yaw} pitch ${pitch}`).toBe(CAMERA_BOOM);
      }
    }
    w.dispose();
  });

  // Body points are the waist (1.4 m) and the top (visual top - 0.3 m) on the robot's centre
  // line. The robot's own floor, low kerbs and 1.2 m parapets beside it must not count.
  it('on the rim looking down into a pit, and on an upper deck behind its parapet: the full boom', async () => {
    // Upper deck x -36..-20, z 12..24 (top 7) with 1.2 m parapets on its west and south edges;
    // a 0.3 m kerb and a 1.2 m parapet on the ground 1.5 m behind a robot at the rim; a 2.2 m low
    // cover block 0.6 m behind another.
    const deck = [
      { kind: 'box', pos: [-28, 6.5, 18], size: [16, 1, 12], material: 'deck' },
      { kind: 'box', pos: [-35.8, 7.6, 18], size: [0.4, 1.2, 12], material: 'trim' },
      { kind: 'box', pos: [-28, 7.6, 12.2], size: [16, 1.2, 0.4], material: 'trim' },
      { kind: 'box', pos: [-23.5, 0.15, 0], size: [0.4, 0.3, 6], material: 'trim' },
      { kind: 'box', pos: [-23.5, 0.6, -8], size: [0.4, 1.2, 6], material: 'trim' },
      { kind: 'box', pos: [-23.5, 1.1, 10], size: [1, 2.2, 4], material: 'cover' },
    ] as MapPrimitive[];
    const w = await worldOn(camMap([PIT], deck));
    const cases: [string, Vec3, number, number][] = [
      ['rim edge, looking down', [-21, 0, 0], 90, -0.35],
      ['rim edge, steep down', [-21, 0, 0], 90, -0.6],
      ['rim, kerb behind', [-22, 0, 0], 90, -0.12],
      ['rim, parapet behind', [-22, 0, -8], 90, -0.12],
      ['rim, along the edge', [-21, 0, 0], 0, -0.2],
      ['deck, parapet behind', [-34.5, 7, 18], 90, -0.2],
      ['deck, parapet behind, level', [-34.5, 7, 18], 90, 0],
      ['deck, south parapet behind', [-28, 7, 13.5], 0, -0.2],
      ['deck, looking up', [-30, 7, 18], 90, 0.25],
    ];
    for (const [name, g, yaw, pitch] of cases) {
      const r = follow(w, g, yaw, pitch, 1);
      expect(r.cam.boom, name).toBe(CAMERA_BOOM);
      expect(hiddenPoints(w, r.pos, g), name).toEqual([]);
    }
    // 2.2 m low cover right behind the robot hides its waist (that is what low cover is for) but
    // not its chest (2 m) and top: the boom stays full
    const g: Vec3 = [-22.1, 0, 10];
    const low = follow(w, g, 90, -0.12, 1);
    expect(low.cam.boom).toBe(CAMERA_BOOM);
    for (const y of [2, ROBOT_VISUAL_TOP - 0.3]) expect(w.physics.lineOfSight(low.pos, [g[0], g[1] + y, g[2]], G_MAP), `${y}`).toBe(true);
    w.dispose();
  });

  it('the old variant, inside a room with the cutaway active: the cut walls and ceiling do not shorten the boom', async () => {
    // A closed blockout room x 0..16, z -8..8, walls 6 m, a 1 m ceiling slab on top.
    const room = [
      { kind: 'box', pos: [0.25, 3, 0], size: [0.5, 6, 16], material: 'wall' },
      { kind: 'box', pos: [15.75, 3, 0], size: [0.5, 6, 16], material: 'wall' },
      { kind: 'box', pos: [8, 3, -7.75], size: [16, 6, 0.5], material: 'wall' },
      { kind: 'box', pos: [8, 3, 7.75], size: [16, 6, 0.5], material: 'wall' },
      { kind: 'box', pos: [8, 6.5, 0], size: [16, 1, 16], material: 'deck' },
    ] as MapPrimitive[];
    const map = camMap([], room);
    map.interiors = [{ name: 'Room', min: [0, -8], max: [16, 8], top: 6, front: '+x', roof: 'flat', openings: [] }];
    const w = await World.create({ map, mode: 'tdm', players: [spec('A', 'red'), spec('B', 'blue')], seed: 1, aimOriginRise: CAMERA_RIGS.old.rise });
    const g: Vec3 = [10, 0, 0];
    const r = follow(w, g, 90, -0.12, 2, undefined, 'old');
    expect(r.cam.cutRoom()?.name).toBe('Room');
    // the west wall / ceiling really are between the camera and the body (they are cut away)...
    expect(hiddenPoints(w, r.pos, g).length).toBeGreaterThan(0);
    // ...and the boom is the full length, as before
    expect(r.cam.boom).toBe(CAMERA_RIGS.old.boom);
    w.dispose();
  });

  it('no pumping: standing still at the body-in-view threshold, the boom settles and stays', async () => {
    const w = await worldOn(camMap([PIT]));
    // every spot where the body check shortens the boom sits on its threshold; scan a few
    for (const x of [-12.1, -12, -11.9, -11.4, -10.8]) {
      const g: Vec3 = [x, -6, 0];
      const r = follow(w, g, 90, -0.12, 4);
      expect(r.cam.boom, `x ${x}`).toBeLessThan(CAMERA_BOOM);
      const late = r.booms.slice(60); // after the first second
      expect(Math.max(...late) - Math.min(...late), `x ${x}`).toBeLessThan(1e-6);
      expect(hiddenPoints(w, r.pos, g), `x ${x}`).toEqual([]);
    }
    w.dispose();
  });

  it('no pumping with a hovering robot (±4 cm bob at 1.5 Hz) at the threshold', async () => {
    const w = await worldOn(camMap([PIT]));
    const three = new THREE.PerspectiveCamera(62, 16 / 9, 0.1, 900);
    const cam = new ThirdPersonCamera(three);
    cam.yaw = deg2rad(90);
    cam.pitch = -0.12;
    const g: Vec3 = [-12, -6, 0];
    const dt = 1 / 60;
    const booms: number[] = [];
    for (let n = 0; n < 240; n++) {
      cam.update(g, 0.5 + 0.04 * Math.sin(n * dt * Math.PI * 3), w, dt);
      booms.push(cam.boom);
    }
    const late = booms.slice(60);
    // the dead band holds it: it may step in once more, it never steps back out
    let outs = 0;
    for (let i = 1; i < late.length; i++) if (late[i]! > late[i - 1]! + 1e-6) outs++;
    expect(outs).toBe(0);
    expect(Math.max(...late) - Math.min(...late)).toBeLessThan(0.3);
    w.dispose();
  });

  // Scope: the waist counts only while the robot's own floor is sunk below street level (ground
  // y <= -2). At street level and above the chest (2 m) and the top do, so a waist hidden behind a
  // parapet or low cover leaves the boom alone, while a platform that hides the robot does not.
  // The old camera kept its hand-tuned boom there (no check at street level).
  const chestAndTop = (g: Vec3): Vec3[] => [[g[0], g[1] + 2, g[2]], [g[0], g[1] + ROBOT_VISUAL_TOP - 0.3, g[2]]];
  const hiddenOf = (w: World, from: Vec3, pts: Vec3[]): number => pts.filter((p) => !w.physics.lineOfSight(from, p, G_MAP)).length;

  it('at street level with the back to a 5 m wall: the boom of the old rule; to a 3 m platform: in until chest and top show', async () => {
    const extra = [
      { kind: 'box', pos: [-21, 2.5, -7], size: [1, 5, 10], material: 'wall' },
      { kind: 'box', pos: [-25.25, 1.5, 7], size: [9.5, 3, 10], material: 'platform' },
    ] as MapPrimitive[];
    const w = await worldOn(camMap([], extra));
    // the wall: the boom stops short of it, so nothing hides the body there
    const wall = follow(w, [-19, 0, -7], 90, -0.12);
    expect(wall.cam.boom).toBeCloseTo(oldRuleBoom(w, wall.cam), 2); // pull-in stops within 1 mm
    // the platform: from the old rule's spot (over the platform) its edge hides the chest; the boom
    // slides in until chest and top are in clear view
    const g: Vec3 = [-19, 0, 7];
    const r = follow(w, g, 90, -0.12);
    expect(hiddenOf(w, spotAt(r.cam, oldRuleBoom(w, r.cam)), chestAndTop(g))).toBeGreaterThan(0);
    expect(r.cam.boom).toBeLessThan(oldRuleBoom(w, r.cam));
    expect(hiddenOf(w, r.pos, chestAndTop(g))).toBe(0);
    w.dispose();
  });

  it('on a floor at -1 (not sunk) with the back to a 3 m block: in until chest and top show', async () => {
    const shallow: Pit = { ...PIT, floor: -1 };
    // x -30..-17, from the floor at -1 up to 2: under the boom line, over the line to the chest
    const block = { kind: 'box', pos: [-23.5, 0.5, 0], size: [13, 3, 10], material: 'wall' } as MapPrimitive;
    const w = await worldOn(camMap([shallow], [block]));
    const g: Vec3 = [-15.5, -1, 0];
    const r = follow(w, g, 90, -0.12);
    expect(hiddenOf(w, spotAt(r.cam, oldRuleBoom(w, r.cam)), chestAndTop(g))).toBeGreaterThan(0);
    expect(hiddenOf(w, r.pos, chestAndTop(g))).toBe(0);
    w.dispose();
  });

  it('the old variant at street level with the back to a 3 m platform: its hand-tuned boom, no body check', async () => {
    const platform = { kind: 'box', pos: [-25.25, 1.5, 7], size: [9.5, 3, 10], material: 'platform' } as MapPrimitive;
    const w = await World.create({ map: camMap([], [platform]), mode: 'tdm', players: [spec('A', 'red'), spec('B', 'blue')], seed: 1, aimOriginRise: CAMERA_RIGS.old.rise });
    const g: Vec3 = [-19, 0, 7];
    const r = follow(w, g, 90, -0.12, 2, undefined, 'old');
    expect(hiddenPoints(w, r.pos, g).length).toBeGreaterThan(0);
    expect(r.cam.boom).toBe(oldRuleBoom(w, r.cam, CAMERA_RIGS.old.boom));
    w.dispose();
  });

  it('on a floor at -4 (the old Gulch riverbed depth), 5 m in front of its wall looking away: waist and top in clear view', async () => {
    const w = await worldOn(camMap([{ ...PIT, floor: -4 }]));
    const g: Vec3 = [-15, -4, 0];
    const r = follow(w, g, 90, -0.12);
    // the old rule keeps the full boom here, with the body hidden behind the rim
    expect(oldRuleBoom(w, r.cam)).toBe(CAMERA_BOOM);
    expect(hiddenPoints(w, spotAt(r.cam, CAMERA_BOOM), g).length).toBeGreaterThan(0);
    expect(hiddenPoints(w, r.pos, g)).toEqual([]);
    expect(r.cam.boom).toBeLessThan(CAMERA_BOOM);
    w.dispose();
  });
});

describe('battle camera: the rig', () => {
  it('in the open the camera sits the default rig\'s boom behind P0, and P0 is its rise above the robot\'s top', async () => {
    const w = await worldOn(camMap([]));
    const r = follow(w, [0, 0, 0], 90, -0.12, 1, 'periscope');
    expect(r.cam.boom).toBe(CAMERA_RIGS.new.boom);
    expect(r.cam.origin[1]).toBeCloseTo(3.18 + CAMERA_RIGS.new.rise, 5);
    w.dispose();
  });

  it('the old variant, in a world made with its rise: boom 12, P0 2.52 m above the robot\'s top, the sim aiming from that P0', async () => {
    const w = await World.create({ map: camMap([]), mode: 'tdm', players: [spec('A', 'red'), spec('B', 'blue')], seed: 1, aimOriginRise: CAMERA_RIGS.old.rise });
    const three = new THREE.PerspectiveCamera(62, 16 / 9, 0.1, 900);
    const cam = new ThirdPersonCamera(three, 'old');
    cam.yaw = deg2rad(90);
    cam.pitch = -0.12;
    for (let i = 0; i < 60; i++) cam.update([0, 0, 0], 0, w, 1 / 60, 0, { head: 'periscope' });
    expect(cam.boom).toBe(12);
    expect(cam.origin[1]).toBeCloseTo(3.18 + 2.52, 5);
    expect(aimOriginFor(w, [0, 0, 0], 0, 3.18)[1]).toBeCloseTo(3.18 + 2.52, 5);
    w.dispose();
  });
});

describe('battle camera: solid walls hide what is behind them', () => {
  /** Index of the primitive at `pos` in a map. */
  const indexAt = (m: MapDef, pos: Vec3): number => m.primitives.findIndex((p) => p.pos[0] === pos[0] && p.pos[1] === pos[1] && p.pos[2] === pos[2]);

  it('a 1 m wall piece at the end of a wall run (Highmark has 20) stops the boom like the wall it belongs to, and never fades', async () => {
    // A 6 m wall along z at x -20.5..-19.5: z -10..-0.5, the 1 m piece -0.5..0.5 (built as its own
    // box, as wallRun leaves it beside a gap), a door 0.5..6, wall 6..10. The robot 3 m east of
    // the piece, facing east: the boom runs back west straight through the piece.
    const stub: Vec3 = [-20, 3, 0];
    const run = [
      { kind: 'box', pos: [-20, 3, -5.25], size: [1, 6, 9.5], material: 'wall' },
      { kind: 'box', pos: stub, size: [1, 6, 1], material: 'wall' },
      { kind: 'box', pos: [-20, 3, 8], size: [1, 6, 4], material: 'wall' },
    ] as MapPrimitive[];
    const map = camMap([], run);
    const w = await worldOn(map);
    const r = follow(w, [-17, 0, 0], 90, -0.12);
    expect(r.pos[0], 'camera x').toBeGreaterThan(-19.5);
    expect(w.physics.lineOfSight(r.cam.origin, r.pos, G_MAP)).toBe(true);
    expect([...r.cam.occluderFades().keys()]).not.toContain(`p${indexAt(map, stub)}`);
    w.dispose();
  });

  it('a lone 1 m pier between two doorways of a building\'s wall stops the boom too: the camera stays in the room', async () => {
    // A building x -20.5..-4, z -10..10, 6 m walls; its west wall has doors z -6..-0.5 and
    // 0.5..6 with a free 1 m pier between them. The robot inside, 3 m east of the pier, facing east.
    const pier: Vec3 = [-20, 3, 0];
    const house = [
      { kind: 'box', pos: [-20, 3, -8], size: [1, 6, 4], material: 'wall' },
      { kind: 'box', pos: pier, size: [1, 6, 1], material: 'wall' },
      { kind: 'box', pos: [-20, 3, 8], size: [1, 6, 4], material: 'wall' },
      { kind: 'box', pos: [-12.25, 3, -9.5], size: [16.5, 6, 1], material: 'wall' },
      { kind: 'box', pos: [-12.25, 3, 9.5], size: [16.5, 6, 1], material: 'wall' },
      { kind: 'box', pos: [-4.5, 3, 0], size: [1, 6, 18], material: 'wall' },
    ] as MapPrimitive[];
    const map = camMap([], house);
    map.interiors = [{ name: 'House', min: [-20.5, -10], max: [-4, 10], top: 6, front: '-x', roof: 'flat', openings: [] }];
    const w = await worldOn(map);
    const r = follow(w, [-17, 0, 0], 90, -0.12);
    expect(r.pos[0], 'camera x').toBeGreaterThan(-19.5);
    expect([...r.cam.occluderFades().keys()]).not.toContain(`p${indexAt(map, pier)}`);
    w.dispose();
  });

  it('in a closed two-room building at every aim: the camera stays in the robot\'s room, nothing is cut away or faded', async () => {
    // x 0..16, z -8..8, 6 m walls 0.5 m thick, a 1 m ceiling slab, a solid divider at x 7.75..8.25.
    // The robot in the east room, another robot in the west room.
    const house = [
      { kind: 'box', pos: [0.25, 3, 0], size: [0.5, 6, 16], material: 'wall' },
      { kind: 'box', pos: [15.75, 3, 0], size: [0.5, 6, 16], material: 'wall' },
      { kind: 'box', pos: [8, 3, -7.75], size: [16, 6, 0.5], material: 'wall' },
      { kind: 'box', pos: [8, 3, 7.75], size: [16, 6, 0.5], material: 'wall' },
      { kind: 'box', pos: [8, 3, 0], size: [0.5, 6, 15], material: 'wall' },
      { kind: 'box', pos: [8, 6.5, 0], size: [16, 1, 16], material: 'deck' },
    ] as MapPrimitive[];
    const map = camMap([], house);
    map.interiors = [{ name: 'House', min: [0, -8], max: [16, 8], top: 6, front: '+x', roof: 'flat', openings: [] }];
    const w = await worldOn(map);
    const other = w.robots[1]!;
    other.pos = [4, 0, 0];
    const walls = new Set(house.map((h) => `p${indexAt(map, h.pos)}`));
    const bad: string[] = [];
    for (const g of [[12, 0, 0], [10, 0, 5], [14, 0, -5]] as Vec3[])
      for (let yaw = 0; yaw < 360; yaw += 15)
        for (const pitch of [-0.6, -0.3, -0.12, 0, 0.3]) {
          const r = follow(w, g, yaw, pitch, 1);
          const [x, y, z] = r.pos;
          const at = `${g} yaw ${yaw} pitch ${pitch}: camera ${r.pos.map((v) => v.toFixed(2))}`;
          if (!(x > 8.25 && x < 15.5 && z > -7.5 && z < 7.5 && y > 0 && y < 6)) bad.push(`${at} outside the room`);
          if (!w.physics.lineOfSight(r.cam.origin, r.pos, G_MAP)) bad.push(`${at} a solid between P0 and the camera`);
          if (r.cam.cutRoom() || r.cam.cutFocus()) bad.push(`${at} cut away`);
          for (const k of r.cam.occluderFades().keys()) if (walls.has(k)) bad.push(`${at} wall ${k} faded`);
        }
    expect(bad).toEqual([]);
    w.dispose();
  });
});


describe('camera shake and recoil kick settings (#61)', () => {
  /** Settle on open ground, then one frame with `shake` (and a recoil kick before it, if any). */
  async function frame(opts: { shake: number; shakeScale?: number; kick?: number; recoilKick?: boolean }): Promise<{ roll: number; pos: Vec3; boom: number }> {
    const w = await worldOn(camMap([]));
    const three = new THREE.PerspectiveCamera(62, 16 / 9, 0.1, 900);
    const cam = new ThirdPersonCamera(three);
    cam.pitch = -0.1;
    if (opts.shakeScale !== undefined) cam.shakeScale = opts.shakeScale;
    if (opts.recoilKick !== undefined) cam.recoilKick = opts.recoilKick;
    const g: Vec3 = [-10, 0, 0];
    for (let i = 0; i < 60; i++) cam.update(g, 0, w, 1 / 60);
    if (opts.kick) cam.kick(opts.kick);
    cam.update(g, 0, w, 1 / 60, opts.shake);
    const out = { roll: three.rotation.z, pos: [three.position.x, three.position.y, three.position.z] as Vec3, boom: cam.boom };
    w.dispose();
    return out;
  }

  it('full shake rolls the camera and jiggles it along the line', async () => {
    const still = await frame({ shake: 0 });
    // the shake draws on Math.random; at full boom an outward jiggle is clipped back to the boom,
    // so pin an inward draw (0.1) instead of hoping one of three random draws lands inward (1 in 8 failed)
    const rnd = vi.spyOn(Math, 'random').mockReturnValue(0.1);
    let shaken: Awaited<ReturnType<typeof frame>>[];
    try {
      shaken = [await frame({ shake: 1 }), await frame({ shake: 1 }), await frame({ shake: 1 })];
    } finally {
      rnd.mockRestore();
    }
    expect(shaken.some((s) => s.roll !== 0)).toBe(true);
    expect(shaken.some((s) => s.pos.some((v, i) => Math.abs(v - still.pos[i]!) > 1e-6))).toBe(true);
  });

  it('shake at 0 %: a roll of exactly 0 and no random jitter, however hard the shake', async () => {
    const still = await frame({ shake: 0 });
    for (let n = 0; n < 5; n++) {
      const s = await frame({ shake: 1, shakeScale: 0 });
      expect(s.roll).toBe(0);
      expect(s.pos).toEqual(still.pos);
    }
  });

  it('recoil kick off: a shot does not pull the camera in', async () => {
    const still = await frame({ shake: 0 });
    const kicked = await frame({ shake: 0, kick: 1 });
    expect(kicked.pos).not.toEqual(still.pos);
    const off = await frame({ shake: 0, kick: 1, recoilKick: false });
    expect(off.pos).toEqual(still.pos);
  });
});

// Issue #76: the player's field of view changes only the projection: the camera stays at the
// same boom on the same aim line, so the aim (P0 along the view direction) is untouched.
describe('battle camera: the field of view setting', () => {
  it('a wider FOV leaves the camera position, the view direction and the boom exactly as they were; zoom keeps its magnification', async () => {
    const w = await worldOn(camMap([]));
    const g: Vec3 = [0, 0, 0];
    const run = (fov: number | null, zoomed = false): { pos: Vec3; fwd: Vec3; boom: number; fov: number } => {
      const three = new THREE.PerspectiveCamera(62, 16 / 9, 0.1, 900);
      const cam = new ThirdPersonCamera(three);
      if (fov !== null) cam.baseFov = fov;
      cam.yaw = deg2rad(30);
      cam.pitch = -0.15;
      cam.zoomed = zoomed;
      for (let i = 0; i < 120; i++) cam.update(g, 0, w, 1 / 60, 0, {});
      return { pos: [three.position.x, three.position.y, three.position.z], fwd: [cam.fwd.x, cam.fwd.y, cam.fwd.z], boom: cam.boom, fov: three.fov };
    };
    const def = run(null);
    const wide = run(75);
    expect(def.fov).toBe(62);
    expect(wide.fov).toBe(75);
    expect(wide.pos).toEqual(def.pos);
    expect(wide.fwd).toEqual(def.fwd);
    expect(wide.boom).toBe(def.boom);
    // zoomed: 36° at the default, 45.07° at 75° (tan 18° · tan 37.5° / tan 31°)
    expect(run(null, true).fov).toBeCloseTo(36, 2);
    expect(run(75, true).fov).toBeCloseTo(45.07, 2);
    w.dispose();
  });
});
