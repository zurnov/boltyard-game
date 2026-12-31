// Issue #22, Boot camp part 1: the Test Yard step script (src/client/tutorial/steps.ts) and its
// progress logic, checked against a headless world in the Boot camp mode. Each goal is reached
// the way the game sees it: sim inputs, sim damage, robots moved onto a spot.

import { describe, expect, it } from 'vitest';
import { cloneLoadout, STARTER_LOADOUT } from '../src/shared/loadout';
import type { SimEvent } from '../src/sim/events';
import { buildBootcampRoster } from '../src/sim/ai/roster';
import { World } from '../src/sim/World';
import { BootcampRun } from '../src/client/tutorial/bootcamp';
import { DRIVE_SPOT } from '../src/client/tutorial/steps';
import { applyDamage } from '../src/sim/damage';
import { BOOTCAMP_BATTERY, BOOTCAMP_STAND } from '../src/sim/modes/bootcamp';
import { input, place } from './helpers';

async function camp(): Promise<{ w: World; run: BootcampRun; tick: (n?: number, f?: Parameters<typeof input>[0]) => void }> {
  const players = buildBootcampRoster({ human: { name: 'Ace', team: 'red', loadout: cloneLoadout(STARTER_LOADOUT) } });
  const w = await World.create({ map: 'testyard', mode: 'bootcamp', players, seed: 3 });
  const run = new BootcampRun();
  const tick = (n = 1, f: Parameters<typeof input>[0] = {}): void => {
    for (let i = 0; i < n; i++) {
      const me = w.getRobot(1)!;
      w.step(new Map([[1, input({ aimYaw: me.aimYaw, aimPitch: me.aimPitch, ...f })]]));
      const events: SimEvent[] = w.drainEvents();
      run.update(w, 1, events);
    }
  };
  tick();
  return { w, run, tick };
}

describe('Boot camp (issue #22)', () => {
  it('starts with "drive to the marker", shown by the objective marker; reaching it moves on', async () => {
    const { w, run, tick } = await camp();
    expect(run.view().id).toBe('drive');
    const marker = w.mode.objectives.find((o) => o.kind === 'target' && o.state !== 'inactive');
    expect(marker).toBeDefined();
    place(w, 1, [marker!.pos[0], 0, marker!.pos[2]], 90);
    tick();
    expect(run.view().id).toBe('fireLeft');
    expect(run.view().index).toBe(1);
  });

  it('runs every step from sim input and events to the end', async () => {
    const { w, run, tick } = await camp();
    const me = (): ReturnType<World['getRobot']> & object => w.getRobot(1)!;
    place(w, 1, [DRIVE_SPOT[0], 0, DRIVE_SPOT[2]], 90);
    tick();
    expect(run.view().id).toBe('fireLeft');
    // the right trigger does not count for the left side
    tick(40, { fireR: true });
    expect(run.view().id).toBe('fireLeft');
    tick(40, { fireL: true });
    expect(run.view().id).toBe('fireRight');
    tick(40, { fireR: true });
    expect(run.view().id).toBe('toggle');
    tick(1, { weaponToggle: 1 });
    tick(5);
    expect(me().weapons[0]!.enabled).toBe(false);
    expect(run.view().id).toBe('toggle');
    tick(1, { weaponToggle: 1 });
    tick(2);
    expect(run.view().id).toBe('device');
    tick(1, { device1: true });
    tick(2);
    expect(run.view().id).toBe('pickup');
    // the marker sits on the nearest pick-up; driving onto it takes it
    const mk = w.mode.objectives.find((o) => o.id === 'bootcamp-marker')!;
    const spot = w.pickups.find((s) => s.kind && s.pos[0] === mk.pos[0] && s.pos[2] === mk.pos[2]);
    expect(spot).toBeDefined();
    place(w, 1, [spot!.pos[0], spot!.pos[1], spot!.pos[2]], 90);
    tick(3);
    expect(run.view().id).toBe('breakWeapon');
    // the marker follows Target 1, the dummy with a gun
    const t1 = w.robots.find((r) => r.name === 'Target 1')!;
    expect(t1.weapons[0]!.mounted).toBe(true);
    tick();
    expect(Math.hypot(mk.pos[0] - t1.pos[0], mk.pos[2] - t1.pos[2])).toBeLessThan(0.01);
    // damage to the body is not a broken module
    applyDamage(w, t1, 'body', 10, { robotId: 1, weaponId: 'rivet' });
    tick();
    expect(run.view().id).toBe('breakWeapon');
    applyDamage(w, t1, 'weapon0', 1e6, { robotId: 1, weaponId: 'rivet' });
    tick();
    expect(t1.weapons[0]!.mounted).toBe(false);
    expect(run.view().id).toBe('destroy');
    applyDamage(w, t1, 'body', 1e7, { robotId: 1, weaponId: 'rivet' });
    tick();
    expect(run.view().id).toBe('battery');
    const battery = w.mode.objectives.find((o) => o.kind === 'battery')!;
    expect(battery.state).toBe('home');
    place(w, 1, [BOOTCAMP_BATTERY[0], 0, BOOTCAMP_BATTERY[2]], 90);
    tick(2);
    expect(battery.state).toBe('carried');
    expect(run.view().id).toBe('battery');
    place(w, 1, [BOOTCAMP_STAND[0], 0, BOOTCAMP_STAND[2]], 90);
    tick(2);
    expect(run.done).toBe(true);
    expect(run.view()).toMatchObject({ id: 'done', done: true });
    expect(run.completed).toEqual(['drive', 'fireLeft', 'fireRight', 'toggle', 'device', 'pickup', 'breakWeapon', 'destroy', 'battery']);
    // marker hidden at the end; the session itself never ends on its own
    expect(mk.state).toBe('inactive');
    expect(w.mode.phase).toBe('active');
  });

  it('passes over steps the robot cannot do (no device, no right-side gun)', async () => {
    const l = cloneLoadout(STARTER_LOADOUT);
    l.devices = [null, null];
    l.weapons = [l.weapons[0]!, null];
    const players = buildBootcampRoster({ human: { name: 'Ace', team: 'red', loadout: l } });
    const w = await World.create({ map: 'testyard', mode: 'bootcamp', players, seed: 3 });
    const run = new BootcampRun();
    const step = (f: Parameters<typeof input>[0] = {}): void => {
      const me = w.getRobot(1)!;
      w.step(new Map([[1, input({ aimYaw: me.aimYaw, aimPitch: me.aimPitch, ...f })]]));
      run.update(w, 1, w.drainEvents());
    };
    step();
    place(w, 1, [DRIVE_SPOT[0], 0, DRIVE_SPOT[2]], 90);
    step();
    for (let i = 0; i < 40; i++) step({ fireL: true });
    expect(run.view().id).toBe('toggle');
    step({ weaponToggle: 1 });
    step();
    step({ weaponToggle: 1 });
    step();
    expect(run.view().id).toBe('pickup');
  });
});
