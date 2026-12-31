// Issue #65: the spatial focus picker (src/client/ui/nav/spatial.ts). Pure: the focused
// element's box, the boxes of the other focusable elements, and a direction go in; the index of
// the element focus should move to comes out (-1: nothing that way, focus stays).

import { describe, expect, it } from 'vitest';
import { pickNext, type NavRect } from '../src/client/ui/nav/spatial';

const r = (left: number, top: number, width = 100, height = 40): NavRect => ({ left, top, width, height });

describe('spatial focus picker (#65)', () => {
  // a 3 × 3 grid of 100 × 40 tiles, 20 px apart
  const grid = [0, 1, 2].flatMap((row) => [0, 1, 2].map((col) => r(col * 120, row * 60)));
  const centre = grid[4]!;

  it('a grid: each direction moves to the neighbour on that side', () => {
    expect(pickNext(centre, grid, 'up')).toBe(1);
    expect(pickNext(centre, grid, 'down')).toBe(7);
    expect(pickNext(centre, grid, 'left')).toBe(3);
    expect(pickNext(centre, grid, 'right')).toBe(5);
  });

  it('nothing that way: -1 (focus stays at the edge, no wrapping)', () => {
    expect(pickNext(grid[0]!, grid, 'up')).toBe(-1);
    expect(pickNext(grid[0]!, grid, 'left')).toBe(-1);
    expect(pickNext(grid[8]!, grid, 'down')).toBe(-1);
    expect(pickNext(grid[8]!, grid, 'right')).toBe(-1);
    expect(pickNext(centre, [], 'down')).toBe(-1);
  });

  it('the focused element itself (same box) is never picked', () => {
    expect(pickNext(centre, [r(120, 60)], 'down')).toBe(-1);
  });

  it('an element beside, a little lower, is not "down" from here', () => {
    expect(pickNext(r(0, 0), [r(120, 8)], 'down')).toBe(-1);
    expect(pickNext(r(0, 0), [r(120, 8)], 'right')).toBe(0);
  });

  it('down prefers the element in line below over a nearer one far off to the side', () => {
    const below = r(0, 300);
    const offSide = r(400, 60);
    expect(pickNext(r(0, 0), [offSide, below], 'down')).toBe(1);
  });

  it('down to a row of several: the one most in line with the focused element', () => {
    // a wide bar of buttons under a narrow tile at x 130..230
    const row = [r(0, 100), r(110, 100), r(220, 100)];
    expect(pickNext(r(130, 0), row, 'down')).toBe(1);
    // one long button under several small ones: every one of them goes down to it
    const long = [r(0, 100, 400, 40)];
    expect(pickNext(r(300, 0), long, 'down')).toBe(0);
  });

  it('the nearer of two in line wins (the next row, not the one after it)', () => {
    expect(pickNext(r(0, 0), [r(0, 200), r(0, 100)], 'down')).toBe(1);
    expect(pickNext(r(300, 0), [r(0, 0), r(150, 0)], 'left')).toBe(1);
  });

  it('right stays in the row: an element far right in line beats a nearer one above and to the right (the build screen)', () => {
    const showParts = r(167, 192, 111, 29);
    const subTabAbove = r(257, 98, 127, 29);
    const robotName = r(1008, 159, 244, 25);
    expect(pickNext(showParts, [subTabAbove, robotName], 'right')).toBe(1);
  });

  it('a settings form: down from a control in the right column goes to the next control, not the label-side button', () => {
    const select1 = r(300, 0, 160, 30);
    const leftButton = r(0, 50, 80, 30);
    const select2 = r(300, 60, 160, 30);
    expect(pickNext(select1, [leftButton, select2], 'down')).toBe(1);
  });
});
