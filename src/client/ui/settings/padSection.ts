// Settings → Controls, controller rows (issue #60): L3 sprint hold or toggle, and vibration.
// Issue #67 adds, once a controller has driven a battle on this device (`seen`): vibration
// strength, look speed per axis, the response curve (and a custom exponent), the look stick's
// inner and outer deadzone and the move stick's, inversion per axis of each stick, and swapped
// sticks. Issue #68 adds the opt-in aim slowdown. The look-feel work (2026-11-15) adds the
// Precision curve, the custom curve's small-push share, and turn acceleration (on/off, extra
// speed, ramp time). Its own keys (`data-p`, stored in
// `settings.pad`, profile/padPrefs.ts), like accessSection.ts, so SettingsPanel only places it.

import { HOLD_OR_TOGGLE, MODE_LABELS } from '../../profile/accessPrefs';
import { normalizePadPrefs, PAD_CURVE_LABELS, PAD_CURVES, PAD_RANGES, type PadNumberKey, type PadPrefs } from '../../profile/padPrefs';
import { esc } from '../dom';
import { promptFor } from '../../prompts';
import { prompts } from '../../promptHub';

/** A numeric setting as the row shows it. */
function fmt(k: PadNumberKey, v: number): string {
  if (k === 'yawRate' || k === 'pitchRate') return `${Math.round(v)}°/s`;
  if (k === 'turnAccelExtra') return `+${Math.round(v)}°/s`;
  if (k === 'turnAccelRamp') return `${v.toFixed(2)} s`;
  if (k === 'exponent') return v.toFixed(1);
  return `${Math.round(v * 100)}%`;
}

function range(p: PadPrefs, k: PadNumberKey, label: string, tip: string, hidden = false): string {
  const r = PAD_RANGES[k];
  return `
      <label class="g-set__row" data-row="p-${k}" data-tip="${esc(tip)}"${hidden ? ' hidden' : ''}><span>${label}</span><input class="by-range" type="range" min="${r.min}" max="${r.max}" step="${r.step}" value="${p[k]}" data-p="${k}" aria-label="${esc(label)}"/><span class="g-set__val by-num" data-pv="${k}">${fmt(k, p[k])}</span></label>`;
}

function toggle(p: PadPrefs, k: keyof PadPrefs, label: string, tip: string): string {
  return `
      <label class="g-set__row by-toggle" data-row="p-${k}" data-tip="${esc(tip)}"><span>${label}</span><span class="g-grow"></span><input type="checkbox" data-p="${k}" ${p[k] ? 'checked' : ''}/><span class="by-toggle__track"></span></label>`;
}

/**
 * The controller rows for the current settings. The stick rows show once a controller has driven a
 * battle on this device, or while the browser shows one (`padNow`; browsers reveal a pad only
 * after one of its buttons is pressed on the page).
 */
export function padSectionHtml(p: PadPrefs, padNow = false): string {
  const sprintTip = 'With a controller: click the left stick once to sprint until you click it again or stop moving, or sprint only while it is held';
  const base = `
      <label class="g-set__row" data-row="p-sprint" data-tip="${esc(sprintTip)}"><span>Controller sprint (${esc(promptFor('sprint', { ...prompts.context, device: 'pad' }).label)})</span><select class="by-select" data-p="sprint" aria-label="Controller sprint">${HOLD_OR_TOGGLE.map((o) => `<option value="${o}" ${o === p.sprint ? 'selected' : ''}>${MODE_LABELS[o]}</option>`).join('')}</select></label>${toggle(p, 'rumble', 'Controller vibration', 'A short, light rumble when you are hit, fire a heavy gun or are destroyed (in browsers that support it)')}`;
  if (!p.seen && !padNow) return `${base}
      <div class="g-set__note by-sub" data-row="p-unseen">Press a button on a controller (or use one in a battle) to tune its sticks and aim slowdown here</div>`;
  const curve = `
      <label class="g-set__row" data-row="p-curve" data-tip="How the look speed grows as you push the stick: precision (a small push still turns a little, then it speeds up), evenly (linear), slowly at first (exponential), or your own"><span>Look response curve</span><select class="by-select" data-p="curve" aria-label="Look response curve">${PAD_CURVES.map((c) => `<option value="${c}" ${c === p.curve ? 'selected' : ''}>${PAD_CURVE_LABELS[c]}</option>`).join('')}</select></label>`;
  const hideCustom = p.curve !== 'custom';
  const accel = `${toggle(p, 'turnAccel', 'Turn acceleration', 'Hold the look stick all the way over and the turn speeds up after a moment, for quick turns around. Never while zoomed')}${range(p, 'turnAccelExtra', 'Turn acceleration, extra speed', 'How much faster you turn left and right once the turn has sped up', !p.turnAccel)}${range(p, 'turnAccelRamp', 'Turn acceleration, ramp time', 'How long the turn takes to reach its extra speed (it starts after a tenth of a second)', !p.turnAccel)}`;
  return `${base}${range(p, 'rumbleStrength', 'Vibration strength', 'How strong the rumble is')}${range(p, 'yawRate', 'Look speed, horizontal', 'How fast the right stick turns you left and right at full tilt')}${range(p, 'pitchRate', 'Look speed, vertical', 'How fast the right stick turns you up and down at full tilt')}${curve}${range(p, 'exponent', 'Custom curve exponent', '1 is linear; higher is slower at first and faster at full tilt', hideCustom)}${range(p, 'linearShare', 'Custom curve, small-push share', 'How much of the curve is linear: higher makes a small push turn more (100% is linear)', hideCustom)}${accel}${range(p, 'lookInner', 'Look stick inner deadzone', 'How far the look stick must move before it turns you (raise it if the view drifts)')}${range(p, 'lookOuter', 'Look stick outer deadzone', 'How far the look stick must move to turn at full speed')}${range(p, 'moveInner', 'Move stick inner deadzone', 'How far the move stick must move before the robot moves')}${range(p, 'moveOuter', 'Move stick outer deadzone', 'How far the move stick must move to drive at full speed')}${toggle(p, 'invertLookX', 'Invert look stick X', 'Pushing the look stick right turns left')}${toggle(p, 'invertLookY', 'Invert look stick Y', 'Pushing the look stick up looks down')}${toggle(p, 'invertMoveX', 'Invert move stick X', 'Pushing the move stick right strafes left')}${toggle(p, 'invertMoveY', 'Invert move stick Y', 'Pushing the move stick up drives backward')}${toggle(p, 'swapSticks', 'Swap sticks (left-handed)', 'The right stick moves the robot and the left stick looks')}${toggle(p, 'slowdown', 'Aim slowdown', 'With a controller, the look stick turns slower while your crosshair is over an enemy you can see, so you can track it. It never turns the camera by itself. Other players see that you play with a controller')}`;
}

/** Apply an input or change event from one of the rows to `p` (in place, repaired) and update its readout. False when the control is not one of them. */
export function readPadInput(t: EventTarget | null, p: PadPrefs, root?: ParentNode | null): boolean {
  if (!(t instanceof HTMLInputElement || t instanceof HTMLSelectElement)) return false;
  const k = t.dataset.p as keyof PadPrefs | undefined;
  if (!k) return false;
  const raw: Record<string, unknown> = { ...p };
  raw[k] = t instanceof HTMLInputElement && t.type === 'checkbox' ? t.checked : t instanceof HTMLInputElement && t.type === 'range' ? Number(t.value) : t.value;
  Object.assign(p, normalizePadPrefs(raw));
  for (const n of Object.keys(PAD_RANGES) as PadNumberKey[]) {
    const v = root?.querySelector(`[data-pv="${n}"]`);
    if (v) v.textContent = fmt(n, p[n]);
  }
  // an outer deadzone may have been pushed out by its inner one
  for (const k2 of ['lookOuter', 'moveOuter'] as const) {
    const outer = root?.querySelector<HTMLInputElement>(`input[data-p="${k2}"]`);
    if (outer && t !== outer) outer.value = String(p[k2]);
  }
  for (const row of ['p-exponent', 'p-linearShare']) {
    const el = root?.querySelector<HTMLElement>(`[data-row="${row}"]`);
    if (el) el.hidden = p.curve !== 'custom';
  }
  for (const row of ['p-turnAccelExtra', 'p-turnAccelRamp']) {
    const el = root?.querySelector<HTMLElement>(`[data-row="${row}"]`);
    if (el) el.hidden = !p.turnAccel;
  }
  return true;
}
