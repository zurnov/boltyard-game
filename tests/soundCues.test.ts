// Issue #63, "Show sound cues": the pure model behind the HUD ring of sound icons
// (src/client/ui/hud/soundCues.ts). Sfx hands it every positional sound it actually starts; the
// model says which ones get an icon, where on the ring it sits, whether an above / below arrow
// shows and how strongly it is drawn.

import { describe, expect, it } from 'vitest';
import * as M from '../src/client/profile/model';
import { HEIGHT_ARROW } from '../src/client/ui/hud/radar';
import { CueRing, cueFor } from '../src/client/ui/hud/soundCues';

describe('which sounds get a cue', () => {
  it('gunfire, explosions, movement and devices get one; impacts, pick-ups, alerts and UI do not', () => {
    expect(cueFor('rivet', 'weapon')?.kind).toBe('gun');
    expect(cueFor('flameLoop', 'weaponLoop')?.kind).toBe('gun');
    expect(cueFor('explosionBig', 'explosion')?.kind).toBe('explosion');
    expect(cueFor('bomblet', 'impact')?.kind).toBe('explosion');
    expect(cueFor('step', 'step')?.kind).toBe('move');
    expect(cueFor('engineTracks', 'movement')?.kind).toBe('move');
    expect(cueFor('jumpPad', 'device')?.kind).toBe('move');
    expect(cueFor('devMine', 'device')?.kind).toBe('device');
    for (const [name, cat] of [['hitMetal', 'impact'], ['hitWorld', 'impact'], ['pickEnergy', 'pickup'], ['pickupSpawn', 'pickup'], ['uiClick', 'ui'], ['killConfirm', 'alert'], ['elevator', 'device']] as const) {
      expect(cueFor(name, cat), name).toBeNull();
    }
  });

  it('gunfire shows the weapon class: a rapid gun, a shotgun and a beam each have their own icon', () => {
    expect(cueFor('rivet', 'weapon')?.icon).toBe('rapid');
    expect(cueFor('pepper', 'weapon')?.icon).toBe('pellets');
    expect(cueFor('beamOn', 'weapon')?.icon).toBe('beam');
    expect(cueFor('beamLoop', 'weaponLoop')?.icon).toBe('beam');
    expect(cueFor('flameStart', 'weapon')?.icon).toBe('cone');
    expect(cueFor('zapper', 'weapon')?.icon).toBe('energy');
  });
});

/** The listening robot standing at the origin (y = its feet, as the radar uses), facing +z (sim convention: +x is to the left). */
const L = { x: 0, y: 0, z: 0, fx: 0, fz: 1 };
const live = (r: CueRing) => r.cues.filter((c) => c.visible);
const deg = (rad: number) => Math.round((rad * 180) / Math.PI);

describe('where a cue sits on the ring', () => {
  it('ahead is the top of the ring, the right side clockwise, the left side counter-clockwise, behind the bottom', () => {
    const at = (x: number, z: number): number => {
      const r = new CueRing(4);
      r.push('rivet', 'weapon', x, 1.2, z, 0.5);
      r.update(0, L.x, L.y, L.z, L.fx, L.fz);
      return deg(live(r)[0]!.angle);
    };
    expect(at(0, 20)).toBe(0);
    expect(at(-20, 0)).toBe(90);
    expect(at(20, 0)).toBe(-90);
    expect(Math.abs(at(0, -20))).toBe(180);
    expect(at(-10, 10)).toBe(45);
  });

  it('turns with the listener: a shot dead ahead is on the right after turning left to face +x', () => {
    const r = new CueRing(4);
    r.push('rivet', 'weapon', 0, 1.2, 20, 0.5);
    r.update(0, 0, 1.2, 0, 1, 0);
    expect(deg(live(r)[0]!.angle)).toBe(90);
  });

  it('shows an above / below arrow past the radar threshold of 2.5 m, as the radar does', () => {
    expect(HEIGHT_ARROW).toBe(2.5);
    // footfalls are made at the walker's feet: feet against feet, as the radar compares robots
    const vert = (name: string, cat: string, y: number): number => {
      const r = new CueRing(4);
      r.push(name, cat, 10, y, 10, 0.5);
      r.update(0, L.x, L.y, L.z, L.fx, L.fz);
      return live(r)[0]!.vert;
    };
    expect(vert('step', 'step', 0)).toBe(0);
    expect(vert('step', 'step', 2.4)).toBe(0);
    expect(vert('step', 'step', -2.4)).toBe(0);
    expect(vert('step', 'step', 2.6)).toBe(1);
    expect(vert('step', 'step', 6)).toBe(1);
    expect(vert('step', 'step', -2.6)).toBe(-1);
  });

  it('gunfire is heard from the muzzle, above the shooter\'s feet: a robot on a low step is level, one a floor down is below', () => {
    // an upper gun's muzzle is about 1.95 m above the robot's feet
    const vert = (feet: number): number => {
      const r = new CueRing(4);
      r.push('rivet', 'weapon', 10, feet + 1.95, 10, 0.5);
      r.update(0, L.x, L.y, L.z, L.fx, L.fz);
      return live(r)[0]!.vert;
    };
    expect(vert(0)).toBe(0);
    expect(vert(0.6)).toBe(0);
    expect(vert(-0.6)).toBe(0);
    expect(vert(3)).toBe(1);
    expect(vert(-3)).toBe(-1);
  });

  it('a sound straight overhead or underfoot shows at the top of the ring with its arrow', () => {
    const r = new CueRing(4);
    r.push('rivet', 'weapon', 0.5, 6 + 1.95, 0.3, 0.5);
    r.update(0, L.x, L.y, L.z, L.fx, L.fz);
    expect(live(r)).toHaveLength(1);
    expect(live(r)[0]!.vert).toBe(1);
    expect(live(r)[0]!.angle).toBe(0);
  });

  it('a sound on top of the listener has no direction and shows no icon', () => {
    const r = new CueRing(4);
    r.push('explosion', 'explosion', 0.5, 0, 0.5, 1);
    r.update(0, L.x, L.y, L.z, L.fx, L.fz);
    expect(live(r)).toHaveLength(0);
  });
});

describe('how strongly a cue is drawn', () => {
  const one = (level: number, after = 0): number => {
    const r = new CueRing(4);
    r.push('rivet', 'weapon', 0, 1.2, 30, level);
    r.update(after, L.x, L.y, L.z, L.fx, L.fz);
    return live(r)[0]?.opacity ?? 0;
  };

  it('fades with the sound: louder is stronger, a muffled (half as loud) sound fainter, the faintest audible one still seen', () => {
    expect(one(1)).toBe(1);
    expect(one(0.5)).toBeLessThan(one(1));
    expect(one(0.25)).toBeLessThan(one(0.5));
    // the quietest sound Sfx plays (gain 0.02) still shows
    expect(one(0.02)).toBeGreaterThan(0.2);
  });

  it('is at full strength at once (well within 100 ms), then fades out and frees its slot', () => {
    expect(one(1, 0.1)).toBe(1);
    const r = new CueRing(4);
    r.push('rivet', 'weapon', 0, 1.2, 30, 1);
    r.update(0.9, L.x, L.y, L.z, L.fx, L.fz);
    const mid = live(r)[0]!.opacity;
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(1);
    r.update(2, L.x, L.y, L.z, L.fx, L.fz);
    expect(live(r)).toHaveLength(0);
    expect(r.cues.some((c) => c.active)).toBe(false);
  });
});

describe('the ring pool', () => {
  it('a gun firing again from the same spot refreshes its icon instead of adding another', () => {
    const r = new CueRing(4);
    for (let i = 0; i < 10; i++) {
      r.push('rivet', 'weapon', 0, 1.2, 30 + i * 0.2, 0.5);
      r.update(0.1, L.x, L.y, L.z, L.fx, L.fz);
    }
    expect(live(r)).toHaveLength(1);
    expect(live(r)[0]!.opacity).toBeGreaterThan(0.5);
  });

  it('two different guns on one robot share one icon that keeps the first gun\'s class (no flicker)', () => {
    const r = new CueRing(4);
    for (let i = 0; i < 4; i++) {
      r.push(i % 2 ? 'pepper' : 'rivet', 'weapon', 0, 1.2, 30, 0.5);
      r.update(0.1, L.x, L.y, L.z, L.fx, L.fz);
      expect(live(r).map((c) => c.icon)).toEqual(['rapid']);
    }
  });

  it('different kinds at one spot, or one kind at two spots, are separate icons', () => {
    const r = new CueRing(4);
    r.push('rivet', 'weapon', 0, 1.2, 30, 0.5);
    r.push('step', 'step', 0, 1.2, 30, 0.5);
    r.push('rivet', 'weapon', 20, 1.2, 0, 0.5);
    r.update(0, L.x, L.y, L.z, L.fx, L.fz);
    expect(live(r)).toHaveLength(3);
  });

  it('when full, a new sound takes the faintest slot; the pool never grows', () => {
    const r = new CueRing(3);
    r.push('rivet', 'weapon', 30, 1.2, 0, 0.9);
    r.push('rivet', 'weapon', -30, 1.2, 0, 0.05);
    r.push('rivet', 'weapon', 0, 1.2, 30, 0.9);
    r.push('explosion', 'explosion', 0, 1.2, -30, 0.9);
    r.update(0, L.x, L.y, L.z, L.fx, L.fz);
    expect(r.cues).toHaveLength(3);
    // behind is ±180: the same direction
    const kinds = live(r).map((c) => `${c.kind}@${Math.abs(deg(c.angle)) === 180 ? 180 : deg(c.angle)}`).sort();
    expect(kinds).toEqual(['explosion@180', 'gun@-90', 'gun@0']);
  });

  it('a sound with no cue is refused and takes no slot', () => {
    const r = new CueRing(2);
    expect(r.push('hitMetal', 'impact', 0, 1.2, 30, 1)).toBe(false);
    expect(r.cues.some((c) => c.active)).toBe(false);
  });
});

describe('the "Show sound cues" setting', () => {
  it('is off by default and in saves from before it existed; a chosen "on" is kept', () => {
    expect(M.defaultProfile().settings.soundCues).toBe(false);
    const saved = (settings: Record<string, unknown>) => M.normalizeProfile(JSON.parse(JSON.stringify({ ...M.defaultProfile(), settings }))).settings;
    expect(saved({ quality: 'low', settingsVersion: 2 }).soundCues).toBe(false);
    expect(saved({ soundCues: true, settingsVersion: 2 }).soundCues).toBe(true);
    expect(saved({ soundCues: 'yes', settingsVersion: 2 }).soundCues).toBe(false);
  });
});
