// Drydock: the ship's deck robots can drive on (owner, 2026-11-13: "a way to get on the roof, even
// if that roof is not flat"; then "dont use ramps use jump pads it will be easier"). Both halves of
// the hull top are floor at +10 m, marked `roofFloor`: the bow deck (east, with the sloped
// forecastle rising 1 : 3 to +13 m) and the stern deck (west, round the deckhouse). The way up is
// jump pads only: two per deck, both on the half of the map the deck stands over (red's onto the
// stern, blue's onto the bow), one from the Hull road (north) and one from the Hull alley (south).
// Each deck is its own team's high ground: the owners are there first by about 8 s or more.
// Railed along the hull's sides, closed by the breakwater (bow) and the poop (stern): the ways
// down are the 3 m drops onto the Saddle and the forecastle's sides.

import { describe, expect, it } from 'vitest';
import { getMap } from '../src/shared/maps';
import type { Vec3 } from '../src/shared/types';
import { findRoute } from '../src/sim/nav/astar';
import { NAV_MAX_FLOOR, NAV_MAX_STEP, type NavGrid } from '../src/sim/nav/grid';
import { fastestFrom } from '../src/sim/nav/measure';
import { G_MAP } from '../src/sim/physics';
import { launchVelocity } from '../src/sim/traversal';
import { GRAVITY } from '../src/shared/constants';
import { World } from '../src/sim/World';
import { spec } from './helpers';

const m = getMap('drydock2');
let world: World | null = null;
async function nav(): Promise<{ w: World; g: NavGrid }> {
  world ??= await World.create({ map: 'drydock2', mode: 'tdm', players: [spec('A', 'red'), spec('B', 'blue')], seed: 1 });
  return { w: world, g: world.nav };
}

/** Deck points (on floor at their own height). */
const BOW: Vec3 = [20, 10, -9];
const FORECASTLE: Vec3 = [32, 13, 0];
const STERN: Vec3 = [-11, 10, 9];
const STERN_AFT: Vec3 = [-30.5, 10, 0]; // behind the deckhouse, before the poop
const DECK_Y = 10;
function walkableAt(g: NavGrid, p: Vec3, tol = 0.35): number {
  const [i, j] = g.cellOf(p[0], p[2]);
  return g.nodeNear(i, j, p[1], tol);
}
/** Every walkable deck node (above the 7 m limit). */
function deckNodes(g: NavGrid): number[] {
  const out: number[] = [];
  for (let k = 0; k < g.size; k++) if (g.exists[k] && g.walkable[k] && g.height[k]! > NAV_MAX_FLOOR + 0.5) out.push(k);
  return out;
}
const at = (g: NavGrid, k: number, up: number): Vec3 => {
  const [i, j] = g.ijOf(k);
  return [g.minX + i + 0.5, g.height[k]! + up, g.minZ + j + 0.5];
};

describe('drydock2 roofs: the ship’s deck', () => {
  it('the bow deck, the forecastle top and the stern deck are walkable floor above the 7 m limit', async () => {
    const { g } = await nav();
    for (const [name, p] of [['bow deck', BOW], ['forecastle', FORECASTLE], ['stern deck', STERN], ['stern aft', STERN_AFT]] as const) {
      const k = walkableAt(g, p);
      expect(k, `${name} on floor`).toBeGreaterThanOrEqual(0);
      expect(g.height[k]!, name).toBeGreaterThan(NAV_MAX_FLOOR);
    }
    // the forecastle really rises: its top 3 m above the main deck, the slope between is floor
    expect(g.height[walkableAt(g, FORECASTLE)]! - g.height[walkableAt(g, BOW)]!).toBeGreaterThan(2.9);
    expect(walkableAt(g, [26.5, 11.5, 0]), 'forecastle slope halfway up').toBeGreaterThanOrEqual(0);
  });

  it('only the marked pieces are floor up there: cradle tops, deckhouse roof, breakwater and poop are not', async () => {
    const { g } = await nav();
    for (const [name, p] of [
      ['east cradle top', [43, 10, 12]],
      ['west cradle top', [-43, 10, -10]],
      ['deckhouse roof', [-23, 14.2, 0]],
      ['breakwater top', [33.5, 16, 0]],
      ['poop top', [-33, 13, 0]],
    ] as const)
      expect(walkableAt(g, p as unknown as Vec3, 0.5), name).toBe(-1);
  });

  /** The pads onto the deck, by the deck they land on. */
  const deckPads = () => {
    const all = (m.jumpPads ?? []).filter((p) => p.target[1] > NAV_MAX_FLOOR);
    return { all, stern: all.filter((p) => p.target[0] < -5), bow: all.filter((p) => p.target[0] > 5) };
  };
  /** Fastest time (pads allowed) from a team's spawns onto a deck: to the nearest of its pad landings, where robots arrive. */
  const best = (g: NavGrid, t: 'red' | 'blue', deck: 'stern' | 'bow'): number => Math.min(...deckPads()[deck].map((p) => fastestFrom(g, m.spawns[t], p.target, { links: true })!));

  it('no ramp up: by driving alone no spawn reaches either deck; where the Saddle ramps were is plain deck', async () => {
    const { g } = await nav();
    for (const p of [BOW, FORECASTLE, STERN, STERN_AFT]) for (const t of ['red', 'blue'] as const) expect(findRoute(g, m.spawns[t][0]!, p, { links: false }), `${t} -> ${p}`).toBeNull();
    for (const p of [[9.5, 10, 0], [-9.5, 10, 0]] as Vec3[]) expect(g.height[walkableAt(g, p)]!).toBeCloseTo(DECK_Y, 1);
    expect(m.primitives.filter((p) => p.kind === 'ramp' && p.material === 'ramp' && Math.abs(p.pos[0]) < 15 && Math.abs(p.pos[2]) < 5)).toEqual([]);
  });

  it('two pads per deck, both on the half the deck stands over: one from the Hull road (north), one from the Hull alley (south); each a nav link onto deck floor', async () => {
    const { g } = await nav();
    const { all, stern, bow } = deckPads();
    expect(all).toHaveLength(4);
    for (const [name, list, sx] of [['stern', stern, -1], ['bow', bow, 1]] as const) {
      expect(list, name).toHaveLength(2);
      expect(list.every((p) => Math.sign(p.pos[0]) === sx), `${name} pads on its own half`).toBe(true);
      expect(list.some((p) => p.pos[2] > 14 && p.pos[2] < 22), `${name}: one from the Hull road`).toBe(true);
      expect(list.some((p) => p.pos[2] < -14 && p.pos[2] > -32), `${name}: one from the Hull alley`).toBe(true);
      for (const p of list) {
        const l = g.allLinks.find((x) => x.kind === 'pad' && x.entry[0] === p.pos[0] && x.entry[2] === p.pos[2]);
        expect(l, `pad at ${p.pos} is a nav link`).toBeDefined();
        expect(g.walkable[l!.to]).toBe(1);
        expect(g.height[l!.to]!).toBeCloseTo(DECK_Y, 1);
      }
    }
  });

  it('red drives to a pad on its own half and is thrown onto the stern deck; blue the same onto the bow deck', async () => {
    const { g } = await nav();
    for (const [t, to, sx] of [['red', STERN_AFT, -1], ['blue', FORECASTLE, 1]] as const) {
      const r = findRoute(g, m.spawns[t][0]!, to, { links: true });
      expect(r, `${t} route`).not.toBeNull();
      const link = r!.find((st) => st.link)?.link;
      expect(link?.kind, `${t} goes up by pad`).toBe('pad');
      expect(Math.sign(link!.entry[0]), `${t} uses a pad on its own half`).toBe(sx);
    }
  });

  it("own high ground: each team's time to its own deck within 1.5 s of the other team's to its own; the enemy at least 8 s later (by the owners' pads)", async () => {
    const { g } = await nav();
    const redOwn = best(g, 'red', 'stern');
    const blueOwn = best(g, 'blue', 'bow');
    expect(Math.abs(redOwn - blueOwn), `red ${redOwn.toFixed(1)} s to the stern deck, blue ${blueOwn.toFixed(1)} s to the bow deck`).toBeLessThanOrEqual(1.5);
    const blueToStern = best(g, 'blue', 'stern');
    const redToBow = best(g, 'red', 'bow');
    expect(blueToStern - redOwn, `blue ${blueToStern.toFixed(1)} s to the stern deck`).toBeGreaterThanOrEqual(8);
    expect(redToBow - blueOwn, `red ${redToBow.toFixed(1)} s to the bow deck`).toBeGreaterThanOrEqual(8);
  });

  it('the decks are separate: no driving route from one deck to the other (down to the Saddle, no way back up)', async () => {
    const { g } = await nav();
    expect(findRoute(g, BOW, STERN_AFT, { links: false })).toBeNull();
    expect(findRoute(g, STERN_AFT, BOW, { links: false })).toBeNull();
  });

  it('the pads stand more than 1 m outside the hold ring, away from the crane bridge, the base gates and every other pad and landing', () => {
    const h = m.holdPoint!;
    const pads = m.jumpPads ?? [];
    const gates = [...m.fairness!.entrances.red, ...m.fairness!.entrances.blue].map((e) => e.pos);
    for (const p of deckPads().all) {
      const r = p.radius ?? 2;
      expect(Math.hypot(p.pos[0] - h.pos[0], p.pos[2] - h.pos[2]) - h.radius - r, `${p.pos} to the ring edge`).toBeGreaterThan(1);
      expect(Math.min(Math.abs(p.pos[0]), Math.abs(p.target[0])), `${p.pos} from the bridge (x ±5)`).toBeGreaterThan(10);
      for (const q of gates) expect(Math.hypot(p.pos[0] - q[0], p.pos[2] - q[2]), `${p.pos} from the gate ${q}`).toBeGreaterThan(25);
      for (const q of pads) {
        if (q === p) continue;
        expect(Math.hypot(p.pos[0] - q.pos[0], p.pos[2] - q.pos[2]), `${p.pos} from pad ${q.pos}`).toBeGreaterThan(8);
        expect(Math.hypot(p.pos[0] - q.target[0], p.pos[2] - q.target[2]), `${p.pos} from the landing of ${q.pos}`).toBeGreaterThan(6);
      }
    }
  });

  it('pad arcs are clear for the whole robot (feet, middle, head) over the bulwark, past the crane bridge, and apart from each other', async () => {
    const { w } = await nav();
    const arcs: Vec3[][] = [];
    for (const p of deckPads().all) {
      const { vel, time } = launchVelocity(p.pos, p.target, p.apex);
      const at = (t: number, up: number): Vec3 => [p.pos[0] + vel[0] * t, p.pos[1] + up + vel[1] * t - 0.5 * GRAVITY * t * t, p.pos[2] + vel[2] * t];
      for (const up of [0.3, 1.5, 3.0]) {
        for (let t = 0.05; t <= time - 0.12; t += 0.05) {
          expect(w.physics.lineOfSight(at(t - 0.05, up), at(t, up), G_MAP), `pad ${p.pos} at +${up} m, t=${t.toFixed(2)}`).toBe(true);
          expect(Math.abs(at(t, up)[0]), 'never over the crane bridge').toBeGreaterThan(6);
        }
      }
      const pts: Vec3[] = [];
      for (let t = 0; t <= time; t += 0.05) pts.push(at(t, 1.5));
      arcs.push(pts);
    }
    for (let i = 0; i < arcs.length; i++)
      for (let j = i + 1; j < arcs.length; j++) {
        let d = Infinity;
        for (const a of arcs[i]!) for (const b of arcs[j]!) d = Math.min(d, Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]));
        expect(d, `arcs ${i} and ${j}`).toBeGreaterThan(4);
      }
  });

  it('perches for bots on both decks', () => {
    const decks = (m.perches ?? []).filter((p) => p[1] > NAV_MAX_FLOOR);
    expect(decks.some((p) => p[0] < -5)).toBe(true);
    expect(decks.some((p) => p[0] > 5)).toBe(true);
  });
  it('a route back down by driving from every deck point to both spawns', async () => {
    const { g } = await nav();
    for (const p of [BOW, FORECASTLE, STERN, STERN_AFT])
      for (const team of ['red', 'blue'] as const) expect(findRoute(g, p, m.spawns[team][0]!, { links: false }), `${p} -> ${team}`).not.toBeNull();
  });

  it('no 10 m drop: every way off the deck lands on the Saddle (+7) or the deck below the forecastle, never the berth', async () => {
    const { g } = await nav();
    let bad = 0;
    for (const k of deckNodes(g)) {
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const n = g.stepTo(k, di, dj, true);
        if (n >= 0 && g.height[n]! < 6.9) bad++;
      }
    }
    expect(bad).toBe(0);
    // and the Saddle edge is a drop a bot may take, all along it: the way down
    for (const [x, sx] of [[5.5, -1], [-5.5, 1]] as const)
      for (const z of [-12, -6, 0, 6, 12]) {
        const off = g.stepTo(walkableAt(g, [x, 10, z]), sx, 0, true);
        expect(off, `${x}, ${z}`).toBeGreaterThanOrEqual(0);
        expect(g.height[off]!).toBeCloseTo(7, 0);
      }
  });

  it('rule 3: floor or a wall within 8 m straight ahead of each pad landing', async () => {
    const { w, g } = await nav();
    const arrivals: { at: Vec3; dir: [number, number] }[] = [
      ...deckPads().all.map((p) => {
        const dx = p.target[0] - p.pos[0];
        const dz = p.target[2] - p.pos[2];
        const l = Math.hypot(dx, dz);
        return { at: p.target, dir: [dx / l, dz / l] as [number, number] };
      }),
    ];
    for (const a of arrivals) {
      for (let d = 1; d <= 8; d++) {
        const p: Vec3 = [a.at[0] + a.dir[0] * d, a.at[1], a.at[2] + a.dir[1] * d];
        const wall = !w.physics.lineOfSight([a.at[0], a.at[1] + 1, a.at[2]], [p[0], p[1] + 1, p[2]], G_MAP);
        if (wall) break; // a wall ahead ends the check
        const k = walkableAt(g, p, 3.2);
        expect(k, `${a.at} +${d} m`).toBeGreaterThanOrEqual(0);
        expect(g.height[k]!, `${a.at} +${d} m`).toBeGreaterThan(a.at[1] - NAV_MAX_STEP);
      }
    }
  });

  it('safety: no deck point sees a spawn, a base gate or the floor just inside it', async () => {
    const { w, g } = await nav();
    const f = m.fairness!;
    const probes: Vec3[] = [...m.spawns.red, ...m.spawns.blue, ...f.entrances.red.map((e) => e.pos), ...f.entrances.blue.map((e) => e.pos)];
    const seen: string[] = [];
    for (const k of deckNodes(g)) {
      const e = at(g, k, 2.4);
      for (const p of probes) if (w.physics.lineOfSight(e, [p[0], p[1] + 1.6, p[2]], G_MAP)) seen.push(`${e.map((v) => v.toFixed(1))} -> ${p}`);
    }
    expect([...new Set(seen.map((s) => s.split(" -> ")[0]))]).toEqual([]);
  });

  it('the hold ring: no deck point within 30 m of its centre sees its floor', async () => {
    const { w, g } = await nav();
    const h = m.holdPoint!;
    const ring: Vec3[] = [];
    for (let x = -h.radius; x <= h.radius; x += 1)
      for (let z = -h.radius; z <= h.radius; z += 1) if (Math.hypot(x, z) <= h.radius) ring.push([h.pos[0] + x, 1.6, h.pos[2] + z]);
    const seen: string[] = [];
    for (const k of deckNodes(g)) {
      const e = at(g, k, 2.4);
      if (Math.hypot(e[0] - h.pos[0], e[2] - h.pos[2]) > 30) continue;
      for (const p of ring) if (w.physics.lineOfSight(e, p, G_MAP)) seen.push(`${e.map((v) => v.toFixed(1))} -> ${p}`);
    }
    expect([...new Set(seen.map((s) => s.split(" -> ")[0]))]).toEqual([]);
  });
});
