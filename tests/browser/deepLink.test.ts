// Typechecked with the browser config (tsconfig.json: DOM types); runs in vitest's node environment with stubs.
// Issue #29: the page's deep link (?online=1, ?lobby=quick, ?room=CODE, ?party=CODE, #/lobby/CODE)
// is read once at startup and taken out of the address bar, so a reload or a shared address does
// not follow it again; everything else in the address stays.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { bootDeepLink, takeDeepLink } from '../../src/client/net/deepLink';

let shown: string;

function openPage(href: string): void {
  shown = href;
  const replaceState = vi.fn((_state: unknown, _title: string, url: string) => (shown = new URL(url, shown).href));
  vi.stubGlobal('window', { location: new URL(href), history: { replaceState, state: { by: 3 } } });
}

afterEach(() => vi.unstubAllGlobals());

describe('takeDeepLink (issue #29)', () => {
  it('keeps ?online, ?lobby, ?room and ?party for the page and removes them from the address', () => {
    openPage('https://game.example/?online=1&lobby=quick&name=Alpha&room=ab12&party=k7qz2a&server=wss%3A%2F%2Fx');
    takeDeepLink();
    expect(bootDeepLink()).toEqual({ online: true, lobby: 'quick', room: 'ab12', party: 'k7qz2a' });
    expect(shown).toBe('https://game.example/?name=Alpha&server=wss%3A%2F%2Fx');
  });

  it('takes a #/lobby/CODE address as an invite to that room', () => {
    openPage('https://game.example/#/lobby/ab12');
    takeDeepLink();
    expect(bootDeepLink()).toEqual({ online: false, lobby: null, room: 'AB12', party: null });
    openPage('https://game.example/#/online');
    takeDeepLink();
    expect(bootDeepLink()).toEqual({ online: true, lobby: null, room: null, party: null });
  });

  it('leaves an address without a deep link alone', () => {
    openPage('https://game.example/?name=Alpha#/garage/store');
    takeDeepLink();
    expect(bootDeepLink()).toEqual({ online: false, lobby: null, room: null, party: null });
    expect(shown).toBe('https://game.example/?name=Alpha#/garage/store');
  });
});
