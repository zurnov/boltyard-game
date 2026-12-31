// Issue #45: the release script (`npm run release -- <patch|minor>`, then `-- tag`). It bumps
// package.json, puts a CHANGELOG.md section from the commit subjects since the last tag above the
// others (for the planner to rewrite), and — once the planner is happy — commits and makes an
// annotated tag. It never pushes. Run here on a throwaway git repository in the temp folder;
// never on the real one.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { prepareRelease, tagRelease } from '../scripts/release';

let repo = '';
const git = (...args: string[]): string => execFileSync('git', args, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const write = (file: string, text: string): void => fs.writeFileSync(path.join(repo, file), text);
const read = (file: string): string => fs.readFileSync(path.join(repo, file), 'utf8');
const commit = (subject: string): void => {
  write('work.txt', `${subject}\n${Math.random()}\n`);
  git('add', '-A');
  git('commit', '-q', '-m', subject, '-m', 'A body line that is not a subject.');
};
const version = (): string => (JSON.parse(read('package.json')) as { version: string }).version;

beforeEach(() => {
  repo = fs.mkdtempSync(path.join(os.tmpdir(), 'boltyard-release-'));
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'Release Test');
  git('config', 'user.email', 'release-test@example.invalid');
  git('config', 'commit.gpgsign', 'false');
  git('config', 'tag.gpgsign', 'false');
  write('package.json', `${JSON.stringify({ name: 'boltyard', version: '0.1.0', private: true }, null, 2)}\n`);
  write('package-lock.json', `${JSON.stringify({ name: 'boltyard', version: '0.1.0', lockfileVersion: 3, packages: { '': { name: 'boltyard', version: '0.1.0' } } }, null, 2)}\n`);
  write('CHANGELOG.md', '# Changelog\n\nIntro.\n');
  commit('Start');
  commit('Add the garage');
});

afterEach(() => {
  fs.rmSync(repo, { recursive: true, force: true });
});

describe('the release script on a scratch repository', () => {
  it('prepares a patch release: version bumped in package.json and its lock, a section from every commit so far', () => {
    const r = prepareRelease(repo, 'patch', '2026-11-15');
    expect(r).toMatchObject({ version: '0.1.1', tag: 'v0.1.1', previousTag: null });
    expect(version()).toBe('0.1.1');
    const lock = JSON.parse(read('package-lock.json')) as { version: string; packages: Record<string, { version: string }> };
    expect([lock.version, lock.packages['']!.version]).toEqual(['0.1.1', '0.1.1']);
    expect(read('CHANGELOG.md')).toBe('# Changelog\n\nIntro.\n\n## [0.1.1] - 2026-11-15\n\n- Add the garage\n- Start\n');
    // Nothing is committed or tagged yet: the planner edits the section first.
    expect(git('tag', '--list')).toBe('');
    expect(git('status', '--porcelain')).toContain('CHANGELOG.md');
  });

  it('tags the release: one commit with the three files, an annotated tag carrying the notes', () => {
    prepareRelease(repo, 'patch', '2026-11-15');
    write('CHANGELOG.md', read('CHANGELOG.md').replace('- Start\n', '- The garage opens faster\n'));
    const t = tagRelease(repo);
    expect(t.tag).toBe('v0.1.1');
    expect(git('status', '--porcelain')).toBe('');
    expect(git('log', '-1', '--format=%s')).toBe('Release v0.1.1');
    expect(git('show', '--stat', '--format=', 'HEAD').split('\n').map((l) => l.trim().split(/\s+/)[0])).toEqual(expect.arrayContaining(['CHANGELOG.md', 'package-lock.json', 'package.json']));
    expect(git('cat-file', '-t', 'v0.1.1')).toBe('tag'); // annotated, not lightweight
    expect(git('rev-parse', 'v0.1.1^{commit}')).toBe(git('rev-parse', 'HEAD'));
    const message = git('tag', '-l', '--format=%(contents)', 'v0.1.1');
    expect(message).toContain('BOLTYARD v0.1.1');
    expect(message).toContain('- The garage opens faster');
    // Never pushed: there is no remote, and none was asked for.
    expect(git('remote')).toBe('');
  });

  it('the next release lists only the commits since the last tag; a minor release resets the patch number', () => {
    prepareRelease(repo, 'patch', '2026-11-15');
    tagRelease(repo);
    commit('Fix the lobby timer');
    commit('Add the update chip');
    const r = prepareRelease(repo, 'minor', '2026-12-01');
    expect(r).toMatchObject({ version: '0.2.0', previousTag: 'v0.1.1' });
    const md = read('CHANGELOG.md');
    expect(md).toContain('## [0.2.0] - 2026-12-01\n\n- Add the update chip\n- Fix the lobby timer\n\n## [0.1.1] - 2026-11-15');
    expect(md.match(/Add the garage/g)).toHaveLength(1);
  });

  it('refuses to tag when the changelog has no section for the version, the tag exists, or other files changed', () => {
    prepareRelease(repo, 'patch', '2026-11-15');
    write('CHANGELOG.md', '# Changelog\n');
    expect(() => tagRelease(repo)).toThrow(/CHANGELOG\.md has no section for 0\.1\.1/);

    write('CHANGELOG.md', '# Changelog\n\n## [0.1.1] - 2026-11-15\n\n- ok\n');
    write('work.txt', 'an unrelated change\n');
    expect(() => tagRelease(repo)).toThrow(/work\.txt/);
    git('checkout', '--', 'work.txt');

    git('tag', '-a', 'v0.1.1', '-m', 'already there');
    expect(() => tagRelease(repo)).toThrow(/v0\.1\.1 already exists/);
  });

  it('refuses to prepare over a half-done release or uncommitted work', () => {
    write('work.txt', 'uncommitted\n');
    expect(() => prepareRelease(repo, 'patch', '2026-11-15')).toThrow(/uncommitted/);
    expect(version()).toBe('0.1.0');
  });
});
