// Boot camp (issue #22): the Test Yard range (range.ts: dummies that never act and rebuild
// themselves, no countdown, no end) plus what the guided steps need:
//  - one neutral objective marker ('target', id 'bootcamp-marker') the client's step script
//    points wherever the current step wants the player to go (setMarker; hidden = 'inactive');
//  - a short "carry the battery to the stand" objective: a battery ('battery', team blue so the
//    HUD calls it STEAL for red) and red's stand ('base'), switched on by armBattery(). Touch the
//    battery to pick it up, bring it within ZONE_RADIUS of the stand to deliver
//    (objectiveScore.red + 1, "Battery delivered"); it then waits on its spot again.
// Use with map 'testyard' and ai/roster buildBootcampRoster. Not a lobby or quick-play mode.

import type { RobotId, Vec3 } from '../../shared/types';
import type { Robot } from '../Robot';
import type { World } from '../World';
import { BATTERY_CARRY_SPEED } from './batteries';
import { carrying, makeObjective, near, setCarrying, TOUCH_RADIUS, ZONE_RADIUS } from './objectives';
import { RangeMode } from './range';
import type { Objective } from './types';

/** Where the battery waits and where it is delivered on the Test Yard (clear ground, across the water ditch). */
export const BOOTCAMP_BATTERY: Vec3 = [-2, 0, -12];
export const BOOTCAMP_STAND: Vec3 = [-24, 0, -10];
export const MARKER_ID = 'bootcamp-marker';

export class BootcampMode extends RangeMode {
  override readonly id = 'bootcamp';
  override readonly name = 'Boot camp';

  constructor() {
    super();
    this.state.id = 'bootcamp';
  }

  override init(world: World): void {
    super.init(world);
    this.state.objectives = [
      makeObjective(MARKER_ID, 'target', null, [0, 0, 0], 'Go here', 'inactive'),
      makeObjective('battery-blue', 'battery', 'blue', BOOTCAMP_BATTERY, 'Battery', 'inactive'),
      makeObjective('base-red', 'base', 'red', BOOTCAMP_STAND, 'Your stand', 'inactive'),
    ];
  }

  private obj(id: string): Objective {
    return this.state.objectives.find((o) => o.id === id)!;
  }

  /** Point the marker at `pos` with a short label, or hide it (null). */
  setMarker(pos: Vec3 | null, label = 'Go here'): void {
    const m = this.obj(MARKER_ID);
    m.state = pos ? 'idle' : 'inactive';
    m.label = label;
    if (pos) m.pos = [pos[0], pos[1], pos[2]];
  }

  /** Put the battery on its spot and show the stand (or take both away). */
  armBattery(on = true): void {
    const b = this.obj('battery-blue');
    b.state = on ? 'home' : 'inactive';
    b.carrierId = null;
    b.pos = [...BOOTCAMP_BATTERY] as Vec3;
    this.obj('base-red').state = on ? 'idle' : 'inactive';
  }

  protected override tickActive(world: World, dt: number): void {
    super.tickActive(world, dt);
    const b = this.obj('battery-blue');
    if (b.state === 'home') {
      const r = world.robots.find((x) => x.alive && x.team === 'red' && !carrying(x) && near(x, b.pos, TOUCH_RADIUS));
      if (r) {
        b.state = 'carried';
        b.carrierId = r.id;
        setCarrying(r, b.id, BATTERY_CARRY_SPEED);
        this.announce(world, 'Battery grabbed', r.team);
      }
    } else if (b.state === 'carried') {
      const c = b.carrierId !== null ? world.getRobot(b.carrierId) : undefined;
      if (!c || !c.alive) return this.armBattery();
      b.pos = [c.pos[0], c.pos[1], c.pos[2]];
      if (near(c, BOOTCAMP_STAND, ZONE_RADIUS)) {
        setCarrying(c, null);
        c.objectiveActions++;
        this.state.objectiveScore.red++;
        this.announce(world, 'Battery delivered', c.team);
        this.armBattery();
      }
    }
  }

  override onRobotDestroyed(world: World, victim: Robot, killerId: RobotId | null): void {
    super.onRobotDestroyed(world, victim, killerId);
    if (carrying(victim)) {
      setCarrying(victim, null);
      this.armBattery();
    }
  }
}
