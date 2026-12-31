// Issue #29: the page's view of its browser history entries, and how a screen change becomes a
// pushState, a replaceState or a step back / forward through entries it already made.

import { describe, expect, it } from 'vitest';
import { navigate, popped, settle, startHistory, type HistoryModel } from '../src/client/ui/nav/historyModel';
import { parseRoute } from '../src/client/ui/nav/routes';

const r = (h: string) => parseRoute(h);
/** Walk the model through screen changes (the user is active: pushes allowed), returning the ops. */
function walk(m: HistoryModel, hashes: string[]): { m: HistoryModel; ops: string[] } {
  const ops: string[] = [];
  for (const h of hashes) {
    const s = navigate(m, r(h), true);
    m = s.model;
    ops.push(s.op.op === 'go' ? `go ${s.op.delta}` : s.op.op === 'none' ? 'none' : `${s.op.op} ${s.op.hash}`);
    // a traversal we started lands (its popstate)
    if (s.op.op === 'go') m = popped(m, m.index, h).model;
  }
  return { m, ops };
}

describe('history model (issue #29)', () => {
  it('pushes an entry for each step deeper: garage, a screen, PLAY, Online, a lobby, the battle', () => {
    const { ops } = walk(startHistory(null, ''), ['#/garage/store', '#/play', '#/online', '#/lobby/QX7K', '#/battle']);
    expect(ops).toEqual(['push #/garage/store', 'push #/play', 'push #/online', 'push #/lobby/QX7K', 'push #/battle']);
  });

  it('leaves the address alone while the screen stays the same', () => {
    expect(walk(startHistory(null, '#/garage'), ['#/garage', '#/garage/store', '#/garage/store']).ops).toEqual(['none', 'push #/garage/store', 'none']);
  });

  it('switches screens at one depth in place (garage tabs, results after the battle)', () => {
    expect(walk(startHistory(null, '#/garage'), ['#/garage/store', '#/garage/build', '#/garage/paint']).ops).toEqual(['push #/garage/store', 'replace #/garage/build', 'replace #/garage/paint']);
    expect(walk(startHistory(null, '#/garage'), ['#/play', '#/battle', '#/results']).ops).toEqual(['push #/play', 'push #/battle', 'replace #/results']);
  });

  it('steps back to the entry a screen came from when it closes, however far down it is', () => {
    const s = walk(startHistory(null, '#/garage'), ['#/play', '#/online', '#/lobby/QX7K', '#/battle', '#/results', '#/lobby/QX7K', '#/garage']);
    expect(s.ops).toEqual(['push #/play', 'push #/online', 'push #/lobby/QX7K', 'push #/battle', 'replace #/results', 'go -1', 'go -3']);
    expect(s.m.index).toBe(0);
  });

  it('replaces the entry when the screen it goes up to is not below (made before a reload, or another lobby)', () => {
    expect(walk(startHistory(4, '#/garage/store'), ['#/garage']).ops).toEqual(['replace #/garage']);
    expect(walk(startHistory(null, '#/garage'), ['#/online', '#/lobby/AAAA', '#/battle', '#/results', '#/lobby/BBBB']).ops).toEqual(['push #/online', 'push #/lobby/AAAA', 'push #/battle', 'replace #/results', 'replace #/lobby/BBBB']);
  });

  it('rewrites in place instead of pushing an entry the browser would skip (no user activation yet)', () => {
    const s = navigate(startHistory(null, '#/garage'), r('#/lobby/QX7K'), false);
    expect(s.op).toEqual({ op: 'replace', hash: '#/lobby/QX7K' });
    expect(s.model.index).toBe(0);
  });

  it('always gives a battle its own entry, so Back from it lands on the page (and opens the Esc menu), never on the site before', () => {
    // an invite opened the lobby with no click (entry rewritten), then the host started the match
    const lobby = navigate(startHistory(null, '#/garage'), r('#/lobby/QX7K'), false).model;
    const s = navigate(lobby, r('#/battle'), false);
    expect(s.op).toEqual({ op: 'push', hash: '#/battle' });
    expect(s.model.index).toBe(1);
  });

  it('tells which way the user went, and puts a battle Back left back on its entry (go +1)', () => {
    const { m } = walk(startHistory(null, '#/garage'), ['#/online', '#/lobby/QX7K', '#/battle']);
    const back = popped(m, 2, '#/lobby/QX7K');
    expect(back.dir).toBe(-1);
    expect(back.ours).toBe(false);
    // Game kept the battle on screen (Back opened its Esc menu): the address goes forward again.
    const fix = navigate(back.model, r('#/battle'), true);
    expect(fix.op).toEqual({ op: 'go', delta: 1 });
    expect(popped(m, 3, '#/battle').dir).toBe(0);
  });

  it('takes the popstate of a step it started as its own, and waits for it before the next op', () => {
    const { m } = walk(startHistory(null, '#/garage'), ['#/play', '#/online']);
    const up = navigate(m, r('#/garage'), true);
    expect(up.op).toEqual({ op: 'go', delta: -2 });
    expect(navigate(up.model, r('#/garage/store'), true).op).toEqual({ op: 'none' });
    const landed = popped(up.model, 0, '#/garage');
    expect(landed.ours).toBe(true);
    expect(navigate(landed.model, r('#/garage/store'), true).op).toEqual({ op: 'push', hash: '#/garage/store' });
    // a step that never lands (the browser dropped it) stops blocking once given up on
    expect(navigate(settle(up.model), r('#/garage/store'), true).op.op).toBe('push');
  });

  it('takes an entry with no stamp (a hash typed in the address bar) as a new one after the current', () => {
    const { m } = walk(startHistory(null, '#/garage'), ['#/garage/store']);
    const typed = popped(m, null, '#/play');
    expect(typed.dir).toBe(1);
    expect(typed.model.index).toBe(2);
    expect(typed.op).toEqual({ op: 'replace', hash: '#/play' });
  });
});
