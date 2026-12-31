// Issue #30: old saves are migrated step by step instead of being wiped. The live profile is
// version 4 (issue #81 added part mastery); the chain tests use their own test-only schemas
// (versions 4 and 5 built on v3) to prove the machinery independently of the live steps.

import { describe, expect, it } from 'vitest';
import { migrate, PROFILE_SCHEMA, checkSchema, type Migration, type Schema } from '../src/shared/profile/migrations';
import * as M from '../src/client/profile/model';
import { PROFILE_V3 } from './fixtures/savesV3';

const clone = <T>(o: T): T => JSON.parse(JSON.stringify(o)) as T;

/** Test-only v4: credits move into a wallet. */
const toV4: Migration = {
  from: 3,
  to: 4,
  up: (p) => {
    const { credits, ...rest } = p;
    return { ...rest, wallet: { credits } };
  },
};
/** Test-only v5: robots get a `favourite` flag. */
const toV5: Migration = {
  from: 4,
  to: 5,
  up: (p) => ({ ...p, robots: (p.robots as Record<string, unknown>[]).map((r) => ({ ...r, favourite: false })) }),
};
const testSchema: Schema = { key: 'version', version: 5, oldest: 3, migrations: [toV4, toV5] };

describe('migration chain (issue #30)', () => {
  it('runs every step from the stored version to the current one, in order', () => {
    const stored = clone(PROFILE_V3);
    const r = migrate(stored, testSchema);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.from).toBe(3);
    expect(r.value.version).toBe(5);
    expect(r.value.credits).toBeUndefined();
    expect(r.value.wallet).toEqual({ credits: 18420 });
    expect((r.value.robots as { name: string; favourite: boolean }[]).map((x) => [x.name, x.favourite])).toEqual([
      ['Patch', false],
      ['Octopus', false],
      ['Empty platform', false],
    ]);
    expect(r.value.xp).toBe(5160);
    expect(r.value.inventory).toEqual({ rivet: 2, cell: 1, visor: 1, mine: 1 });
    expect(r.value.upgrades).toEqual({ rivet: 3, scoot: 2, tin: 1 });
    // the stored copy is never changed
    expect(stored).toEqual(PROFILE_V3);
  });

  it('starts from the stored version (a v4 save only runs v4 → v5)', () => {
    const v4 = { ...clone(PROFILE_V3), version: 4, credits: undefined, wallet: { credits: 7 } };
    const r = migrate(v4, testSchema);
    expect(r.ok && r.from === 4 && r.value.wallet).toEqual({ credits: 7 });
  });

  it('a current save passes through unchanged', () => {
    const v4 = { ...clone(PROFILE_V3), version: 4, mastery: {} };
    const r = migrate(clone(v4), PROFILE_SCHEMA);
    expect(r).toEqual({ ok: true, from: 4, value: v4 });
  });

  it('refuses a newer version, a version older than the chain, and data without a version', () => {
    expect(migrate({ ...clone(PROFILE_V3), version: 6 }, testSchema)).toMatchObject({ ok: false, reason: 'newer', version: 6 });
    expect(migrate({ version: 2, credits: 5 }, testSchema)).toMatchObject({ ok: false, reason: 'too-old', version: 2 });
    expect(migrate({ credits: 5 }, testSchema)).toMatchObject({ ok: false, reason: 'no-version' });
    expect(migrate({ version: 3.5 }, testSchema)).toMatchObject({ ok: false, reason: 'no-version' });
    expect(migrate(null, testSchema)).toMatchObject({ ok: false, reason: 'not-object' });
    expect(migrate([1], testSchema)).toMatchObject({ ok: false, reason: 'not-object' });
  });

  it('a step that throws is reported, not passed on half-done', () => {
    const bad: Schema = { ...testSchema, migrations: [toV4, { from: 4, to: 5, up: () => { throw new Error('boom'); } }] };
    expect(migrate(clone(PROFILE_V3), bad)).toMatchObject({ ok: false, reason: 'broken' });
  });

  it('the live chains are complete: one step per version from the oldest to the current', () => {
    expect(() => checkSchema(PROFILE_SCHEMA)).not.toThrow();
    expect(() => checkSchema(testSchema)).not.toThrow();
    expect(() => checkSchema({ ...testSchema, migrations: [toV5] })).toThrow();
    expect(() => checkSchema({ ...testSchema, migrations: [toV4] })).toThrow();
  });
});

/** Test-only v4 the profile repair understands: a robot's paint key `all` becomes `base`. */
const paintV4: Migration = {
  from: 3,
  to: 4,
  up: (p) => ({
    ...p,
    robots: (p.robots as { paint: Record<string, string> }[]).map(({ paint: { all, ...paint }, ...r }) => ({ ...r, paint: all ? { ...paint, base: all } : paint })),
  }),
};
const profileV4: Schema = { ...PROFILE_SCHEMA, version: 4, migrations: [paintV4] };

describe('reading a stored profile (issue #30)', () => {
  it('a v3 save migrates to a later version with credits, xp, inventory, robots and upgrades kept', () => {
    const r = M.readProfile(clone(PROFILE_V3), profileV4);
    expect(r.status).toBe('migrated');
    if (r.status !== 'migrated') return;
    expect(r.from).toBe(3);
    const p = r.profile;
    expect(p.version).toBe(4);
    expect(p.credits).toBe(18420);
    expect(p.xp).toBe(5160);
    expect(p.inventory).toEqual({ rivet: 2, cell: 1, visor: 1, mine: 1 });
    expect(p.upgrades).toEqual({ rivet: 3, scoot: 2, tin: 1 });
    expect(p.robots.map((x) => x.name)).toEqual(['Patch', 'Octopus', 'Empty platform']);
    expect(p.robots[1]!.body).toEqual({ shell: 'octo', batteries: ['cell', 'dynamo'] });
    expect(p.robots[1]!.paint).toEqual({ base: '#3f8fd8' });
    expect(p.modules).toEqual([{ uid: 1, kind: 'weapon', housing: 'clamp', insets: ['hammer'] }]);
    expect(p.selectedSlot).toBe(1);
    expect(p.settings.invertY).toBe(true);
    expect(p.settings.quality).toBe('high');
  });

  it('issue #81: a stored v3 save migrates to v4 with empty part mastery and everything else kept', () => {
    const r = M.readProfile(clone(PROFILE_V3));
    expect(r.status).toBe('migrated');
    if (r.status !== 'migrated') return;
    expect(r.from).toBe(3);
    const p = r.profile;
    expect(p.version).toBe(4);
    expect(p.mastery).toEqual({});
    expect(p.credits).toBe(18420);
    expect(p.xp).toBe(5160);
    expect(p.inventory).toEqual({ rivet: 2, cell: 1, visor: 1, mine: 1 });
    expect(p.upgrades).toEqual({ rivet: 3, scoot: 2, tin: 1 });
    expect(p.robots.map((x) => x.name)).toEqual(['Patch', 'Octopus', 'Empty platform']);
    expect(p.robots[1]!.paint).toEqual({ all: '#3f8fd8' });
    expect(p.selectedSlot).toBe(1);
    expect(p.settings.invertY).toBe(true);
    // The step itself only adds the field: the raw migrated save holds no other change.
    const m = migrate(clone(PROFILE_V3), PROFILE_SCHEMA);
    expect(m.ok && m.value).toEqual({ ...clone(PROFILE_V3), version: 4, mastery: {} });
  });

  it('a current save reads as current, unchanged in substance', () => {
    const r = M.readProfile({ ...clone(PROFILE_V3), version: 4, mastery: { grip: { battles: 3, damage: 900 } } });
    expect(r.status).toBe('current');
    expect(r.profile.version).toBe(4);
    expect(r.profile.credits).toBe(18420);
    expect(r.profile.mastery).toEqual({ grip: { battles: 3, damage: 900 } });
    expect(r.profile.robots[1]!.paint).toEqual({ all: '#3f8fd8' });
  });

  it('a newer save is reported, never repaired into this version; its settings still apply', () => {
    const r = M.readProfile({ ...clone(PROFILE_V3), version: 5 });
    expect(r).toMatchObject({ status: 'newer', version: 5 });
    expect(r.profile.credits).toBe(M.defaultProfile().credits);
    expect(r.profile.settings.invertY).toBe(true);
  });

  it('a save older than the chain or without a version is unreadable: a fresh profile with its settings', () => {
    for (const raw of [{ version: 2, credits: 99, settings: { invertY: true } }, { credits: 99, settings: { invertY: true } }]) {
      const r = M.readProfile(raw);
      expect(r.status).toBe('unreadable');
      expect(r.profile.credits).toBe(M.defaultProfile().credits);
      expect(r.profile.settings.invertY).toBe(true);
    }
    expect(M.readProfile('garbage').status).toBe('unreadable');
  });
});
