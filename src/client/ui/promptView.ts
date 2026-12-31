// Prompt glyphs as HTML (issue #64): a key cap's text, or a controller glyph drawn as inline SVG
// in the house style (no outside assets). prompts.ts decides what to show; this draws it. The
// wrapper element (a `hud-key` or `by-kbd`) keeps its own class; a pad glyph adds `pr-pad`, which
// drops the key-cap plate (prompts.css).
//
//   Face buttons  a dark disc: Xbox letters in their colours, PlayStation's four shapes, Nintendo's
//                 letters in white, a generic pad's four dots with the one meant lit
//   Shoulders     a rounded plate (bumpers) or a taller plate (triggers) with the family's name
//   Small buttons View / Menu / Share / Options / − / +: a pill with the name
//   Sticks        a ring with a cap; a stick click adds its name
//   D-pad         a cross with the arm meant lit (the whole cross for "the D-pad")

import { esc } from './format';
import { groupPrompts, promptFor, splitPrompts, type PadFamily, type Prompt, type PromptContext, type PromptGroup } from '../prompts';
import type { Action } from '../bindings';
import { STD } from '../padMapping';

const INK = '#e9eefc';
const DISC = '#232b3f';
const EDGE = '#0b0d13';
const LIT = '#ffc23a';

const XBOX_COLOURS = ['#6cc04a', '#e5484d', '#3b82f6', '#f2c037'];

function svg(w: number, h: number, name: string, body: string): string {
  return `<svg class="pr-glyph" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-label="${esc(name)}"><title>${esc(name)}</title>${body}</svg>`;
}

const text = (x: number, y: number, s: string, size: number, fill = INK): string =>
  `<text x="${x}" y="${y}" text-anchor="middle" dominant-baseline="central" font-size="${size}" font-weight="700" fill="${fill}">${esc(s)}</text>`;

/** A face button (standard 0..3). */
function face(family: PadFamily, button: number, label: string, name: string): string {
  const disc = `<circle cx="12" cy="12" r="10.5" fill="${DISC}" stroke="${EDGE}" stroke-width="1.5"/>`;
  if (family === 'playstation') {
    const sw = 'fill="none" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"';
    // what each of the standard buttons is on a PlayStation pad: Cross, Circle, Square, Triangle
    const shape = [
      `<path d="M7.5 7.5 L16.5 16.5 M16.5 7.5 L7.5 16.5" stroke="#8fb5f0" ${sw}/>`,
      `<circle cx="12" cy="12" r="5" stroke="#ff7b7b" ${sw}/>`,
      `<rect x="7.3" y="7.3" width="9.4" height="9.4" stroke="#ee95df" ${sw}/>`,
      `<path d="M12 6.8 L17.2 15.8 L6.8 15.8 Z" stroke="#4fd1b0" ${sw}/>`,
    ][button];
    return svg(24, 24, name, disc + shape);
  }
  if (family === 'generic') {
    // the four face buttons as dots in their places (bottom, right, left, top); the one meant is lit
    const at = [
      [12, 17],
      [17, 12],
      [7, 12],
      [12, 7],
    ];
    const dots = at.map(([x, y], i) => `<circle cx="${x}" cy="${y}" r="${i === button ? 3.2 : 2}" fill="${i === button ? LIT : '#5a6588'}"/>`).join('');
    return svg(24, 24, name, disc + dots);
  }
  return svg(24, 24, name, disc + text(12, 12.5, label, 12, family === 'xbox' ? XBOX_COLOURS[button] : INK));
}

/** A plate with a name: bumpers (low) and triggers (tall). */
function plate(label: string, name: string, trigger: boolean): string {
  const w = Math.max(26, 10 + label.length * 8);
  const h = trigger ? 24 : 18;
  const r = trigger ? `M3 ${h - 1.5} L3 7 Q3 1.5 9 1.5 L${w - 9} 1.5 Q${w - 3} 1.5 ${w - 3} 7 L${w - 3} ${h - 1.5} Z` : '';
  const body = trigger ? `<path d="${r}" fill="${DISC}" stroke="${EDGE}" stroke-width="1.5"/>` : `<rect x="1.5" y="1.5" width="${w - 3}" height="${h - 3}" rx="${(h - 3) / 2}" fill="${DISC}" stroke="${EDGE}" stroke-width="1.5"/>`;
  return svg(w, h, name, body + text(w / 2, h / 2 + 0.5, label, 10));
}

/** A small pill (View, Menu, Share, Options, −, +, Home). */
function pill(label: string, name: string): string {
  const w = Math.max(20, 10 + label.length * 7);
  return svg(w, 18, name, `<rect x="1.5" y="2.5" width="${w - 3}" height="13" rx="6.5" fill="${DISC}" stroke="${EDGE}" stroke-width="1.5"/>` + text(w / 2, 9.5, label, 9));
}

/** A stick (0 left, 1 right); `click` adds its name for a stick click. */
function stick(side: number, name: string, click?: string): string {
  const body = `<circle cx="12" cy="12" r="10.5" fill="${DISC}" stroke="${EDGE}" stroke-width="1.5"/><circle cx="12" cy="12" r="6.5" fill="#39435f" stroke="#5a6588" stroke-width="1"/>`;
  return svg(24, 24, name, body + text(12, 12.5, click ?? (side ? 'R' : 'L'), click ? 8 : 10));
}

/** The D-pad; `arm` 0 up, 1 down, 2 left, 3 right, -1 the whole pad. */
function dpad(arm: number, name: string): string {
  const cross = `<path d="M9 2 H15 V9 H22 V15 H15 V22 H9 V15 H2 V9 H9 Z" fill="${DISC}" stroke="${EDGE}" stroke-width="1.5" stroke-linejoin="round"/>`;
  const arms = ['M9.6 2.8 H14.4 V9 H9.6 Z', 'M9.6 15 H14.4 V21.2 H9.6 Z', 'M2.8 9.6 H9 V14.4 H2.8 Z', 'M15 9.6 H21.2 V14.4 H15 Z'];
  const lit = arm >= 0 ? `<path d="${arms[arm]}" fill="${LIT}"/>` : `<circle cx="12" cy="12" r="2.2" fill="${LIT}"/>`;
  return svg(24, 24, name, cross + lit);
}

/** The glyph of a pad prompt. */
function padGlyph(p: Prompt): string {
  const family = p.family ?? 'generic';
  const b = p.button ?? -1;
  if (p.glyph === 'stick') return stick(b, p.name);
  if (b < 0) return dpad(-1, p.name);
  if (b <= 3) return face(family, b, p.label, p.name);
  if (b === STD.LB || b === STD.RB) return plate(p.label, p.name, false);
  if (b === STD.LT || b === STD.RT) return plate(p.label, p.name, true);
  if (b === STD.L3 || b === STD.R3) return stick(b - STD.L3, p.name, p.label);
  if (b >= STD.UP && b <= STD.RIGHT) return dpad(b - STD.UP, p.name);
  return pill(p.label, p.name);
}

/** One prompt's inner HTML: the key's label as text, or the pad glyph. */
export function promptInner(p: Prompt): string {
  return p.glyph === 'pad' || p.glyph === 'stick' ? padGlyph(p) : esc(p.label);
}

/** What fills a prompt element: inner HTML, whether it is a pad glyph, and its spoken name. */
export interface PromptFill {
  html: string;
  pad: boolean;
  name: string;
}

function fillOf(list: Prompt[], sep: string): PromptFill {
  const pad = list.some((p) => p.glyph === 'pad' || p.glyph === 'stick');
  return { html: list.map(promptInner).join(pad ? '' : esc(sep)), pad, name: list.map((p) => p.name).join(', ') };
}

/** The fill of an element marked `data-prompt="action:interact"` or `"group:move"`. */
export function fillFor(spec: string, ctx: PromptContext): PromptFill | null {
  const [kind, id] = spec.split(':');
  if (kind === 'action') return fillOf([promptFor(id as Action, ctx)], '');
  if (kind === 'group') return fillOf(groupPrompts(id as PromptGroup, ctx), id === 'devices' ? ' / ' : ' ');
  return null;
}

/** An element showing one prompt, filled for now; the prompt hub refills it when the device or bindings change. */
export function promptSpan(spec: string, cls: string, ctx: PromptContext): string {
  const f = fillFor(spec, ctx);
  if (!f) return '';
  return `<span class="${cls}${f.pad ? ' pr-pad' : ''}" data-prompt="${esc(spec)}" aria-label="${esc(f.name)}">${f.html}</span>`;
}

/** A text with prompt tokens as HTML: plain runs escaped, each token a live prompt element (`cls` its class). */
export function promptTextHtml(text: string, ctx: PromptContext, cls = 'by-kbd pr-inline'): string {
  return splitPrompts(text)
    .map((p) => (typeof p === 'string' ? esc(p) : promptSpan('action' in p ? `action:${p.action}` : `group:${p.group}`, cls, ctx)))
    .join('');
}

