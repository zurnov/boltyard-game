// Issue #22: which first-time step comes next for a profile (name → Boot camp → garage tour →
// first battle), what is skipped, and where the controls card may appear.

import { describe, expect, it } from 'vitest';
import { defaultProfile } from '../src/client/profile/model';
import { completeBootcamp, controlsCardAt, firstBattlePractice, markModeCardSeen, modeCard, nextOnboardingStep, type OnboardingInput } from '../src/client/tutorial/onboarding';
import { BATTLE_MODE_IDS } from '../src/sim/modes';

type Input = OnboardingInput & { flags: Record<string, boolean> };
const fresh = (over: Partial<Input> = {}): Input => ({ flags: { ...defaultProfile().flags }, hasAccount: false, invite: false, suppressed: false, ...over });

describe('first-time flow (issue #22)', () => {
  it('a fresh profile is asked for a name, then offered Boot camp', () => {
    const i = fresh();
    expect(nextOnboardingStep(i).next).toBe('name');
    i.flags.pilotNamed = true;
    expect(nextOnboardingStep(i).next).toBe('bootcamp');
  });

  it('after Boot camp: the garage tour, then the first battle once, then nothing', () => {
    const i = fresh();
    i.flags.pilotNamed = true;
    i.flags.bootcampDone = true;
    expect(nextOnboardingStep(i)).toEqual({ next: 'tour', skipped: ['name', 'bootcamp'] });
    i.flags.tourDone = true;
    expect(nextOnboardingStep(i).next).toBe('firstMatch');
    i.flags.firstMatch = true;
    expect(nextOnboardingStep(i)).toEqual({ next: 'none', skipped: ['name', 'bootcamp', 'tour', 'firstMatch'] });
  });

  it('skipping Boot camp skips the garage tour too, but still points at the first battle', () => {
    const i = fresh();
    i.flags.pilotNamed = true;
    i.flags.bootcampSkipped = true;
    expect(nextOnboardingStep(i)).toEqual({ next: 'firstMatch', skipped: ['name', 'bootcamp', 'tour'] });
  });

  it('an invite-link arrival reaches the lobby with at most the name step in between', () => {
    const i = fresh({ invite: true });
    expect(nextOnboardingStep(i).next).toBe('name');
    i.flags.pilotNamed = true;
    expect(nextOnboardingStep(i)).toEqual({ next: 'lobby', skipped: ['name', 'bootcamp', 'tour', 'firstMatch'] });
    // Boot camp was deferred, not refused: back in the garage later it is offered.
    expect(nextOnboardingStep({ ...i, invite: false }).next).toBe('bootcamp');
    // ...even halfway through the tutorial, the invite wins.
    i.flags.bootcampDone = true;
    expect(nextOnboardingStep(i).next).toBe('lobby');
  });

  it('a remembered pilot account names the pilot: no name step', () => {
    expect(nextOnboardingStep(fresh({ hasAccount: true })).next).toBe('bootcamp');
    expect(nextOnboardingStep(fresh({ hasAccount: true, invite: true })).next).toBe('lobby');
  });

  it('older profiles and automated pages get no first-time flow', () => {
    // a save from before this flow: no newPilot flag
    expect(nextOnboardingStep(fresh({ flags: { controlsSeen: true } })).next).toBe('none');
    expect(nextOnboardingStep(fresh({ flags: {}, invite: true })).next).toBe('lobby');
    expect(nextOnboardingStep(fresh({ suppressed: true })).next).toBe('none');
    expect(nextOnboardingStep(fresh({ suppressed: true, invite: true })).next).toBe('lobby');
  });
});

describe('Boot camp completion (issue #22)', () => {
  it('pays a small reward and the parts for the walkthrough module once; replays pay nothing', () => {
    const p = defaultProfile();
    const credits = p.credits;
    const r = completeBootcamp(p);
    expect(r).toEqual({ credits: 250, parts: ['grip', 'rivet'] });
    expect(p.credits).toBe(credits + 250);
    expect([p.inventory.grip, p.inventory.rivet]).toEqual([1, 1]);
    expect(p.flags).toMatchObject({ bootcampDone: true, controlsSeen: true });
    expect(nextOnboardingStep({ flags: { ...p.flags, pilotNamed: true }, hasAccount: false, invite: false, suppressed: false }).next).toBe('tour');
    expect(completeBootcamp(p)).toBeNull();
    expect(p.credits).toBe(credits + 250);
    expect(p.inventory.grip).toBe(1);
  });

  it('a pilot who skipped and later finishes it from Settings is no longer marked as skipped', () => {
    const p = defaultProfile();
    p.flags.bootcampSkipped = true;
    completeBootcamp(p);
    expect(p.flags.bootcampSkipped).toBe(false);
  });
});

describe('first real battle (issue #22)', () => {
  it('Practice starts a pilot who never fought on Team Deathmatch against Easy bots; afterwards it is left alone', () => {
    expect(firstBattlePractice({ battles: 0 })).toEqual({ mode: 'tdm', difficulty: 'easy' });
    expect(firstBattlePractice({ battles: 1 })).toBeNull();
  });
});

describe('controls card placement (issue #22)', () => {
  it('never appears for the first time during an online match; the lobby shows it instead', () => {
    const unseen = { controlsSeen: false };
    expect(controlsCardAt('battle', { ...unseen, online: true, testYard: false })).toBe(false);
    expect(controlsCardAt('lobby', { ...unseen, online: true, testYard: false })).toBe(true);
    expect(controlsCardAt('battle', { ...unseen, online: false, testYard: false })).toBe(true);
    // the Test Yard (and Boot camp in it) teaches the keys itself
    expect(controlsCardAt('battle', { ...unseen, online: false, testYard: true })).toBe(false);
    for (const where of ['battle', 'lobby'] as const) expect(controlsCardAt(where, { controlsSeen: true, online: where === 'lobby', testYard: false })).toBe(false);
  });
});

describe('mode cards (issue #22)', () => {
  it('each battle mode shows its explanation card exactly once per profile', () => {
    const flags: Record<string, boolean> = { ...defaultProfile().flags };
    for (const id of BATTLE_MODE_IDS) {
      const card = modeCard(id, flags);
      expect(card, id).not.toBeNull();
      expect(card!.title.length).toBeGreaterThan(3);
      expect(card!.lines.length).toBeGreaterThan(0);
      markModeCardSeen(id, flags);
      expect(modeCard(id, flags), `${id} again`).toBeNull();
    }
  });

  it('the Test Yard, Boot camp and unknown modes have no card', () => {
    for (const id of ['range', 'bootcamp', 'nope']) expect(modeCard(id, {})).toBeNull();
  });

  it('Bomb Squad names the F key; Battery Run says a battery is grabbed by driving into it', () => {
    expect(modeCard('bombs', {})!.lines.join(' ')).toMatch(/hold {action:interact}/);
    expect(modeCard('batteries', {})!.lines.join(' ')).toMatch(/drive into it/);
  });
});
