// Issue #131, the decision gate for line-of-sight culling: how much could it ever hide?
//   npx tsx scripts/cull-yield.ts [--modes=tdm,hold] [--maps=foundry2,...] [--size=5] [seeds...]
//
// Headless bot matches (as `npm run sim`). At every snapshot (every 3rd tick) of the fight, for
// each team and each living enemy, counts:
//  - far:      more than 45 m on the ground plane from every robot of the team, wrecks included
//              (closer than that its footfalls can be heard: sim/netView.ts keeps it for sound);
//  - quiet:    far, and it fired nothing in the last second (gunfire is heard to 80 m and its
//              tracers seen: a firing robot gives itself away, so culling would keep it);
//  - moving:   quiet and moving faster than 0.5 m/s (a still robot costs nothing in the deltas);
//  - occluded: quiet, and no clear map-only ray from any sampled camera spot of any robot of the
//              team to the enemy's top or chest. Camera spots: P0 and the boom end (13.5 m,
//              shortened at walls) in 8 directions round it, level and 45 degrees up. A SAMPLED
//              estimate, so an upper bound on what a safe (conservative) test could hide, not a
//              safe test itself.
// `quiet` is the most culling could hide with the sound rules kept; `occluded` is closer to
// what a ray test would, and `moving` x `occluded` is roughly where the bytes would be saved.

import { BATTLE_MAP_IDS } from '../src/shared/maps';
import { robotVisualTop } from '../src/shared/robotLayout';
import type { RobotId, Team, Vec3 } from '../src/shared/types';
import { BotController, buildRoster, World } from '../src/sim';
import type { SimEvent } from '../src/sim';
import { VEIL_HIDE_DISTANCE } from '../src/sim/netView';
import { MASK_MAP_ONLY } from '../src/sim/physics';
import type { Robot } from '../src/sim/Robot';

const args = process.argv.slice(2);
const opt = (k: string, d: string): string => args.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3) ?? d;
const seeds = args.filter((a) => !a.startsWith('--')).map(Number).filter(Number.isFinite);
if (!seeds.length) seeds.push(1, 2);
const modes = opt('modes', 'tdm').split(',');
const maps = opt('maps', BATTLE_MAP_IDS.join(',')).split(',');
const size = Number(opt('size', '5'));

const BOOM = 13.5;
const FIRE_KEEP = 1;
const FIRE_EVENTS = new Set(['shot', 'coneShot', 'projectileSpawned', 'beamStart', 'lobLaunch']);
const DIRS: Vec3[] = [];
for (const up of [0, Math.SQRT1_2]) {
  const flat = Math.sqrt(1 - up * up);
  for (let k = 0; k < 8; k++) DIRS.push([Math.cos((k * Math.PI) / 4) * flat, up, Math.sin((k * Math.PI) / 4) * flat]);
}

function cameraSpots(world: World, r: Robot): Vec3[] {
  const top = r.pos[1] + r.hoverHeight + robotVisualTop(r.loadout.head);
  const p0: Vec3 = [r.pos[0], top + world.aimOriginRise, r.pos[2]];
  const out: Vec3[] = [p0];
  for (const d of DIRS) {
    const hit = world.physics.raycast(p0, d, BOOM, MASK_MAP_ONLY);
    const len = hit ? Math.max(0, hit.distance - 0.3) : BOOM;
    out.push([p0[0] + d[0] * len, p0[1] + d[1] * len, p0[2] + d[2] * len]);
  }
  return out;
}

interface Count {
  enemyTicks: number;
  far: number;
  quiet: number;
  moving: number;
  occluded: number;
  occludedMoving: number;
}
const zero = (): Count => ({ enemyTicks: 0, far: 0, quiet: 0, moving: 0, occluded: 0, occludedMoving: 0 });
const add = (a: Count, b: Count): void => {
  for (const k of Object.keys(a) as (keyof Count)[]) a[k] += b[k];
};
const pct = (n: number, of: number): string => `${((100 * n) / Math.max(1, of)).toFixed(1).padStart(5)}%`;
const line = (label: string, c: Count): string => `${label.padEnd(20)} ${String(c.enemyTicks).padStart(7)}  far ${pct(c.far, c.enemyTicks)}  quiet ${pct(c.quiet, c.enemyTicks)}  quiet+moving ${pct(c.moving, c.enemyTicks)}  occluded ${pct(c.occluded, c.enemyTicks)}  occluded+moving ${pct(c.occludedMoving, c.enemyTicks)}`;

const total = zero();
console.log(`cull yield: ${modes.join(',')} on ${maps.join(',')}, ${size}v${size}, seeds ${seeds.join(',')}`);
for (const mode of modes) {
  for (const map of maps) {
    const perMap = zero();
    for (const seed of seeds) {
      const world = await World.create({ map, mode, players: buildRoster({ teamSize: size, difficulty: 'normal', seed }), seed });
      const bots = BotController.forWorld(world);
      const firedAt = new Map<RobotId, number>();
      let ticks = 0;
      while (world.mode.phase !== 'ended' && ticks < 60 * 60 * 8) {
        world.step(bots.computeInputs(world));
        ticks++;
        for (const e of world.drainEvents() as SimEvent[]) if (FIRE_EVENTS.has(e.type)) firedAt.set((e as { robotId: RobotId }).robotId, world.time);
        if (world.mode.phase !== 'active' || ticks % 3 !== 0) continue;
        for (const team of ['red', 'blue'] as Team[]) {
          const own = world.robots.filter((r) => r.team === team);
          if (!own.some((r) => r.alive)) continue;
          let spots: Vec3[] | null = null;
          for (const e of world.robots) {
            if (e.team === team || !e.alive) continue;
            perMap.enemyTicks++;
            if (own.some((m) => Math.hypot(m.pos[0] - e.pos[0], m.pos[2] - e.pos[2]) <= VEIL_HIDE_DISTANCE)) continue;
            perMap.far++;
            if (world.time - (firedAt.get(e.id) ?? -99) < FIRE_KEEP || e.weapons.some((w) => w.spin > 0 || w.beamOn)) continue;
            perMap.quiet++;
            const moving = Math.hypot(e.vel[0], e.vel[2]) > 0.5;
            if (moving) perMap.moving++;
            spots ??= own.flatMap((m) => cameraSpots(world, m));
            const base = e.pos[1] + e.hoverHeight;
            const targets: Vec3[] = [
              [e.pos[0], base + robotVisualTop(e.loadout.head), e.pos[2]],
              [e.pos[0], base + 1.4, e.pos[2]],
            ];
            if (spots.some((s) => targets.some((t) => world.physics.lineOfSight(s, t, MASK_MAP_ONLY)))) continue;
            perMap.occluded++;
            if (moving) perMap.occludedMoving++;
          }
        }
      }
      world.dispose();
    }
    console.log(line(`${mode} ${map}`, perMap));
    add(total, perMap);
  }
}
console.log(line('all', total));
