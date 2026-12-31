// What the battle's Esc menu says and offers (issue #21). Pure: BattleOverlay draws the result.

import type { RoomKind } from '../../../shared/net/lobby';

export type EscMenuAction = 'resume' | 'settings' | 'invite' | 'feedback' | 'leave';

export interface EscMenuState {
  online: boolean;
  testYard: boolean;
  /** Boot camp is running in the Test Yard (issue #22): leaving skips it. */
  bootcamp?: boolean;
  /** The local robot is alive (false: destroyed, the player spectates). */
  alive: boolean;
  /** The match has ended (end banner) but the results are not up yet. */
  ended: boolean;
  /** The online room the battle was started from (null offline). */
  room: { code: string; kind: RoomKind } | null;
  /** Issue #46: the page's own server keeps feedback, so "Send feedback" is offered. */
  feedback?: boolean;
}

export interface EscMenu {
  title: string;
  line: string;
  /** The line is a warning (drawn red). */
  warn: boolean;
  /** Buttons in order. */
  actions: EscMenuAction[];
  leaveText: string;
  /** What leaving does ('' for none). */
  leaveNote: string;
  scoreboard: boolean;
  invite: { room: string; caveat: string } | null;
}

const LEAVE_NOTE =
  'The battle goes on without you: a bot flies your robot while it lives, and the rewards arrive when the battle ends. Your robot is back in the garage now, intact and ready.';

export function escMenu(s: EscMenuState): EscMenu {
  const leaveText = s.bootcamp ? 'Skip boot camp' : s.testYard ? 'Leave the Test Yard' : s.alive ? 'Leave battle' : 'Leave to garage';
  const leaveNote = s.bootcamp ? 'You can play Boot camp again from Settings.' : s.testYard ? '' : LEAVE_NOTE;
  const feedback: EscMenuAction[] = s.feedback ? ['feedback'] : [];
  if (!s.online) {
    return { title: 'Paused', line: 'The battle is paused. Press {action:pause} or Resume to carry on.', warn: false, actions: ['resume', 'settings', ...feedback, 'leave'], leaveText, leaveNote, scoreboard: false, invite: null };
  }
  // Online battles never stop (Game.setPaused): the robot stands still while the menu is open.
  const exposed = s.alive && !s.ended;
  // Custom rooms only (a quick-play code is not something to share), and not once the match is
  // over: the server closes the room then. Until rooms take late joiners (#20, #25) the caveat says so.
  const invite = s.room?.kind === 'custom' && !s.ended ? { room: s.room.code, caveat: "Friends can't join a battle already in progress." } : null;
  return {
    title: 'Menu',
    line: s.ended ? 'The match is over — the results are on their way.' : exposed ? 'The battle continues — your robot is not protected.' : 'The battle continues while this menu is open.',
    warn: exposed,
    actions: invite ? ['resume', 'settings', 'invite', ...feedback, 'leave'] : ['resume', 'settings', ...feedback, 'leave'],
    leaveText: exposed ? leaveText : 'Leave to garage',
    leaveNote: s.ended ? '' : leaveNote,
    scoreboard: true,
    invite,
  };
}

/** What Esc does, as the first-battle controls card names it. */
export function escKeyLabel(online: boolean): string {
  return online ? 'Menu' : 'Pause';
}
