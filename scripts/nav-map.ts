// Prints the nav grid of a map as ASCII, one block per floor layer (dev tool), and can write
// a PNG of every layer side by side.
// Usage: npx tsx scripts/nav-map.ts [mapId] [--png=out.png]
// Legend: # not floor, . ground, 1-9 floor height (m, rounded; - prefix-free: a/b/c = -1/-2/-3
// and lower), ~ slow zone, ! hazard, T traversal (pad / elevator), P jump pad, E elevator,
// o pick-up, r/b spawn, B battery stand, X bomb target, Q bomb spawn, + prop.
// Layer 0 is the topmost floor of each column; layer 1 the floor under it (bridges,
// underpasses), and so on. Markers are drawn on the layer whose floor is nearest their height.
import { writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { World } from '../src/sim';
import type { Vec3 } from '../src/shared/types';

const args = process.argv.slice(2);
const id = args.find((a) => !a.startsWith('--')) ?? 'foundry2';
const png = args.find((a) => a.startsWith('--png='))?.slice(6);
const w = await World.create({ map: id, mode: 'tdm', players: [], seed: 1 });
const g = w.nav;
const m = w.map;

const heightChar = (h: number): string => {
  if (Math.abs(h) < 0.3) return '.';
  const r = Math.round(h);
  if (r >= 0) return String(Math.min(9, Math.max(1, r)));
  return String.fromCharCode(96 + Math.min(9, -r)); // a = -1, b = -2, c = -3 …
};

const grids: string[][][] = [];
for (let l = 0; l < g.layers; l++) {
  const rows: string[][] = [];
  for (let j = 0; j < g.d; j++) {
    const row: string[] = [];
    for (let i = 0; i < g.w; i++) {
      const k = g.node(i, j, l);
      let c = l === 0 ? '#' : ' ';
      if (g.exists[k] && !g.walkable[k] && l > 0) c = '#';
      if (g.walkable[k]) {
        c = heightChar(g.height[k]!);
        if (g.slow[k]! > 0) c = '~';
        if (g.hazard[k]) c = '!';
        if (g.traversalCell[k]) c = 'T';
      }
      row.push(c);
    }
    rows.push(row);
  }
  grids.push(rows);
}
const put = (p: readonly number[], ch: string) => {
  const [i, j] = g.cellOf(p[0]!, p[2]!);
  if (!g.inBounds(i, j)) return;
  const k = g.nodeNear(i, j, p[1]!, Infinity, false);
  const l = k >= 0 ? g.layerOf(k) : 0;
  grids[l]![j]![i] = ch;
};
for (const p of m.props ?? []) put(p.pos, '+');
for (const p of m.pickups) put(p, 'o');
for (const p of m.jumpPads ?? []) put(p.pos, 'P');
for (const e of m.elevators ?? []) put(e.pos, 'E');
for (const s of m.spawns.red) put(s, 'r');
for (const s of m.spawns.blue) put(s, 'b');
for (const t of ['red', 'blue'] as const) {
  put(m.batteries[t], 'B');
  put(m.bombTargets[t], 'X');
  put(m.bombSpawns[t], 'Q');
}
for (let l = 0; l < g.layers; l++) {
  let count = 0;
  for (let c = 0; c < g.cells; c++) if (g.walkable[l * g.cells + c]) count++;
  console.log(`--- layer ${l} (${count} walkable nodes; +Z up) ---`);
  for (let j = g.d - 1; j >= 0; j--) console.log(grids[l]![j]!.join(''));
}
console.log(`links: ${g.allLinks.map((l) => `${l.kind}#${l.index} cost ${l.cost.toFixed(1)}`).join(', ')}`);

if (png) {
  // Each cell = S x S pixels; layers side by side with a gap. Colour = floor height, with
  // overlays for slow / hazard / traversal and markers.
  const S = 8;
  const GAP = 16;
  const W = g.layers * g.w * S + (g.layers - 1) * GAP;
  const H = g.d * S;
  const img = new Uint8Array(W * H * 3).fill(24);
  const set = (x: number, y: number, c: Vec3) => {
    if (x < 0 || y < 0 || x >= W || y >= H) return;
    const o = (y * W + x) * 3;
    img[o] = c[0];
    img[o + 1] = c[1];
    img[o + 2] = c[2];
  };
  const heightColor = (h: number): Vec3 => {
    // -3 → blue-ish, 0 → sand, 3+ → light orange / white.
    const t = Math.max(0, Math.min(1, (h + 3) / 9));
    return [Math.round(60 + 190 * t), Math.round(90 + 140 * t), Math.round(150 - 40 * t)];
  };
  const MARK: Record<string, Vec3> = {
    '+': [150, 90, 40],
    o: [80, 255, 120],
    P: [255, 0, 255],
    E: [0, 255, 255],
    r: [230, 40, 40],
    b: [40, 90, 255],
    B: [255, 255, 0],
    X: [255, 120, 0],
    Q: [255, 255, 255],
  };
  for (let l = 0; l < g.layers; l++) {
    const ox = l * (g.w * S + GAP);
    for (let j = 0; j < g.d; j++) {
      for (let i = 0; i < g.w; i++) {
        const k = g.node(i, j, l);
        let c: Vec3 = g.exists[k] ? [60, 50, 50] : [24, 24, 24];
        if (g.walkable[k]) {
          c = heightColor(g.height[k]!);
          if (g.slow[k]! > 0) c = [Math.round(c[0] * 0.75), Math.round(c[1] * 0.6), Math.round(c[2] * 0.3)];
          if (g.hazard[k]) c = [220, 60, 20];
          if (g.traversalCell[k]) c = [120, 60, 160];
        }
        const ch = grids[l]![j]![i]!;
        const mark = MARK[ch];
        for (let y = 0; y < S; y++) {
          for (let x = 0; x < S; x++) {
            const edge = x === 0 || y === 0;
            let px = edge ? ([c[0] * 0.85, c[1] * 0.85, c[2] * 0.85].map(Math.round) as Vec3) : c;
            if (mark && x >= 2 && y >= 2 && x < S - 2 && y < S - 2) px = mark;
            set(ox + i * S + x, (g.d - 1 - j) * S + y, px);
          }
        }
      }
    }
  }
  writeFileSync(png, encodePng(W, H, img));
  console.log(`wrote ${png} (${W}x${H}; layers left to right, +Z up)`);
}
w.dispose();

function encodePng(width: number, height: number, rgb: Uint8Array): Buffer {
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 3 + 1)] = 0;
    Buffer.from(rgb.buffer, rgb.byteOffset + y * width * 3, width * 3).copy(raw, y * (width * 3 + 1) + 1);
  }
  const table = new Int32Array(256).map((_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c;
  });
  const crc = (buf: Buffer) => {
    let c = -1;
    for (const b of buf) c = table[(c ^ b) & 0xff]! ^ (c >>> 8);
    return (c ^ -1) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
