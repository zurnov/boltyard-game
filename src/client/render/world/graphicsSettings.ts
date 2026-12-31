// Graphics settings (issue #70): a preset plus a sparse set of per-setting overrides, resolved to
// the QualityConfig the renderer runs. Pure, no DOM, so the rules are unit-tested in Node
// (tests/graphicsSettings.test.ts).

import { ANTI_ALIASING, antiAliasingOf, pipelineFor, QUALITY, samplesWithin, type AntiAliasing, type QualityConfig, type QualityLevel, type QualitySetting } from './qualityLevels';

/** One option of a setting: the stored value and what the menu shows. */
export interface GraphicsOption {
  value: string;
  label: string;
}

/**
 * One player-facing graphics setting. A new setting (#73 shadows, #74 anti-aliasing, #75 render
 * scale, #76 field of view…) is one more entry in GRAPHICS_SETTINGS: the options, the value a
 * config already has, and how a chosen value is folded into a config.
 */
export interface GraphicsSetting {
  /** Key in Settings.graphics. */
  key: string;
  label: string;
  /** One line for the menu tooltip. */
  tip: string;
  options: readonly GraphicsOption[];
  /** True when the change needs the world rebuilt (texture size, set-dressing density): it shows from the next battle. */
  nextBattle?: boolean;
  /**
   * The option a config has (what the preset gives when nothing is overridden). `env`: the screen
   * and GPU, for a setting whose rendered value depends on them (Anti-aliasing); the others ignore it.
   */
  current(q: QualityConfig, env?: GraphicsEnv): string;
  /** The config with this setting at `value` (one of `options`); never mutates `q`. */
  apply(q: QualityConfig, value: string): QualityConfig;
  /** False for an option this screen / GPU cannot render (it is not offered); absent = every option is. */
  available?(value: string, env: GraphicsEnv): boolean;
}

/** What the menu needs to know about the device (Renderer.graphicsEnv). */
export interface GraphicsEnv {
  devicePixelRatio: number;
  /** Most MSAA samples the GPU offers for the half-float scene target (0 = none). */
  maxSamples: number;
}

/** Used when no environment is given: a 1× screen and a GPU without a sample limit. */
const ANY_ENV: GraphicsEnv = { devicePixelRatio: 1, maxSamples: Infinity };

/** The options of a setting this device can render (what the menu offers). */
export function optionsFor(s: GraphicsSetting, env: GraphicsEnv): readonly GraphicsOption[] {
  return s.available ? s.options.filter((o) => s.available!(o.value, env)) : s.options;
}

const LEVEL_OPTIONS: readonly GraphicsOption[] = [
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Medium' },
  { value: 'high', label: 'High' },
];

const ON_OFF: readonly GraphicsOption[] = [
  { value: 'off', label: 'Off' },
  { value: 'on', label: 'On' },
];

/** Issue #75: render scale, percent of the screen's resolution (above 100: supersampling). */
const RENDER_SCALES: readonly GraphicsOption[] = [50, 60, 70, 80, 90, 100, 125, 150, 200].map((p) => ({ value: String(p), label: `${p} %` }));

/** Issue #75: what dynamic resolution aims for ('display': the display's rate, up to 144). */
const FPS_TARGETS: readonly GraphicsOption[] = [
  { value: '30', label: '30 fps' },
  { value: '60', label: '60 fps' },
  { value: 'display', label: 'Display rate (up to 144)' },
];

/**
 * A LEVEL_OPTIONS value as a level. resolveQuality only hands `apply` values from the entry's own
 * options, so this holds while an entry offers LEVEL_OPTIONS; an entry that offers more has its
 * own table instead of QUALITY[asLevel(v)] (Shadows: SHADOW_TABLE).
 */
const asLevel = (v: string): QualityLevel => v as QualityLevel;

/** The level whose value of `k` the config has (its own level when none matches). */
const levelWith = (q: QualityConfig, k: keyof QualityConfig): string => LEVEL_OPTIONS.find((o) => QUALITY[asLevel(o.value)][k] === q[k])?.value ?? q.level;

/** The QualityConfig fields "Shadows" sets together (with `sunShadows`, all the shadow maps are made from). */
export const SHADOW_FIELDS =['shadowMapSize', 'nearShadowSize', 'nearShadowExtent', 'farShadowSize', 'farShadowEvery', 'shadowRadius'] as const;

const pickFields = <K extends keyof QualityConfig>(from: QualityConfig, keys: readonly K[]): Pick<QualityConfig, K> => Object.fromEntries(keys.map((k) => [k, from[k]])) as Pick<QualityConfig, K>;

/** Issue #73: the Shadows choices with maps (Off has none). */
type ShadowQuality = 'low' | 'medium' | 'high' | 'ultra';

const SHADOW_OPTIONS: readonly GraphicsOption[] = [{ value: 'off', label: 'Off' }, ...LEVEL_OPTIONS, { value: 'ultra', label: 'Ultra' }];

/**
 * The shadow fields of each Shadows choice: Low / Medium / High are the levels' own (what those
 * presets render), Ultra a 4096 near map over High's 48 m (1.2 cm per texel) and the far-robot map
 * re-rendered every 2nd frame instead of every 3rd. The whole-map map stays at High's 4096: it is
 * cached and only shows outside the near box.
 */
const SHADOW_TABLE: Record<ShadowQuality, Pick<QualityConfig, (typeof SHADOW_FIELDS)[number]>> = {
  low: pickFields(QUALITY.low, SHADOW_FIELDS),
  medium: pickFields(QUALITY.medium, SHADOW_FIELDS),
  high: pickFields(QUALITY.high, SHADOW_FIELDS),
  ultra: { ...pickFields(QUALITY.high, SHADOW_FIELDS), nearShadowSize: 4096, farShadowEvery: 2 },
};

/** The shadow fields that tell the Shadows choices apart whatever the Shadow distance. */
const SHADOW_ID_FIELDS = ['shadowMapSize', 'farShadowSize', 'farShadowEvery', 'shadowRadius'] as const;

/** Issue #73: side of the near shadow box, metres (the levels' own 32 / 40 / 48 among them). */
const SHADOW_DISTANCE_OPTIONS: readonly GraphicsOption[] = [24, 32, 40, 48, 56, 64].map((m) => ({ value: String(m), label: `${m} m` }));

/** Issue #74: what the menu calls each anti-aliasing choice (qualityLevels.ts ANTI_ALIASING), cheapest first. */
const AA_LABELS: Record<AntiAliasing, string> = { off: 'Off', fxaa: 'FXAA', msaa2: 'MSAA 2×', 'msaa2+fxaa': 'MSAA 2× + FXAA', msaa4: 'MSAA 4×', msaa8: 'MSAA 8×' };
const AA_OPTIONS: readonly GraphicsOption[] = Object.entries(AA_LABELS).map(([value, label]) => ({ value, label }));

export const GRAPHICS_SETTINGS: readonly GraphicsSetting[] = [
  // ---- Shadows, Shadow distance (issue #73), Anti-aliasing (issue #74). Settings apply in this
  // order: Shadow distance comes after Shadows, so a chosen distance survives a Shadows change;
  // without one, each Shadows choice brings its own box (Low 32 m, Medium 40, High and Ultra 48).
  {
    key: 'shadows',
    label: 'Shadows',
    tip: 'Sharpness and reach of the sun shadows in battle. Off: no shadow pass at all (robots keep a soft blob under them); Ultra: a sharper near map, far robots refreshed more often',
    options: SHADOW_OPTIONS,
    // the near box fields are left out: Shadow distance changes them, and the other four tell every choice apart
    current: (q) => (q.sunShadows === false ? 'off' : (SHADOW_OPTIONS.find((o) => o.value !== 'off' && SHADOW_ID_FIELDS.every((k) => SHADOW_TABLE[o.value as ShadowQuality][k] === q[k]))?.value ?? q.level)),
    apply: (q, v) => {
      if (v === 'off') return { ...q, sunShadows: false };
      const { sunShadows: _on, ...rest } = q;
      return { ...rest, ...SHADOW_TABLE[v as ShadowQuality] };
    },
  },
  {
    key: 'shadowDistance',
    label: 'Shadow distance',
    tip: 'How far around you the sharp shadows reach; beyond it a softer whole-map shadow takes over. Longer costs more: the sharp map grows to keep its detail (no effect with Shadows Off)',
    options: SHADOW_DISTANCE_OPTIONS,
    current: (q) => String(q.nearShadowExtent),
    apply: (q, v) => {
      const extent = Number(v);
      // same metres per texel as the chosen Shadows, rounded up to whole 64-texel blocks
      const size = Math.ceil((q.nearShadowSize * extent) / q.nearShadowExtent / 64) * 64;
      return { ...q, nearShadowExtent: extent, nearShadowSize: size };
    },
  },
  {
    key: 'aa',
    label: 'Anti-aliasing',
    tip: 'Smooths jagged edges. FXAA: cheap, slightly soft. MSAA: sharper, costs more (+ FXAA also smooths shading). Very bright edges may keep a slight step with MSAA',
    options: AA_OPTIONS,
    current: (q, env = ANY_ENV) => antiAliasingOf(pipelineFor(q, env.devicePixelRatio, env.maxSamples)),
    apply: (q, v) => ({ ...q, antiAliasing: v as AntiAliasing }),
    available: (v, env) => {
      const want = ANTI_ALIASING[v as AntiAliasing].msaa;
      return samplesWithin(want, env.maxSamples) === want;
    },
  },
  // ---- (end of Shadows, Shadow distance, Anti-aliasing)
  {
    key: 'bloom',
    label: 'Bloom',
    tip: 'Glow around lamps, molten metal and muzzle flashes',
    options: ON_OFF,
    current: (q) => (q.bloomScale > 0 ? 'on' : 'off'),
    apply: (q, v) => ({ ...q, bloomScale: v === 'on' ? q.bloomScale || QUALITY.medium.bloomScale : 0 }),
  },
  {
    key: 'ao',
    label: 'Ambient occlusion',
    tip: 'Soft contact shading in corners; only on screens under 150 % scaling (on sharper screens it is skipped: no visible gain for a whole extra scene pass)',
    options: ON_OFF,
    current: (q) => (q.ao ? 'on' : 'off'),
    apply: (q, v) => (v === 'on' ? { ...q, ao: true, aoScale: q.aoScale || QUALITY.high.aoScale } : { ...q, ao: false, aoScale: 0 }),
  },
  {
    key: 'textures',
    label: 'Texture detail',
    tip: 'Resolution of the painted surfaces; applies from the next battle',
    nextBattle: true,
    options: LEVEL_OPTIONS,
    current: (q) => levelWith(q, 'textureSize'),
    apply: (q, v) => ({ ...q, textureSize: QUALITY[asLevel(v)].textureSize }),
  },
  {
    key: 'detail',
    label: 'Scenery detail',
    tip: 'How much set dressing and ambient particles the maps get; applies from the next battle',
    nextBattle: true,
    options: LEVEL_OPTIONS,
    current: (q) => levelWith(q, 'density'),
    apply: (q, v) => ({ ...q, density: QUALITY[asLevel(v)].density }),
  },
  // --- issue #75: resolution and frame rate (every preset: dynamic on, 60 fps target, no render
  // scale of its own; High's 1.5× supersampling under 150 % screen scaling shows as 150 %)
  {
    key: 'renderScale',
    label: 'Render scale',
    tip: "Resolution of the 3D image against the screen's own (the menus stay sharp). Above 100 % supersamples, only on screens under 150 % scaling and up to a Retina-sized image; High does 150 % there by default. Dynamic resolution, when on, works below this",
    options: RENDER_SCALES,
    current: (q) => String(Math.round((q.renderScale < 1 ? q.renderScale : q.supersample) * 100)),
    apply: (q, v) => {
      const f = Number(v) / 100;
      return f <= 1 ? { ...q, renderScale: f, supersample: 1 } : { ...q, renderScale: 1, supersample: f };
    },
  },
  {
    key: 'dynres',
    label: 'Dynamic resolution',
    tip: 'Lowers the render scale a little while frames run longer than the target frame rate allows, and raises it again when there is room',
    options: ON_OFF,
    current: (q) => (q.dynres ? 'on' : 'off'),
    apply: (q, v) => ({ ...q, dynres: v === 'on' }),
  },
  {
    key: 'fpsTarget',
    label: 'Target frame rate',
    tip: "The frame rate dynamic resolution keeps. 60 is steady on every screen (a 120 Hz screen that cannot hold 120 shows a steady 60); the display rate (e.g. 120 on a ProMotion Mac) trades sharpness for it; 30 keeps the image sharp on slow machines",
    options: FPS_TARGETS,
    current: (q) => (q.targetFps === 0 ? 'display' : String(q.targetFps)),
    apply: (q, v) => ({ ...q, targetFps: v === 'display' ? 0 : Number(v) }),
  },
];

/** The player's per-setting choices on top of the preset; a missing key follows the preset. */
export type GraphicsOverrides = Partial<Record<string, string>>;

/** The value `overrides` holds for a setting, when it is one the setting offers. */
function chosen(s: GraphicsSetting, overrides: GraphicsOverrides): string | undefined {
  const v = overrides[s.key];
  return v !== undefined && s.options.some((o) => o.value === v) ? v : undefined;
}

/** The config the renderer runs: the level's settings with each override folded in. */
export function resolveQuality(level: QualityLevel, overrides: GraphicsOverrides): QualityConfig {
  let q: QualityConfig = { ...QUALITY[level] };
  for (const s of GRAPHICS_SETTINGS) {
    const v = chosen(s, overrides);
    if (v !== undefined) q = s.apply(q, v);
  }
  return q;
}

/** True when the player chose a value (one it offers) for this setting. */
export function isOverridden(s: GraphicsSetting, overrides: GraphicsOverrides): boolean {
  return chosen(s, overrides) !== undefined;
}

/** True when the player changed any setting away from the preset ("Custom"). */
export function isCustom(overrides: GraphicsOverrides): boolean {
  return GRAPHICS_SETTINGS.some((s) => isOverridden(s, overrides));
}

const cap = (s: string): string => s[0]!.toUpperCase() + s.slice(1);

/**
 * What the preset dropdown shows: the preset's name ("Medium"; Auto's live `autoLabel`, e.g.
 * "Auto (High)"), or "Custom (based on Medium)" once any setting is overridden.
 */
export function presetLabel(preset: QualitySetting, overrides: GraphicsOverrides, autoLabel: string): string {
  if (isCustom(overrides)) return `Custom (based on ${cap(preset)})`;
  return preset === 'auto' ? autoLabel : cap(preset);
}

/**
 * May the Auto step-down (render/perf/PerfManager) lower the level during play? Only under Auto:
 * a fixed preset is the player's choice, Custom on top of it too. Auto with overrides keeps
 * stepping the level: the overridden settings stay as chosen, the rest follow the lower level.
 */
export function stepDownAllowed(preset: QualitySetting): boolean {
  return preset === 'auto';
}

/** True when two configs hold the same value in every field (the renderer skips a no-op change). */
export function sameQuality(a: QualityConfig, b: QualityConfig): boolean {
  const ka = Object.keys(a) as (keyof QualityConfig)[];
  return ka.length === Object.keys(b).length && ka.every((k) => a[k] === b[k]);
}

/** Short code of a resolved config for the telemetry (FNV-1a over its fields, 8 hex digits). */
export function qualityHash(q: QualityConfig): string {
  const text = (Object.keys(q) as (keyof QualityConfig)[])
    .sort()
    .map((k) => `${k}=${String(q[k])}`)
    .join(';');
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(16).padStart(8, '0');
}

/** The overridden settings in words, in menu order ("Shadows High, Bloom Off"); '' with none. */
export function overridesText(overrides: GraphicsOverrides): string {
  return GRAPHICS_SETTINGS.flatMap((s) => {
    const v = chosen(s, overrides);
    return v === undefined ? [] : [`${s.label} ${s.options.find((o) => o.value === v)!.label}`];
  }).join(', ');
}
