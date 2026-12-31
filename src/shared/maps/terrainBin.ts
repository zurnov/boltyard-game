// A baked terrain as a file (issue #92): what `npm run bake:terrain` writes, for tools (the
// browser editor, #98) and for a map that would rather load its heights than bake them
// (`heights: decodeTerrain(bytes).heights`). Lossless: load gives back the same bytes.
//
// Layout, little-endian: 'BYTR', u16 version (1), u16 bytes per height (4), u32 cols, u32 rows,
// f64 cell, f64 origin x, f64 origin z, f64 reserved (0); then (rows + 1) × (cols + 1) float32
// heights, row by row. 48 bytes of header. (Float32, not the 16 bits the issue first proposed:
// 16 bits would need heights rounded to a step, which bends exact grades; see terrainKit.ts
// bakeFeatures. A 200 × 150 m map on 2 m cells is about 31 KB.)

import type { BakedTerrain, TerrainDef } from './terrain';

const MAGIC = 0x52545942; // 'BYTR' read as a little-endian u32
const VERSION = 1;
const HEADER = 48;

/** The terrain (its grid and baked heights) as file bytes. */
export function encodeTerrain(t: BakedTerrain): Uint8Array {
  const n = t.heights.length;
  const bytes = new Uint8Array(HEADER + 4 * n);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, MAGIC, true);
  view.setUint16(4, VERSION, true);
  view.setUint16(6, 4, true);
  view.setUint32(8, t.cols, true);
  view.setUint32(12, t.rows, true);
  view.setFloat64(16, t.cell, true);
  view.setFloat64(24, t.origin[0], true);
  view.setFloat64(32, t.origin[1], true);
  for (let i = 0; i < n; i++) view.setFloat32(HEADER + 4 * i, t.heights[i]!, true);
  return bytes;
}

/** A terrain (its grid and heights) from file bytes. */
export function decodeTerrain(bytes: Uint8Array): TerrainDef {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.byteLength < HEADER || view.getUint32(0, true) !== MAGIC) throw new Error('terrainBin: not a terrain file');
  const version = view.getUint16(4, true);
  const size = view.getUint16(6, true);
  if (version !== VERSION || size !== 4) throw new Error(`terrainBin: version ${version} with ${size}-byte heights is not readable here`);
  const cols = view.getUint32(8, true);
  const rows = view.getUint32(12, true);
  const n = (cols + 1) * (rows + 1);
  if (bytes.byteLength !== HEADER + 4 * n) throw new Error(`terrainBin: ${bytes.byteLength} bytes for ${cols} × ${rows} cells`);
  const heights = new Float32Array(n);
  for (let i = 0; i < n; i++) heights[i] = view.getFloat32(HEADER + 4 * i, true);
  return { origin: [view.getFloat64(24, true), view.getFloat64(32, true)], cell: view.getFloat64(16, true), cols, rows, heights };
}
