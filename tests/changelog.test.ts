// Issue #45: CHANGELOG.md, written by the release script (scripts/release.ts) and read twice:
// by the release workflow's notes step (.github/workflows/release.yml, by heading) and by the
// build, which bundles the latest section as the garage's "What's new". Pure text in, text out.

import { describe, expect, it } from 'vitest';
import { bumpVersion, CHANGELOG_HEADER, findSection, latestSection, prependSection, releaseSection } from '../scripts/changelog';

const SAMPLE = `# Changelog

Some words about this file.

## [Unreleased]

- not out yet

## [0.2.0] - 2026-12-01

### Added
- Parties
- Lobbies

Thanks for playing.

## [0.1.1] - 2026-11-15

- First tagged release
`;

describe('the release version', () => {
  it('a patch release bumps the last number, a minor one the middle and resets the last', () => {
    expect(bumpVersion('0.1.0', 'patch')).toBe('0.1.1');
    expect(bumpVersion('0.1.9', 'patch')).toBe('0.1.10');
    expect(bumpVersion('0.1.4', 'minor')).toBe('0.2.0');
    expect(bumpVersion('1.9.3', 'minor')).toBe('1.10.0');
  });

  it('refuses a version it cannot read and a kind it does not know', () => {
    expect(() => bumpVersion('0.1', 'patch')).toThrow(/0\.1/);
    expect(() => bumpVersion('0.1.0-rc1', 'patch')).toThrow();
    expect(() => bumpVersion('0.1.0', 'huge' as never)).toThrow(/patch or minor/);
  });
});

describe('a new section from the commit subjects since the last tag', () => {
  it('is a dated heading and one line per commit, newest first as given, merges left out', () => {
    expect(releaseSection('0.1.1', '2026-11-15', ['Fix the lobby timer', 'Merge branch x into main', 'Add the update chip', 'Fix the lobby timer'])).toBe(
      '## [0.1.1] - 2026-11-15\n\n- Fix the lobby timer\n- Add the update chip\n',
    );
  });

  it('says so when there were no commits', () => {
    expect(releaseSection('0.1.1', '2026-11-15', [])).toBe('## [0.1.1] - 2026-11-15\n\n- No changes listed.\n');
  });

  it('goes above the newest section, below the file heading, and Unreleased stays on top', () => {
    const out = prependSection(SAMPLE, releaseSection('0.2.1', '2026-12-02', ['A fix']));
    expect(out.indexOf('## [Unreleased]')).toBeLessThan(out.indexOf('## [0.2.1]'));
    expect(out.indexOf('## [0.2.1]')).toBeLessThan(out.indexOf('## [0.2.0]'));
    expect(out.startsWith('# Changelog\n\nSome words about this file.\n')).toBe(true);
    expect(out).toContain('- A fix\n\n## [0.2.0] - 2026-12-01');
  });

  it('starts the file when there is none, or when it has no section yet', () => {
    const section = releaseSection('0.1.1', '2026-11-15', ['One']);
    expect(prependSection(null, section)).toBe(`${CHANGELOG_HEADER}\n${section}`);
    expect(prependSection('# Changelog\n\nIntro.\n', section)).toBe(`# Changelog\n\nIntro.\n\n${section}`);
  });
});

describe('reading a section back', () => {
  it('the latest released section (Unreleased skipped): version, date and its lines', () => {
    expect(latestSection(SAMPLE)).toEqual({ version: '0.2.0', date: '2026-12-01', lines: ['### Added', '- Parties', '- Lobbies', 'Thanks for playing.'] });
  });

  it('finds a section by version the way the release workflow does (brackets and a v prefix are fine)', () => {
    expect(findSection(SAMPLE, '0.1.1')?.lines).toEqual(['- First tagged release']);
    expect(findSection('## v0.3.0\n\n- x\n', '0.3.0')).toEqual({ version: '0.3.0', date: null, lines: ['- x'] });
    expect(findSection(SAMPLE, '9.9.9')).toBeNull();
  });

  it('a changelog without a released section has no latest one; CRLF reads like LF', () => {
    expect(latestSection(CHANGELOG_HEADER)).toBeNull();
    expect(latestSection('## [Unreleased]\n\n- soon\n')).toBeNull();
    expect(latestSection('## [0.1.1] - 2026-11-15\r\n\r\n- One\r\n')).toEqual({ version: '0.1.1', date: '2026-11-15', lines: ['- One'] });
  });
});
