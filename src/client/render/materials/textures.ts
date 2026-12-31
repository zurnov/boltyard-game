// Procedural painted textures, generated once at load (no image files).
//
// detailTexture(): tileable RGBA data texture sampled triplanar in object space by the robot
// material:
//   R  brush-stroke colour variation (0.5 = neutral)
//   G  grime / soot blotches (low frequency)
//   B  chip noise (sharp blobs; thresholded near edges to reveal bare metal)
//   A  sheet-metal panel seams + rivet rows (0 = seam/rivet shadow, 1 = flat)
// stencilTexture(): 4×4 atlas of white stencil shapes on black (R channel = mask), applied
// to small decal quads through their uv (see parts/kit.ts `decal`).

import * as THREE from 'three';

const N = 512;

/** Periodic value noise (period `p` cells across the tile), smooth-interpolated. */
function makeNoise(seed: number) {
  const perm = new Uint8Array(512);
  let s = seed >>> 0;
  const rnd = (): number => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const vals = new Float32Array(256);
  for (let i = 0; i < 256; i++) {
    perm[i] = i;
    vals[i] = rnd();
  }
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    const t = perm[i]!;
    perm[i] = perm[j]!;
    perm[j] = t;
  }
  for (let i = 0; i < 256; i++) perm[i + 256] = perm[i]!;
  const v = (x: number, y: number, p: number): number => vals[perm[(perm[((x % p) + p) % p]! + (((y % p) + p) % p)) & 511]!]!;
  const noise = (x: number, y: number, p: number): number => {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const fx = x - xi;
    const fy = y - yi;
    const sx = fx * fx * (3 - 2 * fx);
    const sy = fy * fy * (3 - 2 * fy);
    const a = v(xi, yi, p);
    const b = v(xi + 1, yi, p);
    const c = v(xi, yi + 1, p);
    const d = v(xi + 1, yi + 1, p);
    return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
  };
  const fbm = (u: number, w: number, base: number, oct: number): number => {
    let sum = 0;
    let amp = 0.5;
    let p = base;
    let norm = 0;
    for (let o = 0; o < oct; o++) {
      sum += noise(u * p, w * p, p) * amp;
      norm += amp;
      amp *= 0.5;
      p *= 2;
    }
    return sum / norm;
  };
  return { noise, fbm, rnd };
}

function strokeCanvas(rnd: () => number): Uint8ClampedArray {
  const c = document.createElement('canvas');
  c.width = c.height = N;
  const g = c.getContext('2d')!;
  g.fillStyle = 'rgb(128,128,128)';
  g.fillRect(0, 0, N, N);
  // Many short, soft, mostly-horizontal dabs: reads as hand-painted colour variation.
  for (let i = 0; i < 2600; i++) {
    const x = rnd() * N;
    const y = rnd() * N;
    const len = 10 + rnd() * 46;
    const wid = 3 + rnd() * 9;
    const ang = (rnd() - 0.5) * 0.9 + (rnd() < 0.3 ? Math.PI / 2 : 0);
    const l = Math.round(128 + (rnd() - 0.5) * 90);
    g.fillStyle = `rgba(${l},${l},${l},${0.08 + rnd() * 0.16})`;
    for (const ox of [-N, 0, N])
      for (const oy of [-N, 0, N]) {
        if (x + ox < -60 || x + ox > N + 60 || y + oy < -60 || y + oy > N + 60) continue;
        g.save();
        g.translate(x + ox, y + oy);
        g.rotate(ang);
        g.beginPath();
        g.ellipse(0, 0, len / 2, wid / 2, 0, 0, Math.PI * 2);
        g.fill();
        g.restore();
      }
  }
  return g.getImageData(0, 0, N, N).data;
}

function panelCanvas(rnd: () => number): Uint8ClampedArray {
  const c = document.createElement('canvas');
  c.width = c.height = N;
  const g = c.getContext('2d')!;
  g.fillStyle = '#fff';
  g.fillRect(0, 0, N, N);
  // Irregular sheet-metal panels: split the tile into rows of differing heights, each row
  // into panels of differing widths. Seams are soft dark lines; rivets sit along seams.
  const rows = [0, 150, 280, 400, N];
  for (let r = 0; r < rows.length - 1; r++) {
    const y0 = rows[r]!;
    const y1 = rows[r + 1]!;
    seam(g, 0, y0, N, y0);
    let x = (r * 97) % 140;
    while (x < N + 140) {
      const w = 120 + rnd() * 140;
      seam(g, x % N, y0, x % N, y1);
      // rivet rows along the panel's top seam and both sides
      for (let rx = x + 14; rx < x + w - 8; rx += 22) rivet(g, rx % N, y0 + 11);
      for (let ry = y0 + 30; ry < y1 - 10; ry += 26) rivet(g, (x + 11) % N, ry);
      x += w;
    }
  }
  return g.getImageData(0, 0, N, N).data;
}

function seam(g: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number): void {
  for (const [w, a] of [
    [7, 0.12],
    [3.5, 0.35],
    [1.6, 0.75],
  ] as const) {
    g.strokeStyle = `rgba(0,0,0,${a})`;
    g.lineWidth = w;
    for (const ox of [-N, 0, N])
      for (const oy of [-N, 0, N]) {
        g.beginPath();
        g.moveTo(x0 + ox, y0 + oy);
        g.lineTo(x1 + ox, y1 + oy);
        g.stroke();
      }
  }
}

function rivet(g: CanvasRenderingContext2D, x: number, y: number): void {
  for (const ox of [-N, 0, N])
    for (const oy of [-N, 0, N]) {
      const cx = x + ox;
      const cy = y + oy;
      if (cx < -10 || cx > N + 10 || cy < -10 || cy > N + 10) continue;
      const grd = g.createRadialGradient(cx - 1.5, cy - 1.5, 0.5, cx, cy, 5.5);
      grd.addColorStop(0, 'rgba(255,255,255,1)');
      grd.addColorStop(0.55, 'rgba(150,150,150,1)');
      grd.addColorStop(1, 'rgba(20,20,20,0.9)');
      g.fillStyle = grd;
      g.beginPath();
      g.arc(cx, cy, 5, 0, Math.PI * 2);
      g.fill();
    }
}

let detail: THREE.DataTexture | null = null;

export function detailTexture(): THREE.DataTexture {
  if (detail) return detail;
  const { fbm, noise, rnd } = makeNoise(1337);
  const data = new Uint8Array(N * N * 4);
  const hasDom = typeof document !== 'undefined';
  const strokes = hasDom ? strokeCanvas(rnd) : null;
  const panels = hasDom ? panelCanvas(rnd) : null;
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const u = x / N;
      const v = y / N;
      const i = (y * N + x) * 4;
      // R: strokes + a little fine noise
      const fine = noise(u * 64, v * 64, 64);
      const r = strokes ? strokes[i]! / 255 : 0.5;
      data[i] = Math.max(0, Math.min(255, Math.round((r + (fine - 0.5) * 0.12) * 255)));
      // G: grime blotches (fbm), with a speckle layer
      const gr = fbm(u, v, 4, 4);
      const speck = noise(u * 128, v * 128, 128) > 0.82 ? 0.25 : 0;
      data[i + 1] = Math.round(Math.min(1, gr * 0.9 + speck) * 255);
      // B: chip noise — blobby fbm with boosted contrast (thresholded in the shader)
      const ch = fbm(u + 0.37, v + 0.11, 12, 4);
      data[i + 2] = Math.round(Math.max(0, Math.min(1, (ch - 0.5) * 2.2 + 0.5)) * 255);
      // A: panel seams / rivets
      data[i + 3] = panels ? panels[i]! : 255;
    }
  }
  detail = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
  detail.wrapS = detail.wrapT = THREE.RepeatWrapping;
  detail.magFilter = THREE.LinearFilter;
  detail.minFilter = THREE.LinearMipmapLinearFilter;
  detail.generateMipmaps = true;
  detail.anisotropy = 4;
  detail.colorSpace = THREE.NoColorSpace;
  detail.needsUpdate = true;
  return detail;
}

/** Stencil atlas cells (4×4). Index = cell number used by Kit.decal(). */
export const STENCIL = {
  d0: 0,
  d1: 1,
  d2: 2,
  d3: 3,
  d4: 4,
  d5: 5,
  d6: 6,
  d7: 7,
  d8: 8,
  d9: 9,
  chevron: 10,
  hazard: 11,
  bolt: 12,
  star: 13,
  arrow: 14,
  ring: 15,
} as const;
export type StencilName = keyof typeof STENCIL;

let stencil: THREE.Texture | null = null;

export function stencilTexture(): THREE.Texture {
  if (stencil) return stencil;
  if (typeof document === 'undefined') {
    stencil = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
    stencil.needsUpdate = true;
    return stencil;
  }
  const S = 512;
  const C = S / 4;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d')!;
  g.fillStyle = '#000';
  g.fillRect(0, 0, S, S);
  g.fillStyle = '#fff';
  g.strokeStyle = '#fff';
  const cell = (i: number, draw: (cx: number, cy: number) => void): void => {
    const cx = (i % 4) * C + C / 2;
    const cy = Math.floor(i / 4) * C + C / 2;
    g.save();
    draw(cx, cy);
    g.restore();
  };
  // Stencilled digits: heavy font, then cut the classic stencil bridges.
  for (let d = 0; d <= 9; d++) {
    cell(d, (cx, cy) => {
      g.font = `900 ${Math.round(C * 0.92)}px "Arial Black", Impact, "Helvetica Neue", sans-serif`;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillStyle = '#fff';
      g.fillText(String(d), cx, cy + C * 0.04);
      g.fillStyle = '#000';
      g.fillRect(cx - C * 0.5, cy - C * 0.035, C, C * 0.07);
    });
  }
  cell(STENCIL.chevron, (cx, cy) => {
    g.lineWidth = C * 0.13;
    g.lineJoin = 'miter';
    for (const o of [-0.18, 0.12]) {
      g.beginPath();
      g.moveTo(cx - C * 0.32, cy + C * (o + 0.12));
      g.lineTo(cx, cy + C * (o - 0.16));
      g.lineTo(cx + C * 0.32, cy + C * (o + 0.12));
      g.stroke();
    }
  });
  cell(STENCIL.hazard, (cx, cy) => {
    g.lineWidth = C * 0.07;
    g.lineJoin = 'round';
    g.beginPath();
    g.moveTo(cx, cy - C * 0.38);
    g.lineTo(cx + C * 0.42, cy + C * 0.34);
    g.lineTo(cx - C * 0.42, cy + C * 0.34);
    g.closePath();
    g.stroke();
    g.fillRect(cx - C * 0.04, cy - C * 0.16, C * 0.08, C * 0.28);
    g.beginPath();
    g.arc(cx, cy + C * 0.22, C * 0.05, 0, Math.PI * 2);
    g.fill();
  });
  cell(STENCIL.bolt, (cx, cy) => {
    g.beginPath();
    const p = [
      [0.1, -0.42],
      [-0.26, 0.06],
      [-0.02, 0.06],
      [-0.12, 0.42],
      [0.26, -0.08],
      [0.02, -0.08],
    ];
    p.forEach(([x, y], i) => (i ? g.lineTo(cx + x! * C, cy + y! * C) : g.moveTo(cx + x! * C, cy + y! * C)));
    g.closePath();
    g.fill();
  });
  cell(STENCIL.star, (cx, cy) => {
    g.beginPath();
    for (let i = 0; i < 10; i++) {
      const r = (i % 2 ? 0.18 : 0.42) * C;
      const a = (i / 10) * Math.PI * 2 - Math.PI / 2;
      const x = cx + Math.cos(a) * r;
      const y = cy + Math.sin(a) * r;
      if (i) g.lineTo(x, y);
      else g.moveTo(x, y);
    }
    g.closePath();
    g.fill();
  });
  cell(STENCIL.arrow, (cx, cy) => {
    g.beginPath();
    g.moveTo(cx, cy - C * 0.4);
    g.lineTo(cx + C * 0.32, cy - C * 0.04);
    g.lineTo(cx + C * 0.12, cy - C * 0.04);
    g.lineTo(cx + C * 0.12, cy + C * 0.4);
    g.lineTo(cx - C * 0.12, cy + C * 0.4);
    g.lineTo(cx - C * 0.12, cy - C * 0.04);
    g.lineTo(cx - C * 0.32, cy - C * 0.04);
    g.closePath();
    g.fill();
  });
  cell(STENCIL.ring, (cx, cy) => {
    g.lineWidth = C * 0.09;
    g.beginPath();
    g.arc(cx, cy, C * 0.34, 0, Math.PI * 2);
    g.stroke();
    g.beginPath();
    g.arc(cx, cy, C * 0.12, 0, Math.PI * 2);
    g.fill();
  });
  // Paint-roller roughness: knock random specks out of every stencil so it reads sprayed.
  const img = g.getImageData(0, 0, S, S);
  const { noise } = makeNoise(99);
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      const i = (y * S + x) * 4;
      const n = noise(x / 6, y / 6, 4096);
      if (n > 0.8) img.data[i] = img.data[i + 1] = img.data[i + 2] = 0;
    }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.NoColorSpace;
  t.anisotropy = 4;
  t.needsUpdate = true;
  stencil = t;
  return t;
}
