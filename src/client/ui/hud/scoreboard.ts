// The scoreboard model (issue #24): from a battle's state, which columns the board shows for its
// mode, what each team's header says, the row order, who is a pilot or a bot, each pilot's ping
// and the player's own row. Pure: no World, no DOM. boardView.ts draws it (Tab, and the
// online Esc menu).
//
// Choices (issue #24; researched against the CS2, TF2, Valorant and Battlefield scoreboards):
// - The header leads with what wins the mode; kills come second where they are not the score.
// - Online, a bot's ping cell says BOT (as TF2 / Source do); offline the column is gone and nobody
//   is marked, since everyone but you is a bot.
// - Ping in ms, coloured: good < 80, fair ≤ 150, poor above.

import type { RoomKind } from '../../../shared/net/lobby';
import type { RobotId, Team } from '../../../shared/types';

/** One robot as the board needs it (World robots fit). */
export interface BoardRobotIn {
  id: RobotId;
  name: string;
  team: Team;
  alive: boolean;
  isBot: boolean;
  kills: number;
  assists: number;
  damageDealt: number;
  objectiveActions: number;
  /** Robot rank 1..7. */
  rank: number;
}

/** The mode state as the board needs it (sim ModeState fits). */
export interface BoardModeIn {
  id: string;
  score: Record<Team, number>;
  objectiveScore: Record<Team, number>;
  objectiveGoal: number;
  objectives: readonly { kind: string; team: Team | null; state: string; timer: number | null }[];
}

/** What the board knows of an online battle (issues #24, #31); offline only `online: false`. */
export interface BoardOnline {
  /** An online battle: the ping column and the BOT marks. */
  online: boolean;
  /** Robots flown by signed-in pilot accounts (issue #31), marked ✓. */
  verified?: ReadonlySet<RobotId>;
  /** Issue #68: robots whose pilot used a controller in this match (the server's word), marked with a pad. */
  pads?: ReadonlySet<RobotId>;
  /**
   * The server's latest list of connected pilots and their last round trips (ms; null before
   * their first report). Absent until the first list arrives. A pilot missing from it has left.
   */
  pings?: ReadonlyMap<RobotId, number | null>;
  /** The room the battle came from (its code shows for custom rooms). */
  room?: { code: string; kind: RoomKind } | null;
}

export interface BoardState extends BoardOnline {
  robots: readonly BoardRobotIn[];
  mode: BoardModeIn;
  modeName: string;
  mapName: string;
  /** The player's robot (-1: none). */
  localId: RobotId;
}

export type BoardColumnKey = 'rank' | 'kills' | 'assists' | 'damage' | 'objective' | 'ping';

export interface BoardColumn {
  key: BoardColumnKey;
  label: string;
  /** Hover text. */
  title: string;
}

export interface BoardRow {
  id: RobotId;
  name: string;
  you: boolean;
  alive: boolean;
  /** Marked as a bot (online only; also a pilot who left, whose robot a bot now flies). */
  bot: boolean;
  verified: boolean;
  /** Issue #68: flown with a controller (online pilots only). */
  pad: boolean;
  values: { rank: number; kills: number; assists: number; damage: number; objective: number };
  /** Online pilots: last round trip in ms, or null before the first; bots and offline: null. */
  ping: number | null;
}

export interface BoardTeam {
  team: Team;
  name: string;
  /** What wins this mode, e.g. "3 kills", "1/2 delivered", "Bomb planted 0:23". */
  headline: string;
  /** Kills, where they are not the headline; else null. */
  detail: string | null;
  /** True when the headline is urgent for this team (its target has the enemy bomb on it). */
  alert: boolean;
  rows: BoardRow[];
}

export interface BoardModel {
  title: string;
  /** Room code to show (custom rooms), else null. */
  room: string | null;
  columns: BoardColumn[];
  teams: BoardTeam[];
}

export type PingQuality = 'good' | 'fair' | 'poor';

export function pingQuality(ms: number): PingQuality {
  return ms < 80 ? 'good' : ms <= 150 ? 'fair' : 'poor';
}

const TEAM_NAME: Record<Team, string> = { red: 'RED', blue: 'BLUE' };
const COLS: Record<Exclude<BoardColumnKey, 'objective'>, BoardColumn> = {
  rank: { key: 'rank', label: 'Rk', title: 'Robot rank' },
  kills: { key: 'kills', label: 'K', title: 'Kills' },
  assists: { key: 'assists', label: 'A', title: 'Assists' },
  damage: { key: 'damage', label: 'Dmg', title: 'Damage dealt' },
  ping: { key: 'ping', label: 'Ping', title: 'Round trip to the server, ms' },
};

/**
 * Per mode: what heads team `t` (what wins the mode, then kills where they are not the score)
 * and, where pilots' objective work (Robot.objectiveActions) gets a column, what it counts.
 */
interface ModeBoard {
  header(m: BoardModeIn, t: Team, kills: string): Pick<BoardTeam, 'headline' | 'detail' | 'alert'>;
  objective?: string;
}

const plural = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`;
const fuse = (s: number): string => {
  const t = Math.max(0, Math.ceil(s));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
};
/** Bomb Squad bomb states (sim/modes/types.ts Objective) as the header says them; 'planted' adds the fuse. */
const BOMB_STATE: Record<string, string> = { home: 'Bomb at home', carried: 'Bomb carried', dropped: 'Bomb dropped', detonated: 'Bomb detonated' };

const KILLS_ONLY: ModeBoard = { header: (_m, _t, kills) => ({ headline: kills, detail: null, alert: false }) };
const MODE_BOARD: Record<string, ModeBoard> = {
  batteries: {
    header: (m, t, kills) => ({ headline: `${m.objectiveScore[t]}/${m.objectiveGoal} delivered`, detail: kills, alert: false }),
    objective: 'Batteries delivered and own battery returned',
  },
  // The sim does not count each pilot's time on the point, so King of the Yard has no Obj column.
  hold: { header: (m, t, kills) => ({ headline: `${m.objectiveScore[t]}/${m.objectiveGoal} points`, detail: kills, alert: false }) },
  bombs: {
    // A detonation wins at once, so a count would always read 0: say where the team's own bomb is.
    header: (m, t, kills) => {
      const own = m.objectives.find((o) => o.kind === 'bomb' && o.team === t);
      const theirs = m.objectives.find((o) => o.kind === 'bomb' && o.team !== t);
      if (!own) return { headline: kills, detail: null, alert: false };
      const headline = own.state === 'planted' ? `Bomb planted ${fuse(own.timer ?? 0)}` : (BOMB_STATE[own.state] ?? 'Bomb');
      return { headline, detail: kills, alert: theirs?.state === 'planted' };
    },
    objective: 'Bombs planted, defused and returned',
  },
};

/**
 * Whether the board marks robot `r` as flown by a bot: online only; a pilot missing from the
 * server's list of connected pilots has left, and a bot took the robot over.
 */
export function flownByBot(r: { id: RobotId; isBot: boolean }, o: BoardOnline): boolean {
  return o.online && (r.isBot || (!!o.pings && !o.pings.has(r.id)));
}

export function boardModel(s: BoardState): BoardModel {
  const mode = MODE_BOARD[s.mode.id] ?? KILLS_ONLY;
  const columns: BoardColumn[] = [COLS.rank, COLS.kills, COLS.assists, COLS.damage];
  if (mode.objective) columns.push({ key: 'objective', label: 'Obj', title: mode.objective });
  if (s.online) columns.push(COLS.ping);
  // Objective modes rank objective work first; then kills, damage, assists.
  const objFirst = mode.objective ? 1 : 0;
  const team = (t: Team): BoardTeam => {
    const rows = s.robots
      .filter((r) => r.team === t)
      .map((r): BoardRow => {
        const bot = flownByBot(r, s);
        return {
          id: r.id,
          name: r.name,
          you: r.id === s.localId,
          alive: r.alive,
          bot,
          verified: !!s.verified?.has(r.id),
          pad: s.online && !r.isBot && !!s.pads?.has(r.id),
          values: { rank: r.rank, kills: r.kills, assists: r.assists, damage: Math.round(r.damageDealt), objective: r.objectiveActions },
          ping: s.online && !bot ? (s.pings?.get(r.id) ?? null) : null,
        };
      })
      .sort((a, b) => objFirst * (b.values.objective - a.values.objective) || b.values.kills - a.values.kills || b.values.damage - a.values.damage || b.values.assists - a.values.assists);
    return { team: t, name: TEAM_NAME[t], ...mode.header(s.mode, t, plural(s.mode.score[t], 'kill')), rows };
  };
  // A quick-play code is not something to share (escMenu.ts says the same of the invite).
  const room = s.room?.kind === 'custom' ? s.room.code : null;
  return { title: `${s.modeName} · ${s.mapName}`, room, columns, teams: [team('red'), team('blue')] };
}
