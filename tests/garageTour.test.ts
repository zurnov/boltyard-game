// Issue #22, Boot camp part 2: the garage walkthrough's steps and how it moves on (Workbench →
// build a module from a housing and an inset → put it on the robot → Upgrade).

import { describe, expect, it } from 'vitest';
import { FIRST_MATCH_STEPS, GARAGE_TOUR, TourRun, type TourView } from '../src/client/tutorial/garageTour';

const view = (over: Partial<TourView> = {}): TourView => ({ screen: 'hub', moduleUids: [], playOpen: false, ...over });

describe('garage walkthrough (issue #22)', () => {
  it('moves on from what the player does in the garage, step by step', () => {
    const t = new TourRun(GARAGE_TOUR);
    t.update(view());
    expect(t.current?.id).toBe('robot');
    expect(t.targets()).toEqual(['.g-top__tabs [data-tab="robot"]']);
    t.update(view({ screen: 'build' }));
    expect(t.current?.id).toBe('workbench');
    t.update(view({ screen: 'workbench', moduleUids: [4] }));
    expect(t.current?.id).toBe('module');
    // the highlight walks the Workbench: Weapon kind → the Grip → the Rivet → Save
    expect(t.targets()[0]).toContain('[data-action="save"]');
    expect(t.targets().at(-1)).toContain('[data-action="kind"][data-v="weapon"]');
    t.update(view({ screen: 'workbench', moduleUids: [4] }));
    expect(t.current?.id).toBe('module');
    t.update(view({ screen: 'workbench', moduleUids: [4, 9] }));
    expect(t.current?.id).toBe('mount');
    expect(t.targets()[0]).toBe('[data-action="mount-module"][data-uid="9"]');
    t.update(view({ screen: 'build', moduleUids: [4, 9] }));
    expect(t.current?.id).toBe('mount');
    // mounted: the module leaves the list (the one it replaced comes back as uid 10)
    t.update(view({ screen: 'build', moduleUids: [4, 10] }));
    expect(t.current?.id).toBe('upgrade');
    t.update(view({ screen: 'upgrade', moduleUids: [4, 10] }));
    expect(t.current?.id).toBe('upgradeInfo');
    expect(t.current?.next).toBe(true);
    t.update(view({ screen: 'upgrade' }));
    expect(t.done).toBe(false);
    t.pressNext();
    t.update(view({ screen: 'upgrade' }));
    expect(t.done).toBe(true);
    expect(t.current).toBeNull();
  });

  it('passes over steps already done when it starts (opened on the Workbench)', () => {
    const t = new TourRun(GARAGE_TOUR);
    t.update(view({ screen: 'workbench' }));
    expect(t.current?.id).toBe('module');
  });

  it('the first-battle pointer highlights PLAY until it is pressed or dismissed', () => {
    const t = new TourRun(FIRST_MATCH_STEPS);
    t.update(view());
    expect(t.targets()).toEqual(['[data-action="play"]']);
    t.update(view({ playOpen: true }));
    expect(t.done).toBe(true);
    const u = new TourRun(FIRST_MATCH_STEPS);
    u.update(view());
    u.pressNext();
    u.update(view());
    expect(u.done).toBe(true);
  });
});
