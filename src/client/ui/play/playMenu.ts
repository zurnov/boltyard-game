// The PLAY menu (issue #18), as pure data: which tiles it shows, which one is the default and
// what each one does. No DOM: PlayPanel (ui/play/PlayPanel.ts) draws it, Game owns the panel and
// carries out the actions; OnlineFlow shares deepLinkIntent.

import { battleMaps, DEFAULT_MAP_ID, getMap, hasMap } from '../../../shared/maps';
import { isLocalHostname } from '../../../shared/net/hosts';
import { PLAY_NIGHT_LOBBY_MS, playNightLabel, playNightOn, type PlayNightSession } from '../../../shared/net/playNights';
import { presenceCountsLabel, type PresenceCounts } from '../../../shared/net/presenceCounts';
import type { BotSkill, Team } from '../../../shared/types';
import { BATTLE_MODE_IDS, DEFAULT_MODE_ID, hasMode, pickBattle } from '../../../sim/modes';
import { NON_ARENA_MAPS } from '../maps/mapItems';

/** "Random" in Practice vs bots: the mode, map or team is drawn when the battle starts. */
export const RANDOM = 'random';
type Random = typeof RANDOM;

/** What the Practice vs bots screen holds: like the old Custom battle, with Random choices. */
export interface PracticeChoice {
  mode: string | Random;
  map: string | Random;
  team: Team | Random;
  teamSize: number;
  difficulty: BotSkill;
}

/** The battle a practice choice starts. */
export interface PracticeBattle {
  mode: string;
  map: string;
  team: Team;
  teamSize: number;
  difficulty: BotSkill;
}

/**
 * Draws the Random parts of a practice choice (`random` returns [0, 1)). Random mode and map is
 * the old BATTLE button: a battle mode, then a rotation map it fits (King of the Yard only where
 * there is a hold point). A chosen side is kept and the other drawn to fit it.
 */
export function resolvePractice(c: PracticeChoice, random: () => number): PracticeBattle {
  const modes = c.mode === RANDOM ? BATTLE_MODE_IDS.filter(hasMode) : [c.mode];
  const maps = c.map === RANDOM ? battleMaps().filter((m) => !NON_ARENA_MAPS.has(m.id)) : hasMap(c.map) ? [getMap(c.map)] : [];
  const pair = pickBattle(modes, maps, random);
  const team: Team = c.team === RANDOM ? (random() < 0.5 ? 'red' : 'blue') : c.team;
  return {
    mode: pair?.mode ?? (c.mode === RANDOM ? DEFAULT_MODE_ID : c.mode),
    map: pair?.map.id ?? (c.map === RANDOM ? DEFAULT_MAP_ID : c.map),
    team,
    teamSize: c.teamSize,
    difficulty: c.difficulty,
  };
}

/**
 * What the online panel does once it is connected: join quick play, show the lobby browser, join
 * one room by its code, or (issue #25) 'rejoin': take the robot back in a running match after a
 * reload or a drop, on the server it was played on (net/rejoin.ts has the hint); or (issue #121)
 * 'follow': the party's leader queued the party, so this member's panel connects to be seated with it.
 */
export type OnlineIntent = { kind: 'quick' } | { kind: 'browse' } | { kind: 'join'; room: string } | { kind: 'rejoin'; room: string; resume: string; server: string } | { kind: 'follow' };

/** The page's deep link: ?lobby=, ?room= and (issue #120) ?party= (null when absent). */
export interface DeepLink {
  lobby: string | null;
  room: string | null;
  party?: string | null;
}

/** What a deep link asks for: an online intent, or (issue #120) joining a party by its code. */
export type LinkIntent = OnlineIntent | { kind: 'party'; code: string };

/**
 * The deep link as an intent: ?room=CODE joins that room (it wins), ?party=CODE joins that party
 * from the garage (issue #120; the code as typed, trimmed and in upper case: a wrong one is the
 * server's to refuse), ?lobby=quick joins quick play.
 */
export function deepLinkIntent(d: DeepLink): LinkIntent | null {
  const room = (d.room ?? '').trim().toUpperCase();
  if (room) return { kind: 'join', room };
  const party = (d.party ?? '').trim().toUpperCase();
  if (party) return { kind: 'party', code: party };
  return d.lobby === 'quick' ? { kind: 'quick' } : null;
}

/** What the online panel follows of the deep link: ?room= and ?lobby= (a party link is the garage's). */
export function onlineLinkIntent(d: DeepLink): OnlineIntent | null {
  const it = deepLinkIntent({ ...d, party: null });
  return it && it.kind !== 'party' ? it : null;
}

export type PlayAction = { kind: 'online'; intent: OnlineIntent } | { kind: 'practice' } | { kind: 'testyard' };

export type PlayEntryId = 'quick' | 'lobbies' | 'practice' | 'testyard';

/**
 * Is there a game server to play on?
 *  own       the page is served by a game server (/config.json names its socket)
 *  named     ?server= names one
 *  checking  /config.json has not answered yet
 *  none      no game server here (npm run dev, play:stable)
 *  failed    /config.json got no answer at all (offline, or the server is down)
 */
export type ServerReach = 'own' | 'named' | 'checking' | 'none' | 'failed';

export interface PlayMenuInput {
  server: ServerReach;
  /** The page's deep link while it has not been followed yet. */
  deepLink: DeepLink;
  /**
   * Issue #121: in a party of two or more, why this pilot cannot start a quick match now (a
   * member: the leader starts them; the leader: "Waiting for Bo (Practice)"), or null.
   */
  partyBlocker?: string | null;
  /**
   * Issue #82: what this site's server says about who is on (GET /api/presence): the counts, the
   * play night on now or next, and the time to word it against. Unset: not asked yet.
   */
  live?: { counts: PresenceCounts | null; playNight: PlayNightSession | null; now: number };
}

export interface PlayEntry {
  id: PlayEntryId;
  title: string;
  detail: string;
  enabled: boolean;
  /** Why the tile is greyed out (null while enabled). */
  reason: string | null;
  action: PlayAction;
}

export interface PlayMenu {
  entries: PlayEntry[];
  defaultId: PlayEntryId;
  /** Issue #82: lines over the tiles: "3 pilots online · 1 lobby open", then the play night. Only for this site's own server. */
  live: string[];
}

/**
 * The online panel's first line. "Home network" only where it is true: a page served from this
 * computer or a home-network address (npm run dev, play:lan) with no game server of its own.
 */
export function onlineIntro(ownServer: boolean, pageHostname: string): string {
  if (ownServer) return 'Play on this site\'s BOLTYARD server: jump into quick play, or open a lobby for your friends and bots.';
  if (isLocalHostname(pageHostname)) return 'Play on a BOLTYARD server on this computer or your home network: quick play, or a lobby of your own with friends and bots.';
  return 'Connect to a BOLTYARD server: quick play, or a lobby of your own with friends and bots.';
}

/** Why Quick match cannot be used, or null when it can. */
function quickBlocker(server: ServerReach): string | null {
  if (server === 'own' || server === 'named') return null;
  if (server === 'checking') return 'Looking for this site\'s game server…';
  if (server === 'failed') return 'Could not reach this site\'s game server. Practise against bots, or try again in a moment.';
  return 'No game server on this page. Practise against bots, or open Lobbies to connect to one.';
}

export function playMenu(input: PlayMenuInput): PlayMenu {
  const serverWhy = quickBlocker(input.server);
  const quickWhy = serverWhy ?? input.partyBlocker ?? null;
  const link = onlineLinkIntent(input.deepLink);
  const room = link?.kind === 'join' ? link.room : '';
  const lobbies: OnlineIntent = link?.kind === 'join' ? link : { kind: 'browse' };
  // Issue #82: only this site's server is asked who is on (a ?server= one is someone else's).
  const live = input.server === 'own' ? input.live : undefined;
  const night = live?.playNight ?? null;
  const nightOn = !!live && playNightOn(night, live.now);
  return {
    live: live ? [...(live.counts ? [presenceCountsLabel(live.counts)] : []), ...(night ? [playNightLabel(night, live.now)] : [])] : [],
    entries: [
      { id: 'quick', title: 'Quick match', detail: nightOn ? `5v5 quick play. Play night: waits up to ${PLAY_NIGHT_LOBBY_MS / 1000} s for more pilots; bots fill the empty seats.` : '5v5 quick play. Starts within about 20 s; bots fill the empty seats.', enabled: !quickWhy, reason: quickWhy, action: { kind: 'online', intent: { kind: 'quick' } } },
      {
        id: 'lobbies',
        title: 'Lobbies',
        detail: room ? `Join room ${room} from your invite.` : 'Create a lobby, join one with a code, or pick one from the list.',
        enabled: true,
        reason: null,
        action: { kind: 'online', intent: lobbies },
      },
      { id: 'practice', title: 'Practice vs bots', detail: 'Offline. A random map and mode, or choose your own.', enabled: true, reason: null, action: { kind: 'practice' } },
      { id: 'testyard', title: 'Test Yard', detail: 'Try your robot on the firing range. No rewards.', enabled: true, reason: null, action: { kind: 'testyard' } },
    ],
    // Issue #121: a party member (or a leader still waiting) is not pointed at Practice, which would hold the party.
    defaultId: room ? 'lobbies' : serverWhy ? 'practice' : quickWhy ? 'lobbies' : 'quick',
  };
}
