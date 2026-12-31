// Typechecked with the browser config (tsconfig.json: DOM types); runs in vitest's node environment with stubs.
// Issue #30: the browser's stored profile is never wiped by a version it cannot read
// (src/client/profile/Profile.ts on top of readProfile in model.ts).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Profile, PROFILE_KEY } from '../../src/client/profile/Profile';
import { PROFILE_V3 } from '../fixtures/savesV3';

let store: Map<string, string>;

beforeEach(() => {
  store = new Map();
  vi.stubGlobal('window', {
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    },
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('stored profile versions (issue #30)', () => {
  it('a v3 save loads with its progress and saves as v4 (issue #81)', () => {
    store.set(PROFILE_KEY, JSON.stringify(PROFILE_V3));
    const p = new Profile();
    expect(p.outdated).toBeNull();
    expect(p.data.credits).toBe(18420);
    p.data.credits += 10;
    p.commit();
    expect(JSON.parse(store.get(PROFILE_KEY)!)).toMatchObject({ version: 4, credits: 18430, mastery: {} });
  });

  it('a save from a newer version is never written over; the page knows it is out of date', () => {
    const newer = JSON.stringify({ ...PROFILE_V3, version: 5, wallet: { credits: 99999 } });
    store.set(PROFILE_KEY, newer);
    const p = new Profile();
    expect(p.outdated).toBe(5);
    expect(p.data.settings.invertY).toBe(true); // its settings still apply on this page
    p.data.credits = 1;
    p.commit();
    p.reset();
    expect(store.get(PROFILE_KEY)).toBe(newer);
  });

  it('a newer save written by another tab after this page loaded stops this page saving', () => {
    store.set(PROFILE_KEY, JSON.stringify(PROFILE_V3));
    const p = new Profile();
    const newer = JSON.stringify({ ...PROFILE_V3, version: 5 });
    store.set(PROFILE_KEY, newer);
    p.data.credits = 1;
    p.commit();
    expect(store.get(PROFILE_KEY)).toBe(newer);
    expect(p.outdated).toBe(5);
  });

  it('an unreadable save is kept aside before the fresh profile replaces it, and the copy is never overwritten', () => {
    const v2 = JSON.stringify({ version: 2, inventory: { rivet: 5 }, settings: { invertY: true } });
    store.set(PROFILE_KEY, v2);
    const p = new Profile();
    expect(p.outdated).toBeNull();
    expect(p.data.settings.invertY).toBe(true);
    p.commit();
    expect(store.get(`${PROFILE_KEY}.unreadable`)).toBe(v2);
    expect(JSON.parse(store.get(PROFILE_KEY)!).version).toBe(4);

    store.set(PROFILE_KEY, '{not json');
    new Profile().commit();
    expect(store.get(`${PROFILE_KEY}.unreadable`)).toBe(v2);
  });
});
