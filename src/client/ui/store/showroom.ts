// Store "Showroom" rules, kept free of DOM so tests run in Node: the chips, stat bars and buy
// state the store shows for a part. StoreScreen turns these into HTML.

import { allParts, type PartCategory, type PartDef } from '../../../shared/catalog';
import { playerLevel, type ProfileData, type RobotSlotData } from '../../profile/model';
import { equippedOfCategory, familyName, partStats } from '../common/partInfo';
import { fmt } from '../format';

export type ChipEffect = 'good' | 'bad' | 'neutral';

export interface Chip {
  text: string;
  effect: ChipEffect;
  /** Styling hint: a fire type, or energy use. */
  kind?: 'type' | 'energy';
}

const pct = (v: number): string => `${v > 0 ? '+' : '−'}${Math.abs(Math.round(v * 100))}%`;

/** Short facts shown as chips, each marked by whether it helps the robot. */
export function partChips(part: PartDef): Chip[] {
  const chips: Chip[] = [];
  if (part.category === 'mechanism') {
    const m = part.mods;
    if (m.twin) chips.push({ text: 'Two barrels', effect: 'neutral' });
    if (m.damage) chips.push({ text: `Damage ${pct(m.damage)}`, effect: m.damage > 0 ? 'good' : 'bad' });
    if (m.rate) chips.push({ text: `Rate ${pct(m.rate)}`, effect: m.rate > 0 ? 'good' : 'bad' });
    if (m.spread) chips.push({ text: `Spread ${pct(m.spread)}`, effect: m.spread < 0 ? 'good' : 'bad' });
    if (m.exactRange) chips.push({ text: `Range ${pct(m.exactRange)} on exact barrels`, effect: m.exactRange > 0 ? 'good' : 'bad' });
    if (m.projectileSpeed) chips.push({ text: `Projectile speed ${pct(m.projectileSpeed)}`, effect: m.projectileSpeed > 0 ? 'good' : 'bad' });
    if (m.energyPerShot) chips.push({ text: `+${m.energyPerShot} energy/shot`, effect: 'bad' });
  }
  if (part.category === 'frame') chips.push({ text: part.type.charAt(0).toUpperCase() + part.type.slice(1), effect: 'neutral', kind: 'type' });
  if (part.category === 'barrel') {
    chips.push({ text: familyName(part.family), effect: 'neutral', kind: 'type' });
    if (part.energy) chips.push({ text: `${part.energyPerShot} energy/shot`, effect: 'neutral', kind: 'energy' });
    else chips.push({ text: `${fmt(part.ammo)} ammo`, effect: 'neutral' });
  }
  if (part.category === 'engine') {
    const s = part.speedMult - 1;
    const w = part.weightLimitMod;
    if (Math.abs(s) > 1e-9) chips.push({ text: `Speed ${pct(s)}`, effect: s > 0 ? 'good' : 'bad' });
    if (w) chips.push({ text: `Weight limit ${w > 0 ? '+' : '−'}${Math.abs(w)}`, effect: w > 0 ? 'good' : 'bad' });
  }
  return chips;
}

export type BuyState = { kind: 'locked'; level: number } | { kind: 'short'; need: number } | { kind: 'ok'; left: number };

/** Can the player buy this part now, and if not, what is missing. Same rules as buyPart. */
export function buyState(p: ProfileData, part: PartDef): BuyState {
  if (playerLevel(p) < part.unlockLevel) return { kind: 'locked', level: part.unlockLevel };
  if (p.credits < part.price) return { kind: 'short', need: part.price - p.credits };
  return { kind: 'ok', left: p.credits - part.price };
}

/** Stats drawn as bars in the store, per category; the rest are listed as plain facts. */
const BAR_STATS: Record<PartCategory, string[]> = {
  frame: ['Durability', 'Top speed', 'Weight limit'],
  engine: [],
  shell: ['Durability'],
  battery: ['Capacity', 'Regen'],
  head: ['Durability'],
  mechanism: ['Durability'],
  barrel: ['DPS', 'Damage', 'Range'],
  device: [],
};

export interface StatBar {
  label: string;
  text: string;
  /** 0..1 against the best part of the category (level 0). */
  fill: number;
  /** Where the compared (equipped) part sits on the same scale. */
  equippedFill?: number;
  /** Difference to the compared part; better = null when equal. */
  delta?: { text: string; better: boolean | null };
}

export interface StatView {
  bars: StatBar[];
  /** Name of the equipped part the bars compare with. */
  comparedWith?: string;
  /** Remaining stats as plain label/value pairs. */
  facts: { label: string; text: string }[];
}

/** A difference smaller than this reads as "same" (stats are shown to one decimal). */
const SAME = 0.05;

/** Stat labels the chips already show, so they are not repeated as facts. */
const CHIP_STAT_LABELS = new Set(['Type', 'Modifiers', 'Ammo', 'Energy/shot', 'Speed']);

const best = new Map<string, number>();
function bestOf(cat: PartCategory, label: string): number {
  const key = `${cat}|${label}`;
  let v = best.get(key);
  if (v === undefined) {
    v = Math.max(...allParts().filter((x) => x.category === cat).map((x) => partStats(x).find((s) => s.label === label)?.value ?? 0));
    best.set(key, v);
  }
  return v;
}

/** What the store's side panel shows for a part's stats, compared with the first part of
 *  the same category on `robot` (other than this part itself), like the tooltips do. */
export function statBars(part: PartDef, p: ProfileData, robot?: RobotSlotData): StatView {
  const level = (id: string): number => p.upgrades[id] ?? 0;
  const lines = partStats(part, level(part.id));
  const cmpId = equippedOfCategory(robot, part.category).find((id) => id !== part.id);
  const cmpPart = cmpId ? allParts().find((x) => x.id === cmpId) : undefined;
  const cmp = cmpPart ? partStats(cmpPart, level(cmpPart.id)) : undefined;
  const bars = BAR_STATS[part.category].flatMap((label): StatBar[] => {
    const s = lines.find((l) => l.label === label);
    if (!s || s.value === undefined) return [];
    const max = bestOf(part.category, label);
    const bar: StatBar = { label, text: s.text, fill: Math.min(1, s.value / max) };
    const c = cmp?.find((l) => l.label === label);
    if (c && c.value !== undefined) {
      const diff = s.value - c.value;
      bar.equippedFill = Math.min(1, c.value / max);
      bar.delta =
        Math.abs(diff) < SAME
          ? { text: 'same', better: null }
          : { text: Math.abs(diff).toLocaleString('en-US', { maximumFractionDigits: 1 }), better: s.better === 'down' ? diff < 0 : diff > 0 };
    }
    return [bar];
  });
  const facts = lines
    .filter((l) => !BAR_STATS[part.category].includes(l.label) && !CHIP_STAT_LABELS.has(l.label) && !(part.category === 'engine' && l.label === 'Weight limit'))
    .map(({ label, text }) => ({ label, text }));
  return { bars, comparedWith: cmpPart?.name, facts };
}
