// Practice vs bots (issue #18; was Custom battle, §2.8, merged with the old BATTLE button):
// an offline battle against bots. Mode, map and team default to Random — the old BATTLE button,
// drawn by resolvePractice (ui/play/playMenu.ts) when the battle starts — or are chosen, with
// team size 1–5 and bot difficulty. Lists whatever modes and maps are registered; each map is a
// card with its plan (ui/maps/mapThumbs.ts), and pointing at or focusing a card shows the large
// preview.

import type { BotSkill, Team } from '../../../shared/types';
import { getMap, hasMap } from '../../../shared/maps';
import { listModes, modeFitsMap } from '../../../sim/modes';
import { esc, h } from '../dom';
import { customMapItems, NON_ARENA_MAPS } from '../maps/mapItems';
import { MapPreview, prefetchThumbs, releaseThumbs, sizeText, thumbImg } from '../maps/mapThumbs';
import { RANDOM, type PracticeChoice } from '../play/playMenu';
import { prompts } from '../../promptHub';

export { NON_ARENA_MAPS };

export interface MatchChoice {
  mode: string;
  map: string;
  teamSize: number;
  difficulty: BotSkill;
  team: Team;
}

export const NON_ARENA_MODES = new Set(['range', 'bootcamp', 'testyard']);

/** Whether the mode can run on the map (King of the Yard needs a hold point); other map cards are greyed out. */
export const fitsMapId = (mode: string, map: string): boolean => map === RANDOM || mode === RANDOM ? true : hasMap(map) && modeFitsMap(mode, getMap(map));

export class CustomBattle {
  private el: HTMLElement | null = null;
  private last: PracticeChoice;

  constructor(
    private readonly parent: HTMLElement,
    defaults: PracticeChoice,
    private readonly onStart: (c: PracticeChoice) => void,
  ) {
    this.last = { ...defaults };
  }

  get isOpen(): boolean {
    return !!this.el;
  }

  /** `preset`: choices to start from this time (issue #22: a first battle on TDM against Easy bots). */
  open(blocker: string | null, preset?: Partial<PracticeChoice>): void {
    if (preset) Object.assign(this.last, preset);
    // Re-rendered on every choice: keep the map list where it was scrolled to.
    const scroll = this.el?.querySelector('.g-custom__maps')?.scrollTop ?? 0;
    this.el?.remove(); // not close(): the pictures stay cached while the screen is open
    const modes = listModes().filter((m) => !NON_ARENA_MODES.has(m.id));
    const maps = customMapItems();
    const c = this.last;
    if (c.mode !== RANDOM && !modes.some((m) => m.id === c.mode)) c.mode = RANDOM;
    if (c.map !== RANDOM && !maps.some((m) => m.id === c.map && fitsMapId(c.mode, m.id))) c.map = RANDOM;
    const card = (k: string, id: string, title: string, desc: string, sel: boolean): string =>
      `<button class="by-row g-choice ${sel ? 'is-selected' : ''}" data-k="${k}" data-v="${esc(id)}"><b>${esc(title)}</b><span class="by-sub">${esc(desc)}</span></button>`;
    const seg = (k: string, items: { id: string; label: string }[], sel: string): string =>
      `<div class="by-tabs by-tabs--sub">${items.map((i) => `<button class="by-tab ${i.id === sel ? 'is-active' : ''}" data-k="${k}" data-v="${i.id}">${i.label}</button>`).join('')}</div>`;
    const el = h('div', 'by-modal g-modal g-custom');
    el.innerHTML = `
      <div class="by-modal__box g-modal__box g-custom__box">
        <div class="by-modal__title by-panel__title">Practice vs bots</div>
        <div class="g-custom__cols">
          <div class="g-custom__col"><div class="g-set__group by-sub">Mode</div><div class="by-list">${card('mode', RANDOM, 'Random', 'Any battle mode, on a map it fits.', c.mode === RANDOM)}${modes.map((m) => card('mode', m.id, m.name, prompts.text(m.description), m.id === c.mode)).join('')}</div></div>
          <div class="g-custom__col"><div class="g-set__group by-sub">Map</div><div class="g-custom__maps by-scroll"><button class="g-choice g-mapcard g-mapcard--random ${c.map === RANDOM ? 'is-selected' : ''}" data-k="map" data-v="${RANDOM}"><span class="g-mapcard__pic g-mapcard__dice" aria-hidden="true">?</span><b class="g-mapcard__name">Random</b><span class="by-sub g-mapcard__meta">A rotation map</span></button>${maps
            .map(
              (m) =>
                `<button class="g-choice g-mapcard ${m.id === c.map ? 'is-selected' : ''}" data-k="map" data-v="${esc(m.id)}" data-preview-map="${esc(m.id)}" ${fitsMapId(c.mode, m.id) ? '' : 'disabled title="This mode needs a map with a hold point"'}><span class="g-mapcard__pic" data-pic="${esc(m.id)}"></span><b class="g-mapcard__name">${esc(m.name)}</b><span class="by-sub g-mapcard__meta">${esc(sizeText(m))} · ${esc(m.theme)}</span></button>`,
            )
            .join('')}</div></div>
        </div>
        <div class="g-custom__opts">
          <div><div class="g-set__group by-sub">Team size</div>${seg('teamSize', [1, 2, 3, 4, 5].map((n) => ({ id: String(n), label: `${n}v${n}` })), String(c.teamSize))}</div>
          <div><div class="g-set__group by-sub">Bots</div>${seg('difficulty', [{ id: 'easy', label: 'Easy' }, { id: 'normal', label: 'Normal' }, { id: 'hard', label: 'Hard' }, { id: 'mixed', label: 'Mixed' }], c.difficulty)}</div>
          <div><div class="g-set__group by-sub">Team</div>${seg('team', [{ id: RANDOM, label: 'Random' }, { id: 'red', label: 'Red' }, { id: 'blue', label: 'Blue' }], c.team)}</div>
        </div>
        <div class="by-modal__actions g-modal__actions">
          ${blocker ? `<span class="by-sub g-bad">${esc(blocker)}</span>` : ''}
          <span class="g-grow"></span>
          <button class="by-btn by-btn--ghost" data-m="cancel">Cancel</button>
          <button class="by-btn by-btn--primary by-btn--lg" data-m="start" ${blocker ? 'disabled' : ''}>Start battle</button>
        </div>
      </div>`;
    el.addEventListener('click', (e) => {
      const t = (e.target as HTMLElement).closest<HTMLElement>('[data-k],[data-m]');
      if (e.target === el) return this.close();
      if (!t || (t as HTMLButtonElement).disabled) return;
      if (t.dataset.m === 'cancel') return this.close();
      if (t.dataset.m === 'start') {
        if ((t as HTMLButtonElement).disabled) return;
        this.close();
        return this.onStart({ ...this.last });
      }
      const k = t.dataset.k as keyof PracticeChoice;
      const v = t.dataset.v!;
      (this.last as unknown as Record<string, unknown>)[k] = k === 'teamSize' ? Number(v) : v;
      this.open(blocker);
    });
    for (const pic of el.querySelectorAll<HTMLElement>('[data-pic]')) pic.replaceWith(thumbImg(pic.dataset.pic!, 'card'));
    new MapPreview(el);
    this.parent.appendChild(el);
    this.el = el;
    el.querySelector('.g-custom__maps')!.scrollTop = scroll;
    // The cards below the fold and the previews, in idle time after the visible cards.
    const ids = maps.map((m) => m.id);
    prefetchThumbs(ids, 'card');
    prefetchThumbs(ids, 'preview');
  }

  close(): void {
    this.el?.remove();
    this.el = null;
    releaseThumbs();
  }
}
