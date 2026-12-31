// The scoreboard as drawn (issue #159): the board model (scoreboard.ts) as markup pieces — the
// skeleton (title, column heads, the Mute / Report column), each team's header and each robot's
// row, keyed by robot id — and planBoard, which says what changed between the board as drawn and
// the board as it should be. Pure: no DOM. boardDom.ts applies a plan to the page.
//
// Why: the board was redrawn through innerHTML whenever any of it changed (a ping, a hit, King of
// the Yard's header every second), so its Report and Mute buttons were new nodes several times a
// second — a click could land on a detached button, and hover and the #65 MenuNav focus were lost.
// Patched in place, a button is the same node for as long as its row is on the board.

import { esc } from '../format';
import { padMarkHtml } from '../padMark';
import type { RobotId } from '../../../shared/types';
import { pingQuality, type BoardModel, type BoardRow, type BoardTeam } from './scoreboard';

/** Issue #38: which scoreboard rows get Mute / Report (the other human pilots) and whether each is muted. */
export interface BoardPilots {
  ids: ReadonlySet<RobotId>;
  muted(name: string): boolean;
}

/** One table cell: its class, hover text and content markup. */
export interface BoardCellView {
  cls: string;
  title: string;
  html: string;
}

/** A row's Mute / Report cell (#38): the pilot's name and whether this device mutes them. */
export interface BoardActsView {
  pilot: string;
  muted: boolean;
}

export interface BoardRowView {
  id: RobotId;
  /** The row's class list. */
  cls: string;
  /** The name cell, then one per column. */
  cells: BoardCellView[];
  /** With a Mute / Report column: this row's buttons, or null for an empty cell; else undefined. */
  acts?: BoardActsView | null;
}

export interface BoardTeamView {
  /** The team block's class list (team colour, alert). */
  cls: string;
  /** The team header's content markup. */
  head: string;
  rows: BoardRowView[];
}

export interface BoardView {
  /** The title markup (mode, map, room). */
  title: string;
  /** The column heads' markup, the same for each team. */
  thead: string;
  /** The board has the Mute / Report column (the online Esc menu's board). */
  acts: boolean;
  teams: BoardTeamView[];
}

/** What a team's part of the board needs: each field present only where something changed. */
export interface BoardTeamPatch {
  cls?: string;
  head?: string;
  /** Rows gone from the board. */
  remove: RobotId[];
  /** New rows (drawn whole). */
  add: BoardRowView[];
  /** The team's row order, when it changed (or rows came or went); else null. */
  order: RobotId[] | null;
  /** Rows on both boards whose content changed. */
  rows: BoardRowPatch[];
}

export interface BoardRowPatch {
  id: RobotId;
  cls?: string;
  /** Cells to redraw, by their place in the row. */
  cells: { at: number; cell: BoardCellView }[];
  /** The Mute button flips (same pilot): its label, pressed state and hover text, in place. */
  mute?: BoardActsView;
  /** The Mute / Report cell is redrawn (buttons appear, go, or name another pilot). */
  acts?: BoardActsView | null;
}

/** A new skeleton: draw the board whole. Else the teams' patches, in board order. */
export type BoardPatch = { rebuild: true } | { rebuild: false; teams: BoardTeamPatch[] };

const cell = (html: string, cls = '', title = ''): BoardCellView => ({ cls, title, html });

function pingCell(r: BoardRow): BoardCellView {
  if (r.bot) return cell('BOT', 'board-ping bot', 'A bot: no connection');
  if (r.ping === null) return cell('—', 'board-ping', 'No ping yet');
  return cell(String(r.ping), `board-ping q-${pingQuality(r.ping)}`);
}

function nameCell(r: BoardRow): BoardCellView {
  const verified = r.verified ? ' <span class="board-verified" title="Verified pilot account">✓</span>' : '';
  const pad = r.pad ? ` ${padMarkHtml()}` : '';
  const you = r.you ? ' <span class="board-you">You</span>' : '';
  return cell(`${r.alive ? '' : '✕ '}<span class="board-name">${esc(r.name)}</span>${verified}${pad}${you}`);
}

function teamHead(t: BoardTeam): string {
  return `${t.name} · <span class="tn-score">${esc(t.headline)}</span>${t.detail ? ` <span class="tn-sub">· ${esc(t.detail)}</span>` : ''}`;
}

/** The board model as drawn; `pilots` adds Mute / Report on the other human pilots' rows (the Esc menu's board). */
export function boardView(m: BoardModel, pilots?: BoardPilots): BoardView {
  const row = (r: BoardRow): BoardRowView => {
    const v: BoardRowView = {
      id: r.id,
      cls: [r.you && 'me', !r.alive && 'dead', r.bot && 'bot'].filter(Boolean).join(' '),
      cells: [nameCell(r), ...m.columns.map((c) => (c.key === 'ping' ? pingCell(r) : cell(String(r.values[c.key]))))],
    };
    if (pilots) v.acts = pilots.ids.has(r.id) ? { pilot: r.name, muted: pilots.muted(r.name) } : null;
    return v;
  };
  return {
    title: `${esc(m.title)}${m.room ? ` <span class="board-room">· Room ${esc(m.room)}</span>` : ''}`,
    thead: m.columns.map((c) => `<th title="${esc(c.title)}">${c.label}</th>`).join(''),
    acts: !!pilots,
    teams: m.teams.map((t) => ({ cls: `${t.team}${t.alert ? ' alert' : ''}`, head: teamHead(t), rows: t.rows.map(row) })),
  };
}

const sameCell = (a: BoardCellView, b: BoardCellView): boolean => a.cls === b.cls && a.title === b.title && a.html === b.html;

/** What changed between the board as drawn (`prev`; null: nothing drawn yet) and `next`. */
export function planBoard(prev: BoardView | null, next: BoardView): BoardPatch {
  if (!prev || prev.title !== next.title || prev.thead !== next.thead || prev.acts !== next.acts || prev.teams.length !== next.teams.length) return { rebuild: true };
  const teams = next.teams.map((t, i): BoardTeamPatch => {
    const was = prev.teams[i]!;
    const p: BoardTeamPatch = { remove: [], add: [], order: null, rows: [] };
    if (t.cls !== was.cls) p.cls = t.cls;
    if (t.head !== was.head) p.head = t.head;
    const before = new Map(was.rows.map((r) => [r.id, r]));
    for (const r of t.rows) {
      const old = before.get(r.id);
      if (!old) {
        p.add.push(r);
        continue;
      }
      const rp: BoardRowPatch = { id: r.id, cells: [] };
      if (r.cls !== old.cls) rp.cls = r.cls;
      r.cells.forEach((c, at) => {
        const o = old.cells[at];
        if (!o || !sameCell(o, c)) rp.cells.push({ at, cell: c });
      });
      if (r.acts !== old.acts) {
        if (r.acts && old.acts && r.acts.pilot === old.acts.pilot) {
          if (r.acts.muted !== old.acts.muted) rp.mute = r.acts;
        } else if (r.acts || old.acts) rp.acts = r.acts ?? null;
      }
      if (rp.cls !== undefined || rp.cells.length || rp.mute !== undefined || rp.acts !== undefined) p.rows.push(rp);
    }
    const now = new Set(t.rows.map((r) => r.id));
    p.remove = was.rows.filter((r) => !now.has(r.id)).map((r) => r.id);
    const order = t.rows.map((r) => r.id);
    if (order.length !== was.rows.length || order.some((id, k) => was.rows[k]!.id !== id)) p.order = order;
    return p;
  });
  return { rebuild: false, teams };
}

// ---- markup for a whole board (a rebuild) and a new row --------------------------------------

function cellHtml(c: BoardCellView): string {
  return `<td${c.cls ? ` class="${c.cls}"` : ''}${c.title ? ` title="${esc(c.title)}"` : ''}>${c.html}</td>`;
}

/** The Mute button's label, pressed state and hover text. */
export function muteButton(pilot: string, muted: boolean): { text: string; pressed: string; title: string } {
  return { text: muted ? 'Unmute' : 'Mute', pressed: String(muted), title: `${muted ? 'Show' : 'Hide'} ${pilot}'s chat and pings on this device` };
}

/** The Mute / Report cell's content markup (#38). */
export function actsHtml(a: BoardActsView): string {
  const n = esc(a.pilot);
  const m = muteButton(a.pilot, a.muted);
  return `<button class="board-act" data-action="mute" data-pilot="${n}" aria-pressed="${m.pressed}" title="${esc(m.title)}">${m.text}</button><button class="board-act" data-action="report" data-pilot="${n}" title="Report ${n} to whoever runs this server">Report</button>`;
}

/** One row's markup, keyed by its robot id (`data-key`). */
export function boardRowHtml(r: BoardRowView): string {
  const acts = r.acts === undefined ? '' : r.acts ? `<td class="board-acts">${actsHtml(r.acts)}</td>` : '<td></td>';
  return `<tr data-key="${r.id}"${r.cls ? ` class="${r.cls}"` : ''}>${r.cells.map(cellHtml).join('')}${acts}</tr>`;
}

/** The whole board's markup. */
export function boardViewHtml(v: BoardView): string {
  const team = (t: BoardTeamView): string =>
    `<div class="${t.cls}"><div class="tn">${t.head}</div><table><thead><tr><th>Robot</th>${v.thead}${v.acts ? '<th></th>' : ''}</tr></thead><tbody>${t.rows.map(boardRowHtml).join('')}</tbody></table></div>`;
  return `<h3>${v.title}</h3><div class="board-cols">${v.teams.map(team).join('')}</div>`;
}
