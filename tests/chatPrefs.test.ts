// Issue #38 in the browser: who you muted or blocked and your chat setting decide which chat
// lines, pings and lobbies you see (src/client/profile/chatPrefs.ts). Pure; stored per device in
// the profile's settings, so it survives a reload.

import { describe, expect, it } from 'vitest';
import { canChat, hideLobby, normalizeChatPrefs, showCallout, showChatLine, toggleBlock, toggleMute, type ChatPrefs } from '../src/client/profile/chatPrefs';
import { defaultSettings, normalizeSettings } from '../src/client/profile/model';

const prefs = (p: Partial<ChatPrefs> = {}): ChatPrefs => ({ chat: 'on', muted: [], blocked: [], ...p });

describe('mute and block (#38)', () => {
  it('a muted pilot\'s chat lines and pings are hidden, in any casing; others still show', () => {
    const p = prefs({ muted: toggleMute([], 'Mallory') });
    expect(showChatLine(p, { from: 'Mallory', teamOnly: false })).toBe(false);
    expect(showChatLine(p, { from: 'MALLORY', teamOnly: true })).toBe(false);
    expect(showChatLine(p, { from: 'Alice', teamOnly: false })).toBe(true);
    expect(showCallout(p, 'mallory')).toBe(false);
    expect(showCallout(p, 'Alice')).toBe(true);
    // system lines (no sender) always show
    expect(showChatLine(p, { from: null, teamOnly: false })).toBe(true);
  });

  it('muting again unmutes', () => {
    const once = toggleMute([], 'Mallory');
    expect(once).toEqual(['mallory']);
    expect(toggleMute(once, 'MALLORY')).toEqual([]);
  });

  it('a blocked pilot is muted too, and their custom lobbies are hidden from the list', () => {
    const p = prefs({ blocked: toggleBlock([], 'Mallory') });
    expect(showChatLine(p, { from: 'Mallory', teamOnly: false })).toBe(false);
    expect(showCallout(p, 'Mallory')).toBe(false);
    expect(hideLobby(p, { kind: 'custom', host: 'mallory' })).toBe(true);
    expect(hideLobby(p, { kind: 'custom', host: 'Alice' })).toBe(false);
    expect(hideLobby(p, { kind: 'quick', host: 'Mallory' })).toBe(false);
    expect(hideLobby(p, { kind: 'custom' })).toBe(false);
  });
});

describe('the chat setting (#38)', () => {
  it('on shows everything, team only hides all-chat, off hides every line from players', () => {
    const all = { from: 'Alice', teamOnly: false };
    const team = { from: 'Alice', teamOnly: true };
    expect([showChatLine(prefs({ chat: 'on' }), all), showChatLine(prefs({ chat: 'on' }), team)]).toEqual([true, true]);
    expect([showChatLine(prefs({ chat: 'team' }), all), showChatLine(prefs({ chat: 'team' }), team)]).toEqual([false, true]);
    expect([showChatLine(prefs({ chat: 'off' }), all), showChatLine(prefs({ chat: 'off' }), team)]).toEqual([false, false]);
    expect(showChatLine(prefs({ chat: 'off' }), { from: null, teamOnly: false })).toBe(true);
  });

  it('the chat line can be opened unless chat is off here or on the server', () => {
    expect(canChat(prefs({ chat: 'on' }), true)).toBe(true);
    expect(canChat(prefs({ chat: 'team' }), true)).toBe(true);
    expect(canChat(prefs({ chat: 'off' }), true)).toBe(false);
    expect(canChat(prefs({ chat: 'on' }), false)).toBe(false);
  });
});

describe('stored with the settings (#38)', () => {
  it('defaults: chat on, nobody muted or blocked; a stored choice survives a reload', () => {
    expect(normalizeChatPrefs(defaultSettings())).toEqual({ chat: 'on', muted: [], blocked: [] });
    const saved = JSON.parse(JSON.stringify({ ...defaultSettings(), chat: 'team', muted: ['mallory'], blocked: ['eve'] })) as unknown;
    expect(normalizeChatPrefs(normalizeSettings(saved))).toEqual({ chat: 'team', muted: ['mallory'], blocked: ['eve'] });
  });

  it('a damaged stored value is repaired', () => {
    const s = normalizeSettings({ chat: 'loud', muted: 'mallory', blocked: [1, 'Eve', 'eve'] });
    expect(normalizeChatPrefs(s)).toEqual({ chat: 'on', muted: [], blocked: ['eve'] });
  });
});
