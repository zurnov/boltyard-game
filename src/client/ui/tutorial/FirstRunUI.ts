// First-time flow screens (issue #22). The rules live in tutorial/*.ts; these only draw:
//  - askPilotName: the one-field "Pilot name" step (live check with the account-name rules)
//  - BootcampPanel: Boot camp's step panel in the Test Yard (step n of N, prompt, Skip)
//  - Spotlight: the garage walkthrough's highlight ring + card (clicks pass through)
//  - bootcampOfferBody: the text of the "Learn the basics?" dialog
//  - ModeCardView: a battle mode's first-time card
//  - LobbyKeys: the controls card, shown inside the online panel
// Shared theme classes only; layout in tutorial.css.

import './tutorial.css';
import { cleanPilotName, PILOT_NAME_MAX, pilotNameProblem } from '../../../shared/net/pilotName';
import { controlsGridHtml } from '../battle/controlsCard';
import { prompts } from '../../promptHub';
import { actionOf, credits, esc, h } from '../dom';
import { uiZoom } from '../scale';
import type { BootcampView } from '../../tutorial/bootcamp';
import type { ModeCard } from '../../tutorial/onboarding';
import type { TourRun, TourView } from '../../tutorial/garageTour';

// ------------------------------------------------------------------ name step

/** Ask for a pilot name (prefilled with `suggestion`); resolves with the cleaned name. Never cancels. */
export function askPilotName(parent: HTMLElement, suggestion: string): Promise<string> {
  return new Promise((resolve) => {
    const el = h('div', 'by-modal g-modal g-namestep');
    el.innerHTML = `
      <div class="by-modal__box g-modal__box" role="dialog" aria-modal="true" aria-labelledby="g-namestep-title">
        <div class="by-modal__title by-panel__title" id="g-namestep-title">Pilot name</div>
        <div class="g-modal__body">What should other pilots call you? This name is shown over your robot in online battles. You can keep the one we picked.</div>
        <input class="by-input g-input" data-k="pilot-name" maxlength="${PILOT_NAME_MAX + 8}" aria-label="Pilot name" autocomplete="nickname" spellcheck="false" value="${esc(suggestion)}" />
        <div class="by-sub g-namestep__err" role="status"></div>
        <div class="by-sub">3–${PILOT_NAME_MAX} letters, digits, spaces or - _ .</div>
        <div class="by-modal__actions g-modal__actions"><button class="by-btn by-btn--primary" data-m="ok">Continue</button></div>
      </div>`;
    const input = el.querySelector<HTMLInputElement>('input')!;
    const err = el.querySelector<HTMLElement>('.g-namestep__err')!;
    const ok = el.querySelector<HTMLButtonElement>('[data-m="ok"]')!;
    const check = (): string | null => {
      const why = pilotNameProblem(input.value);
      err.textContent = why ?? '';
      ok.disabled = !!why;
      return why;
    };
    const submit = (): void => {
      if (check()) return input.focus();
      el.remove();
      resolve(cleanPilotName(input.value)!);
    };
    input.addEventListener('input', () => check());
    el.addEventListener('keydown', (e) => {
      // the garage's own Esc / shortcuts must not act behind this step
      e.stopPropagation();
      if (e.key !== 'Enter') return;
      // without this the same key press would also click the next dialog's focused button
      e.preventDefault();
      submit();
    });
    ok.addEventListener('click', submit);
    parent.appendChild(el);
    input.focus();
    input.select();
  });
}

// ------------------------------------------------------------------ Boot camp panel

export class BootcampPanel {
  private readonly el: HTMLDivElement;
  private key = '';

  constructor(parent: HTMLElement, onSkip: () => void) {
    this.el = h('div', 'by-panel by-panel--glass g-bootcamp');
    this.el.style.display = 'none';
    this.el.addEventListener('click', (e) => {
      if (actionOf(e)?.action === 'bootcamp-skip') onSkip();
    });
    parent.appendChild(this.el);
  }

  show(v: BootcampView, reward = ''): void {
    const key = JSON.stringify(v) + reward;
    this.el.style.display = '';
    if (key === this.key) return;
    this.key = key;
    this.el.classList.toggle('is-complete', v.done);
    const pips = Array.from({ length: v.total }, (_, i) => `<span class="g-bootcamp__pip ${i < v.index || v.done ? 'is-done' : i === v.index ? 'is-now' : ''}"></span>`).join('');
    this.el.innerHTML = `
      <div class="g-bootcamp__head">
        <span class="g-bootcamp__step">BOOT CAMP ${v.done ? '' : `· ${v.index + 1} / ${v.total}`}</span>
        <span class="g-bootcamp__title" data-step="${esc(v.id)}">${esc(v.title)}</span>
        <span class="g-grow"></span>
        ${v.done ? '' : '<button class="by-btn by-btn--ghost by-btn--sm" data-action="bootcamp-skip" data-tip="Leave Boot camp. Settings can start it again.">Skip</button>'}
      </div>
      <div class="g-bootcamp__prompt">${esc(v.done ? `Well done. ${reward}Back to the garage…` : '')}${v.done ? '' : prompts.html(v.prompt)}</div>
      <div class="g-bootcamp__pips">${pips}</div>`;
  }

  hide(): void {
    this.el.style.display = 'none';
    this.key = '';
  }
}

// ------------------------------------------------------------------ garage spotlight

export interface SpotlightHooks {
  /** The garage as it is now (null: not on screen, e.g. in a battle: the spotlight hides). */
  view(): TourView | null;
  /** Steps finished or the walkthrough skipped. */
  finished(skipped: boolean): void;
}

/** Draws a TourRun over the garage: ring on the first target on screen, a card with the text. */
export class Spotlight {
  private readonly root: HTMLDivElement;
  private readonly ring: HTMLDivElement;
  private readonly card: HTMLDivElement;
  private raf = 0;
  private cardKey = '';
  private closed = false;

  constructor(
    parent: HTMLElement,
    private readonly run: TourRun,
    private readonly hooks: SpotlightHooks,
    private readonly opts: { title: string; skipText: string; total: number },
  ) {
    this.root = h('div', 'g-spot');
    this.ring = h('div', 'g-spot__ring');
    this.card = h('div', 'by-panel by-panel--glass g-spot__card');
    this.root.append(this.ring, this.card);
    this.card.addEventListener('click', (e) => {
      const a = (e.target as HTMLElement).closest<HTMLElement>('[data-spot]')?.dataset.spot;
      if (a === 'next') this.run.pressNext();
      if (a === 'skip') this.close(true);
    });
    parent.appendChild(this.root);
    this.tick();
  }

  private readonly tick = (): void => {
    if (this.closed) return;
    this.raf = requestAnimationFrame(this.tick);
    const v = this.hooks.view();
    if (!v) {
      this.root.style.display = 'none';
      return;
    }
    this.run.update(v);
    if (this.run.done) return this.close(false);
    this.root.style.display = '';
    this.draw();
  };

  /** Position ring + card in the root's own (zoomed) px from window-px rects. */
  private draw(): void {
    const step = this.run.current!;
    const target = this.findTarget();
    const r0 = this.root.getBoundingClientRect();
    const z = uiZoom(this.root) || 1;
    const W = r0.width / z;
    const H = r0.height / z;
    let box: { x: number; y: number; w: number; h: number } | null = null;
    if (target) {
      const r = target.getBoundingClientRect();
      const pad = 6;
      box = { x: (r.left - r0.left) / z - pad, y: (r.top - r0.top) / z - pad, w: r.width / z + pad * 2, h: r.height / z + pad * 2 };
      Object.assign(this.ring.style, { display: '', left: `${box.x}px`, top: `${box.y}px`, width: `${box.w}px`, height: `${box.h}px` });
    } else this.ring.style.display = 'none';
    const idx = this.opts.total > 1 ? ` · ${Math.min(this.opts.total, this.run.index + 1)} / ${this.opts.total}` : '';
    const key = `${step.id}|${idx}`;
    if (key !== this.cardKey) {
      this.cardKey = key;
      this.card.dataset.step = step.id;
      this.card.innerHTML = `
        <div class="by-sub g-bootcamp__step">${esc(this.opts.title)}${idx}</div>
        <div>${esc(step.text)}</div>
        <div class="g-spot__foot"><button class="by-btn by-btn--ghost by-btn--sm" data-spot="skip">${esc(this.opts.skipText)}</button><span class="g-grow"></span>${step.next ? '<button class="by-btn by-btn--primary by-btn--sm" data-spot="next">Got it</button>' : ''}</div>`;
    }
    // the card goes below the target, else above it, else beside it; always fully on screen
    const cw = this.card.offsetWidth;
    const ch = this.card.offsetHeight;
    let x = W / 2 - cw / 2;
    let y = 90;
    if (box) {
      x = box.x + box.w / 2 - cw / 2;
      y = box.y + box.h + 10;
      if (y + ch > H - 8) y = box.y - ch - 10;
      if (y < 8) {
        y = Math.max(8, Math.min(H - ch - 8, box.y));
        x = box.x + box.w + 12 + cw < W ? box.x + box.w + 12 : box.x - cw - 12;
      }
    }
    this.card.style.left = `${Math.max(8, Math.min(W - cw - 8, x))}px`;
    this.card.style.top = `${Math.max(8, Math.min(H - ch - 8, y))}px`;
  }

  private findTarget(): HTMLElement | null {
    for (const sel of this.run.targets()) {
      for (const el of document.querySelectorAll<HTMLElement>(sel)) {
        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) return el;
      }
    }
    return null;
  }

  /** The highlighted element now, for checks (null: none). */
  get target(): HTMLElement | null {
    return this.closed ? null : this.findTarget();
  }

  close(skipped: boolean): void {
    if (this.closed) return;
    this.dispose();
    this.hooks.finished(skipped);
  }

  /** Remove without reporting (the profile was reset, a new walkthrough starts). */
  dispose(): void {
    this.closed = true;
    cancelAnimationFrame(this.raf);
    this.root.remove();
  }
}

// ------------------------------------------------------------------ Boot camp offer

/** Body of the "Learn the basics?" dialog (shown with the garage's confirm). */
export function bootcampOfferBody(reward: number): string {
  return `<p>Learn the basics in the Test Yard: driving, the left and right guns, switching a weapon, a device, pick-ups, breaking a module, destroying a target and carrying a battery. About 3 minutes; skip at any point.</p><p class="by-sub">Reward: ${credits(reward)} and the parts for your first module. You can play it again from Settings.</p>`;
}

// ------------------------------------------------------------------ mode card

export class ModeCardView {
  private readonly el: HTMLDivElement;
  private timer = 0;

  constructor(parent: HTMLElement) {
    this.el = h('div', 'by-panel by-panel--glass g-modecard');
    this.el.style.display = 'none';
    this.el.addEventListener('click', (e) => {
      if (actionOf(e)?.action === 'modecard-ok') this.hide();
    });
    parent.appendChild(this.el);
  }

  show(c: ModeCard, seconds = 14): void {
    this.el.innerHTML = `
      <div class="by-panel__title">${esc(c.title)} <span class="by-sub">· first time</span></div>
      <ul>${c.lines.map((l) => `<li>${prompts.html(l)}</li>`).join('')}</ul>
      <button class="by-btn by-btn--sm g-modecard__ok" data-action="modecard-ok">Got it</button>`;
    this.el.style.display = '';
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => this.hide(), seconds * 1000);
  }

  hide(): void {
    clearTimeout(this.timer);
    this.el.style.display = 'none';
  }
}

// ------------------------------------------------------------------ controls card in the lobby

/** The keys as a compact strip; the online panel shows it at the top of its box (OnlineFlow.setExtra), never over the lobby. */
export class LobbyKeys {
  readonly el: HTMLDivElement;

  constructor(onDone: () => void) {
    this.el = h('div', 'by-panel g-lobbykeys');
    this.el.innerHTML = `<div class="g-lobbykeys__head"><span class="by-panel__title">Controls</span><span class="by-sub">for your first battle</span><span class="g-grow"></span><button class="by-btn by-btn--sm" data-action="lobbykeys-ok">Got it</button></div>${controlsGridHtml(true, prompts.context)}`;
    this.el.addEventListener('click', (e) => {
      if (actionOf(e)?.action === 'lobbykeys-ok') onDone();
    });
  }
}
