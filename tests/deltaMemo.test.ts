// Issue #131: one snapshot's per-team views share most of their subtrees, so their deltas share
// the work: diffViews gives exactly diff's patch, reusing what another view's diff already found.

import { describe, expect, it } from 'vitest';
import { applyPatch, diff, diffViews, newDiffMemo } from '../src/shared/net/delta';

describe('diffViews (issue #131)', () => {
  it("gives exactly diff's patch for two views that share subtrees, and reuses the shared children's diffs", () => {
    const modeA = { phase: 'active', score: { red: 1, blue: 0 } };
    const modeB = { phase: 'active', score: { red: 2, blue: 0 } };
    const robotsA = [{ id: 1, pos: [0, 0, 0] }];
    const robotsB = [{ id: 1, pos: [1, 0, 0] }];
    const prevRed = { tick: 3, mode: modeA, robots: robotsA, devices: [{ id: 9, pos: [0, -1000, 0] }], gone: 1 };
    const prevBlue = { tick: 3, mode: modeA, robots: robotsA, devices: [{ id: 9, pos: [5, 0, 5] }], gone: 1 };
    const red = { tick: 6, mode: modeB, robots: robotsB, devices: [{ id: 9, pos: [0, -1000, 0] }], added: true };
    const blue = { tick: 6, mode: modeB, robots: robotsB, devices: [{ id: 9, pos: [5, 0, 5] }], added: true };
    const memo = newDiffMemo();
    const r = diffViews(prevRed, red, memo);
    const b = diffViews(prevBlue, blue, memo);
    expect(r).toEqual(diff(prevRed, red));
    expect(b).toEqual(diff(prevBlue, blue));
    expect(applyPatch(prevBlue, b!)).toEqual(blue);
    // the shared children were diffed once: the same patch object in both
    expect((b as { o: Record<string, unknown> }).o['mode']).toBe((r as { o: Record<string, unknown> }).o['mode']);
    expect(diffViews(red, red, memo)).toBeUndefined();
  });
});
