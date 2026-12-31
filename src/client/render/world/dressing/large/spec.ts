// The shape of a large-map theme: everything a large map's look needs that is not a rule.
// The engine (engine.ts) reads the map, classifies every piece (plan.ts classify) and dresses it
// from a spec like this one; a theme is one file in themes/ plus one line in registry.ts.
// Every part except `id`, `look`, `kit` and `surfaces` is optional: leave a part out and the
// engine draws nothing for it. Materials are shared (worldMaterial / paintMaterial caches), so a
// spec costs no more per piece than the Foundry's look.

import type { SurfaceStyle } from '../../textures';
import type { BuiltinThemeId, SurfaceLook, ThemeLook } from '../../themes';
import type { DriftField } from '../ambient';
import type { SignSpec } from '../art';
import type { Kit } from '../context';
import type { LargeCtx } from './engine';
import type { PieceClass } from './plan';
import type { MapPrimitive } from '../../../../../shared/maps/types';

/** A textured surface: style (textures.ts), its look and the paint colour. */
export interface Surface {
  look: SurfaceLook;
  color: string;
  /** Big plate seams (metres along x, z) on floors and wide tops. */
  plates?: [number, number];
}

/** A material for trims: a textured surface, or plain paint (`paint` colour, roughness). */
export type Finish = { look: SurfaceLook; color: string } | { paint: string; rough?: number };

/** One finish per team (masses, walls, roofs are coloured by their team tag). */
export interface TeamFinish {
  red: Finish;
  blue: Finish;
  neutral: Finish;
}

/** A painted decal colour. */
export interface Paint {
  color: string;
  opacity: number;
}

/** Surface helper: style, metres per repeat, roughness, bevel, bare-metal colour, paint weight. */
export const look = (style: SurfaceStyle, scale: number, roughness = 0.82, bevel = 0.08, bare = '#74777d', paint = 1): SurfaceLook => ({ style, scale, roughness, bare, bevel, paint });

export interface Surfaces {
  /**
   * Ground pieces by level (upper falls back to street). `terrain` (issue #90): the turf of a terrain
   * map's ground (its colour and grain; the dirt, scree and dark soil layers are worked out from it,
   * terrain/TerrainView.ts terrainLookFor); left out, the map palette's terrain colour.
   */
  floor: { sunk: Surface; street: Surface; upper?: Surface; terrain?: Surface };
  /** Issue #90: the terrain's steep faces (over ~35°: rock, strata on a canyon); left out, a rock grey from the turf. */
  bank?: Surface;
  /** Slabs on a level; `dock`: decks tagged …dock… (loading docks), else by level. */
  deck: { sunk: Surface; street: Surface; upper: Surface; dock?: Surface };
  ramp: Surface;
  /** Masses, thin walls and roof blocks by team (a roof block with no team takes deck.upper). */
  mass: { red: Surface; blue: Surface; neutral: Surface };
  outOfBounds: Surface;
  perimeter: Surface;
  /** 3 m screens. */
  screen: Surface;
  /** Low cover (≤ 2.6 m). */
  cover: Surface;
  /** 1.2 m parapets, kerbs and rails. */
  parapet: Surface;
  cylinder: Surface;
  /** Blocks from a pit floor up to a floor level (islands, piers). */
  plinth: Surface;
  /** Blocks between the levels (stacks, bins). */
  block: Surface;
  /** The spawn bays' docks (tag `dock`). */
  spawnDock: Surface;
}

export interface Trims {
  /** Buildings nobody stands on (masses). */
  mass?: {
    /** Moulding round the top. */
    cornice?: TeamFinish;
    /** Band round the foot where the mass stands on a floor. */
    plinth?: TeamFinish;
    /** Beams under a mass that bridges a space (nothing under it). */
    underBeams?: Finish;
    /** Vertical strips along the faces: `step` metres apart, `width` wide. */
    pilasters?: { red: Pilaster; blue: Pilaster; neutral: Pilaster };
    /** Roof clutter: vents (boxes), stacks (cylinders), a skylight ridge colour on big roofs. */
    roof?: { vents: Finish; stacks: Finish; skylight?: string };
  };
  /** Thin walls, the arena wall and out-of-bounds masses: a cap and a strap at the foot. */
  wall?: { cap?: TeamFinish; strap?: Finish };
  /** Buildings whose roof is an upper floor, by team: a floor skin on the roof, a band under the roof edge, a plinth. */
  roof?: { red?: RoofTrim; blue?: RoofTrim; neutral?: RoofTrim };
  /** Beams under upper decks. */
  deckBeams?: Finish;
  /** Bands every 0.8 m round blocks between the levels. */
  blockCourses?: Finish;
  /** A cap on 3 m screens. */
  screenCap?: Finish;
  /** Rings at the top and foot of cylinders the landmark does not claim. */
  cylinder?: { cap?: Finish; foot?: Finish };
}

export interface Pilaster {
  finish: Finish;
  step: number;
  width: number;
}

export interface RoofTrim {
  skin?: Finish;
  band?: Finish;
  plinth?: Finish;
}

export interface Board {
  sign: SignSpec;
  /** A point on the face of a solid (x, z). */
  at: [number, number];
  /** The direction the board faces. */
  face: [number, number];
  /** Height of the board's centre. */
  y: number;
}

export interface LargeThemeSpec {
  /** The map's `theme` string that selects this spec (and the theme id everywhere else). */
  id: string;
  /** Sky, fog, sun, fill light, grade (themes.ts ThemeLook without its id). */
  look: Omit<ThemeLook, 'id'>;
  /** Colours of the shared dressing (wall lamps, pipes, brackets, far ground, base banners). */
  kit: Kit;
  /** Lifts and props are modelled as this built-in theme's (default: 'default'). */
  objects?: BuiltinThemeId;
  /** Tags of out-of-bounds pieces besides `wall` (e.g. /^(wall|hill)$/). */
  outOfBoundsTags?: RegExp;
  surfaces: Surfaces;
  /**
   * A surface for particular pieces, ahead of `surfaces` (pieces one class cannot tell apart:
   * rock masses from sheds, ice from rock, by tag or place); undefined keeps the class's surface.
   */
  pieceSurface?: (p: MapPrimitive, cls: PieceClass) => Surface | undefined;
  trims?: Trims;
  /** Drop edges: a band on the face (deck and roof edges, shallow drops), a kerb angle on deep pit rims, a painted line on the floor. */
  edges?: { band?: Finish; rimKerb?: Finish; line?: Paint };
  /**
   * Pit walls: a facing, joints every 4 m, two pipe runs with brackets on walls ≥ 10 m long —
   * round sunk floors. `allLevels`: also where a street or upper floor meets a taller solid that
   * reaches below it (the Foundry's look as shipped; it faces building walls above roofs too).
   */
  pitWalls?: { facing: Finish; joints?: Finish; pipes?: [Finish, Finish]; brackets?: Finish; allLevels?: boolean };
  /** Ramps: stringers and treads (arena.ts dressRamps), large chevrons up the middle. */
  ramps?: { stringers: Finish; treads: Finish; chevrons?: Paint };
  /** The arena wall's inner faces: wall furniture (lamps, pipes, vents, these signs), pilasters, a painted line along the foot. */
  perimeter?: { furniture?: { signs: SignSpec[] }; pilasters?: { finish: Finish; step: number }; line?: Paint };
  /** Out-of-bounds masses read as the perimeter: pilasters, the foot line and lamps on the faces toward the arena. */
  outOfBounds?: { pilasters?: { finish: Finish; step: number }; line?: Paint; lamps?: boolean };
  /** Team emblems on the base floors and banners on the nearest wall (arena.ts dressBases). */
  bases?: boolean;
  /** Ground beyond the walls (a surface style, coloured by kit.ground). */
  farGround?: { style: string };
  /** Liquids: a striped kerb round them, a glow decal for glowing ones; embers / steam come with the kind. */
  liquids?: { kerb?: Paint };
  /** Hazard frames round lifts, rings and a hatch at pad landings. */
  markings?: { liftFrame?: Paint; padRing?: { ring: string; hatch: Paint } };
  /** Glow strips under covered floors (rooms, tunnels) and pools of light on their floors. */
  lamps?: { strip: string; intensity: number; pool: Paint };
  /** Name boards: one style (frame), a table per map. A board whose wall has gone is left out. */
  boards?: { frame: Finish; list: Board[] };
  /** Floor paint: routes and bays (floor.ts) and wear decals on every level. */
  floor?: { detail?: 'industrial' | 'frost' | 'dry'; wear?: { grime: number; sunk?: Paint } };
  /** Smoke colour and floating motes (from the lowest floor up to `top` m above the street). */
  particles?: { smoke?: string; motes?: { count: number; top: number; drift: DriftField['opts'] } };
  /**
   * A theme's own correction of a piece's class (plan.ts classify), e.g. the team of untagged
   * buildings by the bank they stand on; return `cls` for the rest. Surfaces, trims, `claims`
   * and the hooks' `x.cls` all see the refined class. Left out, the rules' class is used as is.
   */
  refine?: (p: MapPrimitive, cls: PieceClass) => PieceClass;
  /** Pieces the landmark dresses itself (the engine gives them no trims). */
  claims?: (p: MapPrimitive, cls: PieceClass) => boolean;
  /** Background beyond the walls (backdrops.ts builders or your own). */
  backdrop?: (x: LargeCtx) => void;
  /** Per-map special pieces (the Foundry's crucible and furnace mouths). */
  landmark?: (x: LargeCtx) => void;
}
