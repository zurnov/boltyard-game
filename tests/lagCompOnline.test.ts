// Issue #56 acceptance, headless: a pilot 83 ms from the server each way (5 ticks; the issue's
// "80 ms one-way") holds the crosshair exactly on an enemy strafing at 11.5 m/s as its client
// draws it, firing a Dartline. With lag compensation the server must agree with ≥ 95% of those
// shots; without it (frames stripped of their view tick: today's server) it agrees with far fewer.

import { beforeAll, describe, expect, it } from 'vitest';
import { dirToYawPitch, sub } from '../src/shared/math';
import type { ClientMessage, PackedInput } from '../src/shared/net/protocol';
import type { InputFrame, Vec3 } from '../src/shared/types';
import { G_MAP, initPhysics } from '../src/sim/physics';
import type { Robot } from '../src/sim/Robot';
import { aimOrigin } from '../src/sim/weapons/common';
import type { World } from '../src/sim/World';
import { loadout, wm } from './helpers';
import { online } from './onlineHarness';

beforeAll(async () => {
  await initPhysics();
});

const LAG_TICKS = 5;
const SPEED = 11.5; // m/s: Scoot, the fastest frame
const SPAN = 3; // strafes ±3 m about its spot (turns about once a second)

/** Off view ticks: what today's client sends. */
const stripViewTicks = (m: ClientMessage): ClientMessage => (m.t === 'in' ? { t: 'in', f: m.f.map((p) => p.slice(0, 7) as PackedInput) } : m);

/** A spot `dist` m from the shooter with floor at its height and a clear line from its aim origin to a target anywhere along ±SPAN across the line. */
function findLane(w: World, me: Robot): { base: Vec3; across: Vec3 } {
  const o = aimOrigin(w, me);
  for (let dist = 16; dist >= 10; dist -= 2) {
    for (let k = 0; k < 24; k++) {
      const yaw = me.aimYaw + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * (Math.PI / 12);
      const f: Vec3 = [Math.sin(yaw), 0, Math.cos(yaw)];
      const across: Vec3 = [f[2], 0, -f[0]];
      const base: Vec3 = [me.pos[0] + f[0] * dist, me.pos[1], me.pos[2] + f[2] * dist];
      let ok = true;
      for (let s = -SPAN - 1; s <= SPAN + 1 && ok; s += 0.5) {
        const p: Vec3 = [base[0] + across[0] * s, base[1], base[2] + across[2] * s];
        const down = w.physics.raycast([p[0], p[1] + 1, p[2]], [0, -1, 0], 1.3, G_MAP);
        const up = w.physics.raycast([p[0], p[1] + 0.2, p[2]], [0, 1, 0], 4, G_MAP);
        ok = !!down && !up && w.physics.lineOfSight(o, [p[0], p[1] + 1.7, p[2]], G_MAP) && w.physics.lineOfSight(o, [p[0], p[1] + 0.6, p[2]], G_MAP);
      }
      if (ok) return { base, across };
    }
  }
  throw new Error('no clear lane in front of the spawn');
}

/** Fire for 20 s at the drawn strafing target; the share of rounds fired that the server counted as hits. */
async function hitRate(compensated: boolean): Promise<number> {
  let firing = false;
  let foeId = -1;
  let localId = -1;
  const input = (_tick: number, w: World): Partial<InputFrame> => {
    if (foeId < 0) return {};
    const me = w.getRobot(localId)!;
    const target = w.moduleBox(w.getRobot(foeId)!, 'body').center;
    const aim = dirToYawPitch(sub(target, aimOrigin(w, me)));
    return { aimYaw: aim.yaw, aimPitch: aim.pitch, fireL: firing };
  };
  const o = await online(LAG_TICKS, input, { loadout: loadout({ weapons: [wm('grip', 'dartline'), null] }), level: 30, ...(compensated ? {} : { outgoing: stripViewTicks }) });
  localId = o.localId;
  // the bots stand still: the only things moving are the target (by this test) and the shots
  (o.room as unknown as { bots: { computeInputs: () => Map<number, InputFrame> } }).bots.computeInputs = () => new Map();
  for (let k = 0; k < 60 * 20 && o.server.mode.phase !== 'active'; k++) o.step(1);
  expect(o.server.mode.phase).toBe('active');
  const me = o.server.getRobot(localId)!;
  const foe = o.server.robots.find((r) => r.team !== me.team)!;
  foeId = foe.id;
  const { base, across } = findLane(o.server, me);
  let s = 0;
  let dir = 1;
  const move = (): void => {
    s += (dir * SPEED) / 60;
    if (Math.abs(s) >= SPAN) dir = -dir;
    foe.pos = [base[0] + across[0] * s, base[1], base[2] + across[2] * s];
    foe.vel = [0, 0, 0];
    for (const m of Object.values(foe.modules)) if (m.present) m.hp = m.max; // never wears down
  };
  // a second to settle the drawn target and the aim, then 20 s of fire
  for (let k = 0; k < 60; k++) (move(), o.step(1));
  const fired0 = me.weapons[0]!.shotsFired;
  const hit0 = me.shotsHit;
  firing = true;
  for (let k = 0; k < 1200; k++) (move(), o.step(1));
  firing = false;
  for (let k = 0; k < 30; k++) (move(), o.step(1)); // the last frames reach the server
  const fired = me.weapons[0]!.shotsFired - fired0;
  expect(fired).toBeGreaterThan(30);
  return (me.shotsHit - hit0) / fired;
}

describe('lag compensation against a strafing target, 83 ms each way (issue #56)', () => {
  it('the server agrees with ≥ 95% of the shots the pilot saw land; today\'s server agrees with far fewer', async () => {
    const withComp = await hitRate(true);
    const without = await hitRate(false);
    console.log(`[lagComp] hit rate at ${LAG_TICKS} ticks each way, ${SPEED} m/s strafe: with ${(withComp * 100).toFixed(1)}%, without ${(without * 100).toFixed(1)}%`);
    expect(withComp).toBeGreaterThanOrEqual(0.95);
    expect(without).toBeLessThan(withComp - 0.3);
  }, 120_000);
});
