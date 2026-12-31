// Side-swapped paired bot matches (issue #88): which matches `npm run sim -- --swap` plays.
// A pair is one seed played twice with the same two rosters, the second time with the rosters
// exchanged between red and blue, so a roster's strength counts once for each side and what is
// left over is the map's side.
import type { PlayerSpec, Team } from '../src/shared/types';

export interface MatchJob {
  mode: string;
  map: string;
  seed: number;
  /** True for the second match of a pair: the seed's rosters with red and blue exchanged. */
  swapped: boolean;
}

/**
 * The roster with every robot on the other team. The order is kept, so each robot keeps its id,
 * spawn index and build, skill and style; only the side it plays from changes.
 */
export function swapSides(players: readonly PlayerSpec[]): PlayerSpec[] {
  const other = (t: Team): Team => (t === 'red' ? 'blue' : 'red');
  return players.map((p) => ({ ...p, team: other(p.team) }));
}

/** Every match to play, mode by mode, map by map, seed by seed; with `swap`, each seed twice in a row. */
export function planMatches(o: { modes: readonly string[]; maps: readonly string[]; seeds: readonly number[]; swap: boolean }): MatchJob[] {
  const jobs: MatchJob[] = [];
  for (const mode of o.modes)
    for (const map of o.maps)
      for (const seed of o.seeds) {
        jobs.push({ mode, map, seed, swapped: false });
        if (o.swap) jobs.push({ mode, map, seed, swapped: true });
      }
  return jobs;
}
