// Pilot record (§2.11, the garage's Stats tab): battles, wins, kills, damage, accuracy, credits
// earned; for a signed-in pilot also their recent online matches as the server recorded and paid
// them (issue #39) and their pilot page (issue #35): who sees it, which robot it shows, and a look
// at it as others see it. A guest sees the totals kept in this browser with a hint that a pilot
// account keeps the history.

import './pilot.css';
import { getMap, hasMap } from '../../../shared/maps';
import { getModeInfo } from '../../../sim/modes';
import type { RecentMatch } from '../../profile/account';
import type { PageVisibility, PilotPageSettings } from '../../profile/pilotPage';
import * as M from '../../profile/model';
import { esc, fmt, h, plural } from '../dom';
import type { GarageCtx, Screen } from './context';

const VISIBILITY: { v: PageVisibility; label: string; title: string }[] = [
  { v: 'everyone', label: 'Everyone', title: 'Signed-in pilots see your whole page' },
  { v: 'friends', label: 'Friends', title: 'Only your friends see your whole page; others see your name and level' },
  { v: 'nobody', label: 'Nobody', title: 'Everyone sees only your name and level' },
];

export class StatsScreen implements Screen {
  readonly el = h('div', 'g-screen g-stats-screen');
  /** Issue #39: the pilot account's recent online matches; null = not asked yet or not available. */
  private matches: RecentMatch[] | null = null;
  private asking = false;
  /** Issue #35: the pilot's page switches; null = signed out, not read yet, or not reached. */
  private page: PilotPageSettings | null = null;
  private saving = false;
  /** Issue #35: the signed-in pilot's account name, from their page (View my page opens it). */
  private myName = '';

  constructor(private readonly ctx: GarageCtx) {
    this.el.addEventListener('click', (e) => {
      const t = (e.target as HTMLElement).closest<HTMLElement>('[data-ps]');
      if (!t || (t as HTMLButtonElement).disabled) return;
      if (t.dataset.ps === 'visibility') void this.save({ visibility: t.dataset.v as PageVisibility });
      else if (t.dataset.ps === 'view' && this.myName) this.ctx.pilot?.open(this.myName);
    });
    this.el.addEventListener('change', (e) => {
      const t = e.target as HTMLSelectElement;
      if (t.dataset.ps !== 'showcase') return;
      void this.save({ showcase: t.value === '' ? null : Number(t.value) });
    });
  }

  enter(): void {
    const ask = this.ctx.recentMatches;
    if (!ask || this.asking) return;
    this.asking = true;
    const mine = this.ctx.pilot?.mine() ?? Promise.resolve(null);
    void Promise.all([ask(), mine])
      .then(([m, v]) => {
        this.matches = m;
        this.page = v?.settings ?? null;
        this.myName = v?.name ?? '';
      })
      .finally(() => {
        // Not asking any more before the redraw: a guest (no matches) gets the hint, not "Loading…".
        this.asking = false;
        this.render();
      });
  }

  private async save(patch: Partial<PilotPageSettings>): Promise<void> {
    const pilot = this.ctx.pilot;
    if (!pilot || this.saving) return;
    this.saving = true;
    this.render();
    const r = await pilot.setSettings(patch).finally(() => (this.saving = false));
    if (r.ok) this.page = r.settings;
    else this.ctx.ui.toast(esc(r.message), 'bad');
    this.render();
  }

  render(): void {
    const p = this.ctx.profile.data;
    const s = p.stats;
    const pct = (a: number, b: number): string => (b > 0 ? `${Math.round((a / b) * 100)}%` : '—');
    const time = `${Math.floor(s.timePlayed / 3600)}h ${Math.floor((s.timePlayed % 3600) / 60)}m`;
    const card = (label: string, value: string, sub = ''): string =>
      `<div class="by-panel by-panel--inset g-statcard"><div class="by-sub">${esc(label)}</div><div class="by-title by-num">${value}</div>${sub ? `<div class="by-sub">${sub}</div>` : ''}</div>`;
    this.el.innerHTML = `
      <section class="by-panel g-center">
        <div class="by-panel__title">Pilot record · ${esc(p.name)} · level ${M.playerLevel(p)}</div>
        ${s.battles === 0 ? '<div class="g-hint by-sub">No battles yet — press PLAY to start your record.</div>' : ''}
        <div class="g-statgrid">
          ${card('Battles', fmt(s.battles), `${s.wins} won · ${s.losses} lost · ${s.draws} drawn`)}
          ${card('Win rate', pct(s.wins, s.battles))}
          ${card('Kills', fmt(s.kills), `best ${s.bestKills} in one battle`)}
          ${card('K / D', s.deaths ? (s.kills / s.deaths).toFixed(2) : fmt(s.kills), `${plural(s.deaths, 'robot')} lost`)}
          ${card('Damage dealt', fmt(s.damage), `best ${fmt(s.bestDamage)}`)}
          ${card('Accuracy', pct(s.shotsHit, s.shotsFired), `${plural(s.shotsHit, 'hit')} / ${plural(s.shotsFired, 'shot')}`)}
          ${card('Objectives', fmt(s.objectives))}
          ${card('Credits earned', fmt(s.creditsEarned))}
          ${card('Components found', fmt(s.componentsEarned))}
          ${card('Time in battle', time)}
        </div>
        ${this.pageHtml()}
        ${this.matchesHtml()}
      </section>`;
  }

  /** Issue #35: the pilot page switches (signed-in pilots on a server with accounts). */
  private pageHtml(): string {
    const set = this.page;
    if (!this.ctx.pilot || !set) return '';
    const p = this.ctx.profile.data;
    const off = this.saving ? 'disabled' : '';
    const seg = VISIBILITY.map((o) => `<button class="by-btn by-btn--sm ${set.visibility === o.v ? 'is-active' : ''}" data-ps="visibility" data-v="${o.v}" aria-pressed="${set.visibility === o.v}" title="${esc(o.title)}" ${off}>${o.label}</button>`).join('');
    const robots = p.robots
      .map((r, i) => (M.robotLoadout(p, i) ? `<option value="${i}" ${set.showcase === i ? 'selected' : ''}>${esc(r.name)}</option>` : ''))
      .join('');
    return `<div class="g-pagesw" data-pilot-page="${set.visibility}">
        <span class="by-sub">Show my pilot page to</span><span class="g-pagesw__seg" role="group" aria-label="Show my pilot page to">${seg}</span>
        <label class="by-sub">Showcase robot <select class="by-input" data-ps="showcase" aria-label="Showcase robot" ${off}><option value="" ${set.showcase === null ? 'selected' : ''}>The robot I fly</option>${robots}</select></label>
        <button class="by-btn by-btn--sm" data-ps="view" title="Your page as other pilots see it">View my page</button>
      </div>
      <div class="by-sub">${set.visibility === 'nobody' ? 'Your page is private: other pilots see only your name and level.' : 'Pilots open your page from the results, a lobby or their friends list. Your name and level always show.'}</div>`;
  }

  /** Issue #39: the recent online matches table (signed-in pilots on a server with accounts). */
  private matchesHtml(): string {
    if (!this.ctx.recentMatches) return '';
    const list = this.matches;
    const head = '<div class="by-panel__title g-matches__title">Recent online battles</div>';
    if (!list) return `${head}<div class="by-sub" data-matches="none">${this.asking ? 'Loading…' : 'Make a pilot account (or sign in) to keep your battle history on the server and get a pilot page others can see. The totals above are kept in this browser.'}</div>`;
    if (!list.length) return `${head}<div class="by-sub" data-matches="0">No online battles yet. Your battles on this server show here.</div>`;
    const word = { win: 'Victory', loss: 'Defeat', draw: 'Draw' } as const;
    const rows = list
      .map(({ match: m, you: y }) => {
        const mode = getModeInfo(m.mode)?.name ?? m.mode;
        const map = hasMap(m.map) ? getMap(m.map).name : m.map;
        const pay = y.credits === null ? '—' : `+⛁${fmt(y.credits)} · +${fmt(y.xp ?? 0)} XP`;
        return `<div class="by-row g-matches__row" data-match="${esc(m.id)}">
          <span><span class="by-chip ${y.outcome === 'win' ? 'by-chip--good' : ''}">${word[y.outcome]}</span>${y.left ? ' <span class="by-sub" data-tip="You left before the end; a bot finished your robot\'s match">left</span>' : ''}</span>
          <span>${esc(mode)} · ${esc(map)}</span><span class="by-num">${y.kills}</span><span class="by-num">${fmt(y.damage)}</span><span class="by-num">${pay}</span><span class="by-sub">${esc(new Date(m.ended).toLocaleString())}</span></div>`;
      })
      .join('');
    return `${head}<div class="by-list g-matches" data-matches="${list.length}">
      <div class="by-row by-row--head g-matches__row"><span>Result</span><span>Mode · map</span><span>Kills</span><span>Damage</span><span>Paid</span><span>When</span></div>
      ${rows}</div>`;
  }
}
