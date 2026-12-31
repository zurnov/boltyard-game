// "Report <pilot>" (issue #38): a small modal with the reasons, opened from a lobby seat or the
// online scoreboard. The choice is sent as `report`; the server keeps it for whoever runs it
// (with the room's recent chat) and never tells the reported pilot. The name is shown with
// textContent (it comes from another player).

import { REPORT_REASONS, type ReportReason } from '../../../shared/net/protocol';
import { h } from '../dom';

export const REPORT_REASON_LABELS: Record<ReportReason, string> = {
  name: 'Offensive name',
  chat: 'Abusive chat',
  cheating: 'Cheating',
  other: 'Something else',
};

/**
 * Open the dialog over `parent`; `send` gets the reason picked (Cancel, Esc or a click outside close it).
 * `about`: what the operator sees with it (issue #120: a report from the party strip carries the party chat).
 */
export function openReportDialog(parent: HTMLElement, name: string, send: (reason: ReportReason) => void, about?: string): void {
  const modal = h('div', 'by-modal g-modal net-report');
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-label', `Report ${name}`);
  const box = h('div', 'by-modal__box g-modal__box');
  const title = h('div', 'by-modal__title by-panel__title');
  title.textContent = `Report ${name}`;
  const sub = h('div', 'by-sub');
  sub.textContent = `What is wrong? ${about ?? 'Whoever runs this server sees your report with the recent chat of this room. The pilot is not told.'}`;
  const reasons = h('div', 'net-report__reasons');
  for (const r of REPORT_REASONS) {
    const b = h('button', 'by-btn');
    b.type = 'button';
    b.dataset.reason = r;
    b.textContent = REPORT_REASON_LABELS[r];
    reasons.appendChild(b);
  }
  const actions = h('div', 'by-modal__actions');
  const cancel = h('button', 'by-btn by-btn--ghost');
  cancel.type = 'button';
  cancel.textContent = 'Cancel';
  actions.appendChild(cancel);
  box.append(title, sub, reasons, actions);
  modal.appendChild(box);
  const close = (): void => {
    modal.remove();
    window.removeEventListener('keydown', onKey, true);
  };
  const onKey = (e: KeyboardEvent): void => {
    if (e.key !== 'Escape') return;
    e.stopPropagation();
    e.preventDefault();
    close();
  };
  modal.addEventListener('click', (e) => {
    e.stopPropagation();
    const t = e.target as HTMLElement;
    const reason = t.closest<HTMLElement>('[data-reason]')?.dataset.reason as ReportReason | undefined;
    if (reason) {
      send(reason);
      close();
    } else if (t === modal || t === cancel) close();
  });
  window.addEventListener('keydown', onKey, true);
  parent.appendChild(modal);
  reasons.querySelector<HTMLButtonElement>('button')?.focus();
}
