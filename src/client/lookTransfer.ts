// The mouse's look transfer (issue #67). Pure: mouse counts in, a camera turn in radians out,
// plus the "cm per 360°" readout and the flick filter that guards against browser jumps.
//
// Choices (issue #67; FOV scaling was left to #67 by #76):
//   - Hipfire turns a fixed angle per count, whatever the field-of-view setting: the FOV only
//     changes the framing (the boom and the aim line stay), and a fixed cm per 360° keeps the
//     player's muscle memory when they change it. This is what CS, Valorant and Overwatch do.
//   - Zoomed, the turn is scaled by "Zoomed sensitivity" (0.6 by default, the old fixed value) and
//     by the zoom's magnification relative to the standard zoom (0% monitor distance): the zoom
//     keeps its magnification across FOV settings (shared/cameraRig.ts zoomFovFor), so today that
//     second factor is exactly 1; a stronger zoom would slow the look in step with it.
//   - The pad's right stick goes through the same zoom scale (camera.turn).
//
// The flick filter replaced the fixed 250 px drop, which also dropped real fast flicks of a
// high-DPI mouse on raw input. An event is a glitch when it is far larger than anything the mouse
// did in the last FLICK_WINDOW_MS: up to FLICK_FLOOR px from stillness, else up to FLICK_RATIO
// times the largest event kept in that window. A flick builds up over a few events (a hand
// cannot jump), so it is kept however fast it gets; Chrome's occasional jump of about half the
// window width out of nowhere, or in the middle of slow motion, is dropped.

/** Radians per mouse count at sensitivity 1. */
export const RAD_PER_COUNT = 0.0022;
/** The largest single event (px) taken from stillness. */
export const FLICK_FLOOR = 250;
/** An event may be this many times the largest kept in the window. */
export const FLICK_RATIO = 3;
/** How far back (ms) "recent" reaches. */
export const FLICK_WINDOW_MS = 100;

export interface MouseLook {
  sensitivity: number;
  invertX: boolean;
  invertY: boolean;
}

/**
 * The camera turn for `dx`, `dy` mouse counts, radians [yaw, pitch]. `zoomScale`: 1 at hipfire,
 * zoomLookScale(…) while zoomed. Right turns to −yaw, up to +pitch.
 */
export function mouseTurn(dx: number, dy: number, m: MouseLook, zoomScale: number): [number, number] {
  const s = RAD_PER_COUNT * m.sensitivity * zoomScale;
  const dyaw = -(dx * s) * (m.invertX ? -1 : 1);
  const dpitch = -(dy * s) * (m.invertY ? -1 : 1);
  return [dyaw === 0 ? 0 : dyaw, dpitch === 0 ? 0 : dpitch];
}

/**
 * The zoomed turn multiplier: the "Zoomed sensitivity" setting at the standard zoom, scaled by the
 * magnification of the zoom in use against it (tan of the half angles). FOVs in degrees.
 */
export function zoomLookScale(zoomSens: number, zoomFovDeg: number, standardZoomFovDeg: number): number {
  if (zoomFovDeg === standardZoomFovDeg) return zoomSens;
  const t = (deg: number): number => Math.tan((deg * Math.PI) / 360);
  return (zoomSens * t(zoomFovDeg)) / t(standardZoomFovDeg);
}

/** Centimetres of mouse travel for one full turn at `sensitivity` and `dpi` counts per inch (hipfire). */
export function cmPer360(sensitivity: number, dpi: number): number {
  return ((2 * Math.PI) / (RAD_PER_COUNT * sensitivity) / dpi) * 2.54;
}

/** Tells a browser's jump from a real flick: an outlier test against the mouse's recent events. */
export class FlickFilter {
  /** Kept events of the last window: [time ms, size px]. */
  private recent: [number, number][] = [];

  /** Keep the event (`dx`, `dy` px at `now` ms)? Only kept events count as recent. */
  accept(dx: number, dy: number, now: number): boolean {
    while (this.recent.length && now - this.recent[0]![0] > FLICK_WINDOW_MS) this.recent.shift();
    // per axis, as the old fixed drop measured
    const size = Math.max(Math.abs(dx), Math.abs(dy));
    let peak = 0;
    for (const [, s] of this.recent) peak = Math.max(peak, s);
    if (size > Math.max(FLICK_FLOOR, FLICK_RATIO * peak)) return false;
    this.recent.push([now, size]);
    if (this.recent.length > 64) this.recent.shift();
    return true;
  }

  /** Forget the recent events (the pointer lock was gained again). */
  reset(): void {
    this.recent = [];
  }
}
