// Issue #70: the graphics settings model — a preset (Auto / Low / Medium / High) plus a sparse
// set of per-setting overrides, resolved to the QualityConfig the renderer runs. Pure, no DOM.
import { describe, expect, it } from 'vitest';
import { GRAPHICS_SETTINGS, isCustom, optionsFor, overridesText, presetLabel, qualityHash, resolveQuality, sameQuality, stepDownAllowed, type GraphicsEnv, type GraphicsOverrides, type GraphicsSetting } from '../src/client/render/world/graphicsSettings';
import { renderSizes, type QualityConfig, type QualityLevel } from '../src/client/render/world/qualityLevels';
import * as M from '../src/client/profile/model';
import { PROFILE_V3 } from './fixtures/savesV3';

describe('resolveQuality', () => {
  it('with no overrides a preset resolves to exactly its level', () => {
    expect(resolveQuality('low', {})).toMatchObject({ level: 'low', shadowMapSize: 1024, nearShadowSize: 1024, bloomScale: 0, ao: false, textureSize: 256, density: 0.45 });
    expect(resolveQuality('medium', {})).toMatchObject({ level: 'medium', shadowMapSize: 2048, nearShadowSize: 2048, bloomScale: 0.5, ao: false, textureSize: 512, density: 0.8 });
    expect(resolveQuality('high', {})).toMatchObject({ level: 'high', shadowMapSize: 4096, nearShadowSize: 3072, bloomScale: 0.5, ao: true, aoScale: 0.5, textureSize: 1024, density: 1 });
  });

  it('Shadows takes every shadow field of the chosen level and leaves the rest of the preset alone', () => {
    const q = resolveQuality('medium', { shadows: 'high' });
    expect(q).toMatchObject({ shadowMapSize: 4096, nearShadowSize: 3072, nearShadowExtent: 48, farShadowSize: 2048, farShadowEvery: 3, shadowRadius: 3 });
    expect(q).toMatchObject({ level: 'medium', bloomScale: 0.5, ao: false, msaa: 0, textureSize: 512, density: 0.8, maxPixelRatio: 2 });
    expect(resolveQuality('high', { shadows: 'low' })).toMatchObject({ shadowMapSize: 1024, nearShadowSize: 1024, nearShadowExtent: 32, farShadowSize: 1024, farShadowEvery: 4, shadowRadius: 1.5, msaa: 2, ao: true });
  });

  // every preset × every override value: [preset, overrides, the fields expected]
  const cases: [QualityLevel, GraphicsOverrides, Partial<QualityConfig>][] = [
    ['low', { bloom: 'on' }, { bloomScale: 0.5 }],
    ['low', { bloom: 'off' }, { bloomScale: 0 }],
    ['medium', { bloom: 'off' }, { bloomScale: 0 }],
    ['medium', { bloom: 'on' }, { bloomScale: 0.5 }],
    ['high', { bloom: 'off' }, { bloomScale: 0 }],
    ['low', { ao: 'on' }, { ao: true, aoScale: 0.5 }],
    ['medium', { ao: 'on' }, { ao: true, aoScale: 0.5 }],
    ['high', { ao: 'off' }, { ao: false, aoScale: 0 }],
    ['high', { ao: 'on' }, { ao: true, aoScale: 0.5 }],
    ['low', { textures: 'high' }, { textureSize: 1024 }],
    ['medium', { textures: 'low' }, { textureSize: 256 }],
    ['high', { textures: 'medium' }, { textureSize: 512 }],
    ['low', { detail: 'high' }, { density: 1 }],
    ['medium', { detail: 'low' }, { density: 0.45 }],
    ['high', { detail: 'medium' }, { density: 0.8 }],
    ['low', { shadows: 'medium' }, { shadowMapSize: 2048, nearShadowExtent: 40, farShadowEvery: 3 }],
    ['medium', { shadows: 'low', bloom: 'off', ao: 'on', textures: 'high', detail: 'high' }, { level: 'medium', shadowMapSize: 1024, bloomScale: 0, ao: true, aoScale: 0.5, textureSize: 1024, density: 1, msaa: 0, supersample: 1 }],
  ];
  it.each(cases)('%s with %o', (level, overrides, expected) => {
    expect(resolveQuality(level, overrides)).toMatchObject(expected);
  });

  it('an override the game does not know (or a value it does not offer) is ignored', () => {
    expect(resolveQuality('medium', { shadows: 'extreme', sparkles: 'on' })).toEqual(resolveQuality('medium', {}));
  });
});

describe('preset label', () => {
  it('a preset with no overrides shows its own name; Auto shows the live Auto label', () => {
    expect(presetLabel('medium', {}, 'Auto (High)')).toBe('Medium');
    expect(presetLabel('low', {}, 'Auto (High)')).toBe('Low');
    expect(presetLabel('auto', {}, 'Auto (High)')).toBe('Auto (High)');
    expect(isCustom({})).toBe(false);
  });

  it('any override turns the label into Custom, naming the preset it is based on', () => {
    expect(isCustom({ bloom: 'off' })).toBe(true);
    expect(presetLabel('medium', { bloom: 'off' }, 'Auto (High)')).toBe('Custom (based on Medium)');
    expect(presetLabel('auto', { shadows: 'high' }, 'Auto (High)')).toBe('Custom (based on Auto)');
    // even when the value happens to equal the preset's: the player chose it
    expect(presetLabel('high', { shadows: 'high' }, 'Auto')).toBe('Custom (based on High)');
  });

  it('overrides the game does not know do not make a preset Custom', () => {
    expect(isCustom({ sparkles: 'on', shadows: 'extreme' })).toBe(false);
    expect(presetLabel('low', { sparkles: 'on' }, 'Auto')).toBe('Low');
  });
});

describe('Auto step-down under Custom', () => {
  it('a fixed preset never steps down, and so neither does Custom based on it', () => {
    expect(stepDownAllowed('medium')).toBe(false);
    expect(stepDownAllowed('high')).toBe(false);
    expect(stepDownAllowed('low')).toBe(false);
  });

  it('Auto keeps stepping the level under its overrides, and the overrides still win at the lower level', () => {
    expect(stepDownAllowed('auto')).toBe(true);
    // Auto stepped from High to Medium: the shadows the player chose stay, the rest is Medium's
    expect(resolveQuality('medium', { shadows: 'high' })).toMatchObject({ level: 'medium', nearShadowSize: 3072, shadowMapSize: 4096, ao: false, msaa: 0, textureSize: 512 });
  });
});

describe('stored graphics settings (settings version 3)', () => {
  const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

  it('a fresh profile has no overrides', () => {
    expect(M.defaultSettings().graphics).toEqual({});
    expect(M.defaultSettings().settingsVersion).toBe(M.SETTINGS_VERSION);
  });

  it('a version 2 save (no graphics field) keeps its preset and gets no overrides', () => {
    const r = M.readProfile(clone(PROFILE_V3));
    expect(r.profile.settings.quality).toBe('high');
    expect(r.profile.settings.graphics).toEqual({});
    expect(r.profile.settings.settingsVersion).toBe(M.SETTINGS_VERSION);
    // the v2 rule still holds: a v2 save's Medium is a choice, not the old default
    const medium = clone(PROFILE_V3);
    medium.settings.quality = 'medium';
    expect(M.readProfile(medium).profile.settings.quality).toBe('medium');
  });

  it('saved overrides survive a reload; values that are not text are dropped', () => {
    const save = clone(PROFILE_V3) as unknown as { settings: Record<string, unknown> };
    save.settings = { ...save.settings, quality: 'auto', settingsVersion: 3, graphics: { shadows: 'high', bloom: 'off', ao: 1, detail: null } };
    const s = M.readProfile(save).profile.settings;
    expect(s.quality).toBe('auto');
    expect(s.graphics).toEqual({ shadows: 'high', bloom: 'off' });
  });

  it('a broken graphics field becomes no overrides', () => {
    for (const graphics of ['high', [1, 2], 7, null]) {
      const save = clone(PROFILE_V3) as unknown as { settings: Record<string, unknown> };
      save.settings = { ...save.settings, settingsVersion: 3, graphics };
      expect(M.readProfile(save).profile.settings.graphics).toEqual({});
    }
  });

  it('a setting this version does not know is kept (a newer build on this device may have written it) but ignored', () => {
    const save = clone(PROFILE_V3) as unknown as { settings: Record<string, unknown> };
    save.settings = { ...save.settings, settingsVersion: 3, graphics: { fov: '70' } };
    const s = M.readProfile(save).profile.settings;
    expect(s.graphics).toEqual({ fov: '70' });
    expect(isCustom(s.graphics)).toBe(false);
  });
});

describe('telling configs apart', () => {
  it('sameQuality: equal when every field is, whichever way the config was reached', () => {
    expect(sameQuality(resolveQuality('high', {}), resolveQuality('high', { shadows: 'high', ao: 'on' }))).toBe(true);
    expect(sameQuality(resolveQuality('medium', {}), resolveQuality('medium', { bloom: 'off' }))).toBe(false);
    expect(sameQuality(resolveQuality('medium', {}), resolveQuality('high', {}))).toBe(false);
  });

  it('qualityHash: a short stable code for the telemetry, different for a changed setting', () => {
    const h = qualityHash(resolveQuality('medium', {}));
    expect(h).toMatch(/^[0-9a-f]{8}$/);
    expect(qualityHash(resolveQuality('medium', {}))).toBe(h);
    expect(qualityHash(resolveQuality('medium', { bloom: 'off' }))).not.toBe(h);
    expect(qualityHash(resolveQuality('high', {}))).not.toBe(h);
  });

  it('overridesText: the overridden settings in words (perf overlay), empty with none', () => {
    expect(overridesText({})).toBe('');
    expect(overridesText({ bloom: 'off', shadows: 'high', sparkles: 'on' })).toBe('Shadows High, Bloom Off');
  });
});

// Issue #74: Anti-aliasing Off / FXAA / MSAA 2× (+ FXAA) / 4× / 8× where the GPU has it.
describe('Anti-aliasing', () => {
  const aa = GRAPHICS_SETTINGS.find((s) => s.key === 'aa')!;
  const env = (devicePixelRatio: number, maxSamples: number): GraphicsEnv => ({ devicePixelRatio, maxSamples });

  it('offers every mode the GPU can do for the HDR scene target, and hides the sample counts it cannot', () => {
    const offered = (maxSamples: number): string[] => optionsFor(aa, env(2, maxSamples)).map((o) => o.label);
    expect(offered(8)).toEqual(['Off', 'FXAA', 'MSAA 2×', 'MSAA 2× + FXAA', 'MSAA 4×', 'MSAA 8×']);
    expect(offered(4)).toEqual(['Off', 'FXAA', 'MSAA 2×', 'MSAA 2× + FXAA', 'MSAA 4×']);
    expect(offered(2)).toEqual(['Off', 'FXAA', 'MSAA 2×', 'MSAA 2× + FXAA']);
    expect(offered(0)).toEqual(['Off', 'FXAA']);
  });

  it('other settings offer all their options whatever the GPU', () => {
    const shadows = GRAPHICS_SETTINGS.find((s) => s.key === 'shadows')!;
    expect(optionsFor(shadows, env(2, 0))).toEqual(shadows.options);
  });

  it("with no choice it reads back what the preset renders on this screen (today's pipeline)", () => {
    const read = (level: QualityLevel, dpr: number, max = 4): string => aa.current(resolveQuality(level, {}), env(dpr, max));
    expect([read('low', 1), read('medium', 1.25), read('high', 1)]).toEqual(['fxaa', 'fxaa', 'msaa2']);
    expect([read('low', 2), read('medium', 2), read('high', 2)]).toEqual(['off', 'off', 'msaa2']);
    // a GPU without multisampled HDR targets: High on a 2× screen renders no AA
    expect(read('high', 2, 0)).toBe('off');
  });

  it('a choice is kept in the config and read back at any density', () => {
    for (const v of ['off', 'fxaa', 'msaa2', 'msaa2+fxaa', 'msaa4', 'msaa8']) {
      const q = resolveQuality('medium', { aa: v });
      expect(q.antiAliasing).toBe(v);
      for (const dpr of [1, 1.25, 2]) expect(aa.current(q, env(dpr, 8))).toBe(v);
    }
    // the rest of the preset is untouched
    expect(resolveQuality('high', { aa: 'fxaa' })).toMatchObject({ level: 'high', msaa: 2, msaaHiDpi: 2, supersample: 1.5, ao: true });
  });

  it('a choice saved on a GPU with more samples reads back as what this GPU renders', () => {
    expect(aa.current(resolveQuality('medium', { aa: 'msaa8' }), env(2, 4))).toBe('msaa4');
  });
});

// Issue #73: Shadows Off / Low / Medium / High / Ultra.
describe('Shadows quality (Off to Ultra)', () => {
  const shadows = GRAPHICS_SETTINGS.find((s) => s.key === 'shadows')!;

  it('offers Off, Low, Medium, High and Ultra', () => {
    expect(shadows.options.map((o) => o.value)).toEqual(['off', 'low', 'medium', 'high', 'ultra']);
  });

  it('Low, Medium and High are exactly what those presets render today', () => {
    expect(resolveQuality('high', { shadows: 'low' })).toMatchObject({ shadowMapSize: 1024, nearShadowSize: 1024, nearShadowExtent: 32, farShadowSize: 1024, farShadowEvery: 4, shadowRadius: 1.5 });
    expect(resolveQuality('low', { shadows: 'medium' })).toMatchObject({ shadowMapSize: 2048, nearShadowSize: 2048, nearShadowExtent: 40, farShadowSize: 2048, farShadowEvery: 3, shadowRadius: 2.5 });
    expect(resolveQuality('low', { shadows: 'high' })).toMatchObject({ shadowMapSize: 4096, nearShadowSize: 3072, nearShadowExtent: 48, farShadowSize: 2048, farShadowEvery: 3, shadowRadius: 3 });
    for (const level of ['low', 'medium', 'high'] as const) expect(sameQuality(resolveQuality(level, { shadows: level }), resolveQuality(level, {}))).toBe(true);
  });

  it("Ultra: a 4096 near map over High's 48 m, the far-robot map at 2048 re-rendered every 2nd frame", () => {
    expect(resolveQuality('medium', { shadows: 'ultra' })).toMatchObject({ shadowMapSize: 4096, nearShadowSize: 4096, nearShadowExtent: 48, farShadowSize: 2048, farShadowEvery: 2, shadowRadius: 3, level: 'medium', bloomScale: 0.5 });
    expect(resolveQuality('medium', { shadows: 'ultra' }).sunShadows).not.toBe(false);
  });

  it('Off turns the sun shadows off and leaves the rest of the preset alone', () => {
    const q = resolveQuality('high', { shadows: 'off' });
    expect(q.sunShadows).toBe(false);
    expect(q).toMatchObject({ level: 'high', msaa: 2, ao: true, textureSize: 1024 });
  });

  it('the value a config has reads back as the option that made it, at every preset', () => {
    for (const level of ['low', 'medium', 'high'] as const) {
      expect(shadows.current(resolveQuality(level, {}))).toBe(level);
      for (const v of ['off', 'low', 'medium', 'high', 'ultra']) expect(shadows.current(resolveQuality(level, { shadows: v }))).toBe(v);
    }
  });

  it('Shadow distance: 24 to 64 m, the preset reads back as its own box (Low 32, Medium 40, High 48)', () => {
    const dist = GRAPHICS_SETTINGS.find((s) => s.key === 'shadowDistance')!;
    expect(dist.options.map((o) => o.value)).toEqual(['24', '32', '40', '48', '56', '64']);
    expect(['low', 'medium', 'high'].map((l) => dist.current(resolveQuality(l as QualityLevel, {})))).toEqual(['32', '40', '48']);
    expect(dist.current(resolveQuality('medium', { shadowDistance: '64' }))).toBe('64');
  });

  it('a longer shadow distance keeps the texel size: the near map grows with the box (rounded up to 64 texels)', () => {
    // High: 3072 texels over 48 m = 64 per metre, so 64 m takes 4096
    expect(resolveQuality('high', { shadowDistance: '64' })).toMatchObject({ nearShadowExtent: 64, nearShadowSize: 4096 });
    // Medium: 2048 over 40 m = 51.2 per metre; 64 m = 3276.8 → 3328; 24 m = 1228.8 → 1280
    expect(resolveQuality('medium', { shadowDistance: '64' })).toMatchObject({ nearShadowExtent: 64, nearShadowSize: 3328 });
    expect(resolveQuality('medium', { shadowDistance: '24' })).toMatchObject({ nearShadowExtent: 24, nearShadowSize: 1280 });
    // on top of the chosen Shadows: Low's 1024 over 32 m at 56 m = 1792; Ultra's 4096 over 48 m at 64 m = 5461.3 → 5504
    expect(resolveQuality('high', { shadows: 'low', shadowDistance: '56' })).toMatchObject({ nearShadowExtent: 56, nearShadowSize: 1792, shadowMapSize: 1024 });
    expect(resolveQuality('medium', { shadows: 'ultra', shadowDistance: '64' })).toMatchObject({ nearShadowExtent: 64, nearShadowSize: 5504 });
    // the preset's own distance changes nothing
    expect(sameQuality(resolveQuality('medium', { shadowDistance: '40' }), resolveQuality('medium', {}))).toBe(true);
  });

  it('a changed distance does not change what Shadows reads back', () => {
    for (const v of ['low', 'medium', 'high', 'ultra']) expect(shadows.current(resolveQuality('medium', { shadows: v, shadowDistance: '24' }))).toBe(v);
  });

  it('a preset config carries no shadow switch at all (its telemetry code stays as it was)', () => {
    for (const level of ['low', 'medium', 'high'] as const) expect('sunShadows' in resolveQuality(level, {})).toBe(false);
  });
});

// Issue #75: render scale, dynamic resolution and its target frame rate as Advanced settings.
describe('render scale, dynamic resolution and target frame rate', () => {
  const setting = (key: string): GraphicsSetting => GRAPHICS_SETTINGS.find((s) => s.key === key)!;

  it("every preset keeps today's behaviour: full scale, dynamic resolution on, a 60 fps target", () => {
    for (const level of ['low', 'medium', 'high'] as const) expect(resolveQuality(level, {})).toMatchObject({ renderScale: 1, dynres: true, targetFps: 60 });
    expect(setting('renderScale').current(resolveQuality('medium', {}))).toBe('100');
    // High supersamples 1.5× on screens under 150 % scaling
    expect(setting('renderScale').current(resolveQuality('high', {}))).toBe('150');
    expect(setting('dynres').current(resolveQuality('low', {}))).toBe('on');
    expect(setting('fpsTarget').current(resolveQuality('high', {}))).toBe('60');
  });

  it('a scale at or under 100 % sets the render scale and drops supersampling; above 100 % it supersamples', () => {
    expect(resolveQuality('medium', { renderScale: '70' })).toMatchObject({ renderScale: 0.7, supersample: 1 });
    expect(resolveQuality('high', { renderScale: '100' })).toMatchObject({ renderScale: 1, supersample: 1 });
    expect(resolveQuality('medium', { renderScale: '200' })).toMatchObject({ renderScale: 1, supersample: 2 });
    expect(setting('renderScale').current(resolveQuality('high', { renderScale: '50' }))).toBe('50');
  });

  it('dynamic resolution off, and the targets 30, 60 and the display rate (0)', () => {
    expect(resolveQuality('medium', { dynres: 'off' }).dynres).toBe(false);
    expect(resolveQuality('medium', { fpsTarget: '30' }).targetFps).toBe(30);
    expect(resolveQuality('medium', { fpsTarget: 'display' }).targetFps).toBe(0);
    expect(setting('fpsTarget').current(resolveQuality('medium', { fpsTarget: 'display' }))).toBe('display');
  });

  it('the scene buffer follows the render scale; the canvas stays native', () => {
    // M1 Pro window, 1512×900 CSS px at 2×: 50 % is a 1512×900 scene in a 3024×1800 canvas
    const half = renderSizes(1512, 900, 2, resolveQuality('medium', { renderScale: '50' }), 1);
    expect(half.scene).toEqual({ width: 1512, height: 900 });
    expect(half.canvas).toEqual({ width: 3024, height: 1800 });
    // dynamic resolution works under it: 0.8 of 50 %
    expect(renderSizes(1512, 900, 2, resolveQuality('medium', { renderScale: '50' }), 0.8).scene).toEqual({ width: 1210, height: 720 });
    // supersampling only under 150 % scaling: none at 2×
    expect(renderSizes(1512, 900, 2, resolveQuality('medium', { renderScale: '150' }), 1).scene).toEqual({ width: 3024, height: 1800 });
    // 200 % at 1920×1080 1× stops at a Retina-sized buffer: √(3024·1800 / (1920·1080)) = 1.6202
    expect(renderSizes(1920, 1080, 1, resolveQuality('medium', { renderScale: '200' }), 1).scene).toEqual({ width: 3111, height: 1750 });
    expect(renderSizes(1280, 720, 1, resolveQuality('medium', { renderScale: '125' }), 1).scene).toEqual({ width: 1600, height: 900 });
  });
});
