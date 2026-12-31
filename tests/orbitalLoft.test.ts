// The orbital theme's loft (src/client/render/world/dressing/large/themes/orbital.ts): the ship's
// hull skin, bow, stern and the hull section on the slip are lofted along x through convex
// sections. Every face must point away from the solid (flat-shaded, lit from outside), the ends
// must be capped, and degenerate faces (a section narrowed to a point) must be dropped.

import { beforeAll, describe, expect, it } from 'vitest';

// The client modules are imported through a runtime path so the node tsconfig does not
// typecheck client (DOM) code (as tests/largeThemes.test.ts does).
interface Attr {
  count: number;
  getX(i: number): number;
  getY(i: number): number;
  getZ(i: number): number;
}
type Section = { x: number; pts: [number, number][] };
type Loft = (st: readonly Section[], cap?: boolean) => { getAttribute(name: string): Attr };
const root = '../src/client/render/world/dressing/large/';
const load = async <T>(path: string): Promise<T> => (await import(/* @vite-ignore */ root + path)) as T;
let loft: Loft;
beforeAll(async () => {
  // the registry first: it loads every theme (importing a theme on its own would meet it half-built)
  await load<unknown>('registry');
  loft = (await load<{ loft: Loft }>('themes/orbital')).loft;
});

const square = (x: number, h: number): Section => ({ x, pts: [[-h, -h], [h, -h], [h, h], [-h, h]] });

describe('orbital loft', () => {
  it('builds a closed box from two square sections, every face pointing outward', () => {
    const g = loft([square(0, 1), square(4, 1)]);
    const pos = g.getAttribute('position');
    const nor = g.getAttribute('normal');
    expect(pos.count).toBe(12 * 3); // 4 sides × 2 + 2 caps × 2 triangles
    for (let i = 0; i < pos.count; i++) {
      const out = [pos.getX(i) - 2, pos.getY(i), pos.getZ(i)];
      expect(out[0] * nor.getX(i) + out[1] * nor.getY(i) + out[2] * nor.getZ(i)).toBeGreaterThan(0);
    }
  });

  it('keeps the winding outward whichever way the stations run and drops zero-area faces', () => {
    const g = loft([square(0, 2), square(-3, 1), { x: -5, pts: [[0, 0], [0, 0], [0, 0], [0, 0]] }]);
    const pos = g.getAttribute('position');
    const nor = g.getAttribute('normal');
    for (let i = 0; i < nor.count; i++) expect(Number.isFinite(nor.getX(i))).toBe(true);
    // the section at x -3 is the widest face of the second span: its normals point away from the axis
    for (let i = 0; i < pos.count; i++) {
      const r = [0, pos.getY(i), pos.getZ(i)];
      const d = r[1] * nor.getY(i) + r[2] * nor.getZ(i) + (pos.getX(i) > -0.01 ? nor.getX(i) : 0);
      expect(d).toBeGreaterThanOrEqual(-1e-6);
    }
  });
});
