// Boot camp part 2 (issue #22): the garage walkthrough, as data. Each step names the garage
// elements to highlight (CSS selectors keyed on the garage's data-action / data-v attributes;
// the first one on screen wins, so a step can walk through several clicks) and a goal on what
// the garage shows. TourRun moves on by itself; a `next` step waits for its button.
// Spotlight in ui/tutorial/FirstRunUI.ts draws the highlight; this file has no DOM.

export interface TourView {
  /** The garage screen on show (GarageUI.screen). */
  screen: string;
  /** uids of the saved modules not on a robot (profile.modules). */
  moduleUids: readonly number[];
  /** The PLAY panel is open. */
  playOpen: boolean;
}

export interface TourMemo {
  /** Modules there were when the "make a module" step started. */
  before?: number[];
  /** The module the player made in the walkthrough. */
  built?: number;
  /** The step's button was pressed. */
  next?: boolean;
}

export interface TourStep {
  id: string;
  text: string;
  /** Elements to highlight, best first. */
  targets(memo: TourMemo): string[];
  /** The step has a "Next" / "Got it" button and ends when it is pressed (or `done` says so). */
  next?: boolean;
  begin?(v: TourView, memo: TourMemo): void;
  done(v: TourView, memo: TourMemo): boolean;
}

const ROBOT_SCREENS = new Set(['build', 'workbench', 'upgrade', 'paint']);

export const GARAGE_TOUR: readonly TourStep[] = [
  {
    id: 'robot',
    text: 'Everything about your robots lives under Robot. Open it.',
    targets: () => ['.g-top__tabs [data-tab="robot"]'],
    done: (v) => ROBOT_SCREENS.has(v.screen),
  },
  {
    id: 'workbench',
    text: 'The Workbench turns parts into modules. Open the Workbench.',
    targets: () => ['.g-sub [data-v="workbench"]'],
    done: (v) => v.screen === 'workbench',
  },
  {
    id: 'module',
    text: 'Make a weapon module: pick the Grip (a housing), add the Rivet (the barrel that goes in it), then Save module. Boot camp gave you both parts.',
    targets: () => [
      '.g-workbench [data-action="save"]:not([disabled])',
      '.g-wb__step:not(.is-dim) + .g-grid [data-action="add-inset"][data-id="rivet"]',
      '.g-workbench [data-action="housing"][data-id="grip"]',
      '.g-workbench [data-action="kind"][data-v="weapon"]',
    ],
    begin: (v, m) => {
      m.before = [...v.moduleUids];
    },
    done: (v, m) => {
      const fresh = v.moduleUids.find((u) => !(m.before ?? []).includes(u));
      if (fresh !== undefined) m.built = fresh;
      return fresh !== undefined;
    },
  },
  {
    id: 'mount',
    text: 'Put it on your robot: open Build robot and click your new module. It takes the place of a gun; the old one goes back to your modules.',
    targets: (m) => [...(m.built !== undefined ? [`[data-action="mount-module"][data-uid="${m.built}"]`] : []), '.g-sub [data-v="build"]'],
    done: (v, m) => m.built === undefined || !v.moduleUids.includes(m.built),
  },
  {
    id: 'upgrade',
    text: "Upgrade raises a part's level. Open Upgrade.",
    targets: () => ['.g-sub [data-v="upgrade"]'],
    done: (v) => v.screen === 'upgrade',
  },
  {
    id: 'upgradeInfo',
    text: 'Upgrades cost credits and components (battles drop them) and open at player level 2. Every copy of a part shares its level, 0 to 10.',
    targets: () => [],
    next: true,
    done: (_v, m) => !!m.next,
  },
];

/** After the walkthrough, or for a pilot who skipped Boot camp: one pointer at PLAY. */
export const FIRST_MATCH_STEPS: readonly TourStep[] = [
  {
    id: 'firstMatch',
    text: 'Ready for your first battle? Press PLAY. Quick match puts you in a 5v5 online battle (bots fill the empty seats). Practice vs bots is offline: your first one is Team Deathmatch against Easy bots.',
    targets: () => ['[data-action="play"]'],
    next: true,
    done: (v, m) => v.playOpen || !!m.next,
  },
];

export class TourRun {
  private i = -1;
  private memo: TourMemo = {};

  constructor(private readonly steps: readonly TourStep[]) {}

  get current(): TourStep | null {
    return this.steps[this.i] ?? null;
  }

  get done(): boolean {
    return this.i >= this.steps.length;
  }

  /** 0-based position of the current step. */
  get index(): number {
    return Math.max(0, this.i);
  }

  /** The current step's highlight targets, best first. */
  targets(): string[] {
    return this.current?.targets(this.memo) ?? [];
  }

  /** The button of a `next` step was pressed (takes effect on the next update). */
  pressNext(): void {
    this.memo.next = true;
  }

  /** Check the garage as it is now: start, and move past every step whose goal is met. */
  update(v: TourView): void {
    if (this.i < 0) this.enter(0, v);
    while (!this.done && this.current!.done(v, this.memo)) this.enter(this.i + 1, v);
  }

  private enter(i: number, v: TourView): void {
    this.i = i;
    this.memo.next = false;
    this.current?.begin?.(v, this.memo);
  }
}
