// Typechecked with the browser config (tsconfig.json: DOM types); runs in vitest's node environment with stubs.
// Issue #31, the client side: the `hello` the Online panel sends carries the pilot account's
// session token in the message body — and only to the game server of the page's own origin,
// the one that issued it. Any other server address (typed under Advanced, or ?server=) gets no
// token, so a friend's server or a mistyped address never sees it.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { helloMessage, normaliseServerAddress, type ServerConfig } from '../../src/client/net/NetClient';
import { STARTER_LOADOUT, cloneLoadout } from '../../src/shared/loadout';
import { PROTOCOL_VERSION } from '../../src/shared/net/protocol';

const TOKEN = 'k3Yb5qv0p2c9yQx1-_ZtR8wLmN4aE7uJ0sH6dG2fB1c';
const withAccounts: ServerConfig = { ws: '/ws', joinCode: false, accounts: true };
const hello = () => ({ name: 'Wrench', loadout: cloneLoadout(STARTER_LOADOUT), level: 7, token: TOKEN });

beforeEach(() => {
  vi.stubGlobal('window', { location: new URL('https://game.example.com/') });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the session token in hello (issue #31)', () => {
  it("goes in the message body to the page's own game server, with the join code when there is one", () => {
    const url = normaliseServerAddress('', withAccounts);
    expect(url).toBe('wss://game.example.com/ws');
    expect(url).not.toContain(TOKEN);
    expect(helloMessage(hello(), { url, cfg: withAccounts, code: 'bolts' })).toMatchObject({ t: 'hello', v: PROTOCOL_VERSION, name: 'Wrench', level: 7, code: 'bolts', token: TOKEN });
    // the same server however the address is spelled
    expect(helloMessage(hello(), { url: 'wss://GAME.example.com/ws', cfg: withAccounts })).toHaveProperty('token', TOKEN);
  });

  it('is left out for any other server, and where the page has no accounts', () => {
    for (const url of ['wss://friend.example.net/ws', 'wss://game.example.com:8443/ws', 'wss://game.example.com/other', 'ws://192.168.1.20:8787']) {
      const m = helloMessage(hello(), { url, cfg: withAccounts });
      expect(m).not.toHaveProperty('token');
      expect(JSON.stringify(m)).not.toContain(TOKEN);
    }
    expect(helloMessage(hello(), { url: 'wss://game.example.com/ws', cfg: { ...withAccounts, accounts: false } })).not.toHaveProperty('token');
    expect(helloMessage(hello(), { url: 'wss://game.example.com/ws', cfg: null })).not.toHaveProperty('token');
  });

  it('a guest (no token) sends no token field, and no code field without a join code', () => {
    const { token: _drop, ...guest } = hello();
    const m = helloMessage(guest, { url: 'wss://game.example.com/ws', cfg: withAccounts });
    expect(m).not.toHaveProperty('token');
    expect(m).not.toHaveProperty('code');
  });
});

describe('the sim fingerprint in hello (issue #45)', () => {
  it('a built page sends the fingerprint of the rules it runs, to any server', () => {
    expect(helloMessage(hello(), { url: 'wss://game.example.com/ws', cfg: withAccounts, sim: '0123456789ab' })).toHaveProperty('sim', '0123456789ab');
    expect(helloMessage(hello(), { url: 'wss://friend.example.net/ws', cfg: null, sim: '0123456789ab' })).toHaveProperty('sim', '0123456789ab');
  });

  it('an unbuilt page (tests, the dev server) sends none', () => {
    expect(helloMessage(hello(), { url: 'wss://game.example.com/ws', cfg: withAccounts })).not.toHaveProperty('sim');
    expect(helloMessage(hello(), { url: 'wss://game.example.com/ws', cfg: withAccounts, sim: null })).not.toHaveProperty('sim');
  });
});
