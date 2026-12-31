// King of the Yard (mode `hold`), what the player sees: a pure view model from the mode state
// (plain JSON, the same offline and online) to the HUD's meters, standing chip, "you are on the
// point" cue, warnings and the time-out rule; the tone and sound of the mode's banners; the
// results line; the countdown intro. No DOM: tests/holdHud.test.ts.

import type { Team, Vec3 } from '../../../shared/types';
import type { ModeState, Objective } from '../../../sim/modes';
import { MAX_DY } from '../../../sim/modes/objectives';

/** Rounding slack, as the sim's (60 × 1/60 s is not exactly 1). */
const EPS = 1e-6;
/** "N to win" / "enemy needs N" from this many points to go. */
const ALERT_AT = 10;
/** The time-out rule is shown in the last this many seconds. */
const TIME_RULE_AT = 30;

export interface HoldMeter {
  team: Team;
  /** Whole points (what decides a time-out). */
  points: number;
  /** Exact points / goal, 0..1 (the meter's fill). */
  frac: number;
  /** This team holds the point now (its meter is filling). */
  holding: boolean;
  /** Its living robots on the point now. */
  onPoint: number;
  /** Whole points still needed. */
  toGo: number;
}

export type HoldStanding = 'locked' | 'yours' | 'theirs' | 'contested' | 'empty';
/** Colour family for the radar and the world marker. */
export type HoldTone = 'locked' | 'neutral' | 'own' | 'foe' | 'contested';

export interface HoldView {
  goal: number;
  mine: HoldMeter;
  theirs: HoldMeter;
  standing: HoldStanding;
  /** The standing chip's words: 'OPENS IN 8' | 'YOURS' | 'THEIRS' | 'CONTESTED' | 'EMPTY'. */
  label: string;
  /** Robots on the point, mine v theirs: '3 v 1'. */
  counts: string;
  tone: HoldTone;
  /** World / edge marker label. */
  marker: string;
  /** The local robot (alive) stands on the point. */
  youOnPoint: boolean;
  youCue: string | null;
  /** Near the goal: the enemy's threat first. */
  alert: { text: string; tone: 'good' | 'bad' } | null;
  /** Last 30 s of play: who the time-out would favour. */
  timeRule: string | null;
}

const other = (t: Team): Team => (t === 'red' ? 'blue' : 'red');

function holdPoint(s: ModeState): Objective | null {
  if (s.id !== 'hold') return null;
  return s.objectives.find((o) => o.kind === 'hold') ?? null;
}

function perTeam(v: unknown): Record<Team, number> {
  const o = (v && typeof v === 'object' ? v : {}) as Partial<Record<Team, unknown>>;
  const n = (x: unknown): number => (typeof x === 'number' && Number.isFinite(x) ? x : 0);
  return { red: n(o.red), blue: n(o.blue) };
}

/** Whether `pos` is on the point by the sim's rule (objectives.near): radius and height window. */
export function onHoldPoint(o: Pick<Objective, 'pos' | 'radius'>, pos: Vec3): boolean {
  return Math.hypot(pos[0] - o.pos[0], pos[2] - o.pos[2]) <= (o.radius ?? 0) && Math.abs(pos[1] - o.pos[1]) < MAX_DY;
}

/**
 * The HUD view of a King of the Yard match from `myTeam`'s side (null for any other mode).
 * `me` = the local robot (for the "on the point" cue), null when there is none.
 */
export function holdView(s: ModeState, myTeam: Team, me: { pos: Vec3; alive: boolean } | null): HoldView | null {
  const o = holdPoint(s);
  if (!o) return null;
  const goal = s.objectiveGoal > 0 ? s.objectiveGoal : 60;
  const exact = perTeam(s.extra['points']);
  const on = perTeam(s.extra['onPoint']);
  const enemy = other(myTeam);
  const holder = o.state === 'held' ? o.team : null;
  const meter = (t: Team): HoldMeter => {
    const whole = Math.max(s.objectiveScore[t] ?? 0, Math.floor(exact[t] + EPS));
    return { team: t, points: whole, frac: Math.max(0, Math.min(1, exact[t] / goal)), holding: holder === t, onPoint: on[t], toGo: Math.max(0, goal - whole) };
  };
  const mine = meter(myTeam);
  const theirs = meter(enemy);
  const secs = typeof o.timer === 'number' ? Math.max(0, Math.ceil(o.timer - EPS)) : 0;
  const standing: HoldStanding = o.state === 'locked' ? 'locked' : o.state === 'contested' ? 'contested' : holder === myTeam ? 'yours' : holder === enemy ? 'theirs' : 'empty';
  const label = { locked: `OPENS IN ${secs}`, yours: 'YOURS', theirs: 'THEIRS', contested: 'CONTESTED', empty: 'EMPTY' }[standing];
  const tone: HoldTone = { locked: 'locked', yours: 'own', theirs: 'foe', contested: 'contested', empty: 'neutral' }[standing] as HoldTone;
  const marker = { locked: `OPENS ${secs}s`, yours: 'DEFEND', theirs: 'TAKE IT', contested: 'CONTESTED', empty: 'TAKE IT' }[standing];
  const youOnPoint = !!me && me.alive && onHoldPoint(o, me.pos);
  let youCue: string | null = null;
  if (youOnPoint) {
    const what = standing === 'locked' ? `OPENS IN ${secs}` : standing === 'yours' ? 'HOLDING' : standing === 'contested' ? 'CONTESTED' : standing === 'theirs' ? 'OUTNUMBERED' : 'TAKING';
    youCue = `ON THE POINT · ${what}`;
  }
  let alert: HoldView['alert'] = null;
  if (s.phase !== 'ended') {
    if (theirs.toGo <= ALERT_AT && theirs.toGo > 0) alert = { text: `ENEMY NEEDS ${theirs.toGo}`, tone: 'bad' };
    else if (mine.toGo <= ALERT_AT && mine.toGo > 0) alert = { text: `${mine.toGo} TO WIN`, tone: 'good' };
  }
  let timeRule: string | null = null;
  if (s.phase === 'active' && s.timer <= TIME_RULE_AT) timeRule = mine.points > theirs.points ? 'AHEAD ON POINTS' : mine.points < theirs.points ? 'BEHIND ON POINTS' : 'LEVEL ON POINTS · DRAW';
  return { goal, mine, theirs, standing, label, counts: `${mine.onPoint} v ${theirs.onPoint}`, tone, marker, youOnPoint, youCue, alert, timeRule };
}

// ---------------------------------------------------------------------------- banners, sound

/**
 * Banner tone of a mode message for the viewer. The rule of every mode: `team` is the team the
 * news is good for (green for it, red for the other), null = neutral. King of the Yard's
 * "Point lost" names the team that LOST the point, so it reads the other way round.
 */
export function modeMessageTone(modeId: string, text: string, team: Team | null, myTeam: Team | null): 'good' | 'bad' | 'info' {
  if (team === null || myTeam === null) return 'info';
  const forMe = team === myTeam;
  if (modeId === 'hold' && text === 'Point lost') return forMe ? 'bad' : 'good';
  return forMe ? 'good' : 'bad';
}

/**
 * The objective sound of a mode message (an id in the sound table), or null for none. King of
 * the Yard: the enemy's "10 points to go" is the alarm (warnTone); "Point empty" is silent.
 */
export function modeMessageSound(modeId: string, text: string, team: Team | null, myTeam: Team | null): string | null {
  if (modeId === 'hold') {
    if (text === 'Point empty') return null;
    if (text === '10 points to go' && team !== null && myTeam !== null && team !== myTeam) return 'warnTone';
  }
  const tone = modeMessageTone(modeId, text, team, myTeam);
  return tone === 'good' ? 'objGood' : tone === 'bad' ? 'objBad' : 'objNeutral';
}

// ---------------------------------------------------------------------------- start and end

const INTRO: Record<string, string> = {
  hold: 'Hold the point in the middle: more robots on it than the enemy scores a point a second. First to 60 wins.',
};

/** The line under the countdown for modes that have one. */
export function modeIntro(modeId: string): string | null {
  return INTRO[modeId] ?? null;
}

/** Results screen: why a King of the Yard match ended and the points, mine–theirs (null for other modes). */
export function holdResultLine(s: ModeState, myTeam: Team): string | null {
  if (!holdPoint(s)) return null;
  const exact = perTeam(s.extra['points']);
  const whole = (t: Team): number => Math.max(s.objectiveScore[t] ?? 0, Math.floor(exact[t] + EPS));
  const enemy = other(myTeam);
  const pts = `${whole(myTeam)}–${whole(enemy)}`;
  const won = s.winner === myTeam;
  const goal = s.objectiveGoal > 0 ? s.objectiveGoal : 60;
  switch (s.endReason) {
    case 'objective':
      return `${won ? 'Your team' : 'The enemy'} held the point to ${goal} · points ${pts}`;
    case 'elimination':
      return `${won ? 'Enemy team eliminated' : 'Your team was eliminated'} · points ${pts}`;
    case 'time':
      return `Time up: ${s.winner === 'draw' ? 'level' : won ? 'ahead' : 'behind'} on points ${pts}`;
    case 'mutual destruction':
      return `Both teams destroyed · points ${pts}`;
    default:
      return `${s.endReason || 'Match over'} · points ${pts}`;
  }
}
