// Pieces of a built asset drawn flush (render/flushPieces.ts): a robot part, device or prop is
// many small pieces; where two of them have a face in one plane, facing the same way and
// overlapping, with a different look (a panel flush with the shell it sits on), the pair flickers
// as the camera moves. The asset kits run separateFlush over their pieces: the smaller piece of
// each such pair is drawn a hair larger, so its face sits just proud. No geometry is added.
// The client module is imported through a runtime path so the node tsconfig does not typecheck
// client code.

import { describe, expect, it } from 'vitest';

interface FlushPiece {
  pos: Float32Array;
  look: string;
}
interface Flush {
  flushPairs(pieces: readonly FlushPiece[], tol?: number, minArea?: number): { a: number; b: number; area: number }[];
  separateFlush(pieces: readonly FlushPiece[], step: number, tol?: number): number;
}
const load = async (): Promise<Flush> => (await import(/* @vite-ignore */ '../src/client/render/flushPieces')) as Flush;

/** Axis-aligned box as 12 triangles (outward winding), centre c, size s. */
function box(c: [number, number, number], s: [number, number, number], look: string): FlushPiece {
  const [x0, y0, z0] = c.map((v, i) => v - s[i]! / 2) as [number, number, number];
  const [x1, y1, z1] = c.map((v, i) => v + s[i]! / 2) as [number, number, number];
  const v = [
    [x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0],
    [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1],
  ];
  const quads = [
    [4, 5, 6, 7], // +z
    [1, 0, 3, 2], // -z
    [5, 1, 2, 6], // +x
    [0, 4, 7, 3], // -x
    [7, 6, 2, 3], // +y
    [0, 1, 5, 4], // -y
  ];
  const out: number[] = [];
  for (const [a, b, cc, d] of quads) for (const i of [a, b, cc, a, cc, d]) out.push(...v[i!]!);
  return { pos: new Float32Array(out), look };
}
const top = (p: FlushPiece): number => Math.max(...[...p.pos].filter((_, i) => i % 3 === 1));

describe('flush pieces in an asset', () => {
  it('finds a panel flush with the top of the body it sits on, not pieces that only touch or look the same', async () => {
    const { flushPairs } = await load();
    const body = box([0, 0.5, 0], [1, 1, 1], 'paint');
    const panel = box([0, 0.95, 0], [0.4, 0.1, 0.4], 'dark'); // top at 1.0, as the body's
    const onTop = box([0.3, 1.05, 0.3], [0.2, 0.1, 0.2], 'dark'); // stands on the body
    const same = box([-0.3, 0.95, -0.3], [0.2, 0.1, 0.2], 'paint'); // flush but the same look: no flicker
    const found = flushPairs([body, panel, onTop, same]);
    expect(found.map((f) => [f.a, f.b])).toEqual([[0, 1]]);
    expect(found[0]!.area).toBeCloseTo(0.16, 4);
  });

  it('draws the smaller piece of a flush pair just proud and leaves the larger one alone', async () => {
    const { flushPairs, separateFlush } = await load();
    const body = box([0, 0.5, 0], [1, 1, 1], 'paint');
    const panel = box([0, 0.95, 0], [0.4, 0.1, 0.4], 'dark');
    const before = body.pos.slice();
    expect(separateFlush([body, panel], 0.002)).toBe(1);
    expect(flushPairs([body, panel])).toEqual([]);
    expect([...body.pos]).toEqual([...before]);
    expect(top(panel)).toBeCloseTo(1.002, 5);
  });

  it('a zero-thickness decal flush with a face is pushed off it along the face', async () => {
    const { flushPairs, separateFlush } = await load();
    const body = box([0, 0.5, 0], [1, 1, 1], 'paint');
    // a quad on the +z face (z = 0.5)
    const decal: FlushPiece = { pos: new Float32Array([-0.2, 0.3, 0.5, 0.2, 0.3, 0.5, 0.2, 0.7, 0.5, -0.2, 0.3, 0.5, 0.2, 0.7, 0.5, -0.2, 0.7, 0.5]), look: 'dark' };
    separateFlush([body, decal], 0.002);
    expect(flushPairs([body, decal])).toEqual([]);
    for (let i = 2; i < decal.pos.length; i += 3) expect(decal.pos[i]).toBeCloseTo(0.502, 5);
  });

  it('three pieces in one plane end on three different planes', async () => {
    const { flushPairs, separateFlush } = await load();
    const pieces = [box([0, 0.5, 0], [1, 1, 1], 'paint'), box([0, 0.95, 0], [0.6, 0.1, 0.6], 'dark'), box([0, 0.95, 0], [0.2, 0.1, 0.2], 'glow')];
    separateFlush(pieces, 0.002);
    expect(flushPairs(pieces)).toEqual([]);
  });
});
