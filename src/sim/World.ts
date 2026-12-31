// The simulation. Owns the Rapier world, robots, projectiles, device entities, pick-ups and
// the active mode. Fixed 60 Hz step driven by InputFrames. No DOM, no three.
//
// SHARED FILE (PLAN.md §4 Stage 3): keep edits small and additive. Content (barrel families,
// devices, modes, maps, pick-up types) is added through registries, not by editing this file.

import { CAPSULE_HALF_HEIGHT, CAPSULE_RADIUS, DT, MAX_SLOPE_DEG } from '../shared/constants';
import { getMap } from '../shared/maps';
import type { MapDef } from '../shared/maps/types';
import { deg2rad } from '../shared/math';
import { AIM_ORIGIN_RISE, moduleHalf } from '../shared/robotLayout';
import { getShell } from '../shared/catalog';
import { Rng } from '../shared/rng';
import type { InputFrame, ModuleSlot, PlayerSpec, RobotId, Team, Vec3 } from '../shared/types';
import { emptyInput, MODULE_SLOTS, slotWeaponIndex } from '../shared/types';
import { tickDeviceEntities, tickRobotDevices } from './devices';
import type { DeviceEntity } from './devices/registry';
import type { SimEvent } from './events';
import { createMode, getModeInfo, modeFitsMap } from './modes';
import type { Mode, ModeState } from './modes/types';
import { stepRobotMovement } from './movement';
import { getNavGrid, type NavGrid } from './nav/grid';
import { hitboxAt, LagComp } from './lagComp';
import { initPhysics, Physics, type RobotColliders } from './physics';
import { initPickups, tickPickups, type PickupSpot } from './pickups';
import { applyPropsSnapshot, initProps, type PropState } from './props';
import { stepProjectiles, type Projectile } from './projectiles';
import { Robot, type RobotSnapshot } from './Robot';
import { tickStatus } from './status';
import { tickTerrainHazard } from './terrain';
import { applyElevatorsSnapshot, initElevators, tickElevators, type ElevatorState } from './traversal';
import { tickRobotWeapons } from './weapons';
import type RAPIER from '@dimforge/rapier3d-compat';

export interface WorldOptions {
  map: string | MapDef;
  mode: string;
  players: PlayerSpec[];
  seed: number;
  /**
   * P0's rise above each robot's visual top (§2.4 aim model; default AIM_ORIGIN_RISE). Set only by
   * an offline match comparing camera variants (`?cam=`, shared/cameraRig.ts): the camera sits on
   * the line through this P0, so the sim must aim from the same one.
   */
  aimOriginRise?: number;
  /**
   * Issue #56: keep a short history of robot hitbox poses and rewind the other robots for hitscan
   * shots to each frame's InputFrame.viewTick (src/sim/lagComp.ts). The server's worlds only;
   * offline play and the client's mirror world leave it off and are unchanged.
   */
  lagCompensation?: boolean;
}

export interface WorldSnapshot {
  tick: number;
  time: number;
  /** The server's RNG; absent from what clients are sent (issue #40, sim/netView.ts). */
  rng?: number;
  nextEntityId: number;
  robots: RobotSnapshot[];
  projectiles: Projectile[];
  devices: DeviceEntity[];
  pickups: PickupSpot[];
  mode: ModeState;
  /** Stage 3: destructible props and elevator platforms (optional for older snapshots). */
  props?: PropState[];
  elevators?: ElevatorState[];
}

export interface ModuleBoxWorld {
  center: Vec3;
  half: Vec3;
  yaw: number;
}

export class World {
  readonly map: MapDef;
  readonly physics: Physics;
  readonly rng: Rng;
  readonly seed: number;
  readonly options: WorldOptions;
  /** P0's rise above a robot's visual top (WorldOptions.aimOriginRise). */
  readonly aimOriginRise: number;
  tick = 0;
  time = 0;
  robots: Robot[] = [];
  projectiles: Projectile[] = [];
  devices: DeviceEntity[] = [];
  pickups: PickupSpot[] = [];
  /** Destructible props (src/sim/props.ts), index = MapDef.props index. */
  props: PropState[] = [];
  /** Elevator platforms (src/sim/traversal.ts), index = MapDef.elevators index. */
  elevators: ElevatorState[] = [];
  mode: Mode;
  nextEntityId = 1;
  /** Issue #56: the rewind state of a lag-compensated world (WorldOptions.lagCompensation), else null. */
  readonly lagComp: LagComp | null = null;

  private events: SimEvent[] = [];
  private robotColliders = new Map<RobotId, RobotColliders>();
  private deviceColliders = new Map<number, RAPIER.Collider>();
  /** Movement-only solid bodies of deployables (turrets), removed with the device. */
  private deviceBlockers = new Map<number, RAPIER.Collider>();
  private robotById = new Map<RobotId, Robot>();
  private navGrid: NavGrid | null = null;

  /** Async because Rapier's WASM must be initialised first. */
  static async create(opts: WorldOptions): Promise<World> {
    await initPhysics();
    return new World(opts);
  }

  private constructor(opts: WorldOptions) {
    this.options = opts;
    this.map = typeof opts.map === 'string' ? getMap(opts.map) : opts.map;
    const info = getModeInfo(opts.mode);
    if (info && !modeFitsMap(opts.mode, this.map)) throw new Error(`Mode "${opts.mode}" (${info.name}) cannot run on map "${this.map.id}": the map does not declare what the mode needs (a hold point, MapDef.holdPoint)`);
    this.seed = opts.seed;
    this.aimOriginRise = opts.aimOriginRise ?? AIM_ORIGIN_RISE;
    this.rng = new Rng(opts.seed);
    this.physics = new Physics();
    this.physics.addMap(this.map);
    this.props = initProps(this);
    this.elevators = initElevators(this);
    this.physics.step();

    const perTeam: Record<Team, number> = { red: 0, blue: 0 };
    opts.players.forEach((p, i) => {
      const id = i + 1;
      const r = new Robot(id, p, perTeam[p.team]++);
      this.robots.push(r);
      this.robotById.set(id, r);
      const halves = {} as Record<ModuleSlot, Vec3>;
      for (const s of MODULE_SLOTS) halves[s] = this.moduleHalfOf(r, s);
      this.robotColliders.set(id, this.physics.createRobot(id, r.team, halves, MAX_SLOPE_DEG));
    });
    for (const r of this.robots) {
      const sp = this.spawnPointFor(r);
      this.spawnRobotAt(r, sp.pos, sp.yaw);
    }
    this.physics.step();
    this.pickups = initPickups(this);
    this.mode = createMode(opts.mode);
    this.mode.init(this);
    if (opts.lagCompensation) {
      this.lagComp = new LagComp(this);
      this.lagComp.record(this);
    }
  }

  // ---------------------------------------------------------------- main loop

  /** Advance one fixed tick (1/60 s). Robots without an input get a neutral one. */
  step(inputs: Map<RobotId, InputFrame>): void {
    const dt = DT;
    this.tick++;
    this.time += dt;

    const frames = new Map<RobotId, InputFrame>();
    const acting = new Map<RobotId, boolean>();
    for (const r of this.robots) {
      let inp = inputs.get(r.id) ?? { ...emptyInput(), aimYaw: r.aimYaw, aimPitch: r.aimPitch };
      const can = r.alive && this.mode.canAct(this, r);
      // Countdown: robots may look around but not move, fire or use devices.
      if (!can) inp = { ...emptyInput(inp.seq), aimYaw: inp.aimYaw, aimPitch: inp.aimPitch };
      frames.set(r.id, inp);
      acting.set(r.id, can);
    }

    for (const r of this.robots) {
      if (r.alive) stepRobotMovement(r, frames.get(r.id)!, dt, this);
    }
    tickElevators(this);
    for (const r of this.robots) this.syncRobotColliders(r);
    this.physics.step();

    for (const r of this.robots) {
      const inp = frames.get(r.id)!;
      tickRobotWeapons(this, r, inp, dt, acting.get(r.id)!);
      tickRobotDevices(this, r, inp, dt, acting.get(r.id)!);
    }
    tickDeviceEntities(this, dt);
    stepProjectiles(this, dt);
    const active = this.mode.phase === 'active';
    for (const r of this.robots) {
      if (!r.alive || !active) continue;
      tickStatus(this, r, dt);
      tickTerrainHazard(this, r, dt);
    }
    tickPickups(this, dt, active);
    this.mode.tick(this, dt);
    for (const r of this.robots) r.prevInput = frames.get(r.id)!;
    this.lagComp?.record(this);
  }

  drainEvents(): SimEvent[] {
    const e = this.events;
    this.events = [];
    return e;
  }

  emit(e: SimEvent): void {
    this.events.push(e);
  }

  // ---------------------------------------------------------------- queries

  get nav(): NavGrid {
    if (!this.navGrid) this.navGrid = getNavGrid(this.map, this.physics);
    return this.navGrid;
  }

  getRobot(id: RobotId): Robot | undefined {
    return this.robotById.get(id);
  }

  aliveRobots(team?: Team): Robot[] {
    return this.robots.filter((r) => r.alive && (team === undefined || r.team === team));
  }

  collidersOf(id: RobotId): RobotColliders {
    const c = this.robotColliders.get(id);
    if (!c) throw new Error(`no colliders for robot ${id}`);
    return c;
  }

  /** World-space hitbox of a robot module. */
  moduleBox(r: Robot, slot: ModuleSlot): ModuleBoxWorld {
    return hitboxAt(r, slot, this.moduleHalfOf(r, slot));
  }

  /** Hitbox half extents of a module (chassis / body scale with frame / shell class). */
  moduleHalfOf(r: Robot, slot: ModuleSlot): Vec3 {
    let shellCls: 'L' | 'M' | 'H' = 'M';
    try {
      shellCls = getShell(r.loadout.body.shell).cls;
    } catch {
      /* unknown shell: medium */
    }
    return moduleHalf(slot, r.frameDef.cls, shellCls);
  }

  /** Spawn point for a robot by team and spawn index. Modes may override placement. */
  spawnPointFor(r: Robot): { pos: Vec3; yaw: number } {
    const list = this.map.spawns[r.team];
    const p = list[r.spawnIndex % list.length]!;
    return { pos: [p[0], p[1] + 0.05, p[2]], yaw: deg2rad(this.map.spawnYaw[r.team]) };
  }

  // ---------------------------------------------------------------- mutation helpers

  /** Reset a robot to its battle-start condition at a position (match setup, tests). */
  spawnRobotAt(r: Robot, pos: Vec3, yaw: number): void {
    r.resetForSpawn(pos, yaw);
    this.syncModuleColliders(r);
    this.syncRobotColliders(r);
  }

  syncRobotColliders(r: Robot): void {
    const rc = this.robotColliders.get(r.id);
    if (!rc) return;
    rc.capsule.setTranslation(capsuleCenter(r.pos));
    for (const s of MODULE_SLOTS) {
      const b = this.moduleBox(r, s);
      rc.parts[s].setTranslation({ x: b.center[0], y: b.center[1], z: b.center[2] });
      rc.parts[s].setRotation({ x: 0, y: Math.sin(b.yaw / 2), z: 0, w: Math.cos(b.yaw / 2) });
    }
  }

  /** Enable exactly the hitboxes that exist: alive robot, present module, weapon not lost. */
  syncModuleColliders(r: Robot): void {
    const rc = this.robotColliders.get(r.id);
    if (!rc) return;
    rc.capsule.setEnabled(r.alive);
    for (const s of MODULE_SLOTS) {
      const m = r.modules[s];
      const lost = slotWeaponIndex(s) >= 0 && m.destroyed;
      rc.parts[s].setEnabled(r.alive && m.present && !lost);
    }
  }

  setRobotCollidersEnabled(r: Robot, on: boolean): void {
    const rc = this.robotColliders.get(r.id);
    if (!rc) return;
    if (on) return this.syncModuleColliders(r);
    rc.capsule.setEnabled(false);
    for (const s of MODULE_SLOTS) rc.parts[s].setEnabled(false);
  }

  newEntityId(): number {
    return this.nextEntityId++;
  }

  addProjectile(p: Projectile): void {
    this.projectiles.push(p);
  }

  addDevice(e: DeviceEntity, collider?: RAPIER.Collider, blocker?: RAPIER.Collider): void {
    this.devices.push(e);
    if (collider) this.deviceColliders.set(e.id, collider);
    if (blocker) this.deviceBlockers.set(e.id, blocker);
  }

  removeDevice(e: DeviceEntity, destroyed: boolean): void {
    const i = this.devices.indexOf(e);
    if (i >= 0) this.devices.splice(i, 1);
    const c = this.deviceColliders.get(e.id);
    if (c) {
      this.physics.remove(c);
      this.deviceColliders.delete(e.id);
    }
    const b = this.deviceBlockers.get(e.id);
    if (b) {
      this.physics.remove(b);
      this.deviceBlockers.delete(e.id);
    }
    this.emit({ type: 'deviceExpired', entityId: e.id, deviceId: e.deviceId, pos: [...e.pos] as Vec3, destroyed });
  }

  /** Remove all projectiles and device entities. */
  clearTransient(): void {
    for (const d of [...this.devices]) this.removeDevice(d, false);
    this.projectiles = [];
  }

  // ---------------------------------------------------------------- netcode

  snapshot(): WorldSnapshot {
    return JSON.parse(
      JSON.stringify({
        tick: this.tick,
        time: this.time,
        rng: this.rng.state,
        nextEntityId: this.nextEntityId,
        robots: this.robots.map((r) => r.toSnapshot()),
        projectiles: this.projectiles,
        devices: this.devices,
        pickups: this.pickups,
        props: this.props,
        elevators: this.elevators,
        mode: this.mode.state,
      }),
    ) as WorldSnapshot;
  }

  /**
   * Restore dynamic state. Device colliders are not re-created here (online clients only
   * need visual state; the server stays authoritative).
   */
  applySnapshot(s: WorldSnapshot): void {
    this.tick = s.tick;
    this.time = s.time;
    if (s.rng !== undefined) this.rng.state = s.rng;
    this.nextEntityId = s.nextEntityId;
    for (const rs of s.robots) {
      const r = this.robotById.get(rs.id);
      if (!r) continue;
      r.applySnapshot(rs);
      this.syncModuleColliders(r);
      this.syncRobotColliders(r);
    }
    this.projectiles = JSON.parse(JSON.stringify(s.projectiles)) as Projectile[];
    this.devices = JSON.parse(JSON.stringify(s.devices)) as DeviceEntity[];
    this.pickups = JSON.parse(JSON.stringify(s.pickups)) as PickupSpot[];
    applyPropsSnapshot(this, s.props);
    applyElevatorsSnapshot(this, s.elevators);
    this.mode.state = JSON.parse(JSON.stringify(s.mode)) as ModeState;
    this.physics.step();
  }

  dispose(): void {
    this.physics.free();
  }
}

export function capsuleCenter(pos: Vec3): { x: number; y: number; z: number } {
  return { x: pos[0], y: pos[1] + CAPSULE_RADIUS + CAPSULE_HALF_HEIGHT, z: pos[2] };
}
