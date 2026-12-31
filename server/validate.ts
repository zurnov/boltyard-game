// Server-side checks of what a client sends in `hello` (Stage 6) and in `loadout` (a robot
// changed later, issue #19: the same robot check, checkLoadout). Never trust the client:
// the loadout is rebuilt field by field from known part ids and run through the shared
// build rules (src/shared/loadout.ts validateLoadout: known ids per category, barrel class
// = mechanism class, arm / battery / device slot counts). Upgrade levels are clamped to
// 0..max. Weight over the limit is legal (§2.2: it only slows the robot) and the speed
// penalty is recomputed by the server's own sim from the parts, so a client cannot claim a
// lighter robot. Ownership is not checked here: for a signed-in pilot GameServer checks the
// parts and upgrade levels against the account's progress on the server (issue #37,
// Accounts.loadoutProblem); a guest's robot is not checked (shown unverified).

import { maxUpgradeLevel } from '../src/shared/economy';
import { isPart } from '../src/shared/catalog';
import { validateLoadout } from '../src/shared/loadout';
import { cleanName, PROTOCOL_VERSION, type ClientMessage } from '../src/shared/net/protocol';
import type { Loadout, ModuleSlot } from '../src/shared/types';
import { MAX_WEAPONS, MODULE_SLOTS } from '../src/shared/types';

export interface JoinRequest {
  name: string;
  loadout: Loadout;
  ammo: (number | null)[];
  condition: Partial<Record<ModuleSlot, number>>;
  level: number;
  /** Issue #68: the lobby's pad mark: what `hello.input` said, then whether a controller was used in the last match (Room.wrapUpMatch). */
  input: 'kbm' | 'pad';
  /**
   * The pilot account this socket is bound to (issue #31), or null for a guest. checkHello
   * always gives null: only GameServer, after checking the session token with the account
   * store, sets it (and then name and level come from the account).
   */
  accountId: string | null;
  /** Shown in the lobby and on the scoreboard: true = account, false = guest on a server with accounts, undefined = the server has no accounts. */
  verified?: boolean;
}

export type CheckResult = { ok: true; join: JoinRequest } | { ok: false; code: string; message: string };

const str = (v: unknown): string | null => (typeof v === 'string' && v.length <= 32 ? v : null);

/** Rebuild a loadout from untrusted JSON, keeping only known fields. Null if the shape is wrong. */
export function rebuildLoadout(raw: unknown): { loadout: Loadout | null; errors: string[] } {
  const errors: string[] = [];
  const o = raw as Record<string, unknown> | null;
  if (!o || typeof o !== 'object' || Array.isArray(o)) return { loadout: null, errors: ['loadout must be an object'] };
  const ch = o.chassis as Record<string, unknown> | undefined;
  const body = o.body as Record<string, unknown> | undefined;
  const frame = str(ch?.frame);
  const engine = str(ch?.engine);
  const shell = str(body?.shell);
  const head = str(o.head);
  const bats = Array.isArray(body?.batteries) && (body.batteries as unknown[]).length <= 4 ? (body.batteries as unknown[]).map(str) : null;
  const weapons = Array.isArray(o.weapons) && o.weapons.length <= MAX_WEAPONS ? (o.weapons as unknown[]) : null;
  const devices = Array.isArray(o.devices) && o.devices.length <= 2 ? (o.devices as unknown[]) : null;
  if (!frame || !engine) errors.push('chassis needs a frame and an engine');
  if (!shell || !bats || bats.some((b) => b === null)) errors.push('body needs a shell and batteries');
  if (!head) errors.push('head missing');
  if (!weapons) errors.push('weapons must be an array of at most 4');
  if (!devices) errors.push('devices must be an array of 2');
  if (errors.length) return { loadout: null, errors };
  const w: Loadout['weapons'] = [];
  for (const x of weapons!) {
    if (x === null) {
      w.push(null);
      continue;
    }
    const m = x as Record<string, unknown>;
    const mech = str(m?.mechanism);
    const barrels = Array.isArray(m?.barrels) && (m.barrels as unknown[]).length <= 4 ? (m.barrels as unknown[]).map(str) : null;
    if (!mech || !barrels || barrels.some((b) => b === null)) return { loadout: null, errors: ['bad weapon module'] };
    w.push({ mechanism: mech, barrels: barrels as string[] });
  }
  const d = devices!.map((x) => (x === null ? null : str(x)));
  if (d.some((x, i) => x === null && devices![i] !== null)) return { loadout: null, errors: ['bad device'] };
  const loadout: Loadout = {
    name: cleanName(o.name, 'Robot'),
    chassis: { frame: frame!, engine: engine! },
    body: { shell: shell!, batteries: bats as string[] },
    head: head!,
    weapons: w,
    devices: [d[0] ?? null, d[1] ?? null],
  };
  if (d.length < 2) errors.push('devices must be an array of 2');
  // Paint: keep valid entries only (cosmetic).
  if (o.paint && typeof o.paint === 'object' && !Array.isArray(o.paint)) {
    const paint: Record<string, string> = {};
    for (const [k, v] of Object.entries(o.paint as Record<string, unknown>).slice(0, 16)) {
      if ((k === 'all' || (MODULE_SLOTS as readonly string[]).includes(k)) && typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v)) paint[k] = v;
    }
    if (Object.keys(paint).length) loadout.paint = paint;
  }
  // Upgrades: known part ids only, levels clamped to 0..max (integers).
  if (o.upgrades && typeof o.upgrades === 'object' && !Array.isArray(o.upgrades)) {
    const ups: Record<string, number> = {};
    for (const [id, v] of Object.entries(o.upgrades as Record<string, unknown>).slice(0, 64)) {
      if (!isPart(id) || typeof v !== 'number' || !Number.isFinite(v)) continue;
      const lvl = Math.max(0, Math.min(maxUpgradeLevel(id), Math.round(v)));
      if (lvl > 0) ups[id] = lvl;
    }
    if (Object.keys(ups).length) loadout.upgrades = ups;
  }
  return { loadout: errors.length ? null : loadout, errors };
}

export type LoadoutCheck = { ok: true; loadout: Loadout } | { ok: false; code: string; message: string };

/** A robot from untrusted JSON (`hello`, or `loadout` later, issue #19): rebuilt and run through the build rules. */
export function checkLoadout(raw: unknown): LoadoutCheck {
  const { loadout, errors } = rebuildLoadout(raw);
  if (!loadout) return { ok: false, code: 'bad-loadout', message: `Illegal robot: ${errors.slice(0, 3).join('; ')}` };
  const v = validateLoadout(loadout);
  if (!v.ok) return { ok: false, code: 'bad-loadout', message: `Illegal robot: ${v.errors.slice(0, 3).join('; ')}` };
  return { ok: true, loadout };
}

/** Check a hello message. Rejects illegal builds; clamps everything numeric. */
export function checkHello(m: Extract<ClientMessage, { t: 'hello' }>): CheckResult {
  if (m.v !== PROTOCOL_VERSION) return { ok: false, code: 'version', message: `This server speaks protocol ${PROTOCOL_VERSION}; reload the game.` };
  const robot = checkLoadout(m.loadout);
  if (!robot.ok) return robot;
  const loadout = robot.loadout;
  const ammo: (number | null)[] = [];
  if (Array.isArray(m.ammo)) {
    for (const a of m.ammo.slice(0, MAX_WEAPONS)) ammo.push(typeof a === 'number' && Number.isFinite(a) ? Math.max(0, Math.floor(a)) : null);
  }
  const condition: Partial<Record<ModuleSlot, number>> = {};
  if (m.condition && typeof m.condition === 'object') {
    for (const s of MODULE_SLOTS) {
      const c = (m.condition as Record<string, unknown>)[s];
      if (typeof c === 'number' && Number.isFinite(c)) condition[s] = Math.max(0, Math.min(1, c));
    }
  }
  const level = typeof m.level === 'number' && Number.isFinite(m.level) ? Math.max(1, Math.min(30, Math.floor(m.level))) : 1;
  // Name and level are what the client says: GameServer replaces them for a signed-in pilot (issue #31).
  return { ok: true, join: { name: cleanName(m.name), loadout, ammo, condition, level, input: m.input === 'pad' ? 'pad' : 'kbm', accountId: null } };
}
