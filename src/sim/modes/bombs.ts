// Bomb Squad (§2.8). Each team has a bomb at its base (MapDef.bombSpawns). A robot picks up
// its OWN team's bomb by touching it, carries it to the enemy bomb target
// (MapDef.bombTargets[enemy]) and plants it by holding interact (F) for 3 s inside the
// target zone. A planted bomb detonates after 40 s unless an enemy defuses it by holding F
// for 5 s next to it. Releasing F, leaving the zone or dying resets a hold. Both bombs can
// be live at once. A detonation wins (both on the same tick = draw); eliminating the enemy
// team also wins. Timeout = draw — except that the clock does not end the match while a
// planted bomb is still ticking (overtime until it detonates or is defused).
// A defused bomb goes back to its spawn and can be carried again. A carrier who is
// destroyed drops the bomb: teammates can pick it up, an enemy touching it (or 25 s
// untouched) sends it home.
//
// Objectives: 'bomb-red' / 'bomb-blue' (team = the team that plants it) and
// 'target-red' / 'target-blue' (inside that team's base; the enemy plants there).
// Objective actions (rewards): plant, defuse, and returning an enemy's dropped bomb.

import type { RobotId, Team, Vec3 } from '../../shared/types';
import { otherTeam, TEAMS } from '../../shared/types';
import type { Robot } from '../Robot';
import type { World } from '../World';
import { assignRoles, carrying, groundPoint, holdingInteract, makeObjective, near, RoleCache, setCarrying, TOUCH_RADIUS, ZONE_RADIUS, type RoleWant } from './objectives';
import { BaseMode, type BotTask, type Objective } from './types';

export const PLANT_TIME = 3;
export const DEFUSE_TIME = 5;
export const FUSE_TIME = 40;
/** Carrier top-speed multiplier while holding the bomb (Stage 5 QA round 2). */
export const BOMB_CARRY_SPEED = 0.9;
export const BOMB_RETURN_TIME = 25;
/** Sticky defuser: handed over when driven further than this from the bomb (m). */
export const DEFUSER_LEASH = 12;
/** …or, before it started, when another robot is this much closer (m). */
export const DEFUSER_SWAP = 5;

export class BombsMode extends BaseMode {
  readonly id = 'bombs';
  readonly name = 'Bomb Squad';
  private roles = new RoleCache();

  constructor() {
    super('bombs');
    this.state.objectiveGoal = 1;
  }

  override init(world: World): void {
    super.init(world);
    const s = this.state;
    s.objectives = [];
    for (const t of TEAMS) s.objectives.push(makeObjective(`bomb-${t}`, 'bomb', t, world.map.bombSpawns[t], `${cap(t)} bomb`, 'home'));
    for (const t of TEAMS) s.objectives.push(makeObjective(`target-${t}`, 'bombTarget', t, world.map.bombTargets[t], `${cap(t)} target`, 'idle'));
    s.extra['holders'] = { red: null, blue: null };
    // Sticky bot defuser per planted bomb (keyed by the bomb's team; the id is an enemy robot).
    s.extra['defuser'] = { red: null, blue: null };
  }

  bomb(team: Team): Objective {
    return this.state.objectives.find((o) => o.id === `bomb-${team}`)!;
  }
  target(team: Team): Objective {
    return this.state.objectives.find((o) => o.id === `target-${team}`)!;
  }

  protected override tickActive(world: World, dt: number): void {
    const detonated: Team[] = [];
    for (const t of TEAMS) if (this.tickBomb(world, t, dt)) detonated.push(t);
    for (const t of TEAMS) this.updateDefuser(world, t);
    if (detonated.length === 2) return this.end(world, 'draw', 'both bombs detonated');
    if (detonated.length === 1) return this.end(world, detonated[0]!, 'bomb detonated');
    if (this.checkElimination(world)) return;
    if (this.state.timer <= 0) {
      const live = TEAMS.some((t) => this.bomb(t).state === 'planted');
      if (live) {
        if (!this.state.overtime) {
          this.state.overtime = true;
          this.announce(world, 'Overtime: bomb still ticking', null);
        }
        return;
      }
      this.end(world, 'draw', 'time');
    }
  }

  /** Returns true when this team's bomb detonated this tick. */
  private tickBomb(world: World, team: Team, dt: number): boolean {
    const b = this.bomb(team);
    const enemy = otherTeam(team);
    const tgt = this.target(enemy);
    const spawn = world.map.bombSpawns[team];
    switch (b.state) {
      case 'home': {
        const r = this.toucher(world, b.pos, team);
        if (r) this.pickUp(world, b, r);
        tgt.state = 'idle';
        tgt.progress = 0;
        break;
      }
      case 'carried': {
        const c = b.carrierId !== null ? world.getRobot(b.carrierId) : undefined;
        if (!c || !c.alive) {
          this.drop(world, b, c ? c.pos : b.pos);
          break;
        }
        b.pos = [c.pos[0], c.pos[1], c.pos[2]];
        if (near(c, tgt.pos, ZONE_RADIUS) && holdingInteract(c)) {
          b.progress = Math.min(1, b.progress + dt / PLANT_TIME);
          tgt.state = 'planting';
          tgt.progress = b.progress;
          if (b.progress >= 1) this.plant(world, b, c, tgt);
        } else {
          b.progress = 0;
          tgt.state = 'idle';
          tgt.progress = 0;
        }
        break;
      }
      case 'dropped': {
        b.timer = (b.timer ?? BOMB_RETURN_TIME) - dt;
        const r = this.toucher(world, b.pos, team);
        if (r) {
          this.pickUp(world, b, r);
          break;
        }
        const e = this.toucher(world, b.pos, enemy);
        if (e) {
          e.objectiveActions++;
          this.sendHome(b, spawn);
          this.announce(world, 'Bomb returned', enemy);
          break;
        }
        if (b.timer <= 0) {
          this.sendHome(b, spawn);
          this.announce(world, 'Bomb returned to base', team);
        }
        break;
      }
      case 'planted': {
        b.timer = (b.timer ?? FUSE_TIME) - dt;
        if (b.timer <= 0) {
          b.timer = 0;
          b.state = 'detonated';
          tgt.state = 'idle';
          world.emit({ type: 'explosion', pos: [...b.pos] as Vec3, radius: 8, sourceId: null, weaponId: 'bomb' });
          this.announce(world, 'Bomb detonated', team);
          return true;
        }
        // Defuse: the enemy robot holding F nearest the bomb progresses; others just cover.
        const holders = world.robots.filter((r) => r.alive && r.team === enemy && near(r, b.pos, ZONE_RADIUS) && holdingInteract(r));
        const h = this.state.extra['holders'] as Record<Team, number | null>;
        const keep = holders.find((r) => r.id === h[team]) ?? holders[0];
        if (keep) {
          if (keep.id !== h[team]) b.progress = 0;
          h[team] = keep.id;
          b.progress = Math.min(1, b.progress + dt / DEFUSE_TIME);
          tgt.state = 'defusing';
          tgt.progress = b.progress;
          if (b.progress >= 1) {
            keep.objectiveActions++;
            h[team] = null;
            this.sendHome(b, spawn);
            tgt.state = 'idle';
            tgt.progress = 0;
            this.announce(world, 'Bomb defused', enemy);
          }
        } else {
          h[team] = null;
          b.progress = 0;
          tgt.state = 'armed';
          tgt.progress = 0;
        }
        break;
      }
    }
    return false;
  }

  /**
   * Stage 7 follow-up: the bot defuser of a planted bomb is sticky. It used to be "the
   * defending robot nearest the bomb" recomputed every tick, so two robots near the bomb
   * traded the role (and the hold) back and forth and defuses restarted. Now the defuser is
   * kept while it is alive and defusing; it is handed over only if it dies, is driven more
   * than DEFUSER_LEASH from the bomb, or — before it has started — another robot is closer
   * by more than DEFUSER_SWAP metres.
   */
  private updateDefuser(world: World, team: Team): void {
    const d = (this.state.extra['defuser'] ??= { red: null, blue: null }) as Record<Team, number | null>;
    const b = this.bomb(team);
    if (b.state !== 'planted') {
      d[team] = null;
      return;
    }
    const enemy = otherTeam(team);
    const dist = (r: Robot) => Math.hypot(r.pos[0] - b.pos[0], r.pos[2] - b.pos[2]);
    const pool = world.aliveRobots(enemy).filter((r) => !carrying(r));
    if (pool.length === 0) {
      d[team] = null;
      return;
    }
    let best = pool[0]!;
    for (const r of pool) if (dist(r) + r.id * 1e-3 < dist(best) + best.id * 1e-3) best = r;
    const cur = d[team] !== null ? pool.find((r) => r.id === d[team]) : undefined;
    const h = this.state.extra['holders'] as Record<Team, number | null>;
    const started = !!cur && h[team] === cur.id && b.progress > 0;
    if (cur && (started || (dist(cur) <= DEFUSER_LEASH && dist(cur) <= dist(best) + DEFUSER_SWAP))) return;
    d[team] = best.id;
  }

  private toucher(world: World, p: Vec3, team: Team): Robot | undefined {
    return world.robots.find((r) => r.alive && r.team === team && !carrying(r) && near(r, p, TOUCH_RADIUS));
  }

  private pickUp(world: World, b: Objective, r: Robot): void {
    b.state = 'carried';
    b.carrierId = r.id;
    b.timer = null;
    b.progress = 0;
    setCarrying(r, b.id, BOMB_CARRY_SPEED);
    this.announce(world, 'Bomb picked up', r.team);
  }

  private drop(world: World, b: Objective, at: Vec3): void {
    const c = b.carrierId !== null ? world.getRobot(b.carrierId) : undefined;
    if (c) setCarrying(c, null);
    b.state = 'dropped';
    b.carrierId = null;
    b.progress = 0;
    b.timer = BOMB_RETURN_TIME;
    b.pos = groundPoint(world, at);
    const tgt = this.target(otherTeam(b.team!));
    tgt.state = 'idle';
    tgt.progress = 0;
    this.announce(world, 'Bomb dropped', b.team);
  }

  private plant(world: World, b: Objective, c: Robot, tgt: Objective): void {
    setCarrying(c, null);
    c.objectiveActions++;
    b.state = 'planted';
    b.carrierId = null;
    b.progress = 0;
    b.timer = FUSE_TIME;
    b.pos = [...tgt.pos] as Vec3;
    tgt.state = 'armed';
    tgt.progress = 0;
    this.announce(world, 'Bomb planted', c.team);
  }

  private sendHome(b: Objective, spawn: Vec3): void {
    b.state = 'home';
    b.carrierId = null;
    b.timer = null;
    b.progress = 0;
    b.pos = [...spawn] as Vec3;
  }

  override onRobotDestroyed(world: World, victim: Robot, killerId: RobotId | null): void {
    super.onRobotDestroyed(world, victim, killerId);
    const id = carrying(victim);
    if (!id) return;
    const b = this.state.objectives.find((o) => o.id === id);
    if (b && b.state === 'carried' && b.carrierId === victim.id) this.drop(world, b, victim.pos);
    else setCarrying(victim, null);
  }

  botObjective(world: World, robot: Robot): Vec3 | null {
    return this.botTask(world, robot).pos;
  }

  botTask(world: World, robot: Robot): BotTask {
    const map = this.roles.get(world, robot.team, () => this.assign(world, robot.team));
    return map.get(robot.id) ?? { role: 'fighter', pos: null };
  }

  private assign(world: World, team: Team): Map<RobotId, BotTask> {
    const enemy = otherTeam(team);
    const own = this.bomb(team);
    const theirs = this.bomb(enemy);
    const all = world.aliveRobots(team);
    const n = all.length;
    const out = new Map<RobotId, BotTask>();
    const enemyTarget = world.map.bombTargets[enemy];
    const carrier = own.state === 'carried' && own.carrierId !== null ? world.getRobot(own.carrierId) : undefined;
    if (carrier) out.set(carrier.id, { role: 'planter', pos: enemyTarget, interact: true, radius: 1.6 });
    const pool = all.filter((r) => r !== carrier);
    const wants: RoleWant[] = [];
    const ownTarget = world.map.bombTargets[team];
    // Stage 5 QA round 2: a share of the team always holds the home target, the enemy
    // carrier is chased, and a planted enemy bomb pulls a defuser plus cover.
    if (theirs.state === 'planted') {
      const defTask: BotTask = { role: 'defuser', pos: [...theirs.pos] as Vec3, interact: true, radius: 1.6, timeLeft: theirs.timer ?? FUSE_TIME };
      const did = (this.state.extra['defuser'] as Record<Team, number | null> | undefined)?.[enemy] ?? null;
      const di = did !== null ? pool.findIndex((r) => r.id === did) : -1;
      if (di >= 0) out.set(pool.splice(di, 1)[0]!.id, defTask);
      else wants.push({ count: 1, near: theirs.pos, task: defTask });
      wants.push({ count: n >= 4 ? 2 : n >= 2 ? 1 : 0, near: theirs.pos, task: { role: 'defender', pos: [...theirs.pos] as Vec3, radius: 6 } });
    }
    if (theirs.state === 'dropped') wants.push({ count: 1, near: theirs.pos, task: { role: 'returner', pos: [...theirs.pos] as Vec3, radius: 0.8 } });
    if (own.state === 'home' || own.state === 'dropped') wants.push({ count: 1, near: own.pos, task: { role: 'attacker', pos: [...own.pos] as Vec3, radius: 0.8 } });
    const theirCarrier = theirs.state === 'carried' && theirs.carrierId !== null ? world.getRobot(theirs.carrierId) : undefined;
    if (theirCarrier && n >= 3) wants.push({ count: 1, near: theirCarrier.pos, task: { role: 'chaser', pos: [...theirCarrier.pos] as Vec3, followId: theirCarrier.id, radius: 4 } });
    // Home defence: one robot normally, two while their carrier is on the way; late in the
    // round (< 90 s) only while their carrier is on the way, so rounds do not stall.
    const late = this.state.timer < 90;
    const homeGuards = theirCarrier ? (n >= 4 ? 2 : 1) : late ? 0 : n >= 3 ? 1 : 0;
    if (theirs.state !== 'planted' && homeGuards > 0) wants.push({ count: homeGuards, near: ownTarget, task: { role: 'defender', pos: ownTarget, radius: 6 } });
    if (carrier) wants.push({ count: Math.min(2, n - 1), near: carrier.pos, task: { role: 'escort', pos: [...carrier.pos] as Vec3, followId: carrier.id, radius: 6 } });
    if (own.state === 'planted') wants.push({ count: Math.min(3, n), near: own.pos, task: { role: 'guard', pos: [...own.pos] as Vec3, radius: 5 } });
    const rest: BotTask = { role: 'attacker', pos: enemyTarget, radius: 9 };
    for (const [id, t] of assignRoles(pool, wants, rest)) out.set(id, t);
    return out;
  }
}

function cap(t: string): string {
  return t[0]!.toUpperCase() + t.slice(1);
}
