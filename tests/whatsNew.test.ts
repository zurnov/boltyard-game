// Issue #45: "What's new" — the latest CHANGELOG.md section (bundled at build time) shown once per
// version in the garage. A brand-new pilot still in the first-time flow is not shown release
// notes: the version is just remembered. Pure decisions and the dialog's text.

import { describe, expect, it } from 'vitest';
import { whatsNewAction, whatsNewHtml, type WhatsNewNotes } from '../src/client/ui/garage/whatsNew';

const notes: WhatsNewNotes = { version: '0.2.0', date: '2026-12-01', lines: ['### Added', '- Parties', '- **Lobbies** with `codes`', 'Thanks for playing.'] };
const base = { notes, seen: '0.1.1' as string | null, firstRunPending: false };

describe('when the garage shows What\'s new', () => {
  it('once for a version the player has not seen', () => {
    expect(whatsNewAction(base)).toBe('show');
    expect(whatsNewAction({ ...base, seen: '0.2.0' })).toBe('none');
  });

  it('to a player from before this feature (nothing seen yet, first-time flow long done)', () => {
    expect(whatsNewAction({ ...base, seen: null })).toBe('show');
  });

  it('a new pilot in the first-time flow gets no release notes: the version is only remembered', () => {
    expect(whatsNewAction({ ...base, seen: null, firstRunPending: true })).toBe('mark');
  });

  it('a returning player in the middle of a first-time step waits until it is done', () => {
    expect(whatsNewAction({ ...base, firstRunPending: true })).toBe('none');
  });

  it('nothing when the build carries no notes', () => {
    expect(whatsNewAction({ ...base, notes: null })).toBe('none');
    expect(whatsNewAction({ ...base, notes: { ...notes, lines: [] } })).toBe('none');
  });
});

describe('the What\'s new text', () => {
  it('headings, a list and paragraphs; markdown marks dropped; everything escaped', () => {
    expect(whatsNewHtml(notes)).toBe('<h4>Added</h4><ul><li>Parties</li><li>Lobbies with codes</li></ul><p>Thanks for playing.</p>');
    expect(whatsNewHtml({ ...notes, lines: ['- <script>x</script> & more'] })).toBe('<ul><li>&lt;script&gt;x&lt;/script&gt; &amp; more</li></ul>');
  });

  it('a long section is cut short with a count', () => {
    const lines = Array.from({ length: 30 }, (_, i) => `- Change ${i + 1}`);
    const html = whatsNewHtml({ ...notes, lines });
    expect(html.match(/<li>/g)).toHaveLength(13);
    expect(html).toContain('<li>Change 12</li><li>… and 18 more</li>');
  });
});
