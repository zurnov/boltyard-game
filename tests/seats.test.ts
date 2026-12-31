// Issue #25: the rules for handing seats between humans and bots mid-match (rejoin window, AFK
// detection from input, backfill window and seat choice), as pure functions with literal numbers.

import { describe, expect, it } from 'vitest';
import { LOBBY_RETRY_MS } from '../src/client/net/connectionState';
import { accountSocketVerdict, ActivityTracker, afkVerdict, backfillOpen, backfillSeat, EMPTY_LOBBY_HOLD_MS, emptyLobbyCloses, rejoinMsLeft, STALE_SOCKET_MS } from '../src/shared/net/seats';
import { emptyInput, type InputFrame } from '../src/shared/types';

const frame = (o: Partial<InputFrame> = {}): InputFrame => ({ ...emptyInput(1), ...o });

describe('meaningful input (AFK detection)', () => {
  it('standing still with the mouse untouched is not activity; moving, firing or a device is', () => {
    const t = new ActivityTracker();
    expect(t.note(frame())).toBe(false);
    expect(t.note(frame({ moveY: 1 }))).toBe(true);
    expect(t.note(frame({ fireL: true }))).toBe(true);
    expect(t.note(frame({ fireR: true }))).toBe(true);
    expect(t.note(frame({ device1: true }))).toBe(true);
    expect(t.note(frame({ device2: true }))).toBe(true);
    expect(t.note(frame({ weaponToggle: 2 }))).toBe(true);
    expect(t.note(frame())).toBe(false);
  });

  it('a stick resting slightly off-centre is not movement', () => {
    const t = new ActivityTracker();
    expect(t.note(frame({ moveX: 0.05, moveY: -0.08 }))).toBe(false);
    expect(t.note(frame({ moveX: 0.3 }))).toBe(true);
  });

  it('the aim counts once it has turned more than 0.05 rad since it last counted, however slowly', () => {
    const t = new ActivityTracker();
    // the first frame only sets where the aim rests
    expect(t.note(frame({ aimYaw: 1, aimPitch: 0.1 }))).toBe(false);
    // jitter at rest
    expect(t.note(frame({ aimYaw: 1.02, aimPitch: 0.1 }))).toBe(false);
    expect(t.note(frame({ aimYaw: 0.98, aimPitch: 0.12 }))).toBe(false);
    // a slow, steady turn: 0.02 rad a frame adds up to more than 0.05 by the third frame
    expect(t.note(frame({ aimYaw: 1.02, aimPitch: 0.1 }))).toBe(false);
    expect(t.note(frame({ aimYaw: 1.04, aimPitch: 0.1 }))).toBe(false);
    expect(t.note(frame({ aimYaw: 1.06, aimPitch: 0.1 }))).toBe(true);
    // ...and the reference moved with it
    expect(t.note(frame({ aimYaw: 1.08, aimPitch: 0.1 }))).toBe(false);
    // looking up counts as much as turning
    expect(t.note(frame({ aimYaw: 1.06, aimPitch: 0.2 }))).toBe(true);
  });

  it('turning across ±π is a small turn, not a full circle', () => {
    const t = new ActivityTracker();
    t.note(frame({ aimYaw: 3.13 }));
    expect(t.note(frame({ aimYaw: -3.13 }))).toBe(false);
    expect(t.note(frame({ aimYaw: -3.0 }))).toBe(true);
  });
});

describe('AFK timeline', () => {
  it('warned at 30 s without meaningful input, handed to a bot at 40 s', () => {
    expect(afkVerdict(0)).toBe('ok');
    expect(afkVerdict(29.9)).toBe('ok');
    expect(afkVerdict(30)).toBe('warn');
    expect(afkVerdict(39.9)).toBe('warn');
    expect(afkVerdict(40)).toBe('handoff');
    expect(afkVerdict(600)).toBe('handoff');
  });
});

describe('rejoin window', () => {
  it('a dropped pilot may take their robot back for 60 s after the drop', () => {
    expect(rejoinMsLeft(10_000, 10_000)).toBe(60_000);
    expect(rejoinMsLeft(10_000, 45_000)).toBe(25_000);
    expect(rejoinMsLeft(10_000, 69_999)).toBe(1);
    expect(rejoinMsLeft(10_000, 70_000)).toBe(0);
    expect(rejoinMsLeft(10_000, 500_000)).toBe(0);
  });
});

describe('backfill', () => {
  it('is open from the countdown through the first 60 s of the active phase', () => {
    expect(backfillOpen('countdown', 0)).toBe(true);
    expect(backfillOpen('active', 0)).toBe(true);
    expect(backfillOpen('active', 59.9)).toBe(true);
    expect(backfillOpen('active', 60)).toBe(false);
    expect(backfillOpen('ended', 5)).toBe(false);
  });

  it('takes the healthiest free bot on the team with fewer humans', () => {
    const bots = [
      { id: 3, team: 'red' as const, durability: 0.9 },
      { id: 6, team: 'blue' as const, durability: 0.4 },
      { id: 7, team: 'blue' as const, durability: 0.8 },
      { id: 8, team: 'blue' as const, durability: 0.8 },
    ];
    expect(backfillSeat(bots, { red: 2, blue: 1 })).toBe(7);
    expect(backfillSeat(bots, { red: 1, blue: 3 })).toBe(3);
  });

  it('with no free bot on the team with fewer humans there is no seat (teams are not made more uneven)', () => {
    expect(backfillSeat([{ id: 3, team: 'red', durability: 1 }], { red: 2, blue: 1 })).toBeNull();
    expect(backfillSeat([], { red: 0, blue: 0 })).toBeNull();
  });

  it('with as many humans on each side, the side with more free bots gets the player', () => {
    const bots = [
      { id: 2, team: 'red' as const, durability: 1 },
      { id: 6, team: 'blue' as const, durability: 0.5 },
      { id: 7, team: 'blue' as const, durability: 0.6 },
    ];
    expect(backfillSeat(bots, { red: 1, blue: 1 })).toBe(7);
    expect(backfillSeat([{ id: 4, team: 'red', durability: 1 }, { id: 9, team: 'blue', durability: 1 }], { red: 1, blue: 1 })).toBe(4);
  });
});

describe("a signed-in pilot's second play socket (issue #127)", () => {
  it('replaces the account socket silent for 4 s or more (two missed pings), else is refused', () => {
    expect(accountSocketVerdict({ silentMs: 0, resumeMatches: false })).toBe('refuse');
    expect(accountSocketVerdict({ silentMs: 2100, resumeMatches: false })).toBe('refuse');
    expect(accountSocketVerdict({ silentMs: 3999, resumeMatches: false })).toBe('refuse');
    expect(accountSocketVerdict({ silentMs: 4000, resumeMatches: false })).toBe('replace');
    expect(accountSocketVerdict({ silentMs: 14_000, resumeMatches: false })).toBe('replace');
  });

  it("replaces a live one when it carries the resume token of that socket's robot", () => {
    expect(accountSocketVerdict({ silentMs: 0, resumeMatches: true })).toBe('replace');
  });
});

describe('an empty lobby (issue #127)', () => {
  it('a player dropped out of is held 15 s from when they were last heard', () => {
    expect(emptyLobbyCloses({ now: 20_000, createdAt: 0, droppedAt: 10_000 })).toBe(false);
    expect(emptyLobbyCloses({ now: 24_999, createdAt: 0, droppedAt: 10_000 })).toBe(false);
    expect(emptyLobbyCloses({ now: 25_000, createdAt: 0, droppedAt: 10_000 })).toBe(true);
  });

  it("fits the lobby reconnect's plan: its second attempt always finds a signed-in pilot's dead socket stale, and comes well inside the hold", () => {
    // The second attempt waits LOBBY_RETRY_MS[0] then [1] (each stretched by up to 40%), plus the
    // first attempt's own time: a refusal comes back in well under a second (5 s is the attempt timeout).
    const [first, second] = LOBBY_RETRY_MS;
    expect(first! + second!).toBeGreaterThanOrEqual(STALE_SOCKET_MS);
    expect((first! + second!) * 1.4 + 5000).toBeLessThan(EMPTY_LOBBY_HOLD_MS);
  });

  it('left on purpose (or never seated) closes once it is a second old, as before', () => {
    expect(emptyLobbyCloses({ now: 20_000, createdAt: 0, droppedAt: null })).toBe(true);
    expect(emptyLobbyCloses({ now: 900, createdAt: 0, droppedAt: null })).toBe(false);
    expect(emptyLobbyCloses({ now: 1001, createdAt: 0, droppedAt: null })).toBe(true);
  });
});
