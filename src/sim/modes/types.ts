// Mode interface (§2.8). A match is ONE round, one life, no respawn: a 5 s countdown, then
// the mode runs until a team is eliminated, the objective is complete or the timer runs out
// (timeout = draw). All mode state lives in `state` (plain JSON) so world.snapshot() /
// applySnapshot() can carry it.

import { COUNTDOWN_TIME, MATCH_TIME } from '../../shared/constants';
import type { Json, RobotId, Team, Vec3 } from '../../shared/types';
import { TEAMS } from '../../shared/types';
import type { Robot } from '../Robot';
import type { World } from '../World';

export type ModePhase = 'countdown' | 'active' | 'ended';

/**
 * One objective marker for the HUD / renderer / bots. Plain JSON.
 * kinds and states:
 * - 'battery' (Battery Run; `team` = OWNER, the enemy steals it):
 *     'home' | 'carried' | 'dropped' | 'pending' (next battery appears in `timer` s) | 'gone'
 * - 'base' (Battery Run delivery point of `team`): 'idle'
 * - 'bomb' (Bomb Squad; `team` = the team that CARRIES and plants it):
 *     'home' | 'carried' | 'dropped' | 'planted' | 'detonated'
 * - 'bombTarget' (Bomb Squad; inside `team`'s base, the ENEMY plants here):
 *     'idle' | 'planting' | 'armed' (enemy bomb planted) | 'defusing'
 * - 'hold' (King of the Yard; `team` = the HOLDER or null, `radius` = the zone, metres):
 *     'locked' (opens in `timer` s) | 'empty' | 'held' | 'contested'
 */
export interface Objective {
  id: string;
  kind: string;
  /** World position (follows the carrier while carried). */
  pos: Vec3;
  team: Team | null;
  label: string;
  state: string;
  carrierId: RobotId | null;
  /** 0..1 progress of the current hold (plant / defuse), else 0. */
  progress: number;
  /** Seconds left on this objective's clock (fuse, auto-return, next battery), or null. */
  timer: number | null;
  /** Zone radius, metres (zone objectives: 'hold'); absent otherwise. */
  radius?: number;
}

/** A recent objective banner (also emitted as a `modeMessage` event). */
export interface ModeMessage {
  text: string;
  /** Team that performed the action (HUD: green if it is the viewer's team), or null. */
  team: Team | null;
  /** Sim time (world.time). */
  time: number;
}

/** What a bot should do for the objective (see BotBrain). `pos` null = just fight. */
export type BotRole = 'fighter' | 'attacker' | 'carrier' | 'escort' | 'defender' | 'chaser' | 'returner' | 'planter' | 'defuser' | 'guard';
export interface BotTask {
  role: BotRole;
  pos: Vec3 | null;
  /** Hold interact (F) once within `radius` of `pos`, and stay there. */
  interact?: boolean;
  /** Arrival radius, metres (default 2). */
  radius?: number;
  /** Robot to stay near (escort / chase). */
  followId?: RobotId;
  /** Seconds left on the objective clock (e.g. a planted bomb's fuse), if any. */
  timeLeft?: number;
}

export interface ModeState {
  id: string;
  phase: ModePhase;
  /** Seconds remaining in the current phase (countdown, then match time). */
  timer: number;
  /** Kills per team (objective modes may add objective points in `extra`). */
  score: Record<Team, number>;
  /** Set when phase === 'ended'. */
  winner: Team | 'draw' | null;
  endReason: string;
  objectives: Objective[];
  /** Objective points per team (batteries delivered / bombs detonated); 0 in TDM. */
  objectiveScore: Record<Team, number>;
  /** Objective points needed to win (0 = no objective). */
  objectiveGoal: number;
  /** True once the clock ran out while a planted bomb is still ticking (Bomb Squad). */
  overtime: boolean;
  /** Last few objective banners, newest last. */
  messages: ModeMessage[];
  /** Mode-specific extra state. */
  extra: { [key: string]: Json };
}

export interface Mode {
  readonly id: string;
  readonly name: string;
  state: ModeState;
  // Convenience views over `state`
  readonly score: Record<Team, number>;
  readonly timer: number;
  readonly phase: ModePhase;
  readonly objectives: Objective[];
  /** Called once after robots are created and placed. */
  init(world: World): void;
  /** Called at the end of every world step. */
  tick(world: World, dt: number): void;
  onRobotDestroyed(world: World, victim: Robot, killerId: RobotId | null): void;
  /** Whether a robot may move/fire right now (false during countdown and after the end). */
  canAct(world: World, robot: Robot): boolean;
  /** Optional: where a bot should go for the objective, or null for "fight". */
  botObjective?(world: World, robot: Robot): Vec3 | null;
  /** Optional richer objective role for bots (preferred over botObjective). */
  botTask?(world: World, robot: Robot): BotTask;
  /** Optional: true where the mode forbids deploying devices (devices/registry canDeployAt). */
  blocksDeploy?(world: World, pos: Vec3): boolean;
}

/** Alive robots per team. */
export function aliveCounts(world: World): Record<Team, number> {
  const alive: Record<Team, number> = { red: 0, blue: 0 };
  for (const r of world.robots) if (r.alive) alive[r.team]++;
  return alive;
}

/**
 * Base class: countdown → active → ended, kill score, elimination win, timeout draw.
 * Objective modes override `tickActive` (call super for elimination/timeout) and may call
 * `end(world, winner, reason)` when their objective completes.
 */
export abstract class BaseMode implements Mode {
  abstract readonly id: string;
  abstract readonly name: string;
  state: ModeState;
  countdownTime = COUNTDOWN_TIME;
  matchTime = MATCH_TIME;

  constructor(id: string) {
    this.state = {
      id,
      phase: 'countdown',
      timer: COUNTDOWN_TIME,
      score: { red: 0, blue: 0 },
      winner: null,
      endReason: '',
      objectives: [],
      objectiveScore: { red: 0, blue: 0 },
      objectiveGoal: 0,
      overtime: false,
      messages: [],
      extra: {},
    };
  }

  get score(): Record<Team, number> {
    return this.state.score;
  }
  get timer(): number {
    return this.state.timer;
  }
  get phase(): ModePhase {
    return this.state.phase;
  }
  get objectives(): Objective[] {
    return this.state.objectives;
  }

  init(_world: World): void {
    this.state.phase = 'countdown';
    this.state.timer = this.countdownTime;
  }

  tick(world: World, dt: number): void {
    const s = this.state;
    if (s.phase === 'ended') return;
    s.timer = Math.max(0, s.timer - dt);
    if (s.phase === 'countdown') {
      if (s.timer <= 0) {
        s.phase = 'active';
        s.timer = this.matchTime;
        world.emit({ type: 'matchStart' });
      }
      return;
    }
    this.tickActive(world, dt);
  }

  /** Elimination and timeout. */
  protected tickActive(world: World, _dt: number): void {
    if (this.checkElimination(world)) return;
    if (this.state.timer <= 0) this.end(world, 'draw', 'time');
  }

  /** Ends the match if a team has no robots left; returns true if it ended. */
  protected checkElimination(world: World): boolean {
    const alive = aliveCounts(world);
    if (alive.red === 0 && alive.blue === 0) {
      this.end(world, 'draw', 'mutual destruction');
      return true;
    }
    for (const t of TEAMS) {
      const other = t === 'red' ? 'blue' : 'red';
      if (alive[other] === 0) {
        this.end(world, t, 'elimination');
        return true;
      }
    }
    return false;
  }

  /** Objective banner: emits a `modeMessage` and keeps the last 6 in state.messages. */
  announce(world: World, text: string, team: Team | null): void {
    this.state.messages.push({ text, team, time: world.time });
    if (this.state.messages.length > 6) this.state.messages.shift();
    world.emit({ type: 'modeMessage', text, team });
  }

  end(world: World, winner: Team | 'draw', reason: string): void {
    if (this.state.phase === 'ended') return;
    this.state.phase = 'ended';
    this.state.winner = winner;
    this.state.endReason = reason;
    world.emit({ type: 'matchEnd', winner, reason });
  }

  onRobotDestroyed(world: World, victim: Robot, killerId: RobotId | null): void {
    const k = killerId !== null ? world.getRobot(killerId) : undefined;
    if (k && k.team !== victim.team) this.state.score[k.team]++;
  }

  canAct(_world: World, _robot: Robot): boolean {
    return this.state.phase === 'active';
  }
}
