// Profile operations (issue #37): every change a player makes to their progress, as data. The
// browser applies an op to its own copy at once (optimistic), and for a signed-in pilot queues
// it for the server, which applies the SAME op with the SAME pure rules (model.ts, meta.ts) to
// the account's copy — the server owns the economy; the browser's copy is a prediction that
// is rebuilt from the server's answer plus the ops still queued (profile/account.ts).
//
// Pure like model.ts (no DOM, no clock), so the server imports it (server/accounts.ts;
// tests/architecture.test.ts). `parseOp` is the server's check of untrusted JSON.
//
// Ops name modules by content, not only by uid: two devices offline may give the same uid to
// different modules, so an op finds the module with that uid AND those parts, else any module
// with those parts (modules with the same parts are interchangeable).

import { findPart, isPart } from '../../shared/catalog';
import { maxUpgradeLevel } from '../../shared/economy';
import { MATCH_ID_RE } from '../../shared/net/protocol';
import { BATTLE_LIMITS } from '../../shared/profile/caps';
import { MODULE_SLOTS, type Loadout } from '../../shared/types';
import * as Meta from './meta';
import * as M from './model';

export interface ModuleRef {
  uid: number;
  housing: string;
  insets: string[];
}

export type ProfileOp =
  | { op: 'buyPart'; partId: string }
  | { op: 'sellPart'; partId: string }
  | { op: 'upgradePart'; partId: string }
  | { op: 'buySlot' }
  | { op: 'assemble'; housing: string; insets: string[] }
  | { op: 'disassemble'; module: ModuleRef }
  | { op: 'mountModule'; slot: number; module: ModuleRef; weaponIndex?: number }
  | { op: 'mountPart'; slot: number; partId: string; deviceIndex?: number }
  | { op: 'unmount'; slot: number; target: M.MountTarget }
  | { op: 'rename'; slot: number; name: string }
  | { op: 'paint'; slot: number; key: string; color: string | null }
  | { op: 'clearPaint'; slot: number }
  | { op: 'select'; slot: number }
  | { op: 'flag'; key: string; value: boolean }
  | { op: 'day'; day: string }
  | { op: 'claimMission'; index: number; id: string }
  | { op: 'rerollMission'; index: number }
  | { op: 'claimAchievement'; id: string }
  | { op: 'claimAllAchievements' }
  | { op: 'openCrate' }
  | { op: 'battle'; slot: number; result: M.BattleResult }
  | { op: 'reset' };

export type OpName = ProfileOp['op'];

/** What each op gives back on success. */
export interface OpValues {
  buyPart: number;
  sellPart: number;
  upgradePart: number;
  buySlot: number;
  assemble: M.SavedModule;
  disassemble: void;
  mountModule: void;
  mountPart: void;
  unmount: void;
  rename: void;
  paint: void;
  clearPaint: void;
  select: void;
  flag: void;
  day: { paid: Meta.Reward | null } | null;
  claimMission: Meta.Reward;
  rerollMission: void;
  claimAchievement: Meta.Reward;
  claimAllAchievements: { count: number; reward: Meta.Reward };
  openCrate: Meta.Reward | null;
  battle: M.RewardSummary;
  reset: void;
}

export interface OpContext {
  /**
   * The server's UTC day ('YYYY-MM-DD'). Set on the server only: a missions day must then lie
   * within DAY_SLACK days of it (time zones and a slightly wrong clock) and never go back.
   */
  today?: string;
}

/** Ops in one request (POST /api/profile/ops): the server refuses more, the browser sends its queue in parts. */
export const MAX_OPS_PER_REQUEST = 200;
/** What may name a device (one page load of one browser) that numbers its ops. */
export const DEVICE_ID_RE = /^[A-Za-z0-9_-]{4,64}$/;

/** Days a browser's local day may differ from the server's UTC day. */
export const DAY_SLACK = 2;
const MAX_FLAGS = 32;

const ok = <T>(value: T): M.Result<T> => ({ ok: true, value });
const fail = <T = never>(error: string): M.Result<T> => ({ ok: false, error });
const fromReward = <T>(r: T | string): M.Result<T> => (typeof r === 'string' ? fail(r) : ok(r));

/** A module reference for an op (its uid and its parts). */
export const moduleRef = (m: M.SavedModule): ModuleRef => ({ uid: m.uid, housing: m.housing, insets: [...m.insets] });

function findModule(p: M.ProfileData, ref: ModuleRef): M.SavedModule | undefined {
  const same = (m: M.SavedModule): boolean => m.housing === ref.housing && m.insets.length === ref.insets.length && m.insets.every((x, i) => x === ref.insets[i]);
  return p.modules.find((m) => m.uid === ref.uid && same(m)) ?? p.modules.find(same);
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const dayNumber = (d: string): number => Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10))) / 86_400_000;

/** Whether `day` may become the missions day (always on the browser; within the slack and never backwards on the server). */
function dayAllowed(p: M.ProfileData, day: string, ctx: OpContext): boolean {
  if (!DAY_RE.test(day)) return false;
  if (!ctx.today) return true;
  if (Math.abs(dayNumber(day) - dayNumber(ctx.today)) > DAY_SLACK) return false;
  return !p.meta.day || day >= p.meta.day;
}

const int = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, Math.floor(Number.isFinite(v) ? v : lo)));

/** A reported battle clamped to what one battle can hold (BATTLE_LIMITS). The same on both sides. */
export function clampBattle(r: M.BattleResult): M.BattleResult {
  const L = BATTLE_LIMITS;
  const shotsFired = int(r.shotsFired, 0, L.shotsFired);
  const out: M.BattleResult = {
    outcome: r.outcome === 'win' || r.outcome === 'draw' ? r.outcome : 'loss',
    damage: Math.max(0, Math.min(L.damage, Number.isFinite(r.damage) ? r.damage : 0)),
    kills: int(r.kills, 0, L.kills),
    died: r.died === true,
    objectiveActions: int(r.objectiveActions, 0, L.objectiveActions),
    shotsFired,
    shotsHit: int(r.shotsHit, 0, shotsFired),
    durationSec: Math.max(0, Math.min(L.durationSec, Number.isFinite(r.durationSec) ? r.durationSec : 0)),
    rank: int(r.rank, 1, 7),
    seed: Number.isFinite(r.seed) ? Math.floor(r.seed) >>> 0 : 0,
  };
  if (typeof r.mode === 'string') out.mode = r.mode.slice(0, 16);
  if (r.modulesDestroyed !== undefined) out.modulesDestroyed = int(r.modulesDestroyed, 0, L.modulesDestroyed);
  if (r.pickups !== undefined) out.pickups = int(r.pickups, 0, L.pickups);
  if (r.deviceUses !== undefined) out.deviceUses = int(r.deviceUses, 0, L.deviceUses);
  if (r.pointSeconds !== undefined) out.pointSeconds = int(r.pointSeconds, 0, L.pointSeconds);
  if (r.pointScore !== undefined) out.pointScore = int(r.pointScore, 0, L.pointScore);
  if (r.pointCaptures !== undefined) out.pointCaptures = int(r.pointCaptures, 0, L.pointCaptures);
  if (r.crate === true) out.crate = true;
  if (typeof r.day === 'string') out.day = r.day;
  if (typeof r.match === 'string' && MATCH_ID_RE.test(r.match)) out.match = r.match;
  return out;
}

const slotOk = (p: M.ProfileData, slot: number): boolean => Number.isInteger(slot) && slot >= 0 && slot < p.robots.length;

/** Apply one op to a profile with the shared rules. Fails without changing anything when the rules say no. */
export function applyOp<O extends ProfileOp>(p: M.ProfileData, op: O, ctx?: OpContext): M.Result<OpValues[O['op']]>;
export function applyOp(p: M.ProfileData, o: ProfileOp, ctx: OpContext = {}): M.Result<unknown> {
  switch (o.op) {
    case 'buyPart':
      return M.buyPart(p, o.partId);
    case 'sellPart':
      return M.sellPart(p, o.partId);
    case 'upgradePart':
      return M.upgradePart(p, o.partId);
    case 'buySlot':
      return M.buyRobotSlot(p);
    case 'assemble':
      return M.assembleModule(p, o.housing, o.insets);
    case 'disassemble': {
      const m = findModule(p, o.module);
      return m ? M.disassembleModule(p, m.uid) : fail('Module not found');
    }
    case 'mountModule': {
      const m = findModule(p, o.module);
      return m ? M.mountModule(p, o.slot, m.uid, o.weaponIndex) : fail('Module not found');
    }
    case 'mountPart':
      return M.mountPart(p, o.slot, o.partId, o.deviceIndex);
    case 'unmount':
      return M.unmount(p, o.slot, o.target);
    case 'rename':
      return M.renameRobot(p, o.slot, o.name);
    case 'paint':
      return M.setPaint(p, o.slot, o.key, o.color);
    case 'clearPaint':
      if (!slotOk(p, o.slot)) return fail('No such robot slot');
      p.robots[o.slot]!.paint = {};
      return ok(undefined);
    case 'select':
      if (!slotOk(p, o.slot)) return fail('No such robot slot');
      p.selectedSlot = o.slot;
      return ok(undefined);
    case 'flag':
      if (!(o.key in p.flags) && Object.keys(p.flags).length >= MAX_FLAGS) return fail('Too many flags');
      p.flags[o.key] = o.value;
      return ok(undefined);
    case 'day':
      if (!dayAllowed(p, o.day, ctx)) return fail('That day is not today');
      return ok(Meta.ensureDay(p, o.day));
    case 'claimMission':
      if (p.meta.missions[o.index]?.id !== o.id) return fail('That mission has changed');
      return fromReward(Meta.claimMission(p, o.index));
    case 'rerollMission': {
      const err = Meta.rerollMission(p, o.index);
      return err ? fail(err) : ok(undefined);
    }
    case 'claimAchievement':
      return fromReward(Meta.claimAchievement(p, o.id));
    case 'claimAllAchievements':
      return ok(Meta.claimAllAchievements(p));
    case 'openCrate':
      return ok(Meta.openCrate(p));
    case 'battle': {
      if (!slotOk(p, o.slot)) return fail('No such robot slot');
      const res = clampBattle(o.result);
      // A day the server does not accept is dropped (the missions keep their day), not the battle.
      if (res.day !== undefined && !dayAllowed(p, res.day, ctx)) delete res.day;
      return ok(M.applyBattleResult(p, o.slot, res));
    }
    case 'reset': {
      const keep = { name: p.name, settings: p.settings, pendingBattles: p.pendingBattles };
      Object.assign(p, M.defaultProfile(), keep);
      return ok(undefined);
    }
  }
}

/** The op that rolls the daily missions over to day, or null when they already belong to it (meta.ts ensureDay). */
export function dayOp(p: M.ProfileData, day: string): Extract<ProfileOp, { op: 'day' }> | null {
  return p.meta.day === day && p.meta.missions.length ? null : { op: 'day', day };
}

/** Quick assemble as an op: the insets are picked here, so every copy builds the same module. */
export function quickAssembleOp(p: M.ProfileData, housing: string): M.Result<Extract<ProfileOp, { op: 'assemble' }>> {
  const insets = M.quickAssemblePick(p, housing);
  if (insets) return ok({ op: 'assemble', housing, insets });
  const r = M.quickAssemble(p, housing); // fails without changing anything: no pick
  return r.ok ? fail('Could not assemble') : fail(r.error);
}

// ------------------------------------------------------------------ online loadout check (server)

/**
 * Why a profile may not fly this robot online, as a sentence for the player, or null: every
 * part the robot uses must be owned that many times (anywhere: loose, in modules, on robots),
 * and no upgrade may be above the profile's own level for that part.
 */
export function ownedLoadoutProblem(p: M.ProfileData, l: Loadout): string | null {
  const name = (id: string): string => findPart(id)?.name ?? id;
  const missing: string[] = [];
  for (const [id, n] of Object.entries(M.loadoutPartCounts(l))) {
    const short = n - M.ownership(p, id).total;
    if (short > 0) missing.push(short > 1 ? `${short}× ${name(id)}` : name(id));
  }
  const over: string[] = [];
  for (const [id, lvl] of Object.entries(l.upgrades ?? {})) {
    const own = Math.min(maxUpgradeLevel(id), M.upgradeLevel(p, id));
    if (lvl > own) over.push(`${name(id)} at level ${lvl} (yours is ${own})`);
  }
  if (!missing.length && !over.length) return null;
  const parts = [missing.length ? `parts it does not own: ${missing.join(', ')}` : '', over.length ? `upgrades it does not have: ${over.join(', ')}` : ''].filter(Boolean).join('; ');
  return `This robot uses ${parts}. Your pilot account on the server is what counts online — if you just changed it, wait until the garage says "Saved" and try again.`;
}

// ------------------------------------------------------------------ untrusted JSON (server)

const str = (v: unknown, max = 32): v is string => typeof v === 'string' && v.length > 0 && v.length <= max;
const intIn = (v: unknown, lo: number, hi: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi;
const partId = (v: unknown): v is string => str(v) && isPart(v);
const SLOT_MAX = 64;
const MOUNT_TARGETS = new Set<string>([...MODULE_SLOTS, 'device0', 'device1']);
const PAINT_KEYS = new Set<string>(['all', ...MODULE_SLOTS]);

function moduleRefOf(v: unknown): ModuleRef | null {
  const m = v as Record<string, unknown> | null;
  if (!m || typeof m !== 'object' || !intIn(m.uid, 0, 1e9) || !partId(m.housing)) return null;
  if (!Array.isArray(m.insets) || m.insets.length > 4 || !m.insets.every(partId)) return null;
  return { uid: m.uid, housing: m.housing, insets: [...(m.insets as string[])] };
}

/** A reported battle from untrusted JSON: an object with a known outcome, then clamped field by field (clampBattle). */
function battleOf(v: unknown): M.BattleResult | null {
  const r = v as Record<string, unknown> | null;
  if (!r || typeof r !== 'object' || Array.isArray(r)) return null;
  if (r.outcome !== 'win' && r.outcome !== 'loss' && r.outcome !== 'draw') return null;
  const res = clampBattle(r as unknown as M.BattleResult);
  if (res.day !== undefined && !DAY_RE.test(res.day)) delete res.day;
  return res;
}

/** An op from untrusted JSON, rebuilt field by field, or null. Rules (prices, ownership…) are applyOp's. */
export function parseOp(raw: unknown): ProfileOp | null {
  const o = raw as Record<string, unknown> | null;
  if (!o || typeof o !== 'object' || Array.isArray(o) || typeof o.op !== 'string') return null;
  const slot = intIn(o.slot, 0, SLOT_MAX) ? o.slot : null;
  switch (o.op) {
    case 'buyPart':
    case 'sellPart':
    case 'upgradePart':
      return partId(o.partId) ? { op: o.op, partId: o.partId } : null;
    case 'buySlot':
    case 'claimAllAchievements':
    case 'openCrate':
    case 'reset':
      return { op: o.op };
    case 'assemble':
      return partId(o.housing) && Array.isArray(o.insets) && o.insets.length <= 4 && o.insets.every(partId) ? { op: 'assemble', housing: o.housing, insets: [...(o.insets as string[])] } : null;
    case 'disassemble': {
      const m = moduleRefOf(o.module);
      return m ? { op: 'disassemble', module: m } : null;
    }
    case 'mountModule': {
      const m = moduleRefOf(o.module);
      if (!m || slot === null) return null;
      if (o.weaponIndex !== undefined && !intIn(o.weaponIndex, 0, 3)) return null;
      return o.weaponIndex === undefined ? { op: 'mountModule', slot, module: m } : { op: 'mountModule', slot, module: m, weaponIndex: o.weaponIndex };
    }
    case 'mountPart':
      if (!partId(o.partId) || slot === null) return null;
      if (o.deviceIndex !== undefined && !intIn(o.deviceIndex, 0, 1)) return null;
      return o.deviceIndex === undefined ? { op: 'mountPart', slot, partId: o.partId } : { op: 'mountPart', slot, partId: o.partId, deviceIndex: o.deviceIndex };
    case 'unmount':
      return slot !== null && typeof o.target === 'string' && MOUNT_TARGETS.has(o.target) ? { op: 'unmount', slot, target: o.target as M.MountTarget } : null;
    case 'rename':
      return slot !== null && str(o.name, 64) ? { op: 'rename', slot, name: o.name } : null;
    case 'paint':
      if (slot === null || typeof o.key !== 'string' || !PAINT_KEYS.has(o.key)) return null;
      if (o.color !== null && !(typeof o.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(o.color))) return null;
      return { op: 'paint', slot, key: o.key, color: o.color };
    case 'clearPaint':
    case 'select':
      return slot !== null ? { op: o.op, slot } : null;
    case 'flag':
      return typeof o.key === 'string' && /^[A-Za-z][A-Za-z0-9]{0,31}$/.test(o.key) && typeof o.value === 'boolean' ? { op: 'flag', key: o.key, value: o.value } : null;
    case 'day':
      return typeof o.day === 'string' && DAY_RE.test(o.day) ? { op: 'day', day: o.day } : null;
    case 'claimMission':
      return intIn(o.index, 0, 9) && str(o.id) ? { op: 'claimMission', index: o.index, id: o.id } : null;
    case 'rerollMission':
      return intIn(o.index, 0, 9) ? { op: 'rerollMission', index: o.index } : null;
    case 'claimAchievement':
      return str(o.id) ? { op: 'claimAchievement', id: o.id } : null;
    case 'battle': {
      const result = battleOf(o.result);
      return slot !== null && result ? { op: 'battle', slot, result } : null;
    }
    default:
      return null;
  }
}
