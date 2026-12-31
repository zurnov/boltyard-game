// The Play panel (issue #18): what the garage's PLAY button opens. Draws the tiles of the PLAY
// menu model (playMenu.ts) — Quick match, Lobbies, Practice vs bots, Test Yard — with the
// default tile focused, so Enter plays it. A greyed-out tile shows its reason as text. Game owns
// the panel, refreshes it when the server check settles, and carries out the picked action.
// Issue #82: over the tiles, who is on ("3 pilots online · 1 lobby open") and the next play night,
// asked of this site's server every 30 s while the panel is open.

import { esc, h } from '../dom';
import type { PlayEntry, PlayEntryId, PlayMenu } from './playMenu';

const ICON: Record<PlayEntryId, string> = { quick: '⚡', lobbies: '🌐', practice: '⚑', testyard: '🎯' };

export class PlayPanel {
  private el: HTMLElement | null = null;
  private menu: PlayMenu | null = null;

  constructor(
    private readonly parent: HTMLElement,
    private readonly onPick: (e: PlayEntry) => void,
  ) {}

  get isOpen(): boolean {
    return !!this.el;
  }

  open(menu: PlayMenu): void {
    this.close();
    const el = h('div', 'by-modal g-modal g-play');
    el.addEventListener('click', (e) => {
      if (e.target === el) return this.close();
      const t = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-play],[data-play-close]');
      if (!t || t.disabled) return;
      if (t.dataset.playClose !== undefined) return this.close();
      const entry = this.menu?.entries.find((x) => x.id === t.dataset.play);
      if (!entry?.enabled) return;
      this.close();
      this.onPick(entry);
    });
    this.parent.appendChild(el);
    this.el = el;
    this.render(menu);
    el.querySelector<HTMLButtonElement>(`[data-play="${menu.defaultId}"]`)?.focus();
  }

  /** New facts (the server check settled): redraw in place, keeping the focus where it was. */
  update(menu: PlayMenu): void {
    if (!this.el) return;
    const focused = (document.activeElement as HTMLElement | null)?.dataset?.play;
    const movedByPlayer = focused !== undefined && focused !== this.menu?.defaultId;
    this.render(menu);
    const target = movedByPlayer ? focused : menu.defaultId;
    this.el.querySelector<HTMLButtonElement>(`[data-play="${target}"]:not([disabled])`)?.focus();
  }

  close(): void {
    this.el?.remove();
    this.el = null;
    this.menu = null;
  }

  private render(menu: PlayMenu): void {
    this.menu = menu;
    const tile = (e: PlayEntry): string => `
      <button class="by-panel g-play__tile g-play__tile--${e.id} ${e.id === menu.defaultId ? 'is-default' : ''}" data-play="${e.id}" ${e.enabled ? '' : 'disabled'}>
        <span class="g-play__icon" aria-hidden="true">${ICON[e.id]}</span>
        <b class="g-play__name">${esc(e.title)}</b>
        <span class="by-sub g-play__detail">${esc(e.detail)}</span>
        ${e.reason ? `<span class="g-play__reason">${esc(e.reason)}</span>` : ''}
      </button>`;
    this.el!.innerHTML = `
      <div class="by-modal__box g-modal__box g-play__box" role="dialog" aria-label="Play">
        <div class="by-modal__title by-panel__title">Play</div>
        ${menu.live.length ? `<div class="by-sub g-play__live" role="status">${menu.live.map((l) => `<span>${esc(l)}</span>`).join('')}</div>` : ''}
        <div class="g-play__tiles">${menu.entries.map(tile).join('')}</div>
        <div class="by-modal__actions g-modal__actions"><span class="g-grow"></span><button class="by-btn by-btn--ghost" data-play-close>Close</button></div>
      </div>`;
  }
}
