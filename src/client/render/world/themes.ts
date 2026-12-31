// Theme looks and material-tag styles. Everything here is keyed by keywords so maps that
// add new themes or material tags still get a sensible look (unknown → 'default').

import type { MapDef, MapPrimitive } from '../../../shared/maps/types';
import type { SurfaceStyle } from './textures';
import type { LargeThemeId } from './dressing/large/registry';

/**
 * The built-in themes: the Test Yard, the blockout, and the old small maps' looks that the
 * large-map themes model their lifts and props on (`objects`) and the garage room uses.
 */
export type BuiltinThemeId = 'foundry' | 'drydock' | 'frostworks' | 'gulch' | 'testyard' | 'blockout' | 'default';
/** Every theme: the built-in ones and the large-map themes (dressing/large/registry.ts). */
export type ThemeId = BuiltinThemeId | LargeThemeId;

export interface SkyLook {
  zenith: string;
  horizon: string;
  /** Colour below the horizon (seen past the arena walls). */
  ground: string;
  cloud: string;
  cloudShade: string;
  /** 0..1 cloud coverage. */
  cover: number;
  sunGlow: string;
  stars: boolean;
  /** Optional big planet / moon disc. */
  planet: { color: string; ring: string; dir: [number, number, number]; size: number } | null;
}

export interface ThemeLook {
  id: ThemeId;
  sky: SkyLook;
  fog: string;
  /** Fog start/end as multiples of the arena's half-diagonal. */
  fogNear: number;
  fogFar: number;
  sun: string;
  sunIntensity: number;
  hemiSky: string;
  hemiGround: string;
  hemiIntensity: number;
  /** Accent light colour (lamps, signage glow). */
  accent: string;
  /** Default liquid look for hazard primitives with unknown tags. */
  hazardLiquid: LiquidKind;
  /** Grade tweaks applied on top of the renderer's default grade. */
  exposure: number;
  saturation: number;
  /** Optional direction toward the sun (overrides the map palette's; low sun = long shadows). */
  sunDir?: [number, number, number];
  /** Lifts and props are modelled as this built-in theme's (large-map themes; default: the theme itself, else 'default'). */
  objects?: BuiltinThemeId;
}

export const THEMES: Record<BuiltinThemeId, ThemeLook> = {
  foundry: {
    id: 'foundry',
    sky: { zenith: '#4f86c6', horizon: '#ffd2a1', ground: '#6b4a3a', cloud: '#fff1dc', cloudShade: '#d98d7c', cover: 0.5, sunGlow: '#ffcf8a', stars: false, planet: null },
    fog: '#f0c79e',
    fogNear: 1.1,
    fogFar: 4.2,
    sun: '#ffdcae',
    sunIntensity: 2.7,
    hemiSky: '#b9d3f2',
    hemiGround: '#7a5641',
    hemiIntensity: 1.15,
    accent: '#ffab4a',
    hazardLiquid: 'molten',
    exposure: 1.0,
    saturation: 1.12,
  },
  drydock: {
    id: 'drydock',
    sky: { zenith: '#070a22', horizon: '#3a3d8f', ground: '#141634', cloud: '#7b5cc8', cloudShade: '#2b2766', cover: 0.35, sunGlow: '#bfe2ff', stars: true, planet: { color: '#f08c5a', ring: '#ffd7a8', dir: [0.55, 0.38, -0.75], size: 0.22 } },
    fog: '#2e3270',
    fogNear: 1.3,
    fogFar: 5.0,
    sun: '#fff0dc',
    sunIntensity: 2.6,
    hemiSky: '#a7b2dc',
    hemiGround: '#4a3f48',
    hemiIntensity: 1.25,
    accent: '#4ff2ff',
    hazardLiquid: 'coolant',
    exposure: 1.05,
    saturation: 1.1,
  },
  frostworks: {
    id: 'frostworks',
    // deep cold sky, low warm sun, blue fill: crisp blue shadows, warm lamp pools
    sky: { zenith: '#1f5fb8', horizon: '#b4d4ee', ground: '#7d93ab', cloud: '#f4f8ff', cloudShade: '#8ea6cc', cover: 0.35, sunGlow: '#ffd9a8', stars: false, planet: null },
    fog: '#a9c6e2',
    fogNear: 2.2,
    fogFar: 7.5,
    sun: '#ffe0b8',
    sunIntensity: 3.0,
    hemiSky: '#8fb6e6',
    hemiGround: '#4c5d74',
    hemiIntensity: 0.95,
    accent: '#ffb347',
    hazardLiquid: 'slush',
    exposure: 0.84,
    saturation: 1.2,
  },
  gulch: {
    id: 'gulch',
    // late afternoon over a sandstone canyon: deep blue zenith, warm dusty horizon, low sun
    // from the south-west (long shadows), blue sky fill so the shadows read cool against ochre
    sky: { zenith: '#2f6fbf', horizon: '#f3c88f', ground: '#b98552', cloud: '#fff2de', cloudShade: '#e0a27c', cover: 0.22, sunGlow: '#ffbf6a', stars: false, planet: null },
    fog: '#ecc996',
    fogNear: 2.4,
    fogFar: 8.5,
    sun: '#ffd59c',
    sunIntensity: 3.1,
    hemiSky: '#7fa8ea',
    hemiGround: '#a46c3e',
    hemiIntensity: 1.25,
    accent: '#3fd6c8',
    hazardLiquid: 'water',
    exposure: 0.9,
    saturation: 1.12,
    // low sun straight from the south: long shadows, and the mirrored bases are lit alike
    sunDir: [0, 0.8, -1],
  },
  testyard: {
    id: 'testyard',
    sky: { zenith: '#1d1a1c', horizon: '#4a3f3a', ground: '#2a2421', cloud: '#5b4e47', cloudShade: '#2b2422', cover: 0.0, sunGlow: '#ffe2a8', stars: false, planet: null },
    fog: '#3d3431',
    fogNear: 1.4,
    fogFar: 4.6,
    sun: '#fff0d4',
    sunIntensity: 2.4,
    hemiSky: '#e8d6c0',
    hemiGround: '#5a4a40',
    hemiIntensity: 1.35,
    accent: '#ffc64a',
    hazardLiquid: 'water',
    exposure: 1.05,
    saturation: 1.1,
  },
  // Stage 12 blockout: neutral overcast light so the colour coding reads, fog far out (the
  // multiples are of a 146 m half-diagonal on Highmark: fog from ~260 m).
  blockout: {
    id: 'blockout',
    sky: { zenith: '#8fb0d0', horizon: '#dfe6ec', ground: '#7d848c', cloud: '#ffffff', cloudShade: '#c4ccd4', cover: 0.25, sunGlow: '#fff3d8', stars: false, planet: null },
    fog: '#d6dde3',
    fogNear: 1.8,
    fogFar: 5,
    sun: '#fff6e8',
    sunIntensity: 2.3,
    hemiSky: '#dbe6f2',
    hemiGround: '#7a7f86',
    hemiIntensity: 1.3,
    accent: '#ffd23f',
    hazardLiquid: 'water',
    exposure: 1.0,
    saturation: 1.0,
  },
  default: {
    id: 'default',
    sky: { zenith: '#4c8fd6', horizon: '#ffe6c2', ground: '#6a5a4c', cloud: '#ffffff', cloudShade: '#c9a3a0', cover: 0.45, sunGlow: '#ffe3a8', stars: false, planet: null },
    fog: '#efdcc0',
    fogNear: 1.1,
    fogFar: 4.2,
    sun: '#ffe4bd',
    sunIntensity: 2.6,
    hemiSky: '#c4dbf5',
    hemiGround: '#6e5846',
    hemiIntensity: 1.15,
    accent: '#ffb347',
    hazardLiquid: 'molten',
    exposure: 1.0,
    saturation: 1.1,
  },
};

/** The built-in theme a theme's lifts and props are modelled on. */
export function objectTheme(t: ThemeLook): BuiltinThemeId {
  return t.objects ?? (t.id in THEMES ? (t.id as BuiltinThemeId) : 'default');
}

/** Built-in theme from the map's theme string (or id), by keyword (large-map themes: analysis.ts, by exact name first). */
export function resolveTheme(map: Pick<MapDef, 'theme' | 'id'>): ThemeLook {
  const s = `${map.theme} ${map.id}`.toLowerCase();
  if (/blockout/.test(s)) return THEMES.blockout;
  if (/test|range|yard|training/.test(s)) return THEMES.testyard;
  return THEMES.default;
}

// ------------------------------------------------------------------ liquids

export type LiquidKind = 'molten' | 'water' | 'coolant' | 'slush' | 'toxic' | 'tar';

export interface LiquidLook {
  deep: string;
  shallow: string;
  foam: string;
  /** Emissive strength (molten / coolant glow); 0 for none. */
  glow: number;
  flow: number;
  /** Roughness of the surface (water is glossy). */
  rough: number;
}

export const LIQUIDS: Record<LiquidKind, LiquidLook> = {
  molten: { deep: '#c72a05', shallow: '#ff8a1c', foam: '#ffe7a0', glow: 3.2, flow: 0.35, rough: 0.6 },
  water: { deep: '#1d5f8a', shallow: '#3fb3c9', foam: '#e9fbff', glow: 0, flow: 0.12, rough: 0.12 },
  coolant: { deep: '#06506e', shallow: '#22c8d8', foam: '#c9fbff', glow: 0.35, flow: 0.18, rough: 0.15 },
  slush: { deep: '#bcd5ea', shallow: '#e2eff9', foam: '#ffffff', glow: 0, flow: 0.05, rough: 0.45 },
  toxic: { deep: '#2f7d12', shallow: '#9aff3c', foam: '#efffc8', glow: 1.0, flow: 0.15, rough: 0.3 },
  tar: { deep: '#141012', shallow: '#3a2e2a', foam: '#6a5a50', glow: 0, flow: 0.04, rough: 0.2 },
};

/** Liquid kind for a primitive, or null if it is a normal solid surface. */
export function liquidFor(p: MapPrimitive, theme: ThemeLook): LiquidKind | null {
  const t = p.material.toLowerCase();
  if (/molten|lava|magma|slag/.test(t)) return 'molten';
  if (/coolant|plasma/.test(t)) return 'coolant';
  if (/slush/.test(t)) return 'slush';
  if (/toxic|acid|sludge/.test(t)) return 'toxic';
  if (/tar|oil/.test(t)) return 'tar';
  if (/water|pool|ditch|puddle|river/.test(t)) return 'water';
  if (/sand|dust|dirt|gravel/.test(t)) return null; // loose ground (slow), not a liquid
  if (p.hazard) return theme.hazardLiquid;
  if (p.slow && p.solid === false) return theme.id === 'blockout' ? null : 'water';
  return null;
}

// ------------------------------------------------------------------ surfaces

export interface SurfaceLook {
  style: SurfaceStyle;
  /** Metres per texture repeat. */
  scale: number;
  roughness: number;
  /** Bare-metal colour under chipped paint. */
  bare: string;
  /** Bevel size used for primitives of this tag (metres). */
  bevel: number;
  /** Paint-mask weight (0 = always bare, 1 = as textured). */
  paint: number;
}

const BARE = '#74777d';

/** Surface style for a material tag, by keyword; unknown tags get painted metal. */
export function surfaceFor(tag: string, theme: ThemeLook): SurfaceLook {
  const t = tag.toLowerCase();
  const s = (style: SurfaceStyle, scale: number, roughness = 0.82, bevel = 0.08, bare = BARE, paint = 1): SurfaceLook => ({ style, scale, roughness, bare, bevel, paint });
  if (theme.id === 'blockout') {
    // plain shapes: one measuring grid everywhere (colour = map palette), stripes on markings
    if (/hazard|stripe/.test(t)) return s('stripe', 1.6, 0.6, 0.02);
    if (/base/.test(t)) return s('pad', 4, 0.75, 0.02);
    return s('grid', 4, 0.85, 0.03);
  }
  if (/pad|base/.test(t)) return s('pad', 4, 0.75, 0.03);
  if (/floor|ground|deck/.test(t)) {
    if (theme.id === 'testyard') return s('concrete', 6, 0.9, 0.06, '#9a948a');
    return s('plate', 4, 0.8, 0.06);
  }
  if (/catwalk|grate|grating|walkway|bridge|ramp|stair/.test(t)) return s('grate', 2.5, 0.6, 0.06);
  if (/platform|plinth|terrace|ledge|gallery|dais/.test(t)) return s('plate', 3, 0.7, 0.1);
  if (/cover|barrier|block|bunker|sandbag/.test(t)) return s('concrete', 3, 0.9, 0.12, '#99928a');
  if (/target/.test(t)) return s('wood', 2, 0.85, 0.05, '#7a6a55');
  if (/trim|hazard|stripe|kerb|curb|edge/.test(t)) return s('stripe', 1.6, 0.6, 0.04);
  if (/crate|wood|plank|box|timber|sleeper/.test(t)) return s('wood', 2, 0.85, 0.06, '#7a6a55');
  if (/container|railcar|boxcar|wagon/.test(t)) return s('container', 3, 0.6, 0.06);
  if (/ice|frozen/.test(t)) return s('ice', 5, 0.25, 0.12, '#cfe6f5');
  if (/snow/.test(t)) return s('snow', 6, 0.9, 0.12, '#dfe9f3');
  if (/rock|stone|cliff|quarry|rough|gravel|rubble|sand|dirt|dust/.test(t)) return s('rock', 5, 0.95, 0.16, '#8a8178');
  if (/concrete|cement|bunker/.test(t)) return s('concrete', 5, 0.92, 0.1, '#99928a');
  if (/brick/.test(t)) return s('brick', 3, 0.92, 0.08);
  if (/wall/.test(t)) {
    if (theme.id === 'testyard') return s('concrete', 4, 0.92, 0.08);
    return s('panel', 4, 0.6, 0.08);
  }
  if (/metal|steel|iron|pillar|beam|pipe|tank|furnace|machine|girder|rail/.test(t)) return s('panel', 3, 0.55, 0.1);
  if (/glass|window/.test(t)) return s('paint', 4, 0.1, 0.04);
  return s('paint', 3, 0.7, 0.08);
}
