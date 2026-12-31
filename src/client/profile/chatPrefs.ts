// Who you muted or blocked, and your chat setting (issue #38): what decides which chat lines,
// teammates' pings and custom lobbies this browser shows. Pure; the values live in the profile's
// settings, which stay on this device (they are not part of an account's synced progress), so
// they survive a reload and never reach the server or the other players.
//
//   Mute   hides that pilot's chat lines and pings.
//   Block  mutes them and hides the custom lobbies they host from your lobby list.
//   Chat   on / team only / off (Settings): off hides every player line and the chat input.
// Pilots are matched by name in any casing or width (names are what chat and pings carry).

import { pilotKey } from '../../shared/net/protocol';

export type ChatMode = 'on' | 'team' | 'off';
export const CHAT_MODES: readonly ChatMode[] = ['on', 'team', 'off'];
export const CHAT_MODE_LABELS: Record<ChatMode, string> = { on: 'On', team: 'Team only', off: 'Off' };
/** At most this many names in each list. */
export const MAX_MUTED = 200;

export interface ChatPrefs {
  chat: ChatMode;
  /** Pilot keys (muteKey). */
  muted: string[];
  blocked: string[];
}

/** The key a pilot name is muted under: any casing or width (the server's key for reports and bans too). */
export const muteKey = pilotKey;

/** A stored chat mode, repaired. */
export function cleanChatMode(v: unknown): ChatMode {
  return (CHAT_MODES as readonly unknown[]).includes(v) ? (v as ChatMode) : 'on';
}

/** A stored name list, repaired: strings only, keyed, no repeats, capped. */
export function cleanNameList(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const x of v) {
    if (typeof x !== 'string') continue;
    const k = muteKey(x).slice(0, 40);
    if (k && !out.includes(k)) out.push(k);
  }
  return out.slice(-MAX_MUTED);
}

/** The chat preferences out of the settings (repaired). */
export function normalizeChatPrefs(s: { chat?: unknown; muted?: unknown; blocked?: unknown }): ChatPrefs {
  return { chat: cleanChatMode(s.chat), muted: cleanNameList(s.muted), blocked: cleanNameList(s.blocked) };
}

function toggle(list: readonly string[], name: string): string[] {
  const k = muteKey(name);
  if (!k) return [...list];
  return list.includes(k) ? list.filter((x) => x !== k) : cleanNameList([...list, k]);
}

/** Mute a pilot, or unmute one already muted. */
export const toggleMute = toggle;
/** Block a pilot, or unblock one already blocked. */
export const toggleBlock = toggle;

/** Whether this pilot is muted (or blocked). */
export function isMuted(p: ChatPrefs, name: string): boolean {
  const k = muteKey(name);
  return p.muted.includes(k) || p.blocked.includes(k);
}

export function isBlocked(p: ChatPrefs, name: string): boolean {
  return p.blocked.includes(muteKey(name));
}

/** Whether a chat line is shown. `from` null = a system line, always shown. */
export function showChatLine(p: ChatPrefs, line: { from: string | null; teamOnly: boolean }): boolean {
  if (line.from === null) return true;
  if (p.chat === 'off' || (p.chat === 'team' && !line.teamOnly)) return false;
  return !isMuted(p, line.from);
}

/** Whether a teammate's ping (callout) by this pilot is shown. */
export function showCallout(p: ChatPrefs, byName: string): boolean {
  return !isMuted(p, byName);
}

/** Whether a room is left out of the lobby list: a custom lobby hosted by someone you blocked. */
export function hideLobby(p: ChatPrefs, room: { kind: string; host?: string }): boolean {
  return room.kind === 'custom' && room.host !== undefined && isBlocked(p, room.host);
}

/** Whether the chat input may open: not when chat is off here (Settings) or on the server (CHAT=off). */
export function canChat(p: ChatPrefs, serverChat: boolean): boolean {
  return serverChat && p.chat !== 'off';
}
