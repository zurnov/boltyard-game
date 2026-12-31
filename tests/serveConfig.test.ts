// Issue #41, the server side of "HTTPS and WSS only": where the production server listens and
// which pages may open its game socket, as read from the environment (server/serveConfig.ts).
// Behind the Cloudflare Tunnel the server listens on 127.0.0.1 only and admits the game
// domain's https page only; the old direct plain-HTTP address is closed.

import { describe, expect, it } from 'vitest';
import { originAllowed, parseServeConfig, roomWorkersAllowed, serveConfigWarnings } from '../server/serveConfig';

const DIRS = { staticDir: '/srv/dist', dataDir: '/srv/data' };

describe('serve config: where the server listens', () => {
  it('listens on every interface unless HOST says otherwise (the container needs 0.0.0.0)', () => {
    expect(parseServeConfig({}, DIRS).host).toBe('0.0.0.0');
  });

  it('HOST=127.0.0.1 keeps the server off the network: only the tunnel on this machine reaches it', () => {
    expect(parseServeConfig({ HOST: '127.0.0.1' }, DIRS).host).toBe('127.0.0.1');
    expect(parseServeConfig({ HOST: ' 127.0.0.1 ' }, DIRS).host).toBe('127.0.0.1');
  });
});

describe('serve config: PLAY_NIGHTS and LOBBY_WEBHOOK_URL (issue #82)', () => {
  it('both off when unset, with nothing to warn about', () => {
    const c = parseServeConfig({}, DIRS);
    expect(c.playNights).toBeNull();
    expect(c.lobbyWebhookUrl).toBeUndefined();
    expect(serveConfigWarnings(c)).toEqual([]);
  });

  it('reads the owner\'s play night and an https webhook', () => {
    const c = parseServeConfig({ PLAY_NIGHTS: 'Fri 20:00-23:00 Europe/Sofia', LOBBY_WEBHOOK_URL: ' https://discord.com/api/webhooks/1/abc ' }, DIRS);
    expect(c.playNights).toEqual([{ day: 5, start: 1200, end: 1380, zone: 'Europe/Sofia' }]);
    expect(c.lobbyWebhookUrl).toBe('https://discord.com/api/webhooks/1/abc');
    expect(serveConfigWarnings(c)).toEqual([]);
  });

  it('a PLAY_NIGHTS it cannot read, or a webhook that is not https, is off and warned about (the warning never shows the address)', () => {
    const c = parseServeConfig({ PLAY_NIGHTS: 'Fri 8pm Europe/Sofia', LOBBY_WEBHOOK_URL: 'http://hooks.example.com/secret-token' }, DIRS);
    expect(c.playNights).toBeNull();
    expect(c.lobbyWebhookUrl).toBeUndefined();
    const w = serveConfigWarnings(c).join('\n');
    expect(w).toMatch(/PLAY_NIGHTS/);
    expect(w).toMatch(/LOBBY_WEBHOOK_URL/);
    expect(w).not.toMatch(/secret-token/);
  });
});

describe('serve config: ACCOUNTS_REQUIRED (issue #31)', () => {
  it('guests may play unless ACCOUNTS_REQUIRED is 1 or true', () => {
    expect(parseServeConfig({}, DIRS).accountsRequired).toBe(false);
    expect(parseServeConfig({ ACCOUNTS_REQUIRED: '0' }, DIRS).accountsRequired).toBe(false);
    expect(parseServeConfig({ ACCOUNTS_REQUIRED: '1' }, DIRS).accountsRequired).toBe(true);
    expect(parseServeConfig({ ACCOUNTS_REQUIRED: ' true ' }, DIRS).accountsRequired).toBe(true);
  });
});

describe('serve config: MATCH_DAYS (issue #39)', () => {
  it('finished online matches are kept 180 days unless MATCH_DAYS says otherwise (at least one)', () => {
    expect(parseServeConfig({}, DIRS).matchDays).toBe(180);
    expect(parseServeConfig({ MATCH_DAYS: '30' }, DIRS).matchDays).toBe(30);
    expect(parseServeConfig({ MATCH_DAYS: '0' }, DIRS).matchDays).toBe(1);
  });
});

describe('serve config: CHAT (issue #38)', () => {
  it('chat is on unless CHAT is off, 0 or false', () => {
    expect(parseServeConfig({}, DIRS).chatOff).toBe(false);
    expect(parseServeConfig({ CHAT: 'on' }, DIRS).chatOff).toBe(false);
    for (const v of ['off', 'OFF', ' 0 ', 'false']) expect(parseServeConfig({ CHAT: v }, DIRS).chatOff, v).toBe(true);
  });
});

describe('serve config: MAX_IDLE (issue #120)', () => {
  it('party sockets have their own cap, 60 by default, apart from MAX_CLIENTS; 0 turns parties off', () => {
    expect(parseServeConfig({}, DIRS)).toMatchObject({ maxIdle: 60, maxClients: 60 });
    expect(parseServeConfig({ MAX_IDLE: '10', MAX_CLIENTS: '8' }, DIRS)).toMatchObject({ maxIdle: 10, maxClients: 8 });
    expect(parseServeConfig({ MAX_IDLE: '0' }, DIRS).maxIdle).toBe(0);
    expect(parseServeConfig({ MAX_IDLE: 'lots' }, DIRS).maxIdle).toBe(60);
  });
});

describe('serve config: capacity (issues #54, #132)', () => {
  it('8 rooms and 60 players at most by default, and new rooms only while room ticks take at most 50% of the thread', () => {
    expect(parseServeConfig({}, DIRS)).toMatchObject({ maxRooms: 8, maxClients: 60, maxRoomLoad: 0.5 });
    expect(parseServeConfig({ MAX_ROOM_CPU: '35' }, DIRS).maxRoomLoad).toBe(0.35);
    expect(parseServeConfig({ MAX_ROOM_CPU: '0' }, DIRS).maxRoomLoad).toBe(0); // no CPU check: MAX_ROOMS alone
    expect(parseServeConfig({ MAX_ROOM_CPU: '250' }, DIRS).maxRoomLoad).toBe(1);
    expect(parseServeConfig({ MAX_ROOM_CPU: 'half' }, DIRS).maxRoomLoad).toBe(0.5);
  });
});

describe('serve config: room workers (issue #53)', () => {
  it('one worker core per core but one (the main thread keeps the sockets) by default; ROOM_WORKERS sets it, 0 = every room on the main thread', () => {
    expect(parseServeConfig({}, { ...DIRS, cores: 8 }).roomWorkers).toBe(7);
    expect(parseServeConfig({}, { ...DIRS, cores: 1 }).roomWorkers).toBe(0);
    expect(parseServeConfig({ ROOM_WORKERS: '0' }, { ...DIRS, cores: 8 }).roomWorkers).toBe(0);
    expect(parseServeConfig({ ROOM_WORKERS: '3' }, { ...DIRS, cores: 8 }).roomWorkers).toBe(3);
    expect(parseServeConfig({ ROOM_WORKERS: 'many' }, { ...DIRS, cores: 4 }).roomWorkers).toBe(3);
    expect(parseServeConfig({ ROOM_WORKERS: '500' }, { ...DIRS, cores: 4 }).roomWorkers).toBe(64);
  });

  it('each room worker has a heap cap (256 MB, ROOM_WORKER_HEAP_MB): a runaway room ends alone instead of taking the machine', () => {
    expect(parseServeConfig({}, DIRS).roomWorkerHeapMb).toBe(256);
    expect(parseServeConfig({ ROOM_WORKER_HEAP_MB: '96' }, DIRS).roomWorkerHeapMb).toBe(96);
    expect(parseServeConfig({ ROOM_WORKER_HEAP_MB: '4' }, DIRS).roomWorkerHeapMb).toBe(32);
  });

  it('under node --permission without --allow-worker, matches run on the main thread and the log says why', () => {
    expect(roomWorkersAllowed(7, undefined)).toEqual({ workers: 7, note: null });
    expect(roomWorkersAllowed(7, { has: () => true })).toEqual({ workers: 7, note: null });
    const refused = roomWorkersAllowed(7, { has: (s) => s !== 'worker' });
    expect(refused.workers).toBe(0);
    expect(refused.note).toMatch(/--allow-worker/);
    expect(roomWorkersAllowed(0, { has: () => false })).toEqual({ workers: 0, note: null });
  });
});

describe('serve config: which pages may open the game socket', () => {
  const domainOnly = parseServeConfig({ ALLOWED_ORIGINS: 'https://game.example.com', TRUST_PROXY: '1' }, DIRS);

  it('reads ALLOWED_ORIGINS as a list of origins, whatever the spacing, case or trailing slash', () => {
    const c = parseServeConfig({ ALLOWED_ORIGINS: ' https://Game.Example.com/ ,http://localhost:5173,, ' }, DIRS);
    expect(c.allowedOrigins).toEqual(['https://game.example.com', 'http://localhost:5173']);
  });

  it('with the list down to the domain, only its https page gets in', () => {
    expect(originAllowed({ origin: 'https://game.example.com', host: 'game.example.com' }, domainOnly)).toBe(true);
    expect(originAllowed({ origin: 'https://GAME.example.com/', host: 'game.example.com' }, domainOnly)).toBe(true);
  });

  it('with the list down to the domain, the plain-HTTP page and the old direct address are refused', () => {
    expect(originAllowed({ origin: 'http://game.example.com', host: 'game.example.com' }, domainOnly)).toBe(false);
    expect(originAllowed({ origin: 'http://203.0.113.7:8080', host: '203.0.113.7:8080' }, domainOnly)).toBe(false);
    expect(originAllowed({ origin: 'https://evil.example.net', host: 'game.example.com' }, domainOnly)).toBe(false);
  });

  it('a request without an Origin (not a browser) is left to the other limits', () => {
    expect(originAllowed({ host: 'game.example.com' }, domainOnly)).toBe(true);
  });

  it('without a list, a page may connect to its own host (development, the container check)', () => {
    const open = parseServeConfig({}, DIRS);
    expect(originAllowed({ origin: 'http://localhost:4173', host: 'localhost:4173' }, open)).toBe(true);
    expect(originAllowed({ origin: 'http://other.test', host: 'localhost:4173' }, open)).toBe(false);
  });
});

describe('serve config: the start-up warnings about a plain path left open', () => {
  it('the closed setup (loopback, domain only, behind the tunnel) has nothing to warn about', () => {
    const c = parseServeConfig({ HOST: '127.0.0.1', ALLOWED_ORIGINS: 'https://game.example.com', TRUST_PROXY: '1' }, DIRS);
    expect(serveConfigWarnings(c)).toEqual([]);
  });

  it('warns about a plain-HTTP origin on the internet: codes and tokens would travel unencrypted', () => {
    const c = parseServeConfig({ HOST: '127.0.0.1', ALLOWED_ORIGINS: 'https://game.example.com,http://203.0.113.7:8080' }, DIRS);
    const w = serveConfigWarnings(c);
    expect(w).toHaveLength(1);
    expect(w[0]).toContain('http://203.0.113.7:8080');
  });

  it('plain-HTTP origins on this machine or the home network are development, not a warning', () => {
    const c = parseServeConfig({ ALLOWED_ORIGINS: 'http://localhost:5173,http://127.0.0.1:4173,http://192.168.1.20:8080,http://[::1]:8080' }, DIRS);
    expect(serveConfigWarnings(c)).toEqual([]);
  });

  it('warns when the proxy is trusted but the port is open to the network: anyone could fake their address', () => {
    const w = serveConfigWarnings(parseServeConfig({ HOST: '0.0.0.0', TRUST_PROXY: '1', ALLOWED_ORIGINS: 'https://game.example.com' }, DIRS));
    expect(w).toHaveLength(1);
    expect(w[0]).toContain('HOST=127.0.0.1');
    expect(serveConfigWarnings(parseServeConfig({ HOST: 'localhost', TRUST_PROXY: '1' }, DIRS))).toEqual([]);
    expect(serveConfigWarnings(parseServeConfig({ HOST: '::1', TRUST_PROXY: '1' }, DIRS))).toEqual([]);
  });
});
