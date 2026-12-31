// Issue #144 (weapons T5): the crosshair side ticks open with the live spread; exact sides stay
// put; pattern sides show their pellet points.

import { describe, expect, it } from 'vitest';
import { degToPx, sidePatternDeg, sideSpreadDeg } from '../src/client/ui/hud/spreadGap';
import { deg2rad } from '../src/shared/math';
import { loadout, makeArena, place, run, spec, wm } from './helpers';

describe('honest crosshair (issue #144)', () => {
  it('converts a cone angle to screen pixels for the camera FOV', () => {
    // 2° at a 70° vertical FOV on a 720 px tall view: tan 2° / tan 35° x 360 ≈ 17.95 px
    expect(degToPx(2, 70, 720)).toBeCloseTo(17.95, 1);
    expect(degToPx(0, 70, 720)).toBe(0);
  });

  it('an exact side never opens; a Rivet side opens as it blooms and closes again', async () => {
    const w = await makeArena([spec('A', 'red', loadout({ weapons: [wm('grip', 'rivet'), wm('grip', 'zapper')] })), spec('B', 'blue')]);
    place(w, 1, [-30, 0, 20], 90);
    place(w, 2, [40, 0, -30], 0);
    const a = w.getRobot(1)!;
    run(w, 10, { 1: { aimYaw: deg2rad(90) } });
    const idle = sideSpreadDeg(a, 'L');
    run(w, 60, { 1: { fireL: true, fireR: true, aimYaw: deg2rad(90) } });
    expect(sideSpreadDeg(a, 'L')).toBeGreaterThan(idle + 1.5);
    expect(sideSpreadDeg(a, 'R')).toBe(0);
    run(w, 60, { 1: { aimYaw: deg2rad(90) } });
    expect(sideSpreadDeg(a, 'L')).toBeCloseTo(idle, 6);
  });

  it('a Pepper side shows its five pellet points; a Rivet side shows none', async () => {
    const w = await makeArena([spec('A', 'red', loadout({ weapons: [wm('grip', 'pepper'), wm('grip', 'rivet')] })), spec('B', 'blue')]);
    const a = w.getRobot(1)!;
    expect(sidePatternDeg(a, 'L')).toHaveLength(5);
    expect(sidePatternDeg(a, 'R')).toBeNull();
    expect(sideSpreadDeg(a, 'L')).toBe(0);
  });
});
