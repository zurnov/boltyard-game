// The privacy notice and terms of play (issue #43): `/privacy` and `/terms` on the production
// server (server/serve.ts), readable without signing in and within its strict CSP (no
// scripts, one inline style block, nothing from other sites).
//
// Who runs the server and how to reach them come from the environment (OPERATOR_NAME,
// OPERATOR_CONTACT); nothing about the operator is written into the repository. When a value
// is unset the page says so ("Operator contact not configured") instead of inventing one.
// The operator can replace either text with DATA_DIR/privacy.md or DATA_DIR/terms.md (a small,
// safe subset of Markdown, read on every request). Placeholders fill in the live values:
// {{operator}}, {{contact}}, and on a line of their own {{stored}} (what is stored, field by
// field) and {{retention}} (how long each item is kept).
//
// The retention table is built from the settings the server runs with (TELEMETRY_DAYS, LOG_DAYS,
// …), so it cannot drift from them, and every period in it is enforced in code: telemetry
// (TelemetryLog.ts), the server log (ServerLog.ts), deleted accounts, unused sign-in tokens and
// the match history (accounts.ts). The field lists below are checked against what the server
// really stores (tests/legal.test.ts): a new telemetry, account or match history field fails the
// tests until it is described.

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DELETED_KEEP_DAYS, deletionLedgerDays, MAX_TOKENS, RENAME_EVERY_DAYS, TOKEN_IDLE_MS } from './accounts';
import { DECLINE_COOLDOWN_DAYS, REQUEST_EXPIRE_DAYS } from './friends';
import { DEFAULT_MATCH_DAYS, KEEP_PER_PILOT, RECENT_MATCHES } from './matchHistory';
import { PUBLIC_HISTORY_DELAY_MS } from './pilotPage';
import { PARTY_AWAY_GRACE_MS } from '../src/shared/net/party';
import { ADDRESS_HOLD_MS, REPORT_CHAT_LINES, REPORT_KEEP_DAYS } from './moderation';
import { FEEDBACK_MB } from './reports';

export interface LegalSettings {
  /** Who runs this server (OPERATOR_NAME); unset = "not configured". */
  operatorName?: string;
  /** How to reach them (OPERATOR_CONTACT): an e-mail address, a web address or plain text. */
  operatorContact?: string;
  /** Pilot accounts are on. */
  accounts: boolean;
  /** TELEMETRY_DAYS (0 = telemetry off) and TELEMETRY_MB. */
  telemetryDays: number;
  telemetryMB: number;
  /** LOG_DAYS and LOG_MB when the server writes its own rotated log (LOG_DIR); null = the host keeps the console output. */
  logDays: number | null;
  logMB: number | null;
  /** BACKUP_DAYS: how long backups of the account database keep copies (the server's own snapshots, issue #32); null = not stated. */
  backupDays: number | null;
  /** Reports and bans are kept (issue #38: DATA_DIR/moderation is writable). Unset = described as kept. */
  moderation?: boolean;
  /** CHAT=off: no chat at all (issue #38). */
  chatOff?: boolean;
  /** MATCH_DAYS: how long finished online matches are kept (issue #39; with accounts on). Unset = DEFAULT_MATCH_DAYS. */
  matchDays?: number;
  /** FEEDBACK_DAYS: how long feedback is kept (issue #46); 0 / unset = no feedback is kept. */
  feedbackDays?: number;
  /** LOBBY_WEBHOOK_URL is set (issue #82): lobby alerts are posted to an outside channel. */
  lobbyAlerts?: boolean;
}

export interface LegalPage {
  status: number;
  contentType: string;
  body: string;
}

// ------------------------------------------------------------------ what is stored

/** What each field a game may report in telemetry holds (server/telemetry.ts), per kind. */
export const TELEMETRY_FIELD_NOTES: Record<string, Record<string, string>> = {
  stats: {
    secs: 'length of the report window in seconds',
    frames: 'frames drawn',
    frameMs: 'frame times (median, 95th and 99th percentile, worst)',
    hitches: 'frames over 50 ms',
    rttMs: 'latest ping',
    rttMaxMs: 'highest ping',
    snapshots: 'game updates received',
    corrections: 'times the server moved your robot',
    underruns: 'times the game ran out of updates to show',
    unackedMax: 'inputs waiting for the server at most',
    bigCorrections: 'large corrections: their size, the inputs replayed and the distance to the nearest robot',
    stallsMs: 'pauses in the stream of game updates',
    tier: 'graphics quality level',
    renderScale: '3D resolution scale',
    gfx: 'a short code for the graphics settings in use',
  },
  err: {
    what: 'kind of error (error, rejected promise, lost graphics context)',
    message: 'error message',
    stack: 'error stack (where in the game code it happened)',
    state: 'screen the game was on',
    build: 'game version',
    agoSecs: 'how long before sending it happened',
    repeats: 'how many times the same error happened before it was sent',
  },
  client: {
    build: 'game version',
    ua: 'browser string (browser, its version and the operating system)',
    gpu: 'graphics card name',
    screen: 'window size and pixel ratio',
    cores: 'number of processor cores',
  },
};

/**
 * Issue #83: what the server logs about each robot when an online match ends (server/combatStats.ts
 * MatchRobotStat), for balancing the game. No pilot or robot names.
 */
export const MATCH_ROBOT_FIELD_NOTES: Record<string, string> = {
  seat: 'which robot in the match',
  team: 'its team',
  human: 'whether a player flew it (otherwise a bot did)',
  left: 'only for a player: that they left or lost the connection before the end',
  late: 'only for a player: that they took the robot over from a bot during the match',
  accounts: "only for signed-in pilots who flew it: their accounts' internal ids (so it is in your data download and your id goes when you delete the account)",
  result: 'win, loss or draw',
  rank: 'the robot\'s rank (how strong its parts are)',
  parts: 'the parts it was built from (frame, engine, shell, batteries, head, weapons and devices) and their upgrade levels, not its name or paint',
  dmg: 'damage it dealt',
  taken: 'damage it took',
  dmgBy: 'damage it dealt with each weapon and device',
  kills: 'robots it destroyed',
  deaths: 'times it was destroyed',
  assists: 'kills it helped with',
  shots: 'shots fired',
  hits: 'shots that hit',
  objectives: 'objective actions (battery deliveries, bomb plants and defuses…)',
  devices: 'how often it used each device',
  pickups: 'pick-ups it took',
};

/** What each field of a stored piece of feedback holds (server/reports.ts, issue #46). */
export const FEEDBACK_FIELD_NOTES: Record<string, string> = {
  t: 'when it was sent',
  text: 'what you wrote (at most 500 characters)',
  state: 'where you sent it from (the battle menu or the results)',
  mode: 'the game mode of the battle',
  map: 'the map of the battle',
  online: 'whether it was an online battle',
  build: 'game version',
  perf: 'only if you ticked the box: how the game ran at the end of your last battle (below)',
  account: "your pilot account's internal id, when you are signed in",
  pilot: 'your pilot name, when you are signed in',
};

/** The performance numbers attached to feedback when the player asks for it. */
export const FEEDBACK_PERF_FIELD_NOTES: Record<string, string> = {
  fps: 'frames per second',
  frameAvgMs: 'average frame time',
  frameWorstMs: 'worst frame time of the last 5 seconds',
  gpuMs: 'graphics card time per frame',
  cpuMs: 'processor time per frame',
  tier: 'graphics quality level',
  scale: '3D resolution scale',
  calls: 'draw calls per frame',
  triangles: 'triangles drawn per frame',
  gpu: 'graphics card name (as the browser reports it)',
  screen: 'window size and pixel ratio',
};

/** What each field of a stored pilot account record holds (server/accounts.ts AccountRecord). */
export const ACCOUNT_FIELD_NOTES: Record<string, string> = {
  v: 'record format version',
  id: 'random account id',
  name: 'your pilot name',
  codeSalt: 'random salt for the pilot code hash',
  codeHash: 'salted hash of your pilot code (the code itself is not stored)',
  tokens: 'signed-in devices (below)',
  rev: 'save counter',
  profile: 'your game progress: robots, parts, credits, level, missions, statistics, part mastery (battles fought and damage dealt with each part) (not your settings)',
  created: 'when the account was made',
  updated: 'when the progress was last saved',
  devices: 'for each browser tab that saved progress lately: a random id made for that page load, the number of its last saved change and when (so a change sent twice counts once)',
  daily: 'what battles against bots paid on the latest day, for the daily limit on those rewards',
  renamed: `when you last changed your pilot name (one change every ${RENAME_EVERY_DAYS} days)`,
  formerNames: `names you gave up in the last ${RENAME_EVERY_DAYS} days, held for you so nobody else plays under them, with when each is released`,
};

/** What each column of a finished online match holds (server/matchHistory.ts, issue #39). */
export const MATCH_FIELD_NOTES: Record<string, string> = {
  id: 'random match id',
  room: 'the room code',
  mode: 'the game mode played',
  map: 'the map played',
  started: 'when the match started',
  ended: 'when it ended',
  winner: 'the winning team (or a draw)',
  reason: 'how it ended',
};

/** What each column of a player's row in a match holds. */
export const MATCH_PLAYER_FIELD_NOTES: Record<string, string> = {
  match_id: 'which match',
  seat: 'which robot in the match',
  account_id: 'the pilot account\'s internal id (none for a guest: guests are kept by name only)',
  name: 'pilot name',
  team: 'their team',
  kills: 'robots they destroyed',
  deaths: 'whether their robot was destroyed',
  damage: 'damage they dealt',
  objectives: 'objective actions (battery deliveries, bomb plants and defuses…)',
  outcome: 'win, loss or draw',
  left_early: 'whether they left or lost the connection before the end',
  credits: 'credits the server paid the pilot account for the match (none for a guest)',
  xp: 'XP the server paid the pilot account for the match (none for a guest)',
};

/** What each column of an online match payment holds (each match pays a pilot account once). */
export const MATCH_PAYMENT_FIELD_NOTES: Record<string, string> = {
  match_id: 'which match',
  account_id: 'the pilot account\'s internal id',
  source: 'who paid it: the server at the match\'s end, or your browser\'s report of a match the server could not pay',
  paid: 'when it was paid',
};

/** What each column of an online match's owed pay holds (issue #118): kept only until the match is paid. */
export const OWED_PAYMENT_FIELD_NOTES: Record<string, string> = {
  match_id: 'which match',
  account_id: 'the pilot account\'s internal id',
  seat: 'which robot in the match',
  final: 'whether it is the result of the match, or the latest tally of a match still being played (paid as a draw if the server stops unexpectedly)',
  saved: 'when it was written',
  match: 'the match: room code, mode, map, start, end, winner and how it ended',
  pilot: 'your pilot account id and name, team, robot, whether you left before the end, and what you did in the match (kills, damage, objectives, shots, pick-ups and so on)',
};

/** What each column of a friendship or friend request holds (server/friends.ts, issue #123). */
export const FRIENDSHIP_FIELD_NOTES: Record<string, string> = {
  a_id: 'the internal id of one of the two pilot accounts',
  b_id: 'the internal id of the other pilot account',
  state: 'waiting for an answer, friends, or declined',
  requested_by: 'which of the two sent the request',
  created_at: 'when the first request between the two was sent',
  updated_at: 'when the request was sent, accepted or declined',
};

/** What each column of a pilot's social settings holds. */
export const SOCIAL_SETTINGS_FIELD_NOTES: Record<string, string> = {
  account_id: 'the pilot account\'s internal id',
  show_online: 'who may see you online: your friends, or nobody ("Appear offline")',
  invites: 'who may invite you to a party: your friends, or nobody (a party code always works)',
  requests: 'who may send you friend requests (everyone or nobody)',
  updated_at: 'when you last changed them',
};

/** What each column of a pilot's profile page switches holds (server/pilotPage.ts, issue #35). */
export const PILOT_PAGE_FIELD_NOTES: Record<string, string> = {
  account_id: 'the pilot account\'s internal id',
  visibility: 'who sees your whole pilot page: signed-in pilots, your friends only, or nobody (your name and level are always shown)',
  showcase: 'which of your robots your page shows (none chosen: the robot you fly)',
  updated_at: 'when you last changed them',
};

/** What each column of a block between two pilot accounts holds. */
export const BLOCK_FIELD_NOTES: Record<string, string> = {
  blocker_id: 'the internal id of the pilot account that blocked',
  blocked_id: 'the internal id of the pilot account that was blocked',
  created_at: 'when the block was made',
};

/** What each signed-in device record holds. */
export const TOKEN_FIELD_NOTES: Record<string, string> = {
  hash: 'hash of the device\'s sign-in token (the token itself is not stored)',
  created: 'when the device signed in',
  lastUsed: 'when it was last used (updated at most once a day)',
};

/**
 * Issue #33: the `about` section of a pilot's "download my data" file — what each part and field
 * means, so the file explains itself (the privacy notice at /privacy says why each is kept).
 */
export function exportNotes(): Record<string, unknown> {
  const { codeSalt: _s, codeHash: _h, tokens: _t, ...fields } = ACCOUNT_FIELD_NOTES;
  return {
    privacyNotice: '/privacy (on the server you downloaded this from): why each item is kept, for how long, and your rights',
    account: { ...fields, sessions: 'your signed-in devices: when each signed in (created) and was last used (lastUsed, updated at most once a day)' },
    olderCopies: 'copies of your account record from before a game update changed its format, kept until the account is deleted (same fields, older format)',
    telemetry: 'how the game ran in your online battles, and what your robot did in each one (match end records: robots), from the telemetry log, with only your part of shared records; times are UTC',
    feedback: 'the feedback you sent while signed in (Send feedback), with what the game sent along; times are UTC',
    moderation: 'bans of your account, reports you made and reports about you (only your own chat lines)',
    friends: `your friends and friend requests (each with the other pilot's current name, who asked, and when it was sent and answered; a declined one is kept ${DECLINE_COOLDOWN_DAYS} days), the pilots you blocked, and your friend settings. Blocks other pilots made against you are theirs and are left out`,
    pilotPage: 'your pilot page settings: who sees your whole page (visibility: everyone, friends or nobody) and which robot slot it shows (showcase, counted from 0; null = the robot you fly)',
    times: 'numbers called at, created, updated, lastUsed, until, renamed are milliseconds since 1970-01-01 UTC',
  };
}

/** What each field of a report holds (server/moderation.ts ReportRecord, issue #38). */
export const REPORT_FIELD_NOTES: Record<string, string> = {
  v: 'record format version',
  at: 'when the report was sent',
  room: "the room code (for a report from a party: the party's label, such as P7, never its code)",
  mode: 'the game mode played (party for a report from a party)',
  map: 'the map played (- for a report from a party)',
  reason: 'the reason picked (name, chat, cheating or other)',
  reporter: 'who reported (below)',
  target: 'who was reported (below)',
  chat: 'the last 20 chat lines of the room (or of the party), as typed (below), including the lines of other players',
};

/** The reporter and the reported pilot in a report. */
export const REPORT_PILOT_FIELD_NOTES: Record<string, string> = {
  name: 'pilot name',
  account: 'the pilot account\'s internal id (none for a guest)',
};

/** Each chat line kept with a report. */
export const CHAT_LINE_FIELD_NOTES: Record<string, string> = {
  at: 'when it was sent',
  from: 'who sent it (pilot name)',
  party: 'only on a line of party chat: that it was party chat (its team fields then mean nothing)',
  team: 'their team',
  teamOnly: 'whether it was team chat',
  text: 'what they wrote',
};

/** What each field of a ban holds (server/moderation.ts BanRecord). */
export const BAN_FIELD_NOTES: Record<string, string> = {
  id: 'random ban id',
  account: 'the banned pilot account\'s internal id (none for a ban of a guest name)',
  name: 'the banned pilot name',
  until: 'when the ban ends (or none: until it is lifted)',
  created: 'when the ban was made',
};

// ------------------------------------------------------------------ settings

/** The operator values and BACKUP_DAYS from the environment, with the server's own retention settings. */
export function legalSettingsFromEnv(env: Record<string, string | undefined>, s: Omit<LegalSettings, 'operatorName' | 'operatorContact' | 'backupDays'>): LegalSettings {
  const text = (v: string | undefined): string | undefined => {
    const t = (v ?? '').replace(/\s+/g, ' ').trim();
    return t ? t.slice(0, 200) : undefined;
  };
  const b = (env.BACKUP_DAYS ?? '').trim();
  const days = /^\d{1,5}$/.test(b) ? Number(b) : null;
  return { ...s, operatorName: text(env.OPERATOR_NAME), operatorContact: text(env.OPERATOR_CONTACT), backupDays: days };
}

// ------------------------------------------------------------------ html helpers

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const plural = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`;

function operatorHtml(s: LegalSettings): string {
  return s.operatorName ? `<b>${esc(s.operatorName)}</b>` : '<em class="missing">Operator name not configured</em>';
}

/** The contact as a link when it is an e-mail or web address (escaped either way). */
function contactHtml(s: LegalSettings): string {
  const c = s.operatorContact;
  if (!c) return '<em class="missing">Operator contact not configured</em>';
  if (/^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/.test(c)) return `<a href="mailto:${esc(c)}">${esc(c)}</a>`;
  if (/^https?:\/\/\S+$/i.test(c)) return `<a href="${esc(c)}">${esc(c)}</a>`;
  return esc(c);
}

function retentionHtml(s: LegalSettings): string {
  const rows: [string, string][] = [];
  if (s.accounts) {
    rows.push(['Pilot account (name and progress)', `Until you ask for it to be deleted. A deleted account is kept ${plural(DELETED_KEEP_DAYS, 'day')} so a mistake can be undone, then removed for good (copies in backups go when the backup period below ends)`]);
    rows.push(['Signed-in devices', `${plural(Math.round(TOKEN_IDLE_MS / 86_400_000), 'day')} after their last use (at most ${MAX_TOKENS} per account)`]);
    rows.push(['Ids of deleted accounts (no names, no progress)', `${plural(deletionLedgerDays(s.backupDays), 'day')} after the delete, so that a backup put back cannot bring a deleted account back`]);
    rows.push(['Match history (online matches and their payments)', `${plural(s.matchDays ?? DEFAULT_MATCH_DAYS, 'day')} after the match, then removed. When you delete your account your name in it becomes "Deleted pilot" at once, and your rows and payments are removed with the account for good. What a match still owes a pilot account is kept only until it is paid (if it never can be, at most as long as the history). At most your last ${KEEP_PER_PILOT} matches are kept: an older one goes when you finish a new one`]);
    rows.push(['Pilot page settings', 'Until you change them, or the account is removed for good']);
    rows.push([
      'Friend requests and friends',
      `Friend requests are removed ${plural(REQUEST_EXPIRE_DAYS, 'day')} after they were sent if nobody answers; a declined request is kept ${plural(DECLINE_COOLDOWN_DAYS, 'day')}, so the same pilot cannot ask again at once, then removed; friends until either of you removes the other. When you delete your account you vanish from your friends' lists at once; the rows are removed with the account for good`,
    ]);
    rows.push(['Blocks between pilot accounts and friend settings', 'Until you unblock or change them, or either account is removed for good']);
    rows.push(['Online status (where you are, for your friends)', 'In memory only, while you are connected: gone when you close the game or the server restarts; never written to disk']);
  }
  rows.push(['Player counts (how many pilots are on, no names)', 'In memory only, worked out again every second; never written to disk']);
  rows.push(['Telemetry log', s.telemetryDays > 0 ? `${plural(s.telemetryDays, 'day')}, and at most ${s.telemetryMB} MB in all (the oldest days go first)` : 'Not collected on this server']);
  rows.push(['Feedback', s.feedbackDays ? `${plural(s.feedbackDays, 'day')}, and at most ${FEEDBACK_MB} MB in all (the oldest days go first). When you delete your account, your feedback loses your name and account id at once` : 'Not kept on this server']);
  rows.push(['Server log', s.logDays !== null ? `${plural(s.logDays, 'day')}, and at most ${s.logMB ?? '?'} MB in all (the oldest days go first)` : 'Server log retention not configured (the host keeps the console output)']);
  rows.push(['Network addresses', `In memory only, until the server restarts (the limits on wrong codes, new accounts, reports, error reports and feedback look back at most one hour; an address a banned pilot used is held at most ${plural(Math.round(ADDRESS_HOLD_MS / 3600_000), 'hour')}); never written to disk`]);
  const kept = s.moderation !== false;
  if (s.chatOff) rows.push(['Chat lines', 'Chat is off on this server']);
  else rows.push(['Chat lines', kept ? `Kept in memory while the room is open; the last ${REPORT_CHAT_LINES} lines of a room are kept with a report for ${plural(REPORT_KEEP_DAYS, 'day')}` : 'Not stored: passed on to the players in the room only']);
  if (kept) {
    rows.push(['Reports', `${plural(REPORT_KEEP_DAYS, 'day')}, then removed`]);
    rows.push(['Bans', 'Until the ban ends or is lifted, then removed']);
  }
  rows.push(['Parties (who is in a party, its code, party chat)', `In memory only, while the party lasts: it ends when its last member leaves or the server restarts, and a member whose connection drops is kept for ${PARTY_AWAY_GRACE_MS / 60_000} minutes; never written to disk${s.chatOff || !kept ? '' : `, except the last ${REPORT_CHAT_LINES} party chat lines kept with a report about a party member for ${plural(REPORT_KEEP_DAYS, 'day')}`}`]);
  rows.push(['Backups of the account database', s.backupDays === null ? 'Backup period not configured' : s.backupDays === 0 ? 'No backups are kept' : `${plural(s.backupDays, 'day')}, then removed`]);
  return `<table class="retention"><thead><tr><th>Item</th><th>Kept for</th></tr></thead><tbody>${rows.map(([a, b]) => `<tr><td>${esc(a)}</td><td>${esc(b)}</td></tr>`).join('')}</tbody></table>`;
}

const fieldList = (notes: Record<string, string>): string => `<ul class="fields">${Object.values(notes).map((n) => `<li>${esc(n)}</li>`).join('')}</ul>`;

function storedHtml(s: LegalSettings): string {
  const parts: string[] = [];
  parts.push(
    s.accounts
      ? `<h3>Your pilot account</h3><p>Only if you make one. Why: to keep your progress on every device, which is the service you ask for when you make the account. The account database keeps for each account:</p>${fieldList(ACCOUNT_FIELD_NOTES)}<p>For each signed-in device:</p>${fieldList(TOKEN_FIELD_NOTES)}`
      : '<h3>Pilot accounts</h3><p>This server keeps no pilot accounts. Your progress stays in your browser.</p>',
  );
  if (s.accounts) {
    parts.push(
      `<h3>Match history</h3><p>Why: the server pays signed-in pilots for their online matches itself, once per match, and shows each pilot their recent matches (the service you ask for when you play online with your account; legitimate interest in fair rewards). For every finished online match the account database keeps:</p>${fieldList(MATCH_FIELD_NOTES)}<p>For every pilot in it, guests included (by name only):</p>${fieldList(MATCH_PLAYER_FIELD_NOTES)}<p>For every payment to a pilot account:</p>${fieldList(MATCH_PAYMENT_FIELD_NOTES)}<p>So a server crash or a failed save cannot lose a signed-in pilot's pay, what a match owes each pilot account is kept until it is paid, then removed in the same step that pays it (normally when the match ends; after a crash, when the server starts again):</p>${fieldList(OWED_PAYMENT_FIELD_NOTES)}`,
      `<h3>Friends list and requests</h3><p>Only between pilot accounts, and only if you use it. Why: so you can find and play with the pilots you know (the service you ask for when you send or accept a request). You ask a pilot by their exact name; they accept or decline. Friend requests are removed after ${plural(REQUEST_EXPIRE_DAYS, 'day')} without an answer, and a declined one after ${plural(DECLINE_COOLDOWN_DAYS, 'day')}. For every request or friendship the account database keeps:</p>${fieldList(FRIENDSHIP_FIELD_NOTES)}<p>Your friend settings, once you change them:</p>${fieldList(SOCIAL_SETTINGS_FIELD_NOTES)}`,
      `<h3>Blocks between pilot accounts</h3><p>Why: so a pilot you blocked cannot reach you (legitimate interest in a decent game). When you are signed in and block another signed-in pilot, the block is kept on the server: it ends your friendship, and their friend requests to you are never shown to you, nor are they told: such a request is kept like any unanswered one (removed after ${plural(REQUEST_EXPIRE_DAYS, 'day')}, or when you unblock them). For each block:</p>${fieldList(BLOCK_FIELD_NOTES)}<p>Mutes, and blocks made by guests or of guests, stay in your browser only.</p>`,
      `<h3>Your pilot page</h3><p>Why: so pilots can look each other up after a match and show off a robot (legitimate interest in a social game). Every pilot account has a page other pilots can open by its name. It shows your name and level to anyone. To signed-in pilots it also shows, unless you turn it off: the day your account was made, your lifetime battle numbers (battles, wins, losses, draws, kills, robots lost, damage, shots and hits, objectives, time in battle, best battle), your last ${RECENT_MATCHES} online matches (map, mode, result, kills, whether your robot was lost, damage; no times, rooms or other pilots) and one robot you choose (its parts and paint, not its name). So the page cannot tell anyone you are playing right now, a match, and any change to your battle numbers, shows only ${PUBLIC_HISTORY_DELAY_MS / 60_000} minutes later, except to friends who may see you online. It never shows your pilot code, sign-in tokens, network address, friends, credits or other settings. "Show my pilot page to" Everyone (the default), Friends or Nobody: with Nobody only your name and level show. A pilot you blocked, or who blocked you, cannot open your page. Guests have no page. Once you change them, the account database keeps your page settings:</p>${fieldList(PILOT_PAGE_FIELD_NOTES)}`,
      `<h3>Online status</h3><p>Why: so your friends can see when you are around and play with you (the service you ask for when you add friends). While you are signed in with the game open, the server works out where you are from your connection: in the garage, queueing, in a lobby, in a battle, practising (an offline battle or the Test Yard, as your browser says) or away (the game hidden for 5 minutes), with your party's size. Online status is held in memory only, never written to disk, and is gone when you close the game or the server restarts. It is shown only to friends your settings allow: with "Who sees you online: Nobody" (Appear offline) your friends see you offline, and you still see them. Pilots you blocked, and pilots who blocked you, never see it. A room code goes with it only when the room is listed for everyone, or to a friend in your party.</p>`,
    );
  }
  // Issue #82: the garage's counts (always), and the lobby alerts (only when the operator turned them on).
  parts.push(
    '<h3>Player counts</h3><p>Why: so a player can see whether others are on before they queue (legitimate interest in a game people can find each other in). The garage shows how many pilots are connected to this server, how many of them are in a lobby or a battle, and how many listed lobbies are open: numbers only, never a name, account or room code, worked out from the open connections about once a second. Anyone who opens the game can see these numbers. They are held in memory only and never written to disk. A signed-in pilot who chose "Who sees you online: Nobody" (Appear offline) is left out of every count, so on a quiet server the numbers cannot give them away.</p>',
    s.lobbyAlerts
      ? '<h3>Lobby alerts</h3><p>Why: so players in the community channel know when someone is waiting to play (legitimate interest in filling matches with people rather than bots). This server posts to a channel its operator chose (a webhook, for example on a Discord server) when a quick-play room is waiting for pilots, at most once every 15 minutes, and a reminder before each play night. A post holds only the seats taken in that room (for example "2/10") and the link to quick play; it never holds a name, account, room code, join code or network address. A pilot who chose Appear offline is not counted, and a room only such pilots wait in is not posted. The channel\'s owner keeps the posts under its own terms.</p>'
      : '<h3>Lobby alerts</h3><p>This server posts nothing to outside services.</p>',
  );
  if (s.telemetryDays > 0) {
    const kinds: [string, string][] = [
      ['client', 'Once per battle, what you play on'],
      ['stats', 'Every 10 seconds of an online battle, how the game runs'],
      ['err', 'Errors the game ran into'],
    ];
    parts.push(
      `<h3>Telemetry (online battles, and errors)</h3><p>Why: to find and fix lag, crashes and errors (legitimate interest in a game that works). In an online battle your game reports, with your pilot name (and, when you are signed in, your account's internal id), the room and the time added by the server:</p>` +
        kinds.map(([k, title]) => `<p>${esc(title)}:</p>${fieldList(TELEMETRY_FIELD_NOTES[k] ?? {})}`).join('') +
        '<p>An error that happens outside a battle (in the garage, or in a battle against bots) is sent with the same fields straight away, without your pilot name, account or room: only the error and the time.</p>' +
        '<p>The server adds its own records: when a match starts and ends (room, mode, map, the pilot names in it and, for signed-in pilots, their account ids, the number of bots, the winner and the length), and every 10 seconds how the room ran, with each pilot\'s name and connection figures (missed and dropped inputs, data waiting to be sent). No network addresses are written to it.</p>' +
        `<p>When a match ends the server also writes down what each robot in it did, players\' and bots\' alike, to balance the game (legitimate interest in a fair game): win rates and damage per part, worked out on the server only. No pilot or robot names are in it, though it can be matched to the start of the same match (which names its pilots) for as long as the telemetry log keeps both. For each robot:</p>${fieldList(MATCH_ROBOT_FIELD_NOTES)}`,
    );
  } else {
    parts.push('<h3>Telemetry</h3><p>This server does not collect telemetry.</p>');
  }
  parts.push(
    s.feedbackDays
      ? `<h3>Feedback</h3><p>Only if you send it, with <b>Send feedback</b> in the battle menu or on the results. Why: to hear what felt wrong or broke and fix it (legitimate interest in a game that works). Each piece of feedback holds:</p>${fieldList(FEEDBACK_FIELD_NOTES)}<p>Performance numbers, if you attach them:</p>${fieldList(FEEDBACK_PERF_FIELD_NOTES)}<p>Write nothing personal in it. With a pilot account it is in "download my data".</p>`
      : '<h3>Feedback</h3><p>This server does not keep feedback.</p>',
  );
  parts.push(
    '<h3>Server log</h3><p>Why: to run the server and deal with problems and abuse (legitimate interest). It holds the time and what happened: rooms opening and closing, pilot names when they join, leave or are removed from a room, pilot names with the data each was sent during a match, account names when an account is made, changed or deleted, who reported whom and who was banned, and errors. No network addresses.</p>',
    '<h3>Network addresses</h3><p>Why: to limit wrong codes, new accounts, reports, error reports, feedback and connections per address, and to keep a banned player from coming straight back as a guest (legitimate interest in keeping the server up and fair). Kept in memory only, until the server restarts, and never written to disk by the game.</p>',
  );
  const kept = s.moderation !== false;
  if (s.chatOff) parts.push('<h3>Chat</h3><p>Chat is off on this server.</p>');
  else {
    parts.push(
      `<h3>Chat</h3><p>Lobby and battle chat goes to the players in the room; rude words are masked. Chat in a lobby is visible to everyone in that lobby. ${
        kept ? `While a room is open the server remembers its last ${REPORT_CHAT_LINES} lines in memory; they are written down only when someone in the room sends a report, so the operator can see what happened.` : 'The server does not keep it.'
      }</p>`,
    );
  }
  parts.push(
    `<h3>Parties</h3><p>Why: so friends can stay together between matches (the service you ask for when you make or join a party). A party is held by the server in memory only: who is in it (pilot names, and whether each is a signed-in pilot), who leads it and its code. Nothing about a party is written to disk; a party ends when its last member leaves or the server restarts. A member whose connection drops keeps their place for ${PARTY_AWAY_GRACE_MS / 60_000} minutes, then leaves the party. The server log counts parties ("party P7 formed (2)"), never names or codes. Party invites between friends (and requests to join a party) are held in memory only too, for 60 seconds, and are dropped without a word when the other pilot blocked you or takes no invites; how often one pilot declined another's invites is kept in memory for an hour, to stop repeated invites. ${
      s.chatOff ? '' : `Party chat goes to the party's members only; rude words are masked. Party chat is not stored: ${kept ? `the server remembers a party's last ${REPORT_CHAT_LINES} lines in memory, and they are written down only when a member reports another member.` : 'it is passed on to the members only.'} `}A guest who makes or joins a party gets a party token, kept in that browser tab's session storage, so the server knows the guest again (for example after the leader removed them); the server holds only a hash of it, in memory. While you are in a party, that browser tab also remembers it (session storage: an id for the server run and whether you lead it, never the code), so a reload puts you back in it.</p>`,
  );
  if (kept) {
    parts.push(
      `<h3>Reports</h3><p>Why: so players can report cheating, abuse or a bad name, and the operator can act on it (legitimate interest in a fair, decent game). The reported player is not told who reported them. Each report holds:</p>${fieldList(REPORT_FIELD_NOTES)}<p>For the reporter and the reported pilot:</p>${fieldList(REPORT_PILOT_FIELD_NOTES)}<p>For each chat line:</p>${fieldList(CHAT_LINE_FIELD_NOTES)}`,
      `<h3>Bans</h3><p>Why: to keep a player who broke the terms of play out for a while. Made by the operator. Each ban holds:</p>${fieldList(BAN_FIELD_NOTES)}`,
    );
  }
  parts.push(
    '<h3>In your browser</h3><p>The game keeps your progress, settings, the server address, the join code and (if you have an account) its sign-in token and a device proof in your browser\'s local storage. The device proof lets this browser sign in again even while strangers are typing wrong codes for your name; a new pilot code voids it. A guest in a party has a party token in the tab\'s session storage, gone when the tab closes. Your pilot code itself is not kept in the browser. There are no cookies.</p>',
  );
  return parts.join('');
}

const STYLE = `
  :root { color-scheme: light dark; --bg: #f7f3ec; --fg: #2a211b; --dim: #6b5d50; --line: #d9cdbd; --accent: #a8560c; }
  @media (prefers-color-scheme: dark) { :root { --bg: #1f1b18; --fg: #f4e9d8; --dim: #c9b9a3; --line: #4a3d33; --accent: #ffb02e; } }
  html { background: var(--bg); color: var(--fg); }
  body { margin: 0; font: 16px/1.55 system-ui, sans-serif; }
  main { max-width: 760px; margin: 0 auto; padding: 24px 16px 48px; }
  h1 { font-size: 1.7em; line-height: 1.2; margin: 0.4em 0; }
  h2 { font-size: 1.25em; margin-top: 1.8em; border-bottom: 1px solid var(--line); padding-bottom: 0.2em; }
  h3 { font-size: 1.05em; margin-bottom: 0.2em; }
  a { color: var(--accent); }
  .dim, .missing { color: var(--dim); }
  .missing { font-style: italic; }
  table { border-collapse: collapse; width: 100%; margin: 0.6em 0; }
  th, td { text-align: left; vertical-align: top; padding: 6px 8px; border-bottom: 1px solid var(--line); }
  ul.fields { margin: 0.2em 0 0.8em; }
  code { font-size: 0.92em; }
`;

function pageHtml(title: string, main: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="robots" content="noindex" />
<link rel="icon" href="data:," />
<title>${esc(title)} · BOLTYARD</title>
<style>${STYLE}</style>
</head>
<body>
<main>
${main}
<p class="dim"><a href="/">Back to the game</a> · <a href="/privacy">Privacy notice</a> · <a href="/terms">Terms of play</a></p>
</main>
</body>
</html>
`;
}

// ------------------------------------------------------------------ default texts

function defaultPrivacy(s: LegalSettings): string {
  return `
<h1>Privacy notice for this BOLTYARD server</h1>
<p class="dim">BOLTYARD is a free robot battle game. This page describes the server you opened the game from, with the settings it runs with right now.</p>
<h2>Who runs it</h2>
<p>This server is run by ${operatorHtml(s)}. Contact: ${contactHtml(s)}.</p>
<p>The operator decides what this server keeps and is responsible for it (the "controller" under the GDPR).</p>
<h2>What is stored and why</h2>
${storedHtml(s)}
<h2>How long it is kept</h2>
${retentionHtml(s)}
<h2>Where it is stored</h2>
<p>On the operator's own server. ${s.lobbyAlerts ? 'The only thing sent out is the lobby alerts above (seat counts and a link, no personal data) to the channel the operator chose; nothing else goes to other companies' : 'Nothing is sent to other companies'}: no analytics service, no advertising, no tracking, no payments. The game loads nothing from other sites.</p>
<h2>Age</h2>
<p>You must be 13 or older to make a pilot account or play online (16 in some EU countries). The game does not ask for your birth date.</p>
<h2>Your rights</h2>
<p>You can ask for a copy of your data, for it to be corrected or deleted, or object to its use. With a pilot account you can do most of it yourself under <b>Account</b> in the account menu at the top left of the garage: change your name, make a new pilot code, sign out every device, download your data (a JSON file with everything the server keeps about your account, minus the hashes of your code and sign-in tokens, and minus other players' data such as who reported you) and delete your account. A deleted account stops working at once and its telemetry loses your name; it is kept ${plural(DELETED_KEEP_DAYS, 'day')} so the operator can undo a mistake, then removed for good with its bans, and copies in backups go when the backup period ends. A backup put back later does not bring a deleted account back. Reports that name you run to the end of their ${plural(REPORT_KEEP_DAYS, 'day')} (so the operator can still act on them and the people who sent them stay protected). For anything else, or without an account, write to the operator at the contact above. You can also complain to the data protection authority where you live.</p>
`;
}

function defaultTerms(s: LegalSettings): string {
  return `
<h1>Terms of play</h1>
<p class="dim">For this BOLTYARD server, run by ${operatorHtml(s)} (contact: ${contactHtml(s)}).</p>
<h2>The game</h2>
<p>BOLTYARD is free. There are no purchases and no ads. The server is run for friends and invited players and may change, lose data, or stop at any time. It is provided as it is, without any warranty.</p>
<h2>Age</h2>
<p>You must be 13 or older to make a pilot account or play online (16 in some EU countries).</p>
<h2>Play fair</h2>
<ul>
<li>No cheating: no modified game or tools that change what the server is sent.</li>
<li>No attacks on the server or other players, and no attempts to get into other pilots' accounts.</li>
<li>Be decent in chat and in pilot names: no harassment, hate, threats or personal details of others.</li>
</ul>
<p>Players can report anyone who breaks these rules. The operator may rename or ban pilots, and remove accounts or players, who break them.</p>
<h2>Your account</h2>
<p>Keep your pilot code private: anyone with it can play as you. Your data is handled as the <a href="/privacy">privacy notice</a> describes.</p>
<h2>Rights</h2>
<p>The game, its code and its art: all rights reserved.</p>
`;
}

// ------------------------------------------------------------------ markdown (operator text)

const SAFE_URL = /^(https?:\/\/|mailto:|\/(?!\/))/i;

/**
 * Inline Markdown on already escaped text: `code`, [text](url) with safe urls only, **bold**,
 * *italic*. Code spans and link addresses are set aside first so no mark is applied inside them.
 */
function inline(escaped: string, s: LegalSettings): string {
  const kept: string[] = [];
  const keep = (html: string): string => `\u0000${kept.push(html) - 1}\u0000`;
  return escaped
    .replace(/\u0000/g, '')
    .replace(/`([^`]+)`/g, (_, code: string) => keep(`<code>${code}</code>`))
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (all, text: string, url: string) =>
      // url is escaped text; the scheme check needs no unescaping (&, <, >, " cannot start a scheme)
      SAFE_URL.test(url) ? `${keep(`<a href="${url}">`)}${text}${keep('</a>')}` : all,
    )
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>')
    .replace(/\{\{operator\}\}/g, () => operatorHtml(s))
    .replace(/\{\{contact\}\}/g, () => contactHtml(s))
    .replace(/\u0000(\d+)\u0000/g, (_, i: string) => kept[Number(i)]!);
}

/** A small, safe Markdown subset: # headings, - lists, paragraphs, inline marks; all HTML is escaped. */
export function renderMarkdown(md: string, s: LegalSettings): string {
  const out: string[] = [];
  let para: string[] = [];
  let list: string[] = [];
  const flush = (): void => {
    if (para.length) out.push(`<p>${inline(esc(para.join(' ')), s)}</p>`);
    if (list.length) out.push(`<ul>${list.map((li) => `<li>${inline(esc(li), s)}</li>`).join('')}</ul>`);
    para = [];
    list = [];
  };
  for (const raw of md.replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.trim();
    const h = /^(#{1,3})\s+(.*)$/.exec(line);
    const li = /^[-*]\s+(.*)$/.exec(line);
    if (!line) flush();
    else if (line === '{{retention}}') {
      flush();
      out.push(retentionHtml(s));
    } else if (line === '{{stored}}') {
      flush();
      out.push(storedHtml(s));
    } else if (h) {
      flush();
      out.push(`<h${h[1]!.length}>${inline(esc(h[2]!), s)}</h${h[1]!.length}>`);
    } else if (li) {
      if (para.length) flush();
      list.push(li[1]!);
    } else {
      if (list.length) flush();
      para.push(line);
    }
  }
  flush();
  return out.join('\n');
}

// ------------------------------------------------------------------ the pages

const PAGES: Record<string, { file: string; title: string; render: (s: LegalSettings) => string }> = {
  '/privacy': { file: 'privacy.md', title: 'Privacy notice', render: defaultPrivacy },
  '/terms': { file: 'terms.md', title: 'Terms of play', render: defaultTerms },
};

/** Cap on an operator text file (a notice is a few KB). */
const MAX_TEXT_BYTES = 256 * 1024;

export class LegalPages {
  constructor(private readonly o: { dataDir: string; settings: LegalSettings }) {}

  /** The page for this path, or null when the path is not one of these pages. */
  async handle(path: string): Promise<LegalPage | null> {
    const p = Object.hasOwn(PAGES, path) ? PAGES[path] : undefined;
    if (!p) return null;
    let main = '';
    try {
      const md = await readFile(join(this.o.dataDir, p.file), 'utf8');
      if (md.trim()) main = renderMarkdown(md.slice(0, MAX_TEXT_BYTES), this.o.settings);
    } catch {
      /* no operator text: the default */
    }
    if (!main) main = p.render(this.o.settings);
    return { status: 200, contentType: 'text/html; charset=utf-8', body: pageHtml(p.title, main) };
  }
}
