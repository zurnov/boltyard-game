// Callouts on the HUD (middle-click team pings, shared/callouts.ts): a marker in the world at
// each callout — icon, label and distance, drawn over walls, held at the screen edge with an
// arrow when off-screen — and a mark on the radar (held on its rim when out of range). Callouts
// arrive through the match driver (offline and online alike); this layer keeps them on the
// shared CalloutBoard (its cap and lifetime) on the HUD's own clock and fades them out.

import type * as THREE from 'three';
import { CALLOUT_LIFETIME, CalloutBoard, type Callout, type CalloutKind } from '../../../shared/callouts';
import type { Vec3 } from '../../../shared/types';
import { icon } from './icons';
import { radarPlace } from './radar';
import './callouts.css';

/** Player-facing name of each kind ("<pilot> pinged Ammo"). */
export const CALLOUT_LABEL: Record<CalloutKind, string> = {
  here: 'Here',
  enemy: 'Enemy',
  danger: 'Danger',
  objective: 'Objective',
  ammo: 'Ammo',
  repair: 'Repair',
  energy: 'Energy',
  speed: 'Speed',
};

const COLOR: Record<CalloutKind, string> = {
  here: '#7ff0ff',
  enemy: '#ff5a47',
  danger: '#ff8a3c',
  objective: '#ffd257',
  ammo: '#ffb03a',
  repair: '#8cff6a',
  energy: '#7fd6ff',
  speed: '#d2a8ff',
};

const SVG = (body: string): string => `<svg class="hud-ico" viewBox="0 0 64 64" aria-hidden="true">${body}</svg>`;
const INK = 'stroke="#1a1410" stroke-width="4" stroke-linejoin="round" stroke-linecap="round"';
const GLYPH: Record<CalloutKind, string> = {
  // a map pin
  here: SVG(`<path d="M32 60C22 46 12 36 12 24a20 20 0 0 1 40 0c0 12-10 22-20 36z" fill="currentColor" ${INK}/><circle cx="32" cy="24" r="8" fill="#1a1410" opacity="0.55"/>`),
  // a reticle
  enemy: SVG(`<circle cx="32" cy="32" r="20" fill="none" stroke="#1a1410" stroke-width="12"/><circle cx="32" cy="32" r="20" fill="none" stroke="currentColor" stroke-width="6"/><path d="M32 4v16M32 44v16M4 32h16M44 32h16" stroke="#1a1410" stroke-width="10" stroke-linecap="round"/><path d="M32 6v12M32 46v12M6 32h12M46 32h12" stroke="currentColor" stroke-width="5" stroke-linecap="round"/><circle cx="32" cy="32" r="5" fill="currentColor" ${INK}/>`),
  // a warning sign
  danger: SVG(`<path d="M32 6 60 56H4z" fill="currentColor" ${INK}/><path d="M32 22v16" stroke="#1a1410" stroke-width="7" stroke-linecap="round"/><circle cx="32" cy="47" r="4" fill="#1a1410"/>`),
  // a pennant
  objective: SVG(`<path d="M16 6v54" stroke="#1a1410" stroke-width="9" stroke-linecap="round"/><path d="M16 6v54" stroke="currentColor" stroke-width="4" stroke-linecap="round"/><path d="M18 8h34l-8 12 8 12H18z" fill="currentColor" ${INK}/>`),
  ammo: icon('ammo'),
  repair: icon('repair'),
  energy: icon('energy'),
  speed: icon('speed'),
};

/** Last second of a callout's life: it fades out. */
const FADE = 1;
/** Opacity of a callout `age` seconds old: 1, then down to 0 over its last FADE seconds. */
function fadeAt(age: number): number {
  return Math.max(0, Math.min(1, (CALLOUT_LIFETIME - age) / FADE));
}
/** Marker height above the callout point (m); on a robot it clears the nameplate over its head. */
const LIFT = 1.1;
const LIFT_ROBOT = 2.4;

interface Marker {
  el: HTMLDivElement;
  label: HTMLDivElement;
  arrow: HTMLDivElement;
  /** Frame it was last placed in (hidden when not placed this frame). */
  frame: number;
  /** What its DOM shows now, so a frame writes only what changed. */
  dist: number;
  edge: boolean;
  shown: boolean;
}

export class CalloutLayer {
  readonly board = new CalloutBoard();
  private marks = new Map<number, Marker>();
  private now = 0;
  private frame = 0;
  /** Scratch: the marker's world anchor (reused every frame). */
  private readonly anchor: Vec3 = [0, 0, 0];

  constructor(
    private readonly parent: HTMLElement,
    private readonly project: (cam: THREE.Camera, p: Vec3) => { x: number; y: number; behind: boolean },
  ) {}

  /** Show a callout (accepted by the rules). */
  add(c: Callout): void {
    this.board.receive(c, this.now);
  }

  /**
   * Per frame: age the callouts and place their markers. `viewer` is where distances are
   * measured from (the robot the player follows), `scale` the HUD scale, `now` the HUD's clock
   * (s). With no callouts up this does no work and allocates nothing.
   */
  update(cam: THREE.Camera | undefined, viewer: Vec3 | null, scale: number, now: number): void {
    this.now = now;
    this.board.step(now);
    if (this.board.callouts.length === 0 && this.marks.size === 0) return;
    const frame = ++this.frame;
    if (cam && viewer) {
      const W = window.innerWidth;
      const H = window.innerHeight;
      const top = 110 * scale;
      const bottom = 180 * scale;
      const side = 40 * scale;
      const anchor = this.anchor;
      for (const c of this.board.callouts) {
        const m = this.marker(c);
        m.frame = frame;
        anchor[0] = c.pos[0];
        anchor[1] = c.pos[1] + (c.kind === 'enemy' ? LIFT_ROBOT : LIFT);
        anchor[2] = c.pos[2];
        const p = this.project(cam, anchor);
        const edge = p.behind || p.x < side || p.x > W - side || p.y < top || p.y > H - bottom;
        let x = p.x;
        let y = p.y;
        if (edge) {
          // the direction, projected onto the border of the usable screen (behind = lower half)
          const cx = W / 2;
          const cy = H / 2;
          const dx = x - cx;
          let dy = y - cy;
          // Hud.project mirrors points behind the camera; keep those on the lower edge (as the objective markers do)
          if (p.behind && dy < 0) dy = Math.abs(dy) + 1;
          const sx = (W / 2 - side) / Math.max(1e-3, Math.abs(dx));
          const sy = dy < 0 ? (cy - top) / Math.max(1e-3, -dy) : (H - bottom - cy) / Math.max(1e-3, dy);
          const k = Math.min(sx, sy);
          x = cx + dx * k;
          y = cy + dy * k;
          m.arrow.style.transform = `rotate(${(Math.atan2(dy, dx) + Math.PI / 2).toFixed(2)}rad) translateY(-${Math.round(22 * scale)}px)`;
        }
        if (edge !== m.edge) {
          m.edge = edge;
          m.el.classList.toggle('edge', edge);
        }
        const dist = Math.round(Math.hypot(c.pos[0] - viewer[0], c.pos[1] - viewer[1], c.pos[2] - viewer[2]));
        if (dist !== m.dist) {
          m.dist = dist;
          m.label.textContent = `${CALLOUT_LABEL[c.kind].toUpperCase()} · ${dist} m`;
        }
        // over the crosshair it steps back (as objective markers do) so it never hides what the player aims at
        const overCrosshair = !edge && Math.hypot(x - W / 2, y - H / 2) < 60 * scale;
        if (!m.shown) {
          m.shown = true;
          m.el.style.display = 'flex';
        }
        m.el.style.opacity = (fadeAt(now - c.at) * (overCrosshair ? 0.45 : 1)).toFixed(2);
        m.el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -100%)`;
      }
    }
    for (const [id, m] of this.marks) {
      if (m.frame === frame) continue;
      if (!this.board.callouts.some((c) => c.id === id)) {
        m.el.remove();
        this.marks.delete(id);
      } else if (m.shown) {
        m.shown = false;
        m.el.style.display = 'none';
      }
    }
  }

  /** Radar marks (called by Hud.drawRadar with the radar's frame). */
  drawRadar(ctx: CanvasRenderingContext2D, viewer: Vec3, yaw: number, range: number, size: number): void {
    if (this.board.callouts.length === 0) return;
    for (const c of this.board.callouts) {
      const { x, y, atRim } = radarPlace(viewer, yaw, c.pos, range, size);
      const age = this.now - c.at;
      const a = fadeAt(age);
      ctx.globalAlpha = a;
      // a ring that pulses outward for its first second, then a steady ring with a dot
      if (age < 1) {
        ctx.strokeStyle = COLOR[c.kind];
        ctx.lineWidth = 3;
        ctx.globalAlpha = a * (1 - age);
        ctx.beginPath();
        ctx.arc(x, y, 10 + age * 22, 0, Math.PI * 2);
        ctx.stroke();
        ctx.globalAlpha = a;
      }
      ctx.lineWidth = 6;
      ctx.strokeStyle = '#0b0d12';
      ctx.beginPath();
      ctx.arc(x, y, atRim ? 8 : 11, 0, Math.PI * 2);
      ctx.stroke();
      ctx.lineWidth = 3.5;
      ctx.strokeStyle = COLOR[c.kind];
      ctx.stroke();
      if (!atRim) {
        ctx.fillStyle = COLOR[c.kind];
        ctx.beginPath();
        ctx.arc(x, y, 4, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
  }

  private marker(c: Callout): Marker {
    let m = this.marks.get(c.id);
    if (m) return m;
    const e = document.createElement('div');
    e.className = `co co-${c.kind}`;
    e.style.setProperty('--cc', COLOR[c.kind]);
    e.innerHTML = `<div class="co-i">${GLYPH[c.kind]}<div class="co-a"></div></div><div class="co-d"></div>`;
    this.parent.appendChild(e);
    m = { el: e, label: e.querySelector<HTMLDivElement>('.co-d')!, arrow: e.querySelector<HTMLDivElement>('.co-a')!, frame: 0, dist: -1, edge: false, shown: false };
    this.marks.set(c.id, m);
    return m;
  }
}
