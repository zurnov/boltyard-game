// Robot → Build robot (§2.11). Left: owned modules / parts with category filters and the
// "show modules / show parts" toggle. Bottom centre: the assembly strip (chassis → body →
// head, arms, devices). Right: robot name and live stats. Right-click (or ✕) removes a
// module and everything attached to it.

import { findPart, getShell, type PartCategory } from '../../../shared/catalog';
import type { ModuleSlot } from '../../../shared/types';
import * as M from '../../profile/model';
import { moduleRef } from '../../profile/ops';
import { CATEGORY_NAME } from '../common/partInfo';
import { moduleTile, partTile, robotStatsHtml } from '../common/tiles';
import { actionOf, esc, h } from '../dom';
import type { GarageCtx, Screen } from './context';
import { prompts } from '../../promptHub';

type Filter = 'all' | 'chassis' | 'body' | 'weapon' | 'head' | 'device';
const FILTERS: { id: Filter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'chassis', label: 'Chassis' },
  { id: 'body', label: 'Body' },
  { id: 'weapon', label: 'Weapons' },
  { id: 'head', label: 'Heads' },
  { id: 'device', label: 'Devices' },
];
const FILTER_CATS: Record<Filter, PartCategory[]> = {
  all: ['frame', 'engine', 'shell', 'battery', 'head', 'mechanism', 'barrel', 'device'],
  chassis: ['frame', 'engine'],
  body: ['shell', 'battery'],
  weapon: ['mechanism', 'barrel'],
  head: ['head'],
  device: ['device'],
};

const ARM_LABEL = ['Left upper', 'Right upper', 'Left lower', 'Right lower'];
const ARM_SHORT = ['L1', 'R1', 'L2', 'R2'];
/** Assembly-strip icon size: about 2x the shown size, for Retina screens. */
const SLOT_ICON = 144;

export class BuildScreen implements Screen {
  readonly el = h('div', 'g-screen g-build');
  private filter: Filter = 'all';
  private showParts = false;
  private target: M.MountTarget | null = null;

  constructor(private readonly ctx: GarageCtx) {
    this.el.addEventListener('click', (e) => void this.onClick(e));
    this.el.addEventListener('contextmenu', (e) => {
      const el = (e.target as HTMLElement).closest<HTMLElement>('[data-slot]');
      if (!el) return;
      e.preventDefault();
      void this.remove(el.dataset.slot as M.MountTarget);
    });
    const highlight = (e: Event): void => {
      const el = (e.target as HTMLElement).closest<HTMLElement>('[data-slot]');
      const s = el?.dataset.slot;
      this.ctx.stage.highlightSlot(s && !s.startsWith('device') ? (s as ModuleSlot) : null);
    };
    this.el.addEventListener('mouseover', highlight);
    // issue #65: the keyboard or pad highlights too, until the focus leaves the screen
    this.el.addEventListener('focusin', highlight);
    this.el.addEventListener('focusout', (e) => {
      if (!this.el.contains(e.relatedTarget as Node | null)) this.ctx.stage.highlightSlot(null);
    });
    this.el.addEventListener('mouseleave', () => this.ctx.stage.highlightSlot(null));
  }

  private get slot(): number {
    return this.ctx.profile.data.selectedSlot;
  }

  enter(): void {
    this.target = null;
  }

  leave(): void {
    this.ctx.stage.highlightSlot(null);
  }

  onEsc(): boolean {
    if (this.target) {
      this.target = null;
      this.render();
      return true;
    }
    return false;
  }

  render(): void {
    const p = this.ctx.profile.data;
    const r = p.robots[this.slot]!;
    this.el.innerHTML = `
      <section class="by-panel g-left">
        <div class="by-panel__title">${this.showParts ? 'Loose parts' : 'Modules'}</div>
        <div class="by-tabs by-tabs--sub g-toggle">
          <button class="by-tab ${!this.showParts ? 'is-active' : ''}" data-action="mode" data-v="modules" data-tip="Modules are ready to put on a robot">Show modules</button>
          <button class="by-tab ${this.showParts ? 'is-active' : ''}" data-action="mode" data-v="parts" data-tip="Loose parts: assemble them into modules on the Workbench">Show parts</button>
        </div>
        <div class="g-filters">${FILTERS.map((f) => `<button class="by-btn by-btn--sm ${this.filter === f.id ? 'is-active' : 'by-btn--ghost'}" data-action="filter" data-v="${f.id}">${f.label}</button>`).join('')}</div>
        <div class="g-hint by-sub">${this.hint()}</div>
        <div class="g-grid by-scroll">${this.gridHtml()}</div>
      </section>
      <section class="g-assembly">
        <div class="g-slots">${this.slotsHtml(r)}</div>
      </section>
      <section class="by-panel g-right">
        <button class="g-name by-title by-title--sm" data-action="rename" data-tip="Click to rename">${esc(r.name)} <span class="by-sub">✎</span></button>
        <div class="g-steps by-sub">${this.stepsHtml(r)}</div>
        <div class="g-stats">${robotStatsHtml(p, this.slot)}</div>
        <div class="g-right__foot by-sub">Right-click a slot to remove that module and everything attached to it.</div>
      </section>`;
  }

  private hint(): string {
    if (this.showParts) return 'Frames, shells and mechanisms are <b>housings</b>; engines, batteries and barrels are <b>insets</b>. Combine them on the Workbench to make modules. Heads and devices mount directly.';
    const t = this.target;
    if (t) return `Choose something for <b>${esc(this.targetLabel(t))}</b>, or press Esc.`;
    return 'Click a module to put it on the robot. <b>Chassis → body → weapons, head, devices.</b>';
  }

  private stepsHtml(r: M.RobotSlotData): string {
    const steps = [
      { done: !!r.chassis, label: '1 Chassis' },
      { done: !!r.body, label: '2 Body' },
      { done: !!r.head, label: '3 Head' },
      { done: r.weapons.some((w) => w), label: '4 Weapons' },
    ];
    return steps.map((s) => `<span class="g-step ${s.done ? 'is-done' : ''}">${s.done ? '✔' : '○'} ${s.label}</span>`).join('<span class="g-step__sep">›</span>');
  }

  private targetLabel(t: M.MountTarget): string {
    if (t === 'chassis') return 'the chassis';
    if (t === 'body') return 'the body';
    if (t === 'head') return 'the head';
    if (t === 'device0' || t === 'device1') return `device slot ${t === 'device0' ? 1 : 2} (${prompts.label(t === 'device0' ? 'device1' : 'device2')})`;
    return `arm ${ARM_SHORT[Number(t.slice(6))]}`;
  }

  private slotsHtml(r: M.RobotSlotData): string {
    const icons = this.ctx.icons;
    const p = this.ctx.profile.data;
    const slotBtn = (id: M.MountTarget, label: string, filled: string | null, img: string, extra = '', disabled = false, tip = ''): string => `
      <div class="g-slot ${this.target === id ? 'is-target' : ''}">
        <button class="by-tile g-tile g-slot__tile ${filled ? 'is-inuse' : 'is-empty'} ${this.target === id ? 'is-selected' : ''} ${disabled ? 'is-locked' : ''}"
          data-action="target" data-slot="${id}" ${tip ? `data-tip="${esc(tip)}"` : ''} ${disabled ? 'disabled' : ''}>
          <span class="g-slot__label">${label}</span>
          ${filled ? `<img class="by-tile__img g-tile__img" src="${img}" alt="" draggable="false"/>` : `<span class="g-slot__plus">+</span>`}
          <span class="by-tile__name g-tile__label">${esc(filled ?? 'Empty')}</span>
          ${extra}
        </button>

        ${filled ? `<button class="by-btn by-btn--icon by-btn--sm by-btn--ghost g-slot__x" data-action="remove" data-slot="${id}" data-tip="Remove (and everything attached)">✕</button>` : ''}
      </div>`;
    const parts: string[] = [];
    parts.push(
      slotBtn('chassis', 'Chassis', r.chassis ? M.moduleName(r.chassis.frame, [r.chassis.engine]) : null, r.chassis ? icons.module(r.chassis.frame, [r.chassis.engine], SLOT_ICON) : '', '', false, r.chassis ? '' : 'Start here: frame + engine module'),
    );
    parts.push(
      slotBtn('body', 'Body', r.body ? M.moduleName(r.body.shell, r.body.batteries) : null, r.body ? icons.module(r.body.shell, r.body.batteries, SLOT_ICON) : '', '', !r.chassis, r.chassis ? '' : 'Needs a chassis first'),
    );
    parts.push(slotBtn('head', 'Head', r.head ? findPart(r.head)!.name : null, r.head ? icons.part(r.head, SLOT_ICON) : '', '', !r.body, r.body ? '' : 'Needs a body first'));
    const arms = r.body ? getShell(r.body.shell).arms : 2;
    for (let i = 0; i < arms; i++) {
      const w = r.weapons[i] ?? null;
      parts.push(
        slotBtn(
          `weapon${i}` as ModuleSlot,
          `${ARM_SHORT[i]} · ${prompts.label(i % 2 === 0 ? 'fireL' : 'fireR')}`,
          w ? M.moduleName(w.mechanism, w.barrels) : null,
          w ? icons.module(w.mechanism, w.barrels, SLOT_ICON) : '',
          '',
          !r.body,
          r.body ? `${ARM_LABEL[i]} arm — fires with ${prompts.label(i % 2 === 0 ? 'fireL' : 'fireR')}` : 'Needs a body first',
        ),
      );
    }
    for (let i = 0; i < 2; i++) {
      const d = r.devices[i] ?? null;
      parts.push(slotBtn(`device${i}` as M.MountTarget, `Device · ${prompts.label(i === 0 ? 'device1' : 'device2')}`, d ? findPart(d)!.name : null, d ? icons.part(d, SLOT_ICON) : '', '', !r.body, r.body ? '' : 'Needs a body first'));
    }
    void p;
    return parts.join('');
  }

  private gridHtml(): string {
    const p = this.ctx.profile.data;
    const icons = this.ctx.icons;
    const cats = FILTER_CATS[this.filter];
    const out: string[] = [];
    if (this.showParts) {
      const ids = Object.keys(p.inventory)
        .filter((id) => cats.includes(findPart(id)!.category))
        .sort((a, b) => cats.indexOf(findPart(a)!.category) - cats.indexOf(findPart(b)!.category) || findPart(a)!.price - findPart(b)!.price);
      for (const id of ids) {
        const cat = findPart(id)!.category;
        const mountable = cat === 'head' || cat === 'device';
        out.push(partTile(icons, id, { count: p.inventory[id], action: mountable ? 'mount-part' : 'to-workbench', data: { id } }));
      }
      if (!out.length) return this.empty('No loose parts here.', 'Buy parts in the Store, or take modules apart on the Workbench.', 'store', 'Open the Store');
      return out.join('');
    }
    const want = (kind: M.ModuleKind): boolean => this.filter === 'all' || this.filter === kind;
    const t = this.target;
    const kindForTarget: M.ModuleKind | 'head' | 'device' | null = !t ? null : t === 'chassis' || t === 'body' ? t : t === 'head' ? 'head' : t.startsWith('device') ? 'device' : 'weapon';
    const ok = (k: M.ModuleKind | 'head' | 'device'): boolean => !kindForTarget || kindForTarget === k;
    for (const m of p.modules) {
      if (!want(m.kind) || !ok(m.kind)) continue;
      out.push(moduleTile(icons, m.housing, m.insets, { action: 'mount-module', data: { uid: m.uid } }));
    }
    for (const cat of ['head', 'device'] as const) {
      if (!(this.filter === 'all' || this.filter === cat) || !ok(cat)) continue;
      for (const id of Object.keys(p.inventory).filter((x) => findPart(x)!.category === cat)) {
        out.push(partTile(icons, id, { count: p.inventory[id], action: 'mount-part', data: { id } }));
      }
    }
    // What is already on robots, stamped.
    p.robots.forEach((rb, si) => {
      const stamp = si === this.slot ? 'IN USE' : `ON ${rb.name.toUpperCase().slice(0, 10)}`;
      const add = (kind: M.ModuleKind | 'head' | 'device', html: string): void => {
        if ((this.filter === 'all' || this.filter === kind) && ok(kind)) out.push(html);
      };
      const mine = si === this.slot;
      const o = { stamp, inuse: true, action: mine ? 'target' : 'other-robot' };
      // Only tiles of the selected robot carry data-slot (right-click removes, hover highlights).
      const dat = (slot: string): Record<string, string | number> => (mine ? { slot } : { s: si });
      if (rb.chassis) add('chassis', moduleTile(icons, rb.chassis.frame, [rb.chassis.engine], { ...o, data: dat('chassis') }));
      if (rb.body) add('body', moduleTile(icons, rb.body.shell, rb.body.batteries, { ...o, data: dat('body') }));
      if (rb.head) add('head', partTile(icons, rb.head, { ...o, data: dat('head') }));
      rb.weapons.forEach((w, i) => w && add('weapon', moduleTile(icons, w.mechanism, w.barrels, { ...o, data: dat(`weapon${i}`) })));
      rb.devices.forEach((d, i) => d && add('device', partTile(icons, d, { ...o, data: dat(`device${i}`) })));
    });
    if (!out.length) {
      return this.empty(
        `No ${this.filter === 'all' ? '' : FILTERS.find((f) => f.id === this.filter)!.label.toLowerCase() + ' '}modules yet.`,
        'Make one on the Workbench from a housing and inset(s).',
        'workbench',
        'Open the Workbench',
      );
    }
    return out.join('');
  }

  private empty(title: string, text: string, go: string, label: string): string {
    return `<div class="g-empty"><div>${esc(title)}</div><div class="by-sub">${esc(text)}</div><button class="by-btn by-btn--sm" data-action="go" data-v="${go}">${esc(label)}</button></div>`;
  }

  private async onClick(e: MouseEvent): Promise<void> {
    const a = actionOf(e);
    if (!a) return;
    const d = a.el.dataset;
    const ctx = this.ctx;
    switch (a.action) {
      case 'mode':
        this.showParts = d.v === 'parts';
        break;
      case 'filter':
        this.filter = d.v as Filter;
        break;
      case 'go':
        ctx.go(d.v as 'store' | 'workbench');
        return;
      case 'target': {
        const s = d.slot as M.MountTarget;
        this.target = this.target === s ? null : s;
        this.showParts = false;
        const kind = s === 'chassis' || s === 'body' || s === 'head' ? s : s.startsWith('device') ? 'device' : 'weapon';
        this.filter = this.target ? (kind as Filter) : 'all';
        break;
      }
      case 'remove':
        await this.remove(d.slot as M.MountTarget);
        return;
      case 'mount-module': {
        const uid = Number(d.uid);
        const m = ctx.profile.data.modules.find((x) => x.uid === uid);
        if (!m) return;
        const t = this.target;
        const wi = t && t.startsWith('weapon') ? Number(t.slice(6)) : undefined;
        if (ctx.act({ op: 'mountModule', slot: this.slot, module: moduleRef(m), ...(wi === undefined ? {} : { weaponIndex: wi }) }, `${M.moduleName(m.housing, m.insets)} mounted`)) this.target = null;
        return;
      }
      case 'mount-part': {
        const id = d.id!;
        const t = this.target;
        const di = t === 'device0' ? 0 : t === 'device1' ? 1 : undefined;
        if (ctx.act({ op: 'mountPart', slot: this.slot, partId: id, ...(di === undefined ? {} : { deviceIndex: di }) }, `${findPart(id)!.name} mounted`)) this.target = null;
        return;
      }
      case 'to-workbench':
        ctx.ui.toast(`${esc(findPart(d.id!)!.name)} is a ${CATEGORY_NAME[findPart(d.id!)!.category].toLowerCase()} — build a module from it on the Workbench first.`);
        ctx.go('workbench');
        return;
      case 'other-robot':
        ctx.ui.toast(`That is mounted on ${esc(ctx.profile.data.robots[Number(d.s)]!.name)}. Remove it there first.`);
        return;
      case 'rename': {
        const r = ctx.profile.selected;
        const name = await ctx.ui.prompt({ title: 'Rename robot', body: 'Up to 18 characters.', value: r.name, ok: 'Rename' });
        if (name !== null) ctx.act({ op: 'rename', slot: this.slot, name });
        return;
      }
      default:
        return;
    }
    this.render();
  }

  private async remove(t: M.MountTarget): Promise<void> {
    const r = this.ctx.profile.selected;
    const attached = t === 'chassis' ? 'the body, head, weapons and devices on it' : t === 'body' ? 'the head, weapons and devices on it' : '';
    const filled = t === 'chassis' ? r.chassis : t === 'body' ? r.body : t === 'head' ? r.head : t.startsWith('device') ? r.devices[Number(t.slice(6))] : r.weapons[Number(t.slice(6))];
    if (!filled) return;
    if (attached) {
      const yes = await this.ctx.ui.confirm({ title: 'Remove module?', body: `This also takes off ${attached}. Everything goes back to your inventory.`, ok: 'Remove' });
      if (!yes) return;
    }
    if (this.target === t) this.target = null;
    this.ctx.act({ op: 'unmount', slot: this.slot, target: t }, 'Removed — back in your inventory');
  }
}
