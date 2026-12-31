// Typechecked with the browser config (tsconfig.json: DOM types); runs in vitest's node environment with stubs.
// How the page finds its game server (src/client/net/NetClient.ts): /config.json retries,
// the page's own server beating a remembered address, and a join code typed into the Server field.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  defaultServerAddress,
  fetchServerConfig,
  looksLikeJoinCode,
  resetServerConfigForTests,
  serverConfigUnknown,
  type ServerConfig,
} from '../../src/client/net/NetClient';

const CFG_BODY = { boltyard: 1, ws: '/ws', joinCode: true, accounts: true, feedback: true };

function okJson(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
}

let store: Map<string, string>;

beforeEach(() => {
  vi.useFakeTimers();
  store = new Map();
  vi.stubGlobal('window', {
    location: new URL('http://203.0.113.10:8080/'),
    setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms),
    clearTimeout: (t: ReturnType<typeof setTimeout>) => clearTimeout(t),
  });
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  });
  resetServerConfigForTests();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('fetchServerConfig', () => {
  it('retries after a failed request and returns the config', async () => {
    const fetchMock = vi.fn().mockRejectedValueOnce(new TypeError('network')).mockResolvedValueOnce(okJson(CFG_BODY));
    vi.stubGlobal('fetch', fetchMock);
    const p = fetchServerConfig();
    await vi.advanceTimersByTimeAsync(1000);
    await expect(p).resolves.toEqual({ ws: '/ws', joinCode: true, accounts: true, errors: false, feedback: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(serverConfigUnknown()).toBe(false);
  });

  it('a slow answer is waited for (well past the old 1.5 s limit)', async () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((res) => setTimeout(() => res(okJson(CFG_BODY)), 4000))));
    const p = fetchServerConfig();
    await vi.advanceTimersByTimeAsync(4000);
    await expect(p).resolves.not.toBeNull();
  });

  it('when every attempt fails the null is not kept: the next call asks again', async () => {
    const fetchMock = vi.fn().mockRejectedValue(new TypeError('network'));
    vi.stubGlobal('fetch', fetchMock);
    const p = fetchServerConfig();
    await vi.advanceTimersByTimeAsync(5000);
    await expect(p).resolves.toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(serverConfigUnknown()).toBe(true);

    fetchMock.mockReset().mockResolvedValue(okJson(CFG_BODY));
    await expect(fetchServerConfig()).resolves.not.toBeNull();
    expect(serverConfigUnknown()).toBe(false);
  });

  it('a definite "no server here" is kept and not retried', async () => {
    const fetchMock = vi.fn().mockResolvedValue(okJson({ boltyard: 1, ws: null }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(fetchServerConfig()).resolves.toBeNull();
    await expect(fetchServerConfig()).resolves.toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(serverConfigUnknown()).toBe(false);
  });
});

describe('defaultServerAddress', () => {
  const cfg: ServerConfig = { ws: '/ws', joinCode: true, accounts: true };

  it("the page's own server beats a remembered (mistyped) address", () => {
    store.set('boltyard.server', 'ws://bolt-test-code:8787');
    expect(defaultServerAddress(cfg)).toBe('ws://203.0.113.10:8080/ws');
  });

  it('without a server next to the page the remembered address is used', () => {
    store.set('boltyard.server', 'ws://192.168.1.20:8787');
    expect(defaultServerAddress(null)).toBe('ws://192.168.1.20:8787');
  });
});

describe('looksLikeJoinCode', () => {
  it.each(['BOLT-TEST-CODE', 'bolt-test-code', 'pick-a-phrase', 'two words'])('%s is a join code', (s) => {
    expect(looksLikeJoinCode(s)).toBe(true);
  });
  it.each(['ws://bolt-test-code:8787', '203.0.113.10:8080', 'localhost', 'gamepc', 'my-pc.lan', 'ws://my-pc:8787', ''])('%s is an address', (s) => {
    expect(looksLikeJoinCode(s)).toBe(false);
  });
});
