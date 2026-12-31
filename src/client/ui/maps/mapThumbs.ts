// Map thumbnails for the pickers (lobby map pool, lobby head and room list, Custom battle):
// pictures of each map's plan, drawn from its MapDef (thumbPlan.ts) once per map and size, lazily
// (when an image first scrolls into view, or when prefetched), by a Web Worker on an
// OffscreenCanvas (thumbWorker.ts): working out, painting and PNG-encoding a picture never run on
// the main thread, which keeps rendering the garage behind the picker. Each picture becomes one
// blob URL that every <img> of that map and size shares. The cache and the worker live while a
// picker is open: closing a picker calls releaseThumbs(), so a battle keeps none of it. Nothing
// here runs at start-up. Without OffscreenCanvas the cards keep their placeholder.
// Also the larger preview shown while a card is pointed at or focused (MapPreview).

import { getMap, hasMap } from '../../../shared/maps';
import { uiScale, uiZoom } from '../scale';
import { mapItem, type MapItem } from './mapItems';
import { createThumbCache, type ThumbJob, type WorkerLike } from './thumbCache';
import './mapThumbs.css';

/** Picture sizes in CSS px (3:2): lobby lists, Custom battle cards, the large preview. */
export const THUMB_SIZES = { small: [84, 56], card: [180, 120], preview: [420, 280] } as const;
export type ThumbSize = keyof typeof THUMB_SIZES;

/** Transparent 1 x 1 image an <img> shows (over its CSS placeholder) until its picture is drawn. */
const BLANK = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

/** Device pixels per CSS px for a picture: screen ratio times the UI zoom, in half steps, 1..3. */
function pixelRatio(): number {
  return Math.min(3, Math.max(1, Math.ceil((window.devicePixelRatio || 1) * (uiScale() || 1) * 2) / 2));
}

/** The page's picture cache (thumbCache.ts) wired to the browser: the drawing worker, blob URLs,
 *  an IntersectionObserver and idle callbacks. */
const cache = createThumbCache({
  makeWorker: () => {
    if (typeof Worker !== 'function' || typeof OffscreenCanvas !== 'function') throw new Error('no OffscreenCanvas worker in this browser');
    return new Worker(new URL('./thumbWorker.ts', import.meta.url), { type: 'module' }) as unknown as WorkerLike;
  },
  createUrl: (blob) => URL.createObjectURL(blob),
  revokeUrl: (url) => URL.revokeObjectURL(url),
  makeObserver: (onVisible) => {
    if (typeof IntersectionObserver !== 'function') return { observe: (el) => onVisible(el), unobserve: () => {}, disconnect: () => {} };
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) if (e.isIntersecting) onVisible(e.target as HTMLImageElement);
    });
    return { observe: (el) => io.observe(el as HTMLImageElement), unobserve: (el) => io.unobserve(el as HTMLImageElement), disconnect: () => io.disconnect() };
  },
  idle: (cb) => (typeof requestIdleCallback === 'function' ? requestIdleCallback(cb, { timeout: 200 }) : setTimeout(cb, 16)),
});

function jobFor(id: string, size: ThumbSize): ThumbJob {
  const [w, h] = THUMB_SIZES[size];
  return { id, size, w, h, ratio: pixelRatio() };
}

/**
 * Forgets every picture (revoking its blob URL), the queue and the watched images, and ends the
 * worker. The pickers call it when they close, so a battle keeps none of it; reopening a picker
 * starts again (a picture takes about 2 ms in the worker).
 */
export function releaseThumbs(): void {
  cache.release();
}

/**
 * An <img> showing the map's picture: at once if it is drawn already, else as soon as the image
 * is on screen. `eager` asks for it at once without waiting to be seen. Decorative (empty alt)
 * unless `describe`: the cards it sits in already carry the map's name. Never throws: without a
 * drawing worker the image keeps its placeholder.
 */
export function thumbImg(id: string, size: ThumbSize, eager = false, describe = false): HTMLImageElement {
  const [w, h] = THUMB_SIZES[size];
  const img = document.createElement('img');
  img.className = `mt-thumb mt-thumb--${size}`;
  img.width = w;
  img.height = h;
  img.decoding = 'async';
  img.draggable = false;
  img.dataset.thumb = id;
  img.src = BLANK;
  img.alt = describe && hasMap(id) ? `Plan of ${getMap(id).name}` : '';
  if (hasMap(id)) cache.show(img, jobFor(id, size), eager);
  return img;
}

/** Queues pictures to draw after the ones on screen (e.g. the previews of the cards). */
export function prefetchThumbs(ids: readonly string[], size: ThumbSize): void {
  cache.prefetch(ids.filter(hasMap).map((id) => jobFor(id, size)));
}

/**
 * The thumbnail of a lobby's map, or of its pool: one picture, or a small fanned stack of the
 * first three maps of a pool (with "+N" when there are more).
 */
export function poolThumb(pool: readonly string[]): HTMLElement {
  const box = document.createElement('span');
  const ids = pool.filter(hasMap);
  box.className = `mt-stack ${ids.length > 1 ? 'is-pool' : ''}`;
  const shown = ids.slice(0, 3);
  // Last of the shown first so the first map ends on top.
  for (const id of [...shown].reverse()) box.appendChild(thumbImg(id, 'small'));
  if (ids.length > shown.length) {
    const more = document.createElement('span');
    more.className = 'mt-stack__more';
    more.textContent = `+${ids.length - shown.length}`;
    box.appendChild(more);
  }
  if (ids.length === 1) box.dataset.previewMap = ids[0];
  return box;
}

// ---- text -------------------------------------------------------------------------------

const signed = (v: number): string => (v > 0 ? `+${v}` : v < 0 ? `−${-v}` : '0');
/** "240 × 168 m". */
export const sizeText = (m: MapItem): string => `${m.size[0]} × ${m.size[1]} m`;
/** "2 levels (0, +7 m)" / "1 level". */
export const levelsText = (m: MapItem): string =>
  m.levels.length > 1 ? `${m.levels.length} levels (${m.levels.map(signed).join(', ')} m)` : '1 level';

// ---- preview ----------------------------------------------------------------------------

/**
 * The larger preview: while an element carrying `data-preview-map` inside `root` is pointed at or
 * focused, a card with the big picture, name, size, theme and levels sits beside it (inside
 * `root`, so the UI zoom applies; flipped and clamped to stay on screen).
 */
let previewSeq = 0;

export class MapPreview {
  private pop: HTMLDivElement | null = null;
  private target: HTMLElement | null = null;

  constructor(private readonly root: HTMLElement) {
    root.addEventListener('pointerover', this.onOver);
    root.addEventListener('pointerout', this.onOut);
    root.addEventListener('focusin', this.onOver);
    root.addEventListener('focusout', this.onOut);
    root.addEventListener('scroll', this.hide, true);
    root.addEventListener('pointerdown', this.onDown, true);
  }

  private readonly onOver = (e: Event): void => {
    const t = (e.target as HTMLElement | null)?.closest?.<HTMLElement>('[data-preview-map]');
    if (!t || !this.root.contains(t)) {
      // The card under the preview was re-rendered away (lobby updates rebuild some lists).
      if (this.target && !this.target.isConnected) this.hide();
      return;
    }
    if (t !== this.target) this.show(t);
  };

  private readonly onOut = (e: Event): void => {
    if (!this.target) return;
    const to = (e as PointerEvent | FocusEvent).relatedTarget as Node | null;
    if (to && this.target.contains(to)) return;
    // Keyboard focus keeps the preview while the pointer leaves, and the other way round.
    if (e.type === 'pointerout' && this.target.contains(document.activeElement) && document.activeElement?.matches(':focus-visible')) return;
    this.hide();
  };

  /** A press re-renders most pickers; drop the preview and let the next pointer move bring it back. */
  private readonly onDown = (): void => this.hide();

  /** While shown: hide as soon as the card under the preview is re-rendered away. */
  private readonly gone = typeof MutationObserver === 'function' ? new MutationObserver(() => this.target && !this.target.isConnected && this.hide()) : null;

  readonly hide = (): void => {
    this.gone?.disconnect();
    this.pop?.remove();
    this.target?.removeAttribute('aria-describedby');
    this.pop = null;
    this.target = null;
  };

  private show(t: HTMLElement): void {
    const id = t.dataset.previewMap!;
    if (!hasMap(id)) return;
    this.hide();
    this.target = t;
    const m = mapItem(getMap(id));
    const pop = document.createElement('div');
    pop.className = 'mt-preview';
    pop.setAttribute('role', 'tooltip');
    pop.id = `mt-preview-${++previewSeq}`;
    t.setAttribute('aria-describedby', pop.id);
    pop.appendChild(thumbImg(id, 'preview', true, true));
    const name = document.createElement('div');
    name.className = 'mt-preview__name';
    name.textContent = m.name;
    const meta = document.createElement('div');
    meta.className = 'mt-preview__meta';
    meta.textContent = `${sizeText(m)} · ${m.theme} · ${levelsText(m)}`;
    const key = document.createElement('div');
    key.className = 'mt-preview__key';
    for (const [cls, label] of [
      ['red', 'Red base'],
      ['blue', 'Blue base'],
      ['lift', 'Lift'],
      ['pad', 'Jump pad'],
      ['battery', 'Battery'],
      ['bomb', 'Bomb target'],
      ['high', 'Lighter = higher'],
    ] as const) {
      const k = document.createElement('span');
      k.className = `mt-preview__k mt-preview__k--${cls}`;
      k.textContent = label;
      key.appendChild(k);
    }
    pop.append(name, meta, key);
    this.root.appendChild(pop);
    this.pop = pop;
    this.place();
    this.gone?.observe(this.root, { childList: true, subtree: true });
  }

  /** Beside the target (right if it fits, else left), vertically centred on it, kept on screen. */
  private place(): void {
    const pop = this.pop!;
    const z = uiZoom(this.root) || 1;
    const r = this.root.getBoundingClientRect();
    const a = this.target!.getBoundingClientRect();
    const pw = pop.offsetWidth * z;
    const ph = pop.offsetHeight * z;
    const gap = 10 * z;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let x = a.right + gap;
    if (x + pw > vw - 8) x = a.left - gap - pw;
    if (x < 8) x = Math.min(vw - pw - 8, Math.max(8, a.left + a.width / 2 - pw / 2));
    let y = a.top + a.height / 2 - ph / 2;
    y = Math.min(vh - ph - 8, Math.max(8, y));
    pop.style.left = `${(x - r.left) / z}px`;
    pop.style.top = `${(y - r.top) / z}px`;
  }
}
