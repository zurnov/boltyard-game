// Which modules are new between two garage builds, so only those drop onto the robot on the
// platform. Pure (no three, no DOM), tested in tests/garageBuild.test.ts.

import { MAX_WEAPONS, weaponSlot, type ModuleSlot, type RobotBuild } from '../../../shared/types';

/** A module slot, or one of the two device (Q/E) pods on the body. */
export type PreviewSlot = ModuleSlot | 'device0' | 'device1';

/** Slots present in `after` that were missing or different in `before`. */
export function addedSlots(before: RobotBuild | null, after: RobotBuild | null): PreviewSlot[] {
  if (!after) return [];
  const out: PreviewSlot[] = [];
  const changed = (a: unknown, b: unknown): boolean => !!a && JSON.stringify(a) !== JSON.stringify(b ?? null);
  if (changed(after.chassis, before?.chassis)) out.push('chassis');
  if (changed(after.body, before?.body)) out.push('body');
  if (changed(after.head, before?.head)) out.push('head');
  for (let i = 0; i < MAX_WEAPONS; i++) if (changed(after.weapons[i], before?.weapons[i])) out.push(weaponSlot(i));
  for (const i of [0, 1] as const) if (changed(after.devices[i], before?.devices[i])) out.push(`device${i}`);
  return out;
}
