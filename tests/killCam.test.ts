// Issue #80: the short live kill cam after the local robot is destroyed, and whom the camera may
// follow after death (src/client/match/killCam.ts).
import { describe, expect, it } from 'vitest';
import { KILL_CAM_SECONDS, pickSpectate, startKillCam, stepKillCam, type KillCam, type ViewRobot } from '../src/client/match/killCam';

const bot = (id: number, team: 'red' | 'blue', o: { alive?: boolean; veil?: number } = {}): ViewRobot => ({ id, team, alive: o.alive ?? true, effects: { veil: o.veil ?? 0 } });

const me = bot(1, 'red', { alive: false });
const DT = 1 / 60;

/** Frames the kill cam lasts with the killer's state given per frame (Infinity if it never ends). */
function framesOf(cam: KillCam | null, killer: (frame: number) => ViewRobot | undefined, victim: ViewRobot = me, max = 1000): number {
  for (let n = 0; n < max; n++) {
    if (!cam) return n;
    cam = stepKillCam(cam, DT, victim, killer(n));
  }
  return Infinity;
}

describe('kill cam (issue #80)', () => {
  it('follows a living, visible killer for 3 s, then hands over to the spectator view', () => {
    const killer = bot(2, 'blue');
    const cam = startKillCam(me, killer, false);
    expect(cam?.killerId).toBe(2);
    expect(KILL_CAM_SECONDS).toBe(3);
    expect(framesOf(cam, () => killer)).toBe(180);
  });

  it('is skipped when there is nobody living and visible to show', () => {
    expect(startKillCam(me, undefined, false)).toBeNull(); // the arena did it
    expect(startKillCam(me, bot(2, 'blue', { alive: false }), false)).toBeNull(); // traded: the killer is already dead
    expect(startKillCam(me, bot(2, 'blue', { veil: 4 }), false)).toBeNull(); // veiled: never drawn for us, hidden online
    expect(startKillCam(me, bot(1, 'red', { alive: false }), false)).toBeNull(); // credited to yourself
    expect(startKillCam(me, bot(3, 'red'), false)).toBeNull(); // a teammate (no friendly fire, but never show one as a killer)
  });

  it('is skipped with reduced motion', () => {
    expect(startKillCam(me, bot(2, 'blue'), true)).toBeNull();
  });

  it('ends at once when the killer is destroyed, veils or leaves the view', () => {
    const killer = bot(2, 'blue');
    const cam = () => startKillCam(me, killer, false);
    expect(framesOf(cam(), (n) => (n < 30 ? killer : bot(2, 'blue', { alive: false })))).toBe(31);
    expect(framesOf(cam(), (n) => (n < 30 ? killer : bot(2, 'blue', { veil: 8 })))).toBe(31);
    expect(framesOf(cam(), (n) => (n < 30 ? killer : undefined))).toBe(31);
  });

  it('never moves the camera of a living robot', () => {
    const killer = bot(2, 'blue');
    expect(startKillCam(bot(1, 'red'), killer, false)).toBeNull();
    expect(framesOf(startKillCam(me, killer, false), () => killer, bot(1, 'red'))).toBe(1);
  });
});

describe('whom a destroyed pilot can watch (issue #80)', () => {
  const mate = bot(3, 'red');
  const mate2 = bot(4, 'red');
  const foe = bot(5, 'blue');
  const veiledFoe = bot(6, 'blue', { veil: 5 });
  const wreck = bot(7, 'red', { alive: false });
  const all = [me, mate, foe, veiledFoe, wreck, mate2];
  const ids = (robots: readonly ViewRobot[], ended: boolean, n: number) => Array.from({ length: n }, (_, i) => pickSpectate(robots, me, ended, i)?.id ?? null);

  it('cycles through living teammates while the match runs', () => {
    expect(ids(all, false, 3)).toEqual([3, 4, 3]);
  });

  it('with no teammate left, watches the enemies it can see, never a veiled one', () => {
    expect(ids([me, wreck, foe, veiledFoe], false, 2)).toEqual([5, 5]);
  });

  it('once the match has ended, cycles through every robot it can see, enemies included', () => {
    expect(ids(all, true, 4)).toEqual([3, 5, 4, 3]);
  });

  it('has nobody to watch when no robot it can see is alive', () => {
    expect(pickSpectate([me, wreck, veiledFoe], me, true, 0)).toBeNull();
  });
});
