// Issues #54 and #132: new rooms are admitted from the measured cost of the room ticks on the one
// server thread, under MAX_ROOMS, and never while the loop is dropping ticks.

import { describe, expect, it } from 'vitest';
import { DEFAULT_ROOM_TICK_MS, loopBehind, MAIN_LAG_LIMIT_MS, RoomCostWindow, roomAdmission } from '../server/capacity';

const window = (tickMs: number, ticks: number, dropped = 0) => ({ tickMs, ticks, dropped });

describe('room admission from measured headroom', () => {
  it('admits a room while every live room plus the new one, at the measured cost per tick, stays within the share of the thread', () => {
    // 1.5 ms a tick at 60 ticks a second = 9% of the thread per room: four rooms + a fifth = 45%.
    expect(roomAdmission({ rooms: 4, window: window(900, 600) }, { maxLoad: 0.5 })).toMatchObject({ ok: true });
    // a sixth would make 54%
    const r = roomAdmission({ rooms: 5, window: window(900, 600) }, { maxLoad: 0.5 });
    expect(r).toMatchObject({ ok: false, why: 'cpu' });
    expect(r.load).toBeCloseTo(0.45, 5);
  });

  it('a faster room cost lets more rooms in; a slower one fewer', () => {
    expect(roomAdmission({ rooms: 6, window: window(600, 600) }, { maxLoad: 0.5 }).ok).toBe(true); // 1 ms: 7 × 6% = 42%
    expect(roomAdmission({ rooms: 3, window: window(2400, 600) }, { maxLoad: 0.5 }).ok).toBe(false); // 4 ms: 4 × 24% = 96%
  });

  it('before any tick is measured, a room is assumed to cost a tenth of the thread (five rooms per core at 50%)', () => {
    expect(DEFAULT_ROOM_TICK_MS * 60).toBeCloseTo(100, 0);
    expect(roomAdmission({ rooms: 4, window: window(0, 0) }, { maxLoad: 0.5 }).ok).toBe(true);
    expect(roomAdmission({ rooms: 5, window: window(0, 0) }, { maxLoad: 0.5 })).toMatchObject({ ok: false, why: 'cpu' });
  });

  it('MAX_ROOMS stays the ceiling whatever the headroom', () => {
    expect(roomAdmission({ rooms: 2, window: window(60, 600) }, { maxLoad: 0.5, maxRooms: 2 })).toMatchObject({ ok: false, why: 'rooms' });
    expect(roomAdmission({ rooms: 1, window: window(60, 600) }, { maxLoad: 0.5, maxRooms: 2 }).ok).toBe(true);
  });

  it('no CPU check when the share is 0 (MAX_ROOM_CPU=0); only the room cap counts', () => {
    expect(roomAdmission({ rooms: 40, window: window(6000, 600) }, { maxLoad: 0 }).ok).toBe(true);
  });

  it('a loop that is dropping overdue ticks takes no new room, even with headroom on paper', () => {
    // 1 of 10 ticks due was dropped, a second of play: the server is behind
    expect(roomAdmission({ rooms: 1, window: window(60, 540, 60) }, { maxLoad: 0.5 })).toMatchObject({ ok: false, why: 'behind' });
    expect(loopBehind(window(60, 540, 60))).toBe(true);
    // a single hitch (a few ticks among hundreds) does not shut the door
    expect(roomAdmission({ rooms: 1, window: window(60, 597, 3) }, { maxLoad: 0.5 }).ok).toBe(true);
    // nor one just after a match started, when few ticks are in the window yet
    expect(loopBehind(window(20, 20, 8))).toBe(false);
    // many dropped among very many run (several hitches across 8 rooms) is not behind either
    expect(loopBehind(window(4800, 4720, 80))).toBe(false);
  });
});

describe('room admission with room workers (issue #53)', () => {
  it('each room ticks on a core of its own: the share is of every core the workers may use', () => {
    // 1.5 ms a tick = 9% of a core per room; 7 cores at 50% = 3.5 cores: 38 rooms would take 3.42
    expect(roomAdmission({ rooms: 37, window: window(900, 600) }, { maxLoad: 0.5, cores: 7 }).ok).toBe(true);
    const r = roomAdmission({ rooms: 38, window: window(900, 600) }, { maxLoad: 0.5, cores: 7 });
    expect(r).toMatchObject({ ok: false, why: 'cpu' });
    expect(r.load).toBeCloseTo(3.42, 5);
    // one core (no workers) is the old rule
    expect(roomAdmission({ rooms: 5, window: window(900, 600) }, { maxLoad: 0.5, cores: 1 }).ok).toBe(false);
  });

  it('a main thread whose event loop is late takes no new room (its sockets are the limit then), whatever the cores', () => {
    expect(roomAdmission({ rooms: 1, window: window(60, 600), mainLagMs: MAIN_LAG_LIMIT_MS + 1 }, { maxLoad: 0.5, cores: 7 })).toMatchObject({ ok: false, why: 'main' });
    expect(roomAdmission({ rooms: 1, window: window(60, 600), mainLagMs: MAIN_LAG_LIMIT_MS }, { maxLoad: 0.5, cores: 7 }).ok).toBe(true);
    // MAX_ROOM_CPU=0 turns the CPU checks off, this one too
    expect(roomAdmission({ rooms: 1, window: window(60, 600), mainLagMs: 500 }, { maxLoad: 0, cores: 7 }).ok).toBe(true);
  });
});

describe('the rolling window of room tick cost', () => {
  it('sums what the rooms spent and dropped over the last 10 s; older seconds age out', () => {
    const w = new RoomCostWindow();
    w.roll(0);
    w.tick(2);
    w.tick(3);
    w.dropped(4);
    expect(w.totals()).toEqual({ tickMs: 5, ticks: 2, dropped: 4 });
    w.roll(5_000);
    w.tick(1);
    expect(w.totals()).toEqual({ tickMs: 6, ticks: 3, dropped: 4 });
    w.roll(10_500); // the first second is now more than 10 s old
    expect(w.totals()).toEqual({ tickMs: 1, ticks: 1, dropped: 0 });
    w.roll(60_000);
    expect(w.totals()).toEqual({ tickMs: 0, ticks: 0, dropped: 0 });
  });
});
