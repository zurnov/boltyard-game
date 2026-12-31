// "Send feedback" (issue #46): a small modal from the battle's Esc menu or the results screen.
// A text box (500 characters, with a counter), "Attach my last battle's performance numbers",
// and a line saying what goes with it (mode, map, game version) and who reads it. Keys typed in
// it never reach the game (no Esc pause toggle, no Enter on the results' main button).

import { FEEDBACK_TEXT_MAX } from '../../../shared/net/reports';
import type { FeedbackContext, FeedbackResult } from '../../net/feedback';
import { h } from '../dom';

/** Closes the dialog that is open now (one at a time). */
let closeOpen: (() => void) | null = null;

/** Open the dialog over `parent`; `send` gets the text and whether to attach the numbers. Cancel, Esc or a click outside close it. */
export function openFeedbackDialog(parent: HTMLElement, ctx: FeedbackContext, send: (text: string, attachPerf: boolean) => Promise<FeedbackResult>): void {
  closeOpen?.();
  const modal = h('div', 'by-modal g-modal g-feedback');
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-label', 'Send feedback');
  const box = h('div', 'by-modal__box g-modal__box g-feedback__box');
  const title = h('div', 'by-modal__title by-panel__title', 'Send feedback');
  const sub = h('div', 'by-sub');
  sub.textContent = 'Something felt wrong or broke? Tell whoever runs this server. The mode, the map and the game version go with it. Please write nothing personal.';
  const text = h('textarea', 'by-input g-feedback__text');
  text.maxLength = FEEDBACK_TEXT_MAX;
  text.rows = 5;
  text.placeholder = 'What happened?';
  text.setAttribute('aria-label', 'Your feedback');
  const count = h('div', 'by-sub g-feedback__count');
  const perf = h('label', 'by-toggle g-feedback__perf');
  perf.innerHTML = `<input type="checkbox" data-perf${ctx.perf ? '' : ' disabled'}/><span class="by-toggle__track"></span><span>Attach my last battle's performance numbers</span>`;
  const check = perf.querySelector<HTMLInputElement>('input')!;
  const status = h('div', 'by-sub g-feedback__status');
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  const actions = h('div', 'by-modal__actions');
  const cancel = h('button', 'by-btn by-btn--ghost', 'Cancel');
  cancel.type = 'button';
  const ok = h('button', 'by-btn by-btn--primary', 'Send');
  ok.type = 'button';
  ok.dataset.action = 'feedback-send';
  actions.append(cancel, ok);
  box.append(title, sub, text, count, perf, status, actions);
  modal.appendChild(box);

  let sending = false;
  let done = false;
  const update = (): void => {
    count.textContent = `${text.value.length} / ${FEEDBACK_TEXT_MAX}`;
    ok.disabled = sending || done || !text.value.trim();
  };
  const close = (): void => {
    modal.remove();
    window.removeEventListener('keydown', onKey, true);
    if (closeOpen === close) closeOpen = null;
  };
  closeOpen = close;
  const onKey = (e: KeyboardEvent): void => {
    if (e.key !== 'Escape') return;
    e.stopPropagation();
    e.preventDefault();
    close();
  };
  // Keys typed into the box are the box's: the game and the results screen listen on window.
  for (const type of ['keydown', 'keyup', 'keypress'] as const) modal.addEventListener(type, (e) => e.stopPropagation());
  text.addEventListener('input', update);
  modal.addEventListener('click', (e) => {
    e.stopPropagation();
    if (e.target === modal || e.target === cancel) close();
  });
  ok.addEventListener('click', () => {
    if (ok.disabled) return;
    sending = true;
    status.textContent = 'Sending…';
    update();
    void send(text.value, check.checked).then((r) => {
      sending = false;
      if (r.ok) {
        done = true;
        status.textContent = 'Thanks — sent.';
        text.disabled = true;
        window.setTimeout(close, 1400);
      } else status.textContent = r.message;
      update();
    });
  });
  window.addEventListener('keydown', onKey, true);
  update();
  parent.appendChild(modal);
  text.focus();
}
