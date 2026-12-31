// Pilot profile pages, browser side (issue #35): another pilot's page (GET /api/pilot/:name) and
// the signed-in pilot's own switches (POST /api/pilot/settings), through the account API
// (server/accounts.ts; what a page shows to whom is server/pilotPage.ts). The card that shows a
// page is ui/garage/PilotCard.ts.

import type { Loadout } from '../../shared/types';
import type { Account } from './account';

/** Who sees a pilot's whole page. */
export type PageVisibility = 'everyone' | 'friends' | 'nobody';

export interface PilotPageSettings {
  visibility: PageVisibility;
  /** The robot slot shown; null = the robot they fly. */
  showcase: number | null;
}

export interface PilotStats {
  battles: number;
  wins: number;
  losses: number;
  draws: number;
  kills: number;
  deaths: number;
  damage: number;
  shotsFired: number;
  shotsHit: number;
  objectives: number;
  timePlayed: number;
  bestDamage: number;
  bestKills: number;
}

export interface PilotMatch {
  mode: string;
  map: string;
  outcome: 'win' | 'loss' | 'draw';
  kills: number;
  deaths: number;
  damage: number;
}

/** A pilot's page as the server shows it to this viewer (server/pilotPage.ts PilotView). */
export interface PilotView {
  name: string;
  level: number;
  relation: 'self' | 'friend' | 'other';
  /** False: only name and level (`hidden` says why). */
  full: boolean;
  hidden?: 'private' | 'sign-in';
  joined?: string;
  stats?: PilotStats;
  matches?: PilotMatch[];
  showcase?: Loadout | null;
  settings?: PilotPageSettings;
}

/** `asOthers`: on the pilot's own page, the page as a signed-in pilot who is not a friend sees it. */
export type PilotResult = { ok: true; pilot: PilotView; asOthers?: PilotView } | { ok: false; message: string; missing?: boolean };
export type PilotSettingsResult = { ok: true; settings: PilotPageSettings } | { ok: false; message: string };

const UNREACHABLE = 'The server cannot be reached right now — try again in a moment';

export class PilotPages {
  constructor(private readonly account: Account) {}

  /** This server keeps pilot accounts (and so pages). */
  get available(): boolean {
    return this.account.enabled;
  }

  /** The signed-in pilot's name ('' for a guest). */
  get me(): string {
    return this.account.signedIn ? this.account.name : '';
  }

  /** A pilot's page by name. `missing`: no pilot account by that name (a guest has no page). */
  async view(name: string): Promise<PilotResult> {
    const r = await this.account.pilotCall('GET', `/api/pilot/${encodeURIComponent(name)}`);
    if (!r) return { ok: false, message: UNREACHABLE };
    const p = r.body.pilot as PilotView | undefined;
    const asOthers = r.body.asOthers as PilotView | undefined;
    if (r.status === 200 && p && typeof p.name === 'string') return { ok: true, pilot: p, ...(asOthers && typeof asOthers.name === 'string' ? { asOthers } : {}) };
    if (r.status === 404) return { ok: false, missing: true, message: `${name} has no pilot page — guests have none` };
    return { ok: false, message: typeof r.body.message === 'string' ? r.body.message : UNREACHABLE };
  }

  /** Change the signed-in pilot's page switches. */
  async setSettings(patch: Partial<PilotPageSettings>): Promise<PilotSettingsResult> {
    if (!this.account.signedIn) return { ok: false, message: 'Sign in to your pilot account first' };
    const r = await this.account.pilotCall('POST', '/api/pilot/settings', patch);
    if (!r) return { ok: false, message: UNREACHABLE };
    const s = r.body.settings as PilotPageSettings | undefined;
    if (r.status === 200 && s) return { ok: true, settings: s };
    return { ok: false, message: typeof r.body.message === 'string' ? r.body.message : UNREACHABLE };
  }
}
