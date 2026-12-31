// Canvas artwork for set dressing: signs, lit window grids, team banners. All text and
// emblems are original to BOLTYARD.

import * as THREE from 'three';
import { canvasTexture, rng } from '../textures';

function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

/** Grungy painted overlay: speckles and edge wear on a sign. */
function grunge(g: CanvasRenderingContext2D, w: number, h: number, seed: number): void {
  const R = rng(seed);
  for (let i = 0; i < 160; i++) {
    g.fillStyle = `rgba(40,30,25,${R() * 0.18})`;
    g.beginPath();
    g.arc(R() * w, R() * h, R() * 5 + 1, 0, Math.PI * 2);
    g.fill();
  }
  for (let i = 0; i < 40; i++) {
    g.fillStyle = `rgba(255,255,255,${R() * 0.12})`;
    g.fillRect(R() * w, R() * h, R() * 30, 2);
  }
  const grad = g.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, 'rgba(255,255,255,0.08)');
  grad.addColorStop(1, 'rgba(0,0,0,0.25)');
  g.fillStyle = grad;
  g.fillRect(0, 0, w, h);
}

export interface SignSpec {
  text: string;
  sub?: string;
  bg: string;
  fg: string;
  stripe?: boolean;
  icon?: 'bolt' | 'arrow' | 'flame' | 'snow' | 'gear' | 'target';
}

const signCache = new Map<string, THREE.CanvasTexture>();

export function signTexture(s: SignSpec): THREE.CanvasTexture {
  const key = JSON.stringify(s);
  const hit = signCache.get(key);
  if (hit) return hit;
  const t = canvasTexture(512, 256, (g, w, h) => {
    g.fillStyle = '#1b1612';
    g.fillRect(0, 0, w, h);
    roundRect(g, 8, 8, w - 16, h - 16, 26);
    g.fillStyle = s.bg;
    g.fill();
    g.lineWidth = 8;
    g.strokeStyle = s.fg;
    roundRect(g, 22, 22, w - 44, h - 44, 18);
    g.stroke();
    if (s.stripe) {
      g.save();
      g.beginPath();
      g.rect(30, h - 70, w - 60, 36);
      g.clip();
      for (let x = -40; x < w; x += 40) {
        g.fillStyle = s.fg;
        g.beginPath();
        g.moveTo(x, h - 34);
        g.lineTo(x + 20, h - 34);
        g.lineTo(x + 56, h - 70);
        g.lineTo(x + 36, h - 70);
        g.fill();
      }
      g.restore();
    }
    let tx = w / 2;
    if (s.icon) {
      tx = w / 2 + 50;
      drawIcon(g, s.icon, 110, s.stripe ? h / 2 - 22 : h / 2, 70, s.fg);
    }
    g.fillStyle = s.fg;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = `900 ${s.text.length > 8 ? 62 : 84}px "Trebuchet MS", "Arial Black", sans-serif`;
    g.fillText(s.text, tx, s.sub ? h / 2 - 30 - (s.stripe ? 16 : 0) : h / 2 - (s.stripe ? 22 : 0));
    if (s.sub) {
      g.font = `700 34px "Trebuchet MS", sans-serif`;
      g.fillText(s.sub, tx, h / 2 + 34 - (s.stripe ? 16 : 0));
    }
    grunge(g, w, h, key.length * 31);
  });
  t.name = `sign:${s.text}`; // (check:budget finds sign boards by it)
  signCache.set(key, t);
  return t;
}

export function drawIcon(g: CanvasRenderingContext2D, icon: NonNullable<SignSpec['icon']>, cx: number, cy: number, s: number, color: string): void {
  g.save();
  g.fillStyle = color;
  g.strokeStyle = color;
  g.lineWidth = s * 0.12;
  g.lineCap = 'round';
  g.beginPath();
  switch (icon) {
    case 'bolt':
      g.moveTo(cx + s * 0.1, cy - s * 0.55);
      g.lineTo(cx - s * 0.32, cy + s * 0.08);
      g.lineTo(cx - s * 0.02, cy + s * 0.08);
      g.lineTo(cx - s * 0.14, cy + s * 0.55);
      g.lineTo(cx + s * 0.32, cy - s * 0.1);
      g.lineTo(cx + s * 0.02, cy - s * 0.1);
      g.closePath();
      g.fill();
      break;
    case 'arrow':
      g.moveTo(cx - s * 0.5, cy - s * 0.15);
      g.lineTo(cx + s * 0.1, cy - s * 0.15);
      g.lineTo(cx + s * 0.1, cy - s * 0.42);
      g.lineTo(cx + s * 0.55, cy);
      g.lineTo(cx + s * 0.1, cy + s * 0.42);
      g.lineTo(cx + s * 0.1, cy + s * 0.15);
      g.lineTo(cx - s * 0.5, cy + s * 0.15);
      g.closePath();
      g.fill();
      break;
    case 'flame':
      g.moveTo(cx, cy - s * 0.55);
      g.bezierCurveTo(cx + s * 0.5, cy - s * 0.1, cx + s * 0.45, cy + s * 0.5, cx, cy + s * 0.5);
      g.bezierCurveTo(cx - s * 0.45, cy + s * 0.5, cx - s * 0.5, cy, cx - s * 0.12, cy - s * 0.2);
      g.bezierCurveTo(cx - s * 0.1, cy, cx + s * 0.05, cy - s * 0.2, cx, cy - s * 0.55);
      g.fill();
      break;
    case 'snow':
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * Math.PI;
        g.moveTo(cx - Math.cos(a) * s * 0.5, cy - Math.sin(a) * s * 0.5);
        g.lineTo(cx + Math.cos(a) * s * 0.5, cy + Math.sin(a) * s * 0.5);
      }
      g.stroke();
      break;
    case 'gear':
      for (let i = 0; i < 16; i++) {
        const a = (i / 16) * Math.PI * 2;
        const r = i % 2 ? s * 0.38 : s * 0.52;
        if (i === 0) g.moveTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
        else g.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
      }
      g.closePath();
      g.fill();
      g.globalCompositeOperation = 'destination-out';
      g.beginPath();
      g.arc(cx, cy, s * 0.17, 0, Math.PI * 2);
      g.fill();
      break;
    case 'target':
      g.arc(cx, cy, s * 0.5, 0, Math.PI * 2);
      g.stroke();
      g.beginPath();
      g.arc(cx, cy, s * 0.26, 0, Math.PI * 2);
      g.stroke();
      g.beginPath();
      g.arc(cx, cy, s * 0.08, 0, Math.PI * 2);
      g.fill();
      break;
  }
  g.restore();
}

/** Lit window grid (warm or cool), for background buildings. Alpha-less; dark frames. */
export function windowsTexture(color: string, seed: number, cols = 6, rows = 4): THREE.CanvasTexture {
  const R = rng(seed);
  const t = canvasTexture(256, 256, (g, w, h) => {
    g.fillStyle = '#16120f';
    g.fillRect(0, 0, w, h);
    const cw = w / cols;
    const rh = h / rows;
    for (let j = 0; j < rows; j++)
      for (let i = 0; i < cols; i++) {
        const lit = R() < 0.72;
        g.fillStyle = lit ? color : '#2a2622';
        g.globalAlpha = lit ? 0.6 + R() * 0.4 : 1;
        g.fillRect(i * cw + cw * 0.12, j * rh + rh * 0.14, cw * 0.76, rh * 0.68);
        g.globalAlpha = 1;
        g.fillStyle = 'rgba(0,0,0,0.35)';
        g.fillRect(i * cw + cw * 0.12, j * rh + rh * 0.48, cw * 0.76, rh * 0.06);
      }
  }, true);
  return t;
}

/** Team banner cloth: team colour field, pale border, emblem. */
export function bannerTexture(team: string, color: string, emblem: 'gear' | 'bolt' | 'target' | 'flame' | 'snow'): THREE.CanvasTexture {
  return canvasTexture(256, 512, (g, w, h) => {
    g.fillStyle = color;
    g.fillRect(0, 0, w, h);
    const grad = g.createLinearGradient(0, 0, w, 0);
    grad.addColorStop(0, 'rgba(0,0,0,0.25)');
    grad.addColorStop(0.5, 'rgba(255,255,255,0.08)');
    grad.addColorStop(1, 'rgba(0,0,0,0.25)');
    g.fillStyle = grad;
    g.fillRect(0, 0, w, h);
    g.strokeStyle = '#f4ead8';
    g.lineWidth = 14;
    g.strokeRect(18, 18, w - 36, h - 90);
    // swallowtail bottom
    g.fillStyle = '#000';
    g.globalCompositeOperation = 'destination-out';
    g.beginPath();
    g.moveTo(0, h);
    g.lineTo(w / 2, h - 56);
    g.lineTo(w, h);
    g.fill();
    g.globalCompositeOperation = 'source-over';
    g.beginPath();
    g.fillStyle = '#f4ead8';
    g.arc(w / 2, h * 0.38, w * 0.3, 0, Math.PI * 2);
    g.fill();
    drawIcon(g, emblem, w / 2, h * 0.38, w * 0.42, color);
    g.fillStyle = '#f4ead8';
    g.font = '900 44px "Trebuchet MS", sans-serif';
    g.textAlign = 'center';
    g.fillText(team.toUpperCase(), w / 2, h * 0.72);
    grunge(g, w, h, team.length * 7);
  });
}
