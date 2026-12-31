// Bot evaluation: how good are the bots, and do the skill levels and styles actually differ?
// Headless matches with the SAME builds on both teams (blue gets red's loadouts), so only the
// brains differ. Reports win rates, kills, where the damage lands (chassis / body / head /
// weapons), how often robots are immobilised (chassis destroyed), and time to first hit.
// Usage: npx tsx scripts/bot-eval.ts [--red=hard] [--blue=easy] [--seeds=6]
//        [--modes=tdm] [--maps=foundry2,gulch2,...] (default: the rotation) [--rank=3] [--size=5]
//   A side is a skill setting (easy / normal / hard / mixed); every bot also has a style. Patch proxy: --proxy=normal makes
//   red robot 1 the starter robot (Patch), to see what a new player's robot takes.
//   --neutral: styles keep their names but all play the same (control for the style tables).
//   --baseline=red|blue: that side's bots play without issue #84's bot pass (turrets, pads in
//   fights, Veil and Ping, kiting): the pass head to head against the bots before it.
//   --pass=turrets,pads,veil,kite: which parts of the pass the other side plays (default all).
import { BATTLE_MAP_IDS } from '../src/shared/maps';
import type { Difficulty, Loadout, ModuleSlot, PlayerSpec, Team } from '../src/shared/types';
import { BotController, buildBotTeam, World } from '../src/sim';
import { BOT_BASELINE, BOT_PASS, type BotFeatures } from '../src/sim/ai/BotBrain';
import { STYLE_PROFILES } from '../src/sim/ai/styles';
import type { SimEvent } from '../src/sim';

const args = process.argv.slice(2);
const opt = (k: string, d: string): string => args.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3) ?? d;
const red = opt('red', 'normal');
const blue = opt('blue', 'normal');
const nSeeds = Number(opt('seeds', '6'));
const modes = opt('modes', 'tdm').split(',');
const maps = opt('maps', BATTLE_MAP_IDS.join(',')).split(',');
const rank = Number(opt('rank', '3'));
const size = Number(opt('size', '5'));
const proxy = opt('proxy', '');
const baseline = opt('baseline', '') as Team | '';
if (baseline && baseline !== 'red' && baseline !== 'blue') throw new Error('--baseline=red or --baseline=blue');
const passParts = opt('pass', Object.keys(BOT_PASS).join(',')).split(',');
for (const k of passParts) if (!(k in BOT_PASS)) throw new Error(`--pass: unknown part "${k}" (${Object.keys(BOT_PASS).join(', ')})`);
const pass = Object.fromEntries(Object.keys(BOT_PASS).map((k) => [k, passParts.includes(k)])) as unknown as BotFeatures;
// --neutral: every style plays like the plain base profile (labels kept), to tell what a style
// itself does from what the builds it is dealt do.
if (args.includes('--neutral')) for (const p of Object.values(STYLE_PROFILES)) Object.assign(p, STYLE_PROFILES.wingman, { label: p.label, stickToMates: false, focus: 0.7, protect: 1 });

const PATCH: Loadout = {
  name: 'Patch',
  chassis: { frame: 'scoot', engine: 'stocker' },
  body: { shell: 'tin', batteries: ['cell'] },
  head: 'bucket',
  weapons: [{ mechanism: 'grip', barrels: ['rivet'] }, { mechanism: 'grip', barrels: ['rivet'] }],
  devices: ['mine', null],
};

function team(t: Team, side: string, seed: number, loadouts?: Loadout[]): PlayerSpec[] {
  const diff = side as Difficulty;
  const specs = buildBotTeam({ team: t, count: size, rank, difficulty: diff, seed });
  if (loadouts) specs.forEach((s, i) => (s.loadout = structuredClone(loadouts[i % loadouts.length]!)));
  return specs;
}

type SlotGroup = 'chassis' | 'body' | 'head' | 'weapons';
const group = (s: ModuleSlot): SlotGroup => (s.startsWith('weapon') ? 'weapons' : (s as SlotGroup));
interface Side { wins: number; kills: number; dmg: number; slot: Record<SlotGroup, number>; immob: number; firstHit: number[]; deaths: number }
const mk = (): Side => ({ wins: 0, kills: 0, dmg: 0, slot: { chassis: 0, body: 0, head: 0, weapons: 0 }, immob: 0, firstHit: [], deaths: 0 });
const S: Record<Team, Side> = { red: mk(), blue: mk() };
const proxyTaken: Record<SlotGroup, number> = { chassis: 0, body: 0, head: 0, weapons: 0 };
let proxyImmob = 0;
let proxyDeaths = 0;
interface Tally { n: number; dmg: number; kills: number; deaths: number; slot: Record<SlotGroup, number> }
const styleDmg = new Map<string, Tally>();
const skillDmg = new Map<string, Tally>();
/** Per-style / per-skill tally of a bot (the Patch proxy is left out). */
const tally = (m: Map<string, Tally>, k: string): Tally => {
  let a = m.get(k);
  if (!a) m.set(k, (a = { n: 0, dmg: 0, kills: 0, deaths: 0, slot: { chassis: 0, body: 0, head: 0, weapons: 0 } }));
  return a;
};
let draws = 0;
let n = 0;
const t0 = Date.now();

for (const mode of modes) {
  for (const map of maps) {
    for (let s = 0; s < nSeeds; s++) {
      const seed = 4000 + s * 7919 + map.length * 13;
      const r = team('red', red, seed);
      if (proxy) r[0] = { name: 'Proxy', team: 'red', loadout: structuredClone(PATCH), isBot: true, difficulty: proxy as Difficulty };
      const b = team('blue', blue, seed + 1, r.map((p) => p.loadout));
      // Swap sides every other seed so map side does not bias the result.
      const flip = s % 2 === 1;
      const players = flip ? [...b.map((p) => ({ ...p, team: 'red' as Team })), ...r.map((p) => ({ ...p, team: 'blue' as Team }))] : [...r, ...b];
      const sideOf = (t: Team): Team => (flip ? (t === 'red' ? 'blue' : 'red') : t);
      const world = await World.create({ map, mode, players, seed });
      // The baseline side follows its label (red / blue) when the teams swap map sides.
      const baseTeam: Team | null = baseline ? (flip ? (baseline === 'red' ? 'blue' : 'red') : baseline) : null;
      const bots = BotController.forWorld(world, world.seed, { red: baseTeam === 'red' ? BOT_BASELINE : pass, blue: baseTeam === 'blue' ? BOT_BASELINE : pass });
      const proxyId = proxy ? world.robots.find((x) => x.name === 'Proxy')?.id ?? -1 : -1;
      const first = new Map<number, number>();
      const isBot = (x: { id: number; isBot: boolean }): boolean => x.isBot && x.id !== proxyId;
      for (const x of world.robots) if (isBot(x)) { tally(styleDmg, x.botStyle).n++; tally(skillDmg, x.difficulty).n++; }
      let ticks = 0;
      while (world.mode.phase !== 'ended' && ticks < 60 * 60 * 8) {
        world.step(bots.computeInputs(world));
        ticks++;
        for (const e of world.drainEvents() as SimEvent[]) {
          if (e.type === 'damage' && e.sourceId !== null && e.sourceId !== e.targetId) {
            const src = world.getRobot(e.sourceId);
            const tgt = world.getRobot(e.targetId);
            if (!src || !tgt || src.team === tgt.team) continue;
            const side = S[sideOf(src.team)];
            side.dmg += e.amount;
            if (!e.splash) side.slot[group(e.slot)] += e.amount;
            if (!first.has(src.id)) first.set(src.id, world.time);
            if (isBot(src)) {
              for (const a of [tally(styleDmg, src.botStyle), tally(skillDmg, src.difficulty)]) {
                a.dmg += e.amount;
                if (!e.splash) a.slot[group(e.slot)] += e.amount;
              }
            }
            if (e.targetId === proxyId && !e.splash) proxyTaken[group(e.slot)] += e.amount;
          } else if (e.type === 'moduleDestroyed' && e.slot === 'chassis') {
            const v = world.getRobot(e.robotId);
            if (v) S[sideOf(v.team === 'red' ? 'blue' : 'red')].immob++;
            if (e.robotId === proxyId) proxyImmob++;
          } else if (e.type === 'robotDestroyed') {
            const v = world.getRobot(e.robotId);
            if (v) S[sideOf(v.team)].deaths++;
            if (e.robotId === proxyId) proxyDeaths++;
            const k = e.killerId !== null ? world.getRobot(e.killerId) : undefined;
            if (k && v && k.team !== v.team) {
              S[sideOf(k.team)].kills++;
              if (isBot(k)) { tally(styleDmg, k.botStyle).kills++; tally(skillDmg, k.difficulty).kills++; }
            }
            if (v && isBot(v)) { tally(styleDmg, v.botStyle).deaths++; tally(skillDmg, v.difficulty).deaths++; }
          }
        }
      }
      const w = world.mode.state.winner as Team | 'draw' | null;
      if (!w || w === 'draw') draws++;
      else S[sideOf(w)].wins++;
      for (const [id, tm] of first) {
        const rr = world.getRobot(id);
        if (rr) S[sideOf(rr.team)].firstHit.push(tm);
      }
      n++;
      process.stdout.write('.');
    }
  }
}

const pct = (a: number, b: number): string => `${b > 0 ? ((100 * a) / b).toFixed(0) : '-'}%`.padStart(5);
const med = (a: number[]): string => (a.length ? [...a].sort((x, y) => x - y)[a.length >> 1]!.toFixed(1) : '-');
const slots = (x: Record<SlotGroup, number>): string => {
  const tot = x.chassis + x.body + x.head + x.weapons;
  return `chassis ${pct(x.chassis, tot)} body ${pct(x.body, tot)} head ${pct(x.head, tot)} weapons ${pct(x.weapons, tot)}`;
};
console.log(`\n${n} matches (${modes.join(',')} on ${maps.join(',')}, rank ${rank}, ${size}v${size}, same builds${baseline ? `, ${baseline} without the #84 bot pass` : ''}${passParts.length < Object.keys(BOT_PASS).length ? `, pass parts ${passParts.join('+')}` : ''}) in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
for (const [t, label] of [['red', red], ['blue', blue]] as const) {
  const x = S[t];
  console.log(`${t.padEnd(5)} ${label.padEnd(8)} win ${pct(x.wins, n)} · kills/match ${(x.kills / n).toFixed(1)} · deaths/match ${(x.deaths / n).toFixed(1)} · dmg/match ${(x.dmg / n).toFixed(0)} · immobilised foes/match ${(x.immob / n).toFixed(1)} · first hit med ${med(x.firstHit)} s`);
  console.log(`      direct hits land on: ${slots(x.slot)}`);
}
console.log(`draws ${pct(draws, n)}`);
if (proxy) console.log(`PROXY (Patch, ${proxy}): hits taken on ${slots(proxyTaken)} · chassis lost in ${pct(proxyImmob, n)} of matches · died in ${pct(proxyDeaths, n)}`);
const table = (title: string, m: Map<string, Tally>, order: string[]): void => {
  if (m.size < 2) return;
  console.log(`
${title.padEnd(10)} bots  dmg/bot  kills/bot  deaths/bot  K/D   direct hits land on`);
  for (const k of order) {
    const v = m.get(k);
    if (!v) continue;
    console.log(`${k.padEnd(10)} ${String(v.n).padStart(4)}  ${(v.dmg / v.n).toFixed(0).padStart(7)}  ${(v.kills / v.n).toFixed(2).padStart(9)}  ${(v.deaths / v.n).toFixed(2).padStart(10)}  ${(v.kills / Math.max(1, v.deaths)).toFixed(2)}  ${slots(v.slot)}`);
  }
};
table('style', styleDmg, [...styleDmg.keys()].sort());
table('skill', skillDmg, ['easy', 'normal', 'hard']);
