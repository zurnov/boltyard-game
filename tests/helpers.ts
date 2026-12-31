import type { GameServer } from '../server/GameServer';
import { cloneLoadout, STARTER_LOADOUT, weaponModule } from '../src/shared/loadout';
import { deg2rad, dirToYawPitch } from '../src/shared/math';
import type { InputFrame, Loadout, ModuleSlot, PlayerSpec, Vec3 } from '../src/shared/types';
import { emptyInput } from '../src/shared/types';
import { aimOrigin } from '../src/sim/weapons/common';
import { World, type WorldOptions } from '../src/sim/World';
import { TEST_ARENA } from './arena';
import { FIXTURE_SMALL } from './fixtures/smallMap';

export const wm = weaponModule;

const loadedFor = new WeakMap<object, unknown>();
/**
 * Online tests (issue #23): each player whose match has started reports its battle view loaded,
 * once per match, as the game does after its warm-up; until then the room holds the countdown.
 * Call after every GameServer.update in a test's time loop.
 */
export function reportLoaded(s: GameServer, now: number, skip: readonly object[] = []): void {
  for (const [conn, c] of s.clients) {
    const match = c.room?.config;
    if (c.state !== 'match' || !match || loadedFor.get(c) === match || skip.includes(conn)) continue;
    loadedFor.set(c, match);
    s.message(conn, JSON.stringify({ t: 'loaded' }), false, now);
  }
}

/** A loadout derived from the starter robot with overrides. */
export function loadout(over: Partial<Loadout> = {}): Loadout {
  return { ...cloneLoadout(STARTER_LOADOUT), ...over };
}

/** A 4-arm Quad build: slots 0/2 left, 1/3 right. */
export function fourArm(weapons: Loadout['weapons'] = [wm('clamp', 'hammer'), wm('clamp', 'hammer'), wm('clamp', 'hammer'), wm('clamp', 'hammer')]): Loadout {
  return loadout({ chassis: { frame: 'strut', engine: 'hauler' }, body: { shell: 'quad', batteries: ['cell', 'cell'] }, weapons });
}

export function spec(name: string, team: 'red' | 'blue', l: Loadout = loadout(), extra: Partial<PlayerSpec> = {}): PlayerSpec {
  return { name, team, loadout: l, isBot: true, ...extra };
}

/** A TDM world with the given players, phase forced to 'active'. */
export async function makeWorld(players: PlayerSpec[] = [spec('A', 'red'), spec('B', 'blue')], seed = 7): Promise<World> {
  const w = await World.create({ map: FIXTURE_SMALL, mode: 'tdm', players, seed });
  w.mode.state.phase = 'active';
  w.mode.state.timer = 300;
  w.pickups.forEach((p) => (p.kind = null)); // keep pick-ups out of the way unless a test wants one
  w.pickups.forEach((p) => (p.respawn = 1e9));
  w.drainEvents();
  return w;
}

/**
 * Place a robot at a ground point facing yawDeg (aim and upper body too). This RESETS the
 * robot to its battle-start condition, so place first, then damage / modify.
 */
export function place(w: World, id: number, pos: Vec3, yawDeg: number): void {
  w.spawnRobotAt(w.getRobot(id)!, pos, deg2rad(yawDeg));
  w.physics.step();
}

export function input(over: Partial<InputFrame> = {}): InputFrame {
  return { ...emptyInput(), ...over };
}

/** Step the world n ticks with fixed inputs per robot id (aim defaults to the current aim). */
export function run(w: World, n: number, inputs: Record<number, Partial<InputFrame>> = {}): void {
  for (let i = 0; i < n; i++) {
    const m = new Map<number, InputFrame>();
    for (const [id, f] of Object.entries(inputs)) {
      const r = w.getRobot(Number(id))!;
      m.set(Number(id), input({ aimYaw: r.aimYaw, aimPitch: r.aimPitch, ...f }));
    }
    w.step(m);
  }
}

/** Like makeWorld, on the fixed combat test arena (tests/arena.ts) instead of the small fixture map. */
export async function makeArena(players: PlayerSpec[] = [spec('A', 'red'), spec('B', 'blue')], seed = 7, extra: Partial<WorldOptions> = {}): Promise<World> {
  const w = await World.create({ map: TEST_ARENA, mode: 'tdm', players, seed, ...extra });
  w.mode.state.phase = 'active';
  w.mode.state.timer = 300;
  w.pickups.forEach((p) => (p.kind = null));
  w.pickups.forEach((p) => (p.respawn = 1e9));
  w.drainEvents();
  return w;
}

/**
 * Weapon accuracy tests (issues #139, #142, #143): a shooter on the arena fires `rounds`
 * rounds of `weapon` (left side) at a robot `dist` m away, re-aiming the crosshair (the line
 * from P0) at the centre of the target's `slot` every tick, with the target kept alive and the
 * shooter's energy full. `between` holds the trigger off for that many ticks after each round
 * (taps). `strafe` makes the shooter A-D strafe (switching every 0.5 s). Returns the rounds
 * fired and the module hit by every direct (non-splash) hit, in order.
 */
export async function fireAtTarget(
  weapon: Loadout['weapons'][number],
  o: { slot: ModuleSlot; rounds: number; dist: number; between?: number; strafe?: boolean; target?: Loadout },
): Promise<{ fired: number; slots: ModuleSlot[] }> {
  const l = loadout({ chassis: { frame: 'dasher', engine: 'stocker' }, body: { shell: 'keg', batteries: ['cell'] }, weapons: [weapon, null] });
  const w = await makeArena([spec('A', 'red', l), spec('B', 'blue', o.target ?? loadout())], 5);
  place(w, 1, [-30, 0, -20], 90);
  place(w, 2, [-30 + o.dist, 0, -20], -90);
  const a = w.getRobot(1)!;
  const b = w.getRobot(2)!;
  const slots: ModuleSlot[] = [];
  const collect = (): void => {
    for (const e of w.drainEvents()) if (e.type === 'damage' && !e.splash && e.targetId === 2) slots.push(e.slot);
  };
  let rest = 0;
  for (let t = 0; t < 3000 && a.weapons[0]!.shotsFired < o.rounds; t++) {
    for (const m of Object.values(b.modules)) if (m.present) (m.hp = m.max), (m.destroyed = false);
    a.energy = a.stats.energyCapacity;
    const c = w.moduleBox(b, o.slot).center;
    const p = aimOrigin(w, a);
    const yp = dirToYawPitch([c[0] - p[0], c[1] - p[1], c[2] - p[2]]);
    const before = a.weapons[0]!.shotsFired;
    const moveX = o.strafe ? (Math.floor(t / 30) % 2 === 0 ? 1 : -1) : 0;
    run(w, 1, { 1: { fireL: rest <= 0, aimYaw: yp.yaw, aimPitch: yp.pitch, moveX } });
    rest = a.weapons[0]!.shotsFired > before ? (o.between ?? 0) : rest - 1;
    collect();
  }
  run(w, 150); // projectiles in flight land
  collect();
  return { fired: a.weapons[0]!.shotsFired, slots };
}
