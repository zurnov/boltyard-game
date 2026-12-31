// What the battle's Esc menu says and offers (src/client/ui/battle/escMenu.ts, issue #21):
// offline it pauses the battle; online the battle never stops, so it never says "paused".
import { describe, expect, it } from 'vitest';
import { escKeyLabel, escMenu, type EscMenuState } from '../src/client/ui/battle/escMenu';

const offline: EscMenuState = { online: false, testYard: false, alive: true, ended: false, room: null };

describe('escMenu offline', () => {
  it('pauses the battle with Resume, Settings and Leave battle', () => {
    const m = escMenu(offline);
    expect(m.title).toBe('Paused');
    expect(m.line).toBe('The battle is paused. Press {action:pause} or Resume to carry on.');
    expect(m.warn).toBe(false);
    expect(m.actions).toEqual(['resume', 'settings', 'leave']);
    expect(m.leaveText).toBe('Leave battle');
    expect(m.leaveNote).toMatch(/a bot flies your robot/);
    expect(m.invite).toBeNull();
    expect(m.scoreboard).toBe(false);
  });

  it('after the robot is destroyed it offers Leave to garage', () => {
    expect(escMenu({ ...offline, alive: false }).leaveText).toBe('Leave to garage');
  });

  it('the Test Yard has its own leave button and no note about rewards', () => {
    const m = escMenu({ ...offline, testYard: true });
    expect(m.leaveText).toBe('Leave the Test Yard');
    expect(m.leaveNote).toBe('');
  });

  it('Boot camp (issue #22): leaving skips it, and the menu says so', () => {
    const m = escMenu({ ...offline, testYard: true, bootcamp: true });
    expect(m.title).toBe('Paused');
    expect(m.leaveText).toBe('Skip boot camp');
    expect(m.leaveNote).toMatch(/Settings/);
  });
});

const quick: EscMenuState = { online: true, testYard: false, alive: true, ended: false, room: { code: 'Q1', kind: 'quick' } };
const custom: EscMenuState = { ...quick, room: { code: 'K7QF', kind: 'custom' } };
const allText = (s: EscMenuState): string => JSON.stringify(escMenu(s));

describe('escMenu online', () => {
  it('is a menu, not a pause: the battle continues and the robot is not protected', () => {
    const m = escMenu(quick);
    expect(m.title).toBe('Menu');
    expect(m.line).toBe('The battle continues — your robot is not protected.');
    expect(m.warn).toBe(true);
    expect(m.leaveText).toBe('Leave battle');
    expect(m.leaveNote).toMatch(/a bot flies your robot/);
  });

  it('never uses the word "paused", alive, spectating or after the end', () => {
    for (const s of [quick, custom, { ...quick, alive: false }, { ...custom, ended: true }, { ...quick, room: null }]) expect(allText(s)).not.toMatch(/pause/i);
  });

  it('shows the scoreboard', () => {
    expect(escMenu(quick).scoreboard).toBe(true);
  });

  it('while spectating there is nothing to protect: no warning, Leave to garage', () => {
    const m = escMenu({ ...quick, alive: false });
    expect(m.line).toBe('The battle continues while this menu is open.');
    expect(m.warn).toBe(false);
    expect(m.leaveText).toBe('Leave to garage');
  });

  it('after the end: no warning, Leave to garage, and no note about a bot taking over', () => {
    const m = escMenu({ ...quick, ended: true });
    expect(m.line).toBe('The match is over — the results are on their way.');
    expect(m.warn).toBe(false);
    expect(m.leaveText).toBe('Leave to garage');
    expect(m.leaveNote).toBe('');
  });

  it('a custom room offers Copy invite with its room code, between Settings and Leave', () => {
    const m = escMenu(custom);
    expect(m.actions).toEqual(['resume', 'settings', 'invite', 'leave']);
    expect(m.invite).toEqual({ room: 'K7QF', caveat: "Friends can't join a battle already in progress." });
  });

  it('quick play, a missing room and a finished match (its room closes) offer no invite', () => {
    for (const s of [quick, { ...quick, room: null }, { ...custom, ended: true }]) {
      const m = escMenu(s);
      expect(m.invite).toBeNull();
      expect(m.actions).toEqual(['resume', 'settings', 'leave']);
    }
  });

  it('a spectator can still invite', () => {
    expect(escMenu({ ...custom, alive: false }).invite?.room).toBe('K7QF');
  });
});

describe('escKeyLabel (the first-battle controls card)', () => {
  it('Esc pauses offline and opens the menu online', () => {
    expect(escKeyLabel(false)).toBe('Pause');
    expect(escKeyLabel(true)).toBe('Menu');
  });
});

describe('escMenu: Send feedback (#46)', () => {
  it('offered before the way out when the server keeps feedback, offline and online', () => {
    expect(escMenu({ ...offline, feedback: true }).actions).toEqual(['resume', 'settings', 'feedback', 'leave']);
    expect(escMenu({ ...custom, feedback: true }).actions).toEqual(['resume', 'settings', 'invite', 'feedback', 'leave']);
  });

  it('not offered when there is nowhere to send it', () => {
    expect(escMenu(offline).actions).not.toContain('feedback');
    expect(escMenu({ ...quick, feedback: false }).actions).not.toContain('feedback');
  });
});
