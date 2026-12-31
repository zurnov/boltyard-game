// Static build for GitHub Pages or any plain file host: solo play against bots, no game server.
//   npm run build:pages -- --base=/my-repo/      (default /)
import { spawnSync } from 'node:child_process';
import { cpSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const base = process.argv.find((a) => a.startsWith('--base='))?.slice(7) || '/';
const built = spawnSync(process.execPath, ['node_modules/vite/bin/vite.js', 'build', `--base=${base}`], { stdio: 'inherit' });
if (built.status !== 0) process.exit(built.status ?? 1);
cpSync('deploy/pages', 'dist', { recursive: true });
// build:deploy moves the source maps next to the server; a static host has no use for them.
for (const f of readdirSync('dist', { recursive: true })) if (String(f).endsWith('.map')) rmSync(join('dist', String(f)));
