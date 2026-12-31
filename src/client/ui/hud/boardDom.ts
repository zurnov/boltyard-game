// The scoreboard on the page (issue #159): draws a BoardView (boardView.ts) into its element, the
// first time whole and after that by planBoard's patch — text, classes and the Mute button changed
// in place, rows moved, added or removed by robot id — so a row's nodes (its Report and Mute
// buttons, their hover and focus) last as long as the row. Used by Tab's board (Hud) and the online
// Esc menu's (BattleOverlay).

import { actsHtml, boardRowHtml, boardViewHtml, muteButton, planBoard, type BoardCellView, type BoardTeamPatch, type BoardView } from './boardView';

/** The view each board element shows now. */
const drawn = new WeakMap<HTMLElement, BoardView>();

/** Show `v` in `el`, changing only what differs from what it shows. */
export function drawBoard(el: HTMLElement, v: BoardView): void {
  const plan = planBoard(drawn.get(el) ?? null, v);
  drawn.set(el, v);
  if (plan.rebuild) return void (el.innerHTML = boardViewHtml(v));
  const focused = document.activeElement;
  const blocks = el.querySelectorAll<HTMLElement>(':scope > .board-cols > div');
  const ok = blocks.length === plan.teams.length && plan.teams.every((p, i) => patchTeam(blocks[i]!, p));
  // the page is not what was drawn (someone else wrote into it): draw it whole
  if (!ok) return void (el.innerHTML = boardViewHtml(v));
  // a row that moved takes its focused button out of the page for a moment: give the focus back
  if (focused instanceof HTMLElement && focused !== document.activeElement && focused.isConnected && el.contains(focused)) focused.focus({ preventScroll: true });
}

function setClass(e: Element, cls: string): void {
  if (cls) e.className = cls;
  else e.removeAttribute('class');
}

function setCell(td: Element, c: BoardCellView): void {
  setClass(td, c.cls);
  if (c.title) td.setAttribute('title', c.title);
  else td.removeAttribute('title');
  td.innerHTML = c.html;
}

/** A team block patched in place; false when its markup is not what the patch expects. */
function patchTeam(block: HTMLElement, p: BoardTeamPatch): boolean {
  const head = block.querySelector(':scope > .tn');
  const tbody = block.querySelector(':scope > table > tbody');
  if (!head || !tbody) return false;
  if (p.cls !== undefined) block.className = p.cls;
  if (p.head !== undefined) head.innerHTML = p.head;
  const rows = new Map<number, HTMLTableRowElement>();
  for (const tr of tbody.children) {
    // a row not drawn here (no key): the page is not what was drawn
    if (!(tr instanceof HTMLTableRowElement) || !tr.dataset.key) return false;
    rows.set(Number(tr.dataset.key), tr);
  }
  for (const id of p.remove) {
    rows.get(id)?.remove();
    rows.delete(id);
  }
  const tpl = document.createElement('template');
  for (const r of p.add) {
    tpl.innerHTML = boardRowHtml(r);
    const tr = tpl.content.firstElementChild;
    if (!(tr instanceof HTMLTableRowElement)) return false;
    rows.set(r.id, tr);
  }
  for (const rp of p.rows) {
    const tr = rows.get(rp.id);
    if (!tr) return false;
    if (rp.cls !== undefined) setClass(tr, rp.cls);
    for (const { at, cell } of rp.cells) {
      const td = tr.children[at];
      if (!td) return false;
      setCell(td, cell);
    }
    if (rp.mute !== undefined) {
      const b = tr.querySelector<HTMLElement>('[data-action="mute"]');
      if (!b) return false;
      const m = muteButton(rp.mute.pilot, rp.mute.muted);
      b.textContent = m.text;
      b.setAttribute('aria-pressed', m.pressed);
      b.title = m.title;
    }
    if (rp.acts !== undefined) {
      const td = tr.lastElementChild;
      if (!td) return false;
      setClass(td, rp.acts ? 'board-acts' : '');
      td.innerHTML = rp.acts ? actsHtml(rp.acts) : '';
    }
  }
  if (p.order) {
    // Walk the wanted order with a cursor: a row already in its place stays put, so only the rows
    // that climbed (or are new) move, and usually not the one under the pointer or the focus.
    let at: Element | null = tbody.firstElementChild;
    for (const id of p.order) {
      const tr = rows.get(id);
      if (!tr) return false;
      if (tr === at) at = at.nextElementSibling;
      else tbody.insertBefore(tr, at);
    }
  }
  return true;
}
