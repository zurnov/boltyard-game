// Issue #44: before the big chunks load, main.ts asks whether this browser and device can play
// at all. A phone, a tablet without a mouse, or a browser without WebGL 2, WebAssembly or pointer
// lock gets a clear page saying what is missing instead of a broken battle.

import { describe, expect, it } from 'vitest';
import { checkCapabilities, type DeviceFeatures } from '../src/client/capability';

/** A desktop browser with a mouse: everything the game needs. */
const desktop: DeviceFeatures = { webgl2: true, webAssembly: true, pointerLock: true, finePointer: true, gamepad: false };

describe('the capability check', () => {
  it('lets a desktop browser with a mouse play', () => {
    expect(checkCapabilities(desktop)).toEqual({ ok: true });
  });

  it('stops a browser without WebGL 2, naming it and advising hardware acceleration or another browser', () => {
    const v = checkCapabilities({ ...desktop, webgl2: false });
    expect(v.ok).toBe(false);
    if (v.ok) return;
    expect(v.missing).toBe('webgl2');
    expect(v.text).toMatch(/WebGL 2/);
    expect(v.advice).toMatch(/hardware acceleration/i);
    expect(v.canContinue).toBe(false);
  });

  it('stops a browser without WebAssembly (the physics engine), with no way to carry on', () => {
    const v = checkCapabilities({ ...desktop, webAssembly: false });
    expect(v.ok).toBe(false);
    if (v.ok) return;
    expect(v.missing).toBe('webassembly');
    expect(v.text).toMatch(/WebAssembly/);
    expect(v.canContinue).toBe(false);
  });

  it('warns a browser without pointer lock that the mouse cannot aim, but lets the player carry on to the garage', () => {
    const v = checkCapabilities({ ...desktop, pointerLock: false });
    expect(v.ok).toBe(false);
    if (v.ok) return;
    expect(v.missing).toBe('pointer-lock');
    expect(v.text).toMatch(/aim/);
    expect(v.canContinue).toBe(true);
  });

  it('shows a phone the touch notice (open the link on a computer, with the link to copy), not the pointer-lock one', () => {
    const phone: DeviceFeatures = { webgl2: true, webAssembly: true, pointerLock: false, finePointer: false, gamepad: false };
    const v = checkCapabilities(phone);
    expect(v.ok).toBe(false);
    if (v.ok) return;
    expect(v.missing).toBe('touch-only');
    expect(v.text).toMatch(/keyboard and (a )?mouse/);
    expect(v.advice).toMatch(/computer/);
    expect(v.copyLink).toBe(true);
    expect(v.canContinue).toBe(true);
  });

  it('shows a touch-only tablet the touch notice even when it lacks WebGL 2 too', () => {
    const v = checkCapabilities({ ...desktop, finePointer: false, webgl2: false });
    expect(!v.ok && v.missing).toBe('touch-only');
  });

  it('still shows a touch-only tablet with a controller the touch notice until gamepad play lands (#60)', () => {
    const v = checkCapabilities({ ...desktop, finePointer: false, pointerLock: false, gamepad: true });
    expect(!v.ok && v.missing).toBe('touch-only');
  });

  it('lets a desktop with a mouse play whether or not a controller is connected', () => {
    expect(checkCapabilities({ ...desktop, gamepad: true })).toEqual({ ok: true });
  });

  it('offers the link to copy only on the touch notice', () => {
    for (const f of [{ webgl2: false }, { webAssembly: false }, { pointerLock: false }]) {
      const v = checkCapabilities({ ...desktop, ...f });
      expect(!v.ok && v.copyLink).toBe(false);
    }
  });
});
