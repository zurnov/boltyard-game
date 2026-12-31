// The page's deep link (issue #29): ?online=1 (open the Online panel), ?lobby=quick (quick play),
// ?room=CODE (join that room), ?party=CODE (join that party, issue #120) and #/lobby/CODE (the
// lobby route, as ?room=). Read once at startup (boot.ts, right after the invite's #join=) and
// taken out of the address bar, so a reload or a copied address does not follow it again; the
// garage then follows it without a click (Game: the first-time flow's invite step). The other
// query parameters (?server=, ?name=, the checks' switches) stay where they are.

import type { DeepLink } from '../ui/play/playMenu';
import { parseRoute } from '../ui/nav/routes';

export interface BootDeepLink extends DeepLink {
  /** ?online=1: open the Online panel even without a room or quick play. */
  online: boolean;
  party: string | null;
}

const KEYS = ['online', 'lobby', 'room', 'party'] as const;
let link: BootDeepLink = { online: false, lobby: null, room: null, party: null };

/** Read the deep link and remove it from the address bar (history state kept). Call once, at startup. */
export function takeDeepLink(): void {
  const { pathname, search, hash } = window.location;
  const q = new URLSearchParams(search);
  const route = parseRoute(hash);
  link = {
    online: q.get('online') === '1' || route.kind === 'online',
    lobby: q.get('lobby'),
    room: q.get('room') ?? (route.kind === 'lobby' ? route.room : null),
    party: q.get('party'),
  };
  if (!KEYS.some((k) => q.has(k))) return;
  for (const k of KEYS) q.delete(k);
  const rest = q.toString();
  window.history.replaceState(window.history.state, '', `${pathname}${rest ? `?${rest}` : ''}${hash}`);
}

/** The deep link the page was opened with (taken at startup). */
export function bootDeepLink(): BootDeepLink {
  return link;
}

/** Whether the page was opened to go online: the Online panel opens by itself (after the first-time name step, if any). */
export function opensOnline(l: BootDeepLink = link): boolean {
  return l.online || !!(l.room ?? '').trim() || l.lobby === 'quick';
}
