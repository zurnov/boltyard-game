// Issue #22: the first-launch "Pilot name" step uses the same rules as account names (#38), so
// the client never accepts a name the server's account filter would refuse.

import { describe, expect, it } from 'vitest';
import { cleanAccountName } from '../server/accounts';
import { cleanName } from '../src/shared/net/protocol';
import { cleanPilotName, PILOT_NAME_MAX, PILOT_NAME_MIN, pilotNameProblem, suggestPilotName } from '../src/shared/net/pilotName';

const SAMPLES = [
  'Ace',
  '  Ace  Pilot ',
  'Al',
  'x'.repeat(16),
  'x'.repeat(17),
  'Bad<name>',
  'emoji🙂bot',
  'Zoë-07',
  'under_score.dot',
  '',
  '   ',
  'tab\tname',
  'Ünïcødé',
  '12345',
  'a-b',
];

describe('pilot name rules (issue #22)', () => {
  it('accepts exactly the names the server account filter accepts, cleaned the same way', () => {
    for (const s of SAMPLES) {
      const server = cleanAccountName(s);
      expect(pilotNameProblem(s) === null, JSON.stringify(s)).toBe(server !== null);
      expect(cleanPilotName(s), JSON.stringify(s)).toBe(server);
    }
  });

  it('says what is wrong in plain words', () => {
    expect(pilotNameProblem('')).toBe('Pick a pilot name');
    expect(pilotNameProblem('Al')).toBe('At least 3 characters');
    expect(pilotNameProblem('x'.repeat(17))).toBe('At most 16 characters');
    expect(pilotNameProblem('Bad<name>')).toBe('Letters, digits, space and - _ . only');
    expect(pilotNameProblem(' Rusty  Bolt ')).toBeNull();
    expect(cleanPilotName(' Rusty  Bolt ')).toBe('Rusty Bolt');
    expect([PILOT_NAME_MIN, PILOT_NAME_MAX]).toEqual([3, 16]);
  });

  it('suggests names that pass the rules and survive the online seat filter unchanged', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 400; i++) {
      let x = (i * 2654435761) >>> 0;
      const rand = (): number => ((x = (x * 1103515245 + 12345) >>> 0) / 2 ** 32);
      const n = suggestPilotName(rand);
      expect(pilotNameProblem(n), n).toBeNull();
      expect(cleanName(n)).toBe(n);
      seen.add(n);
    }
    expect(seen.size).toBeGreaterThan(100);
  });
});
