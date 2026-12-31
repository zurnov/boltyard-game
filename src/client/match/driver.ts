// Match drivers (Stage 6 seam): what moves a battle forward. Game.ts owns the screens, the
// HUD, the renderer, effects and results, and talks to the battle only through this
// interface, so offline and online battles share all of that code.
//   LocalDriver (match/LocalDriver.ts) — single-player: steps the World here at 60 Hz with
//     bot inputs, exactly as before Stage 6.
//   NetDriver (net/NetDriver.ts) — online: the World is a mirror of the server's; remote
//     robots are interpolated, the local robot is predicted and reconciled.

import type { Callout, CalloutTarget } from '../../shared/callouts';
import type { InputFrame, RobotId } from '../../shared/types';
import type { SimEvent } from '../../sim/events';
import type { World } from '../../sim/World';
import type { RobotPose } from './pose';

export interface DriverHooks {
  /** The local player's input for the next tick (keyboard + mouse, or the autoplay brain). */
  localInput(world: World): InputFrame;
  /** Issue #68 (online): a controller drove that input (the frame's disclosure bit). Absent: never. */
  padDriving?(): boolean;
  /** Sim events to show (effects, sound, HUD). */
  onEvents(events: SimEvent[]): void;
  /** After every sim tick (local) or every frame (online): end-of-match detection. */
  afterTick(world: World): void;
  /** A callout for the local player's team to see (its own included), already past the rules. */
  onCallout(c: Callout): void;
}

export interface MatchDriver {
  readonly online: boolean;
  readonly world: World;
  readonly localId: RobotId;
  /** Advance by `dt` seconds of (time-scaled) real time, at most `maxSteps` local ticks. */
  advance(dt: number, maxSteps: number): void;
  /** Drop any partial tick (single-player pause). */
  hold(): void;
  /**
   * The local player marks what the crosshair points at (sim/callouts.ts resolveCallout).
   * Checked against the callout rules (shared/callouts.ts) here and, online, by the server;
   * an accepted one comes back through hooks.onCallout.
   */
  callout(t: CalloutTarget): void;
  /** Render interpolation factor between prevPose and curPose. */
  readonly alpha: number;
  prevPose(id: RobotId): RobotPose;
  curPose(id: RobotId): RobotPose;
  dispose(): void;
}
