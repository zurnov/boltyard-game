// Issue #50, the client side of a drained deploy: a server that is updating refuses new rooms
// (`denied` 'updating') and, once its last match is over, closes with `error` 'updating'. The
// Online panel shows the server's words as a calm notice that stays, instead of a red line that
// fades or a "lost the connection"; whatever a server sends, the panel shows readable text.

import { describe, expect, it } from 'vitest';
import { refusalNotice } from '../src/client/net/refusalNotice';

describe('how the Online panel shows a server refusal', () => {
  it('"server updating" stays on screen, in a calm tone, with the server\'s words', () => {
    expect(refusalNotice({ t: 'denied', code: 'updating', message: 'Server updating — back in a few minutes' })).toEqual({
      text: 'Server updating — back in a few minutes',
      tone: '',
      transientMs: 0,
    });
    expect(refusalNotice({ t: 'error', code: 'updating', message: 'Server updating — back in a few minutes' })).toMatchObject({ text: 'Server updating — back in a few minutes', tone: '' });
  });

  it('"the game was updated" (issue #45, a page built from other rules) is calm and stays, with or without the server\'s words', () => {
    expect(refusalNotice({ t: 'error', code: 'updated', message: 'The game was updated. Reload the page to play online.' })).toEqual({ text: 'The game was updated. Reload the page to play online.', tone: '', transientMs: 0, reload: true });
    expect(refusalNotice({ t: 'error', code: 'updated' } as never).text).toMatch(/updated.*reload/i);
  });

  it('other refusals stay as before: red; a denied request fades after 6 s, an error stays', () => {
    expect(refusalNotice({ t: 'denied', code: 'room-full', message: 'That room is full' })).toEqual({ text: 'That room is full', tone: 'bad', transientMs: 6000 });
    expect(refusalNotice({ t: 'error', code: 'join-code', message: 'Wrong join code — ask whoever runs the server' })).toEqual({ text: 'Wrong join code — ask whoever runs the server', tone: 'bad', transientMs: 0 });
  });

  it('a refusal without readable text still says something sensible, and never more than a line', () => {
    const bad = (message: unknown, code: unknown = 'updating') => refusalNotice({ t: 'denied', code, message } as never);
    expect(bad(undefined).text).toBe('Server updating — back in a few minutes');
    expect(bad(42).text).toBe('Server updating — back in a few minutes');
    expect(bad('   ').text).toBe('Server updating — back in a few minutes');
    expect(bad(undefined, 'room-full').text).toBe('The server refused that request');
    expect(bad(undefined, null)).toMatchObject({ text: 'The server refused that request' });
    const long = bad('x'.repeat(5000) + '\nsecond line', 'other').text;
    expect(long.length).toBeLessThanOrEqual(200);
    expect(long).not.toContain('\n');
  });
});
