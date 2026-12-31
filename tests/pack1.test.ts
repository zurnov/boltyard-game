// Stage 7 combat: content pack 1 (§2.6b) — new parts, the seven new barrel families and the
// Twin mechanism, on the fixed test arena.

import { describe, expect, it } from 'vitest';
import { getBarrel, getFrame, getHead, getMechanism, getShell, isPart } from '../src/shared/catalog';
import { computeStats, computeWeight, resolveWeapon, robotRank, validateLoadout } from '../src/shared/loadout';
import { CLASS_HITBOX_SCALE, MODULE_BOXES, TWIN_BARREL_GAP, twinMuzzleOffset } from '../src/shared/robotLayout';
import type { SimEvent } from '../src/sim/events';
import { registeredBarrelFamilies } from '../src/sim/weapons';
import { dirToYawPitch, sub } from '../src/shared/math';
import { aimOrigin } from '../src/sim/weapons/common';
import { spinRate } from '../src/sim/weapons/pack1';
import { applyPatch, diff, quantize, type Patch } from '../src/shared/net/delta';
import { BotBrain } from '../src/sim/ai/BotBrain';
import type { World } from '../src/sim/World';
import { loadout, makeArena, place, run, spec, wm } from './helpers';

type Ev<T extends SimEvent['type']> = Extract<SimEvent, { type: T }>;
const of = <T extends SimEvent['type']>(ev: SimEvent[], t: T): Ev<T>[] => ev.filter((e): e is Ev<T> => e.type === t);

const L = (weapons: ReturnType<typeof wm>[], over: Parameters<typeof loadout>[0] = {}) => loadout({ body: { shell: 'crate', batteries: ['cell', 'cell'] }, weapons, ...over });
const M = (weapons: ReturnType<typeof wm>[]) => loadout({ chassis: { frame: 'strut', engine: 'hauler' }, body: { shell: 'boiler', batteries: ['cell', 'cell'] }, weapons });
const H = (weapons: ReturnType<typeof wm>[]) => loadout({ chassis: { frame: 'colossus', engine: 'hauler' }, body: { shell: 'citadel', batteries: ['tank', 'cell'] }, weapons });

describe('content pack 1 catalogue (§2.6b)', () => {
  it('has every new id in the right category and class', () => {
    const frames: [string, string, string][] = [
      ['crawler', 'L', 'tracker'],
      ['skimmer', 'M', 'hover'],
      ['roller', 'H', 'wheeler'],
      ['raft', 'H', 'hover'],
    ];
    for (const [id, cls, type] of frames) expect([getFrame(id).cls, getFrame(id).type]).toEqual([cls, type]);
    for (const [id, cls] of [['crate', 'L'], ['boiler', 'M'], ['citadel', 'H']] as const) {
      const s = getShell(id);
      expect([s.cls, s.arms, s.batterySlots]).toEqual([cls, 2, 2]);
    }
    expect([getMechanism('steady').cls, getMechanism('twin').cls, getMechanism('ram').cls]).toEqual(['L', 'M', 'H']);
    const fam: Record<string, [string, string]> = {
      sparkler: ['L', 'pellets'],
      skipper: ['L', 'ricochet'],
      stitch: ['L', 'burst'],
      arc: ['M', 'chain'],
      thumper: ['M', 'lob'],
      slugger: ['M', 'projectile'],
      churn: ['H', 'spinup'],
      sunbeam: ['H', 'beam'],
      scatterpack: ['H', 'cluster'],
    };
    for (const [id, [cls, family]] of Object.entries(fam)) expect([getBarrel(id).cls, getBarrel(id).family]).toEqual([cls, family]);
    expect(getBarrel('sparkler').energy && getBarrel('arc').energy && getBarrel('sunbeam').energy).toBe(true);
    for (const h of ['kettle', 'goggles', 'beacon']) expect(getHead(h).category).toBe('head');
    for (const f of ['ricochet', 'burst', 'chain', 'lob', 'spinup', 'beam', 'cluster']) expect(registeredBarrelFamilies()).toContain(f);
    // Every new part is sold at a level gate.
    for (const id of ['crawler', 'skimmer', 'roller', 'raft', 'crate', 'boiler', 'citadel', 'steady', 'twin', 'ram', ...Object.keys(fam), 'kettle', 'goggles', 'beacon']) {
      expect(isPart(id)).toBe(true);
    }
  });

  it('new shells take two batteries; builds validate', () => {
    expect(validateLoadout(L([wm('grip', 'sparkler'), wm('steady', 'stitch')])).ok).toBe(true);
    expect(validateLoadout(M([wm('twin', 'arc'), wm('clamp', 'thumper')])).ok).toBe(true);
    expect(validateLoadout(H([wm('ram', 'churn'), wm('yoke', 'sunbeam')])).ok).toBe(true);
    expect(computeStats(L([wm('grip', 'sparkler'), null as never])).energyCapacity).toBe(200);
  });

  it('new frames get class-scaled hitboxes and hovers float', async () => {
    const w = await makeArena([spec('A', 'red', loadout({ chassis: { frame: 'crawler', engine: 'stocker' } })), spec('B', 'blue', loadout({ chassis: { frame: 'raft', engine: 'stocker' }, body: { shell: 'citadel', batteries: ['cell'] } }))]);
    const a = w.getRobot(1)!;
    const b = w.getRobot(2)!;
    expect(w.moduleHalfOf(a, 'chassis')[0]).toBeCloseTo(MODULE_BOXES.chassis.half[0] * CLASS_HITBOX_SCALE.L);
    expect(w.moduleHalfOf(b, 'chassis')[0]).toBeCloseTo(MODULE_BOXES.chassis.half[0] * CLASS_HITBOX_SCALE.H);
    expect(w.moduleHalfOf(b, 'body')[0]).toBeCloseTo(MODULE_BOXES.body.half[0] * CLASS_HITBOX_SCALE.H);
    expect(a.hoverHeight).toBe(0);
    expect(b.hoverHeight).toBeGreaterThan(0);
    expect(b.stats.terrain).toBe(1);
  });
});

describe('Twin mechanism', () => {
  it('fires two rounds per trigger cycle from two side-by-side muzzles, 62% damage each, double ammo', async () => {
    const w = await makeArena([spec('A', 'red', M([wm('twin', 'hammer'), wm('clamp', 'hammer')])), spec('B', 'blue')]);
    place(w, 1, [-29, 0, -6], 0);
    const a = w.getRobot(1)!;
    const s = a.weaponStats(0)!;
    expect(s.twin).toBe(true);
    expect(s.damage).toBeCloseTo(getBarrel('hammer').damage * 0.62);
    run(w, 1, { 1: { fireL: true } });
    const shots = of(w.drainEvents(), 'shot');
    expect(shots).toHaveLength(2);
    const gap = Math.hypot(shots[0]!.from[0] - shots[1]!.from[0], shots[0]!.from[2] - shots[1]!.from[2]);
    expect(gap).toBeCloseTo(TWIN_BARREL_GAP, 3);
    expect(a.weapons[0]!.ammo).toBe(s.maxAmmo - 2);
    // Layout helper the art agent uses for the two barrels.
    expect(twinMuzzleOffset(0, 0)[0] - twinMuzzleOffset(0, 1)[0]).toBeCloseTo(TWIN_BARREL_GAP);
  });

  it('counts the barrel twice for weight and durability, and half a weapon for rank', () => {
    const single = M([wm('clamp', 'hammer'), wm('clamp', 'hammer')]);
    const twin = M([wm('twin', 'hammer'), wm('clamp', 'hammer')]);
    expect(computeWeight(twin) - computeWeight(single)).toBe(getMechanism('twin').weight - getMechanism('clamp').weight + getBarrel('hammer').weight);
    expect(resolveWeapon(wm('twin', 'hammer'), 0).durability).toBeGreaterThan(resolveWeapon(wm('clamp', 'hammer'), 0).durability);
    const both = M([wm('twin', 'hammer'), wm('twin', 'hammer')]);
    expect(robotRank(both)).toBe(robotRank(single) + 1);
  });
});

describe('burst (Stitch)', () => {
  it('fires 3-round bursts with a pause; a tap still finishes the burst', async () => {
    const w = await makeArena([spec('A', 'red', L([wm('grip', 'stitch'), wm('grip', 'rivet')])), spec('B', 'blue')]);
    place(w, 1, [-29, 0, -6], 0);
    run(w, 1, { 1: { fireL: true } }); // one-tick tap
    run(w, 30);
    expect(of(w.drainEvents(), 'shot').filter((e) => e.weapon === 0)).toHaveLength(3);
    // Sustained: about burst / (burst / rate + pause) rounds per second.
    run(w, 60, { 1: { fireL: true } });
    run(w, 30);
    const shots = of(w.drainEvents(), 'shot').filter((e) => e.weapon === 0).length;
    const b = getBarrel('stitch');
    const expected = b.burst! / (b.burst! / b.rate + b.burstPause!);
    expect(shots % 3).toBe(0);
    expect(Math.abs(shots - expected)).toBeLessThanOrEqual(3);
  });
});

describe('spin-up (Churn)', () => {
  it('fire rate climbs while held and spin falls after release', async () => {
    const w = await makeArena([spec('A', 'red', H([wm('yoke', 'churn'), wm('yoke', 'churn')])), spec('B', 'blue')]);
    place(w, 1, [-29, 0, -6], 0);
    const a = w.getRobot(1)!;
    run(w, 30, { 1: { fireL: true } });
    const early = of(w.drainEvents(), 'shot').length;
    run(w, 90, { 1: { fireL: true } });
    expect(a.weapons[0]!.spin).toBe(1);
    w.drainEvents();
    run(w, 30, { 1: { fireL: true } });
    const late = of(w.drainEvents(), 'shot').length;
    expect(late).toBeGreaterThan(early * 2);
    expect(late).toBeCloseTo(getBarrel('churn').rate / 2, -1);
    run(w, 30);
    expect(a.weapons[0]!.spin).toBeLessThan(0.6);
    expect(spinRate(10, 0, 0.25)).toBe(2.5);
  });
});

describe('beam (Sunbeam)', () => {
  it('starts, deals damage in ticks, drains energy per tick and stops on release or empty battery', async () => {
    const w = await makeArena([spec('A', 'red', H([wm('yoke', 'sunbeam'), wm('yoke', 'churn')])), spec('B', 'blue')]);
    place(w, 1, [-30 - 1.15, 0, -6], 0);
    place(w, 2, [-30, 0, 4], 180);
    const a = w.getRobot(1)!;
    const e0 = a.energy;
    run(w, 60, { 1: { fireL: true } });
    let ev = w.drainEvents();
    expect(of(ev, 'beamStart')).toHaveLength(1);
    expect(of(ev, 'shot').filter((e) => e.weapon === 0)).toHaveLength(0);
    expect(a.weapons[0]!.beamOn).toBe(true);
    expect(a.weapons[0]!.beamEnd).not.toBeNull();
    const ticks = of(ev, 'damage').filter((d) => d.targetId === 2 && d.weaponId === 'sunbeam');
    expect(ticks.length).toBeGreaterThanOrEqual(9);
    expect(ticks.length).toBeLessThanOrEqual(11);
    const b = getBarrel('sunbeam');
    expect(e0 - a.energy).toBeCloseTo(b.energyPerShot * ticks.length, 3);
    run(w, 1);
    ev = w.drainEvents();
    expect(of(ev, 'beamStop')[0]?.reason).toBe('released');
    expect(a.weapons[0]!.beamOn).toBe(false);
    a.energy = b.energyPerShot * 2.5;
    run(w, 20, { 1: { fireL: true } });
    ev = w.drainEvents();
    expect(of(ev, 'beamStart')).toHaveLength(1);
    expect(of(ev, 'beamStop')[0]?.reason).toBe('empty');
  });
});

describe('chain (Arc)', () => {
  it('jumps to one more enemy within range at reduced damage', async () => {
    const w = await makeArena([spec('A', 'red', M([wm('clamp', 'arc'), wm('clamp', 'hammer')])), spec('B', 'blue'), spec('C', 'blue'), spec('D', 'blue')]);
    place(w, 1, [-30 - 1.15, 0, -6], 0);
    place(w, 2, [-30, 0, 6], 180);
    place(w, 3, [-26, 0, 7], 180); // ~4 m from B
    place(w, 4, [-10, 0, 20], 180); // far away
    run(w, 1, { 1: { fireL: true } });
    const ev = w.drainEvents();
    const jumps = of(ev, 'chainJump');
    expect(jumps).toHaveLength(1);
    expect(jumps[0]!.targetId).toBe(3);
    const b = getBarrel('arc');
    expect(jumps[0]!.amount).toBeCloseTo(b.damage * b.chainFalloff!, 3);
    expect(of(ev, 'damage').some((d) => d.targetId === 3 && d.slot === 'body')).toBe(true);
    expect(of(ev, 'damage').some((d) => d.targetId === 4)).toBe(false);
  });

  it('does not jump when no other enemy is close', async () => {
    const w = await makeArena([spec('A', 'red', M([wm('clamp', 'arc'), wm('clamp', 'hammer')])), spec('B', 'blue'), spec('C', 'blue')]);
    place(w, 1, [-30 - 1.15, 0, -6], 0);
    place(w, 2, [-30, 0, 6], 180);
    place(w, 3, [-18, 0, 7], 180);
    run(w, 1, { 1: { fireL: true } });
    expect(of(w.drainEvents(), 'chainJump')).toHaveLength(0);
  });
});

describe('ricochet (Skipper)', () => {
  it('bounces once off a wall and keeps flying, then is spent', async () => {
    const w = await makeArena([spec('A', 'red', L([wm('grip', 'skipper'), wm('grip', 'rivet')])), spec('B', 'blue')]);
    place(w, 1, [20, 0, 20], 0); // north wall at z = 35
    run(w, 1, { 1: { fireL: true } });
    const p = w.projectiles[0]!;
    expect(p.bounces).toBe(1);
    run(w, 30);
    const ev = w.drainEvents();
    const r = of(ev, 'ricochet');
    expect(r).toHaveLength(1);
    expect(r[0]!.normal[2]).toBeCloseTo(-1, 3);
    expect(r[0]!.bouncesLeft).toBe(0);
    const q = w.projectiles.find((x) => x.id === p.id);
    expect(q && q.vel[2]).toBeLessThan(0);
  });

  it('a bounce off the floor can hit a robot the shooter is not aiming at directly', async () => {
    const w = await makeArena([spec('A', 'red', L([wm('grip', 'skipper'), wm('grip', 'rivet')])), spec('B', 'blue')]);
    place(w, 1, [-30, 0, -10], 0);
    place(w, 2, [-30, 0, 6], 180);
    // Put the crosshair on the floor halfway (the side gun converges there): the slug skips
    // up into the target.
    const pv = aimOrigin(w, w.getRobot(1)!);
    run(w, 1, { 1: { fireL: true, aimPitch: Math.atan2(-pv[1], 8) } });
    run(w, 40);
    const ev = w.drainEvents();
    expect(of(ev, 'ricochet').length).toBe(1);
    expect(of(ev, 'damage').some((d) => d.targetId === 2 && d.weaponId === 'skipper')).toBe(true);
  });
});

describe('lob (Thumper)', () => {
  it('arcs high and lands at mid range when aimed level; aiming up lands farther', async () => {
    const land = async (pitch: number) => {
      const w = await makeArena([spec('A', 'red', M([wm('clamp', 'thumper'), wm('clamp', 'hammer')])), spec('B', 'blue')]);
      place(w, 1, [-40, 0, -32], 0);
      run(w, 1, { 1: { fireL: true, aimPitch: pitch } });
      let apex = 0;
      for (let i = 0; i < 300 && w.projectiles.length; i++) {
        run(w, 1);
        apex = Math.max(apex, w.projectiles[0]?.pos[1] ?? 0);
      }
      const ev = w.drainEvents();
      const l = of(ev, 'lobLaunch')[0]!;
      const x = of(ev, 'explosion')[0]!;
      expect(l.gravity).toBe(getBarrel('thumper').gravity);
      return { dist: Math.hypot(x.pos[0] - l.from[0], x.pos[2] - l.from[2]), apex };
    };
    const level = await land(0);
    const up = await land(0.2);
    expect(level.dist).toBeGreaterThan(25);
    expect(level.dist).toBeLessThan(50);
    expect(level.apex).toBeGreaterThan(7);
    expect(up.dist).toBeGreaterThan(level.dist + 3);
  });

  it('drops over cover onto a robot behind it', async () => {
    const w = await makeArena([spec('A', 'red', M([wm('clamp', 'thumper'), wm('clamp', 'hammer')])), spec('B', 'blue')]);
    // Crate box at (-20, 1, -7) 2 m tall; target hides 2 m behind it.
    place(w, 2, [-20, 0, -4], 180);
    place(w, 1, [-20 - 1.15, 0, -32], 0);
    let hit = false;
    for (let pitch = -0.4; pitch < 0.8 && !hit; pitch += 0.03) {
      run(w, 1, { 1: { fireL: true, aimPitch: pitch } });
      run(w, 200);
      hit = of(w.drainEvents(), 'damage').some((d) => d.targetId === 2);
    }
    expect(hit).toBe(true);
  });

  it('a bot lands Thumper shells on a robot in the open and on one behind cover', async () => {
    for (const behind of [false, true]) {
      const w = await makeArena([spec('A', 'red', M([wm('clamp', 'thumper'), wm('clamp', 'thumper')])), spec('B', 'blue')]);
      place(w, 2, behind ? [-20, 0, -4] : [-20, 0, -14], 180);
      place(w, 1, [-21, 0, -40], 0);
      const brain = new BotBrain(1, 'hard', 3);
      let launches = 0;
      let dmg = 0;
      for (let i = 0; i < 60 * 25; i++) {
        const inp = brain.think(w);
        inp.moveX = 0;
        inp.moveY = 0;
        w.step(new Map([[1, inp]]));
        for (const e of w.drainEvents()) {
          if (e.type === 'lobLaunch') launches++;
          if (e.type === 'damage' && e.targetId === 2 && e.weaponId === 'thumper') dmg += e.amount;
        }
        w.getRobot(2)!.vel = [0, 0, 0];
      }
      expect(launches, `behind=${behind}`).toBeGreaterThan(5);
      expect(dmg, `behind=${behind} launches=${launches}`).toBeGreaterThan(100);
    }
  });
});

describe('cluster (Scatterpack)', () => {
  it('bursts into bomblets on impact; each explodes', async () => {
    const w = await makeArena([spec('A', 'red', H([wm('yoke', 'scatterpack'), wm('yoke', 'churn')])), spec('B', 'blue')]);
    place(w, 1, [20, 0, 20], 0);
    run(w, 1, { 1: { fireL: true } });
    run(w, 150);
    const ev = w.drainEvents();
    const split = of(ev, 'clusterSplit');
    expect(split).toHaveLength(1);
    const n = getBarrel('scatterpack').bomblets!;
    expect(split[0]!.bomblets).toHaveLength(n);
    expect(of(ev, 'projectileSpawned')).toHaveLength(1 + n);
    expect(of(ev, 'explosion').filter((e) => e.weaponId === 'scatterpack')).toHaveLength(1 + n);
    expect(w.projectiles).toHaveLength(0);
  });

  it('bomblets damage a robot near the impact', async () => {
    // Bomblets scatter at random (the match RNG), so look over a few matches: in some of them
    // bomblets land on the robot after the shell's own blast (splash after the impact tick).
    let withBomblets = 0;
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const w = await makeArena([spec('A', 'red', H([wm('yoke', 'scatterpack'), wm('yoke', 'churn')])), spec('B', 'blue')], seed);
      place(w, 1, [-30 - 1.15, 0, -10], 0);
      place(w, 2, [-30, 0, 6], 180);
      // crosshair on the target's body (the aim line starts at P0, §2.4)
      const yp = dirToYawPitch(sub(w.moduleBox(w.getRobot(2)!, 'body').center, aimOrigin(w, w.getRobot(1)!)));
      run(w, 1, { 1: { fireL: true, aimYaw: yp.yaw, aimPitch: yp.pitch } });
      let impact = false;
      let bomblet = 0;
      for (let t = 0; t < 150; t++) {
        const dmg = of(w.drainEvents(), 'damage').filter((d) => d.targetId === 2);
        if (impact) bomblet += dmg.filter((d) => d.splash).length;
        if (dmg.some((d) => !d.splash)) impact = true;
        run(w, 1);
      }
      expect(impact).toBe(true);
      if (bomblet > 0) withBomblets++;
    }
    expect(withBomblets).toBeGreaterThanOrEqual(2);
  });
});

describe('energy pellets (Sparkler)', () => {
  it('fires five sparks per shot and spends energy, no ammo', async () => {
    const w = await makeArena([spec('A', 'red', L([wm('grip', 'sparkler'), wm('grip', 'rivet')])), spec('B', 'blue')]);
    place(w, 1, [-29, 0, -6], 0);
    const a = w.getRobot(1)!;
    const e0 = a.energy;
    run(w, 1, { 1: { fireL: true } });
    expect(of(w.drainEvents(), 'shot')).toHaveLength(5);
    expect(e0 - a.energy).toBeCloseTo(getBarrel('sparkler').energyPerShot);
    expect(a.weaponStats(0)!.maxAmmo).toBe(0);
  });
});

describe('new weapon state survives snapshots', () => {
  it('spin, burst progress, beam and projectile extras round-trip', async () => {
    const mk = () => makeArena([spec('A', 'red', H([wm('yoke', 'churn'), wm('yoke', 'sunbeam')])), spec('B', 'red', L([wm('grip', 'stitch'), wm('grip', 'skipper')])), spec('C', 'blue')]);
    const w = await mk();
    place(w, 1, [-29, 0, -6], 0);
    place(w, 2, [20, 0, 20], 0);
    run(w, 40, { 1: { fireL: true, fireR: true } });
    run(w, 2, { 1: { fireL: true, fireR: true }, 2: { fireL: true, fireR: true } });
    const snap = w.snapshot();
    const w2 = await mk();
    w2.applySnapshot(snap);
    const a1 = w.getRobot(1)!;
    const a2 = w2.getRobot(1)!;
    expect(a2.weapons[0]!.spin).toBeCloseTo(a1.weapons[0]!.spin);
    expect(a1.weapons[0]!.spin).toBeGreaterThan(0.3);
    expect(a2.weapons[1]!.beamOn).toBe(true);
    expect(w2.getRobot(2)!.weapons[0]!.burstLeft).toBe(w.getRobot(2)!.weapons[0]!.burstLeft);
    const sk = w2.projectiles.find((p) => p.weaponId === 'skipper');
    expect(sk?.bounces).toBe(1);
    // Both worlds continue identically.
    run(w, 30, { 1: { fireL: true } });
    run(w2, 30, { 1: { fireL: true } });
    expect(w2.getRobot(3)!.durabilityFraction()).toBeCloseTo(w.getRobot(3)!.durabilityFraction(), 6);
    expect(w2.projectiles.length).toBe(w.projectiles.length);
  });

  it('new state survives the online delta encoding (quantize + diff + applyPatch, JSON)', async () => {
    const mk = () => makeArena([spec('A', 'red', H([wm('yoke', 'churn'), wm('yoke', 'sunbeam')])), spec('B', 'red', L([wm('grip', 'stitch'), wm('grip', 'skipper')])), spec('C', 'blue', H([wm('yoke', 'scatterpack'), wm('yoke', 'churn')]))]);
    const w = await mk();
    place(w, 1, [-29, 0, -6], 0);
    place(w, 2, [20, 0, 20], 0);
    place(w, 3, [10, 0, -20], 0);
    const base = quantize(w.snapshot());
    run(w, 40, { 1: { fireL: true, fireR: true } });
    run(w, 2, { 1: { fireL: true, fireR: true }, 2: { fireL: true, fireR: true }, 3: { fireL: true } });
    const next = quantize(w.snapshot());
    const wire = JSON.parse(JSON.stringify(diff(base, next))) as Patch;
    const decoded = applyPatch(JSON.parse(JSON.stringify(base)), wire) as ReturnType<World['snapshot']>;
    const w2 = await mk();
    w2.applySnapshot(decoded);
    const a1 = w.getRobot(1)!.weapons;
    const a2 = w2.getRobot(1)!.weapons;
    expect(a2[0]!.spin).toBeGreaterThan(0.3);
    expect(Math.abs(a2[0]!.spin - a1[0]!.spin)).toBeLessThanOrEqual(0.006); // KEY_SCALE spin: 1/100
    expect(a2[1]!.beamOn).toBe(true);
    expect(w2.getRobot(2)!.weapons[0]!.burstLeft).toBe(w.getRobot(2)!.weapons[0]!.burstLeft);
    expect(w2.projectiles.find((p) => p.weaponId === 'skipper')?.bounces).toBe(1);
    const c1 = w.projectiles.find((p) => p.weaponId === 'scatterpack');
    const c2 = w2.projectiles.find((p) => p.weaponId === 'scatterpack');
    expect(c1?.cluster).toBeDefined();
    expect(c2?.cluster).toEqual(c1?.cluster);
  });
});
