// Issue #122 (parties 3/6): the tabs of one browser pass the party between them over
// BroadcastChannel('boltyard'), so a pilot keeps one party socket (#31: one per account; the
// server lets a newer one take over, which would pull the party from tab to tab):
//   - a ?party= link opened in a second tab first asks whether another tab holds a party socket;
//     the first to answer joins the party there, and the new tab connects nothing ("Joined in your
//     other tab"). Only if none answers within TAB_ANSWER_MS does the new tab connect.
//   - a tab that remembers a party (a duplicated tab) asks the same before reconnecting it, and
//     leaves it to the tab that holds it.
//   - a tab whose robot was taken by another tab (close 4000) hands the party over: the others are
//     told, and one that remembers the party reconnects it.
// Messages carry no party code except the link being passed (the same tab's own link), and no
// token. A browser without BroadcastChannel gets no answers: each tab acts alone.

/** The part of BroadcastChannel this uses (tests pass a stand-in). */
export interface TabPort {
  postMessage(data: unknown): void;
  onmessage: ((e: { data: unknown }) => void) | null;
  close(): void;
}

export const TAB_CHANNEL = 'boltyard';
/** How long a tab waits for another to say it holds the party. */
export const TAB_ANSWER_MS = 400;

type TabMessage = { k: 'party-who'; ask: string } | { k: 'party-here'; ask: string; tab: string } | { k: 'party-go'; tab: string; code: string } | { k: 'party-handoff' };

function decode(d: unknown): TabMessage | null {
  if (!d || typeof d !== 'object') return null;
  const m = d as Record<string, unknown>;
  switch (m.k) {
    case 'party-who':
      return typeof m.ask === 'string' ? { k: 'party-who', ask: m.ask } : null;
    case 'party-here':
      return typeof m.ask === 'string' && typeof m.tab === 'string' ? { k: 'party-here', ask: m.ask, tab: m.tab } : null;
    case 'party-go':
      return typeof m.tab === 'string' && typeof m.code === 'string' ? { k: 'party-go', tab: m.tab, code: m.code.slice(0, 16) } : null;
    case 'party-handoff':
      return { k: 'party-handoff' };
    default:
      return null;
  }
}

export interface PartyTabsHooks {
  /** This tab holds a party socket (connected, connecting, or reconnecting to a party). */
  holds(): boolean;
  /** Another tab passed a ?party= link here: join that party in this tab. */
  join(code: string): void;
  /** Another tab let go of the party (its robot moved to another tab): take it if this tab remembers it. */
  handedOff(): void;
}

/** The browser's BroadcastChannel, or null where there is none. */
export function openTabPort(): TabPort | null {
  try {
    return typeof BroadcastChannel === 'function' ? (new BroadcastChannel(TAB_CHANNEL) as unknown as TabPort) : null;
  } catch {
    return null;
  }
}

export class PartyTabs {
  private readonly id: string;
  private readonly setTimer: (fn: () => void, ms: number) => unknown;
  /** Questions this tab asked, waiting for an answer: by question id. */
  private readonly asking = new Map<string, (tab: string | null) => void>();
  private nextAsk = 1;

  constructor(
    private readonly port: TabPort | null,
    private readonly hooks: PartyTabsHooks,
    opts: { id?: string; setTimer?: (fn: () => void, ms: number) => unknown } = {},
  ) {
    this.id = opts.id ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    this.setTimer = opts.setTimer ?? ((fn, ms) => globalThis.setTimeout(fn, ms));
    if (port) port.onmessage = (e) => this.onMessage(decode(e.data));
  }

  /** Whether another tab holds a party socket (answers within TAB_ANSWER_MS). */
  async elsewhere(): Promise<boolean> {
    return (await this.who()) !== null;
  }

  /** Pass a ?party= link to the tab that holds a party socket → whether one took it (then this tab connects nothing). */
  async passLink(code: string): Promise<boolean> {
    const tab = await this.who();
    if (tab === null) return false;
    this.port?.postMessage({ k: 'party-go', tab, code } satisfies TabMessage);
    return true;
  }

  /** This tab lets go of the party for another tab to take (its robot moved there, close 4000). */
  handOff(): void {
    this.port?.postMessage({ k: 'party-handoff' } satisfies TabMessage);
  }

  /** The first tab that says it holds a party socket, or null after TAB_ANSWER_MS. */
  private who(): Promise<string | null> {
    if (!this.port) return Promise.resolve(null);
    const ask = `${this.id}#${this.nextAsk++}`;
    return new Promise((resolve) => {
      this.asking.set(ask, resolve);
      this.setTimer(() => this.answer(ask, null), TAB_ANSWER_MS);
      this.port!.postMessage({ k: 'party-who', ask } satisfies TabMessage);
    });
  }

  private answer(ask: string, tab: string | null): void {
    const done = this.asking.get(ask);
    if (!done) return;
    this.asking.delete(ask);
    done(tab);
  }

  private onMessage(m: TabMessage | null): void {
    if (!m) return;
    switch (m.k) {
      case 'party-who':
        if (this.hooks.holds()) this.port?.postMessage({ k: 'party-here', ask: m.ask, tab: this.id } satisfies TabMessage);
        return;
      case 'party-here':
        return this.answer(m.ask, m.tab);
      case 'party-go':
        if (m.tab === this.id) this.hooks.join(m.code);
        return;
      case 'party-handoff':
        return this.hooks.handedOff();
    }
  }
}
