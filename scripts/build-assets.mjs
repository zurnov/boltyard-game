// Scenery asset build (Stage 11): source models in assets-src/models/ (.glb / .gltf) →
// optimised GLBs in public/models/ (shipped by Vite to dist/models/) plus
// public/models/manifest.json, which the client's ModelLibrary reads.
//
// Per model: dedup → weld → join (fewer primitives per material) → prune → texture check
// (resized to ≤ MAX_TEX with sharp when installed; otherwise an over-size texture fails the
// build) → meshopt compression (EXT_meshopt_compression; the client decodes it with three's
// MeshoptDecoder). The manifest records id, file, triangle count, bytes, source and licence.
//
// Fails (exit 1) when a model has no licence entry in assets-src/credits.json, when the entry
// lacks a field, or when its licence is not on the allow-list. Run: npm run build:assets
// (ASSETS_CREDITS=<file> / ASSETS_SRC=<dir> point it at another licence record / source folder;
// tests use them to prove the failures.)
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import { Logger, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, join as joinPrims, meshopt, prune, weld } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';

const SRC = process.env.ASSETS_SRC ?? 'assets-src/models';
const OUT = 'public/models';
const CREDITS = process.env.ASSETS_CREDITS ?? 'assets-src/credits.json';
const MAX_TEX = 1024;
/** Licences we accept for anything that ships (verified on the source page for outside work). */
export const ALLOWED_LICENCES = ['CC0-1.0', 'BOLTYARD-own'];
const FIELDS = ['name', 'author', 'source', 'licence', 'fetched'];

await MeshoptEncoder.ready;
await MeshoptDecoder.ready;
const io = new NodeIO()
  .setLogger(new Logger(Logger.Verbosity.WARN)).registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });

const credits = JSON.parse(readFileSync(CREDITS, 'utf8')).models ?? {};
// no source folder (or an empty one) = no models: an empty manifest
const files = existsSync(SRC) ? readdirSync(SRC).filter((f) => /\.(glb|gltf)$/i.test(f)).sort() : [];
const errors = [];
for (const f of files) {
  const id = basename(f, extname(f));
  const c = credits[id];
  if (!c) {
    errors.push(`${f}: no licence entry in ${CREDITS}`);
    continue;
  }
  for (const k of FIELDS) if (!c[k] || typeof c[k] !== 'string') errors.push(`${f}: licence entry is missing "${k}"`);
  if (c.licence && !ALLOWED_LICENCES.includes(c.licence)) errors.push(`${f}: licence "${c.licence}" is not allowed (${ALLOWED_LICENCES.join(', ')})`);
}
if (errors.length) {
  for (const e of errors) console.error(`build-assets: ${e}`);
  console.error('build-assets: FAILED — nothing written');
  process.exit(1);
}

let sharp = null;
try {
  sharp = (await import('sharp')).default;
} catch {
  /* optional: only needed to resize big textures */
}

mkdirSync(OUT, { recursive: true });
for (const f of readdirSync(OUT)) if (f.endsWith('.glb')) rmSync(join(OUT, f));
const manifest = { generated: 'scripts/build-assets.mjs — do not edit by hand', models: [] };
let srcBytes = 0;
let outBytes = 0;
for (const f of files) {
  const id = basename(f, extname(f));
  const doc = await io.read(join(SRC, f));
  // textures: none in our own models; outside ones get resized or the build fails
  for (const t of doc.getRoot().listTextures()) {
    const size = t.getSize();
    if (size && Math.max(...size) > MAX_TEX) {
      if (!sharp) {
        console.error(`build-assets: ${f}: texture ${t.getName() || t.getURI()} is ${size.join('x')} (> ${MAX_TEX}); install sharp (npm i -D sharp) to resize it`);
        process.exit(1);
      }
      const { textureCompress } = await import('@gltf-transform/functions');
      await doc.transform(textureCompress({ encoder: sharp, resize: [MAX_TEX, MAX_TEX] }));
      break;
    }
  }
  await doc.transform(dedup(), weld(), joinPrims(), prune(), meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
  let tris = 0;
  for (const mesh of doc.getRoot().listMeshes())
    for (const p of mesh.listPrimitives()) {
      const idx = p.getIndices();
      tris += Math.floor((idx ? idx.getCount() : p.getAttribute('POSITION').getCount()) / 3);
    }
  const file = `${id}.glb`;
  await io.write(join(OUT, file), doc);
  const bytes = statSync(join(OUT, file)).size;
  const sb = statSync(join(SRC, f)).size;
  srcBytes += sb;
  outBytes += bytes;
  const c = credits[id];
  manifest.models.push({ id, file, triangles: tris, bytes, name: c.name, author: c.author, source: c.source, licence: c.licence, fetched: c.fetched });
  console.log(`${id.padEnd(10)} ${String(tris).padStart(5)} tris  ${String(sb).padStart(7)} → ${String(bytes).padStart(6)} bytes  ${c.licence}`);
}
writeFileSync(join(OUT, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`build-assets: ${files.length} model(s), ${srcBytes} → ${outBytes} bytes; wrote ${OUT}/manifest.json`);
if (!existsSync(join(OUT, 'manifest.json'))) process.exit(1);
