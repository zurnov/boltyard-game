// Bot brain (Stage 3). Produces one InputFrame per tick from what the robot can know; it
// never touches sim state. Per tick:
//   perceive  — which enemies are visible (LOS, veil), last-seen memory, damage taken
//   decide    — (every decisionInterval) target choice: finish weak enemies, focus the
//               team's target, objective carriers first; needs (repair / ammo / energy
//               pick-ups); cover-and-peek when hurt or out-ranged
//   objective — role from the mode (carrier, escort, defender, attacker, planter, defuser,
//               chaser, returner, guard), re-assigned by the mode as robots die
//   move      — A* route with jump pads / elevators (when the sim runs them), drops, terrain
//               and hazard costs per chassis, dynamic obstacles; range keeping by the build's
//               barrels while strafing; never standing still; stuck recovery (shoots props
//               that block the way); reversed controls handled badly, then partly adapted
//   aim/fire  — smooth tracking with difficulty error and lead; each SIDE fires only when
//               that side's guns line up on the target (guns do not converge)
//   discipline— weapon toggles for out-of-range guns, energy reserve for devices, sprint
//   devices   — mines on routes / objectives / chasers, turrets and shields in fights,
//               radar when blind, cloak to flank
//   style     — styles.ts: HOW it fights (brawler, hunter, marksman, wingman, flanker,
//               scrapper) changes target choice, aim point, range, cover, retreat, perches and
//               approach; difficulty.ts: HOW WELL (aim, reaction, decisions), varied per bot
// Keep the BotBrain.think(world) -> InputFrame contract.

import { getDevice } from '../../shared/catalog';
import { MAX_AIM_PITCH_DEG } from '../../shared/constants';
import type { WeaponStats } from '../../shared/loadout';
import { angleDiff, clamp, deg2rad, dirToYawPitch, dist, dist2D, normalize, sub, wrapAngle, yawForward, yawRight } from '../../shared/math';
import { Rng } from '../../shared/rng';
import type { BotStyle, Difficulty, InputFrame, ModuleSlot, RobotId, Team, Vec3, WeaponSide } from '../../shared/types';
import { emptyInput, weaponSide, weaponSlot } from '../../shared/types';
import type { BotTask } from '../modes/types';
import { mapRangeScale } from '../../shared/maps/types';
import { ZONE_RADIUS } from '../modes/objectives';
import { canMove } from '../movement';
import { findRoute, type PathStep } from '../nav/astar';
import type { NavLink } from '../nav/grid';
import { blockedCells, liveProps, traversalActive } from '../nav/dynamic';
import { worldMask } from '../physics';
import type { Robot } from '../Robot';
import { isVeiledFrom, VEIL_REVEAL_DISTANCE } from '../status';
import { aimOrigin, aimPivot, muzzlePos, shotDir } from '../weapons/common';
import type { World } from '../World';
import { DIFFICULTY, DIFFICULTY_PROFILES, personalProfile, type DifficultyProfile } from './difficulty';
import { perchOnSide } from './perches';
import { openingPlanLead, PlanBudget } from './planSchedule';
import { STYLE_PROFILES, type StyleProfile } from './styles';
import { combatPad, PAD_REACH, type PadOption } from './padMoves';
import { chooseTurret, type TurretView } from './turrets';
import { VeilReaction, type VeilLost } from './veil';
import { buildRange, findCover, kiteDistance, preferredRange, type CoverSpot } from './tactics';

export { DIFFICULTY, DIFFICULTY_PROFILES, preferredRange };

/**
 * Issue #84's bot pass, one switch per behaviour: shooting enemy turrets, jump pads in fights,
 * reacting to Veil and Ping fairly, kiting short-range enemies. All on in the game; scripts/bot-eval.ts
 * turns them off for one side (--baseline) to measure the pass against the bots before it.
 */
export interface BotFeatures {
  turrets: boolean;
  pads: boolean;
  veil: boolean;
  kite: boolean;
}
export const BOT_PASS: Readonly<BotFeatures> = { turrets: true, pads: true, veil: true, kite: true };
export const BOT_BASELINE: Readonly<BotFeatures> = { turrets: false, pads: false, veil: false, kite: false };
/** Issue #84's behaviours per team (a team left out plays the whole pass). */
export type TeamFeatures = Partial<Record<Team, Readonly<BotFeatures>>>;

/** Centre of a turret's hit box (devices/turret.ts: a 1.2 m tall box on its ground point). */
function turretMid(d: { pos: Vec3 }): Vec3 {
  return [d.pos[0], d.pos[1] + 0.6, d.pos[2]];
}

/** The last 100 s of the clock: every bot closes in so rounds end (no retreating, kiting or escapes). */
function lateRound(world: World): boolean {
  return world.mode.state.phase === 'active' && world.mode.state.timer < 100;
}

/** Shared per-team knowledge (focus fire): robot id -> its current target id. */
export class TeamBoard {
  readonly targets = new Map<RobotId, RobotId | null>();
  /** Stage 11: the team's one bot holding a map perch (MapDef.perches), and when the next may go. */
  perch: { id: RobotId; spot: number; until: number } | null = null;
  perchNext = 12;
  /** How many teammates currently target `id`. */
  focusOn(id: RobotId, except: RobotId): number {
    let n = 0;
    for (const [who, t] of this.targets) if (who !== except && t === id) n++;
    return n;
  }
}

/** Distance from point p to the ray o + t·d (t ≥ 0). */
function rayDistance(o: Vec3, d: Vec3, p: Vec3): number {
  const v = sub(p, o);
  const t = Math.max(0, v[0] * d[0] + v[1] * d[1] + v[2] * d[2]);
  return Math.hypot(v[0] - d[0] * t, v[1] - d[1] * t, v[2] - d[2] * t);
}

interface Seen {
  pos: Vec3;
  time: number;
  visible: boolean;
  /**
   * Issue #84: known but not seen — a veiled robot (players never see one: heard within the reveal
   * distance, or a dot on the bot's own Ping radar), or any robot on that radar out of sight.
   * Aimed at less well.
   */
  unseen?: boolean;
}

/** Issue #84: a Ping wave is seen far and wide (netView.ts); a Veil is no use within this of an enemy whose Ping runs. */
const PING_SEEN_DISTANCE = 50;

/** True when an enemy of `r` within PING_SEEN_DISTANCE has its Ping running (a player sees the wave). */
function enemyPingNear(world: World, r: Robot): boolean {
  return world.robots.some((e) => e.alive && e.team !== r.team && e.effects.ping > 0 && dist2D(e.pos, r.pos) < PING_SEEN_DISTANCE);
}

type Tactic = 'none' | 'cover' | 'peek';

export class BotBrain {
  readonly robotId: RobotId;
  readonly difficulty: Difficulty;
  readonly profile: DifficultyProfile;
  private readonly rng: Rng;
  private readonly board: TeamBoard;
  private seq = 0;
  private prev: InputFrame = emptyInput();

  // perception
  private seen = new Map<RobotId, Seen>();
  private nextPerceive = 0;
  private lastSeenAny = -99;
  /** Seconds this carrier has spent waiting for its escort during the current carry. */
  private escortWait = 0;
  private escortWaitAt = -1;
  private lastHp = -1;
  private hurtAt = -99;

  // decisions
  private nextDecide = 0;
  private targetId: RobotId | null = null;
  private visibleSince = 0;
  private aimSlot: ModuleSlot = 'body';
  private need: string | null = null;
  private needGoal: Vec3 | null = null;

  // route
  private route: PathStep[] = [];
  private routeGoal: Vec3 | null = null;
  private nextReplan = 0;
  private linkWaitStart = -1;
  private noLinksUntil = 0;
  private lastPlanAt = -1;

  // movement
  private strafeSign = 1;
  private nextStrafeFlip = 0;
  private wander: Vec3 | null = null;
  private nextWander = 0;
  private lastPos: Vec3 = [0, 0, 0];
  private nextStuckCheck = 0;
  private stuckCount = 0;
  private unstickUntil = 0;
  private unstickDir: Vec3 = [0, 0, 0];
  private propTarget: number | null = null;
  private propUntil = 0;

  // cover
  private tactic: Tactic = 'none';
  private cover: CoverSpot | null = null;
  private tacticUntil = 0;
  private nextCoverSearch = 0;

  // aim
  private aimYaw = 0;
  private aimPitch = 0;
  private aimInit = false;
  private errYaw = 0;
  private errPitch = 0;
  private nextErr = 0;
  private slackUntil = 0;
  private regenUntil = 0;
  /** Stage 7: launch pitch the lob gun wants this frame (null = no lob solution). */
  private lobWant: number | null = null;
  private coverCycles = 0;
  private nextSlackRoll = 0;

  // discipline
  private toggleAt = [0, 0, 0, 0];
  private sideLos: Record<WeaponSide, { t: number; ok: boolean }> = { L: { t: -1, ok: false }, R: { t: -1, ok: false } };

  // reversed controls
  private reversalSeenAt = -1;
  private compensating = false;
  private nextAdaptRoll = 0;

  /**
   * `budget`: the room's route-plan budget (issue #130), shared by a BotController's brains; a
   * brain on its own gets one of its own (one A* search per tick, as for any bot).
   */
  constructor(robotId: RobotId, difficulty: Difficulty, seed: number, board: TeamBoard = new TeamBoard(), style: BotStyle = 'wingman', budget: PlanBudget = new PlanBudget(), features: Readonly<BotFeatures> = BOT_PASS) {
    this.robotId = robotId;
    this.features = features;
    this.difficulty = difficulty;
    this.styleId = style;
    this.style = STYLE_PROFILES[style];
    this.board = board;
    this.budget = budget;
    this.openingLead = openingPlanLead(seed, robotId);
    this.rng = new Rng(seed ^ (robotId * 0x9e3779b1));
    // Own stream for the personal variation, so the brain's main random sequence is unchanged.
    const own = new Rng((seed ^ (robotId * 0x85ebca6b) ^ 0x27d4eb2f) >>> 0);
    this.profile = personalProfile(DIFFICULTY_PROFILES[difficulty], own);
    this.flankSide = own.next() < 0.5 ? -1 : 1;
  }

  /** How this bot fights (styles.ts). */
  readonly styleId: BotStyle;
  readonly style: StyleProfile;
  /** Which way round a flanker circles (+1 / -1); flips when it gets stuck. */
  private flankSide: number;
  private flankGoal: Vec3 | null = null;
  private flankUntil = 0;

  private readonly budget: PlanBudget;
  /** Which of issue #84's behaviours this bot uses (all in the game). */
  readonly features: Readonly<BotFeatures>;
  /** Issue #84: the enemy turret this bot shoots instead of its robot target, and since when. */
  private turretId: number | null = null;
  private turretSince = 0;
  private nextTurretPick = 0;
  /** Issue #84: the enemy this bot fought that vanished under Veil, and what to do about it. */
  private readonly veilReact = new VeilReaction();
  private lost: VeilLost | null = null;
  /** Issue #84: the jump pad this bot is taking in a fight (pad link, give-up time, launched yet). */
  private padMove: { link: NavLink; until: number; flew: boolean } | null = null;
  private nextPadCheck = 0;
  private padLinks: NavLink[] | null = null;
  /** World time of this bot's last A* search (route or perch check), -1 before the first. */
  private lastSearchAt = -1;
  /** World time at which the budget last refused this bot. */
  private refusedAt = -1;
  /** Seconds before the whistle at which this bot plans its opening route (planSchedule.ts). */
  private readonly openingLead: number;
  private openingDone = false;

  /** World time of this bot's last A* search (route or perch check), -1 before the first (debugging / tests). */
  get plannedAt(): number {
    return this.lastSearchAt;
  }

  /** Asks the room's plan budget for an A* search this tick; notes a refusal. */
  private mayPlan(world: World): boolean {
    if (this.budget.request(this.robotId, world.tick)) {
      this.lastSearchAt = world.time;
      return true;
    }
    this.refusedAt = world.time;
    return false;
  }

  /** Waypoints left on the current route (debugging / tests). */
  get routeSteps(): number {
    return this.route.length;
  }

  /** Current target (debugging / tests). */
  get target(): RobotId | null {
    return this.targetId;
  }

  /** Module of the target this bot aims at (debugging / tests). */
  get aimingAt(): ModuleSlot {
    return this.aimSlot;
  }

  think(world: World): InputFrame {
    const r = world.getRobot(this.robotId);
    const out = emptyInput(++this.seq);
    if (!r) return out;
    out.aimYaw = r.aimYaw;
    out.aimPitch = r.aimPitch;
    if (!this.aimInit) {
      this.aimYaw = r.aimYaw;
      this.aimPitch = r.aimPitch;
      this.aimInit = true;
    }
    if (!r.alive) {
      this.route = [];
      this.board.targets.set(r.id, null);
      this.prev = out;
      return out;
    }
    const t = world.time;
    const P = this.profile;
    const canAct = world.mode.canAct(world, r);

    // ---------------------------------------------------------------- perceive
    const hp = r.modules.body.hp + r.modules.chassis.hp + r.modules.head.hp;
    if (this.lastHp >= 0 && hp < this.lastHp - 0.5) this.hurtAt = t;
    this.lastHp = hp;
    if (t >= this.nextPerceive) {
      this.perceive(world, r);
      this.nextPerceive = t + 0.15 + this.rng.next() * 0.1;
    }

    const weapons = r.stats.weapons.filter((w, i): w is WeaponStats => !!w && r.weapons[i]!.mounted);
    const usable = weapons.filter((w) => w.maxAmmo === 0 || r.weapons[w.index]!.ammo > 0);
    const buildPref = buildRange(usable.length ? usable : weapons, mapRangeScale(world.map));
    const maxRange = usable.reduce((a, w) => Math.max(a, w.range), 0);
    // The style moves the fighting distance (brawlers close in, marksmen hang back), never
    // past what the guns can reach.
    const styled = buildPref * this.style.rangeMul;
    const prefRange = maxRange > 0 ? Math.min(styled, Math.max(buildPref, maxRange * 0.85)) : styled;
    const bodyFrac = r.modules.body.hp / r.modules.body.max;
    let task: BotTask = world.mode.botTask?.(world, r) ?? { role: 'fighter', pos: world.mode.botObjective?.(world, r) ?? null };
    const perch = this.perchTask(world, r, buildPref, bodyFrac, task);
    if (perch) task = perch;

    // ---------------------------------------------------------------- decide
    let target = this.targetId !== null ? world.getRobot(this.targetId) : undefined;
    // Issue #84: the target went under Veil and this bot's own Ping does not show it: a player
    // would see it vanish and nothing more, so the bot drops it now (not at its next decision,
    // aiming at where it really is meanwhile) and reacts to the spot where it vanished.
    if (this.features.veil && target && target.alive && r.effects.ping <= 0 && isVeiledFrom(target, r.pos)) {
      const s = this.seen.get(target.id);
      // Only when it was in sight at the last look (perceive runs every 0.15–0.25 s): a player sees
      // the Veil go up only on a robot in view.
      if (s && t - s.time < 0.3) this.veilReact.vanished(target.id, s.pos, t);
      this.targetId = null;
      target = undefined;
      this.tactic = 'none';
    }
    this.lost = this.features.veil ? this.veilReact.now(t) : null;
    if (t >= this.nextDecide || !target || !target.alive) {
      this.decide(world, r, usable, bodyFrac, task);
      this.nextDecide = t + P.decisionInterval * (0.7 + this.rng.next() * 0.6);
      target = this.targetId !== null ? world.getRobot(this.targetId) : undefined;
    }
    const tSeen = target ? this.seen.get(target.id) : undefined;
    const visible = !!(target && target.alive && tSeen?.visible);
    const pivot = aimPivot(r);
    const targetPoint = target && target.alive ? world.moduleBox(target, target.modules[this.aimSlot].destroyed ? 'body' : this.aimSlot).center : null;
    const targetDist = targetPoint ? dist(pivot, targetPoint) : Infinity;
    // Issue #84: an enemy turret in reach may be shot instead (re-weighed 4 times a second, dropped once gone).
    if (this.features.turrets && t >= this.nextTurretPick) this.pickTurret(world, r, usable, maxRange, visible ? targetDist : Infinity);
    const turret = this.turretId !== null ? world.devices.find((d) => d.id === this.turretId) : undefined;
    if (!turret) this.turretId = null;

    // ---------------------------------------------------------------- move goal
    let moveDir: Vec3 = [0, 0, 0];
    let travelling = false;
    let holdStill = false;
    const mobile = canMove(r);
    // Issue #130: in the countdown each bot works out where it is going at its own moment
    // (openingLead, planSchedule.ts), so its opening route is planned before the whistle
    // instead of every bot planning on the first tick of the fight. It does not move yet, and
    // it does this once (again on later ticks only if the budget refused it).
    const opening = !canAct && world.mode.state.phase === 'countdown' && !this.openingDone && world.mode.state.timer <= this.openingLead;
    if (canAct || opening) {
      const taskPos = task.pos;
      const engaged = visible && targetDist < Math.max(prefRange * 1.4, 18);
      // A defuser defuses under cover: it starts the hold when no enemy it can see is near the
      // bomb, or a teammate is there to cover it; otherwise it fights the guards first (from
      // the defender post) until the fuse is down to DEFUSER_MUST_GO, when it goes in anyway.
      // Never once it is holding F (dropping the hold would restart the defuse). Stage 7 after
      // single crosshair: replaces "fight first while > 22 s left", which sent a lone defuser
      // in against converged guards or kept it fighting with allies already covering.
      if (task.role === 'defuser' && taskPos && (task.timeLeft ?? 0) > DEFUSER_MUST_GO && !r.prevInput.interact && !this.defuseCovered(world, r, taskPos)) {
        task = { role: 'defender', pos: taskPos, radius: 6 };
      }
      // Roles that must reach their spot: travel there and shoot on the move.
      const carrierLike = task.role === 'carrier' || task.role === 'planter' || task.role === 'defuser' || task.role === 'returner';
      const taskR = task.radius ?? 2;
      const atTask = taskPos !== null && dist2D(r.pos, taskPos) <= taskR && Math.abs(r.pos[1] - taskPos[1]) < 2.5;

      // Once holding, keep holding while still inside the zone (shoves used to break the hold).
      const holdR = r.prevInput.interact ? ZONE_RADIUS - 0.2 : Math.max(taskR, 2.4);
      if (task.interact && taskPos && dist2D(r.pos, taskPos) <= holdR && Math.abs(r.pos[1] - taskPos[1]) < 2.5) {
        // Plant / defuse: stand on it and hold F, keep shooting.
        holdStill = true;
        out.interact = true;
      } else if (this.need && this.needGoal && !(carrierLike && dist2D(r.pos, this.needGoal) > 10)) {
        moveDir = this.followRoute(world, r, this.needGoal);
        travelling = true;
      } else if (carrierLike && taskPos) {
        // A bomb carrier pushes with its escort instead of running in alone.
        // Only an actual escort counts (not a home defender), and the wait is capped at 6 s
        // per carry so a carrier under long sight lines does not shuttle back and forth.
        if (task.role !== 'planter') this.escortWait = 0;
        const mate = task.role === 'planter' && dist2D(r.pos, taskPos) > 18 && this.escortWait < 6 ? this.nearestMate(world, r, r.id) : null;
        if (mate && dist2D(mate.pos, r.pos) > 9 && dist2D(mate.pos, taskPos) > dist2D(r.pos, taskPos) && t - this.lastSeenAny < 3) {
          this.escortWait += this.escortWaitAt >= 0 ? Math.min(0.5, t - this.escortWaitAt) : 0;
          moveDir = this.followRoute(world, r, mate.pos);
        } else moveDir = this.followRoute(world, r, taskPos);
        this.escortWaitAt = t;
        travelling = true;
      } else if (engaged && target && targetPoint && (task.pos === null || atTask || task.role === 'escort' || task.role === 'chaser' || task.role === 'attacker' || targetDist < 22)) {
        moveDir = this.engageMove(world, r, target, targetPoint, targetDist, prefRange, maxRange, bodyFrac);
        // Defenders and guards fight on a leash: never get pulled away from their post.
        const leashed = task.role === 'defender' || task.role === 'guard';
        if (this.features.pads && !leashed) moveDir = this.padFight(world, r, targetPoint, prefRange, maxRange, bodyFrac) ?? moveDir;
        if (leashed && taskPos && dist2D(r.pos, taskPos) > taskR + 2) {
          moveDir = this.followRoute(world, r, taskPos);
          this.tactic = 'none';
        }
      } else if (this.lost && !visible && (taskPos === null || task.role === 'fighter') && dist2D(r.pos, this.lost.spot) > 3) {
        // Issue #84: go and look where the veiled enemy vanished (within 8 m it shows again).
        moveDir = this.followRoute(world, r, this.lost.spot);
        travelling = true;
      } else if (taskPos && !atTask) {
        moveDir = this.followRoute(world, r, taskPos);
        travelling = true;
      } else if (taskPos && atTask) {
        moveDir = this.patrol(world, r, taskPos, taskR);
      } else if (target) {
        let goal = tSeen && t - tSeen.time < this.style.chaseMemory ? tSeen.pos : target.pos;
        // Wingmen regroup with the nearest teammate before hunting; flankers swing wide.
        const mate = this.style.stickToMates && !visible ? this.nearestMate(world, r) : null;
        if (mate && dist2D(mate.pos, r.pos) > 10) goal = mate.pos;
        else goal = this.approachGoal(world, r, goal, prefRange);
        if (dist2D(r.pos, goal) > 4) {
          moveDir = this.followRoute(world, r, goal);
          travelling = true;
        } else moveDir = this.patrol(world, r, goal, 6);
      }

      // Stuck recovery (only when the chassis can move at all).
      if (canAct && t >= this.nextStuckCheck) {
        const wanted = Math.hypot(moveDir[0], moveDir[2]) > 0.1 && !holdStill;
        if (wanted && mobile && !r.launch && dist2D(r.pos, this.lastPos) < 0.9 && t > 1) {
          this.stuckCount++;
          this.unstickUntil = t + 0.7 + 0.2 * this.stuckCount;
          const a = this.rng.next() * Math.PI * 2;
          this.unstickDir = [Math.sin(a), 0, Math.cos(a)];
          this.nextReplan = 0;
          this.route = [];
          // A flanker that gets stuck tries the other way round.
          this.flankSide = -this.flankSide;
          this.flankGoal = null;
          // A prop in the way? Blast through it.
          const pr = this.blockingProp(world, r);
          if (pr !== null) {
            this.propTarget = pr;
            this.propUntil = t + 2;
          }
          if (this.stuckCount >= 3) this.noLinksUntil = t + 10;
        } else if (dist2D(r.pos, this.lastPos) > 2) this.stuckCount = 0;
        this.lastPos = [...r.pos] as Vec3;
        this.nextStuckCheck = t + 1.2;
      }
      if (t < this.unstickUntil && !holdStill) moveDir = this.unstickDir;
    }
    if (opening && this.refusedAt !== t) this.openingDone = true;
    if (!canAct) {
      // The opening plan only planned: no move, no hold.
      moveDir = [0, 0, 0];
      travelling = false;
      holdStill = false;
      out.interact = false;
    }

    // ---------------------------------------------------------------- aim
    if (t >= this.nextErr) {
      const e = deg2rad(P.errorDeg);
      // Fast-crossing targets are harder: error grows with the target's angular speed.
      let k = 1;
      if (target) {
        const dx = target.pos[0] - r.pos[0];
        const dz = target.pos[2] - r.pos[2];
        const dd = Math.max(3, Math.hypot(dx, dz));
        const lateral = Math.abs((target.vel[0] - r.vel[0]) * dz - (target.vel[2] - r.vel[2]) * dx) / dd;
        k = 1 + Math.min(2, ((lateral / dd) * 180) / Math.PI / 12);
        // Issue #84: a robot known but not seen (veiled, or a radar dot) is aimed at by ear or by its dot.
        if (this.features.veil && this.seen.get(target.id)?.unseen) k = Math.min(3, k + 1);
      }
      this.errYaw = this.rng.gauss() * e * 0.8 * k;
      this.errPitch = this.rng.gauss() * e * 0.45 * k;
      this.nextErr = t + 0.45 + this.rng.next() * 0.35;
    }
    let aimPt: Vec3 | null = null;
    let propAim = false;
    if (this.propTarget !== null && t < this.propUntil && !visible) {
      const p = liveProps(world).find((q) => q.index === this.propTarget && !q.destroyed);
      if (p) {
        aimPt = [p.pos[0], p.pos[1] + p.size[1] * 0.5, p.pos[2]];
        propAim = true;
      } else this.propTarget = null;
    }
    const turretAim = !aimPt && turret !== undefined;
    if (turretAim) aimPt = turretMid(turret);
    // Issue #84: an enemy that vanished under Veil: look (and for a moment shoot) where it was.
    const lost = !aimPt && !visible ? this.lost : null;
    if (lost) aimPt = [lost.spot[0], lost.spot[1] + 1.2, lost.spot[2]];
    // Stage 7 lob guns: a mortar can fire over cover at a target seen in the last few seconds.
    const lob = !propAim && !turretAim && !lost ? this.lobGun(r, usable, visible, targetDist) : null;
    const lobBlind = !!lob && !visible && t - this.lastSeenAny < 4;
    if (!aimPt && target && targetPoint && (visible || targetDist < 30 || lobBlind)) aimPt = this.leadPoint(r, target, targetPoint, targetDist);
    let wantYaw = this.aimYaw;
    let wantPitch = 0;
    this.lobWant = null;
    if (aimPt) {
      // the aim line starts at the aim origin P0 (§2.4): aim it through the intended point
      const yp = dirToYawPitch(sub(aimPt, aimOrigin(world, r)));
      wantYaw = yp.yaw + this.errYaw;
      wantPitch = yp.pitch + this.errPitch;
      if (lob) {
        const lp = this.lobPitch(r, lob, aimPt, !visible);
        if (lp !== null) {
          this.lobWant = lp;
          wantPitch = lp + this.errPitch * 0.5;
        }
      }
    } else if (Math.hypot(moveDir[0], moveDir[2]) > 0.1) {
      wantYaw = Math.atan2(moveDir[0], moveDir[2]);
    }
    const step = deg2rad(P.trackDegPerSec) / 60;
    const dy = angleDiff(this.aimYaw, wantYaw);
    this.aimYaw = wrapAngle(this.aimYaw + clamp(dy, -step, step));
    this.aimPitch += clamp(wantPitch - this.aimPitch, -step, step);
    out.aimYaw = this.aimYaw;
    out.aimPitch = this.aimPitch;

    // ---------------------------------------------------------------- move input
    if (!holdStill) this.applyMove(r, moveDir, out, t, P.adapt);
    const reserveFrac = task.role === 'carrier' || task.role === 'planter' || bodyFrac < 0.3 ? 0.25 : 0.55;
    out.sprint = canAct && travelling && !visible && r.energy > r.stats.energyCapacity * reserveFrac && !r.launch;

    // ---------------------------------------------------------------- fire by side
    if (t >= this.nextSlackRoll) {
      this.slackUntil = this.rng.chance(P.triggerSlack) ? t + 0.3 + this.rng.next() * 0.5 : 0;
      this.nextSlackRoll = t + 1;
    }
    const reacted = visible && t - this.visibleSince >= P.reaction;
    // Energy builds burst: when the battery runs low, stop ALL fire for a moment so the 2 s
    // regen delay can pass (holding an ammo trigger would block regen forever).
    const energyGuns = usable.some((w) => w.energyPerShot > 0);
    if (energyGuns && t >= this.regenUntil && r.energy < r.stats.energyCapacity * 0.18 && (bodyFrac > 0.35 || !visible)) this.regenUntil = t + 2.6;
    // Issue #84: firing ends this bot's own Veil, so while veiled it holds fire unless it is seen
    // anyway (an enemy within the reveal distance, an enemy Ping nearby, it is being hit) or it
    // has crept close enough for an ambush (and is not fleeing).
    let holdFire = false;
    if (this.features.veil && r.effects.veil > 0) {
      const revealed = targetDist < VEIL_REVEAL_DISTANCE + 1 || t - this.hurtAt < 0.6 || enemyPingNear(world, r);
      const ambush = bodyFrac >= 0.3 && visible && targetDist < prefRange * 0.6;
      holdFire = !revealed && !ambush;
    }
    if (canAct && t >= this.slackUntil && t >= this.regenUntil && !holdFire) {
      if (propAim && aimPt) {
        const d = dist(pivot, aimPt);
        const sides = this.sidesOnTarget(world, r, usable, aimPt, d, 0.9, false);
        out.fireL = sides.L;
        out.fireR = sides.R;
      } else if (turretAim && aimPt) {
        // A turret's box is 1 m across: a tighter tolerance than for a robot.
        if (t - this.turretSince >= P.reaction) {
          const sides = this.sidesOnTarget(world, r, this.affordable(r, usable), aimPt, dist(pivot, aimPt), 0.5, true);
          out.fireL = sides.L;
          out.fireR = sides.R;
        }
      } else if (lost && aimPt) {
        if (lost.spray) {
          const sides = this.sidesOnTarget(world, r, usable, aimPt, dist(pivot, aimPt), 1.0, true);
          out.fireL = sides.L;
          out.fireR = sides.R;
        }
      } else if (target && targetPoint && reacted) {
        const sides = this.sidesOnTarget(world, r, this.affordable(r, usable), targetPoint, targetDist, 1.0, true);
        out.fireL = sides.L;
        out.fireR = sides.R;
      }
      // Lob guns fire on a ballistic solution (no gun-line / LOS test), also over cover.
      if (lob && this.lobWant !== null && target && targetPoint && !propAim && (reacted || lobBlind)) {
        const side = weaponSide(lob.index);
        if (r.weaponReady(lob.index) && Math.abs(angleDiff(r.upperYaw, wantYaw)) < Math.atan2(2.2, Math.max(3, targetDist)) && Math.abs(r.aimPitch - this.lobWant) < 0.06) {
          if (side === 'L') out.fireL = true;
          else out.fireR = true;
        }
      }
    }

    // ---------------------------------------------------------------- weapon toggles
    if (canAct && !this.prev.weaponToggle) out.weaponToggle = this.pickToggle(r, weapons, visible ? targetDist : Infinity, t);

    // ---------------------------------------------------------------- devices
    if (canAct) this.useDevices(world, r, out, task, visible, targetDist, travelling, bodyFrac, maxRange);

    this.board.targets.set(r.id, this.targetId);
    this.prev = out;
    return out;
  }

  // ==================================================================== perception

  private perceive(world: World, r: Robot): void {
    const pivot = aimPivot(r);
    const mask = worldMask(r.team);
    const t = world.time;
    // Issue #84: while this bot's own Ping runs its radar shows every robot, veiled ones too
    // (status.radarContacts): those are known, and a veiled one in line of sight can be fought
    // (aimed at by its dot). Within VEIL_REVEAL_DISTANCE a veiled robot is heard (players hear
    // its footfalls within 25 m) and fought the same way.
    const pinged = this.features.veil && r.effects.ping > 0;
    for (const e of world.robots) {
      if (e.team === r.team) continue;
      if (!e.alive) {
        this.seen.delete(e.id);
        this.veilReact.found(e.id);
        continue;
      }
      const c = world.moduleBox(e, 'body').center;
      const d = dist(pivot, c);
      const veiled = isVeiledFrom(e, r.pos);
      const vis = d < 120 && (!veiled || pinged) && world.physics.lineOfSight(pivot, c, mask);
      const prev = this.seen.get(e.id);
      if (vis) {
        if (e.id === this.targetId && (!prev || !prev.visible)) this.visibleSince = t;
        this.seen.set(e.id, { pos: [...e.pos] as Vec3, time: t, visible: true, unseen: e.effects.veil > 0 });
        this.lastSeenAny = t;
        this.veilReact.found(e.id);
      } else if (pinged) {
        this.seen.set(e.id, { pos: [...e.pos] as Vec3, time: t, visible: false, unseen: true });
        this.veilReact.found(e.id);
      } else if (prev) prev.visible = false;
    }
  }

  // ==================================================================== decisions

  private decide(world: World, r: Robot, usable: WeaponStats[], bodyFrac: number, task: BotTask): void {
    const P = this.profile;
    const t = world.time;
    const pivot = aimPivot(r);
    const St = this.style;
    // --- target (the style weighs distance, focus fire, lone enemies, threat, speed, protection)
    let topDps = 1;
    for (const e of world.robots) if (e.alive && e.team !== r.team) topDps = Math.max(topDps, e.stats.dps);
    let best: { id: RobotId; score: number } | null = null;
    // A veiled enemy beyond the reveal distance is not seen (unless this bot's own Ping shows it);
    // issue #84 also keeps it out of the "is that enemy alone?" test.
    const pinged = this.features.veil && r.effects.ping > 0;
    const hiddenFromMe = (e: Robot): boolean => !pinged && isVeiledFrom(e, r.pos);
    for (const e of world.robots) {
      if (!e.alive || e.team === r.team) continue;
      if (hiddenFromMe(e)) continue;
      const s = this.seen.get(e.id);
      const c = world.moduleBox(e, 'body').center;
      const d = dist(pivot, c);
      const vis = !!s?.visible;
      const known = vis || (s !== undefined && t - s.time < 6);
      let score = Math.pow(Math.max(1, d), St.distExp) * (vis ? 1 : known ? 1.8 : 3);
      if (e.id === this.targetId) score *= 0.75;
      const ef = e.modules.body.hp / e.modules.body.max;
      if (vis) score *= 0.55 + 0.45 * ef; // finish weak enemies
      if (P.focusFire && vis && this.board.focusOn(e.id, r.id) > 0) score *= St.focus;
      if (St.threat !== 1) score *= 1 - (1 - St.threat) * (e.stats.dps / topDps);
      if (St.fast !== 1 && e.stats.topSpeed >= 9.4) score *= St.fast;
      if (St.isolated !== 1 && !world.robots.some((o) => o !== e && o.alive && o.team === e.team && !(this.features.veil && hiddenFromMe(o)) && dist2D(o.pos, e.pos) < 12)) score *= St.isolated;
      if (St.protect !== 1 && world.robots.some((o) => o !== r && o.alive && o.team === r.team && dist2D(o.pos, e.pos) < 14)) score *= St.protect;
      // Objective threats first: carriers, and anyone holding F (planting / defusing).
      if (typeof e.modeData['carrying'] === 'string') score *= 0.5;
      if (e.prevInput.interact) score *= 0.4;
      if (r.recentAttackers.has(e.id) && t - (r.recentAttackers.get(e.id) ?? -99) < 3) score *= 0.8;
      if (!best || score < best.score) best = { id: e.id, score };
    }
    const newId = best ? best.id : null;
    if (newId !== this.targetId) {
      this.targetId = newId;
      this.visibleSince = t;
      this.tactic = 'none';
    }
    // --- which module to shoot. Most styles shoot the body. Only a hunter goes for the legs
    // (the chassis of fast, healthy enemies, to immobilise them) and only a scrapper for the
    // guns (the enemy's hardest-hitting arm) — and only with a skill that aims on purpose.
    // Before styles every Normal / Hard bot aimed for the chassis: a light starter robot lost
    // its chassis in 94% of matches (scripts/bot-eval.ts --proxy=normal).
    this.aimSlot = 'body';
    const tgt = newId !== null ? world.getRobot(newId) : undefined;
    const healthy = !!tgt && tgt.modules.body.hp / tgt.modules.body.max > 0.35;
    if (tgt && P.aimModules && healthy && St.aim === 'chassis' && !tgt.modules.chassis.destroyed) {
      const fast = tgt.stats.topSpeed >= 9.4 || Math.hypot(tgt.vel[0], tgt.vel[2]) > 7;
      if (fast) this.aimSlot = 'chassis';
    } else if (tgt && P.aimModules && St.aim === 'weapons' && tgt.modules.body.hp / tgt.modules.body.max > 0.5 && dist2D(r.pos, tgt.pos) < Math.max(12, buildRange(usable, mapRangeScale(world.map)) * 0.8)) {
      // Arms are small: only worth aiming at from close in, and only while the body is not
      // nearly gone (aiming at arms from afar halved a scrapper's kill/death ratio).
      let bestDps = 0;
      tgt.stats.weapons.forEach((w, i) => {
        if (!w || !tgt.weapons[i]?.mounted || tgt.modules[weaponSlot(i)].destroyed) return;
        if (w.dps > bestDps) {
          bestDps = w.dps;
          this.aimSlot = weaponSlot(i);
        }
      });
    }
    // --- needs (pick-ups)
    this.need = null;
    this.needGoal = null;
    const hasGuns = r.stats.weapons.some((w) => w);
    const ammoFrac = this.ammoFraction(r);
    let need: string | null = null;
    if (bodyFrac < St.repairFrac || (r.modules.chassis.destroyed && r.juryRig <= 0) || r.reversal !== 'none') need = 'repair';
    else if (hasGuns && (usable.length === 0 || ammoFrac < 0.35 || (this.anyEmpty(r) && !this.seen.get(this.targetId ?? -1)?.visible))) need = 'ammo';
    else if (usable.length > 0 && usable.every((w) => w.maxAmmo === 0) && r.energy < r.stats.energyCapacity * 0.2) need = 'energy';
    if (need) {
      const maxD = need === 'ammo' && usable.length === 0 ? 90 : need === 'ammo' ? 50 : 40;
      const goal = this.nearestPickup(world, r, need, maxD);
      if (goal) {
        this.need = need;
        this.needGoal = goal;
      }
    }
    // --- cover / peek
    const s = tgt ? this.seen.get(tgt.id) : undefined;
    if (tgt && s?.visible && !task.interact && task.role !== 'carrier' && task.role !== 'planter' && canMove(r)) {
      const tf = tgt.modules.body.hp / tgt.modules.body.max;
      const threat = tgt.stats.dps > r.stats.dps * 1.3 || bodyFrac < tf - 0.2 || bodyFrac < 0.5;
      // Late in the round (or after a long peek duel) push instead of hiding, so rounds end.
      const late = lateRound(world);
      if (this.tactic === 'none' && t >= this.nextCoverSearch && threat && !late && this.rng.chance(Math.min(1, P.useCover * St.coverMul))) {
        this.nextCoverSearch = t + 3;
        this.coverCycles = 0;
        const g = world.nav;
        const spot = findCover(world, g, r.pos, aimPivot(tgt), r.team, buildRange(usable, mapRangeScale(world.map)) * St.rangeMul, blockedCells(world, g, r.team));
        if (spot) {
          this.cover = spot;
          this.tactic = 'cover';
          this.tacticUntil = t + 4;
        }
      }
    } else if (this.tactic !== 'none' && (!tgt || !s || t - s.time > 5)) {
      this.tactic = 'none';
    }
  }

  /**
   * Issue #84: picks the enemy turret to shoot (turrets.ts chooseTurret), or none. Players see
   * every turret, where its head points and how long it has stood, so the bot may too. Line of
   * sight is tested only for turrets within reach (few at a time).
   */
  private pickTurret(world: World, r: Robot, usable: WeaponStats[], maxRange: number, robotDist: number): void {
    const prev = this.turretId;
    this.nextTurretPick = world.time + 0.25;
    this.turretId = null;
    if (maxRange <= 0) return;
    const pivot = aimPivot(r);
    const mask = worldMask(r.team);
    const views: TurretView[] = [];
    for (const d of world.devices) {
      if (d.team === r.team || getDevice(d.deviceId).params.kind !== 'turret') continue;
      const c = turretMid(d);
      const dd = dist(pivot, c);
      if (dd > maxRange) continue;
      views.push({ id: d.id, dist: dd, hp: d.hp, lifeLeft: d.ttl !== null ? d.ttl - d.age : Infinity, inSight: world.physics.lineOfSight(pivot, c, mask), aimsAtMe: d.data['target'] === r.id });
    }
    if (views.length === 0) return;
    const dps = usable.reduce((a, w) => a + w.dps, 0);
    this.turretId = chooseTurret({ turrets: views, myDps: dps, myRange: maxRange, robotInRange: robotDist <= maxRange ? { dist: robotDist } : null });
    if (this.turretId !== null && this.turretId !== prev) this.turretSince = world.time;
  }

  /** Nearest mobile teammate; with `escortOf`, only teammates escorting that robot. */
  /**
   * Stage 11 "perch": on maps that list high firing spots (MapDef.perches — roofs, the tree
   * house), one ranged bot per team at a time climbs to the nearest spot on its side or in the
   * middle (by pad or elevator; A* with links) and holds it as a leashed guard for up to 45 s,
   * then the next may go after 15 s. It gives up when badly hurt or given an objective role.
   */
  private perchTask(world: World, r: Robot, prefRange: number, bodyFrac: number, task: BotTask): BotTask | null {
    const spots = world.map.perches;
    if (!spots?.length) return null;
    const b = this.board;
    const t = world.time;
    const free = task.role === 'fighter' || task.role === 'attacker';
    if (b.perch) {
      const holder = world.getRobot(b.perch.id);
      if (!holder || !holder.alive) {
        b.perch = null;
        b.perchNext = t + 8;
      }
    }
    if (b.perch?.id === r.id) {
      if (t > b.perch.until || bodyFrac < 0.4 || !free) {
        b.perch = null;
        b.perchNext = t + 15;
        return null;
      }
      return { role: 'guard', pos: [...spots[b.perch.spot]!] as Vec3, radius: 1.5 };
    }
    // Brawlers never perch; marksmen go first (lower range bar, no wait), others after 5 s more.
    const St = this.style;
    if (St.perch === 0) return null;
    const wait = St.perch === 2 ? 0 : 5;
    if (b.perch || t < b.perchNext + wait || !free || prefRange < (St.perch === 2 ? 12 : 16) || bodyFrac < 0.7 || !canMove(r)) return null;
    let best = -1;
    let bestD = Infinity;
    spots.forEach((s, i) => {
      if (!perchOnSide(s, r.team)) return;
      const d = dist2D(r.pos, s);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    });
    if (best < 0) return null;
    // The reachability check is an A* search too: it waits for the room's plan budget.
    if (!this.mayPlan(world)) return null;
    if (!findRoute(world.nav, r.pos, spots[best]!, { links: true })) {
      b.perchNext = t + 10;
      return null;
    }
    b.perch = { id: r.id, spot: best, until: t + 45 };
    return { role: 'guard', pos: [...spots[best]!] as Vec3, radius: 1.5 };
  }

  private nearestMate(world: World, r: Robot, escortOf?: number): Robot | null {
    let best: Robot | null = null;
    let bd = Infinity;
    for (const m of world.robots) {
      if (m === r || !m.alive || m.team !== r.team || !canMove(m)) continue;
      if (escortOf !== undefined && world.mode.botTask?.(world, m).followId !== escortOf) continue;
      const d = dist2D(m.pos, r.pos);
      if (d < bd) {
        bd = d;
        best = m;
      }
    }
    return best;
  }

  private anyEmpty(r: Robot): boolean {
    return r.weapons.some((w, i) => {
      const s = r.weaponStats(i);
      return !!s && w.mounted && s.maxAmmo > 0 && w.ammo <= 0;
    });
  }

  private ammoFraction(r: Robot): number {
    let have = 0;
    let max = 0;
    r.weapons.forEach((w, i) => {
      const s = r.weaponStats(i);
      if (!s || !w.mounted || s.maxAmmo <= 0) return;
      have += w.ammo / s.maxAmmo;
      max += 1;
    });
    return max > 0 ? have / max : 1;
  }

  private nearestPickup(world: World, r: Robot, kind: string, maxD: number): Vec3 | null {
    let best: Vec3 | null = null;
    let bd = maxD;
    for (const s of world.pickups) {
      if (s.kind !== kind) continue;
      const d = dist2D(s.pos, r.pos) + Math.abs(s.pos[1] - r.pos[1]) * 3;
      if (d < bd) {
        bd = d;
        best = s.pos;
      }
    }
    return best;
  }

  // ==================================================================== movement

  /**
   * Where to walk to reach a target at `goal`. Head-on for most styles; a flanker far from the
   * target heads for a point beside it (about 70° round from the line between them, at its
   * fighting distance), kept for 2 s at a time so the route does not churn, and goes straight
   * in once it is that close. Falls back to `goal` when the side point is not walkable.
   */
  private approachGoal(world: World, r: Robot, goal: Vec3, pref: number): Vec3 {
    if (!this.style.flank) return goal;
    const t = world.time;
    const d = dist2D(r.pos, goal);
    if (d < Math.max(10, pref * 1.3)) {
      this.flankGoal = null;
      return goal;
    }
    if (this.flankGoal && t < this.flankUntil && dist2D(r.pos, this.flankGoal) > 4) return this.flankGoal;
    const ang = Math.atan2(r.pos[0] - goal[0], r.pos[2] - goal[2]) + this.flankSide * 1.2;
    const rad = Math.max(8, Math.min(pref, d * 0.7));
    const p: Vec3 = [goal[0] + Math.sin(ang) * rad, goal[1], goal[2] + Math.cos(ang) * rad];
    const g = world.nav;
    const k = g.cellIndexOf(p);
    if (k < 0 || g.hazard[k] || g.traversalCell[k] || dist2D(r.pos, p) < 4) {
      this.flankGoal = null;
      return goal;
    }
    this.flankGoal = g.centerOf(k);
    this.flankUntil = t + 2;
    return this.flankGoal;
  }

  /** Range keeping with strafing, or cover-and-peek. */
  private engageMove(world: World, r: Robot, target: Robot, tp: Vec3, d: number, pref: number, reach: number, bodyFrac: number): Vec3 {
    const t = world.time;
    if (this.tactic !== 'none' && this.cover) {
      if (t > this.tacticUntil) {
        if (this.tactic === 'cover') {
          this.tactic = 'peek';
          this.tacticUntil = t + 2 + this.rng.next() * 2;
          if (++this.coverCycles >= 3) {
            this.tactic = 'none';
            this.nextCoverSearch = t + 12;
          }
        } else {
          this.tactic = 'cover';
          this.tacticUntil = t + 0.8 + this.rng.next() * 1 + (bodyFrac < 0.4 ? 1 : 0);
        }
      }
      if (this.tactic === 'none') return this.engageMove(world, r, target, tp, d, pref, reach, bodyFrac);
      const goal = this.tactic === 'cover' ? this.cover.cover : this.cover.peek;
      if (dist2D(r.pos, goal) > 1.2) return this.followRoute(world, r, goal);
      // At the spot: small side steps so we never stand perfectly still.
      const a = t * 2.3 + r.id;
      return [Math.sin(a) * 0.35, 0, Math.cos(a) * 0.35];
    }
    if (t >= this.nextStrafeFlip) {
      this.strafeSign = this.rng.chance(0.5) ? 1 : -1;
      this.nextStrafeFlip = t + 0.9 + this.rng.next() * 1.8;
    }
    const to = normalize([tp[0] - r.pos[0], 0, tp[2] - r.pos[2]]);
    const side: Vec3 = [to[2] * this.strafeSign, 0, -to[0] * this.strafeSign];
    // Light, fast builds kite: keep a bit farther out and circle harder.
    const kite = r.stats.topSpeed >= 9.5 && r.stats.frameType !== 'tracker';
    // Last 100 s of the clock: everyone closes in so rounds end instead of timing out
    // (long-range builds otherwise hold 40 m+ and nobody finishes them).
    const late = lateRound(world);
    let want = late ? Math.min(pref, 14) : kite ? pref * 1.1 : pref;
    // Issue #84: stay just outside the guns of an enemy that is no faster and has shorter reach.
    let kiting = false;
    if (this.features.kite && !late) {
      const k = kiteDistance({ want, myReach: reach, mySpeed: r.stats.topSpeed, enemyReach: maxReach(target), enemySpeed: target.stats.topSpeed });
      want = k.want;
      kiting = k.kiting;
    }
    const sideK = kite || kiting ? 1 : 0.8;
    let radial = 0;
    if (d > want * 1.15) radial = 0.75;
    else if (kiting ? d < want - 2 : d < want * (kite ? 0.75 : 0.6)) radial = -0.8;
    else radial = Math.sin(t * 0.9 + r.id) * 0.25;
    if (bodyFrac < this.style.retreatFrac && !late) radial = Math.min(radial, -0.4);
    // Out of line of sight but close: walk toward the target via the grid instead.
    if (d > pref * 1.15 && !world.physics.lineOfSight([r.pos[0], r.pos[1] + 1.2, r.pos[2]], tp, worldMask(r.team))) return this.followRoute(world, r, this.approachGoal(world, r, target.pos, pref));
    let dir = normalize([side[0] * sideK + to[0] * radial, 0, side[2] * sideK + to[2] * radial]);
    // Do not strafe off ledges or into hazards / walls: test the cell 1.5 m ahead.
    const g = world.nav;
    const ahead = g.cellOf(r.pos[0] + dir[0] * 1.6, r.pos[2] + dir[2] * 1.6);
    const here = g.cellOf(r.pos[0], r.pos[2]);
    // Same floor as the robot (layer-aware: on a bridge deck, not the underpass below).
    const ak = g.nodeNear(ahead[0], ahead[1], r.pos[1], 0.5);
    const okAhead = ak >= 0 && !g.traversalCell[ak] && !(r.stats.frameType !== 'hover' && g.hazard[ak]);
    if (g.inBounds(here[0], here[1]) && !okAhead) {
      this.strafeSign = -this.strafeSign;
      this.nextStrafeFlip = t + 1;
      dir = normalize([-side[0] * sideK + to[0] * radial, 0, -side[2] * sideK + to[2] * radial]);
    }
    this.route = [];
    return dir;
  }

  /**
   * Issue #84: jump pads in a fight. At most once a second, a fighting bot looks for a pad within
   * PAD_REACH that it can drive straight onto and asks combatPad (padMoves.ts) whether to take it;
   * then it steers onto the pad (no route plan: the pad is in plain line), rides it, and fights on
   * from where it lands. It gives up after 4 s without a launch. Returns the move, or null when
   * no pad is being taken.
   */
  private padFight(world: World, r: Robot, tp: Vec3, pref: number, maxRange: number, bodyFrac: number): Vec3 | null {
    const t = world.time;
    const pm = this.padMove;
    if (pm) {
      if (r.launch) {
        pm.flew = true;
        return [0, 0, 0];
      }
      if (pm.flew || t > pm.until) {
        this.padMove = null;
        return null;
      }
      const d: Vec3 = [pm.link.entry[0] - r.pos[0], 0, pm.link.entry[2] - r.pos[2]];
      // On the pad centre and not launched (its re-launch delay): give up rather than stand still.
      if (Math.hypot(d[0], d[2]) < 0.5) {
        this.padMove = null;
        return null;
      }
      return normalize(d);
    }
    if (t < this.nextPadCheck || this.tactic !== 'none' || r.launch || t < this.noLinksUntil || !traversalActive(world) || !canMove(r)) return null;
    this.nextPadCheck = t + 1;
    const links = (this.padLinks ??= world.nav.allLinks.filter((l) => l.kind === 'pad'));
    const mask = worldMask(r.team);
    const pads: PadOption[] = [];
    for (const l of links) {
      if (dist2D(l.entry, r.pos) > PAD_REACH || Math.abs(l.entry[1] - r.pos[1]) > 1.5) continue;
      if (!world.physics.lineOfSight([r.pos[0], r.pos[1] + 0.5, r.pos[2]], [l.entry[0], l.entry[1] + 0.5, l.entry[2]], mask)) continue;
      pads.push({ index: l.index, entry: l.entry, exit: l.exit });
    }
    if (pads.length === 0) return null;
    const late = lateRound(world);
    const index = combatPad({
      me: r.pos,
      target: tp,
      pads,
      pref,
      maxRange,
      hurt: bodyFrac < this.style.retreatFrac && !late,
      sees: (e) => world.physics.lineOfSight([e[0], e[1] + 1.6, e[2]], tp, mask),
    });
    const link = index !== null ? links.find((l) => l.index === index) : undefined;
    if (!link) return null;
    this.padMove = { link, until: t + 4, flew: false };
    return this.padFight(world, r, tp, pref, maxRange, bodyFrac);
  }

  /** Idle around a point (defending, guarding, waiting): never stand still. */
  private patrol(world: World, r: Robot, center: Vec3, radius: number): Vec3 {
    const t = world.time;
    if (!this.wander || t >= this.nextWander || dist2D(r.pos, this.wander) < 1.2) {
      const a = this.rng.next() * Math.PI * 2;
      const rr = this.rng.next() * Math.max(1.5, radius * 0.8);
      this.wander = [center[0] + Math.sin(a) * rr, center[1], center[2] + Math.cos(a) * rr];
      const k = world.nav.cellIndexOf(this.wander);
      if (k >= 0 && world.nav.traversalCell[k]) this.wander = [...center] as Vec3;
      this.nextWander = t + 2 + this.rng.next() * 2.5;
    }
    return this.followRoute(world, r, this.wander);
  }

  private followRoute(world: World, r: Robot, goal: Vec3): Vec3 {
    const t = world.time;
    const g = world.nav;
    const goalMoved = !this.routeGoal || dist2D(goal, this.routeGoal) > 3 || Math.abs(goal[1] - this.routeGoal[1]) > 1.5;
    // Replan on a timer, or when the goal moved / the route ran out — but never more often
    // than every 0.3 s (engaging clears the route; A* is not free), and only when the room's
    // plan budget has room this tick (issue #130); refused, keep to the old route and ask again.
    if ((this.route.length === 0 || goalMoved || t >= this.nextReplan) && t - this.lastPlanAt >= 0.3) {
      const linking = this.route[0]?.link;
      // Do not replan in the middle of riding a link.
      if (!(linking && !goalMoved && (r.launch || this.onElevator(world, r, linking.index))) && this.mayPlan(world)) {
        this.lastPlanAt = t;
        const route = findRoute(g, r.pos, goal, {
          hover: r.stats.frameType === 'hover',
          terrain: r.stats.terrain,
          hazardCost: 8,
          blocked: blockedCells(world, g, r.team),
          links: traversalActive(world) && t >= this.noLinksUntil,
        });
        this.route = route ?? [];
        this.routeGoal = [...goal] as Vec3;
        this.nextReplan = t + 1.4 + this.rng.next() * 0.6;
        this.linkWaitStart = -1;
      }
    }
    // Advance past reached waypoints.
    while (this.route.length > 0) {
      const s = this.route[0]!;
      if (s.link) {
        if (this.linkDone(world, r, s)) {
          this.route.shift();
          this.linkWaitStart = -1;
          continue;
        }
        break;
      }
      if (dist2D(s.pos, r.pos) < 1.6 && Math.abs(s.pos[1] - r.pos[1]) < 1.6) this.route.shift();
      else break;
    }
    const s = this.route[0];
    if (s?.link) return this.rideLink(world, r, s);
    const wp = s ? s.pos : goal;
    const d: Vec3 = [wp[0] - r.pos[0], 0, wp[2] - r.pos[2]];
    if (Math.hypot(d[0], d[2]) < 0.4) return [0, 0, 0];
    return normalize(d);
  }

  private onElevator(world: World, r: Robot, index: number): boolean {
    const e = world.map.elevators?.[index];
    if (!e) return false;
    const top = e.pos[1] + (world.elevators[index]?.offset ?? 0);
    return Math.abs(r.pos[0] - e.pos[0]) < e.size[0] / 2 + 0.2 && Math.abs(r.pos[2] - e.pos[2]) < e.size[2] / 2 + 0.2 && Math.abs(r.pos[1] - top) < 0.6;
  }

  private linkDone(world: World, r: Robot, s: PathStep): boolean {
    if (r.launch) return false;
    return dist2D(r.pos, s.pos) < 2.2 && Math.abs(r.pos[1] - s.pos[1]) < 0.8 && !this.onElevator(world, r, s.link!.index);
  }

  /** Steer for a jump-pad or elevator step. */
  private rideLink(world: World, r: Robot, s: PathStep): Vec3 {
    const l = s.link!;
    const t = world.time;
    if (this.linkWaitStart < 0) this.linkWaitStart = t;
    if (t - this.linkWaitStart > 16) {
      // Taking too long (blocked pad, busy lift): walk instead for a while.
      this.noLinksUntil = t + 12;
      this.route = [];
      return [0, 0, 0];
    }
    const toward = (p: Vec3): Vec3 => {
      const d: Vec3 = [p[0] - r.pos[0], 0, p[2] - r.pos[2]];
      return Math.hypot(d[0], d[2]) < 0.25 ? [0, 0, 0] : normalize(d);
    };
    if (l.kind === 'pad') {
      if (r.launch) return [0, 0, 0];
      return toward(l.entry);
    }
    const e = world.map.elevators![l.index]!;
    const off = world.elevators[l.index]?.offset ?? 0;
    if (this.onElevator(world, r, l.index)) {
      if (off >= e.rise - 0.15) return toward(s.pos);
      return dist2D(r.pos, l.entry) > 0.7 ? scaleV(toward(l.entry), 0.5) : [0, 0, 0];
    }
    if (off < 0.1) return toward(l.entry);
    // Platform is up / moving: wait just outside the shaft.
    const away = normalize([r.pos[0] - l.entry[0], 0, r.pos[2] - l.entry[2]]);
    const wait: Vec3 = [l.entry[0] + away[0] * (Math.max(e.size[0], e.size[2]) / 2 + 1.6), r.pos[1], l.entry[2] + away[2] * (Math.max(e.size[0], e.size[2]) / 2 + 1.6)];
    return dist2D(r.pos, wait) > 0.8 ? toward(wait) : [0, 0, 0];
  }

  private blockingProp(world: World, r: Robot): number | null {
    const f = yawForward(r.chassisYaw);
    let best: number | null = null;
    let bd = 4.5;
    for (const p of liveProps(world)) {
      if (p.destroyed) continue;
      const d = dist2D(p.pos, r.pos);
      if (d > bd) continue;
      const v = normalize([p.pos[0] - r.pos[0], 0, p.pos[2] - r.pos[2]]);
      if (v[0] * f[0] + v[2] * f[2] < -0.2) continue;
      bd = d;
      best = p.index;
    }
    return best;
  }

  /**
   * World-space move direction -> moveX/moveY relative to the aim yaw. With reversed
   * controls the bot keeps pressing the "wrong" keys for a while, then only sometimes
   * compensates (re-rolled every couple of seconds), so it stumbles like a player would.
   */
  private applyMove(r: Robot, dir: Vec3, out: InputFrame, t: number, adapt: number): void {
    const mag = Math.hypot(dir[0], dir[2]);
    if (mag < 0.05) return;
    const f = yawForward(out.aimYaw);
    const rt = yawRight(out.aimYaw);
    let my = clamp(dir[0] * f[0] + dir[2] * f[2], -1, 1);
    let mx = clamp(dir[0] * rt[0] + dir[2] * rt[2], -1, 1);
    if (r.reversal !== 'none') {
      if (this.reversalSeenAt < 0) this.reversalSeenAt = t;
      if (t >= this.nextAdaptRoll) {
        this.compensating = t - this.reversalSeenAt > 2.5 && this.rng.chance(adapt);
        this.nextAdaptRoll = t + 1.5 + this.rng.next() * 1.5;
      }
      if (this.compensating) {
        if (r.reversal === 'forward' || r.reversal === 'both') my = -my;
        if (r.reversal === 'strafe' || r.reversal === 'both') mx = -mx;
      }
    } else {
      this.reversalSeenAt = -1;
    }
    out.moveY = my;
    out.moveX = mx;
  }

  // ==================================================================== aim + fire

  private leadPoint(r: Robot, target: Robot, p: Vec3, d: number): Vec3 {
    let speed = 0;
    for (let i = 0; i < r.weapons.length; i++) {
      const w = r.weaponStats(i);
      if (!w || !r.weapons[i]!.mounted || !(w.family === 'projectile' || w.family === 'aoe' || w.family === 'ricochet' || w.family === 'cluster' || w.family === 'lob')) continue;
      // A lob shell's horizontal speed is lower than its launch speed.
      const v = w.family === 'lob' ? w.projectileSpeed * 0.75 : w.projectileSpeed;
      speed = speed === 0 ? v : Math.min(speed, v);
    }
    if (speed <= 0) return p;
    const tt = (d / speed) * this.profile.leadSkill;
    return [p[0] + target.vel[0] * tt, p[1] + target.vel[1] * tt * 0.3, p[2] + target.vel[2] * tt];
  }

  /** The lob gun to aim by ballistics: when it is the main gun, or the target hides behind cover. */
  private lobGun(r: Robot, usable: WeaponStats[], visible: boolean, d: number): WeaponStats | null {
    let lob: WeaponStats | null = null;
    let best: WeaponStats | null = null;
    for (const w of usable) {
      if (w.family === 'lob' && (!lob || w.dps > lob.dps)) lob = w;
      if (d <= w.range && (!best || w.dps > best.dps)) best = w;
    }
    if (!lob || d > lob.range * 0.95 || d < 6) return null;
    if (!visible || best === lob) return lob;
    // Mixed builds take turns: lob while the direct guns are reloading.
    const lobReady = r.weapons[lob.index]!.cooldown <= 0.25;
    const othersBusy = usable.every((w) => w.family === 'lob' || d > w.range || r.weapons[w.index]!.cooldown > 0.4);
    return lobReady && othersBusy ? lob : null;
  }

  /**
   * Aim pitch that drops a lob shell on `p`: the launch angle solves the ballistic equation
   * (low arc normally, high arc over cover), minus the barrel's built-in lift. Null if out of reach.
   */
  private lobPitch(r: Robot, w: WeaponStats, p: Vec3, high: boolean): number | null {
    const m = muzzlePos(r, w.index);
    const x = Math.hypot(p[0] - m[0], p[2] - m[2]);
    const y = p[1] - m[1];
    const v = w.projectileSpeed || 30;
    const g = w.barrel.gravity ?? 20;
    const disc = v ** 4 - g * (g * x * x + 2 * y * v * v);
    if (disc < 0 || x < 1) return null;
    const root = Math.sqrt(disc);
    const theta = Math.atan2(v * v + (high ? root : -root), g * x);
    const pitch = theta - deg2rad(w.barrel.lobLiftDeg ?? 30);
    const lim = deg2rad(MAX_AIM_PITCH_DEG);
    if (pitch < -lim || theta > deg2rad(80)) return null;
    return Math.min(lim, pitch);
  }

  /**
   * Which sides have a ready, in-range weapon whose line of fire passes the target. Lines of
   * fire converge on the crosshair point (§2.4): each gun's line runs from its own muzzle
   * along `shotDir`, so no side-mount offset is needed.
   */
  private sidesOnTarget(world: World, r: Robot, usable: WeaponStats[], tp: Vec3, d: number, tolScale: number, checkLos: boolean): Record<WeaponSide, boolean> {
    const sides: Record<WeaponSide, boolean> = { L: false, R: false };
    for (const w of usable) {
      const side = weaponSide(w.index);
      if (sides[side] || !r.weaponReady(w.index)) continue;
      if (w.family === 'lob') continue; // fired on its ballistic solution instead
      if (d > w.range * 0.97) continue;
      const st = r.weapons[w.index]!;
      // Spin-up guns keep the trigger held through small aim slips (spinning down is costly);
      // a beam that is already on gets some hysteresis so it does not flicker on and off.
      const tol =
        (w.family === 'cone'
          ? Math.max(1.6, Math.tan(deg2rad(w.coneHalfAngleDeg)) * d)
          : w.family === 'pellets'
            ? 1.9
            : w.family === 'aoe' || w.family === 'cluster'
              ? 1.8
              : w.family === 'spinup'
                ? st.spin > 0.05 ? 3.2 : 1.6
                : w.family === 'beam'
                  ? st.beamOn ? 2.0 : 1.3
                  : 1.3) * tolScale;
      const m = muzzlePos(r, w.index);
      if (rayDistance(m, shotDir(world, r, w.index), tp) >= tol) continue;
      if (checkLos && !this.sideClear(world, r, side, m, tp)) continue;
      sides[side] = true;
    }
    return sides;
  }

  private sideClear(world: World, r: Robot, side: WeaponSide, m: Vec3, tp: Vec3): boolean {
    const c = this.sideLos[side];
    if (world.time - c.t < 0.12) return c.ok;
    c.t = world.time;
    // Penetrating guns shoot through cover anyway.
    c.ok = world.physics.lineOfSight(m, tp, worldMask(r.team));
    return c.ok;
  }

  /** The usable guns minus energy guns whose shot would eat into the energy kept for devices. */
  private affordable(r: Robot, usable: WeaponStats[]): WeaponStats[] {
    const reserve = this.deviceReserve(r);
    return usable.filter((w) => !(w.maxAmmo === 0 && r.energy - w.energyPerShot < reserve));
  }

  private deviceReserve(r: Robot): number {
    let res = 0;
    r.loadout.devices.forEach((id, i) => {
      if (id && r.deviceCooldowns[i]! <= 3) res = Math.max(res, getDevice(id).energy);
    });
    return res;
  }

  /**
   * Ammo discipline: switch a gun off when it is out of range while its side partner can
   * reach (so the side trigger does not waste it), and back on otherwise.
   */
  private pickToggle(r: Robot, weapons: WeaponStats[], d: number, t: number): number {
    if (!this.profile.toggleDiscipline) {
      // Easy bots still switch everything back on if something got switched off.
      const off = weapons.find((w) => !r.weapons[w.index]!.enabled);
      return off ? off.index + 1 : 0;
    }
    for (const w of weapons) {
      const i = w.index;
      if (t - this.toggleAt[i]! < 1.5) continue;
      const st = r.weapons[i]!;
      const empty = w.maxAmmo > 0 && st.ammo <= 0;
      const side = weaponSide(i);
      const partnerReaches = weapons.some((o) => o.index !== i && weaponSide(o.index) === side && o.range >= d && (o.maxAmmo === 0 || r.weapons[o.index]!.ammo > 0));
      const wasteful = Number.isFinite(d) && d > w.range * 1.05 && partnerReaches;
      const lowEnergy = w.maxAmmo === 0 && r.energy < r.stats.energyCapacity * 0.15 && partnerReaches;
      const want = !(wasteful || lowEnergy) && !empty;
      if (want !== st.enabled && !(empty && !st.enabled)) {
        this.toggleAt[i] = t;
        return i + 1;
      }
    }
    return 0;
  }

  /** True when the defuser may start: no visible enemy near the bomb, or an ally covering it. */
  private defuseCovered(world: World, r: Robot, bomb: Vec3): boolean {
    let threats = 0;
    for (const [id, sn] of this.seen) {
      const e = world.getRobot(id);
      if (e && e.alive && e.team !== r.team && sn.visible && dist2D(e.pos, bomb) < 14) threats++;
    }
    if (threats === 0) return true;
    let cover = 0;
    for (const a of world.aliveRobots(r.team)) if (a !== r && dist2D(a.pos, bomb) < 10) cover++;
    return cover >= threats || cover >= 2;
  }

  // ==================================================================== devices

  private useDevices(world: World, r: Robot, out: InputFrame, task: BotTask, visible: boolean, targetDist: number, travelling: boolean, bodyFrac: number, maxRange: number): void {
    const t = world.time;
    const g = world.nav;
    const here = g.cellIndexOf(r.pos);
    const onTraversal = here >= 0 && g.traversalCell[here] === 1;
    const smart = this.rng.chance(this.profile.deviceSmart);
    for (let i = 0; i < 2; i++) {
      const id = r.loadout.devices[i];
      if (!id || r.deviceCooldowns[i]! > 0) continue;
      const key = i === 0 ? 'device1' : 'device2';
      if (this.prev[key]) continue;
      if (r.energy < getDevice(id).energy) continue;
      let use = false;
      if (!smart) {
        use = visible && targetDist < 25 && this.rng.chance(0.02);
      } else if (id === 'mine' || id === 'drainmine' || id === 'tarmine') {
        if (onTraversal) continue;
        const guarding = (task.role === 'defender' || task.role === 'guard' || task.role === 'planter' || task.role === 'defuser') && task.pos !== null && dist2D(r.pos, task.pos) < 6;
        const chased = travelling && visible && targetDist < 16 && (task.role === 'carrier' || bodyFrac < 0.5);
        use = (guarding && this.rng.chance(0.05)) || chased || (visible && targetDist < 9);
      } else if (id === 'pal' || id === 'lob') {
        const reach = id === 'lob' ? 55 : 32;
        use = !onTraversal && visible && targetDist < reach && (targetDist > 8 || task.role === 'defender' || task.role === 'guard');
      } else if (id === 'torch') {
        use = !onTraversal && visible && targetDist < 9;
      } else if (id === 'bulkhead') {
        const holding = out.interact && visible;
        use = !onTraversal && visible && targetDist < 40 && (holding || (t - this.hurtAt < 0.6 && bodyFrac < 0.8) || targetDist > maxRange * 1.1);
      } else if (id === 'ping') {
        // Issue #84: also the answer to an enemy that just vanished under Veil (the radar shows it).
        use = t - this.lastSeenAny > 5 || (task.role === 'defender' && t - this.lastSeenAny > 2.5) || !!this.lost?.ping;
      } else if (id === 'veil') {
        const flank = travelling && !visible && task.pos !== null && dist2D(r.pos, task.pos) > 15 && (task.role === 'carrier' || task.role === 'attacker' || task.role === 'planter');
        use = (flank || (bodyFrac < 0.3 && travelling && !visible)) && !(this.features.veil && enemyPingNear(world, r));
      }
      out[key] = use;
    }
  }
}

/** Reach of an enemy's longest mounted gun (a player sees its guns, not their ammo). */
function maxReach(r: Robot): number {
  let reach = 0;
  for (let i = 0; i < r.weapons.length; i++) {
    const w = r.weaponStats(i);
    if (w && r.weapons[i]!.mounted) reach = Math.max(reach, w.range);
  }
  return reach;
}

function scaleV(v: Vec3, s: number): Vec3 {
  return [v[0] * s, v[1] * s, v[2] * s];
}

/** Fuse seconds left below which a defuser goes in regardless of cover (5 s hold + approach). */
export const DEFUSER_MUST_GO = 14;

/** Holds one brain per bot-controlled robot and produces their inputs each tick. */
export class BotController {
  private brains = new Map<RobotId, BotBrain>();
  private boards: Record<Team, TeamBoard> = { red: new TeamBoard(), blue: new TeamBoard() };
  /** The room's route plans per tick, shared by all its bots (issue #130). */
  private readonly plans = new PlanBudget();

  /** `features`: issue #84's behaviours per team (all on unless given; scripts/bot-eval.ts --baseline). */
  constructor(
    private readonly seed: number,
    private readonly features: TeamFeatures = {},
  ) {}

  add(robotId: RobotId, difficulty: Difficulty, team: Team = 'red', style?: BotStyle): BotBrain {
    const b = new BotBrain(robotId, difficulty, this.seed, this.boards[team], style, this.plans, this.features[team] ?? BOT_PASS);
    this.brains.set(robotId, b);
    return b;
  }

  remove(robotId: RobotId): void {
    this.brains.delete(robotId);
  }

  has(robotId: RobotId): boolean {
    return this.brains.has(robotId);
  }

  get(robotId: RobotId): BotBrain | undefined {
    return this.brains.get(robotId);
  }

  /** Shared knowledge board of a team (a player's autoplay brain may join it). */
  board(team: Team): TeamBoard {
    return this.boards[team];
  }

  /** Adds an input for every bot to `out` (creating the map if needed). */
  computeInputs(world: World, out = new Map<RobotId, InputFrame>()): Map<RobotId, InputFrame> {
    for (const [id, b] of this.brains) out.set(id, b.think(world));
    return out;
  }

  /** Convenience: a brain for every robot flagged isBot. */
  static forWorld(world: World, seed = world.seed, features: TeamFeatures = {}): BotController {
    const c = new BotController(seed, features);
    for (const r of world.robots) if (r.isBot) c.add(r.id, r.difficulty, r.team, r.botStyle);
    return c;
  }
}
