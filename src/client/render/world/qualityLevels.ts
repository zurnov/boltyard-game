// Quality level names and order (Stage 10), the per-level settings and the frame pipeline they
// select (perf pass: pipelineFor, renderSizes): pure, no DOM, so the Auto-quality rules in
// render/perf/ and the pipeline can be unit-tested in Node. quality.ts re-exports these.

export type QualityLevel = 'low' | 'medium' | 'high';
/** What the player chose: a level, or 'auto' (the game picks; render/perf/PerfManager). */
export type QualitySetting = QualityLevel | 'auto';
export const QUALITY_LEVELS: readonly QualityLevel[] = ['low', 'medium', 'high'];
/** Device-level record of the Auto pick (render/perf/autoQuality.ts owns its shape). */
export const AUTO_QUALITY_KEY = 'boltyard.perf.v1';

export function isQualityLevel(v: unknown): v is QualityLevel {
  return v === 'low' || v === 'medium' || v === 'high';
}

export function isQualitySetting(v: unknown): v is QualitySetting {
  return v === 'auto' || isQualityLevel(v);
}

/** One level down (null below Low). */
export function lowerLevel(l: QualityLevel): QualityLevel | null {
  const i = QUALITY_LEVELS.indexOf(l);
  return i > 0 ? QUALITY_LEVELS[i - 1]! : null;
}

/** One level up (null above High). */
export function higherLevel(l: QualityLevel): QualityLevel | null {
  const i = QUALITY_LEVELS.indexOf(l);
  return i >= 0 && i < QUALITY_LEVELS.length - 1 ? QUALITY_LEVELS[i + 1]! : null;
}

export interface QualityConfig {
  level: QualityLevel;
  /** Max pixel ratio of the internal 3D image (the screen's own ratio up to this); the canvas is always native. */
  maxPixelRatio: number;
  /** Shadow map size of the key light (0 = no shadows); in battle the cached whole-map sun shadow. */
  shadowMapSize: number;
  /** Battle: the camera-following near sun shadow map, texels per side (render/shadows/shadowPlan.ts). */
  nearShadowSize: number;
  /** Battle: side of the near shadow box, metres. */
  nearShadowExtent: number;
  /** Battle: shadow map of the robots outside the near box (whole map, proxies), texels per side. */
  farShadowSize: number;
  /** Battle: the far-robot shadow map is re-rendered every this many frames (and on every hand-over). */
  farShadowEvery: number;
  /** PCF softness radius. */
  shadowRadius: number;
  /** Bloom on emissives; resolution of the bloom chain as a fraction of the CSS-pixel size (0 = off). */
  bloomScale: number;
  /** Multisampled scene target on screens under 1.5× (0 = off, FXAA instead); see `pipelineFor`. */
  msaa: number;
  /** Multisampled scene target at 1.5× and above (0 = off; no post AA there, the pixels are small). */
  msaaHiDpi: number;
  /** Internal resolution over native on screens under 1.5× (> 1 supersamples; the final pass downsamples). */
  supersample: number;
  /** Ground-truth ambient occlusion side chain on screens under 1.5× (above, it costs a scene re-render for no visible gain). */
  ao: boolean;
  /** Resolution of the AO buffers as a fraction of the CSS-pixel size (capped at the buffer). */
  aoScale: number;
  /** Edge of procedural canvas textures, px. */
  textureSize: number;
  /** 0..1 multiplier for decoration and ambient particle counts. */
  density: number;
  /**
   * Issue #75: fixed render scale, fraction of the level's native ratio (≤ 1; above 100 % is
   * `supersample`). Dynamic resolution, when on, works below it.
   */
  renderScale: number;
  /** Issue #75: dynamic resolution (render/perf/resolutionController.ts) on. */
  dynres: boolean;
  /** Issue #75: the frame rate dynamic resolution aims for, fps; 0 = the display's rate (up to 144). */
  targetFps: number;
  // Optional fields: set only by a player's override (world/graphicsSettings.ts), absent from the
  // three levels, so a preset's config (and its telemetry code) is what it was before them.
  /**
   * Issue #73: false = "Shadows Off": no battle sun shadow pass at all, robots get a blob shadow
   * (render/shadows/blobShadows.ts). Absent = on. The garage key light is not affected.
   */
  sunShadows?: boolean;
  /** Issue #74: the player's anti-aliasing choice; absent = the level's own rule (`msaa` / `msaaHiDpi` by screen density). */
  antiAliasing?: AntiAliasing;
}

/** Issue #74: the anti-aliasing choices (pipelineFor turns one into MSAA samples and post AA). */
export type AntiAliasing = 'off' | 'fxaa' | 'msaa2' | 'msaa2+fxaa' | 'msaa4' | 'msaa8';

export const QUALITY: Record<QualityLevel, QualityConfig> = {
  // perf pass (garage 30 fps / blurry): every level renders at the screen's own pixel ratio
  // (Medium/High up to 2, Low up to 1.5) instead of 1 — the old cap made HiDPI screens
  // (Retina, 125–150 % Windows laptops) upscale a 1× image. The extra pixels are paid for by
  // effects that no longer scale with the device ratio: bloom and AO are sized from CSS pixels.
  // Frame pipeline pass (M1 Pro, 1512×900 @2 and 1920×1080 @1, crops in shots/frame/): at 2×
  // FXAA softened painted detail and MSAA 4 cost ≈ 3 ms over none, MSAA 2 ≈ 1.5 ms (High only);
  // AO off at 2× (same look in crops, a whole scene re-render). On 1× screens High renders
  // 1.5× supersampled with MSAA 2 (sharper than MSAA 4 at native, at a similar cost there).
  low: { level: 'low', maxPixelRatio: 1.5, shadowMapSize: 1024, nearShadowSize: 1024, nearShadowExtent: 32, farShadowSize: 1024, farShadowEvery: 4, shadowRadius: 1.5, bloomScale: 0, msaa: 0, msaaHiDpi: 0, ao: false, aoScale: 0, supersample: 1, textureSize: 256, density: 0.45, renderScale: 1, dynres: true, targetFps: 60 },
  medium: { level: 'medium', maxPixelRatio: 2, shadowMapSize: 2048, nearShadowSize: 2048, nearShadowExtent: 40, farShadowSize: 2048, farShadowEvery: 3, shadowRadius: 2.5, bloomScale: 0.5, msaa: 0, msaaHiDpi: 0, ao: false, aoScale: 0, supersample: 1, textureSize: 512, density: 0.8, renderScale: 1, dynres: true, targetFps: 60 },
  high: { level: 'high', maxPixelRatio: 2, shadowMapSize: 4096, nearShadowSize: 3072, nearShadowExtent: 48, farShadowSize: 2048, farShadowEvery: 3, shadowRadius: 3, bloomScale: 0.5, msaa: 2, msaaHiDpi: 2, ao: true, aoScale: 0.5, supersample: 1.5, textureSize: 1024, density: 1, renderScale: 1, dynres: true, targetFps: 60 },
};

/** Anti-aliasing applied to the image after the scene pass (folded into the final pass). */
export type PostAA = 'none' | 'fxaa';

/**
 * The frame pipeline for a level on a screen: which passes run and at what resolution.
 * Renderer.buildComposer builds exactly this; renderSizes() gives the buffer sizes.
 * Shape: scene pass (HDR half-float target, optionally multisampled) → small side chains that
 * only read it (bloom mips, AO at a fraction of the CSS size) → ONE final pass to the canvas
 * (upscale / downsample, post anti-aliasing, sharpening, AO, bloom, tone map, grade, sRGB).
 */
export interface Pipeline {
  /** MSAA samples of the scene target (0 = off). */
  msaa: number;
  /** Ambient occlusion (GTAO) side chain, applied in the final pass. */
  ao: boolean;
  /** AO buffers as a fraction of the CSS-pixel size (0 when off). */
  aoScale: number;
  /** Bloom chain (emissives), added in the final pass. */
  bloom: boolean;
  /** Bloom chain as a fraction of the CSS-pixel size (0 when off). */
  bloomScale: number;
  /** Post anti-aliasing done inside the final pass. */
  postAA: PostAA;
  /** Contrast-adaptive sharpening (RCAS, 0..1) used while the internal image is upscaled. */
  sharpen: number;
  /** Internal scene resolution over the level's native ratio at full render scale (> 1 supersamples). */
  supersample: number;
  /** Passes that touch every pixel of a canvas-sized (or larger) target per frame, the scene pass included. */
  fullResPasses: number;
}

/**
 * RCAS sharpness (FSR1's linear "sharpness", 1 = its maximum) used while dynamic resolution
 * upscales: half strength, picked from 1:1 crops at 70 % scale on a 2× screen.
 */
export const UPSCALE_SHARPEN = 0.5;

/** Issue #74: what each anti-aliasing choice asks for (MSAA samples, FXAA in the final pass). */
export const ANTI_ALIASING: Record<AntiAliasing, { msaa: number; fxaa: boolean }> = {
  off: { msaa: 0, fxaa: false },
  fxaa: { msaa: 0, fxaa: true },
  msaa2: { msaa: 2, fxaa: false },
  'msaa2+fxaa': { msaa: 2, fxaa: true },
  msaa4: { msaa: 4, fxaa: false },
  msaa8: { msaa: 8, fxaa: false },
};

/** The anti-aliasing choice a pipeline renders (MSAA 4× or 8× with FXAA reads as the MSAA alone: no such choice). */
export function antiAliasingOf(p: Pick<Pipeline, 'msaa' | 'postAA'>): AntiAliasing {
  const fxaa = p.postAA === 'fxaa';
  const keys = Object.keys(ANTI_ALIASING) as AntiAliasing[];
  return keys.find((k) => ANTI_ALIASING[k].msaa === p.msaa && ANTI_ALIASING[k].fxaa === fxaa) ?? keys.find((k) => ANTI_ALIASING[k].msaa === p.msaa && !ANTI_ALIASING[k].fxaa)!;
}

/** The most MSAA samples ≤ `want` a GPU with `maxSamples` for the HDR target can give (8, 4, 2 or 0). */
export function samplesWithin(want: number, maxSamples: number): number {
  let s = want;
  while (s > 1 && s > maxSamples) s /= 2;
  return s > 1 ? s : 0;
}

/**
 * The pipeline for a quality config at a device pixel ratio. `maxSamples`: the most MSAA samples
 * the GPU offers for the half-float scene target (Renderer.maxSamples; WebGL2 cannot always do
 * as many for RGBA16F as its MAX_SAMPLES says). Anti-aliasing: the player's choice
 * (`q.antiAliasing`, issue #74) at any density, else the level's own rule: `msaa` under 1.5×
 * (FXAA when that is 0), `msaaHiDpi` at 1.5× and above (no post AA: the pixels are small).
 * An MSAA choice the GPU cannot do at all falls back to FXAA.
 */
export function pipelineFor(q: QualityConfig, devicePixelRatio: number, maxSamples = Infinity): Pipeline {
  const hiDpi = devicePixelRatio >= 1.5;
  const choice = q.antiAliasing ? ANTI_ALIASING[q.antiAliasing] : null;
  const msaa = samplesWithin(choice ? choice.msaa : hiDpi ? q.msaaHiDpi : q.msaa, maxSamples);
  const postAA: PostAA = choice ? (choice.fxaa || (choice.msaa > 0 && msaa === 0) ? 'fxaa' : 'none') : hiDpi || msaa > 0 ? 'none' : 'fxaa';
  const ao = q.ao && !hiDpi;
  return {
    msaa,
    ao,
    aoScale: ao ? q.aoScale : 0,
    bloom: q.bloomScale > 0,
    bloomScale: q.bloomScale,
    postAA,
    sharpen: UPSCALE_SHARPEN,
    supersample: hiDpi ? 1 : q.supersample,
    // the scene pass and the final pass; bloom and AO run at a fraction of the CSS size
    fullResPasses: 2,
  };
}

/** Supersampling stops at this many internal pixels (a 3024×1800 Retina buffer). */
export const MAX_SUPERSAMPLE_PIXELS = 3024 * 1800;

export interface Size {
  width: number;
  height: number;
}

/**
 * Buffer sizes for a window: the canvas always holds the screen's native device pixels (the
 * final pass writes it; the browser never stretches the frame); the internal scene target is
 * the level's ratio (min(devicePixelRatio, maxPixelRatio)) × supersample × the player's render
 * scale (issue #75) × the dynamic render scale.
 */
export function renderSizes(cssWidth: number, cssHeight: number, devicePixelRatio: number, q: QualityConfig, scale: number, p: Pipeline = pipelineFor(q, devicePixelRatio)): { canvas: Size; scene: Size } {
  const native = Math.min(devicePixelRatio, q.maxPixelRatio);
  let ss = p.supersample;
  if (ss > 1) {
    // never more pixels than a Retina laptop renders natively (and never less than native)
    const cap = Math.sqrt(MAX_SUPERSAMPLE_PIXELS / Math.max(1, cssWidth * native * cssHeight * native));
    ss = Math.max(1, Math.min(ss, cap));
  }
  const ratio = native * ss * q.renderScale * scale;
  return {
    canvas: { width: Math.max(1, Math.floor(cssWidth * devicePixelRatio)), height: Math.max(1, Math.floor(cssHeight * devicePixelRatio)) },
    scene: { width: Math.max(1, Math.round(cssWidth * ratio)), height: Math.max(1, Math.round(cssHeight * ratio)) },
  };
}
