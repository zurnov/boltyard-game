// Issue #51: the load test's pure parts — which rooms the bot clients fill, and which servers it
// refuses to load.

import { describe, expect, it } from 'vitest';
import { parseMix, planRooms, targetProblem } from '../scripts/load-test-plan';

describe('load test client mix', () => {
  it('reads a mix: humans per room, q(uick) or c(ustom), and a repeat count', () => {
    expect(parseMix('10q*2,2c,1c*3')).toEqual([
      { humans: 10, kind: 'quick' },
      { humans: 10, kind: 'quick' },
      { humans: 2, kind: 'custom' },
      { humans: 1, kind: 'custom' },
      { humans: 1, kind: 'custom' },
      { humans: 1, kind: 'custom' },
    ]);
  });

  it('a bare number is quick play for a full room (it starts at once) and a custom room otherwise', () => {
    expect(parseMix('10,4')).toEqual([
      { humans: 10, kind: 'quick' },
      { humans: 4, kind: 'custom' },
    ]);
  });

  it('names the two shapes measured: full rooms, and the 1–2 humans per room the live telemetry shows', () => {
    expect(parseMix('full')).toEqual([{ humans: 10, kind: 'quick' }]);
    expect(parseMix('live')).toEqual([
      { humans: 1, kind: 'custom' },
      { humans: 2, kind: 'custom' },
    ]);
  });

  it('refuses a mix it cannot read, an empty room or more than a room holds', () => {
    expect(() => parseMix('')).toThrow(/mix/);
    expect(() => parseMix('0c')).toThrow(/1 to 10/);
    expect(() => parseMix('11c')).toThrow(/1 to 10/);
    expect(() => parseMix('3x')).toThrow(/mix/);
    expect(() => parseMix('2c*0')).toThrow(/mix/);
  });

  it('deals the clients into rooms by going round the mix; the last room takes what is left', () => {
    expect(planRooms(7, parseMix('live'))).toEqual([
      { humans: 1, kind: 'custom' },
      { humans: 2, kind: 'custom' },
      { humans: 1, kind: 'custom' },
      { humans: 2, kind: 'custom' },
      { humans: 1, kind: 'custom' },
    ]);
    expect(planRooms(25, parseMix('full'))).toEqual([
      { humans: 10, kind: 'quick' },
      { humans: 10, kind: 'quick' },
      { humans: 5, kind: 'quick' },
    ]);
    expect(planRooms(0, parseMix('full'))).toEqual([]);
  });
});

describe('load test target guard', () => {
  it('lets a loopback or home-network server through on any port but 8080', () => {
    expect(targetProblem('ws://127.0.0.1:53211/ws', false)).toBeNull();
    expect(targetProblem('ws://localhost:8787', false)).toBeNull();
    expect(targetProblem('ws://192.168.1.20:9000/ws', false)).toBeNull();
  });

  it('refuses port 8080 (the live server on this machine) and any internet host, unless told --i-know', () => {
    expect(targetProblem('ws://127.0.0.1:8080/ws', false)).toMatch(/8080/);
    expect(targetProblem('ws://localhost/ws', false)).toBeNull();
    expect(targetProblem('wss://game.example.com/ws', false)).toMatch(/internet/);
    expect(targetProblem('ws://203.0.113.9:9000/ws', false)).toMatch(/internet/);
    expect(targetProblem('ws://127.0.0.1:8080/ws', true)).toBeNull();
    expect(targetProblem('wss://game.example.com/ws', true)).toBeNull();
  });

  it('refuses what is not a WebSocket address at all', () => {
    expect(targetProblem('http://127.0.0.1:9000', false)).toMatch(/ws:\/\//);
    expect(targetProblem('not a url', true)).toMatch(/ws:\/\//);
  });
});
