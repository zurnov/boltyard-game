// Party invite toasts (issue #125, parties 6/6): a friend's invite (Join / Dismiss) or, for a
// party leader, a friend asking to join (Accept / Decline), bottom-right over the garage, the
// results screen and a battle (in a battle, Esc frees the pointer to press them; an accept there
// waits for the battle's end on the server). Each counts down its 60 s and then reads "Invite
// expired"; one the server withdraws says why. What they show is net/partyInvites.ts (InviteTray);
// names are set with textContent, never as HTML. Accepting while in a party of two or more asks
// once more ("Leave party and join"), as the design's confirmation.

import type { InviteTray, ToastView } from '../../net/partyInvites';
import { h } from '../dom';
import '../garage/party.css';

export interface InviteToastHooks {
  /** Answer an invite or an ask (accept true: Join / Accept). */
  answer(id: number, accept: boolean): void;
  /** Whether accepting an invite leaves a party of two or more first (the button asks once more). */
  leavesParty(): boolean;
}

export class InviteToasts {
  readonly root: HTMLDivElement;
  private timer = 0;
  /** The toast whose Join was pressed once (leaving a party: a second press accepts). */
  private armed: number | null = null;

  constructor(
    parent: HTMLElement,
    private readonly tray: InviteTray,
    private readonly hooks: InviteToastHooks,
  ) {
    this.root = h('div', 'inv-toasts');
    this.root.setAttribute('aria-live', 'polite');
    parent.appendChild(this.root);
    this.root.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-inv]');
      if (!b || b.disabled) return;
      const id = Number(b.closest<HTMLElement>('[data-invite]')?.dataset.invite);
      if (!Number.isInteger(id)) return;
      const accept = b.dataset.inv === 'join';
      const kind = b.closest<HTMLElement>('[data-invite]')?.dataset.kind;
      if (accept && kind === 'invite' && this.armed !== id && this.hooks.leavesParty()) {
        this.armed = id;
        return this.render();
      }
      this.armed = null;
      if (this.tray.answered(id)) this.hooks.answer(id, accept);
      this.render();
    });
  }

  /** Draw the toasts now; while any is up, again every second (the countdown, expiry, fading out). */
  render(): void {
    window.clearTimeout(this.timer);
    const toasts = this.tray.view(performance.now());
    this.root.replaceChildren(...toasts.map((t) => this.toast(t)));
    if (toasts.length) this.timer = window.setTimeout(() => this.render(), 1000);
  }

  private toast(t: ToastView): HTMLElement {
    const el = h('div', `inv-toast is-${t.state}`);
    el.dataset.invite = String(t.id);
    el.dataset.kind = t.kind;
    el.dataset.state = t.state;
    el.setAttribute('role', 'status');
    const text = h('div', 'inv-toast__text');
    text.textContent = t.text;
    el.append(text);
    if (t.state !== 'live') return el;
    const time = h('span', 'by-sub inv-toast__time');
    time.textContent = `${t.seconds} s`;
    const armed = this.armed === t.id;
    const yes = h('button', 'by-btn by-btn--sm by-btn--primary');
    yes.dataset.inv = 'join';
    yes.textContent = t.kind === 'ask' ? 'Accept' : armed ? 'Leave party and join' : 'Join';
    const no = h('button', 'by-btn by-btn--sm by-btn--ghost');
    no.dataset.inv = 'dismiss';
    no.textContent = t.kind === 'ask' ? 'Decline' : 'Dismiss';
    const row = h('div', 'inv-toast__row');
    row.append(time, yes, no);
    el.append(row);
    return el;
  }
}
