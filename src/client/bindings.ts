// The binding store (issue #66). Pure: which keys, mouse buttons and pad buttons drive each
// action. Input (input.ts) reads the keyboard and mouse side through kbmIndex, the pad reader
// (padReader.ts) reads the pad side through padLayout, and prompts.ts shows them.
//
//   Actions     move ×4, look ×4 (keys: a digital alternative to the mouse and the right stick),
//               fire left / right, sprint, device 1 / 2, interact, zoom, callout, weapon
//               toggles 1–4, scoreboard, pause.
//   Slots       two keyboard / mouse bindings per action and one pad button. The pad's sticks
//               are fixed (left moves, right looks); pad buttons may be bound to move and look too.
//   Codes       keyboard: KeyboardEvent.code ('KeyW', 'ShiftLeft', …), so a binding stays on the
//               same physical key whatever the layout (prompts.ts shows the layout's letter);
//               mouse: 'Mouse0' … 'Mouse4' (MouseEvent.button); pad: a W3C standard button index.
//   Conflicts   one code drives one action per device: binding a code that is in use is refused
//               with what it is used by, and the caller may ask again with `swap` (the other
//               action takes this slot's old code). Never silently doubled.
//   Reserved    Esc always opens the menu (and cancels a capture), so it is never bound; neither
//               are the OS keys and the browser's own F5 / F11 / F12. Pause takes no mouse button
//               (Game reads pause from key presses). The pad's Home button belongs to the system.
//               The pad's pause can be moved but never cleared: a pad player always has a way to
//               the menu (a keyboard player has Esc).
//   Stored      in `settings.bindings` (profile/model.ts), per device like every setting, never
//               synced to the account: a different machine means a different keyboard and pad.
//               normalizeBindings repairs a stored map value by value; a save from before #66 has
//               none and gets the defaults, which are exactly the game's keys before rebinding.
//
// The mouse wheel is not a binding: it zooms in (up) and out (down) on its own, as before.

import { DEFAULT_PAD_LAYOUT } from './padMapping';

export const ACTIONS = [
  'moveForward',
  'moveBack',
  'moveLeft',
  'moveRight',
  'lookUp',
  'lookDown',
  'lookLeft',
  'lookRight',
  'fireL',
  'fireR',
  'sprint',
  'device1',
  'device2',
  'interact',
  'zoom',
  'callout',
  'toggle1',
  'toggle2',
  'toggle3',
  'toggle4',
  'scoreboard',
  'pause',
] as const;

/** Something the player can bind. */
export type Action = (typeof ACTIONS)[number];
/** The two kinds of binding. */
export type BindDevice = 'kbm' | 'pad';
/** A keyboard code or 'Mouse0'..'Mouse4'. */
export type KbmCode = string;
/** An action's two keyboard / mouse slots. */
export type KbmPair = [KbmCode | null, KbmCode | null];

/** Version of the stored shape. */
export const BINDINGS_VERSION = 1;

export interface Bindings {
  v: number;
  kbm: Record<Action, KbmPair>;
  pad: Record<Action, number | null>;
}

const KBM_DEFAULTS: Partial<Record<Action, KbmPair>> = {
  moveForward: ['KeyW', 'ArrowUp'],
  moveBack: ['KeyS', 'ArrowDown'],
  moveLeft: ['KeyA', 'ArrowLeft'],
  moveRight: ['KeyD', 'ArrowRight'],
  fireL: ['Mouse0', null],
  fireR: ['Mouse2', null],
  sprint: ['ShiftLeft', 'ShiftRight'],
  device1: ['KeyQ', null],
  device2: ['KeyE', null],
  interact: ['KeyF', null],
  zoom: ['KeyV', null],
  callout: ['Mouse1', null],
  toggle1: ['Digit1', null],
  toggle2: ['Digit2', null],
  toggle3: ['Digit3', null],
  toggle4: ['Digit4', null],
  scoreboard: ['Tab', null],
};

function defaultKbm(): Record<Action, KbmPair> {
  return Object.fromEntries(ACTIONS.map((a) => [a, [...(KBM_DEFAULTS[a] ?? [null, null])] as KbmPair])) as Record<Action, KbmPair>;
}

function defaultPad(): Record<Action, number | null> {
  const layout = DEFAULT_PAD_LAYOUT as Partial<Record<Action, number>>;
  return Object.fromEntries(ACTIONS.map((a) => [a, layout[a] ?? null])) as Record<Action, number | null>;
}

/** The game's keys and buttons before rebinding (#60's pad layout). */
export function defaultBindings(): Bindings {
  return { v: BINDINGS_VERSION, kbm: defaultKbm(), pad: defaultPad() };
}

/** Keys that are never bound: Esc (the menu, and cancel), the OS keys, the browser's reload / full screen / tools. */
const RESERVED_KEYS: ReadonlySet<string> = new Set(['Escape', 'MetaLeft', 'MetaRight', 'OSLeft', 'OSRight', 'ContextMenu', 'F5', 'F11', 'F12', 'PrintScreen']);
/** The pad's Home / Guide / PS button: the system's. */
const PAD_HOME = 16;
/** Standard-mapping buttons a binding can use (0..15; 16 is Home). */
const PAD_BUTTONS = 17;

/** Is this a mouse code ('Mouse0'..'Mouse4')? */
export const isMouseCode = (code: string): boolean => /^Mouse[0-4]$/.test(code);

/** Why a binding was not made. */
export type BindRefusal =
  | { ok: false; reason: 'reserved' }
  | { ok: false; reason: 'unsupported' }
  | { ok: false; reason: 'required' }
  | { ok: false; reason: 'conflict'; with: { action: Action; slot: number } };
export type BindResult = { ok: true; bindings: Bindings } | BindRefusal;

function copy(b: Bindings): Bindings {
  return { v: b.v, kbm: Object.fromEntries(ACTIONS.map((a) => [a, [...b.kbm[a]] as KbmPair])) as Record<Action, KbmPair>, pad: { ...b.pad } };
}

/** Can `code` go into this action's slot at all (before conflicts)? */
function check(device: BindDevice, action: Action, slot: number, code: KbmCode | number): BindRefusal | null {
  if (device === 'pad') {
    if (slot !== 0 || typeof code !== 'number' || !Number.isInteger(code) || code < 0 || code >= PAD_BUTTONS) return { ok: false, reason: 'unsupported' };
    return code === PAD_HOME ? { ok: false, reason: 'reserved' } : null;
  }
  if ((slot !== 0 && slot !== 1) || typeof code !== 'string') return { ok: false, reason: 'unsupported' };
  if (RESERVED_KEYS.has(code)) return { ok: false, reason: 'reserved' };
  if (code.startsWith('Mouse')) return isMouseCode(code) && action !== 'pause' ? null : { ok: false, reason: 'unsupported' };
  return /^[A-Za-z][A-Za-z0-9]*$/.test(code) && code !== 'Unidentified' ? null : { ok: false, reason: 'unsupported' };
}

/** Where `code` is bound on this device, other than this action's own slots. */
function holder(b: Bindings, device: BindDevice, action: Action, code: KbmCode | number): { action: Action; slot: number } | null {
  for (const a of ACTIONS) {
    if (a === action) continue;
    if (device === 'pad') {
      if (b.pad[a] === code) return { action: a, slot: 0 };
    } else {
      const i = b.kbm[a].indexOf(code as KbmCode);
      if (i >= 0) return { action: a, slot: i };
    }
  }
  return null;
}

/**
 * Bind `code` to `action`'s `slot` (keyboard / mouse: 0 or 1; pad: 0). A code used by another
 * action is refused with where it is used, unless `swap`: then that action gets this slot's old
 * code (or nothing). A code in this action's other slot moves here. Returns a new map.
 */
export function bind(b: Bindings, device: BindDevice, action: Action, slot: number, code: KbmCode | number, opts: { swap?: boolean } = {}): BindResult {
  const bad = check(device, action, slot, code);
  if (bad) return bad;
  const other = holder(b, device, action, code);
  if (other && !opts.swap) return { ok: false, reason: 'conflict', with: other };
  const next = copy(b);
  if (device === 'pad') {
    const old = next.pad[action];
    if (other) {
      // the pad's pause is never left unbound: a swap that would empty it is refused
      if (other.action === 'pause' && old === null) return { ok: false, reason: 'required' };
      next.pad[other.action] = old;
    }
    next.pad[action] = code as number;
    return { ok: true, bindings: next };
  }
  const pair = next.kbm[action];
  const old = pair[slot];
  if (other) {
    // the other action must be able to take this slot's old code (pause takes no mouse button)
    if (old && check('kbm', other.action, other.slot, old)) return { ok: false, reason: 'unsupported' };
    next.kbm[other.action][other.slot] = old;
  }
  const mine = pair.indexOf(code as KbmCode);
  if (mine >= 0 && mine !== slot) pair[mine] = null;
  pair[slot] = code as KbmCode;
  return { ok: true, bindings: next };
}

/** Clear one slot. The pad's pause is never cleared (`required`). */
export function clearBinding(b: Bindings, device: BindDevice, action: Action, slot: number): BindResult {
  if (device === 'pad') {
    if (slot !== 0) return { ok: false, reason: 'unsupported' };
    if (action === 'pause') return { ok: false, reason: 'required' };
  } else if (slot !== 0 && slot !== 1) return { ok: false, reason: 'unsupported' };
  const next = copy(b);
  if (device === 'pad') next.pad[action] = null;
  else next.kbm[action][slot] = null;
  return { ok: true, bindings: next };
}

/** This device's bindings back to the defaults; the other device's are kept. */
export function resetDevice(b: Bindings, device: BindDevice): Bindings {
  const next = copy(b);
  if (device === 'pad') next.pad = defaultPad();
  else next.kbm = defaultKbm();
  return next;
}

/** Keyboard code or mouse code → the action it drives (Input's lookup). */
export function kbmIndex(b: Bindings): Map<KbmCode, Action> {
  const m = new Map<KbmCode, Action>();
  for (const a of ACTIONS) for (const c of b.kbm[a]) if (c && !m.has(c)) m.set(c, a);
  return m;
}

/** Action → pad button, for the actions that have one (the pad reader's layout). */
export function padLayout(b: Bindings): Partial<Record<Action, number>> {
  const out: Partial<Record<Action, number>> = {};
  for (const a of ACTIONS) if (b.pad[a] !== null) out[a] = b.pad[a];
  return out;
}

const asRecord = (raw: unknown): Record<string, unknown> => (raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {});

/** A stored slot: a valid code, an explicit null (cleared), or 'default' (missing or broken). */
type Stored<T> = T | null | 'default';

/**
 * A stored map, repaired. Each slot keeps a valid stored code or an explicit null (cleared by the
 * player); a missing or broken slot takes its default. The player's codes are placed first, in
 * action order (a code stored twice stays with the first action), then the defaults, each only if
 * its code is still free, so an action added after the save never takes a key the player chose.
 * A pad map always ends with a pause button (Menu, or the first free button).
 */
export function normalizeBindings(raw: unknown): Bindings {
  const r = asRecord(raw);
  const rk = asRecord(r.kbm);
  const rp = asRecord(r.pad);
  const defK = defaultKbm();
  const defP = defaultPad();
  const out: Bindings = { v: BINDINGS_VERSION, kbm: defaultKbm(), pad: defaultPad() };

  // keyboard and mouse
  const storedK = (a: Action, slot: number): Stored<KbmCode> => {
    const pair = rk[a];
    if (!Array.isArray(pair)) return 'default';
    const v: unknown = pair[slot];
    if (v === null) return null;
    return typeof v === 'string' && !check('kbm', a, slot, v) ? v : 'default';
  };
  const usedK = new Set<KbmCode>();
  const slotsK = ACTIONS.flatMap((a) => [0, 1].map((slot) => ({ a, slot, s: storedK(a, slot) })));
  for (const { a, slot, s } of slotsK) {
    out.kbm[a][slot] = null;
    if (s !== null && s !== 'default' && !usedK.has(s)) {
      out.kbm[a][slot] = s;
      usedK.add(s);
    }
  }
  for (const { a, slot, s } of slotsK) {
    const d = defK[a][slot];
    if (s === 'default' && d && !usedK.has(d)) {
      out.kbm[a][slot] = d;
      usedK.add(d);
    }
  }

  // pad
  const storedP = (a: Action): Stored<number> => {
    if (!(a in rp)) return 'default';
    const v = rp[a];
    if (v === null) return null;
    return typeof v === 'number' && !check('pad', a, 0, v) ? v : 'default';
  };
  const usedP = new Set<number>();
  const slotsP = ACTIONS.map((a) => ({ a, s: storedP(a) }));
  for (const { a, s } of slotsP) {
    out.pad[a] = null;
    if (s !== null && s !== 'default' && !usedP.has(s)) {
      out.pad[a] = s;
      usedP.add(s);
    }
  }
  for (const { a, s } of slotsP) {
    const d = defP[a];
    if (s === 'default' && d !== null && !usedP.has(d)) {
      out.pad[a] = d;
      usedP.add(d);
    }
  }
  if (out.pad.pause === null) {
    const menu = defP.pause as number;
    let free = usedP.has(menu) ? -1 : menu;
    for (let i = 0; free < 0 && i < PAD_BUTTONS; i++) if (i !== PAD_HOME && !usedP.has(i)) free = i;
    if (free < 0) {
      // every button is taken: Menu goes back to pause
      for (const a of ACTIONS) if (out.pad[a] === menu) out.pad[a] = null;
      free = menu;
    }
    out.pad.pause = free;
  }
  return out;
}
