// Issue #90: the look engine on terrain. The ground height dressing stands things on
// (analysis.ts groundAt) reads the terrain, and the large-map rules (dressing/large/plan.ts
// classify) measure a piece from the ground under it on a terrain map, not from y = 0: a block
// sunk into a hillside reads by the part that shows, a slab on a shelf is a deck.

import { describe, expect, it } from 'vitest';
import { classify, layoutOf } from '../src/client/render/world/dressing/large/plan';
import { TERRAINLAB } from '../src/shared/maps/terrainlab';
import { bakeTerrain, terrainHeightAt } from '../src/shared/maps/terrain';
import { block, span } from '../src/shared/maps/kit';
import type { MapDef } from '../src/shared/maps/types';

// analysis.ts reaches DOM code (textures): loaded at run time so the node tsconfig does not typecheck it
const analysisPath = '../src/client/render/world/analysis.ts';
type Analysis = { readonly __analysis: true };
const { analyzeMap, groundAt } = (await import(/* @vite-ignore */ analysisPath)) as { analyzeMap(m: MapDef): Analysis; groundAt(a: Analysis, x: number, z: number): number };

/** Terrain Lab's ground (the collider's surface). */
const lab = bakeTerrain(TERRAINLAB.terrain!);
const terrainLabHeight = (x: number, z: number): number => terrainHeightAt(lab, x, z);

describe('groundAt on terrain', () => {
  const a = analyzeMap(TERRAINLAB);

  it('is the terrain where nothing stands on it', () => {
    expect(groundAt(a, 0, 0)).toBeCloseTo(5, 2); // mesa top
    expect(groundAt(a, 0, -28)).toBeCloseTo(6, 2); // hill plateau
    expect(groundAt(a, -36, -2)).toBeCloseTo(terrainLabHeight(-36, -2), 2); // bottom of the hollow, below 0
    expect(groundAt(a, -36, -2)).toBeLessThan(-2);
    expect(groundAt(a, 10, 14)).toBeCloseTo(terrainLabHeight(10, 14), 1);
  });

  it('is the top of a deck standing on the terrain', () => {
    expect(groundAt(a, -35, 34)).toBeCloseTo(10, 5); // the shelf deck
    expect(groundAt(a, 48, -28)).toBeCloseTo(5, 5); // the east deck
  });

  it('is unchanged on a map without terrain', () => {
    const flat = analyzeMap({ ...TERRAINLAB, terrain: undefined, primitives: [span(-60, 60, -40, 40, 1, 'floor', -1), block(0, 0, 4, 4, 2, 'cover')] } as MapDef);
    expect(groundAt(flat, 10, 10)).toBe(0);
    expect(groundAt(flat, 0, 0)).toBe(2);
  });
});

describe('classify on terrain', () => {
  const info = layoutOf(TERRAINLAB);
  const piece = (pred: (p: MapDef['primitives'][number]) => boolean) => {
    const p = TERRAINLAB.primitives.find(pred);
    if (!p) throw new Error('piece not found');
    return classify(p, info);
  };

  it('does not take ground points on the terrain for floor levels', () => {
    // the east deck's top (5 m: a pick-up and the lift's top stop) is the only built level
    expect(info.levels).toEqual([5]);
  });

  it('reads low cover sunk into the ground by the part that shows', () => {
    expect(piece((p) => p.material === 'cover')).toEqual({ role: 'cover', team: null, level: 'street' });
  });

  it('calls a slab 1 m over the shelf a deck at ground level, and a 4 m deck with a lift a roof', () => {
    expect(piece((p) => p.material === 'platform' && p.pos[1] > 8)).toEqual({ role: 'deck', team: null, level: 'street' });
    expect(piece((p) => p.material === 'platform' && p.pos[1] < 8)).toEqual({ role: 'roof', team: null, level: 'upper' });
  });

  it('keeps the arena wall and draped decals as they are', () => {
    expect(piece((p) => p.material === 'wall').role).toBe('perimeter');
    expect(piece((p) => !!p.drape).role).toBe('decal');
  });
});
