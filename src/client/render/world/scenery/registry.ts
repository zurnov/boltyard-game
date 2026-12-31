// Scenery registry (Stage 11): the visual for a prop / decoration kind. scenery/catalog.ts says
// whether a kind has a model; this module returns its template — the converted GLB when it
// loaded (scenery/models.ts), otherwise its code-built mesh (CODE below) — plus debris pieces. Both
// produce the same part list (geometry + game material, local frame, origin at the ground
// centre, front +Z), so the instancer (scenery/instancer.ts) does not care which it got.

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { paintMaterial, tintTwin } from '../materials';
import { SCENERY } from './catalog';
import { MODELS, type ModelTemplate, type TemplatePart } from './models';

export interface SceneryVisual {
  tpl: ModelTemplate;
  /** Debris templates for a destroyed copy. */
  chunks: { geo: THREE.BufferGeometry; mat: THREE.Material }[];
  source: 'model' | 'code';
  /** Uniform scale applied when placing (fit to the collider height). */
  scale: number;
}

const WHITE = '#ffffff';

/**
 * Code-built kinds (§2.12: chamfered primary forms, secondary parts, small tertiary detail,
 * shared cached materials): kind → builder of its template and debris pieces. A kind the
 * catalog lists as instanced needs one here (it is also the fallback when its model is missing).
 */
const CODE: Record<string, () => { tpl: ModelTemplate; chunks: SceneryVisual['chunks'] }> = {};

const codeCache = new Map<string, { tpl: ModelTemplate; chunks: SceneryVisual['chunks'] }>();

/** Does the registry know this kind (i.e. draw it through the instancer)? */
export function hasSceneryVisual(kind: string): boolean {
  return !!SCENERY[kind]?.instanced && !!CODE[kind];
}

/**
 * The visual for a kind fitted to a collider of height `height` (0 = native size): the model
 * when it loaded, else the code-built mesh.
 */
const compactCache = new WeakMap<ModelTemplate, ModelTemplate>();

/**
 * Fewer draw calls per kind: untinted, non-blinking parts are merged — paint parts into one
 * mid-roughness white paint material (their colour baked into vertex colours), world-material
 * parts into their surface's white twin. A car goes from 8 instanced meshes to 3-4.
 */
function compact(tpl: ModelTemplate): ModelTemplate {
  const hit = compactCache.get(tpl);
  if (hit) return hit;
  const keep: TemplatePart[] = [];
  const groups = new Map<THREE.Material, THREE.BufferGeometry[]>();
  const origin = new Map<THREE.Material, TemplatePart[]>();
  for (const part of tpl.parts) {
    const twin = part.tint || part.blink ? null : tintTwin(part.mat);
    const tri = (part.mat as THREE.Material).customProgramCacheKey?.() === 'boltyard-tri';
    if (!twin || !part.cast) {
      keep.push(part);
      continue;
    }
    const target = tri ? twin.mat : paintMaterial(WHITE, 0.6);
    const g = part.geo.clone();
    const col = g.getAttribute('color') as THREE.BufferAttribute | undefined;
    if (!col) {
      keep.push(part);
      continue;
    }
    const c = twin.tint;
    for (let i = 0; i < col.count; i++) col.setXYZ(i, col.getX(i) * c.r, col.getY(i) * c.g, col.getZ(i) * c.b);
    const l = groups.get(target) ?? [];
    l.push(g.index ? g.toNonIndexed() : g);
    groups.set(target, l);
    origin.set(target, [...(origin.get(target) ?? []), part]);
  }
  for (const [mat, geos] of groups) {
    const geo = geos.length === 1 ? geos[0]! : mergeGeometries(geos, false);
    if (!geo) {
      keep.push(...origin.get(mat)!); // attribute mismatch: keep the parts as they were
      continue;
    }
    geo.computeBoundingBox();
    keep.push({ geo, mat, tint: false, cast: true });
  }
  const out = { ...tpl, parts: keep };
  compactCache.set(tpl, out);
  return out;
}

export function sceneryVisual(kind: string, height = 0): SceneryVisual {
  const entry = SCENERY[kind];
  const model = entry?.model ? MODELS.get(entry.model) : null;
  let code = codeCache.get(kind);
  if (!code) {
    code = CODE[kind]!(); // callers ask only for kinds hasSceneryVisual knows
    codeCache.set(kind, code);
  }
  const tpl = compact(model ?? code.tpl);
  const h = tpl.box.max.y - tpl.box.min.y;
  const scale = entry?.fit === 'height' && height > 0 && h > 0 ? THREE.MathUtils.clamp(height / h, 0.6, 1.6) : 1;
  // debris: the code pieces (models are small; their own parts would be whole-object chunks)
  return { tpl, chunks: code.chunks, source: model ? 'model' : 'code', scale };
}
