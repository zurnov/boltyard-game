// Boot camp part 1 (issue #22): the Test Yard steps, as data. Each step has one prompt (shown in
// the HUD banner and the step panel), optionally a spot for the objective marker, and a goal
// check on world state + the sim events of the tick. bootcamp.ts runs them in order and moves on
// by itself when a goal is met; a step whose `applies` says no (e.g. no device on this robot) is
// passed over. No DOM here: tests/bootcamp.test.ts runs the script against a headless world.

import type { Vec3, WeaponSide } from '../../shared/types';
import { weaponSide } from '../../shared/types';
import type { SimEvent } from '../../sim/events';
import type { BootcampMode } from '../../sim/modes/bootcamp';
import type { Robot } from '../../sim/Robot';
import type { World } from '../../sim/World';

export interface StepCheck {
  world: World;
  me: Robot;
  /** Sim events of the tick just run. */
  events: readonly SimEvent[];
  /** Per-step scratch values, filled by `begin` and by the check itself. */
  memo: Record<string, number | boolean>;
}

export interface BootcampStep {
  id: string;
  /** Two or three words for the step list: "Drive". */
  title: string;
  /** The one sentence on screen while the step is on. */
  prompt: string;
  /** Whether this robot can do the step at all (default yes). */
  applies?(me: Robot): boolean;
  /** Where the objective marker points while this step is on (null / absent: hidden). */
  marker?(world: World, me: Robot): { pos: Vec3; label: string } | null;
  /** Called once when the step starts (baseline values into memo, objectives on). */
  begin?(c: StepCheck, mode: BootcampMode | null): void;
  done(c: StepCheck): boolean;
}

/** The first marker: across the start bay, short of the water ditch. */
export const DRIVE_SPOT: Vec3 = [-18, 0, -6];
export const DRIVE_RADIUS = 3;

const shotsOnSide = (me: Robot, side: WeaponSide): number => me.weapons.reduce((n, w, i) => n + (weaponSide(i) === side && w ? w.shotsFired : 0), 0);
const hasSide = (me: Robot, side: WeaponSide): boolean => me.weapons.some((w, i) => !!w?.mounted && weaponSide(i) === side);
const dist2d = (a: Vec3, b: Vec3): number => Math.hypot(a[0] - b[0], a[2] - b[2]);

/** The item of `items` nearest to `from` on the ground (by `posOf`), or null. */
function nearest<T>(items: Iterable<T>, from: Vec3, posOf: (t: T) => Vec3): T | null {
  let best: T | null = null;
  let bd = Infinity;
  for (const t of items) {
    const d = dist2d(posOf(t), from);
    if (d < bd) [best, bd] = [t, d];
  }
  return best;
}

/** Nearest living enemy robot, optionally only one that still has a gun mounted (Target 1 in Boot camp). */
const nearestDummy = (world: World, me: Robot, armed = false): Robot | null =>
  nearest(
    world.robots.filter((r) => r.team !== me.team && r.alive && (!armed || r.weapons.some((w) => w?.mounted))),
    me.pos,
    (r) => r.pos,
  );

function fireStep(side: WeaponSide): BootcampStep {
  const left = side === 'L';
  return {
    id: left ? 'fireLeft' : 'fireRight',
    title: left ? 'Left guns' : 'Right guns',
    prompt: left
      ? 'Aim with {group:look} (click the battle view to capture the mouse) and hold {action:fireL}: your left-side guns fire.'
      : 'Now hold {action:fireR}: your right-side guns fire. Each side has its own guns.',
    applies: (me) => hasSide(me, side),
    begin: (c) => {
      c.memo.shots = shotsOnSide(c.me, side);
    },
    done: (c) => shotsOnSide(c.me, side) > (c.memo.shots as number),
  };
}

export const BOOTCAMP_STEPS: readonly BootcampStep[] = [
  {
    id: 'drive',
    title: 'Drive',
    prompt: 'Drive to the marker with {group:move}. Your robot drives where the camera looks; look around with {group:look}.',
    marker: () => ({ pos: DRIVE_SPOT, label: 'Drive here' }),
    done: (c) => dist2d(c.me.pos, DRIVE_SPOT) <= DRIVE_RADIUS,
  },
  fireStep('L'),
  fireStep('R'),
  {
    id: 'toggle',
    title: 'Weapon switch',
    prompt: 'Press {action:toggle1} to switch weapon 1 off, then press it again to switch it back on. Switched-off guns save energy and ammo.',
    applies: (me) => me.weapons.some((w) => !!w?.mounted),
    done: (c) => {
      for (const e of c.events) {
        if (e.type !== 'weaponToggled' || e.robotId !== c.me.id) continue;
        if (!e.enabled) c.memo.off = true;
        else if (c.memo.off) c.memo.on = true;
      }
      return !!c.memo.on;
    },
  },
  {
    id: 'device',
    title: 'Device',
    prompt: 'Press {action:device1} (or {action:device2}) to use a device. Patch carries a mine: it drops behind you and buries itself.',
    applies: (me) => me.loadout.devices.some((d) => !!d),
    done: (c) => c.events.some((e) => e.type === 'deviceUsed' && e.robotId === c.me.id),
  },
  {
    id: 'pickup',
    title: 'Pick-up',
    prompt: 'Drive over the pick-up at the marker. Pick-ups give energy, repairs, ammo or speed, and come back after a while.',
    marker: (world, me) => {
      const spot = nearest(
        world.pickups.filter((s) => s.kind),
        me.pos,
        (s) => s.pos,
      );
      return spot ? { pos: spot.pos, label: 'Pick-up' } : null;
    },
    done: (c) => c.events.some((e) => e.type === 'pickupTaken' && e.robotId === c.me.id),
  },
  {
    id: 'breakWeapon',
    title: 'Break a module',
    prompt: 'Shoot the gun off the marked target. Every module (guns, head, chassis, body) has its own durability; a broken gun falls off.',
    applies: (me) => me.weapons.some((w) => !!w?.mounted),
    marker: (world, me) => {
      const d = nearestDummy(world, me, true);
      return d ? { pos: d.pos, label: 'Shoot its gun' } : null;
    },
    done: (c) => c.events.some((e) => e.type === 'moduleDestroyed' && e.slot.startsWith('weapon') && c.world.getRobot(e.robotId)?.team !== c.me.team),
  },
  {
    id: 'destroy',
    title: 'Destroy a target',
    prompt: 'Now destroy a target: break its body. In a battle a robot without a body is out for the round.',
    applies: (me) => me.weapons.some((w) => !!w?.mounted),
    marker: (world, me) => {
      const d = nearestDummy(world, me);
      return d ? { pos: d.pos, label: 'Destroy' } : null;
    },
    done: (c) => c.events.some((e) => e.type === 'robotDestroyed' && c.world.getRobot(e.robotId)?.team !== c.me.team),
  },
  {
    id: 'battery',
    title: 'Carry the battery',
    prompt: 'Last one: drive into the battery to grab it, then bring it to your stand. In Battery Run you steal the enemy battery the same way.',
    begin: (c, mode) => {
      mode?.armBattery(true);
      c.memo.delivered = c.world.mode.state.objectiveScore[c.me.team];
    },
    done: (c) => c.world.mode.state.objectiveScore[c.me.team] > (c.memo.delivered as number),
  },
];
