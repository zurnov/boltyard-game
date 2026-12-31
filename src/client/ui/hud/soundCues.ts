// Sound cues (issue #63, "Show sound cues", off by default): the pure model behind the HUD ring
// of small icons around the crosshair that shows what can be heard — gunfire by weapon class,
// explosions, movement and devices — with an above / below arrow. Sfx hands over every
// positional sound it actually starts (audio/Sfx.ts `onPositional`), so a sound culled for range,
// rate or the voice cap never makes an icon, and the icon's strength follows the gain it was
// played at (its own level, distance falloff, behind, through a wall). SoundCueLayer.ts draws it.

import { BARRELS } from '../../../shared/catalog';
import { muzzleOffset } from '../../../shared/robotLayout';
import { weaponSound } from '../../audio/soundTable';
import { familyIcon } from './icons';
import { HEIGHT_ARROW } from './radar';

export type CueKind = 'gun' | 'explosion' | 'move' | 'device';

export interface CueClass {
  kind: CueKind;
  /** Icon name in icons.ts. */
  icon: string;
}

/** Weapon sound → the weapon class icon of the first barrel that fires with it. */
const GUN_ICON = new Map<string, string>([
  ['beamOff', 'beam'],
  ['beamLoop', 'beam'],
  ['flameLoop', 'cone'],
  ['whirr', 'spinup'],
]);
for (const b of BARRELS) {
  const s = weaponSound(b.id);
  if (!GUN_ICON.has(s)) GUN_ICON.set(s, familyIcon(b.family, b.energy));
}

/** Map sounds that are not about anyone: no cue. */
const QUIET = new Set(['elevator', 'pickupSpawn']);

const cache = new Map<string, CueClass | null>();

/** The cue a sound gets (by its id and manifest category), or null for none. Cached per id. */
export function cueFor(name: string, category: string): CueClass | null {
  let c = cache.get(name);
  if (c !== undefined) return c;
  c = classify(name, category);
  cache.set(name, c);
  return c;
}

function classify(name: string, category: string): CueClass | null {
  if (QUIET.has(name)) return null;
  if (category === 'weapon' || category === 'weaponLoop') return { kind: 'gun', icon: GUN_ICON.get(name) ?? 'rapid' };
  if (category === 'explosion' || name === 'bomblet' || name === 'slugHit') return { kind: 'explosion', icon: 'aoe' };
  if (category === 'step' || category === 'movement' || name === 'jumpPad') return { kind: 'move', icon: 'cueMove' };
  if (category === 'device') return { kind: 'device', icon: 'cueDevice' };
  return null;
}

/** Closer than this (m, horizontally) a sound has no direction: no icon unless it is above or below. */
const NO_DIRECTION = 1.5;
/**
 * How far above the robot's feet each kind of sound is made: gunfire at the muzzle (the mean of
 * the upper and lower guns; beam and spin loops sit at +1.2), the rest at the feet. Subtracted
 * before the above / below test, so it compares feet with feet as the radar does.
 */
const SOURCE_HEIGHT: Record<CueKind, number> = { gun: (muzzleOffset(0)[1] + muzzleOffset(2)[1]) / 2, explosion: 0, move: 0, device: 0 };
/** A new sound of the same kind this close (m) to a live cue refreshes it instead of taking a slot. */
const MERGE_DIST = 4;
/** How long (s) a cue shows after its sound last started; movement is refreshed by each step or loop frame. */
const LIFE: Record<CueKind, number> = { gun: 1.2, explosion: 1.6, move: 0.6, device: 1.2 };
/** Share of the life held at full strength before the fade. */
const HOLD = 0.35;
/** Strength of the faintest audible sound; a sound played at gain 1 draws at 1. */
const FLOOR = 0.25;

/** One pooled icon on the ring. */
export interface CueSlot {
  /** Holds a sound (fading or not); a free slot is false. */
  active: boolean;
  /** Drawn this frame. */
  visible: boolean;
  kind: CueKind;
  icon: string;
  /** Where the sound was made. */
  x: number;
  y: number;
  z: number;
  /** Strength when its sound last started (0..1, from the gain it was played at). */
  peak: number;
  /** Seconds since it last started. */
  age: number;
  /** Ring angle (rad): 0 = straight ahead (top), + = to the right (clockwise), ±π = behind. */
  angle: number;
  /** 1 = above the listener, -1 = below, 0 = about level (HEIGHT_ARROW, as the radar). */
  vert: -1 | 0 | 1;
  /** 0..1: the sound's strength, faded with age. */
  opacity: number;
}

/** Strength of a sound played at `gain` (square root, so far and soft sounds stay visible). */
function peakOf(gain: number): number {
  return Math.min(1, FLOOR + (1 - FLOOR) * Math.sqrt(Math.max(0, gain)));
}

/** Strength of a cue now: its peak, held, then faded out over its life. */
function strength(s: CueSlot): number {
  const life = LIFE[s.kind];
  if (s.age >= life) return 0;
  const hold = life * HOLD;
  return s.age <= hold ? s.peak : (s.peak * (life - s.age)) / (life - hold);
}

/**
 * The ring: a fixed pool of cue slots, filled by push() as sounds start and placed for the
 * listener by update() every frame. Allocation-free after construction.
 */
export class CueRing {
  readonly cues: readonly CueSlot[];

  constructor(size: number) {
    const cues: CueSlot[] = [];
    for (let i = 0; i < size; i++) cues.push({ active: false, visible: false, kind: 'gun', icon: 'rapid', x: 0, y: 0, z: 0, peak: 0, age: 0, angle: 0, vert: 0, opacity: 0 });
    this.cues = cues;
  }

  /**
   * A positional sound has started at (x, y, z), played at `gain` (as heard: its own level times
   * distance falloff, behind and through a wall). Returns false when the sound gets no cue.
   */
  push(name: string, category: string, x: number, y: number, z: number, gain: number): boolean {
    const c = cueFor(name, category);
    if (!c) return false;
    let slot: CueSlot | null = null;
    let faintest: CueSlot | null = null;
    let faintestStrength = Infinity;
    for (const s of this.cues) {
      if (!s.active) {
        slot ??= s;
        continue;
      }
      if (s.kind === c.kind && Math.hypot(s.x - x, s.y - y, s.z - z) < MERGE_DIST) {
        // the same source again: keep the stronger of what shows now and the new sound, and the
        // icon it has (two guns on one robot would otherwise flicker between theirs)
        s.peak = Math.max(peakOf(gain), strength(s));
        s.age = 0;
        s.x = x;
        s.y = y;
        s.z = z;
        return true;
      }
      const now = strength(s);
      if (now < faintestStrength) {
        faintestStrength = now;
        faintest = s;
      }
    }
    slot ??= faintest!;
    slot.active = true;
    slot.kind = c.kind;
    slot.icon = c.icon;
    slot.x = x;
    slot.y = y;
    slot.z = z;
    slot.peak = peakOf(gain);
    slot.age = 0;
    return true;
  }

  /**
   * Ages every cue by `dt` seconds and places it for a listening robot whose feet are at
   * (lx, ly, lz), facing horizontally along unit (fx, fz).
   */
  update(dt: number, lx: number, ly: number, lz: number, fx: number, fz: number): void {
    for (const s of this.cues) {
      s.visible = false;
      if (!s.active) continue;
      s.age += dt;
      s.opacity = strength(s);
      if (s.opacity <= 0) {
        s.active = false;
        continue;
      }
      const dx = s.x - lx;
      const dz = s.z - lz;
      const dy = s.y - SOURCE_HEIGHT[s.kind] - ly;
      s.vert = dy > HEIGHT_ARROW ? 1 : dy < -HEIGHT_ARROW ? -1 : 0;
      if (Math.hypot(dx, dz) < NO_DIRECTION) {
        // straight overhead or underfoot: no direction, so the top of the ring with its arrow
        if (s.vert === 0) continue;
        s.angle = 0;
      } else {
        // right of the screen = (-fz, fx) in world x/z (radar.ts)
        s.angle = Math.atan2(-dx * fz + dz * fx, dx * fx + dz * fz);
      }
      s.visible = true;
    }
  }
}
