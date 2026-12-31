// Match loading screen (Stage 11; informative since issue #23): shown from the moment a battle is
// chosen until the battle view is built — while the World and its nav grid are created, the
// map's scenery models load (render/world/scenery/models.ts) and the battle's shaders compile
// (render/battleWarmup.ts) — and online until the room starts the countdown. It shows the map's
// plan, the mode and its objective, both team rosters (your robot's picture, human or bot, rank;
// online, who is still loading), a rotating tip, a progress bar and what is loading. What it says
// is the pure model in matchLoadingModel.ts.
// A model that fails never blocks the battle: it falls back to the code-built mesh.

import type { LoadProgress } from '../../../shared/net/protocol';
import type { Loadout, Team } from '../../../shared/types';
import { esc, h } from '../dom';
import { releaseThumbs, thumbImg } from '../maps/mapThumbs';
import { loadingScreen, type LoadingMatch, type LoadingRow, type LoadingScreenInput } from './matchLoadingModel';
import { prompts } from '../../promptHub';

/** How often the screen refreshes: the room's word on who has loaded, the seconds, the tip. */
const REFRESH_MS = 500;

const STATUS_TEXT: Record<NonNullable<LoadingRow['status']>, string> = { ready: 'Ready', loading: 'Loading…', late: 'Joins late', gone: 'Left' };

export class MatchLoading {
  private el: HTMLElement | null = null;
  private bar: HTMLElement | null = null;
  private label: HTMLElement | null = null;
  private input: LoadingScreenInput | null = null;
  private shownAt = 0;
  private timer: ReturnType<typeof setInterval> | undefined;
  private lastHtml = '';
  private source: (() => LoadProgress | null) | null = null;

  /** `robotIcon`: a picture of a robot (render/parts/icons.ts) for your roster line; none: no picture. */
  constructor(
    private readonly parent: HTMLElement,
    private readonly robotIcon?: (look: Loadout) => string,
  ) {}

  show(o: LoadingMatch): void {
    this.hide();
    this.input = { ...o, progress: null, sentLoaded: false, elapsedMs: 0 };
    this.shownAt = performance.now();
    const m = loadingScreen(this.input);
    const el = h('div', 'by-loading');
    el.innerHTML = `<div class="by-loading__box">
        <div class="by-loading__head">
          <div class="by-loading__pic"></div>
          <div class="by-loading__title">
            <div class="by-loading__mode">${esc(m.mode)}</div>
            <div class="by-loading__map">${esc(m.map)}</div>
            <div class="by-loading__goal">${esc(prompts.text(m.objective))}</div>
          </div>
        </div>
        <div class="by-loading__teams"></div>
        <div class="by-loading__wait" aria-live="polite"></div>
        <div class="by-loading__track"><div class="by-loading__bar"></div></div>
        <div class="by-loading__label">Building the arena…</div>
        <div class="by-loading__tip"></div>
      </div>`;
    el.querySelector('.by-loading__pic')!.appendChild(thumbImg(o.map, 'card', true, true));
    this.parent.appendChild(el);
    this.el = el;
    this.bar = el.querySelector('.by-loading__bar');
    this.label = el.querySelector('.by-loading__label');
    this.set(0.05);
    this.refresh();
    this.timer = setInterval(() => this.refresh(), REFRESH_MS);
  }

  set(fraction: number, text?: string): void {
    if (this.bar) this.bar.style.transform = `scaleX(${Math.max(0.02, Math.min(1, fraction))})`;
    if (text !== undefined && this.label) this.label.textContent = text;
  }

  /**
   * Online (issue #23): where the room's latest word on who has loaded is read. Read on every
   * refresh, so the marks and seconds keep moving while the battle is built and its shaders compile.
   */
  follow(source: () => LoadProgress | null): void {
    this.source = source;
    this.refresh();
  }

  /** This game has told the server its battle view is built: from here the screen waits for the others. */
  markLoaded(): void {
    if (!this.input) return;
    this.input.sentLoaded = true;
    this.refresh();
  }

  get visible(): boolean {
    return !!this.el;
  }

  hide(): void {
    if (this.timer !== undefined) clearInterval(this.timer);
    this.timer = undefined;
    if (this.el) releaseThumbs(); // a battle keeps none of the map pictures
    this.el?.remove();
    this.el = null;
    this.bar = null;
    this.label = null;
    this.input = null;
    this.source = null;
    this.lastHtml = '';
  }

  /** Redraw the rosters, the wait line and the tip from the model (only what changed reaches the page). */
  private refresh(): void {
    const el = this.el;
    const i = this.input;
    if (!el || !i) return;
    i.elapsedMs = performance.now() - this.shownAt;
    i.progress = this.source?.() ?? i.progress;
    const m = loadingScreen(i);
    const wait = el.querySelector<HTMLElement>('.by-loading__wait')!;
    if (wait.textContent !== (m.wait ?? '')) wait.textContent = m.wait ?? '';
    const tip = el.querySelector<HTMLElement>('.by-loading__tip')!;
    const tipText = `Tip: ${prompts.text(m.tip)}`;
    if (tip.textContent !== tipText) tip.textContent = tipText;
    const teams = (['red', 'blue'] as Team[]).map((t) => this.teamHtml(t, m.teams[t], i)).join('');
    if (teams !== this.lastHtml) {
      el.querySelector('.by-loading__teams')!.innerHTML = teams;
      this.lastHtml = teams;
    }
  }

  private teamHtml(team: Team, rows: LoadingRow[], i: LoadingScreenInput): string {
    const line = (r: LoadingRow): string => {
      const look = r.you && this.robotIcon ? i.players[r.id - 1]?.loadout : undefined;
      let pic = '';
      if (look) {
        try {
          pic = `<img class="by-loading__robot" src="${esc(this.robotIcon!(look))}" alt="" width="32" height="32">`;
        } catch {
          /* no picture: the line still reads */
        }
      }
      const who = r.bot ? '<span class="by-loading__tag">Bot</span>' : r.you ? '<span class="by-loading__tag is-you">You</span>' : '';
      const status = r.status ? `<span class="by-loading__st is-${r.status}">${STATUS_TEXT[r.status]}</span>` : '';
      return `<li class="by-loading__row${r.you ? ' is-you' : ''}${r.bot ? ' is-bot' : ''}" data-status="${r.status ?? ''}">${pic}<span class="by-loading__nm">${esc(r.name)}</span>${who}<span class="by-chip by-chip--rank by-loading__rk" title="Robot rank ${r.rank} of 7">${r.rank}</span>${status}</li>`;
    };
    return `<div class="by-loading__team is-${team}"><div class="by-loading__th">${team === 'red' ? 'Red' : 'Blue'} team</div><ul>${rows.map(line).join('')}</ul></div>`;
  }
}
