// Tactical helpers for bots: preferred ranges by weapon family, and cover / peek search on
// the nav grid. Pure queries — nothing here changes the world.

import { AIM_PIVOT_HEIGHT } from '../../shared/constants';
import type { WeaponStats } from '../../shared/loadout';
import type { Team, Vec3 } from '../../shared/types';
import type { NavGrid } from '../nav/grid';
import { worldMask } from '../physics';
import type { World } from '../World';

/**
 * Preferred engagement distance for a weapon (m). The fixed caps were tuned on the 80 m maps;
 * `scale` (mapRangeScale of the map) raises them on large maps. The share of the weapon's own
 * range still bounds the result, so short-range weapons stay short-range everywhere.
 */
export function preferredRange(w: WeaponStats, scale = 1): number {
  switch (w.family) {
    case 'pellets':
      return Math.min(13 * scale, w.range * 0.45);
    case 'cone':
      return w.range * 0.6;
    case 'precision':
      return Math.min(45 * scale, w.range * 0.5);
    case 'projectile':
    case 'aoe':
      return Math.min(28 * scale, w.range * 0.4);
    // Stage 7 families.
    case 'chain':
      return Math.min(14 * scale, w.range * 0.3); // jumps need a crowd; keep it close
    case 'spinup':
      return Math.min(20 * scale, w.range * 0.4);
    case 'beam':
      return Math.min(22 * scale, w.range * 0.5);
    case 'lob':
      return Math.min(40 * scale, w.range * 0.35); // stand off and drop shells over cover
    case 'cluster':
      return Math.min(26 * scale, w.range * 0.35);
    default:
      return Math.min(26 * scale, w.range * 0.5);
  }
}

/** DPS-weighted preferred range of a set of weapons (20 m with none). */
export function buildRange(weapons: WeaponStats[], scale = 1): number {
  let wsum = 0;
  let sum = 0;
  for (const w of weapons) {
    const k = Math.max(1, w.dps);
    wsum += k;
    sum += k * preferredRange(w, scale);
  }
  return wsum > 0 ? sum / wsum : 20;
}

export interface CoverSpot {
  cover: Vec3;
  peek: Vec3;
}

/**
 * A nearby floor cell hidden from `threat` (LOS from the robot's aim height blocked) with a
 * peek cell 1.5–3.5 m away that can see it. Prefers close spots near `prefDist` from the threat.
 */
export function findCover(world: World, g: NavGrid, from: Vec3, threat: Vec3, team: Team, prefDist: number, blocked?: Uint8Array): CoverSpot | null {
  const mask = worldMask(team);
  const eye = (p: Vec3): Vec3 => [p[0], p[1] + AIM_PIVOT_HEIGHT, p[2]];
  const sees = (p: Vec3): boolean => world.physics.lineOfSight(eye(p), threat, mask);
  let best: CoverSpot | null = null;
  let bestScore = Infinity;
  let checks = 0;
  for (let r = 2; r <= 9 && checks < 70; r += 1.5) {
    const n = Math.max(6, Math.round(r * 2));
    for (let a = 0; a < n && checks < 70; a++) {
      const ang = (a / n) * Math.PI * 2;
      const x = from[0] + Math.sin(ang) * r;
      const z = from[2] + Math.cos(ang) * r;
      const [i, j] = g.cellOf(x, z);
      const k = g.nodeNear(i, j, from[1], 1.6);
      if (k < 0) continue;
      if (g.hazard[k] || g.traversalCell[k] || (blocked && blocked[k])) continue;
      const c = g.centerOf(k);
      const dThreat = Math.hypot(c[0] - threat[0], c[2] - threat[2]);
      const score = r + Math.abs(dThreat - prefDist) * 0.25 + g.wallCost[k]! * 0.3;
      if (score >= bestScore) continue;
      checks++;
      if (sees(c)) continue;
      // Peek: step sideways out of cover.
      let peek: Vec3 | null = null;
      for (let p = 0; p < 8 && !peek; p++) {
        const pa = (p / 8) * Math.PI * 2;
        for (const pr of [2, 3.5]) {
          const [pi, pj] = g.cellOf(c[0] + Math.sin(pa) * pr, c[2] + Math.cos(pa) * pr);
          const pk = g.nodeNear(pi, pj, c[1], 0.5);
          if (pk < 0) continue;
          const pc = g.centerOf(pk);
          checks++;
          if (sees(pc)) {
            peek = pc;
            break;
          }
        }
      }
      if (!peek) continue;
      best = { cover: c, peek };
      bestScore = score;
    }
  }
  return best;
}

/** Issue #84: a bot kites only when its guns outreach the enemy's by at least this, metres. */
export const KITE_OUTREACH = 4;

/**
 * Issue #84: how far a bot keeps from the enemy it fights. A bot not slower than that enemy
 * whose guns outreach the enemy's by KITE_OUTREACH stays just outside the enemy's guns (their
 * reach + 3 m, never past 90% of its own) when that is farther than its fighting distance `want`:
 * it kites. Otherwise `want`. What it reads of the enemy (frame, guns) a player sees too.
 */
export function kiteDistance(k: { want: number; myReach: number; mySpeed: number; enemyReach: number; enemySpeed: number }): { want: number; kiting: boolean } {
  const outside = Math.min(k.enemyReach + 3, k.myReach * 0.9);
  if (k.mySpeed < k.enemySpeed - 0.3 || k.myReach < k.enemyReach + KITE_OUTREACH || outside <= k.want) return { want: k.want, kiting: false };
  return { want: outside, kiting: true };
}
