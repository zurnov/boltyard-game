// Settings → Controls, the binding rows (issues #66 / #64): "Bindings" opens the bindings panel
// (bindingsPanel.ts), and "Controller button prompts" picks the glyphs: Auto (from the pad in
// use) or always Xbox / PlayStation / Nintendo / Generic. Its own keys (`data-bn`), like
// padSection.ts, so SettingsPanel only places the rows and hands over what it does not own.

import type { Settings } from '../../profile/model';
import { GLYPH_CHOICE_LABELS, GLYPH_CHOICES, normalizeGlyphChoice } from '../../prompts';
import { esc } from '../dom';

/** The rows for the current settings. */
export function bindingsSectionHtml(s: Settings): string {
  return `
      <div class="g-set__row" data-row="bindings" data-tip="${esc('Change the key, mouse button or controller button of every action')}"><span>Bindings</span><button class="by-btn by-btn--sm" data-m="bindings">Change…</button></div>
      <label class="g-set__row" data-row="padGlyphs" data-tip="${esc('Which controller buttons the on-screen hints show while you play with a controller')}"><span>Controller button prompts</span><select class="by-select" data-bn="padGlyphs" aria-label="Controller button prompts">${GLYPH_CHOICES.map((c) => `<option value="${c}" ${c === s.padGlyphs ? 'selected' : ''}>${esc(GLYPH_CHOICE_LABELS[c])}</option>`).join('')}</select></label>`;
}

/** Apply an input or change event from one of the rows to `s` (in place). False when the control is not one of them. */
export function readBindingsInput(t: EventTarget | null, s: Settings): boolean {
  if (!(t instanceof HTMLSelectElement) || t.dataset.bn !== 'padGlyphs') return false;
  s.padGlyphs = normalizeGlyphChoice(t.value);
  return true;
}
