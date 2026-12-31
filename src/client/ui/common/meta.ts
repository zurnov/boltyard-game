// Shared HTML for missions, achievements and rewards (hub card, Missions screen, results).
// Appearance comes only from the theme classes; layout lives in ui/garage/garage.css.

import { COMPONENT_TYPES } from '../../../shared/catalog';
import * as Meta from '../../profile/meta';
import type { ProfileData } from '../../profile/model';
import { esc, fmt, h } from '../dom';

export const COMPONENT_GLYPH: Record<string, string> = { gears: '⚙', plates: '▣', coils: '◎', chips: '◈', circuits: '⌁' };
export const COMPONENT_NAME: Record<string, string> = { gears: 'Gears', plates: 'Plates', coils: 'Coils', chips: 'Chips', circuits: 'Circuits' };

/** Medal icons: what an achievement is for (inline svg, coloured by the medal's tier). */
const GROUP_ICON: Record<Meta.AchievementGroup, string> = {
  build: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M21.7 18.3 13 9.6a5 5 0 0 0-6.6-6.3l3 3-2.1 2.1-3-3A5 5 0 0 0 10.6 12l8.7 8.7a1.7 1.7 0 0 0 2.4-2.4Z"/></svg>',
  fight: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" aria-hidden="true"><circle cx="12" cy="12" r="7.5"/><path d="M12 1.5v5M12 17.5v5M1.5 12h5M17.5 12h5"/><circle cx="12" cy="12" r="1.6" fill="currentColor"/></svg>',
  progress: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="m12 2 2.9 6.3 6.9.7-5.2 4.6 1.5 6.8L12 16.9 5.9 20.4l1.5-6.8L2.2 9l6.9-.7Z"/></svg>',
};
const LOCK_ICON = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="4" y="10.5" width="16" height="11" rx="2.5"/><path d="M7.5 10.5V7.8a4.5 4.5 0 0 1 9 0v2.7" fill="none" stroke="currentColor" stroke-width="2.6"/></svg>';
export const TIER_NAME: Record<Meta.Tier, string> = { bronze: 'Bronze', silver: 'Silver', gold: 'Gold' };
const GROUP_NAME: Record<Meta.AchievementGroup, string> = { build: 'Building', fight: 'Fighting', progress: 'Progress' };

/** A medal: tier colour once unlocked (grey with a padlock before), group icon inside. */
export function medalHtml(v: Meta.AchievementView, size: '' | 'lg' = ''): string {
  const tip = `${TIER_NAME[v.def.tier]} · ${GROUP_NAME[v.def.group]}${v.unlocked ? '' : ' (locked)'}`;
  return `<span class="by-medal ${v.unlocked ? `by-medal--${v.def.tier}` : ''} ${size ? `by-medal--${size}` : ''}" data-tip="${tip}">${v.unlocked ? GROUP_ICON[v.def.group] : LOCK_ICON}</span>`;
}

/** Reward chips: credits, XP, components (`_any` = random types, shown as a count). */
export function rewardHtml(r: Meta.Reward): string {
  const out: string[] = [];
  if (r.credits) out.push(`<span class="by-chip by-chip--credits by-num">${fmt(r.credits)}</span>`);
  if (r.xp) out.push(`<span class="by-chip by-num" data-tip="Experience">+${fmt(r.xp)} XP</span>`);
  const comps = r.components as Record<string, number>;
  if (comps._any) out.push(`<span class="by-chip by-num" data-tip="Components of a random kind (gears, plates, coils, chips or circuits), picked when you claim">+${comps._any} component${comps._any > 1 ? 's' : ''} <small>(random kind)</small></span>`);
  for (const t of COMPONENT_TYPES) if (comps[t]) out.push(`<span class="by-chip by-num" data-tip="${COMPONENT_NAME[t]} (components)">${COMPONENT_GLYPH[t]} +${comps[t]} ${COMPONENT_NAME[t]}</span>`);
  return `<span class="g-reward">${out.join('')}</span>`;
}

/** Plain text of a paid reward, for toasts. */
export function rewardText(r: Meta.Reward): string {
  const parts: string[] = [];
  if (r.credits) parts.push(`+⛁${fmt(r.credits)}`);
  if (r.xp) parts.push(`+${fmt(r.xp)} XP`);
  for (const t of COMPONENT_TYPES) if (r.components[t]) parts.push(`+${r.components[t]} ${COMPONENT_NAME[t]}`);
  return parts.join(' · ');
}

/** One daily mission: text, progress bar, reward and the claim / re-roll buttons. */
export function missionRowHtml(p: ProfileData, i: number, opts: { compact?: boolean; reroll?: boolean } = {}): string {
  const s = p.meta.missions[i]!;
  const def = Meta.missionDef(s.id);
  if (!def) return '';
  const done = s.progress >= def.target;
  const frac = Math.min(1, s.progress / def.target);
  const num = def.target >= 100 ? `${fmt(s.progress)} / ${fmt(def.target)}` : `${s.progress} / ${def.target}`;
  const action = s.claimed
    ? '<span class="by-chip by-chip--good">✓ Claimed</span>'
    : done
      ? `<button class="by-btn by-btn--primary by-btn--sm by-glow" data-action="claim-mission" data-v="${i}">Claim</button>`
      : opts.reroll && !p.meta.rerolled
        ? `<button class="by-btn by-btn--sm by-btn--ghost" data-action="reroll-mission" data-v="${i}" data-tip="Swap this mission for another one (one free re-roll a day)">↻</button>`
        : '';
  return `<div class="by-row g-mission ${opts.compact ? 'g-mission--compact' : ''} ${s.claimed ? 'is-claimed' : ''} ${done && !s.claimed ? 'is-done' : ''}" data-mission="${s.id}">
    <div class="g-mission__text"><b>${esc(def.text)}</b>${opts.compact ? '' : rewardHtml(def.reward)}</div>
    <div class="g-mission__bar"><div class="by-bar by-bar--thin"><div class="by-bar__fill ${done ? 'by-bar__fill--good' : 'by-bar__fill--xp'}" style="width:${Math.round(frac * 100)}%"></div></div><span class="by-sub by-num">${num}</span></div>
    <div class="g-mission__act">${action}</div>
  </div>`;
}

/** A floating "+60 ⛁ · +1 ⚙" that rises from an element: the claim moment. */
export function rewardPop(anchor: HTMLElement, r: Meta.Reward): void {
  const root = anchor.closest<HTMLElement>('.by-screen') ?? document.body;
  const a = anchor.getBoundingClientRect();
  const b = root.getBoundingClientRect();
  const z = b.width / (root.offsetWidth || b.width) || 1;
  const el = h('div', 'by-panel by-panel--glass g-pop', `<b class="by-num">${esc(rewardText(r) || 'Claimed')}</b>`);
  el.style.left = `${(a.left + a.width / 2 - b.left) / z}px`;
  el.style.top = `${(a.top - b.top) / z}px`;
  root.appendChild(el);
  window.setTimeout(() => el.remove(), 1500);
}
