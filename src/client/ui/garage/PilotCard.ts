// The pilot card (issue #35): another pilot's profile page in a dialog, opened from a name on the
// results screen, a lobby seat or a friend's row (and the pilot's own, from the Pilot record
// screen). Name and level always; the rest only as the server shows it to this viewer
// (server/pilotPage.ts): the day they joined, lifetime stats, recent online matches and their
// showcase robot, painted, as a still picture from the garage's robot renderer (render/parts/
// icons.ts: one off-screen render per robot, cached, so the card adds no draw calls per frame).
// A private page, a viewer who is not signed in, a guest's name (no page), or a block (answered as
// no page) say so instead. Its own module and its own data attribute (data-pc), so no other
// screen's click handler reacts to it.

import './pilot.css';
import { getMap, hasMap } from '../../../shared/maps';
import type { Loadout } from '../../../shared/types';
import { getModeInfo } from '../../../sim/modes';
import type { PilotMatch, PilotPages, PilotStats, PilotView } from '../../profile/pilotPage';
import { esc, fmt, h, plural } from '../dom';

export interface PilotCardHooks {
  /** A still picture of a robot (data URL), painted as its loadout says. */
  robotPicture(loadout: Loadout, size: number): string;
  /** Open the account dialog (the hint for a viewer who is not signed in); unset: no button. */
  signIn?(): void;
}

const OUTCOME = { win: 'Victory', loss: 'Defeat', draw: 'Draw' } as const;
const SHOWCASE_PX = 200;

/** Lifetime stats as small cards, in the Pilot record screen's look. */
export function pilotStatsHtml(s: PilotStats): string {
  const pct = (a: number, b: number): string => (b > 0 ? `${Math.round((a / b) * 100)}%` : '—');
  const card = (label: string, value: string, sub = ''): string =>
    `<div class="by-panel by-panel--inset g-statcard"><div class="by-sub">${esc(label)}</div><div class="by-title by-num">${value}</div>${sub ? `<div class="by-sub">${sub}</div>` : ''}</div>`;
  const time = `${Math.floor(s.timePlayed / 3600)}h ${Math.floor((s.timePlayed % 3600) / 60)}m`;
  return `<div class="g-statgrid g-pilot__stats">
    ${card('Battles', fmt(s.battles), `${s.wins} won · ${s.losses} lost · ${s.draws} drawn`)}
    ${card('Win rate', pct(s.wins, s.battles))}
    ${card('Kills', fmt(s.kills), `best ${s.bestKills} in one battle`)}
    ${card('K / D', s.deaths ? (s.kills / s.deaths).toFixed(2) : fmt(s.kills), `${plural(s.deaths, 'robot')} lost`)}
    ${card('Damage dealt', fmt(s.damage), `best ${fmt(s.bestDamage)}`)}
    ${card('Accuracy', pct(s.shotsHit, s.shotsFired))}
    ${card('Objectives', fmt(s.objectives))}
    ${card('Time in battle', time)}
  </div>`;
}

/** Recent online matches as a list (map, mode, result, K/D, damage). */
export function pilotMatchesHtml(list: PilotMatch[]): string {
  if (!list.length) return '<div class="by-sub" data-pilot-matches="0">No online matches to show yet.</div>';
  const rows = list
    .map((m) => {
      const mode = getModeInfo(m.mode)?.name ?? m.mode;
      const map = hasMap(m.map) ? getMap(m.map).name : m.map;
      return `<div class="by-row g-pilot__mrow"><span><span class="by-chip ${m.outcome === 'win' ? 'by-chip--good' : ''}">${OUTCOME[m.outcome] ?? esc(m.outcome)}</span></span><span>${esc(mode)} · ${esc(map)}</span><span class="by-num">${m.kills} / ${m.deaths}</span><span class="by-num">${fmt(m.damage)}</span></div>`;
    })
    .join('');
  return `<div class="by-list g-pilot__matches" data-pilot-matches="${list.length}">
    <div class="by-row by-row--head g-pilot__mrow"><span>Result</span><span>Mode · map</span><span>K / D</span><span>Damage</span></div>${rows}</div>`;
}

export class PilotCard {
  private dialog: HTMLDivElement | null = null;
  /** The name asked for last (an answer for an older one is dropped). */
  private asked = '';
  private focusBack: HTMLElement | null = null;

  constructor(
    private readonly root: HTMLElement,
    private readonly pages: PilotPages,
    private readonly hooks: PilotCardHooks,
  ) {}

  /** Open a pilot's card by name (reads their page from the server). */
  open(name: string): void {
    const who = name.trim();
    if (!who) return;
    this.focusBack = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    this.mount(who);
    this.asked = who;
    if (!this.pages.available) return this.show(who, '<div class="by-sub" data-pilot-state="none">This server keeps no pilot accounts, so there are no pilot pages.</div>');
    this.show(who, '<div class="by-sub" data-pilot-state="loading">Loading…</div>');
    void this.pages.view(who).then((r) => {
      if (!this.dialog || this.asked !== who) return;
      if (!r.ok) return this.show(who, `<div class="by-sub ${r.missing ? '' : 'is-bad'}" data-pilot-state="${r.missing ? 'missing' : 'error'}">${esc(r.message)}</div>`);
      // The pilot's own card shows their page as other pilots see it ("View my page").
      if (r.pilot.relation === 'self' && r.asOthers) return this.show(r.pilot.name, `<div class="by-sub g-pilot__asothers" data-pilot-as="others">Your page as pilots who are not your friends see it.</div>${this.viewHtml(r.asOthers)}`, r.pilot);
      this.show(r.pilot.name, this.viewHtml(r.pilot), r.pilot);
    });
  }

  close(): void {
    this.dialog?.remove();
    this.dialog = null;
    this.asked = '';
    if (this.focusBack?.isConnected) this.focusBack.focus();
    this.focusBack = null;
  }

  private mount(name: string): void {
    this.dialog?.remove();
    const m = h('div', 'by-modal g-modal g-pilot');
    m.innerHTML = `<div class="by-modal__box g-pilot__box" role="dialog" aria-modal="true" aria-label="${esc(`Pilot ${name}`)}" tabindex="-1"></div>`;
    m.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      e.preventDefault();
      this.close();
    });
    m.addEventListener('click', (e) => {
      if (e.target === m) return this.close();
      const t = (e.target as HTMLElement).closest<HTMLElement>('[data-pc]');
      if (!t) return;
      if (t.dataset.pc === 'close') this.close();
      else if (t.dataset.pc === 'signin') {
        this.close();
        this.hooks.signIn?.();
      }
    });
    this.root.appendChild(m);
    this.dialog = m;
  }

  private show(name: string, body: string, v?: PilotView): void {
    const box = this.dialog?.querySelector<HTMLElement>('.g-pilot__box');
    if (!box) return;
    const rel = v?.relation === 'friend' ? ' <span class="by-chip by-chip--good">Friend</span>' : v?.relation === 'self' ? ' <span class="by-chip">You</span>' : '';
    box.innerHTML = `<div class="by-modal__title g-pilot__title"><span class="g-pilot__name" data-pilot-name>${esc(name)}</span>${v ? ` <span class="by-chip by-chip--level">Level ${v.level}</span>` : ''}${rel}</div>
      <div class="g-pilot__body">${body}</div>
      <div class="by-modal__actions"><button class="by-btn by-btn--primary" data-pc="close">Close</button></div>`;
    box.focus();
  }

  private viewHtml(v: PilotView): string {
    if (!v.full) {
      if (v.hidden === 'sign-in') {
        const btn = this.hooks.signIn ? ' <button class="by-btn by-btn--sm by-btn--primary" data-pc="signin">Sign in</button>' : '';
        return `<div class="by-sub" data-pilot-state="sign-in">Sign in to your pilot account to see pilot records and robots.${btn}</div>`;
      }
      return '<div class="by-sub" data-pilot-state="private">This pilot keeps their page private.</div>';
    }
    const robot = v.showcase ? `<img class="g-pilot__robotimg" data-pilot-showcase src="${this.hooks.robotPicture(v.showcase, SHOWCASE_PX)}" width="${SHOWCASE_PX}" height="${SHOWCASE_PX}" alt="${esc(`${v.name}'s showcase robot`)}"/>` : '<div class="by-sub g-pilot__norobot">No robot to show</div>';
    return `<div class="g-pilot__top" data-pilot-state="full">
        <figure class="by-panel by-panel--inset g-pilot__robot">${robot}</figure>
        <div class="g-pilot__facts">${v.joined ? `<div class="by-sub">Pilot since ${esc(v.joined)}</div>` : ''}${v.stats ? pilotStatsHtml(v.stats) : ''}</div>
      </div>
      <div class="by-panel__title g-pilot__mtitle">Recent online matches</div>
      ${pilotMatchesHtml(v.matches ?? [])}`;
  }
}
