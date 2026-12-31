// SimEvent union. APPEND-ONLY from Stage 3 on: add new members at the end, never change
// existing ones. The client reads these (via world.drainEvents()) to draw VFX, play sounds
// and drive the HUD. (Rewritten once in Stage 2 for the v2 model.)

import type { ModuleSlot, RobotId, Team, Vec3 } from '../shared/types';
import type { ControlReversal } from './Robot';

export type SimEvent =
  /**
   * A discrete hitscan ray (rapid/precision/pellet/penetrating shot, turret shot).
   * `weapon` is the robot's weapon index, or null for device shots. `weaponId` is the barrel
   * or device id. `to` is where it stopped.
   */
  | { type: 'shot'; robotId: RobotId; weapon: number | null; weaponId: string; from: Vec3; to: Vec3; hit: boolean }
  /** A cone weapon puffed (one cone tick). */
  | { type: 'coneShot'; robotId: RobotId; weapon: number | null; weaponId: string; from: Vec3; to: Vec3; targets: number }
  | { type: 'projectileSpawned'; projectileId: number; robotId: RobotId; weaponId: string; pos: Vec3 }
  | { type: 'explosion'; pos: Vec3; radius: number; sourceId: RobotId | null; weaponId: string }
  | {
      type: 'damage';
      targetId: RobotId;
      slot: ModuleSlot;
      amount: number;
      sourceId: RobotId | null;
      weaponId: string;
      pos: Vec3;
      splash: boolean;
    }
  /** A module reached 0. For weapon slots this means the weapon detached and is lost. */
  | { type: 'moduleDestroyed'; robotId: RobotId; slot: ModuleSlot; pos: Vec3 }
  /** A destroyed chassis finished its jury-rig timer (25% speed back). */
  | { type: 'juryRigged'; robotId: RobotId }
  /** Head destroyed: movement reversed on `axis` for the rest of the battle. */
  | { type: 'controlsReversed'; robotId: RobotId; axis: ControlReversal }
  | { type: 'robotDestroyed'; robotId: RobotId; killerId: RobotId | null; assistIds: RobotId[]; pos: Vec3; weaponId: string }
  | { type: 'weaponToggled'; robotId: RobotId; weapon: number; enabled: boolean }
  | { type: 'outOfAmmo'; robotId: RobotId; weapon: number }
  | { type: 'deviceUsed'; robotId: RobotId; deviceId: string; entityId: number | null; pos: Vec3 }
  | { type: 'deviceExpired'; entityId: number; deviceId: string; pos: Vec3; destroyed: boolean }
  | { type: 'mineTriggered'; entityId: number; deviceId: string; pos: Vec3 }
  | { type: 'pickupSpawned'; spot: number; kind: string; pos: Vec3 }
  | { type: 'pickupTaken'; spot: number; kind: string; robotId: RobotId; pos: Vec3 }
  /** Countdown over: robots may act. */
  | { type: 'matchStart' }
  | { type: 'matchEnd'; winner: Team | 'draw'; reason: string }
  | { type: 'modeMessage'; text: string; team: Team | null }
  // ---- Stage 3 — S (combat systems, traversal, destructibles) ----
  /** A robot was launched by jump pad `pad` (MapDef.jumpPads index) on an arc to `target`. */
  | { type: 'jumpPadLaunch'; robotId: RobotId; pad: number; from: Vec3; target: Vec3; flightTime: number }
  /** Elevator `index` started moving ('up' | 'down'); `pos` = platform top centre now. */
  | { type: 'elevatorDeparted'; index: number; dir: 'up' | 'down'; pos: Vec3 }
  /** A destructible prop (MapDef.props index) took damage. */
  | { type: 'propDamaged'; index: number; amount: number; hp: number; pos: Vec3; sourceId: RobotId | null }
  /** A prop broke (collider gone; the client shows debris). `exploded` = it also blew up (an `explosion` event follows). */
  | { type: 'propDestroyed'; index: number; kind: string; pos: Vec3; sourceId: RobotId | null; exploded: boolean }
  /** A projectile ran out of range / time in open air and fizzled (AoE: no splash, §2.5 research). */
  | { type: 'projectileExpired'; projectileId: number; weaponId: string; pos: Vec3 }
  /** A deployed device (turret, mine, bulkhead) took damage. */
  | { type: 'deviceDamaged'; entityId: number; deviceId: string; amount: number; hp: number; pos: Vec3; sourceId: RobotId | null }
  /** A mine finished burying itself: from now on it is invisible to the enemy team (entity data.buried). */
  | { type: 'mineArmed'; entityId: number; deviceId: string; team: Team; pos: Vec3 }
  /** A turret finished its activation delay and starts shooting. */
  | { type: 'turretActivated'; entityId: number; deviceId: string; pos: Vec3 }
  /**
   * A timed status effect was applied to a robot: 'drain' (energy emptied), 'tar' (slowed),
   * 'speed' (speed pick-up), 'veil', 'ping'. `duration` in s (0 for instant drain).
   */
  | { type: 'statusApplied'; robotId: RobotId; kind: 'drain' | 'tar' | 'speed' | 'veil' | 'ping'; duration: number; sourceId: RobotId | null; pos: Vec3 }
  /** Veil ended: 'fired' (the robot shot), 'expired', or 'destroyed'. */
  | { type: 'veilEnded'; robotId: RobotId; reason: 'fired' | 'expired' | 'destroyed'; pos: Vec3 }
  /** A Repair pick-up fixed these modules (`fixed` = modules that were destroyed and now work again). */
  | { type: 'robotRepaired'; robotId: RobotId; fixed: ModuleSlot[]; pos: Vec3 }
  /** Stage 5: Q/E was pressed but the device could not be used (cooling down, not enough energy, or no room to deploy). */
  | { type: 'deviceDenied'; robotId: RobotId; slot: number; deviceId: string; reason: 'cooldown' | 'energy' | 'placement' }
  // ---- Stage 7 — combat (content pack 1 weapon families; see PLAN §5 "Stage 7 — combat: events for effects") ----
  /** Sunbeam switched on. While on, weapons[i].beamOn and weapons[i].beamEnd give the live beam. */
  | { type: 'beamStart'; robotId: RobotId; weapon: number; weaponId: string; from: Vec3; to: Vec3 }
  /** Sunbeam switched off: trigger released, battery empty, or weapon lost / robot destroyed. */
  | { type: 'beamStop'; robotId: RobotId; weapon: number; weaponId: string; reason: 'released' | 'empty' | 'lost' }
  /** Arc: the bolt jumped from `from` (previous hit) to another enemy `targetId` at `to`; hop 1 = first jump. */
  | { type: 'chainJump'; robotId: RobotId; weapon: number; weaponId: string; from: Vec3; to: Vec3; targetId: RobotId; hop: number; amount: number }
  /** Skipper round bounced at `pos` off a surface with normal `normal`; it keeps flying. */
  | { type: 'ricochet'; projectileId: number; weaponId: string; pos: Vec3; normal: Vec3; bouncesLeft: number }
  /** Thumper shell fired on a high arc (gravity in m/s²). */
  | { type: 'lobLaunch'; projectileId: number; robotId: RobotId; weapon: number; weaponId: string; from: Vec3; vel: Vec3; gravity: number }
  /** Scatterpack shell burst at `pos` into bomblet projectiles (ids in `bomblets`). */
  | { type: 'clusterSplit'; projectileId: number; robotId: RobotId; weaponId: string; pos: Vec3; bomblets: number[] }
  // ---- Issue #81 — King of the Yard goals ----
  /**
   * One more whole second of the open hold point: the living robots on it per team and the team
   * holding it then (null = empty or contested). BattleTally turns these into a robot's time on
   * the point and its captures.
   */
  | { type: 'holdSecond'; holder: Team | null; red: RobotId[]; blue: RobotId[] }
  /** `team`'s whole score went up by `points` this tick; `robots` = its living robots on the point (BattleTally: points scored on the point). */
  | { type: 'holdPoint'; team: Team; robots: RobotId[]; points: number };
