// King of the Yard, what the player sees: the pure view model behind the HUD (meters, standing
// chip, "you are on the point" cue, warnings, the time-out rule), the banner / sound tone of the
// mode's messages, the results line, and the battle pairing rule (a mode only with a map it fits).

import { describe, expect, it } from 'vitest';
import type { MapDef } from '../src/shared/maps/types';
import type { Team, Vec3 } from '../src/shared/types';
import type { ModeState, Objective } from '../src/sim/modes';
import { BATTLE_MODE_IDS, mapsForMode, pickBattle } from '../src/sim/modes';
import { holdResultLine, holdView, modeIntro, modeMessageSound, modeMessageTone } from '../src/client/ui/hud/holdView';
import { TEST_ARENA } from './arena';

function point(o: Partial<Objective> = {}): Objective {
  return { id: 'hold', kind: 'hold', pos: [0, 0, 0], team: null, label: 'The point', state: 'empty', carrierId: null, progress: 0, timer: null, radius: 8, ...o };
}
function state(o: { obj?: Partial<Objective>; points?: Record<Team, number>; onPoint?: Record<Team, number>; timer?: number; phase?: ModeState['phase']; winner?: ModeState['winner']; endReason?: string } = {}): ModeState {
  const points = o.points ?? { red: 0, blue: 0 };
  return {
    id: 'hold',
    phase: o.phase ?? 'active',
    timer: o.timer ?? 200,
    score: { red: 0, blue: 0 },
    winner: o.winner ?? null,
    endReason: o.endReason ?? '',
    objectives: [point(o.obj)],
    objectiveScore: { red: Math.floor(points.red + 1e-6), blue: Math.floor(points.blue + 1e-6) },
    objectiveGoal: 60,
    overtime: false,
    messages: [],
    extra: { points, onPoint: o.onPoint ?? { red: 0, blue: 0 }, said: 'empty', since: 0, warned: { red: [], blue: [] } },
  };
}
const alive = (pos: Vec3) => ({ pos, alive: true });

describe('King of the Yard HUD view', () => {
  it('is null for every other mode', () => {
    expect(holdView({ ...state(), id: 'tdm', objectives: [] }, 'red', null)).toBeNull();
    expect(holdView({ ...state(), objectives: [] }, 'red', null)).toBeNull();
  });

  it('at 0-0 while locked: both meters empty, the countdown in the chip and on the marker', () => {
    const v = holdView(state({ obj: { state: 'locked', timer: 8.2 } }), 'blue', alive([30, 0, 0]))!;
    expect(v.goal).toBe(60);
    expect(v.mine).toMatchObject({ team: 'blue', points: 0, frac: 0, holding: false, toGo: 60 });
    expect(v.theirs).toMatchObject({ team: 'red', points: 0, frac: 0, holding: false, toGo: 60 });
    expect(v.standing).toBe('locked');
    expect(v.label).toBe('OPENS IN 9');
    expect(v.marker).toBe('OPENS 9s');
    expect(v.tone).toBe('locked');
    expect(v.youOnPoint).toBe(false);
    expect(v.youCue).toBeNull();
    expect(v.alert).toBeNull();
    expect(v.timeRule).toBeNull();
  });

  it('held by my team: my meter fills (exact points), the chip says YOURS with the counts', () => {
    const v = holdView(state({ obj: { state: 'held', team: 'red', progress: 23.5 / 60 }, points: { red: 23.5, blue: 11 }, onPoint: { red: 3, blue: 1 } }), 'red', alive([50, 0, 0]))!;
    expect(v.mine).toMatchObject({ team: 'red', points: 23, holding: true, onPoint: 3, toGo: 37 });
    expect(v.mine.frac).toBeCloseTo(23.5 / 60, 6);
    expect(v.theirs).toMatchObject({ team: 'blue', points: 11, holding: false, onPoint: 1, toGo: 49 });
    expect(v.standing).toBe('yours');
    expect(v.label).toBe('YOURS');
    expect(v.counts).toBe('3 v 1');
    expect(v.tone).toBe('own');
    expect(v.marker).toBe('DEFEND');
  });

  it('held by the enemy, contested and empty read differently', () => {
    const theirs = holdView(state({ obj: { state: 'held', team: 'blue' }, points: { red: 5, blue: 9 }, onPoint: { red: 0, blue: 2 } }), 'red', null)!;
    expect([theirs.standing, theirs.label, theirs.tone, theirs.marker, theirs.theirs.holding, theirs.mine.holding]).toEqual(['theirs', 'THEIRS', 'foe', 'TAKE IT', true, false]);
    const cont = holdView(state({ obj: { state: 'contested' }, onPoint: { red: 2, blue: 2 } }), 'red', null)!;
    expect([cont.standing, cont.label, cont.tone, cont.counts, cont.marker]).toEqual(['contested', 'CONTESTED', 'contested', '2 v 2', 'CONTESTED']);
    expect(cont.mine.holding || cont.theirs.holding).toBe(false);
    const empty = holdView(state(), 'red', null)!;
    expect([empty.standing, empty.label, empty.tone, empty.marker]).toEqual(['empty', 'EMPTY', 'neutral', 'TAKE IT']);
  });

  it('knows when YOU stand on the point (inside the radius, within 2.6 m of its height, alive)', () => {
    const s = state({ obj: { state: 'held', team: 'red', pos: [4, -7, -2] }, onPoint: { red: 1, blue: 0 } });
    expect(holdView(s, 'red', alive([4 + 7.9, -7, -2]))!.youOnPoint).toBe(true);
    expect(holdView(s, 'red', alive([4 + 8.1, -7, -2]))!.youOnPoint).toBe(false);
    expect(holdView(s, 'red', alive([4, -4.3, -2]))!.youOnPoint).toBe(false); // on the rim above the pit
    expect(holdView(s, 'red', { pos: [4, -7, -2], alive: false })!.youOnPoint).toBe(false);
    expect(holdView(s, 'red', alive([4, -7, -2]))!.youCue).toBe('ON THE POINT · HOLDING');
    const out = state({ obj: { state: 'held', team: 'blue' }, onPoint: { red: 1, blue: 2 } });
    expect(holdView(out, 'red', alive([0, 0, 0]))!.youCue).toBe('ON THE POINT · OUTNUMBERED');
    const cont = state({ obj: { state: 'contested' }, onPoint: { red: 1, blue: 1 } });
    expect(holdView(cont, 'red', alive([0, 0, 0]))!.youCue).toBe('ON THE POINT · CONTESTED');
    const locked = state({ obj: { state: 'locked', timer: 3.1 } });
    expect(holdView(locked, 'red', alive([0, 0, 0]))!.youCue).toBe('ON THE POINT · OPENS IN 4');
  });

  it('warns near the goal: the enemy within 10 is a danger, my team within 10 is a push', () => {
    expect(holdView(state({ points: { red: 30, blue: 49.9 } }), 'red', null)!.alert).toBeNull();
    expect(holdView(state({ points: { red: 30, blue: 52.4 } }), 'red', null)!.alert).toEqual({ text: 'ENEMY NEEDS 8', tone: 'bad' });
    expect(holdView(state({ points: { red: 55, blue: 10 } }), 'red', null)!.alert).toEqual({ text: '5 TO WIN', tone: 'good' });
    // both close: the enemy's threat wins the line
    expect(holdView(state({ points: { red: 55, blue: 57 } }), 'red', null)!.alert).toEqual({ text: 'ENEMY NEEDS 3', tone: 'bad' });
  });

  it('shows the time-out rule in the last 30 s of play (higher score wins, equal = draw)', () => {
    expect(holdView(state({ timer: 31, points: { red: 20, blue: 10 } }), 'red', null)!.timeRule).toBeNull();
    expect(holdView(state({ timer: 29, points: { red: 20, blue: 10 } }), 'red', null)!.timeRule).toBe('AHEAD ON POINTS');
    expect(holdView(state({ timer: 29, points: { red: 20, blue: 10 } }), 'blue', null)!.timeRule).toBe('BEHIND ON POINTS');
    // whole points decide: 20.9 vs 20.1 is level
    expect(holdView(state({ timer: 10, points: { red: 20.9, blue: 20.1 } }), 'red', null)!.timeRule).toBe('LEVEL ON POINTS · DRAW');
    expect(holdView(state({ timer: 10, phase: 'ended', points: { red: 20, blue: 10 } }), 'red', null)!.timeRule).toBeNull();
  });
});

describe('King of the Yard banners and sounds', () => {
  it('"Point lost" names the team that lost it: bad news for that team, good for the other', () => {
    expect(modeMessageTone('hold', 'Point lost', 'red', 'red')).toBe('bad');
    expect(modeMessageTone('hold', 'Point lost', 'red', 'blue')).toBe('good');
    expect(modeMessageSound('hold', 'Point lost', 'red', 'red')).toBe('objBad');
    expect(modeMessageSound('hold', 'Point lost', 'red', 'blue')).toBe('objGood');
  });

  it('taken / to-go follow the team; the enemy 10 to go is the alarm; neutral news is neutral', () => {
    expect(modeMessageTone('hold', 'Point taken', 'blue', 'blue')).toBe('good');
    expect(modeMessageTone('hold', 'Point taken', 'blue', 'red')).toBe('bad');
    expect(modeMessageTone('hold', 'The point is open', null, 'red')).toBe('info');
    expect(modeMessageTone('hold', 'Point contested', null, 'red')).toBe('info');
    expect(modeMessageSound('hold', 'The point is open', null, 'red')).toBe('objNeutral');
    expect(modeMessageSound('hold', 'Point contested', null, 'red')).toBe('objNeutral');
    expect(modeMessageSound('hold', 'Point empty', null, 'red')).toBeNull();
    expect(modeMessageSound('hold', '10 points to go', 'blue', 'red')).toBe('warnTone');
    expect(modeMessageSound('hold', '10 points to go', 'red', 'red')).toBe('objGood');
    expect(modeMessageSound('hold', '30 points to go', 'blue', 'red')).toBe('objBad');
  });

  it('other modes keep the old rule (team = the one it is good for)', () => {
    expect(modeMessageTone('batteries', 'Battery dropped', 'red', 'red')).toBe('good');
    expect(modeMessageTone('bombs', 'Bomb planted', 'blue', 'red')).toBe('bad');
    expect(modeMessageTone('bombs', 'Overtime: bomb still ticking', null, 'red')).toBe('info');
    expect(modeMessageTone('tdm', 'x', 'red', null)).toBe('info');
    expect(modeMessageSound('bombs', 'Bomb planted', 'blue', 'red')).toBe('objBad');
  });

  it('has an intro line for the countdown (only this mode)', () => {
    expect(modeIntro('hold')).toMatch(/^Hold the point in the middle/);
    expect(modeIntro('tdm')).toBeNull();
  });
});

describe('King of the Yard results line', () => {
  const ended = (winner: ModeState['winner'], endReason: string, points: Record<Team, number>) => state({ phase: 'ended', winner, endReason, points, timer: endReason === 'time' ? 0 : 100 });
  it('says why the match ended and the points, from the viewer side', () => {
    expect(holdResultLine(ended('red', 'objective', { red: 60, blue: 41.5 }), 'red')).toBe('Your team held the point to 60 · points 60–41');
    expect(holdResultLine(ended('red', 'objective', { red: 60, blue: 41.5 }), 'blue')).toBe('The enemy held the point to 60 · points 41–60');
    expect(holdResultLine(ended('blue', 'elimination', { red: 12, blue: 3 }), 'blue')).toBe('Enemy team eliminated · points 3–12');
    expect(holdResultLine(ended('blue', 'elimination', { red: 12, blue: 3 }), 'red')).toBe('Your team was eliminated · points 12–3');
    expect(holdResultLine(ended('red', 'time', { red: 34, blue: 28 }), 'red')).toBe('Time up: ahead on points 34–28');
    expect(holdResultLine(ended('red', 'time', { red: 34, blue: 28 }), 'blue')).toBe('Time up: behind on points 28–34');
    expect(holdResultLine(ended('draw', 'time', { red: 30.7, blue: 30.2 }), 'red')).toBe('Time up: level on points 30–30');
    expect(holdResultLine(ended('draw', 'mutual destruction', { red: 4, blue: 9 }), 'red')).toBe('Both teams destroyed · points 4–9');
    expect(holdResultLine({ ...ended('red', 'elimination', { red: 1, blue: 0 }), id: 'tdm' }, 'red')).toBeNull();
  });
});

describe('battle pairing: a mode only with a map it fits', () => {
  const WITH: MapDef = { ...TEST_ARENA, id: 'with-point', holdPoint: { pos: [0, 0, 0], radius: 8 } };
  const BARE: MapDef = { ...TEST_ARENA, id: 'bare', holdPoint: undefined };

  it('King of the Yard is a battle mode; mapsForMode keeps only maps with a hold point', () => {
    expect(BATTLE_MODE_IDS).toContain('hold');
    expect(mapsForMode('hold', [BARE, WITH]).map((m) => m.id)).toEqual(['with-point']);
    expect(mapsForMode('tdm', [BARE, WITH]).map((m) => m.id)).toEqual(['bare', 'with-point']);
  });

  it('pickBattle never pairs a mode with a map it does not fit, whatever the dice say', () => {
    for (let i = 0; i < 40; i++) {
      const dice = [i / 40, ((i * 7) % 40) / 40];
      let k = 0;
      const p = pickBattle(['tdm', 'hold'], [BARE, WITH], () => dice[k++ % 2]!);
      expect(p).not.toBeNull();
      if (p!.mode === 'hold') expect(p!.map.id).toBe('with-point');
    }
    // only a bare map: King of the Yard is never drawn
    for (let i = 0; i < 10; i++) expect(pickBattle(['hold', 'tdm'], [BARE], () => i / 10)!.mode).toBe('tdm');
    expect(pickBattle(['hold'], [BARE], Math.random)).toBeNull();
  });
});
