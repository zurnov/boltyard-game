// Part descriptions for tiles and tooltips: stat lines (with upgrade level applied),
// comparisons against what the selected robot has equipped, class dots, category names.

import { findPart, getBarrel, getMechanism, type PartCategory, type PartDef } from '../../../shared/catalog';
import { DEVICE_BODY_BONUS, DURABILITY_SCALE } from '../../../shared/constants';
import { deviceCooldownMult, sellPrice, upgradeMult } from '../../../shared/economy';
import { resolveWeapon } from '../../../shared/loadout';
import { CLASS_NAME, moduleName, type ProfileData, type RobotSlotData } from '../../profile/model';
import { esc, fmt } from '../format';

export const CATEGORY_NAME: Record<PartCategory, string> = {
  frame: 'Frame',
  engine: 'Engine',
  shell: 'Shell',
  battery: 'Battery',
  head: 'Head',
  mechanism: 'Mechanism',
  barrel: 'Barrel',
  device: 'Device',
};

export const CATEGORY_ROLE: Record<PartCategory, string> = {
  frame: 'Housing of a chassis module',
  engine: 'Inset of a chassis module',
  shell: 'Housing of a body module',
  battery: 'Inset of a body module',
  head: 'Single piece — mounts straight on a body',
  mechanism: 'Housing of a weapon module',
  barrel: 'Inset of a weapon module',
  device: 'Single piece — 2 slots on every body',
};

const FAMILY_NAME: Record<string, string> = {
  rapid: 'Rapid fire',
  precision: 'Precision',
  pellets: 'Scatter',
  projectile: 'Projectile',
  aoe: 'Explosive',
  cone: 'Cone',
  penetrating: 'Penetrating',
};

/** Display name of a barrel family ("Rapid fire"; unnamed families are capitalised). */
export function familyName(family: string): string {
  return FAMILY_NAME[family] ?? family.charAt(0).toUpperCase() + family.slice(1);
}

export function dots(cls: 'L' | 'M' | 'H' | undefined): string {
  if (!cls) return '';
  const n = cls === 'L' ? 1 : cls === 'M' ? 2 : 3;
  return `<span class="by-dots" title="${CLASS_NAME[cls]}">${'●'.repeat(n)}${'○'.repeat(3 - n)}</span>`;
}

export function partClass(p: PartDef): 'L' | 'M' | 'H' | undefined {
  return 'cls' in p ? p.cls : undefined;
}

export interface StatLine {
  label: string;
  text: string;
  /** Numeric value for comparisons; undefined = not comparable. */
  value?: number;
  /** Which direction is better. */
  better?: 'up' | 'down';
}

/** Stat lines for a part at an upgrade level (durability shown after DURABILITY_SCALE). */
export function partStats(p: PartDef, level = 0): StatLine[] {
  const um = upgradeMult(level);
  const dur = (d: number): StatLine => ({ label: 'Durability', text: fmt(d * DURABILITY_SCALE), value: d * DURABILITY_SCALE, better: 'up' });
  const weight = (w: number): StatLine => ({ label: 'Weight', text: fmt(w), value: w, better: 'down' });
  switch (p.category) {
    case 'frame':
      return [
        dur(p.durability * um),
        { label: 'Top speed', text: `${fmt(p.speed, 1)} m/s`, value: p.speed, better: 'up' },
        { label: 'Weight limit', text: fmt(p.weightLimit), value: p.weightLimit, better: 'up' },
        { label: 'Terrain', text: `${Math.round(p.terrain * 100)}%`, value: p.terrain, better: 'up' },
        { label: 'Turn rate', text: `${p.turnRate}°/s`, value: p.turnRate, better: 'up' },
        { label: 'Type', text: p.type },
      ];
    case 'engine':
      return [
        { label: 'Speed', text: p.speedMult === 1 ? '±0%' : `${p.speedMult > 1 ? '+' : ''}${Math.round((p.speedMult - 1) * 100)}%`, value: p.speedMult, better: 'up' },
        { label: 'Weight limit', text: p.weightLimitMod === 0 ? '±0' : `${p.weightLimitMod > 0 ? '+' : ''}${p.weightLimitMod}`, value: p.weightLimitMod, better: 'up' },
      ];
    case 'shell':
      return [
        dur(p.durability * um),
        weight(p.weight),
        { label: 'Arms', text: String(p.arms), value: p.arms, better: 'up' },
        { label: 'Battery slots', text: String(p.batterySlots), value: p.batterySlots, better: 'up' },
      ];
    case 'battery':
      return [
        { label: 'Capacity', text: fmt(p.capacity * um), value: p.capacity * um, better: 'up' },
        { label: 'Regen', text: `${fmt(p.regen * um, 1)}/s`, value: p.regen * um, better: 'up' },
        weight(p.weight),
      ];
    case 'head':
      return [dur(p.durability * um), weight(p.weight)];
    case 'mechanism': {
      const m = p.mods;
      const pct = (v: number | undefined): string => (v ? `${v > 0 ? '+' : ''}${Math.round(v * 100)}%` : '');
      const mods = [
        m.damage ? `damage ${pct(m.damage)}` : '',
        m.rate ? `rate ${pct(m.rate)}` : '',
        m.spread ? `spread ${pct(m.spread)}` : '',
        m.exactRange ? `range ${pct(m.exactRange)} on an exact barrel` : '',
        m.projectileSpeed ? `projectile speed ${pct(m.projectileSpeed)}` : '',
        m.energyPerShot ? `+${m.energyPerShot} energy/shot` : '',
      ].filter(Boolean);
      return [dur(p.durability * um), weight(p.weight), { label: 'Modifiers', text: mods.length ? mods.join(', ') : 'none' }];
    }
    case 'barrel': {
      const dmg = p.damage * um;
      const shots = (p.pellets ?? 1) * (p.rockets ?? 1);
      const dps = (dmg * shots + (p.splashDamage ?? 0) * um * (p.rockets ?? 1)) * p.rate;
      return [
        { label: 'Type', text: `${FAMILY_NAME[p.family] ?? p.family}${p.energy ? ' · energy' : ''}` },
        { label: 'Damage', text: `${fmt(dmg, 1)}${shots > 1 ? ` ×${shots}` : ''}${p.splashDamage ? ` + ${fmt(p.splashDamage * um, 1)} splash` : ''}`, value: dmg * shots, better: 'up' },
        { label: 'DPS', text: fmt(dps, 1), value: dps, better: 'up' },
        { label: 'Rate', text: `${fmt(p.rate, 1)}/s`, value: p.rate, better: 'up' },
        { label: 'Range', text: `${p.range} m`, value: p.range, better: 'up' },
        p.energy
          ? { label: 'Energy/shot', text: String(p.energyPerShot), value: p.energyPerShot, better: 'down' }
          : { label: 'Ammo', text: `${p.ammo} per battle`, value: p.ammo, better: 'up' },
        { label: 'Spread', text: p.family === 'cone' ? `${p.coneHalfAngleDeg}° cone` : p.pattern ? 'fixed pattern' : p.bloom ? `${p.bloom.base}–${p.bloom.max}°` : p.spreadDeg === 0 ? 'exact' : `${p.spreadDeg}°`, value: p.family === 'cone' || p.pattern ? undefined : p.spreadDeg, better: 'down' },
        weight(p.weight),
      ];
    }
    case 'device': {
      const cd = p.cooldown * deviceCooldownMult(level);
      return [
        { label: 'Energy', text: String(p.energy), value: p.energy, better: 'down' },
        { label: 'Cooldown', text: `${fmt(cd, 1)} s`, value: cd, better: 'down' },
        { label: 'Body durability', text: `+${DEVICE_BODY_BONUS * DURABILITY_SCALE}` },
        weight(p.weight),
      ];
    }
  }
}

/** Parts of the same category currently on a robot (to compare against). */
export function equippedOfCategory(r: RobotSlotData | undefined, cat: PartCategory): string[] {
  if (!r) return [];
  const ids: string[] = [];
  if (cat === 'frame' && r.chassis) ids.push(r.chassis.frame);
  if (cat === 'engine' && r.chassis) ids.push(r.chassis.engine);
  if (cat === 'shell' && r.body) ids.push(r.body.shell);
  if (cat === 'battery' && r.body) ids.push(...r.body.batteries);
  if (cat === 'head' && r.head) ids.push(r.head);
  for (const w of r.weapons) {
    if (!w) continue;
    if (cat === 'mechanism') ids.push(w.mechanism);
    if (cat === 'barrel') ids.push(...w.barrels);
  }
  if (cat === 'device') for (const d of r.devices) if (d) ids.push(d);
  return [...new Set(ids)];
}

function statTable(lines: StatLine[], cmp?: StatLine[]): string {
  return `<div class="g-tip__stats">${lines
    .map((l) => {
      let delta = '';
      const c = cmp?.find((x) => x.label === l.label);
      if (c && l.value !== undefined && c.value !== undefined && Math.abs(l.value - c.value) > 1e-6) {
        const up = l.value > c.value;
        const good = (l.better === 'up') === up;
        delta = ` <span class="${good ? 'g-good' : 'g-bad'}">${up ? '▲' : '▼'}</span>`;
      }
      return `<div class="by-stat"><span class="by-stat__label">${esc(l.label)}</span><span class="by-stat__value">${esc(l.text)}${delta}</span></div>`;
    })
    .join('')}</div>`;
}

/** Tooltip body for a part, with ▲/▼ against the first equipped part of the same category. */
export function partTipHtml(partId: string, p: ProfileData, robot?: RobotSlotData, extra = ''): string {
  const part = findPart(partId);
  if (!part) return '';
  const lvl = p.upgrades[partId] ?? 0;
  const eq = equippedOfCategory(robot, part.category).filter((id) => id !== partId);
  const cmpId = eq[0];
  const cmp = cmpId ? partStats(findPart(cmpId)!, p.upgrades[cmpId] ?? 0) : undefined;
  return `
    <div class="g-tip__head"><b>${esc(part.name)}</b> ${dots(partClass(part))}${lvl ? ` <span class="by-chip">Lv ${lvl}</span>` : ''}</div>
    <div class="by-sub">${esc(CATEGORY_NAME[part.category])} · ${esc(CATEGORY_ROLE[part.category])}</div>
    <div class="g-tip__desc">${esc(part.description)}</div>
    ${statTable(partStats(part, lvl), cmp)}
    ${cmpId ? `<div class="by-sub">▲▼ compared with your ${esc(findPart(cmpId)!.name)}</div>` : ''}
    <div class="by-sub">Store ⛁${fmt(part.price)} · sells for ⛁${fmt(sellPrice(partId))}</div>
    ${extra}`;
}

/** Stat lines for an assembled module. */
export function moduleStats(housing: string, insets: string[], p: ProfileData): StatLine[] {
  const part = findPart(housing);
  if (!part) return [];
  const lvl = (id: string): number => p.upgrades[id] ?? 0;
  const dur = part.durability * upgradeMult(lvl(housing)) * DURABILITY_SCALE;
  if (part.category === 'mechanism' && insets[0]) {
    const w = resolveWeapon({ mechanism: housing, barrels: insets }, 0, p.upgrades);
    return [
      { label: 'Durability', text: fmt(w.durability), value: w.durability, better: 'up' },
      { label: 'DPS', text: fmt(w.dps, 1), value: w.dps, better: 'up' },
      { label: 'Damage', text: fmt(w.damage, 1), value: w.damage, better: 'up' },
      { label: 'Rate', text: `${fmt(w.rate, 2)}/s`, value: w.rate, better: 'up' },
      { label: 'Range', text: `${w.range} m`, value: w.range, better: 'up' },
      w.energy || w.maxAmmo === 0
        ? { label: 'Energy/shot', text: String(w.energyPerShot), value: w.energyPerShot, better: 'down' }
        : { label: 'Ammo', text: String(w.maxAmmo), value: w.maxAmmo, better: 'up' },
      { label: 'Weight', text: fmt(getMechanism(housing).weight + getBarrel(insets[0]).weight), better: 'down' },
    ];
  }
  if (part.category === 'frame') {
    const e = insets[0] ? findPart(insets[0]) : undefined;
    const sm = e && e.category === 'engine' ? e.speedMult : 1;
    const wl = e && e.category === 'engine' ? e.weightLimitMod : 0;
    return [
      { label: 'Durability', text: fmt(dur), value: dur, better: 'up' },
      { label: 'Top speed', text: `${fmt(part.speed * sm, 1)} m/s`, value: part.speed * sm, better: 'up' },
      { label: 'Weight limit', text: fmt(part.weightLimit + wl), value: part.weightLimit + wl, better: 'up' },
      { label: 'Type', text: `${CLASS_NAME[part.cls]} ${part.type}` },
    ];
  }
  if (part.category === 'shell') {
    let cap = 0;
    let regen = 0;
    for (const b of insets) {
      const d = findPart(b);
      if (d?.category === 'battery') {
        cap += d.capacity * upgradeMult(lvl(b));
        regen += d.regen * upgradeMult(lvl(b));
      }
    }
    return [
      { label: 'Durability', text: fmt(dur), value: dur, better: 'up' },
      { label: 'Energy', text: fmt(cap), value: cap, better: 'up' },
      { label: 'Regen', text: `${fmt(regen, 1)}/s`, value: regen, better: 'up' },
      { label: 'Arms', text: String(part.arms) },
      { label: 'Weight', text: fmt(part.weight + insets.length * 10), better: 'down' },
    ];
  }
  return partStats(part, lvl(housing));
}

export function moduleTipHtml(housing: string, insets: string[], p: ProfileData, extra = ''): string {
  return `
    <div class="g-tip__head"><b>${esc(moduleName(housing, insets))}</b> ${dots(partClass(findPart(housing)!))}</div>
    <div class="by-sub">Module = housing + inset${insets.length > 1 ? 's' : ''}</div>
    ${statTable(moduleStats(housing, insets, p))}
    ${extra}`;
}

export function statRowsHtml(lines: StatLine[]): string {
  return statTable(lines);
}
