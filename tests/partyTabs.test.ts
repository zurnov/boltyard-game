// Issue #122 (parties 3/6): the tabs of one browser pass the party between them over a
// BroadcastChannel (src/client/net/partyTabs.ts), so one pilot keeps one party socket (#31): a
// ?party= link opened in a second tab joins through the tab that already holds the party, a
// duplicated tab does not take the party from its original, and a tab that lost its robot to
// another tab (close 4000) hands the party over to it.

import { describe, expect, it } from 'vitest';
import { PartyTabs, TAB_ANSWER_MS, type TabPort } from '../src/client/net/partyTabs';

/** A BroadcastChannel stand-in: a message goes to every other port on the bus (never back to the sender), at once. */
function bus() {
  const ports: TabPort[] = [];
  return {
    port(): TabPort {
      const p: TabPort = {
        onmessage: null,
        postMessage: (data) => {
          for (const o of ports) if (o !== p) o.onmessage?.({ data });
        },
        close: () => void ports.splice(ports.indexOf(p), 1),
      };
      ports.push(p);
      return p;
    },
  };
}

/** Timers run by hand. */
function clock() {
  const timers: { at: number; fn: () => void }[] = [];
  let t = 0;
  return {
    set: (fn: () => void, ms: number): number => (timers.push({ at: t + ms, fn }), timers.length),
    advance(ms: number): void {
      t += ms;
      for (const x of timers.splice(0)) {
        if (x.at <= t) x.fn();
        else timers.push(x);
      }
    },
  };
}

function tab(b: ReturnType<typeof bus>, c: ReturnType<typeof clock>, id: string, holds: boolean) {
  const joined: string[] = [];
  let handed = 0;
  const state = { holds };
  const tabs = new PartyTabs(b.port(), { holds: () => state.holds, join: (code) => joined.push(code), handedOff: () => handed++ }, { id, setTimer: c.set });
  return { tabs, joined, handed: () => handed, state };
}

describe('PartyTabs', () => {
  it('a ?party= link in a second tab is joined in the tab that holds the party; the second tab connects nothing', async () => {
    const b = bus();
    const c = clock();
    const first = tab(b, c, 'tab-1', true);
    const second = tab(b, c, 'tab-2', false);
    await expect(second.tabs.passLink('ABC123')).resolves.toBe(true);
    expect(first.joined).toEqual(['ABC123']);
    expect(second.joined).toEqual([]);
  });

  it('with no tab holding a party, nobody answers and the link is used here, after the wait', async () => {
    const b = bus();
    const c = clock();
    const idle = tab(b, c, 'tab-1', false);
    const second = tab(b, c, 'tab-2', false);
    const passed = second.tabs.passLink('ABC123');
    c.advance(TAB_ANSWER_MS);
    await expect(passed).resolves.toBe(false);
    expect(idle.joined).toEqual([]);
  });

  it('two holding tabs: only the first to answer joins', async () => {
    const b = bus();
    const c = clock();
    const a = tab(b, c, 'tab-1', true);
    const z = tab(b, c, 'tab-2', true);
    const asker = tab(b, c, 'tab-3', false);
    await asker.tabs.passLink('ABC123');
    expect([...a.joined, ...z.joined]).toEqual(['ABC123']);
  });

  it('elsewhere(): whether another tab holds the party (a duplicated tab does not reconnect it)', async () => {
    const b = bus();
    const c = clock();
    tab(b, c, 'tab-1', true);
    const dup = tab(b, c, 'tab-2', false);
    await expect(dup.tabs.elsewhere()).resolves.toBe(true);
    const lone = tab(bus(), c, 'tab-3', false);
    const p = lone.tabs.elsewhere();
    c.advance(TAB_ANSWER_MS);
    await expect(p).resolves.toBe(false);
  });

  it('handOff(): the other tabs are told the party is theirs to take', () => {
    const b = bus();
    const c = clock();
    const giver = tab(b, c, 'tab-1', true);
    const taker = tab(b, c, 'tab-2', false);
    giver.tabs.handOff();
    expect(taker.handed()).toBe(1);
    expect(giver.handed()).toBe(0);
  });

  it('without BroadcastChannel (no port) nothing answers and nothing breaks', async () => {
    const c = clock();
    const tabs = new PartyTabs(null, { holds: () => true, join: () => undefined, handedOff: () => undefined }, { id: 'x', setTimer: c.set });
    await expect(tabs.passLink('ABC123')).resolves.toBe(false);
    await expect(tabs.elsewhere()).resolves.toBe(false);
    tabs.handOff();
  });

  it('ignores messages that are not its own', () => {
    const b = bus();
    const c = clock();
    const t = tab(b, c, 'tab-1', true);
    const other = b.port();
    other.postMessage('hello');
    other.postMessage({ k: 'party-go', tab: 'tab-1', code: 5 });
    other.postMessage(null);
    expect(t.joined).toEqual([]);
  });
});
