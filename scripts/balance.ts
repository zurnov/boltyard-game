// Balance report (Stage 5): many headless 5v5 bot matches with rank-matched mixed rosters,
// then win / survival rates per archetype (weight class, weapon count, preset), damage per
// fitted barrel, match lengths and draws. Optionally a "player proxy": robot 1 is the
// starter robot (Patch) driven by a bot brain of a chosen skill, the rest built by
// buildRoster exactly as in the game, to compare Easy / Normal / Hard.
// Usage: npx tsx scripts/balance.ts [--ranks=1,3] [--seeds=12] [--modes=tdm,batteries,bombs]
//        [--maps=foundry2,gulch2] (default: the rotation) [--difficulty=normal]
//        [--proxy=normal]  (player-proxy mode; --difficulty is then the match difficulty)
import { BATTLE_MAP_IDS } from '../src/shared/maps';
import { robotRank } from '../src/shared/loadout';
import type { Difficulty, Loadout, PlayerSpec } from '../src/shared/types';
import { BotBrain, BotController, buildBotTeam, buildRoster, World } from '../src/sim';
import type { SimEvent } from '../src/sim';
import { getBotPreset } from '../src/sim/ai/presets';
import { BATTLE_MODE_IDS } from '../src/sim/modes';

const args = process.argv.slice(2);
const opt = (k: string, d: string): string => args.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3) ?? d;
const ranks = opt('ranks', '1,3').split(',').map(Number);
const nSeeds = Number(opt('seeds', '8'));
const modes = opt('modes', BATTLE_MODE_IDS.join(',')).split(',');
const maps = opt('maps', BATTLE_MAP_IDS.join(',')).split(',');
const difficulty = opt('difficulty', 'normal') as Difficulty;
const proxy = opt('proxy', '') as Difficulty | '';
/** Player level for the proxy's match (bots use parts up to level + 3, as in the game). */
const level = Number(opt('level', '1'));
const allies = opt('allies', '') as Difficulty | '';

const PATCH: Loadout = {
  name: 'Patch',
  chassis: { frame: 'scoot', engine: 'stocker' },
  body: { shell: 'tin', batteries: ['cell'] },
  head: 'bucket',
  weapons: [{ mechanism: 'grip', barrels: ['rivet'] }, { mechanism: 'grip', barrels: ['rivet'] }],
  devices: ['mine', null],
};

/** Ammo left (fraction of the robot's total ammo capacity, ammo guns only) at death / match end. */
const ammoAtDeath: number[] = [];
const ammoAtEnd: number[] = [];
const pickupUse = new Map<string, { n: number; bodySum: number }>();
let pickupMatches = 0;
function ammoFrac(r: { weapons: { ammo: number; mounted: boolean }[]; weaponStats(i: number): { maxAmmo: number } | null }): number {
  let a = 0;
  let m = 0;
  r.weapons.forEach((w, i) => {
    const st = r.weaponStats(i);
    if (st && st.maxAmmo > 0) {
      a += w.ammo;
      m += st.maxAmmo;
    }
  });
  return m > 0 ? a / m : 1;
}
/** Decided matches won by the red (-X) / blue (+X) side. */
const sideWins = [0, 0];
interface Acc { n: number; win: number; draw: number; surv: number; dmg: number }
const acc = new Map<string, Acc>();
const add = (k: string, won: number, draw: number, surv: boolean, dmg: number): void => {
  const a = acc.get(k) ?? { n: 0, win: 0, draw: 0, surv: 0, dmg: 0 };
  a.n++; a.win += won; a.draw += draw; a.surv += surv ? 1 : 0; a.dmg += dmg;
  acc.set(k, a);
};
const barrel = new Map<string, { dmg: number; aliveSec: number }>();
const lengths: number[] = [];
const modeLen = new Map<string, { n: number; sum: number; draws: number }>();
/** Per mode and per mode/map: every match length and its end reason. */
const dist = new Map<string, { len: number[]; reasons: Map<string, number> }>();
const addDist = (k: string, len: number, reason: string): void => {
  const d = dist.get(k) ?? { len: [] as number[], reasons: new Map<string, number>() };
  d.len.push(len); d.reasons.set(reason, (d.reasons.get(reason) ?? 0) + 1);
  dist.set(k, d);
};
let draws = 0;
let proxyWins = 0, proxyLoss = 0, proxyDraw = 0, proxyKills = 0, proxyDmg = 0, proxySurv = 0, proxyN = 0;

const t0 = Date.now();
for (const rank of proxy ? [1] : ranks) {
  for (const mode of modes) {
    for (const map of maps) {
      for (let s = 0; s < nSeeds; s++) {
        const seed = 1000 + s * 7919 + rank * 31;
        let players: PlayerSpec[];
        if (proxy) {
          players = buildRoster({ teamSize: 5, difficulty, seed, human: { name: 'Proxy', team: s % 2 ? 'red' : 'blue', loadout: PATCH }, maxPartLevel: level + 3, allyDifficulty: allies || undefined });
        } else {
          players = [
            ...buildBotTeam({ team: 'red', count: 5, rank, difficulty, seed }),
            ...buildBotTeam({ team: 'blue', count: 5, rank, difficulty, seed: seed + 1 }),
          ];
        }
        const world = await World.create({ map, mode, players, seed });
        const bots = BotController.forWorld(world);
        const brain = proxy ? new BotBrain(1, proxy, seed + 7) : null;
        const aliveSince = new Map<number, number>();
        const dmgBy = new Map<string, number>(); // `${robot}:${weaponId}`
        const deathAt = new Map<number, number>();
        let ticks = 0;
        while (world.mode.phase !== 'ended' && ticks < 60 * 60 * 8) {
          const inputs = bots.computeInputs(world);
          if (brain) inputs.set(1, brain.think(world));
          world.step(inputs);
          ticks++;
          for (const e of world.drainEvents() as SimEvent[]) {
            if (e.type === 'damage' && e.sourceId !== null) {
              const k = `${e.sourceId}:${e.weaponId}`;
              dmgBy.set(k, (dmgBy.get(k) ?? 0) + e.amount);
            } else if (e.type === 'robotDestroyed') {
              deathAt.set(e.robotId, world.time);
              const v = world.getRobot(e.robotId);
              if (v) ammoAtDeath.push(ammoFrac(v));
            } else if (e.type === 'pickupTaken') {
              const pr = world.getRobot(e.robotId);
              const pk = pickupUse.get(e.kind) ?? { n: 0, bodySum: 0 };
              pk.n++;
              if (pr) pk.bodySum += pr.modules.body.hp / pr.modules.body.max;
              pickupUse.set(e.kind, pk);
            }
          }
        }
        const st = world.mode.state;
        const len = world.time - 5;
        lengths.push(len);
        const isDraw = st.winner === 'draw' || st.winner === null;
        if (isDraw) draws++;
        else sideWins[st.winner === 'red' ? 0 : 1]++;
        const mk = `${mode}`;
        const ml = modeLen.get(mk) ?? { n: 0, sum: 0, draws: 0 };
        ml.n++; ml.sum += len; ml.draws += isDraw ? 1 : 0;
        modeLen.set(mk, ml);
        const reason = st.endReason ?? 'cap';
        addDist(mode, len, reason);
        addDist(`${mode}/${map}`, len, reason);
        if (!proxy) addDist(`${mode} r${rank}`, len, reason);
        for (const r of world.robots) if (r.alive) ammoAtEnd.push(ammoFrac(r));
        pickupMatches++;
        for (const r of world.robots) {
          const won = !isDraw && st.winner === r.team ? 1 : 0;
          if (r.id === 1 && proxy) {
            proxyN++;
            if (isDraw) proxyDraw++; else if (won) proxyWins++; else proxyLoss++;
            proxyKills += r.kills; proxyDmg += r.damageDealt; if (r.alive) proxySurv++;
            continue;
          }
          const spec = players[r.id - 1]!;
          const pid = spec.presetId ?? 'human';
          let weight = 'n/a';
          try { weight = getBotPreset(pid).weight ?? 'n/a'; } catch { /* human */ }
          const nW = r.loadout.weapons.filter(Boolean).length;
          const dr = isDraw ? 1 : 0;
          add(`class:${weight}`, won, dr, r.alive, r.damageDealt);
          add(`weapons:${nW}`, won, dr, r.alive, r.damageDealt);
          add(`preset:${pid}`, won, dr, r.alive, r.damageDealt);
          add(`frame:${r.loadout.chassis.frame}`, won, dr, r.alive, r.damageDealt);
          if (!proxy) add(`rank${rank}:${weight}`, won, dr, r.alive, r.damageDealt);
          const alive = (deathAt.get(r.id) ?? world.time) - 5;
          const seen = new Set<string>();
          r.loadout.weapons.forEach((w) => {
            if (!w) return;
            const b = w.barrels[0]!;
            const e = barrel.get(b) ?? { dmg: 0, aliveSec: 0 };
            e.aliveSec += Math.max(1, alive);
            if (!seen.has(b)) { e.dmg += dmgBy.get(`${r.id}:${b}`) ?? 0; seen.add(b); }
            barrel.set(b, e);
          });
          void aliveSince; void robotRank;
        }
        world.dispose();
      }
    }
  }
}

const pct = (a: number, b: number): string => `${((100 * a) / Math.max(1, b)).toFixed(0)}%`.padStart(4);
console.log(`\n${lengths.length} matches in ${((Date.now() - t0) / 1000).toFixed(0)} s · difficulty ${difficulty}${proxy ? ` · proxy ${proxy}` : ` · ranks ${ranks.join(',')}`}`);
const sorted = [...lengths].sort((a, b) => a - b);
const q = (p: number): string => { const v = sorted[Math.floor(p * (sorted.length - 1))] ?? 0; return `${Math.floor(v / 60)}:${String(Math.round(v % 60)).padStart(2, '0')}`; };
console.log(`length p10 ${q(0.1)} p25 ${q(0.25)} median ${q(0.5)} p75 ${q(0.75)} p90 ${q(0.9)} · 2–4 min ${pct(lengths.filter((l) => l >= 120 && l <= 240).length, lengths.length)} · draws ${draws} (${pct(draws, lengths.length)})`);
console.log([...modeLen.entries()].map(([k, v]) => `${k}: avg ${Math.round(v.sum / v.n)} s, draws ${v.draws}/${v.n}`).join(' · '));
console.log(`under 1:00: ${pct(lengths.filter((l) => l < 60).length, lengths.length)} · lengths (s): ${sorted.map((l) => Math.round(l)).join(',')}`);
console.log(`side wins (decided matches): red (-X) ${pct(sideWins[0], sideWins[0] + sideWins[1])} · blue (+X) ${pct(sideWins[1], sideWins[0] + sideWins[1])}`);
const mmss = (v: number): string => `${Math.floor(v / 60)}:${String(Math.round(v % 60)).padStart(2, '0')}`;
console.log('\nlengths            n   p10   p25   med   p75   p90  <1:30  2-4m  draws  endings');
for (const [k, d] of [...dist.entries()].sort()) {
  const so = [...d.len].sort((a, b) => a - b);
  const qq = (p: number): string => mmss(so[Math.floor(p * (so.length - 1))] ?? 0).padStart(5);
  const dr = (d.reasons.get('time') ?? 0) + (d.reasons.get('mutual destruction') ?? 0) + (d.reasons.get('both bombs detonated') ?? 0);
  console.log(`${k.padEnd(18)} ${String(so.length).padStart(3)} ${qq(0.1)} ${qq(0.25)} ${qq(0.5)} ${qq(0.75)} ${qq(0.9)}  ${pct(so.filter((l) => l < 90).length, so.length)}  ${pct(so.filter((l) => l >= 120 && l <= 240).length, so.length)}  ${pct(dr, so.length)}   ${[...d.reasons.entries()].map(([r, n]) => `${r} ${n}`).join(', ')}`);
}
if (proxy) {
  console.log(`PROXY (Patch, ${proxy} brain): win ${pct(proxyWins, proxyN)} loss ${pct(proxyLoss, proxyN)} draw ${pct(proxyDraw, proxyN)} · survive ${pct(proxySurv, proxyN)} · kills/match ${(proxyKills / proxyN).toFixed(2)} · dmg/match ${(proxyDmg / proxyN).toFixed(0)}`);
}
{
  const med = (v: number[]) => { const x = [...v].sort((p, q) => p - q); return x.length ? x[Math.floor(x.length / 2)]! : 0; };
  const empty = (v: number[]) => v.filter((f) => f < 0.05).length;
  console.log(`ammo left: at death median ${(100 * med(ammoAtDeath)).toFixed(0)}% (${pct(empty(ammoAtDeath), ammoAtDeath.length)} under 5%, n ${ammoAtDeath.length}) · at match end median ${(100 * med(ammoAtEnd)).toFixed(0)}% (${pct(empty(ammoAtEnd), ammoAtEnd.length)} under 5%, n ${ammoAtEnd.length})`);
  console.log(`pick-ups taken per match: ${[...pickupUse.entries()].map(([k, v]) => `${k} ${(v.n / Math.max(1, pickupMatches)).toFixed(1)} (body ${(100 * v.bodySum / Math.max(1, v.n)).toFixed(0)}% just after)`).join(' · ')}`);
}
console.log('\narchetype            n    win  draw  surv  dmg/match');
for (const [k, a] of [...acc.entries()].sort()) {
  console.log(`${k.padEnd(20)} ${String(a.n).padStart(4)} ${pct(a.win, a.n - a.draw)} ${pct(a.draw, a.n)} ${pct(a.surv, a.n)}  ${(a.dmg / a.n).toFixed(0).padStart(6)}`);
}
console.log('\nbarrel     dmg per fitted-gun-minute alive');
for (const [k, b] of [...barrel.entries()].sort((x, y) => y[1].dmg / y[1].aliveSec - x[1].dmg / x[1].aliveSec)) {
  console.log(`${k.padEnd(10)} ${((60 * b.dmg) / b.aliveSec).toFixed(0).padStart(6)}   (${(b.aliveSec / 60).toFixed(0)} gun-min)`);
}
