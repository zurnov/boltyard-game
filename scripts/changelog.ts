// Issue #45: CHANGELOG.md as text in, text out (Keep a Changelog headings:
// `## [0.1.1] - 2026-11-15`). Written by scripts/release.ts; read by the release workflow's notes
// step (.github/workflows/release.yml, which matches the heading's second word with brackets and a
// leading v removed, as findSection does) and by the build, which bundles the latest section as
// the garage's "What's new" (scripts/build-info.ts).

export type ReleaseKind = 'patch' | 'minor';

/** A changelog section: its version, its date (null if the heading has none) and its non-empty lines. */
export interface WhatsNew {
  version: string;
  date: string | null;
  lines: string[];
}

export const CHANGELOG_HEADER = `# Changelog

What changed in each release of BOLTYARD, newest first. \`npm run release -- <patch|minor>\` adds a
section from the commit subjects since the last tag; the planner rewrites it for players before
tagging. The newest section is shown once in the garage as "What's new".
`;

const VERSION_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

/** "0.1.0" + patch → "0.1.1"; + minor → "0.2.0". Plain X.Y.Z only. */
export function bumpVersion(version: string, kind: ReleaseKind): string {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
  if (!m) throw new Error(`package.json version "${version}" is not a plain X.Y.Z version`);
  const [major, minor, patch] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (kind === 'patch') return `${major}.${minor}.${patch + 1}`;
  if (kind === 'minor') return `${major}.${minor + 1}.0`;
  throw new Error(`release kind must be patch or minor, not "${String(kind)}"`);
}

/** A new section: the dated heading and one line per commit subject (merges and repeats left out). */
export function releaseSection(version: string, date: string, subjects: readonly string[]): string {
  const seen = new Set<string>();
  const items: string[] = [];
  for (const raw of subjects) {
    const s = raw.trim();
    if (!s || /^Merge (branch|pull request|remote-tracking branch|tag) /.test(s) || seen.has(s)) continue;
    seen.add(s);
    items.push(`- ${s}`);
  }
  if (!items.length) items.push('- No changes listed.');
  return `## [${version}] - ${date}\n\n${items.join('\n')}\n`;
}

const lf = (s: string): string => s.replace(/\r\n/g, '\n');

/** The version a `## ` heading names (brackets and a leading v removed), as the release workflow reads it. */
function headingVersion(line: string): string {
  const word = line.replace(/[[\]]/g, '').split(/\s+/)[1] ?? '';
  return word.replace(/^v/, '');
}

/**
 * The section put above the newest one already there (an `## [Unreleased]` block stays on top),
 * below the file's own heading and introduction. No file yet: CHANGELOG_HEADER, then the section.
 */
export function prependSection(md: string | null, section: string): string {
  if (md === null || !md.trim()) return `${CHANGELOG_HEADER}\n${section}`;
  const lines = lf(md).split('\n');
  const at = lines.findIndex((l) => l.startsWith('## ') && VERSION_RE.test(headingVersion(l)));
  if (at < 0) return `${lf(md).replace(/\n*$/, '\n')}\n${section}`;
  return [...lines.slice(0, at), ...section.split('\n'), ...lines.slice(at)].join('\n');
}

function sections(md: string): WhatsNew[] {
  const out: WhatsNew[] = [];
  let cur: WhatsNew | null = null;
  for (const line of lf(md).split('\n')) {
    if (line.startsWith('## ')) {
      const version = headingVersion(line);
      const date = /\b(\d{4}-\d{2}-\d{2})\b/.exec(line)?.[1] ?? null;
      cur = VERSION_RE.test(version) ? { version, date, lines: [] } : null;
      if (cur) out.push(cur);
      continue;
    }
    if (line.startsWith('# ')) cur = null;
    else if (cur && line.trim()) cur.lines.push(line.trimEnd());
  }
  return out;
}

/** The newest released section (an `[Unreleased]` block is not one), or null. */
export function latestSection(md: string): WhatsNew | null {
  return sections(md)[0] ?? null;
}

/** The section for this version, or null. */
export function findSection(md: string, version: string): WhatsNew | null {
  return sections(md).find((s) => s.version === version) ?? null;
}
