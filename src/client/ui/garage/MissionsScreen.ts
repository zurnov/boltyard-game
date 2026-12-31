// Missions tab (Stage 7): today's three daily missions (claim, one free re-roll a day) and the
// achievements grid. Rewards are claimed by a click; nothing is sold and nothing times out
// (missions finished but not claimed are paid out when the day rolls over).

import { Sfx } from '../../audio/Sfx';
import * as Meta from '../../profile/meta';
import { medalHtml, missionRowHtml, rewardHtml, rewardPop, rewardText, TIER_NAME } from '../common/meta';
import { actionOf, esc, fmt, h } from '../dom';
import type { GarageCtx, Screen } from './context';

/** Claim handlers shared by the hub card and the Missions screen. */
export function handleMetaAction(ctx: GarageCtx, action: string, el: HTMLElement): boolean {
  const p = ctx.profile.data;
  if (action === 'claim-mission') {
    const index = Number(el.dataset.v);
    const r = ctx.profile.apply({ op: 'claimMission', index, id: p.meta.missions[index]?.id ?? '' });
    if (!r.ok) ctx.ui.toast(esc(r.error), 'bad');
    else {
      rewardPop(el, r.value);
      Sfx.instance?.ui('purchase');
    }
    return true;
  }
  if (action === 'reroll-mission') {
    const r = ctx.profile.apply({ op: 'rerollMission', index: Number(el.dataset.v) });
    if (!r.ok) ctx.ui.toast(esc(r.error), 'bad');
    else {
      Sfx.instance?.ui('click');
      ctx.ui.toast('New mission rolled — the free re-roll is used for today', 'info');
    }
    return true;
  }
  if (action === 'claim-ach') {
    const r = ctx.profile.apply({ op: 'claimAchievement', id: el.dataset.v! });
    if (!r.ok) ctx.ui.toast(esc(r.error), 'bad');
    else {
      rewardPop(el, r.value);
      Sfx.instance?.ui('upgrade');
    }
    return true;
  }
  if (action === 'open-crate') {
    if (!p.meta.crate) return true;
    const r = ctx.profile.apply({ op: 'openCrate' });
    if (r.ok && r.value) {
      rewardPop(el, r.value);
      Sfx.instance?.ui('purchase');
      ctx.ui.toast(`Crate opened: ${esc(rewardText(r.value))}`, 'good');
    }
    return true;
  }
  return false;
}

export class MissionsScreen implements Screen {
  readonly el = h('div', 'g-screen g-missions');

  constructor(private readonly ctx: GarageCtx) {
    this.el.addEventListener('click', (e) => {
      const a = actionOf(e);
      if (a) handleMetaAction(this.ctx, a.action, a.el);
    });
  }

  render(): void {
    const p = this.ctx.profile.data;
    const m = p.meta;
    const done = m.missions.filter((s) => s.claimed).length;
    const crate = m.crate;
    this.el.innerHTML = `
      <section class="by-panel g-center g-missions__panel">
        <div class="by-panel__title by-panel__title--hazard">Daily missions</div>
        <div class="g-hint by-sub">Three new missions every day. Every battle counts — offline, online and battles you left. ${m.rerolled ? 'Your free re-roll is used for today.' : 'One free re-roll (↻) a day.'} Finished missions you have not claimed are paid out when the day changes.</div>
        <div class="by-list g-missions__list">${m.missions.map((_, i) => missionRowHtml(p, i, { reroll: true })).join('')}</div>
        <div class="g-missions__foot by-sub">${done} of ${m.missions.length} claimed today · new missions tomorrow</div>
        ${
          crate
            ? `<div class="by-panel by-panel--inset g-crate-row"><span class="g-crate g-crate--small" aria-hidden="true">📦</span><div class="g-grow"><b>Unopened post-match crate</b><div class="by-sub">From your last battle. Free — open it whenever you like.</div></div><button class="by-btn by-btn--primary by-glow" data-action="open-crate">Open crate</button></div>`
            : ''
        }
      </section>`;
  }
}

const GROUPS: { id: Meta.AchievementGroup | 'all'; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'build', label: 'Building' },
  { id: 'fight', label: 'Fighting' },
  { id: 'progress', label: 'Progress' },
];

export class AchievementsScreen implements Screen {
  readonly el = h('div', 'g-screen g-achievements');
  private group: Meta.AchievementGroup | 'all' = 'all';

  constructor(private readonly ctx: GarageCtx) {
    this.el.addEventListener('click', (e) => {
      const a = actionOf(e);
      if (!a) return;
      if (a.action === 'ach-group') {
        this.group = a.el.dataset.v as Meta.AchievementGroup | 'all';
        this.render();
        return;
      }
      if (a.action === 'claim-all-ach') {
        if (!Meta.achievementOverview(this.ctx.profile.data).waiting.count) return;
        const res = this.ctx.profile.apply({ op: 'claimAllAchievements' });
        if (!res.ok || !res.value.count) return;
        const r = res.value;
        rewardPop(a.el, r.reward);
        Sfx.instance?.ui('upgrade');
        this.ctx.ui.toast(`Claimed ${r.count} achievement${r.count > 1 ? 's' : ''}: ${esc(rewardText(r.reward))}`, 'good');
        return;
      }
      handleMetaAction(this.ctx, a.action, a.el);
    });
  }

  render(): void {
    const p = this.ctx.profile.data;
    const ov = Meta.achievementOverview(p);
    const all = Meta.achievementViews(p);
    const frac = (v: Meta.AchievementView): number => Math.min(1, v.value / v.def.target);
    const num = (v: Meta.AchievementView): string => {
      const n = Math.min(v.value, v.def.target);
      return v.def.target >= 100 ? `${fmt(n)} / ${fmt(v.def.target)}` : `${n} / ${v.def.target}`;
    };
    const ready = all.filter((v) => v.unlocked && !v.claimed);
    // The rest: closest to unlocking first, claimed last (sort is stable, so ties keep catalog order).
    const rest = all
      .filter((v) => (this.group === 'all' || v.def.group === this.group) && !(v.unlocked && !v.claimed))
      .sort((a, b) => Number(a.claimed) - Number(b.claimed) || frac(b) - frac(a));
    const w = ov.waiting;
    const waitReward = { credits: w.credits, xp: w.xp, components: w.components ? { _any: w.components } : {} } as unknown as Meta.Reward;

    const summary = `
      <div class="by-panel--inset g-achsum">
        <div class="g-achsum__count"><span class="by-title by-num">${ov.unlocked}<span class="by-sub"> / ${ov.total}</span></span><span class="by-sub">unlocked</span></div>
        <div class="g-achsum__mid">
          <div class="by-bar"><div class="by-bar__fill by-bar__fill--xp" style="width:${((ov.unlocked / Math.max(1, ov.total)) * 100).toFixed(1)}%"></div></div>
          <div class="g-achsum__tiers">${(['bronze', 'silver', 'gold'] as const).map((t) => `<span class="by-sub"><span class="by-medal by-medal--dot by-medal--${t}"></span> ${ov.tiers[t].unlocked}/${ov.tiers[t].total} ${TIER_NAME[t].toLowerCase()}</span>`).join('')}</div>
        </div>
        ${
          w.count
            ? `<div class="g-achsum__wait"><b class="by-num">${w.count} reward${w.count > 1 ? 's' : ''} waiting</b>${rewardHtml(waitReward)}</div>
               <button class="by-btn by-btn--primary by-btn--lg by-glow" data-action="claim-all-ach">Claim all</button>`
            : '<div class="by-sub g-achsum__wait">Nothing to claim right now.</div>'
        }
      </div>`;
    const claimCards = ready.length
      ? `<div class="g-achready by-scroll">${ready
          .map(
            (v) => `<div class="by-panel by-panel--inset by-glow g-achcard" data-ach="${v.def.id}">${medalHtml(v, 'lg')}<b class="g-achcard__name">${esc(v.def.name)}</b><span class="by-sub">${esc(v.def.text)}</span>
              <button class="by-btn by-btn--sm" data-action="claim-ach" data-v="${v.def.id}">Claim</button></div>`,
          )
          .join('')}</div>`
      : '';
    const near = ov.nearest.map((v) => `<span class="by-chip g-chip" data-tip="${esc(v.def.text)}">${esc(v.def.name)} <b class="by-num">${num(v)}</b></span>`).join('');
    const row = (v: Meta.AchievementView): string => `
      <div class="by-row g-achrow ${v.claimed ? 'is-dim' : ''}" data-ach="${v.def.id}">
        ${medalHtml(v)}
        <div class="g-achrow__text"><b>${esc(v.def.name)}</b><span class="by-sub">${esc(v.def.text)}</span></div>
        <div class="g-achrow__prog">${v.claimed ? '<span class="by-chip by-chip--good">✓ Claimed</span>' : `<div class="by-bar by-bar--thin"><div class="by-bar__fill by-bar__fill--xp" style="width:${Math.round(frac(v) * 100)}%"></div></div><span class="by-sub by-num">${num(v)}</span>`}</div>
        <div class="g-achrow__rew">${rewardHtml(Meta.TIER_REWARD[v.def.tier])}</div>
      </div>`;

    this.el.innerHTML = `
      <section class="by-panel g-center g-ach__panel">
        <div class="by-panel__title">Achievements</div>
        ${summary}
        ${claimCards}
        <div class="g-achbar">
          ${near ? `<span class="by-sub">Almost there:</span>${near}` : ''}
          <span class="g-grow"></span>
          <div class="g-filters">${GROUPS.map((g) => `<button class="by-btn by-btn--sm ${g.id === this.group ? 'is-active' : 'by-btn--ghost'}" data-action="ach-group" data-v="${g.id}">${g.label}</button>`).join('')}</div>
        </div>
        <div class="by-list g-achlist by-scroll">${rest.length ? rest.map(row).join('') : '<div class="by-sub">All of these are waiting to be claimed above.</div>'}</div>
      </section>`;
  }
}
