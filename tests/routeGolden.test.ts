// Golden routes (issue #134): the A* and the smoother were made cheaper, not different. On every
// map, seeded start / goal pairs under every kind of option a bot passes (links, hover, terrain,
// hazards, blocked cells, a small expansion cap) must give exactly the route the pre-#134 code
// gives (tests/fixtures/astarReference.ts, a frozen copy of it): same nodes, same waypoints,
// same links, same nulls. Same routes keep same-seed matches identical.

import { describe, expect, it } from 'vitest';
import { BATTLE_MAP_IDS } from '../src/shared/maps';
import { Rng } from '../src/shared/rng';
import type { Vec3 } from '../src/shared/types';
import { findCellPath, findNodePath, findRoute, gridLineClear, smoothPath, type PathOptions } from '../src/sim/nav/astar';
import type { NavGrid } from '../src/sim/nav/grid';
import { World } from '../src/sim/World';
import * as ref from './fixtures/astarReference';
import { spec } from './helpers';

const MAPS = [...BATTLE_MAP_IDS, 'testyard'];
const PAIRS = 24;

function walkableNodes(g: NavGrid): number[] {
  const out: number[] = [];
  for (let k = 0; k < g.size; k++) if (g.walkable[k]) out.push(k);
  return out;
}

/** A point near node k, as a robot standing there would give it. */
function near(g: NavGrid, k: number, rng: Rng): Vec3 {
  const c = g.centerOf(k);
  return [c[0] + rng.range(-0.45, 0.45), c[1] + rng.range(0, 0.6), c[2] + rng.range(-0.45, 0.45)];
}

/** Seeded clumps of blocked cells (props, shields, raised lifts), some over the route ends. */
function blockedMask(g: NavGrid, nodes: number[], rng: Rng, ends: number[]): Uint8Array {
  const out = new Uint8Array(g.size);
  const stamp = (k: number, r: number): void => {
    const [ci, cj] = g.ijOf(k);
    for (let dj = -r; dj <= r; dj++) for (let di = -r; di <= r; di++) for (const q of g.nodesAt(ci + di, cj + dj)) out[q] = 1;
  };
  for (let n = 0; n < 60; n++) stamp(rng.pick(nodes), rng.int(0, 2));
  for (const k of ends) if (rng.chance(0.3)) stamp(k, 1);
  return out;
}

/** Blocked cells in a square ring r columns out from node k (all floors), the inside left open. */
function ringAround(g: NavGrid, k: number, r: number): Uint8Array {
  const out = new Uint8Array(g.size);
  const [ci, cj] = g.ijOf(k);
  for (let dj = -r; dj <= r; dj++) {
    for (let di = -r; di <= r; di++) {
      if (Math.max(Math.abs(di), Math.abs(dj)) !== r) continue;
      for (const q of g.nodesAt(ci + di, cj + dj)) out[q] = 1;
    }
  }
  return out;
}

describe('golden routes: the optimised A* and smoother return what the pre-#134 code returns', () => {
  for (const id of MAPS) {
    it(`${id}: findRoute, findNodePath, findCellPath and smoothPath match the reference`, async () => {
      const w = await World.create({ map: id, mode: 'tdm', players: [spec('A', 'red'), spec('B', 'blue')], seed: 1 });
      const g = w.nav;
      const nodes = walkableNodes(g);
      const rng = new Rng(0x134 ^ id.length * 7919 ^ id.charCodeAt(0));
      const pts: [Vec3, Vec3][] = [];
      // Long cross-map runs (spawn to the far objectives), the costly plans.
      const m = w.map;
      for (const t of ['red', 'blue'] as const) {
        const o = t === 'red' ? 'blue' : 'red';
        pts.push([m.spawns[t][0]!, m.bases[o]], [m.spawns[t][0]!, m.bombTargets[o]], [m.spawns[t][0]!, m.spawns[o][0]!]);
      }
      for (let n = 0; n < PAIRS; n++) pts.push([near(g, rng.pick(nodes), rng), near(g, rng.pick(nodes), rng)]);
      let routes = 0;
      for (const [from, to] of pts) {
        const ends = [g.nearestCell(from, 6), g.nearestCell(to, 12)].filter((k) => k >= 0);
        const variants: PathOptions[] = [
          { links: false },
          { links: true, hazardCost: 8, terrain: rng.range(0, 0.6) },
          { links: true, hover: true },
          { links: true, hazardCost: 8, blocked: blockedMask(g, nodes, rng, ends) },
          { links: true, maxExpand: rng.int(50, 3000) },
          // A goal walled in by blocked cells (a robot behind a shield): without a link over the
          // ring, or one in it, the search can only fail.
          { links: rng.chance(0.5), blocked: ringAround(g, ends[1] ?? ends[0] ?? 0, rng.int(1, 3)) },
        ];
        for (const opts of variants) {
          const got = findRoute(g, from, to, opts);
          expect(got, `${id} ${from} -> ${to} ${JSON.stringify({ ...opts, blocked: !!opts.blocked })}`).toEqual(ref.findRoute(g, from, to, opts));
          if (got) routes++;
          const nodePath = findNodePath(g, from, to, opts);
          expect(nodePath).toEqual(ref.findNodePath(g, from, to, opts));
          if (nodePath) for (const avoid of [true, false]) expect(smoothPath(g, nodePath, avoid, opts.blocked)).toEqual(ref.smoothPath(g, nodePath, avoid, opts.blocked));
        }
        const a = g.cellOf(from[0], from[2]);
        const b = g.cellOf(to[0], to[2]);
        expect(findCellPath(g, a, b, { links: true })).toEqual(ref.findCellPath(g, a, b, { links: true }));
      }
      // The check means something: most of these searches find a route.
      expect(routes).toBeGreaterThan(pts.length * 2);
      // Straight-drive checks between any two floor nodes, near and far, through walls and not.
      const mask = blockedMask(g, nodes, rng, []);
      let clear = 0;
      for (let n = 0; n < 1500; n++) {
        const a = rng.pick(nodes);
        const [ai, aj] = g.ijOf(a);
        const r = rng.pick([4, 12, 40, 400]);
        const near = g.nodesAt(ai + rng.int(-r, r), aj + rng.int(-r, r));
        const b = near.length ? rng.pick(near) : rng.pick(nodes);
        const avoid = rng.chance(0.5);
        const blocked = rng.chance(0.3) ? mask : undefined;
        const got = gridLineClear(g, a, b, avoid, blocked);
        expect(got, `${id} line ${a} -> ${b}`).toBe(ref.gridLineClear(g, a, b, avoid, blocked));
        if (got) clear++;
      }
      expect(clear).toBeGreaterThan(50);
      w.dispose();
    });
  }
});
