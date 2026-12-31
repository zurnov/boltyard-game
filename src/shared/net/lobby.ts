// Online lobbies: who sits where before a match, the room's settings, presets and the start
// rules. Pure (no DOM, no Node, no sim imports): the server's Room owns one LobbyModel per
// room and the browser client uses the same types, presets and option lists to draw it.
//
// Two kinds of room:
//   quick   no host; fixed settings (5v5, mixed bots fill the empty seats); starts on a
//           countdown or when full; a player may switch to the team with fewer players.
//   custom  the creator is the host: chooses mode, map, team size, what fills the empty seats
//           (off / a bot skill / mixed) and whether the room is listed; adds, removes and
//           tunes bots on either team; moves and removes players; applies presets; starts the
//           match once every other player is ready. If the host leaves, the next player who
//           joined becomes host.
//
// Seats: each team has `teamSize` seats, each empty, a human or a bot the host placed (with
// its own skill). Empty seats are filled by bots of the `fill` skill when the match starts
// (or stay empty when fill is 'off'). Humans always beat bots for a seat: a player joining a
// full team, or switching to one, takes a placed bot's seat (the bot moves to the team the
// player left, when there is room).

import type { BotSkill, Difficulty, Loadout, Team } from '../types';

export type RoomKind = 'quick' | 'custom';
/** What fills empty seats at the start: a bot skill, 'mixed', or nothing. */
export type Fill = BotSkill | 'off';

export interface LobbySettings {
  mode: string;
  /** The map: pool[0] while the lobby waits, the one drawn from the pool once the match starts. */
  map: string;
  /**
   * The map pool the host ticked (lobby-map order, no repeats, at least one): one map = that
   * map, several = a random one of them at the start (drawMap).
   */
  pool: string[];
  /** Seats per team, 1..MAX_TEAM_SIZE. */
  teamSize: number;
  fill: Fill;
  /** Listed in the lobby browser (private rooms are joined by code only). */
  listed: boolean;
  /** Issue #25: an idle pilot's robot is handed to a bot (seats.ts). Absent = on; a custom room's host may turn it off. */
  afk?: boolean;
  /** Issue #25: players arriving early in a running match take over a bot (seats.ts). Absent = on; a custom room's host may turn it off. */
  backfill?: boolean;
  /**
   * Issue #68: controller players who turned on aim slowdown get it in this room's matches. Absent
   * = on (quick play always); a custom room's host may turn it off, and every client honours the
   * match config's `slowdown: false`.
   */
  slowdown?: boolean;
}

export const MAX_TEAM_SIZE = 5;
export const FILL_OPTIONS: Fill[] = ['off', 'easy', 'normal', 'hard', 'mixed'];
export const BOT_SKILLS: Difficulty[] = ['easy', 'normal', 'hard'];
export const TEAMS: Team[] = ['red', 'blue'];

/** Modes and maps a lobby may not pick (tools, not arenas). Same lists as the offline Custom battle. */
export const NON_LOBBY_MODES = new Set(['range', 'bootcamp', 'testyard']);
export const NON_LOBBY_MAPS = new Set(['testyard']);

export const SKILL_LABEL: Record<Fill, string> = { off: 'Off', easy: 'Easy', normal: 'Normal', hard: 'Hard', mixed: 'Mixed' };

/** "Foundry" for a one-map pool, "Random · 3 maps" for several. */
export function poolLabel(pool: readonly string[], nameOf: (id: string) => string): string {
  return pool.length === 1 ? nameOf(pool[0]!) : `Random · ${pool.length} maps`;
}

export type Seat = { kind: 'human'; id: number } | { kind: 'bot'; skill: Difficulty };

/**
 * The robot a player brings (issue #19): what everyone in the lobby sees on that seat. `look` is
 * the loadout without upgrade levels: enough to draw the robot's picture, nothing more.
 */
export interface SeatRobot {
  name: string;
  /** Robot rank 1..7 (shared/loadout.ts robotRank, worked out by the server). */
  rank: number;
  look: Loadout;
}

export interface LobbyMember {
  id: number;
  name: string;
  level: number;
  ready: boolean;
  /** Issue #31: true = a signed-in pilot account, false = a guest on a server with accounts, absent = the server has no accounts. */
  verified?: boolean;
  robot?: SeatRobot;
  /** Issue #68: plays with a controller (their last battle, or what their hello said). Absent = keyboard and mouse. */
  pad?: true;
}

/** One occupied seat as a client sees it. Empty seats are not listed (teamSize says how many). `pad`: plays with a controller (issue #68). */
export type SeatView = { kind: 'human'; id: number; name: string; level: number; ready: boolean; verified?: boolean; robot?: SeatRobot; pad?: true } | { kind: 'bot'; skill: Difficulty };

export type HumanSeat = Extract<SeatView, { kind: 'human' }>;

/** The players in a lobby view, Red's seats first. */
export function humanSeats(l: LobbyView): HumanSeat[] {
  return TEAMS.flatMap((t) => l.teams[t].filter((s): s is HumanSeat => s.kind === 'human'));
}

export interface LobbyView {
  room: string;
  kind: RoomKind;
  /** Your player id (compare with seat ids and `host`). */
  you: number;
  host: number | null;
  settings: LobbySettings;
  teams: Record<Team, SeatView[]>;
  /** Quick play: seconds until the start (or 0 = starting). Custom: null. */
  countdown: number | null;
  /** Custom: null when the host may start now, else why not (shown under the Start button). */
  blocker: string | null;
}

/** A room as the lobby browser lists it. */
export interface RoomSummary {
  id: string;
  kind: RoomKind;
  name: string;
  mode: string;
  map: string;
  state: 'lobby' | 'starting' | 'running';
  humans: number;
  /** Human seats in all (2 × team size). */
  seats: number;
  teamSize: number;
  fill: Fill;
  bots: number;
  /** The map pool (one map = that map, several = drawn at the start). */
  pool: string[];
  countdown: number | null;
  /** Custom lobbies: the host's pilot name (issue #38: a player who blocked them does not see the lobby). */
  host?: string;
}

export interface LobbyPreset {
  id: string;
  name: string;
  description: string;
}

/** Presets the host can apply in one click (they set team size, bot fill and the teams). */
export const LOBBY_PRESETS: LobbyPreset[] = [
  { id: 'classic', name: 'Classic 5v5', description: 'Players split evenly, mixed bots fill the empty seats.' },
  { id: 'coop', name: 'Co-op vs bots', description: 'Every player on Red against a team of normal bots.' },
  { id: 'players', name: 'Players only', description: 'No bots; teams just big enough for everyone.' },
  { id: 'duel', name: 'Duel', description: '1v1, no bots.' },
  { id: 'hard', name: 'Hard bots', description: '5v5, every empty seat is a hard bot.' },
];

export const QUICK_SETTINGS = { teamSize: MAX_TEAM_SIZE, fill: 'mixed' as Fill, listed: true };

export type Result = { ok: true } | { ok: false; error: string };
const OK: Result = { ok: true };
const fail = (error: string): Result => ({ ok: false, error });

const teamName = (t: Team): string => (t === 'red' ? 'Red' : 'Blue');
const other = (t: Team): Team => (t === 'red' ? 'blue' : 'red');

/** Issue #53: what changes in a lobby (LobbyModel.state / restore). */
export interface LobbyState {
  settings: LobbySettings;
  host: number | null;
  teams: Record<Team, Seat[]>;
  members: LobbyMember[];
}

export interface LobbyOptions {
  kind: RoomKind;
  settings: LobbySettings;
  /** Modes and maps this server can run (validates host choices). */
  modes: readonly string[];
  maps: readonly string[];
  /** Quick play: which team the first player goes to (random per room). Default red. */
  firstTeam?: Team;
  /**
   * Whether a mode can run on a map (the server passes the sim's modeFitsMap; default: always).
   * The pool only ever holds maps the mode fits: a bad pairing is corrected or refused.
   */
  fits?: (mode: string, map: string) => boolean;
}

export class LobbyModel {
  readonly kind: RoomKind;
  settings: LobbySettings;
  host: number | null = null;
  readonly teams: Record<Team, Seat[]> = { red: [], blue: [] };
  /** In join order (the host hand-over goes down this list). */
  readonly members: LobbyMember[] = [];
  private readonly modes: readonly string[];
  private readonly maps: readonly string[];
  private readonly firstTeam: Team;
  /** Whether mode `mode` can run on map `map` (LobbyOptions.fits). */
  readonly fits: (mode: string, map: string) => boolean;

  constructor(o: LobbyOptions) {
    this.kind = o.kind;
    this.modes = o.modes;
    this.maps = o.maps;
    this.firstTeam = o.firstTeam ?? 'red';
    this.fits = o.fits ?? (() => true);
    this.settings = { ...o.settings, teamSize: clampSize(o.settings.teamSize) };
    this.settings.pool = this.cleanPool(o.settings.pool) ?? [o.settings.map];
    if (o.kind === 'quick') Object.assign(this.settings, QUICK_SETTINGS, { pool: [o.settings.map] });
    // A mode never meets a map it cannot run on: keep the pool's fitting maps, else every lobby map it fits.
    const mode = this.settings.mode;
    const fitting = this.settings.pool.filter((m) => this.fits(mode, m));
    const any = this.maps.filter((m) => this.fits(mode, m));
    if (fitting.length) this.settings.pool = fitting;
    else if (any.length) this.settings.pool = o.kind === 'quick' ? [any[0]!] : any;
    this.settings.map = this.settings.pool[0]!;
  }

  // ------------------------------------------------------------ state

  /** Issue #53: the lobby's changing state as plain data (a room's match runs in a worker that keeps its own copy). */
  state(): LobbyState {
    return JSON.parse(JSON.stringify({ settings: this.settings, host: this.host, teams: this.teams, members: this.members })) as LobbyState;
  }

  /** Issue #53: take on a state from state() (of a lobby built with the same options). */
  restore(s: LobbyState): void {
    const copy = JSON.parse(JSON.stringify(s)) as LobbyState;
    this.settings = copy.settings;
    this.host = copy.host;
    for (const t of TEAMS) this.teams[t].splice(0, this.teams[t].length, ...copy.teams[t]);
    this.members.splice(0, this.members.length, ...copy.members);
  }

  // ------------------------------------------------------------ queries

  get humanCount(): number {
    return this.members.length;
  }

  /** No seat left for another human. */
  get full(): boolean {
    return this.members.length >= this.settings.teamSize * 2;
  }

  member(id: number): LobbyMember | undefined {
    return this.members.find((m) => m.id === id);
  }

  teamOf(id: number): Team | null {
    for (const t of TEAMS) if (this.teams[t].some((s) => s.kind === 'human' && s.id === id)) return t;
    return null;
  }

  humansOn(t: Team): number {
    return this.teams[t].filter((s) => s.kind === 'human').length;
  }

  botsOn(t: Team): number {
    return this.teams[t].filter((s) => s.kind === 'bot').length;
  }

  /** Robots a team will field: humans, placed bots and (fill on) bots in every empty seat. */
  robotsOn(t: Team): number {
    return this.settings.fill === 'off' ? this.teams[t].length : this.settings.teamSize;
  }

  isHost(id: number): boolean {
    return this.kind === 'custom' && this.host === id;
  }

  // ------------------------------------------------------------ members

  /**
   * A player joins: seated on the team with fewer players (taking a bot's seat if need be). Issue
   * #121: `team` seats them with their party instead, on the other team only when that one has no
   * human seat left (a custom room smaller than the party).
   */
  addHuman(m: { id: number; name: string; level: number; verified?: boolean; robot?: SeatRobot; pad?: boolean }, team?: Team): Result {
    if (this.member(m.id)) return OK;
    if (this.full) return fail('That room is full');
    this.members.push({ id: m.id, name: m.name, level: m.level, ready: false, ...(m.verified !== undefined ? { verified: m.verified } : {}), ...(m.robot ? { robot: m.robot } : {}), ...(m.pad ? { pad: true as const } : {}) });
    if (this.kind === 'custom' && this.host === null) this.host = m.id;
    this.seatHuman(m.id, team ? (this.humansOn(team) < this.settings.teamSize ? team : other(team)) : this.joinTeam());
    return OK;
  }

  private joinTeam(): Team {
    const [a, b] = [this.firstTeam, other(this.firstTeam)];
    const ha = this.humansOn(a);
    const hb = this.humansOn(b);
    if (ha !== hb) return ha < hb ? a : b;
    // Equal players (so both have a human seat left): the team with fewer placed bots.
    return this.teams[b].length < this.teams[a].length ? b : a;
  }

  /** Put a human on `t`: a free seat, else a bot's (that bot is dropped). Caller checked a human seat exists. */
  private seatHuman(id: number, t: Team): void {
    if (this.teams[t].length >= this.settings.teamSize) this.dropBot(t);
    this.teams[t].push({ kind: 'human', id });
  }

  private dropBot(t: Team): Difficulty | null {
    const seats = this.teams[t];
    for (let i = seats.length - 1; i >= 0; i--) {
      const s = seats[i]!;
      if (s.kind === 'bot') {
        seats.splice(i, 1);
        return s.skill;
      }
    }
    return null;
  }

  private unseat(id: number): Team | null {
    for (const t of TEAMS) {
      const i = this.teams[t].findIndex((s) => s.kind === 'human' && s.id === id);
      if (i >= 0) {
        this.teams[t].splice(i, 1);
        return t;
      }
    }
    return null;
  }

  /** A player left (or was removed). The next player in join order takes over as host. */
  removeHuman(id: number): void {
    const i = this.members.findIndex((m) => m.id === id);
    if (i < 0) return;
    this.members.splice(i, 1);
    this.unseat(id);
    if (this.host === id) this.host = this.members[0]?.id ?? null;
  }

  /**
   * Issue #25: a player took over a bot's robot on team `t` mid-match. They are seated on that
   * team for the next match (taking a placed bot's seat if the team is full of seats); refused
   * when the lobby has no seat left for another human.
   */
  addLate(m: { id: number; name: string; level: number; verified?: boolean; robot?: SeatRobot; pad?: boolean }, t: Team): Result {
    if (this.member(m.id)) return OK;
    if (this.full) return fail('That room is full');
    this.members.push({ id: m.id, name: m.name, level: m.level, ready: false, ...(m.verified !== undefined ? { verified: m.verified } : {}), ...(m.robot ? { robot: m.robot } : {}), ...(m.pad ? { pad: true as const } : {}) });
    if (this.kind === 'custom' && this.host === null) this.host = m.id;
    this.seatHuman(m.id, this.humansOn(t) < this.settings.teamSize ? t : other(t));
    return OK;
  }

  /** Issue #68: whether member `id` plays with a controller (the lobby's pad mark). */
  setPad(id: number, pad: boolean): void {
    const m = this.member(id);
    if (!m) return;
    if (pad) m.pad = true;
    else delete m.pad;
  }

  /**
   * Issue #25: a player who dropped mid-match came back on a new connection (a new id): they keep
   * their member entry, seat and host role under the new id.
   */
  rekeyMember(from: number, to: number): void {
    if (from === to || this.member(to)) return;
    const m = this.member(from);
    if (!m) return;
    m.id = to;
    for (const t of TEAMS) for (const s of this.teams[t]) if (s.kind === 'human' && s.id === from) s.id = to;
    if (this.host === from) this.host = to;
  }

  /**
   * The match is over and the room goes back to its lobby (issue #20): players not in `stay` (gone
   * during the match) are removed, the host role passing on as usual; everyone else keeps their
   * seat but must say Ready again; settings, placed bots and the pool are kept, and the map is the
   * pool's first again until the next start draws one.
   */
  afterMatch(stay: readonly number[]): void {
    for (const m of [...this.members]) if (!stay.includes(m.id)) this.removeHuman(m.id);
    for (const m of this.members) m.ready = false;
    this.settings.map = this.settings.pool[0] ?? this.settings.map;
  }

  // ------------------------------------------------------------ player actions

  /** Switch yourself to team `t`. */
  setTeam(id: number, t: Team): Result {
    return this.moveHuman(id, t, false);
  }

  private moveHuman(id: number, t: Team, byHost: boolean): Result {
    if (!TEAMS.includes(t)) return fail('No such team');
    const from = this.teamOf(id);
    if (from === null) return fail('Not in this lobby');
    if (from === t) return OK;
    if (this.kind === 'quick' && !byHost) {
      if (this.humansOn(t) >= this.humansOn(from)) return fail(`${teamName(t)} already has as many players — teams stay even in quick play`);
    }
    if (this.humansOn(t) >= this.settings.teamSize) return fail(`${teamName(t)} is full`);
    this.unseat(id);
    // Taking a bot's seat on a full team: the bot changes sides into the seat just left.
    if (this.teams[t].length >= this.settings.teamSize) {
      const skill = this.dropBot(t);
      if (skill && this.teams[from].length < this.settings.teamSize) this.teams[from].push({ kind: 'bot', skill });
    }
    this.teams[t].push({ kind: 'human', id });
    return OK;
  }

  setReady(id: number, ready: boolean): Result {
    const m = this.member(id);
    if (!m) return fail('Not in this lobby');
    m.ready = ready === true;
    return OK;
  }

  /**
   * A player brings another robot (issue #19). `rebuilt`: other parts or upgrade levels, so they
   * are no longer ready (the others agreed to the old one); a repaint or a new name keeps Ready.
   */
  setRobot(id: number, robot: SeatRobot, rebuilt: boolean): Result {
    const m = this.member(id);
    if (!m) return fail('Not in this lobby');
    m.robot = robot;
    if (rebuilt) m.ready = false;
    return OK;
  }

  // ------------------------------------------------------------ host actions

  private hostCheck(id: number): Result {
    if (this.kind !== 'custom') return fail('Quick play rooms have no host');
    if (this.host !== id) return fail('Only the host can change that');
    return OK;
  }

  /** Change settings (host). Mode, map, team size or fill changing clears everyone's Ready. */
  applySettings(by: number, patch: Partial<LobbySettings>): Result {
    const h = this.hostCheck(by);
    if (!h.ok) return h;
    const next = { ...this.settings };
    if (patch.mode !== undefined) {
      if (!this.modes.includes(patch.mode)) return fail('Unknown mode');
      next.mode = patch.mode;
    }
    if (patch.map !== undefined) {
      if (!this.maps.includes(patch.map)) return fail('Unknown map');
      next.pool = [patch.map];
    }
    if (patch.pool !== undefined) {
      const pool = this.cleanPool(patch.pool);
      if (!pool) return fail('Pick at least one known map');
      next.pool = pool;
    }
    // The pool keeps only maps the mode can run on. Maps the host picked of which none fits are
    // refused; a mode change that leaves none is corrected to every lobby map the mode fits.
    const fitting = next.pool.filter((m) => this.fits(next.mode, m));
    if (!fitting.length) {
      if (patch.map !== undefined || patch.pool !== undefined) return fail('No map in that pool fits this mode');
      const any = this.maps.filter((m) => this.fits(next.mode, m));
      if (!any.length) return fail('No map on this server fits that mode');
      next.pool = any;
    } else next.pool = fitting;
    next.map = next.pool[0]!;
    if (patch.fill !== undefined) {
      if (!FILL_OPTIONS.includes(patch.fill)) return fail('Unknown bot setting');
      next.fill = patch.fill;
    }
    if (patch.listed !== undefined) next.listed = patch.listed === true;
    // Issue #25: room rules for mid-match seats; not a change to the match itself, so Ready stays.
    if (patch.afk !== undefined) next.afk = patch.afk === true;
    if (patch.backfill !== undefined) next.backfill = patch.backfill === true;
    // Issue #68: whether controller players' aim slowdown works in this room; Ready stays too.
    if (patch.slowdown !== undefined) next.slowdown = patch.slowdown === true;
    if (patch.teamSize !== undefined) {
      if (!Number.isInteger(patch.teamSize) || patch.teamSize < 1 || patch.teamSize > MAX_TEAM_SIZE) return fail('Team size must be 1 to 5');
      for (const t of TEAMS) {
        const n = this.humansOn(t);
        if (n > patch.teamSize) return fail(`${teamName(t)} has ${n} players — too many for ${patch.teamSize}v${patch.teamSize}. Move someone first.`);
      }
      next.teamSize = patch.teamSize;
    }
    const material = next.mode !== this.settings.mode || next.pool.join() !== this.settings.pool.join() || next.teamSize !== this.settings.teamSize || next.fill !== this.settings.fill;
    this.settings = next;
    for (const t of TEAMS) while (this.teams[t].length > next.teamSize) this.dropBot(t);
    if (material) for (const m of this.members) m.ready = false;
    return OK;
  }

  /** Known lobby maps from untrusted input, deduped, in lobby-map order; null if none. */
  private cleanPool(raw: unknown): string[] | null {
    if (!Array.isArray(raw)) return null;
    const want = new Set(raw.filter((x): x is string => typeof x === 'string'));
    const pool = this.maps.filter((m) => want.has(m));
    return pool.length ? pool : null;
  }

  /** At the start: the map for this match, drawn from the pool (`random` in [0, 1)). */
  drawMap(random: number): string {
    const pool = this.settings.pool;
    this.settings.map = pool[Math.min(pool.length - 1, Math.floor(random * pool.length))]!;
    return this.settings.map;
  }

  addBot(by: number, t: Team, skill: Difficulty): Result {
    const h = this.hostCheck(by);
    if (!h.ok) return h;
    if (!TEAMS.includes(t)) return fail('No such team');
    if (!BOT_SKILLS.includes(skill)) return fail('Unknown bot skill');
    if (this.teams[t].length >= this.settings.teamSize) return fail(`${teamName(t)} has no empty seat`);
    this.teams[t].push({ kind: 'bot', skill });
    return OK;
  }

  /** `index` = the bot's position among the team's seats (as in LobbyView.teams). */
  removeBot(by: number, t: Team, index: number): Result {
    const h = this.hostCheck(by);
    if (!h.ok) return h;
    const s = this.teams[t]?.[index];
    if (!s || s.kind !== 'bot') return fail('No bot in that seat');
    this.teams[t].splice(index, 1);
    return OK;
  }

  setBotSkill(by: number, t: Team, index: number, skill: Difficulty): Result {
    const h = this.hostCheck(by);
    if (!h.ok) return h;
    if (!BOT_SKILLS.includes(skill)) return fail('Unknown bot skill');
    const s = this.teams[t]?.[index];
    if (!s || s.kind !== 'bot') return fail('No bot in that seat');
    s.skill = skill;
    return OK;
  }

  /** Host moves another player (or themselves) to team `t`. */
  movePlayer(by: number, target: number, t: Team): Result {
    const h = this.hostCheck(by);
    if (!h.ok) return h;
    return this.moveHuman(target, t, true);
  }

  /** Host removes a player: the caller takes them out of the room (removeHuman). */
  canKick(by: number, target: number): Result {
    const h = this.hostCheck(by);
    if (!h.ok) return h;
    if (target === by) return fail('You cannot remove yourself — use Leave');
    if (!this.member(target)) return fail('No such player');
    return OK;
  }

  applyPreset(by: number, id: string): Result {
    const h = this.hostCheck(by);
    if (!h.ok) return h;
    const n = this.members.length;
    const order = this.members.map((m) => m.id);
    let size: number;
    let fill: Fill;
    let arrange: 'balance' | 'red';
    switch (id) {
      case 'classic':
        [size, fill, arrange] = [MAX_TEAM_SIZE, 'mixed', 'balance'];
        break;
      case 'coop':
        [size, fill, arrange] = [MAX_TEAM_SIZE, 'normal', 'red'];
        break;
      case 'players':
        [size, fill, arrange] = [Math.max(1, Math.ceil(n / 2)), 'off', 'balance'];
        break;
      case 'duel':
        if (n > 2) return fail('A duel is for two players — there are more in this lobby');
        [size, fill, arrange] = [1, 'off', 'balance'];
        break;
      case 'hard':
        [size, fill, arrange] = [MAX_TEAM_SIZE, 'hard', 'balance'];
        break;
      default:
        return fail('Unknown preset');
    }
    if (n > size * 2) return fail('Too many players for that preset');
    const material = size !== this.settings.teamSize || fill !== this.settings.fill;
    this.settings = { ...this.settings, teamSize: size, fill };
    this.teams.red.length = 0;
    this.teams.blue.length = 0;
    order.forEach((pid, i) => {
      let t: Team = arrange === 'red' ? 'red' : i % 2 === 0 ? 'red' : 'blue';
      if (this.teams[t].length >= size) t = other(t);
      this.teams[t].push({ kind: 'human', id: pid });
    });
    if (material) for (const m of this.members) m.ready = false;
    return OK;
  }

  /** Null when `by` may start the match now, else the reason (custom rooms). */
  startBlocker(by?: number): string | null {
    if (this.kind !== 'custom') return 'Quick play starts on its own';
    if (by !== undefined && this.host !== by) return 'Only the host can start';
    const waiting = this.members.filter((m) => m.id !== this.host && !m.ready).map((m) => m.name);
    if (waiting.length) return `Waiting for ${waiting.slice(0, 2).join(' and ')}${waiting.length > 2 ? ` and ${waiting.length - 2} more` : ''} to be ready`;
    for (const t of TEAMS) if (this.robotsOn(t) === 0) return `${teamName(t)} has no robots — add a bot or turn on bot fill`;
    return null;
  }

  // ------------------------------------------------------------ views

  view(you: number, room: string, countdown: number | null): LobbyView {
    const seat = (s: Seat): SeatView => {
      if (s.kind === 'bot') return { kind: 'bot', skill: s.skill };
      const m = this.member(s.id)!;
      return { kind: 'human', id: m.id, name: m.name, level: m.level, ready: m.ready || m.id === this.host, ...(m.verified !== undefined ? { verified: m.verified } : {}), ...(m.robot ? { robot: m.robot } : {}), ...(m.pad ? { pad: true as const } : {}) };
    };
    return {
      room,
      kind: this.kind,
      you,
      host: this.host,
      settings: { ...this.settings, pool: [...this.settings.pool] },
      teams: { red: this.teams.red.map(seat), blue: this.teams.blue.map(seat) },
      countdown,
      blocker: this.kind === 'custom' ? this.startBlocker() : null,
    };
  }

  summary(id: string, state: RoomSummary['state'], countdown: number | null): RoomSummary {
    const host = this.host !== null ? this.member(this.host) : undefined;
    const bots = TEAMS.reduce((a, t) => a + this.robotsOn(t) - this.humansOn(t), 0);
    return {
      id,
      kind: this.kind,
      name: this.kind === 'quick' ? 'Quick play' : `${host?.name ?? 'Open'}'s lobby`,
      mode: this.settings.mode,
      map: this.settings.map,
      pool: [...this.settings.pool],
      state,
      humans: this.members.length,
      seats: this.settings.teamSize * 2,
      teamSize: this.settings.teamSize,
      fill: this.settings.fill,
      bots,
      countdown,
      ...(this.kind === 'custom' && host ? { host: host.name } : {}),
    };
  }

  /** What the match is built from: per team, humans in seat order, placed bots, and fill bots. */
  rosterPlan(): Record<Team, { humans: number[]; bots: Difficulty[]; fill: number; fillSkill: BotSkill | null }> {
    const plan = (t: Team) => {
      const seats = this.teams[t];
      const fill = this.settings.fill === 'off' ? 0 : Math.max(0, this.settings.teamSize - seats.length);
      return {
        humans: seats.flatMap((s) => (s.kind === 'human' ? [s.id] : [])),
        bots: seats.flatMap((s) => (s.kind === 'bot' ? [s.skill] : [])),
        fill,
        fillSkill: this.settings.fill === 'off' ? null : this.settings.fill,
      };
    };
    return { red: plan('red'), blue: plan('blue') };
  }
}

function clampSize(n: number): number {
  return Number.isInteger(n) ? Math.max(1, Math.min(MAX_TEAM_SIZE, n)) : MAX_TEAM_SIZE;
}
