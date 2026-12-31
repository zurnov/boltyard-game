// Issue #45: the garage's "Update available" chip (net/updateCheck.ts decides when). A small
// button centred under PLAY: it never blocks anything, and a click reloads the page. Lives in the
// garage's root, so it is never on screen while the garage is hidden (a battle).

import type { UpdateChip } from '../../net/updateCheck';

const TEXT: Record<Exclude<UpdateChip, null>, { label: string; tip: string }> = {
  available: { label: 'Update available · Reload', tip: 'A new version of BOLTYARD is out. Reload the page to get it.' },
  required: { label: 'The game was updated · Reload', tip: 'The server runs a newer version of the game. Reload the page to play online.' },
};

export class UpdateChipView {
  readonly el: HTMLButtonElement;
  private shown: UpdateChip = null;

  constructor(parent: HTMLElement, reload: () => void = () => window.location.reload()) {
    this.el = document.createElement('button');
    this.el.type = 'button';
    this.el.className = 'by-btn g-update';
    this.el.hidden = true;
    this.el.addEventListener('click', () => reload());
    parent.appendChild(this.el);
  }

  /** What the chip shows now (null: hidden). */
  get state(): UpdateChip {
    return this.shown;
  }

  render(chip: UpdateChip): void {
    if (chip === this.shown) return;
    this.shown = chip;
    this.el.hidden = chip === null;
    if (!chip) return;
    this.el.textContent = TEXT[chip].label;
    this.el.dataset.tip = TEXT[chip].tip;
    this.el.classList.toggle('by-btn--primary', chip === 'required');
  }
}
