// The hold point's shader must not make NaN (render/world/holdPoint.ts). Under MSAA a pixel a
// triangle only partly covers is shaded at its centre, outside the triangle, so a varying such as
// the fence's height fraction runs past its 0..1 range; pow() of a negative base is NaN, and one
// NaN pixel in the HDR scene target, spread by the bloom blur, turned the whole 3D view dark in
// King of the Yard (live report, 2026-11-15). A source guard: the GLSL is not run here, the
// browser check is `npm run check:dim`.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const src = readFileSync(new URL('../src/client/render/world/holdPoint.ts', import.meta.url), 'utf8');

describe('hold point shader', () => {
  it('clamps every pow() base, so a varying past its range cannot give NaN', () => {
    const bases = [...src.matchAll(/\bpow\(\s*([a-z]+)\(/g)].map((m) => m[1]);
    const all = [...src.matchAll(/\bpow\((?!\))/g)].length; // calls, not "pow()" in comments
    expect(all).toBeGreaterThan(0);
    expect(bases.length).toBe(all);
    for (const b of bases) expect(['clamp', 'max', 'abs']).toContain(b);
  });

  it('has no normalize() (a zero vector gives NaN)', () => {
    expect(src).not.toMatch(/\bnormalize\((?!\))/);
  });
});
