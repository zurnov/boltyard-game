// Weapon accuracy bench (research/weapon-behaviour.md): fires every barrel N rounds in the
// real sim at a fixed target and prints the hit rate at 10, 25 and 50 m, aiming the crosshair
// at the target's body or head, with the shooter standing, the shooter strafing, and the target
// strafing (the shooter tracks it perfectly, so only spread and projectile travel time miss).
//
// Usage: npx tsx scripts/weapon-accuracy.ts [--rounds 120] [--barrels rivet,zapper] [--mech twitch]
//                                           [--dist 10,25,50] [--target light|medium] [--fast | --tap] [--json]
//
// "direct" = rounds (pellets, rockets) that hit any module of the target with direct damage,
// "aimed"  = rounds that hit the module whose centre the crosshair was put on, "xhair" = rounds
// that hit the module the crosshair ray (from P0) actually met that tick (differs from "aimed"
// when an arm or the chassis stands in front of the aimed centre; "direct" − "xhair" with a
// spread-free gun is muzzle parallax). Cone weapons report damage
// dealt / nominal damage instead (they never miss a target inside the cone except by the
// mechanism's miss chance). The lob family (Thumper) is skipped: its arc is aimed by pitch.

import { TEST_ARENA } from '../tests/arena';
import { BARRELS, getBarrel, MECHANISMS } from '../src/shared/catalog';
import { cloneLoadout, STARTER_LOADOUT, weaponModule } from '../src/shared/loadout';
import { aimDir, deg2rad, dirToYawPitch } from '../src/shared/math';
import type { MapDef } from '../src/shared/maps/types';
import type { InputFrame, Loadout, ModuleSlot, PlayerSpec, Vec3 } from '../src/shared/types';
import { emptyInput, MODULE_SLOTS } from '../src/shared/types';
import { shotMask } from '../src/sim/physics';
import { aimOrigin, ignoreRobot } from '../src/sim/weapons/common';
import { World } from '../src/sim/World';

const args = process.argv.slice(2);
const opt = (name: string, def: string): string => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1]! : def;
};
const ROUNDS = Number(opt('rounds', '120'));
const DISTS = opt('dist', '10,25,50').split(',').map(Number);
const ONLY = opt('barrels', '').split(',').filter(Boolean);
const MECH = opt('mech', '');
const TARGET = opt('target', 'light');
const JSON_OUT = args.includes('--json');
/** One round per tick instead of the weapon's own rate. Since issue #143 the kinetic automatics bloom, so for them this is the worst case (a fully bloomed cone); the rest do not depend on cadence. */
const FAST = args.includes('--fast');
/** --tap: one round, then the trigger is released for 0.6 s (issue #143: taps keep a kinetic automatic's first-shot accuracy). */
const TAP = args.includes('--tap');

/** A long empty floor: 200 x 60 m, walls only at the edges. */
const RANGE_MAP: MapDef = {
  ...TEST_ARENA,
  id: 'accuracyrange',
  name: 'Accuracy Range',
  bounds: { minX: -100, maxX: 100, minZ: -30, maxZ: 30 },
  primitives: [
    { kind: 'box', pos: [0, -0.5, 0], size: [202, 1, 62], material: 'floor' },
    { kind: 'box', pos: [0, 3, 30.5], size: [202, 6, 1], material: 'wall' },
    { kind: 'box', pos: [0, 3, -30.5], size: [202, 6, 1], material: 'wall' },
    { kind: 'box', pos: [100.5, 3, 0], size: [1, 6, 62], material: 'wall' },
    { kind: 'box', pos: [-100.5, 3, 0], size: [1, 6, 62], material: 'wall' },
  ],
  jumpPads: [],
  elevators: [],
  props: [],
};

const BASIC: Record<string, string> = { L: 'grip', M: 'clamp', H: 'yoke' };

function shooterLoadout(barrelId: string): Loadout {
  const b = getBarrel(barrelId);
  let mech = BASIC[b.cls]!;
  if (MECH) {
    const m = MECHANISMS.find((x) => x.id === MECH);
    if (m && m.cls === b.cls) mech = m.id;
  }
  const l = cloneLoadout(STARTER_LOADOUT);
  l.chassis = { frame: 'dasher', engine: 'stocker' };
  l.body = { shell: 'keg', batteries: ['cell'] };
  l.weapons = [weaponModule(mech, barrelId), null];
  l.devices = [null, null];
  return l;
}

function targetLoadout(): Loadout {
  const l = cloneLoadout(STARTER_LOADOUT);
  if (TARGET === 'medium') {
    l.chassis = { frame: 'dasher', engine: 'stocker' };
    l.body = { shell: 'keg', batteries: ['cell'] };
    l.weapons = [weaponModule('clamp', 'hammer'), weaponModule('clamp', 'hammer')];
  }
  l.devices = [null, null];
  return l;
}

type Move = 'still' | 'shooterStrafe' | 'targetStrafe';
interface Result {
  barrel: string;
  mech: string;
  dist: number;
  aim: 'body' | 'head';
  move: Move;
  rounds: number;
  direct: number;
  aimed: number;
  /** Direct hits on the module the crosshair ray (from P0) was on when the round fired. */
  xhair: number;
  /** Cone weapons: damage dealt / nominal. */
  efficiency?: number;
}

async function measure(barrelId: string, dist: number, aim: 'body' | 'head', move: Move, seed: number): Promise<Result> {
  const players: PlayerSpec[] = [
    { name: 'Shooter', team: 'red', loadout: shooterLoadout(barrelId), isBot: true },
    { name: 'Target', team: 'blue', loadout: targetLoadout(), isBot: true },
  ];
  const w = await World.create({ map: RANGE_MAP, mode: 'tdm', players, seed });
  w.mode.state.phase = 'active';
  w.mode.state.timer = 1e6;
  w.pickups.forEach((p) => ((p.kind = null), (p.respawn = 1e9)));
  const shooter = w.robots.find((r) => r.team === 'red')!;
  const target = w.robots.find((r) => r.team === 'blue')!;
  w.spawnRobotAt(shooter, [-80, 0, 0], deg2rad(90));
  w.spawnRobotAt(target, [-80 + dist, 0, 0], deg2rad(-90));
  w.physics.step();
  w.drainEvents();
  const stats = shooter.weaponStats(0)!;
  const perRound = Math.max(1, stats.pellets) * Math.max(1, stats.rockets) * (stats.twin ? 2 : 1);
  const aimSlot: ModuleSlot = aim;
  let fired = 0;
  let direct = 0;
  let aimed = 0;
  let xhair = 0;
  let xSlot: ModuleSlot | null = null;
  let dealt = 0;
  let tick = 0;
  // A-D strafing in a lane 4 m wide across the line of fire: the mover turns back at 2 m off the
  // line (by position, so long runs at a slow weapon's real rate do not drift out of the lane)
  let dir = 1;
  let turned = 0;
  const mover = move === 'shooterStrafe' ? shooter : move === 'targetStrafe' ? target : null;
  const keepAlive = (): void => {
    for (const s of MODULE_SLOTS) {
      const m = target.modules[s];
      if (!m.present) continue;
      m.hp = m.max;
      m.destroyed = false;
    }
    target.alive = true;
    shooter.energy = shooter.stats.energyCapacity;
    const ws = shooter.weapons[0]!;
    if (stats.maxAmmo > 0) ws.ammo = stats.maxAmmo;
  };
  let firing = true;
  let rest = 0;
  let settle = 0;
  const startShots = shooter.weapons[0]!.shotsFired;
  while (true) {
    keepAlive();
    if (FAST && firing) shooter.weapons[0]!.cooldown = 0;
    // aim the crosshair (the line from P0) at the centre of the chosen module, tracked every tick
    const o = aimOrigin(w, shooter);
    const c = w.moduleBox(target, aimSlot).center;
    const { yaw, pitch } = dirToYawPitch([c[0] - o[0], c[1] - o[1], c[2] - o[2]] as Vec3);
    if (mover && ++turned > 20 && Math.abs(mover.pos[2]) > 2 && Math.sign(mover.vel[2]) === Math.sign(mover.pos[2])) (dir = -dir), (turned = 0);
    const sIn: InputFrame = { ...emptyInput(tick), aimYaw: yaw, aimPitch: pitch, fireL: firing && rest <= 0, moveX: move === 'shooterStrafe' ? dir : 0 };
    const tIn: InputFrame = { ...emptyInput(tick), aimYaw: deg2rad(-90), aimPitch: 0, moveX: move === 'targetStrafe' ? dir : 0 };
    const xh = w.physics.raycast(o, aimDir(yaw, pitch), 250, shotMask(shooter.team), ignoreRobot(w, shooter.id));
    xSlot = xh && xh.tag.kind === 'part' ? xh.tag.slot : null;
    w.step(new Map([[shooter.id, sIn], [target.id, tIn]]));
    tick++;
    for (const e of w.drainEvents()) {
      if (e.type !== 'damage' || e.sourceId !== shooter.id || e.targetId !== target.id) continue;
      dealt += e.amount;
      if (e.splash) continue;
      direct++;
      if (e.slot === aimSlot) aimed++;
      if (e.slot === xSlot) xhair++;
    }
    const now = shooter.weapons[0]!.shotsFired - startShots;
    rest = TAP && now > fired ? 36 : rest - 1;
    fired = now;
    if (firing && fired >= ROUNDS * (stats.twin ? 2 : 1)) firing = false;
    if (!firing && ++settle > 240) break; // let projectiles land
    if (tick > 60 * 60 * 20) break;
  }
  const rounds = fired / (stats.twin ? 2 : 1);
  const res: Result = { barrel: barrelId, mech: stats.mechanism.id, dist, aim, move, rounds: rounds * perRound, direct, aimed, xhair };
  if (stats.family === 'cone') {
    res.efficiency = dealt / Math.max(1e-9, fired * stats.damage);
    res.direct = Math.round((res.efficiency ?? 0) * res.rounds);
    res.aimed = res.direct;
    res.xhair = res.direct;
  }
  if (stats.family === 'beam') res.rounds = fired; // one damage tick per beam "round"
  return res;
}

const barrels = BARRELS.filter((b) => (ONLY.length ? ONLY.includes(b.id) : true)).filter((b) => b.family !== 'lob');
const pct = (n: number, d: number): string => (d > 0 ? `${Math.round((100 * n) / d)}`.padStart(3) : '  -');
const results: Result[] = [];
const moves: Move[] = ['still', 'shooterStrafe', 'targetStrafe'];
if (!JSON_OUT) {
  console.log(`Weapon accuracy bench: ${ROUNDS} rounds per cell, target ${TARGET}. Cells: direct% / aimed-module% / crosshair-module%.`);
  console.log(`${'barrel'.padEnd(12)} ${'mech'.padEnd(7)} ${'family'.padEnd(11)} spread  aim   ${DISTS.map((d) => moves.map((m) => `${d}m ${m === 'still' ? 'still' : m === 'shooterStrafe' ? 'smove' : 'tmove'}`.padEnd(13)).join('')).join('')}`);
}
let seed = 11;
for (const b of barrels) {
  for (const aim of ['body', 'head'] as const) {
    const cells: string[] = [];
    let mech = '';
    for (const d of DISTS) {
      for (const m of moves) {
        if (d > b.range + 0.01) {
          cells.push('out'.padEnd(13));
          continue;
        }
        const r = await measure(b.id, d, aim, m, seed++);
        mech = r.mech;
        results.push(r);
        cells.push(`${pct(r.direct, r.rounds)}/${pct(r.aimed, r.rounds)}/${pct(r.xhair, r.rounds)}`.padEnd(13));
      }
    }
    if (!JSON_OUT) console.log(`${b.id.padEnd(12)} ${mech.padEnd(7)} ${b.family.padEnd(11)} ${String(b.spreadDeg).padEnd(6)}  ${aim.padEnd(5)} ${cells.join('')}`);
  }
}
if (JSON_OUT) console.log(JSON.stringify(results, null, 1));
