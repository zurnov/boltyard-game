// Issue #45: cut a release. Two steps, so the planner can rewrite the notes for players first:
//
//   npm run release -- patch      (or minor) bump package.json (and its lock), put a CHANGELOG.md
//                                 section from the commit subjects since the last v* tag on top
//   (edit CHANGELOG.md)
//   npm run release -- tag        commit those three files as "Release vX.Y.Z" and make the
//                                 annotated tag vX.Y.Z (its message carries the notes)
//   git push origin main vX.Y.Z   by hand: the pushed tag starts .github/workflows/release.yml,
//                                 which builds the deploy zip and takes its notes from CHANGELOG.md
//
// `npm run release -- patch --tag` does both steps at once. It never pushes.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { bumpVersion, findSection, prependSection, releaseSection, type ReleaseKind } from './changelog.ts';

/** The files a release commit holds; any other change stops `tag`. */
const RELEASE_FILES = ['package.json', 'package-lock.json', 'CHANGELOG.md'];
/** A first release would list the whole history: the newest this many, then a count. */
const MAX_SUBJECTS = 100;

function git(cwd: string, args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

function tryGit(cwd: string, args: string[]): string | null {
  try {
    return git(cwd, args);
  } catch {
    return null;
  }
}

/** Tracked files with changes (staged or not), as repo-relative paths. */
function changedFiles(cwd: string): string[] {
  // Not trimmed: each line starts with a two-letter status that may begin with a space.
  const out = execFileSync('git', ['status', '--porcelain', '--untracked-files=no'], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  return out
    .split('\n')
    .filter((l) => l.length > 3)
    .map((l) => l.slice(3).replace(/^"|"$/g, ''));
}

function readJson(file: string): Record<string, unknown> {
  return JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>;
}

function writeJson(file: string, data: unknown): void {
  fs.writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`);
}

function packageVersion(cwd: string): string {
  return String(readJson(path.join(cwd, 'package.json')).version);
}

export interface PreparedRelease {
  version: string;
  tag: string;
  /** The last v* tag the section's commits start after, or null (the first release). */
  previousTag: string | null;
  /** The section written to CHANGELOG.md. */
  section: string;
}

/** Step 1: bump the version and write the CHANGELOG.md section. Nothing is committed. */
export function prepareRelease(cwd: string, kind: ReleaseKind, date = new Date().toISOString().slice(0, 10)): PreparedRelease {
  const dirty = changedFiles(cwd);
  if (dirty.length) throw new Error(`uncommitted changes: ${dirty.join(', ')} — commit or discard them first`);
  const version = bumpVersion(packageVersion(cwd), kind);
  const tag = `v${version}`;
  if (tryGit(cwd, ['rev-parse', '-q', '--verify', `refs/tags/${tag}`])) throw new Error(`tag ${tag} already exists`);

  const previousTag = tryGit(cwd, ['describe', '--tags', '--abbrev=0', '--match', 'v*']) || null;
  const log = git(cwd, ['log', '--no-merges', '--format=%s', ...(previousTag ? [`${previousTag}..HEAD`] : ['HEAD'])]);
  const all = log ? log.split('\n') : [];
  const subjects = all.length > MAX_SUBJECTS ? [...all.slice(0, MAX_SUBJECTS), `… and ${all.length - MAX_SUBJECTS} earlier commits`] : all;
  const section = releaseSection(version, date, subjects);

  const pkgFile = path.join(cwd, 'package.json');
  writeJson(pkgFile, { ...readJson(pkgFile), version });
  const lockFile = path.join(cwd, 'package-lock.json');
  if (fs.existsSync(lockFile)) {
    const lock = readJson(lockFile);
    const packages = lock.packages as Record<string, Record<string, unknown>> | undefined;
    writeJson(lockFile, { ...lock, version, ...(packages?.[''] ? { packages: { ...packages, '': { ...packages[''], version } } } : {}) });
  }
  const mdFile = path.join(cwd, 'CHANGELOG.md');
  fs.writeFileSync(mdFile, prependSection(fs.existsSync(mdFile) ? fs.readFileSync(mdFile, 'utf8') : null, section));
  return { version, tag, previousTag, section };
}

/** Step 2: commit the release files and make the annotated tag for package.json's version. */
export function tagRelease(cwd: string): { version: string; tag: string } {
  const version = packageVersion(cwd);
  const tag = `v${version}`;
  if (tryGit(cwd, ['rev-parse', '-q', '--verify', `refs/tags/${tag}`])) throw new Error(`tag ${tag} already exists`);
  const mdFile = path.join(cwd, 'CHANGELOG.md');
  const notes = fs.existsSync(mdFile) ? findSection(fs.readFileSync(mdFile, 'utf8'), version) : null;
  if (!notes) throw new Error(`CHANGELOG.md has no section for ${version} — run \`npm run release -- patch\` (or minor) first`);
  const others = changedFiles(cwd).filter((f) => !RELEASE_FILES.includes(f));
  if (others.length) throw new Error(`changes outside the release files: ${others.join(', ')} — commit or discard them first`);

  const present = RELEASE_FILES.filter((f) => fs.existsSync(path.join(cwd, f)));
  git(cwd, ['add', '--', ...present]);
  if (tryGit(cwd, ['diff', '--cached', '--quiet']) === null) git(cwd, ['commit', '-q', '-m', `Release ${tag}`]);
  git(cwd, ['tag', '-a', tag, '-m', `BOLTYARD ${tag}\n\n${notes.lines.join('\n')}`]);
  return { version, tag };
}

function main(argv: string[]): void {
  const root = process.cwd();
  const [what, ...rest] = argv;
  try {
    if (what === 'patch' || what === 'minor') {
      const r = prepareRelease(root, what);
      console.log(`package.json → ${r.version}; CHANGELOG.md has a new section from the commits since ${r.previousTag ?? 'the start'}:\n\n${r.section}`);
      if (!rest.includes('--tag')) {
        console.log('Rewrite that section for players, then: npm run release -- tag');
        return;
      }
    } else if (what !== 'tag') {
      console.error('usage: npm run release -- <patch|minor> [--tag]   then   npm run release -- tag');
      process.exitCode = 2;
      return;
    }
    const t = tagRelease(root);
    const branch = tryGit(root, ['branch', '--show-current']) || 'main';
    console.log(`Tagged ${t.tag}. Nothing was pushed. To publish the release build: git push origin ${branch} ${t.tag}`);
  } catch (e) {
    console.error(`release: ${(e as Error).message}`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2));
