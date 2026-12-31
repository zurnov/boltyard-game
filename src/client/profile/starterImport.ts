// The starter import (issue #37, owner's decision of 2026-11-14): a guest's progress is uploaded
// once, when they create a pilot account, and the server caps it at about two hours of strong
// early play (STARTER_IMPORT_CAP in shared/profile/caps.ts). Pure, run by the server
// (server/accounts.ts) on the uploaded, already repaired profile.
//
// The rule, in order:
//  1. XP at most the cap's XP; the level that gives is the import level.
//  2. Parts that unlock above the import level are not imported (loose, in modules or mounted;
//     a robot loses the piece that holds one, and what hung on it goes to the inventory).
//  3. Upgrades only on parts still owned, at most the import level / 2 (the player-level gate).
//  4. Components at most the cap in all (the largest piles shrink first); part mastery (issue
//     #81) at most the cap's battles and their strong early damage per part, none for parts
//     above the import level; a stored crate at most what a crate can hold.
//  5. Worth — credits plus what was spent beyond the starter kit (parts bought, upgrades paid,
//     platforms bought) — at most the cap: credits go first, then loose parts, dearest first.
//     If the robots and modules alone are worth more, the account starts fresh.
// Stats and achievement claims are kept: forged stats can unlock achievement rewards once,
// which are small (a few thousand credits and XP in all).

import { allParts, COMPONENT_TYPES, findPart, STARTER_INVENTORY } from '../../shared/catalog';
import { levelFromXp, maxUpgradeLevel, robotSlotPrice, upgradeCost, upgradeRequiredPlayerLevel } from '../../shared/economy';
import { CRATE_LIMIT, STARTER_IMPORT_CAP, STRONG_EARLY_BATTLE } from '../../shared/profile/caps';
import * as M from './model';

export interface StarterImport {
  profile: M.ProfileData;
  /** Something was cut to fit the cap. */
  capped: boolean;
}

/** Credits an upgrade to `level` has cost in all. */
function upgradeSpend(partId: string, level: number): number {
  const part = findPart(partId);
  let sum = 0;
  if (part) for (let l = 1; l <= level; l++) sum += upgradeCost(part, l).credits;
  return sum;
}

/** Credits plus what was spent beyond the starter kit. */
export function profileWorth(p: M.ProfileData): number {
  let worth = p.credits;
  for (const part of allParts()) {
    const extra = M.ownership(p, part.id).total - (STARTER_INVENTORY[part.id] ?? 0);
    if (extra > 0) worth += extra * part.price;
  }
  for (const [id, lvl] of Object.entries(p.upgrades)) worth += upgradeSpend(id, lvl);
  for (let n = M.START_ROBOT_SLOTS; n < p.robots.length; n++) worth += robotSlotPrice(n);
  return worth;
}

/** Take parts above `level` out of the profile (step 2). True when anything went. */
function dropLockedParts(p: M.ProfileData, level: number): boolean {
  const locked = (id: string | null | undefined): boolean => !!id && (findPart(id)?.unlockLevel ?? 0) > level;
  let cut = false;
  for (const id of Object.keys(p.inventory)) {
    if (locked(id)) {
      delete p.inventory[id];
      cut = true;
    }
  }
  const before = p.modules.length;
  p.modules = p.modules.filter((m) => !locked(m.housing) && !m.insets.some(locked));
  cut ||= p.modules.length !== before;
  const loose = (id: string | null): void => {
    if (id && !locked(id)) p.inventory[id] = (p.inventory[id] ?? 0) + 1;
  };
  for (const r of p.robots) {
    if (r.chassis && (locked(r.chassis.frame) || locked(r.chassis.engine))) {
      r.chassis = null;
      cut = true;
    }
    if (r.body && (locked(r.body.shell) || r.body.batteries.some(locked))) {
      // The body goes; what hung on it is kept loose (weapons only if allowed, as modules).
      for (const w of r.weapons) if (w && !locked(w.mechanism) && !w.barrels.some(locked)) p.modules.push({ uid: p.nextUid++, kind: 'weapon', housing: w.mechanism, insets: [...w.barrels] });
      loose(r.head);
      r.devices.forEach(loose);
      r.body = null;
      r.head = null;
      r.weapons = [];
      r.devices = [null, null];
      cut = true;
    }
    r.weapons = r.weapons.map((w) => {
      if (w && (locked(w.mechanism) || w.barrels.some(locked))) {
        cut = true;
        return null;
      }
      return w;
    });
    if (locked(r.head)) {
      r.head = null;
      cut = true;
    }
    r.devices = r.devices.map((d) => {
      if (locked(d)) {
        cut = true;
        return null;
      }
      return d;
    });
  }
  return cut;
}

/** The profile a new account starts from when a guest uploads `guest` (already repaired). */
export function capStarterImport(guest: M.ProfileData): StarterImport {
  const cap = STARTER_IMPORT_CAP;
  const p = JSON.parse(JSON.stringify(guest)) as M.ProfileData;
  let capped = false;
  if (p.xp > cap.xp) {
    p.xp = cap.xp;
    capped = true;
  }
  const level = levelFromXp(p.xp);
  if (dropLockedParts(p, level)) capped = true;
  for (const [id, lvl] of Object.entries(p.upgrades)) {
    const most = M.ownsPart(p, id) ? Math.min(maxUpgradeLevel(id), Math.floor(level / upgradeRequiredPlayerLevel(1))) : 0;
    if (lvl <= most) continue;
    capped = true;
    if (most > 0) p.upgrades[id] = most;
    else delete p.upgrades[id];
  }
  let comps = M.totalComponents(p);
  while (comps > cap.components) {
    const t = [...COMPONENT_TYPES].sort((a, b) => p.components[b] - p.components[a])[0]!;
    const cut = Math.min(p.components[t], comps - cap.components);
    p.components[t] -= cut;
    comps -= cut;
    capped = true;
  }
  // Issue #81: part mastery, at most the import's battles and their strong early damage per
  // part; none for a part the import level could not own.
  const mostMastery = { battles: cap.battles, damage: cap.battles * STRONG_EARLY_BATTLE.damage };
  for (const [id, m] of Object.entries(p.mastery)) {
    if ((findPart(id)?.unlockLevel ?? Infinity) > level) {
      delete p.mastery[id];
      capped = true;
    } else if (m.battles > mostMastery.battles || m.damage > mostMastery.damage) {
      p.mastery[id] = { battles: Math.min(m.battles, mostMastery.battles), damage: Math.min(m.damage, mostMastery.damage) };
      capped = true;
    }
  }
  const crate = p.meta.crate;
  if (crate) {
    const n = Object.values(crate.reward.components).reduce((s, x) => s + (x ?? 0), 0);
    if (crate.reward.credits > CRATE_LIMIT.credits || n > CRATE_LIMIT.components) {
      crate.reward.credits = Math.min(crate.reward.credits, CRATE_LIMIT.credits);
      if (n > CRATE_LIMIT.components) crate.reward.components = {};
      capped = true;
    }
  }
  let over = profileWorth(p) - cap.worth;
  if (over > 0) {
    capped = true;
    const cut = Math.min(p.credits, over);
    p.credits -= cut;
    over -= cut;
    // Then loose parts beyond the starter kit, dearest first.
    for (const part of [...allParts()].sort((a, b) => b.price - a.price)) {
      while (over > 0 && (p.inventory[part.id] ?? 0) > 0 && M.ownership(p, part.id).total > (STARTER_INVENTORY[part.id] ?? 0)) {
        p.inventory[part.id]!--;
        if (!p.inventory[part.id]) delete p.inventory[part.id];
        over -= part.price;
      }
    }
    if (profileWorth(p) > cap.worth) {
      const fresh = M.defaultProfile();
      return { profile: { ...fresh, name: p.name, settings: p.settings, pendingBattles: [] }, capped: true };
    }
  }
  return { profile: p, capped };
}
