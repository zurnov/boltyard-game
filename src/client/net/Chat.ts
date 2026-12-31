// Online chat line (Stage 6, §2.4 "Enter: chat"): Enter opens a one-line input at the left,
// Tab switches team / all, Enter sends, Esc cancels. Received lines go to the HUD's left
// feed via Hud.pushSystem (textContent, so nothing is ever parsed as HTML). The server
// cleans, caps (120 chars) and rate-limits every line.

import { MAX_CHAT_LENGTH } from '../../shared/net/protocol';

export class ChatBox {
  private root: HTMLDivElement | null = null;
  private tag: HTMLSpanElement | null = null;
  private team = true;
  private readonly abort = new AbortController();

  constructor(
    private readonly parent: HTMLElement,
    private readonly o: {
      /** May the chat open now (online battle, not paused)? */
      enabled(): boolean;
      send(text: string, team: boolean): void;
      /** Opened / closed (Game releases / re-captures the mouse and the keys). */
      changed(open: boolean): void;
    },
  ) {
    window.addEventListener(
      'keydown',
      (e) => {
        if (e.key !== 'Enter' || e.repeat || this.root || !this.o.enabled()) return;
        const t = e.target as HTMLElement | null;
        if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
        e.preventDefault();
        this.open();
      },
      { signal: this.abort.signal },
    );
  }

  get isOpen(): boolean {
    return !!this.root;
  }

  open(): void {
    if (this.root) return;
    const root = document.createElement('div');
    root.className = 'net-chat';
    const tag = document.createElement('span');
    tag.className = 'net-chat__tag';
    const input = document.createElement('input');
    input.className = 'net-chat__input';
    input.maxLength = MAX_CHAT_LENGTH;
    input.spellcheck = false;
    input.autocomplete = 'off';
    input.setAttribute('aria-label', 'Chat message');
    const hint = document.createElement('span');
    hint.className = 'net-chat__hint';
    hint.textContent = 'Enter send · Tab team/all · Esc cancel';
    root.append(tag, input, hint);
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') {
        e.preventDefault();
        const text = input.value.trim();
        if (text) this.o.send(text, this.team);
        this.close();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        this.close();
      } else if (e.key === 'Tab') {
        e.preventDefault();
        this.team = !this.team;
        this.paintTag();
      }
    });
    input.addEventListener('keyup', (e) => e.stopPropagation());
    input.addEventListener('blur', () => window.setTimeout(() => this.root === root && this.close(), 0));
    this.parent.appendChild(root);
    this.root = root;
    this.tag = tag;
    this.paintTag();
    this.o.changed(true);
    input.focus();
  }

  private paintTag(): void {
    if (!this.tag) return;
    this.tag.textContent = this.team ? 'TEAM' : 'ALL';
    this.tag.classList.toggle('is-all', !this.team);
  }

  close(): void {
    if (!this.root) return;
    this.root.remove();
    this.root = this.tag = null;
    this.o.changed(false);
  }

  dispose(): void {
    this.close();
    this.abort.abort();
  }
}
