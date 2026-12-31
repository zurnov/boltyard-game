// Settings → Accessibility (issue #61): hold-or-toggle for sprint, zoom, scoreboard and interact,
// camera shake, recoil camera kick and reduced motion. Its own rows and keys (`data-a`, stored in
// `settings.access`, profile/accessPrefs.ts), so SettingsPanel only places the section and hands
// it the inputs it does not own.

import {
  HOLD_OR_TOGGLE,
  INTERACT_MODES,
  MODE_LABELS,
  REDUCED_MOTION,
  REDUCED_MOTION_LABELS,
  normalizeAccessPrefs,
  type AccessPrefs,
  type InputModeKey,
} from '../../profile/accessPrefs';
import { esc } from '../dom';
import { fillPrompts } from '../../prompts';
import { prompts } from '../../promptHub';

// Issue #64: the keys are {action:…} tokens, filled with the player's keyboard bindings (#66)
const MODE_ROWS: readonly { k: InputModeKey; label: string; tip: string }[] = [
  { k: 'sprint', label: 'Sprint ({action:sprint})', tip: 'Hold {action:sprint} to sprint, or tap it to sprint until you tap it again or stop moving' },
  { k: 'zoom', label: 'Zoom ({action:zoom})', tip: 'Tap {action:zoom} to zoom in and out, or zoom only while it is held. The mouse wheel zooms either way' },
  { k: 'scoreboard', label: 'Scoreboard ({action:scoreboard})', tip: 'Show the scoreboard while {action:scoreboard} is held, or tap it to show and hide it' },
  { k: 'interact', label: 'Interact ({action:interact})', tip: 'Hold {action:interact} to plant or defuse, or Latch: one tap keeps it going until you tap again, it is done, or you leave the zone or are destroyed' },
];

/** A row text with its key tokens filled for the keyboard. */
const keys = (s: string): string => fillPrompts(s, { ...prompts.context, device: 'kbm' });

function select(k: string, label: string, tip: string, options: readonly string[], labels: Record<string, string>, value: string): string {
  return `
      <label class="g-set__row" data-row="a-${k}" data-tip="${esc(tip)}"><span>${label}</span><select class="by-select" data-a="${k}" aria-label="${esc(label)}">${options.map((o) => `<option value="${o}" ${o === value ? 'selected' : ''}>${labels[o]}</option>`).join('')}</select></label>`;
}

const pct = (v: number): string => `${Math.round(v * 100)}%`;

/** The Accessibility group's rows for the current settings. */
export function accessSectionHtml(a: AccessPrefs): string {
  const modes = MODE_ROWS.map((r) => select(r.k, keys(r.label), keys(r.tip),r.k === 'interact' ? INTERACT_MODES : HOLD_OR_TOGGLE, MODE_LABELS, a[r.k])).join('');
  return `
        <div class="g-set__group by-sub">Accessibility</div>${modes}
      <label class="g-set__row" data-row="a-shake" data-tip="How much explosions and hits shake the camera. At 0% the brief slow-down on big hits is off too"><span>Camera shake</span><input class="by-range" type="range" min="0" max="1" step="0.05" value="${a.shake}" data-a="shake" aria-label="Camera shake"/><span class="g-set__val by-num" data-av="shake">${pct(a.shake)}</span></label>
      <label class="g-set__row by-toggle" data-row="a-recoilKick" data-tip="Your shots pull the camera in a little"><span>Recoil camera kick</span><span class="g-grow"></span><input type="checkbox" data-a="recoilKick" ${a.recoilKick ? 'checked' : ''}/><span class="by-toggle__track"></span></label>${select('reducedMotion', 'Reduced motion', 'Stops pulsing and blinking HUD alerts and halves the camera shake. Auto follows your system setting', REDUCED_MOTION, REDUCED_MOTION_LABELS, a.reducedMotion)}`;
}

/**
 * Apply an input or change event from one of the section's controls to `a` (in place, repaired).
 * False when the control is not the section's.
 */
export function readAccessInput(t: EventTarget | null, a: AccessPrefs, root: ParentNode | null): boolean {
  if (!(t instanceof HTMLInputElement || t instanceof HTMLSelectElement)) return false;
  const k = t.dataset.a as keyof AccessPrefs | undefined;
  if (!k) return false;
  const raw: Record<string, unknown> = { ...a };
  if (t instanceof HTMLInputElement && t.type === 'checkbox') raw[k] = t.checked;
  else if (t instanceof HTMLInputElement) raw[k] = Number(t.value);
  else raw[k] = t.value;
  Object.assign(a, normalizeAccessPrefs(raw));
  if (k === 'shake') {
    const v = root?.querySelector('[data-av="shake"]');
    if (v) v.textContent = pct(a.shake);
  }
  return true;
}
