// Large-map themes, by name. A map whose `theme` string names one of these is dressed by the
// large-map engine (engine.ts) from that spec.
//
// To add a theme: create themes/<name>.ts whose default export is a LargeThemeSpec with
// id '<name>', and set `theme: '<name>'` in the map. Every file in themes/ registers itself
// here (no shared file to edit, so builders working on different maps never collide).
// research/map-building-guide.md, "Decoration".

import type { MapDef } from '../../../../../shared/maps/types';
import type { LargeThemeSpec } from './spec';

/** A large-map theme's id (its file name in themes/): a string, kept apart from the built-in theme ids. */
export type LargeThemeId = string & { readonly __largeTheme: true };

const files = import.meta.glob<{ default: LargeThemeSpec }>('./themes/*.ts', { eager: true });

export const LARGE_THEMES: Readonly<Record<string, LargeThemeSpec>> = (() => {
  const out: Record<string, LargeThemeSpec> = {};
  for (const [path, mod] of Object.entries(files)) {
    const name = path.replace(/^.*\/|\.ts$/g, '');
    const spec = mod.default;
    if (!spec || spec.id !== name) throw new Error(`large-map theme ${path}: the default export must be a spec with id '${name}'`);
    out[name] = spec;
  }
  return out;
})();

/** The large-map theme a map asks for by its exact theme string, if one is registered. */
export function largeThemeFor(map: Pick<MapDef, 'theme'>): LargeThemeSpec | undefined {
  return Object.prototype.hasOwnProperty.call(LARGE_THEMES, map.theme) ? LARGE_THEMES[map.theme] : undefined;
}
