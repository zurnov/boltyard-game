// Small DOM helpers shared by the garage screens, the battle overlay and the Online panel:
// element builder, escaping, clipboard copy, modal confirm/prompt, toasts and a delegated
// tooltip. Appearance comes only from the shared theme classes (ui/theme/theme.css); layout
// lives in ui/garage/garage.css (copyText's off-screen buffer is positioned inline).

import { esc, fmt, plural } from './format';
import { focusShown } from './nav/navMode';
import { uiZoom } from './scale';

export { esc, fmt, plural };

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', html = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html) e.innerHTML = html;
  return e;
}

export function credits(n: number): string {
  return `<span class="g-cr by-num">⛁ ${fmt(Math.round(n))}</span>`;
}

/**
 * Copy text to the clipboard; resolves whether it worked. Without the Clipboard API (or when
 * it refuses) falls back to a hidden selection + execCommand('copy').
 */
export function copyText(text: string): Promise<boolean> {
  const fallback = (): boolean => {
    try {
      const ta = document.createElement('textarea');
      ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  };
  if (!navigator.clipboard?.writeText) return Promise.resolve(fallback());
  return navigator.clipboard.writeText(text).then(
    () => true,
    () => fallback(),
  );
}

/** Find the closest ancestor (or self) with `data-action` inside `root`. */
export function actionOf(e: Event): { el: HTMLElement; action: string } | null {
  const el = (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-action]');
  if (!el || (el as HTMLButtonElement).disabled) return null;
  return { el, action: el.dataset.action! };
}

export interface ModalOptions {
  title: string;
  body: string;
  ok?: string;
  cancel?: string | null;
  danger?: boolean;
}

/** One modal at a time; Esc / Cancel resolve false. */
export class Overlays {
  private modal: { el: HTMLElement; resolve: (v: string | null) => void } | null = null;
  private toastEl: HTMLElement | null = null;
  private toastTimer = 0;
  readonly tip: HTMLDivElement;
  private tipProvider: ((el: HTMLElement) => string | null) | null = null;
  private tipTarget: HTMLElement | null = null;

  constructor(private readonly root: HTMLElement) {
    this.tip = h('div', 'by-tooltip g-tip');
    this.tip.style.display = 'none';
    root.appendChild(this.tip);
    root.addEventListener('mouseover', (e) => this.onOver(e));
    root.addEventListener('mousemove', (e) => this.place(e));
    root.addEventListener('mouseleave', () => this.hideTip());
    // Issue #65: the keyboard or the pad shows a focused element's tip too, beside it
    root.addEventListener('focusin', (e) => this.onFocus(e));
    root.addEventListener('focusout', () => {
      if (this.tipByFocus) this.hideTip();
    });
  }

  /** The tip on screen belongs to the focused element (not the mouse). */
  private tipByFocus = false;

  private onFocus(e: FocusEvent): void {
    const el = (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-tip],[data-tip-part],[data-tip-module]') ?? null;
    if (!el || !(e.target instanceof HTMLElement) || !focusShown(e.target)) return;
    const html = el.dataset.tip ? esc(el.dataset.tip) : (this.tipProvider?.(el) ?? null);
    if (!html) return;
    this.tip.innerHTML = html;
    this.tip.style.display = '';
    this.tipTarget = el;
    this.tipByFocus = true;
    // beside the element: right of it, else left, top-aligned and kept on screen (root px, see place)
    const r = this.root.getBoundingClientRect();
    const z = uiZoom(this.root);
    const b = el.getBoundingClientRect();
    const W = r.width / z;
    const H = r.height / z;
    const w = this.tip.offsetWidth;
    const hh = this.tip.offsetHeight;
    const right = (b.right - r.left) / z + 10;
    const left = (b.left - r.left) / z - w - 10;
    const x = right + w <= W - 8 ? right : Math.max(8, left);
    const y = Math.max(8, Math.min(H - hh - 8, (b.top - r.top) / z));
    this.tip.style.left = `${x}px`;
    this.tip.style.top = `${y}px`;
  }

  get modalOpen(): boolean {
    return !!this.modal;
  }

  setTipProvider(fn: (el: HTMLElement) => string | null): void {
    this.tipProvider = fn;
  }

  private onOver(e: MouseEvent): void {
    const el = (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-tip],[data-tip-part],[data-tip-module]') ?? null;
    if (el === this.tipTarget) return;
    this.tipTarget = el;
    if (!el) return this.hideTip();
    const html = el.dataset.tip ? esc(el.dataset.tip) : (this.tipProvider?.(el) ?? null);
    if (!html) return this.hideTip();
    this.tip.innerHTML = html;
    this.tip.style.display = '';
    this.tipByFocus = false;
    this.place(e);
  }

  private place(e: MouseEvent): void {
    if (this.tip.style.display === 'none' || this.tipByFocus) return;
    // The root may be zoomed by the UI scale (ui/scale.ts): pointer and rect are in window
    // px, left/top/offsetWidth in the root's own (unzoomed) px.
    const r = this.root.getBoundingClientRect();
    const z = uiZoom(this.root);
    const W = r.width / z;
    const H = r.height / z;
    const px = (e.clientX - r.left) / z;
    const py = (e.clientY - r.top) / z;
    const w = this.tip.offsetWidth;
    const hh = this.tip.offsetHeight;
    let x = px + 16;
    let y = py + 16;
    if (x + w > W - 8) x = px - w - 12;
    if (y + hh > H - 8) y = Math.max(8, H - hh - 8);
    this.tip.style.left = `${x}px`;
    this.tip.style.top = `${y}px`;
  }

  hideTip(): void {
    this.tip.style.display = 'none';
    this.tipTarget = null;
    this.tipByFocus = false;
  }

  confirm(o: ModalOptions): Promise<boolean> {
    return this.open(o, null).then((v) => v !== null);
  }

  prompt(o: ModalOptions & { value: string; maxLength?: number }): Promise<string | null> {
    return this.open(o, o.value, o.maxLength);
  }

  private open(o: ModalOptions, inputValue: string | null, maxLength = 18): Promise<string | null> {
    this.close(null);
    this.hideTip();
    return new Promise((resolve) => {
      const el = h('div', 'by-modal g-modal');
      el.innerHTML = `
        <div class="by-modal__box g-modal__box" role="dialog" aria-modal="true">
          <div class="by-modal__title by-panel__title">${esc(o.title)}</div>
          <div class="g-modal__body">${o.body}</div>
          ${inputValue !== null ? `<input class="by-input g-input" maxlength="${maxLength}" value="${esc(inputValue)}" />` : ''}
          <div class="by-modal__actions g-modal__actions">
            ${o.cancel === null ? '' : `<button class="by-btn by-btn--ghost" data-m="cancel">${esc(o.cancel ?? 'Cancel')}</button>`}
            <button class="by-btn ${o.danger ? 'by-btn--danger' : 'by-btn--primary'}" data-m="ok">${esc(o.ok ?? 'OK')}</button>
          </div>
        </div>`;
      const input = el.querySelector<HTMLInputElement>('input');
      el.addEventListener('click', (e) => {
        const m = (e.target as HTMLElement).closest<HTMLElement>('[data-m]')?.dataset.m;
        if (m === 'ok') this.close(input ? input.value : '');
        else if (m === 'cancel' || e.target === el) this.close(null);
      });
      el.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') this.close(input ? input.value : '');
      });
      this.root.appendChild(el);
      this.modal = { el, resolve };
      (input ?? el.querySelector<HTMLElement>('[data-m="ok"]'))?.focus();
      input?.select();
    });
  }

  close(value: string | null): void {
    if (!this.modal) return;
    const m = this.modal;
    this.modal = null;
    m.el.remove();
    m.resolve(value);
  }

  toast(msg: string, kind: 'info' | 'good' | 'bad' = 'info', ms = 2600): void {
    if (!this.toastEl) {
      this.toastEl = h('div', 'by-toast g-toast');
      this.root.appendChild(this.toastEl);
    }
    this.toastEl.className = `by-toast g-toast${kind === 'info' ? '' : ` by-toast--${kind}`}`;
    this.toastEl.innerHTML = msg;
    this.toastEl.style.display = '';
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => {
      if (this.toastEl) this.toastEl.style.display = 'none';
    }, ms);
  }
}
