// The music's step clock (issue #62): a repeating timer schedules sixteenth notes a little ahead
// of the audio clock. A background tab starves timers (about one tick a second), so:
//  - held (the game muted in the background), it schedules nothing and stops its timer;
//  - released, it starts at the next bar a tenth of a second from now: no burst of missed notes;
//  - a tick that comes far too late (a throttled timer while not held) restarts at the next bar
//    instead of playing notes late or crammed together;
//  - in the background with sound kept, a longer look-ahead (setLookAhead) bridges the slow ticks.
// No Web Audio here: the clock, the timers and what a step plays are handed in (music.ts).

/** A repeating timer; returns its cancel function. */
export interface Timers {
  every(fn: () => void, ms: number): () => void;
}

/** How far ahead (s) the steps are scheduled with the page in front. */
export const LOOK_AHEAD = 0.25;
/** The look-ahead in a background tab, whose timers fire about once a second. */
export const BACKGROUND_LOOK_AHEAD = 1.5;
/** The timer's period with the page in front (ms). */
const TICK_MS = 60;
/** A first step this far (s) after a start or a release. */
const LEAD = 0.1;
/** A tick this late (s) for its next step restarts the bar... */
const LATE = 0.2;
/** ...with its first step this far (s) ahead (the timer is already running: less lead than a start). */
const LATE_LEAD = 0.05;
const STEPS_PER_BAR = 16;

export class Sequencer {
  private sixteenth = 0;
  private step = 0;
  private nextTime = 0;
  private playing = false;
  private held = false;
  private lookAhead = LOOK_AHEAD;
  private cancel: (() => void) | null = null;

  constructor(
    private readonly now: () => number,
    private readonly timers: Timers,
    private readonly onStep: (step: number, time: number, sixteenth: number) => void,
  ) {}

  /** Starts from step 0 at this tempo (now, or at the release when held). */
  start(bpm: number): void {
    this.sixteenth = 60 / bpm / 4;
    this.step = 0;
    this.nextTime = this.now() + LEAD;
    this.playing = true;
    this.stopTimer();
    if (!this.held) this.run();
  }

  stop(): void {
    this.playing = false;
    this.stopTimer();
  }

  /** Held: nothing is scheduled. Released: the next bar starts a tenth of a second from now. */
  setHeld(on: boolean): void {
    if (on === this.held) return;
    this.held = on;
    if (on) return this.stopTimer();
    if (!this.playing) return;
    this.step = nextBar(this.step);
    this.nextTime = this.now() + LEAD;
    this.run();
  }

  /** A longer look-ahead fills ahead at once (the page is going to the background: the next tick may be a second away). */
  setLookAhead(seconds: number): void {
    this.lookAhead = seconds;
    this.tick();
  }

  private run(): void {
    this.cancel ??= this.timers.every(() => this.tick(), TICK_MS);
    this.tick();
  }

  private stopTimer(): void {
    this.cancel?.();
    this.cancel = null;
  }

  private tick(): void {
    if (!this.playing || this.held) return;
    const now = this.now();
    if (this.nextTime < now - LATE) {
      this.step = nextBar(this.step);
      this.nextTime = now + LATE_LEAD;
    }
    while (this.nextTime < now + this.lookAhead) {
      this.onStep(this.step, this.nextTime, this.sixteenth);
      this.nextTime += this.sixteenth;
      this.step++;
    }
  }
}

function nextBar(step: number): number {
  return Math.ceil(step / STEPS_PER_BAR) * STEPS_PER_BAR;
}
