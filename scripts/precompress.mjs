// Write .br and .gz next to every compressible file in dist/ (js, css, html, json, svg, wasm, glb),
// so the production server sends the 4 MB physics chunk as ~1.7 MB gzip / less as brotli
// without compressing on every request. `npm run build:deploy` runs it after `vite build`.
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';

const root = process.argv[2] ?? 'dist';
const COMPRESSIBLE = /\.(js|mjs|css|html|json|svg|wasm|txt|map|glb)$/;
let before = 0;
let br = 0;
let gz = 0;
function walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const s = statSync(p);
    if (s.isDirectory()) walk(p);
    else if (COMPRESSIBLE.test(name) && s.size >= 1024) {
      const data = readFileSync(p);
      const b = brotliCompressSync(data, { params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_SIZE_HINT]: data.length } });
      const g = gzipSync(data, { level: 9 });
      writeFileSync(`${p}.br`, b);
      writeFileSync(`${p}.gz`, g);
      before += data.length;
      br += b.length;
      gz += g.length;
    }
  }
}
walk(root);
const mb = (n) => `${(n / 1048576).toFixed(2)} MB`;
console.log(`precompressed ${root}: ${mb(before)} -> brotli ${mb(br)}, gzip ${mb(gz)}`);
