// Issue #66: the binding store (src/client/bindings.ts). Pure: which keys, mouse buttons and pad
// buttons drive each action; rebinding with conflicts offered as a swap; reserved keys; reset per
// device; and the repair of a stored map (a save from before #66 gets today's keys exactly).

import { describe, expect, it } from 'vitest';
import { ACTIONS, bind, clearBinding, defaultBindings, kbmIndex, normalizeBindings, padLayout, resetDevice, type Bindings } from '../src/client/bindings';
import { STD } from '../src/client/padMapping';
import { defaultSettings, normalizeSettings, SETTINGS_VERSION } from '../src/client/profile/model';

describe('default bindings (#66)', () => {
  it('reproduce the keys and buttons of the game before rebinding', () => {
    const b = defaultBindings();
    expect(b.kbm.moveForward).toEqual(['KeyW', 'ArrowUp']);
    expect(b.kbm.moveBack).toEqual(['KeyS', 'ArrowDown']);
    expect(b.kbm.moveLeft).toEqual(['KeyA', 'ArrowLeft']);
    expect(b.kbm.moveRight).toEqual(['KeyD', 'ArrowRight']);
    expect(b.kbm.fireL).toEqual(['Mouse0', null]);
    expect(b.kbm.fireR).toEqual(['Mouse2', null]);
    expect(b.kbm.callout).toEqual(['Mouse1', null]);
    expect(b.kbm.sprint).toEqual(['ShiftLeft', 'ShiftRight']);
    expect(b.kbm.device1).toEqual(['KeyQ', null]);
    expect(b.kbm.device2).toEqual(['KeyE', null]);
    expect(b.kbm.interact).toEqual(['KeyF', null]);
    expect(b.kbm.zoom).toEqual(['KeyV', null]);
    expect([b.kbm.toggle1, b.kbm.toggle2, b.kbm.toggle3, b.kbm.toggle4]).toEqual([
      ['Digit1', null],
      ['Digit2', null],
      ['Digit3', null],
      ['Digit4', null],
    ]);
    expect(b.kbm.scoreboard).toEqual(['Tab', null]);
  });

  it('leave look-with-keys and an extra pause key unbound (Esc always pauses)', () => {
    const b = defaultBindings();
    for (const a of ['lookUp', 'lookDown', 'lookLeft', 'lookRight', 'pause'] as const) expect(b.kbm[a]).toEqual([null, null]);
  });

  it('give the pad the layout of #60, with the sticks (not buttons) moving and looking', () => {
    const b = defaultBindings();
    expect(b.pad).toMatchObject({
      fireL: STD.LT,
      fireR: STD.RT,
      device1: STD.LB,
      device2: STD.RB,
      sprint: STD.L3,
      zoom: STD.R3,
      interact: STD.X,
      callout: STD.Y,
      toggle1: STD.UP,
      toggle2: STD.RIGHT,
      toggle3: STD.DOWN,
      toggle4: STD.LEFT,
      scoreboard: STD.VIEW,
      pause: STD.MENU,
    });
    for (const a of ['moveForward', 'moveBack', 'moveLeft', 'moveRight', 'lookUp', 'lookDown', 'lookLeft', 'lookRight'] as const) expect(b.pad[a]).toBeNull();
  });

  it('list every action of the issue', () => {
    expect(ACTIONS).toHaveLength(22);
  });
});

/** The bindings after a bind or clear that must succeed. */
function ok(r: ReturnType<typeof bind>): Bindings {
  if (!r.ok) throw new Error(`refused: ${r.reason}`);
  return r.bindings;
}

describe('rebinding (#66)', () => {
  it('binds a free key to a slot without touching the map it came from', () => {
    const b = defaultBindings();
    const next = ok(bind(b, 'kbm', 'interact', 1, 'KeyG'));
    expect(next.kbm.interact).toEqual(['KeyF', 'KeyG']);
    expect(b.kbm.interact).toEqual(['KeyF', null]);
  });

  it('binds a free pad button', () => {
    const next = ok(bind(defaultBindings(), 'pad', 'interact', 0, STD.A));
    expect(next.pad.interact).toBe(STD.A);
  });

  it('refuses a key in use by another action and names it, so the menu can offer a swap', () => {
    const r = bind(defaultBindings(), 'kbm', 'interact', 0, 'KeyE');
    expect(r).toEqual({ ok: false, reason: 'conflict', with: { action: 'device2', slot: 0 } });
  });

  it('swaps on request: the other action takes the old key of this slot', () => {
    const next = ok(bind(defaultBindings(), 'kbm', 'interact', 0, 'KeyE', { swap: true }));
    expect(next.kbm.interact).toEqual(['KeyE', null]);
    expect(next.kbm.device2).toEqual(['KeyF', null]);
  });

  it('swaps pad buttons the same way', () => {
    const r = bind(defaultBindings(), 'pad', 'interact', 0, STD.Y);
    expect(r).toEqual({ ok: false, reason: 'conflict', with: { action: 'callout', slot: 0 } });
    const next = ok(bind(defaultBindings(), 'pad', 'interact', 0, STD.Y, { swap: true }));
    expect([next.pad.interact, next.pad.callout]).toEqual([STD.Y, STD.X]);
  });

  it('a swap into an empty slot leaves the other action without that key', () => {
    const next = ok(bind(defaultBindings(), 'kbm', 'interact', 1, 'KeyQ', { swap: true }));
    expect(next.kbm.interact).toEqual(['KeyF', 'KeyQ']);
    expect(next.kbm.device1).toEqual([null, null]);
  });

  it('moving a key between the two slots of one action is not a conflict', () => {
    const next = ok(bind(defaultBindings(), 'kbm', 'sprint', 1, 'ShiftLeft'));
    expect(next.kbm.sprint).toEqual([null, 'ShiftLeft']);
  });

  it('binding the key a slot already has changes nothing', () => {
    expect(ok(bind(defaultBindings(), 'kbm', 'interact', 0, 'KeyF'))).toEqual(defaultBindings());
  });

  it('never binds Esc, the OS keys or the browser keys', () => {
    for (const code of ['Escape', 'MetaLeft', 'MetaRight', 'OSLeft', 'F5', 'F11', 'F12']) expect(bind(defaultBindings(), 'kbm', 'interact', 0, code)).toEqual({ ok: false, reason: 'reserved' });
  });

  it('never binds the pad Home button or a button outside the standard layout', () => {
    expect(bind(defaultBindings(), 'pad', 'interact', 0, STD.HOME)).toEqual({ ok: false, reason: 'reserved' });
    expect(bind(defaultBindings(), 'pad', 'interact', 0, 23)).toEqual({ ok: false, reason: 'unsupported' });
  });

  it('pause takes keys but no mouse button', () => {
    expect(ok(bind(defaultBindings(), 'kbm', 'pause', 0, 'KeyP')).kbm.pause).toEqual(['KeyP', null]);
    expect(bind(defaultBindings(), 'kbm', 'pause', 0, 'Mouse3')).toEqual({ ok: false, reason: 'unsupported' });
  });

  it('takes the five mouse buttons and nothing else that looks like one', () => {
    expect(ok(bind(defaultBindings(), 'kbm', 'zoom', 1, 'Mouse4')).kbm.zoom).toEqual(['KeyV', 'Mouse4']);
    expect(bind(defaultBindings(), 'kbm', 'zoom', 1, 'Mouse7')).toEqual({ ok: false, reason: 'unsupported' });
    expect(bind(defaultBindings(), 'kbm', 'zoom', 1, '')).toEqual({ ok: false, reason: 'unsupported' });
  });

  it('refuses a swap that would hand the other action something it cannot take (pause gets no mouse button)', () => {
    const b = ok(bind(defaultBindings(), 'kbm', 'pause', 0, 'KeyP'));
    expect(bind(b, 'kbm', 'fireL', 0, 'KeyP', { swap: true })).toEqual({ ok: false, reason: 'unsupported' });
    // into fireL's empty second slot the swap leaves pause with nothing, which is fine
    expect(ok(bind(b, 'kbm', 'fireL', 1, 'KeyP', { swap: true })).kbm.pause).toEqual([null, null]);
  });

  it('a pad has one slot per action', () => {
    expect(bind(defaultBindings(), 'pad', 'interact', 1, STD.A)).toEqual({ ok: false, reason: 'unsupported' });
  });
});

describe('clearing and resetting (#66)', () => {
  it('clears one slot', () => {
    expect(ok(clearBinding(defaultBindings(), 'kbm', 'moveForward', 1)).kbm.moveForward).toEqual(['KeyW', null]);
    expect(ok(clearBinding(defaultBindings(), 'pad', 'callout', 0)).pad.callout).toBeNull();
  });

  it('never leaves the pad without a pause button, by clearing or by a swap', () => {
    expect(clearBinding(defaultBindings(), 'pad', 'pause', 0)).toEqual({ ok: false, reason: 'required' });
    // moveForward has no pad button: swapping Menu onto it would leave pause with nothing
    expect(bind(defaultBindings(), 'pad', 'moveForward', 0, STD.MENU, { swap: true })).toEqual({ ok: false, reason: 'required' });
    // a swap that gives pause another button is fine
    const next = ok(bind(defaultBindings(), 'pad', 'callout', 0, STD.MENU, { swap: true }));
    expect([next.pad.callout, next.pad.pause]).toEqual([STD.MENU, STD.Y]);
  });

  it('a keyboard pause key can be cleared (Esc still pauses)', () => {
    const b = ok(bind(defaultBindings(), 'kbm', 'pause', 0, 'KeyP'));
    expect(ok(clearBinding(b, 'kbm', 'pause', 0)).kbm.pause).toEqual([null, null]);
  });

  it('resets one device and keeps the other', () => {
    let b = ok(bind(defaultBindings(), 'kbm', 'interact', 0, 'KeyE', { swap: true }));
    b = ok(bind(b, 'pad', 'interact', 0, STD.A));
    const kb = resetDevice(b, 'kbm');
    expect(kb.kbm).toEqual(defaultBindings().kbm);
    expect(kb.pad.interact).toBe(STD.A);
    const pad = resetDevice(b, 'pad');
    expect(pad.pad).toEqual(defaultBindings().pad);
    expect(pad.kbm.interact).toEqual(['KeyE', null]);
  });
});

describe('lookups (#66)', () => {
  it('kbmIndex maps every bound key and mouse button to its action', () => {
    const idx = kbmIndex(defaultBindings());
    expect(idx.get('KeyW')).toBe('moveForward');
    expect(idx.get('ArrowUp')).toBe('moveForward');
    expect(idx.get('ShiftRight')).toBe('sprint');
    expect(idx.get('Mouse2')).toBe('fireR');
    expect(idx.get('Digit3')).toBe('toggle3');
    expect(idx.get('KeyZ')).toBeUndefined();
  });

  it('padLayout lists only the actions with a button', () => {
    const b = ok(bind(defaultBindings(), 'pad', 'moveForward', 0, STD.A));
    const layout = padLayout(ok(clearBinding(b, 'pad', 'callout', 0)));
    expect(layout.moveForward).toBe(STD.A);
    expect(layout.fireR).toBe(STD.RT);
    expect('callout' in layout).toBe(false);
    expect('lookUp' in layout).toBe(false);
  });
});

describe('stored bindings (#66)', () => {
  it('a save from before rebinding gets the defaults', () => {
    expect(normalizeBindings(undefined)).toEqual(defaultBindings());
    expect(normalizeBindings('junk')).toEqual(defaultBindings());
    expect(normalizeBindings([])).toEqual(defaultBindings());
  });

  it('a stored map survives a save and a load', () => {
    let b = ok(bind(defaultBindings(), 'kbm', 'interact', 0, 'KeyE', { swap: true }));
    b = ok(bind(b, 'kbm', 'lookLeft', 0, 'KeyJ'));
    b = ok(bind(b, 'pad', 'interact', 0, STD.Y, { swap: true }));
    expect(normalizeBindings(JSON.parse(JSON.stringify(b)))).toEqual(b);
  });

  it('repairs bad values: a broken slot takes its default, unknown actions are dropped', () => {
    const raw = { v: 1, kbm: { interact: ['KeyG', 7], zoom: 'KeyV', warp: ['KeyX', null], fireL: ['Escape', null] }, pad: { interact: 'x', callout: 99, dance: 1 } };
    const b = normalizeBindings(raw);
    expect(b.kbm.interact).toEqual(['KeyG', null]);
    expect(b.kbm.zoom).toEqual(['KeyV', null]);
    expect(b.kbm.fireL).toEqual(['Mouse0', null]);
    expect('warp' in b.kbm).toBe(false);
    expect(b.pad.interact).toBe(STD.X);
    expect(b.pad.callout).toBe(STD.Y);
    expect('dance' in b.pad).toBe(false);
  });

  it('an explicitly cleared slot stays cleared', () => {
    const b = ok(clearBinding(defaultBindings(), 'kbm', 'moveForward', 1));
    expect(normalizeBindings(JSON.parse(JSON.stringify(b))).kbm.moveForward).toEqual(['KeyW', null]);
  });

  it('a key stored twice keeps its first action and the later one loses it', () => {
    const raw = { v: 1, kbm: { device1: ['KeyF', null], interact: ['KeyF', null] }, pad: { fireL: STD.A, fireR: STD.A } };
    const b = normalizeBindings(raw);
    expect(b.kbm.device1).toEqual(['KeyF', null]);
    expect(b.kbm.interact).toEqual([null, null]);
    expect([b.pad.fireL, b.pad.fireR]).toEqual([STD.A, null]);
  });

  it('an action missing from the save gets its default only where the player has not used that key', () => {
    // as if `callout` were added after this save: its default Mouse1 is free, its pad Y is taken
    const stored = defaultBindings() as unknown as { kbm: Record<string, unknown>; pad: Record<string, unknown> };
    delete stored.kbm.callout;
    delete stored.pad.callout;
    stored.pad.interact = STD.Y;
    const b = normalizeBindings(stored);
    expect(b.kbm.callout).toEqual(['Mouse1', null]);
    expect(b.pad.interact).toBe(STD.Y);
    expect(b.pad.callout).toBeNull();
  });

  it('a stored pad map without a pause button gets Menu back (or the first free button)', () => {
    expect(normalizeBindings({ v: 1, kbm: {}, pad: { pause: null } }).pad.pause).toBe(STD.MENU);
    const b = normalizeBindings({ v: 1, kbm: {}, pad: { pause: null, interact: STD.MENU } });
    expect(b.pad.interact).toBe(STD.MENU);
    expect(b.pad.pause).not.toBeNull();
    expect(Object.values(b.pad).filter((x) => x === b.pad.pause)).toHaveLength(1);
  });

  it('settings from before #66 (version 3) get the default bindings and Auto glyphs; chosen ones are kept', () => {
    const old = normalizeSettings({ quality: 'high', settingsVersion: 3 });
    expect(old.bindings).toEqual(defaultBindings());
    expect(old.padGlyphs).toBe('auto');
    expect(old.settingsVersion).toBe(SETTINGS_VERSION);
    const b = ok(bind(defaultBindings(), 'kbm', 'interact', 0, 'KeyG'));
    const kept = normalizeSettings(JSON.parse(JSON.stringify({ ...defaultSettings(), bindings: b, padGlyphs: 'nintendo' })));
    expect(kept.bindings).toEqual(b);
    expect(kept.padGlyphs).toBe('nintendo');
    expect(normalizeSettings({ padGlyphs: 'sega' }).padGlyphs).toBe('auto');
  });

  it('a save from a newer version of the map is read as far as it fits', () => {
    expect(normalizeBindings({ v: 9, kbm: { interact: ['KeyG', null] }, pad: {} }).kbm.interact).toEqual(['KeyG', null]);
  });
});
