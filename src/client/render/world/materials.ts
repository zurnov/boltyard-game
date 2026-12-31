// World materials: MeshStandardMaterial extended (onBeforeCompile) with
//  - triplanar sampling of a procedural painted texture (no UVs needed, any primitive size),
//  - paint-mask → chipped bare metal, grime, macro variation to break tiling,
//  - contact shading on vertical faces from the `aLift` attribute (height above the piece's
//    base), and vertex colours (edge wear highlight, baked AO).
// Plus animated liquid surfaces, decals, glow sprites and simple emissive lamps.

import * as THREE from 'three';
import { LIQUIDS, type LiquidKind, type SurfaceLook } from './themes';
import { decalTexture, glowTexture, surfaceTexture } from './textures';

/** Shared animation clock for every world/garage shader (seconds). */
export const WORLD_TIME = { value: 0 };

const triCache = new Map<string, THREE.MeshStandardMaterial>();

/**
 * Stage 11 cutaway for enterable houses: three world-space boxes — the roof and the (up to two)
 * walls between the camera and the room, above the window sills — in which the `cut` variants of the world / paint / glow materials discard their
 * fragments (one shared set of uniforms). Only the houses' own meshes use those variants: a
 * `discard` in every shader cost ~0.5 ms of fill rate on the M1 (no early depth rejection). MapView.updateCutaway sets them while the camera's robot
 * is inside a house; empty (min > max) otherwise. The shadow pass is untouched, so the roof
 * still shades the room.
 */
export const CUTAWAY = {
  wallMin: { value: new THREE.Vector3(1e9, 1e9, 1e9) },
  wallMax: { value: new THREE.Vector3(-1e9, -1e9, -1e9) },
  wall2Min: { value: new THREE.Vector3(1e9, 1e9, 1e9) },
  wall2Max: { value: new THREE.Vector3(-1e9, -1e9, -1e9) },
  roofMin: { value: new THREE.Vector3(1e9, 1e9, 1e9) },
  roofMax: { value: new THREE.Vector3(-1e9, -1e9, -1e9) },
};

/**
 * Sight cut: scenery that is not a collider (tree canopies, trunks merged into batches, hedge
 * bushes) never makes the camera move in and is not faded by the camera's occluder fades, so it
 * could hide the player's robot completely. Materials built with `sight: true` discard their
 * fragments inside a cone from the camera (`a`, radius r.x) to the followed robot (`b`, radius
 * r.y), stopping r.z metres short of the robot (what stands beside or behind it stays), with a
 * dithered rim. WorldView.update sets the uniforms every frame; empty (r = 0) otherwise. Only
 * the colour pass is cut: shadows come from the shadow proxies and the near-map tiles, untouched.
 */
export const SIGHT = {
  a: { value: new THREE.Vector3() },
  b: { value: new THREE.Vector3() },
  r: { value: new THREE.Vector3(0, 0, 0) },
};

/** Patch a world material's fragment shader with the sight cut (world position in `posVar`). */
function addSightCut(shader: THREE.WebGLProgramParametersWithUniforms, posVar: string): void {
  shader.uniforms.uSightA = SIGHT.a;
  shader.uniforms.uSightB = SIGHT.b;
  shader.uniforms.uSightR = SIGHT.r;
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\nuniform vec3 uSightA;\nuniform vec3 uSightB;\nuniform vec3 uSightR;')
    .replace(
      '#include <clipping_planes_fragment>',
      `#include <clipping_planes_fragment>
      if (uSightR.y > 0.0) {
        vec3 sab = uSightB - uSightA;
        float sl = length(sab);
        float st = dot(${posVar} - uSightA, sab) / max(sl * sl, 1e-4);
        float sd = length(${posVar} - uSightA - sab * st);
        float srad = mix(uSightR.x, uSightR.y, clamp(st, 0.0, 1.0));
        float send = 1.0 - uSightR.z / max(sl, 1e-3);
        // 1 inside the cone (between the camera and the robot), 0 outside, soft rim
        float sin_ = (1.0 - smoothstep(srad * 0.7, srad, sd)) * step(0.0, st) * (1.0 - smoothstep(send - 0.06, send, st));
        // 4×4 ordered (Bayer) dither for the rim
        const float SBAYER[16] = float[16](0.0, 8.0, 2.0, 10.0, 12.0, 4.0, 14.0, 6.0, 3.0, 11.0, 1.0, 9.0, 15.0, 7.0, 13.0, 5.0);
        ivec2 sq = ivec2(mod(gl_FragCoord.xy, 4.0));
        float bayer = (SBAYER[sq.x + sq.y * 4] + 0.5) / 16.0;
        if (sin_ > bayer) discard;
      }`,
    );
}

/** Patch a material's shaders with the cutaway discard (world position from `posVar`, or its own varying). */
function addCutaway(shader: THREE.WebGLProgramParametersWithUniforms, posVar: string | null): void {
  shader.uniforms.uCutWallMin = CUTAWAY.wallMin;
  shader.uniforms.uCutWallMax = CUTAWAY.wallMax;
  shader.uniforms.uCutWall2Min = CUTAWAY.wall2Min;
  shader.uniforms.uCutWall2Max = CUTAWAY.wall2Max;
  shader.uniforms.uCutRoofMin = CUTAWAY.roofMin;
  shader.uniforms.uCutRoofMax = CUTAWAY.roofMax;
  let v = posVar;
  if (!v) {
    v = 'vCutPos';
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vCutPos;')
      .replace(
        '#include <fog_vertex>',
        `#include <fog_vertex>
        {
          vec4 cw = vec4(transformed, 1.0);
          #ifdef USE_INSTANCING
            cw = instanceMatrix * cw;
          #endif
          vCutPos = (modelMatrix * cw).xyz;
        }`,
      );
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vCutPos;');
  }
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\nuniform vec3 uCutWallMin;\nuniform vec3 uCutWallMax;\nuniform vec3 uCutWall2Min;\nuniform vec3 uCutWall2Max;\nuniform vec3 uCutRoofMin;\nuniform vec3 uCutRoofMax;')
    .replace(
      '#include <clipping_planes_fragment>',
      `#include <clipping_planes_fragment>
      if ((all(greaterThan(${v}, uCutWallMin)) && all(lessThan(${v}, uCutWallMax))) || (all(greaterThan(${v}, uCutWall2Min)) && all(lessThan(${v}, uCutWall2Max))) || (all(greaterThan(${v}, uCutRoofMin)) && all(lessThan(${v}, uCutRoofMax)))) discard;`,
    );
}

/**
 * Stage 11 draw-call merging: for a cached material whose colour can move into the vertex
 * colours, the white twin to draw it with. Batch(…, tintMerge) uses it so ten colours of one
 * surface become one mesh. Exact for paint materials; on a world material the bare-metal chips
 * (look.paint > 0) take the tint too — fine for Wrenfield's cartoon surfaces, the only user.
 */
const whiteTwin = new WeakMap<THREE.Material, () => THREE.MeshStandardMaterial>();

const cutTwins = new WeakMap<THREE.Material, () => THREE.Material>();

/** The cutaway variant of a world / paint / glow material (Batch.build({ cut: true })), or null. */
export function cutTwin(m: THREE.Material): THREE.Material | null {
  return cutTwins.get(m)?.() ?? null;
}

/** White twin + the colour to bake into vertex colours, or null if the material can't merge. */
export function tintTwin(m: THREE.Material): { mat: THREE.MeshStandardMaterial; tint: THREE.Color } | null {
  const f = whiteTwin.get(m);
  if (!f) return null;
  const mat = f();
  return mat === m ? null : { mat, tint: (m as THREE.MeshStandardMaterial).color };
}

export interface WorldMatOptions {
  /** Emissive tint multiplied into the texture brightness (lit windows, hot metal). */
  emissive?: string;
  emissiveIntensity?: number;
  side?: THREE.Side;
  /** Override texture scale in metres. */
  scale?: number;
  /**
   * Large floor plates (metres, [x, z]): staggered plates with per-plate tone, seams and a
   * worn centre, on up-facing surfaces only. Breaks up big floor areas.
   */
  plates?: [number, number];
  /** Stage 11: the cutaway variant (enterable houses only — `discard` costs fill rate elsewhere). */
  cut?: boolean;
  /** Cut away between the camera and the followed robot (SIGHT): non-colliding scenery only. */
  sight?: boolean;
}

/** Triplanar painted material for a surface look and base colour. Cached. */
export function worldMaterial(look: SurfaceLook, color: string, opts: WorldMatOptions = {}): THREE.MeshStandardMaterial {
  const scale = opts.scale ?? look.scale;
  const key = `${look.style}|${color}|${scale}|${look.roughness}|${look.bare}|${look.paint}|${opts.emissive ?? ''}|${opts.emissiveIntensity ?? 0}|${opts.side ?? 0}|${opts.plates ?? ''}|${opts.cut ? 'cut' : ''}|${opts.sight ? 'sight' : ''}`;
  const hit = triCache.get(key);
  if (hit) return hit;
  const tex = surfaceTexture(look.style);
  const m = new THREE.MeshStandardMaterial({
    color: new THREE.Color(color),
    roughness: look.roughness,
    metalness: 0,
    vertexColors: true,
    side: opts.side ?? THREE.FrontSide,
  });
  if (opts.emissive) {
    m.emissive = new THREE.Color(opts.emissive);
    m.emissiveIntensity = opts.emissiveIntensity ?? 1;
  }
  const uniforms = {
    tTri: { value: tex },
    uTriScale: { value: 1 / scale },
    uBare: { value: new THREE.Color(look.bare) },
    uPaint: { value: look.paint },
    uPlates: { value: new THREE.Vector3(opts.plates?.[0] ?? 4, opts.plates?.[1] ?? 2, opts.plates ? 1 : 0) },
  };
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    if (opts.cut) addCutaway(shader, 'vTriPos');
    if (opts.sight) addSightCut(shader, 'vTriPos');
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        attribute float aLift;
        varying vec3 vTriPos;
        varying vec3 vTriNormal;
        varying float vLift;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vLift = aLift;`,
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vec4 triW = modelMatrix * vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          triW = modelMatrix * instanceMatrix * vec4(transformed, 1.0);
        #endif
        vTriPos = triW.xyz;
        vTriNormal = normalize(mat3(modelMatrix) * objectNormal);`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform sampler2D tTri;
        uniform float uTriScale;
        uniform vec3 uBare;
        uniform float uPaint;
        uniform vec3 uPlates;
        varying vec3 vTriPos;
        varying vec3 vTriNormal;
        varying float vLift;`,
      )
      .replace(
        '#include <map_fragment>',
        `{
          vec3 tn = normalize(vTriNormal);
          vec3 n = abs(tn);
          vec3 p = vTriPos * uTriScale;
          // biplanar: the two strongest of the three projections (the third has a weight of a few
          // per cent at most), explicit gradients so the switch of axes leaves no mip seam
          vec3 dx = dFdx(p);
          vec3 dy = dFdy(p);
          vec2 u1, u2, g1x, g1y, g2x, g2y;
          float w1, w2, w3;
          if (n.x >= n.y && n.x >= n.z) {
            u1 = p.zy; g1x = dx.zy; g1y = dy.zy; w1 = n.x;
            if (n.y >= n.z) { u2 = p.xz; g2x = dx.xz; g2y = dy.xz; w2 = n.y; w3 = n.z; } else { u2 = p.xy; g2x = dx.xy; g2y = dy.xy; w2 = n.z; w3 = n.y; }
          } else if (n.y >= n.z) {
            u1 = p.xz; g1x = dx.xz; g1y = dy.xz; w1 = n.y;
            if (n.x >= n.z) { u2 = p.zy; g2x = dx.zy; g2y = dy.zy; w2 = n.x; w3 = n.z; } else { u2 = p.xy; g2x = dx.xy; g2y = dy.xy; w2 = n.z; w3 = n.x; }
          } else {
            u1 = p.xy; g1x = dx.xy; g1y = dy.xy; w1 = n.z;
            if (n.x >= n.y) { u2 = p.zy; g2x = dx.zy; g2y = dy.zy; w2 = n.x; w3 = n.y; } else { u2 = p.xz; g2x = dx.xz; g2y = dy.xz; w2 = n.y; w3 = n.x; }
          }
          // triplanar's pow-4 weights, less the dropped axis' share (continuous where axes swap)
          float m3 = pow(w3, 4.0);
          float b1 = max(pow(w1, 4.0) - m3, 1e-4);
          float b2 = max(pow(w2, 4.0) - m3, 0.0);
          vec4 t = (textureGrad(tTri, u1, g1x, g1y) * b1 + textureGrad(tTri, u2, g2x, g2y) * b2) / (b1 + b2);
          // large-scale variation: one lookup, two channels (was two lookups of one channel)
          vec4 mt = texture2D(tTri, vTriPos.xz * 0.013 + vec2(0.37, 0.11));
          float macro = mt.r;
          float macro2 = mt.g;
          vec3 painted = diffuseColor.rgb * (0.45 + 0.7 * t.r);
          vec3 bare = uBare * (0.55 + 0.6 * t.r);
          vec3 col = mix(bare, painted, clamp(mix(1.0, t.g, uPaint), 0.0, 1.0));
          col *= 1.0 - 0.45 * t.b;
          col *= 0.86 + 0.28 * mix(macro, macro2, 0.5);
          if (uPlates.z > 0.5 && tn.y > 0.7) {
            vec2 q = vTriPos.xz / uPlates.xy;
            q.x += step(1.0, mod(floor(q.y), 2.0)) * 0.5;
            vec2 cell = floor(q);
            vec2 f = fract(q);
            float h = fract(sin(dot(cell, vec2(12.9898, 78.233))) * 43758.5453);
            float h2 = fract(h * 17.31 + 0.13);
            // distance to the plate edge in metres
            vec2 dm = min(f, 1.0 - f) * uPlates.xy;
            float e = min(dm.x, dm.y);
            float seam = 1.0 - smoothstep(0.015, 0.05, e);
            float lip = smoothstep(0.05, 0.07, e) * (1.0 - smoothstep(0.07, 0.12, e));
            // per-plate tone, the odd replaced (darker / fresher) plate, worn plate centres
            float tone = 0.9 + 0.16 * h + (h2 > 0.9 ? -0.12 : h2 < 0.06 ? 0.1 : 0.0);
            float wear = smoothstep(0.25, 0.0, length(f - 0.5) - 0.25) * 0.05;
            col *= tone * (1.0 - 0.38 * seam) + 0.06 * lip + wear;
            // bolt heads in the plate corners
            vec2 bc = abs(f - 0.5) * uPlates.xy - (uPlates.xy * 0.5 - 0.14);
            float bolt = 1.0 - smoothstep(0.022, 0.034, length(bc));
            col *= 1.0 + 0.25 * bolt;
          }
          float vert = 1.0 - abs(tn.y);
          col *= mix(1.0, 0.5 + 0.5 * smoothstep(0.0, 1.3, vLift), vert);
          diffuseColor.rgb = col;
        }`,
      );
  };
  m.customProgramCacheKey = () => `boltyard-tri${opts.cut ? '-cut' : ''}${opts.sight ? '-sight' : ''}`;
  triCache.set(key, m);
  if (!opts.emissive) whiteTwin.set(m, () => worldMaterial(look, '#ffffff', opts));
  if (!opts.cut) cutTwins.set(m, () => worldMaterial(look, color, { ...opts, cut: true }));
  if (!opts.cut) farTwins.set(m, () => farWorldMaterial(look, color, opts));
  return m;
}

// ------------------------------------------------------------------ far (backdrop) variants

/**
 * Light baked into the far materials, per vertex: the theme's sun (colour × intensity, the
 * direction light comes from) and hemisphere. WorldView sets these from the renderer's lights.
 */
export const FAR_LIGHT = {
  sunDir: { value: new THREE.Vector3(0.4, 0.8, 0.3).normalize() },
  sun: { value: new THREE.Color(2, 2, 2) },
  sky: { value: new THREE.Color(1, 1, 1) },
  ground: { value: new THREE.Color(0.4, 0.4, 0.4) },
};

const farTwins = new WeakMap<THREE.Material, () => THREE.Material>();
const farCache = new Map<string, THREE.MeshBasicMaterial>();
const farGeneric = new WeakMap<THREE.Material, THREE.MeshBasicMaterial>();

/**
 * The backdrop ("picture") variant of a lit material: unlit MeshBasicMaterial with the same
 * colours, the sun and sky evaluated once per vertex (no per-pixel lights, no shadow lookups),
 * fog kept. World materials keep their painted texture from ONE projected fetch (the dominant
 * axis) instead of five. Null for materials that are already unlit.
 */
export function farTwin(m: THREE.Material): THREE.Material | null {
  const f = farTwins.get(m);
  if (f) return f();
  if (!(m instanceof THREE.MeshStandardMaterial)) return null;
  let b = farGeneric.get(m);
  if (!b) {
    b = new THREE.MeshBasicMaterial({ color: m.color, map: m.map, vertexColors: m.vertexColors, side: m.side, transparent: m.transparent, opacity: m.opacity, alphaTest: m.alphaTest });
    const em = m.emissive.clone().multiplyScalar(m.emissiveIntensity);
    const lit = em.r + em.g + em.b > 0;
    const useMap = !!m.emissiveMap;
    b.onBeforeCompile = (shader) => {
      farVertex(shader);
      shader.uniforms.uFarEmissive = { value: em };
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vFarLight;\nuniform vec3 uFarEmissive;')
        .replace(
          '#include <envmap_fragment>',
          `outgoingLight *= vFarLight;
          ${lit ? (useMap ? 'outgoingLight += uFarEmissive * sampledDiffuseColor.rgb;' : 'outgoingLight += uFarEmissive;') : ''}
          #include <envmap_fragment>`,
        );
    };
    b.customProgramCacheKey = () => `boltyard-far-${lit ? (useMap ? 'em-map' : 'em') : 'plain'}`;
    farGeneric.set(m, b);
  }
  return b;
}

/** `farTwin(m)`, or `m` itself when it is already unlit. */
export function farMaterial(m: THREE.Material): THREE.Material {
  return farTwin(m) ?? m;
}

/** Vertex part of every far material: world normal → baked sun + hemisphere light. */
function farVertex(shader: THREE.WebGLProgramParametersWithUniforms): void {
  shader.uniforms.uFarSunDir = FAR_LIGHT.sunDir;
  shader.uniforms.uFarSun = FAR_LIGHT.sun;
  shader.uniforms.uFarSky = FAR_LIGHT.sky;
  shader.uniforms.uFarGround = FAR_LIGHT.ground;
  shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nuniform vec3 uFarSunDir, uFarSun, uFarSky, uFarGround;\nvarying vec3 vFarLight;').replace(
    '#include <fog_vertex>',
    `#include <fog_vertex>
    {
      vec3 fn = normalize(mat3(modelMatrix) * normal);
      vFarLight = (uFarSun * max(dot(fn, uFarSunDir), 0.0) + mix(uFarGround, uFarSky, 0.5 * fn.y + 0.5)) * RECIPROCAL_PI;
    }`,
  );
}

function farWorldMaterial(look: SurfaceLook, color: string, opts: WorldMatOptions): THREE.MeshBasicMaterial {
  const scale = opts.scale ?? look.scale;
  const key = `${look.style}|${color}|${scale}|${look.bare}|${look.paint}|${opts.emissive ?? ''}|${opts.emissiveIntensity ?? 0}|${opts.side ?? 0}`;
  const hit = farCache.get(key);
  if (hit) return hit;
  const m = new THREE.MeshBasicMaterial({ color: new THREE.Color(color), vertexColors: true, side: opts.side ?? THREE.FrontSide });
  const em = new THREE.Color(opts.emissive ?? '#000000').multiplyScalar(opts.emissive ? (opts.emissiveIntensity ?? 1) : 0);
  const uniforms = {
    tTri: { value: surfaceTexture(look.style) },
    uTriScale: { value: 1 / scale },
    uBare: { value: new THREE.Color(look.bare) },
    uPaint: { value: look.paint },
    uFarEmissive: { value: em },
  };
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    farVertex(shader);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aLift;\nvarying vec3 vTriPos;\nvarying vec3 vTriNormal;\nvarying float vLift;')
      .replace(
        '#include <fog_vertex>',
        `#include <fog_vertex>
        vLift = aLift;
        vTriPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vTriNormal = normalize(mat3(modelMatrix) * normal);`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform sampler2D tTri;
        uniform float uTriScale;
        uniform vec3 uBare;
        uniform float uPaint;
        uniform vec3 uFarEmissive;
        varying vec3 vTriPos;
        varying vec3 vTriNormal;
        varying float vLift;
        varying vec3 vFarLight;`,
      )
      .replace(
        '#include <map_fragment>',
        `vec4 farTex;
        {
          vec3 tn = normalize(vTriNormal);
          vec3 an = abs(tn);
          vec3 p = vTriPos * uTriScale;
          // one fetch: the projection of the dominant axis (the world material blends three)
          vec2 q = an.x > an.y && an.x > an.z ? p.zy : (an.y > an.z ? p.xz : p.xy);
          vec4 t = texture2D(tTri, q);
          farTex = t;
          vec3 painted = diffuseColor.rgb * (0.45 + 0.7 * t.r);
          vec3 bare = uBare * (0.55 + 0.6 * t.r);
          vec3 col = mix(bare, painted, clamp(mix(1.0, t.g, uPaint), 0.0, 1.0));
          col *= 1.0 - 0.45 * t.b;
          float vert = 1.0 - an.y;
          col *= mix(1.0, 0.5 + 0.5 * smoothstep(0.0, 1.3, vLift), vert);
          diffuseColor.rgb = col;
        }`,
      )
      .replace(
        '#include <envmap_fragment>',
        `outgoingLight *= vFarLight;
        outgoingLight += uFarEmissive * (0.45 + 0.7 * farTex.r);
        #include <envmap_fragment>`,
      );
  };
  m.customProgramCacheKey = () => 'boltyard-far-tri';
  farCache.set(key, m);
  return m;
}

// ------------------------------------------------------------------ plain painted

const flatCache = new Map<string, THREE.MeshStandardMaterial>();
const paintSet = new WeakSet<THREE.Material>();

/** Is this a plain painted material (paintMaterial)? Its colour moves into vertex colours exactly. */
export function isPaintMaterial(m: THREE.Material): boolean {
  return paintSet.has(m);
}

/** Simple painted material for small dressing (no texture, vertex colours on). */
export function paintMaterial(color: string, roughness = 0.7, emissive?: string, emissiveIntensity = 1, cut = false): THREE.MeshStandardMaterial {
  const key = `${color}|${roughness}|${emissive ?? ''}|${emissiveIntensity}|${cut ? 'cut' : ''}`;
  let m = flatCache.get(key);
  if (!m) {
    m = new THREE.MeshStandardMaterial({ color: new THREE.Color(color), roughness, metalness: 0, vertexColors: true });
    if (cut) {
      m.onBeforeCompile = (shader) => addCutaway(shader, null);
      m.customProgramCacheKey = () => 'boltyard-paint-cut';
    } else cutTwins.set(m, () => paintMaterial(color, roughness, emissive, emissiveIntensity, true));
    if (emissive) {
      m.emissive = new THREE.Color(emissive);
      m.emissiveIntensity = emissiveIntensity;
    }
    flatCache.set(key, m);
    paintSet.add(m);
    if (!emissive) whiteTwin.set(m, () => paintMaterial('#ffffff', roughness, undefined, 1, cut));
  }
  return m;
}

/** Self-lit material for bulbs, screens, glowing strips (blooms when intensity > 1). */
const glowCache = new Map<string, THREE.MeshBasicMaterial>();

/** Shared (cached) — clone it before animating its colour. */
export function glowMaterial(color: string, intensity = 3, cut = false): THREE.MeshBasicMaterial {
  const key = `${color}|${intensity}|${cut ? 'cut' : ''}`;
  let m = glowCache.get(key);
  if (!m) {
    m = new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(intensity), toneMapped: true, fog: true });
    if (cut) {
      m.onBeforeCompile = (shader) => addCutaway(shader, null);
      m.customProgramCacheKey = () => 'boltyard-glow-cut';
    } else cutTwins.set(m, () => glowMaterial(color, intensity, true));
    glowCache.set(key, m);
  }
  return m;
}

// ------------------------------------------------------------------ liquids

/** Animated liquid surface: flowing painterly noise, foam at the edges, optional glow. */
export function liquidMaterial(kind: LiquidKind, flowDir: [number, number] = [0, 1]): THREE.MeshStandardMaterial {
  const L = LIQUIDS[kind];
  const m = new THREE.MeshStandardMaterial({
    color: new THREE.Color(L.shallow),
    roughness: L.rough,
    metalness: 0,
    transparent: kind === 'water' || kind === 'coolant',
    opacity: kind === 'water' ? 0.9 : 0.95,
  });
  const uniforms = {
    uTime: WORLD_TIME,
    uDeep: { value: new THREE.Color(L.deep) },
    uShallow: { value: new THREE.Color(L.shallow) },
    uFoam: { value: new THREE.Color(L.foam) },
    uGlow: { value: L.glow },
    uFlow: { value: new THREE.Vector2(flowDir[0] * L.flow, flowDir[1] * L.flow) },
  };
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vLiqPos;\nvarying vec2 vLiqUv;`)
      .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>\nvLiqPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvLiqUv = uv;`);
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uTime; uniform vec3 uDeep, uShallow, uFoam; uniform float uGlow; uniform vec2 uFlow;
        varying vec3 vLiqPos; varying vec2 vLiqUv;
        float lhash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float lnoise(vec2 p) {
          vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(lhash(i), lhash(i + vec2(1, 0)), f.x), mix(lhash(i + vec2(0, 1)), lhash(i + vec2(1, 1)), f.x), f.y);
        }
        float lfbm(vec2 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 4; i++) { s += a * lnoise(p); p = p * 2.03 + 17.1; a *= 0.5; } return s; }`,
      )
      .replace(
        '#include <map_fragment>',
        `vec2 lp = vLiqPos.xz * 0.35;
        float n1 = lfbm(lp + uFlow * uTime * 3.0);
        float n2 = lfbm(lp * 1.7 - uFlow.yx * uTime * 2.0 + n1);
        float bands = smoothstep(0.42, 0.62, n2);
        vec3 liq = mix(uDeep, uShallow, bands);
        float crest = smoothstep(0.68, 0.78, n2) * (1.0 - smoothstep(0.78, 0.9, n2));
        vec2 e = min(vLiqUv, 1.0 - vLiqUv);
        float edge = 1.0 - smoothstep(0.0, 0.08, min(e.x, e.y));
        float foam = max(crest, edge * (0.6 + 0.4 * sin(uTime * 2.0 + vLiqPos.x * 3.0 + vLiqPos.z * 2.0)));
        liq = mix(liq, uFoam, clamp(foam, 0.0, 1.0) * 0.8);
        diffuseColor.rgb = liq;`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        totalEmissiveRadiance += liq * uGlow * (0.55 + 0.45 * bands + 0.8 * crest);`,
      );
  };
  m.customProgramCacheKey = () => `boltyard-liquid-${kind}`;
  return m;
}

// ------------------------------------------------------------------ decals

const decalCache = new Map<string, THREE.MeshBasicMaterial>();

/**
 * Decal material on the atlas. `mode` 'multiply' darkens (grime, shadows),
 * 'paint' draws coloured markings, 'glow' adds light (team rings, pads).
 */
export function decalMaterial(mode: 'multiply' | 'paint' | 'glow', color = '#ffffff', opacity = 1, intensity = 1): THREE.MeshBasicMaterial {
  const key = `${mode}|${color}|${opacity}|${intensity}`;
  let m = decalCache.get(key);
  if (m) return m;
  m = new THREE.MeshBasicMaterial({
    map: decalTexture(),
    color: new THREE.Color(color).multiplyScalar(intensity),
    transparent: true,
    opacity,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    vertexColors: true,
  });
  if (mode === 'glow') m.blending = THREE.AdditiveBlending;
  if (mode === 'multiply') {
    // Darken by alpha: color * (1 - a) + dst — dst * (1 - a·k).
    m.blending = THREE.CustomBlending;
    m.blendEquation = THREE.AddEquation;
    m.blendSrc = THREE.ZeroFactor;
    m.blendDst = THREE.OneMinusSrcAlphaFactor;
  }
  decalCache.set(key, m);
  return m;
}

/** Lit painted decal (paint markings that receive light & shadow). */
const paintDecalCache = new Map<string, THREE.MeshStandardMaterial>();

export function paintDecalMaterial(color: string, opacity = 0.9): THREE.MeshStandardMaterial {
  const key = `${color}|${opacity}`;
  const hit = paintDecalCache.get(key);
  if (hit) return hit;
  const m = new THREE.MeshStandardMaterial({
    map: decalTexture(),
    color: new THREE.Color(color),
    roughness: 0.8,
    transparent: true,
    opacity,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    vertexColors: true,
  });
  paintDecalCache.set(key, m);
  return m;
}

/** Additive glow sprite material (lamp halos, pick-up glows). */
export function glowSpriteMaterial(color: string, opacity = 0.8): THREE.SpriteMaterial {
  return new THREE.SpriteMaterial({ map: glowTexture(), color: new THREE.Color(color), transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false, fog: true });
}
