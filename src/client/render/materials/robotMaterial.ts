// The stylised robot material: MeshStandardMaterial (so it is lit by the scene's real lights,
// casts/receives shadows, respects fog, supports skinning) with patched shader chunks:
//
//  * soft banded direct lighting (two gentle steps) with a warm key / cool fill balance
//  * fresnel rim light, soft GGX specular on metal, a fake sky reflection for metals when
//    the scene has no environment map
//  * albedo assembled per vertex: base colour, paint mask (module paint uniform), team mask
//    (team colour uniform), metalness, roughness, glow (emissive > 1 so bloom picks it up)
//  * baked ambient occlusion from a vertex attribute
//  * procedural painted texture (textures.ts) sampled triplanar in object space: brush
//    variation, grime in occluded creases, chipped paint showing metal on edges, optional
//    panel seams + rivets, hazard stripes, checker, rubber, stencil decals
//  * damage levels (uniform): 1 scorched, 2 heavily scorched with glowing cracks, 3 burnt wreck
//
// Vertex attributes written by parts/kit.ts:
//   color  vec3  base colour (linear)
//   aMat   vec4  x paint mask, y team mask, z metalness, w glow
//   aAux   vec4  x baked AO, y pattern id, z roughness, w wear amount
//   aEdge  float edge factor (0 flat … 1 sharp convex edge), for chips
//   uv     vec2  stencil atlas uv (decal pattern only)
//   aPaintDmg vec4 merged variant only: rgb module paint (linear), w damage level
// One material per (paint, team, damage) — shared across every robot using that combination. The
// merged variant (`merged: true`, a robot drawn as one mesh: parts/mergedDraw.ts) takes paint and
// damage per vertex instead, so it is one material per team.

import * as THREE from 'three';
import { detailTexture, stencilTexture } from './textures';

export const PATTERN = {
  plain: 0,
  panel: 1,
  hazard: 2,
  rubber: 3,
  brushed: 4,
  checker: 5,
  decal: 6,
  glass: 7,
} as const;
export type PatternName = keyof typeof PATTERN;

/** Shared, animated uniforms (one object referenced by every robot material). */
export const robotUniforms = {
  uTime: { value: 0 },
};

/** Advance the shared shader clock (flicker, ember glow). Call once per frame. */
export function tickRobotMaterials(dt: number): void {
  robotUniforms.uTime.value += dt;
}

const VERT_PARS = /* glsl */ `
#ifdef BOLT_MERGED
attribute vec4 aPaintDmg;
varying vec4 vPaintDmg;
#endif
attribute vec4 aMat;
attribute vec4 aAux;
attribute float aEdge;
varying vec4 vMat;
varying vec4 vAux;
varying float vEdge;
varying vec3 vObjPos;
varying vec3 vObjN;
varying vec2 vDecalUv;
`;

const VERT_MAIN = /* glsl */ `
#ifdef BOLT_MERGED
vPaintDmg = aPaintDmg;
#endif
vMat = aMat;
vAux = aAux;
vEdge = aEdge;
vObjPos = position;
vObjN = normal;
vDecalUv = uv;
`;

const FRAG_PARS = /* glsl */ `
#ifdef BOLT_MERGED
varying vec4 vPaintDmg;
#define BOLT_PAINT vPaintDmg.rgb
#define BOLT_DAMAGE vPaintDmg.a
#else
uniform vec3 uPaint;
uniform float uDamage;
#define BOLT_PAINT uPaint
#define BOLT_DAMAGE uDamage
#endif
uniform vec3 uTeam;
uniform float uTime;
uniform float uTexScale;
uniform sampler2D uDetail;
uniform sampler2D uStencil;
varying vec4 vMat;
varying vec4 vAux;
varying float vEdge;
varying vec3 vObjPos;
varying vec3 vObjN;
varying vec2 vDecalUv;

float boltBand( float ndl ) {
  // Two soft steps: shadow -> mid -> lit, with a gentle ramp between.
  return smoothstep( -0.04, 0.16, ndl ) * 0.58 + smoothstep( 0.32, 0.62, ndl ) * 0.42;
}
vec4 boltTri( vec3 p, vec3 n ) {
  vec3 w = pow( abs( n ), vec3( 4.0 ) );
  w /= ( w.x + w.y + w.z + 1e-4 );
  return texture2D( uDetail, p.zy ) * w.x + texture2D( uDetail, p.xz + 0.31 ) * w.y + texture2D( uDetail, p.xy + 0.57 ) * w.z;
}
float boltHash( vec3 p ) { return fract( sin( dot( p, vec3( 12.9898, 78.233, 37.719 ) ) ) * 43758.5453 ); }
`;

const FRAG_COLOR = /* glsl */ `
vec3 boltN = normalize( vObjN );
vec4 dtl = boltTri( vObjPos * uTexScale, boltN );
float brush = dtl.r;
float grime = dtl.g;
float chipN = dtl.b;
float panel = dtl.a;
int pat = int( vAux.y + 0.5 );
float ao = vAux.x;
float boltMetal = vMat.z;
float boltRough = vAux.z;
float glow = vMat.w;

vec3 base = vColor.rgb;
base = mix( base, BOLT_PAINT, vMat.x );
base = mix( base, uTeam, vMat.y );
float paintLike = 1.0 - boltMetal;

if ( pat == 2 ) {
  // hazard stripes: diagonal bands in object space
  // planar projection picked per face (dominant normal axis) so bands stay straight and
  // even on angled / curved surfaces instead of smearing
  vec3 an = abs( boltN );
  vec2 pp = an.x > an.y && an.x > an.z ? vObjPos.zy : ( an.y > an.z ? vObjPos.xz : vObjPos.xy );
  float sc = fract( ( pp.x + pp.y ) * 4.2 );
  float aa = fwidth( ( pp.x + pp.y ) * 4.2 ) * 1.2;
  float s = smoothstep( 0.5 - aa, 0.5 + aa, sc ) * ( 1.0 - smoothstep( 1.0 - aa, 1.0, sc ) );
  base = mix( base, vec3( 0.045, 0.04, 0.04 ), s );
} else if ( pat == 5 ) {
  vec3 q = floor( vObjPos * 9.0 );
  float s = mod( q.x + q.y + q.z, 2.0 );
  base = mix( base, vec3( 0.05 ), s );
} else if ( pat == 6 ) {
  float m = texture2D( uStencil, vDecalUv ).r;
  if ( m < 0.5 ) discard;
}

// Hand-painted brush variation (stronger on paint than on metal).
base *= mix( 0.92, 0.80, paintLike ) + brush * mix( 0.16, 0.40, paintLike );

if ( pat == 1 ) {
  base *= mix( 0.55, 1.0, panel );
  ao *= mix( 0.7, 1.0, panel );
}
if ( pat == 4 ) {
  // brushed metal streaks
  float st = texture2D( uDetail, vec2( vObjPos.x * 0.6, vObjPos.y * 9.0 + vObjPos.z * 9.0 ) ).r;
  base *= 0.85 + st * 0.3;
}
if ( pat == 3 ) {
  base *= 0.85 + grime * 0.3;
  boltRough = max( boltRough, 0.85 );
}

// Chipped paint on edges reveals bare steel.
float wear = vAux.w;
float chipT = 1.0 - clamp( wear * ( 0.015 + vEdge * 0.9 ), 0.0, 0.85 );
float chip = smoothstep( chipT, chipT + 0.06, chipN ) * paintLike * step( float( pat ), 2.5 ) * ( 1.0 - glow );
vec3 steel = mix( vec3( 0.62, 0.6, 0.57 ), base, 0.25 ) * ( 0.85 + brush * 0.3 );
base = mix( base, steel, chip );
boltMetal = mix( boltMetal, 0.7, chip );
boltRough = mix( boltRough, 0.35, chip );
// a thin dark rim around each chip, like flaked paint
float chipRim = smoothstep( chipT - 0.07, chipT, chipN ) * ( 1.0 - chip ) * paintLike * step( float( pat ), 2.5 );
base *= 1.0 - chipRim * 0.15 * ( 1.0 - glow );

// Grime gathers in occluded creases and low areas.
float grimeAmt = clamp( ( 1.0 - ao ) * 1.3 + ( grime - 0.55 ) * 0.5, 0.0, 1.0 ) * ( 1.0 - glow );
base = mix( base, base * vec3( 0.42, 0.36, 0.30 ), grimeAmt * 0.65 );

// Damage: soot blotches, then glowing cracks, then a burnt-out shell.
vec3 boltEmber = vec3( 0.0 );
if ( BOLT_DAMAGE > 0.5 ) {
  float lvl = BOLT_DAMAGE;
  float sootT = lvl > 2.5 ? 0.15 : ( lvl > 1.5 ? 0.42 : 0.6 );
  float soot = smoothstep( sootT, sootT - 0.18, 1.0 - grime ) ;
  soot = max( soot, smoothstep( 0.55, 0.9, chipN ) * ( lvl > 1.5 ? 1.0 : 0.0 ) );
  vec3 sootCol = vec3( 0.05, 0.045, 0.04 );
  base = mix( base, sootCol, clamp( soot, 0.0, 1.0 ) * ( lvl > 2.5 ? 0.92 : 0.8 ) );
  boltRough = mix( boltRough, 0.95, soot );
  boltMetal *= 1.0 - soot * 0.8;
  if ( lvl > 1.5 ) {
    float crack = smoothstep( 0.08, 0.0, abs( chipN - 0.62 ) ) * soot;
    float flick = 0.6 + 0.4 * sin( uTime * 9.0 + boltHash( floor( vObjPos * 6.0 ) ) * 40.0 );
    boltEmber = vec3( 3.2, 1.0, 0.25 ) * crack * flick * ( lvl > 2.5 ? 0.9 : 0.6 );
  }
  if ( lvl > 1.5 ) {
    // failing lamps flicker
    glow *= step( 0.25, fract( sin( uTime * 13.0 + boltHash( floor( vObjPos * 3.0 ) ) * 17.0 ) * 31.0 ) );
  }
  if ( lvl > 2.5 ) glow = 0.0;
}

// Intended glows only (eyes, lamps, thrusters, embers): ~2–2.4 linear, a soft bloom halo.
vec3 boltGlow = base * glow * 2.4 + boltEmber;
diffuseColor.rgb = base * mix( 1.0, 0.3, glow );
// Baked AO darkens all lighting (applied to the albedo).
diffuseColor.rgb *= mix( 0.32, 1.0, ao );
float boltAO = ao;
`;

const FRAG_RIM_EMISSIVE = /* glsl */ `
{
  vec3 vdir = normalize( vViewPosition );
  float fres = 1.0 - saturate( dot( normal, vdir ) );
  float rim = smoothstep( 0.55, 0.95, fres );
  // Rim reads as a soft back-light from the sky: stronger on upward-facing surfaces.
  vec3 upV = normalize( ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz );
  float up = 0.55 + 0.45 * dot( normal, upV );
  totalEmissiveRadiance += rim * up * ( diffuseColor.rgb * 0.4 + vec3( 0.04 ) ) * boltAO;
#if NUM_HEMI_LIGHTS > 0
  // Camera-relative sky rim: in battle the robot is seen from behind and above, mostly on its
  // hemisphere-lit shaded side; a broad view-space rim in the sky colour lifts its outline off
  // the ground. Albedo-weighted so it reads as light on paint, not as a glow; strongest on
  // side- and up-facing surfaces (where sky light would wrap), none on the underside.
  vec3 skyRim = hemisphereLights[ 0 ].skyColor;
  float wide = smoothstep( 0.35, 0.9, fres );
  float skyward = clamp( 0.35 + 0.65 * dot( normal, upV ), 0.0, 1.0 );
  totalEmissiveRadiance += wide * skyward * skyRim * ( diffuseColor.rgb * 0.5 + vec3( 0.025 ) ) * boltAO * 0.32;
#endif
}
`;

// Warm key: direct light; cool fill: hemisphere/ambient.
const WARM = 'vec3( 1.06, 1.0, 0.92 )';
const COOL = 'vec3( 0.88, 0.95, 1.12 )';

function patch(shader: THREE.WebGLProgramParametersWithUniforms): void {
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>\n${VERT_PARS}`)
    .replace('#include <begin_vertex>', `#include <begin_vertex>\n${VERT_MAIN}`);
  let fs = shader.fragmentShader
    .replace('#include <common>', `#include <common>\n${FRAG_PARS}`)
    .replace('#include <color_fragment>', FRAG_COLOR)
    .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = clamp( boltRough, 0.45, 1.0 );')
    .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = boltMetal;')
    .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n${FRAG_RIM_EMISSIVE}`)
    .replace(
      '#include <opaque_fragment>',
      `{
  // Lit (non-emissive) surfaces never exceed ~1.0 linear, so nothing but intended glows can
  // reach the bloom threshold: soft hue-preserving roll-off above 0.7.
  float L = max( max( outgoingLight.r, outgoingLight.g ), outgoingLight.b );
  if ( L > 0.7 ) outgoingLight *= ( 0.7 + 0.3 * ( 1.0 - exp( - ( L - 0.7 ) / 0.3 ) ) ) / L;
  outgoingLight += boltGlow;
}
#include <opaque_fragment>`,
    )
    .replace(
      '#include <lights_fragment_end>',
      `irradiance *= ${COOL};
#if defined( RE_IndirectSpecular ) && ! defined( USE_ENVMAP )
{
  // Fake sky reflection so metal is not black without an environment map.
  vec3 upV = normalize( ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz );
  float t = dot( reflect( - geometryViewDir, geometryNormal ), upV );
  vec3 env = mix( vec3( 0.20, 0.17, 0.15 ), vec3( 0.85, 0.92, 1.0 ), smoothstep( -0.35, 0.65, t ) );
  float amb = dot( irradiance, vec3( 0.333 ) );
  radiance += env * ( 0.15 + amb * 0.35 ) * boltAO;
}
#endif
#include <lights_fragment_end>`,
    );
  // Banded, warm direct light (first occurrence = RE_Direct_Physical).
  fs = fs.replace('#include <lights_physical_pars_fragment>', () => {
    const chunk = THREE.ShaderChunk.lights_physical_pars_fragment.replace(
      'vec3 irradiance = dotNL * directLight.color;',
      `vec3 irradiance = boltBand( dot( geometryNormal, directLight.direction ) ) * directLight.color * ${WARM};`,
    );
    return chunk;
  });
  shader.fragmentShader = fs;
}

export interface RobotMaterialOptions {
  paint: THREE.Color;
  team: THREE.Color;
  /** 0 clean, 1 scorched (<50%), 2 burning (<25%), 3 wreck. */
  damage?: number;
  /**
   * Merged variant: paint and damage come per vertex (aPaintDmg), `paint` and `damage` are
   * ignored; one material per team.
   */
  merged?: boolean;
}

const cache = new Map<string, THREE.MeshStandardMaterial>();

export function robotMaterial(o: RobotMaterialOptions): THREE.MeshStandardMaterial {
  const dmg = o.merged ? 0 : (o.damage ?? 0);
  const key = o.merged ? `merged|${o.team.getHexString()}` : `${o.paint.getHexString()}|${o.team.getHexString()}|${dmg}`;
  let m = cache.get(key);
  if (m) return m;
  m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0 });
  // (MeshStandardMaterial keeps its own STANDARD define; copy() resets defines, see clone below)
  if (o.merged) m.defines = { ...m.defines, BOLT_MERGED: '' };
  const uniforms = {
    uPaint: { value: o.paint.clone() },
    uTeam: { value: o.team.clone() },
    uDamage: { value: dmg },
    uTime: robotUniforms.uTime,
    uTexScale: { value: 0.9 },
    uDetail: { value: detailTexture() },
    uStencil: { value: stencilTexture() },
  };
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    patch(shader);
  };
  const programKey = o.merged ? 'boltyard-robot-v3-merged' : 'boltyard-robot-v3';
  m.customProgramCacheKey = () => programKey;
  // the merged variant carries no paint of its own: withDamage() leaves it alone
  if (!o.merged) m.userData.robot = { paint: o.paint.clone(), team: o.team.clone(), damage: dmg };
  m.name = `robot:${key}`;
  // Material.copy() drops onBeforeCompile / the program key, so a plain clone (the camera fade's
  // transparent twin) would render as a bare standard material: keep the robot shader on clones.
  const base = m;
  m.clone = function (this: THREE.MeshStandardMaterial) {
    const c = new THREE.MeshStandardMaterial().copy(this);
    c.defines = { ...base.defines };
    c.onBeforeCompile = base.onBeforeCompile;
    c.customProgramCacheKey = base.customProgramCacheKey;
    if (!o.merged) c.userData.robot = { paint: o.paint.clone(), team: o.team.clone(), damage: dmg };
    c.clone = base.clone;
    return c;
  };
  cache.set(key, m);
  return m;
}

/** Same paint/team, different damage level. */
export function withDamage(m: THREE.Material, damage: number): THREE.Material {
  // Material.clone() JSON-round-trips userData, so on a clone (e.g. A2's fade) paint/team are
  // hex numbers rather than Colors: accept either.
  const r = m.userData.robot as { paint: THREE.ColorRepresentation; team: THREE.ColorRepresentation; damage: number } | undefined;
  if (!r) return m;
  return robotMaterial({ paint: new THREE.Color(r.paint), team: new THREE.Color(r.team), damage });
}
