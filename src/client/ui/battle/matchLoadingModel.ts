// What the match loading screen says (issue #23), pure: the mode and its one-line objective,
// the map, both team rosters (name, human or bot, robot rank; online, who is still loading),
// the wait line while an online room holds its countdown for players still loading (the
// server's `loading` message), and a tip that changes every few seconds. MatchLoading.ts draws it.

import { getMap, hasMap } from '../../../shared/maps';
import { robotRank } from '../../../shared/loadout';
import type { LoadProgress } from '../../../shared/net/protocol';
import type { PlayerSpec, RobotId, Team } from '../../../shared/types';
import { getModeInfo } from '../../../sim/modes';

/**
 * One roster line. `status` (online only): ready = loaded, loading = the room waits for them,
 * late = the countdown started without them (a bot flies their robot until they arrive), gone =
 * they left (a bot flies it). Null offline, for bots, and before the server's first word.
 */
export interface LoadingRow {
  id: RobotId;
  name: string;
  bot: boolean;
  you: boolean;
  rank: number;
  status: 'ready' | 'loading' | 'late' | 'gone' | null;
}

export interface LoadingScreen {
  mode: string;
  objective: string;
  map: string;
  teams: Record<Team, LoadingRow[]>;
  /** "Waiting for 2 players… (2/4 ready) · starts in 12 s"; null when nobody is waited for. */
  wait: string | null;
  tip: string;
}

/** The match being loaded. */
export interface LoadingMatch {
  mode: string;
  map: string;
  /** The match's players, robot id = index + 1. */
  players: readonly PlayerSpec[];
  /** Robot ids flown by humans (online: MatchConfig.humans; offline: the player's). */
  humans: readonly RobotId[];
  localId: RobotId;
}

export interface LoadingScreenInput extends LoadingMatch {
  /** The server's latest `loading` (online), else null. */
  progress: LoadProgress | null;
  /** This game has told the server its battle view is built. */
  sentLoaded: boolean;
  /** Time on the loading screen (the tip changes with it). */
  elapsedMs: number;
}

export function loadingScreen(i: LoadingScreenInput): LoadingScreen {
  const info = getModeInfo(i.mode);
  const teams: Record<Team, LoadingRow[]> = { red: [], blue: [] };
  const p = i.progress && i.sentLoaded && !i.progress.go ? withLocalReady(i.progress, i.localId) : i.progress;
  i.players.forEach((pl, n) => {
    const id = n + 1;
    const human = i.humans.includes(id);
    teams[pl.team].push({ id, name: pl.name, bot: !human, you: id === i.localId, rank: robotRank(pl.loadout), status: human && p ? statusOf(id, p) : null });
  });
  return {
    mode: info?.name ?? i.mode,
    objective: info?.description ?? '',
    map: hasMap(i.map) ? getMap(i.map).name : i.map,
    teams,
    wait: p ? waitLine(p, i.localId, i.sentLoaded) : null,
    tip: loadingTip(i.mode, i.elapsedMs),
  };
}

/** This game has sent `loaded`: it counts as ready before the room's next word says so. */
function withLocalReady(p: LoadProgress, localId: RobotId): LoadProgress {
  if (!p.waiting.includes(localId)) return p;
  return { ...p, ready: [...p.ready, localId], waiting: p.waiting.filter((id) => id !== localId) };
}

function statusOf(id: RobotId, p: LoadProgress): LoadingRow['status'] {
  if (p.ready.includes(id)) return 'ready';
  if (p.waiting.includes(id)) return p.go ? 'late' : 'loading';
  return 'gone';
}

/** "1 player", "2 players". */
const playerCount = (n: number): string => `${n} player${n === 1 ? '' : 's'}`;

function waitLine(p: LoadProgress, localId: RobotId, sentLoaded: boolean): string {
  if (p.go) {
    if (p.waiting.includes(localId) && !sentLoaded) return 'The battle has started — a bot flies your robot until you arrive';
    const late = p.waiting.filter((id) => id !== localId).length;
    return late ? `Starting — ${playerCount(late)} join${late === 1 ? 's' : ''} when they have loaded` : 'Everyone is in — starting';
  }
  const ready = `${p.ready.length}/${p.ready.length + p.waiting.length} ready`;
  const starts = `starts in ${p.secondsLeft} s`;
  // While this game is still loading itself, "waiting for" would count it too.
  return sentLoaded ? `Waiting for ${playerCount(p.waiting.length)}… (${ready}) · ${starts}` : `${ready} · ${starts}`;
}

/** A tip shows this long before the next one. */
export const TIP_MS = 6000;

/** Controls (the controls card's keys, controlsCard.ts) and habits that hold in every mode. Keys are {action:…} tokens (issue #64; MatchLoading fills them). */
const GENERAL_TIPS = [
  '{action:sprint} sprints, but it uses energy.',
  '{action:fireL} fires the guns on the left side, {action:fireR} the ones on the right.',
  '{action:device1} and {action:device2} use your devices.',
  '{group:toggles} switch a weapon off or on: save energy for the guns you need.',
  '{action:callout} pings a spot, a robot or a pick-up for your team.',
  '{action:scoreboard} shows the scores.',
];

const MODE_TIPS: Record<string, string[]> = {
  tdm: ['One life each: stay near your team and trade shots from cover.', 'Nobody respawns, so a robot saved is a robot that still counts at the end.'],
  batteries: ['Touch the enemy battery to take it; bring it to your base twice to win.', 'Touch your own dropped battery to send it home.', 'Destroying the whole enemy team also wins Battery Run.'],
  bombs: ['Plant your bomb at the enemy base: hold {action:interact} for 3 s. It blows 40 s later.', 'An enemy bomb at your base is defused by holding {action:interact} for 5 s.', 'Destroying the whole enemy team also wins Bomb Squad.'],
  hold: ['More robots on the point than the enemy scores a point a second; first to 60 wins.', 'Destroying the whole enemy team also wins King of the Yard.'],
};

/** The tip on screen after `elapsedMs` of loading: the mode's own first, then the controls; a new one every TIP_MS. */
export function loadingTip(mode: string, elapsedMs: number): string {
  const own = MODE_TIPS[mode] ?? [];
  const list: string[] = [];
  // the mode's tips spread among the general ones
  for (let i = 0; i < Math.max(own.length, GENERAL_TIPS.length); i++) {
    if (own[i]) list.push(own[i]!);
    if (GENERAL_TIPS[i]) list.push(GENERAL_TIPS[i]!);
  }
  return list[Math.floor(Math.max(0, elapsedMs) / TIP_MS) % list.length]!;
}
