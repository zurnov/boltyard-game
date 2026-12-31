// Perf overlay (Stage 10): a small readable panel for field reports — fps, frame pacing (paced
// rate and display refresh), frame time (avg and
// worst over the last 5 s), GPU / CPU time, quality level and who chose it, render scale and
// resolution, draw calls, triangles and the WebGL renderer string. "Copy" puts the same data
// plus the window size, the device guess, the benchmark result and the browser on the
// clipboard as text. Shown with ?perf=1 or Settings → Performance overlay.
// It follows the UI scale (zoom: var(--by-ui-scale)) and never takes pointer events except on
// its button.

import './perf.css';

export interface PerfReport {
  fps: number;
  frameAvgMs: number;
  frameWorstMs: number;
  /** Issue #155: spread and 95th percentile of the frame intervals, and the frames that missed their vsync (last 5 s). */
  frameSdMs: number;
  frameP95Ms: number;
  lateFrames: number;
  gpuMs: number | null;
  cpuMs: number;
  tier: string;
  mode: string;
  scale: number;
  dynres: boolean;
  pixelRatio: number;
  buffer: [number, number];
  window: [number, number, number];
  calls: number;
  triangles: number;
  renderer: string;
  guess: string;
  bench: string;
  state: string;
  /** Issue #75: what dynamic resolution and the pacing aim for, e.g. "60 fps (16.7 ms)". */
  target: string;
  /** Issue #75: the player's fixed render scale (fraction; above 1 supersamples). */
  fixedScale: number;
  /** Frame pacing on this display, e.g. "60 fps (paced, 120 Hz display)". */
  pace: string;
}

const cap = (s: string): string => s[0]!.toUpperCase() + s.slice(1);

/** The report as plain text lines (overlay rows and the clipboard). */
export function reportLines(r: PerfReport): [string, string][] {
  return [
    ['FPS', `${r.fps}`],
    ['Pacing', r.pace],
    ['Target', r.target],
    ['Frame', `${r.frameAvgMs.toFixed(1)} ± ${r.frameSdMs.toFixed(1)} ms · p95 ${r.frameP95Ms.toFixed(1)} · ${r.frameWorstMs.toFixed(1)} worst · ${r.lateFrames} late (5 s)`],
    ['GPU / CPU', `${r.gpuMs === null ? 'n/a' : `${r.gpuMs.toFixed(1)} ms`} / ${r.cpuMs.toFixed(1)} ms`],
    ['Quality', `${cap(r.tier)} — ${r.mode}`],
    ['Scale', `${Math.round(r.scale * 100)}%${r.dynres ? '' : ' (fixed)'}${Math.abs(r.fixedScale - 1) > 1e-6 ? ` of ${Math.round(r.fixedScale * 100)}% render scale` : ''} · ${r.buffer[0]}×${r.buffer[1]} @${r.pixelRatio.toFixed(2)}`],
    ['Window', `${r.window[0]}×${r.window[1]} @${r.window[2]}x`],
    ['Draws', `${r.calls} calls · ${(r.triangles / 1000).toFixed(0)}k tris`],
    ['GPU', r.renderer],
    ['Guess', r.guess],
    ['Bench', r.bench],
  ];
}

export function reportText(r: PerfReport): string {
  const head = `BOLTYARD perf — ${new Date().toISOString()} — ${r.state}`;
  return [head, ...reportLines(r).map(([k, v]) => `${k}: ${v}`), `UA: ${navigator.userAgent}`].join('\n');
}

export class PerfOverlay {
  private readonly el: HTMLElement;
  private readonly body: HTMLElement;
  private readonly fpsEl: HTMLElement;
  private next = 0;

  constructor(
    parent: HTMLElement,
    private readonly read: () => PerfReport,
  ) {
    this.el = document.createElement('div');
    this.el.className = 'perf-ov';
    this.el.innerHTML = `<div class="perf-ov__head"><span class="perf-ov__fps"></span><span class="perf-ov__title">Perf</span><button class="perf-ov__copy" type="button">Copy</button></div><div class="perf-ov__body"></div>`;
    this.body = this.el.querySelector('.perf-ov__body')!;
    this.fpsEl = this.el.querySelector('.perf-ov__fps')!;
    const btn = this.el.querySelector<HTMLButtonElement>('.perf-ov__copy')!;
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      void copyText(reportText(this.read())).then((ok) => {
        btn.textContent = ok ? 'Copied' : 'Copy failed';
        window.setTimeout(() => (btn.textContent = 'Copy'), 1400);
      });
    });
    parent.appendChild(this.el);
    this.render();
  }

  /** Called every frame; redraws 4× a second. */
  tick(now: number): void {
    if (now < this.next) return;
    this.next = now + 250;
    this.render();
  }

  private render(): void {
    const r = this.read();
    const level = r.fps >= 55 ? 'good' : r.fps >= 40 ? 'warn' : 'bad';
    this.fpsEl.textContent = `${r.fps} fps`;
    this.fpsEl.dataset.level = level;
    // compact on screen (the copied text has every line: window, device guess, benchmark)
    this.body.innerHTML = reportLines(r)
      .filter(([k]) => k !== 'FPS' && k !== 'Window' && k !== 'Guess' && k !== 'Bench')
      .map(([k, v]) => `<div class="perf-ov__row"><span class="perf-ov__k">${k}</span><span class="perf-ov__v">${escapeHtml(v)}</span></div>`)
      .join('');
  }

  dispose(): void {
    this.el.remove();
  }
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // no clipboard permission (http on the LAN): fall back to a selected textarea
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.cssText = 'position:fixed;left:-9999px;top:0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

/** A short unobtrusive notice at the top of the screen (the Auto step-down during play). */
export function showPerfNotice(parent: HTMLElement, msg: string, ms = 4000): void {
  parent.querySelector('.perf-notice')?.remove();
  const el = document.createElement('div');
  el.className = 'perf-notice';
  el.textContent = msg;
  parent.appendChild(el);
  window.setTimeout(() => el.classList.add('is-out'), ms);
  window.setTimeout(() => el.remove(), ms + 400);
}
