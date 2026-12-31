// Issue #64: the prompt resolver (src/client/prompts.ts). Pure: an action, the device in use, the
// current bindings (#66), the pad's family and the keyboard layout go in; the label (and the
// glyph the HUD draws) comes out. Texts carry {action:…} tokens instead of key letters.

import { describe, expect, it } from 'vitest';
import { bind, defaultBindings, type Bindings } from '../src/client/bindings';
import { STD } from '../src/client/padMapping';
import { fillPrompts, groupPrompts, menuButtonLabel, padFamily, promptFor, splitPrompts, type MenuButton, type PromptContext } from '../src/client/prompts';

const kbm = (bindings: Bindings = defaultBindings(), layout?: ReadonlyMap<string, string>): PromptContext => ({ device: 'kbm', bindings, family: 'xbox', layout });
const pad = (family: PromptContext['family'] = 'xbox', bindings: Bindings = defaultBindings()): PromptContext => ({ device: 'pad', bindings, family });

function rebound(b: Bindings, ...steps: Parameters<typeof bind> extends [Bindings, ...infer R] ? R[] : never): Bindings {
  for (const s of steps) {
    const r = bind(b, ...s);
    if (!r.ok) throw new Error(r.reason);
    b = r.bindings;
  }
  return b;
}

describe('keyboard prompts (#64)', () => {
  it('name the first key bound to the action', () => {
    expect(promptFor('interact', kbm()).label).toBe('F');
    expect(promptFor('device1', kbm()).label).toBe('Q');
    expect(promptFor('sprint', kbm()).label).toBe('Shift');
    expect(promptFor('scoreboard', kbm()).label).toBe('Tab');
    expect(promptFor('toggle3', kbm()).label).toBe('3');
    expect(promptFor('fireL', kbm()).label).toBe('LMB');
    expect(promptFor('fireR', kbm()).label).toBe('RMB');
    expect(promptFor('callout', kbm()).label).toBe('Middle click');
  });

  it('follow a rebinding at once', () => {
    const b = rebound(defaultBindings(), ['kbm', 'interact', 0, 'KeyG'], ['kbm', 'device1', 0, 'Space']);
    expect(promptFor('interact', kbm(b)).label).toBe('G');
    expect(promptFor('device1', kbm(b)).label).toBe('Space');
  });

  it('fall back to the second key when the first slot is empty', () => {
    const b = rebound(defaultBindings(), ['kbm', 'moveForward', 1, 'KeyW']);
    expect(promptFor('moveForward', kbm(b)).label).toBe('W');
  });

  it('name Esc for pause unless another key is bound to it', () => {
    expect(promptFor('pause', kbm()).label).toBe('Esc');
    expect(promptFor('pause', kbm(rebound(defaultBindings(), ['kbm', 'pause', 0, 'KeyP']))).label).toBe('P');
  });

  it('say so when an action has no key', () => {
    const p = promptFor('lookLeft', kbm());
    expect(p.label).toBe('—');
    expect(p.name).toBe('not bound');
  });

  it('use the keyboard layout for letters (Z Q S D on AZERTY), never for digits', () => {
    const azerty = new Map([
      ['KeyW', 'z'],
      ['KeyA', 'q'],
      ['KeyQ', 'a'],
      ['Digit1', '&'],
      ['Semicolon', 'm'],
    ]);
    expect(promptFor('moveForward', kbm(defaultBindings(), azerty)).label).toBe('Z');
    expect(promptFor('device1', kbm(defaultBindings(), azerty)).label).toBe('A');
    expect(promptFor('toggle1', kbm(defaultBindings(), azerty)).label).toBe('1');
    expect(groupPrompts('move', kbm(defaultBindings(), azerty)).map((p) => p.label)).toEqual(['Z', 'Q', 'S', 'D']);
  });

  it('give arrows, numpad and modifiers short readable names', () => {
    const b = rebound(defaultBindings(), ['kbm', 'lookUp', 0, 'Numpad8'], ['kbm', 'lookDown', 0, 'ControlLeft'], ['kbm', 'lookLeft', 0, 'AltRight'], ['kbm', 'lookRight', 0, 'Mouse4']);
    expect(promptFor('moveForward', kbm(rebound(b, ['kbm', 'moveForward', 0, 'ArrowUp']))).label).toBe('↑');
    expect(promptFor('lookUp', kbm(b)).label).toBe('Num 8');
    expect(promptFor('lookDown', kbm(b)).label).toBe('Ctrl');
    expect(promptFor('lookLeft', kbm(b)).label).toBe('Alt');
    expect(promptFor('lookRight', kbm(b)).label).toBe('Mouse 5');
  });
});

describe('pad family from Gamepad.id (#64)', () => {
  it('reads the vendor id in Chrome and Firefox ids', () => {
    expect(padFamily('Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)')).toBe('xbox');
    expect(padFamily('Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)')).toBe('playstation');
    expect(padFamily('Pro Controller (STANDARD GAMEPAD Vendor: 057e Product: 2009)')).toBe('nintendo');
    expect(padFamily('054c-0ce6-DualSense Wireless Controller')).toBe('playstation');
    expect(padFamily('057e-2009-Pro Controller')).toBe('nintendo');
    expect(padFamily('046d-c216-Logitech Dual Action')).toBe('generic');
  });

  it('reads the name where there is no vendor id (XInput, Safari)', () => {
    expect(padFamily('Xbox 360 Controller (XInput STANDARD GAMEPAD)')).toBe('xbox');
    expect(padFamily('xinput')).toBe('xbox');
    expect(padFamily('DualSense Wireless Controller Extended Gamepad')).toBe('playstation');
    expect(padFamily('Pro Controller Extended Gamepad')).toBe('nintendo');
    expect(padFamily('USB gamepad (STANDARD GAMEPAD Vendor: 0810 Product: e501)')).toBe('generic');
    expect(padFamily('')).toBe('generic');
  });
});

describe('pad prompts (#64)', () => {
  it('Xbox pads show the printed letters and names', () => {
    expect(promptFor('interact', pad('xbox')).label).toBe('X');
    expect(promptFor('fireR', pad('xbox')).label).toBe('RT');
    expect(promptFor('device1', pad('xbox')).label).toBe('LB');
    expect(promptFor('pause', pad('xbox')).label).toBe('Menu');
    expect(promptFor('pause', pad('xbox'))).toMatchObject({ glyph: 'pad', family: 'xbox', button: STD.MENU });
  });

  it('PlayStation pads show the face-button symbols', () => {
    const b = rebound(defaultBindings(), ['pad', 'interact', 0, STD.A], ['pad', 'callout', 0, STD.B], ['pad', 'zoom', 0, STD.X], ['pad', 'sprint', 0, STD.Y]);
    expect(['interact', 'callout', 'zoom', 'sprint'].map((a) => promptFor(a as 'zoom', pad('playstation', b)).label)).toEqual(['✕', '○', '□', '△']);
    expect(promptFor('interact', pad('playstation', b)).name).toBe('Cross button');
    expect(promptFor('fireL', pad('playstation')).label).toBe('L2');
    expect(promptFor('pause', pad('playstation')).label).toBe('Options');
  });

  it('PS4 calls the View button Share, PS5 Create', () => {
    const b = rebound(defaultBindings(), ['pad', 'scoreboard', 0, STD.VIEW]);
    expect(promptFor('scoreboard', { ...pad('playstation', b), padId: '054c-09cc-Wireless Controller' }).label).toBe('Share');
    expect(promptFor('scoreboard', { ...pad('playstation', b), padId: 'DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)' }).label).toBe('Create');
  });

  it("Nintendo pads show Nintendo's letters in their places (bottom B, right A, left Y, top X)", () => {
    const b = rebound(defaultBindings(), ['pad', 'interact', 0, STD.A], ['pad', 'callout', 0, STD.B], ['pad', 'zoom', 0, STD.X], ['pad', 'sprint', 0, STD.Y]);
    const ctx = { ...pad('nintendo', b), padId: 'Pro Controller (STANDARD GAMEPAD Vendor: 057e Product: 2009)' };
    expect(['interact', 'callout', 'zoom', 'sprint'].map((a) => promptFor(a as 'zoom', ctx).label)).toEqual(['B', 'A', 'Y', 'X']);
    expect(promptFor('fireR', ctx).label).toBe('ZR');
    expect(promptFor('pause', ctx).label).toBe('+');
  });

  it("Safari binds Nintendo's buttons by their printed letter, so they are named that way", () => {
    const b = rebound(defaultBindings(), ['pad', 'interact', 0, STD.A], ['pad', 'callout', 0, STD.B], ['pad', 'zoom', 0, STD.X], ['pad', 'sprint', 0, STD.Y]);
    const ctx = { ...pad('nintendo', b), padId: 'Pro Controller Extended Gamepad' };
    expect(['interact', 'callout', 'zoom', 'sprint'].map((a) => promptFor(a as 'zoom', ctx).label)).toEqual(['A', 'B', 'X', 'Y']);
  });

  it('generic pads name the face buttons by compass position', () => {
    expect(promptFor('interact', pad('generic')).label).toBe('West');
    expect(promptFor('callout', pad('generic')).label).toBe('North');
    expect(promptFor('fireR', pad('generic')).label).toBe('R2');
  });

  it('follow a pad rebinding at once, and say so when an action has no button', () => {
    const b = rebound(defaultBindings(), ['pad', 'interact', 0, STD.A]);
    expect(promptFor('interact', pad('xbox', b)).label).toBe('A');
    expect(promptFor('lookUp', pad('xbox')).glyph).toBe('none');
  });
});

describe('menu button names (#65 hints)', () => {
  it("name the menus' fixed buttons the way the pad prints them", () => {
    const all: MenuButton[] = ['A', 'B', 'LB', 'RB', 'LT', 'RT', 'D-pad'];
    expect(all.map((b) => menuButtonLabel(b, 'xbox'))).toEqual(['A', 'B', 'LB', 'RB', 'LT', 'RT', 'D-pad']);
    expect(all.map((b) => menuButtonLabel(b, 'playstation'))).toEqual(['✕', '○', 'L1', 'R1', 'L2', 'R2', 'D-pad']);
  });

  it('confirm is the bottom button: B on a Nintendo pad (A in Safari, which names by the printed letter)', () => {
    expect([menuButtonLabel('A', 'nintendo'), menuButtonLabel('B', 'nintendo'), menuButtonLabel('RT', 'nintendo')]).toEqual(['B', 'A', 'ZR']);
    expect(menuButtonLabel('A', 'nintendo', 'Pro Controller Extended Gamepad')).toBe('A');
  });
});

describe('groups (#64)', () => {
  it('move: the four keys in W A S D order, or the left stick', () => {
    expect(groupPrompts('move', kbm()).map((p) => p.label)).toEqual(['W', 'A', 'S', 'D']);
    expect(groupPrompts('move', pad())).toEqual([expect.objectContaining({ glyph: 'stick', button: 0 })]);
  });

  it('look: the mouse, or the right stick', () => {
    expect(groupPrompts('look', kbm()).map((p) => p.label)).toEqual(['Mouse']);
    expect(groupPrompts('look', pad())).toEqual([expect.objectContaining({ glyph: 'stick', button: 1 })]);
  });

  it('toggles: "1 – 4" or the D-pad while they are in order, else each one', () => {
    expect(groupPrompts('toggles', kbm()).map((p) => p.label)).toEqual(['1 – 4']);
    expect(groupPrompts('toggles', pad()).map((p) => p.label)).toEqual(['D-pad']);
    const b = rebound(defaultBindings(), ['kbm', 'toggle2', 0, 'KeyZ'], ['pad', 'toggle1', 0, STD.A]);
    expect(groupPrompts('toggles', kbm(b)).map((p) => p.label)).toEqual(['1', 'Z', '3', '4']);
    expect(groupPrompts('toggles', pad('xbox', b)).map((p) => p.label)).toEqual(['A', '→', '↓', '←']);
  });

  it('devices: both device keys', () => {
    expect(groupPrompts('devices', kbm()).map((p) => p.label)).toEqual(['Q', 'E']);
    expect(groupPrompts('devices', pad()).map((p) => p.label)).toEqual(['LB', 'RB']);
  });
});

describe('texts with prompt tokens (#64)', () => {
  const bombs = 'Carry your bomb to the enemy base and plant it (hold {action:interact} 3 s).';

  it('fill the labels for the device in use', () => {
    expect(fillPrompts(bombs, kbm())).toBe('Carry your bomb to the enemy base and plant it (hold F 3 s).');
    expect(fillPrompts(bombs, pad('playstation'))).toBe('Carry your bomb to the enemy base and plant it (hold □ 3 s).');
    expect(fillPrompts('{action:device1} and {action:device2} use your devices; {group:toggles} switch weapons; drive with {group:move}.', kbm())).toBe('Q and E use your devices; 1 – 4 switch weapons; drive with W A S D.');
  });

  it('follow the bindings', () => {
    expect(fillPrompts(bombs, kbm(rebound(defaultBindings(), ['kbm', 'interact', 0, 'KeyG'])))).toBe('Carry your bomb to the enemy base and plant it (hold G 3 s).');
  });

  it('split into text and tokens for HTML, leaving unknown tokens as text', () => {
    expect(splitPrompts('Press {action:pause} or {action:warp} {group:move}')).toEqual(['Press ', { action: 'pause' }, ' or {action:warp} ', { group: 'move' }]);
    expect(splitPrompts('no tokens')).toEqual(['no tokens']);
  });
});
