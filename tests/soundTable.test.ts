// The sound table (src/client/audio/soundTable.ts): everything the game can make a sound for
// maps to a built sound whose files exist. The lists of ids come from the catalog, the pick-up
// registry and src/sim/events.ts — never from the table itself.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { EVENT_SOUNDS, FAMILY_SOUND, MOVEMENT, PICKUP_SOUND, UI_SOUND, deviceSound, weaponSound } from '../src/client/audio/soundTable';
import type { UiSound } from '../src/client/audio/soundTable';
import { BARRELS, DEVICES, FRAMES } from '../src/shared/catalog';
import { registeredPickupTypes } from '../src/sim/pickups';

const root = join(__dirname, '..');
const manifest = JSON.parse(readFileSync(join(root, 'public/audio/manifest.json'), 'utf8')) as {
  sounds: Record<string, { category: string; loop: boolean; files: { file: string }[] }>;
};

/** The id is a built sound with at least one file on disk. */
function expectBuilt(id: string | undefined, what: string): void {
  expect(id, `${what}: no sound`).toBeTruthy();
  const s = manifest.sounds[id!];
  expect(s, `${what} -> "${id}": not in public/audio/manifest.json`).toBeTruthy();
  expect(s!.files.length, `${what} -> "${id}": no files`).toBeGreaterThan(0);
  for (const f of s!.files) expect(existsSync(join(root, 'public/audio', f.file)), `${what} -> ${f.file} missing`).toBe(true);
}

describe('sound table', () => {
  it('every barrel shoots with a built sound, and every barrel family has a fallback', () => {
    for (const b of BARRELS) expectBuilt(weaponSound(b.id), `barrel ${b.id}`);
    for (const fam of new Set(BARRELS.map((b) => b.family))) expectBuilt(FAMILY_SOUND[fam], `family ${fam}`);
  });

  it('every device has a deploy sound; the three turrets fire with a built sound', () => {
    for (const d of DEVICES) expectBuilt(deviceSound(d.id), `device ${d.id}`);
    for (const d of DEVICES.filter((x) => x.params.kind === 'turret')) expectBuilt(weaponSound(d.id), `turret ${d.id} firing`);
  });

  it('every pick-up kind has a sound', () => {
    const kinds = registeredPickupTypes();
    expect(kinds).toEqual(expect.arrayContaining(['energy', 'repair', 'ammo', 'speed']));
    for (const k of kinds) expectBuilt(PICKUP_SOUND[k], `pick-up ${k}`);
  });

  it('every chassis kind moves with built sounds: legs by footfalls, the rest by a loop', () => {
    for (const type of new Set(FRAMES.map((f) => f.type))) {
      const m = MOVEMENT[type];
      expect(m, `chassis ${type}`).toBeTruthy();
      if (type === 'walker') {
        expectBuilt(m!.step, 'walker footfall');
        expect(m!.engine, 'legs are footfalls per stride, not a loop').toBeUndefined();
      } else {
        expectBuilt(m!.engine, `${type} engine`);
        expect(manifest.sounds[m!.engine!]!.loop).toBe(true);
      }
    }
  });

  it('every UI sound the screens ask for, and the team callout, has a built sound', () => {
    for (const ui of ['click', 'hover', 'confirm', 'error', 'purchase', 'upgrade', 'callout'] as const) expectBuilt(UI_SOUND[ui], `ui ${ui}`);
  });

  it('every sim event type is covered: its sounds are built, or it is listed as deliberately silent', () => {
    const src = readFileSync(join(root, 'src/sim/events.ts'), 'utf8');
    const types = [...src.matchAll(/type: '([a-zA-Z]+)'/g)].map((m) => m[1]!);
    expect(types.length).toBeGreaterThan(30);
    for (const t of types) {
      const ids = (EVENT_SOUNDS as Record<string, readonly string[] | undefined>)[t];
      expect(ids, `event ${t}: not in EVENT_SOUNDS`).toBeDefined();
      for (const id of ids!) expectBuilt(id, `event ${t}`);
    }
    // the combat core is never silent
    for (const t of ['shot', 'explosion', 'damage', 'robotDestroyed', 'moduleDestroyed', 'pickupTaken', 'deviceUsed', 'matchStart', 'matchEnd', 'jumpPadLaunch']) expect(EVENT_SOUNDS[t as keyof typeof EVENT_SOUNDS].length, t).toBeGreaterThan(0);
  });

  it('every sound id the engine names literally (play / playVariant in Sfx.ts) is a built sound', () => {
    const src = readFileSync(join(root, 'src/client/audio/Sfx.ts'), 'utf8');
    const ids = new Set<string>();
    for (const m of src.matchAll(/this\.play\(\s*'([a-zA-Z]+)'/g)) ids.add(m[1]!);
    for (const m of src.matchAll(/\?\s*'([a-zA-Z]+)'\s*:\s*'([a-zA-Z]+)'/g)) if (manifest.sounds[m[1]!] || manifest.sounds[m[2]!]) (ids.add(m[1]!), ids.add(m[2]!));
    expect(ids.size).toBeGreaterThan(20);
    for (const id of ids) expectBuilt(id, `Sfx.ts '${id}'`);
  });

  it('every sound the game code asks for by name (sfx.play / Sfx.instance.ui outside audio/) is built, the callout among them', () => {
    const files = readdirSync(join(root, 'src/client'), { recursive: true, encoding: 'utf8' })
      .filter((f) => f.endsWith('.ts') && !f.startsWith('audio'));
    const played = new Map<string, string>();
    const ui = new Map<string, string>();
    for (const f of files) {
      const src = readFileSync(join(root, 'src/client', f), 'utf8');
      for (const m of src.matchAll(/(?:sfx|Sfx\.instance\??)\.play\(\s*'([a-zA-Z]+)'/g)) played.set(m[1]!, f);
      for (const m of src.matchAll(/(?:sfx|Sfx\.instance\??)\.ui\(\s*'([a-zA-Z]+)'/g)) ui.set(m[1]!, f);
    }
    expect(played.get('callout'), 'Game.showCallout plays the callout sound').toBeDefined();
    expect(ui.size).toBeGreaterThan(2);
    for (const [id, f] of played) expectBuilt(id, `${f} play('${id}')`);
    for (const [name, f] of ui) expectBuilt(UI_SOUND[name as UiSound], `${f} ui('${name}')`);
  });
});
