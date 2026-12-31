// URL routes (issue #29): which screen the address bar names, as a hash (`#/garage/store`,
// `#/lobby/QX7K`), and what the browser's Back does on each screen. Pure: Router.ts is the
// browser side, Game.ts says which screen is up and carries the actions out.
//
// The routes live in the fragment, so the server only ever sees `/` (no SPA fallback is needed,
// /privacy and /api keep their paths) and a room code never reaches a request log or a Referer.
// `#join=` (an invite's join code, NetClient.takeInviteJoinCode) is read and removed before this
// table is used, and is never a route.

export type Route =
  | { kind: 'garage'; screen: GarageScreen }
  | { kind: 'play' }
  | { kind: 'online' }
  | { kind: 'lobby'; room: string }
  | { kind: 'battle' }
  | { kind: 'results' };

/** The garage's screens (garage/context.ts ScreenId). */
export const GARAGE_SCREENS = ['hub', 'build', 'workbench', 'upgrade', 'paint', 'store', 'stats', 'missions', 'achievements'] as const;
export type GarageScreen = (typeof GARAGE_SCREENS)[number];
/** A room code as the server makes them (base 36, upper case); the join box takes up to 16. */
const ROOM = /^[A-Z0-9]{1,16}$/;

export const HUB: Route = { kind: 'garage', screen: 'hub' };

/** The route a hash names; anything that is not one of ours (an invite fragment, a typo) is the garage. */
export function parseRoute(hash: string): Route {
  const parts = hash.replace(/^#\/?/, '').split('/');
  switch (parts[0]) {
    case 'garage': {
      const s = parts[1] ?? 'hub';
      return parts.length <= 2 && (GARAGE_SCREENS as readonly string[]).includes(s) ? { kind: 'garage', screen: s as GarageScreen } : HUB;
    }
    case 'play':
    case 'online':
    case 'battle':
    case 'results':
      return parts.length === 1 ? { kind: parts[0] } : HUB;
    case 'lobby': {
      const room = (parts[1] ?? '').toUpperCase();
      return parts.length === 2 && ROOM.test(room) ? { kind: 'lobby', room } : HUB;
    }
    default:
      return HUB;
  }
}

/** What Game knows about the screen that is up. */
export interface ScreenFacts {
  state: 'garage' | 'loading' | 'match' | 'results';
  garageScreen: GarageScreen;
  playOpen: boolean;
  /** The Online panel: closed, or the view it shows. */
  online: 'closed' | 'connect' | 'browser' | 'lobby';
  /** The room the player is seated in, if any (the panel open or not). */
  room: string | null;
}

/** The route of the screen that is up: a battle (or its loading) over everything, then the lobby, the Online panel, PLAY, the garage screen. */
export function screenRoute(f: ScreenFacts): Route {
  if (f.state === 'match' || f.state === 'loading') return { kind: 'battle' };
  if (f.state === 'results') return { kind: 'results' };
  if (f.online === 'lobby' && f.room) return { kind: 'lobby', room: f.room };
  if (f.online !== 'closed') return { kind: 'online' };
  if (f.playOpen) return { kind: 'play' };
  return { kind: 'garage', screen: f.garageScreen };
}

/** What Back needs to know about the screen it was pressed on. */
export interface BackFacts {
  state: ScreenFacts['state'];
  /** The battle's Esc menu is open. */
  paused: boolean;
  settingsOpen: boolean;
  online: ScreenFacts['online'];
  /** The player hosts the lobby on screen. */
  host: boolean;
  /** The host already pressed Back once on this lobby (confirmLeave), a moment ago. */
  leaveArmed: boolean;
}

/**
 * What the browser's Back does:
 *  escMenu       a battle: open its Esc menu (an open one stays open). Back never takes a player
 *                out of a battle, online or not; leaving is the menu's Leave.
 *  ignore        a battle is loading
 *  confirmLeave  the host of a lobby: say that Back again leaves (the guests lose their host)
 *  leaveLobby    a lobby: leave it, back to the lobby list
 *  escape        anywhere else, what Esc does there: the top overlay closes first (a dialog,
 *                Settings, PLAY, the Online panel), a garage screen goes to the hub, the results
 *                take the way out (Continue / Garage)
 */
export type BackAction = 'escMenu' | 'ignore' | 'confirmLeave' | 'leaveLobby' | 'escape';

export function backAction(f: BackFacts): BackAction {
  if (f.state === 'loading') return 'ignore';
  if (f.state === 'match') return f.settingsOpen ? 'escape' : 'escMenu';
  if (f.state === 'garage' && f.online === 'lobby' && !f.settingsOpen) return f.host && !f.leaveArmed ? 'confirmLeave' : 'leaveLobby';
  return 'escape';
}

/** The hash for a route (`#/garage` for the hub). */
export function routeHash(r: Route): string {
  switch (r.kind) {
    case 'garage':
      return r.screen === 'hub' ? '#/garage' : `#/garage/${r.screen}`;
    case 'lobby':
      return `#/lobby/${r.room}`;
    default:
      return `#/${r.kind}`;
  }
}
