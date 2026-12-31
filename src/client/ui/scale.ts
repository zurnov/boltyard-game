// One UI scale for the whole game UI (Stage 5). The DOM UI is designed in px for 1280×720.
// The window size gives a factor (eased so 720p..1080p keep the design size and only bigger
// or smaller windows change), times the "UI size" setting. It is published as the CSS
// variable `--by-ui-scale` on <html>:
//   - garage screens, overlays, dialogs and results use `zoom: var(--by-ui-scale)` on their
//     root containers (ui/garage/garage.css), so text is laid out crisp at the new size;
//   - the battle HUD (positions in window px, zones scaled by transforms) multiplies its own
//     curve by the window growth above 1080p via `hudScaleFor()`;
//   - the loading screen in index.html applies the same formula before any code loads.
// Code that converts pointer positions into a zoomed container divides by `uiZoom(el)`.

export const UI_SIZE_MIN = 0.8;
export const UI_SIZE_MAX = 1.3;

/** Window factor relative to the 1280×720 design: below 720p it shrinks with the window,
 *  from 720p to 1080p it stays 1, above 1080p it grows as if 1080p were the design. */
export function windowScale(w: number, h: number): number {
  const raw = Math.min(w / 1280, h / 720);
  const s = raw < 1 ? raw : Math.max(1, raw / 1.5);
  return Math.max(0.6, Math.min(2, s));
}

/** The DOM UI scale for a window and a "UI size" setting. Enlarging is capped where the
 *  1280×720 design would no longer fit the window (it would overlap), so on a 720p window the
 *  setting can only shrink the UI; shrinking goes down to 0.5. */
export function uiScaleFor(w: number, h: number, uiSize = 1): number {
  const pref = Math.max(UI_SIZE_MIN, Math.min(UI_SIZE_MAX, uiSize || 1));
  const base = windowScale(w, h);
  const fit = Math.max(base, Math.min(w / 1280, h / 720));
  return Math.max(0.5, Math.min(fit, base * pref));
}

/** The battle HUD's scale: its tuned window curve (unchanged up to 1080p), grown with the
 *  window above 1080p, times the "UI size" setting. */
export function hudScaleFor(w: number, h: number, uiSize = 1): number {
  const base = Math.max(0.6, Math.min(1.35, Math.min(w / 1100, h / 680)));
  const pref = Math.max(UI_SIZE_MIN, Math.min(UI_SIZE_MAX, uiSize || 1));
  const s = base * Math.max(1, windowScale(w, h));
  const fit = Math.max(s, Math.min(w / 1100, h / 680)); // larger than this, HUD zones collide
  return Math.min(fit, s * pref);
}

let pref = 1;
let current = 1;
let started = false;
const listeners = new Set<(s: number) => void>();

function apply(): void {
  if (typeof window === 'undefined') return;
  const s = uiScaleFor(window.innerWidth, window.innerHeight, pref);
  document.documentElement.style.setProperty('--by-ui-scale', s.toFixed(4));
  if (s === current) return;
  current = s;
  for (const fn of listeners) fn(s);
}

/** Start tracking the window (idempotent) and set the "UI size" setting. */
export function setUiSize(uiSize: number): void {
  const next = Math.max(UI_SIZE_MIN, Math.min(UI_SIZE_MAX, uiSize || 1));
  const changed = next !== pref;
  pref = next;
  if (!started && typeof window !== 'undefined') {
    started = true;
    window.addEventListener('resize', apply);
  }
  apply();
  // The HUD re-reads its scale on resize; nudge it when only the setting changed.
  if (changed && typeof window !== 'undefined') window.dispatchEvent(new Event('resize'));
}

/** Current DOM UI scale (the value of --by-ui-scale). */
export function uiScale(): number {
  return current;
}

/** The current "UI size" setting (0.8–1.3). */
export function uiSizeSetting(): number {
  return pref;
}

/** Current battle HUD scale. */
export function hudScale(): number {
  if (typeof window === 'undefined') return 1;
  return hudScaleFor(window.innerWidth, window.innerHeight, pref);
}

export function onUiScale(fn: (s: number) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Effective CSS zoom of an element (visual px per layout px), 1 if unknown. */
export function uiZoom(el: HTMLElement): number {
  const w = el.offsetWidth;
  if (!w) return 1;
  const z = el.getBoundingClientRect().width / w;
  return z > 0.05 ? z : 1;
}
