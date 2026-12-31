// Map thumbnails (lobby and Custom battle pickers): the pure plan that turns a MapDef into the
// shapes a 2D canvas draws. Expected values are worked out by hand from the rules written in
// src/client/ui/maps/thumbPlan.ts (2 m margin round the bounds, +Z drawn up, lighter with
// height up to half-white at 14 m, darker below ground down to half-black at -8 m, tall thin
// solids darkened 45 %, painter's order by top height).

import { describe, expect, it } from 'vitest';
import { getMap, type MapDef, type MapPrimitive } from '../src/shared/maps';
import { convexPiece, prism, span } from '../src/shared/maps/kit';
import { customMapItems, lobbyMapItems } from '../src/client/ui/maps/mapItems';
import { thumbShapes, type ThumbShape } from '../src/client/ui/maps/thumbPlan';

const GREY = '#808080';

/** A 20 x 10 m map; every material is mid grey so the shading is easy to work out by hand. */
function tinyMap(primitives: MapPrimitive[], extra: Partial<MapDef> = {}): MapDef {
  const p = { red: [-8, 0, 0] as [number, number, number], blue: [8, 0, 0] as [number, number, number] };
  return {
    id: 'tiny',
    name: 'Tiny',
    theme: 'test',
    bounds: { minX: -10, maxX: 10, minZ: -5, maxZ: 5 },
    primitives,
    spawns: { red: [p.red], blue: [p.blue] },
    spawnYaw: { red: 90, blue: -90 },
    bases: p,
    batteries: p,
    bombSpawns: p,
    bombTargets: p,
    pickups: [],
    palette: {
      sky: '#000000',
      fog: '#000000',
      fogNear: 1,
      fogFar: 2,
      ambient: '#000000',
      hemiGround: '#000000',
      sun: '#ffffff',
      sunIntensity: 1,
      sunDir: [0, 1, 0],
      materials: { floor: GREY, deck: GREY, pit: GREY, wall: GREY, ramp: GREY },
    },
    ...extra,
  };
}

/** Rounds every number to 2 decimals so float noise does not matter. */
function rounded(shapes: ThumbShape[]): unknown[] {
  return JSON.parse(JSON.stringify(shapes, (_k, v) => (typeof v === 'number' ? Math.round(v * 100) / 100 : v)));
}

describe('map thumbnail plan', () => {
  // View: x -12..12, z -7..7 (24 x 14 m). Picture 240 x 70 → scale min(10, 5) = 5 px/m, drawn
  // 120 px wide, centred: px(x) = 60 + (x + 12) * 5, py(z) = (7 - z) * 5.
  it('draws boxes lowest first, shaded by height, fitted with the aspect kept', () => {
    const map = tinyMap([
      { kind: 'box', pos: [6, 3.5, 0], size: [4, 7, 2], material: 'deck' }, // top 7, 7 m tall
      { kind: 'box', pos: [0, -0.5, 0], size: [20, 1, 10], material: 'floor' }, // top 0
      { kind: 'box', pos: [-6, -6.5, 0], size: [4, 1, 4], material: 'pit' }, // top -6
      { kind: 'box', pos: [0, 4, 4.5], size: [20, 8, 1], material: 'wall' }, // top 8, 1 m thin
    ]);
    const geometry = rounded(thumbShapes(map, 240, 70)).filter((s) => (s as ThumbShape).t === 'poly');
    expect(geometry).toEqual([
      // pit: x -8..-4 → 80..100, z -2..2 → 45..25; 37.5 % toward black: 128 * 0.625 = 80 = 0x50
      { t: 'poly', pts: [80, 45, 100, 45, 100, 25, 80, 25], fill: '#505050' },
      // floor slab: x -10..10 → 70..170, z -5..5 → 60..10; ground level keeps its colour
      { t: 'poly', pts: [70, 60, 170, 60, 170, 10, 70, 10], fill: '#808080' },
      // deck: its shadow first (7 m * 5 px/m * 0.2 = 7 px down-right), then the deck,
      // 25 % toward white: 128 + 0.25 * 127 = 159.75 → 160 = 0xa0
      { t: 'poly', pts: [147, 47, 167, 47, 167, 37, 147, 37], fill: 'rgba(0,0,0,0.3)' },
      { t: 'poly', pts: [140, 40, 160, 40, 160, 30, 140, 30], fill: '#a0a0a0' },
      // wall (a thin tall solid): shadow 8 * 5 * 0.2 = 8 px, then darkened 45 %: 128 * 0.55 = 70.4 → 0x46
      // z 4..5 → 15..10
      { t: 'poly', pts: [78, 23, 178, 23, 178, 18, 78, 18], fill: 'rgba(0,0,0,0.3)' },
      { t: 'poly', pts: [70, 15, 170, 15, 170, 10, 70, 10], fill: '#464646' },
    ]);
  });

  it('draws a ramp as a gradient from its low end to its high end, without a shadow', () => {
    // Ramp 2 m wide, 7 m high, 6 m long, centred at x -2, z -3, rising toward +Z: low end z -6,
    // high end z 0. Footprint x -3..-1 → 105..115, z -6..0 → 65..35; low-end centre (-2, -6) →
    // (110, 65), high-end centre (-2, 0) → (110, 35). Colours: ground grey, then 7 m = #a0a0a0.
    const map = tinyMap([{ kind: 'ramp', pos: [-2, 3.5, -3], size: [2, 7, 6], material: 'ramp' }]);
    const shapes = rounded(thumbShapes(map, 240, 70)).filter((s) => (s as ThumbShape).t === 'poly');
    expect(shapes).toEqual([{ t: 'poly', pts: [105, 65, 115, 65, 115, 35, 105, 35], fill: '#808080', grad: [110, 65, 110, 35, '#808080', '#a0a0a0'] }]);
  });

  it('draws a prism by its outline, and a thin diagonal prism wall darkened like a wall (issue #93)', () => {
    // Triangle (0, 0), (4, 0), (0, 4), 0.2 m high (no shadow): (120, 35), (140, 35), (120, 15).
    const tri = rounded(thumbShapes(tinyMap([prism([[0, 0], [4, 0], [0, 4]], 0.2, 'floor')]), 240, 70))[0] as { pts: number[] };
    const corners = [0, 2, 4].map((i) => `${tri.pts[i]},${tri.pts[i + 1]}`).sort();
    expect(corners).toEqual(['120,15', '120,35', '140,35']);
    // a 0.6 m thick wall on the diagonal, 3 m tall, gets the same fill as a 0.6 m box wall
    const diag = prism([[-6, -3], [-2, 1], [-1.58, 0.58], [-5.58, -3.42]], 3, 'wall');
    const box = span(4, 4.6, -2, 2, 3, 'wall');
    const fills = rounded(thumbShapes(tinyMap([diag, box]), 240, 70)).filter((s) => (s as { fill: string }).fill !== 'rgba(0,0,0,0.3)').slice(0, 2) as { fill: string }[];
    expect(fills[0]!.fill).toBe(fills[1]!.fill);
  });

  it('draws a convex piece by the outline of its hull seen from above (issue #93)', () => {
    // a bank whose hull spans x 0..4, z 0..2 on the ground and rises to a ridge at z 2: its plan is
    // the rectangle (120, 35), (140, 35), (140, 25), (120, 25)
    const bank = convexPiece([[0, 0, 0], [4, 0, 0], [0, 0, 2], [4, 0, 2], [0, 0.2, 2], [4, 0.2, 2]], 'floor');
    const shape = rounded(thumbShapes(tinyMap([bank]), 240, 70))[0] as { pts: number[] };
    const corners = [0, 2, 4, 6].map((i) => `${shape.pts[i]},${shape.pts[i + 1]}`).sort();
    expect(corners).toEqual(['120,25', '120,35', '140,25', '140,35']);
    expect(shape.pts).toHaveLength(8);
  });

  it('turns a ramp with its rotation: rotY 90 rises toward +X', () => {
    // Same ramp turned 90 degrees at x 0, z 0: local +Z faces +X, so the low end is x -3, the
    // high end x 3: (60 + 9 * 5, 35) = (105, 35) → (60 + 15 * 5, 35) = (135, 35).
    const map = tinyMap([{ kind: 'ramp', pos: [0, 3.5, 0], size: [2, 7, 6], rotY: 90, material: 'ramp' }]);
    const [ramp] = rounded(thumbShapes(map, 240, 70)) as { grad: unknown[] }[];
    expect(ramp!.grad).toEqual([105, 35, 135, 35, '#808080', '#a0a0a0']);
  });

  it('draws a cylinder as a circle with its shadow', () => {
    // Pillar 4 m across, 4 m tall at the centre → (120, 35), radius 2 * 5 = 10. Shadow
    // 4 * 5 * 0.2 = 4 px. Top 4 m: 4 / 14 * 0.5 = 0.143 toward white: 128 + 18.1 = 146 = 0x92.
    const map = tinyMap([{ kind: 'cylinder', pos: [0, 2, 0], size: [4, 4, 4], material: 'wall' }]);
    // (the two base rings follow; they are checked below)
    expect(rounded(thumbShapes(map, 240, 70)).slice(0, 2)).toEqual([
      { t: 'circle', x: 124, y: 39, r: 10, fill: 'rgba(0,0,0,0.3)' },
      { t: 'circle', x: 120, y: 35, r: 10, fill: '#929292' },
    ]);
  });

  it('marks a lift at its top stop, over the floor it reaches', () => {
    // Lift platform 4 x 4 m at x 8, z -3 rising 7 m: x 6..10 → 150..170, z -5..-1 → 60..40.
    // It is drawn after the 7 m deck (same top, lifts go last) in lift yellow with a dark edge.
    const map = tinyMap([{ kind: 'box', pos: [8, 3.5, 3], size: [4, 7, 2], material: 'deck' }], {
      elevators: [{ pos: [8, 0, -3], size: [4, 0.4, 4], rise: 7 }],
    });
    const shapes = rounded(thumbShapes(map, 240, 70)).filter((s) => (s as ThumbShape).t === 'poly');
    expect(shapes.map((s) => (s as { fill: string }).fill)).toEqual(['rgba(0,0,0,0.3)', '#a0a0a0', '#f2cc3a']);
    expect(shapes[2]).toEqual({ t: 'poly', pts: [150, 60, 170, 60, 170, 40, 150, 40], fill: '#f2cc3a', stroke: '#1c1f24', lw: 1 });
  });

  it('puts the jump pads and then the two bases in team colours on top of everything', () => {
    // Pad at x 0, z 3 → (120, 20), default radius 1.6 m * 5 = 8 px. Bases at x -8 / 8 → (80, 35)
    // and (160, 35); base rings are 7 % of the picture height: 4.9 px.
    const map = tinyMap([{ kind: 'box', pos: [0, 3.5, 0], size: [4, 7, 2], material: 'deck' }], {
      jumpPads: [{ pos: [0, 0, 3], target: [0, 7, -3] }],
    });
    const shapes = rounded(thumbShapes(map, 240, 70));
    expect(shapes.slice(-3)).toEqual([
      { t: 'circle', x: 120, y: 20, r: 8, fill: '#f2a81d', stroke: '#1c1f24', lw: 1 },
      { t: 'circle', x: 80, y: 35, r: 4.9, fill: 'rgba(255,90,71,0.35)', stroke: '#ff5a47', lw: 2 },
      { t: 'circle', x: 160, y: 35, r: 4.9, fill: 'rgba(63,163,255,0.35)', stroke: '#3fa3ff', lw: 2 },
    ]);
  });

  it('keeps the base rings between 4 and 14 px whatever the picture size', () => {
    const map = tinyMap([]);
    const ring = (h: number): number => (thumbShapes(map, h * 3, h).find((s) => s.fill === 'rgba(63,163,255,0.35)') as { r: number }).r;
    expect([ring(40), ring(100), ring(400)].map((r) => Math.round(r * 100) / 100)).toEqual([4, 7, 14]);
  });

  it('every map a lobby or Custom battle offers draws as a non-empty picture of at most 1200 shapes', () => {
    const ids = new Set([...lobbyMapItems(), ...customMapItems()].map((m) => m.id));
    expect(ids.size).toBeGreaterThanOrEqual(5); // the five large maps (10 before the old small maps left)
    for (const id of ids) {
      const shapes = thumbShapes(getMap(id), 480, 320);
      expect(shapes.length, id).toBeGreaterThan(10);
      expect(shapes.length, id).toBeLessThanOrEqual(1200);
      const nums = shapes.flatMap((s) => (s.t === 'poly' ? s.pts : [s.x, s.y, s.r]));
      expect(nums.every(Number.isFinite), id).toBe(true);
    }
  });

  it('marks the objectives on pictures 200 px tall or more: battery stands, then bomb targets', () => {
    // Picture 480 x 280 → scale min(20, 20) = 20 px/m, no offset: px(x) = (x + 12) * 20,
    // py(z) = (7 - z) * 20. Batteries at (±6, 2) → (120 | 360, 100) as 8 px team squares;
    // bomb targets at (±6, -2) → (120 | 360, 180) as dark dots ringed in the team colour.
    const map = tinyMap([], {
      batteries: { red: [-6, 0, 2], blue: [6, 0, 2] },
      bombTargets: { red: [-6, 0, -2], blue: [6, 0, -2] },
    });
    expect(rounded(thumbShapes(map, 480, 280)).slice(-4)).toEqual([
      { t: 'poly', pts: [116, 96, 124, 96, 124, 104, 116, 104], fill: '#ff5a47', stroke: '#1c1f24', lw: 1 },
      { t: 'poly', pts: [356, 96, 364, 96, 364, 104, 356, 104], fill: '#3fa3ff', stroke: '#1c1f24', lw: 1 },
      { t: 'circle', x: 120, y: 180, r: 5, fill: '#1c1f24', stroke: '#ff5a47', lw: 2 },
      { t: 'circle', x: 360, y: 180, r: 5, fill: '#1c1f24', stroke: '#3fa3ff', lw: 2 },
    ]);
    // Small pictures leave them out: the two base rings are the last shapes.
    expect(thumbShapes(map, 240, 70).at(-1)).toMatchObject({ t: 'circle', stroke: '#3fa3ff', lw: 2, fill: 'rgba(63,163,255,0.35)' });
  });
});
