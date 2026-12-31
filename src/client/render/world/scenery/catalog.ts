// Scenery catalog (Stage 11): which visual each prop / decoration kind uses. Pure data (no
// three.js) so tests can check it against public/models/manifest.json.
//
// The map definition (src/shared/maps) only names prop KINDS with simple collider boxes; the sim
// and the server never see this file. A kind listed here draws from the model `model` when that
// GLB loaded, else from its code-built mesh (scenery/registry.ts) — swapping one for the other is
// a one-line change here and touches neither the map file nor the sim. Kinds not listed here
// keep the older per-prop path in entities.ts (props.ts buildProp: crates, barrels, sleepers…).
//
// `instanced`: every copy of the kind on a map is drawn with one InstancedMesh per material
// (a handful of draw calls for all of them); destroyed copies are hidden per instance.

export interface SceneryEntry {
  /** Model id in public/models/manifest.json (null = code-built only). */
  model: string | null;
  /** Draw all copies with instancing (destructible props and repeated decoration). */
  instanced: boolean;
  /** How a model is fitted to the prop's collider box: uniform scale to its height. */
  fit: 'height' | 'native';
  /** Per-instance paint colours for the tintable part (material name ending in "*"). */
  tints?: string[];
}

/** Kind → visual. Empty since the old suburb map (its mailboxes, bins, hydrants, cars, parcels,
 *  propane tanks and gnomes) left the game: no map uses a registry kind today. */
export const SCENERY: Record<string, SceneryEntry> = {};

/** Model ids a map needs for the given prop / decoration kinds. */
export function modelsFor(kinds: Iterable<string>): string[] {
  const out = new Set<string>();
  for (const k of kinds) {
    const m = SCENERY[k]?.model;
    if (m) out.add(m);
  }
  return [...out].sort();
}
