// Map data checks (§2.9): size, symmetry (or measured fairness), required features, and nav proofs that every spawn
// reaches every objective and pick-up spot by ramp alone, that pads / elevators link real
// floor, that jump-pad arcs are clear, and that there are no pits a robot can fall into
// but not leave.

import { describe, expect, it } from 'vitest';
import { GRAVITY } from '../src/shared/constants';
import { BATTLE_MAP_IDS, battleMaps, DEFAULT_MAP_ID, getMap, listMaps, mapIdOrDefault, type MapDef, type MapPrimitive } from '../src/shared/maps';
import { QUICK_PLAY_MAPS } from '../server/GameServer';
import { isDevMap, registerDevMap } from '../src/shared/maps/devMaps';
import { swapTeam } from '../src/shared/maps/kit';
import type { Vec3 } from '../src/shared/types';
import { findRoute } from '../src/sim/nav/astar';
import { NAV_LEDGE_FACE, NAV_MAX_STEP, type NavGrid } from '../src/sim/nav/grid';
import { fairnessReport } from '../src/sim/nav/measure';
import { G_MAP, MASK_MAP_ONLY } from '../src/sim/physics';
import { aimDir, yawRight } from '../src/shared/math';
import { aimOriginAt, CAMERA_BOOM, HEAD_VISUAL_TOP, ROBOT_VISUAL_TOP } from '../src/shared/robotLayout';
import { launchVelocity } from '../src/sim/traversal';
import { World } from '../src/sim/World';
import { FIXTURE_SMALL } from './fixtures/smallMap';
import { spec } from './helpers';

/**
 * Dev maps held to the same contract as the rotation (registered here on demand, never in the
 * rotation): issue #91, the Gulch on sculpted terrain.
 */
const DEV = ['gulch3'];
for (const id of DEV) registerDevMap(id);
const COMBAT = ['foundry2', 'gulch2', 'drydock2', 'frostworks2', 'wrenfield2', ...DEV];
/** The large maps (Stage 12 on: about 3x the area of a 128 x 88 m map); no props. */
const XL = new Set(['foundry2', 'gulch2', 'drydock2', 'frostworks2', 'wrenfield2', ...DEV]);
/**
 * Maps without mirror symmetry (the Foundry rework and later): three levels, and fairness is
 * measured on the nav grid from what the map declares (MapDef.fairness) instead of mirrored.
 */
const MEASURED = new Set(['foundry2', 'gulch2', 'drydock2', 'frostworks2', 'wrenfield2', ...DEV]);
/**
 * Seconds (at 9 m/s) the two teams may differ at contested ground and on objective runs,
 * measured with every lift shaft shut (the worst case, issue 148).
 */
const FAIR_DIFF = 1;
/** Seconds the owners must reach each base entrance before the enemy can. */
const MIN_HOME_LEAD = 8;
const ALL = [...COMBAT, 'testyard'];

async function worldFor(id: string): Promise<World> {
  return World.create({ map: id, mode: 'tdm', players: [spec('A', 'red'), spec('B', 'blue')], seed: 1 });
}

const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;
function hasMirror(p: MapPrimitive, all: MapPrimitive[]): boolean {
  const swap = swapTeam(p.material);
  const rot = p.rotY ?? 0;
  return all.some(
    (q) =>
      q.kind === p.kind &&
      q.material === swap &&
      near(q.pos[0], -p.pos[0]) &&
      near(q.pos[1], p.pos[1]) &&
      near(q.pos[2], p.pos[2]) &&
      q.size.every((v, i) => near(v, p.size[i]!)) &&
      (near(((q.rotY ?? 0) + rot) % 360, 0) || (p.kind !== 'ramp' && near(Math.abs((q.rotY ?? 0) + rot), 180)) || (p.kind === 'cylinder')),
  );
}
/**
 * Issue #91: terrain steeper than nav's 30° (a bank, a cliff) is not floor, but it is no pit
 * either when it runs down to floor: a robot on it drives back up (to 35°) or slides down (from
 * 40°) onto the floor at its foot. Follows the steepest way down, terrain to terrain, from node k.
 */
function slidesToFloor(g: NavGrid, k: number): boolean {
  for (let n = 0; n < 400; n++) {
    if (g.walkable[k]) return true;
    if (g.terrain[k] !== 1) return false;
    const [i, j] = g.ijOf(k);
    let next = -1;
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]] as const) {
      if (!g.inBounds(i + di, j + dj)) continue;
      for (let l = 0; l < g.layers; l++) {
        const q = g.node(i + di, j + dj, l);
        if (g.exists[q] && g.terrain[q] === 1 && g.height[q]! < g.height[next < 0 ? k : next]! && g.height[k]! - g.height[q]! < NAV_LEDGE_FACE) next = q;
      }
    }
    if (next < 0) return false;
    k = next;
  }
  return false;
}
const mirrorPt = (a: Vec3, list: Vec3[]) => list.some((b) => near(b[0], -a[0]) && near(b[1], a[1]) && near(b[2], a[2]));

describe('map data', () => {
  it('registers the Test Yard and the five large maps (foundry2, gulch2, drydock2, frostworks2, wrenfield2)', () => {
    expect(listMaps().map((m) => m.id).filter((id) => !isDevMap(id)).sort()).toEqual(ALL.filter((id) => !isDevMap(id)).sort());
  });

  it('the random rotation (Battle button, online quick play) holds the five large maps; the default map is one of them', () => {
    expect([...BATTLE_MAP_IDS].sort()).toEqual(['drydock2', 'foundry2', 'frostworks2', 'gulch2', 'wrenfield2']);
    expect(battleMaps().map((m) => m.id).sort()).toEqual(['drydock2', 'foundry2', 'frostworks2', 'gulch2', 'wrenfield2']);
    expect([...QUICK_PLAY_MAPS].sort()).toEqual(['drydock2', 'foundry2', 'frostworks2', 'gulch2', 'wrenfield2']);
    expect(BATTLE_MAP_IDS).toContain(DEFAULT_MAP_ID);
  });

  for (const id of ALL) {
    describe(id, () => {
      const m: MapDef = getMap(id);
      const combat = COMBAT.includes(id);
      const xl = XL.has(id);
      const measured = MEASURED.has(id);

      it('has the required features', () => {
        const w = m.bounds.maxX - m.bounds.minX;
        const d = m.bounds.maxZ - m.bounds.minZ;
        expect(w).toBeGreaterThanOrEqual(combat ? 76 : 60);
        expect(w).toBeLessThanOrEqual(xl ? 260 : 90);
        expect(d).toBeGreaterThanOrEqual(combat ? 56 : 40);
        expect(d).toBeLessThanOrEqual(xl ? 180 : 66);
        if (xl) expect((w * d) / (128 * 88)).toBeGreaterThanOrEqual(measured ? 2.5 : 3);
        expect(m.spawns.red).toHaveLength(5);
        expect(m.spawns.blue).toHaveLength(5);
        if (combat) {
          expect(m.pickups.length).toBeGreaterThanOrEqual(8);
          expect(m.pickups.length).toBeLessThanOrEqual(xl ? 24 : 12);
          expect(m.jumpPads!.length).toBeGreaterThanOrEqual(2);
          if (!xl) expect(m.props!.length).toBeGreaterThanOrEqual(10);
        } else {
          expect(m.pickups.length).toBeGreaterThanOrEqual(4);
          expect(m.jumpPads!.length).toBeGreaterThanOrEqual(1);
        }
        expect(m.elevators!.length).toBeGreaterThanOrEqual(1);
        expect(m.primitives.some((p) => (p.slow ?? 0) > 0)).toBe(true);
        // Real height variation: some floor at least 3 m up.
        expect(m.primitives.some((p) => (p.material === 'platform' || p.material === 'deck') && p.pos[1] + p.size[1] / 2 >= 3)).toBe(true);
        // Every material tag has a palette colour.
        for (const p of m.primitives) expect(m.palette.materials[p.material], `${p.material}`).toBeDefined();
        // Spawns face the enemy half.
        expect(m.spawnYaw.red).toBe(90);
        expect(m.spawnYaw.blue).toBe(-90);
        for (const s of m.spawns.red) expect(s[0]).toBeLessThan(0);
      });

      if (measured) {
        it('is not mirrored, has three levels, and is fair by measurement', async () => {
          expect(m.primitives.every((p) => hasMirror(p, m.primitives))).toBe(false);
          const f = m.fairness!;
          expect(f.contested.length).toBeGreaterThanOrEqual(6);
          expect(f.entrances.red.length).toBeGreaterThanOrEqual(2);
          expect(f.entrances.red.length).toBeLessThanOrEqual(3);
          expect(f.entrances.blue).toHaveLength(f.entrances.red.length);
          const w = await worldFor(id);
          const g = w.nav;
          // Three levels of floor a robot can stand on: sunk, street, upper.
          let sunk = 0;
          let upper = 0;
          for (let k = 0; k < g.size; k++) {
            if (!g.walkable[k]) continue;
            if (g.height[k]! <= -4) sunk++;
            if (g.height[k]! >= 6) upper++;
          }
          expect(sunk).toBeGreaterThan(500);
          expect(upper).toBeGreaterThan(500);
          // Every declared point stands on floor at its own height.
          for (const c of [...f.contested, ...f.entrances.red, ...f.entrances.blue]) {
            const k = g.nearestCell(c.pos, 1.5);
            expect(k, `${c.name} on floor`).toBeGreaterThanOrEqual(0);
            expect(Math.abs(g.height[k]! - c.pos[1]), `${c.name} height`).toBeLessThan(0.3);
          }
          const r = fairnessReport(m, g);
          for (const c of r.contested) expect(Math.abs(c.diff), `contested ${c.name}: red ${c.red.toFixed(1)} s, blue ${c.blue.toFixed(1)} s`).toBeLessThanOrEqual(FAIR_DIFF);
          for (const o of r.objectives) expect(Math.abs(o.diff), `objective ${o.name}: red ${o.red.toFixed(1)} s, blue ${o.blue.toFixed(1)} s`).toBeLessThanOrEqual(FAIR_DIFF);
          for (const e of r.entrances) expect(e.lead, `${e.team} ${e.name}: owners lead`).toBeGreaterThanOrEqual(MIN_HOME_LEAD);
          // No race to contested ground or on an objective depends on a lift's phase (issue 148):
          // none is quicker with the lifts down. A robot that sets off on a route through a shaft
          // waits up to 2 × travel + dwell when the platform rises, a loss the static times above
          // cannot show (Drydock's Customs house lift: 0.1 s on the grid, about 12 s in matches,
          // issue 147). An enemy's way to a base entrance may: there the owners' lead must hold
          // with the enemy at its fastest, the lifts down.
          const races = r.liftDependent.filter((d) => d.kind !== 'entrance');
          expect(
            races.map((d) => `${d.team} → ${d.name}: ${d.down.toFixed(2)} s with the lifts down, ${d.worst.toFixed(2)} s with the shafts shut`),
            'races that depend on a lift',
          ).toEqual([]);
          for (const d of r.liftDependent) {
            if (d.kind !== 'entrance') continue;
            const e = r.entrances.find((x) => x.team === d.owner && x.name === d.name)!;
            const lead = d.team === d.owner ? e.lead : e.lead - (d.worst - d.down);
            expect(lead, `${d.owner} ${d.name}: owners lead with the lifts down`).toBeGreaterThanOrEqual(MIN_HOME_LEAD);
          }
          // Matching entrances give their owners about the same head start.
          for (let i = 0; i < f.entrances.red.length; i++) {
            const red = r.entrances.find((e) => e.team === 'red' && e.name === f.entrances.red[i]!.name)!;
            const blue = r.entrances.find((e) => e.team === 'blue' && e.name === f.entrances.blue[i]!.name)!;
            expect(Math.abs(red.lead - blue.lead), `${red.name}: red leads ${red.lead.toFixed(1)} s, blue ${blue.lead.toFixed(1)} s`).toBeLessThanOrEqual(1.5);
          }
          w.dispose();
        });
      } else if (combat) {
        it('is mirror-symmetric across x = 0', () => {
          for (const p of m.primitives) expect(hasMirror(p, m.primitives), JSON.stringify(p)).toBe(true);
          for (const s of m.spawns.red) expect(mirrorPt(s, m.spawns.blue)).toBe(true);
          for (const k of ['bases', 'batteries', 'bombSpawns', 'bombTargets'] as const) expect(mirrorPt(m[k].red, [m[k].blue])).toBe(true);
          for (const p of m.pickups) expect(mirrorPt(p, m.pickups)).toBe(true);
          for (const p of m.jumpPads!) expect(m.jumpPads!.some((q) => mirrorPt(p.pos, [q.pos]) && mirrorPt(p.target, [q.target]))).toBe(true);
          for (const e of m.elevators!) expect(mirrorPt(e.pos, m.elevators!.map((q) => q.pos))).toBe(true);
          for (const p of m.props!) expect(mirrorPt(p.pos, m.props!.map((q) => q.pos))).toBe(true);
        });
      }

      it('every spawn reaches every objective and pick-up by ramp (no pads/elevators)', async () => {
        const w = await worldFor(id);
        const g = w.nav;
        const goals: Vec3[] = [...m.pickups];
        if (combat) for (const t of ['red', 'blue'] as const) goals.push(m.batteries[t], m.bombSpawns[t], m.bombTargets[t], m.bases[t]);
        goals.push(...m.spawns.red, ...m.spawns.blue);
        for (const goal of goals) {
          const k = g.cellIndexOf(goal);
          expect(g.walkable[k], `goal ${goal} on floor`).toBe(1);
          expect(Math.abs(g.height[k]! - goal[1]), `goal ${goal} height`).toBeLessThan(0.3);
        }
        for (const s of [...m.spawns.red, ...m.spawns.blue]) {
          for (const goal of goals) {
            const r = findRoute(g, s, goal, { links: false });
            expect(r, `${s} -> ${goal}`).not.toBeNull();
            const end = r!.length ? r![r!.length - 1]!.pos : s;
            expect(Math.hypot(end[0] - goal[0], end[2] - goal[2]), `${s} -> ${goal}`).toBeLessThan(1.2);
          }
        }
        w.dispose();
      });

      it('jump pads and elevators link floor to floor, and pads are clear', async () => {
        const w = await worldFor(id);
        const g = w.nav;
        expect(g.allLinks.filter((l) => l.kind === 'pad')).toHaveLength(m.jumpPads!.length);
        expect(g.allLinks.filter((l) => l.kind === 'elevator')).toHaveLength(m.elevators!.length);
        for (const e of m.elevators!) {
          const l = g.allLinks.find((x) => x.kind === 'elevator' && x.entry[0] === e.pos[0] && x.entry[2] === e.pos[2])!;
          expect(Math.abs(g.height[l.to]! - (e.pos[1] + e.rise))).toBeLessThan(0.35);
          expect(Math.abs(g.height[l.from]! - e.pos[1])).toBeLessThan(0.35);
        }
        for (const p of m.jumpPads!) {
          const k = g.cellIndexOf(p.target);
          expect(g.walkable[k], `pad target ${p.target}`).toBe(1);
          expect(Math.abs(g.height[k]! - p.target[1])).toBeLessThan(0.3);
          expect(g.walkable[g.cellIndexOf(p.pos)]).toBe(1);
          // Sample the arc (capsule centre ~1.5 m up) and make sure nothing solid is in the way.
          const { vel, time } = launchVelocity(p.pos, p.target, p.apex);
          let prev: Vec3 = [p.pos[0], p.pos[1] + 1.5, p.pos[2]];
          for (let t = 0.05; t <= time - 0.15; t += 0.05) {
            const cur: Vec3 = [p.pos[0] + vel[0] * t, p.pos[1] + 1.5 + vel[1] * t - 0.5 * GRAVITY * t * t, p.pos[2] + vel[2] * t];
            expect(w.physics.lineOfSight(prev, cur, G_MAP), `pad ${p.pos} arc at t=${t.toFixed(2)}`).toBe(true);
            prev = cur;
          }
        }
        w.dispose();
      });

      it('has no pits: every drop from floor lands on floor a robot can leave', async () => {
        const w = await worldFor(id);
        const g = w.nav;
        let traps = 0;
        // Layer-aware: from every floor node, a step off an edge either reaches level floor, is
        // stopped by a ledge face, or falls onto the next floor below — which must be walkable.
        for (let a = 0; a < g.size; a++) {
          if (!g.walkable[a]) continue;
          const [i, j] = g.ijOf(a);
          const h = g.height[a]!;
          for (const [di, dj] of [
            [1, 0],
            [-1, 0],
            [0, 1],
            [0, -1],
          ] as const) {
            const ni = i + di;
            const nj = j + dj;
            if (!g.inBounds(ni, nj) || g.stepTo(a, di, dj, true) >= 0) continue;
            let level = false;
            let face = false;
            let fall = -1;
            for (let l = 0; l < g.layers; l++) {
              const k = g.node(ni, nj, l);
              if (!g.exists[k]) continue;
              const dh = g.height[k]! - h;
              if (Math.abs(dh) <= NAV_MAX_STEP) level = true;
              else if (dh > NAV_MAX_STEP && dh < 2.5) face = true;
              else if (dh < -NAV_MAX_STEP && (fall < 0 || g.height[k]! > g.height[fall]!)) fall = k;
            }
            if (!level && !face && fall >= 0 && !g.walkable[fall] && !slidesToFloor(g, fall)) traps++;
          }
        }
        expect(traps).toBe(0);
        w.dispose();
      });

      it('camera room at every player spawn: full boom along the facing and ±45°, robot in clear view', async () => {
        // §5 Stage 7 — match-start view: the fixed aim line puts the camera CAMERA_BOOM behind P0
        // (pitch -0.1 rad at spawn). Sphere-ish cast (centre + four 0.3 m offsets) to the boom +
        // 0.6 m, and clear sight lines from the camera to the robot's feet, waist and top, for
        // the lowest and highest P0 (Goggles / Periscope, no hover). Test Yard: the player is red.
        const w = await worldFor(id);
        const teams = id === 'testyard' ? (['red'] as const) : (['red', 'blue'] as const);
        const bad: string[] = [];
        for (const t of teams) {
          for (const s of m.spawns[t]) {
            for (const dy of [0, -45, 45]) {
              for (const top of [HEAD_VISUAL_TOP.goggles!, ROBOT_VISUAL_TOP]) {
                const yaw = ((m.spawnYaw[t] + dy) * Math.PI) / 180;
                const f = aimDir(yaw, -0.1);
                const back: Vec3 = [-f[0], -f[1], -f[2]];
                const r = yawRight(yaw);
                const O = aimOriginAt(s, 0, top);
                for (const [ox, oy, oz] of [[0, 0, 0], [r[0] * 0.3, 0, r[2] * 0.3], [-r[0] * 0.3, 0, -r[2] * 0.3], [0, 0.3, 0], [0, -0.3, 0]]) {
                  const h = w.physics.raycast([O[0] + ox!, O[1] + oy!, O[2] + oz!], back, CAMERA_BOOM + 0.6, MASK_MAP_ONLY);
                  if (h) bad.push(`${t} ${s} yaw ${dy}: boom hits at ${h.distance.toFixed(2)}`);
                }
                const C: Vec3 = [O[0] + back[0] * CAMERA_BOOM, O[1] + back[1] * CAMERA_BOOM, O[2] + back[2] * CAMERA_BOOM];
                for (const [lat, y] of [[0, 0.15], [0.9, 0.3], [-0.9, 0.3], [0, 1.4], [0, top - 0.2]]) {
                  const P: Vec3 = [s[0] + r[0] * lat!, s[1] + y!, s[2] + r[2] * lat!];
                  if (!w.physics.lineOfSight(C, P, G_MAP)) bad.push(`${t} ${s} yaw ${dy}: robot point ${lat},${y} hidden`);
                }
              }
            }
          }
        }
        expect(bad).toEqual([]);
        w.dispose();
      });
    });
  }
});

describe('range scale by map size', () => {
  it('small maps play as before; large maps reach further', async () => {
    const { mapRangeScale } = await import('../src/shared/maps/types');
    const { preferredRange } = await import('../src/sim/ai/tactics');
    // small maps (the 80 x 60 m fixture, the Test Yard) play as before; 128 m long reaches 1.28;
    // 200 m and more reach twice as far (the five large maps are 196-208 m long)
    for (const m of [FIXTURE_SMALL, getMap('testyard')]) expect(mapRangeScale(m), m.id).toBe(1);
    expect(mapRangeScale({ bounds: { minX: -64, maxX: 64, minZ: -44, maxZ: 44 } })).toBeCloseTo(1.28, 2);
    expect(mapRangeScale({ bounds: { minX: -120, maxX: 120, minZ: -84, maxZ: 84 } })).toBe(2);
    for (const m of battleMaps()) expect(mapRangeScale(m), m.id).toBeGreaterThanOrEqual(1.96);
    const sniper = { family: 'precision', range: 150, dps: 50 } as unknown as Parameters<typeof preferredRange>[0];
    const shotgun = { family: 'pellets', range: 20, dps: 50 } as unknown as Parameters<typeof preferredRange>[0];
    expect(preferredRange(sniper)).toBe(45);
    expect(preferredRange(sniper, 2)).toBe(75); // half the gun's range, no longer capped at 45
    expect(preferredRange(shotgun, 2)).toBe(preferredRange(shotgun)); // bounded by its own range
  });
});

describe('saved data naming a map that has left the game', () => {
  // Profiles, lobby settings, quick-start URLs and telemetry in the wild may still name the old
  // small maps (removed 2026-11): reading one gives the default map instead of throwing.
  it('a removed or unknown map id reads as the default map; a registered one as itself', () => {
    for (const old of ['foundry', 'drydock', 'frostworks', 'gulch', 'wrenfield', 'highmark', 'no-such-map', '', null, undefined]) expect(mapIdOrDefault(old), String(old)).toBe(DEFAULT_MAP_ID);
    for (const m of listMaps()) expect(mapIdOrDefault(m.id)).toBe(m.id);
    expect(getMap(DEFAULT_MAP_ID).id).toBe('foundry2');
  });
});
