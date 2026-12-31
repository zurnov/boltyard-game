// Battle flow overlay (§2.8): the Esc menu (escMenu.ts decides its content: a pause offline; online
// a menu with the scoreboard and, in a custom room, the room code and Copy invite) and, after the
// local robot is destroyed, a spectator bar (next robot / leave to garage). The match then ends in
// the background (rewards still count); the robot is back in the garage, intact and ready. The HUD itself is A3's.

import '../garage/garage.css';
import { roomInviteLink } from '../../net/NetClient';
import { copyText, esc, h } from '../dom';
import { controlsGridHtml, startControlsCard, stepControlsCard, type ControlsCardClock, type ControlsCardFrame } from './controlsCard';
import { prompts } from '../../promptHub';
import type { EscMenu, EscMenuAction } from './escMenu';
import { drawBoard } from '../hud/boardDom';
import type { BoardView } from '../hud/boardView';

export interface BattleOverlayActions {
  resume(): void;
  settings(): void;
  leave(): void;
  nextSpectate(): void;
  /** The first-battle controls card was dismissed (or timed out). */
  controlsDone(): void;
  /** Issue #38: Mute or Report pressed on a pilot's row of the online scoreboard. */
  pilot?(act: 'mute' | 'report', name: string): void;
  /** Issue #46: Send feedback pressed in the Esc menu. */
  feedback?(): void;
}

/** What the spectator bar shows (issue #80): a teammate, the kill cam on your killer, or any robot after the match. */
export type SpectateView = 'team' | 'killcam' | 'ended';
const SPECTATE_TEXT: Record<SpectateView, { label: string; next: string; tip: string }> = {
  team: { label: 'Your robot was destroyed · spectating', next: 'Next robot ▸', tip: 'Watch another teammate' },
  killcam: { label: 'Your robot was destroyed · kill cam on', next: 'Skip ▸', tip: 'Watch your team' },
  ended: { label: 'Battle over · watching', next: 'Next robot ▸', tip: 'Watch any robot' },
};

export class BattleOverlay {
  readonly root: HTMLDivElement;
  private pause: HTMLDivElement;
  private spec: HTMLDivElement;
  private specKey = '';
  private controls: HTMLDivElement;
  /** How long the controls card has been up (controlsCard.ts); null while it is hidden. */
  private controlsClock: ControlsCardClock | null = null;
  private menu: EscMenu | null = null;
  private menuKey = '';
  private copyTimer = 0;

  constructor(parent: HTMLElement, a: BattleOverlayActions) {
    this.root = h('div', 'by-screen g-battle-ov');
    this.pause = h('div', 'by-modal g-modal g-pause');
    this.spec = h('div', 'by-panel by-panel--glass g-spec');
    this.controls = h('div', 'by-panel by-panel--glass g-controls');
    this.pause.style.display = 'none';
    this.spec.style.display = 'none';
    this.controls.style.display = 'none';
    this.root.append(this.spec, this.controls, this.pause);
    this.root.style.display = 'none';
    parent.appendChild(this.root);
    this.onControlsDone = () => a.controlsDone();
    this.root.addEventListener('click', (e) => {
      const target = (e.target as HTMLElement).closest<HTMLElement>('[data-action]');
      const act = target?.dataset.action;
      if ((act === 'mute' || act === 'report') && target?.dataset.pilot) return a.pilot?.(act, target.dataset.pilot);
      if (act === 'resume') a.resume();
      else if (act === 'settings') a.settings();
      else if (act === 'invite') this.copyInvite();
      else if (act === 'feedback') a.feedback?.();
      else if (act === 'leave') a.leave();
      else if (act === 'next') a.nextSpectate();
      else if (act === 'controls-ok') this.hideControls();
    });
  }

  private onControlsDone: () => void;

  show(): void {
    this.root.style.display = '';
  }

  /**
   * First-battle controls card (§2.4 keys). Skippable; tickControls hides it when the mouse is
   * captured, 4 s into the fight or 15 s after it came up (battle frames drawn, controlsCard.ts).
   */
  showControls(online: boolean): void {
    this.controls.innerHTML = `
      <div class="by-panel__title">Controls</div>
      ${controlsGridHtml(online, prompts.context)}
      <button class="by-btn by-btn--primary by-btn--sm g-controls__ok" data-action="controls-ok">Got it</button>`;
    this.controls.style.display = '';
    this.controlsClock = startControlsCard();
  }

  /** The controls card is up. */
  get controlsShown(): boolean {
    return this.controlsClock !== null;
  }

  /** One battle frame drawn: the controls card hides when its time is up. */
  tickControls(frame: ControlsCardFrame): void {
    if (!this.controlsClock) return;
    this.controlsClock = stepControlsCard(this.controlsClock, frame);
    if (!this.controlsClock) this.hideControls();
  }

  hideControls(): void {
    if (this.controls.style.display === 'none') return;
    this.controlsClock = null;
    this.controls.style.display = 'none';
    this.onControlsDone();
  }

  hide(): void {
    this.hideControls();
    this.root.style.display = 'none';
    this.setMenu(null);
    this.setSpectating(null);
  }

  /** The Esc menu is open. */
  get paused(): boolean {
    return this.pause.style.display !== 'none';
  }

  /**
   * Show the Esc menu with this content (escMenu.ts), or hide it (null). Called every frame
   * while it is open; it is redrawn only when the content changes (e.g. the robot is destroyed
   * while an online menu is up).
   */
  setMenu(menu: EscMenu | null): void {
    const key = menu ? JSON.stringify(menu) : '';
    if (key === this.menuKey) return;
    this.menuKey = key;
    this.menu = menu;
    window.clearTimeout(this.copyTimer);
    this.pause.style.display = menu ? '' : 'none';
    if (!menu) return void this.pause.replaceChildren();
    // Issue #159: a redraw of the open menu (the robot destroyed or back, the battle over) keeps
    // the scoreboard element, so its Report / Mute buttons stay the same nodes, focus included.
    const board = this.pause.querySelector<HTMLElement>('.g-pause__board');
    const focused = board?.contains(document.activeElement) ? document.activeElement : null;
    const btn = (a: EscMenuAction): string => {
      if (a === 'resume') return `<button class="by-btn by-btn--primary by-btn--lg" data-action="resume">Resume</button>`;
      if (a === 'settings') return `<button class="by-btn" data-action="settings">Settings</button>`;
      if (a === 'feedback') return `<button class="by-btn" data-action="feedback">Send feedback</button>`;
      if (a === 'leave') return `<button class="by-btn by-btn--danger" data-action="leave">${esc(menu.leaveText)}</button>`;
      const inv = menu.invite!;
      return `
        <div class="g-pause__invite">
          <span class="by-chip g-pause__room"><span class="g-pause__room-k">Room</span><b>${esc(inv.room)}</b></span>
          <button class="by-btn by-btn--sm" data-action="invite">Copy invite</button>
        </div>
        <div class="by-sub g-pause__caveat">${esc(inv.caveat)}</div>
        <div class="by-sub g-pause__copymsg" role="status" aria-live="polite"></div>`;
    };
    this.pause.innerHTML = `
      <div class="by-modal__box g-modal__box g-pause__box ${menu.scoreboard ? 'g-pause__box--board' : ''}">
        <div class="by-modal__title by-panel__title">${esc(menu.title)}</div>
        <div class="by-sub g-pause__line ${menu.warn ? 'g-pause__line--warn' : ''}">${prompts.html(menu.line)}</div>
        <div class="g-pause__btns">${menu.actions.map(btn).join('')}</div>
        ${menu.leaveNote ? `<div class="by-sub">${esc(menu.leaveNote)}</div>` : ''}
        ${menu.scoreboard ? `<div class="board g-pause__board"></div>` : ''}
      </div>`;
    const slot = this.pause.querySelector<HTMLElement>('.g-pause__board');
    if (board && slot) {
      slot.replaceWith(board);
      if (focused instanceof HTMLElement && focused.isConnected) focused.focus({ preventScroll: true });
    }
  }

  /**
   * The scoreboard inside the Esc menu (Hud's worldBoardView); ignored when the menu has none.
   * Patched in place (issue #159), so its Mute / Report buttons keep their hover and focus.
   */
  setBoard(view: BoardView): void {
    const el = this.pause.querySelector<HTMLElement>('.g-pause__board');
    if (el) drawBoard(el, view);
  }

  /** Copy invite: the room's invite link (never the server's join code) to the clipboard. */
  private copyInvite(): void {
    const room = this.menu?.invite?.room;
    if (!room) return;
    const key = this.menuKey;
    void copyText(roomInviteLink(room)).then((ok) => {
      if (key !== this.menuKey) return; // the menu was closed or redrawn meanwhile
      const button = this.pause.querySelector<HTMLButtonElement>('[data-action="invite"]');
      const msg = this.pause.querySelector<HTMLElement>('.g-pause__copymsg');
      if (button) button.textContent = ok ? 'Copied' : 'Copy invite';
      if (msg) msg.textContent = ok ? 'Invite link copied' : `Could not copy. Share room code ${room}.`;
      window.clearTimeout(this.copyTimer);
      this.copyTimer = window.setTimeout(
        () => {
          if (key !== this.menuKey) return;
          if (button) button.textContent = 'Copy invite';
          if (msg) msg.textContent = '';
        },
        ok ? 2000 : 8000,
      );
    });
  }

  /**
   * null hides the bar. `view` (issue #80): 'team' spectating a teammate, 'killcam' following the
   * robot that destroyed you (Next skips it), 'ended' watching any robot after the match.
   */
  setSpectating(name: string | null, canLeave = true, view: SpectateView = 'team'): void {
    const key = `${name}|${canLeave}|${view}`;
    if (key === this.specKey) return;
    this.specKey = key;
    this.spec.style.display = name === null ? 'none' : '';
    if (name === null) return;
    const t = SPECTATE_TEXT[view];
    this.spec.innerHTML = `
      <span class="g-spec__label">${t.label} <b>${esc(name)}</b></span>
      <button class="by-btn by-btn--sm" data-action="next" data-tip="${t.tip}">${t.next}</button>
      ${canLeave ? `<button class="by-btn by-btn--sm by-btn--danger" data-action="leave">Leave to garage</button>` : ''}`;
  }
}
