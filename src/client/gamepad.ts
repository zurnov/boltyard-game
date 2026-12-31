// Gamepads in the browser (issue #60). Game polls this once per drawn battle frame:
// navigator.getGamepads() goes through the pad reader (padReader.ts, pure), and Input
// (input.ts) merges the result with the keyboard and mouse. It also plays rumble on the pad in
// use, when the browser can (`vibrationActuator.playEffect('dual-rumble')`: Chrome, Edge,
// Safari; Firefox has no actuator and is skipped silently), and knows when controllers cannot
// work on this page at all (an insecure origin in a browser that hides the API there).
//
// Polling only reads the snapshots the browser already keeps: no allocation worth measuring and
// nothing drawn. Each call returns fresh snapshots, so no Gamepad object is kept between frames
// except the latest list (for rumble).

import { PadReader, type PadPoll } from './padReader';
import { RumbleGate, type RumbleEffect } from './padRumble';
import type { GamepadLike, PadLayout, PadTuning } from './padMapping';

/** The haptics part of a browser Gamepad (missing in Firefox and older browsers). */
interface HapticPad extends GamepadLike {
  readonly vibrationActuator?: {
    readonly effects?: readonly string[];
    playEffect?: (type: string, params: { duration: number; strongMagnitude: number; weakMagnitude: number; startDelay?: number }) => Promise<unknown>;
  } | null;
}

/** Where the snapshots come from: `navigator` in the page. */
export interface GamepadSource {
  getGamepads?: () => ArrayLike<GamepadLike | null>;
}

/** Gamepad slots compared by poll's skipUnchanged (browsers offer 4). */
const MAX_SLOTS = 8;

/** Issue #67: whether the browser shows a "standard" pad right now (Settings shows the stick rows). Never throws. */
export function standardPadConnected(source: GamepadSource = ((globalThis as { navigator?: unknown }).navigator ?? {}) as GamepadSource): boolean {
  try {
    const list = source.getGamepads?.();
    for (let i = 0; i < (list?.length ?? 0); i++) if (list![i]?.connected && list![i]!.mapping === 'standard') return true;
  } catch {
    // a Permissions-Policy can forbid the API
  }
  return false;
}

export const HTTPS_NOTICE = 'Controllers need https in this browser';
export const UNRECOGNISED_NOTICE = 'Controller not recognised';

export class Gamepads {
  private readonly reader = new PadReader();
  private readonly gate = new RumbleGate();
  private list: ArrayLike<GamepadLike | null> | null = null;
  /** null until the first poll has looked; then whether the https notice is still to be shown. */
  private httpsNoticeDue: boolean | null = null;

  /** A pad has shown itself on this page (a gamepadconnected event, or a poll found one). */
  private seen = false;
  /** Issue #65: what the slots held at the last poll (poll's skipUnchanged). */
  private readonly stamps = new Float64Array(MAX_SLOTS);
  private readonly ids: string[] = new Array<string>(MAX_SLOTS).fill('');
  private slotCount = -1;
  private last: PadPoll | null = null;
  private readonly steady: PadPoll = { connected: false, state: { move: [0, 0], look: [0, 0], held: new Set() }, pressed: [], released: [], active: false, lost: false, plugged: false, unrecognised: [], buttons: 0 };

  constructor(
    private readonly source: GamepadSource = ((globalThis as { navigator?: unknown }).navigator ?? {}) as GamepadSource,
    private readonly secure = (globalThis as { isSecureContext?: boolean }).isSecureContext !== false,
  ) {
    (globalThis as { addEventListener?: (t: string, f: () => void) => void }).addEventListener?.('gamepadconnected', () => (this.seen = true));
  }

  /**
   * Issue #65: worth polling outside a battle. Browsers reveal a pad (and fire gamepadconnected)
   * only once it is used on the page, so the menus need not read the API every frame before that.
   */
  get worthPolling(): boolean {
    return this.seen;
  }

  /**
   * Read the pads once. `skipUnchanged` (the menus, issue #65): when every slot holds the same
   * pad with the same `timestamp` as the last poll (browsers move it whenever a pad's data
   * changes), nothing is read again: the last state comes back with no new edges, in one reused
   * object, so a pad lying idle in the garage costs no allocation per frame.
   */
  poll(skipUnchanged = false): PadPoll {
    try {
      this.list = this.source.getGamepads?.() ?? null;
    } catch {
      this.list = null; // a Permissions-Policy can forbid the API (SecurityError)
    }
    // An insecure page where the API is missing or hands back nothing at all (Firefox 79–124
    // returned an empty list there; a secure page lists empty slots or the pads it knows).
    this.httpsNoticeDue ??= !this.secure && (!this.list || this.list.length === 0);
    const fresh = this.stampsMoved();
    if (skipUnchanged && !fresh && this.last) {
      this.steady.connected = this.last.connected;
      this.steady.state = this.last.state;
      this.steady.buttons = this.last.buttons;
      return this.steady;
    }
    const p = this.reader.poll(this.list);
    if (p.connected) this.seen = true;
    this.last = p;
    return p;
  }

  /** Did any slot change (pad, connection or timestamp) since the last poll? Records the new ones. */
  private stampsMoved(): boolean {
    const list = this.list;
    const n = Math.min(list?.length ?? 0, MAX_SLOTS);
    let moved = n !== this.slotCount;
    this.slotCount = n;
    for (let i = 0; i < n; i++) {
      const gp = list![i];
      // no timestamp (an old browser, a fake): NaN, never equal, always read
      const ts = gp?.connected ? (typeof gp.timestamp === 'number' ? gp.timestamp : NaN) : -1;
      if (!(ts === this.stamps[i]) || (gp?.connected && gp.id !== this.ids[i])) moved = true;
      this.stamps[i] = ts;
      this.ids[i] = gp?.connected ? gp.id : '';
    }
    return moved;
  }

  /** A new battle: buttons already down are held, not presses. */
  reset(): void {
    this.reader.reset();
  }

  /** Issue #66: the pad's bindings changed (bindings.ts padLayout). */
  setLayout(layout: PadLayout): void {
    this.reader.setLayout(layout);
  }

  /** Issue #64: Gamepad.id of the pad in use ('' when none), for its glyph family. */
  get padId(): string {
    return this.reader.padId;
  }

  /** Issue #67: the player's stick tuning (Settings → Controls). */
  setTuning(t: PadTuning): void {
    this.reader.setTuning(t);
  }

  /** True once, after a poll, if controllers cannot work on this page (insecure origin, API hidden or empty). */
  takeHttpsNotice(): boolean {
    const due = this.httpsNoticeDue === true;
    if (this.httpsNoticeDue !== null) this.httpsNoticeDue = false;
    return due;
  }

  /** Play `effect` on the pad in use, if it can rumble and the gate allows it. Never throws. */
  rumble(effect: RumbleEffect, now: number): void {
    const i = this.reader.padIndex;
    const gp = i >= 0 ? (this.list?.[i] as HapticPad | null | undefined) : null;
    const act = gp?.vibrationActuator;
    if (!act || typeof act.playEffect !== 'function') return;
    if (Array.isArray(act.effects) && !act.effects.includes('dual-rumble')) return;
    if (!this.gate.allow(effect, now)) return;
    try {
      void act.playEffect('dual-rumble', { duration: effect.duration, strongMagnitude: effect.strongMagnitude, weakMagnitude: effect.weakMagnitude }).catch(() => undefined);
    } catch {
      // a hidden page or a pad that went away: no rumble, nothing else
    }
  }
}
