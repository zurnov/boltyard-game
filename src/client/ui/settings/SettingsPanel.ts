// Settings (§2.11, §2.4): mouse sensitivity, invert Y, volumes, quality, damage numbers,
// UI size (80–130%, see ui/scale.ts). Opens as a modal from the garage or the battle pause menu.
// Issue #62: Sound adds menu-sound volume, mono audio and sound in the background.
// Stage 10: quality offers "Auto (<level it picked>)" first (render/perf/PerfManager), and a
// "Performance overlay" toggle. Issue #38: Online — Chat on / team only / off, and Unmute all.
// Issue #70: a Graphics section — the preset plus an Advanced expander of per-setting overrides
// (render/world/graphicsSettings.ts); any override shows the preset as "Custom (based on …)".
// Issue #61: an Accessibility section with its own rows and keys (accessSection.ts).
// Issue #63: Accessibility — "Show sound cues" (off by default; ui/hud/soundCues.ts).
// Issues #75/#76: Display adds field of view, brightness (with a calibration picture), vignette and
// the frame-rate limit (profile/displayPrefs.ts): the player's picture, outside the preset.
// Issue #60: Controls adds the controller rows: L3 sprint hold / toggle and vibration (padSection.ts).
// Issues #66 / #64: Controls adds Bindings (a panel over Settings, bindingsPanel.ts) and the
// controller prompt glyphs (bindingsSection.ts).
// Issue #67: the mouse rows are their own section (aimSection.ts); the controller section adds the
// stick tuning and #68's aim slowdown.
// Every change is saved at once and handed to `onApply` (Game pushes it to sound/renderer).

import type { Profile } from '../../profile/Profile';
import type { PerfManager } from '../../render/perf/PerfManager';
import type { Settings } from '../../profile/model';
import { BACKGROUND_SOUND_LABELS, BACKGROUND_SOUNDS } from '../../profile/audioPrefs';
import { CHAT_MODE_LABELS, CHAT_MODES } from '../../profile/chatPrefs';
import { accessSectionHtml, readAccessInput } from './accessSection';
import { padSectionHtml, readPadInput } from './padSection';
import { bindingsSectionHtml, readBindingsInput } from './bindingsSection';
import { BindingsPanel } from './bindingsPanel';
import { aimSectionHtml, readAimInput } from './aimSection';
import { pointerLockKind } from '../../input';
import { standardPadConnected } from '../../gamepad';
import { esc, h } from '../dom';
import { legalLinksHtml } from '../legal';
import { UI_SIZE_MAX, UI_SIZE_MIN } from '../scale';
import { isQualityLevel, isQualitySetting, QUALITY_LEVELS, type QualityLevel, type QualitySetting } from '../../render/world/qualityLevels';
import { GRAPHICS_SETTINGS, isCustom, isOverridden, optionsFor, presetLabel, resolveQuality } from '../../render/world/graphicsSettings';
import { BRIGHTNESS_MAX, BRIGHTNESS_MIN, exposureScale, FOV_MAX, FOV_MIN, fovLabel, FRAME_CAPS } from '../../profile/displayPrefs';

/** A slider's value as the menu shows it. */
function fmtValue(k: keyof Settings, v: number): string {
  if (k === 'fov') return fovLabel(v);
  if (k === 'brightness') return `${v > 0 ? '+' : ''}${Math.round(v * 100)}%`;
  return `${Math.round(v * 100)}%`;
}

export class SettingsPanel {
  private el: HTMLElement | null = null;
  /** Issue #66: the bindings panel, opened over this one. */
  private bindingsPanel: BindingsPanel | null = null;

  constructor(
    private readonly parent: HTMLElement,
    private readonly profile: Profile,
    private readonly onApply: (s: Settings) => void,
    private readonly onReset?: () => void,
    private readonly perf?: PerfManager,
    /** Issue #22: "Boot camp" plays the guided first steps again (garage only). */
    private readonly bootcamp?: { available: () => boolean; start: () => void },
  ) {
    // the Auto label changes when the benchmark finishes or Auto steps down
    perf?.onChange(() => this.refreshAuto());
  }

  private refreshAuto(): void {
    const sec = this.el?.querySelector<HTMLElement>('[data-sec="graphics"]');
    if (!sec || !this.perf) return;
    // Auto's level changed (benchmark done, stepped down): the Advanced values follow it. While
    // the player is on one of the selects, only the texts change (a redraw would close it).
    if (!sec.contains(document.activeElement)) {
      this.renderGraphics();
      return;
    }
    const opt = sec.querySelector<HTMLOptionElement>('option[value="auto"]');
    if (opt) opt.textContent = this.perf.autoLabel();
    const note = sec.querySelector<HTMLElement>('[data-note="quality"]');
    if (note) note.textContent = this.perf.autoDetail();
  }

  /** The level the preset runs at right now (Auto's pick on this device). */
  private presetLevel(): QualityLevel {
    const q = this.profile.data.settings.quality;
    return this.perf ? this.perf.tierFor(q) : isQualityLevel(q) ? q : 'medium';
  }

  /**
   * Issue #70: the Graphics section — the preset ("Custom (based on …)" once any setting is
   * overridden; picking a preset clears the overrides) and an Advanced expander with one select
   * per setting of world/graphicsSettings.ts, each showing the value in use and marking the
   * preset's own value.
   */
  private graphicsHtml(advOpen: boolean): string {
    const s = this.profile.data.settings;
    const autoLabel = this.perf?.autoLabel() ?? 'Auto';
    const custom = isCustom(s.graphics);
    const presets: QualitySetting[] = ['auto', ...QUALITY_LEVELS];
    const presetOptions = [
      custom ? `<option value="custom" selected>${esc(presetLabel(s.quality, s.graphics, autoLabel))}</option>` : '',
      ...presets.map((q) => `<option value="${q}" ${!custom && s.quality === q ? 'selected' : ''}>${esc(q === 'auto' ? autoLabel : presetLabel(q, {}, autoLabel))}</option>`),
    ].join('');
    const level = this.presetLevel();
    const base = resolveQuality(level, {});
    const inUse = resolveQuality(level, s.graphics);
    // the screen and GPU: Anti-aliasing reads back per density and hides sample counts the GPU lacks
    const env = this.perf?.graphicsEnv ?? { devicePixelRatio: window.devicePixelRatio || 1, maxSamples: Infinity };
    const rows = GRAPHICS_SETTINGS.map((g) => {
      const value = g.current(inUse, env);
      const preset = g.current(base, env);
      const opts = optionsFor(g, env).map((o) => `<option value="${esc(o.value)}" ${o.value === value ? 'selected' : ''}>${esc(o.label)}${o.value === preset ? ' (preset)' : ''}</option>`).join('');
      return `<label class="g-set__row" data-row="gfx-${esc(g.key)}" data-tip="${esc(g.tip)}"><span>${esc(g.label)}${isOverridden(g, s.graphics) ? ' <span class="g-set__mark" title="Changed from the preset">•</span>' : ''}</span><select class="by-select" data-g="${esc(g.key)}" aria-label="${esc(g.label)}">${opts}</select></label>`;
    }).join('');
    const later = GRAPHICS_SETTINGS.filter((g) => g.nextBattle).map((g) => g.label);
    const laterNote = later.length ? `<div class="g-set__note by-sub">${esc(later.join(' and '))} ${later.length > 1 ? 'apply' : 'applies'} from the next battle.</div>` : '';
    return `
      <label class="g-set__row" data-row="quality"><span>Quality preset</span><select class="by-select" data-k="quality" aria-label="Quality preset">${presetOptions}</select></label>
      ${this.perf ? `<div class="g-set__note by-sub" data-note="quality" ${s.quality === 'auto' ? '' : 'hidden'}>${esc(this.perf.autoDetail())}</div>` : ''}
      <details class="g-set__adv" data-adv ${advOpen ? 'open' : ''}>
        <summary class="by-sub">Advanced</summary>
        ${rows}
        ${laterNote}
        <div class="g-set__row g-set__row--end"><button class="by-btn by-btn--sm" data-m="gfx-reset" ${custom ? '' : 'disabled'} data-tip="Back to the preset's own values">Reset to preset</button></div>
      </details>`;
  }

  /** Redraw the Graphics section in place, keeping the Advanced expander and the keyboard focus as they were. */
  private renderGraphics(): void {
    const sec = this.el?.querySelector<HTMLElement>('[data-sec="graphics"]');
    if (!sec) return;
    const open = !!sec.querySelector<HTMLDetailsElement>('details[data-adv]')?.open;
    const focused = document.activeElement instanceof HTMLElement && sec.contains(document.activeElement) ? document.activeElement : null;
    const refocus = focused?.dataset.g ? `[data-g="${focused.dataset.g}"]` : focused?.dataset.k ? `[data-k="${focused.dataset.k}"]` : focused?.dataset.m ? `[data-m="${focused.dataset.m}"]` : null;
    sec.innerHTML = this.graphicsHtml(open);
    if (refocus) sec.querySelector<HTMLElement>(refocus)?.focus();
  }

  /** Save a graphics change, hand it to the game and redraw the section. */
  private commitGraphics(): void {
    this.profile.commit();
    this.onApply(this.profile.data.settings);
    this.renderGraphics();
  }

  get isOpen(): boolean {
    return !!this.el;
  }

  open(): void {
    this.close();
    const s = this.profile.data.settings;
    const el = h('div', 'by-modal g-modal g-settings');
    const range = (k: keyof Settings, label: string, min: number, max: number, step: number, tip = ''): string => `
      <label class="g-set__row" data-row="${k}"${tip ? ` data-tip="${esc(tip)}"` : ''}><span>${label}</span><input class="by-range" type="range" min="${min}" max="${max}" step="${step}" value="${s[k] as number}" data-k="${k}"/><span class="g-set__val by-num" data-v="${k}">${fmtValue(k, s[k] as number)}</span></label>`;
    const toggle = (k: keyof Settings, label: string, tip: string): string => `
      <label class="g-set__row by-toggle" data-tip="${esc(tip)}"><span>${label}</span><span class="g-grow"></span><input type="checkbox" data-k="${k}" ${s[k] ? 'checked' : ''}/><span class="by-toggle__track"></span></label>`;
    el.innerHTML = `
      <div class="by-modal__box g-modal__box g-set">
        <div class="by-modal__title by-panel__title">Settings</div>
        <div class="g-set__group by-sub">Controls</div>
        ${aimSectionHtml(s, pointerLockKind())}
        ${padSectionHtml(s.pad, standardPadConnected())}
        ${bindingsSectionHtml(s)}
        <div class="g-set__group by-sub">Sound</div>
        ${range('masterVolume', 'Master volume', 0, 1, 0.05)}
        ${range('sfxVolume', 'Effects volume', 0, 1, 0.05)}
        ${range('musicVolume', 'Music volume', 0, 1, 0.05)}
        ${range('uiVolume', 'Menu sounds', 0, 1, 0.05)}
        ${toggle('monoAudio', 'Mono audio', 'Every sound in both ears at the same level (for one ear or one earbud); sounds behind you still sound darker')}
        <label class="g-set__row" data-row="backgroundSound" data-tip="When the game's tab is hidden or another window has the focus"><span>Sound in the background</span><select class="by-select" data-k="backgroundSound" aria-label="Sound in the background">${BACKGROUND_SOUNDS.map((b) => `<option value="${b}" ${s.backgroundSound === b ? 'selected' : ''}>${BACKGROUND_SOUND_LABELS[b]}</option>`).join('')}</select></label>
        <div class="g-set__group by-sub">Graphics</div>
        <div data-sec="graphics">${this.graphicsHtml(false)}</div>
        <div class="g-set__group by-sub">Display</div>
        ${range('uiSize', 'UI size', UI_SIZE_MIN, UI_SIZE_MAX, 0.05)}
        ${range('fov', 'Field of view', FOV_MIN, FOV_MAX, 1, 'Horizontal angle of the battle view on a 16:9 screen. Wider shows more around your robot and makes it smaller; it changes only the framing, never where your shots go')}
        ${range('brightness', 'Brightness', BRIGHTNESS_MIN, BRIGHTNESS_MAX, 0.05, 'Brightens or darkens the 3D image on top of every map\'s own look')}
        <div class="g-set__row g-set__calib-row" data-row="calib"><span class="by-sub">Set it so the logo is barely visible</span><span class="g-set__calib" data-calib aria-hidden="true" style="filter: brightness(${exposureScale(s.brightness)})"><span>BOLTYARD</span></span></div>
        ${toggle('vignette', 'Vignette', 'The darkening toward the corners of the 3D image')}
        <label class="g-set__row" data-row="frameCap" data-tip="Saves power and heat on a laptop. The limit is the display rate divided by a whole number, never above it: 60 on a 144 Hz screen gives 48"><span>Frame-rate limit</span><select class="by-select" data-k="frameCap" aria-label="Frame-rate limit">${FRAME_CAPS.map((c) => `<option value="${c.value}" ${s.frameCap === c.value ? 'selected' : ''}>${c.label}</option>`).join('')}</select></label>
        ${toggle('damageNumbers', 'Floating damage numbers', 'Show damage numbers over robots you hit')}
        ${toggle('perfOverlay', 'Performance overlay', 'Frame rate, frame time, quality level and GPU in a corner (with a Copy button for reports)')}
        ${toggle('netOverlay', 'Network readout', 'In online battles: ping, how often the server corrected your robot and whether the connection stalled, in a corner')}
        ${accessSectionHtml(s.access)}
        ${toggle('soundCues', 'Show sound cues', 'Icons round the crosshair for gunfire, explosions, movement and devices you can hear, with an arrow when the sound is above or below you')}
        <div class="g-set__group by-sub">Online</div>
        <label class="g-set__row" data-row="chat" data-tip="Lobby and battle chat from other players: all of it, only your team's, or none (your pings and system lines still show)"><span>Chat</span><select class="by-select" data-k="chat" aria-label="Chat">${CHAT_MODES.map((m) => `<option value="${m}" ${s.chat === m ? 'selected' : ''}>${CHAT_MODE_LABELS[m]}</option>`).join('')}</select></label>
        ${s.muted.length + s.blocked.length ? `<div class="g-set__row" data-row="muted"><span>Muted or blocked: ${s.muted.length + s.blocked.length}</span><span class="g-grow"></span><button class="by-btn by-btn--sm" data-m="unmute">Unmute all</button></div>` : ''}
        <div class="by-modal__actions g-modal__actions">
          ${this.onReset ? '<button class="by-btn by-btn--danger by-btn--sm" data-m="reset">Reset profile…</button>' : ''}
          ${this.bootcamp?.available() ? '<button class="by-btn by-btn--sm" data-m="bootcamp" data-tip="The guided first steps in the Test Yard, about 3 minutes">Boot camp</button>' : ''}
          <span class="g-grow"></span>
          <button class="by-btn by-btn--primary" data-m="close">Done</button>
        </div>
        <div class="by-sub g-legal g-set__legal">${legalLinksHtml()}</div>
      </div>`;
    el.addEventListener('input', (e) => this.onInput(e));
    el.addEventListener('change', (e) => this.onInput(e));
    el.addEventListener('click', (e) => {
      const m = (e.target as HTMLElement).closest<HTMLElement>('[data-m]')?.dataset.m;
      if (m === 'close' || e.target === el) this.close();
      if (m === 'reset') this.onReset?.();
      if (m === 'bindings') {
        // the rows that name keys (Accessibility, controller sprint) are redrawn when it closes
        this.bindingsPanel ??= new BindingsPanel(this.parent, this.profile, this.onApply, () => this.redraw());
        this.bindingsPanel.open();
      }
      if (m === 'gfx-reset') {
        this.profile.data.settings.graphics = {};
        this.commitGraphics();
      }
      if (m === 'bootcamp') {
        this.close();
        this.bootcamp?.start();
      }
      if (m === 'unmute') {
        // Issue #38: everyone muted or blocked on this device is shown again.
        Object.assign(this.profile.data.settings, { muted: [], blocked: [] });
        this.profile.commit();
        this.onApply(this.profile.data.settings);
        this.open();
      }
    });
    this.parent.appendChild(el);
    this.el = el;
  }

  private onInput(e: Event): void {
    // Issue #61: the Accessibility section's own controls (ui/settings/accessSection.ts)
    // Issue #60: the controller rows (ui/settings/padSection.ts); issue #67: the mouse rows (aimSection.ts); #66: bindings
    const st = this.profile.data.settings;
    if (readAccessInput(e.target, st.access, this.el) || readPadInput(e.target, st.pad, this.el) || readBindingsInput(e.target, st) || readAimInput(e, st, this.el)) {
      this.profile.commit();
      this.onApply(this.profile.data.settings);
      return;
    }
    const t = e.target as HTMLInputElement | HTMLSelectElement;
    if (t instanceof HTMLSelectElement && (t.dataset.g || t.dataset.k === 'quality')) {
      // a select fires 'input' and then 'change'; the section is redrawn once, on 'change'
      if (e.type === 'change') this.onGraphics(t);
      return;
    }
    const k = t.dataset.k as keyof Settings | undefined;
    if (!k) return;
    const s = this.profile.data.settings as unknown as Record<string, unknown>;
    if (t instanceof HTMLInputElement && t.type === 'checkbox') s[k] = t.checked;
    else if (t instanceof HTMLInputElement) {
      s[k] = Number(t.value);
      const v = this.el?.querySelector(`[data-v="${k}"]`);
      if (v) v.textContent = fmtValue(k, Number(t.value));
      if (k === 'brightness') this.el?.querySelector<HTMLElement>('[data-calib]')?.style.setProperty('filter', `brightness(${exposureScale(Number(t.value))})`);
    } else s[k] = t.value;
    this.profile.commit();
    // Rescaling the UI while the slider is being dragged would move the slider under the
    // pointer: apply the UI size when it is released.
    if (k === 'uiSize' && e.type === 'input') return;
    this.onApply(this.profile.data.settings);
  }

  /** Draw the panel again where it was (scroll position, the Bindings button focused). */
  private redraw(): void {
    if (!this.el) return;
    const box = this.el.querySelector<HTMLElement>('.g-set');
    const top = box?.scrollTop ?? 0;
    const panel = this.bindingsPanel;
    this.bindingsPanel = null; // open() closes it; it is closed already
    this.open();
    this.bindingsPanel = panel;
    const again = this.el?.querySelector<HTMLElement>('.g-set');
    if (again) again.scrollTop = top;
    this.el?.querySelector<HTMLElement>('[data-m="bindings"]')?.focus();
  }

  /** The preset select (a preset clears every override) or one Advanced setting (makes it Custom). */
  private onGraphics(t: HTMLSelectElement): void {
    const s = this.profile.data.settings;
    if (t.dataset.g) {
      s.graphics = { ...s.graphics, [t.dataset.g]: t.value };
    } else {
      if (!isQualitySetting(t.value)) return; // "Custom (based on …)" is shown, not chosen
      s.quality = t.value;
      s.graphics = {};
    }
    this.commitGraphics();
  }

  close(): void {
    this.el?.remove();
    this.el = null;
    // after the panel is gone, so the bindings panel's close does not redraw it
    this.bindingsPanel?.close();
  }
}
