// Sound cues on screen (issue #63): a ring of small icons around the crosshair, one per sound
// that can be heard (soundCues.ts has the rules). A fixed pool of DOM elements; each frame only
// transform, opacity and class are written, and only when they change, from string tables built
// once — no allocation per frame. Created by the HUD only while "Show sound cues" is on.

import { icon } from './icons';
import { CueRing, type CueKind } from './soundCues';

/** Icons on the ring at once. */
const POOL = 10;

/** Transform per whole degree (index 0..359): round the ring, the icon kept upright. */
let TRANSFORM_BY_DEG: string[] | null = null;
function rot(deg: number): string {
  if (!TRANSFORM_BY_DEG) {
    TRANSFORM_BY_DEG = [];
    for (let i = 0; i < 360; i++) TRANSFORM_BY_DEG.push(`rotate(${i}deg) translateY(calc(var(--scue-r) * -1)) rotate(${-i}deg)`);
  }
  return TRANSFORM_BY_DEG[((deg % 360) + 360) % 360]!;
}
/** Opacity in steps of 0.05 (index 0..20). */
const OPACITY_STEP = Array.from({ length: 21 }, (_, i) => String(i / 20));
/** Class per kind, then by above / below arrow (index vert + 1: below, level, above). */
const classes = (k: CueKind): string[] => [`scue-i scue-${k} scue-down`, `scue-i scue-${k}`, `scue-i scue-${k} scue-up`];
const CLASS_BY_KIND: Record<CueKind, string[]> = { gun: classes('gun'), explosion: classes('explosion'), move: classes('move'), device: classes('device') };

interface CueEl {
  el: HTMLDivElement;
  ico: HTMLSpanElement;
  shown: boolean;
  icon: string;
  cls: string;
  deg: number;
  op: number;
}

export class SoundCueLayer {
  readonly root: HTMLDivElement;
  private ring = new CueRing(POOL);
  private els: CueEl[] = [];

  constructor(parent: HTMLElement) {
    this.root = document.createElement('div');
    this.root.className = 'scue';
    this.root.setAttribute('aria-hidden', 'true');
    for (let i = 0; i < POOL; i++) {
      const el = document.createElement('div');
      el.className = 'scue-i';
      el.style.display = 'none';
      const ico = document.createElement('span');
      ico.className = 'scue-ico';
      el.appendChild(ico);
      const arrow = document.createElement('b');
      arrow.className = 'scue-v';
      el.appendChild(arrow);
      this.root.appendChild(el);
      this.els.push({ el, ico, shown: false, icon: '', cls: '', deg: -1, op: -1 });
    }
    parent.appendChild(this.root);
  }

  /** A positional sound was heard (audio/Sfx.ts PositionalSink). */
  push(name: string, category: string, x: number, y: number, z: number, gain: number): void {
    this.ring.push(name, category, x, y, z, gain);
  }

  /** Ages and draws the cues for a listener at (lx, ly, lz) facing along unit (fx, fz). */
  update(dt: number, lx: number, ly: number, lz: number, fx: number, fz: number): void {
    this.ring.update(dt, lx, ly, lz, fx, fz);
    const cues = this.ring.cues;
    for (let i = 0; i < POOL; i++) {
      const c = cues[i]!;
      const e = this.els[i]!;
      const op = c.visible ? Math.round(c.opacity * 20) : 0;
      if (op <= 0) {
        if (e.shown) {
          e.el.style.display = 'none';
          e.shown = false;
        }
        continue;
      }
      if (!e.shown) {
        e.el.style.display = '';
        e.shown = true;
      }
      if (e.icon !== c.icon) {
        e.icon = c.icon;
        e.ico.innerHTML = icon(c.icon, 'scue-svg');
      }
      const cls = CLASS_BY_KIND[c.kind][c.vert + 1]!;
      if (e.cls !== cls) {
        e.cls = cls;
        e.el.className = cls;
      }
      const deg = Math.round((c.angle * 180) / Math.PI);
      if (e.deg !== deg) {
        e.deg = deg;
        e.el.style.transform = rot(deg);
      }
      if (e.op !== op) {
        e.op = op;
        e.el.style.opacity = OPACITY_STEP[op]!;
      }
    }
  }

  /** Hides every cue (e.g. no camera this frame); they keep ageing, so none comes back stale. */
  hide(dt: number): void {
    this.ring.update(dt, 0, 0, 0, 0, 1);
    for (const e of this.els) {
      if (!e.shown) continue;
      e.el.style.display = 'none';
      e.shown = false;
    }
  }

  dispose(): void {
    this.root.remove();
  }
}
