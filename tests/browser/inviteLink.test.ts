// Typechecked with the browser config (tsconfig.json: DOM types); runs in vitest's node environment with stubs.
// Invite links (src/client/net/NetClient.ts): https://<host>/#join=CODE pre-fills the join code.
// The code becomes this site's remembered join code (what the Online panel and the
// Create-account form show) and the fragment leaves the address bar.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { rememberedJoinCode, rememberJoinCode, roomInviteLink, takeInviteJoinCode } from '../../src/client/net/NetClient';

let store: Map<string, string>;
let shown: string;
let replaceState: ReturnType<typeof vi.fn>;

function openPage(href: string): void {
  shown = href;
  replaceState = vi.fn((_state: unknown, _title: string, url: string) => (shown = new URL(url, shown).href));
  vi.stubGlobal('window', { location: new URL(href), history: { replaceState } });
}

beforeEach(() => {
  store = new Map();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  });
});

afterEach(() => vi.unstubAllGlobals());

describe('takeInviteJoinCode', () => {
  it('remembers the code from #join= and removes it from the address bar', () => {
    openPage('https://game.example.com/?room=abc#join=BOLT-TEST-CODE');
    takeInviteJoinCode();
    expect(rememberedJoinCode()).toBe('BOLT-TEST-CODE');
    expect(shown).toBe('https://game.example.com/?room=abc');
  });

  it('a page without #join leaves the remembered code and the address alone', () => {
    rememberJoinCode('OLD-CODE');
    openPage('https://game.example.com/?room=abc#settings');
    takeInviteJoinCode();
    expect(rememberedJoinCode()).toBe('OLD-CODE');
    expect(replaceState).not.toHaveBeenCalled();
  });

  it('decodes a code written as a phrase', () => {
    openPage('https://game.example.com/#join=pick%20a%20phrase');
    takeInviteJoinCode();
    expect(rememberedJoinCode()).toBe('pick a phrase');
  });

  it('a room invite opens the Online panel on that room and never carries the join code', () => {
    rememberJoinCode('BOLT-TEST-CODE');
    openPage('https://game.example.com/play/?quick=1&server=wss%3A%2F%2Fx#settings');
    expect(roomInviteLink('K7 QF')).toBe('https://game.example.com/play/?online=1&room=K7%20QF');
    expect(roomInviteLink('K7QF')).not.toMatch(/TEST-CODE|join/i);
  });

  it('issue #29: with the host\'s "include join code" on, the code rides in the fragment, and a new browser takes it from there', () => {
    openPage('https://game.example.com/#/lobby/K7QF');
    const link = roomInviteLink('K7QF', 'pick a phrase');
    expect(link).toBe('https://game.example.com/?online=1&room=K7QF#join=pick%20a%20phrase');
    // the part a server, a log or a Referer can see has no code in it
    expect(link.split('#')[0]).not.toMatch(/pick|phrase|join/i);
    expect(roomInviteLink('K7QF', '')).toBe('https://game.example.com/?online=1&room=K7QF');
    store.clear();
    openPage(link);
    takeInviteJoinCode();
    expect(rememberedJoinCode()).toBe('pick a phrase');
    expect(shown).toBe('https://game.example.com/?online=1&room=K7QF');
  });

  it('an empty #join= keeps the code already remembered', () => {
    rememberJoinCode('OLD-CODE');
    openPage('https://game.example.com/#join=');
    takeInviteJoinCode();
    expect(rememberedJoinCode()).toBe('OLD-CODE');
    expect(shown).toBe('https://game.example.com/');
  });
});
