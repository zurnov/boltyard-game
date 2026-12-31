// The sound settings issue #62 added: menu-sound volume, mono audio and "Sound when the game is in
// the background". Pure (the server reads profiles through model.ts); the values live in the
// profile's settings on this device, and audio/volumes.ts turns them into bus levels.

/** "Sound when the game is in the background" (hidden tab or another window focused). */
export type BackgroundSound = 'mute' | 'quieter' | 'keep';

export const BACKGROUND_SOUNDS: readonly BackgroundSound[] = ['mute', 'quieter', 'keep'];

export const BACKGROUND_SOUND_LABELS: Record<BackgroundSound, string> = { mute: 'Mute', quieter: 'Quieter', keep: 'Keep playing' };

interface AudioPrefs {
  uiVolume: number;
  monoAudio: boolean;
  backgroundSound: BackgroundSound;
}

const unit = (x: unknown): number | null => (typeof x === 'number' && Number.isFinite(x) ? Math.max(0, Math.min(1, x)) : null);

/**
 * The issue #62 settings from a stored save, repaired. A save from before has no menu-sound
 * volume: it gets its effects volume, the bus menu sounds played on, so nothing sounds different.
 */
export function normalizeAudioPrefs(s: { sfxVolume?: unknown; uiVolume?: unknown; monoAudio?: unknown; backgroundSound?: unknown }): AudioPrefs {
  return {
    uiVolume: unit(s.uiVolume) ?? unit(s.sfxVolume) ?? 0.8,
    monoAudio: s.monoAudio === true,
    backgroundSound: BACKGROUND_SOUNDS.includes(s.backgroundSound as BackgroundSound) ? (s.backgroundSound as BackgroundSound) : 'mute',
  };
}
