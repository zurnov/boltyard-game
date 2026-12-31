// The terrain as the battle draws it (issue #90; replaces #89's plain slope-tinted debug draw).
//   chunks.ts    the mesh in ~32 m chunks: the collider's surface, flat blocks merged, a rim skirt
//   splat.ts     four ground layers' weights from the shape of the ground, 0.5 m per texel
//   material.ts  one lit material: the layers, rock on faces over ~35°, bands, a blockout grid
//   drape.ts     decals laid over the terrain (MapView draws them with their own surface)
// Every chunk goes into ONE BatchedMesh: one draw call in the main pass, chunks out of view culled
// per chunk (WEBGL_multi_draw; three draws them one by one where the extension is missing). It
// receives shadows; it casts through the map's shadow proxy (WorldView buildShadowProxy merges its
// triangles into the static casters: the cached whole-map shadow and the near tiles), so it adds
// nothing to the shadow pass's call count. No lights.

import * as THREE from 'three';
import type { MapAnalysis } from '../analysis';
import { buildTerrainChunks } from './chunks';
import { splatTexture, terrainMaterial, type TerrainLayer, type TerrainLook } from './material';
import { buildSplat } from './splat';
import { zoneOf, type DrapeZone } from './drape';
import type { SurfaceStyle } from '../textures';

/** The zones draped over a map's terrain (slow / hazard decals): the splat darkens the ground round them. */
export function drapedZones(a: MapAnalysis): DrapeZone[] {
  return a.terrain ? a.map.primitives.filter((p) => p.drape).map(zoneOf) : [];
}

const hsl = { h: 0, s: 0, l: 0 };
/** `base` turned in hue, saturation and lightness (hue in turns, the others as factors). */
function shade(base: string, dh: number, s: number, l: number): string {
  const c = new THREE.Color(base);
  c.getHSL(hsl);
  return `#${c.setHSL((hsl.h + dh + 1) % 1, Math.min(1, hsl.s * s), Math.min(1, hsl.l * l)).getHexString()}`;
}

/**
 * The terrain's look on a map: a large-map theme's `floor.terrain` and `bank` surfaces when its
 * spec has them (spec.ts), else the map palette's terrain colour; the other three layers are
 * worked out from the turf colour (dirt warmer and lighter, scree greyer, dark soil darker).
 */
export function terrainLookFor(a: MapAnalysis): TerrainLook {
  const S = a.large?.surfaces;
  const pal = a.map.palette.materials;
  const turf = S?.floor.terrain?.color ?? pal[a.map.terrain?.material ?? 'terrain'] ?? '#7d8a5a';
  const style = (S?.floor.terrain?.look.style ?? 'grass') as SurfaceStyle;
  const rockStyle = (S?.bank?.look.style ?? 'rock') as SurfaceStyle;
  const layer = (s: SurfaceStyle, color: string): TerrainLayer => ({ style: s, color });
  return {
    layers: [layer(style, turf), layer('dirt', shade(turf, -0.07, 0.75, 1.18)), layer('sand', shade(turf, -0.05, 0.3, 1.25)), layer('dirt', shade(turf, -0.04, 0.9, 0.62))],
    rock: layer(rockStyle, S?.bank?.color ?? pal.rock ?? shade(turf, -0.09, 0.35, 1.15)),
    scale: S?.floor.terrain?.look.scale ?? 4,
    rockScale: S?.bank?.look.scale ?? 6,
    strata: rockStyle === 'strata' ? 1.1 : 1.6,
    grid: a.theme.id === 'blockout',
  };
}

/** The map's terrain drawn (one BatchedMesh named `map-terrain`), or null on a map without one. */
export function buildTerrainView(a: MapAnalysis): THREE.BatchedMesh | null {
  const t = a.terrain;
  if (!t) return null;
  // drawn to half-way into the arena wall (1 m thick on the bounds): the grid's outer ring and its
  // skirt then stand inside the wall, unseen from the arena and from outside
  const b = a.map.bounds;
  const chunks = buildTerrainChunks(t, { clamp: { minX: b.minX - 0.5, maxX: b.maxX + 0.5, minZ: b.minZ - 0.5, maxZ: b.maxZ + 0.5 } });
  const splat = buildSplat(t, drapedZones(a));
  const splatTex = splatTexture(splat.data, splat.width, splat.height);
  const mat = terrainMaterial(terrainLookFor(a), splatTex, splat);
  let verts = 0;
  let indices = 0;
  for (const ch of chunks) {
    verts += ch.positions.length / 3;
    indices += ch.index.length;
  }
  const mesh = new THREE.BatchedMesh(chunks.length, verts, indices, mat);
  for (const ch of chunks) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(ch.positions, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(ch.normals, 3));
    g.setIndex(new THREE.BufferAttribute(ch.index, 1));
    g.boundingBox = new THREE.Box3(new THREE.Vector3(...ch.min), new THREE.Vector3(...ch.max));
    mesh.addInstance(mesh.addGeometry(g));
    g.dispose();
  }
  mesh.perObjectFrustumCulled = true;
  mesh.sortObjects = true;
  mesh.computeBoundingBox();
  mesh.computeBoundingSphere();
  mesh.name = 'map-terrain';
  mesh.receiveShadow = true;
  mesh.castShadow = true; // taken over by the map's shadow proxy (WorldView)
  // its own material and splat go with it (MapView.dispose); the detail and rock textures are shared
  mesh.userData.dispose = (): void => {
    mesh.dispose();
    mat.dispose();
    splatTex.dispose();
  };
  return mesh;
}
