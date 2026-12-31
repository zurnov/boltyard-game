// Level rules for built sounds (scripts/audio-levels.ts): what `npm run build:audio` normalises to
// and what `npm run check:audio` enforces. Signals are synthetic, expected values worked by hand.

import { describe, expect, it } from 'vitest';
import { checkLevels, measure } from '../scripts/audio-levels';

const SR = 32000;
const sine = (freq: number, amp: number, seconds: number): Float32Array => {
  const x = new Float32Array(Math.round(SR * seconds));
  for (let i = 0; i < x.length; i++) x[i] = amp * Math.sin((2 * Math.PI * freq * i) / SR);
  return x;
};

describe('measure', () => {
  it('a 0.5-amplitude sine: peak −6.0 dBFS, loudness (loudest 100 ms RMS) −9.0 dBFS', () => {
    const m = measure(sine(440, 0.5, 1), SR, false);
    expect(m.peakDb).toBeCloseTo(-6.02, 1);
    expect(m.loudDb).toBeCloseTo(-9.03, 1);
    expect(m.seconds).toBeCloseTo(1, 3);
  });

  it('a one-shot is judged by its loudest 100 ms; a loop by its mean level', () => {
    // 50 ms of full-scale square, then 950 ms of silence
    const x = new Float32Array(SR);
    for (let i = 0; i < SR * 0.05; i++) x[i] = i % 2 ? 1 : -1;
    expect(measure(x, SR, false).loudDb).toBeCloseTo(-3.01, 1); // √(0.05/0.1)
    expect(measure(x, SR, true).loudDb).toBeCloseTo(-13.01, 1); // √(0.05/1)
  });

  it('high-band energy: a 9 kHz tone is almost all above 6 kHz, a 200 Hz tone almost none', () => {
    expect(measure(sine(9000, 0.5, 0.5), SR, false).hfDb).toBeGreaterThan(-1.5);
    expect(measure(sine(200, 0.5, 0.5), SR, false).hfDb).toBeLessThan(-50);
  });
});

describe('checkLevels', () => {
  const ok = { peakDb: -1.5, loudDb: -15, hfDb: -20, seconds: 0.3 };

  it('a weapon shot at the weapon target with headroom passes', () => {
    expect(checkLevels('weapon', ok)).toEqual([]);
  });

  it('too loud, too quiet, too hot a peak, too bright or too long each fail with a reason', () => {
    expect(checkLevels('weapon', { ...ok, loudDb: -10 }).join()).toMatch(/too loud/);
    expect(checkLevels('weapon', { ...ok, loudDb: -22 }).join()).toMatch(/too quiet/);
    expect(checkLevels('weapon', { ...ok, peakDb: -0.1 }).join()).toMatch(/peak/);
    expect(checkLevels('weapon', { ...ok, hfDb: -3 }).join()).toMatch(/harsh/);
    expect(checkLevels('weapon', { ...ok, seconds: 3 }).join()).toMatch(/too long/);
  });

  it('movement sits well under the weapons: a level that passes for a weapon is too loud for movement', () => {
    expect(checkLevels('movement', { ...ok, seconds: 1 }).join()).toMatch(/too loud/);
  });

  it('an unknown category is an error', () => {
    expect(checkLevels('nope', ok).join()).toMatch(/unknown category/);
  });
});
