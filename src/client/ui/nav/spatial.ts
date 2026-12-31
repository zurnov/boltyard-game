// The spatial focus picker (issue #65). Pure: which focusable element the D-pad, the left stick
// or an arrow key moves the focus to. MenuNav.ts (the DOM side) hands it the focused element's
// box and the boxes of every other focusable element in the top-most layer.
//
// A candidate counts as being on that side only if its centre lies past the focused element's
// far edge (down: centre below its bottom edge), so an element beside it, a little lower, is
// "right", never "down". Among those the lowest score wins:
//
//   gap along the direction + k × gap across it + ¼ × centre offset across it
//
// Gaps are between the boxes' edges (0 when they overlap on that axis), so the next row beats the
// row after it, an element in line beats a nearer one far off to the side, and in a row of
// several the one most in line wins. k is 2 up / down and 30 left / right (the W3C spatial
// navigation draft's weights): a sideways move keeps to its row even past a nearer element
// above or below it. Nothing on that side: -1, focus stays (no wrapping), the
// way console menus stop at the edge of a list or grid.

export type NavDir = 'up' | 'down' | 'left' | 'right';

/** A box in screen pixels (a DOMRect fits). */
export interface NavRect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/** Weight of the gap across the move: up / down may drift sideways; left / right keep to the row. */
const ACROSS_GAP_VERTICAL = 2;
const ACROSS_GAP_HORIZONTAL = 30;
const ACROSS_OFFSET = 0.25;

/** Index in `candidates` of the element to move to from `from` in `dir`, or -1. */
export function pickNext(from: NavRect, candidates: readonly NavRect[], dir: NavDir): number {
  const vertical = dir === 'up' || dir === 'down';
  const sign = dir === 'down' || dir === 'right' ? 1 : -1;
  // along: the axis of the direction; across: the other one
  const fA0 = vertical ? from.top : from.left;
  const fA1 = fA0 + (vertical ? from.height : from.width);
  const fC0 = vertical ? from.left : from.top;
  const fC1 = fC0 + (vertical ? from.width : from.height);
  const fCm = (fC0 + fC1) / 2;
  let best = -1;
  let bestScore = Infinity;
  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i]!;
    const a0 = vertical ? c.top : c.left;
    const a1 = a0 + (vertical ? c.height : c.width);
    const c0 = vertical ? c.left : c.top;
    const c1 = c0 + (vertical ? c.width : c.height);
    const am = (a0 + a1) / 2;
    if (sign > 0 ? !(am > fA1) : !(am < fA0)) continue;
    const along = Math.max(0, sign > 0 ? a0 - fA1 : fA0 - a1);
    const across = Math.max(0, c0 - fC1, fC0 - c1);
    const score = along + (vertical ? ACROSS_GAP_VERTICAL : ACROSS_GAP_HORIZONTAL) * across + ACROSS_OFFSET * Math.abs((c0 + c1) / 2 - fCm);
    if (score < bestScore) {
      bestScore = score;
      best = i;
    }
  }
  return best;
}
