// Economy pacing (Stage 5): a fresh profile plays N battles in a row with the real profile
// rules (src/client/profile/model.ts) — Battle button style random mode/map on Normal, the
// starter robot driven by a bot brain standing in for a new player — and reports credits,
// level, income, and when the first new part / first upgrade become possible.
// Stage 7 "no repairs": robots come back intact and fully loaded, so there are no repair or
// ammo costs any more; income is the whole net. For comparison every run also keeps a second
// wallet under the OLD rules on the very same battles (credits = battle score, minus the repair
// bill — missing fraction × module price × 0.15 — and the ammo refill at each barrel's old
// price per round), so before/after are measured on identical battles, even while the sim is
// being tuned. Levels are the same under both rules (XP = battle score in both).
// The robot is never changed (no purchases), so this measures the raw pace.
// Stage 7: with --meta=1 (default) the player also claims every finished daily mission, opens
// every post-match crate and claims every unlocked achievement after each battle; days advance
// every --perDay battles (default 5). --meta=0 reproduces the Stage 5 pacing.
// Usage: npx tsx scripts/economy.ts [--battles=20] [--proxy=easy|normal] [--difficulty=normal] [--runs=3] [--meta=1] [--perDay=5] [--firstRun=0] [--trace=1]
import { allParts, findPart, getBarrel, STARTER_CREDITS, STARTER_INVENTORY } from '../src/shared/catalog';
import { matchScore, maxUpgradeLevel, MAX_PLAYER_LEVEL, moduleParts, robotSlotPrice, upgradeCost, xpForLevel } from '../src/shared/economy';
import { BATTLE_MAP_IDS } from '../src/shared/maps';
import { freePlatforms, MASTERY_TIERS } from '../src/shared/progression';
import { robotRank } from '../src/shared/loadout';
import type { Difficulty } from '../src/shared/types';
import { BotBrain, BotController, buildRoster, World } from '../src/sim';
import { BATTLE_MODE_IDS } from '../src/sim/modes';
import * as PM from '../src/client/profile/model';
import * as Meta from '../src/client/profile/meta';
import { BattleTally } from '../src/sim/tally';
import { DT, COUNTDOWN_TIME } from '../src/shared/constants';

const args = process.argv.slice(2);
const opt = (k: string, d: string): string => args.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3) ?? d;
const battles = Number(opt('battles', '20'));
const proxy = opt('proxy', 'easy') as Difficulty;
const difficulty = opt('difficulty', 'normal') as Difficulty;
const runs = Number(opt('runs', '3'));
const meta = opt('meta', '1') !== '0';
const perDay = Math.max(1, Number(opt('perDay', '5')));
let metaCredits = 0, metaXp = 0, metaComps = 0;
const metaPaid = (r: Meta.Reward | string | null): void => {
  if (!r || typeof r === 'string') return;
  metaCredits += r.credits; metaXp += r.xp; metaComps += Object.values(r.components).reduce((a, n) => a + (n ?? 0), 0);
};

const firstAt: Record<string, number[]> = {};
const mark = (k: string, b: number): void => { (firstAt[k] ??= []).push(b); };
let totIncome = 0, totWins = 0, totN = 0;
// Issue #81: battle XP, components and damage, for the long-run projections at the end.
let totXp = 0, totComps = 0, totDamage = 0;
// Old rules (before Stage 7 "no repairs"), priced on the same battles.
let oldScore = 0, oldRepair = 0, oldAmmo = 0;
const oldWalletAt: number[][] = [];
const newWalletAt: number[][] = [];
const oldFirst: Record<string, number[]> = {};
const priceOf = (ids: readonly string[] | undefined): number => (ids ?? []).reduce((a, id) => a + (findPart(id)?.price ?? 0), 0);
const levelAt: number[][] = [];
const endWallet: string[] = [];

const firstRun = Number(opt('firstRun', '0'));
for (let run = firstRun; run < firstRun + runs; run++) {
  const p = PM.defaultProfile();
  const seen = new Set<string>();
  const levels: number[] = [];
  let oldWallet = STARTER_CREDITS;
  const oldSeen = new Set<string>();
  const ow: number[] = [];
  const nw: number[] = [];
  for (let b = 1; b <= battles; b++) {
    const seed = 5000 + run * 1013 + b * 97;
    const loadout = PM.robotLoadout(p, 0)!;
    // Battle button: random mode and map.
    const h = Math.imul(seed ^ 0x9e3779b9, 2654435761) >>> 0;
    const mode = BATTLE_MODE_IDS[h % BATTLE_MODE_IDS.length]!;
    const map = BATTLE_MAP_IDS[(h >>> 8) % BATTLE_MAP_IDS.length]!;
    const players = buildRoster({
      teamSize: 5, difficulty, seed, rank: robotRank(loadout), maxPartLevel: PM.playerLevel(p) + 3,
      human: { name: 'New player', team: b % 2 ? 'red' : 'blue', loadout },
    });
    const world = await World.create({ map, mode, players, seed });
    const bots = BotController.forWorld(world);
    const brain = new BotBrain(1, proxy, seed + 7);
    const tally = new BattleTally();
    while (world.mode.phase !== 'ended' && world.tick < 60 * 60 * 8) {
      const inputs = bots.computeInputs(world);
      inputs.set(1, brain.think(world));
      world.step(inputs);
      tally.feed(world.drainEvents(), 1);
    }
    const me = world.getRobot(1)!;
    const winner = world.mode.state.winner;
    const outcome: PM.Outcome = winner === 'draw' || winner === null ? 'draw' : winner === me.team ? 'win' : 'loss';
    const credits0 = p.credits;
    const sum = PM.applyBattleResult(p, 0, {
      outcome, damage: me.damageDealt, kills: me.kills, died: !me.alive, objectiveActions: me.objectiveActions,
      shotsFired: me.weapons.reduce((a, w) => a + w.shotsFired, 0), shotsHit: me.shotsHit,
      durationSec: world.tick * DT - COUNTDOWN_TIME, rank: robotRank(loadout), seed,
      // Stage 7: the same event tally the game keeps (modules destroyed, pick-ups, device uses).
      mode, crate: meta, modulesDestroyed: tally.modulesDestroyed, pickups: tally.pickups, deviceUses: tally.deviceUses, pointSeconds: tally.pointSeconds, pointScore: tally.pointScore, pointCaptures: tally.pointCaptures, day: meta ? `2027-01-${String(1 + Math.floor((b - 1) / perDay)).padStart(2, '0')}` : undefined,
    });
    if (meta) {
      metaPaid(Meta.openCrate(p));
      p.meta.missions.forEach((_, i) => metaPaid(Meta.claimMission(p, i)));
      for (const a of Meta.achievementViews(p)) if (a.unlocked && !a.claimed) metaPaid(Meta.claimAchievement(p, a.def.id));
    }
    world.dispose();
    // Old rules on this same battle: score as credits, then repair + ammo back to full.
    {
      const cond = me.condition();
      const mods = moduleParts(loadout);
      let rep = 0;
      for (const [slot, ids] of Object.entries(mods)) rep += Math.ceil(Math.max(0, 1 - ((cond as Record<string, number>)[slot] ?? 1)) * priceOf(ids) * 0.15);
      let ammo = 0;
      me.ammoLeft().forEach((a, i) => {
        const w = loadout.weapons[i];
        if (!w || a === null) return;
        const b = getBarrel(w.barrels[0]!);
        if (!b.energy) ammo += Math.ceil(Math.max(0, b.ammo - a) * b.ammoPrice);
      });
      const score = matchScore({ damage: me.damageDealt, kills: me.kills, objectiveActions: me.objectiveActions, won: outcome === 'win', rank: robotRank(loadout) });
      oldScore += score; oldRepair += rep; oldAmmo += ammo;
      oldWallet += score - rep - ammo + (p.credits - credits0 - sum.credits); // + the same meta credits
      if (opt('trace', '0') === '1') console.log(`TRACE ${JSON.stringify({ run, b, score, rep, ammo, meta: p.credits - credits0 - sum.credits, credits: sum.credits, lvl: PM.playerLevel(p) })}`);
      ow.push(oldWallet);
      nw.push(p.credits);
      const lvlNow = PM.playerLevel(p);
      if (!oldSeen.has('part') && allParts().some((x) => x.unlockLevel > 1 && x.unlockLevel <= lvlNow && x.price <= oldWallet)) { oldSeen.add('part'); (oldFirst.part ??= []).push(b); }
    }
    totXp += sum.xp; totComps += Object.values(sum.components).reduce((a, n) => a + (n ?? 0), 0); totDamage += me.damageDealt;
    totIncome += sum.credits; totWins += outcome === 'win' ? 1 : 0; totN++;
    const lvl = PM.playerLevel(p);
    levels.push(lvl);
    // What became possible?
    const buyable = allParts().filter((x) => x.unlockLevel > 1 && x.unlockLevel <= lvl && x.price <= p.credits);
    if (buyable.length && !seen.has('part')) { seen.add('part'); mark('first new part affordable', b); }
    const upg = PM.robotLoadout(p, 0) ? Object.keys(PM.loadoutPartCounts(PM.robotLoadout(p, 0)!)).some((id) => !PM.upgradeCheck(p, id)?.blocker) : false;
    if (upg && !seen.has('upgrade')) { seen.add('upgrade'); mark('first upgrade affordable', b); }
    for (const L of [2, 3, 4, 5, 6, 8, 10]) if (lvl >= L && !seen.has(`L${L}`)) { seen.add(`L${L}`); mark(`level ${L}`, b); }
    if (run === 0) {
      console.log(`#${String(b).padStart(2)} ${mode.padEnd(9)} ${map.padEnd(10)} ${outcome.padEnd(4)} dmg ${String(Math.round(me.damageDealt)).padStart(4)} k${me.kills} ${me.alive ? 'alive' : 'dead '} +${String(sum.credits).padStart(3)} → credits ${String(p.credits).padStart(5)} (Δ ${p.credits - credits0 >= 0 ? '+' : ''}${p.credits - credits0}) L${lvl} xp ${p.xp} comps ${PM.totalComponents(p)}`);
    }
  }
  levelAt.push(levels);
  oldWalletAt.push(ow);
  newWalletAt.push(nw);
  endWallet.push(`${p.credits}c/${PM.totalComponents(p)}comp/${p.xp}xp`);
}
console.log(`\n${runs} runs × ${battles} battles · proxy ${proxy} · difficulty ${difficulty} · meta ${meta ? `on (${perDay} battles a day)` : 'off'}`);
if (meta) console.log(`meta per battle: +${Math.round(metaCredits / totN)} credits, +${Math.round(metaXp / totN)} XP, +${(metaComps / totN).toFixed(2)} components (missions + crates + achievements)`);
console.log(`per battle: battle credits (= net, no repair or ammo costs) ${Math.round(totIncome / totN)} · win ${Math.round((100 * totWins) / totN)}%`);
for (const [k, v] of Object.entries(firstAt)) console.log(`  ${k.padEnd(28)} battle ${v.join(', ')}${v.length < runs ? ` (not reached in ${runs - v.length} run(s))` : ''}`);
console.log(`  level after battle 5/10/20: ${levelAt.map((l) => `${l[4]}/${l[9]}/${l[19] ?? '-'}`).join('  ')}`);
console.log(`  after the last battle (credits/components/xp): ${endWallet.join('  ')}`);
const avgAt = (w: number[][], i: number): number => Math.round(w.reduce((a, x) => a + (x[i] ?? x[x.length - 1]!), 0) / w.length);
console.log(`old rules on the same battles: score ${Math.round(oldScore / totN)}, repair ${Math.round(oldRepair / totN)}, ammo ${Math.round(oldAmmo / totN)}, net ${Math.round((oldScore - oldRepair - oldAmmo) / totN)} per battle (+ the same meta credits)`);
console.log(`  first new part affordable (old rules) battle ${(oldFirst.part ?? []).join(', ')}`);
for (const i of [0, 4, 9, 19]) if (i < battles) console.log(`  wallet after battle ${String(i + 1).padStart(2)}: old rules ${String(avgAt(oldWalletAt, i)).padStart(5)} · new rules ${String(avgAt(newWalletAt, i)).padStart(5)} (${Math.round((100 * (avgAt(newWalletAt, i) - STARTER_CREDITS)) / Math.max(1, avgAt(oldWalletAt, i) - STARTER_CREDITS) - 100)}% earned vs old)`);

// ------------------------------------------------------------------ long run (issue #81)
// The simulated battles above cover the first days. The long run is projected from their
// averages (battle + meta income per battle, at the starter robot's rank — a slow, early-game
// pace; upgrades and higher ranks only shorten it): days to the level cap, days to master
// parts, and the credit and component sinks against income.
{
  const n = Math.max(1, totN);
  const xpPer = (totXp + metaXp) / n;
  const creditsPer = (totIncome + metaCredits) / n;
  const compsPer = (totComps + metaComps) / n;
  const dmgPer = totDamage / n;
  const days = (battlesNeeded: number): string => `${Math.ceil(battlesNeeded)} battles ≈ ${Math.ceil(battlesNeeded / perDay)} days at ${perDay} a day`;
  console.log(`\nlong run (projected from the averages above: ${Math.round(xpPer)} XP, ${Math.round(creditsPer)} credits, ${compsPer.toFixed(2)} components, ${Math.round(dmgPer)} damage per battle)`);
  console.log(`  level ${MAX_PLAYER_LEVEL} (${xpForLevel(MAX_PLAYER_LEVEL)} XP): ${days(xpForLevel(MAX_PLAYER_LEVEL) / xpPer)}`);
  console.log(`  level 18 (last part unlock, ${xpForLevel(18)} XP): ${days(xpForLevel(18) / xpPer)}`);
  {
    const top = MASTERY_TIERS[MASTERY_TIERS.length - 1]!;
    const perRobot = Math.max(top.battles, top.damage / Math.max(1, dmgPer));
    console.log(`  master 10 parts (tier ${MASTERY_TIERS.length}: ${top.battles} battles and ${top.damage} damage each; one robot of 10+ different parts masters them together): ${days(perRobot)}`);
  }
  // Sinks: every part once (beyond the starter kit), every part to its top upgrade, platforms up to 8.
  let parts = 0, upCredits = 0, upComps = 0;
  for (const part of allParts()) {
    if (!(STARTER_INVENTORY[part.id] ?? 0)) parts += part.price;
    for (let l = 1; l <= maxUpgradeLevel(part.id); l++) {
      const c = upgradeCost(part, l);
      upCredits += c.credits;
      upComps += c.components;
    }
  }
  const free = freePlatforms(MAX_PLAYER_LEVEL);
  let platforms = 0;
  for (let owned = PM.START_ROBOT_SLOTS; owned < 8; owned++) platforms += robotSlotPrice(owned, free);
  const sink = parts + upCredits + platforms;
  console.log(`  credit sinks: every part once ${parts}, every part fully upgraded ${upCredits}, platforms 4–8 ${platforms}${free ? ` (${free} free by level)` : ''} = ${sink} credits ≈ ${Math.ceil(sink / creditsPer)} battles of income (${Math.ceil(sink / creditsPer / perDay)} days)`);
  console.log(`  component sink: every part fully upgraded ${upComps} components ≈ ${Math.ceil(upComps / compsPer)} battles (${Math.ceil(upComps / compsPer / perDay)} days)`);
}
