// The Esc key (issue #29): one handler for the whole page (Game.onEscape) instead of one per
// screen. This is its order, pure: which screen's Esc job a press goes to. Dialogs that handle
// Esc on their own element (a pilot card, Friends, a report, the bindings capture, the chat line)
// keep doing so before the press reaches the page; the gamepad's B is an Esc press too (MenuNav).
// The browser's Back does the same jobs, with its own rules for battles and lobbies (routes.ts).

import type { ScreenFacts } from './routes';

export interface EscFacts {
  state: ScreenFacts['state'];
  settingsOpen: boolean;
  garageVisible: boolean;
  /** The Online panel is on screen. */
  onlineOpen: boolean;
  /** The results screen is up, done opening, and no dialog (feedback, a pilot card) is over it. */
  resultsReady: boolean;
}

/**
 *  settings  close Settings (over a battle or the results)
 *  battle    pause / open the Esc menu, or resume
 *  results   the way out (Continue / Garage)
 *  online    the Online panel: leave a text box, else close the panel (a lobby seat is kept)
 *  garage    the garage: its dialog, then PLAY / Settings / Practice / the panel, then the hub
 *  none      nothing (a battle loading, the results opening)
 */
export type EscTarget = 'settings' | 'battle' | 'results' | 'online' | 'garage' | 'none';

export function escTarget(f: EscFacts): EscTarget {
  if (f.state === 'loading') return 'none';
  if (f.state === 'match' || f.state === 'results') {
    if (f.settingsOpen) return 'settings';
    if (f.state === 'match') return 'battle';
    return f.resultsReady ? 'results' : 'none';
  }
  if (!f.garageVisible) return 'none';
  return f.onlineOpen && !f.settingsOpen ? 'online' : 'garage';
}
