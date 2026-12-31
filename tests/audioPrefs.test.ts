// The sound settings of issue #62 in the profile (src/client/profile/audioPrefs.ts through
// model.ts normalizeSettings): defaults, a save from before the issue, damaged values.

import { describe, expect, it } from 'vitest';
import { defaultSettings, normalizeSettings } from '../src/client/profile/model';
import { PROFILE_V3 } from './fixtures/savesV3';

describe('sound settings in the profile (#62)', () => {
  it('a fresh profile: menu sounds 80% (like effects), stereo, muted in the background', () => {
    const s = defaultSettings();
    expect([s.uiVolume, s.monoAudio, s.backgroundSound]).toEqual([0.8, false, 'mute']);
  });

  it('a save from before keeps its sound: menu sounds take its effects volume', () => {
    const before = { ...PROFILE_V3.settings, sfxVolume: 0.35 } as Record<string, unknown>;
    delete before.uiVolume;
    const s = normalizeSettings(before);
    expect(s.uiVolume).toBe(0.35);
    expect([s.masterVolume, s.sfxVolume, s.musicVolume]).toEqual([0.5, 0.35, 0.2]);
    expect(s.monoAudio).toBe(false);
    expect(s.backgroundSound).toBe('mute');
  });

  it('a stored choice survives a reload', () => {
    const saved = JSON.parse(JSON.stringify({ ...defaultSettings(), uiVolume: 0.1, monoAudio: true, backgroundSound: 'quieter' })) as unknown;
    const s = normalizeSettings(saved);
    expect([s.uiVolume, s.monoAudio, s.backgroundSound]).toEqual([0.1, true, 'quieter']);
  });

  it('damaged values are repaired', () => {
    const s = normalizeSettings({ uiVolume: 7, monoAudio: 'yes', backgroundSound: 'loud' });
    expect([s.uiVolume, s.monoAudio, s.backgroundSound]).toEqual([1, false, 'mute']);
  });
});
