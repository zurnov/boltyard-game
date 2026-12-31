// Nav grid + A* (the small fixture map, tests/fixtures/smallMap.ts): heights, ramps, drops, hazard / terrain costs per chassis, links
// for jump pads and elevators, and dynamic obstacles (props, enemy shields, raised lifts).

import { describe, expect, it } from 'vitest';
import { cellCost, findCellPath, findPath, findRoute } from '../src/sim/nav/astar';
import { blockedCells, traversalActive } from '../src/sim/nav/dynamic';
import { NAV_MAX_STEP } from '../src/sim/nav/grid';
import { makeWorld } from './helpers';

describe('nav grid + A* on the small fixture map', () => {
  it('samples floor heights: plinth, gallery, molten channel, walls', async () => {
    const w = await makeWorld();
    const g = w.nav;
    expect(g.w).toBe(80);
    expect(g.d).toBe(60);
    const plinth = g.cellOf(3, 4);
    expect(g.isWalkable(...plinth)).toBe(true);
    expect(g.height[g.idx(...plinth)]).toBeCloseTo(3, 1);
    const gallery = g.cellOf(5, 27);
    expect(g.height[g.idx(...gallery)]).toBeCloseTo(4, 1);
    const molten = g.cellOf(-17, 10);
    expect(g.hazard[g.idx(...molten)]).toBe(1);
    expect(g.slow[g.idx(...molten)]).toBeCloseTo(0.3, 2);
    // Chimney on the plinth is not floor
    expect(g.isWalkable(...g.cellOf(0, 0))).toBe(false);
    // Props are not baked into the static grid
    const crate = w.map.props![0]!;
    expect(g.isWalkable(...g.cellOf(crate.pos[0], crate.pos[2]))).toBe(true);
  });

  it('finds a path between the bases and climbs to the plinth by ramp only', async () => {
    const w = await makeWorld();
    const g = w.nav;
    const p = findPath(g, w.map.spawns.red[0]!, w.map.spawns.blue[0]!);
    expect(p).not.toBeNull();
    const end = p![p!.length - 1]!;
    expect(Math.hypot(end[0] - 33, end[2])).toBeLessThan(1.5);
    const cells = findCellPath(g, g.cellOf(-20, 0), g.cellOf(3, 4));
    const heights = cells!.map(([i, j]) => g.height[g.idx(i, j)]!);
    expect(Math.max(...heights)).toBeCloseTo(3, 1);
    for (let k = 1; k < heights.length; k++) expect(heights[k]! - heights[k - 1]!).toBeLessThanOrEqual(NAV_MAX_STEP + 1e-3);
  });

  it('may drop off a ledge one way, never climb one', async () => {
    const w = await makeWorld();
    const g = w.nav;
    // From the gallery (4 m) down to the floor in front of it: a drop is the short way.
    const down = findCellPath(g, g.cellOf(0, 26), g.cellOf(0, 21))!;
    expect(down.length).toBeLessThan(10);
    // Up: must go round by a ramp (much longer).
    const up = findCellPath(g, g.cellOf(0, 21), g.cellOf(0, 26))!;
    expect(up.length).toBeGreaterThan(30);
    for (let k = 1; k < up.length; k++) {
      const a = up[k - 1]!;
      const b = up[k]!;
      expect(g.height[g.idx(...b)]! - g.height[g.idx(...a)]!).toBeLessThanOrEqual(NAV_MAX_STEP + 1e-3);
    }
  });

  it('prices hazards and slow ground per chassis (hovers ignore both)', async () => {
    const w = await makeWorld();
    const g = w.nav;
    const k = g.idx(...g.cellOf(-17, 10));
    const wheel = cellCost(g, k, { terrain: 0.2 });
    const tracker = cellCost(g, k, { terrain: 0.6 });
    const hover = cellCost(g, k, { hover: true });
    expect(wheel).toBeGreaterThan(tracker);
    expect(hover).toBeLessThan(tracker);
    const from = g.cellOf(-19.5, 8);
    const to = g.cellOf(-12.5, 8);
    const count = (cells: [number, number][]) => cells.filter(([i, j]) => g.hazard[g.idx(i, j)]).length;
    expect(count(findCellPath(g, from, to, { hover: true })!)).toBeGreaterThan(0);
    expect(count(findCellPath(g, from, to)!)).toBe(0);
  });

  it('uses jump pads and elevators as links when the sim runs them', async () => {
    const w = await makeWorld();
    const g = w.nav;
    expect(traversalActive(w)).toBe(true);
    // From under the gallery near pad B (-10, 15) up to the gallery.
    const withLinks = findRoute(g, [-10, 0, 13], [-4, 4, 27], { links: true })!;
    const walk = findRoute(g, [-10, 0, 13], [-4, 4, 27], { links: false })!;
    expect(withLinks.some((s) => s.link)).toBe(true);
    expect(walk.some((s) => s.link)).toBe(false);
    const len = (r: { pos: number[] }[]) => r.length;
    expect(len(walk)).toBeGreaterThan(0);
    // Elevator link exists from the low stop to the gallery.
    const el = g.allLinks.find((l) => l.kind === 'elevator')!;
    expect(g.height[el.to]).toBeCloseTo(4, 1);
  });

  it('treats live props, enemy shields and raised elevators as blocked cells', async () => {
    const w = await makeWorld();
    const g = w.nav;
    const prop = w.props[0]!;
    const k = g.cellIndexOf(prop.pos);
    expect(blockedCells(w, g, 'red')[k]).toBe(1);
    prop.destroyed = true;
    w.tick++;
    expect(blockedCells(w, g, 'red')[k]).toBe(0);
    // Enemy bulkhead blocks red, not blue.
    w.devices.push({ id: 999, deviceId: 'bulkhead', ownerId: 2, team: 'blue', pos: [0, 0, -18], yaw: 0, hp: 100, maxHp: 100, age: 0, ttl: 5, data: { width: 6, height: 3 } });
    w.tick++;
    const sk = g.cellIndexOf([0, 0, -18]);
    expect(blockedCells(w, g, 'red')[sk]).toBe(1);
    expect(blockedCells(w, g, 'blue')[sk]).toBe(0);
    // A deployed turret is solid for both teams (Stage 5).
    w.devices.push({ id: 998, deviceId: 'pal', ownerId: 2, team: 'blue', pos: [10, 0, -18], yaw: 0, hp: 100, maxHp: 100, age: 0, ttl: 5, data: {} });
    w.tick++;
    const tk = g.cellIndexOf([10, 0, -18]);
    expect(blockedCells(w, g, 'red')[tk]).toBe(1);
    expect(blockedCells(w, g, 'blue')[tk]).toBe(1);
    // A raised elevator fills its shaft.
    const e = w.map.elevators![0]!;
    w.elevators[0]!.offset = e.rise;
    w.tick++;
    expect(blockedCells(w, g, 'red')[g.cellIndexOf(e.pos)]).toBe(1);
    // A path never enters a blocked cell.
    const route = findPath(g, [-2, 0, -14], [2, 0, -22], { blocked: blockedCells(w, g, 'red') })!;
    for (const p of route) expect(blockedCells(w, g, 'red')[g.cellIndexOf(p)]).toBe(0);
  });
});
