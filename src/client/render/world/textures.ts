// Procedural painted textures for world surfaces, drawn on canvases at load (no image files).
//
// Surface textures are DATA textures with three channels, combined in the world shader:
//   R = brightness detail (brush strokes, panel lines, rivets, grain)
//   G = paint mask (1 = painted in the material colour, 0 = bare metal showing through:
//       chipped edges, scratches)
//   B = grime (dark dirt in creases and along seams)
// The material colour comes from the map palette, so every map / unknown tag still works.
// Decal atlases (floor markings, stains, signs) are ordinary sRGB RGBA textures.

import * as THREE from 'three';
import { currentQuality } from './quality';

export type SurfaceStyle =
  | 'plate'
  | 'tile'
  | 'brick'
  | 'panel'
  | 'wood'
  | 'grate'
  | 'stripe'
  | 'ice'
  | 'snow'
  | 'rock'
  | 'pad'
  | 'paint'
  | 'concrete'
  | 'container'
  // The Gulch (the canyon theme uses them): banded sandstone, wind-rippled loose sand, packed dirt
  | 'strata'
  | 'sand'
  | 'dirt'
  // Stage 11 (the old suburb map; the town theme uses them): lawn, roof shingles, leafy hedge
  | 'grass'
  | 'shingle'
  | 'leaves'
  // Stage 12 blockout: flat measuring grid (1 m lines, 4 m major lines, 2 m checker)
  | 'grid';

/** Small deterministic RNG (mulberry32) so textures and dressing are stable per map. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

class Layer {
  readonly c: HTMLCanvasElement;
  readonly g: CanvasRenderingContext2D;
  constructor(
    readonly n: number,
    fill: number,
  ) {
    this.c = document.createElement('canvas');
    this.c.width = this.c.height = n;
    this.g = this.c.getContext('2d', { willReadFrequently: true })!;
    this.fill(fill);
  }
  fill(v: number): void {
    this.g.fillStyle = gray(v);
    this.g.fillRect(0, 0, this.n, this.n);
  }
  data(): Uint8ClampedArray {
    return this.g.getImageData(0, 0, this.n, this.n).data;
  }
}

function gray(v: number, a = 1): string {
  const x = Math.round(Math.max(0, Math.min(1, v)) * 255);
  return `rgba(${x},${x},${x},${a})`;
}

/** Wraps drawing at the tile edges so textures tile seamlessly. */
function wrapped(n: number, x: number, y: number, r: number, fn: (x: number, y: number) => void): void {
  for (const dx of [0, -n, n]) for (const dy of [0, -n, n]) if (x + dx > -r && x + dx < n + r && y + dy > -r && y + dy < n + r) fn(x + dx, y + dy);
}

/** Painterly brush strokes: soft elongated dabs of slightly different value. */
function strokes(L: Layer, R: () => number, count: number, base: number, spread: number, len: number, angle = 0, angleJitter = 0.4): void {
  const g = L.g;
  const n = L.n;
  for (let i = 0; i < count; i++) {
    const x = R() * n;
    const y = R() * n;
    const w = (0.3 + R()) * len * n;
    const h = w * (0.12 + R() * 0.15);
    const a = angle + (R() - 0.5) * angleJitter;
    const v = base + (R() - 0.5) * spread;
    wrapped(n, x, y, w, (px, py) => {
      g.save();
      g.translate(px, py);
      g.rotate(a);
      g.fillStyle = gray(v, 0.18 + R() * 0.2);
      g.beginPath();
      g.ellipse(0, 0, w / 2, h / 2, 0, 0, Math.PI * 2);
      g.fill();
      g.restore();
    });
  }
}

/** Blotchy spots (grime, chips, frost). */
function blotches(L: Layer, R: () => number, count: number, v: number, size: number, alpha: number): void {
  const g = L.g;
  const n = L.n;
  for (let i = 0; i < count; i++) {
    const x = R() * n;
    const y = R() * n;
    const r = (0.2 + R()) * size * n;
    wrapped(n, x, y, r, (px, py) => {
      const grad = g.createRadialGradient(px, py, 0, px, py, r);
      grad.addColorStop(0, gray(v, alpha));
      grad.addColorStop(1, gray(v, 0));
      g.fillStyle = grad;
      g.fillRect(px - r, py - r, r * 2, r * 2);
    });
  }
}

/** Hard little chips (for the paint mask). */
function chips(L: Layer, R: () => number, count: number, size: number, v = 0): void {
  const g = L.g;
  const n = L.n;
  g.fillStyle = gray(v);
  for (let i = 0; i < count; i++) {
    const x = R() * n;
    const y = R() * n;
    const r = (0.3 + R()) * size * n;
    wrapped(n, x, y, r * 2, (px, py) => {
      g.beginPath();
      const k = 5 + Math.floor(R() * 4);
      for (let j = 0; j < k; j++) {
        const a = (j / k) * Math.PI * 2;
        const rr = r * (0.5 + R() * 0.8);
        if (j === 0) g.moveTo(px + Math.cos(a) * rr, py + Math.sin(a) * rr);
        else g.lineTo(px + Math.cos(a) * rr, py + Math.sin(a) * rr);
      }
      g.closePath();
      g.fill();
    });
  }
}

function line(L: Layer, x0: number, y0: number, x1: number, y1: number, w: number, v: number, a = 1): void {
  const g = L.g;
  g.strokeStyle = gray(v, a);
  g.lineWidth = w;
  g.beginPath();
  g.moveTo(x0, y0);
  g.lineTo(x1, y1);
  g.stroke();
}

function rivet(L: Layer, x: number, y: number, r: number): void {
  const g = L.g;
  const grad = g.createRadialGradient(x - r * 0.3, y - r * 0.3, 0, x, y, r);
  grad.addColorStop(0, gray(1));
  grad.addColorStop(0.6, gray(0.75));
  grad.addColorStop(1, gray(0.3));
  g.fillStyle = grad;
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.fill();
}

/** Bevelled panel grid: seams dark in R and grime, light bevel highlight on one side. */
function panelGrid(R: Layer, G: Layer, B: Layer, cols: number, rows: number, seam: number, offsetRows = false): void {
  const n = R.n;
  const cw = n / cols;
  const rh = n / rows;
  for (let j = 0; j < rows; j++) {
    const off = offsetRows && j % 2 ? cw / 2 : 0;
    for (let i = -1; i <= cols; i++) {
      const x = i * cw + off;
      const y = j * rh;
      line(R, x, y, x, y + rh, seam, 0.25);
      line(R, x + seam, y, x + seam, y + rh, seam * 0.6, 0.95, 0.6);
      line(B, x, y, x, y + rh, seam * 3, 0.55, 0.5);
      line(G, x, y, x, y + rh, seam * 0.8, 0.0, 0.5);
    }
    line(R, 0, j * rh, n, j * rh, seam, 0.25);
    line(R, 0, j * rh + seam, n, j * rh + seam, seam * 0.6, 0.95, 0.6);
    line(B, 0, j * rh, n, j * rh, seam * 3, 0.55, 0.5);
    line(G, 0, j * rh, n, j * rh, seam * 0.8, 0, 0.5);
  }
}

function paintSurface(style: SurfaceStyle, n: number, R: () => number): [Layer, Layer, Layer] {
  const lr = new Layer(n, 0.78);
  const lg = new Layer(n, 1);
  const lb = new Layer(n, 0);
  const s = n / 512;
  switch (style) {
    case 'plate': {
      strokes(lr, R, 260, 0.78, 0.3, 0.22);
      panelGrid(lr, lg, lb, 2, 2, 3 * s);
      const m = 14 * s;
      for (const cx of [0, n / 2])
        for (const cy of [0, n / 2])
          for (const ox of [m, n / 2 - m]) for (const oy of [m, n / 2 - m]) rivet(lr, cx + ox, cy + oy, 4.5 * s);
      chips(lg, R, 14, 0.02);
      blotches(lb, R, 26, 0.6, 0.12, 0.35);
      for (let i = 0; i < 26; i++) {
        const x = R() * n;
        const y = R() * n;
        line(lg, x, y, x + (R() - 0.5) * 60 * s, y + (R() - 0.5) * 20 * s, 1.5 * s, 0.1, 0.7);
      }
      break;
    }
    case 'tile':
    case 'concrete': {
      strokes(lr, R, 320, 0.8, 0.28, 0.18, 0, 3);
      blotches(lr, R, 30, 0.62, 0.1, 0.3);
      if (style === 'tile') panelGrid(lr, lg, lb, 4, 4, 2.5 * s);
      else {
        line(lr, 0, n / 2, n, n / 2, 2 * s, 0.4, 0.6);
        line(lr, n / 2, 0, n / 2, n, 2 * s, 0.4, 0.6);
      }
      for (let i = 0; i < 6; i++) {
        let x = R() * n;
        let y = R() * n;
        for (let k = 0; k < 6; k++) {
          const nx = x + (R() - 0.5) * 50 * s;
          const ny = y + (R() - 0.5) * 50 * s;
          line(lr, x, y, nx, ny, 1.4 * s, 0.35, 0.8);
          x = nx;
          y = ny;
        }
      }
      blotches(lb, R, 30, 0.7, 0.1, 0.3);
      lg.fill(1);
      break;
    }
    case 'brick': {
      lr.fill(0.72);
      const rows = 8;
      const cols = 4;
      const bh = n / rows;
      const bw = n / cols;
      for (let j = 0; j < rows; j++)
        for (let i = -1; i <= cols; i++) {
          const x = i * bw + (j % 2 ? bw / 2 : 0);
          const y = j * bh;
          lr.g.fillStyle = gray(0.68 + R() * 0.3);
          lr.g.fillRect(x + 3 * s, y + 3 * s, bw - 6 * s, bh - 6 * s);
          lr.g.fillStyle = gray(1, 0.25);
          lr.g.fillRect(x + 3 * s, y + 3 * s, bw - 6 * s, 3 * s);
          lb.g.fillStyle = gray(0.5, 0.6);
          lb.g.fillRect(x, y, bw, 3 * s);
          lb.g.fillRect(x, y, 3 * s, bh);
        }
      strokes(lr, R, 200, 0.8, 0.3, 0.1);
      chips(lr, R, 50, 0.01, 0.55);
      blotches(lb, R, 20, 0.7, 0.15, 0.25);
      break;
    }
    case 'panel':
    case 'container': {
      strokes(lr, R, 200, 0.8, 0.2, 0.3, Math.PI / 2, 0.1);
      const ribs = style === 'container' ? 10 : 4;
      for (let i = 0; i < ribs; i++) {
        const x = (i / ribs) * n;
        const w = n / ribs;
        const grad = lr.g.createLinearGradient(x, 0, x + w, 0);
        grad.addColorStop(0, gray(0.55, 0.5));
        grad.addColorStop(0.15, gray(1, 0.35));
        grad.addColorStop(0.5, gray(0.85, 0));
        grad.addColorStop(0.85, gray(0.6, 0.3));
        grad.addColorStop(1, gray(0.35, 0.6));
        lr.g.fillStyle = grad;
        lr.g.fillRect(x, 0, w, n);
      }
      if (style === 'panel') {
        line(lr, 0, n * 0.5, n, n * 0.5, 3 * s, 0.3);
        for (let i = 0; i < 8; i++) rivet(lr, (i + 0.5) * (n / 8), n * 0.5 + 8 * s, 3.5 * s);
      }
      chips(lg, R, 30, 0.014);
      blotches(lb, R, 18, 0.6, 0.14, 0.35);
      for (let i = 0; i < 30; i++) {
        const x = R() * n;
        const y = R() * n;
        line(lb, x, y, x + (R() - 0.5) * 6 * s, y + (20 + R() * 60) * s, 3 * s, 0.6, 0.35);
      }
      break;
    }
    case 'wood': {
      lr.fill(0.75);
      const planks = 4;
      const ph = n / planks;
      for (let j = 0; j < planks; j++) {
        lr.g.fillStyle = gray(0.66 + R() * 0.26);
        lr.g.fillRect(0, j * ph, n, ph);
        for (let k = 0; k < 18; k++) {
          const y = j * ph + R() * ph;
          line(lr, 0, y, n, y + (R() - 0.5) * 12 * s, (1 + R() * 2) * s, 0.5 + R() * 0.2, 0.35);
        }
        line(lr, 0, j * ph, n, j * ph, 4 * s, 0.2);
        line(lb, 0, j * ph, n, j * ph, 9 * s, 0.6, 0.6);
        for (let k = 0; k < 2; k++) {
          const x = R() * n;
          rivet(lr, x, j * ph + ph * 0.3, 3 * s);
          rivet(lr, x, j * ph + ph * 0.7, 3 * s);
        }
      }
      lg.fill(1);
      blotches(lb, R, 16, 0.6, 0.12, 0.3);
      break;
    }
    case 'grate': {
      lr.fill(0.7);
      const k = 8;
      const c = n / k;
      for (let j = 0; j < k; j++)
        for (let i = 0; i < k; i++) {
          const x = i * c + c / 2;
          const y = j * c + c / 2;
          lr.g.save();
          lr.g.translate(x, y);
          lr.g.rotate((i + j) % 2 ? Math.PI / 4 : -Math.PI / 4);
          lr.g.fillStyle = gray(0.98);
          lr.g.fillRect(-c * 0.32, -c * 0.07, c * 0.64, c * 0.14);
          lr.g.fillStyle = gray(0.45);
          lr.g.fillRect(-c * 0.32, c * 0.07, c * 0.64, c * 0.04);
          lr.g.restore();
        }
      panelGrid(lr, lg, lb, 1, 1, 4 * s);
      chips(lg, R, 40, 0.01);
      blotches(lb, R, 20, 0.6, 0.12, 0.35);
      break;
    }
    case 'stripe': {
      // Hazard stripes: alternating light/dark diagonal bands; dark bands are bare-ish.
      lr.fill(1);
      const bands = 4;
      for (let i = -bands; i < bands * 2; i++) {
        const x = (i / bands) * n;
        const poly = (v: number, L: Layer): void => {
          L.g.fillStyle = gray(v);
          L.g.beginPath();
          L.g.moveTo(x, 0);
          L.g.lineTo(x + n / bands / 2, 0);
          L.g.lineTo(x + n / bands / 2 + n, n);
          L.g.lineTo(x + n, n);
          L.g.closePath();
          L.g.fill();
        };
        poly(0.18, lr);
      }
      strokes(lr, R, 160, 0.9, 0.2, 0.2, Math.PI / 4, 0.2);
      chips(lg, R, 25, 0.016);
      blotches(lb, R, 16, 0.6, 0.15, 0.3);
      break;
    }
    case 'ice': {
      lr.fill(0.86);
      strokes(lr, R, 300, 0.9, 0.25, 0.3, 0.6, 0.5);
      for (let i = 0; i < 14; i++) {
        let x = R() * n;
        let y = R() * n;
        for (let k = 0; k < 8; k++) {
          const nx = x + (R() - 0.5) * 80 * s;
          const ny = y + (R() - 0.5) * 80 * s;
          line(lr, x, y, nx, ny, 1.5 * s, 1, 0.9);
          line(lr, x + 2 * s, y + 2 * s, nx + 2 * s, ny + 2 * s, 1.5 * s, 0.55, 0.5);
          x = nx;
          y = ny;
        }
      }
      lg.fill(1);
      blotches(lb, R, 10, 0.4, 0.15, 0.2);
      break;
    }
    case 'snow': {
      lr.fill(0.92);
      strokes(lr, R, 260, 0.92, 0.15, 0.25, 0, 3);
      blotches(lr, R, 40, 1, 0.08, 0.4);
      lg.fill(1);
      break;
    }
    case 'rock': {
      lr.fill(0.72);
      for (let j = 0; j < 7; j++) {
        const y = (j / 7) * n;
        lr.g.fillStyle = gray(0.6 + R() * 0.35);
        lr.g.beginPath();
        lr.g.moveTo(0, y);
        for (let x = 0; x <= n; x += 32 * s) lr.g.lineTo(x, y + (R() - 0.5) * 18 * s);
        lr.g.lineTo(n, y + n / 7);
        lr.g.lineTo(0, y + n / 7);
        lr.g.fill();
        line(lb, 0, y, n, y, 5 * s, 0.6, 0.5);
      }
      strokes(lr, R, 260, 0.75, 0.35, 0.15, 0, 1.2);
      chips(lr, R, 60, 0.015, 0.45);
      lg.fill(1);
      blotches(lb, R, 22, 0.6, 0.12, 0.3);
      break;
    }
    case 'strata': {
      // Sandstone beds: wavy horizontal bands of different value and thickness (constant world
      // height on vertical faces), fine cross-bedding, dark seams that weather into grooves.
      lr.fill(0.7);
      let y = 0;
      while (y < n) {
        const t = (4 + R() * 30) * s;
        const v = R() < 0.3 ? 0.95 + R() * 0.1 : 0.55 + R() * 0.32;
        lr.g.fillStyle = gray(v);
        lr.g.beginPath();
        lr.g.moveTo(0, y);
        const ph = R() * 6;
        for (let x = 0; x <= n; x += 16 * s) lr.g.lineTo(x, y + Math.sin(x / n * Math.PI * 2 * 2 + ph) * 3 * s);
        for (let x = n; x >= 0; x -= 16 * s) lr.g.lineTo(x, y + t + Math.sin(x / n * Math.PI * 2 * 2 + ph + 0.7) * 3 * s);
        lr.g.closePath();
        lr.g.fill();
        if (R() < 0.55) {
          line(lb, 0, y, n, y, (2 + R() * 4) * s, 0.75, 0.55);
          line(lr, 0, y + 1.5 * s, n, y + 1.5 * s, 1.2 * s, 0.32, 0.6);
        }
        // cross-bedding inside thick beds
        if (t > 18 * s) for (let k = 0; k < 6; k++) {
          const x0 = R() * n;
          line(lr, x0, y + 2 * s, x0 + (12 + R() * 30) * s, y + t - 2 * s, 1 * s, v - 0.12, 0.35);
        }
        y += t;
      }
      strokes(lr, R, 200, 0.75, 0.25, 0.12, 0, 0.3);
      chips(lr, R, 40, 0.01, 0.4);
      // vertical weathering streaks (desert varnish) and pitting
      for (let i = 0; i < 26; i++) {
        const x = R() * n;
        const y0 = R() * n;
        line(lb, x, y0, x + (R() - 0.5) * 4 * s, y0 + (30 + R() * 120) * s, (2 + R() * 5) * s, 0.7, 0.28);
      }
      lg.fill(1);
      blotches(lb, R, 16, 0.6, 0.1, 0.25);
      break;
    }
    case 'sand': {
      // Wind ripples: soft parallel crests with a lit and a shaded side, a few footprint-like
      // dimples; very little grime so it reads lighter and softer than the firm ground.
      lr.fill(0.82);
      const rows = 22;
      for (let j = 0; j < rows; j++) {
        const y0 = (j / rows) * n;
        const ph = R() * 6;
        lr.g.strokeStyle = gray(1, 0.55);
        lr.g.lineWidth = 5 * s;
        lr.g.beginPath();
        for (let x = 0; x <= n; x += 8 * s) {
          const yy = y0 + Math.sin((x / n) * Math.PI * 2 * 3 + ph) * 5 * s + Math.sin((x / n) * Math.PI * 2 * 7 + ph * 2) * 2 * s;
          if (x === 0) lr.g.moveTo(x, yy);
          else lr.g.lineTo(x, yy);
        }
        lr.g.stroke();
        lr.g.strokeStyle = gray(0.55, 0.45);
        lr.g.lineWidth = 3 * s;
        lr.g.beginPath();
        for (let x = 0; x <= n; x += 8 * s) {
          const yy = y0 + 6 * s + Math.sin((x / n) * Math.PI * 2 * 3 + ph) * 5 * s + Math.sin((x / n) * Math.PI * 2 * 7 + ph * 2) * 2 * s;
          if (x === 0) lr.g.moveTo(x, yy);
          else lr.g.lineTo(x, yy);
        }
        lr.g.stroke();
      }
      strokes(lr, R, 160, 0.85, 0.12, 0.25, 0, 0.3);
      blotches(lr, R, 30, 1, 0.08, 0.25);
      lg.fill(1);
      blotches(lb, R, 6, 0.5, 0.1, 0.12);
      break;
    }
    case 'dirt': {
      // Packed yard dirt: mottled, pebbles, faint ruts, sun-bleached patches.
      lr.fill(0.8);
      blotches(lr, R, 40, 0.62, 0.12, 0.35);
      blotches(lr, R, 30, 1, 0.12, 0.3);
      strokes(lr, R, 180, 0.8, 0.22, 0.18, 0, 3);
      chips(lr, R, 160, 0.006, 0.45);
      chips(lr, R, 90, 0.005, 1);
      for (let i = 0; i < 4; i++) {
        const y0 = R() * n;
        line(lb, 0, y0, n, y0 + (R() - 0.5) * 30 * s, 10 * s, 0.4, 0.18);
      }
      lg.fill(1);
      blotches(lb, R, 18, 0.6, 0.12, 0.25);
      break;
    }
    case 'grass': {
      // Lawn: mottled clumps, short blade strokes in all directions, the odd clover patch.
      lr.fill(0.74);
      blotches(lr, R, 50, 0.55, 0.1, 0.3);
      blotches(lr, R, 40, 1, 0.09, 0.28);
      for (let i = 0; i < 1400; i++) {
        const x = R() * n;
        const y = R() * n;
        const a = -Math.PI / 2 + (R() - 0.5) * 1.2;
        const l = (4 + R() * 7) * s;
        line(lr, x, y, x + Math.cos(a) * l, y + Math.sin(a) * l, 1.6 * s, 0.55 + R() * 0.55, 0.5);
      }
      chips(lr, R, 60, 0.006, 1);
      lg.fill(1);
      blotches(lb, R, 14, 0.5, 0.12, 0.18);
      break;
    }
    case 'shingle': {
      // Roof shingles: staggered rows of tabs, each its own tone, dark gaps and shadow lips.
      lr.fill(0.7);
      const rows = 10;
      const cols = 8;
      const rh = n / rows;
      const cw = n / cols;
      for (let j = 0; j < rows; j++)
        for (let i = -1; i <= cols; i++) {
          const x = i * cw + (j % 2 ? cw / 2 : 0) + (R() - 0.5) * 3 * s;
          const y = j * rh;
          lr.g.fillStyle = gray(0.6 + R() * 0.32);
          lr.g.fillRect(x + 1.5 * s, y, cw - 3 * s, rh);
          lr.g.fillStyle = gray(0.3, 0.8);
          lr.g.fillRect(x + 1.5 * s, y + rh - 3 * s, cw - 3 * s, 3 * s);
          lb.g.fillStyle = gray(0.6, 0.6);
          lb.g.fillRect(x, y, 2 * s, rh);
        }
      strokes(lr, R, 160, 0.75, 0.25, 0.08);
      lg.fill(1);
      blotches(lb, R, 16, 0.6, 0.12, 0.3);
      break;
    }
    case 'leaves': {
      // Hedge / canopy: overlapping leaf clusters, light tops and dark hollows between them.
      lr.fill(0.5);
      for (let i = 0; i < 260; i++) {
        const x = R() * n;
        const y = R() * n;
        const r = (8 + R() * 14) * s;
        wrapped(n, x, y, r, (px, py) => {
          const grad = lr.g.createRadialGradient(px - r * 0.3, py - r * 0.35, 0, px, py, r);
          grad.addColorStop(0, gray(0.95 + R() * 0.05));
          grad.addColorStop(0.6, gray(0.7));
          grad.addColorStop(1, gray(0.35, 0));
          lr.g.fillStyle = grad;
          lr.g.beginPath();
          lr.g.arc(px, py, r, 0, Math.PI * 2);
          lr.g.fill();
        });
      }
      for (let i = 0; i < 900; i++) {
        const x = R() * n;
        const y = R() * n;
        lr.g.fillStyle = gray(0.85 + R() * 0.15, 0.6);
        lr.g.beginPath();
        lr.g.ellipse(x, y, 2.4 * s, 1.2 * s, R() * Math.PI, 0, Math.PI * 2);
        lr.g.fill();
      }
      lg.fill(1);
      blotches(lb, R, 30, 0.7, 0.07, 0.35);
      break;
    }
    case 'grid': {
      // one tile = 4 m (surfaceFor scale 4): 2 m checker, 1 m minor lines, major line at the edge
      lr.fill(0.86);
      const h = n / 2;
      lr.g.fillStyle = gray(0.79);
      lr.g.fillRect(0, 0, h, h);
      lr.g.fillRect(h, h, h, h);
      for (let i = 1; i < 4; i++) {
        line(lr, (i * n) / 4, 0, (i * n) / 4, n, 2 * s, 0.6, 0.7);
        line(lr, 0, (i * n) / 4, n, (i * n) / 4, 2 * s, 0.6, 0.7);
      }
      for (const v of [0, n]) {
        line(lr, v, 0, v, n, 7 * s, 0.42);
        line(lr, 0, v, n, v, 7 * s, 0.42);
      }
      lg.fill(1);
      lb.fill(0);
      break;
    }
    case 'pad': {
      strokes(lr, R, 220, 0.85, 0.2, 0.2);
      panelGrid(lr, lg, lb, 2, 2, 3 * s);
      chips(lg, R, 10, 0.014);
      blotches(lb, R, 22, 0.6, 0.12, 0.3);
      break;
    }
    default: {
      strokes(lr, R, 280, 0.8, 0.3, 0.2);
      chips(lg, R, 30, 0.014);
      blotches(lb, R, 22, 0.6, 0.12, 0.3);
      for (let i = 0; i < 4; i++) rivet(lr, R() * n, R() * n, 4 * s);
      break;
    }
  }
  return [lr, lg, lb];
}

const surfaceCache = new Map<string, THREE.Texture>();

/** Seamless RGB data texture for a surface style (see header for channel meaning). */
export function surfaceTexture(style: SurfaceStyle, seed = 1): THREE.Texture {
  const n = currentQuality().textureSize;
  const key = `${style}|${seed}|${n}`;
  const hit = surfaceCache.get(key);
  if (hit) return hit;
  const [lr, lg, lb] = paintSurface(style, n, rng(hashString(style) ^ seed));
  const r = lr.data();
  const g = lg.data();
  const b = lb.data();
  const out = new Uint8Array(n * n * 4);
  for (let i = 0; i < n * n; i++) {
    out[i * 4] = r[i * 4]!;
    out[i * 4 + 1] = g[i * 4]!;
    out[i * 4 + 2] = b[i * 4]!;
    out[i * 4 + 3] = 255;
  }
  const tex = new THREE.DataTexture(out, n, n, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 4;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  surfaceCache.set(key, tex);
  return tex;
}

// ------------------------------------------------------------------ colour canvases

/** An sRGB canvas texture drawn by `draw` (signs, decals, banners, sky clouds). */
export function canvasTexture(w: number, h: number, draw: (g: CanvasRenderingContext2D, w: number, h: number) => void, repeat = false): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d')!;
  draw(g, w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

/** Decal atlas: 4×4 cells of floor markings / stains drawn in white or colour on transparent. */
export const DECAL = {
  oil: 0,
  crack: 1,
  arrow: 2,
  scorch: 3,
  ring: 4,
  chevron: 5,
  bolt: 6,
  numberPlate: 7,
  grime: 8,
  softShadow: 9,
  stripes: 10,
  crossHatch: 11,
  puddle: 12,
  circleSolid: 13,
  star: 14,
  dashes: 15,
} as const;

let decalAtlas: THREE.CanvasTexture | null = null;

export function decalTexture(): THREE.CanvasTexture {
  if (decalAtlas) return decalAtlas;
  const cells = 4;
  const n = Math.max(512, currentQuality().textureSize);
  const c = n / cells;
  const R = rng(99);
  decalAtlas = canvasTexture(n, n, (g) => {
    const cell = (i: number, fn: (cx: number, cy: number, s: number) => void): void => {
      const x = (i % cells) * c;
      const y = Math.floor(i / cells) * c;
      g.save();
      g.beginPath();
      g.rect(x, y, c, c);
      g.clip();
      fn(x + c / 2, y + c / 2, c);
      g.restore();
    };
    const soft = (cx: number, cy: number, r: number, col: string, a: number): void => {
      const grad = g.createRadialGradient(cx, cy, 0, cx, cy, r);
      grad.addColorStop(0, `rgba(${col},${a})`);
      grad.addColorStop(0.6, `rgba(${col},${a * 0.6})`);
      grad.addColorStop(1, `rgba(${col},0)`);
      g.fillStyle = grad;
      g.fillRect(cx - r, cy - r, r * 2, r * 2);
    };
    cell(DECAL.oil, (cx, cy, s) => {
      for (let i = 0; i < 9; i++) soft(cx + (R() - 0.5) * s * 0.4, cy + (R() - 0.5) * s * 0.4, s * (0.12 + R() * 0.2), '20,16,14', 0.55);
    });
    cell(DECAL.crack, (cx, cy, s) => {
      g.strokeStyle = 'rgba(25,20,18,0.85)';
      for (let k = 0; k < 4; k++) {
        g.lineWidth = s * 0.012;
        let x = cx;
        let y = cy;
        g.beginPath();
        g.moveTo(x, y);
        const a = (k / 4) * Math.PI * 2 + R();
        for (let j = 0; j < 7; j++) {
          x += Math.cos(a + (R() - 0.5) * 1.2) * s * 0.07;
          y += Math.sin(a + (R() - 0.5) * 1.2) * s * 0.07;
          g.lineTo(x, y);
        }
        g.stroke();
      }
    });
    cell(DECAL.arrow, (cx, cy, s) => {
      g.fillStyle = 'rgba(255,255,255,0.95)';
      g.beginPath();
      g.moveTo(cx, cy - s * 0.42);
      g.lineTo(cx + s * 0.3, cy - s * 0.08);
      g.lineTo(cx + s * 0.12, cy - s * 0.08);
      g.lineTo(cx + s * 0.12, cy + s * 0.42);
      g.lineTo(cx - s * 0.12, cy + s * 0.42);
      g.lineTo(cx - s * 0.12, cy - s * 0.08);
      g.lineTo(cx - s * 0.3, cy - s * 0.08);
      g.closePath();
      g.fill();
    });
    cell(DECAL.scorch, (cx, cy, s) => {
      soft(cx, cy, s * 0.48, '15,10,8', 0.8);
      for (let i = 0; i < 14; i++) {
        const a = R() * Math.PI * 2;
        g.strokeStyle = 'rgba(15,10,8,0.5)';
        g.lineWidth = s * 0.02;
        g.beginPath();
        g.moveTo(cx, cy);
        g.lineTo(cx + Math.cos(a) * s * 0.46, cy + Math.sin(a) * s * 0.46);
        g.stroke();
      }
    });
    cell(DECAL.ring, (cx, cy, s) => {
      g.strokeStyle = 'rgba(255,255,255,1)';
      g.lineWidth = s * 0.06;
      g.beginPath();
      g.arc(cx, cy, s * 0.4, 0, Math.PI * 2);
      g.stroke();
      g.lineWidth = s * 0.02;
      g.beginPath();
      g.arc(cx, cy, s * 0.3, 0, Math.PI * 2);
      g.stroke();
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2;
        g.beginPath();
        g.moveTo(cx + Math.cos(a) * s * 0.33, cy + Math.sin(a) * s * 0.33);
        g.lineTo(cx + Math.cos(a) * s * 0.36, cy + Math.sin(a) * s * 0.36);
        g.stroke();
      }
    });
    cell(DECAL.chevron, (cx, cy, s) => {
      g.fillStyle = 'rgba(255,255,255,1)';
      for (const off of [-0.22, 0.08]) {
        g.beginPath();
        g.moveTo(cx - s * 0.36, cy + s * (off + 0.2));
        g.lineTo(cx, cy + s * (off - 0.1));
        g.lineTo(cx + s * 0.36, cy + s * (off + 0.2));
        g.lineTo(cx + s * 0.36, cy + s * (off + 0.34));
        g.lineTo(cx, cy + s * (off + 0.04));
        g.lineTo(cx - s * 0.36, cy + s * (off + 0.34));
        g.closePath();
        g.fill();
      }
    });
    cell(DECAL.bolt, (cx, cy, s) => {
      g.fillStyle = 'rgba(255,255,255,1)';
      g.beginPath();
      g.moveTo(cx + s * 0.08, cy - s * 0.42);
      g.lineTo(cx - s * 0.22, cy + s * 0.05);
      g.lineTo(cx - s * 0.02, cy + s * 0.05);
      g.lineTo(cx - s * 0.1, cy + s * 0.42);
      g.lineTo(cx + s * 0.22, cy - s * 0.08);
      g.lineTo(cx + s * 0.02, cy - s * 0.08);
      g.closePath();
      g.fill();
    });
    cell(DECAL.numberPlate, (cx, cy, s) => {
      g.strokeStyle = 'rgba(255,255,255,1)';
      g.lineWidth = s * 0.04;
      g.strokeRect(cx - s * 0.4, cy - s * 0.3, s * 0.8, s * 0.6);
      g.fillStyle = 'rgba(255,255,255,1)';
      g.font = `bold ${Math.round(s * 0.42)}px sans-serif`;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText('07', cx, cy + s * 0.02);
    });
    cell(DECAL.grime, (cx, cy, s) => {
      for (let i = 0; i < 20; i++) soft(cx + (R() - 0.5) * s * 0.6, cy + (R() - 0.5) * s * 0.6, s * (0.06 + R() * 0.14), '30,24,20', 0.35);
    });
    cell(DECAL.softShadow, (cx, cy, s) => soft(cx, cy, s * 0.5, '0,0,0', 0.9));
    cell(DECAL.stripes, (cx, cy, s) => {
      g.fillStyle = 'rgba(255,255,255,1)';
      for (let i = -4; i < 4; i++) {
        g.beginPath();
        const x = cx + i * s * 0.18;
        g.moveTo(x, cy - s / 2);
        g.lineTo(x + s * 0.09, cy - s / 2);
        g.lineTo(x + s * 0.09 + s, cy + s / 2);
        g.lineTo(x + s, cy + s / 2);
        g.fill();
      }
    });
    cell(DECAL.crossHatch, (cx, cy, s) => {
      g.strokeStyle = 'rgba(255,255,255,1)';
      g.lineWidth = s * 0.05;
      g.strokeRect(cx - s * 0.44, cy - s * 0.44, s * 0.88, s * 0.88);
      g.lineWidth = s * 0.025;
      for (let i = -5; i <= 5; i++) {
        g.beginPath();
        g.moveTo(cx + i * s * 0.1 - s * 0.44, cy - s * 0.44);
        g.lineTo(cx + i * s * 0.1 + s * 0.44, cy + s * 0.44);
        g.stroke();
      }
    });
    cell(DECAL.puddle, (cx, cy, s) => {
      for (let i = 0; i < 6; i++) soft(cx + (R() - 0.5) * s * 0.3, cy + (R() - 0.5) * s * 0.3, s * (0.18 + R() * 0.15), '255,255,255', 0.7);
    });
    cell(DECAL.circleSolid, (cx, cy, s) => {
      g.fillStyle = 'rgba(255,255,255,1)';
      g.beginPath();
      g.arc(cx, cy, s * 0.46, 0, Math.PI * 2);
      g.fill();
    });
    cell(DECAL.star, (cx, cy, s) => {
      g.fillStyle = 'rgba(255,255,255,1)';
      g.beginPath();
      for (let i = 0; i < 10; i++) {
        const r = i % 2 ? s * 0.18 : s * 0.44;
        const a = (i / 10) * Math.PI * 2 - Math.PI / 2;
        if (i === 0) g.moveTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
        else g.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
      }
      g.closePath();
      g.fill();
    });
    cell(DECAL.dashes, (cx, cy, s) => {
      g.fillStyle = 'rgba(255,255,255,1)';
      for (let i = 0; i < 3; i++) g.fillRect(cx - s * 0.06, cy - s * 0.45 + i * s * 0.33, s * 0.12, s * 0.22);
    });
  });
  return decalAtlas;
}

/** UV rect [u0, v0, u1, v1] of an atlas cell (texture flipY = true). */
export function decalUV(cell: number): [number, number, number, number] {
  const cells = 4;
  const x = cell % cells;
  const y = Math.floor(cell / cells);
  const u0 = x / cells;
  const u1 = (x + 1) / cells;
  const v1 = 1 - y / cells;
  const v0 = 1 - (y + 1) / cells;
  const e = 0.004;
  return [u0 + e, v0 + e, u1 - e, v1 - e];
}

/** Soft round sprite for glows. */
let glow: THREE.CanvasTexture | null = null;
export function glowTexture(): THREE.CanvasTexture {
  if (glow) return glow;
  glow = canvasTexture(128, 128, (g, w) => {
    const grad = g.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.25, 'rgba(255,255,255,0.55)');
    grad.addColorStop(0.6, 'rgba(255,255,255,0.12)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, w, w);
  });
  return glow;
}

/** Puffy cartoon smoke/steam blob sprite. */
let puff: THREE.CanvasTexture | null = null;
export function puffTexture(): THREE.CanvasTexture {
  if (puff) return puff;
  const R = rng(7);
  puff = canvasTexture(128, 128, (g, w) => {
    for (let i = 0; i < 7; i++) {
      const x = w / 2 + (R() - 0.5) * w * 0.35;
      const y = w / 2 + (R() - 0.5) * w * 0.35;
      const r = w * (0.18 + R() * 0.12);
      const grad = g.createRadialGradient(x - r * 0.3, y - r * 0.3, 0, x, y, r);
      grad.addColorStop(0, 'rgba(255,255,255,0.95)');
      grad.addColorStop(0.7, 'rgba(225,228,235,0.75)');
      grad.addColorStop(1, 'rgba(200,205,215,0)');
      g.fillStyle = grad;
      g.beginPath();
      g.arc(x, y, r, 0, Math.PI * 2);
      g.fill();
    }
  });
  return puff;
}
