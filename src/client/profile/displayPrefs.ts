// The Display settings that are not render quality (issues #75, #76): field of view, brightness,
// vignette and the frame-rate limit. They are the player's picture, not a cost the quality preset
// trades, so they sit beside "UI size" under Display, outside the preset and its Custom label
// (render/world/graphicsSettings.ts). Pure; the values live in the profile's settings, on this
// device only.
//
//   Field of view  vertical degrees, FOV_MIN…FOV_MAX, shown as the horizontal angle at 16:9. It
//                  only changes the framing: the camera stays on the one aim line at the same boom
//                  (PLAN §2.4), the sim's aim is untouched. Narrower than the default rig's 62°
//                  would push the rear of the tallest builds into the HUD's centre block
//                  (tests/cameraRig.test.ts), so 62° is also the minimum.
//   Brightness     −50…+50 %: an exposure offset on top of every scene's grade.
//   Vignette       on (each scene's own amount) or off.
//   Frame-rate     the display's rate, 120, 60 or 30 fps (render/perf/framePacer.ts setCap).
//   limit

import { CAMERA_RIGS, horizontalFov } from '../../shared/cameraRig';

/** Field of view range, vertical degrees (94°–108° horizontal at 16:9). */
export const FOV_MIN = CAMERA_RIGS.new.fovDeg;
export const FOV_MAX = 75;
export const BRIGHTNESS_MIN = -0.5;
export const BRIGHTNESS_MAX = 0.5;

export type FrameCap = 'display' | '120' | '60' | '30';
export const FRAME_CAPS: readonly { value: FrameCap; label: string }[] = [
  { value: 'display', label: 'Display rate' },
  { value: '120', label: '120 fps' },
  { value: '60', label: '60 fps' },
  { value: '30', label: '30 fps' },
];

export interface DisplayPrefs {
  /** Vertical field of view of the battle camera, degrees. */
  fov: number;
  /** Exposure offset, −0.5…+0.5. */
  brightness: number;
  vignette: boolean;
  frameCap: FrameCap;
}

export const DISPLAY_DEFAULTS: Readonly<DisplayPrefs> = { fov: CAMERA_RIGS.new.fovDeg, brightness: 0, vignette: true, frameCap: 'display' };

/** The limit in fps (null: the display's own rate). */
export function capFps(cap: FrameCap): number | null {
  return cap === '120' || cap === '60' || cap === '30' ? Number(cap) : null;
}

/** Multiplier on a scene grade's exposure. */
export function exposureScale(brightness: number): number {
  return 1 + brightness;
}

/** The vignette a scene draws: its own amount, or none. */
export function vignetteAmount(on: boolean, sceneAmount: number): number {
  return on ? sceneAmount : 0;
}

/** "94°": a vertical FOV as the menu shows it, horizontal at 16:9. */
export function fovLabel(verticalDeg: number): string {
  return `${Math.round(horizontalFov(verticalDeg, 16 / 9))}°`;
}

const clampNum = (v: unknown, lo: number, hi: number, def: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : def);

/** Stored display settings, repaired: clamped to the ranges, anything else back to the default. */
export function normalizeDisplayPrefs(r: Partial<Record<keyof DisplayPrefs, unknown>>): DisplayPrefs {
  return {
    fov: Math.round(clampNum(r.fov, FOV_MIN, FOV_MAX, DISPLAY_DEFAULTS.fov)),
    brightness: Math.round(clampNum(r.brightness, BRIGHTNESS_MIN, BRIGHTNESS_MAX, DISPLAY_DEFAULTS.brightness) * 100) / 100,
    vignette: typeof r.vignette === 'boolean' ? r.vignette : DISPLAY_DEFAULTS.vignette,
    frameCap: FRAME_CAPS.some((c) => c.value === r.frameCap) ? (r.frameCap as FrameCap) : DISPLAY_DEFAULTS.frameCap,
  };
}
