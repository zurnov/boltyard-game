// The page's view of its browser history (issue #29), pure: which entries it made (by the index
// stamped in each entry's state) and which route each holds, and how a screen change becomes a
// pushState, a replaceState or a step through entries it already made. Router.ts carries the ops
// out on window.history.

import { parseRoute, routeHash, type Route } from './routes';

export interface HistoryModel {
  /** The hash of each entry this page knows, by its stamp (undefined: made before a reload). */
  readonly entries: readonly (string | undefined)[];
  /** The stamp of the entry the browser is on (or is being taken to by a step of ours). */
  readonly index: number;
  /** A step through the entries this page started (history.go) whose popstate has not come yet: the stamp it goes to. */
  readonly pending: number | null;
}

export type HistoryOp = { op: 'none' } | { op: 'push'; hash: string } | { op: 'replace'; hash: string } | { op: 'go'; delta: number };

export interface Step {
  model: HistoryModel;
  op: HistoryOp;
}

/** A popstate as the model sees it. */
export interface Pop extends Step {
  /** The popstate came from a step this page started: nothing for the screens to do. */
  ours: boolean;
  /** Which way the user went: -1 back, 1 forward (0: ours, or the same entry). */
  dir: -1 | 0 | 1;
}

/** The hash as this table writes it (an empty hash is the garage's `#/garage`). */
const norm = (hash: string): string => routeHash(parseRoute(hash));

/** How deep a route sits: a step deeper pushes an entry, a step up goes back to one. */
function rank(r: Route): number {
  switch (r.kind) {
    case 'garage':
      return r.screen === 'hub' ? 0 : 1;
    case 'play':
      return 2;
    case 'online':
      return 3;
    case 'lobby':
      return 4;
    default:
      return 5;
  }
}

/**
 * The model for a page that has just loaded on an entry stamped `stamp` (a reload keeps the
 * stamp; a fresh entry has none and becomes 0) showing `hash`.
 */
export function startHistory(stamp: number | null, hash: string): HistoryModel {
  const index = stamp ?? 0;
  const entries: (string | undefined)[] = [];
  entries[index] = norm(hash);
  return { entries, index, pending: null };
}

/**
 * The screen changed to `to`: the history op that makes the address bar follow.
 *  - the same route: nothing
 *  - a step up (a screen or overlay closed): back to the entry it came from if this page made
 *    it, however far down; else that entry is rewritten in place
 *  - the same depth (garage tabs, the results after the battle): rewritten in place
 *  - a step deeper: a new entry, when `canPush` (the browser would keep it); else in place,
 *    except a battle, which always gets a new entry
 */
export function navigate(m: HistoryModel, to: Route, canPush: boolean): Step {
  const hash = routeHash(to);
  const here = m.entries[m.index];
  if (here === hash || m.pending !== null) return { model: m, op: { op: 'none' } };
  const from = rank(parseRoute(here ?? ''));
  const depth = rank(to);
  if (depth < from) {
    for (let i = m.index - 1; i >= 0; i--) if (m.entries[i] === hash) return go(m, i);
  } else if (depth > from && m.entries[m.index + 1] === hash) {
    // Back was pressed on a screen that stayed (a battle): forward onto its entry again.
    return go(m, m.index + 1);
  }
  // A battle always gets its own entry, gesture or not: Back from it must land on this page (its
  // Esc menu), not on the site before. (Chrome clears the skip mark once the player touches a key.)
  if (depth <= from || (!canPush && to.kind !== 'battle')) {
    const entries = m.entries.slice();
    entries[m.index] = hash;
    return { model: { ...m, entries }, op: { op: 'replace', hash } };
  }
  const entries = m.entries.slice(0, m.index + 1);
  entries[m.index + 1] = hash;
  return { model: { entries, index: m.index + 1, pending: null }, op: { op: 'push', hash } };
}

const go = (m: HistoryModel, to: number): Step => ({ model: { ...m, index: to, pending: to }, op: { op: 'go', delta: to - m.index } });

/**
 * The browser moved to the entry stamped `stamp` (popstate). No stamp: an entry this page did not
 * make (a hash typed in the address bar) is a new one after the current, stamped by a replace.
 */
export function popped(m: HistoryModel, stamp: number | null, hash: string): Pop {
  const h = norm(hash);
  if (stamp === null) {
    const entries = m.entries.slice(0, m.index + 1);
    entries[m.index + 1] = h;
    return { model: { entries, index: m.index + 1, pending: null }, op: { op: 'replace', hash: h }, ours: false, dir: 1 };
  }
  const entries = m.entries.slice();
  entries[stamp] = h;
  const ours = m.pending === stamp;
  const dir = ours ? 0 : stamp < m.index ? -1 : stamp > m.index ? 1 : 0;
  return { model: { entries, index: stamp, pending: null }, op: { op: 'none' }, ours, dir };
}

/** A step of ours that never landed (the browser dropped it): stop waiting for it. */
export function settle(m: HistoryModel): HistoryModel {
  return m.pending === null ? m : { ...m, pending: null };
}
