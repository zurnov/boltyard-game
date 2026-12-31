// The links to the privacy notice and terms, and the age line, as the game shows them in the
// account dialog, the Online panel and the Settings footer (src/client/ui/legal.ts, issue #43).
// The screens themselves are checked in headless Chrome by scripts/accounts-check.mjs.

import { describe, expect, it } from 'vitest';
import { ageLineHtml, legalLinksHtml } from '../src/client/ui/legal';

/** The <a> elements in an HTML string: href, the rest of the tag, and the text. */
const links = (html: string): { href: string; tag: string; text: string }[] =>
  [...html.matchAll(/<a ([^>]*)>([^<]*)<\/a>/g)].map((m) => ({ href: /href="([^"]*)"/.exec(m[1]!)?.[1] ?? '', tag: m[1]!, text: m[2]! }));

describe('privacy and terms links (#43)', () => {
  it('links /privacy and /terms on the page\'s own server, in a new tab that cannot reach back', () => {
    const l = links(legalLinksHtml());
    expect(l.map((x) => x.href)).toEqual(['/privacy', '/terms']);
    for (const x of l) {
      expect(x.tag).toContain('target="_blank"');
      expect(x.tag).toMatch(/rel="[^"]*noopener/);
      expect(x.text.trim()).not.toBe('');
    }
  });

  it('the age line from the issue, with a link to the notice', () => {
    const html = ageLineHtml();
    // issue #43: 'Age line on account creation: "You must be 13 or older (16 in some EU countries)"'
    expect(html).toContain('You must be 13 or older (16 in some EU countries)');
    expect(links(html).map((x) => x.href)).toEqual(['/privacy']);
  });
});
