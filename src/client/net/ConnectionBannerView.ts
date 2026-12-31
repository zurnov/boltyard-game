// Issue #26: the battle's connection banner, top centre: "Connection unstable…", "Reconnecting…
// attempt 2 of 5" with a spinner, "Connection lost" with Rejoin battle, and so on. The words and
// buttons come from connectionState.ts (bannerCopy); this only draws them (styles: online.css).
// While the connection is lost the battle behind it is dimmed (`net-frozen` on the parent).

import { esc } from '../ui/dom';
import { bannerCopy, type BannerAction, type BannerCopy, type ConnectionBanner } from './connectionState';

const LABEL: Record<BannerAction, string> = { rejoin: 'Rejoin battle', garage: 'Garage' };

export class ConnectionBannerView {
  private readonly el: HTMLElement;
  private shown = '';

  constructor(
    private readonly parent: HTMLElement,
    onAction: (a: BannerAction) => void,
  ) {
    this.el = document.createElement('div');
    this.el.className = 'net-banner';
    this.el.hidden = true;
    this.el.setAttribute('role', 'status');
    this.el.setAttribute('aria-live', 'polite');
    this.el.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-banner]');
      if (b) onAction(b.dataset.banner as BannerAction);
    });
    parent.appendChild(this.el);
  }

  /** Draw the banner for this state (cheap when nothing changed). */
  show(b: ConnectionBanner): void {
    const c = bannerCopy(b);
    const frozen = b.kind === 'reconnecting' || b.kind === 'lost';
    this.parent.classList.toggle('net-frozen', frozen);
    const key = c ? JSON.stringify(c) : '';
    if (key === this.shown) return;
    this.shown = key;
    this.el.hidden = !c;
    this.el.dataset.kind = b.kind;
    if (c) this.render(c);
  }

  private render(c: BannerCopy): void {
    this.el.dataset.tone = c.tone;
    // our own words and numbers, escaped all the same
    this.el.innerHTML = `
      ${c.spinner ? '<span class="net-banner__spin" aria-hidden="true"></span>' : ''}
      <span class="net-banner__words"><b class="net-banner__text">${esc(c.text)}</b>${c.detail ? `<span class="net-banner__detail">${esc(c.detail)}</span>` : ''}</span>
      ${c.actions.map((a) => `<button type="button" class="by-btn by-btn--sm ${a === 'rejoin' ? '' : 'by-btn--ghost'} net-banner__btn" data-banner="${a}">${LABEL[a]}</button>`).join('')}`;
  }

  dispose(): void {
    this.parent.classList.remove('net-frozen');
    this.el.remove();
  }
}
