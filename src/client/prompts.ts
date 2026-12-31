// On-screen prompts (issue #64). Pure: an action, the device in use (#60), the current bindings
// (#66), the pad's glyph family and the keyboard layout go in; what to show comes out: a label for
// text and an id for the glyph the HUD draws (promptView.ts turns both into HTML).
//
//   Keyboard  the first key bound to the action (the second if the first slot is empty); letters
//             and punctuation follow the keyboard layout where the browser tells it
//             (navigator.keyboard.getLayoutMap, Chromium: Z Q S D on AZERTY), digits never do.
//             Pause with no key of its own says Esc, which always opens the menu.
//   Pad       the button bound to the action, named the way the pad family prints it. The family
//             comes from Gamepad.id (vendor 045e Xbox, 054c PlayStation, 057e Nintendo, or the
//             pad's name), or from Settings. Nintendo's letters sit in their own places: under
//             the standard mapping Chrome and Firefox put the bottom button (Nintendo's B) at 0,
//             so 0 B, 1 A, 2 Y, 3 X; Safari binds by the printed name (0 A, 1 B, 2 X, 3 Y), and
//             its ids end in "Gamepad" with no vendor, which is how it is told apart. A generic
//             pad's face buttons are named by compass position (South, East, West, North).
//   Texts     carry tokens instead of key letters: {action:interact}, {group:move}. The sim's
//             mode descriptions use them too (src/sim/modes/index.ts) and the client fills them
//             (fillPrompts), so the sim never imports client code.

import { ACTIONS, type Action, type BindDevice, type Bindings } from './bindings';
import { STD } from './padMapping';

export type PadFamily = 'xbox' | 'playstation' | 'nintendo' | 'generic';
/** The Settings choice: follow the pad, or always one family. */
export type GlyphChoice = 'auto' | PadFamily;
export const GLYPH_CHOICES: readonly GlyphChoice[] = ['auto', 'xbox', 'playstation', 'nintendo', 'generic'];
export const GLYPH_CHOICE_LABELS: Record<GlyphChoice, string> = { auto: 'Auto (from the controller)', xbox: 'Xbox', playstation: 'PlayStation', nintendo: 'Nintendo', generic: 'Generic' };

/** A stored glyph choice, repaired (anything unknown is Auto). */
export function normalizeGlyphChoice(raw: unknown): GlyphChoice {
  return (GLYPH_CHOICES as readonly unknown[]).includes(raw) ? (raw as GlyphChoice) : 'auto';
}

/** The device a prompt is for. */
export type PromptDevice = BindDevice;

export interface PromptContext {
  device: PromptDevice;
  bindings: Bindings;
  /** The pad glyph family in force (Settings, or padFamily of the pad in use). */
  family: PadFamily;
  /** The pad in use's Gamepad.id ('' when none): which browser's Nintendo order, PS4 or PS5. */
  padId?: string;
  /** KeyboardEvent.code → the character it types, from navigator.keyboard.getLayoutMap(). */
  layout?: ReadonlyMap<string, string> | null;
}

/** One thing to show. */
export interface Prompt {
  device: PromptDevice;
  /** Short text: 'F', 'Shift', 'LMB', 'RT', '✕', 'L stick'. '—' when nothing is bound. */
  label: string;
  /** Spoken name (aria-label): 'F key', 'Cross button', 'not bound'. */
  name: string;
  /**
   * What promptView draws: 'key' a key cap with the label; 'pad' the pad glyph `button` of
   * `family`; 'stick' a stick (`button` 0 left, 1 right); 'none' nothing bound.
   */
  glyph: 'key' | 'pad' | 'stick' | 'none';
  family?: PadFamily;
  button?: number;
}

/** Groups shown as one prompt in a few places (the controls card, tips). */
export type PromptGroup = 'move' | 'look' | 'devices' | 'toggles';

// ------------------------------------------------------------------ pad family

/**
 * The glyph family of a pad from its Gamepad.id: Chrome "Name (STANDARD GAMEPAD Vendor: 054c
 * Product: 09cc)", Chrome XInput "Xbox 360 Controller (XInput STANDARD GAMEPAD)", Firefox
 * "054c-09cc-Name" or "xinput", Safari "Name Extended Gamepad".
 */
export function padFamily(id: string): PadFamily {
  const vendor = /Vendor:\s*([0-9a-f]{4})/i.exec(id)?.[1] ?? /^([0-9a-f]{4})-[0-9a-f]{4}-/i.exec(id)?.[1];
  const v = vendor?.toLowerCase();
  if (v === '045e') return 'xbox';
  if (v === '054c') return 'playstation';
  if (v === '057e') return 'nintendo';
  if (/xbox|xinput/i.test(id)) return 'xbox';
  if (/dualsense|dualshock|playstation|\bps[345]\b/i.test(id) || (!v && /^wireless controller\b/i.test(id))) return 'playstation';
  if (/pro controller|joy-?con|nintendo|switch/i.test(id)) return 'nintendo';
  return 'generic';
}

/** The family in force: the Settings choice, or the pad's own. */
export function glyphFamily(choice: GlyphChoice, padId: string): PadFamily {
  return choice === 'auto' ? padFamily(padId) : choice;
}

/** Safari names pads "… Gamepad" with no vendor id, and binds Nintendo's face buttons by their printed letter. */
const byPrintedName = (padId: string): boolean => /Gamepad$/.test(padId.trim()) && !/Vendor:|^[0-9a-f]{4}-[0-9a-f]{4}-/i.test(padId);
const isPs5 = (padId: string): boolean => /dualsense|Product:\s*0(ce6|df2)\b|^054c-0(ce6|df2)-/i.test(padId);

// ------------------------------------------------------------------ labels

type Names = readonly (readonly [label: string, name: string])[];

const DPAD: Names = [
  ['↑', 'D-pad up'],
  ['↓', 'D-pad down'],
  ['←', 'D-pad left'],
  ['→', 'D-pad right'],
];

/** Labels for standard buttons 0..16 per family. */
const PAD_NAMES: Record<PadFamily, Names> = {
  xbox: [
    ['A', 'A button'],
    ['B', 'B button'],
    ['X', 'X button'],
    ['Y', 'Y button'],
    ['LB', 'left bumper'],
    ['RB', 'right bumper'],
    ['LT', 'left trigger'],
    ['RT', 'right trigger'],
    ['View', 'View button'],
    ['Menu', 'Menu button'],
    ['LS', 'left stick click'],
    ['RS', 'right stick click'],
    ...DPAD,
    ['Xbox', 'Xbox button'],
  ],
  playstation: [
    ['✕', 'Cross button'],
    ['○', 'Circle button'],
    ['□', 'Square button'],
    ['△', 'Triangle button'],
    ['L1', 'L1 button'],
    ['R1', 'R1 button'],
    ['L2', 'L2 trigger'],
    ['R2', 'R2 trigger'],
    ['Share', 'Share button'],
    ['Options', 'Options button'],
    ['L3', 'left stick click'],
    ['R3', 'right stick click'],
    ...DPAD,
    ['PS', 'PS button'],
  ],
  nintendo: [
    ['B', 'B button'],
    ['A', 'A button'],
    ['Y', 'Y button'],
    ['X', 'X button'],
    ['L', 'L button'],
    ['R', 'R button'],
    ['ZL', 'ZL button'],
    ['ZR', 'ZR button'],
    ['−', 'Minus button'],
    ['+', 'Plus button'],
    ['LS', 'left stick press'],
    ['RS', 'right stick press'],
    ...DPAD,
    ['Home', 'Home button'],
  ],
  generic: [
    ['South', 'bottom face button'],
    ['East', 'right face button'],
    ['West', 'left face button'],
    ['North', 'top face button'],
    ['L1', 'left bumper'],
    ['R1', 'right bumper'],
    ['L2', 'left trigger'],
    ['R2', 'right trigger'],
    ['Select', 'Select button'],
    ['Start', 'Start button'],
    ['L3', 'left stick click'],
    ['R3', 'right stick click'],
    ...DPAD,
    ['Home', 'Home button'],
  ],
};

/** A pad button's label and spoken name in a family. */
export function padButtonName(family: PadFamily, button: number, padId = ''): { label: string; name: string } {
  const i = button;
  // Safari: Nintendo's printed letters at 0..3 (A B X Y), not their places
  if (family === 'nintendo' && byPrintedName(padId) && i >= 0 && i <= 3) return { label: 'ABXY'[i]!, name: `${'ABXY'[i]} button` };
  if (family === 'playstation' && i === STD.VIEW && isPs5(padId)) return { label: 'Create', name: 'Create button' };
  const n = PAD_NAMES[family][i];
  return n ? { label: n[0], name: n[1] } : { label: `B${button}`, name: `button ${button}` };
}

/** The fixed buttons #65's menus name in their hints (standard positions, never rebound). */
export type MenuButton = 'A' | 'B' | 'LB' | 'RB' | 'LT' | 'RT' | 'D-pad';
const MENU_BUTTON: Record<Exclude<MenuButton, 'D-pad'>, number> = { A: STD.A, B: STD.B, LB: STD.LB, RB: STD.RB, LT: STD.LT, RT: STD.RT };

/** A menu button's name on this pad family: the standard button at that place, as the pad prints it. */
export function menuButtonLabel(b: MenuButton, family: PadFamily, padId = ''): string {
  return b === 'D-pad' ? 'D-pad' : padButtonName(family, MENU_BUTTON[b], padId).label;
}

const KEY_NAMES: Record<string, readonly [string, string]> = {
  ShiftLeft: ['Shift', 'Left Shift'],
  ShiftRight: ['Shift', 'Right Shift'],
  ControlLeft: ['Ctrl', 'Left Ctrl'],
  ControlRight: ['Ctrl', 'Right Ctrl'],
  AltLeft: ['Alt', 'Left Alt'],
  AltRight: ['Alt', 'Right Alt'],
  Space: ['Space', 'Space bar'],
  Tab: ['Tab', 'Tab key'],
  Enter: ['Enter', 'Enter key'],
  Backspace: ['Backspace', 'Backspace key'],
  CapsLock: ['Caps', 'Caps Lock'],
  Escape: ['Esc', 'Escape key'],
  ArrowUp: ['↑', 'Up arrow'],
  ArrowDown: ['↓', 'Down arrow'],
  ArrowLeft: ['←', 'Left arrow'],
  ArrowRight: ['→', 'Right arrow'],
  Insert: ['Ins', 'Insert'],
  Delete: ['Del', 'Delete'],
  Home: ['Home', 'Home key'],
  End: ['End', 'End key'],
  PageUp: ['PgUp', 'Page Up'],
  PageDown: ['PgDn', 'Page Down'],
  NumpadAdd: ['Num +', 'Numpad plus'],
  NumpadSubtract: ['Num −', 'Numpad minus'],
  NumpadMultiply: ['Num *', 'Numpad times'],
  NumpadDivide: ['Num /', 'Numpad divide'],
  NumpadDecimal: ['Num .', 'Numpad point'],
  NumpadEnter: ['Num Enter', 'Numpad Enter'],
  Mouse0: ['LMB', 'left mouse button'],
  Mouse1: ['Middle click', 'middle mouse button'],
  Mouse2: ['RMB', 'right mouse button'],
  Mouse3: ['Mouse 4', 'mouse button 4 (back)'],
  Mouse4: ['Mouse 5', 'mouse button 5 (forward)'],
};

/** Keys whose character comes from the layout: letters and punctuation (never digits). */
const LAYOUT_KEY = /^(Key[A-Z]|Semicolon|Quote|Comma|Period|Slash|Backslash|IntlBackslash|BracketLeft|BracketRight|Backquote|Minus|Equal)$/;
const PUNCT: Record<string, string> = { Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/', Backslash: '\\', IntlBackslash: '\\', BracketLeft: '[', BracketRight: ']', Backquote: '`', Minus: '-', Equal: '=' };

/** A key or mouse code's label and spoken name. */
export function keyName(code: string, layout?: ReadonlyMap<string, string> | null): { label: string; name: string } {
  const fixed = KEY_NAMES[code];
  if (fixed) return { label: fixed[0], name: fixed[1] };
  if (LAYOUT_KEY.test(code)) {
    const ch = layout?.get(code) ?? (code.startsWith('Key') ? code.slice(3) : PUNCT[code]!);
    const label = ch.toUpperCase();
    return { label, name: `${label} key` };
  }
  if (/^Digit\d$/.test(code)) return { label: code.slice(5), name: `${code.slice(5)} key` };
  if (/^Numpad\d$/.test(code)) return { label: `Num ${code.slice(6)}`, name: `Numpad ${code.slice(6)}` };
  return { label: code, name: code };
}

// ------------------------------------------------------------------ prompts

const NONE = (device: PromptDevice): Prompt => ({ device, label: '—', name: 'not bound', glyph: 'none' });

/** What to show for `action` on the device in use. */
export function promptFor(action: Action, ctx: PromptContext): Prompt {
  if (ctx.device === 'pad') {
    const button = ctx.bindings.pad[action];
    if (button === null) return NONE('pad');
    const n = padButtonName(ctx.family, button, ctx.padId);
    return { device: 'pad', ...n, glyph: 'pad', family: ctx.family, button };
  }
  const [a, b] = ctx.bindings.kbm[action];
  const code = a ?? b ?? (action === 'pause' ? 'Escape' : null);
  if (!code) return NONE('kbm');
  return { device: 'kbm', ...keyName(code, ctx.layout), glyph: 'key' };
}

const stickPrompt = (side: 0 | 1, family: PadFamily): Prompt => ({ device: 'pad', label: side ? 'R stick' : 'L stick', name: side ? 'right stick' : 'left stick', glyph: 'stick', family, button: side });

const GROUP_ACTIONS: Record<PromptGroup, readonly Action[]> = {
  move: ['moveForward', 'moveLeft', 'moveBack', 'moveRight'],
  look: ['lookUp', 'lookLeft', 'lookDown', 'lookRight'],
  devices: ['device1', 'device2'],
  toggles: ['toggle1', 'toggle2', 'toggle3', 'toggle4'],
};

/**
 * A group as a short list of prompts: move is the four keys (W A S D order) or the left stick,
 * look the mouse or the right stick, devices the two device keys, toggles "1 – 4" when they are
 * the digits in order (else the four keys) or the D-pad when it is the D-pad in order.
 */
export function groupPrompts(group: PromptGroup, ctx: PromptContext): Prompt[] {
  const pad = ctx.device === 'pad';
  if (group === 'move' && pad) return [stickPrompt(0, ctx.family)];
  if (group === 'look') return pad ? [stickPrompt(1, ctx.family)] : [{ device: 'kbm', label: 'Mouse', name: 'mouse', glyph: 'key' }];
  const acts = GROUP_ACTIONS[group];
  if (group === 'toggles') {
    const b = ctx.bindings;
    if (!pad && acts.every((a, i) => b.kbm[a][0] === `Digit${i + 1}`)) return [{ device: 'kbm', label: '1 – 4', name: 'keys 1 to 4', glyph: 'key' }];
    if (pad && [STD.UP, STD.RIGHT, STD.DOWN, STD.LEFT].every((btn, i) => b.pad[acts[i]!] === btn)) return [{ device: 'pad', label: 'D-pad', name: 'D-pad', glyph: 'pad', family: ctx.family, button: -1 }];
  }
  return acts.map((a) => promptFor(a, ctx));
}

/** A group as text: 'W A S D', 'Q / E', '1 – 4', 'L stick'. */
export function groupLabel(group: PromptGroup, ctx: PromptContext): string {
  return groupPrompts(group, ctx)
    .map((p) => p.label)
    .join(group === 'devices' ? ' / ' : ' ');
}

// ------------------------------------------------------------------ texts

/** A piece of a text with prompt tokens: plain text, or a token. */
export type PromptPiece = string | { action: Action } | { group: PromptGroup };

const TOKEN = /\{(action|group):([A-Za-z0-9]+)\}/g;

/** A text cut into plain runs and {action:…} / {group:…} tokens (an unknown token stays text). */
export function splitPrompts(text: string): PromptPiece[] {
  const out: PromptPiece[] = [];
  let at = 0;
  for (const m of text.matchAll(TOKEN)) {
    const known = m[1] === 'group' ? m[2]! in GROUP_ACTIONS : (ACTIONS as readonly string[]).includes(m[2]!);
    if (!known) continue;
    if (m.index > at) out.push(text.slice(at, m.index));
    out.push(m[1] === 'group' ? { group: m[2] as PromptGroup } : { action: m[2] as Action });
    at = m.index + m[0].length;
  }
  if (at < text.length) out.push(text.slice(at));
  return out;
}

/** A text with its tokens replaced by the labels for this context ("hold {action:interact}" → "hold F"). */
export function fillPrompts(text: string, ctx: PromptContext): string {
  return splitPrompts(text)
    .map((p) => (typeof p === 'string' ? p : 'action' in p ? promptFor(p.action, ctx).label : groupLabel(p.group, ctx)))
    .join('');
}
