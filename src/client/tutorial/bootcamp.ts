// Boot camp part 1 runner (issue #22): walks the step script (steps.ts) against the live world.
// Game calls update() with each tick's sim events; the runner points the Boot camp mode's
// objective marker, checks the current goal and moves on by itself. view() is what the screen
// shows (BootcampPanel draws it, the HUD banner repeats the prompt). Pure apart from the world
// it is handed: tests/bootcamp.test.ts drives it with a headless World.

import type { SimEvent } from '../../sim/events';
import { BootcampMode } from '../../sim/modes/bootcamp';
import type { World } from '../../sim/World';
import { BOOTCAMP_STEPS, type BootcampStep, type StepCheck } from './steps';

export interface BootcampView {
  /** Step id, or 'done' once the last goal is met. */
  id: string;
  /** 0-based position of the current step in the whole script (passed-over steps count). */
  index: number;
  total: number;
  title: string;
  prompt: string;
  done: boolean;
}

export class BootcampRun {
  private i = -1;
  private memo: StepCheck['memo'] = {};
  /** Steps finished (not passed over), in order. */
  readonly completed: string[] = [];
  /** World time the run started / ended (seconds). */
  startedAt: number | null = null;
  endedAt: number | null = null;

  constructor(private readonly steps: readonly BootcampStep[] = BOOTCAMP_STEPS) {}

  get done(): boolean {
    return this.i >= this.steps.length;
  }

  view(): BootcampView {
    const s = this.steps[this.i];
    if (!s) return { id: this.done ? 'done' : 'start', index: Math.max(0, Math.min(this.i, this.steps.length)), total: this.steps.length, title: 'Boot camp complete', prompt: '', done: this.done };
    return { id: s.id, index: this.i, total: this.steps.length, title: s.title, prompt: s.prompt, done: false };
  }

  /** After each tick: start the first step, check the current goal, move on (possibly several steps). */
  update(world: World, localId: number, events: readonly SimEvent[]): void {
    const me = world.getRobot(localId);
    if (!me || this.done) return;
    const mode = world.mode instanceof BootcampMode ? world.mode : null;
    if (this.i < 0) {
      this.startedAt = world.time;
      this.advance(world, localId, mode, events);
      return;
    }
    const step = this.steps[this.i]!;
    if (step.done({ world, me, events, memo: this.memo })) {
      this.completed.push(step.id);
      this.advance(world, localId, mode, []);
      return;
    }
    // the marker follows moving things (a dummy rebuilt elsewhere, the nearest pick-up)
    this.pointMarker(world, localId, mode);
  }

  private advance(world: World, localId: number, mode: BootcampMode | null, events: readonly SimEvent[]): void {
    const me = world.getRobot(localId)!;
    for (this.i++; this.i < this.steps.length; this.i++) {
      const s = this.steps[this.i]!;
      if (s.applies && !s.applies(me)) continue;
      this.memo = {};
      s.begin?.({ world, me, events, memo: this.memo }, mode);
      this.pointMarker(world, localId, mode);
      return;
    }
    this.endedAt = world.time;
    mode?.setMarker(null);
  }

  private pointMarker(world: World, localId: number, mode: BootcampMode | null): void {
    if (!mode) return;
    const s = this.steps[this.i];
    const m = s?.marker?.(world, world.getRobot(localId)!) ?? null;
    mode.setMarker(m ? m.pos : null, m?.label);
  }
}
