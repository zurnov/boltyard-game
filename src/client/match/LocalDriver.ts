// Single-player driver: the fixed 60 Hz sim step with an accumulator that used to live in
// Game.advance / Game.stepSim (unchanged behaviour). Bots act through their InputFrames; the
// local robot gets the player's (or the autoplay brain's) frame from the hooks.

import { CalloutBoard, type CalloutTarget } from '../../shared/callouts';
import { DT } from '../../shared/constants';
import type { RobotId } from '../../shared/types';
import type { BotController } from '../../sim/ai/BotBrain';
import { calloutRequest } from '../../sim/callouts';
import type { World } from '../../sim/World';
import { poseOf, type RobotPose } from './pose';
import type { DriverHooks, MatchDriver } from './driver';

export class LocalDriver implements MatchDriver {
  readonly online = false;
  private prev = new Map<RobotId, RobotPose>();
  private cur = new Map<RobotId, RobotPose>();
  private acc = 0;
  private disposed = false;
  /** Callout rules (sim time, so a paused match pauses them too). Bots never place or read callouts. */
  private readonly callouts = new CalloutBoard();

  constructor(
    readonly world: World,
    readonly localId: RobotId,
    private readonly bots: BotController,
    private readonly hooks: DriverHooks,
  ) {
    for (const r of world.robots) {
      this.prev.set(r.id, poseOf(r));
      this.cur.set(r.id, poseOf(r));
    }
  }

  advance(dt: number, maxSteps: number): void {
    this.acc += dt;
    let steps = 0;
    while (this.acc >= DT && steps < maxSteps && !this.disposed) {
      this.step();
      this.acc -= DT;
      steps++;
    }
    if (steps === maxSteps) this.acc = 0;
  }

  hold(): void {
    this.acc = 0;
  }

  callout(t: CalloutTarget): void {
    const me = this.world.getRobot(this.localId);
    if (!me || this.disposed) return;
    const c = this.callouts.place(calloutRequest(me, t), this.world.time);
    if (c) this.hooks.onCallout(c);
  }

  get alpha(): number {
    return this.acc / DT;
  }

  prevPose(id: RobotId): RobotPose {
    return this.prev.get(id)!;
  }

  curPose(id: RobotId): RobotPose {
    return this.cur.get(id)!;
  }

  private step(): void {
    const world = this.world;
    for (const r of world.robots) this.prev.set(r.id, this.cur.get(r.id) ?? poseOf(r));
    const inputs = this.bots.computeInputs(world);
    inputs.set(this.localId, this.hooks.localInput(world));
    world.step(inputs);
    for (const r of world.robots) this.cur.set(r.id, poseOf(r));
    this.hooks.onEvents(world.drainEvents());
    this.hooks.afterTick(world);
  }

  /** The world itself is disposed by its owner (Game), which may hand it to the background. */
  dispose(): void {
    this.disposed = true;
  }
}
