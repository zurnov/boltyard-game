// Model library (Stage 11): loads scenery GLBs built by scripts/build-assets.mjs from
// public/models/ (same origin; the CSP allows nothing else), converts them to the game's look
// and caches the result for the session.
//
//  - manifest: `<base>models/manifest.json` (id → file, triangles, bytes, licence);
//  - loading: three's GLTFLoader with MeshoptDecoder (EXT_meshopt_compression), started by the
//    match loading screen (Game.ts) with progress; a model that fails to load is remembered as
//    failed for the session and its kind falls back to the code-built mesh (scenery/registry.ts);
//  - conversion: every mesh is baked into the model's local frame and merged per material;
//    glTF materials become the game's own (cached, shared) materials picked by the material
//    NAME (paint / plastic / metal / wood / rubber / glow, see assets-src/CREDITS.md) with
//    the colour pulled toward the game palette; geometry gets the world shader's attributes
//    (vertex-colour edge wear, baked bottom shade, aLift) via shapes.ts `finish`;
//  - lifetime: the converted templates are small and reused by every match; the GLTF scene
//    graphs and their GPU-less buffers are dropped right after conversion. Per-match objects
//    built from templates (instanced meshes, fades) are disposed by their owners; `clear()`
//    disposes the templates themselves.

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { glowMaterial, paintMaterial, worldMaterial } from '../materials';
import { finish } from '../shapes';
import { surfaceFor, THEMES } from '../themes';

export interface ManifestEntry {
  id: string;
  file: string;
  triangles: number;
  bytes: number;
  licence: string;
  source: string;
}

/** One merged part of a converted model (local frame, origin at the ground centre). */
export interface TemplatePart {
  geo: THREE.BufferGeometry;
  mat: THREE.Material;
  /** Takes the per-instance paint colour (material name ended in "*"). */
  tint: boolean;
  cast: boolean;
  /** Blinking lamp (explosive props); drawn on/off by the owner. */
  blink?: boolean;
}

export interface ModelTemplate {
  id: string;
  parts: TemplatePart[];
  /** Bounding box of the model (local). */
  box: THREE.Box3;
  triangles: number;
}

/** Colours the world uses a lot; outside models are pulled 35% toward the nearest one. */
const PALETTE = ['#2f6fb5', '#3a7bd5', '#3b8a4a', '#5fae6a', '#d8402c', '#c8432e', '#e2b23c', '#f2c23c', '#f4f0e6', '#e8e4da', '#8a5a36', '#a07246', '#3a3a40', '#26262a', '#9aa0a6', '#d8d4cc', '#7a4fb5', '#2f9a9a', '#f2c2a2'].map((c) => new THREE.Color(c));

export function snapToPalette(c: THREE.Color, amount = 0.35): THREE.Color {
  let best = PALETTE[0]!;
  let bd = Infinity;
  for (const p of PALETTE) {
    const d = (p.r - c.r) ** 2 + (p.g - c.g) ** 2 + (p.b - c.b) ** 2;
    if (d < bd) {
      bd = d;
      best = p;
    }
  }
  return c.clone().lerp(best, amount);
}

/** The game's material for a glTF material (by name hint + colour). */
export function gameMaterial(name: string, color: THREE.Color): { mat: THREE.Material; tint: boolean } {
  const tint = name.trim().endsWith('*');
  const hint = name.replace('*', '').trim().toLowerCase();
  const c = snapToPalette(color);
  const hex = `#${(tint ? new THREE.Color(1, 1, 1) : c).getHexString()}`;
  if (/glow|lamp|light|emissive/.test(hint)) return { mat: glowMaterial(`#${c.getHexString()}`, 2.5), tint: false };
  if (/rubber|tyre|tire/.test(hint)) return { mat: paintMaterial(hex, 0.92), tint };
  if (/metal|steel|chrome|iron/.test(hint)) return { mat: paintMaterial(hex, 0.38), tint };
  if (/plastic/.test(hint)) return { mat: paintMaterial(hex, 0.55), tint };
  if (/wood|brick|concrete|stone|rock/.test(hint)) return { mat: worldMaterial(surfaceFor(hint, THEMES.default), hex, { scale: 0.8 }), tint };
  return { mat: paintMaterial(hex, 0.7), tint };
}

type Status = { kind: 'ok'; tpl: ModelTemplate } | { kind: 'failed'; reason: string };

export class ModelLibrary {
  private readonly cache = new Map<string, Status>();
  private manifest: Map<string, ManifestEntry> | null = null;
  private manifestFailed = false;
  private loader: GLTFLoader | null = null;

  constructor(private readonly base = `${import.meta.env?.BASE_URL ?? '/'}models/`) {}

  /** Converted template, or null when not loaded (yet) or failed: use the code-built mesh. */
  get(id: string): ModelTemplate | null {
    const s = this.cache.get(id);
    return s?.kind === 'ok' ? s.tpl : null;
  }

  failed(id: string): string | null {
    const s = this.cache.get(id);
    return s?.kind === 'failed' ? s.reason : null;
  }

  /** Every id loaded or failed so far (for the perf overlay / checks). */
  status(): Record<string, string> {
    const out: Record<string, string> = {};
    for (const [id, s] of this.cache) out[id] = s.kind === 'ok' ? `ok ${s.tpl.triangles} tris` : `failed: ${s.reason}`;
    return out;
  }

  private async loadManifest(): Promise<Map<string, ManifestEntry> | null> {
    if (this.manifest || this.manifestFailed) return this.manifest;
    try {
      const res = await fetch(`${this.base}manifest.json`, { cache: 'no-cache' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const j = (await res.json()) as { models?: ManifestEntry[] };
      this.manifest = new Map((j.models ?? []).map((m) => [m.id, m]));
    } catch (err) {
      this.manifestFailed = true;
      console.info('[boltyard] scenery manifest unavailable, using code-built props', err);
    }
    return this.manifest;
  }

  /**
   * Load the given model ids (already cached ones are skipped). `progress(done, total)` is
   * called as each finishes. Never throws: failures are recorded and logged once.
   */
  async preload(ids: readonly string[], progress?: (done: number, total: number) => void): Promise<void> {
    const todo = ids.filter((id) => !this.cache.has(id));
    if (!todo.length) {
      progress?.(1, 1);
      return;
    }
    const manifest = await this.loadManifest();
    let done = 0;
    progress?.(0, todo.length);
    await Promise.all(
      todo.map(async (id) => {
        try {
          const entry = manifest?.get(id);
          if (!entry) throw new Error(manifest ? 'not in the manifest' : 'no manifest');
          const gltf = await this.gltfLoader().loadAsync(`${this.base}${entry.file}`);
          this.cache.set(id, { kind: 'ok', tpl: convert(id, gltf.scene) });
          disposeScene(gltf.scene);
        } catch (err) {
          const reason = err instanceof Error ? err.message : String(err);
          this.cache.set(id, { kind: 'failed', reason });
          console.info(`[boltyard] model "${id}" failed to load (${reason}); using the code-built mesh`);
        }
        progress?.(++done, todo.length);
      }),
    );
  }

  private gltfLoader(): GLTFLoader {
    if (!this.loader) {
      this.loader = new GLTFLoader();
      this.loader.setMeshoptDecoder(MeshoptDecoder);
    }
    return this.loader;
  }

  /** Dispose every template (materials are shared world materials and stay cached). */
  clear(): void {
    for (const s of this.cache.values()) if (s.kind === 'ok') for (const p of s.tpl.parts) p.geo.dispose();
    this.cache.clear();
  }
}

/** Bake a glTF scene into merged parts per (game) material. */
export function convert(id: string, scene: THREE.Object3D): ModelTemplate {
  scene.updateMatrixWorld(true);
  const groups = new Map<THREE.Material, { geos: THREE.BufferGeometry[]; tint: boolean }>();
  let tris = 0;
  scene.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    const src = o.material as THREE.MeshStandardMaterial;
    const m0 = mats[0] as THREE.MeshStandardMaterial | undefined;
    const name = m0?.name || src?.name || 'paint';
    const color = m0?.color ? m0.color.clone() : new THREE.Color('#cccccc');
    const { mat, tint } = gameMaterial(name, color);
    let g = o.geometry.clone();
    g.applyMatrix4(o.matrixWorld);
    // keep only position + normal: finish() adds the world shader's attributes
    for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
    g = finish(g, { edgeBoost: 0.14, bottomDark: 0.3 });
    tris += g.getAttribute('position').count / 3;
    const e = groups.get(mat) ?? { geos: [], tint };
    e.geos.push(g);
    groups.set(mat, e);
  });
  const parts: TemplatePart[] = [];
  const box = new THREE.Box3();
  for (const [mat, e] of groups) {
    const geo = e.geos.length === 1 ? e.geos[0]! : mergeGeometries(e.geos, false)!;
    if (e.geos.length > 1) for (const g of e.geos) g.dispose();
    geo.computeBoundingBox();
    box.union(geo.boundingBox!);
    parts.push({ geo, mat, tint: e.tint, cast: !(mat as THREE.MeshBasicMaterial).isMeshBasicMaterial });
  }
  return { id, parts, box, triangles: Math.round(tris) };
}

function disposeScene(root: THREE.Object3D): void {
  root.traverse((o) => {
    if (o instanceof THREE.Mesh) {
      o.geometry.dispose();
      for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
        for (const v of Object.values(m)) if (v instanceof THREE.Texture) v.dispose();
        m.dispose();
      }
    }
  });
}

/** The session's library (models are shared by every match). */
export const MODELS = new ModelLibrary();
