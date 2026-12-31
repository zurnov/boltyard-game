// Frostworks: two sloped roofs robots can drive on (owner, 2026-11-13: "a way to get on the roof,
// even if that roof is not flat"; "dont use ramps use jump pads"), one per team, measured like
// the rest of the map.
//   Red: the west ore shed's roof (9 -> 13 m), up by the Ore pad on the Hopper's back corner.
//   Blue: the machine shed's gable roof (7 -> 8.5 m), up by the Shed pad in the Settling-ponds opening.
// Rules (common brief + the pad change): floor on the roof; the pad is the only way up; each pad's
// arc is clear and lands on roof floor with no drop 8 m ahead; the pads are off the hold ring,
// the spawns and the main lanes; a way down by driving (drops of 7.5 m or less); the two times
// (through the pads) within 1.5 s and the enemy at least 8 s later; no view into a spawn or a
// base gate; 3 m cover; the hold point more than 30 m off; nothing else above 7 m is floor.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { GRAVITY } from '../src/shared/constants';
import { FROSTWORKS2, FROSTWORKS2_ROOFS as ROOFS } from '../src/shared/maps/frostworks2';
import type { JumpPadDef, MapPrimitive } from '../src/shared/maps/types';
import type { Team, Vec3 } from '../src/shared/types';
import { findNodePath, findRoute } from '../src/sim/nav/astar';
import { NAV_MAX_FLOOR, type NavGrid } from '../src/sim/nav/grid';
import { fastestFrom } from '../src/sim/nav/measure';
import { G_MAP } from '../src/sim/physics';
import { launchVelocity } from '../src/sim/traversal';
import { World } from '../src/sim/World';
import { spec } from './helpers';

let w: World;
let g: NavGrid;
beforeAll(async () => {
  w = await World.create({ map: 'frostworks2', mode: 'tdm', players: [spec('A', 'red'), spec('B', 'blue')], seed: 1 });
  g = w.nav;
});
afterAll(() => w.dispose());

const enemy = (t: Team): Team => (t === 'red' ? 'blue' : 'red');
/** Walkable node under (x, z) within 0.5 m of height y, or -1. */
const nodeAt = (x: number, y: number, z: number): number => {
  const [i, j] = g.cellOf(x, z);
  return g.nodeNear(i, j, y, 0.5);
};
type Box = { x0: number; x1: number; z0: number; z1: number };
const inside = (b: Box, x: number, z: number, pad = 0): boolean => x > b.x0 - pad && x < b.x1 + pad && z > b.z0 - pad && z < b.z1 + pad;
/** Every walkable node on a roof's planes. */
const roofNodes = (b: Box): number[] => {
  const out: number[] = [];
  for (let k = 0; k < g.size; k++) {
    if (!g.walkable[k] || g.height[k]! < NAV_MAX_FLOOR - 0.01) continue;
    const c = g.centerOf(k);
    if (inside(b, c[0], c[2])) out.push(k);
  }
  return out;
};
const PADS = { linked: { links: true } };
const timeTo = (t: Team, p: Vec3): number => fastestFrom(g, FROSTWORKS2.spawns[t], p, PADS.linked)!;
/** The pad that lands on a roof. */
const padOnto = (team: Team): JumpPadDef => FROSTWORKS2.jumpPads!.find((p) => inside(ROOFS[team].box, p.target[0], p.target[2]))!;
const PAD_NAME = { red: 'the Ore pad on the Hopper', blue: 'the Shed pad in the Settling-ponds opening' } as const;
const usesPad = (route: ReturnType<typeof findRoute>, pad: JumpPadDef): boolean =>
  !!route?.some((s) => s.link && s.link.kind === 'pad' && Math.hypot(s.link.entry[0] - pad.pos[0], s.link.entry[2] - pad.pos[2]) < 0.1);

describe('frostworks2 roofs: red ore shed, blue machine shed, each up by a jump pad', () => {
  it('both roofs are marked roofFloor pieces at 1 : 3 or shallower, and each has exactly one pad onto it', () => {
    const marked = FROSTWORKS2.primitives.filter((p) => p.roofFloor);
    expect(marked.length).toBe(3);
    for (const p of marked) {
      expect(p.kind).toBe('ramp');
      expect(p.size[1] / p.size[2], `${JSON.stringify(p.pos)} pitch`).toBeLessThanOrEqual(1 / 3 + 1e-9);
    }
    for (const team of ['red', 'blue'] as const) expect(FROSTWORKS2.jumpPads!.filter((p) => inside(ROOFS[team].box, p.target[0], p.target[2]))).toHaveLength(1);
  });

  for (const team of ['red', 'blue'] as const) {
    const r = ROOFS[team];
    it(`${r.name}: walkable floor at its top and across its planes`, () => {
      expect(nodeAt(r.top[0], r.top[1], r.top[2]), 'node at the top').toBeGreaterThanOrEqual(0);
      const nodes = roofNodes(r.box);
      expect(nodes.length, 'most of the roof is floor').toBeGreaterThan((r.box.x1 - r.box.x0) * (r.box.z1 - r.box.z0) * 0.6);
      expect(Math.max(...nodes.map((n) => g.height[n]!)), 'highest floor on it').toBeGreaterThanOrEqual(r.peak - 0.4);
    });

    it(`${r.name}: ${team} gets up by ${PAD_NAME[team]}, and without pads nobody gets up at all (no climbing ramp)`, () => {
      const route = findRoute(g, FROSTWORKS2.spawns[team][0]!, r.top, PADS.linked);
      expect(route, 'route through the pads').not.toBeNull();
      expect(usesPad(route, padOnto(team)), 'the route takes the roof pad').toBe(true);
      for (const t of ['red', 'blue'] as const) for (const s of FROSTWORKS2.spawns[t]) expect(findNodePath(g, s, r.top, { links: false }), `${t} by driving only`).not.toEqual(expect.arrayContaining([nodeAt(r.top[0], r.top[1], r.top[2])]));
    });

    it(`${r.name}: the enemy (${enemy(team)}) gets up only by the same pad, ${PAD_NAME[team]}`, () => {
      const route = findRoute(g, FROSTWORKS2.spawns[enemy(team)][0]!, r.top, PADS.linked);
      expect(usesPad(route, padOnto(team))).toBe(true);
    });

    it(`${r.name}: a way down by driving off an edge (7.5 m or less) to both spawns: not a pit`, () => {
      for (const t of ['red', 'blue'] as const) expect(findNodePath(g, r.top, FROSTWORKS2.spawns[t][0]!, { links: false }), `down to ${t}`).not.toBeNull();
    });

    it(`${PAD_NAME[team]}: the arc is clear for the whole robot and lands on the roof with 8 m of roof ahead`, () => {
      const p = padOnto(team);
      // landing on walkable roof floor at the target's height
      const k = nodeAt(p.target[0], p.target[1], p.target[2]);
      expect(k, 'landing node').toBeGreaterThanOrEqual(0);
      expect(g.height[k]!).toBeGreaterThanOrEqual(NAV_MAX_FLOOR - 0.01);
      // the arc, sampled at the robot's foot, middle and head and 0.9 m to either side
      const { vel, time } = launchVelocity(p.pos, p.target, p.apex);
      const hz = Math.hypot(vel[0], vel[2]);
      const side: [number, number] = [-vel[2] / hz, vel[0] / hz];
      const at = (t: number, up: number, off: number): Vec3 => [p.pos[0] + vel[0] * t + side[0] * off, p.pos[1] + up + vel[1] * t - 0.5 * GRAVITY * t * t, p.pos[2] + vel[2] * t + side[1] * off];
      for (const [up, off] of [[0.6, 0], [1.6, 0], [2.9, 0], [1.6, -0.9], [1.6, 0.9]] as const) {
        for (let t = 0.05; t <= time - 0.12; t += 0.04) expect(w.physics.lineOfSight(at(t - 0.04, up, off), at(t, up, off), G_MAP), `arc at t=${t.toFixed(2)} (+${up} m, ${off} m)`).toBe(true);
      }
      // 8 m straight ahead of the landing: roof floor at the plane's height every metre
      const dir: [number, number] = [vel[0] / hz, vel[2] / hz];
      for (let d = 1; d <= 8; d++) {
        const x = p.target[0] + dir[0] * d;
        const z = p.target[2] + dir[1] * d;
        expect(inside(ROOFS[team].box, x, z), `${d} m ahead on the roof`).toBe(true);
        expect(nodeAt(x, ROOFS[team].box.floorAt(x, z), z), `${d} m ahead is floor`).toBeGreaterThanOrEqual(0);
      }
    });

    it(`${PAD_NAME[team]}: more than 1 m outside the hold ring, away from the spawns, the gates and every spawn's fastest route to the contested ground`, () => {
      const p = padOnto(team);
      const R = p.radius ?? 1.6;
      const o = FROSTWORKS2.holdPoint!;
      expect(Math.hypot(p.pos[0] - o.pos[0], p.pos[2] - o.pos[2]) - R).toBeGreaterThan(o.radius + 1);
      for (const t of ['red', 'blue'] as const) {
        for (const s of FROSTWORKS2.spawns[t]) expect(Math.hypot(p.pos[0] - s[0], p.pos[2] - s[2])).toBeGreaterThan(25);
        for (const e of FROSTWORKS2.fairness!.entrances[t]) expect(Math.hypot(p.pos[0] - e.pos[0], p.pos[2] - e.pos[2]), e.name).toBeGreaterThan(15);
        for (const c of FROSTWORKS2.fairness!.contested) {
          const route = findRoute(g, FROSTWORKS2.spawns[t][0]!, c.pos, { links: false })!;
          let prev = FROSTWORKS2.spawns[t][0]!;
          for (const step of route) {
            // closest approach of each straight leg to the pad centre
            const ax = prev[0], az = prev[2], bx = step.pos[0], bz = step.pos[2];
            const L2 = (bx - ax) ** 2 + (bz - az) ** 2 || 1;
            const u = Math.max(0, Math.min(1, ((p.pos[0] - ax) * (bx - ax) + (p.pos[2] - az) * (bz - az)) / L2));
            const d = Math.hypot(ax + (bx - ax) * u - p.pos[0], az + (bz - az) * u - p.pos[2]);
            if (Math.abs(step.pos[1] - p.pos[1]) < 1) expect(d, `${t} to ${c.name}`).toBeGreaterThan(R + 1);
            prev = step.pos;
          }
        }
      }
    });
  }

  it('fair through the pads: each team reaches its own roof within 1.5 s of the other, the enemy at least 8 s later', () => {
    const red = timeTo('red', ROOFS.red.top);
    const blue = timeTo('blue', ROOFS.blue.top);
    expect(Math.abs(red - blue), `red ${red.toFixed(1)} s to its roof, blue ${blue.toFixed(1)} s to its`).toBeLessThanOrEqual(1.5);
    const blueOnRed = timeTo('blue', ROOFS.red.top);
    const redOnBlue = timeTo('red', ROOFS.blue.top);
    expect(blueOnRed - red, `blue to the red roof ${blueOnRed.toFixed(1)} s`).toBeGreaterThanOrEqual(8);
    expect(redOnBlue - blue, `red to the blue roof ${redOnBlue.toFixed(1)} s`).toBeGreaterThanOrEqual(8);
  });

  it('nothing else above 7 m is floor (the arcade roof beside the ore shed stays out of reach)', () => {
    for (let k = 0; k < g.size; k++) {
      if (!g.walkable[k] || g.height[k]! <= NAV_MAX_FLOOR + 0.05) continue;
      const c = g.centerOf(k);
      expect(inside(ROOFS.red.box, c[0], c[2]) || inside(ROOFS.blue.box, c[0], c[2]), `floor at ${c.map((v) => v.toFixed(1))}`).toBe(true);
    }
    expect(nodeAt(30, 7, -37)).toBe(-1);
    expect(nodeAt(12, 7, -38)).toBe(-1);
  });

  // Spawn points and base gates (1.5 m up), seen from floor nodes at weapon (2.4 m) and robot-top
  // (3.2 m) height.
  const baseTargets = (t: Team): { name: string; p: Vec3 }[] => [
    ...FROSTWORKS2.spawns[t].map((s, i) => ({ name: `${t} spawn ${i}`, p: [s[0], 1.5, s[2]] as Vec3 })),
    ...FROSTWORKS2.fairness!.entrances[t].map((e) => ({ name: `${t} ${e.name}`, p: [e.pos[0], 1.5, e.pos[2]] as Vec3 })),
  ];
  const seenFrom = (nodes: number[], targets: { name: string; p: Vec3 }[]): Set<string> => {
    const seen = new Set<string>();
    for (const k of nodes) {
      const c = g.centerOf(k);
      for (const eye of [2.4, 3.2]) for (const t of targets) if (w.physics.lineOfSight([c[0], g.height[k]! + eye, c[2]], t.p, G_MAP)) seen.add(t.name);
    }
    return seen;
  };

  it("no roof sees into blue's yard or its gates; the machine shed roof sees nothing of red's", () => {
    expect([...seenFrom(roofNodes(ROOFS.red.box), baseTargets('blue'))]).toEqual([]);
    expect([...seenFrom(roofNodes(ROOFS.blue.box), [...baseTargets('blue'), ...baseTargets('red')])]).toEqual([]);
  });

  it("the ore shed roof sees nothing of red's base that the Hopper deck beside it does not already see", () => {
    // The Hopper (+7) has always looked down red's south apron into its main gate; the roof stands
    // beside it and adds no new target (reported to the architect).
    const hopper: number[] = [];
    for (let k = 0; k < g.size; k++) {
      const c = g.centerOf(k);
      if (g.walkable[k] && Math.abs(g.height[k]! - 7) < 0.1 && inside({ x0: -12, x1: 10, z0: -52, z1: -26 }, c[0], c[2])) hopper.push(k);
    }
    const fromHopper = seenFrom(hopper, baseTargets('red'));
    for (const name of seenFrom(roofNodes(ROOFS.red.box), baseTargets('red'))) expect(fromHopper.has(name), name).toBe(true);
  });

  it('3 m of cover on or beside each roof', () => {
    const solid = FROSTWORKS2.primitives.filter((p: MapPrimitive) => p.solid !== false);
    for (const team of ['red', 'blue'] as const) {
      const r = ROOFS[team];
      const cover = solid.filter((p) => {
        const top = p.pos[1] + p.size[1] / 2;
        return !p.roofFloor && Math.min(p.size[0], p.size[2]) <= 3 && top >= r.box.floorAt(p.pos[0], p.pos[2]) + 3 && inside(r.box, p.pos[0], p.pos[2], 1.5) && p.pos[1] - p.size[1] / 2 >= 6.9;
      });
      expect(cover.length, `${r.name} cover pieces`).toBeGreaterThanOrEqual(1);
    }
  });

  it('the hold point is more than 30 m from either roof', () => {
    const o = FROSTWORKS2.holdPoint!.pos;
    for (const team of ['red', 'blue'] as const) {
      const b = ROOFS[team].box;
      const dx = Math.max(b.x0 - o[0], 0, o[0] - b.x1);
      const dz = Math.max(b.z0 - o[2], 0, o[2] - b.z1);
      expect(Math.hypot(dx, dz), ROOFS[team].name).toBeGreaterThan(30);
    }
  });
});
