// The network readout on screen (Settings → "Network readout"; online battles only): ping,
// corrections and stalls of the last minute. The wording and colours are in netReadout.ts.
// It sits in the HUD's top-left column, under the pilot card (styles: online.css).

import { netReadoutLevel, netReadoutLines, type NetReadout } from './netReadout';

/** The readout's element: created when the readout is switched on in an online battle, disposed when it goes. */
export class NetReadoutOverlay {
  private readonly el: HTMLElement;
  private next = 0;

  constructor(
    parent: HTMLElement,
    private readonly read: () => NetReadout,
  ) {
    this.el = document.createElement('div');
    this.el.className = 'net-ov';
    parent.appendChild(this.el);
    this.render();
  }

  /** Called every frame; redraws 4× a second. */
  tick(now: number): void {
    if (now < this.next) return;
    this.next = now + 250;
    this.render();
  }

  private render(): void {
    const r = this.read();
    this.el.dataset.level = netReadoutLevel(r);
    // the lines are our own text (numbers and fixed words): nothing to escape
    this.el.innerHTML = netReadoutLines(r)
      .map(([k, v]) => `<div class="net-ov__row"><span class="net-ov__k">${k}</span><span class="net-ov__v">${v}</span></div>`)
      .join('');
  }

  dispose(): void {
    this.el.remove();
  }
}
