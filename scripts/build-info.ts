// Issue #45: what a build stamps into the page (vite.config.ts) and into the server bundle
// (scripts/build-server.mjs), so each can tell whether the other is the same version.
//
//   __BUILD_ID__  "ab12cd3 2026-11-12" (a trailing + = built with changed tracked files): ties a
//                 telemetry report to a build, and the garage compares it with the server's
//                 /config.json to offer "Update available".
//   __SIM_HASH__  a content hash of src/sim/** and src/shared/**: the rules both sides run. The
//                 server refuses a hello whose hash differs from its own ("The game was updated").
//   __WHATS_NEW__ the latest CHANGELOG.md section as JSON (scripts/changelog.ts), shown once per
//                 version in the garage.
//
// Node-only (fs, crypto, git), loaded by Node's own TypeScript support from the .mjs scripts.

import { execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { latestSection, type WhatsNew } from './changelog.ts';

/** One source file: its repo-relative path (forward slashes) and its text. */
export interface Source {
  path: string;
  text: string;
}

/** The folders whose contents make the sim fingerprint. */
export const SIM_DIRS = ['src/sim', 'src/shared'] as const;

/**
 * The sim fingerprint of these files: sha256 over each path and text, in path order, with
 * CRLF read as LF (a Windows checkout and a Linux CI runner build the same hash). 12 hex digits.
 */
export function simHash(sources: readonly Source[]): string {
  const h = createHash('sha256');
  for (const s of [...sources].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))) {
    const text = s.text.replace(/\r\n/g, '\n');
    // Lengths frame each entry, so text cannot slide from one file into the next unnoticed.
    h.update(`${s.path}\0${Buffer.byteLength(text)}\0`);
    h.update(text);
  }
  return h.digest('hex').slice(0, 12);
}

/** Every file under src/sim and src/shared (dotfiles skipped), read from `root`. */
export function simSources(root: string): Source[] {
  const out: Source[] = [];
  const walk = (rel: string): void => {
    for (const e of fs.readdirSync(path.join(root, rel), { withFileTypes: true })) {
      if (e.name.startsWith('.')) continue;
      const child = `${rel}/${e.name}`;
      if (e.isDirectory()) walk(child);
      else if (e.isFile()) out.push({ path: child, text: fs.readFileSync(path.join(root, child), 'utf8') });
    }
  };
  for (const d of SIM_DIRS) walk(d);
  return out;
}

/** The sim fingerprint of the checkout at `root`. */
export function computeSimHash(root: string): string {
  return simHash(simSources(root));
}

/**
 * "ab12cd3 2026-11-12": the commit, a + when built with changed tracked files, and the commit's
 * date. The commit's date, not today's: the page (vite build) and the server (build-server.mjs)
 * are built in two processes, and a build:deploy that crossed midnight would otherwise give them
 * two ids, so every page would offer "Update available" for good. Untracked files do not count:
 * a deploy is built in a clean worktree whose only untracked entry is its node_modules link.
 * Without git (the Docker build context has no .git): "nogit <today>".
 */
export function buildId(root: string, today = new Date().toISOString().slice(0, 10)): string {
  try {
    const git = (cmd: string): string => execSync(`git ${cmd}`, { cwd: root, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
    return `${git('rev-parse --short HEAD')}${git('status --porcelain --untracked-files=no') ? '+' : ''} ${git('log -1 --format=%cs')}`;
  } catch {
    return `nogit ${today}`;
  }
}

/** The latest CHANGELOG.md section at `root`, or null (no changelog, or no section yet). */
export function readWhatsNew(root: string): WhatsNew | null {
  try {
    return latestSection(fs.readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8'));
  } catch {
    return null;
  }
}

export interface BuildInfo {
  buildId: string;
  simHash: string;
  whatsNew: WhatsNew | null;
}

export function buildInfo(root: string): BuildInfo {
  return { buildId: buildId(root), simHash: computeSimHash(root), whatsNew: readWhatsNew(root) };
}

/** The `define` map for Vite and esbuild (every value is a JS expression, here JSON). */
export function buildDefines(info: BuildInfo): Record<string, string> {
  return {
    __BUILD_ID__: JSON.stringify(info.buildId),
    __SIM_HASH__: JSON.stringify(info.simHash),
    __WHATS_NEW__: JSON.stringify(info.whatsNew),
  };
}
