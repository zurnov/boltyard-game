// Stat bar rows (label, bar with a tick for the equipped part, value, ▲▼ delta) shared by the
// store's side panel and the workbench result panel.

import type { StatBar } from '../store/showroom';
import { esc } from '../format';

export function statBarsHtml(bars: StatBar[]): string {
  return bars
    .map((b) => {
      const d = b.delta;
      const delta = !d ? '<span class="g-ibar__d"></span>' : d.better === null ? '<span class="g-ibar__d by-sub">same</span>' : `<span class="g-ibar__d ${d.better ? 'is-good' : 'is-bad'}">${d.better ? '▲' : '▼'} ${esc(d.text)}</span>`;
      const tick = b.equippedFill !== undefined ? `<i class="g-ibar__tick" style="left:${(b.equippedFill * 100).toFixed(1)}%"></i>` : '';
      return `<div class="g-ibar"><span class="g-ibar__l by-sub">${esc(b.label)}</span><div class="by-bar by-bar--thin g-ibar__bar"><div class="by-bar__fill" style="width:${Math.max(3, b.fill * 100).toFixed(1)}%"></div>${tick}</div><span class="g-ibar__v by-num">${esc(b.text)}</span>${delta}</div>`;
    })
    .join('');
}
