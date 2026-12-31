// The live prompt context (issue #64): the device in use (Input, #60), the bindings (#66), the
// pad in use and the Settings glyph choice, and the keyboard layout. Every element drawn with
// `data-prompt="action:…"` / `"group:…"` (ui/promptView.ts promptSpan) is refilled the moment any
// of them changes, so touching the pad flips every visible prompt to pad glyphs within the frame
// (Input's device change is synchronous) and a key flips them back. Views that draw prompts as
// text (a banner, a bar's label) read `prompts.text(…)` each time they draw, or subscribe.

import './ui/prompts.css';
import { defaultBindings, type Action, type Bindings } from './bindings';
import { fillPrompts, glyphFamily, promptFor, type GlyphChoice, type Prompt, type PromptContext, type PromptDevice } from './prompts';
import { fillFor, promptSpan, promptTextHtml } from './ui/promptView';

interface KeyboardLayoutApi {
  getLayoutMap?: () => Promise<ReadonlyMap<string, string>>;
  addEventListener?: (type: string, fn: () => void) => void;
}

class PromptHub {
  private device: PromptDevice = 'kbm';
  private bindings: Bindings = defaultBindings();
  private padId = '';
  private choice: GlyphChoice = 'auto';
  private layout: ReadonlyMap<string, string> | null = null;
  private ctx: PromptContext = this.build();
  private readonly listeners = new Set<() => void>();
  private layoutAsked = false;

  private build(): PromptContext {
    return { device: this.device, bindings: this.bindings, family: glyphFamily(this.choice, this.padId), padId: this.padId, layout: this.layout };
  }

  /** The context prompts are resolved in right now. */
  get context(): PromptContext {
    return this.ctx;
  }

  setDevice(d: PromptDevice): void {
    if (d !== this.device) this.update(() => (this.device = d));
  }

  /** The pad in use (its Gamepad.id picks the glyph family on Auto). */
  setPadId(id: string): void {
    if (id && id !== this.padId) this.update(() => (this.padId = id));
  }

  setBindings(b: Bindings): void {
    if (b !== this.bindings) this.update(() => (this.bindings = b));
  }

  setGlyphs(c: GlyphChoice): void {
    if (c !== this.choice) this.update(() => (this.choice = c));
  }

  /** Ask the browser for the keyboard layout once (Chromium only); key labels follow it. */
  watchLayout(): void {
    if (this.layoutAsked) return;
    this.layoutAsked = true;
    const kb = (globalThis as { navigator?: { keyboard?: KeyboardLayoutApi } }).navigator?.keyboard;
    if (!kb?.getLayoutMap) return;
    const read = (): void => {
      kb.getLayoutMap!()
        .then((m) => this.update(() => (this.layout = m)))
        .catch(() => undefined); // not allowed in this frame or context: the code names stay
    };
    read();
    try {
      kb.addEventListener?.('layoutchange', read);
    } catch {
      // older Chromium: no layout change event
    }
  }

  /** Called after every change (after the marked elements were refilled). → unsubscribe */
  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private update(change: () => void): void {
    change();
    this.ctx = this.build();
    this.refresh();
    for (const fn of this.listeners) fn();
  }

  /** Refill every marked prompt element on the page (or under `root`). */
  refresh(root: ParentNode | null = typeof document !== 'undefined' ? document : null): void {
    if (!root) return;
    for (const el of root.querySelectorAll<HTMLElement>('[data-prompt]')) {
      const f = fillFor(el.dataset.prompt ?? '', this.ctx);
      if (!f) continue;
      el.innerHTML = f.html;
      el.classList.toggle('pr-pad', f.pad);
      el.setAttribute('aria-label', f.name);
    }
  }

  /** The prompt for an action now. */
  prompt(a: Action): Prompt {
    return promptFor(a, this.ctx);
  }

  /** The label of an action now ('F', 'X', '□'). */
  label(a: Action): string {
    return promptFor(a, this.ctx).label;
  }

  /** A text with its {action:…} tokens filled as plain text. */
  text(s: string): string {
    return fillPrompts(s, this.ctx);
  }

  /** A live prompt element (refilled on every change), e.g. span('action:device1', 'hud-key dev-k'). */
  span(spec: string, cls: string): string {
    return promptSpan(spec, cls, this.ctx);
  }

  /** A text with tokens as HTML, each token a live prompt element. */
  html(s: string, cls?: string): string {
    return promptTextHtml(s, this.ctx, cls);
  }
}

/** The page's one prompt context. */
export const prompts = new PromptHub();
