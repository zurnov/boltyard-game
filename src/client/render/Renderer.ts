// Owns the WebGL renderer, the battle scene, its lights and camera, and the image pipeline
// (perf pass: what runs is decided by world/quality.ts pipelineFor; sizes by renderSizes):
//   scene pass → HDR half-float target (MSAA where the pipeline says), at the internal size
//   side chains that only read it: bloom mips on emissives (Medium/High), GTAO at a fraction of
//   the CSS size (High on 1× screens)
//   → ONE final pass straight to the canvas: upscale (with RCAS sharpening) or supersample
//   downsample (tone-map-weighted), FXAA where the pipeline says, AO, bloom, then exposure,
//   ACES filmic, saturation/contrast, split-tone, vignette, dither, linear→sRGB.
// On a tile-based GPU every full-resolution target switch costs a store + load of a large
// surface, so nothing else touches every pixel.
// Lighting: one soft-shadowed warm key (the "sun"), a hemisphere fill and a few cheap accents
// added by the world view. The sun's shadow is split (render/shadows/SunShadows.ts): a cached
// whole-map map of the static world, a sharp camera-following near map, and a far-robot map,
// combined per pixel by one patch of three's light chunk (render/shadows/splitSunChunk.ts).
// Other scenes (the garage stage) take over rendering with setView(scene, camera).
// Resolution: the canvas always holds the screen's native device pixels; the scene target is
// `renderScale` × `pixelRatioCeiling` (the level's ratio, × supersample on High at 1×);
// render/perf/PerfManager lowers and raises the scale (dynamic resolution) and only the scene
// target follows. three's own pixel ratio is kept at the scene's ratio, so pixel-sized things
// (points, getDrawingBufferSize) behave as they did when the canvas itself was scaled; the
// canvas buffer is then set to native size by hand. Frame GPU time comes from a timer query
// when the browser has one.

import * as THREE from 'three';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import type { MapDef } from '../../shared/maps/types';
import { enableShadowProxyLayer } from './parts/kit';
import { installSplitSunShadows } from './shadows/splitSunChunk';
import { SunShadows } from './shadows/SunShadows';
import { GpuTimer } from './perf/gpuTimer';
import { installCameraProbe } from './world/cameraProbe';
import { forcedGraphicsParam, forcedQualityParam, initialQuality, pipelineFor, QUALITY, renderSizes, setCurrentQuality, type Pipeline, type QualityConfig, type QualityLevel, type Size } from './world/quality';
import { resolveQuality, sameQuality, SHADOW_FIELDS, type GraphicsEnv } from './world/graphicsSettings';
import { shadowPlanFor } from './shadows/shadowPlan';
import { vignetteAmount } from '../profile/displayPrefs';

/** Linear luminance a pixel needs before it blooms; lit surfaces stay ≤ 1 (art review 1). */
const BLOOM_THRESHOLD = 1.6;

/** The QualityConfig fields the shadow maps are made from (Renderer.applyShadowQuality, SunShadows). */
const SHADOW_KEYS = ['sunShadows', ...SHADOW_FIELDS] as const;

/** UnrealBloomPass.BlurDirectionX / Y (not in the type declarations). */
const BLUR_X = new THREE.Vector2(1, 0);
const BLUR_Y = new THREE.Vector2(0, 1);

type BloomInternals = {
  _fsQuad: FullScreenQuad;
  highPassUniforms: Record<string, THREE.IUniform>;
  materialHighPassFilter: THREE.ShaderMaterial;
  separableBlurMaterials: THREE.ShaderMaterial[];
  compositeMaterial: THREE.ShaderMaterial;
  renderTargetBright: THREE.WebGLRenderTarget;
  renderTargetsHorizontal: THREE.WebGLRenderTarget[];
  renderTargetsVertical: THREE.WebGLRenderTarget[];
  nMips: number;
  bloomTintColors: THREE.Vector3[];
};

/**
 * The bloom mip chain without UnrealBloom's own full-resolution additive blend: the final pass
 * samples `texture` (the composited mips, at the chain's top size) and adds it, same maths.
 */
class SideBloomPass extends UnrealBloomPass {
  /** The composited bloom (half the chain's size), valid after renderBloom(). */
  get texture(): THREE.Texture {
    return (this as unknown as BloomInternals).renderTargetsHorizontal[0]!.texture;
  }

  renderBloom(renderer: THREE.WebGLRenderer, input: THREE.WebGLRenderTarget): void {
    const self = this as unknown as BloomInternals;
    const oldClear = renderer.getClearColor(new THREE.Color());
    const oldAlpha = renderer.getClearAlpha();
    const oldAutoClear = renderer.autoClear;
    renderer.autoClear = false;
    renderer.setClearColor(this.clearColor, 0);
    const quad = self._fsQuad;
    // 1. bright areas
    self.highPassUniforms['tDiffuse']!.value = input.texture;
    self.highPassUniforms['luminosityThreshold']!.value = this.threshold;
    quad.material = self.materialHighPassFilter;
    renderer.setRenderTarget(self.renderTargetBright);
    renderer.clear();
    quad.render(renderer);
    // 2. blur the mips progressively
    let src = self.renderTargetBright;
    for (let i = 0; i < self.nMips; i++) {
      const m = self.separableBlurMaterials[i]!;
      quad.material = m;
      m.uniforms['colorTexture']!.value = src.texture;
      m.uniforms['direction']!.value = BLUR_X;
      renderer.setRenderTarget(self.renderTargetsHorizontal[i]!);
      renderer.clear();
      quad.render(renderer);
      m.uniforms['colorTexture']!.value = self.renderTargetsHorizontal[i]!.texture;
      m.uniforms['direction']!.value = BLUR_Y;
      renderer.setRenderTarget(self.renderTargetsVertical[i]!);
      renderer.clear();
      quad.render(renderer);
      src = self.renderTargetsVertical[i]!;
    }
    // 3. composite the mips (strength applied here, as in UnrealBloomPass)
    const c = self.compositeMaterial;
    quad.material = c;
    c.uniforms['bloomStrength']!.value = this.strength;
    c.uniforms['bloomRadius']!.value = this.radius;
    c.uniforms['bloomTintColors']!.value = self.bloomTintColors;
    renderer.setRenderTarget(self.renderTargetsHorizontal[0]!);
    renderer.clear();
    quad.render(renderer);
    renderer.setClearColor(oldClear, oldAlpha);
    renderer.autoClear = oldAutoClear;
  }
}

type GtaoInternals = {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  normalRenderTarget: THREE.WebGLRenderTarget;
  _renderOverride(r: THREE.WebGLRenderer, m: THREE.Material, t: THREE.WebGLRenderTarget, c: number, a: number): void;
  _renderPass(r: THREE.WebGLRenderer, m: THREE.Material, t: THREE.WebGLRenderTarget | null, c?: number, a?: number): void;
};

/**
 * GTAO as a side chain: normals/depth, AO and denoise at a fraction of the CSS size; the final
 * pass multiplies the denoised AO (`texture`) in, so there is no full-resolution blend.
 * It ignores see-through things (sprites, decals, particles, glows, shield panels, lines): the
 * stock pass renders every object into its normal/depth buffer, which stamps dark squares of AO
 * around halo sprites and decals. The list of those is rebuilt every few frames instead of a
 * scene walk per frame.
 */
class SideGTAOPass extends GTAOPass {
  private seeThrough: THREE.Object3D[] = [];
  private hiddenNow: THREE.Object3D[] = [];
  private frame = 0;

  get texture(): THREE.Texture {
    return this.pdRenderTarget.texture;
  }

  renderAO(renderer: THREE.WebGLRenderer): void {
    const self = this as unknown as GtaoInternals;
    if (this.frame++ % 20 === 0) {
      this.seeThrough.length = 0;
      self.scene.traverse((o) => {
        const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
        const see = (o as THREE.Points).isPoints || (o as THREE.Line).isLine || (o as THREE.Sprite).isSprite || (m && !Array.isArray(m) && m.transparent);
        if (see) this.seeThrough.push(o);
      });
    }
    this.hiddenNow.length = 0;
    for (const o of this.seeThrough)
      if (o.visible) {
        o.visible = false;
        this.hiddenNow.push(o);
      }
    try {
      self._renderOverride(renderer, this.normalMaterial, self.normalRenderTarget, 0x7777ff, 1.0);
    } finally {
      for (const o of this.hiddenNow) o.visible = true;
    }
    const cam = self.camera;
    const g = this.gtaoMaterial.uniforms;
    g['cameraNear']!.value = cam.near;
    g['cameraFar']!.value = cam.far;
    (g['cameraProjectionMatrix']!.value as THREE.Matrix4).copy(cam.projectionMatrix);
    (g['cameraProjectionMatrixInverse']!.value as THREE.Matrix4).copy(cam.projectionMatrixInverse);
    (g['cameraWorldMatrix']!.value as THREE.Matrix4).copy(cam.matrixWorld);
    self._renderPass(renderer, this.gtaoMaterial, this.gtaoRenderTarget, 0xffffff, 1.0);
    (this.pdMaterial.uniforms['cameraProjectionMatrixInverse']!.value as THREE.Matrix4).copy(cam.projectionMatrixInverse);
    self._renderPass(renderer, this.pdMaterial, this.pdRenderTarget, 0xffffff, 1.0);
  }
}


/** Colour grade applied after tone mapping. Scenes (garage, themes) may tweak it. */
export interface GradeSettings {
  exposure: number;
  saturation: number;
  contrast: number;
  /** Added to shadows (sRGB, small values like 0.02). */
  lift: THREE.Color;
  /** Multiplies highlights. */
  gain: THREE.Color;
  vignette: number;
  bloomStrength: number;
}

export function defaultGrade(): GradeSettings {
  return {
    exposure: 1.0,
    saturation: 1.12,
    contrast: 1.06,
    lift: new THREE.Color(0.018, 0.014, 0.03),
    gain: new THREE.Color(1.03, 1.0, 0.95),
    vignette: 0.2,
    bloomStrength: 0.45,
  };
}

/**
 * The one full-resolution pass after the scene. Defines (per pipeline): USE_BLOOM, USE_AO,
 * USE_FXAA. Uniform-driven (no recompile when the dynamic scale changes): `downFootprint` > 0
 * means the scene target is larger than the canvas (supersampling), `sharpen` > 0 that it is
 * smaller (upscale with RCAS).
 */
const FinalShader = {
  name: 'BoltyardFinal',
  uniforms: {
    tScene: { value: null as THREE.Texture | null },
    sceneTexel: { value: new THREE.Vector2(1, 1) },
    downFootprint: { value: 0 },
    sharpen: { value: 0 },
    tBloom: { value: null as THREE.Texture | null },
    tAO: { value: null as THREE.Texture | null },
    aoIntensity: { value: 0.85 },
    exposure: { value: 1 },
    saturation: { value: 1.1 },
    contrast: { value: 1.05 },
    lift: { value: new THREE.Color() },
    gain: { value: new THREE.Color(1, 1, 1) },
    vignette: { value: 0.3 },
    aspect: { value: 16 / 9 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tScene;
    uniform vec2 sceneTexel;
    uniform float downFootprint, sharpen;
    #ifdef USE_BLOOM
    uniform sampler2D tBloom;
    #endif
    #ifdef USE_AO
    uniform sampler2D tAO;
    uniform float aoIntensity;
    #endif
    uniform float exposure, saturation, contrast, vignette, aspect;
    uniform vec3 lift, gain;
    varying vec2 vUv;

    // Shader-compiler hygiene for Windows, where ANGLE turns this into HLSL for D3D11 and
    // every compiler warning reaches the console (issue #116):
    // - tScene has no mipmaps, so an explicit LOD 0 samples exactly what texture2D did, but is
    //   no gradient instruction; FXAA's edge search samples inside a loop whose trip count
    //   varies, where gradients are undefined (warning X3595).
    // - functions that pick between filters assign one result and return once at the end; an
    //   early return there is "use of potentially uninitialized variable" (warning X4000).
    vec3 fetch(vec2 uv) { return textureLod(tScene, uv, 0.0).rgb; }
    float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
    float max3(vec3 c) { return max(c.r, max(c.g, c.b)); }
    // reversible compression of HDR into [0, 1) for filters made for display values
    vec3 squash(vec3 c) { return c / (1.0 + max3(c)); }
    vec3 unsquash(vec3 c) { return c / max(1.0 - max3(c), 1e-3); }

    #ifdef USE_FXAA
    // FXAA as in three.js examples/jsm/shaders/FXAAShader.js (MIT), reading the HDR scene with
    // a perceptual luma of the compressed colour.
    #define EDGE_STEP_COUNT 6
    #define EDGE_GUESS 8.0
    const float edgeSteps[EDGE_STEP_COUNT] = float[EDGE_STEP_COUNT](1.0, 1.5, 2.0, 2.0, 2.0, 4.0);
    const float _ContrastThreshold = 0.0312;
    const float _RelativeThreshold = 0.063;
    const float _SubpixelBlending = 1.0;
    float L(vec2 uv) { float l = luma(fetch(uv)); return sqrt(2.0 * l / (1.0 + l)); }
    float L(vec2 ts, vec2 uv, float u, float v) { return L(uv + ts * vec2(u, v)); }
    struct LuminanceData { float m, n, e, s, w; float ne, nw, se, sw; float highest, lowest, contrast; };
    LuminanceData neighbourhood(vec2 ts, vec2 uv) {
      LuminanceData l;
      l.m = L(uv);
      l.n = L(ts, uv, 0.0, 1.0); l.e = L(ts, uv, 1.0, 0.0); l.s = L(ts, uv, 0.0, -1.0); l.w = L(ts, uv, -1.0, 0.0);
      l.ne = L(ts, uv, 1.0, 1.0); l.nw = L(ts, uv, -1.0, 1.0); l.se = L(ts, uv, 1.0, -1.0); l.sw = L(ts, uv, -1.0, -1.0);
      l.highest = max(max(max(max(l.n, l.e), l.s), l.w), l.m);
      l.lowest = min(min(min(min(l.n, l.e), l.s), l.w), l.m);
      l.contrast = l.highest - l.lowest;
      return l;
    }
    float pixelBlendFactor(LuminanceData l) {
      float f = 2.0 * (l.n + l.e + l.s + l.w);
      f += l.ne + l.nw + l.se + l.sw;
      f *= 1.0 / 12.0;
      f = abs(f - l.m);
      f = clamp(f / l.contrast, 0.0, 1.0);
      float b = smoothstep(0.0, 1.0, f);
      return b * b * _SubpixelBlending;
    }
    struct EdgeData { bool isHorizontal; float pixelStep; float oppositeLuminance, gradient; };
    EdgeData determineEdge(vec2 ts, LuminanceData l) {
      EdgeData e;
      float horizontal = abs(l.n + l.s - 2.0 * l.m) * 2.0 + abs(l.ne + l.se - 2.0 * l.e) + abs(l.nw + l.sw - 2.0 * l.w);
      float vertical = abs(l.e + l.w - 2.0 * l.m) * 2.0 + abs(l.ne + l.nw - 2.0 * l.n) + abs(l.se + l.sw - 2.0 * l.s);
      e.isHorizontal = horizontal >= vertical;
      float pL = e.isHorizontal ? l.n : l.e;
      float nL = e.isHorizontal ? l.s : l.w;
      float pG = abs(pL - l.m);
      float nG = abs(nL - l.m);
      e.pixelStep = e.isHorizontal ? ts.y : ts.x;
      if (pG < nG) { e.pixelStep = -e.pixelStep; e.oppositeLuminance = nL; e.gradient = nG; }
      else { e.oppositeLuminance = pL; e.gradient = pG; }
      return e;
    }
    float edgeBlendFactor(vec2 ts, LuminanceData l, EdgeData e, vec2 uv) {
      vec2 uvEdge = uv;
      vec2 edgeStep;
      if (e.isHorizontal) { uvEdge.y += e.pixelStep * 0.5; edgeStep = vec2(ts.x, 0.0); }
      else { uvEdge.x += e.pixelStep * 0.5; edgeStep = vec2(0.0, ts.y); }
      float edgeLuminance = (l.m + e.oppositeLuminance) * 0.5;
      float gradientThreshold = e.gradient * 0.25;
      vec2 puv = uvEdge + edgeStep * edgeSteps[0];
      float pDelta = L(puv) - edgeLuminance;
      bool pAtEnd = abs(pDelta) >= gradientThreshold;
      for (int i = 1; i < EDGE_STEP_COUNT && !pAtEnd; i++) {
        puv += edgeStep * edgeSteps[i];
        pDelta = L(puv) - edgeLuminance;
        pAtEnd = abs(pDelta) >= gradientThreshold;
      }
      if (!pAtEnd) puv += edgeStep * EDGE_GUESS;
      vec2 nuv = uvEdge - edgeStep * edgeSteps[0];
      float nDelta = L(nuv) - edgeLuminance;
      bool nAtEnd = abs(nDelta) >= gradientThreshold;
      for (int i = 1; i < EDGE_STEP_COUNT && !nAtEnd; i++) {
        nuv -= edgeStep * edgeSteps[i];
        nDelta = L(nuv) - edgeLuminance;
        nAtEnd = abs(nDelta) >= gradientThreshold;
      }
      if (!nAtEnd) nuv -= edgeStep * EDGE_GUESS;
      float pDistance, nDistance;
      if (e.isHorizontal) { pDistance = puv.x - uv.x; nDistance = uv.x - nuv.x; }
      else { pDistance = puv.y - uv.y; nDistance = uv.y - nuv.y; }
      float shortest;
      bool deltaSign;
      if (pDistance <= nDistance) { shortest = pDistance; deltaSign = pDelta >= 0.0; }
      else { shortest = nDistance; deltaSign = nDelta >= 0.0; }
      if (deltaSign == (l.m - edgeLuminance >= 0.0)) return 0.0;
      return 0.5 - shortest / (pDistance + nDistance);
    }
    vec3 fxaa(vec2 uv) {
      vec2 ts = sceneTexel;
      LuminanceData l = neighbourhood(ts, uv);
      // one return (see fetch); written as !(a < b), not a >= b, so a NaN still filters as before
      if (!(l.contrast <max(_ContrastThreshold, _RelativeThreshold * l.highest))) {
        float pixelBlend = pixelBlendFactor(l);
        EdgeData e = determineEdge(ts, l);
        float blend = max(pixelBlend, edgeBlendFactor(ts, l, e, uv));
        if (e.isHorizontal) uv.y += e.pixelStep * blend; else uv.x += e.pixelStep * blend;
      }
      return fetch(uv);
    }
    #endif

    // Robust contrast-adaptive sharpening, after AMD FidelityFX FSR1 RCAS (MIT): a 5-tap
    // cross on the (bilinearly upscaled) scene, limited so it never rings past the local
    // min / max. Runs on compressed values so HDR highlights behave.
    vec3 rcas(vec2 uv) {
      vec2 t = sceneTexel;
      vec3 e = squash(fetch(uv));
      vec3 b = squash(fetch(uv + vec2(0.0, -t.y)));
      vec3 d = squash(fetch(uv + vec2(-t.x, 0.0)));
      vec3 f = squash(fetch(uv + vec2(t.x, 0.0)));
      vec3 h = squash(fetch(uv + vec2(0.0, t.y)));
      vec3 mn4 = min(min(b, d), min(f, h));
      vec3 mx4 = max(max(b, d), max(f, h));
      vec3 hitMin = min(mn4, e) / (4.0 * mx4 + 1e-4);
      vec3 hitMax = (1.0 - max(mx4, e)) / (4.0 * mn4 - 4.0 - 1e-4);
      vec3 lobeRGB = max(-hitMin, hitMax);
      float lobe = max(-0.1875, min(max3(lobeRGB), 0.0)) * sharpen;
      vec3 r = (lobe * (b + d + f + h) + e) / (4.0 * lobe + 1.0);
      return unsquash(clamp(r, 0.0, 0.999));
    }

    // Supersampled scene → canvas: four bilinear taps over the output pixel's footprint,
    // weighted by 1 / (1 + luma) so a bright edge resolves like its tone-mapped look (no
    // stair-steps from a few HDR samples dominating).
    vec3 downsample(vec2 uv) {
      vec2 o = sceneTexel * downFootprint * 0.25;
      vec3 a = fetch(uv + vec2(-o.x, -o.y));
      vec3 b = fetch(uv + vec2(o.x, -o.y));
      vec3 c = fetch(uv + vec2(-o.x, o.y));
      vec3 d = fetch(uv + vec2(o.x, o.y));
      float wa = 1.0 / (1.0 + luma(a)), wb = 1.0 / (1.0 + luma(b)), wc = 1.0 / (1.0 + luma(c)), wd = 1.0 / (1.0 + luma(d));
      return (a * wa + b * wb + c * wc + d * wd) / (wa + wb + wc + wd);
    }

    vec3 sceneColor(vec2 uv) {
      // one result, one return: no early returns here (D3D11 warning X4000, see fetch)
      vec3 c = vec3(0.0);
      if (downFootprint > 0.0) c = downsample(uv);
      #ifdef USE_FXAA
      else c = fxaa(uv);
      #else
      else if (sharpen > 0.0) c = rcas(uv);
      else c = fetch(uv);
      #endif
      return c;
    }

    // ACES filmic fit (Hill), as in three.js.
    vec3 RRTAndODTFit(vec3 v) {
      vec3 a = v * (v + 0.0245786) - 0.000090537;
      vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081;
      return a / b;
    }
    vec3 aces(vec3 color) {
      const mat3 ACESInputMat = mat3(vec3(0.59719, 0.07600, 0.02840), vec3(0.35458, 0.90834, 0.13383), vec3(0.04823, 0.01566, 0.83777));
      const mat3 ACESOutputMat = mat3(vec3(1.60475, -0.10208, -0.00327), vec3(-0.53108, 1.10813, -0.07276), vec3(-0.07367, -0.00605, 1.07602));
      color *= exposure / 0.6;
      color = ACESInputMat * color;
      color = RRTAndODTFit(color);
      color = ACESOutputMat * color;
      return clamp(color, 0.0, 1.0);
    }
    vec3 toSRGB(vec3 c) {
      return mix(c * 12.92, pow(c, vec3(0.41666)) * 1.055 - 0.055, step(0.0031308, c));
    }
    float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
    void main() {
      vec3 c = sceneColor(vUv);
      #ifdef USE_AO
      c *= mix(vec3(1.0), texture2D(tAO, vUv).rgb, aoIntensity);
      #endif
      #ifdef USE_BLOOM
      c += texture2D(tBloom, vUv).rgb;
      #endif
      c = aces(c);
      float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
      c = mix(vec3(l), c, saturation);
      c = toSRGB(max(c, 0.0));
      c = (c - 0.5) * contrast + 0.5;
      // split tone: lift the shadows toward a cool tint, warm the highlights
      c = c * gain + lift * (1.0 - c);
      vec2 q = (vUv - 0.5) * vec2(aspect, 1.0);
      float v = smoothstep(0.35, 1.25, length(q) * 1.15);
      c *= 1.0 - vignette * v;
      c += (hash(gl_FragCoord.xy) - 0.5) / 255.0;
      gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
    }`,
};

export class Renderer {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly sun: THREE.DirectionalLight;
  readonly hemi: THREE.HemisphereLight;
  /** The battle sun's near and far-robot shadow maps and the static shadow cache. */
  readonly sunShadows: SunShadows;
  /** Grade used while the battle scene is shown. */
  readonly grade: GradeSettings = defaultGrade();
  /** Issue #76 (Display settings): brightness, a multiplier on every scene grade's exposure. */
  exposureScale = 1;
  /** Issue #76: the scenes' vignette on (each grade's own amount) or off. */
  vignetteOn = true;
  quality: QualityConfig;
  /** Frame timing for perf checks: last frame's CPU submit time (ms). */
  lastRenderMs = 0;
  /** When true, each render() waits for the GPU (finish + 1-pixel read): `lastSyncedMs`. */
  syncTiming = false;
  /** Last GPU-synced frame time (render + finish + readPixels), ms; valid while syncTiming. */
  lastSyncedMs = 0;
  /** Fraction of the pixel-ratio ceiling the 3D image renders at (dynamic resolution). */
  private _renderScale = 1;
  readonly gpuTimer: GpuTimer;
  private readonly syncPixel = new Uint8Array(4);

  private sceneTarget!: THREE.WebGLRenderTarget;
  private bloom: SideBloomPass | null = null;
  private gtao: SideGTAOPass | null = null;
  private finalMaterial!: THREE.ShaderMaterial;
  /** The final pass's material per shader variant (its defines), built once each. */
  private readonly finalMaterials = new Map<string, THREE.ShaderMaterial>();
  private readonly finalQuad = new FullScreenQuad();
  private pipeline!: Pipeline;
  private pipelineKey = '';
  /** Sizes the targets were last set for (resize() is a no-op when unchanged). */
  private sizedFor = '';
  private canvasSize: Size = { width: 1, height: 1 };
  private readonly canvasViewport = new THREE.Vector4();
  /** Benchmark / comparison override of the pipeline (scripts/*-bench.mjs --pipes); null in play. */
  private pipelineOverride: Partial<Pipeline> | null = null;
  /** Benchmark / comparison override of the shadow fields of the level (scripts/perf-bench.mjs --pipes); null in play. */
  private shadowOverride: Partial<QualityConfig> | null = null;
  private view: { scene: THREE.Scene; camera: THREE.PerspectiveCamera; grade: GradeSettings } | null = null;
  private builtFor: { scene: THREE.Scene; camera: THREE.Camera } | null = null;
  private readonly qualityListeners = new Set<(q: QualityConfig) => void>();

  /** ?quality= on the URL pins the level (perf checks / screenshots); settings changes are ignored. */
  readonly forcedQuality: QualityLevel | null = forcedQualityParam();
  /** The pinned config: ?quality='s level with the ?gfx= settings of the render checks folded in. */
  private readonly forcedConfig: QualityConfig | null = this.forcedQuality ? resolveQuality(this.forcedQuality, forcedGraphicsParam()) : null;
  /** Most MSAA samples the GPU gives the half-float scene target (issue #74; set once the context exists). */
  private maxSamples = Infinity;

  constructor(container: HTMLElement) {
    // before any lit material compiles
    installSplitSunShadows();
    this.quality = this.forcedConfig ?? QUALITY[initialQuality()];
    setCurrentQuality(this.quality);
    // no depth on the canvas: only the final full-screen pass draws there
    this.renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance', stencil: false, depth: false });
    this.maxSamples = hdrMaxSamples(this.renderer);
    this.renderer.setPixelRatio(this.pixelRatioCeiling);
    this.renderer.setSize(container.clientWidth || window.innerWidth, container.clientHeight || window.innerHeight);
    this.gpuTimer = new GpuTimer(this.renderer.getContext());
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    // render() asks for one shadow update per frame; with autoUpdate every renderer.render()
    // (the AO normal pass too) re-rendered every shadow map
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.info.autoReset = false;
    this.renderer.domElement.id = 'game-canvas';
    container.appendChild(this.renderer.domElement);

    this.camera = new THREE.PerspectiveCamera(70, 16 / 9, 0.1, 900);
    this.hemi = new THREE.HemisphereLight(0xcfe0ff, 0x5a4636, 1.1);
    this.scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight(0xfff0d8, 2.4);
    this.sun.castShadow = true;
    this.scene.add(this.sun, this.sun.target);
    this.sunShadows = new SunShadows(this.sun, this.scene, this.quality, this.renderer.capabilities.maxTextureSize);
    this.applyShadowQuality();
    this.buildComposer();
    this.resize();
    window.addEventListener('resize', () => this.resize());
    // battle-camera test helpers (scripts/shots/world.mjs), dev server only
    if (import.meta.env.DEV) installCameraProbe(this);
  }

  // ------------------------------------------------------------------ quality

  /**
   * Run this config (render/perf/PerfManager: a level with the player's overrides folded in,
   * world/graphicsSettings.ts). Shadows and the frame pipeline change at once; texture size and
   * set-dressing density are read when a world is built, so they show from the next battle.
   * `?quality=` pins its level's config (with the checks' ?gfx= settings) and ignores every change.
   */
  setQualityConfig(cfg: QualityConfig): void {
    const q = this.forcedConfig ?? cfg;
    if (sameQuality(q, this.quality)) return;
    const shadowsChanged = SHADOW_KEYS.some((k) => q[k] !== this.quality[k]);
    this.quality = { ...q };
    setCurrentQuality(this.quality);
    // only what changed (issue #73: a change mid-battle must not hitch): the shadow maps when a
    // shadow field did; the targets and the final shader when the pipeline did (resize compares)
    if (shadowsChanged) this.applyShadowQuality();
    this.resize();
    for (const l of this.qualityListeners) l(this.quality);
  }

  /**
   * Pixel ratio of the internal scene image at full render scale: the screen's ratio up to the
   * level's cap, × the supersample factor (High on 1× screens). The canvas itself is always native.
   */
  get pixelRatioCeiling(): number {
    const w = Math.max(1, window.innerWidth);
    const dpr = window.devicePixelRatio || 1;
    return renderSizes(w, Math.max(1, window.innerHeight), dpr, this.quality, 1, this.pipeline ?? this.effectivePipeline(dpr)).scene.width / w;
  }

  /** The screen's own pixel ratio (the canvas buffer's). */
  get nativePixelRatio(): number {
    return window.devicePixelRatio || 1;
  }

  /** The screen and GPU as the graphics menu needs them (which options it offers, what the preset renders). */
  get graphicsEnv(): GraphicsEnv {
    return { devicePixelRatio: this.nativePixelRatio, maxSamples: this.maxSamples };
  }

  get renderScale(): number {
    return this._renderScale;
  }

  /** Change the 3D render scale (fraction of the pixel-ratio ceiling); resizes the scene target only. */
  setRenderScale(scale: number): void {
    const s = Math.max(0.1, Math.min(1, scale));
    if (Math.abs(s - this._renderScale) < 1e-4) return;
    this._renderScale = s;
    this.resize();
  }

  /** Called when the quality level changes (world view rebuilds density-dependent parts). */
  onQualityChange(fn: (q: QualityConfig) => void): () => void {
    this.qualityListeners.add(fn);
    return () => this.qualityListeners.delete(fn);
  }

  /**
   * Comparison switch (scripts/perf-bench.mjs --pipes, shots): override shadow fields of the
   * current level in place, e.g. { nearShadowSize: 4096 } or { shadowRadius: 1.5 }.
   */
  setShadowOverride(o: Partial<QualityConfig> | null): void {
    this.shadowOverride = o;
    this.applyShadowQuality();
  }

  private applyShadowQuality(): void {
    const q = this.shadowOverride ? { ...this.quality, ...this.shadowOverride } : this.quality;
    const plan = shadowPlanFor(q, this.renderer.capabilities.maxTextureSize);
    const s = this.sun.shadow;
    if (s.mapSize.x !== plan.whole.size) {
      s.mapSize.set(plan.whole.size, plan.whole.size);
      s.map?.dispose();
      s.map = null;
    }
    s.radius = plan.radius;
    // Shadows Off (and back on): SunShadows switches all three maps
    this.sunShadows.configure(q);
  }

  /** Shadow settings shared by every key light (garage too). */
  configureShadow(light: THREE.DirectionalLight | THREE.SpotLight, size = this.quality.shadowMapSize): void {
    light.castShadow = true;
    enableShadowProxyLayer(light);
    light.shadow.mapSize.set(size, size);
    light.shadow.radius = this.quality.shadowRadius;
  }

  // ------------------------------------------------------------------ battle palette

  applyPalette(map: MapDef): void {
    const p = map.palette;
    this.scene.background = new THREE.Color(p.sky);
    this.scene.fog = new THREE.Fog(p.fog, p.fogNear, p.fogFar);
    this.hemi.color.set(p.sky);
    this.hemi.groundColor.set(p.hemiGround);
    this.sun.color.set(p.sun);
    this.sun.intensity = p.sunIntensity;
    const d = new THREE.Vector3(...p.sunDir).normalize();
    this.fitSunShadow(d, map.bounds.minX, map.bounds.maxX, map.bounds.minZ, map.bounds.maxZ, -1, 16);
  }

  /**
   * Point the key light along `dirFrom` (direction light comes FROM) and fit its
   * orthographic shadow frustum tightly around the box, in light space.
   */
  fitSunShadow(dirFrom: THREE.Vector3, minX: number, maxX: number, minZ: number, maxZ: number, minY: number, maxY: number): void {
    const cx = (minX + maxX) / 2;
    const cz = (minZ + maxZ) / 2;
    const center = new THREE.Vector3(cx, 0, cz);
    const d = dirFrom.clone().normalize();
    const radius = Math.hypot(maxX - minX, maxY - minY, maxZ - minZ) * 0.6 + 10;
    this.sun.position.copy(center).addScaledVector(d, radius);
    this.sun.target.position.copy(center);
    this.sun.updateMatrixWorld();
    this.sun.target.updateMatrixWorld();
    const look = new THREE.Matrix4().lookAt(this.sun.position, center, new THREE.Vector3(0, 1, 0));
    const inv = look.clone().invert();
    const lo = new THREE.Vector3(Infinity, Infinity, Infinity);
    const hi = new THREE.Vector3(-Infinity, -Infinity, -Infinity);
    const v = new THREE.Vector3();
    for (const x of [minX - 3, maxX + 3])
      for (const y of [minY, maxY])
        for (const z of [minZ - 3, maxZ + 3]) {
          v.set(x, y, z).sub(this.sun.position).applyMatrix4(inv);
          lo.min(v);
          hi.max(v);
        }
    const cam = this.sun.shadow.camera;
    cam.left = lo.x;
    cam.right = hi.x;
    cam.bottom = lo.y;
    cam.top = hi.y;
    cam.near = Math.max(0.5, -hi.z - 5);
    cam.far = -lo.z + 5;
    cam.updateProjectionMatrix();
    // Texel-size-aware biases: no acne on flat floors, no peter-panning under crates.
    const texel = Math.max(cam.right - cam.left, cam.top - cam.bottom) / this.sun.shadow.mapSize.x;
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = Math.min(0.08, texel * 1.4);
    // the near map's depth reaches higher (tall scenery outside the box shades into it)
    this.sunShadows.setMap([d.x, d.y, d.z], { min: [minX - 3, minY, minZ - 3], max: [maxX + 3, maxY + 10, maxZ + 3] });
  }

  // ------------------------------------------------------------------ views

  /** Render another scene (garage stage) instead of the battle scene. */
  setView(scene: THREE.Scene, camera: THREE.PerspectiveCamera, grade?: GradeSettings): void {
    this.view = { scene, camera, grade: grade ?? this.grade };
    this.resize();
  }

  clearView(scene?: THREE.Scene): void {
    if (scene && this.view && this.view.scene !== scene) return;
    this.view = null;
    this.resize();
  }

  get activeScene(): THREE.Scene {
    return this.view?.scene ?? this.scene;
  }

  get activeCamera(): THREE.PerspectiveCamera {
    return this.view?.camera ?? this.camera;
  }

  private buildComposer(): void {
    this.sceneTarget?.dispose();
    this.gtao?.dispose();
    this.bloom?.dispose();
    const q = this.quality;
    const dpr = window.devicePixelRatio || 1;
    const p = this.effectivePipeline(dpr);
    this.pipeline = p;
    this.pipelineKey = pipelineKey(p);
    const sizes = renderSizes(window.innerWidth, window.innerHeight, dpr, q, this._renderScale, p);
    const s = sizes.scene;
    this.sceneTarget = new THREE.WebGLRenderTarget(s.width, s.height, { type: THREE.HalfFloatType, samples: p.msaa, stencilBuffer: false });
    this.sceneTarget.texture.name = 'Boltyard.scene';
    // the AO chain draws its own depth; nothing reads the scene depth after the scene pass
    this.sceneTarget.resolveDepthBuffer = false;
    const scene = this.activeScene;
    const camera = this.activeCamera;
    this.gtao = null;
    if (p.ao) {
      const gtao = new SideGTAOPass(scene, camera, 2, 2);
      gtao.blendIntensity = 0.85;
      gtao.updateGtaoMaterial({ radius: 0.6, distanceExponent: 1.5, thickness: 1.5, scale: 1.0, samples: 8 });
      gtao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 8 });
      this.gtao = gtao;
    }
    this.bloom = null;
    if (p.bloom) {
      this.bloom = new SideBloomPass(new THREE.Vector2(2, 2), 0.45, 0.28, BLOOM_THRESHOLD);
      // soft knee: only HDR emissives (lamps, molten metal, muzzle flashes) reach the threshold
      (this.bloom as unknown as BloomInternals).highPassUniforms['smoothWidth']!.value = 0.6;
    }
    const defines: Record<string, string> = {};
    if (p.bloom) defines.USE_BLOOM = '';
    if (p.ao) defines.USE_AO = '';
    if (p.postAA === 'fxaa') defines.USE_FXAA = '';
    // one material per variant, kept: switching back (an Anti-aliasing or Bloom change mid-battle)
    // reuses its compiled program instead of compiling it again
    const variant = Object.keys(defines).sort().join('|');
    let finalMaterial = this.finalMaterials.get(variant);
    if (!finalMaterial) {
      finalMaterial = new THREE.ShaderMaterial({
        name: FinalShader.name,
        uniforms: THREE.UniformsUtils.clone(FinalShader.uniforms),
        vertexShader: FinalShader.vertexShader,
        fragmentShader: FinalShader.fragmentShader,
        defines,
        depthTest: false,
        depthWrite: false,
      });
      this.finalMaterials.set(variant, finalMaterial);
    }
    this.finalMaterial = finalMaterial;
    this.finalQuad.material = this.finalMaterial;
    this.builtFor = { scene, camera };
    this.sizedFor = '';
  }

  private effectivePipeline(dpr: number): Pipeline {
    const p = pipelineFor(this.quality, dpr, this.maxSamples);
    return this.pipelineOverride ? { ...p, ...this.pipelineOverride } : p;
  }

  /** Force parts of the pipeline (benchmarks and A/B screenshots only); null restores pipelineFor. */
  setPipelineOverride(o: Partial<Pipeline> | null): void {
    this.pipelineOverride = o;
    this.buildComposer();
    this.resize();
  }

  /** Resolution of the internal scene target (what the 3D image renders at). */
  get sceneSize(): Size {
    return { width: this.sceneTarget.width, height: this.sceneTarget.height };
  }

  /** The pipeline the renderer is built with (pipelineFor at the current level and screen). */
  get activePipeline(): Pipeline {
    return this.pipeline;
  }

  resize(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const dpr = window.devicePixelRatio || 1;
    if (!this.sceneTarget || pipelineKey(this.effectivePipeline(dpr)) !== this.pipelineKey) this.buildComposer();
    const sizes = renderSizes(w, h, dpr, this.quality, this._renderScale, this.pipeline);
    for (const cam of [this.camera, this.view?.camera]) {
      if (!cam) continue;
      cam.aspect = w / h;
      cam.updateProjectionMatrix();
    }
    const key = `${w}x${h}@${dpr}:${sizes.scene.width}x${sizes.scene.height}`;
    if (key === this.sizedFor) return;
    this.sizedFor = key;
    this.canvasSize = sizes.canvas;
    const s = sizes.scene;
    // three's pixel ratio = the scene's, so points and getDrawingBufferSize follow the image
    const pr = s.width / w;
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(w, h);
    // ... while the canvas itself keeps the native device pixels (the final pass fills it)
    const canvas = this.renderer.domElement;
    if (canvas.width !== sizes.canvas.width) canvas.width = sizes.canvas.width;
    if (canvas.height !== sizes.canvas.height) canvas.height = sizes.canvas.height;
    this.sceneTarget.setSize(s.width, s.height);
    // side chains are sized from CSS pixels (they are soft anyway), never above the scene
    const css = (f: number): [number, number] => [Math.max(2, Math.round(Math.min(s.width, w * f))), Math.max(2, Math.round(Math.min(s.height, h * f)))];
    if (this.bloom) this.bloom.setSize(...css(this.pipeline.bloomScale));
    if (this.gtao) this.gtao.setSize(...css(this.pipeline.aoScale));
    const u = this.finalMaterial.uniforms as typeof FinalShader.uniforms;
    u.tScene.value = this.sceneTarget.texture;
    u.sceneTexel.value.set(1 / s.width, 1 / s.height);
    const ratio = s.width / sizes.canvas.width;
    u.downFootprint.value = ratio > 1.01 ? ratio : 0;
    u.sharpen.value = ratio < 0.99 ? this.pipeline.sharpen : 0;
    if (this.bloom) u.tBloom.value = this.bloom.texture;
    if (this.gtao) u.tAO.value = this.gtao.texture;
  }

  /** Build the composer's targets and passes for this scene and camera, unless they already are. */
  private ensureComposer(scene: THREE.Scene, camera: THREE.PerspectiveCamera): void {
    if (this.builtFor && this.builtFor.scene === scene && this.builtFor.camera === camera) return;
    this.buildComposer();
    this.resize();
  }

  render(): void {
    const scene = this.activeScene;
    const camera = this.activeCamera;
    this.ensureComposer(scene, camera);
    const g = this.view?.grade ?? this.grade;
    const u = this.finalMaterial.uniforms as typeof FinalShader.uniforms;
    u.exposure.value = g.exposure * this.exposureScale;
    u.saturation.value = g.saturation;
    u.contrast.value = g.contrast;
    u.lift.value.copy(g.lift);
    u.gain.value.copy(g.gain);
    u.vignette.value = vignetteAmount(this.vignetteOn, g.vignette);
    u.aspect.value = camera.aspect;
    if (this.bloom) this.bloom.strength = g.bloomStrength;
    const r = this.renderer;
    const t0 = performance.now();
    r.info.reset();
    this.gpuTimer.begin();
    // shadow maps at most once per frame (the AO normal pass renders the scene again); in battle
    // only the maps the split sun asks for (the whole-map one is cached)
    r.shadowMap.needsUpdate = scene === this.scene ? this.sunShadows.update(camera) : true;
    r.setRenderTarget(this.sceneTarget);
    r.render(scene, camera);
    this.gtao?.renderAO(r);
    this.bloom?.renderBloom(r, this.sceneTarget);
    r.setRenderTarget(null);
    r.state.viewport(this.canvasViewport.set(0, 0, this.canvasSize.width, this.canvasSize.height));
    this.finalQuad.render(r);
    this.gpuTimer.end();
    this.lastRenderMs = performance.now() - t0;
    if (this.syncTiming) {
      const gl = r.getContext();
      gl.finish();
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, this.syncPixel);
      this.lastSyncedMs = performance.now() - t0;
    }
  }

  /**
   * Compile the battle scene's shader programs before its first frame (call behind the loading
   * screen once the match's views are in the scene): the battle lights the scene with three
   * shadowed directional lights where the garage has one, so without this every lit
   * material compiles anew on the first battle frame. Uses parallel compilation where the
   * browser offers it (KHR_parallel_shader_compile).
   *
   * three.js keys a program on the render target it is drawn into (output colour space, tone
   * mapping): the scene pass draws into the linear HalfFloat `sceneTarget`, so the compile must
   * run with that target bound. Compiled for the canvas instead, every program is built a second
   * time on the first frame (issue #71: the first frame stayed at ~4 s on a fresh Chrome).
   */
  async compileBattle(): Promise<void> {
    const scene = this.scene;
    const camera = this.camera;
    // the targets the first battle frame will use (a view still on screen keeps its own; every
    // scene target has the same format, which is all the program parameters read from it)
    if (this.activeScene === scene && this.activeCamera === camera) this.ensureComposer(scene, camera);
    camera.updateMatrixWorld();
    // the split sun's lights and casters as the first frame will have them
    this.sunShadows.update(camera);
    const r = this.renderer;
    const previous = r.getRenderTarget();
    let ready: Promise<unknown>;
    try {
      r.setRenderTarget(this.sceneTarget);
      // the program parameters are read in this synchronous part; the promise only polls readiness.
      // Without KHR_parallel_shader_compile (SwiftShader in CI, some drivers) compileAsync gains
      // nothing and three.js logs a warning that fails the browser checks: compile directly.
      if (r.extensions.has('KHR_parallel_shader_compile')) ready = r.compileAsync(scene, camera);
      else {
        r.compile(scene, camera);
        ready = Promise.resolve();
      }
    } finally {
      r.setRenderTarget(previous);
    }
    await ready;
  }
}

/**
 * Most MSAA samples the GPU offers for the RGBA16F scene target (issue #74). WebGL2's MAX_SAMPLES
 * is for the formats it guarantees; a half-float target may get fewer, which only the per-format
 * query tells (`getInternalformatParameter(RENDERBUFFER, RGBA16F, SAMPLES)`, needs
 * EXT_color_buffer_float, which three enables). Falls back to MAX_SAMPLES when the query fails
 * (WebGL answers null and records a GL error rather than throwing), as before this query.
 */
function hdrMaxSamples(renderer: THREE.WebGLRenderer): number {
  const max = renderer.capabilities.maxSamples;
  try {
    const gl = renderer.getContext() as WebGL2RenderingContext;
    const counts = gl.getInternalformatParameter(gl.RENDERBUFFER, gl.RGBA16F, gl.SAMPLES) as Int32Array | null;
    if (!counts) {
      gl.getError(); // clear the error the failed query left
      return max;
    }
    // an empty list: the format cannot be multisampled at all
    return counts.length ? Math.min(max, Math.max(...counts)) : 0;
  } catch {
    return max;
  }
}

/** Identity of a pipeline: a change rebuilds the targets and the final shader. */
function pipelineKey(p: Pipeline): string {
  return `${p.msaa}|${p.ao}|${p.aoScale}|${p.bloom}|${p.bloomScale}|${p.postAA}|${p.sharpen}|${p.supersample}`;
}
