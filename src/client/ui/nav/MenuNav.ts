// Menu navigation with a gamepad or the keyboard alone (issue #65), over the real DOM focus.
// Game turns it on whenever the battle takes no input (garage, results, the pause menu) and hands
// it each frame's pad poll (padReader.ts: the same poll the battle reads, never a second one).
//
//   Layers     The top-most open `.by-modal` (found by hit-testing its centre) is the layer;
//              with none, the whole page. Focus moves only inside it, B or Esc closes it, and a
//              focus that lands behind it (Tab) is brought back in.
//   Moving     D-pad / left stick (menuPad.ts) and the arrow keys move the focus to the nearest
//              focusable element that way (spatial.ts). On a slider, left / right step it (1/20
//              of its range); on a drop-down, left / right pick the previous / next option.
//   A          clicks the focused element (Enter / Space do so natively). A drop-down: the next
//              option. A text field: "engaged" for typing with a keyboard (a pad has no keys):
//              the pad stops moving the focus until B; Enter still sends.
//   B          Esc's job: an Escape key event on the focused element, so every screen's own Esc
//              handling closes or goes back. An engaged text field lets go first.
//   LB / RB    the previous / next tab: a registered cycler (the garage's screens), else the
//              layer's role=tablist row, wrapping round (XAG 112: a one-line row loops). Rows
//              of choices drawn as tabs (team size, difficulty) are settings and stay put.
//   LT / RT    scroll the list around the focus (or the layer's largest list).
//   Right stick  the `orbit` hook (Game: the garage / workbench 3D view).
//   Landing    A layer that opens takes the focus to its primary button (or the first one); one
//              that closes gives it back where it was. A redraw that removes the focused element
//              puts the focus on its twin in the new markup (same data attributes), else on the
//              nearest element. All of this only while the keyboard or the pad is in use: a mouse
//              player sees nothing change.
//
// Idle cost: nothing per frame without a pad; the layer is re-checked at most 4 times a second
// while the keyboard or pad is in use, and on input.

import type { PadPoll } from '../../padReader';
import { MenuPadMapper, type MenuIntent } from './menuPad';
import { focusShown, navMode, setNavMode } from './navMode';
import { padButtonLabel } from './prompts';
import { pickNext, type NavDir, type NavRect } from './spatial';
import './focus.css';

const FOCUSABLE = 'button, [href], input:not([type="hidden"]), select, textarea, summary, [tabindex]';
/** Where the focus lands when a layer opens, best first. */
const PRIMARY = ['[data-nav-primary]', '[autofocus]', '.is-default', '.by-btn--battle', '.by-btn--primary'];
const SYNC_MS = 250;
const SLIDER_STEPS = 20;

export interface MenuNavHooks {
  /** Right stick: turn the 3D view (radians, x right, y down). */
  orbit?(dx: number, dy: number): void;
}

interface FocusMemo {
  el: HTMLElement;
  sig: string;
  rect: NavRect;
}

export class MenuNav {
  private readonly mapper = new MenuPadMapper({
    intent: (i) => this.onIntent(i),
    scroll: (px) => this.scroll(px),
    orbit: (dx, dy) => {
      setNavMode('pad');
      this.hooks.orbit?.(dx, dy);
    },
  });
  private _enabled = false;
  private padConnected = false;
  private lastSync = 0;
  private scope: HTMLElement | null = null;
  /** Open layers, oldest first, with where the focus was before each opened. */
  private stack: { layer: HTMLElement; back: FocusMemo | null }[] = [];
  private memo: FocusMemo | null = null;
  /** The last focus in another layer than `memo` (the way back for a layer that focused itself). */
  private before: FocusMemo | null = null;
  /** The text field the pad is typing in (A on it), or null. */
  private engaged: HTMLElement | null = null;
  private readonly hint: HTMLDivElement;
  private readonly tabs = new Map<HTMLElement, (dir: 1 | -1) => void>();
  private scrollBox: HTMLElement | null = null;
  private scrollAt = 0;
  private syncQueued = false;

  constructor(private readonly hooks: MenuNavHooks = {}) {
    this.hint = document.createElement('div');
    this.hint.className = 'nav-hint';
    this.hint.setAttribute('aria-hidden', 'true');
    this.hint.style.display = 'none';
    document.body.appendChild(this.hint);
    window.addEventListener('pointerdown', () => this.setMode('mouse'), true);
    window.addEventListener('keydown', (e) => this.onKeyCapture(e), true);
    window.addEventListener('keydown', (e) => this.onKey(e));
    document.addEventListener('focusin', (e) => this.onFocusIn(e));
    document.addEventListener('focusout', () => this.queueSync());
    document.addEventListener('click', () => this.queueSync());
  }

  /** Menus are on screen and take input (Game: the battle does not). */
  get enabled(): boolean {
    return this._enabled;
  }

  set enabled(on: boolean) {
    if (on === this._enabled) return;
    this._enabled = on;
    this.mapper.reset();
    this.engaged = null;
    this.scope = null;
    this.stack = [];
    if (on) this.queueSync();
    else this.showHint();
  }

  /**
   * Issue #65: LB / RB on `root` (while it is on screen and no layer covers it) call `fn`
   * instead of moving along a tab row.
   */
  registerTabs(root: HTMLElement, fn: (dir: 1 | -1) => void): void {
    this.tabs.set(root, fn);
  }

  /**
   * Issue #66: something else takes the pad this frame (a Bindings slot listening for a button).
   * The menus skip it, and whatever is held when they next see the pad does nothing until let go,
   * so the press that made a binding is never also a confirm.
   */
  holdPad(): void {
    this.mapper.reset();
  }

  /** One pad poll (menus only). `now` ms, `dt` s. */
  pad(p: PadPoll, now: number, dt: number): void {
    if (!this._enabled) return;
    if (p.connected !== this.padConnected) {
      this.padConnected = p.connected;
      this.mapper.reset();
    }
    if (!p.connected) return;
    this.mapper.update(p.buttons, p.state.move, p.state.look, now, dt);
  }

  /** Each frame: re-check the layer now and then while the keyboard or pad is in use. */
  frame(now: number): void {
    if (!this._enabled || navMode() === 'mouse' || now - this.lastSync < SYNC_MS) return;
    this.sync();
  }

  // ------------------------------------------------------------------ input

  private setMode(m: 'mouse' | 'key' | 'pad'): void {
    if (m === navMode()) return;
    setNavMode(m);
    if (m !== 'pad') this.engaged = null;
    this.showHint();
    if (m !== 'mouse') this.queueSync();
  }

  private onKeyCapture(e: KeyboardEvent): void {
    if (!e.isTrusted || e.key === 'Shift' || e.key === 'Control' || e.key === 'Alt' || e.key === 'Meta') return;
    this.setMode('key');
  }

  /** Arrow keys move the focus like the D-pad (after the page's own handlers had their say). */
  private onKey(e: KeyboardEvent): void {
    if (!this._enabled || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
    const dir = ARROWS[e.key];
    if (!dir) return;
    const t = e.target instanceof HTMLElement ? e.target : null;
    // controls that use the arrows themselves keep them
    if (t && (isTextField(t) || t instanceof HTMLSelectElement || isRange(t) || t.closest('[role="slider"],[role="listbox"],[role="radiogroup"]'))) return;
    e.preventDefault();
    if (this.landFirst()) return;
    this.move(dir);
  }

  /**
   * Re-check the layer; true if nothing had the focus, so this press only put it somewhere
   * (the first press shows where the focus is; it never also moves or clicks).
   */
  private landFirst(): boolean {
    const had = this.current(this.scopeEl()) !== null;
    this.sync();
    const scope = this.scopeEl();
    if (!had && !this.current(scope)) this.land(scope);
    return !had;
  }

  private onIntent(i: MenuIntent): void {
    this.setMode('pad');
    if (i === 'back' || i === 'tabPrev' || i === 'tabNext') this.sync();
    else if (this.landFirst()) return;
    if (i === 'confirm') this.confirm();
    else if (i === 'back') this.back();
    else if (i === 'tabPrev' || i === 'tabNext') this.tab(i === 'tabNext' ? 1 : -1);
    else this.move(i);
  }

  // ------------------------------------------------------------------ actions

  private move(dir: NavDir): void {
    const scope = this.scopeEl();
    const cur = this.current(scope);
    if (!cur) return void this.land(scope);
    if (navMode() === 'pad') {
      if (this.engaged === cur) return; // typing: B lets go first
      if ((dir === 'left' || dir === 'right') && this.adjust(cur, dir === 'right' ? 1 : -1)) return;
    }
    const all = focusables(scope);
    const others: HTMLElement[] = [];
    const rects: NavRect[] = [];
    for (const el of all) {
      if (el === cur) continue;
      others.push(el);
      rects.push(el.getBoundingClientRect());
    }
    const i = pickNext(cur.getBoundingClientRect(), rects, dir);
    if (i >= 0) focusEl(others[i]!);
  }

  private confirm(): void {
    const scope = this.scopeEl();
    const cur = this.current(scope);
    if (!cur) return void this.land(scope);
    if (isTextField(cur)) {
      this.engaged = cur;
      (cur as HTMLInputElement).select?.();
      this.showHint();
      return;
    }
    if (cur instanceof HTMLSelectElement) return void this.adjust(cur, 1, true);
    if (isRange(cur)) return;
    cur.click();
    this.queueSync();
  }

  private back(): void {
    const scope = this.scopeEl();
    const cur = this.current(scope);
    if (cur && this.engaged === cur) {
      this.engaged = null;
      this.showHint();
      return;
    }
    // Esc goes to the focused element, so a layer's own key handler hears it
    if (!cur) this.land(scope);
    const target = this.current(scope) ?? document.body;
    target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }));
    this.queueSync();
  }

  private tab(dir: 1 | -1): void {
    const scope = this.scopeEl();
    const layer = scope === document.body ? null : scope;
    for (const [root, fn] of this.tabs) {
      if (!root.isConnected || !root.getClientRects().length || (layer && !layer.contains(root))) continue;
      if (!layer && this.coveredByLayer(root)) continue;
      fn(dir);
      this.queueSync();
      return;
    }
    // only real tab rows: a row of choices that looks like tabs (team size, difficulty) is a setting
    const rows = [...scope.querySelectorAll<HTMLElement>('[role="tablist"]')].filter(visible);
    const cur = this.current(scope);
    const row = rows.find((r) => cur && r.contains(cur)) ?? rows[0];
    if (!row) return;
    const tabs = focusables(row);
    if (tabs.length < 2) return;
    let at = tabs.findIndex((t) => t.classList.contains('is-active') || t.getAttribute('aria-selected') === 'true');
    if (at < 0) at = Math.max(0, tabs.indexOf(cur!));
    const next = tabs[(at + dir + tabs.length) % tabs.length]!;
    const memo = memoOf(next);
    next.click();
    // the click may redraw the row: focus the new tab, or its twin in the new markup
    const target = next.isConnected ? next : twinOf(focusables(this.scopeEl()), memo);
    if (target) focusEl(target);
  }

  /** Left / right on a slider or a drop-down; true if it took the press. */
  private adjust(el: HTMLElement, dir: 1 | -1, wrap = false): boolean {
    if (el instanceof HTMLSelectElement) {
      const n = el.options.length;
      if (n < 2) return true;
      let i = el.selectedIndex + dir;
      if (wrap) i = (i + n) % n;
      i = Math.max(0, Math.min(n - 1, i));
      if (i !== el.selectedIndex) {
        el.selectedIndex = i;
        changed(el);
      }
      return true;
    }
    if (!isRange(el)) return false;
    const r = el as HTMLInputElement;
    const min = Number(r.min || 0);
    const max = Number(r.max || 100);
    const step = Number(r.step) || 1;
    const by = Math.max(step, Math.round((max - min) / SLIDER_STEPS / step) * step);
    const v = Math.max(min, Math.min(max, Number(r.value) + dir * by));
    if (v !== Number(r.value)) {
      r.value = String(v);
      changed(r);
    }
    return true;
  }

  private scroll(px: number): void {
    setNavMode('pad');
    const now = performance.now();
    const scope = this.scopeEl();
    const cur = this.current(scope);
    if (!this.scrollBox?.isConnected || now - this.scrollAt > 500) this.scrollBox = scrollBoxFor(cur, scope);
    this.scrollAt = now;
    const box = this.scrollBox;
    if (!box) return;
    box.scrollTop += px;
    // the focus scrolled out of sight: take it to the nearest element still in view
    if (cur && box.contains(cur)) {
      const b = box.getBoundingClientRect();
      const r = cur.getBoundingClientRect();
      if (r.bottom < b.top || r.top > b.bottom) {
        const inView = focusables(box).filter((el) => {
          const q = el.getBoundingClientRect();
          return q.top >= b.top && q.bottom <= b.bottom;
        });
        const next = px > 0 ? inView[0] : inView[inView.length - 1];
        if (next) next.focus({ preventScroll: true });
      }
    }
  }

  // ------------------------------------------------------------------ layers and landing

  private scopeEl(): HTMLElement {
    return topLayer() ?? document.body;
  }

  /** The focused element, if it is a usable one inside `scope`. */
  private current(scope: HTMLElement): HTMLElement | null {
    const a = document.activeElement;
    if (!(a instanceof HTMLElement) || a === document.body || !scope.contains(a) || !visible(a)) return null;
    return a;
  }

  /** Is `el` under an open layer (a modal it is not part of)? */
  private coveredByLayer(el: HTMLElement): boolean {
    const top = topLayer();
    return !!top && !top.contains(el);
  }

  private queueSync(): void {
    if (this.syncQueued || !this._enabled) return;
    this.syncQueued = true;
    requestAnimationFrame(() => {
      this.syncQueued = false;
      this.sync();
    });
  }

  /** Re-check the layer: a new one takes the focus, a closed one gives it back, a lost focus is found again. */
  private sync(): void {
    this.lastSync = performance.now();
    if (!this._enabled || navMode() === 'mouse') return;
    const layer = topLayer();
    const scope = layer ?? document.body;
    const changed = scope !== this.scope;
    let restore: FocusMemo | null = null;
    if (changed) {
      // layers that closed give the focus back to where it was before the oldest of them opened
      let closed = false;
      for (let i = this.stack.length - 1; i >= 0; i--) {
        const s = this.stack[i]!;
        if (s.layer.isConnected && visible(s.layer)) continue;
        restore = s.back;
        closed = true;
        this.stack.splice(i, 1);
      }
      // a layer that replaced one that closed (a panel redrawn as a new element) inherits its way back
      const outside = (m: FocusMemo | null): FocusMemo | null => (m && layer && !layer.contains(m.el) && m.el.isConnected ? m : null);
      const back = closed ? restore : (outside(this.memo) ?? outside(this.before));
      if (layer && !this.stack.some((s) => s.layer === layer)) this.stack.push({ layer, back });
      this.scope = scope;
    }
    if (!this.current(scope)) {
      const all = focusables(scope);
      const lost = this.memo && !this.memo.el.isConnected ? this.memo : null;
      const target =
        (lost && twinOf(all, lost)) ??
        (restore && (restore.el.isConnected && scope.contains(restore.el) && visible(restore.el) ? restore.el : twinOf(all, restore))) ??
        (lost && !changed ? nearestTo(all, lost.rect) : null) ??
        primaryOf(all);
      if (target) focusEl(target, true);
    }
    this.showHint();
  }

  /** The focus goes to the layer's primary button, else its first focusable element. */
  private land(scope: HTMLElement): void {
    const target = primaryOf(focusables(scope));
    if (target) focusEl(target, true);
  }

  private onFocusIn(e: FocusEvent): void {
    const t = e.target;
    if (!(t instanceof HTMLElement)) return;
    if (this.engaged && this.engaged !== t) this.engaged = null;
    if (this._enabled && navMode() !== 'mouse') {
      // never behind an open layer
      const top = topLayer();
      if (top && !top.contains(t)) {
        this.land(top);
        return;
      }
    }
    // a layer that focuses its own field as it opens: where the focus was before it is the way back
    if (this.memo && this.memo.el.closest('.by-modal') !== t.closest('.by-modal')) this.before = this.memo;
    this.memo = memoOf(t);
    this.showHint();
  }

  // ------------------------------------------------------------------ hint

  /** With the pad: how to use a text field, a slider or a drop-down, shown under it. */
  private showHint(): void {
    const a = document.activeElement;
    const text = this._enabled && navMode() === 'pad' && a instanceof HTMLElement && focusShown(a) ? hintFor(a, this.engaged === a) : null;
    if (!text || !(a instanceof HTMLElement)) {
      if (this.hint.style.display !== 'none') this.hint.style.display = 'none';
      return;
    }
    const r = a.getBoundingClientRect();
    this.hint.textContent = text;
    this.hint.style.display = '';
    const below = r.bottom + 6 + this.hint.offsetHeight < window.innerHeight;
    this.hint.style.left = `${Math.max(4, Math.min(window.innerWidth - this.hint.offsetWidth - 4, r.left))}px`;
    this.hint.style.top = `${below ? r.bottom + 6 : r.top - this.hint.offsetHeight - 6}px`;
  }
}

const ARROWS: Readonly<Record<string, NavDir>> = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' };

function hintFor(el: HTMLElement, engaged: boolean): string | null {
  const A = padButtonLabel('A');
  const B = padButtonLabel('B');
  if (isTextField(el)) return engaged ? `Type with the keyboard · ${B} when done` : `Press ${A} to type`;
  if (el instanceof HTMLSelectElement) return '◀ ▶ to change';
  if (isRange(el)) return '◀ ▶ to adjust';
  return null;
}

function isTextField(el: Element): boolean {
  if (el instanceof HTMLTextAreaElement) return true;
  if (el instanceof HTMLElement && el.isContentEditable) return true;
  if (!(el instanceof HTMLInputElement)) return false;
  return !['button', 'checkbox', 'radio', 'range', 'submit', 'reset', 'color', 'file', 'image'].includes(el.type);
}

function isRange(el: Element): boolean {
  return el instanceof HTMLInputElement && el.type === 'range';
}

function visible(el: HTMLElement): boolean {
  if (!el.getClientRects().length) return false;
  return getComputedStyle(el).visibility !== 'hidden';
}

/** Focusable, enabled, rendered elements inside `root`, in document order. */
function focusables(root: HTMLElement): HTMLElement[] {
  const out: HTMLElement[] = [];
  for (const el of root.querySelectorAll<HTMLElement>(FOCUSABLE)) {
    if (el.tabIndex < 0 || (el as HTMLButtonElement).disabled || el.closest('[inert],[aria-hidden="true"]')) continue;
    const r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) continue;
    if (getComputedStyle(el).visibility === 'hidden') continue;
    // contents of a closed <details> (other than its summary) are not shown
    const d = el.closest('details');
    if (d && !d.open && el.tagName !== 'SUMMARY') continue;
    out.push(el);
  }
  return out;
}

/** The top-most open `.by-modal`, or null. */
function topLayer(): HTMLElement | null {
  const layers = [...document.querySelectorAll<HTMLElement>('.by-modal')].filter(visible);
  for (let i = layers.length - 1; i >= 0; i--) {
    const l = layers[i]!;
    const r = l.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    if (hit && l.contains(hit)) return l;
  }
  return layers[layers.length - 1] ?? null;
}

/** What identifies an element across a redraw: its tag and data attributes (else id, label, text). */
export function signature(el: HTMLElement): string {
  let s = el.tagName;
  let data = false;
  for (const a of el.attributes) {
    if (!a.name.startsWith('data-') || a.name.startsWith('data-tip')) continue;
    s += `|${a.name}=${a.value}`;
    data = true;
  }
  if (!data) s += `|${el.id || el.getAttribute('aria-label') || (el.textContent ?? '').trim().slice(0, 40)}`;
  return s;
}

/** Where `el` is now and what identifies it across a redraw. */
function memoOf(el: HTMLElement): FocusMemo {
  const r = el.getBoundingClientRect();
  return { el, sig: signature(el), rect: { left: r.left, top: r.top, width: r.width, height: r.height } };
}

/** A control changed by the pad: tell the page as the browser would. */
function changed(el: HTMLElement): void {
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

/** The primary button among `all` (PRIMARY, best first), else the first. */
function primaryOf(all: HTMLElement[]): HTMLElement | null {
  for (const sel of PRIMARY) {
    const el = all.find((x) => x.matches(sel));
    if (el) return el;
  }
  return all[0] ?? null;
}

/** The element with `memo`'s signature in new markup (the one nearest where it was, if several). */
function twinOf(all: HTMLElement[], memo: FocusMemo): HTMLElement | null {
  return nearestTo(
    all.filter((el) => signature(el) === memo.sig),
    memo.rect,
  );
}

/** The element whose centre is nearest the centre of `near`. */
function nearestTo(pool: HTMLElement[], near: NavRect): HTMLElement | null {
  const cx = near.left + near.width / 2;
  const cy = near.top + near.height / 2;
  let best: HTMLElement | null = null;
  let bestD = Infinity;
  for (const el of pool) {
    const r = el.getBoundingClientRect();
    const d = Math.hypot(r.left + r.width / 2 - cx, r.top + r.height / 2 - cy);
    if (d < bestD) {
      bestD = d;
      best = el;
    }
  }
  return best;
}

/** The scrollable box around `el` inside `scope`, else the largest scrollable box in `scope`. */
function scrollBoxFor(el: HTMLElement | null, scope: HTMLElement): HTMLElement | null {
  const scrolls = (b: HTMLElement): boolean => {
    if (b.scrollHeight <= b.clientHeight + 1) return false;
    const o = getComputedStyle(b).overflowY;
    return o === 'auto' || o === 'scroll';
  };
  for (let b = el?.parentElement ?? null; b && scope.contains(b); b = b.parentElement) if (scrolls(b)) return b;
  let best: HTMLElement | null = null;
  for (const b of scope.querySelectorAll<HTMLElement>('*')) if (scrolls(b) && (!best || b.clientHeight > best.clientHeight)) best = b;
  return best;
}

function focusEl(el: HTMLElement, quiet = false): void {
  el.focus(quiet ? { preventScroll: true } : undefined);
}
