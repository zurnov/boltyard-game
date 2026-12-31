// Robot → Paint (§2.11): a colour per module from a palette, or one colour for the whole
// robot; "Revert to original" clears the paint. The 3D robot repaints through setRobot.
// Issue #81: the level-reward paints follow the palette, locked until their level.

import { getShell } from '../../../shared/catalog';
import { REWARD_PAINTS } from '../../../shared/progression';
import type { ModuleSlot } from '../../../shared/types';
import * as M from '../../profile/model';
import { defaultPaint } from '../../render/robotModel';
import { actionOf, esc, h } from '../dom';
import type { GarageCtx, Screen } from './context';

export const PALETTE = [
  '#d8d2c4', '#8f969e', '#3b3f47', '#f2e3b3', '#ffb02e', '#e8702a', '#c8382b', '#8e2b3a',
  '#f06fa8', '#8a5ad8', '#3f6fd8', '#3f8fd8', '#46b7c9', '#3e9e6a', '#86c447', '#6b5a3e',
];

export class PaintScreen implements Screen {
  readonly el = h('div', 'g-screen g-paint');
  private key = 'all';

  constructor(private readonly ctx: GarageCtx) {
    this.el.addEventListener('click', (e) => this.onClick(e));
  }

  render(): void {
    const r = this.ctx.profile.selected;
    const l = M.robotLoadout(this.ctx.profile.data, this.ctx.profile.data.selectedSlot);
    const keys: { id: string; label: string }[] = [{ id: 'all', label: 'Whole robot' }];
    if (r.chassis) keys.push({ id: 'chassis', label: 'Chassis' });
    if (r.body) keys.push({ id: 'body', label: 'Body' });
    if (r.head) keys.push({ id: 'head', label: 'Head' });
    const arms = r.body ? getShell(r.body.shell).arms : 0;
    for (let i = 0; i < arms; i++) if (r.weapons[i]) keys.push({ id: `weapon${i}`, label: `Weapon ${['L1', 'R1', 'L2', 'R2'][i]}` });
    if (!keys.find((k) => k.id === this.key)) this.key = 'all';
    const cur = r.paint[this.key] ?? (this.key !== 'all' ? r.paint.all : undefined);
    const level = M.playerLevel(this.ctx.profile.data);
    this.el.innerHTML = `
      <section class="by-panel g-left g-left--narrow">
        <div class="by-panel__title">Paint</div>
        <div class="g-hint by-sub">Pick a part of the robot, then a colour.</div>
        <div class="by-list">${keys
          .map((k) => {
            const c = r.paint[k.id];
            const orig = l ? defaultPaint(l, k.id as ModuleSlot | 'all') : 'transparent';
            return `<button class="by-row g-paintrow ${k.id === this.key ? 'is-selected' : ''}" data-action="key" data-v="${k.id}">
              <span class="g-swatch g-swatch--sm" style="background:${c ?? (k.id === 'all' ? 'transparent' : (r.paint.all ?? orig))}"></span><span>${esc(k.label)}</span>${c ? '' : '<span class="by-sub">original</span>'}</button>`;
          })
          .join('')}</div>
        <div class="by-panel__title">Colour</div>
        <div class="g-palette">${PALETTE.map((c) => `<button class="g-swatch ${cur === c ? 'is-selected' : ''}" style="background:${c}" data-action="paint" data-v="${c}" aria-label="${c}"></button>`).join('')}</div>
        <div class="by-panel__title">Level rewards</div>
        <div class="g-palette" data-reward-paints>${REWARD_PAINTS.map((x) => {
          const open = level >= x.level;
          const tip = open ? x.name : `${x.name}: unlocks at level ${x.level}`;
          return `<button class="g-swatch ${cur === x.color ? 'is-selected' : ''} ${open ? '' : 'is-locked'}" style="background:${x.color}" data-action="paint" data-v="${x.color}" aria-label="${esc(tip)}" data-tip="${esc(tip)}" ${open ? '' : 'disabled'}>${open ? '' : '<span class="g-swatch__lock">🔒</span>'}</button>`;
        }).join('')}</div>
        <div class="g-paint__actions">
          <button class="by-btn by-btn--sm" data-action="clear-key" ${r.paint[this.key] ? '' : 'disabled'}>Clear this part</button>
          <button class="by-btn by-btn--sm by-btn--danger" data-action="revert" ${Object.keys(r.paint).length ? '' : 'disabled'}>Revert to original</button>
        </div>
      </section>`;
  }

  private onClick(e: MouseEvent): void {
    const a = actionOf(e);
    if (!a) return;
    const slot = this.ctx.profile.data.selectedSlot;
    const v = a.el.dataset.v!;
    if (a.action === 'key') {
      this.key = v;
      this.render();
    } else if (a.action === 'paint') this.ctx.act({ op: 'paint', slot, key: this.key, color: v });
    else if (a.action === 'clear-key') this.ctx.act({ op: 'paint', slot, key: this.key, color: null });
    else if (a.action === 'revert') {
      this.ctx.act({ op: 'clearPaint', slot }, 'Paint reverted to original');
    }
  }
}
