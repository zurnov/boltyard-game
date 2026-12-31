// Map pieces drawn flush (render/world/flushFaces.ts): two pieces whose faces lie in one plane,
// face the same way and overlap flicker as the camera moves (z-fighting). MapView draws every
// piece from render copies in which such a face is pushed a few centimetres out; the colliders
// (the MapDef the sim reads) never change.
// The client module is imported through a runtime path so the node tsconfig does not typecheck
// client (DOM) code; it does not draw.

import { describe, expect, it } from 'vitest';
import { getMap } from '../src/shared/maps';
import type { MapPrimitive } from '../src/shared/maps/types';

interface Flush {
  flushFaces(prims: readonly MapPrimitive[]): { a: number; b: number; area: number }[];
  renderPrimitives(prims: readonly MapPrimitive[]): MapPrimitive[];
}
const load = async (): Promise<Flush> => (await import(/* @vite-ignore */ '../src/client/render/world/flushFaces')) as Flush;

const box = (pos: [number, number, number], size: [number, number, number], rotY?: number): MapPrimitive => ({ kind: 'box', pos, size, material: 'wall', ...(rotY !== undefined ? { rotY } : {}) });

describe('flush faces between map pieces', () => {
  it('finds a roof slab flush with the top of the building under it, not pieces that only touch', async () => {
    const { flushFaces } = await load();
    const building = box([0, 3, 0], [10, 6, 10]);
    const slab = box([0, 5.9, 0], [12, 0.2, 12]); // top 6.0, as the building's
    const beside = box([11, 3, 0], [10, 6, 10]); // its top meets the slab's edge; the faces between them face each other
    const above = box([0, 7, 0], [4, 2, 4]); // stands on the slab
    const found = flushFaces([building, slab, beside, above]);
    expect(found.map((f) => [f.a, f.b])).toEqual([[0, 1]]);
    expect(found[0]!.area).toBeCloseTo(100, 3);
  });

  it('finds side faces in one plane, also on pieces turned the same way off the grid', async () => {
    const { flushFaces } = await load();
    const wall = box([0, 5, 0], [40, 10, 1], 10);
    const a = (10 * Math.PI) / 180;
    const trim = box([3 * Math.cos(a), 0.6, -3 * Math.sin(a)], [10, 1.2, 1], 10); // both faces of the trim lie in the wall's
    expect(flushFaces([wall, trim]).length).toBe(2);
  });

  it('the render copies share no face, stay within 6 cm of the colliders and leave the map alone', async () => {
    const { flushFaces, renderPrimitives } = await load();
    for (const id of ['foundry2', 'gulch2', 'drydock2', 'frostworks2', 'wrenfield2']) {
      const map = getMap(id);
      const before = JSON.stringify(map.primitives);
      const drawn = renderPrimitives(map.primitives);
      expect(JSON.stringify(map.primitives), id).toBe(before);
      expect(drawn.length).toBe(map.primitives.length);
      expect(flushFaces(drawn), id).toEqual([]);
      drawn.forEach((d, i) => {
        const p = map.primitives[i]!;
        expect(d.kind).toBe(p.kind);
        for (let k = 0; k < 3; k++) {
          expect(Math.abs(d.size[k]! - p.size[k]!), `${id} #${i}`).toBeLessThanOrEqual(0.12);
          expect(Math.abs(d.pos[k]! - p.pos[k]!), `${id} #${i}`).toBeLessThanOrEqual(0.06);
        }
      });
    }
  });

  it('the maps have flush faces to fix (the test above is not vacuous)', async () => {
    const { flushFaces } = await load();
    expect(flushFaces(getMap('wrenfield2').primitives).length).toBeGreaterThan(0);
    expect(flushFaces(getMap('frostworks2').primitives).length).toBeGreaterThan(0);
  });
});
