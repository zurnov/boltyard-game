// Issue #80: the death recap card on screen. After the local robot is destroyed it shows for
// RECAP_SECONDS (real time) beside the kill cam and the spectator bar: who destroyed you and with
// what, how much durability they have left, the damage you took in the last 10 s by source and
// weapon, the order your modules broke, and one tip (markup: deathRecapView.ts). Any key (not one
// still held or pressed in the first moment, while the player was fighting) or a click closes it.

import './deathRecap.css';
import type { DeathRecap } from '../../match/deathRecap';
import { deathRecapHtml } from './deathRecapView';

/** How long the card stays up, real seconds. */
export const RECAP_SECONDS = 6;
/** Keys pressed this soon after it shows (still fighting) do not close it, seconds. */
const KEY_GRACE = 0.4;

/** The card (one per battle overlay). */
export class DeathRecapCard {
  readonly el: HTMLDivElement;
  private left = 0;
  private shownFor = 0;
  private readonly onKey = (e: KeyboardEvent): void => {
    if (!e.repeat && this.shownFor >= KEY_GRACE) this.hide();
  };

  constructor(parent: HTMLElement) {
    this.el = document.createElement('div');
    this.el.className = 'by-panel by-panel--glass dr-card';
    this.el.setAttribute('role', 'status');
    this.el.style.display = 'none';
    this.el.addEventListener('click', () => this.hide());
    parent.appendChild(this.el);
  }

  get shown(): boolean {
    return this.left > 0;
  }

  show(r: DeathRecap): void {
    this.el.innerHTML = deathRecapHtml(r);
    this.el.style.display = '';
    this.left = RECAP_SECONDS;
    this.shownFor = 0;
    window.addEventListener('keydown', this.onKey);
  }

  /** One frame, `dt` real seconds. */
  tick(dt: number): void {
    if (this.left <= 0) return;
    this.shownFor += dt;
    this.left -= dt;
    if (this.left <= 0) this.hide();
  }

  hide(): void {
    this.left = 0;
    this.el.style.display = 'none';
    window.removeEventListener('keydown', this.onKey);
  }
}
