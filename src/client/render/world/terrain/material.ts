// The terrain's one material (issue #90): MeshStandardMaterial patched with onBeforeCompile, so it
// is lit, fogged and shadowed like every world surface (the split sun shadow is in the shared
// light chunk, shadows/splitSunChunk.ts). Per pixel:
//   - four ground layers blended by the splat (splat.ts: turf, dirt, scree, dark soil), each with
//     its colour and its own grain from ONE detail texture (the grain of four surface styles packed
//     in its R, G, B, A); the grain also sharpens the blend (a height blend: pebbles poke through
//     turf instead of a soft smear);
//   - rock on any face steeper than ~35° (where robots stop climbing), the only place that samples
//     on two planes (biplanar, as the world material does; one plane on Low), with height bands
//     (strata) when the look asks for them;
//   - one large-scale variation lookup, and on the blockout a faint 4 m measuring grid.
// Fetches: splat, detail, variation = 3; +2 on steep faces (+1 on Low).

import * as THREE from 'three';
import { currentQuality } from '../quality';
import { surfaceTexture, type SurfaceStyle } from '../textures';

/** One ground layer: the grain (a surface style's brightness channel) and the colour. */
export interface TerrainLayer {
  style: SurfaceStyle;
  color: string;
}

/** How a map's terrain looks (TerrainView resolves it from the theme). */
export interface TerrainLook {
  /** Turf, dirt, scree, dark soil (splat.ts). */
  layers: [TerrainLayer, TerrainLayer, TerrainLayer, TerrainLayer];
  /** Steep faces. */
  rock: TerrainLayer;
  /** Metres per repeat of the ground grain and of the rock. */
  scale: number;
  rockScale: number;
  /** Height of the rock's bands, m (0 = none). */
  strata: number;
  /** A faint 4 m measuring grid (blockout maps). */
  grid: boolean;
}

/** Where the splat texture lies: world xz of texel (0, 0)'s centre, metres per texel, size in texels. */
export interface SplatPlacement {
  origin: [number, number];
  texel: number;
  width: number;
  height: number;
}

const detailCache = new Map<string, THREE.DataTexture>();

/** The grain of four surface styles in one texture (R, G, B, A). */
function detailTexture(styles: readonly SurfaceStyle[]): THREE.DataTexture {
  const n = currentQuality().textureSize;
  const key = `${styles.join(',')}|${n}`;
  const hit = detailCache.get(key);
  if (hit) return hit;
  // (a style used for two layers gets another seed the second time, so their grain differs)
  const src = styles.map((s, i) => (surfaceTexture(s, 1 + (styles.indexOf(s) === i ? 0 : i)) as THREE.DataTexture).image.data as Uint8Array);
  const out = new Uint8Array(n * n * 4);
  for (let p = 0; p < n * n; p++) for (let k = 0; k < 4; k++) out[p * 4 + k] = src[k]![p * 4]!;
  const tex = new THREE.DataTexture(out, n, n, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 4;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  detailCache.set(key, tex);
  return tex;
}

/** The splat bytes as a texture (linear, mipmapped: far ground averages its layers instead of shimmering). */
export function splatTexture(data: Uint8Array, width: number, height: number): THREE.DataTexture {
  const tex = new THREE.DataTexture(data, width, height, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/** The terrain material for a look and a splat (one per map). */
export function terrainMaterial(look: TerrainLook, splat: THREE.Texture, at: SplatPlacement): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.94, metalness: 0 });
  const low = currentQuality().level === 'low';
  const uniforms = {
    tSplat: { value: splat },
    // texel (0, 0)'s outer corner, and 1 / the texture's size in metres
    uSplat: { value: new THREE.Vector4(at.origin[0] - at.texel / 2, at.origin[1] - at.texel / 2, 1 / (at.width * at.texel), 1 / (at.height * at.texel)) },
    tDetail: { value: detailTexture(look.layers.map((l) => l.style)) },
    uDetailScale: { value: 1 / look.scale },
    tRock: { value: surfaceTexture(look.rock.style) },
    uRockScale: { value: 1 / look.rockScale },
    uLayer: { value: look.layers.map((l) => new THREE.Color(l.color)) },
    uRock: { value: new THREE.Color(look.rock.color) },
    uStrata: { value: look.strata },
    uGrid: { value: look.grid ? 1 : 0 },
  };
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vTPos;\nvarying vec3 vTNormal;')
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        {
          vec4 tw = vec4(transformed, 1.0);
          #ifdef USE_BATCHING
            tw = batchingMatrix * tw;
          #endif
          vTPos = (modelMatrix * tw).xyz;
          vTNormal = normalize(mat3(modelMatrix) * objectNormal);
        }`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform sampler2D tSplat;
        uniform vec4 uSplat;
        uniform sampler2D tDetail;
        uniform float uDetailScale;
        uniform sampler2D tRock;
        uniform float uRockScale;
        uniform vec3 uLayer[4];
        uniform vec3 uRock;
        uniform float uStrata;
        uniform float uGrid;
        varying vec3 vTPos;
        varying vec3 vTNormal;`,
      )
      .replace(
        '#include <map_fragment>',
        `{
          vec4 w = texture2D(tSplat, (vTPos.xz - uSplat.xy) * uSplat.zw);
          vec4 d = texture2D(tDetail, vTPos.xz * uDetailScale);
          vec4 mt = texture2D(tDetail, vTPos.xz * 0.019 + vec2(0.37, 0.11));
          // height blend: the grain decides who shows where two layers meet
          vec4 hb = w * (0.3 + d);
          float hm = max(max(hb.x, hb.y), max(hb.z, hb.w));
          hb = max(hb - hm + 0.2, 0.0);
          w = hb / max(dot(hb, vec4(1.0)), 1e-4);
          vec4 tone = 0.6 + 0.8 * d;
          vec3 col = uLayer[0] * tone.x * w.x + uLayer[1] * tone.y * w.y + uLayer[2] * tone.z * w.z + uLayer[3] * tone.w * w.w;
          vec3 tn = normalize(vTNormal);
          // rock from ~32° (n.y 0.85) to full at ~37° (0.80), its edge broken by the variation
          float rockW = clamp(1.0 - smoothstep(0.80, 0.85, tn.y) + (mt.g - 0.5) * 0.35, 0.0, 1.0);
          rockW *= step(0.001, 1.0 - smoothstep(0.80, 0.88, tn.y));
          if (rockW > 0.002) {
            vec3 an = abs(tn);
            vec3 p = vTPos * uRockScale;
            vec3 dx = dFdx(p);
            vec3 dy = dFdy(p);
            // the side faces: project along the stronger horizontal axis (and the other one too, unless Low)
            vec4 r;
            #if TERRAIN_LOW
              r = an.x > an.z ? textureGrad(tRock, p.zy, dx.zy, dy.zy) : textureGrad(tRock, p.xy, dx.xy, dy.xy);
            #else
              float bx = pow(an.x, 4.0);
              float bz = pow(an.z, 4.0);
              r = (textureGrad(tRock, p.zy, dx.zy, dy.zy) * bx + textureGrad(tRock, p.xy, dx.xy, dy.xy) * bz) / max(bx + bz, 1e-4);
            #endif
            vec3 rc = uRock * (0.5 + 0.65 * r.r) * (1.0 - 0.35 * r.b);
            if (uStrata > 0.0) {
              float yb = vTPos.y / uStrata + (mt.r - 0.5) * 0.7;
              float band = fract(sin(floor(yb) * 12.9898) * 43758.5453);
              rc *= (0.8 + 0.32 * band) * (1.0 - 0.22 * smoothstep(0.9, 1.0, fract(yb)));
            }
            col = mix(col, rc, rockW);
          }
          col *= 0.84 + 0.32 * mt.r;
          if (uGrid > 0.5) {
            vec2 gq = vTPos.xz / 4.0;
            vec2 gl = abs(fract(gq - 0.5) - 0.5) / max(fwidth(gq), 1e-4);
            col *= 1.0 - 0.16 * (1.0 - min(min(gl.x, gl.y), 1.0));
          }
          diffuseColor.rgb = col;
        }`,
      );
  };
  m.defines = { TERRAIN_LOW: low ? 1 : 0 };
  m.customProgramCacheKey = () => `boltyard-terrain${low ? '-low' : ''}`;
  m.name = 'terrain';
  return m;
}
