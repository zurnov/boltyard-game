// Settings → Controls, mouse rows (issue #67): raw mouse input (with what the last pointer lock
// got), sensitivity 0.05–5 with a number field and a "cm per 360° at <DPI>" readout, zoomed
// sensitivity, invert X and invert Y. Its own keys (`data-aim`; stored in `settings.sensitivity`,
// `settings.invertY` and `settings.aim`, profile/aimPrefs.ts), like accessSection.ts and
// padSection.ts, so SettingsPanel only places the section and hands it the inputs it owns.

import type { LockKind } from '../../input';
import { cmPer360 } from '../../lookTransfer';
import { AIM_RANGES, normalizeAimPrefs, normalizeSensitivity } from '../../profile/aimPrefs';
import type { Settings } from '../../profile/model';
import { esc } from '../dom';

/** What the readout says about the last pointer lock. */
const LOCK_TEXT: Record<LockKind | 'none', string> = {
  raw: 'Raw input in use: the browser gives unadjusted movement',
  adjusted: 'This browser gave a plain lock: your system’s pointer acceleration applies',
  unknown: 'This browser did not say whether it gave raw input',
  none: 'Applies the next time the battle captures the mouse',
};

/** What the readout says with raw input switched off. */
const RAW_OFF = 'Off: your system’s pointer acceleration applies';

const cm = (s: Pick<Settings, 'sensitivity' | 'aim'>): string => `${cmPer360(s.sensitivity, s.aim.dpi).toFixed(1)} cm per 360°`;

function toggle(k: string, label: string, tip: string, on: boolean): string {
  return `
      <label class="g-set__row by-toggle" data-row="aim-${k}" data-tip="${esc(tip)}"><span>${label}</span><span class="g-grow"></span><input type="checkbox" data-aim="${k}" ${on ? 'checked' : ''}/><span class="by-toggle__track"></span></label>`;
}

/** The mouse rows for the current settings; `lock`: what the last pointer lock got (null: none yet). */
export function aimSectionHtml(s: Settings, lock: LockKind | null): string {
  const S = AIM_RANGES.sensitivity;
  const Z = AIM_RANGES.zoomSens;
  const D = AIM_RANGES.dpi;
  const lockNote = s.aim.rawInput ? LOCK_TEXT[lock ?? 'none'] : RAW_OFF;
  return `${toggle('rawInput', 'Raw mouse input', 'Mouse movement straight from the mouse, without your system’s pointer acceleration (where the browser supports it)', s.aim.rawInput)}
      <div class="g-set__note by-sub" data-aimv="lock">${esc(lockNote)}</div>
      <label class="g-set__row" data-row="sensitivity"><span>Mouse sensitivity</span><input class="by-range" type="range" min="${S.min}" max="${S.max}" step="${S.step}" value="${s.sensitivity}" data-aim="sensitivity" aria-label="Mouse sensitivity"/><input class="by-input g-set__num by-num" type="number" min="${S.min}" max="${S.max}" step="${S.step}" value="${s.sensitivity}" data-aim="sensitivity" aria-label="Mouse sensitivity, number"/></label>
      <div class="g-set__note by-sub g-set__cm" data-row="aim-cm"><span data-aimv="cm">${cm(s)}</span> at <input class="by-input g-set__num g-set__num--dpi by-num" type="number" min="${D.min}" max="${D.max}" step="${D.step}" value="${s.aim.dpi}" data-aim="dpi" aria-label="Mouse DPI"/> DPI</div>
      <label class="g-set__row" data-row="aim-zoomSens" data-tip="How fast you turn while zoomed in, against the hip-fire speed (0.6 = the standard). It follows the zoom's magnification, never your field of view"><span>Zoomed sensitivity</span><input class="by-range" type="range" min="${Z.min}" max="${Z.max}" step="${Z.step}" value="${s.aim.zoomSens}" data-aim="zoomSens" aria-label="Zoomed sensitivity"/><span class="g-set__val by-num" data-aimv="zoomSens">${s.aim.zoomSens.toFixed(2)}×</span></label>${toggle('invertX', 'Invert mouse X', 'Moving the mouse right turns left', s.aim.invertX)}${toggle('invertY', 'Invert mouse Y', 'Moving the mouse up looks down', s.invertY)}`;
}

/**
 * Apply an input or change event from one of the mouse rows to `s` (in place, repaired) and keep
 * the readouts and the twin sensitivity controls in step. False when the control is not one of them.
 */
export function readAimInput(e: Event, s: Settings, root: ParentNode | null): boolean {
  const t = e.target;
  if (!(t instanceof HTMLInputElement)) return false;
  const k = t.dataset.aim;
  if (!k) return false;
  // a number field being typed in: wait for a number; once the player leaves it, show the value kept
  const typed = t.type === 'number';
  if (typed && (t.value === '' || !Number.isFinite(Number(t.value)))) {
    if (e.type === 'change') t.value = String(k === 'dpi' ? s.aim.dpi : s.sensitivity);
    return true;
  }
  if (k === 'sensitivity') {
    s.sensitivity = Math.round(normalizeSensitivity(Number(t.value)) * 100) / 100;
    for (const o of root?.querySelectorAll<HTMLInputElement>('input[data-aim="sensitivity"]') ?? []) if (o !== t || e.type === 'change') o.value = String(s.sensitivity);
  } else if (k === 'invertY') s.invertY = t.checked;
  else {
    const raw: Record<string, unknown> = { ...s.aim };
    raw[k] = t.type === 'checkbox' ? t.checked : Number(t.value);
    s.aim = normalizeAimPrefs(raw);
    if (k === 'dpi' && e.type === 'change') t.value = String(s.aim.dpi);
  }
  const set = (v: string, text: string): void => {
    const out = root?.querySelector(`[data-aimv="${v}"]`);
    if (out) out.textContent = text;
  };
  set('cm', cm(s));
  set('zoomSens', `${s.aim.zoomSens.toFixed(2)}×`);
  if (k === 'rawInput') set('lock', s.aim.rawInput ? LOCK_TEXT.none : RAW_OFF);
  return true;
}
