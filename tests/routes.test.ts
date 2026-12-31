// Issue #29: the URL route table (hash <-> screen) and what the browser's Back does on each screen.

import { describe, expect, it } from 'vitest';
import { backAction, parseRoute, routeHash, screenRoute, type BackFacts, type ScreenFacts } from '../src/client/ui/nav/routes';

describe('route table (issue #29)', () => {
  it('reads the garage, its screens, PLAY, the Online panel and a lobby from the hash', () => {
    expect(parseRoute('#/garage')).toEqual({ kind: 'garage', screen: 'hub' });
    expect(parseRoute('#/garage/store')).toEqual({ kind: 'garage', screen: 'store' });
    expect(parseRoute('#/play')).toEqual({ kind: 'play' });
    expect(parseRoute('#/online')).toEqual({ kind: 'online' });
    expect(parseRoute('#/lobby/ab12')).toEqual({ kind: 'lobby', room: 'AB12' });
    expect(parseRoute('#/battle')).toEqual({ kind: 'battle' });
    expect(parseRoute('#/results')).toEqual({ kind: 'results' });
  });

  it('takes anything else as the garage (no hash, an invite fragment, an unknown screen or page)', () => {
    for (const h of ['', '#', '#/', '#join=BOLT-1234', '#/garage/nope', '#/elsewhere', '#/lobby/', '#/lobby/<script>']) expect(parseRoute(h), h).toEqual({ kind: 'garage', screen: 'hub' });
  });

  it('writes each route back to the hash it was read from', () => {
    for (const h of ['#/garage', '#/garage/workbench', '#/play', '#/online', '#/lobby/QX7K', '#/battle', '#/results']) expect(routeHash(parseRoute(h))).toBe(h);
  });

  it('names the screen that is up: the battle over everything, then the lobby, the Online panel, PLAY, the garage screen', () => {
    const garage: ScreenFacts = { state: 'garage', garageScreen: 'store', playOpen: false, online: 'closed', room: null };
    expect(screenRoute(garage)).toEqual({ kind: 'garage', screen: 'store' });
    expect(screenRoute({ ...garage, playOpen: true })).toEqual({ kind: 'play' });
    expect(screenRoute({ ...garage, playOpen: true, online: 'browser' })).toEqual({ kind: 'online' });
    expect(screenRoute({ ...garage, online: 'connect' })).toEqual({ kind: 'online' });
    expect(screenRoute({ ...garage, online: 'lobby', room: 'QX7K' })).toEqual({ kind: 'lobby', room: 'QX7K' });
    // seated with the panel closed (Back to garage keeps the seat): the garage
    expect(screenRoute({ ...garage, online: 'closed', room: 'QX7K' })).toEqual({ kind: 'garage', screen: 'store' });
    expect(screenRoute({ ...garage, state: 'loading' })).toEqual({ kind: 'battle' });
    expect(screenRoute({ ...garage, state: 'match', online: 'lobby', room: 'QX7K' })).toEqual({ kind: 'battle' });
    expect(screenRoute({ ...garage, state: 'results' })).toEqual({ kind: 'results' });
  });
});

describe('the Back button (issue #29)', () => {
  const at = (o: Partial<BackFacts>): BackFacts => ({ state: 'garage', paused: false, settingsOpen: false, online: 'closed', host: false, leaveArmed: false, ...o });

  it('never takes a player out of a battle: it opens the Esc menu, and an open menu stays open', () => {
    expect(backAction(at({ state: 'match' }))).toBe('escMenu');
    expect(backAction(at({ state: 'match', paused: true }))).toBe('escMenu');
    expect(backAction(at({ state: 'match', online: 'lobby', host: true }))).toBe('escMenu');
  });

  it('closes Settings over the Esc menu, like Esc', () => {
    expect(backAction(at({ state: 'match', paused: true, settingsOpen: true }))).toBe('escape');
  });

  it('does nothing while a battle loads', () => {
    expect(backAction(at({ state: 'loading' }))).toBe('ignore');
  });

  it('leaves a lobby; the host is asked first and leaves on the second Back', () => {
    expect(backAction(at({ online: 'lobby' }))).toBe('leaveLobby');
    expect(backAction(at({ online: 'lobby', host: true }))).toBe('confirmLeave');
    expect(backAction(at({ online: 'lobby', host: true, leaveArmed: true }))).toBe('leaveLobby');
  });

  it('is Esc everywhere else: the top overlay closes first, a garage screen goes to the hub, the results take the way out', () => {
    for (const f of [at({}), at({ online: 'browser' }), at({ online: 'connect' }), at({ settingsOpen: true }), at({ state: 'results' })]) expect(backAction(f), JSON.stringify(f)).toBe('escape');
  });
});
