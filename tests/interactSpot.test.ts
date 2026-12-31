// Issue #61: where interact (F) does something (src/sim/modes/interactSpot.ts). A latched interact
// lets go when the robot is no longer at such a spot: it left the zone, died, or the objective
// completed. Read from the mode's objectives, which online clients get in every snapshot.

import { describe, expect, it } from 'vitest';
import { makeObjective } from '../src/sim/modes/objectives';
import { atInteractSpot } from '../src/sim/modes/interactSpot';
import type { Objective } from '../src/sim/modes/types';
import type { Team, Vec3 } from '../src/shared/types';

const RED_TARGET: Vec3 = [30, 0, 0]; // target-blue sits in blue's base; red plants there
const BLUE_TARGET: Vec3 = [-30, 0, 0];

function bombs(over: { red?: Partial<Objective>; blue?: Partial<Objective> } = {}): Objective[] {
  return [
    { ...makeObjective('bomb-red', 'bomb', 'red', [-40, 0, 0], 'Red bomb', 'home'), ...over.red },
    { ...makeObjective('bomb-blue', 'bomb', 'blue', [40, 0, 0], 'Blue bomb', 'home'), ...over.blue },
    makeObjective('target-red', 'bombTarget', 'red', BLUE_TARGET, 'Red target', 'idle'),
    makeObjective('target-blue', 'bombTarget', 'blue', RED_TARGET, 'Blue target', 'idle'),
  ];
}

const robot = (id: number, team: Team, pos: Vec3, alive = true) => ({ id, team, pos, alive });

describe('interact spot (#61)', () => {
  it('the bomb carrier inside the enemy target zone is at a spot; outside it, or without the bomb, it is not', () => {
    const objs = bombs({ red: { state: 'carried', carrierId: 1, pos: [29, 0, 1] } });
    expect(atInteractSpot(objs, robot(1, 'red', [29, 0, 1]))).toBe(true);
    expect(atInteractSpot(objs, robot(1, 'red', [24, 0, 0]))).toBe(false);
    expect(atInteractSpot(objs, robot(2, 'red', [29, 0, 1]))).toBe(false);
    // its own team's target is not where it plants
    expect(atInteractSpot(bombs({ red: { state: 'carried', carrierId: 1 } }), robot(1, 'red', BLUE_TARGET))).toBe(false);
  });

  it('an enemy bomb that is planted can be defused from inside its zone; your own team\'s cannot', () => {
    const objs = bombs({ red: { state: 'planted', pos: [...RED_TARGET] as Vec3 } });
    expect(atInteractSpot(objs, robot(5, 'blue', [31, 0, 2]))).toBe(true);
    expect(atInteractSpot(objs, robot(1, 'red', [31, 0, 2]))).toBe(false);
  });

  it('once the objective completes the spot is gone: planted by me, or defused and sent home', () => {
    const planted = bombs({ red: { state: 'planted', pos: [...RED_TARGET] as Vec3 } });
    expect(atInteractSpot(planted, robot(1, 'red', RED_TARGET))).toBe(false);
    const defused = bombs({ red: { state: 'home' } });
    expect(atInteractSpot(defused, robot(5, 'blue', RED_TARGET))).toBe(false);
  });

  it('a dead robot is never at a spot; nor is anyone in a mode without these objectives', () => {
    const objs = bombs({ red: { state: 'planted', pos: [...RED_TARGET] as Vec3 } });
    expect(atInteractSpot(objs, robot(5, 'blue', RED_TARGET, false))).toBe(false);
    expect(atInteractSpot([], robot(5, 'blue', RED_TARGET))).toBe(false);
  });

  it('far above or below the zone (another floor) is outside it', () => {
    const objs = bombs({ red: { state: 'planted', pos: [...RED_TARGET] as Vec3 } });
    expect(atInteractSpot(objs, robot(5, 'blue', [30, 4, 0]))).toBe(false);
  });
});
