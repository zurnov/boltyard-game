// Store "Showroom" (§2.10–2.11): a grid of part cards on the left, the selected part in a side
// panel on the right with big icon, stat bars compared with the selected robot, and the buy
// button. A Buy/Sell switch swaps the grid to your loose parts (sold back at 50%, with
// confirmation). Rules for chips, bars and buy state live in ./showroom (pure, tested).
//
// Performance: picking a card only re-renders the side panel. Card icons are filled in after
// the grid is built, a few per frame (an uncached icon takes about 3 ms to render, so a frame
// can run over the budget by at most one icon); cached icons fill at once. The side panel's
// big icon renders on the first pick of each part (about 5 ms), then comes from the cache.

import { allParts, findPart, type PartCategory, type PartDef } from '../../../shared/catalog';
import { sellPrice } from '../../../shared/economy';
import { MASTERED_TIER, MASTERY_TIERS, masteryTier, type PartMastery } from '../../../shared/progression';
import * as M from '../../profile/model';
import { CATEGORY_NAME, CATEGORY_ROLE, dots, partClass, partStats } from '../common/partInfo';
import { statBarsHtml } from '../common/statBarsHtml';
import { Sfx } from '../../audio/Sfx';
import { actionOf, esc, fmt, h } from '../dom';
import type { GarageCtx, Screen } from '../garage/context';
import { buyState, partChips, statBars, type Chip } from './showroom';

const GROUPS: { label: string; cats: PartCategory[] }[] = [
  { label: 'All', cats: ['frame', 'engine', 'shell', 'battery', 'head', 'mechanism', 'barrel', 'device'] },
  { label: 'Chassis', cats: ['frame', 'engine'] },
  { label: 'Body', cats: ['shell', 'battery'] },
  { label: 'Weapons', cats: ['mechanism', 'barrel'] },
  { label: 'Heads', cats: ['head'] },
  { label: 'Devices', cats: ['device'] },
];

/** Transparent placeholder until a card's icon is filled in. */
const BLANK = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
/** Icon render sizes: about 2x the shown size, for Retina screens. */
const CARD_ICON = 192;
const HERO_ICON = 512;
/** Milliseconds of icon rendering allowed per frame. */
const ICON_BUDGET_MS = 6;

/** The one stat a card shows under the name. */
const CARD_STAT: Record<PartCategory, string> = {
  frame: 'Top speed',
  engine: '',
  shell: 'Durability',
  battery: 'Capacity',
  head: 'Durability',
  mechanism: 'Durability',
  barrel: 'DPS',
  device: 'Cooldown',
};

function cardStat(x: PartDef, upgrades: Record<string, number>): string {
  const label = CARD_STAT[x.category];
  if (!label) return esc(partChips(x).map((c) => c.text).join(' · ') || 'No change');
  const s = partStats(x, upgrades[x.id] ?? 0).find((l) => l.label === label);
  return `${esc(label)} <b>${esc(s?.text ?? '')}</b>`;
}

/** Issue #81: the card's mastery stamp — "Mastered" at tier 3, the tier reached before that, nothing at 0. */
function masteryStampHtml(m: PartMastery | undefined): string {
  const tier = masteryTier(m);
  if (!tier) return '';
  const done = tier >= MASTERED_TIER;
  return `<span class="g-scard__mastery ${done ? 'is-mastered' : ''}" data-mastery="${tier}" title="${done ? 'Mastered' : `Mastery tier ${tier} of ${MASTERED_TIER}`}">${done ? '★ Mastered' : `M${tier}`}</span>`;
}

/** Issue #81: the inspector's mastery line: the tier and what the next one needs. */
function masteryHtml(m: PartMastery | undefined): string {
  const tier = masteryTier(m);
  const battles = m?.battles ?? 0;
  const damage = m?.damage ?? 0;
  const next = MASTERY_TIERS[tier];
  const text = next
    ? `Tier ${tier} of ${MASTERED_TIER} · next: ${fmt(Math.min(battles, next.battles))} / ${fmt(next.battles)} battles, ${fmt(Math.min(damage, next.damage))} / ${fmt(next.damage)} damage`
    : `Mastered · ${fmt(battles)} battles, ${fmt(damage)} damage`;
  return `<div class="by-stat g-insp__mastery" data-mastery-line><span class="by-stat__label">Mastery</span><span class="by-stat__value">${esc(text)}</span></div>`;
}

function chipHtml(c: Chip): string {
  const cls = c.effect === 'good' ? 'by-chip--good' : c.effect === 'bad' ? 'by-chip--bad' : c.kind === 'energy' ? 'g-chip--energy' : '';
  const mark = c.effect === 'good' ? '▲ ' : c.effect === 'bad' ? '▼ ' : c.kind === 'energy' ? '⚡ ' : '';
  return `<span class="by-chip g-chip ${cls}">${mark}${esc(c.text)}</span>`;
}

export class StoreScreen implements Screen {
  readonly el = h('div', 'g-screen g-store');
  private group = 0;
  private cls: 'all' | 'L' | 'M' | 'H' = 'all';
  private sortBy: 'type' | 'price' | 'class' = 'type';
  private mode: 'buy' | 'sell' = 'buy';
  private selected: string | null = null;
  private iconJob = 0;

  constructor(private readonly ctx: GarageCtx) {
    this.el.addEventListener('click', (e) => void this.onClick(e));
    this.el.addEventListener('change', (e) => {
      const t = e.target as HTMLSelectElement;
      if (t.dataset.sort === undefined) return;
      this.sortBy = t.value as 'type' | 'price' | 'class';
      this.render();
    });
  }

  leave(): void {
    this.iconJob++; // stop filling icons while hidden
  }

  /** Parts the grid shows in the current mode and filters. */
  private items(): PartDef[] {
    const p = this.ctx.profile.data;
    const allCats = GROUPS[0]!.cats;
    const clsN = (x: PartDef): number => ({ L: 1, M: 2, H: 3 })[partClass(x) ?? 'L'] ?? 0;
    const byType = (a: PartDef, b: PartDef): number => allCats.indexOf(a.category) - allCats.indexOf(b.category) || a.unlockLevel - b.unlockLevel || a.price - b.price;
    if (this.mode === 'sell') return Object.keys(p.inventory).map((id) => findPart(id)!).sort(byType);
    const cats = GROUPS[this.group]!.cats;
    const sorter: Record<string, (a: PartDef, b: PartDef) => number> = {
      type: byType,
      price: (a, b) => a.price - b.price || byType(a, b),
      class: (a, b) => clsN(a) - clsN(b) || byType(a, b),
    };
    return allParts()
      .filter((x) => cats.includes(x.category) && (this.cls === 'all' || partClass(x) === this.cls))
      .sort(sorter[this.sortBy]);
  }

  render(): void {
    const p = this.ctx.profile.data;
    const items = this.items();
    if (!this.selected || !items.some((x) => x.id === this.selected)) this.selected = items[0]?.id ?? null;
    const scroll = this.el.querySelector('.g-sgrid')?.scrollTop ?? 0;

    const btn = (action: string, v: string, label: string, on: boolean): string =>
      `<button class="by-btn by-btn--sm ${on ? 'is-active' : 'by-btn--ghost'}" data-action="${action}" data-v="${v}">${label}</button>`;
    const looseCount = Object.values(p.inventory).reduce((a, b) => a + b, 0);
    const modes = `<div class="by-tabs by-tabs--sub">
        <button class="by-tab ${this.mode === 'buy' ? 'is-active' : ''}" data-action="mode" data-v="buy">Buy</button>
        <button class="by-tab ${this.mode === 'sell' ? 'is-active' : ''}" data-action="mode" data-v="sell">Sell <span class="by-tab__count">${looseCount}</span></button>
      </div>`;
    const filters =
      this.mode === 'buy'
        ? `<div class="g-filters">${GROUPS.map((g, i) => btn('group', String(i), g.label, i === this.group)).join('')}</div>
      <div class="g-filters g-store__opts">
        <span class="by-sub">Class</span>${(['all', 'L', 'M', 'H'] as const).map((c) => btn('cls', c, c === 'all' ? 'Any' : M.CLASS_NAME[c], this.cls === c)).join('')}
        <span class="g-grow"></span>
        <label class="by-sub g-store__sort">Sort <select class="by-select" data-sort>${(['type', 'price', 'class'] as const).map((k) => `<option value="${k}" ${this.sortBy === k ? 'selected' : ''}>${k[0]!.toUpperCase() + k.slice(1)}</option>`).join('')}</select></label>
      </div>`
        : `<div class="g-hint by-sub">Parts not built into a module or robot. Selling gives back 50% of the store price.</div>`;

    const card = (x: PartDef): string => {
      const own = M.ownership(p, x.id).total;
      const st = buyState(p, x);
      const locked = this.mode === 'buy' && st.kind === 'locked';
      const price =
        this.mode === 'sell'
          ? `<span class="by-chip by-chip--credits g-scard__price">${fmt(sellPrice(x.id))}</span><span class="by-sub">×${p.inventory[x.id]}</span>`
          : st.kind === 'locked'
            ? `<span class="by-chip by-chip--warn g-scard__price">🔒 Lv ${st.level}</span>`
            : `<span class="by-chip by-chip--credits g-scard__price ${st.kind === 'short' ? 'is-short' : ''}">${fmt(x.price)}</span>`;
      return `<button class="by-tile g-scard ${x.id === this.selected ? 'is-selected' : ''} ${locked ? 'is-dim' : ''}" data-action="pick" data-id="${x.id}">
        ${this.mode === 'buy' && own ? `<span class="by-tile__badge" title="You own ${own}">×${own}</span>` : ''}
        ${masteryStampHtml(p.mastery[x.id])}
        <span class="g-scard__art"><img class="by-tile__img" src="${BLANK}" data-icon="${x.id}" alt=""/></span>
        <span class="g-scard__name"><b>${esc(x.name)}</b>${dots(partClass(x))}</span>
        <span class="g-scard__stat by-sub">${cardStat(x, p.upgrades)}</span>
        <span class="g-scard__foot">${price}</span>
      </button>`;
    };
    const empty =
      this.mode === 'sell'
        ? `<div class="g-empty"><div>No loose parts.</div><div class="by-sub">Everything you own is built into modules or robots. Take a module apart on the Workbench to free its parts.</div></div>`
        : '<div class="g-empty by-sub">Nothing matches these filters.</div>';

    this.el.innerHTML = `
      <section class="by-panel g-store__main">
        <div class="g-store__head"><div class="by-panel__title">Store</div>${modes}</div>
        ${filters}
        <div class="g-sgrid by-scroll">${items.length ? items.map(card).join('') : empty}</div>
      </section>
      <section class="by-panel g-insp"></section>`;
    this.el.querySelector('.g-sgrid')!.scrollTop = scroll;
    this.renderInspector();
    this.fillIcons();
  }

  /** Side panel for the selected part. */
  private renderInspector(): void {
    const box = this.el.querySelector<HTMLElement>('.g-insp');
    if (!box) return;
    const p = this.ctx.profile.data;
    const part = this.selected ? findPart(this.selected) : undefined;
    if (!part) {
      box.innerHTML = `<div class="g-empty by-sub">${this.mode === 'sell' ? 'Nothing to sell.' : 'Pick a part to see its stats.'}</div>`;
      return;
    }
    const robot = p.robots[p.selectedSlot];
    const view = statBars(part, p, robot);
    const chips = partChips(part);
    const cls = partClass(part);
    const bars = statBarsHtml(view.bars);
    const facts = view.facts.map((f) => `<div class="by-stat"><span class="by-stat__label">${esc(f.label)}</span><span class="by-stat__value">${esc(f.text)}</span></div>`).join('');
    const level = p.upgrades[part.id] ?? 0;

    let foot: string;
    if (this.mode === 'sell') {
      foot = `<button class="by-btn by-btn--lg g-insp__buy" data-action="sell" data-id="${part.id}"><span>Sell one</span><span class="by-chip by-chip--credits">${fmt(sellPrice(part.id))}</span></button>
        <div class="g-insp__note by-sub"><span>50% of ⛁${fmt(part.price)}</span><span>${p.inventory[part.id] ?? 0} loose</span></div>`;
    } else {
      const st = buyState(p, part);
      const own = M.ownership(p, part.id).total;
      if (st.kind === 'locked') foot = `<div class="by-chip by-chip--warn g-insp__locked">🔒 Unlocks at player level ${st.level}</div>`;
      else
        foot = `<button class="by-btn by-btn--primary by-btn--lg g-insp__buy" data-action="buy" data-id="${part.id}" ${st.kind === 'short' ? 'disabled' : ''}><span>Buy</span><span class="by-chip by-chip--credits">${fmt(part.price)}</span></button>
        <div class="g-insp__note by-sub"><span>${own ? `You own ${own}` : 'You own none'}</span>${st.kind === 'short' ? `<span class="is-bad">Need ⛁${fmt(st.need)} more</span>` : `<span>⛁${fmt(st.left)} left after</span>`}</div>`;
    }

    box.innerHTML = `
      <div class="by-panel--inset g-insp__hero"><img class="by-tile__img" src="${this.ctx.icons.part(part.id, HERO_ICON)}" alt=""/><span class="by-chip g-chip g-insp__cat">${esc(CATEGORY_NAME[part.category])}</span>${level ? `<span class="by-chip by-chip--level g-chip g-insp__lvl">Lv ${level}</span>` : ''}</div>
      <div class="g-insp__name"><span class="by-title by-title--sm">${esc(part.name)}</span>${dots(cls)}${cls ? `<span class="by-sub">${M.CLASS_NAME[cls]}</span>` : ''}</div>
      <div class="by-sub g-insp__desc">${esc(CATEGORY_ROLE[part.category])}. ${esc(part.description)}</div>
      ${chips.length ? `<div class="g-chips">${chips.map(chipHtml).join('')}</div>` : part.category === 'mechanism' ? '<div class="g-chips"><span class="by-chip g-chip">No modifiers</span></div>' : ''}
      <div class="g-insp__body by-scroll">
        ${bars ? `<div class="g-ibars">${bars}</div>` : ''}
        ${view.comparedWith && bars ? `<div class="by-sub g-insp__cmp">▲▼ and the white mark: your ${esc(view.comparedWith)} on ${esc(robot?.name ?? 'this robot')}</div>` : ''}
        ${facts ? `<div class="g-insp__facts">${facts}</div>` : ''}
        ${masteryHtml(p.mastery[part.id])}
      </div>
      <div class="g-insp__foot">${foot}</div>`;
  }

  /** Put icons into the grid's cards a few at a time (cached ones go in at once). */
  private fillIcons(): void {
    const job = ++this.iconJob;
    const imgs = [...this.el.querySelectorAll<HTMLImageElement>('img[data-icon]')];
    let i = 0;
    const step = (): void => {
      if (job !== this.iconJob) return;
      const t0 = performance.now();
      while (i < imgs.length && performance.now() - t0 < ICON_BUDGET_MS) {
        const img = imgs[i++]!;
        img.src = this.ctx.icons.part(img.dataset.icon!, CARD_ICON);
      }
      if (i < imgs.length) requestAnimationFrame(step);
    };
    step();
  }

  /** Move the selection without rebuilding the grid. */
  private pick(id: string): void {
    if (id === this.selected) return;
    this.el.querySelector(`.g-scard.is-selected`)?.classList.remove('is-selected');
    this.el.querySelector(`.g-scard[data-id="${CSS.escape(id)}"]`)?.classList.add('is-selected');
    this.selected = id;
    this.renderInspector();
  }

  private async onClick(e: MouseEvent): Promise<void> {
    const a = actionOf(e);
    if (!a) return;
    const id = a.el.dataset.id!;
    if (a.action === 'pick') this.pick(id);
    else if (a.action === 'group' || a.action === 'cls' || a.action === 'mode') {
      if (a.action === 'group') this.group = Number(a.el.dataset.v);
      else if (a.action === 'cls') this.cls = a.el.dataset.v as 'all' | 'L' | 'M' | 'H';
      else if (this.mode !== a.el.dataset.v) {
        this.mode = a.el.dataset.v as 'buy' | 'sell';
        this.selected = null;
      }
      this.render();
    } else if (a.action === 'buy') {
      if (this.ctx.act({ op: 'buyPart', partId: id }, () => `Bought ${esc(findPart(id)!.name)} — it is in your inventory`)) Sfx.instance?.ui('purchase');
    } else if (a.action === 'sell') {
      const part = findPart(id)!;
      const yes = await this.ctx.ui.confirm({ title: `Sell ${part.name}?`, body: `You get ⛁${fmt(sellPrice(id))} (50% of ⛁${fmt(part.price)}). This cannot be undone.`, ok: 'Sell', danger: true });
      if (yes) this.ctx.act({ op: 'sellPart', partId: id }, (v) => `Sold for ⛁${fmt(v)}`);
    }
  }
}
