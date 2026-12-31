// Settings → Controls → Bindings (issue #66): rebind every action for the keyboard and mouse and
// for the controller. A modal over Settings with two tabs. Click (or Enter on) a slot and press
// the key, mouse button or pad button; Esc cancels. A key in use elsewhere is offered as a swap;
// Esc, the OS keys and the browser's own keys are refused with the reason; the controller's pause
// is never left unbound. Reset per device. Every change is saved at once and handed to `onApply`
// (Game: Input, the pad reader and the prompts), so it applies without a reload.
//
// While a slot listens, its key presses are taken before anything else on the page sees them
// (window, capture phase). Pad buttons come from Game's one pad poll per frame (feedBindingCapture,
// padCapture.ts): while a slot listens the menus (#65's MenuNav) get no pad input and Game ignores
// the pad's Menu, and afterwards the press that made the binding is held until let go, so it never
// also confirms, pauses, closes Settings or drives the robot.

import './bindings.css';
import type { Profile } from '../../profile/Profile';
import type { Settings } from '../../profile/model';
import { ACTIONS, bind, clearBinding, isMouseCode, resetDevice, type Action, type BindDevice, type BindResult, type Bindings } from '../../bindings';
import { keyName, padButtonName, promptFor } from '../../prompts';
import { prompts } from '../../promptHub';
import { promptInner } from '../promptView';
import { PadCapture } from './padCapture';
import { esc, h } from '../dom';

/** What each action is called in the menu. */
export const ACTION_LABELS: Record<Action, string> = {
  moveForward: 'Move forward',
  moveBack: 'Move back',
  moveLeft: 'Move left',
  moveRight: 'Move right',
  lookUp: 'Look up',
  lookDown: 'Look down',
  lookLeft: 'Look left',
  lookRight: 'Look right',
  fireL: 'Fire left-side guns',
  fireR: 'Fire right-side guns',
  sprint: 'Sprint',
  zoom: 'Zoom',
  device1: 'Device 1',
  device2: 'Device 2',
  toggle1: 'Weapon 1 off / on',
  toggle2: 'Weapon 2 off / on',
  toggle3: 'Weapon 3 off / on',
  toggle4: 'Weapon 4 off / on',
  interact: 'Interact (bombs, batteries)',
  callout: 'Ping for your team',
  scoreboard: 'Scores',
  pause: 'Pause / menu',
};

const GROUPS: readonly { title: string; actions: readonly Action[] }[] = [
  { title: 'Movement', actions: ['moveForward', 'moveBack', 'moveLeft', 'moveRight', 'sprint'] },
  { title: 'Look', actions: ['lookUp', 'lookDown', 'lookLeft', 'lookRight', 'zoom'] },
  { title: 'Guns and devices', actions: ['fireL', 'fireR', 'toggle1', 'toggle2', 'toggle3', 'toggle4', 'device1', 'device2'] },
  { title: 'Team and menu', actions: ['interact', 'callout', 'scoreboard', 'pause'] },
];
// every action is in exactly one group (checked once, at load)
if (GROUPS.flatMap((g) => g.actions).length !== ACTIONS.length) throw new Error('bindingsPanel: an action is missing from GROUPS');

/** A pad slot stops listening after this long (a pad-only player can always get out). */
const PAD_LISTEN_MS = 8000;

let capturing = false;
/** Where a listening pad slot takes the pad's buttons (null while no pad slot listens). */
let padSink: ((buttons: number) => void) | null = null;

/** A slot is listening for a key or button (Game: the pad's Menu must not pause or close Settings). */
export function bindingCaptureActive(): boolean {
  return capturing;
}

/**
 * Game, once per frame, with the raw buttons of the pad poll the menus read (PadPoll.buttons).
 * True while a slot listens (and for the frame after): the menus must skip this frame's pad input
 * and treat what is held as already pressed.
 */
export function feedBindingCapture(buttons: number): boolean {
  if (!capturing) return false;
  padSink?.(buttons);
  return true;
}

interface Listen {
  device: BindDevice;
  action: Action;
  slot: number;
}

interface PendingSwap extends Listen {
  code: string | number;
}

export class BindingsPanel {
  private el: HTMLElement | null = null;
  private tab: BindDevice = 'kbm';
  private listen: Listen | null = null;
  private swap: PendingSwap | null = null;
  private msg = '';
  private padTimer = 0;
  private listenAbort: AbortController | null = null;
  private openAbort: AbortController | null = null;
  private returnFocus: HTMLElement | null = null;

  constructor(
    private readonly parent: HTMLElement,
    private readonly profile: Profile,
    private readonly onApply: (s: Settings) => void,
    /** The panel closed (Settings redraws its rows that name keys). */
    private readonly onClose?: () => void,
  ) {}

  get isOpen(): boolean {
    return !!this.el;
  }

  private get bindings(): Bindings {
    return this.profile.data.settings.bindings;
  }

  open(tab: BindDevice = 'kbm'): void {
    this.close();
    this.returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    this.tab = tab;
    this.msg = '';
    const el = h('div', 'by-modal g-modal g-binds');
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'true');
    el.setAttribute('aria-label', 'Bindings');
    this.el = el;
    this.parent.appendChild(el);
    this.render();
    el.addEventListener('click', (e) => this.onClick(e));
    // Esc closes this panel only (not Settings, not the pause menu), while no slot listens
    this.openAbort = new AbortController();
    window.addEventListener(
      'keydown',
      (e) => {
        if (this.listen || e.key !== 'Escape') return;
        e.preventDefault();
        e.stopImmediatePropagation();
        if (this.swap) {
          this.swap = null;
          this.msg = '';
          this.render();
        } else this.close();
      },
      { capture: true, signal: this.openAbort.signal },
    );
    this.el.querySelector<HTMLElement>(`[data-tab="${tab}"]`)?.focus();
  }

  close(): void {
    this.stopListening();
    this.openAbort?.abort();
    this.openAbort = null;
    this.swap = null;
    if (!this.el) return;
    this.el.remove();
    this.el = null;
    const back = this.returnFocus;
    this.returnFocus = null;
    this.onClose?.();
    if (back?.isConnected) back.focus();
  }

  // ---------------------------------------------------------------- drawing

  /** A slot's face: the key's name, the pad glyph, "—" or the listening text. */
  private slotFace(device: BindDevice, action: Action, slot: number): string {
    if (this.listen && this.listen.device === device && this.listen.action === action && this.listen.slot === slot) return `<span class="g-binds__listen">${device === 'pad' ? 'Press a button…' : 'Press a key…'}</span>`;
    const ctx = prompts.context;
    if (device === 'pad') {
      const b = this.bindings.pad[action];
      if (b === null) return '<span class="g-binds__none">—</span>';
      return `${promptInner(promptFor(action, { ...ctx, device: 'pad' }))}<span class="g-binds__name">${esc(padButtonName(ctx.family, b, ctx.padId).label)}</span>`;
    }
    const code = this.bindings.kbm[action][slot];
    if (!code) return action === 'pause' && slot === 0 ? '<span class="g-binds__none">Esc (always)</span>' : '<span class="g-binds__none">—</span>';
    return esc(keyName(code, ctx.layout).label);
  }

  private slotName(device: BindDevice, action: Action, slot: number): string {
    const ctx = prompts.context;
    const what = device === 'pad' ? 'controller button' : slot === 0 ? 'key' : 'second key';
    let now = 'not bound';
    if (device === 'pad' && this.bindings.pad[action] !== null) now = padButtonName(ctx.family, this.bindings.pad[action]!, ctx.padId).name;
    if (device === 'kbm' && this.bindings.kbm[action][slot]) now = keyName(this.bindings.kbm[action][slot]!, ctx.layout).name;
    return `${ACTION_LABELS[action]}, ${what}: ${now}. Press to change`;
  }

  private rowHtml(action: Action): string {
    const device = this.tab;
    const slots = device === 'pad' ? [0] : [0, 1];
    const cells = slots
      .map((slot) => {
        const bound = device === 'pad' ? this.bindings.pad[action] !== null : !!this.bindings.kbm[action][slot];
        const clearable = bound && !(device === 'pad' && action === 'pause');
        return `<span class="g-binds__cell"><button class="by-btn by-btn--sm g-binds__slot" data-bind="${action}" data-slot="${slot}" aria-label="${esc(this.slotName(device, action, slot))}">${this.slotFace(device, action, slot)}</button><button class="by-btn by-btn--sm g-binds__clear" data-clear="${action}" data-slot="${slot}" aria-label="Clear ${esc(ACTION_LABELS[action])}" ${clearable ? '' : 'disabled'}>✕</button></span>`;
      })
      .join('');
    return `<div class="g-binds__row" data-row="bind-${action}"><span>${esc(ACTION_LABELS[action])}</span>${cells}</div>`;
  }

  private render(): void {
    if (!this.el) return;
    const kbm = this.tab === 'kbm';
    const note = kbm
      ? 'Two keys or mouse buttons per action. Esc always opens the menu and cancels; the mouse wheel zooms.'
      : 'The left stick moves and the right stick looks; you can add buttons for both. The controller always keeps a pause button.';
    const groups = GROUPS.map((g) => `<div class="g-set__group by-sub">${esc(g.title)}</div>${g.actions.map((a) => this.rowHtml(a)).join('')}`).join('');
    const swapBar = this.swap
      ? `<div class="g-binds__msg" role="alert">${esc(this.msg)} <button class="by-btn by-btn--sm by-btn--primary" data-m="swap">Swap</button> <button class="by-btn by-btn--sm" data-m="swap-cancel">Cancel</button></div>`
      : `<div class="g-binds__msg" role="status" aria-live="polite">${esc(this.msg)}</div>`;
    const focused = document.activeElement instanceof HTMLElement && this.el.contains(document.activeElement) ? document.activeElement : null;
    const refocus = focused?.dataset.bind ? `[data-bind="${focused.dataset.bind}"][data-slot="${focused.dataset.slot}"]` : focused?.dataset.clear ? `[data-bind="${focused.dataset.clear}"][data-slot="${focused.dataset.slot}"]` : focused?.dataset.tab ? `[data-tab="${focused.dataset.tab}"]` : focused?.dataset.m ? `[data-m="${focused.dataset.m}"]` : null;
    this.el.innerHTML = `
      <div class="by-modal__box g-modal__box g-set g-binds__box">
        <div class="by-modal__title by-panel__title">Bindings</div>
        <div class="g-binds__tabs" role="tablist">
          <button class="by-btn by-btn--sm ${kbm ? 'is-on' : ''}" role="tab" aria-selected="${kbm}" data-tab="kbm">Keyboard and mouse</button>
          <button class="by-btn by-btn--sm ${kbm ? '' : 'is-on'}" role="tab" aria-selected="${!kbm}" data-tab="pad">Controller</button>
        </div>
        <div class="by-sub g-binds__note">${esc(note)}</div>
        <div class="g-binds__list by-scroll" role="tabpanel">${groups}</div>
        ${swapBar}
        <div class="by-modal__actions g-modal__actions">
          <button class="by-btn by-btn--sm" data-m="reset">${kbm ? 'Reset keyboard and mouse' : 'Reset controller'}</button>
          <span class="g-grow"></span>
          <button class="by-btn by-btn--primary" data-m="done">Done</button>
        </div>
      </div>`;
    if (this.swap) this.el.querySelector<HTMLElement>('[data-m="swap"]')?.focus();
    else if (refocus) this.el.querySelector<HTMLElement>(refocus)?.focus();
  }

  // ---------------------------------------------------------------- actions

  private onClick(e: MouseEvent): void {
    // a click while a key slot listens is the mouse binding (taken in onListenMouse); a click while a pad slot listens cancels
    if (this.listen) return this.listen.device === 'pad' ? this.finish(null) : undefined;
    const t = (e.target as HTMLElement).closest<HTMLElement>('[data-bind], [data-clear], [data-tab], [data-m]');
    if (e.target === this.el) return this.close();
    if (!t) return;
    if (t.dataset.tab) {
      this.tab = t.dataset.tab === 'pad' ? 'pad' : 'kbm';
      this.swap = null;
      this.msg = '';
      return this.render();
    }
    if (t.dataset.bind) return this.startListening({ device: this.tab, action: t.dataset.bind as Action, slot: Number(t.dataset.slot) });
    if (t.dataset.clear) return this.apply(clearBinding(this.bindings, this.tab, t.dataset.clear as Action, Number(t.dataset.slot)), t.dataset.clear as Action);
    const m = t.dataset.m;
    if (m === 'done') return this.close();
    if (m === 'reset') {
      this.commit(resetDevice(this.bindings, this.tab));
      this.msg = this.tab === 'pad' ? 'Controller buttons are back to the defaults.' : 'Keys and mouse buttons are back to the defaults.';
      this.swap = null;
      return this.render();
    }
    if (m === 'swap' && this.swap) {
      const s = this.swap;
      this.swap = null;
      return this.apply(bind(this.bindings, s.device, s.action, s.slot, s.code, { swap: true }), s.action);
    }
    if (m === 'swap-cancel') {
      this.swap = null;
      this.msg = '';
      this.render();
    }
  }

  private commit(b: Bindings): void {
    this.profile.data.settings.bindings = b;
    this.profile.commit();
    this.onApply(this.profile.data.settings);
  }

  /** The result of a bind or clear: saved, or why not. */
  private apply(r: BindResult, action: Action, code?: string | number, at?: Listen): void {
    if (r.ok) {
      this.commit(r.bindings);
      this.msg = '';
    } else if (r.reason === 'conflict' && at && code !== undefined) {
      this.swap = { ...at, code };
      const name = at.device === 'pad' ? padButtonName(prompts.context.family, code as number, prompts.context.padId).label : keyName(code as string, prompts.context.layout).label;
      this.msg = `${name} is already used by ${ACTION_LABELS[r.with.action]}. Swap them?`;
    } else if (r.reason === 'reserved') {
      this.msg = at?.device === 'pad' ? 'That button belongs to the system. Choose another.' : code === 'Escape' ? 'Esc is kept for the menu.' : 'That key belongs to the browser or the system. Choose another.';
    } else if (r.reason === 'required') {
      this.msg = 'The controller always needs a pause button: give pause another button first.';
    } else {
      this.msg = action === 'pause' && typeof code === 'string' && isMouseCode(code) ? 'Pause takes a key, not a mouse button.' : code === undefined ? 'They cannot swap: pause takes a key, not a mouse button.' : 'That cannot be bound here.';
    }
    this.render();
  }

  // ---------------------------------------------------------------- listening

  private startListening(l: Listen): void {
    this.stopListening();
    this.swap = null;
    this.listen = l;
    capturing = true;
    this.msg = l.device === 'pad' ? 'Press a controller button (every button binds while it listens). Esc, a click or 8 s without a press cancels.' : 'Press a key or click a mouse button (Esc cancels).';
    this.render();
    this.el?.querySelector<HTMLElement>(`[data-bind="${l.action}"][data-slot="${l.slot}"]`)?.focus();
    const ab = new AbortController();
    this.listenAbort = ab;
    const opt = { capture: true, signal: ab.signal };
    window.addEventListener('keydown', (e) => this.onListenKey(e), opt);
    if (l.device === 'kbm') {
      window.addEventListener('mousedown', (e) => this.onListenMouse(e), opt);
    } else {
      this.padTimer = window.setTimeout(() => {
        this.finish(null);
        this.msg = 'No controller button came. Is the controller connected and woken up (press any button)?';
        this.render();
      }, PAD_LISTEN_MS);
      // buttons down when listening started (the A that pressed the slot) count only after they are let go
      const capture = new PadCapture();
      padSink = (buttons) => {
        if (this.listen !== l) return;
        const b = capture.feed(buttons);
        if (b !== null) this.finish(b);
      };
    }
  }

  private onListenKey(e: KeyboardEvent): void {
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.repeat) return;
    if (e.key === 'Escape' || e.code === 'Escape') return this.finish(null);
    if (this.listen?.device === 'kbm') this.finish(e.code);
  }

  private onListenMouse(e: MouseEvent): void {
    e.preventDefault();
    e.stopImmediatePropagation();
    // the click, context menu or Back / Forward that this press would make is swallowed too
    const swallow = (ev: Event): void => {
      ev.preventDefault();
      ev.stopImmediatePropagation();
    };
    for (const type of ['mouseup', 'click', 'auxclick', 'contextmenu']) window.addEventListener(type, swallow, { capture: true, once: true });
    window.setTimeout(() => {
      for (const type of ['mouseup', 'click', 'auxclick', 'contextmenu']) window.removeEventListener(type, swallow, { capture: true });
    }, 400);
    this.finish(`Mouse${e.button}`);
  }

  /** Listening ends with a code (try to bind it) or null (cancelled). */
  private finish(code: string | number | null): void {
    const l = this.listen;
    this.stopListening();
    if (!l) return;
    if (code === null) {
      this.msg = '';
      this.render();
      return;
    }
    this.apply(bind(this.bindings, l.device, l.action, l.slot, code), l.action, code, l);
  }

  private stopListening(): void {
    this.listenAbort?.abort();
    this.listenAbort = null;
    window.clearTimeout(this.padTimer);
    padSink = null;
    this.listen = null;
    // the key or button that ended listening is still going up: Game keeps the pad from the menus and Menu for this frame
    if (capturing) requestAnimationFrame(() => (capturing = !!this.listen));
  }
}

