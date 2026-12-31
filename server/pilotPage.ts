// The pilot profile page (issue #35): what GET /api/pilot/:name shows of a pilot account, and the
// pilot's two switches for it, in the account database (DATA_DIR/boltyard.db, schema step 5 in
// server/accountSchema.ts). server/accounts.ts resolves the name, the viewer and the account's
// progress, and serves the routes; this file holds the rules (pilotView, pure) and the store.
//
// Privacy first. The page shows only what the issue lists: name and level (always), the day the
// account was made, lifetime battle stats from the server's own copy of the progress, the last
// RECENT_MATCHES online matches (map, mode, outcome, kills, deaths, damage: no room code, match id,
// time, pay or other pilots) and one showcase robot (its loadout and paint: no robot name, no
// upgrade levels). Never a pilot code, token, address, friends list or setting other than these.
// - Who sees the whole page: the pilot; signed-in pilots when it is shown to everyone (default);
//   friends only when it is shown to friends; nobody else when it is private ("nobody"): they get
//   name and level only. A viewer who is not signed in gets name and level only too, since a block
//   can only hold for a pilot the server knows. A block either way: nothing (the API answers as for
//   a name that is no pilot account, so a blocked pilot cannot tell). Guests have no page.
// - A match from the last PUBLIC_HISTORY_DELAY_MS is left out for anyone who may not see the pilot
//   online (anyone but friends, and friends too while the pilot appears offline, issue #124): it
//   would tell them the pilot is playing right now.
// - Showcase: the robot slot the pilot picked; none picked = the robot they fly (others see it in
//   every match anyway). A slot that holds no complete robot shows none.

import type { PlayerStats } from '../src/client/profile/model';
import type { ShowOnline } from '../src/shared/net/presence';
import type { Loadout } from '../src/shared/types';
import type { AccountDb } from './accountStore';
import type { RecentMatch } from './matchHistory';

/** Who sees the whole page. */
export type PageVisibility = 'everyone' | 'friends' | 'nobody';
export const VISIBILITIES: readonly PageVisibility[] = ['everyone', 'friends', 'nobody'];

/** The pilot's own switches for their page. */
export interface PilotPageSettings {
  visibility: PageVisibility;
  /** The robot slot shown; null = the robot they fly. */
  showcase: number | null;
}

export const DEFAULT_PAGE: PilotPageSettings = { visibility: 'everyone', showcase: null };
/** The highest robot slot index the showcase may name (profiles have far fewer slots). */
export const MAX_SHOWCASE_SLOT = 63;
/** A match this recent is hidden from viewers who may not see the pilot online. */
export const PUBLIC_HISTORY_DELAY_MS = 3_600_000;

/** Who is looking, as the server worked it out. */
export type PilotViewer = 'self' | 'friend' | 'stranger' | 'anonymous' | 'blocked';

/** What the server knows about the pilot, handed to pilotView. */
export interface PilotSource {
  name: string;
  level: number;
  /** When the account was made (wall-clock ms). */
  created: number;
  stats: PlayerStats;
  /** The stats for viewers who may not see the pilot online (DelayedStats.read); null = none to show them yet. */
  delayedStats: PlayerStats | null;
  /** Their latest online matches, newest first (MatchHistory.recent). */
  matches: RecentMatch[];
  /** The showcase robot as a full loadout, or null (none complete). */
  showcase: Loadout | null;
  settings: PilotPageSettings;
  showOnline: ShowOnline;
}

/** The lifetime stats a page shows (the economy's totals are left out). */
export type PublicStats = Omit<PlayerStats, 'creditsEarned' | 'componentsEarned'>;

export interface PublicMatch {
  mode: string;
  map: string;
  outcome: 'win' | 'loss' | 'draw';
  kills: number;
  deaths: number;
  damage: number;
}

export interface PilotView {
  name: string;
  level: number;
  relation: 'self' | 'friend' | 'other';
  /** False: only name and level (`hidden` says why). */
  full: boolean;
  hidden?: 'private' | 'sign-in';
  /** The day the account was made, YYYY-MM-DD (UTC). */
  joined?: string;
  stats?: PublicStats;
  matches?: PublicMatch[];
  showcase?: Loadout | null;
  /** The pilot's own switches (their own page only). */
  settings?: PilotPageSettings;
}

const STAT_KEYS: readonly (keyof PublicStats)[] = ['battles', 'wins', 'losses', 'draws', 'kills', 'deaths', 'damage', 'shotsFired', 'shotsHit', 'objectives', 'timePlayed', 'bestDamage', 'bestKills'];

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.round(v)) : 0);

/** The showcase robot as others see it: its parts and paint, no name, no upgrade levels. */
function showcaseOf(l: Loadout | null): Loadout | null {
  if (!l) return null;
  const out: Loadout = {
    name: '',
    chassis: { ...l.chassis },
    body: { shell: l.body.shell, batteries: [...l.body.batteries] },
    head: l.head,
    weapons: l.weapons.map((w) => (w ? { mechanism: w.mechanism, barrels: [...w.barrels] } : null)),
    devices: [...l.devices],
  };
  if (l.paint && Object.keys(l.paint).length) out.paint = { ...l.paint };
  return out;
}

/** What `viewer` sees of the pilot's page at `now`, or null (a block: nothing). Pure. */
export function pilotView(src: PilotSource, viewer: PilotViewer, now: number): PilotView | null {
  if (viewer === 'blocked') return null;
  const relation = viewer === 'self' ? 'self' : viewer === 'friend' ? 'friend' : 'other';
  const head = { name: src.name, level: src.level, relation } as const;
  if (viewer === 'anonymous') return { ...head, full: false, hidden: 'sign-in' };
  const vis = src.settings.visibility;
  if (viewer !== 'self' && (vis === 'nobody' || (vis === 'friends' && viewer !== 'friend'))) return { ...head, full: false, hidden: 'private' };
  const seesOnline = viewer === 'self' || (viewer === 'friend' && src.showOnline !== 'nobody');
  const shownStats = seesOnline ? src.stats : src.delayedStats;
  const stats = shownStats ? (Object.fromEntries(STAT_KEYS.map((k) => [k, num(shownStats[k])])) as unknown as PublicStats) : undefined;
  const matches = src.matches
    .filter((m) => seesOnline || now - m.match.ended >= PUBLIC_HISTORY_DELAY_MS)
    .map(({ match, you }): PublicMatch => ({ mode: match.mode, map: match.map, outcome: you.outcome, kills: num(you.kills), deaths: num(you.deaths), damage: num(you.damage) }));
  return {
    ...head,
    full: true,
    joined: new Date(src.created).toISOString().slice(0, 10),
    ...(stats ? { stats } : {}),
    matches,
    showcase: showcaseOf(src.showcase),
    ...(viewer === 'self' ? { settings: { ...src.settings } } : {}),
  };
}

/**
 * The lifetime stats as shown to viewers who may not see the pilot online: never a change younger
 * than PUBLIC_HISTORY_DELAY_MS (stats that tick up right after a battle would say the pilot is
 * playing, as a fresh match would). In memory: a copy is kept whenever the progress has not changed
 * for that long (`updated`, the record's last change, moves with every battle); while it has, the
 * kept copy is shown, and none at all when nothing is kept yet (since a start of the server).
 */
export class DelayedStats {
  private readonly kept = new Map<string, PlayerStats>();

  read(id: string, live: PlayerStats, updated: number, now: number): PlayerStats | null {
    if (now - updated >= PUBLIC_HISTORY_DELAY_MS) {
      this.kept.set(id, live);
      return live;
    }
    return this.kept.get(id) ?? null;
  }
}

/** A settings change as the API takes it → the patch, or why it is refused. */
export function pagePatch(b: Record<string, unknown>): Partial<PilotPageSettings> | string {
  const out: Partial<PilotPageSettings> = {};
  if ('visibility' in b) {
    if (!VISIBILITIES.includes(b.visibility as PageVisibility)) return "visibility must be 'everyone', 'friends' or 'nobody'";
    out.visibility = b.visibility as PageVisibility;
  }
  if ('showcase' in b) {
    const s = b.showcase;
    if (s !== null && !(typeof s === 'number' && Number.isInteger(s) && s >= 0 && s <= MAX_SHOWCASE_SLOT)) return 'showcase must be a robot slot number or null';
    out.showcase = s as number | null;
  }
  if (!Object.keys(out).length) return 'Nothing to change';
  return out;
}

/** The pilot page's switches, one row per pilot account that changed them (schema step 5). */
export class PilotPageStore {
  constructor(private readonly db: AccountDb) {}

  settings(id: string): PilotPageSettings {
    const r = this.db.statement('SELECT visibility, showcase FROM pilot_pages WHERE account_id = ?').get(id) as { visibility: PageVisibility; showcase: number | null } | undefined;
    return r ? { visibility: r.visibility, showcase: r.showcase } : { ...DEFAULT_PAGE };
  }

  setSettings(id: string, patch: Partial<PilotPageSettings>, now: number): PilotPageSettings {
    return this.db.tx(() => {
      const s = { ...this.settings(id), ...patch };
      this.db
        .statement(
          `INSERT INTO pilot_pages (account_id, visibility, showcase, updated_at) VALUES (?, ?, ?, ?)
           ON CONFLICT (account_id) DO UPDATE SET visibility = excluded.visibility, showcase = excluded.showcase, updated_at = excluded.updated_at`,
        )
        .run(id, s.visibility, s.showcase, Math.round(now));
      return s;
    });
  }

  /** A pilot's download of their data: their switches. */
  exportFor(id: string): PilotPageSettings {
    return this.settings(id);
  }

  /** When a deleted account is removed for good. */
  forgetForGood(id: string): void {
    this.db.statement('DELETE FROM pilot_pages WHERE account_id = ?').run(id);
  }
}
