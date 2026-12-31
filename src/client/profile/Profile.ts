// localStorage profile (§2.10). The rules live in model.ts (pure, unit-tested); this class
// loads/saves the data and tells the garage UI when it changed.
//
// Storage key stays `boltyard.profile.v2` (the renderer reads settings.quality from it);
// the data carries `version` (PROFILE_VERSION). Issue #30: an older version is migrated
// (shared/profile/migrations.ts); a newer one is never written over (`outdated`); one that
// cannot be read at all (versions 1–2, broken JSON) is copied to `<key>.unreadable` and
// replaced by a fresh profile that keeps the old settings. `?profile=rich` uses a separate
// key so it never touches the real one.

import { cloneLoadout, STARTER_LOADOUT } from '../../shared/loadout';
import type { Loadout } from '../../shared/types';
import * as M from './model';
import { applyOp, type OpValues, type ProfileOp } from './ops';

export type { ProfileData, Settings } from './model';

export const PROFILE_KEY = 'boltyard.profile.v2';
export const RICH_PROFILE_KEY = 'boltyard.profile.rich';
/** Shown when the stored or account progress comes from a newer version of the game (issue #30). */
export const OUTDATED_MESSAGE = 'This page is out of date — reload it. Your progress is safe; nothing is saved until you reload.';

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export class Profile {
  data: M.ProfileData;
  readonly key: string;

  /** `?profile=rich` (separate storage key). */
  get isRich(): boolean {
    return this.key === RICH_PROFILE_KEY;
  }
  private listeners = new Set<() => void>();
  private opListeners = new Set<(op: ProfileOp) => void>();

  /**
   * Issue #30: the stored save was written by a newer version of the game (its version
   * number), or null. While set, nothing is saved — this page runs on a fresh in-memory
   * profile and must never write over the newer save; the player is told to reload.
   */
  outdated: number | null = null;
  /** Called once when the page finds out it is out of date (wired to a garage notice). */
  onOutdated: (version: number) => void = () => {};

  constructor(opts: { rich?: boolean; data?: M.ProfileData } = {}) {
    this.key = opts.rich ? RICH_PROFILE_KEY : PROFILE_KEY;
    this.data = opts.data ?? this.load(opts.rich ? M.richProfile : M.defaultProfile);
  }

  private load(fresh: () => M.ProfileData): M.ProfileData {
    const st = storage();
    let raw: string | null = null;
    try {
      raw = st?.getItem(this.key) ?? null;
    } catch {
      return fresh();
    }
    if (!raw) return fresh();
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      this.keepAside(raw);
      return fresh();
    }
    const r = M.readProfile(parsed);
    if (r.status === 'newer') this.outdated = r.version;
    if (r.status === 'unreadable') this.keepAside(raw);
    return r.profile;
  }

  /** A save this version cannot read is copied to `<key>.unreadable` before anything replaces it (the first copy is never overwritten). */
  private keepAside(raw: string): void {
    try {
      const st = storage();
      if (st && st.getItem(`${this.key}.unreadable`) === null) st.setItem(`${this.key}.unreadable`, raw);
    } catch {
      // storage full or blocked; ignore
    }
  }

  /** The version number another tab may have stored meanwhile, if it is newer than this page's. */
  private storedNewer(): number | null {
    try {
      const raw = storage()?.getItem(this.key);
      const v = raw ? (JSON.parse(raw) as { version?: unknown }).version : undefined;
      return typeof v === 'number' && v > M.PROFILE_VERSION ? v : null;
    } catch {
      return null;
    }
  }

  /** Stop saving: a newer version of the game wrote this save (or the account's copy). */
  markOutdated(version: number): void {
    if (this.outdated !== null) return;
    this.outdated = version;
    this.onOutdated(version);
  }

  save(): void {
    if (this.outdated !== null) return;
    // Another tab running a newer version may have migrated the save after this page loaded.
    const newer = this.storedNewer();
    if (newer !== null) return this.markOutdated(newer);
    try {
      storage()?.setItem(this.key, JSON.stringify(this.data));
    } catch {
      // storage full or blocked; ignore
    }
  }

  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Save and notify listeners. Call after every mutation. */
  commit(): void {
    this.save();
    for (const fn of this.listeners) fn();
  }

  /**
   * Issue #37: every change to progress goes through here as an op (profile/ops.ts): applied to
   * this copy at once, then handed to the op listeners (a signed-in account queues it for the
   * server, which applies the same op to the account's copy), then saved and announced.
   */
  apply<O extends ProfileOp>(op: O): M.Result<OpValues[O['op']]> {
    const r = applyOp(this.data, op);
    if (r.ok) {
      for (const fn of this.opListeners) fn(op);
      this.commit();
    }
    return r;
  }

  /** Called with every op that changed this profile (Account queues them for the server). */
  onOp(fn: (op: ProfileOp) => void): () => void {
    this.opListeners.add(fn);
    return () => this.opListeners.delete(fn);
  }

  /** Replace the whole profile (account sign-in / sync, Stage 9), save and notify. */
  replaceData(d: M.ProfileData): void {
    this.data = d;
    this.commit();
  }

  reset(): void {
    this.data = this.key === RICH_PROFILE_KEY ? M.richProfile() : M.defaultProfile();
    for (const fn of this.opListeners) fn({ op: 'reset' });
    this.commit();
  }

  get level(): number {
    return M.playerLevel(this.data);
  }

  get selected(): M.RobotSlotData {
    return this.data.robots[this.data.selectedSlot] ?? this.data.robots[0]!;
  }

  /** The selected robot as a battle loadout (starter robot if it is incomplete). */
  get loadout(): Loadout {
    return M.robotLoadout(this.data, this.data.selectedSlot) ?? cloneLoadout(STARTER_LOADOUT);
  }

  /** Debug hook (`__game.setLoadout`): replace the selected robot with a complete, supplied build. */
  setLoadout(l: Loadout, slot = this.data.selectedSlot): void {
    const r = M.robotFromLoadout(cloneLoadout(l));
    this.data.robots[slot] = r;
    if (l.upgrades) for (const [id, lvl] of Object.entries(l.upgrades)) this.data.upgrades[id] = lvl;
    this.commit();
  }
}
