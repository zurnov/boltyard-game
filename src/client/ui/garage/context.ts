// What every garage screen gets: the profile, the 3D stage, part icons, overlays and
// navigation. Screens render into their own element and re-render on profile changes.

import type { GarageStage, PartIcons } from '../../render/api';
import type { RecentMatch } from '../../profile/account';
import type { PilotPageSettings, PilotSettingsResult, PilotView } from '../../profile/pilotPage';
import type { Profile } from '../../profile/Profile';
import type { OpValues, ProfileOp } from '../../profile/ops';
import type { Overlays } from '../dom';
import type { GarageScreen } from '../nav/routes';

/** The garage screens (their list lives with the URL routes, issue #29: #/garage/<screen>). */
export type ScreenId = GarageScreen;

export interface GarageCtx {
  profile: Profile;
  stage: GarageStage;
  icons: PartIcons;
  ui: Overlays;
  go(screen: ScreenId): void;
  /** Apply a profile op (issue #37: also queued for a signed-in account); toasts the error on failure, the message on success. */
  act<O extends ProfileOp>(op: O, okMsg?: string | ((v: OpValues[O['op']]) => string)): boolean;
  /** Issue #39: the signed-in pilot's recent online matches (Stats); unset when the server has no accounts. */
  recentMatches?: () => Promise<RecentMatch[] | null>;
  /** Issue #35: the pilot page (Pilot record): unset when the server has no accounts. */
  pilot?: PilotRecordHooks;
}

/** Issue #35: what the Pilot record screen needs for the pilot's own page. */
export interface PilotRecordHooks {
  /** The signed-in pilot's own page (with their switches); null when signed out or not reached. */
  mine(): Promise<PilotView | null>;
  setSettings(patch: Partial<PilotPageSettings>): Promise<PilotSettingsResult>;
  /** Open a pilot's card (the pilot's own: how others see it). */
  open(name: string): void;
}

export interface Screen {
  readonly el: HTMLElement;
  /** Re-render from the profile. */
  render(): void;
  /** Called when the screen becomes visible. */
  enter?(): void;
  /** Called when the screen is hidden. */
  leave?(): void;
  /** Esc pressed while this screen is open; return true if handled. */
  onEsc?(): boolean;
}
