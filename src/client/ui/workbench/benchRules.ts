// Workbench rules, kept free of DOM so tests run in Node: the result panel's stat bars for the
// module being made. Workbench turns these into HTML.

import { allParts } from '../../../shared/catalog';
import * as M from '../../profile/model';
import type { ProfileData, RobotSlotData } from '../../profile/model';
import { moduleStats } from '../common/partInfo';
import type { StatBar, StatView } from '../store/showroom';

type Kind = M.ModuleKind;

/** Stats drawn as bars per module kind; the rest are listed as plain facts. */
const BAR_STATS: Record<Kind, string[]> = {
  weapon: ['DPS', 'Damage', 'Range', 'Durability'],
  chassis: ['Durability', 'Top speed', 'Weight limit'],
  body: ['Durability', 'Energy', 'Regen'],
};

/** A difference smaller than this reads as "same" (stats are shown to one decimal). */
const SAME = 0.05;

// moduleStats only reads `upgrades`, so a bare object stands in for a profile with none.
const NO_UPGRADES = { upgrades: {} } as unknown as ProfileData;
const maxCache = new Map<string, number>();

/** The highest value `label` reaches on any module of this kind (every housing with every
 *  inset that fits, all sockets filled, no upgrades). */
function catalogMax(kind: Kind, label: string): number {
  const key = `${kind}|${label}`;
  let v = maxCache.get(key);
  if (v === undefined) {
    v = 0;
    const insets = allParts().filter((x) => x.category === M.INSET_CATEGORY[kind]);
    for (const h of allParts().filter((x) => x.category === M.HOUSING_CATEGORY[kind])) {
      const sockets = M.insetSlots(h.id).max;
      for (const i of insets) {
        if (!M.insetFits(h.id, i.id).ok) continue;
        const s = moduleStats(h.id, Array<string>(sockets).fill(i.id), NO_UPGRADES).find((l) => l.label === label);
        if (s?.value !== undefined) v = Math.max(v, s.value);
      }
    }
    maxCache.set(key, v);
  }
  return v;
}

/** The module of this kind on the robot, as housing + insets. */
function equippedModule(robot: RobotSlotData | undefined, kind: Kind): { housing: string; insets: string[] } | null {
  if (!robot) return null;
  if (kind === 'chassis') return robot.chassis ? { housing: robot.chassis.frame, insets: [robot.chassis.engine] } : null;
  if (kind === 'body') return robot.body ? { housing: robot.body.shell, insets: robot.body.batteries } : null;
  const w = robot.weapons.find((x) => x);
  return w ? { housing: w.mechanism, insets: w.barrels } : null;
}

/** What the Workbench result panel shows for the module being made, compared with the module
 *  of the same kind on `robot` (its first weapon for weapons). */
export function moduleBars(housing: string, insets: string[], p: ProfileData, robot?: RobotSlotData): StatView {
  const kind = M.moduleKindOf(housing);
  if (!kind) return { bars: [], facts: [] };
  const lines = moduleStats(housing, insets, p);
  const eq = equippedModule(robot, kind);
  const cmp = eq ? moduleStats(eq.housing, eq.insets, p) : undefined;
  const bars = BAR_STATS[kind].flatMap((label): StatBar[] => {
    const s = lines.find((l) => l.label === label);
    if (!s || s.value === undefined) return [];
    const max = catalogMax(kind, label) || s.value || 1;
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
  const facts = lines.filter((l) => !BAR_STATS[kind].includes(l.label)).map(({ label, text }) => ({ label, text }));
  return { bars, comparedWith: eq ? M.moduleName(eq.housing, eq.insets) : undefined, facts };
}
