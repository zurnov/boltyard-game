// Issue #29: one Esc handler for the whole page; which screen's Esc job a press goes to.

import { describe, expect, it } from 'vitest';
import { escTarget, type EscFacts } from '../src/client/ui/nav/escapeKey';

const at = (o: Partial<EscFacts>): EscFacts => ({ state: 'garage', settingsOpen: false, garageVisible: true, onlineOpen: false, resultsReady: false, ...o });

describe('the Esc key (issue #29)', () => {
  it('in a battle: Settings closes first, else the battle (pause / Esc menu)', () => {
    expect(escTarget(at({ state: 'match', garageVisible: false }))).toBe('battle');
    expect(escTarget(at({ state: 'match', garageVisible: false, settingsOpen: true }))).toBe('settings');
  });

  it('on the results: Settings closes first, else the way out once the screen is ready (not under a dialog)', () => {
    expect(escTarget(at({ state: 'results', garageVisible: false, resultsReady: true }))).toBe('results');
    expect(escTarget(at({ state: 'results', garageVisible: false, resultsReady: false }))).toBe('none');
    expect(escTarget(at({ state: 'results', garageVisible: false, resultsReady: true, settingsOpen: true }))).toBe('settings');
  });

  it('in the garage: the Online panel when it is open, else the garage (its dialog, overlays, then the hub)', () => {
    expect(escTarget(at({}))).toBe('garage');
    expect(escTarget(at({ onlineOpen: true }))).toBe('online');
    // Settings over the garage is one of the garage's overlays (it closes before the panel under it)
    expect(escTarget(at({ settingsOpen: true, onlineOpen: true }))).toBe('garage');
    expect(escTarget(at({ garageVisible: false }))).toBe('none');
  });

  it('does nothing while a battle loads', () => {
    expect(escTarget(at({ state: 'loading', garageVisible: false }))).toBe('none');
  });
});
