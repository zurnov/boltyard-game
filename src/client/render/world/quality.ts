// Quality levels (PLAN §2.12 "Performance"): Low / Medium / High scale the shadow map,
// post-processing, procedural texture size and set-dressing / effect density.
// The setting lives in the profile (settings.quality, maintained by the garage UI); since
// Stage 10 it may be 'auto' (the default): render/perf/ picks the level per device from a
// device guess and a short benchmark, and lowers the render scale when frames run long.
// `?quality=low|medium|high` overrides it for testing. Issue #70: the player may override single
// settings on top of the level (settings.graphics, resolved in graphicsSettings.ts); `current`
// is the resolved config, and ?quality= ignores the overrides (?gfx= gives the checks their own).

import { AUTO_QUALITY_KEY, isQualityLevel, QUALITY, type QualityConfig, type QualityLevel } from './qualityLevels';

export * from './qualityLevels';

export const DEFAULT_QUALITY: QualityLevel = 'medium';

/** The ?quality= URL override, if any. */
export function forcedQualityParam(): QualityLevel | null {
  try {
    const q = new URLSearchParams(window.location.search).get('quality');
    return isQualityLevel(q) ? q : null;
  } catch {
    return null;
  }
}

/**
 * The ?gfx= URL override that goes with ?quality= (render checks, scripts/graphicsTier.mjs):
 * graphics settings as `setting:value` pairs, e.g. `?quality=medium&gfx=shadows:off,aa:msaa4`.
 * Values the settings do not offer are ignored when they are resolved.
 */
export function forcedGraphicsParam(): Record<string, string> {
  try {
    const raw = new URLSearchParams(window.location.search).get('gfx');
    if (!raw) return {};
    return Object.fromEntries(
      raw
        .split(',')
        .map((pair) => pair.split(':'))
        .filter((kv): kv is [string, string] => kv.length === 2 && !!kv[0] && !!kv[1]),
    );
  } catch {
    return {};
  }
}

/**
 * Level the renderer starts with, before the profile and the Auto logic are consulted (they
 * correct it before the first frame if needed): ?quality= param, then a saved manual level,
 * then the level Auto last picked on this device, then Medium.
 */
export function initialQuality(): QualityLevel {
  try {
    const q = new URLSearchParams(window.location.search).get('quality');
    if (isQualityLevel(q)) return q;
    const raw = window.localStorage.getItem('boltyard.profile.v2');
    const settings = raw ? (JSON.parse(raw) as { settings?: { quality?: unknown; settingsVersion?: unknown } }).settings : undefined;
    // a save from before Stage 10 holding the old default 'medium' becomes Auto (profile/model.ts)
    if (isQualityLevel(settings?.quality) && (settings.quality !== 'medium' || typeof settings.settingsVersion === 'number')) return settings.quality;
    const auto = window.localStorage.getItem(AUTO_QUALITY_KEY);
    const tier = auto ? (JSON.parse(auto) as { tier?: unknown }).tier : undefined;
    if (isQualityLevel(tier)) return tier;
  } catch {
    // no storage / bad JSON: default
  }
  return DEFAULT_QUALITY;
}

/** Current quality, readable by any world-art module without a renderer reference. */
let current: QualityConfig = QUALITY[DEFAULT_QUALITY];
export function currentQuality(): QualityConfig {
  return current;
}
/** The config the renderer runs (a level with the player's overrides folded in, graphicsSettings.ts). */
export function setCurrentQuality(q: QualityConfig): void {
  current = q;
}
