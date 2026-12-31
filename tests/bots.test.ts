// Bots: presets, rank-matched builds, roster API, difficulty profiles, and brain behaviour
// (InputFrame only, per-side fire, ammo discipline, pick-ups, broken chassis, reversed
// controls, objective play in full headless matches).

import { describe, expect, it } from 'vitest';
import { getFrame } from '../src/shared/catalog';
import { computeStats, robotRank, validateLoadout } from '../src/shared/loadout';
import { dist2D } from '../src/shared/math';
import { getMap } from '../src/shared/maps';
import { Rng } from '../src/shared/rng';
import type { InputFrame, Loadout, PlayerSpec, Vec3 } from '../src/shared/types';
import { emptyInput } from '../src/shared/types';
import { BotBrain, BotController } from '../src/sim/ai/BotBrain';
import { DIFFICULTY_PROFILES, personalProfile } from '../src/sim/ai/difficulty';
import { BOT_STYLES, STYLE_PROFILES, stylesFor } from '../src/sim/ai/styles';
import { buildRange } from '../src/sim/ai/tactics';
import type { BotStyle, Difficulty } from '../src/shared/types';
import { listBotPresets } from '../src/sim/ai/presets';
import { rankedBuilds } from '../src/sim/ai/ranked';
import { buildBotTeam, buildRoster, mixedSkills } from '../src/sim/ai/roster';
import type { SimEvent } from '../src/sim/events';
import { World } from '../src/sim/World';
import { FIXTURE_SMALL } from './fixtures/smallMap';
import { useDevice } from '../src/sim/devices';
import { fourArm, loadout, makeArena, place, spec, wm } from './helpers';

function stepBots(w: World, bots: BotController, n: number, extra?: (i: number) => Map<number, InputFrame>): SimEvent[] {
  const ev: SimEvent[] = [];
  for (let i = 0; i < n; i++) {
    const m = extra ? extra(i) : new Map<number, InputFrame>();
    bots.computeInputs(w, m);
    w.step(m);
    ev.push(...w.drainEvents());
  }
  return ev;
}

async function duel(red: PlayerSpec, blue: PlayerSpec): Promise<World> {
  const w = await World.create({ map: FIXTURE_SMALL, mode: 'tdm', players: [red, blue], seed: 9 });
  w.mode.state.phase = 'active';
  w.mode.state.timer = 300;
  w.pickups.forEach((p) => {
    p.kind = null;
    p.respawn = 1e9;
  });
  w.drainEvents();
  return w;
}

describe('bot presets and rank-matched builds', () => {
  it('has ~12 legal, original presets spanning light/medium/heavy and 2/4 weapons', () => {
    const ps = listBotPresets();
    expect(ps.length).toBeGreaterThanOrEqual(12);
    const classes = new Set(ps.map((p) => getFrame(p.loadout.chassis.frame).cls));
    expect(classes).toEqual(new Set(['L', 'M', 'H']));
    const arms = new Set(ps.map((p) => p.loadout.weapons.filter((x) => x).length));
    expect(arms.has(2) && arms.has(4)).toBe(true);
    for (const p of ps) {
      expect(validateLoadout(p.loadout).ok, p.id).toBe(true);
      const s = computeStats(p.loadout);
      expect(s.weight, `${p.id} weight`).toBeLessThanOrEqual(s.weightLimit * 1.05);
    }
    expect(new Set(ps.map((p) => p.name)).size).toBe(ps.length);
  });

  it('builds varied bots at exactly each robot rank 1..7', () => {
    for (let rank = 1; rank <= 7; rank++) {
      const builds = rankedBuilds(rank, 5, new Rng(rank * 31));
      expect(builds).toHaveLength(5);
      for (const b of builds) {
        expect(validateLoadout(b.loadout).ok).toBe(true);
        expect(robotRank(b.loadout), `rank ${rank} ${b.preset.id}`).toBe(rank);
      }
      expect(new Set(builds.map((b) => b.preset.id)).size, `variety at rank ${rank}`).toBeGreaterThanOrEqual(rank === 1 ? 3 : 4);
      if (rank >= 5) expect(builds.every((b) => Object.values(b.loadout.upgrades ?? {}).some((v) => v > 0))).toBe(true);
    }
    // Rank 1 never fields 4-weapon builds; high ranks can.
    expect(rankedBuilds(1, 10, new Rng(1)).every((b) => b.loadout.weapons.filter((x) => x).length === 2)).toBe(true);
  });

  it('roster: bots match the human rank by default, or an explicit rank', () => {
    const human = { name: 'Me', team: 'blue' as const, loadout: loadout() };
    const r = buildRoster({ teamSize: 5, difficulty: 'easy', seed: 4, human });
    expect(r).toHaveLength(10);
    expect(r[0]!.isBot).toBe(false);
    expect(r.filter((p) => p.team === 'blue')).toHaveLength(5);
    for (const p of r.slice(1)) expect(robotRank(p.loadout)).toBe(robotRank(human.loadout));
    const r5 = buildRoster({ teamSize: 3, difficulty: 'hard', seed: 4, human, rank: 5 });
    for (const p of r5.slice(1)) {
      expect(robotRank(p.loadout)).toBe(5);
      // The match difficulty is the enemy's; the human's teammates are always Normal
      // (Stage 5 QA round 2: Hard allies made Normal and Hard play almost the same).
      expect(p.difficulty).toBe(p.team === human.team ? 'normal' : 'hard');
    }
    const team = buildBotTeam({ team: 'red', count: 4, rank: 3, difficulty: 'normal', seed: 1 });
    expect(team.map((p) => p.name)).toEqual(team.map((p, i) => `${p.name.split('-')[0]}-R${i + 1}`));
    // Deterministic for a seed
    expect(buildBotTeam({ team: 'red', count: 4, rank: 3, difficulty: 'normal', seed: 1 })).toEqual(team);
  });

  it('difficulty levels differ in aim, reaction and decision quality', () => {
    const { easy, normal, hard } = DIFFICULTY_PROFILES;
    expect(easy.errorDeg).toBeGreaterThan(normal.errorDeg);
    expect(normal.errorDeg).toBeGreaterThan(hard.errorDeg);
    expect(easy.reaction).toBeGreaterThan(normal.reaction);
    expect(normal.reaction).toBeGreaterThan(hard.reaction);
    expect(easy.decisionInterval).toBeGreaterThan(hard.decisionInterval);
    expect(easy.focusFire).toBe(false);
    expect(hard.useCover).toBeGreaterThan(easy.useCover);
  });
});

describe('bot skills and styles', () => {
  const sorted = (a: (string | undefined)[]): string[] => a.map(String).sort();

  it('mixed: both teams get the same spread of rookies, regulars and an ace; a human takes a regular', () => {
    expect(sorted(mixedSkills(5, 5, new Rng(1)))).toEqual(['easy', 'easy', 'hard', 'normal', 'normal']);
    expect(sorted(mixedSkills(5, 4, new Rng(1)))).toEqual(['easy', 'easy', 'hard', 'normal']);
    expect(sorted(mixedSkills(5, 2, new Rng(1)))).toEqual(['easy', 'hard']);
    const all = buildRoster({ teamSize: 5, difficulty: 'mixed', seed: 3, rank: 3 });
    expect(sorted(all.filter((p) => p.team === 'red').map((p) => p.difficulty))).toEqual(sorted(all.filter((p) => p.team === 'blue').map((p) => p.difficulty)));
    const human = { name: 'Me', team: 'red' as const, loadout: loadout() };
    const withMe = buildRoster({ teamSize: 5, difficulty: 'mixed', seed: 3, human });
    expect(sorted(withMe.filter((p) => p.isBot && p.team === 'red').map((p) => p.difficulty))).toEqual(['easy', 'easy', 'hard', 'normal']);
    expect(sorted(withMe.filter((p) => p.team === 'blue').map((p) => p.difficulty))).toEqual(['easy', 'easy', 'hard', 'normal', 'normal']);
    // A fixed setting still gives every bot that skill.
    expect(buildBotTeam({ team: 'red', count: 5, rank: 3, difficulty: 'hard', seed: 2 }).every((p) => p.difficulty === 'hard')).toBe(true);
  });

  it('every bot gets a style that suits its build, and a team rarely repeats one', () => {
    for (let seed = 1; seed <= 12; seed++) {
      const team = buildBotTeam({ team: seed % 2 ? 'red' : 'blue', count: 5, rank: 1 + (seed % 7), difficulty: 'mixed', seed });
      expect(team.every((p) => p.botStyle && BOT_STYLES.includes(p.botStyle))).toBe(true);
      expect(new Set(team.map((p) => p.botStyle)).size, `seed ${seed}`).toBeGreaterThanOrEqual(4);
      for (const p of team) {
        const ws = computeStats(p.loadout).weapons.filter((w) => w !== null);
        expect(stylesFor(ws.length ? buildRange(ws) : 20), `${p.name} ${p.botStyle}`).toContain(p.botStyle);
      }
    }
  });

  it('bots of one skill are not clones: aim and reaction vary a little per bot', () => {
    const base = DIFFICULTY_PROFILES.normal;
    const errs = new Set<number>();
    for (let i = 0; i < 20; i++) {
      const p = personalProfile(base, new Rng(i + 1));
      expect(p.errorDeg).toBeGreaterThanOrEqual(base.errorDeg * 0.85);
      expect(p.errorDeg).toBeLessThanOrEqual(base.errorDeg * 1.15);
      expect(p.reaction).toBeGreaterThanOrEqual(base.reaction * 0.85);
      expect(p.reaction).toBeLessThanOrEqual(base.reaction * 1.15);
      errs.add(Math.round(p.errorDeg * 100));
    }
    expect(errs.size).toBeGreaterThan(10);
    // Deterministic per robot and seed.
    expect(new BotBrain(3, 'hard', 5).profile).toEqual(new BotBrain(3, 'hard', 5).profile);
  });

  // Before styles every Normal / Hard bot aimed for the chassis of fast enemies: a light
  // starter robot lost its chassis in 94% of matches (scripts/bot-eval.ts --proxy=normal).
  it('only hunters aim for the legs of a fast enemy, only scrappers for its guns, and only with skill', async () => {
    const fast = loadout({ chassis: { frame: 'scoot', engine: 'stocker' } });
    expect(computeStats(fast).topSpeed).toBeGreaterThanOrEqual(9.4);
    const aim = async (style: BotStyle, difficulty: Difficulty): Promise<string> => {
      const w = await duel(spec('A', 'red', loadout(), { difficulty, botStyle: style }), spec('B', 'blue', fast));
      place(w, 1, [-6, 0, -25], 90);
      place(w, 2, [6, 0, -25], -90);
      const bots = BotController.forWorld(w);
      bots.remove(2);
      stepBots(w, bots, 30);
      const slot = bots.get(1)!.aimingAt;
      w.dispose();
      return slot;
    };
    expect(await aim('hunter', 'normal')).toBe('chassis');
    expect(await aim('hunter', 'hard')).toBe('chassis');
    expect(await aim('hunter', 'easy')).toBe('body');
    expect(await aim('scrapper', 'normal')).toMatch(/^weapon[0-3]$/);
    for (const s of ['brawler', 'marksman', 'wingman', 'flanker'] as BotStyle[]) expect(await aim(s, 'hard'), s).toBe('body');
  });

  it('styles are data: each one changes something the others do not', () => {
    const keys = BOT_STYLES.map((s) => JSON.stringify({ ...STYLE_PROFILES[s], label: '' }));
    expect(new Set(keys).size).toBe(BOT_STYLES.length);
    expect(BOT_STYLES.filter((s) => STYLE_PROFILES[s].aim === 'chassis')).toEqual(['hunter']);
  });
});

describe('bot brain', () => {
  it('acts only through InputFrame: think() never changes the world', async () => {
    const w = await duel(spec('A', 'red'), spec('B', 'blue'));
    const brain = new BotBrain(1, 'normal', 1);
    const before = JSON.stringify(w.snapshot());
    const out = brain.think(w);
    expect(JSON.stringify(w.snapshot())).toBe(before);
    expect(Object.keys(out).sort()).toEqual(Object.keys(emptyInput()).sort());
  });

  it('fires only once its lines of fire (converged on the crosshair) pass the target', async () => {
    const w = await duel(spec('A', 'red', loadout(), { difficulty: 'hard' }), spec('B', 'blue'));
    place(w, 1, [-8, 0, -25], -90); // facing away from the target
    place(w, 2, [8, 0, -25], -90);
    const bots = new BotController(3);
    bots.add(1, 'hard', 'red');
    let firstFire = -1;
    let firedFacingAway = false;
    for (let i = 0; i < 240; i++) {
      const m = bots.computeInputs(w);
      const f = m.get(1)!;
      const r = w.getRobot(1)!;
      const facing = Math.cos(r.upperYaw - Math.PI / 2);
      if ((f.fireL || f.fireR) && facing < 0.5) firedFacingAway = true;
      if ((f.fireL || f.fireR) && firstFire < 0) firstFire = i;
      w.step(m);
    }
    expect(firedFacingAway).toBe(false);
    expect(firstFire).toBeGreaterThan(10);
    expect(w.getRobot(1)!.shotsHit).toBeGreaterThan(0);
  });

  it('switches off a gun that is out of range while its side partner can reach (ammo discipline)', async () => {
    // Left side: hammer (60 m) + furnace (13 m). Target at ~35 m.
    const l = fourArm([wm('clamp', 'hammer'), wm('clamp', 'hammer'), wm('clamp', 'furnace'), wm('clamp', 'lancet')]);
    const w = await duel(spec('A', 'red', l), spec('B', 'blue'));
    place(w, 1, [-22, 0, -24], 90);
    place(w, 2, [13, 0, -24], -90);
    const bots = new BotController(5);
    bots.add(1, 'normal', 'red');
    const ev = stepBots(w, bots, 60 * 4);
    const r = w.getRobot(1)!;
    expect(r.weapons[2]!.enabled).toBe(false); // furnace off
    expect(r.weapons[0]!.enabled).toBe(true);
    expect(ev.some((e) => e.type === 'weaponToggled' && e.robotId === 1 && e.weapon === 2)).toBe(true);
  });

  it('goes for a repair pick-up when hurt', async () => {
    const w = await duel(spec('A', 'red'), spec('B', 'blue'));
    place(w, 1, [-28, 0, -20], 90);
    place(w, 2, [36, 0, 26], -90);
    const r = w.getRobot(1)!;
    r.modules.body.hp = r.modules.body.max * 0.3;
    const spot = w.pickups.find((p) => Math.hypot(p.pos[0] + 20, p.pos[2] + 25) < 1)!;
    spot.kind = 'repair';
    const bots = new BotController(5);
    bots.add(1, 'normal', 'red');
    const ev = stepBots(w, bots, 60 * 6);
    expect(ev.some((e) => e.type === 'pickupTaken' && e.robotId === 1 && e.kind === 'repair')).toBe(true);
  });

  it('keeps shooting with a broken chassis', async () => {
    const w = await duel(spec('A', 'red'), spec('B', 'blue'));
    place(w, 1, [-8, 0, -25], 90);
    place(w, 2, [8, 0, -25], -90);
    const r = w.getRobot(1)!;
    r.modules.chassis.hp = 0;
    r.modules.chassis.destroyed = true;
    r.juryRig = 10;
    const bots = new BotController(5);
    bots.add(1, 'normal', 'red');
    const ev = stepBots(w, bots, 120);
    expect(ev.some((e) => e.type === 'shot' && e.robotId === 1)).toBe(true);
  });

  it('stumbles with reversed controls at first', async () => {
    const w = await duel(spec('A', 'red'), spec('B', 'blue'));
    place(w, 1, [-30, 0, -24], 90);
    place(w, 2, [30, 0, -24], -90);
    w.getRobot(1)!.reversal = 'forward';
    const bots = new BotController(5);
    bots.add(1, 'hard', 'red');
    const x0 = w.getRobot(1)!.pos[0];
    stepBots(w, bots, 90);
    // It meant to drive toward +X but its forward is reversed and it has not adapted yet.
    expect(w.getRobot(1)!.pos[0]).toBeLessThan(x0 + 1);
  });
});

// Issue #84: the bot pass. Scripted scenarios on the fixed test arena (tests/arena.ts).
describe('bot pass (issue #84)', () => {
  it('shoots an enemy turret in range when no enemy robot is within reach', async () => {
    const w = await makeArena([spec('A', 'red', loadout(), { difficulty: 'normal' }), spec('B', 'blue', loadout({ devices: ['pal', null] }))]);
    place(w, 2, [-19, 0, -20], -90);
    expect(useDevice(w, w.getRobot(2)!, 0)).toBe(true);
    const turret = w.devices.find((d) => d.deviceId === 'pal')!;
    place(w, 2, [45, 0, 30], -90); // far beyond the starter guns' reach
    place(w, 1, [-36, 0, -20], 90);
    const bots = new BotController(5);
    bots.add(1, 'normal', 'red');
    const ev = stepBots(w, bots, 60 * 6);
    const hits = ev.filter((e) => e.type === 'deviceDamaged' && e.entityId === turret.id && e.sourceId === 1);
    expect(hits.length).toBeGreaterThan(0);
  });

  /**
   * Red bot (robot 1) fights blue (robot 2, scripted) 20 m away on open floor; blue raises its Veil and drives
   * off sideways without firing. Returns per tick after the Veil: red's aim yaw, the yaw to
   * blue, the yaw to where blue vanished, and the events.
   */
  async function veilEscape(redDevices: Loadout['devices']): Promise<{ w: World; bots: BotController; spot: Vec3; after: { aim: number; toBlue: number; toSpot: number; t: number }[]; ev: SimEvent[]; shots: number[] }> {
    const w = await makeArena([spec('A', 'red', loadout({ devices: redDevices }), { difficulty: 'hard' }), spec('B', 'blue', loadout({ devices: ['veil', null] }))]);
    place(w, 1, [22, 0, -15], 90);
    place(w, 2, [42, 0, -15], -90);
    const bots = new BotController(5);
    bots.add(1, 'hard', 'red');
    const blue = w.getRobot(2)!;
    const strafe = (): Map<number, InputFrame> => new Map([[2, { ...emptyInput(), aimYaw: blue.aimYaw, aimPitch: 0, moveX: 1 }]]);
    stepBots(w, bots, 45); // red sees and fights blue…
    stepBots(w, bots, 45, strafe); // …which starts to drive off sideways
    blue.modules.body.hp = blue.modules.body.max; // keep it alive through the test
    expect(useDevice(w, blue, 0)).toBe(true);
    const spot: Vec3 = [...blue.pos] as Vec3;
    const yawTo = (p: Vec3): number => Math.atan2(p[0] - w.getRobot(1)!.pos[0], p[2] - w.getRobot(1)!.pos[2]);
    const after: { aim: number; toBlue: number; toSpot: number; t: number }[] = [];
    const ev: SimEvent[] = [];
    const shots: number[] = [];
    const t0 = w.time;
    for (let i = 0; i < 150; i++) {
      blue.modules.body.hp = blue.modules.body.max;
      const m = strafe();
      bots.computeInputs(w, m);
      w.step(m);
      for (const e of w.drainEvents()) {
        ev.push(e);
        if (e.type === 'shot' && e.robotId === 1) shots.push(w.time - t0);
      }
      after.push({ aim: w.getRobot(1)!.aimYaw, toBlue: yawTo(blue.pos), toSpot: yawTo(spot), t: w.time - t0 });
    }
    return { w, bots, spot, after, ev, shots };
  }
  const off = (a: number, b: number): number => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));

  it('does not track an enemy that vanished under Veil: it looks at the spot where it vanished, and holds fire after a moment', async () => {
    const { w, after, shots } = await veilEscape([null, null]);
    expect(dist2D(w.getRobot(2)!.pos, [42, 0, -15])).toBeGreaterThan(9); // blue really drove off (and stayed beyond 8 m)
    for (const a of after.filter((x) => x.t > 0.15 && x.t < 1.5)) expect(off(a.aim, a.toSpot), `t=${a.t.toFixed(2)}`).toBeLessThan(off(a.aim, a.toBlue) + 0.01);
    expect(off(after.at(-1)!.aim, after.at(-1)!.toBlue)).toBeGreaterThan(0.3);
    expect(shots.filter((t) => t > 1.2), 'red shots after the first moment').toEqual([]);
  });

  it('answers a Veil with its Ping, and fights the robot its radar then shows', async () => {
    const { w, bots, after, ev } = await veilEscape(['ping', null]);
    const ping = ev.findIndex((e) => e.type === 'deviceUsed' && e.robotId === 1 && e.deviceId === 'ping');
    expect(ping, 'red used its Ping').toBeGreaterThanOrEqual(0);
    expect(w.getRobot(2)!.effects.veil).toBeGreaterThan(0); // still veiled: only the radar shows it
    expect(bots.get(1)!.target).toBe(2);
    // Aimed by the radar dot (a larger aim error than when seen), but at blue, not at the spot.
    const late = after.filter((a) => a.t > 1);
    expect(late.reduce((s, a) => s + off(a.aim, a.toBlue), 0) / late.length).toBeLessThan(0.25);
    expect(late.reduce((s, a) => s + off(a.aim, a.toSpot), 0) / late.length).toBeGreaterThan(0.3);
  });

  it('in a fight beside a jump pad, takes it onto the high ground that overlooks its target', async () => {
    // Arena pad (10, 0, -20) lands on the 3 m platform at (10, 3, -3); blue stands 20 m from there.
    const w = await makeArena([spec('A', 'red', loadout(), { difficulty: 'normal' }), spec('B', 'blue')]);
    place(w, 1, [14, 0, -24], 0);
    place(w, 2, [30, 0, -5], -90);
    const bots = new BotController(5);
    bots.add(1, 'normal', 'red');
    const blue = w.getRobot(2)!;
    let launched = false;
    let topY = 0;
    for (let i = 0; i < 60 * 6; i++) {
      blue.modules.body.hp = blue.modules.body.max;
      for (const e of stepBots(w, bots, 1)) if (e.type === 'jumpPadLaunch' && e.robotId === 1) launched = true;
      topY = Math.max(topY, w.getRobot(1)!.pos[1]);
    }
    expect(launched, 'red took the pad').toBe(true);
    expect(bots.get(1)!.target).toBe(2);
    expect(topY).toBeGreaterThan(2.5);
    expect(w.getRobot(1)!.shotsHit).toBeGreaterThan(0);
  });

  it('under its own Veil holds fire at an enemy far off (firing ends Veil), and fires once that enemy is close enough to see it', async () => {
    const w = await makeArena([spec('A', 'red', loadout(), { difficulty: 'hard' }), spec('B', 'blue')]);
    place(w, 1, [22, 0, -15], 90);
    place(w, 2, [44, 0, -15], -90);
    const bots = new BotController(5);
    bots.add(1, 'hard', 'red');
    w.getRobot(1)!.effects.veil = 8;
    let ev = stepBots(w, bots, 90);
    expect(ev.filter((e) => e.type === 'shot' && e.robotId === 1)).toEqual([]);
    expect(w.getRobot(1)!.effects.veil).toBeGreaterThan(0);
    place(w, 2, [w.getRobot(1)!.pos[0] + 6, 0, w.getRobot(1)!.pos[2]], -90);
    w.getRobot(1)!.effects.veil = 5;
    ev = stepBots(w, bots, 90);
    expect(ev.some((e) => e.type === 'shot' && e.robotId === 1)).toBe(true);
  });
});

describe('headless objective matches', () => {
  it('bots play Battery Run and Bomb Squad to a result with objective activity and traversal', async () => {
    let pads = 0;
    for (const [mode, map, seed0] of [
      ['batteries', FIXTURE_SMALL, 3],
      ['bombs', FIXTURE_SMALL, 2],
    ] as const) {
      // A match may end by elimination before anyone scores an objective action, so allow a
      // few seeds (balance changes shift which seed does what); one must show objective play.
      let objective = 0;
      for (let seed = seed0; seed < seed0 + 4 && objective === 0; seed++) {
        const players = buildRoster({ teamSize: 5, difficulty: 'normal', seed });
        const w = await World.create({ map, mode, players, seed });
        const bots = BotController.forWorld(w);
        const texts = new Set<string>();
        let ticks = 0;
        while (w.mode.phase !== 'ended' && ticks < 60 * 330) {
          w.step(bots.computeInputs(w));
          ticks++;
          for (const e of w.drainEvents()) {
            if (e.type === 'modeMessage') texts.add(e.text);
            if (e.type === 'jumpPadLaunch') pads++;
          }
        }
        expect(w.mode.phase).toBe('ended');
        expect(texts.has(mode === 'batteries' ? 'Battery stolen' : 'Bomb picked up'), `${mode}: ${[...texts].join(', ')}`).toBe(true);
        objective = w.robots.reduce((a, r) => a + r.objectiveActions, 0);
        w.dispose();
      }
      expect(objective, `${mode}: objective actions`).toBeGreaterThan(0);
    }
    expect(pads).toBeGreaterThan(0);
  }, 120000);

  // Stage 5 QA round 2: a bomb carrier "waited for its escort" by walking to its nearest
  // teammate — often a home defender — whenever an enemy was in sight, so on open maps it
  // shuttled for minutes and rounds ran out the clock. These rank-1 seeds timed out on the old
  // small Frostworks map (since removed); they now play on the small fixture map.
  it('Bomb Squad bot rounds reach a decision instead of running out the clock', async () => {
    const lengths: number[] = [];
    for (const s of [0, 3]) {
      const seed = 1000 + s * 7919 + 31;
      const players = [...buildBotTeam({ team: 'red', count: 5, rank: 1, difficulty: 'normal', seed }), ...buildBotTeam({ team: 'blue', count: 5, rank: 1, difficulty: 'normal', seed: seed + 1 })];
      const w = await World.create({ map: FIXTURE_SMALL, mode: 'bombs', players, seed });
      const bots = BotController.forWorld(w);
      while (w.mode.phase !== 'ended' && w.tick < 60 * 360) {
        w.step(bots.computeInputs(w));
        w.drainEvents();
      }
      expect(w.mode.state.endReason, `seed ${seed}`).not.toBe('time');
      lengths.push(w.time - 5);
      w.dispose();
    }
    // …and not in a one-minute rush either. (Stage 7 combat lowered this to 60 s when seed
    // 1031 ended at 1:06: both teams planted at ~0:25 and the defenders' defuse kept
    // restarting as the defuser role flipped between robots. With the sticky defuser
    // (Stage 7 modes follow-up) both bombs are defused at 0:57 and the match runs to 2:01.)
    expect(Math.min(...lengths)).toBeGreaterThan(75);
  }, 120000);

  // The old Gulch (bridge over an underpass) and the old Wrenfield (trampolines, lifts, a tree
  // house deck, enterable houses) each proved in full matches that bots use floors above other
  // floors, pads and lifts. Since they left the game: the same on Drydock, the large map whose
  // matches use all of it (sunk keel, upper galleries, three covered rooms, pads and lifts).
  // Samples are robot-half-seconds; four matches (all three modes) measured on 2026-11-13:
  // pads 29, lifts 33, sunk 1927, upper 1476, inside rooms 1687 — the limits leave wide room.
  it('bots in full 5v5 matches on a large map use the sunk and upper floors, the pads, the lifts and the covered rooms', async () => {
    const map = getMap('drydock2');
    const rooms = (map.interiors ?? []).filter((q) => (q.floors ?? 0) >= 1);
    let pads = 0;
    let lifts = 0;
    let sunk = 0;
    let upper = 0;
    let inside = 0;
    let sunkMatches = 0;
    let upperMatches = 0;
    for (const [mode, seed] of [
      ['tdm', 11],
      ['bombs', 23],
      ['batteries', 41],
      ['tdm', 67],
    ] as const) {
      const players = [...buildBotTeam({ team: 'red', count: 5, rank: 3, difficulty: 'normal', seed }), ...buildBotTeam({ team: 'blue', count: 5, rank: 3, difficulty: 'normal', seed: seed + 1 })];
      const w = await World.create({ map: map.id, mode, players, seed });
      const bots = BotController.forWorld(w);
      let s = 0;
      let u = 0;
      while (w.mode.phase !== 'ended' && w.tick < 60 * 300) {
        w.step(bots.computeInputs(w));
        for (const e of w.drainEvents()) if (e.type === 'jumpPadLaunch') pads++;
        if (w.tick % 30 !== 0) continue;
        for (const r of w.robots) {
          if (!r.alive) continue;
          if (r.pos[1] <= -4) s++;
          if (r.pos[1] >= 6) u++;
          if (rooms.some((q) => r.pos[0] > q.min[0] + 1 && r.pos[0] < q.max[0] - 1 && r.pos[2] > q.min[1] + 1 && r.pos[2] < q.max[1] - 1 && Math.abs(r.pos[1] - (q.base ?? 0)) < 1)) inside++;
          for (const [i, e] of w.elevators.entries()) if (e.offset > 0.5 && dist2D(r.pos, map.elevators![i]!.pos) < 2) lifts++;
        }
      }
      sunk += s;
      upper += u;
      if (s > 0) sunkMatches++;
      if (u > 0) upperMatches++;
      w.dispose();
    }
    expect(pads, 'pad launches').toBeGreaterThan(4);
    expect(lifts, 'robot half-seconds riding a lift').toBeGreaterThan(2);
    expect(sunk, 'robot half-seconds on the sunk floor').toBeGreaterThan(120);
    expect(upper, 'robot half-seconds on the upper floor').toBeGreaterThan(120);
    expect(inside, 'robot half-seconds inside the covered rooms').toBeGreaterThan(20);
    expect(sunkMatches, 'matches with robots on the sunk floor').toBeGreaterThanOrEqual(3);
    expect(upperMatches, 'matches with robots on the upper floor').toBeGreaterThanOrEqual(3);
  }, 300000);
});

// Silence unused-import lint for Vec3 in some TS configs.
export type _V = Vec3;
