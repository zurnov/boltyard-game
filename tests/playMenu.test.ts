// Issue #18: the PLAY menu that replaces the BATTLE button. The model decides, from what the
// page knows (is there a game server to play on, which deep link the page was opened with),
// which tiles the menu shows, which one is the default, and what each one does.

import { describe, expect, it } from 'vitest';
import { deepLinkIntent, onlineIntro, onlineLinkIntent, playMenu, RANDOM, resolvePractice, type PlayMenuInput, type PracticeChoice } from '../src/client/ui/play/playMenu';
import { BATTLE_MAP_IDS, getMap, hasMap } from '../src/shared/maps';
import { BATTLE_MODE_IDS, modeFitsMap } from '../src/sim/modes';

const input = (o: Partial<PlayMenuInput> = {}): PlayMenuInput => ({ server: 'own', deepLink: { lobby: null, room: null }, ...o });
const entry = (m: ReturnType<typeof playMenu>, id: string) => m.entries.find((e) => e.id === id)!;

describe('the PLAY menu', () => {
  it('on a page with its own game server: Quick match, Lobbies, Practice vs bots and Test Yard, with Quick match the default', () => {
    const m = playMenu(input());
    expect(m.entries.map((e) => e.id)).toEqual(['quick', 'lobbies', 'practice', 'testyard']);
    expect(m.defaultId).toBe('quick');
    expect(entry(m, 'quick').enabled).toBe(true);
    expect(entry(m, 'quick').action).toEqual({ kind: 'online', intent: { kind: 'quick' } });
  });

  it('with no game server (development, play:stable): Quick match is greyed out with the reason and Practice is the default', () => {
    const m = playMenu(input({ server: 'none' }));
    expect(entry(m, 'quick').enabled).toBe(false);
    expect(entry(m, 'quick').reason).toMatch(/no game server/i);
    expect(m.defaultId).toBe('practice');
    // Lobbies still opens the panel, where a server address can be typed in.
    expect(entry(m, 'lobbies').enabled).toBe(true);
  });

  it('a server named with ?server= is played on like the page\'s own', () => {
    const m = playMenu(input({ server: 'named' }));
    expect(entry(m, 'quick').enabled).toBe(true);
    expect(m.defaultId).toBe('quick');
  });

  it('while the page is still asking for its server, and when it got no answer, the reason says so', () => {
    const checking = playMenu(input({ server: 'checking' }));
    expect(entry(checking, 'quick').enabled).toBe(false);
    expect(entry(checking, 'quick').reason).toMatch(/looking for/i);
    const failed = playMenu(input({ server: 'failed' }));
    expect(entry(failed, 'quick').enabled).toBe(false);
    expect(entry(failed, 'quick').reason).toMatch(/could not reach/i);
    expect(failed.defaultId).toBe('practice');
  });

  it('an invite link (?room=CODE) makes Lobbies the default, and Lobbies joins that room', () => {
    const m = playMenu(input({ deepLink: { lobby: null, room: ' ab12 ' } }));
    expect(m.defaultId).toBe('lobbies');
    expect(entry(m, 'lobbies').action).toEqual({ kind: 'online', intent: { kind: 'join', room: 'AB12' } });
    // Even on a page with no server of its own: the panel asks for the address first.
    expect(playMenu(input({ server: 'none', deepLink: { lobby: null, room: 'AB12' } })).defaultId).toBe('lobbies');
  });

  it('?lobby=quick makes Quick match the default where it can be played, and changes nothing where it cannot', () => {
    expect(playMenu(input({ server: 'named', deepLink: { lobby: 'quick', room: null } })).defaultId).toBe('quick');
    expect(playMenu(input({ server: 'none', deepLink: { lobby: 'quick', room: null } })).defaultId).toBe('practice');
  });

  it('without a deep link, Lobbies opens the lobby browser', () => {
    expect(entry(playMenu(input()), 'lobbies').action).toEqual({ kind: 'online', intent: { kind: 'browse' } });
  });

  it('no tile mentions the home network', () => {
    for (const server of ['own', 'named', 'checking', 'none', 'failed'] as const) {
      for (const e of playMenu(input({ server })).entries) expect(`${e.title} ${e.detail} ${e.reason ?? ''}`, `${server}/${e.id}`).not.toMatch(/home network/i);
    }
  });
});

describe("the Play panel's live line (issue #82)", () => {
  const fri = { start: Date.UTC(2026, 10, 20, 18, 0), end: Date.UTC(2026, 10, 20, 21, 0) };
  const counts = { online: 3, lobby: 0, battle: 0, lobbies: 1 };

  it('shows how many pilots are on, from the server\'s counts; nothing before they come or without a server', () => {
    expect(playMenu(input({ live: { counts, playNight: null, now: 0 } })).live).toEqual(['3 pilots online · 1 lobby open']);
    expect(playMenu(input()).live).toEqual([]);
    expect(playMenu(input({ server: 'none', live: { counts, playNight: null, now: 0 } })).live).toEqual([]);
  });

  it('adds the next play night when the server has one, and during one says quick play waits longer', () => {
    const before = playMenu(input({ live: { counts, playNight: fri, now: Date.UTC(2026, 10, 16, 12, 0) } }));
    expect(before.live).toHaveLength(2);
    expect(before.live[1]).toMatch(/^Next play night: /);
    expect(entry(before, 'quick').detail).toMatch(/about 20 s/);
    const during = playMenu(input({ live: { counts, playNight: fri, now: Date.UTC(2026, 10, 20, 19, 0) } }));
    expect(during.live[1]).toMatch(/^Play night on now/);
    expect(entry(during, 'quick').detail).toMatch(/up to 60 s/);
  });
});

describe('the deep link as an online intent', () => {
  it('?room=CODE joins that room (trimmed, upper case), ?lobby=quick joins quick play, and the room wins', () => {
    expect(deepLinkIntent({ lobby: null, room: ' ab12 ' })).toEqual({ kind: 'join', room: 'AB12' });
    expect(deepLinkIntent({ lobby: 'quick', room: null })).toEqual({ kind: 'quick' });
    expect(deepLinkIntent({ lobby: 'quick', room: 'AB12' })).toEqual({ kind: 'join', room: 'AB12' });
  });

  it('?party=CODE (issue #120) is a party intent: the code trimmed and in upper case; a room link still wins', () => {
    expect(deepLinkIntent({ lobby: null, room: null, party: ' k7qz2a ' })).toEqual({ kind: 'party', code: 'K7QZ2A' });
    expect(deepLinkIntent({ lobby: 'quick', room: null, party: 'K7QZ2A' })).toEqual({ kind: 'party', code: 'K7QZ2A' });
    expect(deepLinkIntent({ lobby: null, room: 'AB12', party: 'K7QZ2A' })).toEqual({ kind: 'join', room: 'AB12' });
    expect(deepLinkIntent({ lobby: null, room: null, party: '   ' })).toBeNull();
  });

  it('the online panel ignores a party link: it follows ?lobby= and ?room= alone', () => {
    expect(onlineLinkIntent({ lobby: null, room: null, party: 'K7QZ2A' })).toBeNull();
    expect(onlineLinkIntent({ lobby: 'quick', room: null, party: 'K7QZ2A' })).toEqual({ kind: 'quick' });
    expect(onlineLinkIntent({ lobby: null, room: 'ab12', party: 'K7QZ2A' })).toEqual({ kind: 'join', room: 'AB12' });
  });

  it('a party link changes no PLAY tile', () => {
    const m = playMenu(input({ deepLink: { lobby: null, room: null, party: 'K7QZ2A' } }));
    expect(m.defaultId).toBe('quick');
    expect(entry(m, 'lobbies').action).toEqual({ kind: 'online', intent: { kind: 'browse' } });
  });

  it('no link, or one the game does not know, is no intent', () => {
    expect(deepLinkIntent({ lobby: null, room: null })).toBeNull();
    expect(deepLinkIntent({ lobby: 'custom', room: '  ' })).toBeNull();
  });
});

describe('Practice vs bots', () => {
  const rotation = BATTLE_MAP_IDS.filter(hasMap);
  const random = (v: number) => () => v;
  const base: PracticeChoice = { mode: RANDOM, map: RANDOM, team: RANDOM, teamSize: 5, difficulty: 'normal' };

  it('Random mode and map (the default) is the old BATTLE button: a battle mode on a rotation map it fits', () => {
    for (const v of [0, 0.3, 0.6, 0.99]) {
      const c = resolvePractice(base, random(v));
      expect(BATTLE_MODE_IDS as readonly string[], `${v}`).toContain(c.mode);
      expect(rotation as readonly string[], `${v}`).toContain(c.map);
      expect(modeFitsMap(c.mode, getMap(c.map)), `${c.mode} on ${c.map}`).toBe(true);
      expect(c.teamSize).toBe(5);
      expect(c.difficulty).toBe('normal');
    }
  });

  it('a Random team is red or blue, half each', () => {
    expect(resolvePractice(base, random(0.1)).team).toBe('red');
    expect(resolvePractice(base, random(0.9)).team).toBe('blue');
    expect(resolvePractice({ ...base, team: 'blue' }, random(0.1)).team).toBe('blue');
  });

  it('a chosen mode with a Random map gets a rotation map that mode fits', () => {
    for (const v of [0, 0.5, 0.99]) {
      const c = resolvePractice({ ...base, mode: 'hold' }, random(v));
      expect(c.mode).toBe('hold');
      expect(modeFitsMap('hold', getMap(c.map)), c.map).toBe(true);
    }
  });

  it('a chosen map with a Random mode keeps the map and picks a battle mode that fits it', () => {
    const c = resolvePractice({ ...base, map: 'testyard' }, random(0.99));
    expect(c.map).toBe('testyard');
    expect(BATTLE_MODE_IDS as readonly string[]).toContain(c.mode);
    expect(modeFitsMap(c.mode, getMap('testyard'))).toBe(true);
  });

  it('chosen mode, map and team are played as chosen (the old Custom battle)', () => {
    expect(resolvePractice({ mode: 'bombs', map: 'gulch2', team: 'red', teamSize: 2, difficulty: 'hard' }, random(0.7))).toEqual({ mode: 'bombs', map: 'gulch2', team: 'red', teamSize: 2, difficulty: 'hard' });
  });
});

describe('the online panel\'s introduction', () => {
  it('on a page with its own server, speaks of this site\'s server', () => {
    expect(onlineIntro(true, 'boltyard.example.com')).toMatch(/this site's/i);
    expect(onlineIntro(true, '192.168.1.20')).toMatch(/this site's/i);
  });

  it('mentions the home network only on a page served from this computer or a home-network address', () => {
    for (const host of ['localhost', '127.0.0.1', '192.168.1.20', '10.0.0.5', 'gamepc.local']) expect(onlineIntro(false, host), host).toMatch(/home network/i);
    for (const host of ['boltyard.example.com', '203.0.113.7']) {
      expect(onlineIntro(false, host), host).not.toMatch(/home network/i);
      expect(onlineIntro(true, host), host).not.toMatch(/home network/i);
    }
  });
});
