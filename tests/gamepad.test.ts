// Issue #60: the browser side of the pad (src/client/gamepad.ts) over a fake navigator: the
// "Controllers need https" notice, and rumble played where the browser can (Chrome, Edge,
// Safari: `vibrationActuator`) and skipped silently where it cannot (Firefox).

import { describe, expect, it } from 'vitest';
import { Gamepads } from '../src/client/gamepad';
import { STD } from '../src/client/padMapping';
import type { GamepadLike } from '../src/client/padMapping';
import { RUMBLE } from '../src/client/padRumble';
import { fakePad } from './fakePad';

describe('controllers need https (#60)', () => {
  it('said once on an insecure page where the API is missing or lists nothing', () => {
    const missing = new Gamepads({}, false);
    missing.poll();
    expect(missing.takeHttpsNotice()).toBe(true);
    missing.poll();
    expect(missing.takeHttpsNotice()).toBe(false);
    const empty = new Gamepads({ getGamepads: () => [] }, false);
    empty.poll();
    expect(empty.takeHttpsNotice()).toBe(true);
  });

  it('never on a secure page, nor where the browser lists slots', () => {
    const secure = new Gamepads({}, true);
    secure.poll();
    expect(secure.takeHttpsNotice()).toBe(false);
    const slots = new Gamepads({ getGamepads: () => [null, null, null, null] }, false);
    slots.poll();
    expect(slots.takeHttpsNotice()).toBe(false);
  });

  it('a forbidden API (SecurityError) reads as no pads', () => {
    const g = new Gamepads({ getGamepads: () => { throw new Error('SecurityError'); } }, true);
    expect(g.poll().connected).toBe(false);
  });
});

describe('rumble (#60)', () => {
  const withActuator = (played: unknown[]): GamepadLike => ({ ...fakePad(), vibrationActuator: { effects: ['dual-rumble'], playEffect: (type: string, p: object) => (played.push({ type, ...p }), Promise.resolve('complete')) } }) as GamepadLike;

  it('plays a dual-rumble effect on the pad in use (Chrome)', () => {
    const played: unknown[] = [];
    const g = new Gamepads({ getGamepads: () => [withActuator(played)] }, true);
    g.poll();
    g.rumble(RUMBLE.hurt, 1000);
    expect(played).toEqual([{ type: 'dual-rumble', duration: 100, strongMagnitude: 0.3, weakMagnitude: 0.3 }]);
  });

  it('is skipped silently without an actuator (Firefox), or when the effect is not offered', () => {
    const firefox = new Gamepads({ getGamepads: () => [fakePad()] }, true);
    firefox.poll();
    expect(() => firefox.rumble(RUMBLE.destroyed, 0)).not.toThrow();
    const played: unknown[] = [];
    const noDual = { ...fakePad(), vibrationActuator: { effects: ['trigger-rumble'], playEffect: () => (played.push(1), Promise.resolve()) } } as GamepadLike;
    const g = new Gamepads({ getGamepads: () => [noDual] }, true);
    g.poll();
    g.rumble(RUMBLE.hurt, 0);
    expect(played).toEqual([]);
  });

  it('a rejected effect (hidden page) is swallowed', async () => {
    const reject = { ...fakePad(), vibrationActuator: { playEffect: () => Promise.reject(new Error('hidden')) } } as GamepadLike;
    const g = new Gamepads({ getGamepads: () => [reject] }, true);
    g.poll();
    expect(() => g.rumble(RUMBLE.hurt, 0)).not.toThrow();
    await new Promise((r) => setTimeout(r, 0));
  });
});

describe('menus skip snapshots that did not change (#65)', () => {
  const at = (timestamp: number, buttons: Record<number, number> = {}): GamepadLike => ({ ...fakePad({ buttons }), timestamp }) as GamepadLike;

  it('the same timestamps as the last poll: the held state again, no new edges; a new timestamp is read', () => {
    let list: (GamepadLike | null)[] = [at(1, { [STD.MENU]: 1 })];
    const g = new Gamepads({ getGamepads: () => list }, true);
    expect(g.poll(true).pressed).toEqual(['pause']);
    const steady = g.poll(true);
    expect(steady).toMatchObject({ connected: true, pressed: [], released: [], plugged: false, lost: false, buttons: 1 << STD.MENU });
    expect(steady.state.held.has('pause')).toBe(true);
    // the browser moves the timestamp whenever the pad's data changes: an unmoved one is not read again
    list = [at(1)];
    expect(g.poll(true).state.held.has('pause')).toBe(true);
    list = [at(2)];
    expect(g.poll(true).released).toEqual(['pause']);
    // a pad pulled out changes the slots: read at once
    list = [null];
    expect(g.poll(true)).toMatchObject({ lost: true, connected: false });
  });

  it('snapshots without a timestamp are always read, and the battle (no skipping) always reads', () => {
    const g = new Gamepads({ getGamepads: () => [fakePad({ buttons: { [STD.MENU]: 1 } })] }, true);
    g.poll(true);
    expect(g.poll(true).state.held.has('pause')).toBe(true);
    let list: GamepadLike[] = [at(5, { [STD.MENU]: 1 })];
    const b = new Gamepads({ getGamepads: () => list }, true);
    b.poll();
    list = [at(5)];
    expect(b.poll().released).toEqual(['pause']);
  });
});
