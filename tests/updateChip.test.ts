// Issue #45, the client side of a deploy: the garage asks the page's own server for /config.json
// every few minutes; when the server's build id is not the one this page was built from, a small
// "Update available" chip offers a reload. A server that refused this page's rules (`error`
// 'updated') makes the chip say a reload is needed. Never during a battle. Pure decisions.

import { describe, expect, it } from 'vitest';
import { serverBuildOf, shouldPoll, updateChip, UPDATE_POLL_MS } from '../src/client/net/updateCheck';

const garage = { pageBuild: 'ab12cd3 2026-11-12', serverBuild: 'ab12cd3 2026-11-12', refused: false, inGarage: true };

describe('the update chip', () => {
  it('stays away while the page and the server are the same build', () => {
    expect(updateChip(garage)).toBeNull();
  });

  it('appears in the garage when the server reports another build', () => {
    expect(updateChip({ ...garage, serverBuild: 'ff00ee1 2026-11-15' })).toBe('available');
  });

  it('says a reload is needed once the server refused this page as built from other rules', () => {
    expect(updateChip({ ...garage, refused: true })).toBe('required');
    expect(updateChip({ ...garage, refused: true, serverBuild: null })).toBe('required');
  });

  it('never shows during a battle (loading, the battle itself, its results)', () => {
    expect(updateChip({ ...garage, serverBuild: 'ff00ee1 2026-11-15', inGarage: false })).toBeNull();
    expect(updateChip({ ...garage, refused: true, inGarage: false })).toBeNull();
  });

  it('cannot compare, so says nothing, when either build is unknown (unbuilt page, no game server, no answer)', () => {
    expect(updateChip({ ...garage, pageBuild: null, serverBuild: 'ff00ee1 2026-11-15' })).toBeNull();
    expect(updateChip({ ...garage, serverBuild: null })).toBeNull();
  });
});

describe('reading the server build and when to ask again', () => {
  it("takes /config.json's build, and nothing from an answer without one", () => {
    expect(serverBuildOf({ boltyard: 1, ws: '/ws', build: 'ff00ee1 2026-11-15' })).toBe('ff00ee1 2026-11-15');
    expect(serverBuildOf({ boltyard: 1, ws: null })).toBeNull();
    expect(serverBuildOf({ boltyard: 1, build: 42 })).toBeNull();
    expect(serverBuildOf({ build: 'x'.repeat(200) })).toBeNull();
    expect(serverBuildOf('nope')).toBeNull();
    expect(serverBuildOf(null)).toBeNull();
  });

  it('asks every five minutes while the page is shown, and on coming back to the garage after a minute', () => {
    expect(UPDATE_POLL_MS).toBe(5 * 60_000);
    const shown = { visible: true, inGarage: true };
    expect(shouldPoll({ ...shown, sinceLastMs: UPDATE_POLL_MS, reason: 'timer' })).toBe(true);
    expect(shouldPoll({ ...shown, sinceLastMs: UPDATE_POLL_MS - 1, reason: 'timer' })).toBe(false);
    expect(shouldPoll({ ...shown, sinceLastMs: UPDATE_POLL_MS, visible: false, reason: 'timer' })).toBe(false);
    expect(shouldPoll({ ...shown, sinceLastMs: 60_000, reason: 'garage' })).toBe(true);
    expect(shouldPoll({ ...shown, sinceLastMs: 59_999, reason: 'garage' })).toBe(false);
  });

  it('sends nothing during a battle', () => {
    expect(shouldPoll({ sinceLastMs: 10 * UPDATE_POLL_MS, visible: true, inGarage: false, reason: 'timer' })).toBe(false);
  });
});
