// Robot → Upgrade (§2.10–2.11): every owned part has levels 0–10 (devices 0–3). Shows the
// level track with locks (player level ≥ 2n), the stat gain, the credit + component cost.

import { allParts, findPart, type PartCategory } from '../../../shared/catalog';
import * as M from '../../profile/model';
import { CATEGORY_NAME, partStats } from '../common/partInfo';
import { partTile } from '../common/tiles';
import { Sfx } from '../../audio/Sfx';
import { actionOf, esc, fmt, h } from '../dom';
import type { GarageCtx, Screen } from './context';

const COMPONENT_NAME: Record<string, string> = { gears: 'Gears', plates: 'Plates', coils: 'Coils', chips: 'Chips', circuits: 'Circuits' };
const GROUPS: { label: string; cats: PartCategory[] }[] = [
  { label: 'All', cats: ['frame', 'engine', 'shell', 'battery', 'head', 'mechanism', 'barrel', 'device'] },
  { label: 'Chassis', cats: ['frame', 'engine'] },
  { label: 'Body', cats: ['shell', 'battery'] },
  { label: 'Weapons', cats: ['mechanism', 'barrel'] },
  { label: 'Heads', cats: ['head'] },
  { label: 'Devices', cats: ['device'] },
];

export class UpgradeScreen implements Screen {
  readonly el = h('div', 'g-screen g-upgrade');
  private group = 0;
  private sel: string | null = null;

  constructor(private readonly ctx: GarageCtx) {
    this.el.addEventListener('click', (e) => this.onClick(e));
  }

  enter(): void {
    const r = this.ctx.profile.selected;
    if (!this.sel || !M.ownsPart(this.ctx.profile.data, this.sel)) this.sel = r.weapons.find((w) => w)?.barrels[0] ?? r.chassis?.frame ?? null;
  }

  render(): void {
    const p = this.ctx.profile.data;
    const icons = this.ctx.icons;
    const cats = GROUPS[this.group]!.cats;
    const owned = allParts().filter((x) => cats.includes(x.category) && M.ownsPart(p, x.id));
    const sel = this.sel ? findPart(this.sel) : undefined;
    this.el.innerHTML = `
      <section class="by-panel g-left">
        <div class="by-panel__title">Your parts</div>
        <div class="g-filters">${GROUPS.map((g, i) => `<button class="by-btn by-btn--sm ${i === this.group ? 'is-active' : 'by-btn--ghost'}" data-action="group" data-v="${i}">${g.label}</button>`).join('')}</div>
        <div class="g-hint by-sub">Upgrades apply to every copy of a part you own. Each level: +4% main stat.</div>
        <div class="g-grid by-scroll">${owned.map((x) => partTile(icons, x.id, { action: 'sel', data: { id: x.id }, selected: x.id === this.sel, badge: p.upgrades[x.id] ? `Lv ${p.upgrades[x.id]}` : undefined })).join('') || '<div class="g-empty by-sub">Nothing owned in this group.</div>'}</div>
      </section>
      <section class="by-panel g-right g-right--wide">${sel ? this.detail(sel.id) : '<div class="g-empty by-sub">Pick a part on the left.</div>'}</section>`;
  }

  private detail(id: string): string {
    const p = this.ctx.profile.data;
    const part = findPart(id)!;
    const cur = M.upgradeLevel(p, id);
    const c = M.upgradeCheck(p, id)!;
    const lvl = M.playerLevel(p);
    const track = Array.from({ length: c.max + 1 }, (_, n) => {
      const need = 2 * n;
      const state = n <= cur ? 'is-done' : n === cur + 1 ? 'is-next' : '';
      const locked = n > cur && lvl < need;
      return `<div class="g-lvl ${state} ${locked ? 'is-locked' : ''}" data-tip="${n === 0 ? 'Base level' : `Level ${n}: needs player level ${need}`}"><span class="by-num">${n}</span>${locked ? '<span class="g-lvl__lock">🔒</span>' : ''}</div>`;
    }).join('');
    const now = partStats(part, cur);
    const next = cur < c.max ? partStats(part, c.next) : null;
    const rows = now
      .map((s) => {
        const n = next?.find((x) => x.label === s.label);
        const changed = n && n.text !== s.text;
        return `<div class="by-stat"><span class="by-stat__label">${esc(s.label)}</span><span class="by-stat__value">${esc(s.text)}${changed ? ` <span class="g-good">→ ${esc(n!.text)}</span>` : ''}</span></div>`;
      })
      .join('');
    const have = p.components[c.component];
    return `
      <div class="g-up__head">
        <img class="g-up__img" src="${this.ctx.icons.part(id, 128)}" alt=""/>
        <div><div class="by-title by-title--sm">${esc(part.name)}</div><div class="by-sub">${CATEGORY_NAME[part.category]} · level ${cur} / ${c.max}</div></div>
      </div>
      <div class="g-track">${track}</div>
      <div class="by-panel by-panel--inset g-up__stats">${rows}</div>
      ${
        cur >= c.max
          ? '<div class="by-chip by-chip--good">Fully upgraded</div>'
          : `<div class="g-up__cost">
              <div class="by-stat"><span class="by-stat__label">Cost</span><span class="by-stat__value"><span class="by-chip by-chip--credits ${p.credits < c.credits ? 'by-chip--bad' : ''}">${fmt(c.credits)}</span></span></div>
              <div class="by-stat"><span class="by-stat__label">${COMPONENT_NAME[c.component]}</span><span class="by-stat__value ${have < c.components ? 'g-bad' : ''}">${have} / ${c.components}</span></div>
              <div class="by-stat"><span class="by-stat__label">Player level</span><span class="by-stat__value ${lvl < c.requiredLevel ? 'g-bad' : ''}">${lvl} / ${c.requiredLevel}</span></div>
            </div>
            <button class="by-btn by-btn--primary by-btn--lg g-up__btn" data-action="upgrade" ${c.blocker ? 'disabled' : ''}>Upgrade to level ${c.next}</button>
            ${c.blocker ? `<div class="by-sub g-bad">${esc(c.blocker)}</div>` : ''}
            <div class="by-sub">${COMPONENT_NAME[c.component]} drop after battles (2–5 per match, more for a win), mostly for the kinds of parts you fought with.</div>`
      }`;
  }

  private onClick(e: MouseEvent): void {
    const a = actionOf(e);
    if (!a) return;
    if (a.action === 'group') this.group = Number(a.el.dataset.v);
    else if (a.action === 'sel') this.sel = a.el.dataset.id!;
    else if (a.action === 'upgrade' && this.sel) {
      const id = this.sel;
      if (this.ctx.act({ op: 'upgradePart', partId: id }, (lvl) => `${esc(findPart(id)!.name)} upgraded to level ${lvl}`)) Sfx.instance?.ui('upgrade');
      return;
    }
    this.render();
  }
}
