// Gulch (gulch2): two sloped roofs robots can drive on, one per team (owner, 2026-11-13: "a way
// to get on the roof, even if that roof is not flat"; and on the way up: "dont use ramps use jump
// pads it will be easier"). Red's Scale house bar and blue's boiler hall carry a gable at 9 m
// (eaves at 7 m) built from `roofFloor` ramps; each is reached by a jump pad in the alley on the
// home side of the building, landing on the home-side slope, and left by driving off an eave (a
// 7 m drop). Measured here: the roofs are floor, each team gets up by its own pad and back down
// by driving, the pair is fair through the pads (own roof within 1.5 s, the enemy at least 8 s
// later), the landing has roof floor for 8 m ahead, nothing on a roof sees into a spawn or a base
// gate, each roof has 3 m cover, and the hold point is far off.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getMap, type MapPrimitive } from '../src/shared/maps';
import type { Team, Vec3 } from '../src/shared/types';
import { findNodePath, findRoute } from '../src/sim/nav/astar';
import { NAV_MAX_FLOOR, type NavGrid } from '../src/sim/nav/grid';
import { fastestFrom } from '../src/sim/nav/measure';
import { MASK_WORLD } from '../src/sim/physics';
import { World } from '../src/sim/World';
import { spec } from './helpers';

const MAP = getMap('gulch2');
/** Own roof times may differ by this much (seconds at 9 m/s, pads counted); the enemy must be this much later. */
const PAIR_DIFF = 1.5;
const ENEMY_LEAD = 8;
const LINKS = { links: true } as const;

interface Roof {
  team: Team;
  name: string;
  /** Building footprint (the roof planes cover it exactly). */
  x0: number;
  x1: number;
  z0: number;
  z1: number;
  /** A point on the ridge (floor height ~9 m). */
  ridge: Vec3;
  /** The pad's name (for the test names) and its centre on the street. */
  pad: { name: string; pos: Vec3 };
}

const ROOFS: Roof[] = [
  { team: 'red', name: 'Scale house', x0: -54, x1: -40, z0: -34, z1: -22, ridge: [-47.5, 8.86, -28], pad: { name: 'back-road pad', pos: [-57.5, 0, -26] } },
  { team: 'blue', name: 'boiler hall', x0: 44, x1: 60, z0: -26, z1: -4, ridge: [52.5, 8.88, -12], pad: { name: 'Pump-shed alley pad', pos: [62, 0, -24] } },
];

let w: World;
let g: NavGrid;
beforeAll(async () => {
  w = await World.create({ map: 'gulch2', mode: 'tdm', players: [spec('A', 'red'), spec('B', 'blue')], seed: 1 });
  g = w.nav;
});
afterAll(() => w?.dispose());

/** Walkable node of the column under (x, z) within `tol` of height y, or -1. */
function nodeAt(x: number, y: number, z: number, tol = 0.5): number {
  const [i, j] = g.cellOf(x, z);
  return g.nodeNear(i, j, y, tol);
}
const inRect = (r: { x0: number; x1: number; z0: number; z1: number }, x: number, z: number): boolean => x > r.x0 && x < r.x1 && z > r.z0 && z < r.z1;
const enemy = (t: Team): Team => (t === 'red' ? 'blue' : 'red');
const padOf = (r: Roof): number => (MAP.jumpPads ?? []).findIndex((p) => Math.hypot(p.pos[0] - r.pad.pos[0], p.pos[2] - r.pad.pos[2]) < 0.1);

/**
 * Eye points (turret height, 2.4 m over the floor) at every 0.5 m where a robot fits on the roof:
 * the top floor found by a ray down is a roof slope (not a stack top or a rail), and no solid lies
 * within the capsule's radius around it.
 */
function eyes(r: Roof): Vec3[] {
  const out: Vec3[] = [];
  for (let x = r.x0 + 0.25; x < r.x1; x += 0.5) {
    for (let z = r.z0 + 0.25; z < r.z1; z += 0.5) {
      const hit = w.physics.raycast([x, 30, z], [0, -1, 0], 40, MASK_WORLD);
      // (standing on a roof slope only: not on a stack top or a rail)
      if (!hit || hit.tag.kind !== 'map' || !MAP.primitives[hit.tag.primIndex]?.roofFloor) continue;
      const y = hit.point[1];
      if (w.physics.nearSolid([x, y + 1.7, z], 0.9, MASK_WORLD)) continue;
      out.push([x, y + 2.4, z]);
    }
  }
  return out;
}

describe('gulch2 reachable roofs', () => {
  const roofPieces = (): MapPrimitive[] => MAP.primitives.filter((p) => p.roofFloor);

  it('the roofs are built from roofFloor ramps at 1 : 3 or shallower, two per roof (a gable, eaves 7 m, ridge 9 m)', () => {
    const pieces = roofPieces();
    expect(pieces.length, 'roofFloor pieces').toBe(4);
    for (const p of pieces) {
      expect(p.kind).toBe('ramp');
      expect(p.size[1] / p.size[2], `pitch of the piece at ${p.pos.join(', ')}`).toBeLessThanOrEqual(1 / 3 + 1e-9);
    }
    for (const r of ROOFS) {
      const mine = pieces.filter((p) => inRect(r, p.pos[0], p.pos[2]));
      expect(mine.length, `${r.name}: two slopes`).toBe(2);
      for (const p of mine) {
        expect(p.pos[1] - p.size[1] / 2, `${r.name}: eave`).toBeCloseTo(7, 6);
        expect(p.pos[1] + p.size[1] / 2, `${r.name}: ridge`).toBeCloseTo(9, 6);
      }
    }
  });

  it('no ramp climbs to a roof: the only ramps reaching 7 m are the old ones (the Freight shed and the Water-tower house)', () => {
    const climbs = MAP.primitives.filter((p) => p.kind === 'ramp' && !p.roofFloor && p.pos[1] + p.size[1] / 2 >= 6.9 && p.pos[1] - p.size[1] / 2 < 1);
    expect(climbs.map((p) => `${p.pos[0]},${p.pos[2]}`).sort()).toEqual(['-50.5,-66', '66.5,-44']);
  });

  for (const r of ROOFS) {
    it(`${r.name} (${r.team}): walkable floor at the ridge, above the 7 m limit`, () => {
      const k = nodeAt(r.ridge[0], r.ridge[1], r.ridge[2]);
      expect(k, 'walkable node on the ridge').toBeGreaterThanOrEqual(0);
      expect(g.height[k]!).toBeGreaterThan(NAV_MAX_FLOOR);
    });

    it(`${r.name} (${r.team}): the ${r.pad.name} lands on the roof's home slope with roof floor 8 m straight ahead`, () => {
      const i = padOf(r);
      expect(i, 'the pad exists').toBeGreaterThanOrEqual(0);
      const p = MAP.jumpPads![i]!;
      expect(p.stopOnLanding).toBe(true);
      expect(inRect(r, p.target[0], p.target[2]), 'lands inside the roof footprint').toBe(true);
      expect(nodeAt(p.target[0], p.target[1], p.target[2], 0.3), 'walkable roof floor at the landing').toBeGreaterThanOrEqual(0);
      const dx = Math.sign(p.target[0] - p.pos[0]);
      const dz = Math.sign(p.target[2] - p.pos[2]);
      let prev = p.target[1];
      for (let d = 1; d <= 8; d++) {
        const x = p.target[0] + dx * d;
        const z = p.target[2] + dz * d;
        const hit = w.physics.raycast([x, 30, z], [0, -1, 0], 40, MASK_WORLD);
        expect(hit, `floor ${d} m ahead`).not.toBeNull();
        expect(Math.abs(hit!.point[1] - prev), `no drop ${d} m ahead`).toBeLessThan(0.6);
        expect(hit!.point[1]).toBeGreaterThan(6.9);
        prev = hit!.point[1];
      }
      // more than 1 m outside the hold ring
      const h = MAP.holdPoint!;
      expect(Math.hypot(p.pos[0] - h.pos[0], p.pos[2] - h.pos[2]) - (p.radius ?? 1.6) - h.radius).toBeGreaterThan(1);
    });

    it(`${r.name} (${r.team}): every ${r.team} spawn gets up by the ${r.pad.name}`, () => {
      const i = padOf(r);
      for (const s of MAP.spawns[r.team]) {
        const route = findRoute(g, s, r.ridge, LINKS);
        expect(route, `route from ${s.join(', ')}`).not.toBeNull();
        expect(route!.some((st) => st.link?.kind === 'pad' && st.link.index === i), 'the route uses the pad').toBe(true);
      }
      // and there is no way up without pads or lifts
      expect(findNodePath(g, MAP.spawns[r.team][0]!, r.ridge, { links: false }), 'no ramp route').toBeNull();
    });

    it(`${r.name} (${r.team}): a way back down by driving off an eave (no pad), so the roof is no pit`, () => {
      const top = nodeAt(r.ridge[0], r.ridge[1], r.ridge[2]);
      expect(findNodePath(g, g.centerOf(top), MAP.spawns[r.team][0]!, { links: false }), 'ridge -> spawn').not.toBeNull();
    });

    it(`${r.name} (${r.team}): 3 m cover stands on the roof (a stack through the ridge)`, () => {
      const stacks = MAP.primitives.filter((p) => !p.roofFloor && p.kind !== 'ramp' && inRect(r, p.pos[0], p.pos[2]) && p.pos[1] - p.size[1] / 2 >= 6.9 && p.pos[1] + p.size[1] / 2 >= 9 + 3);
      expect(stacks.length, 'cover pieces 3 m over the ridge').toBeGreaterThanOrEqual(1);
    });

    it(`${r.name} (${r.team}): no standing point sees into either spawn or a base gate`, () => {
      const E = eyes(r);
      expect(E.length, 'eye points').toBeGreaterThan(300);
      const targets: { what: string; p: Vec3 }[] = [];
      for (const t of ['red', 'blue'] as const) {
        for (const s of MAP.spawns[t]) for (const y of [1, 2.6]) targets.push({ what: `${t} spawn ${s[0]},${s[2]} @${y}`, p: [s[0], y, s[2]] });
        for (const e of MAP.fairness!.entrances[t]) targets.push({ what: `${t} ${e.name}`, p: [e.pos[0], 1.6, e.pos[2]] });
      }
      const seen = targets.filter((q) => E.some((e) => w.physics.lineOfSight(e, q.p))).map((q) => q.what);
      expect(seen).toEqual([]);
    });

    it(`${r.name} (${r.team}): more than 30 m from the hold point`, () => {
      const h = MAP.holdPoint!;
      const dx = Math.max(r.x0 - h.pos[0], 0, h.pos[0] - r.x1);
      const dz = Math.max(r.z0 - h.pos[2], 0, h.pos[2] - r.z1);
      expect(Math.hypot(dx, dz) - h.radius).toBeGreaterThan(30);
    });
  }

  it("fair pair through the pads: own roof within 1.5 s of each other, the enemy (by the owner's pad) at least 8 s later", () => {
    const own: Record<Team, number> = { red: 0, blue: 0 };
    for (const r of ROOFS) {
      const mine = fastestFrom(g, MAP.spawns[r.team], r.ridge, LINKS);
      const theirs = fastestFrom(g, MAP.spawns[enemy(r.team)], r.ridge, LINKS);
      expect(mine, `${r.team} -> ${r.name}`).not.toBeNull();
      expect(theirs, `${enemy(r.team)} -> ${r.name}`).not.toBeNull();
      own[r.team] = mine!;
      expect(theirs! - mine!, `${r.name}: ${r.team} ${mine!.toFixed(1)} s, ${enemy(r.team)} ${theirs!.toFixed(1)} s`).toBeGreaterThanOrEqual(ENEMY_LEAD);
    }
    expect(Math.abs(own.red - own.blue), `red ${own.red.toFixed(1)} s, blue ${own.blue.toFixed(1)} s`).toBeLessThanOrEqual(PAIR_DIFF);
  });
});
