// Battery Run (§2.8). Each team has a battery on a stand in its base. Steal the ENEMY
// battery (touch it) and carry it to your own stand to deliver it; deliver two to win.
// The enemy's second battery appears only after their first was delivered (after a 5 s
// "pending" pause). A carrier who is destroyed drops the battery where they fell; the
// owners return it instantly by touching it, the thieves can pick it up again, and it
// returns by itself after 20 s. Eliminating the enemy team also wins; timeout = draw.
//
// Objectives: 'battery-red' / 'battery-blue' (team = OWNER) and 'base-red' / 'base-blue'
// (delivery points). Robot.modeData.carrying = objective id while carrying.
// Objective actions (rewards, §2.10): delivering, and returning your own dropped battery.

import type { RobotId, Team, Vec3 } from '../../shared/types';
import { otherTeam, TEAMS } from '../../shared/types';
import type { Robot } from '../Robot';
import type { World } from '../World';
import { assignRoles, carrying, groundPoint, makeObjective, near, RoleCache, setCarrying, TOUCH_RADIUS, ZONE_RADIUS, type RoleWant } from './objectives';
import { BaseMode, type BotTask, type Objective } from './types';

export const BATTERIES_TO_WIN = 2;
export const BATTERY_RETURN_TIME = 20;
export const NEXT_BATTERY_DELAY = 5;
/** Carrier top-speed multiplier while holding the battery (Stage 5 QA round 2). */
export const BATTERY_CARRY_SPEED = 0.85;

export class BatteriesMode extends BaseMode {
  readonly id = 'batteries';
  readonly name = 'Battery Run';
  private roles = new RoleCache();

  constructor() {
    super('batteries');
    this.state.objectiveGoal = BATTERIES_TO_WIN;
  }

  override init(world: World): void {
    super.init(world);
    const s = this.state;
    s.objectives = [];
    for (const t of TEAMS) {
      s.objectives.push(makeObjective(`battery-${t}`, 'battery', t, world.map.batteries[t], `${cap(t)} battery 1`, 'home'));
    }
    for (const t of TEAMS) {
      s.objectives.push(makeObjective(`base-${t}`, 'base', t, world.map.batteries[t], `${cap(t)} base`, 'idle'));
    }
    s.extra['batteryNumber'] = { red: 1, blue: 1 };
  }

  battery(owner: Team): Objective {
    return this.state.objectives.find((o) => o.id === `battery-${owner}`)!;
  }

  protected override tickActive(world: World, dt: number): void {
    for (const owner of TEAMS) {
      this.tickBattery(world, this.battery(owner), owner, dt);
      if (this.state.phase === 'ended') return;
    }
    super.tickActive(world, dt);
  }

  private tickBattery(world: World, b: Objective, owner: Team, dt: number): void {
    const thief = otherTeam(owner);
    const stand = world.map.batteries[owner];
    switch (b.state) {
      case 'home': {
        const r = this.toucher(world, b.pos, thief);
        if (r) this.pickUp(world, b, r);
        break;
      }
      case 'carried': {
        const c = b.carrierId !== null ? world.getRobot(b.carrierId) : undefined;
        if (!c || !c.alive) {
          this.drop(world, b, c ? c.pos : b.pos);
          break;
        }
        b.pos = [c.pos[0], c.pos[1], c.pos[2]];
        if (near(c, world.map.batteries[thief], ZONE_RADIUS)) this.deliver(world, b, c, owner);
        break;
      }
      case 'dropped': {
        b.timer = (b.timer ?? BATTERY_RETURN_TIME) - dt;
        const ret = this.toucher(world, b.pos, owner);
        if (ret) {
          ret.objectiveActions++;
          this.sendHome(world, b, stand);
          this.announce(world, 'Battery returned', owner);
          break;
        }
        const r = this.toucher(world, b.pos, thief);
        if (r) {
          this.pickUp(world, b, r);
          break;
        }
        if (b.timer <= 0) {
          this.sendHome(world, b, stand);
          this.announce(world, 'Battery returned to base', owner);
        }
        break;
      }
      case 'pending': {
        b.timer = (b.timer ?? NEXT_BATTERY_DELAY) - dt;
        if (b.timer <= 0) {
          this.sendHome(world, b, stand);
          this.announce(world, 'Second battery is up', owner);
        }
        break;
      }
    }
  }

  private toucher(world: World, p: Vec3, team: Team): Robot | undefined {
    return world.robots.find((r) => r.alive && r.team === team && !carrying(r) && near(r, p, TOUCH_RADIUS));
  }

  private pickUp(world: World, b: Objective, r: Robot): void {
    b.state = 'carried';
    b.carrierId = r.id;
    b.timer = null;
    b.pos = [...r.pos] as Vec3;
    setCarrying(r, b.id, BATTERY_CARRY_SPEED);
    this.announce(world, 'Battery stolen', r.team);
  }

  private drop(world: World, b: Objective, at: Vec3): void {
    const c = b.carrierId !== null ? world.getRobot(b.carrierId) : undefined;
    if (c) setCarrying(c, null);
    b.state = 'dropped';
    b.carrierId = null;
    b.timer = BATTERY_RETURN_TIME;
    b.pos = groundPoint(world, at);
    this.announce(world, 'Battery dropped', b.team);
  }

  private sendHome(world: World, b: Objective, stand: Vec3): void {
    b.state = 'home';
    b.carrierId = null;
    b.timer = null;
    b.pos = [...stand] as Vec3;
    void world;
  }

  private deliver(world: World, b: Objective, c: Robot, owner: Team): void {
    const t = c.team;
    setCarrying(c, null);
    c.objectiveActions++;
    this.state.objectiveScore[t]++;
    const num = this.state.extra['batteryNumber'] as Record<Team, number>;
    this.announce(world, 'Battery delivered', t);
    if (this.state.objectiveScore[t] >= BATTERIES_TO_WIN) {
      b.state = 'gone';
      b.carrierId = null;
      b.pos = [...world.map.batteries[t]] as Vec3;
      this.end(world, t, 'batteries delivered');
      return;
    }
    num[owner] = Math.min(BATTERIES_TO_WIN, num[owner] + 1);
    b.state = 'pending';
    b.carrierId = null;
    b.timer = NEXT_BATTERY_DELAY;
    b.pos = [...world.map.batteries[owner]] as Vec3;
    b.label = `${cap(owner)} battery ${num[owner]}`;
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
    const own = this.battery(team);
    const theirs = this.battery(enemy);
    const all = world.aliveRobots(team);
    const out = new Map<RobotId, BotTask>();
    const ownStand = world.map.batteries[team];
    // The carrier always runs home.
    const carrier = theirs.state === 'carried' && theirs.carrierId !== null ? world.getRobot(theirs.carrierId) : undefined;
    const pool = all.filter((r) => r !== carrier);
    if (carrier && carrier.team === team) out.set(carrier.id, { role: 'carrier', pos: ownStand, radius: 1.2 });
    const n = all.length;
    const wants: RoleWant[] = [];
    if (own.state === 'carried' && own.carrierId !== null) {
      const thief = world.getRobot(own.carrierId);
      if (thief) wants.push({ count: Math.min(2, Math.max(1, n - 1)), near: thief.pos, task: { role: 'chaser', pos: [...thief.pos] as Vec3, followId: thief.id, radius: 4 } });
    } else if (own.state === 'dropped') {
      wants.push({ count: 1, near: own.pos, task: { role: 'returner', pos: [...own.pos] as Vec3, radius: 0.8 } });
    }
    if (carrier && carrier.team === team) {
      wants.push({ count: Math.min(2, n - 1), near: carrier.pos, task: { role: 'escort', pos: [...carrier.pos] as Vec3, followId: carrier.id, radius: 6 } });
    }
    // Hold the stand while the battery sits on it AND during the pause before the next one
    // appears (Stage 5 QA round 2: the second steal was uncontested, rounds ended < 1:30).
    // Stage 7 follow-up: in the last 90 s the team commits to the steal and delivery — one
    // stand defender at most (none below 4 robots) — so rounds end instead of timing out.
    const late = this.state.timer < 90;
    const guards = late ? (n >= 4 ? 1 : 0) : n >= 4 ? 2 : n >= 3 ? 1 : 0;
    if ((own.state === 'home' || own.state === 'pending') && guards > 0) wants.push({ count: guards, near: ownStand, task: { role: 'defender', pos: ownStand, radius: 6 } });
    const goal = theirs.state === 'carried' ? null : theirs.pos;
    const attack: BotTask = goal ? { role: 'attacker', pos: [...goal] as Vec3, radius: theirs.state === 'pending' ? 6 : 0.8 } : { role: 'fighter', pos: null };
    for (const [id, t] of assignRoles(pool, wants, attack)) out.set(id, t);
    return out;
  }
}

function cap(t: string): string {
  return t[0]!.toUpperCase() + t.slice(1);
}
