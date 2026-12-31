// Keyboard + mouse with pointer lock (§2.4). Produces InputFrames from held state and
// accumulates mouse look deltas for the camera. Issue #66: every key and mouse button goes
// through the player's bindings (bindings.ts; defaults: LMB left-side weapons, RMB right-side,
// MMB callout, Shift sprint, Q/E devices, 1–4 weapon toggles (edge-triggered), F interact, V zoom,
// Tab scoreboard, look-with-keys unbound). The wheel zooms on its own, as before. Look keys and
// look buttons on the pad turn the camera at the right stick's full rate (consumeTurn).
//
// Input is only live while a battle is being played (`active`, set by Game). In the garage,
// keys go to the page as normal (typing a robot name with spaces, Tab between fields, …) and
// nothing typed there leaks into the next battle. Held keys and buttons are dropped whenever
// the window loses focus, the tab is hidden, the pointer lock is lost or input is (de)activated,
// so nothing sticks. Esc is handled by Game (pause / resume), not here.
//
// Issue #61: sprint, zoom, scoreboard and interact each follow their hold-or-toggle setting
// (Settings → Accessibility); the rules live in inputModes.ts. Toggles and a latched interact are
// dropped with the held keys, so they do not stick either.
//
// Issue #60: a gamepad (gamepad.ts polls it; padActions.ts turns the polls into frame bits) is
// merged in each frame: the larger move vector wins, the buttons are OR-ed. `device` is the one
// that last gave meaningful input. The pad's triggers fire without the pointer lock (a pad never
// needs the mouse), and while the pad is the device the cursor is hidden over the battle view.
//
// Issue #67: "Raw mouse input" (on by default) asks the pointer lock for unadjusted movement (no
// OS acceleration): Chrome and Edge on Windows, macOS and ChromeOS, Firefox 152+ and Safari 18.4+
// have it. A browser that rejects it (NotSupportedError: Chrome on Linux, Firefox for Android)
// gets a plain lock; one that predates it ignores the option and returns no promise. `pointerLockKind()`
// says what the last lock got (Settings shows it). The fixed 250 px drop of single mouse events
// became an outlier test against recent events (lookTransfer.ts FlickFilter), so a real fast
// flick of a high-DPI mouse is kept. The pad's stick tuning comes from Settings (setPadPrefs).
// Issue #68: `padDriving` tells the net driver to mark a frame as driven by a controller, and
// `lastUsed` is the device of the last battle (sent in hello: the lobby's pad mark).

import type { InputFrame } from '../shared/types';
import { defaultBindings, isMouseCode, kbmIndex, type Action, type BindDevice, type Bindings, type KbmCode } from './bindings';
import { ActionModes, type InputModeSettings } from './inputModes';
import { FlickFilter } from './lookTransfer';
import { mergeMove, PadActions } from './padActions';
import { DEFAULT_PAD_TUNING, lookDelta, TurnRamp, type PadTuning, type Stick } from './padMapping';
import type { PadPoll } from './padReader';
import { defaultAccessPrefs } from './profile/accessPrefs';
import { defaultPadPrefs, padTuning, type PadPrefs } from './profile/padPrefs';

/** Ignore look deltas for this long after the pointer lock is (re)gained (browsers can report a jump). */
const LOCK_SETTLE_MS = 80;
/** What the last pointer lock got (issue #67): unadjusted movement, a plain lock, or a browser that would not say. */
export type LockKind = 'raw' | 'adjusted' | 'unknown';
/** The page's last pointer lock (one Input per page; Settings shows it as the raw-input readout). */
let lastLockKind: LockKind | null = null;
/** Issue #67: what the page's last pointer lock got (null: none yet). */
export function pointerLockKind(): LockKind | null {
  return lastLockKind;
}
/** Mouse travel (px) that makes keyboard and mouse the device in use again (a desk bump is less). */
const MOUSE_WAKE_PX = 4;
/** A pause in mouse events longer than this (ms) starts a new movement for MOUSE_WAKE_PX. */
const MOUSE_WAKE_GAP_MS = 250;

/** The input device the player last used: keyboard and mouse, or a gamepad (the two kinds of binding). */
export type InputDevice = BindDevice;

/** Actions whose key goes through the hold-or-toggle modes (#61). */
const MODE_OF: Partial<Record<Action, 'sprint' | 'zoom' | 'scoreboard' | 'interact'>> = { sprint: 'sprint', zoom: 'zoom', scoreboard: 'scoreboard', interact: 'interact' };
const TOGGLE_OF: Partial<Record<Action, number>> = { toggle1: 1, toggle2: 2, toggle3: 3, toggle4: 4 };

export class Input {
  /** Keyboard codes and mouse codes ('Mouse0'…) held down. */
  private keys = new Set<KbmCode>();
  private bindings: Bindings = defaultBindings();
  /** Code → action (bindings.ts kbmIndex). */
  private index = kbmIndex(this.bindings);
  private lookDX = 0;
  private lookDY = 0;
  /** Weapon toggles pressed since the last frame (1..4), sent one per frame in order. */
  private pendingToggles: number[] = [];
  /** Keys pressed since the last frame (a tap shorter than one sim tick still counts once). */
  private tapped = new Set<string>();
  /** Middle click since the last read (a callout: mark what the crosshair points at). */
  private calloutPressed = false;
  private lockedAt = 0;
  private _active = false;
  /** Release of the pointer lock was asked for by the game (no pause). */
  private quietRelease = false;
  locked = false;
  /** Clicking the battle view may capture the mouse (false while dead / spectating). */
  lockAllowed = true;
  /** Hold-or-toggle state of sprint, zoom, scoreboard and interact (issue #61). */
  private readonly modes = new ActionModes(defaultAccessPrefs());
  /** The gamepad's part of each frame (issue #60); zoom, scoreboard and interact share `modes`. */
  private readonly pad = new PadActions(this.modes, defaultPadPrefs().sprint);
  private _device: InputDevice = 'kbm';
  /** The device that last gave input in a live battle (issue #68: hello's `input`). */
  private _lastUsed: InputDevice = 'kbm';
  /** Issue #67: the pad's stick tuning (Settings → Controls). */
  private tuning: PadTuning = DEFAULT_PAD_TUNING;
  /** How long the look has been held at full tilt (turn acceleration, padMapping.ts TurnRamp). */
  private readonly turnRamp = new TurnRamp();
  /** Issue #67: tells browser jumps from real flicks. */
  private readonly flick = new FlickFilter();
  /** Issue #67: ask the pointer lock for unadjusted movement (Settings: Raw mouse input). */
  rawInput = true;
  /** Mouse travel since the pad was last the device in use (MOUSE_WAKE_PX). */
  private mouseTravel = 0;
  private mouseTravelAt = 0;
  /** Called when the pointer lock is lost without the game asking for it (Esc, alt-tab). */
  onPause: (() => void) | null = null;
  /** Issue #64: the device in use changed (the prompts follow it). */
  onDeviceChange: ((d: InputDevice) => void) | null = null;
  private readonly el: HTMLElement;
  private readonly abort = new AbortController();

  constructor(el: HTMLElement) {
    this.el = el;
    const opt = { signal: this.abort.signal };
    window.addEventListener('keydown', (e) => this.onKey(e, true), opt);
    window.addEventListener('keyup', (e) => this.onKey(e, false), opt);
    el.addEventListener('mousedown', (e) => this.onMouse(e, true), opt);
    window.addEventListener('mouseup', (e) => this.onMouse(e, false), opt);
    window.addEventListener(
      'mousemove',
      (e) => {
        if (this._active && this._device === 'pad') {
          // travel counts within one movement: jitter spread over minutes never adds up
          const now = performance.now();
          if (now - this.mouseTravelAt > MOUSE_WAKE_GAP_MS) this.mouseTravel = 0;
          this.mouseTravelAt = now;
          this.mouseTravel += Math.hypot(e.movementX, e.movementY);
          if (this.mouseTravel >= MOUSE_WAKE_PX) this.device = 'kbm';
        }
        if (!this.locked || !this._active) return;
        if (performance.now() - this.lockedAt < LOCK_SETTLE_MS) return;
        if (!this.flick.accept(e.movementX, e.movementY, e.timeStamp || performance.now())) return;
        this.lookDX += e.movementX;
        this.lookDY += e.movementY;
      },
      opt,
    );
    el.addEventListener(
      'wheel',
      (e) => {
        if (!this._active) return;
        e.preventDefault();
        if (this.locked && Math.abs(e.deltaY) > 2) this.modes.setZoom(e.deltaY < 0);
      },
      { ...opt, passive: false },
    );
    el.addEventListener('contextmenu', (e) => e.preventDefault(), opt);
    // Right-clicks on HUD/overlay elements during a battle must not open the browser menu either.
    window.addEventListener(
      'contextmenu',
      (e) => {
        if (this._active && !isTextField(e.target)) e.preventDefault();
      },
      opt,
    );
    document.addEventListener(
      'pointerlockchange',
      () => {
        const was = this.locked;
        this.locked = document.pointerLockElement === this.el;
        if (this.locked) {
          this.lockedAt = performance.now();
          this.lookDX = this.lookDY = 0;
          this.flick.reset();
        }
        if (was && !this.locked) {
          this.releaseAll();
          const quiet = this.quietRelease;
          this.quietRelease = false;
          if (!quiet) this.onPause?.();
        }
      },
      opt,
    );
    window.addEventListener('blur', () => this.releaseAll(), opt);
    document.addEventListener('visibilitychange', () => document.hidden && this.releaseAll(), opt);
  }

  /** Zoomed in (V or the wheel). */
  get zoom(): boolean {
    return this.modes.zoom;
  }

  /** The scoreboard is up (Tab). */
  get scoreboard(): boolean {
    return this.modes.scoreboard;
  }

  /** Show or hide the scoreboard as if Tab said so (checks drive it this way). */
  set scoreboard(on: boolean) {
    this.modes.setScoreboard(on);
  }

  /** Hold-or-toggle settings from Settings → Accessibility (issue #61). */
  setModes(m: InputModeSettings): void {
    this.modes.setModes(m);
  }

  /** Settings → Controls: the pad's L3 sprint holds or toggles (issue #60); its stick tuning (#67). */
  setPadPrefs(p: PadPrefs): void {
    this.pad.setSprintMode(p.sprint);
    this.tuning = padTuning(p);
  }

  /** The device the player last used (issue #60). */
  get device(): InputDevice {
    return this._device;
  }

  set device(d: InputDevice) {
    if (this._active) this._lastUsed = d;
    if (d === this._device) return;
    this._device = d;
    this.mouseTravel = 0;
    this.syncCursor();
    this.onDeviceChange?.(d);
  }

  /** Issue #66: the keyboard and mouse bindings (the pad's go to the pad reader). Held keys are dropped. */
  setBindings(b: Bindings): void {
    this.bindings = b;
    this.index = kbmIndex(b);
    this.releaseAll();
  }

  /** A new battle: keyboard and mouse until a pad is used in it (the last battle's device is kept for `lastUsed`). */
  resetDevice(): void {
    const keep = this._lastUsed;
    this.device = 'kbm';
    this._lastUsed = keep;
  }

  /** Issue #68: the device that last gave input in a live battle (hello's `input`: the lobby's pad mark). */
  get lastUsed(): InputDevice {
    return this._lastUsed;
  }

  /** Issue #68: a controller drives the battle now (the frame's "pad drove this frame" bit; slowdown may apply). */
  get padDriving(): boolean {
    return this._active && this._device === 'pad';
  }

  /** One gamepad poll (issue #60): meaningful input makes the pad the device; its presses queue like keys. */
  applyPad(p: PadPoll): void {
    if (p.active) this.device = 'pad';
    const edges = this.pad.apply(p, this._active);
    for (const t of edges.toggles) if (this.pendingToggles.length < 8) this.pendingToggles.push(t);
    if (edges.callout) this.calloutPressed = true;
  }

  /**
   * The camera turn for a frame of `dt` real seconds that is not the mouse's, radians [yaw, pitch]
   * (padMapping.ts lookDelta): the right stick, or (issue #66) look keys and look buttons on the
   * pad, which turn at the stick's full rate while held and win over a stick that is less than fully out.
   * Held at full tilt, either gains the turn acceleration's extra yaw (TurnRamp; never while zoomed).
   * Call once per drawn frame.
   */
  consumeTurn(dt: number): [number, number] {
    const pad = this._active ? this.pad : null;
    const on = (a: Action): number => (this.held(a) || !!pad?.has(a) ? 1 : 0);
    const dx = on('lookRight') - on('lookLeft');
    const dy = on('lookDown') - on('lookUp');
    const m = Math.hypot(dx, dy);
    const look: Stick = m > 0 ? [dx / m, dy / m] : this.pad.look;
    // turn acceleration at full tilt (yaw only, never zoomed): padMapping.ts TurnRamp
    const extra = this.turnRamp.step(Math.hypot(look[0], look[1]), dt, this.tuning, !this.modes.zoom);
    return lookDelta(look, this.tuning, dt, extra);
  }

  /** A drawn frame with no turn of the player's own (dead, spectating): the turn acceleration starts over. */
  restTurn(): void {
    this.turnRamp.reset();
  }

  /** While the pad drives a live battle the mouse cursor is hidden over the battle view. */
  private syncCursor(): void {
    this.el.style.cursor = this._active && this._device === 'pad' ? 'none' : '';
  }

  /** True while a battle is being played by the human (keys/mouse drive the robot). */
  get active(): boolean {
    return this._active;
  }

  set active(on: boolean) {
    if (on === this._active) return;
    this._active = on;
    this.releaseAll();
    this.pendingToggles = [];
    this.calloutPressed = false;
    this.modes.reset();
    this.lookDX = this.lookDY = 0;
    this.syncCursor();
  }

  /** Drop every held key and button (focus loss, pause, death…). */
  releaseAll(): void {
    this.keys.clear();
    this.tapped.clear();
    this.modes.release();
    this.pad.release();
    this.turnRamp.reset();
  }

  /**
   * Capture the mouse. Issue #67: with Raw mouse input on, the lock asks for unadjusted movement;
   * a browser that refuses it (NotSupportedError, at once or later) gets a plain lock instead.
   * Nothing here ever throws or leaves a rejection unhandled.
   */
  requestLock(): void {
    if (this.locked) return;
    const raw = this.rawInput;
    const el = this.el as HTMLElement & { requestPointerLock(o?: { unadjustedMovement?: boolean }): unknown };
    let p: unknown;
    try {
      p = raw ? el.requestPointerLock({ unadjustedMovement: true }) : el.requestPointerLock();
    } catch (e) {
      // Pointer lock unavailable (e.g. automated browsers) — the game still runs.
      if (raw && notSupported(e)) this.plainLock();
      return;
    }
    if (!isPromise(p)) {
      // a browser from before the promise: it may have ignored the option
      lastLockKind = raw ? 'unknown' : 'adjusted';
      return;
    }
    p.then(
      () => (lastLockKind = raw ? 'raw' : 'adjusted'),
      (e: unknown) => {
        if (raw && notSupported(e)) this.plainLock();
      },
    );
  }

  /** A pointer lock without options (the fallback when unadjusted movement is refused). */
  private plainLock(): void {
    try {
      const p = this.el.requestPointerLock() as unknown;
      if (isPromise(p)) p.then(() => (lastLockKind = 'adjusted'), () => undefined);
      else lastLockKind = 'adjusted';
    } catch {
      // no pointer lock at all
    }
  }

  /** Release the pointer lock. `quiet`: the game asked for it, so do not treat it as a pause. */
  releaseLock(quiet = true): void {
    if (document.pointerLockElement) {
      this.quietRelease = quiet;
      document.exitPointerLock();
    }
  }

  private onKey(e: KeyboardEvent, down: boolean): void {
    if (!this._active || isTextField(e.target)) return;
    if (down) this.device = 'kbm';
    const act = this.index.get(e.code);
    // a bound key never also scrolls, moves the focus or types; nor do Tab, Space and the arrows
    if (act || e.code === 'Tab' || e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault();
    this.press(e.code, act, down, e.repeat);
    if (down && !e.repeat) this.tapped.add(e.code);
  }

  /**
   * A key or mouse button went down or up: the action bound to it gets its hold-or-toggle mode
   * (#61), a weapon toggle or a callout. A release of something never seen going down (held
   * through a pause or a release) does nothing.
   */
  private press(code: KbmCode, act: Action | undefined, down: boolean, repeat: boolean): void {
    if (!down && !this.keys.has(code)) return;
    if (act && !repeat) {
      const mode = MODE_OF[act];
      if (mode) this.modes.key(mode, down);
      const slot = TOGGLE_OF[act];
      if (down && slot && this.pendingToggles.length < 8) this.pendingToggles.push(slot);
      if (down && act === 'callout') this.calloutPressed = true;
    }
    if (down) this.keys.add(code);
    else this.keys.delete(code);
  }

  private onMouse(e: MouseEvent, down: boolean): void {
    // Middle button: never the browser's autoscroll / paste; the side buttons never go Back / Forward.
    if ((e.button === 1 || e.button === 3 || e.button === 4) && this._active) e.preventDefault();
    if (down && this._active) this.device = 'kbm';
    if (down && !this.locked) {
      // The click that captures the mouse never fires a weapon.
      if (this._active && this.lockAllowed && e.target === this.el) this.requestLock();
      return;
    }
    if (down && !this._active) return;
    const code = `Mouse${e.button}`;
    if (isMouseCode(code)) this.press(code, this.index.get(code), down, false);
  }

  /** True once per middle click made while the battle is live and the mouse captured. */
  consumeCallout(): boolean {
    const p = this.calloutPressed;
    this.calloutPressed = false;
    return p;
  }

  consumeLook(): [number, number] {
    const d: [number, number] = [this.lookDX, this.lookDY];
    this.lookDX = 0;
    this.lookDY = 0;
    return d;
  }

  /** A key or button bound to `a` is down, or was tapped since the last frame. */
  private held(a: Action): boolean {
    return this.bindings.kbm[a].some((c) => !!c && (this.keys.has(c) || this.tapped.has(c)));
  }

  /**
   * A gun action from the keyboard and mouse: a mouse button fires only with the mouse captured
   * (a click on the page is never a shot); a key fires whenever capture would be allowed, so the
   * game can be played from the keyboard alone (issue #66).
   */
  private fires(a: 'fireL' | 'fireR'): boolean {
    if (!this._active) return false;
    return this.bindings.kbm[a].some((c) => !!c && (this.keys.has(c) || this.tapped.has(c)) && (isMouseCode(c) ? this.locked : this.lockAllowed));
  }

  /**
   * The next input frame. `atInteractSpot`: the robot is alive where interact does something
   * (sim/modes/interactSpot.ts); a latched interact lets go when it is not (issue #61).
   */
  buildFrame(seq: number, aimYaw: number, aimPitch: number, atInteractSpot = false): InputFrame {
    const toggle = this.pendingToggles.shift() ?? 0;
    // Mouse buttons only fire with the mouse captured (a click on the page is never a shot); the
    // pad's triggers need no capture, only what capture needs: an unpaused battle, the robot alive
    // and the match not over (`lockAllowed`, issue #60).
    const pad = this._active ? this.pad : null;
    const padFire = !!pad && this.lockAllowed;
    // keys, and pad buttons bound to move (issue #66), make one digital vector; the left stick merges with it
    const on = (a: Action): number => (this.held(a) || !!pad?.has(a) ? 1 : 0);
    const kx = on('moveRight') - on('moveLeft');
    const ky = on('moveForward') - on('moveBack');
    const [moveX, moveY] = pad ? mergeMove([kx, ky], pad.move) : [kx, ky];
    const moving = moveX !== 0 || moveY !== 0;
    const padSprint = pad ? pad.sprint(moving) : false;
    const frame: InputFrame = {
      seq,
      moveX,
      moveY,
      aimYaw,
      aimPitch,
      fireL: this.fires('fireL') || (padFire && this.pad.has('fireL')),
      fireR: this.fires('fireR') || (padFire && this.pad.has('fireR')),
      sprint: this.modes.sprint(this.held('sprint'), moving) || padSprint,
      device1: this.held('device1') || !!pad?.has('device1'),
      device2: this.held('device2') || !!pad?.has('device2'),
      interact: this.modes.interact(this.held('interact') || !!pad?.has('interact'), atInteractSpot),
      zoom: this.modes.zoom,
      weaponToggle: toggle,
    };
    this.tapped.clear();
    this.pad.endFrame();
    return frame;
  }

  dispose(): void {
    this.abort.abort();
    this.releaseLock();
  }
}

const isPromise = (p: unknown): p is Promise<unknown> => !!p && typeof (p as Promise<unknown>).then === 'function';
const notSupported = (e: unknown): boolean => !!e && (e as { name?: unknown }).name === 'NotSupportedError';

/** A text field has the keyboard (keys typed there are letters, not game input). */
export function isTextField(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  if (!el || !el.tagName) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
}
