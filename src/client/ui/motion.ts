// Camera motion and reduced motion in force (issue #61): the accessibility settings
// (profile/accessPrefs.ts) resolved against the OS `prefers-reduced-motion` preference.
// While reduced motion is on, <html> carries the `by-calm` class: the HUD's pulses, blinks and
// crawling stripes stop (ui/motion.css), and the calm rules of the other style sheets (theme,
// garage, online, callouts) key on it too, so the in-game On / Off overrides the OS. The camera
// shake is halved. Game copies `shakeScale`, `hitStop` and `recoilKick` to the camera and the
// effects each frame (the camera can be rebuilt for another variant mid-session).

import { effectiveShake, reducedMotionOn, type AccessPrefs } from '../profile/accessPrefs';
import './motion.css';

const QUERY = '(prefers-reduced-motion: reduce)';

export class MotionSettings {
  /** Multiplier on camera shake (0 = none). */
  shakeScale = 1;
  /** Hit-stop on big nearby hits (off with the shake at 0). */
  hitStop = true;
  /** Shots pull the camera in along the line. */
  recoilKick = true;
  private prefs: AccessPrefs | null = null;
  private readonly mql: MediaQueryList | null;

  constructor() {
    this.mql = typeof matchMedia === 'function' ? matchMedia(QUERY) : null;
    // the OS setting can change while the game runs; Auto follows it
    this.mql?.addEventListener?.('change', () => this.prefs && this.apply(this.prefs));
  }

  apply(p: AccessPrefs): void {
    this.prefs = p;
    const os = !!this.mql?.matches;
    this.shakeScale = effectiveShake(p, os);
    this.hitStop = this.shakeScale > 0;
    this.recoilKick = p.recoilKick;
    document.documentElement.classList.toggle('by-calm', reducedMotionOn(p, os));
  }
}
