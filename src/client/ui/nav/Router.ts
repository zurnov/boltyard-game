// The browser side of the URL routes (issue #29): keeps the address bar on the screen that is up
// (pushState / replaceState / history.go, decided by historyModel.ts) and reports the browser's
// Back and Forward to Game, which decides what they do (routes.ts backAction).
//
// Each entry this page makes carries `{ by: <stamp> }` in its history state, so a popstate says
// which entry the browser went to and which way. Game calls sync() with the current screen's
// route a few times a second; nothing else writes to the history.

import { takeInviteJoinCode } from '../../net/NetClient';
import { navigate, popped, settle, startHistory, type HistoryModel, type HistoryOp } from './historyModel';
import { parseRoute, routeHash, type Route } from './routes';

/** How long a step of ours (history.go) may take to land before it is given up on. */
const SETTLE_MS = 1000;

const stampOf = (state: unknown): number | null => {
  const by = (state as { by?: unknown } | null)?.by;
  return typeof by === 'number' && Number.isInteger(by) && by >= 0 ? by : null;
};

export class Router {
  private model: HistoryModel;
  private settleTimer = 0;
  /** Last hash sync() was asked for (most calls change nothing and stop here). */
  private last = '';
  /** The browser's Back (-1) or Forward (1) took it to an entry showing `target`. */
  onPop: ((dir: -1 | 1, target: Route) => void) | null = null;

  constructor() {
    const stamp = stampOf(window.history.state);
    this.model = startHistory(stamp, window.location.hash);
    if (stamp === null) this.write('replace', this.model.entries[this.model.index]!);
    window.addEventListener('popstate', () => this.onPopState());
  }

  /** The screen up now is `route`: bring the address bar along. */
  sync(route: Route): void {
    const hash = routeHash(route);
    if (hash === this.last && this.model.entries[this.model.index] === hash) return;
    this.last = hash;
    const s = navigate(this.model, route, canPush());
    this.model = s.model;
    this.apply(s.op);
  }

  /** Back went to an entry whose screen cannot be shown: that entry now names the screen that is up. */
  adopt(route: Route): void {
    const hash = routeHash(route);
    const entries = this.model.entries.slice();
    entries[this.model.index] = hash;
    this.model = { ...this.model, entries };
    this.write('replace', hash);
  }

  private onPopState(): void {
    // An invite pasted into the address bar of an open page: its join code is taken (and leaves the bar) like at startup.
    const invite = /^#join=/.test(window.location.hash);
    if (invite) takeInviteJoinCode();
    const p = popped(this.model, stampOf(window.history.state), window.location.hash);
    this.model = p.model;
    window.clearTimeout(this.settleTimer);
    this.last = '';
    this.apply(p.op);
    // (After an invite's code is taken the screens stay as they are; the next sync names them.)
    if (!p.ours && p.dir !== 0 && !invite) this.onPop?.(p.dir, parseRoute(window.location.hash));
  }

  private apply(op: HistoryOp): void {
    if (op.op === 'push' || op.op === 'replace') return this.write(op.op, op.hash);
    if (op.op !== 'go') return;
    window.clearTimeout(this.settleTimer);
    this.settleTimer = window.setTimeout(() => {
      this.model = settle(this.model);
      this.last = '';
    }, SETTLE_MS);
    window.history.go(op.delta);
  }

  private write(how: 'push' | 'replace', hash: string): void {
    const { pathname, search } = window.location;
    const state = { by: this.model.index };
    try {
      if (how === 'push') window.history.pushState(state, '', `${pathname}${search}${hash}`);
      else window.history.replaceState(state, '', `${pathname}${search}${hash}`);
    } catch {
      /* a browser that limits history calls: the address bar lags, the game does not care */
    }
  }
}

/**
 * A new entry is pushed only right after a user gesture (transient activation: a click or key a
 * few seconds ago; sync() runs within ~150 ms of it). Entries pushed without one are skipped by
 * the browsers' Back (Chrome marks the entry it was pushed from, Safari wants a gesture in the
 * last 10 s, Firefox skips entries never interacted with), so a deep link opening the lobby, a
 * match the host started, or anything done in answer to Back (which is no gesture) rewrites the
 * entry instead. Browsers without the API: sticky activation is not available either, push.
 */
function canPush(): boolean {
  const ua = (navigator as Navigator & { userActivation?: { isActive: boolean } }).userActivation;
  return ua ? ua.isActive : true;
}
