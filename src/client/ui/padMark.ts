// The controller mark (issue #68): pad use is disclosed in the online lobby and on the scoreboard.
// A small gamepad drawn inline (no emoji: the same on every system), with its meaning as the
// accessible name and the hover text. Styled by `.pad-mark` (ui/hud/hud.css, net/online.css).

/** Hover text and accessible name of the mark. */
export const PAD_MARK_TEXT = 'Plays with a controller';

const GLYPH =
  '<svg viewBox="0 0 24 16" width="1.25em" height="0.85em" aria-hidden="true" focusable="false"><path fill="currentColor" d="M6.5 1h11a5.5 5.5 0 0 1 5.4 4.4l.9 5.1a3.6 3.6 0 0 1-6.3 3L15.6 11H8.4l-1.9 2.5a3.6 3.6 0 0 1-6.3-3l.9-5.1A5.5 5.5 0 0 1 6.5 1Zm.5 3.2v1.9H5.1v1.6H7v1.9h1.6V7.7h1.9V6.1H8.6V4.2H7Zm9.6 1.1a1.1 1.1 0 1 0 0 2.2 1.1 1.1 0 0 0 0-2.2Zm2.4 2.4a1.1 1.1 0 1 0 0 2.2 1.1 1.1 0 0 0 0-2.2Z"/></svg>';

/** The mark as HTML (a span with the glyph). */
export function padMarkHtml(): string {
  return `<span class="pad-mark" role="img" aria-label="${PAD_MARK_TEXT}" title="${PAD_MARK_TEXT}">${GLYPH}</span>`;
}
