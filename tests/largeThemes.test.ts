// Large-map themes (src/client/render/world/dressing/large/registry.ts): a map's theme string
// picks a registered theme spec; the map analysis carries it, with the spec's sky and light.
// The client modules are imported through a runtime path so the node tsconfig does not
// typecheck client (DOM) code; nothing here draws.

import { describe, expect, it } from 'vitest';
import { getMap, type MapDef } from '../src/shared/maps';

interface Spec {
  id: string;
  look: { fog: string };
}
interface Registry {
  LARGE_THEMES: Record<string, Spec>;
  largeThemeFor(map: { theme: string }): Spec | undefined;
}
interface Analysis {
  analyzeMap(map: MapDef): { large?: Spec; theme: { id: string; fog: string } };
}
interface Themes {
  THEMES: Record<string, unknown>;
}
const root = '../src/client/render/world/';
const load = async <T>(path: string): Promise<T> => (await import(/* @vite-ignore */ root + path)) as T;

describe('large-map theme lookup', () => {
  it("finds a registered theme by the map's theme string, and nothing for the others", async () => {
    const { largeThemeFor } = await load<Registry>('dressing/large/registry');
    expect(largeThemeFor({ theme: 'ironworks' })?.id).toBe('ironworks');
    expect(largeThemeFor({ theme: 'blockout' })).toBeUndefined();
    expect(largeThemeFor({ theme: 'testyard' })).toBeUndefined();
    expect(largeThemeFor({ theme: 'toString' })).toBeUndefined();
  });

  it('every spec is registered under its own id, which no built-in theme uses', async () => {
    const { LARGE_THEMES } = await load<Registry>('dressing/large/registry');
    const { THEMES } = await load<Themes>('themes');
    for (const [key, spec] of Object.entries(LARGE_THEMES)) {
      expect(spec.id).toBe(key);
      expect(Object.keys(THEMES)).not.toContain(key);
    }
  });

  it('the map analysis carries the spec and its look', async () => {
    const { analyzeMap } = await load<Analysis>('analysis');
    const a = analyzeMap(getMap('foundry2'));
    expect(a.large?.id).toBe('ironworks');
    expect(a.theme.id).toBe('ironworks');
    expect(a.theme.fog).toBe(a.large!.look.fog);
    // a map without a large theme (any map may get one, so this is a copy with the plain theme)
    const b = analyzeMap({ ...getMap('foundry2'), id: 'plain-theme-test', theme: 'blockout' });
    expect(b.large).toBeUndefined();
    expect(b.theme.id).toBe('blockout');
  });
});
