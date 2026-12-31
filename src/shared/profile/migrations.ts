// Versioned saves (issue #30): an old save is migrated step by step to the current shape
// instead of being replaced by a fresh one. Pure data in, data out — no DOM, no Node APIs
// (tests/architecture.test.ts) — so the browser and the server run exactly the same steps.
//
// How to change the profile shape:
//   1. bump PROFILE_VERSION,
//   2. append one step `{ from: old, to: old + 1, up }` to PROFILE_MIGRATIONS that turns the old
//      shape into the new one (only the shape: readProfile in client/profile/model.ts
//      repairs values afterwards),
//   3. add a test that reads a literal save of the old version (tests/fixtures/).
// Never edit or remove a step that has shipped: saves of that version may still be out there.
// The server's account record (`v`) has its own chain in server/accountRecord.ts.

/** One step: turns a save of version `from` into version `to` (= from + 1). Must not mutate. */
export interface Migration {
  from: number;
  to: number;
  up(old: Record<string, unknown>): Record<string, unknown>;
}

export interface Schema {
  /** The field that holds the version number ('version' for profiles, 'v' for account records). */
  key: string;
  /** The version this code writes. */
  version: number;
  /** The oldest version the chain can read; older saves predate versioned migrations. */
  oldest: number;
  /** One step per version from `oldest` to `version`, in order. */
  migrations: readonly Migration[];
}

export type MigrateFailure = 'not-object' | 'no-version' | 'too-old' | 'newer' | 'broken';

export type Migrated =
  | { ok: true; value: Record<string, unknown>; /** The version the data was stored as. */ from: number }
  | { ok: false; reason: MigrateFailure; version?: number; message: string };

/**
 * Profile version 3 is the shape since Stage 3. Versions 1 and 2 predate this chain (their
 * shapes are not recorded anywhere); they cannot be migrated, only set aside.
 * Version 4 (issue #81) adds `mastery`: part id -> { battles, damage } (shared/progression.ts).
 */
export const PROFILE_VERSION = 4;

export const PROFILE_MIGRATIONS: readonly Migration[] = [
  // Issue #81: part mastery starts empty; the battles a part fought before were not counted.
  { from: 3, to: 4, up: (old) => ({ ...old, mastery: {} }) },
];

export const PROFILE_SCHEMA: Schema = { key: 'version', version: PROFILE_VERSION, oldest: 3, migrations: PROFILE_MIGRATIONS };

/** Throws when the chain has a gap, a step out of order, or does not end at `version`. */
export function checkSchema(s: Schema): void {
  let v = s.oldest;
  for (const m of s.migrations) {
    if (m.from !== v || m.to !== v + 1) throw new Error(`migration ${m.from} → ${m.to} does not follow version ${v}`);
    v = m.to;
  }
  if (v !== s.version) throw new Error(`migrations end at version ${v}, not ${s.version}`);
}

/**
 * Bring `raw` to the schema's current version. The input is never changed (each step works on
 * a copy). Refused: anything that is not an object, has no whole version number, is older than
 * the chain, or newer than this code knows (a newer save must never be overwritten by old code).
 */
export function migrate(raw: unknown, s: Schema): Migrated {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, reason: 'not-object', message: 'not an object' };
  const from = (raw as Record<string, unknown>)[s.key];
  if (typeof from !== 'number' || !Number.isInteger(from)) return { ok: false, reason: 'no-version', message: `no whole-number "${s.key}"` };
  if (from > s.version) return { ok: false, reason: 'newer', version: from, message: `version ${from} is newer than this code (${s.version})` };
  if (from < s.oldest) return { ok: false, reason: 'too-old', version: from, message: `version ${from} is older than the oldest readable (${s.oldest})` };
  // Saves are JSON, so a JSON round trip is a full copy (and runs in every tsconfig's lib).
  let value = JSON.parse(JSON.stringify(raw)) as Record<string, unknown>;
  try {
    for (const m of s.migrations) {
      if (m.from < from) continue;
      if (m.from !== value[s.key]) throw new Error(`no step from version ${String(value[s.key])}`);
      value = { ...m.up(value), [s.key]: m.to };
    }
  } catch (e) {
    return { ok: false, reason: 'broken', version: from, message: `migration from version ${from} failed: ${(e as Error).message}` };
  }
  if (value[s.key] !== s.version) return { ok: false, reason: 'broken', version: from, message: `migrations stop at version ${String(value[s.key])}` };
  return { ok: true, value, from };
}
