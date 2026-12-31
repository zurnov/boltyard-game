// Robot → Workbench (Create module, §2.11), laid out as a recipe bench.
// Left: one parts list. Step 1 is the housing (frame, shell or mechanism), step 2 the insets
// that fit it; the ones that don't fit fold away with the reason.
// Centre: the 3D bench, with a recipe strip under it (housing + insets = module).
// Right: the result (big picture, stat bars against the module on the selected robot, Save and
// Quick assemble) or the saved modules. Hovering an inset previews it on the bench and in the
// result before it is fitted. Unsaved work is discarded on leaving.

import { findPart, partsOf } from '../../../shared/catalog';
import * as M from '../../profile/model';
import { moduleRef, quickAssembleOp } from '../../profile/ops';
import type { WorkbenchPreview } from '../../render/api';
import { CATEGORY_NAME } from '../common/partInfo';
import { statBarsHtml } from '../common/statBarsHtml';
import { partTile } from '../common/tiles';
import { actionOf, esc, h } from '../dom';
import type { GarageCtx, Screen } from '../garage/context';
import { moduleBars } from './benchRules';

const KINDS: { id: M.ModuleKind; label: string; housing: string; inset: string; insets: string }[] = [
  { id: 'chassis', label: 'Chassis', housing: 'Frame', inset: 'Engine', insets: 'Engines' },
  { id: 'body', label: 'Body', housing: 'Shell', inset: 'Battery', insets: 'Batteries' },
  { id: 'weapon', label: 'Weapon', housing: 'Mechanism', inset: 'Barrel', insets: 'Barrels' },
];

const HERO_ICON = 384;
const ROW_ICON = 96;

export class Workbench implements Screen {
  readonly el = h('div', 'g-screen g-workbench');
  private kind: M.ModuleKind = 'weapon';
  private housing: string | null = null;
  private insets: string[] = [];
  private ghost: string | null = null;
  private tab: 'result' | 'saved' = 'result';

  constructor(private readonly ctx: GarageCtx) {
    this.el.addEventListener('click', (e) => void this.onClick(e));
    const preview = (e: Event): void => {
      const t = (e.target as HTMLElement).closest<HTMLElement>('[data-action="add-inset"]');
      const g = t && !t.dataset.why ? t.dataset.id! : null;
      if (g !== this.ghost && (g || !t)) {
        this.ghost = g;
        if (this.housing) this.renderPreview();
      }
    };
    this.el.addEventListener('mouseover', preview);
    // issue #65: a focused inset (keyboard or pad) previews like a hovered one, until the focus leaves
    this.el.addEventListener('focusin', preview);
    this.el.addEventListener('focusout', (e) => {
      if (!this.ghost || this.el.contains(e.relatedTarget as Node | null)) return;
      // after the event (a redraw can remove the focused tile mid-render); the focus may come back
      queueMicrotask(() => {
        if (!this.ghost || this.el.contains(document.activeElement)) return;
        this.ghost = null;
        if (this.housing) this.renderPreview();
      });
    });
  }

  enter(): void {
    this.reset();
    this.tab = 'result';
    // Open on the first kind that has a loose housing.
    const p = this.ctx.profile.data;
    const has = (k: M.ModuleKind): boolean => partsOf(M.HOUSING_CATEGORY[k]).some((x) => (p.inventory[x.id] ?? 0) > 0);
    if (!has(this.kind)) this.kind = KINDS.find((k) => has(k.id))?.id ?? this.kind;
  }

  leave(): void {
    this.reset();
    this.ctx.stage.setWorkbench(null);
  }

  onEsc(): boolean {
    if (this.housing) {
      this.reset();
      this.render();
      return true;
    }
    return false;
  }

  private reset(): void {
    this.housing = null;
    this.insets = [];
    this.ghost = null;
  }

  private sync(): void {
    const prev: WorkbenchPreview | null = this.housing ? { housing: this.housing, insets: [...this.insets], ghost: this.ghost, ghostCount: this.ghostCount() } : null;
    this.ctx.stage.setWorkbench(prev);
  }

  /** Loose count minus what the current draft already uses. */
  private avail(id: string): number {
    let n = this.ctx.profile.data.inventory[id] ?? 0;
    if (this.housing === id) n--;
    for (const i of this.insets) if (i === id) n--;
    return n;
  }

  private get kindInfo(): (typeof KINDS)[number] {
    return KINDS.find((x) => x.id === this.kind)!;
  }

  private get full(): boolean {
    return !!this.housing && this.insets.length >= M.insetSlots(this.housing).max;
  }

  /** A Twin: every barrel socket takes the same barrel, so one pick fills them all. */
  private get pairs(): boolean {
    return !!this.housing && M.moduleKindOf(this.housing) === 'weapon' && M.insetSlots(this.housing).min > 1;
  }

  /** How many free sockets the hovered part would fill (all of a Twin's, else one). */
  private ghostCount(): number {
    if (!this.ghost || !this.housing || this.full) return 0;
    return this.pairs ? M.insetSlots(this.housing).max - this.insets.length : 1;
  }

  /** The fitted insets plus the hovered part's preview copies. */
  private shownInsets(): string[] {
    return [...this.insets, ...Array.from({ length: this.ghostCount() }, () => this.ghost!)];
  }

  render(): void {
    const p = this.ctx.profile.data;
    this.el.innerHTML = `
      <section class="by-panel g-left g-wb">
        <div class="by-panel__title">Make a module</div>
        <div class="by-tabs by-tabs--sub g-toggle">${KINDS.map((x) => `<button class="by-tab ${x.id === this.kind ? 'is-active' : ''}" data-action="kind" data-v="${x.id}">${x.label}</button>`).join('')}</div>
        <div class="g-wb__list by-scroll">${this.partsHtml()}</div>
      </section>

      <section class="g-bench"><div class="by-panel g-recipe">${this.recipeHtml()}</div></section>

      <section class="by-panel g-right g-wb__side">
        <div class="by-tabs by-tabs--sub g-toggle">
          <button class="by-tab ${this.tab === 'result' ? 'is-active' : ''}" data-action="tab" data-v="result">Result</button>
          <button class="by-tab ${this.tab === 'saved' ? 'is-active' : ''}" data-action="tab" data-v="saved">Saved <span class="by-tab__count">${p.modules.length}</span></button>
        </div>
        <div class="g-wb__pane">${this.tab === 'result' ? this.resultHtml() : this.savedHtml()}</div>
      </section>`;
    this.sync();
  }

  /** Hover preview: only the recipe, the result and the 3D bench change. */
  private renderPreview(): void {
    const recipe = this.el.querySelector('.g-recipe');
    if (recipe) recipe.innerHTML = this.recipeHtml();
    const pane = this.el.querySelector('.g-wb__pane');
    if (pane && this.tab === 'result') {
      const scroll = pane.querySelector('.g-insp__body')?.scrollTop ?? 0;
      pane.innerHTML = this.resultHtml();
      const body = pane.querySelector('.g-insp__body');
      if (body) body.scrollTop = scroll;
    }
    this.sync();
  }

  private partsHtml(): string {
    const p = this.ctx.profile.data;
    const icons = this.ctx.icons;
    const k = this.kindInfo;
    const owned = (cat: Parameters<typeof partsOf>[0]) => partsOf(cat).filter((x) => (p.inventory[x.id] ?? 0) > 0);
    const housings = owned(M.HOUSING_CATEGORY[this.kind]);
    const insets = owned(M.INSET_CATEGORY[this.kind]);
    const housing = this.housing ? findPart(this.housing)! : null;
    const fits = housing ? insets.filter((x) => M.insetFits(housing.id, x.id, this.insets).ok) : insets;
    const nofit = housing ? insets.filter((x) => !M.insetFits(housing.id, x.id, this.insets).ok) : [];
    const full = this.full;
    const store = (what: string): string =>
      `<div class="g-empty"><div>No loose ${what}.</div><div class="by-sub">Buy one in the Store, or take a saved module apart.</div><button class="by-btn by-btn--sm" data-action="go" data-v="store">Open the Store</button></div>`;

    const step2 = !housing ? 'pick a housing first' : full ? 'all sockets filled' : `fits ${esc(housing.name)}`;
    const insetTile = (id: string): string => {
      const n = this.avail(id);
      const why = !housing
        ? 'Choose a housing first'
        : full
        ? 'All sockets are filled'
        : n <= 0
        ? this.pairs && this.insets.length
          ? `${housing.name} needs a second ${findPart(id)?.name ?? id}: buy one in the Store`
          : 'None left'
        : '';
      return partTile(icons, id, { action: 'add-inset', data: { id, why }, count: Math.max(0, n) });
    };
    const whyNot = (id: string): string => {
      const r = housing ? M.insetFits(housing.id, id, this.insets) : null;
      return r && !r.ok ? r.error : '';
    };
    // One shared reason goes above the group; otherwise each tile says why when clicked.
    const reasons = new Set(nofit.map((x) => whyNot(x.id)));
    const nofitWhy = reasons.size === 1 ? [...reasons][0]! : '';

    return `
      <div class="g-wb__step"><span class="by-badge by-badge--accent g-wb__n">1</span>${k.housing} <span class="by-sub">· the module's housing</span></div>
      <div class="g-grid g-wb__grid">${
        housings.length
          ? housings.map((x) => partTile(icons, x.id, { action: 'housing', data: { id: x.id }, count: p.inventory[x.id], selected: x.id === this.housing })).join('')
          : store(`${k.housing.toLowerCase()}s`)
      }</div>
      <div class="g-wb__step ${housing ? '' : 'is-dim'}"><span class="by-badge by-badge--accent g-wb__n">2</span>${k.insets} <span class="by-sub">· ${step2}</span></div>
      <div class="g-grid g-wb__grid">${insets.length ? fits.map((x) => insetTile(x.id)).join('') : store(k.insets.toLowerCase())}</div>
      ${
        nofit.length && housing
          ? `<details class="g-wb__nofit"><summary class="by-sub">${nofit.length} ${(nofit.length > 1 ? k.insets : k.inset).toLowerCase()} ${nofit.length > 1 ? "don't" : "doesn't"} fit ${esc(housing.name)}</summary>
              ${nofitWhy ? `<div class="by-sub g-wb__why">${esc(nofitWhy)}</div>` : ''}
              <div class="g-grid g-wb__grid">${nofit.map((x) => partTile(icons, x.id, { action: 'add-inset', data: { id: x.id, why: whyNot(x.id) }, count: p.inventory[x.id] })).join('')}</div>
            </details>`
          : ''
      }`;
  }

  private recipeHtml(): string {
    const icons = this.ctx.icons;
    const k = this.kindInfo;
    const slots = this.housing ? M.insetSlots(this.housing) : { category: M.INSET_CATEGORY[this.kind], min: 1, max: 1 };
    const sock = (id: string, action: string, data: string, tip: string, ghost = false): string =>
      `<button class="by-tile g-tile g-sock ${ghost ? 'is-ghost' : 'is-filled'}" ${ghost ? '' : `data-action="${action}" ${data} data-tip="${tip}"`}>
        <img class="by-tile__img g-tile__img" src="${icons.part(id, ROW_ICON)}" alt="" draggable="false"/>
        <span class="by-tile__name g-tile__label">${esc(findPart(id)?.name ?? id)}</span>${ghost ? '' : '<span class="g-sock__x">✕</span>'}
      </button>`;
    const empty = (label: string): string => `<div class="by-tile is-empty g-tile g-sock"><span class="by-tile__name g-tile__label">${esc(label)}</span></div>`;
    const parts: string[] = [this.housing ? sock(this.housing, 'clear', '', 'Clear the bench') : empty(k.housing)];
    const shown = this.shownInsets();
    for (let i = 0; i < slots.max; i++) {
      const id = this.insets[i];
      const optional = i >= slots.min ? `${CATEGORY_NAME[slots.category]} (optional)` : k.inset;
      // a Twin's empty second socket names the barrel it needs
      const label = this.pairs && this.insets[0] ? `2nd ${findPart(this.insets[0])?.name ?? k.inset}` : optional;
      if (id) parts.push(sock(id, 'remove-inset', `data-i="${i}"`, 'Take it out'));
      else if (shown[i]) parts.push(sock(shown[i]!, '', '', '', true));
      else parts.push(empty(label));
    }
    const previewing = this.ghostCount() > 0;
    const done = this.housing && shown.length >= slots.min;
    return `${parts.join('<span class="g-recipe__op by-title by-title--sm">+</span>')}
      <span class="g-recipe__op by-title by-title--sm">=</span>
      <span class="g-recipe__out ${previewing ? 'is-preview' : ''}">${done ? `<span class="by-title by-title--sm">${esc(M.moduleName(this.housing!, shown))}</span>` : '<span class="by-sub">your module</span>'}</span>`;
  }

  private resultHtml(): string {
    const p = this.ctx.profile.data;
    const k = this.kindInfo;
    if (!this.housing) return `<div class="g-empty by-sub">Pick a housing on the left to start. Its stats appear here and change as you add parts.</div>`;
    const housing = this.housing;
    const slots = M.insetSlots(housing);
    const previewing = this.ghostCount() > 0;
    const insets = this.shownInsets();
    const complete = insets.length >= slots.min;
    const robot = p.robots[p.selectedSlot];
    const view = complete ? moduleBars(housing, insets, p, robot) : null;
    const name = complete ? M.moduleName(housing, insets) : `${findPart(housing)!.name} + …`;
    const img = complete ? this.ctx.icons.module(housing, insets, HERO_ICON) : this.ctx.icons.part(housing, HERO_ICON);
    const badge = previewing ? 'Preview' : complete ? `${k.label} module` : `Needs ${slots.min > 1 ? `${slots.min} ${k.insets.toLowerCase()}` : `a ${k.inset.toLowerCase()}`}`;
    const bars = view ? statBarsHtml(view.bars) : '';
    const facts = view ? view.facts.map((f) => `<div class="by-stat"><span class="by-stat__label">${esc(f.label)}</span><span class="by-stat__value">${esc(f.text)}</span></div>`).join('') : '';

    const canSave = this.insets.length >= slots.min;
    // Quick assemble picks every inset itself, so it is offered only before you fit any:
    // after that, Save module keeps what you chose.
    const pick = this.insets.length ? null : M.quickAssemblePick(p, housing);
    const quick = this.insets.length
      ? ''
      : pick
      ? `<button class="by-btn g-wb__quick" data-action="quick" data-tip="Saves ${esc(findPart(housing)!.name)} with the cheapest ${esc(CATEGORY_NAME[slots.category].toLowerCase())} you own that fits, in one click"><span class="g-wb__quickname">⚡ Quick: ${esc(M.moduleName(housing, pick))}</span><span class="by-sub">cheapest that fits</span></button>`
      : `<button class="by-btn g-wb__quick" disabled data-tip="You own no ${esc(CATEGORY_NAME[slots.category].toLowerCase())} that fits — buy one in the Store">⚡ Quick assemble</button>`;

    return `
      <div class="by-panel--inset g-insp__hero g-wb__hero ${previewing ? 'is-preview' : ''}"><img class="by-tile__img" src="${img}" alt=""/><span class="by-chip g-chip g-insp__cat">${esc(badge)}</span></div>
      <div class="by-title by-title--sm g-wb__name">${esc(name)}</div>
      <div class="g-insp__body by-scroll">
        ${
          view
            ? `${bars ? `<div class="g-ibars">${bars}</div>` : ''}
               ${view.comparedWith && bars ? `<div class="by-sub g-insp__cmp">▲▼ and the white mark: your ${esc(view.comparedWith)} on ${esc(robot?.name ?? 'this robot')}</div>` : ''}
               ${facts ? `<div class="g-insp__facts">${facts}</div>` : ''}`
            : `<div class="by-sub">Add ${slots.min > 1 ? 'parts' : `a ${k.inset.toLowerCase()}`} to see the finished module's stats. Hover one to preview it.</div>`
        }
      </div>
      <div class="g-insp__foot">
        <button class="by-btn by-btn--primary by-btn--lg" data-action="save" ${canSave ? '' : 'disabled'}>Save module</button>
        ${quick}
      </div>`;
  }

  private savedHtml(): string {
    const p = this.ctx.profile.data;
    const icons = this.ctx.icons;
    const rows = p.modules.map((m) => {
      const kind = KINDS.find((x) => x.id === M.moduleKindOf(m.housing));
      return `<div class="by-panel--inset g-srow" data-tip-module="${esc(m.housing)}|${esc(m.insets.join(','))}">
        <img src="${icons.module(m.housing, m.insets, ROW_ICON)}" alt="" draggable="false"/>
        <div class="g-srow__text"><b>${esc(M.moduleName(m.housing, m.insets))}</b><span class="by-sub">${kind ? `${kind.label} module` : ''}</span></div>
        <button class="by-btn by-btn--sm by-btn--ghost" data-action="disassemble" data-uid="${m.uid}" data-tip="Take apart: parts go back to your inventory">Take apart</button>
      </div>`;
    });
    return `<div class="g-wb__saved by-scroll">${rows.length ? rows.join('') : '<div class="by-sub">Saved modules wait here until you put them on a robot in <b>Build</b>.</div>'}</div>
      <div class="by-sub">Modules go on robots in <b>Build</b>. Taking one apart returns its parts.</div>`;
  }

  private async onClick(e: MouseEvent): Promise<void> {
    const a = actionOf(e);
    if (!a) return;
    const d = a.el.dataset;
    const ctx = this.ctx;
    switch (a.action) {
      case 'kind':
        this.kind = d.v as M.ModuleKind;
        this.reset();
        break;
      case 'tab':
        this.tab = d.v as 'result' | 'saved';
        break;
      case 'go':
        ctx.go('store');
        return;
      case 'housing':
        this.housing = this.housing === d.id ? null : d.id!;
        this.insets = [];
        this.ghost = null;
        this.tab = 'result';
        break;
      case 'clear':
        this.reset();
        break;
      case 'add-inset': {
        if (d.why) {
          ctx.ui.toast(esc(d.why), 'bad');
          return;
        }
        this.insets.push(d.id!);
        // a Twin's sockets all take this barrel: fill the rest from what is left
        while (this.pairs && !this.full && this.avail(d.id!) > 0) this.insets.push(d.id!);
        this.ghost = null;
        break;
      }
      case 'remove-inset':
        this.insets.splice(Number(d.i), 1);
        break;
      case 'save': {
        const housing = this.housing!;
        const insets = [...this.insets];
        if (ctx.act({ op: 'assemble', housing, insets }, `Saved ${esc(M.moduleName(housing, insets))} — put it on a robot in <b>Build</b>`)) this.reset();
        return;
      }
      case 'quick': {
        const housing = this.housing!;
        // Issue #37: the insets are picked here, so the server builds exactly the same module.
        const op = quickAssembleOp(ctx.profile.data, housing);
        if (!op.ok) ctx.ui.toast(esc(op.error), 'bad');
        else if (ctx.act(op.value, (m) => `Saved ${esc(M.moduleName(m.housing, m.insets))} — put it on a robot in <b>Build</b>`)) this.reset();
        return;
      }
      case 'disassemble': {
        const uid = Number(d.uid);
        const m = ctx.profile.data.modules.find((x) => x.uid === uid);
        if (!m) return;
        const yes = await ctx.ui.confirm({ title: 'Take module apart?', body: `${esc(M.moduleName(m.housing, m.insets))} goes back to your inventory as loose parts.`, ok: 'Take apart' });
        if (yes) ctx.act({ op: 'disassemble', module: moduleRef(m) }, 'Parts are back in your inventory');
        return;
      }
      default:
        return;
    }
    this.render();
  }
}
