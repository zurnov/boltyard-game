// Issue #45: the sim fingerprint. SIM_HASH is computed at build time from the contents of
// src/sim/** and src/shared/** (scripts/build-info.ts) and goes into both the page and the server
// bundle; a page whose fingerprint differs from the server's is told to reload. These tests pin
// that the fingerprint follows the rules' source files, and only them.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildId, simHash, simSources } from '../scripts/build-info';

const ROOT = path.resolve(__dirname, '..');

describe('BUILD_ID, the same for the page and the server of one deploy', () => {
  it("is the commit and the commit's date, whatever day each half is built on (a build:deploy across midnight)", () => {
    const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'boltyard-buildid-'));
    try {
      const git = (...args: string[]): string => execFileSync('git', args, { cwd: repo, encoding: 'utf8', env: { ...process.env, GIT_COMMITTER_DATE: '2026-11-12T12:00:00Z', GIT_AUTHOR_DATE: '2026-11-12T12:00:00Z' } }).trim();
      git('init', '-q');
      fs.writeFileSync(path.join(repo, 'a.txt'), 'a\n');
      git('add', '-A');
      git('-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'one');
      const sha = git('rev-parse', '--short', 'HEAD');
      expect(buildId(repo, '2026-11-14')).toBe(`${sha} 2026-11-12`);
      expect(buildId(repo, '2026-11-15')).toBe(buildId(repo, '2026-11-14'));
      fs.writeFileSync(path.join(repo, 'a.txt'), 'changed\n');
      expect(buildId(repo)).toBe(`${sha}+ 2026-11-12`);
    } finally {
      fs.rmSync(repo, { recursive: true, force: true });
    }
  });

  it('without git (a Docker build context) it says so, with the day it was built', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'boltyard-nogit-'));
    try {
      // Not inside any repository: the temp folder. (GIT_DIR pointing nowhere keeps a parent repo out.)
      const prev = process.env.GIT_DIR;
      process.env.GIT_DIR = path.join(dir, 'no-such-git-dir');
      try {
        expect(buildId(dir, '2026-11-14')).toBe('nogit 2026-11-14');
      } finally {
        if (prev === undefined) delete process.env.GIT_DIR;
        else process.env.GIT_DIR = prev;
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('SIM_HASH, the fingerprint of the rules both sides run', () => {
  const sources = simSources(ROOT);

  it('reads every file under src/sim and src/shared, and nothing of the client or server', () => {
    const paths = sources.map((s) => s.path);
    expect(paths).toContain('src/sim/physics.ts');
    expect(paths).toContain('src/shared/net/protocol.ts');
    expect(paths.every((p) => p.startsWith('src/sim/') || p.startsWith('src/shared/'))).toBe(true);
    // Paths are repo-relative with forward slashes on every OS, so Windows and Linux builds agree.
    expect(paths.some((p) => p.includes('\\'))).toBe(false);
  });

  it('changes when a file under src/sim changes', () => {
    const before = simHash(sources);
    const i = sources.findIndex((s) => s.path === 'src/sim/physics.ts');
    const edited = sources.map((s, j) => (j === i ? { ...s, text: `${s.text}\n// one more line\n` } : s));
    expect(simHash(edited)).not.toBe(before);
  });

  it('changes when a file under src/sim is added, removed or renamed', () => {
    const before = simHash(sources);
    expect(simHash([...sources, { path: 'src/sim/extra.ts', text: 'export const x = 1;\n' }])).not.toBe(before);
    expect(simHash(sources.slice(1))).not.toBe(before);
    expect(simHash(sources.map((s, j) => (j === 0 ? { ...s, path: `${s.path}.moved` } : s)))).not.toBe(before);
  });

  it('is the same on a Windows (CRLF) checkout and a Linux one, and whatever order the files are read in', () => {
    const lf = [
      { path: 'src/sim/a.ts', text: 'line 1\nline 2\n' },
      { path: 'src/shared/b.ts', text: 'export {};\n' },
    ];
    const crlf = [
      { path: 'src/shared/b.ts', text: 'export {};\r\n' },
      { path: 'src/sim/a.ts', text: 'line 1\r\nline 2\r\n' },
    ];
    expect(simHash(crlf)).toBe(simHash(lf));
  });

  it('cannot be fooled by moving text from the end of one file to the start of the next', () => {
    const a = [
      { path: 'src/sim/a.ts', text: 'ab' },
      { path: 'src/sim/b.ts', text: 'c' },
    ];
    const b = [
      { path: 'src/sim/a.ts', text: 'a' },
      { path: 'src/sim/b.ts', text: 'bc' },
    ];
    expect(simHash(a)).not.toBe(simHash(b));
  });

  it('is a short lowercase hex string', () => {
    expect(simHash(sources)).toMatch(/^[0-9a-f]{12}$/);
  });
});
