// Workbench result panel (src/client/ui/workbench/benchRules.ts — pure): the module being made,
// as stat bars compared with the same kind of module on the selected robot.
// Expected values are read off the catalog (Rivet: 8.3 damage, 4/s, 45 m; Zapper: 17.5, 3/s, 45 m; durability (Grip 40 + light barrel 50) × 4).
import { describe, expect, it } from 'vitest';
import * as M from '../src/client/profile/model';
import { moduleBars } from '../src/client/ui/workbench/benchRules';

describe('workbench result panel', () => {
  it('a weapon module is compared with the weapon on the robot', () => {
    const p = M.defaultProfile(); // Patch: two Grip + Rivet weapons
    const v = moduleBars('grip', ['zapper'], p, p.robots[0]);
    expect(v.comparedWith).toBe('Grip + Rivet');
    expect(v.bars.map((b) => [b.label, b.text, b.delta])).toEqual([
      ['DPS', '45.0', { text: '11.8', better: true }],
      ['Damage', '15.0', { text: '6.7', better: true }],
      ['Range', '45 m', { text: 'same', better: null }],
      ['Durability', '360', { text: 'same', better: null }],
    ]);
    const dps = v.bars[0]!;
    expect(dps.fill).toBeGreaterThan(dps.equippedFill!);
    expect(dps.fill).toBeLessThanOrEqual(1);
  });
});
