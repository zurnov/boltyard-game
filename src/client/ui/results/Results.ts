// Results screen (§2.11): Victory / Defeat / Draw over the podium (garage stage 'results'),
// two team tables (name, level, rank, kills, damage, MVP), your match time, accuracy,
// credits, XP (+ level-up) and components. Continue → garage (auto services run there).
// Stage 7: daily mission progress from this battle (top left) and the free post-match crate
// (top right), opened by a click with a short shake-and-burst animation.
// Issue #20: the buttons come from net/postMatch.ts (offline Continue; online Back to lobby or
// Queue again, and Garage) and change while the screen is up (setChoices): the server seats the
// player again, the connection closes… Enter takes the main choice, Escape the way out.
// Issue #125: a "Party up" icon by each signed-in teammate who is your friend (partyUpTargets)
// invites them to your party; non-friend teammates get none (later, an owner call).
// Issue #35: every other signed-in pilot's name opens their pilot card (onViewPilot).

import '../garage/garage.css';
import { xpForLevel, MAX_PLAYER_LEVEL } from '../../../shared/economy';
import { rewardsBetween, rewardShortText, rewardText } from '../../../shared/progression';
import type { Team } from '../../../shared/types';
import type { Reward } from '../../profile/meta';
import type { Outcome, RewardSummary } from '../../profile/model';
import { Sfx } from '../../audio/Sfx';
import { rewardHtml as rewardChips } from '../common/meta';
import { esc, fmt, h } from '../dom';
import { postMatchChoices, type PostMatchAction, type PostMatchView } from '../../net/postMatch';
import { serverPayNote } from './serverPay';
import { padMarkHtml } from '../padMark';

export interface ResultsRow {
  id: number;
  name: string;
  team: Team;
  level: number;
  rank: number;
  kills: number;
  damage: number;
  alive: boolean;
  isMe: boolean;
  mvp: boolean;
  /** Issue #24: a bot in an online battle (offline nobody is marked: everyone but you is one). */
  bot: boolean;
  /** Issue #125: flown by a signed-in pilot account (online). */
  verified?: boolean;
  /** Issue #68: flown with a controller in this match (online; the server's word), shown with the pad mark. */
  pad?: boolean;
}

export interface ResultsData {
  outcome: Outcome;
  winner: Team | 'draw';
  reason: string;
  myTeam: Team;
  modeName: string;
  mapName: string;
  rows: ResultsRow[];
  durationSec: number;
  accuracy: number | null;
  myKills: number;
  myDamage: number;
  reward: RewardSummary | null;
  testYard: boolean;
  /** Issue #39: the server paid this online battle to the pilot account (`reward` is what it paid, if it said). */
  paidByServer?: boolean;
  /** Issue #118: the server could not pay it yet (it keeps it and pays it later). */
  payDelayed?: boolean;
  /** Issue #125: teammates who get a Party up icon (row id → their account and name). */
  partyUp?: { row: number; account: string; name: string }[];
}

const COMPONENT_NAME: Record<string, string> = { gears: 'Gears', plates: 'Plates', coils: 'Coils', chips: 'Chips', circuits: 'Circuits' };

/**
 * The level-up chip. Issue #81: it also names what the levels just reached unlocked, on its one
 * line (cut with an ellipsis when long; the tooltip has every line), so the panel keeps its
 * height and Continue stays on screen at 720 px.
 */
function levelUpHtml(before: number, after: number): string {
  const rewards = rewardsBetween(before, after);
  const tip = rewards.length ? ` data-tip="${esc(rewards.map(rewardText).join(' · '))}" data-level-rewards="${rewards.length}"` : '';
  const unlocks = rewards.length ? `<span class="g-res__unlocks"> · ${esc(rewards.map(rewardShortText).join(' · '))}</span>` : '';
  return `<div class="by-chip by-chip--level by-glow g-res__levelup"${tip}><span class="g-res__levelup-text">${rewards.length ? `Level ${after}!` : `Level up: you are now level ${after}`}${unlocks}</span></div>`;
}

export class Results {
  readonly root: HTMLDivElement;

  private opening = false;
  private choices: PostMatchView = postMatchChoices(null);
  private feedbackOn = false;
  /** Issue #125: Party up pressed for a teammate who is a friend (invite them to your party). */
  onPartyUp: ((account: string) => void) | null = null;
  /** Issue #35: a signed-in pilot's name pressed: open their pilot card. Unset: names are plain text. */
  onViewPilot: ((name: string) => void) | null = null;

  constructor(
    parent: HTMLElement,
    /** A button was pressed (Continue, Back to lobby, Queue again, Garage). */
    onAction: (action: PostMatchAction) => void,
    /** Open the post-match crate (pays it into the profile); null if there is none. */
    private readonly onOpenCrate: () => Reward | null = () => null,
    /** Issue #46: Send feedback pressed. */
    onFeedback: () => void = () => {},
  ) {
    this.root = h('div', 'by-screen g-results');
    this.root.style.display = 'none';
    parent.appendChild(this.root);
    this.root.addEventListener('click', (e) => {
      const t = e.target as HTMLElement;
      const b = t.closest<HTMLButtonElement>('[data-choice]');
      const up = t.closest<HTMLButtonElement>('[data-partyup]');
      const pilot = t.closest<HTMLButtonElement>('[data-view-pilot]');
      if (pilot) {
        this.onViewPilot?.(pilot.dataset.viewPilot!);
        return;
      }
      if (up && !up.disabled) {
        this.onPartyUp?.(up.dataset.partyup!);
        up.disabled = true;
        up.textContent = 'Invited';
        return;
      }
      if (b && !b.disabled) onAction(b.dataset.choice as PostMatchAction);
      else if (t.closest('[data-action="open-crate"]')) this.openCrate();
      else if (t.closest('[data-action="feedback"]')) onFeedback();
    });
    this.onAction = onAction;
    // Enter: the main choice (once it is available). Escape comes through Game's one Esc handler (issue #29): escape().
    window.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' || !this.ready) return;
      // Issue #65: Enter on a focused button (keyboard or pad) presses that button, not the main choice.
      if (document.activeElement instanceof HTMLElement && this.root.contains(document.activeElement) && document.activeElement.matches('button, [href]')) return;
      e.preventDefault();
      const b = this.choices.buttons.find((x) => x.primary);
      if (b && !b.disabled) onAction(b.action);
    });
  }

  private readonly onAction: (a: PostMatchAction) => void;

  /** On screen, done opening, and no dialog over it (Send feedback, a pilot card: those have the keys). */
  get ready(): boolean {
    return this.root.style.display !== 'none' && !this.opening && !document.querySelector('.g-feedback, .g-pilot');
  }

  /** Esc on the results: the way out (Continue / Garage), once it is available. */
  escape(): void {
    if (!this.ready) return;
    const bs = this.choices.buttons;
    const b = bs.find((x) => x.action === 'garage' || x.action === 'continue') ?? bs[bs.length - 1];
    if (b && !b.disabled) this.onAction(b.action);
  }

  /** The buttons and their line (net/postMatch.ts), redrawn in place while the screen is up. */
  setChoices(v: PostMatchView): void {
    // Unchanged (most server messages change nothing here): the buttons stay, so a click or focus is never lost to a redraw.
    if (JSON.stringify(v) === JSON.stringify(this.choices)) return;
    this.choices = v;
    const box = this.root.querySelector<HTMLElement>('[data-choices]');
    if (box) box.innerHTML = choicesHtml(v);
    const line = this.root.querySelector<HTMLElement>('[data-choice-line]');
    if (line) {
      line.textContent = v.line ?? '';
      line.hidden = !v.line;
    }
  }

  /** Issue #46: whether the page's own server keeps feedback (the "Send feedback" button shows). */
  setFeedback(on: boolean): void {
    this.feedbackOn = on;
    const b = this.root.querySelector<HTMLButtonElement>('[data-action="feedback"]');
    if (b) b.hidden = !on;
  }

  get isVisible(): boolean {
    return this.root.style.display !== 'none';
  }

  show(d: ResultsData, choices: PostMatchView = postMatchChoices(null)): void {
    this.choices = choices;
    const title = d.testYard ? 'TEST OVER' : d.outcome === 'win' ? 'VICTORY' : d.outcome === 'loss' ? 'DEFEAT' : 'DRAW';
    const mins = `${Math.floor(d.durationSec / 60)}:${String(Math.floor(d.durationSec % 60)).padStart(2, '0')}`;
    const partyUp = new Map((d.partyUp ?? []).map((p) => [p.row, p]));
    const upButton = (id: number): string => {
      const p = partyUp.get(id);
      return p ? ` <button type="button" class="by-btn by-btn--sm g-res__partyup" data-partyup="${esc(p.account)}" title="${esc(`Invite ${p.name} to your party`)}" aria-label="${esc(`Party up with ${p.name}`)}">Party up</button>` : '';
    };
    // Issue #35: another signed-in pilot's name opens their card (bots and guests have no page).
    const nameHtml = (r: ResultsRow): string =>
      this.onViewPilot && r.verified && !r.isMe && !r.bot ? `<button type="button" class="g-res__pilot" data-view-pilot="${esc(r.name)}" title="${esc(`View ${r.name}'s pilot page`)}">${esc(r.name)}</button>` : esc(r.name);
    const table = (team: Team): string => {
      const rows = d.rows.filter((r) => r.team === team).sort((a, b) => b.damage - a.damage);
      const won = d.winner === team;
      return `<div class="by-panel g-res__team">
        <div class="by-panel__title">${team === d.myTeam ? 'Your team' : 'Enemy team'} <span class="by-chip ${won ? 'by-chip--good' : ''}">${won ? 'Winner' : team.toUpperCase()}</span></div>
        <div class="by-list">
          <div class="by-row by-row--head g-res__row"><span>Robot</span><span>Lvl</span><span>Rank</span><span>Kills</span><span>Damage</span></div>
          ${rows
            .map(
              (r) => `<div class="by-row g-res__row ${r.isMe ? 'is-selected' : ''} ${r.alive ? '' : 'is-dim'}">
                <span class="g-res__name">${r.mvp ? '<span class="by-chip by-chip--rank" data-tip="Most valuable robot">MVP</span> ' : ''}${nameHtml(r)}${r.pad ? ` ${padMarkHtml()}` : ''}${r.bot ? ' <span class="by-chip g-res__bot" data-tip="A bot, not a pilot">BOT</span>' : ''}${r.alive ? '' : ' <span class="by-sub">✕</span>'}${upButton(r.id)}</span>
                <span class="by-num">${r.level}</span><span class="by-num">★${r.rank}</span><span class="by-num">${r.kills}</span><span class="by-num">${fmt(r.damage)}</span></div>`,
            )
            .join('')}
        </div></div>`;
    };
    const rw = d.reward;
    let rewardHtml = '';
    if (rw) {
      const lvl = rw.levelAfter;
      const lo = xpForLevel(lvl);
      const hi = xpForLevel(Math.min(MAX_PLAYER_LEVEL, lvl + 1));
      const frac = lvl >= MAX_PLAYER_LEVEL ? 1 : (rw.xpAfter - lo) / Math.max(1, hi - lo);
      const comps = Object.entries(rw.components).filter(([, n]) => n);
      rewardHtml = `
        <div class="g-res__rewards"${d.paidByServer ? ' data-paid="server" title="Paid by the server to your pilot account"' : ''}>
          <div class="g-res__reward"><span class="by-sub">Credits</span><span class="by-chip by-chip--credits by-num">+${fmt(rw.credits)}</span></div>
          <div class="g-res__reward"><span class="by-sub">XP</span><span class="by-num">+${fmt(rw.xp)}</span></div>
          <div class="g-res__reward g-res__reward--wide"><span class="by-sub">Level ${lvl}</span><div class="by-bar"><div class="by-bar__fill by-bar__fill--xp" style="width:${Math.round(frac * 100)}%"></div></div></div>
          <div class="g-res__reward g-res__reward--wide"><span class="by-sub">Components</span><span>${comps.map(([t, n]) => `<span class="by-chip">${COMPONENT_NAME[t]} ×${n}</span>`).join(' ') || '—'}</span></div>
        </div>
        ${rw.levelAfter > rw.levelBefore ? levelUpHtml(rw.levelBefore, rw.levelAfter) : ''}`;
    } else if (d.testYard) {
      rewardHtml = '<div class="by-sub">Test Yard: no rewards, no damage kept, ammo was free.</div>';
    } else {
      const note = serverPayNote(d);
      if (note) rewardHtml = `<div class="by-sub" data-pay-note="${note.kind}">${esc(note.text)}</div>`;
    }
    const lines = rw?.missions ?? [];
    const missionsHtml = lines.length
      ? `<div class="by-panel g-res__missions">
          <div class="by-panel__title">Daily missions</div>
          ${lines
            .map((l) => {
              const frac = Math.min(1, l.after / l.target);
              const gained = l.after - l.before;
              const num = l.target >= 100 ? `${fmt(l.after)} / ${fmt(l.target)}` : `${l.after} / ${l.target}`;
              const tag = l.claimed ? '<span class="by-chip by-chip--good">✓</span>' : l.justDone ? '<span class="by-chip by-chip--good by-glow">Done</span>' : gained > 0 ? `<span class="by-chip by-num">+${fmt(gained)}</span>` : '';
              return `<div class="g-res__mline ${gained > 0 || l.justDone ? 'is-progress' : 'is-dim'}">
                <div class="g-res__mtext"><span>${esc(l.text)}</span>${tag}</div>
                <div class="g-mission__bar"><div class="by-bar by-bar--thin"><div class="by-bar__fill ${l.after >= l.target ? 'by-bar__fill--good' : 'by-bar__fill--xp'}" style="width:${Math.round(frac * 100)}%"></div></div><span class="by-sub by-num">${num}</span></div>
              </div>`;
            })
            .join('')}
          ${lines.some((l) => l.justDone) ? '<div class="by-sub">Claim finished missions in the garage under <b>Missions</b>.</div>' : ''}
        </div>`
      : '<div></div>';
    const crateHtml = rw?.crate
      ? `<div class="by-panel g-res__crate" data-crate>
          <div class="by-panel__title">Free crate</div>
          <div class="g-res__cratebody"><span class="g-crate" aria-hidden="true">📦</span><div class="g-crate-loot"></div></div>
          <button class="by-btn by-glow g-res__cratebtn" data-action="open-crate">Open crate</button>
          <div class="by-sub">Every finished battle gives one. Free, always.</div>
        </div>`
      : '<div></div>';
    this.root.innerHTML = `
      <div class="g-res__top">
        ${missionsHtml}
        <div class="g-res__head by-panel by-panel--glass">
          <div class="by-title by-title--xl g-res__title g-res__title--${d.testYard ? 'draw' : d.outcome}">${title}</div>
          <div class="by-sub">${esc(d.modeName)} · ${esc(d.mapName)} · ${esc(d.reason)}</div>
          <div class="g-res__line" role="status" data-choice-line${choices.line ? '' : ' hidden'}>${esc(choices.line ?? '')}</div>
        </div>
        ${crateHtml}
      </div>
      <div class="g-res__body">
        ${table(d.myTeam)}
        <div class="by-panel g-res__me">
          <div class="by-panel__title">Your battle</div>
          <div class="by-stat"><span class="by-stat__label">Match time</span><span class="by-stat__value by-num">${mins}</span></div>
          <div class="by-stat"><span class="by-stat__label">Kills</span><span class="by-stat__value by-num">${d.myKills}</span></div>
          <div class="by-stat"><span class="by-stat__label">Damage dealt</span><span class="by-stat__value by-num">${fmt(d.myDamage)}</span></div>
          <div class="by-stat"><span class="by-stat__label">Accuracy</span><span class="by-stat__value by-num">${d.accuracy === null ? '—' : `${Math.round(d.accuracy * 100)}%`}</span></div>
          ${rewardHtml}
          <div class="g-res__choices" data-choices>${choicesHtml(choices)}</div>
          <button type="button" class="by-btn by-btn--ghost by-btn--sm g-res__feedback" data-action="feedback"${this.feedbackOn ? '' : ' hidden'}>Send feedback</button>
        </div>
        ${table(d.myTeam === 'red' ? 'blue' : 'red')}
      </div>`;
    this.root.style.display = '';
  }

  hide(): void {
    this.root.style.display = 'none';
  }

  /** Shake, burst, then the loot chips pop in. The reward is paid at once (the animation is
   *  only the show), so continuing mid-animation loses nothing. */
  private openCrate(): void {
    const panel = this.root.querySelector<HTMLElement>('[data-crate]');
    if (!panel || this.opening) return;
    const r = this.onOpenCrate();
    if (!r) return;
    this.opening = true;
    const box = panel.querySelector<HTMLElement>('.g-crate')!;
    const btn = panel.querySelector<HTMLButtonElement>('[data-action="open-crate"]')!;
    btn.disabled = true;
    btn.classList.remove('by-glow');
    btn.textContent = 'Opening…';
    box.classList.add('is-shaking');
    Sfx.instance?.ui('click');
    window.setTimeout(() => {
      box.classList.remove('is-shaking');
      box.classList.add('is-open');
      Sfx.instance?.ui('purchase');
      window.setTimeout(() => {
        box.style.display = 'none';
        const loot = panel.querySelector<HTMLElement>('.g-crate-loot')!;
        loot.innerHTML = rewardChips(r).replace(/^<span class="g-reward">|<\/span>$/g, '');
        btn.textContent = 'Opened';
        panel.classList.add('is-opened');
        this.opening = false;
      }, 420);
    }, 900);
  }
}

/** The results buttons, the main one first and wider (their line is shown under the title). */
function choicesHtml(v: PostMatchView): string {
  return v.buttons
    .map((b) => `<button type="button" class="by-btn ${b.primary ? 'by-btn--primary by-btn--lg' : 'by-btn--ghost by-btn--lg'} g-res__choice" data-action="${b.action}" data-choice="${b.action}" title="${esc(b.title)}"${b.disabled ? ' disabled' : ''}>${esc(b.label)}</button>`)
    .join('');
}
