// A count with its noun in the right number (issue #151: the pilot card read "1 robots lost").

import { describe, expect, it } from 'vitest';
import { plural } from '../src/client/ui/format';

describe('plural', () => {
  it('uses the singular for exactly one', () => {
    expect(`${plural(1, 'robot')} lost`).toBe('1 robot lost');
  });

  it('uses the plural for zero and for more than one', () => {
    expect(`${plural(0, 'robot')} lost`).toBe('0 robots lost');
    expect(`${plural(3, 'robot')} lost`).toBe('3 robots lost');
  });

  it('groups thousands like the other stat numbers', () => {
    expect(plural(12345, 'shot')).toBe('12,345 shots');
  });
});
