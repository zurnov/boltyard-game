import type { Team, Vec3 } from '../types';
import { footprintOf, hasOutline, mirrorShapeX } from './solids';
import type { TerrainDef } from './terrain';

/**
 * Material tag; the map palette maps tags to colours, the client may add textures/effects.
 *
 * Tags used by the Stage 3 maps (every map's palette defines each tag it uses; A2 styles
 * them by tag + `MapDef.theme`):
 * - `floor`        main walkable ground slab
 * - `floorAlt`     secondary floor panels / paths drawn flush on the floor (non-solid decals)
 * - `wall`         perimeter walls and tall structural walls (never walkable)
 * - `trim`         thin edging: kerbs, railings, wall caps, ledge lips
 * - `platform`     raised walkable decks / plinths / galleries / terraces (tops are floors)
 * - `ramp`         every ramp (wedge) a robot drives up
 * - `cover`        static solid cover blocks (low walls, barricades), not walkable
 * - `pillar`       columns / chimneys / pylons (cylinders or boxes), sight-line breakers
 * - `machine`      big machinery blocks (furnaces, cranes, generators), solid
 * - `container`    cargo containers (Drydock), solid
 * - `pipe`         pipe runs (decor, solid where they block)
 * - `rock`         natural rock / ice-quarry stone blocks
 * - `ice`          frozen surfaces (visual only, no slip)
 * - `water`        wade-through water (non-solid, `slow`)
 * - `coolant`      glowing coolant pools (non-solid, `slow`)
 * - `slush`        slushy snow / rough ground (non-solid, `slow`)
 * - `molten`       molten metal channel (`hazard` + `slow`)
 * - `hazardStripe` yellow/black warning stripes (flush decals, pad and elevator surrounds)
 * - `baseRed` / `baseBlue`  team base floor decals (non-solid); mirrored maps swap them
 * - `light`        emissive strips / lamps (non-solid decor)
 * - `target`       firing-range target boards (Test Yard)
 *
 * Added by map 4, The Gulch (Stage 7; desert canyon rail depot):
 * - `sandstone`    natural canyon rock: channel walls, bridge abutments, outcrops, the north
 *                  ledge, riverbed rocks and the bridge pier (solid; ledge top is a floor)
 * - `gravel`       dry riverbed floor, the south causeway and the riverbed ramp landings
 * - `sand`         loose sand in the riverbed (non-solid flush decal, `slow`; NOT a liquid)
 * - `deck`         the rail bridge deck (a walkable floor with the riverbed under it)
 * - `girder`       steel bridge trusses along the deck edges (solid, ~1.4 m high)
 * - `rail`         rail track runs (flush non-solid decals: south line, ledge line)
 * - `timber`       wooden structures: spawn fences, freight sheds, signal hut, sleeper
 *                  stacks, deck cover (solid)
 * - `railcar`      boxcars standing on the rail lines (solid, ~3.2 m high)
 * - `tank`         water tanks (cylinders, solid)
 * The Gulch's `wall` is the canyon perimeter, `floor` the packed-earth rail yards.
 */
export type MaterialTag = string;

export type PrimitiveKind = 'box' | 'ramp' | 'cylinder' | 'prism' | 'convex';

/**
 * A map building block.
 * - box: `pos` is the centre, `size` the full extents [x, y, z].
 * - ramp: a wedge whose bounding box is centred at `pos` with full extents `size`
 *   = [width, height, length]; it rises from 0 at local -Z to `height` at local +Z.
 * - cylinder: `pos` is the centre, `size` = [diameter, height, diameter].
 * - prism (issue #93): `outline` (3–12 points, convex, counter-clockwise seen from above, local
 *   x/z around `pos`) extruded over `size[1]`; `size` is the outline's bounding box and `pos` its
 *   centre, so anything that reads a piece as its box gets the box round the prism.
 * - convex (issue #93): the convex hull of `hull` (4–24 local points); `size` is their bounding
 *   box and `pos` its centre. Its top may slope (a bank, a tapering tor, a faceted rock).
 * Build prisms and convex pieces with `prism` / `convexPiece` in kit.ts (world points in, the
 * rules above kept); shared/maps/solids.ts holds the geometry every layer reads them by. A shape
 * that is not convex is a union of pieces.
 * `rotY` in degrees rotates about +Y (yaw convention in shared/math.ts: 90 makes local +Z face +X).
 */
export interface MapPrimitive {
  kind: PrimitiveKind;
  pos: Vec3;
  size: Vec3;
  rotY?: number;
  /** prism: the outline in local x/z (see above). */
  outline?: [number, number][];
  /** convex: the hull points in local x/y/z (see above). */
  hull?: Vec3[];
  material: MaterialTag;
  /** Blocks movement and shots. Default true. */
  solid?: boolean;
  /** Floor hazard: damages the chassis of robots standing on it (`hazardDps`; hovers immune). */
  hazard?: boolean;
  /** Chassis damage per second while standing on a hazard (default 15). */
  hazardDps?: number;
  /**
   * Terrain slow (§2.4): water / rough ground. Fraction 0..0.4 of top speed lost while a
   * robot's ground point is over this primitive's footprint (the frame's `terrain` stat
   * cancels part of it; hovers ignore it). Use `solid: false` for wade-through water.
   */
  slow?: number;
  /**
   * A roof robots can drive on: its top is floor for the nav grid at any height. Without this,
   * nothing above `NAV_MAX_FLOOR` (7 m) is floor, so that wall and building tops never are. Mark
   * every piece of a reachable roof (its `ramp` slopes and any flat part) and give it a way up.
   */
  roofFloor?: boolean;
  /** Ignored when sampling the nav grid (roofs over tunnels, overhead beams). */
  navIgnore?: boolean;
  /**
   * Issue #89: a flush decal laid over the terrain (`solid: false`, e.g. kit `decal`): its height
   * follows the ground under each point instead of `pos[1]` — for slow and hazard zones (sim
   * terrainAt) and for drawing it. Only over MapDef.terrain; elsewhere it is an ordinary decal.
   */
  drape?: boolean;
  /** Optional colour override, #rrggbb. */
  color?: string;
}


// ---- Stage 3 contract (written by the planner): traversal and destructibles ----------
// M places these in map data, S implements their behaviour in the sim, A2 draws them.
// All three build on exactly these shapes; add optional fields if needed, do not rename.

/** Launches a robot that drives onto it. No deploying devices on it. */
export interface JumpPadDef {
  /** Ground point of the pad centre. */
  pos: Vec3;
  /** Trigger radius, metres (default 1.6). */
  radius?: number;
  /** Where the robot should land (ground point). The sim derives the launch velocity. */
  target: Vec3;
  /** Peak height of the arc above the higher of pos/target, metres (default 4). */
  apex?: number;
  /**
   * Stage 11: the landing absorbs most horizontal speed, so every chassis (hovers too) stops
   * near the target instead of skidding on — for small targets such as roofs.
   */
  stopOnLanding?: boolean;
}

/** A platform that carries robots between two heights. No deploying devices on it. */
export interface ElevatorDef {
  /** Centre of the platform top at its LOW stop. */
  pos: Vec3;
  /** Platform full extents [x, thickness, z]. */
  size: Vec3;
  rotY?: number;
  /** Height gained at the top stop, metres. */
  rise: number;
  /** Seconds to travel one way (default 3). */
  travelTime?: number;
  /** Seconds waiting at each stop (default 3). */
  dwell?: number;
  material?: MaterialTag;
}

/** A breakable object: blocks movement and shots until its hit points are gone. */
export interface PropDef {
  /**
   * Visual + size class; the client picks the mesh by kind (unknown kinds draw as crates).
   * Kinds: `crate`, `stack` (big crate stack), `barrel` (explodes) — Stage 3 maps;
   * `drum` (fuel drum, explodes) and `sleepers` (stack of rail sleepers) — The Gulch.
   */
  kind: 'crate' | 'barrel' | 'stack' | string;
  /** Ground point of the prop centre. */
  pos: Vec3;
  /** Full extents [x, y, z]. */
  size: Vec3;
  rotY?: number;
  /** Hit points (default 60). */
  hp?: number;
  /** If set, it explodes when destroyed: splash damage at this radius. */
  explode?: { damage: number; radius: number };
}

export interface MapPalette {
  sky: string;
  fog: string;
  fogNear: number;
  fogFar: number;
  ambient: string;
  hemiGround: string;
  sun: string;
  sunIntensity: number;
  /** Direction the sunlight comes FROM (normalised in client). */
  sunDir: Vec3;
  materials: Record<MaterialTag, string>;
}

export interface MapBounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

/**
 * How far fights reach on a map compared with the small arenas (80 m long): 1 up to 100 m on
 * the long side, rising to 2 at 200 m and more. The bots' preferred ranges (sim/ai/tactics.ts),
 * the HUD name tags and the radar scale with it, so big maps get long-range fights and the
 * small maps play exactly as before.
 */
export function mapRangeScale(def: { bounds: MapBounds }): number {
  const long = Math.max(def.bounds.maxX - def.bounds.minX, def.bounds.maxZ - def.bounds.minZ);
  return Math.min(2, Math.max(1, long / 100));
}

export interface MapDef {
  id: string;
  name: string;
  theme: string;
  bounds: MapBounds;
  primitives: MapPrimitive[];
  /** Ground points; at least 5 per team. */
  spawns: Record<Team, Vec3[]>;
  /** Initial facing per team, degrees. */
  spawnYaw: Record<Team, number>;
  bases: Record<Team, Vec3>;
  /** Battery stand in each team's base (Battery Run). */
  batteries: Record<Team, Vec3>;
  /** Where each team's bomb spawns (Bomb Squad). */
  bombSpawns: Record<Team, Vec3>;
  /** Bomb target inside each team's base (the ENEMY plants here). */
  bombTargets: Record<Team, Vec3>;
  /** Fixed pick-up spots (§2.7); each spawns a random pick-up type. */
  pickups: Vec3[];
  /** Stage 3: traversal and destructibles (see the contract types above). */
  jumpPads?: JumpPadDef[];
  elevators?: ElevatorDef[];
  props?: PropDef[];
  /**
   * Stage 11: high firing spots (ground points on roofs / decks, usually reached by a jump pad
   * or an elevator) that bots may climb to and hold for a while (sim/ai BotBrain "perch").
   * Optional; maps without them play exactly as before.
   */
  perches?: Vec3[];
  /**
   * Stage 11: enterable buildings (the colliders are ordinary primitives: walls with door and
   * window gaps, a roof on top). The sim and nav never read this; the client uses it to dress
   * the house (frames round the gaps, interior) and to cut the roof and the upper walls away
   * while the camera's robot is inside.
   */
  interiors?: InteriorDef[];
  /**
   * Maps without mirror symmetry declare what must be fair; tests and tools measure it on the nav
   * grid (sim/nav/measure.ts). The sim never reads this.
   */
  fairness?: FairnessDef;
  /**
   * King of the Yard (mode `hold`): the point the teams contest, as the ground point of its
   * centre and its radius (7–10 m). A map without one cannot run that mode (sim/modes modeFitsMap).
   */
  holdPoint?: { pos: Vec3; radius: number };
  /**
   * Issue #89: natural ground (a heightfield: a grid of heights) under the primitives. One Rapier
   * collider; nav treats it as floor up to a slope limit instead of a step limit. Maps without
   * it play exactly as before. See shared/maps/terrain.ts (and snapToTerrain for ground points).
   */
  terrain?: TerrainDef;
  /**
   * Issue #97: named areas (shared/maps/areas.ts areaAt). Every walkable floor lies in one
   * (tests/mapAreas.test.ts). The sim never reads this.
   */
  areas?: MapArea[];
  palette: MapPalette;
}

/**
 * Issue #97: a named place on the map, for the HUD's area line under the radar, callout feed
 * lines and the kill feed ("at Crane Bay"). Names follow the map's sign boards.
 */
export interface MapArea {
  /** Player-facing name, title case ("Crane Bay"), the same words as the sign board where there is one. */
  name: string;
  /** Outline on the ground plane, world [x, z]; any simple polygon (concave is fine), either winding. */
  poly: [number, number][];
  /**
   * Height band (m, world y of the point asked about: a robot's ground point, a callout's surface
   * point, a wreck's middle): the area holds points with minY <= y < maxY. Either end may be left
   * open. Areas are tried in order and the first match wins, so where floors stack list the sunk
   * and upper areas (with a band) before the street area under them (often with no band at all).
   */
  minY?: number;
  maxY?: number;
}

export interface FairnessDef {
  /** Ground the teams fight over first: both teams should reach each at about the same time. */
  contested: { name: string; pos: Vec3 }[];
  /** The ways into each base, in matching order (red[i] is compared with blue[i]). */
  entrances: Record<Team, { name: string; pos: Vec3 }[]>;
}

export type Face = '-x' | '+x' | '-z' | '+z';

export interface InteriorDef {
  /** Stage 12: label for plans and tools (optional). */
  name?: string;
  /**
   * Stage 12: walkable floors in this building, counting a walkable roof deck (plans; default
   * 1). 0 = an overhead deck only (balcony, bridge): cut away like a ceiling, nothing enclosed.
   */
  floors?: number;
  /** Stage 12: floor height inside (default 0). */
  base?: number;
  /** Outer footprint (walls included), xz. */
  min: [number, number];
  max: [number, number];
  /** Wall top (the ceiling inside). */
  top: number;
  /** Face the front door is on. */
  front: Face;
  /** Roof kind on top: a gable (two `roof` ramps) or a flat walkable roof deck. */
  roof: 'gable' | 'flat';
  /** Gaps in the walls: along x for ±z faces, along z for ±x faces (world coordinates). */
  openings: { face: Face; from: number; to: number; kind: 'door' | 'window' }[];
}

/** Mirror primitives across the plane x = 0 (for mirror-symmetric maps). */
export function mirrorX(prims: readonly MapPrimitive[]): MapPrimitive[] {
  return prims.map((p) => ({
    ...p,
    pos: [-p.pos[0], p.pos[1], p.pos[2]],
    rotY: p.rotY !== undefined ? -p.rotY : undefined,
    ...mirrorShapeX(p),
  }));
}

/** Returns prims plus their x-mirrored copies. */
export function withMirrorX(prims: readonly MapPrimitive[]): MapPrimitive[] {
  return [...prims, ...mirrorX(prims)];
}

/** Wedge vertices (local, before rotation) for a ramp primitive. */
export function rampVertices(size: Vec3): Vec3[] {
  const [w, h, l] = size;
  const x = w / 2;
  const z = l / 2;
  const y0 = -h / 2;
  const y1 = h / 2;
  return [
    [-x, y0, -z],
    [x, y0, -z],
    [-x, y0, z],
    [x, y0, z],
    [-x, y1, z],
    [x, y1, z],
  ];
}

/**
 * Footprint corners of a primitive in world xz (its box rotated by `rotY`; plans, thumbnails). A
 * prism or convex piece gives its own outline (shared/maps/solids.ts footprintOf).
 */
export function primFootprint(p: Pick<MapPrimitive, 'pos' | 'size' | 'rotY'> & Partial<Pick<MapPrimitive, 'kind' | 'outline' | 'hull'>>): [number, number][] {
  if (p.kind && hasOutline({ kind: p.kind }) && (p.outline || p.hull)) return footprintOf(p as MapPrimitive);
  const [sx, , sz] = p.size;
  const a = ((p.rotY ?? 0) * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  return [
    [-sx / 2, -sz / 2],
    [sx / 2, -sz / 2],
    [sx / 2, sz / 2],
    [-sx / 2, sz / 2],
  ].map(([x, z]) => [p.pos[0] + x! * c + z! * s, p.pos[2] - x! * s + z! * c]);
}

/** A ramp's low-end and high-end centres in world xz (local -Z → +Z, rotated). */
export function rampEnds(p: Pick<MapPrimitive, 'pos' | 'size' | 'rotY'>): [[number, number], [number, number]] {
  const a = ((p.rotY ?? 0) * Math.PI) / 180;
  const dx = Math.sin(a) * (p.size[2] / 2);
  const dz = Math.cos(a) * (p.size[2] / 2);
  return [
    [p.pos[0] - dx, p.pos[2] - dz],
    [p.pos[0] + dx, p.pos[2] + dz],
  ];
}
