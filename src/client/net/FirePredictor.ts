// Online: the local robot's weapon fire shown at once (muzzle flash, sound, tracer,
// projectile, beam, spin-up), without waiting for the server. Visual only — damage, hits,
// chain jumps, cluster bomblets, ammo and energy are decided by the server; its own fire
// events for the local robot are dropped (NetDriver.isPredictedFire) so nothing shows twice.
//
// The trigger logic is the sim's weapon loop (weapons/index.ts tickRobotWeapons) run on a
// private copy of each weapon's state, with the barrel families' own `tick` / `interval` /
// `continues` hooks — so burst sequencing (Stitch), the spin-up rate (Churn), beam on/off
// (Sunbeam) and Twin's two rounds per cycle follow exactly the server's rules for the same
// inputs. Only `fire` is replaced by a visual version per family (hitscan tracer, cone,
// projectile with the server's flight rules incl. gravity and ricochet bounces, lob launch).
//
// Ammo and energy are spent locally per predicted round and remembered with the input seq;
// once the server has applied that input its counts take over (a round the server did not
// fire — out of ammo or energy, weapon lost — simply disappears from the counters, and the
// predicted state stops as soon as the snapshot says the weapon cannot fire).
//
// Spread comes from each round's shared seed (sim/weapons/common.ts roundSpread, issue #138):
// the round is numbered as the server numbers it (the snapshot's shotsFired + our
// unacknowledged rounds), so a predicted tracer or projectile leaves along the server shot's
// line. Limits: a round the server refused shifts the numbering until the next snapshot; a
// predicted projectile is hidden where it would hit, and the server's explosion (or cluster
// split, chain jump) arrives one round trip later.

import { isPart } from '../../shared/catalog';
import { DT } from '../../shared/constants';
import type { WeaponStats } from '../../shared/loadout';
import type { InputFrame, Vec3 } from '../../shared/types';
import { weaponSide } from '../../shared/types';
import type { SimEvent } from '../../sim/events';
import { shotMask } from '../../sim/physics';
import { RICOCHET_SPEED_KEEP, type Projectile } from '../../sim/projectiles';
import type { Robot, WeaponState } from '../../sim/Robot';
import { addBloom, ignoreRobot, isObstacle, muzzlePos, roundSpread, shotDir, tickBloom, type RoundRef } from '../../sim/weapons/common';
import { coneEnd } from '../../sim/weapons/cone';
import { lobAim } from '../../sim/weapons/pack1';
import { getBarrelFamily, type WeaponTickContext } from '../../sim/weapons/registry';
import type { World } from '../../sim/World';

interface PredictedProjectile {
  p: Projectile;
  /** Server projectile id this one stands in for, once matched. */
  serverId: number | null;
  /** Hit something locally: hidden, kept until the server's copy is gone. */
  dead: boolean;
  bornAt: number;
}

/** Projectiles live at most this long (s), as on the server. */
const MAX_AGE = 8;

export function isBarrelId(id: string): boolean {
  return isPart(id, 'barrel');
}

/** Stage 7 follow-up: every barrel family and Twin is predicted. Kept for callers. */
export function predictsLocally(_s: { family: string; twin?: boolean }): boolean {
  return true;
}

function freshState(from: WeaponState | undefined): WeaponState {
  return {
    mounted: from?.mounted ?? false,
    enabled: from?.enabled ?? true,
    ammo: from?.ammo ?? 0,
    cooldown: from?.cooldown ?? 0,
    firing: false,
    beamEnd: from?.beamEnd ? ([...from.beamEnd] as Vec3) : null,
    shotsFired: 0,
    spin: from?.spin ?? 0,
    burstLeft: from?.burstLeft ?? 0,
    beamOn: from?.beamOn ?? false,
    muzzle: 0,
    bloom: from?.bloom ?? 0,
    bloomRest: from?.bloomRest ?? 99,
  };
}

export class FirePredictor {
  private projectiles: PredictedProjectile[] = [];
  private nextId = -1;
  /** Shots fired locally that the server has not acknowledged yet: [input seq, weapon, energy]. */
  private pending: [number, number, number][] = [];
  /** Predicted per-weapon state (cooldown, spin, burstLeft, beamOn/beamEnd, firing). */
  private st: (WeaponState | null)[] = [null, null, null, null];
  private clock = 0;
  /** Rounds shown locally per weapon slot since the start (for checks; never reset). */
  readonly rounds = [0, 0, 0, 0];

  /** The predicted state of weapon i (null until the first predicted tick). */
  state(i: number): WeaponState | null {
    return this.st[i] ?? null;
  }

  /** One local tick of the weapon loop. Returns the visual events to show now. */
  tick(world: World, r: Robot, input: InputFrame, canAct: boolean): SimEvent[] {
    this.clock += DT;
    const out: SimEvent[] = [];
    world.drainEvents(); // nothing of the mirror World's own is pending here; keep it clean
    for (let i = 0; i < 4; i++) {
      const w = r.weapons[i];
      const s = r.weaponStats(i);
      const st = (this.st[i] ??= freshState(w));
      st.firing = false;
      if (!w || !s || !w.mounted || !r.alive) {
        if (st.beamOn) out.push({ type: 'beamStop', robotId: r.id, weapon: i, weaponId: s?.barrel.id ?? '', reason: 'lost' });
        Object.assign(st, { beamOn: false, beamEnd: null, cooldown: 0, burstLeft: 0, spin: 0 });
        continue;
      }
      const held = weaponSide(i) === 'L' ? input.fireL : input.fireR;
      const trigger = held && w.enabled && canAct;
      const handler = getBarrelFamily(s.family);
      const ctx: WeaponTickContext = { world, robot: r, index: i, stats: s, state: st, trigger, zoom: input.zoom, dt: DT, round: 0 };
      st.cooldown -= DT;
      tickBloom(s, st, DT);
      handler.tick?.(ctx); // spin-up, beam on/off (+ beamStart / beamStop), cone end point
      const active = trigger || (canAct && w.enabled && !!handler.continues?.(ctx));
      if (!active) {
        if (st.cooldown < 0) st.cooldown = 0;
        continue;
      }
      let guard = 0;
      while (st.cooldown <= 0 && guard++ < 4) {
        let fired = 0;
        for (let k = 0; k < (s.twin ? 2 : 1); k++) {
          if (!this.pay(r, i, s, input.seq)) break;
          w.muzzle = k; // muzzlePos reads the robot's weapon state
          // The round's number as the server counts it: the snapshot's shotsFired for this weapon
          // plus our unacknowledged rounds (this one included), so its spread seed is the server's.
          this.fire({ world, robot: r, index: i, stats: s, state: st, round: w.shotsFired + this.unacked(i) - 1 }, out);
          addBloom(s, st);
          fired++;
          this.rounds[i]!++;
        }
        w.muzzle = 0;
        if (fired === 0) break;
        st.firing = true;
        st.cooldown += handler.interval ? handler.interval(ctx) : 1 / s.rate;
      }
      if (st.cooldown < 0) st.cooldown = 0;
    }
    // Beam start / stop events the family hooks emitted on the mirror World.
    for (const e of world.drainEvents()) if (e.type === 'beamStart' || e.type === 'beamStop') out.push(e);
    this.stepProjectiles(world, r, out);
    return out;
  }

  /** As the sim's payShot: spend locally (the HUD and the next round see it). */
  private pay(r: Robot, i: number, s: WeaponStats, seq: number): boolean {
    const w = r.weapons[i]!;
    if (s.maxAmmo > 0 && w.ammo < 1) return false;
    if (s.energyPerShot > 0 && r.energy + 1e-9 < s.energyPerShot) return false;
    if (s.maxAmmo > 0) w.ammo -= 1;
    r.energy = Math.max(0, r.energy - Math.max(0, s.energyPerShot));
    this.pending.push([seq, i, Math.max(0, s.energyPerShot)]);
    return true;
  }

  private fire(ref: RoundRef & { stats: WeaponStats }, out: SimEvent[]): void {
    const { world, robot: r, index: i, stats: s } = ref;
    const from = muzzlePos(r, i);
    const weaponId = s.barrel.id;
    const b = s.barrel;
    switch (s.family) {
      case 'beam':
        return; // a damage tick: the beam itself is drawn from beamOn / beamEnd
      case 'cone': {
        out.push({ type: 'coneShot', robotId: r.id, weapon: i, weaponId, from, to: coneEnd(world, r.team, from, shotDir(world, r, i), s.range), targets: 0 });
        return;
      }
      case 'projectile':
      case 'aoe': {
        const base = shotDir(world, r, i);
        for (let k = 0; k < Math.max(1, s.rockets); k++) this.launch(r, s, from, roundSpread(ref, base, k), s.projectileSpeed || 50, 0, undefined, out);
        return;
      }
      case 'ricochet':
        this.launch(r, s, from, roundSpread(ref, shotDir(world, r, i)), s.projectileSpeed || 45, 0, b.bounces ?? 1, out);
        return;
      case 'cluster':
        this.launch(r, s, from, roundSpread(ref, shotDir(world, r, i)), s.projectileSpeed || 28, 0, undefined, out);
        return;
      case 'lob': {
        const p = this.launch(r, s, from, roundSpread(ref, lobAim(r, i, s)), s.projectileSpeed || 30, b.gravity ?? 20, undefined, out);
        out.push({ type: 'lobLaunch', projectileId: p.id, robotId: r.id, weapon: i, weaponId, from: [...from] as Vec3, vel: [...p.vel] as Vec3, gravity: p.gravity });
        return;
      }
      default: {
        // Hitscan families: rapid, precision, pellets, penetrating, burst, spin-up, chain
        // (the chain's jumps come from the server).
        const base = shotDir(world, r, i);
        const pen = s.family === 'penetrating';
        const own = ignoreRobot(world, r.id);
        const ignore = pen ? (t: Parameters<typeof own>[0]) => own(t) || isObstacle(t) : own;
        for (let k = 0; k < Math.max(1, s.pellets); k++) {
          const d = roundSpread(ref, base, k);
          const hit = world.physics.raycast(from, d, s.range, shotMask(r.team), ignore);
          const to: Vec3 = hit ? hit.point : [from[0] + d[0] * s.range, from[1] + d[1] * s.range, from[2] + d[2] * s.range];
          const onTarget = !!hit && (hit.tag.kind === 'part' || hit.tag.kind === 'device');
          out.push({ type: 'shot', robotId: r.id, weapon: i, weaponId, from, to, hit: onTarget });
        }
      }
    }
  }

  private launch(r: Robot, s: WeaponStats, from: Vec3, d: Vec3, speed: number, gravity: number, bounces: number | undefined, out: SimEvent[]): Projectile {
    const p: Projectile = {
      id: this.nextId--,
      ownerId: r.id,
      team: r.team,
      weaponId: s.barrel.id,
      pos: [...from] as Vec3,
      vel: [d[0] * speed, d[1] * speed, d[2] * speed],
      gravity,
      damage: 0,
      splashDamage: 0,
      splashRadius: s.splashRadius,
      maxRange: s.range,
      traveled: 0,
      age: 0,
    };
    if (bounces !== undefined) p.bounces = bounces;
    this.projectiles.push({ p, serverId: null, dead: false, bornAt: this.clock });
    out.push({ type: 'projectileSpawned', projectileId: p.id, robotId: r.id, weaponId: p.weaponId, pos: [...from] as Vec3 });
    return p;
  }

  /** Flight as projectiles.ts stepProjectiles (gravity, ricochet bounces); no damage. */
  private stepProjectiles(world: World, r: Robot, out: SimEvent[]): void {
    const own = ignoreRobot(world, r.id);
    for (const q of this.projectiles) {
      if (q.dead) continue;
      const p = q.p;
      p.age += DT;
      p.vel[1] -= p.gravity * DT;
      const speed = Math.max(1e-6, Math.hypot(p.vel[0], p.vel[1], p.vel[2]));
      const step = speed * DT;
      const dir: Vec3 = [p.vel[0] / speed, p.vel[1] / speed, p.vel[2] / speed];
      const hit = world.physics.raycast(p.pos, dir, step, shotMask(p.team), own);
      if (hit) {
        const n = hit.normal;
        if ((p.bounces ?? 0) > 0 && isObstacle(hit.tag) && Math.hypot(n[0], n[1], n[2]) > 0.5) {
          const vn = p.vel[0] * n[0] + p.vel[1] * n[1] + p.vel[2] * n[2];
          p.vel = [(p.vel[0] - 2 * vn * n[0]) * RICOCHET_SPEED_KEEP, (p.vel[1] - 2 * vn * n[1]) * RICOCHET_SPEED_KEEP, (p.vel[2] - 2 * vn * n[2]) * RICOCHET_SPEED_KEEP];
          p.pos = [hit.point[0] + n[0] * 0.05, hit.point[1] + n[1] * 0.05, hit.point[2] + n[2] * 0.05];
          p.bounces = (p.bounces ?? 0) - 1;
          p.traveled += hit.distance;
          out.push({ type: 'ricochet', projectileId: p.id, weaponId: p.weaponId, pos: [...p.pos] as Vec3, normal: [n[0], n[1], n[2]], bouncesLeft: p.bounces });
          continue;
        }
        q.dead = true;
        continue;
      }
      p.pos = [p.pos[0] + dir[0] * step, p.pos[1] + dir[1] * step, p.pos[2] + dir[2] * step];
      p.traveled += step;
      if (p.traveled > p.maxRange || p.age > MAX_AGE || p.pos[1] < -10) q.dead = true;
    }
  }

  /**
   * After a snapshot: match the server's projectiles from the local robot to predicted ones
   * (oldest first, same weapon; cluster bomblets are the server's own), drop predictions whose
   * server copy is gone, and forget shots the server has acknowledged. Returns the ids of
   * server projectiles to hide (shown as their predictions instead).
   */
  reconcile(serverProjectiles: Projectile[], localId: number, ackSeq: number): Set<number> {
    this.pending = this.pending.filter(([seq]) => seq > ackSeq);
    const own = serverProjectiles.filter((p) => p.ownerId === localId && p.fuse === undefined && isBarrelId(p.weaponId));
    const ids = new Set(own.map((p) => p.id));
    const matched = new Set(this.projectiles.map((q) => q.serverId).filter((x): x is number => x !== null));
    for (const sp of own) {
      if (matched.has(sp.id)) continue;
      const q = this.projectiles.find((x) => x.serverId === null && x.p.weaponId === sp.weaponId);
      if (q) {
        q.serverId = sp.id;
        matched.add(sp.id);
      }
    }
    this.projectiles = this.projectiles.filter((q) => (q.serverId !== null ? ids.has(q.serverId) : this.clock - q.bornAt < 1.0));
    return new Set(this.projectiles.map((q) => q.serverId).filter((x): x is number => x !== null));
  }

  /**
   * After a snapshot (issue #143): restart each weapon's predicted bloom from the server's, then
   * run it forward through the inputs the server has not applied yet (`unackedSeqs`, oldest
   * first): one tick of recovery per input, one round's growth per round we showed for it. A
   * round the server refused therefore stops widening the predicted cone at the next snapshot.
   * Call after reconcile() and before the predicted state is copied over the robot's.
   */
  resyncBloom(r: Robot, unackedSeqs: readonly number[]): void {
    for (let i = 0; i < 4; i++) {
      const st = this.st[i];
      const w = r.weapons[i];
      const s = r.weaponStats(i);
      if (!st || !w || !s?.barrel.bloom) continue;
      st.bloom = w.bloom;
      st.bloomRest = w.bloomRest;
      for (const seq of unackedSeqs) {
        tickBloom(s, st, DT);
        for (const [ps, pi] of this.pending) if (ps === seq && pi === i) addBloom(s, st);
      }
    }
  }

  /** Shots of weapon i still unacknowledged (subtract from the server's ammo count). */
  unacked(i: number): number {
    let n = 0;
    for (const [, w] of this.pending) if (w === i) n++;
    return n;
  }

  /** Energy spent on unacknowledged shots. */
  unackedEnergy(): number {
    let e = 0;
    for (const [, , x] of this.pending) e += x;
    return e;
  }

  /** Predicted projectiles to draw (not yet hit anything). */
  visibleProjectiles(): Projectile[] {
    return this.projectiles.filter((q) => !q.dead).map((q) => q.p);
  }

  /** Forget everything predicted (death, leaving); the next tick starts from the server's state. */
  reset(): void {
    this.st = [null, null, null, null];
    this.pending = [];
    this.projectiles = [];
  }
}
