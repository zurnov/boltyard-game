// Per-robot game state: module durability, energy, ammo, toggles, device cooldowns,
// destruction effects, status effects, kinematic state. Plain data + small helpers; all
// mutation happens through sim systems. Everything except the readonly config is JSON-safe
// and travels in snapshots.

import { getFrame } from '../shared/catalog';
import type { FrameDef } from '../shared/catalog';
import { HOVER_HEIGHT } from '../shared/constants';
import { cloneLoadout, computeStats, type RobotStats, type WeaponStats } from '../shared/loadout';
import type { BotStyle, Difficulty, InputFrame, Json, Loadout, ModuleSlot, PlayerSpec, RobotId, Team, Vec3 } from '../shared/types';
import { emptyInput, MAX_WEAPONS, MODULE_SLOTS } from '../shared/types';
import type { LaunchState } from './traversal';

export interface ModuleState {
  hp: number;
  max: number;
  destroyed: boolean;
  /** False for empty weapon arms. A lost (detached) weapon stays present but destroyed. */
  present: boolean;
}

export interface WeaponState {
  /** Mounted and not lost. */
  mounted: boolean;
  /** Switched on (keys 1–4). */
  enabled: boolean;
  ammo: number;
  /** Seconds until the next shot is allowed. */
  cooldown: number;
  /** True during ticks this weapon fired / is emitting — for rendering. */
  firing: boolean;
  /** Cone weapons: where the cone ends this tick — for rendering. */
  beamEnd: Vec3 | null;
  shotsFired: number;
  // ---- Stage 7 family state (in snapshots and the net delta) ----
  /** spinup (Churn): spin level 0..1; the fire rate scales with it. */
  spin: number;
  /** burst (Stitch): rounds left in the current burst (0 = ready for a new burst). */
  burstLeft: number;
  /** beam (Sunbeam): the beam is on; `beamEnd` is its end point. */
  beamOn: boolean;
  /** Issue #143, kinetic automatics: cone growth from recent rounds (° before the mechanism modifier). */
  bloom: number;
  /** Seconds since this weapon's last round (bloom recovery waits for the barrel's delay). */
  bloomRest: number;
  /** Twin mechanism: which barrel (0 / 1) the current round leaves from. */
  muzzle: number;
}

/** Reversed movement axes after the head is destroyed (§2.5). */
export type ControlReversal = 'none' | 'forward' | 'strafe' | 'both';

export interface EffectState {
  /** Speed pick-up time left (×1.4). */
  speedBoost: number;
  /** Tar mine slow. */
  slowTime: number;
  slowMult: number;
  /** Veil (near-invisible) time left. */
  veil: number;
  /** Ping (radar shows everyone) time left. */
  ping: number;
}

export function newWeaponState(w: WeaponStats | null, ammo: number | null | undefined): WeaponState {
  const max = w ? w.maxAmmo : 0;
  return {
    mounted: !!w,
    enabled: true,
    ammo: w ? Math.max(0, Math.min(max, ammo ?? max)) : 0,
    cooldown: 0,
    firing: false,
    beamEnd: null,
    shotsFired: 0,
    spin: 0,
    burstLeft: 0,
    beamOn: false,
    muzzle: 0,
    bloom: 0,
    bloomRest: 99,
  };
}

export class Robot {
  readonly id: RobotId;
  readonly name: string;
  readonly team: Team;
  readonly isBot: boolean;
  readonly difficulty: Difficulty;
  readonly botStyle: BotStyle;
  readonly loadout: Loadout;
  readonly stats: RobotStats;
  readonly frameDef: FrameDef;
  readonly spawnIndex: number;
  private readonly spec: PlayerSpec;

  /** Ground point (capsule bottom). Visual/hitboxes add hoverHeight. */
  pos: Vec3 = [0, 0, 0];
  vel: Vec3 = [0, 0, 0];
  chassisYaw = 0;
  upperYaw = 0;
  aimYaw = 0;
  aimPitch = 0;
  grounded = false;
  alive = true;

  modules!: Record<ModuleSlot, ModuleState>;
  weapons!: WeaponState[];
  energy = 0;
  /** Seconds since the last weapon shot or device use (regen waits ENERGY_REGEN_DELAY). */
  sinceEnergyUse = 99;
  sprinting = false;
  deviceCooldowns!: number[];
  /**
   * Chassis jury-rig (§2.5): seconds left until 25% speed returns after the chassis is
   * destroyed; 0 when rigged (or chassis intact).
   */
  juryRig = 0;
  reversal: ControlReversal = 'none';
  effects!: EffectState;
  /** Terrain slow fraction applied this tick (for HUD / debugging). */
  terrainSlow = 0;
  /** Jump-pad flight in progress (air control disabled until landing), else null. */
  launch: LaunchState | null = null;
  /** Seconds until a jump pad may launch this robot again. */
  padCooldown = 0;

  // Scoring
  kills = 0;
  deaths = 0;
  assists = 0;
  damageDealt = 0;
  shotsHit = 0;
  objectiveActions = 0;
  /** Who damaged this robot recently: robotId -> sim time of last damage. */
  recentAttackers = new Map<RobotId, number>();
  lastAttacker: RobotId | null = null;

  /** Last input applied (for edge detection). */
  prevInput: InputFrame = emptyInput();
  /** Free-form per-robot data for modes (e.g. carrying a battery). JSON-safe. */
  modeData: { [key: string]: Json } = {};

  constructor(id: RobotId, spec: PlayerSpec, spawnIndex: number) {
    this.id = id;
    this.spec = spec;
    this.name = spec.name;
    this.team = spec.team;
    this.isBot = spec.isBot;
    this.difficulty = spec.difficulty ?? 'normal';
    this.botStyle = spec.botStyle ?? 'wingman';
    this.loadout = cloneLoadout(spec.loadout);
    this.spawnIndex = spawnIndex;
    this.stats = computeStats(this.loadout);
    this.frameDef = getFrame(this.loadout.chassis.frame);
    this.resetState();
  }

  get hoverHeight(): number {
    return this.frameDef.type === 'hover' ? HOVER_HEIGHT : 0;
  }

  /** Resolved stats of weapon i, or null for an empty arm. */
  weaponStats(i: number): WeaponStats | null {
    return this.stats.weapons[i] ?? null;
  }

  isDestroyed(slot: ModuleSlot): boolean {
    return this.modules[slot].destroyed;
  }

  /** Slots that exist and are not destroyed (cone damage splits across these, §2.5). */
  liveModules(): ModuleSlot[] {
    return MODULE_SLOTS.filter((s) => this.modules[s].present && !this.modules[s].destroyed);
  }

  /** Remaining durability fraction over every present module (0 when dead). */
  durabilityFraction(): number {
    if (!this.alive) return 0;
    let hp = 0;
    let max = 0;
    for (const s of MODULE_SLOTS) {
      if (!this.modules[s].present) continue;
      hp += this.modules[s].hp;
      max += this.modules[s].max;
    }
    return max > 0 ? hp / max : 0;
  }

  /** Can weapon i shoot right now (mounted, on, ammo/energy available)? */
  weaponReady(i: number): boolean {
    const w = this.weapons[i];
    const s = this.stats.weapons[i];
    if (!w || !s || !w.mounted || !w.enabled) return false;
    if (s.maxAmmo > 0 && w.ammo <= 0) return false;
    return this.energy >= s.energyPerShot;
  }

  /** Restore to the battle-start condition at a spawn point (match start). */
  resetForSpawn(pos: Vec3, yaw: number): void {
    this.pos = [pos[0], pos[1], pos[2]];
    this.vel = [0, 0, 0];
    this.chassisYaw = yaw;
    this.upperYaw = yaw;
    this.aimYaw = yaw;
    this.aimPitch = 0;
    this.grounded = false;
    this.resetState();
    this.prevInput = { ...emptyInput(), aimYaw: yaw };
  }

  private resetState(): void {
    this.alive = true;
    const cond = this.spec.condition ?? {};
    this.modules = {} as Record<ModuleSlot, ModuleState>;
    for (const s of MODULE_SLOTS) {
      const max = this.stats.moduleMax[s];
      const present = max > 0;
      const frac = Math.max(0, Math.min(1, cond[s] ?? 1));
      // A module that starts at 0 is treated as barely working so robots never spawn broken.
      this.modules[s] = { hp: present ? Math.max(1, max * frac) : 0, max, destroyed: false, present };
    }
    this.weapons = [];
    for (let i = 0; i < MAX_WEAPONS; i++) this.weapons.push(newWeaponState(this.stats.weapons[i] ?? null, this.spec.ammo?.[i]));
    this.energy = this.stats.energyCapacity;
    this.sinceEnergyUse = 99;
    this.sprinting = false;
    this.deviceCooldowns = this.loadout.devices.map(() => 0);
    this.juryRig = 0;
    this.reversal = 'none';
    this.effects = { speedBoost: 0, slowTime: 0, slowMult: 1, veil: 0, ping: 0 };
    this.terrainSlow = 0;
    this.launch = null;
    this.padCooldown = 0;
    this.recentAttackers.clear();
    this.lastAttacker = null;
    this.modeData = {};
  }

  /** Module durability fractions (for persisting damage after battle, §2.10). */
  condition(): Partial<Record<ModuleSlot, number>> {
    const out: Partial<Record<ModuleSlot, number>> = {};
    for (const s of MODULE_SLOTS) {
      const m = this.modules[s];
      if (m.present) out[s] = m.max > 0 ? m.hp / m.max : 0;
    }
    return out;
  }

  /** Ammo left per weapon slot (for persisting ammo after battle). */
  ammoLeft(): (number | null)[] {
    return this.weapons.map((w, i) => (this.stats.weapons[i] ? w.ammo : null));
  }

  toSnapshot(): RobotSnapshot {
    return JSON.parse(
      JSON.stringify({
        id: this.id,
        pos: this.pos,
        vel: this.vel,
        chassisYaw: this.chassisYaw,
        upperYaw: this.upperYaw,
        aimYaw: this.aimYaw,
        aimPitch: this.aimPitch,
        grounded: this.grounded,
        alive: this.alive,
        modules: this.modules,
        weapons: this.weapons,
        energy: this.energy,
        sinceEnergyUse: this.sinceEnergyUse,
        sprinting: this.sprinting,
        deviceCooldowns: this.deviceCooldowns,
        juryRig: this.juryRig,
        reversal: this.reversal,
        effects: this.effects,
        terrainSlow: this.terrainSlow,
        launch: this.launch,
        padCooldown: this.padCooldown,
        kills: this.kills,
        deaths: this.deaths,
        assists: this.assists,
        damageDealt: this.damageDealt,
        shotsHit: this.shotsHit,
        objectiveActions: this.objectiveActions,
        modeData: this.modeData,
      }),
    ) as RobotSnapshot;
  }

  applySnapshot(s: RobotSnapshot): void {
    const c = JSON.parse(JSON.stringify(s)) as RobotSnapshot;
    this.pos = c.pos;
    this.vel = c.vel;
    this.chassisYaw = c.chassisYaw;
    this.upperYaw = c.upperYaw;
    this.aimYaw = c.aimYaw;
    this.aimPitch = c.aimPitch;
    this.grounded = c.grounded;
    this.alive = c.alive;
    this.modules = c.modules;
    this.weapons = c.weapons;
    this.energy = c.energy;
    this.sinceEnergyUse = c.sinceEnergyUse;
    this.sprinting = c.sprinting;
    this.deviceCooldowns = c.deviceCooldowns;
    this.juryRig = c.juryRig;
    this.reversal = c.reversal;
    this.effects = c.effects;
    this.terrainSlow = c.terrainSlow;
    this.launch = c.launch ?? null;
    this.padCooldown = c.padCooldown ?? 0;
    this.kills = c.kills;
    this.deaths = c.deaths;
    this.assists = c.assists;
    this.damageDealt = c.damageDealt;
    this.shotsHit = c.shotsHit;
    this.objectiveActions = c.objectiveActions;
    this.modeData = c.modeData;
  }
}

export interface RobotSnapshot {
  id: RobotId;
  pos: Vec3;
  vel: Vec3;
  chassisYaw: number;
  upperYaw: number;
  aimYaw: number;
  aimPitch: number;
  grounded: boolean;
  alive: boolean;
  modules: Record<ModuleSlot, ModuleState>;
  weapons: WeaponState[];
  energy: number;
  sinceEnergyUse: number;
  sprinting: boolean;
  deviceCooldowns: number[];
  juryRig: number;
  reversal: ControlReversal;
  effects: EffectState;
  terrainSlow: number;
  launch?: LaunchState | null;
  padCooldown?: number;
  kills: number;
  deaths: number;
  assists: number;
  damageDealt: number;
  shotsHit: number;
  objectiveActions: number;
  modeData: { [key: string]: Json };
  /** Issue #40: in a client's view, an enemy hidden under Veil (sim/netView.ts): position, movement and aim blanked. */
  hidden?: true;
}

