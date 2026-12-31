// Issue #67: the look transfer (src/client/lookTransfer.ts). Pure: mouse counts in, camera turn
// in radians out; the cm-per-360° readout; the flick filter that replaced the fixed 250 px drop.

import { describe, expect, it } from 'vitest';
import { cmPer360, FlickFilter, mouseTurn, RAD_PER_COUNT, zoomLookScale } from '../src/client/lookTransfer';

const mouse = (o: Partial<Parameters<typeof mouseTurn>[2]> = {}) => ({ sensitivity: 0.6, invertX: false, invertY: false, ...o });

describe('mouse look transfer (#67)', () => {
  it('turns exactly as the old camera.addLook did with the default settings (byte-identical mouse look)', () => {
    // old: s = 0.0022 * sens * (zoomed ? 0.6 : 1); yaw -= dx * s; pitch -= dy * s
    const [dyaw, dpitch] = mouseTurn(37, -12, mouse(), 1);
    const s = 0.0022 * 0.6 * 1;
    expect(dyaw).toBe(-(37 * s));
    expect(dpitch).toBe(-(-12 * s));
    const [zy] = mouseTurn(37, 0, mouse(), 0.6);
    expect(zy).toBe(-(37 * (0.0022 * 0.6 * 0.6)));
  });

  it('invert X turns left on a mouse moved right; invert Y looks down on a mouse moved up', () => {
    expect(mouseTurn(10, 0, mouse({ invertX: true }), 1)[0]).toBeGreaterThan(0);
    expect(mouseTurn(10, 0, mouse(), 1)[0]).toBeLessThan(0);
    expect(mouseTurn(0, -10, mouse({ invertY: true }), 1)[1]).toBeLessThan(0);
    expect(mouseTurn(0, -10, mouse(), 1)[1]).toBeGreaterThan(0);
  });

  it('no movement is no turn (and no negative zero)', () => {
    expect(mouseTurn(0, 0, mouse({ invertX: true, invertY: true }), 1)).toEqual([0, 0]);
  });

  it('the cm per 360° readout: 0.6 at 800 DPI is about 15 cm', () => {
    // 2π / (0.0022 × 0.6) = 4760 counts = 5.95 in at 800 DPI = 15.1 cm
    expect(RAD_PER_COUNT).toBe(0.0022);
    expect(cmPer360(0.6, 800)).toBeCloseTo(15.11, 1);
    expect(cmPer360(0.05, 1600)).toBeCloseTo(90.69, 1);
  });
});

describe('zoomed sensitivity (#67)', () => {
  it('at the standard zoom the multiplier is the setting itself (0.6 = the old fixed zoom)', () => {
    expect(zoomLookScale(0.6, 36, 36)).toBe(0.6);
    expect(zoomLookScale(1.5, 30, 30)).toBe(1.5);
  });

  it('a stronger zoom than the standard one slows the look by the magnification (0% monitor distance)', () => {
    // half the tangent of the standard zoom: twice the magnification, half the turn
    const std = 36;
    const narrow = (2 * Math.atan(Math.tan((std * Math.PI) / 360) / 2) * 180) / Math.PI;
    expect(zoomLookScale(0.6, narrow, std)).toBeCloseTo(0.3, 9);
  });
});

describe('flick filter (#67): an outlier test against recent events, not a fixed 250 px', () => {
  const at125Hz = (i: number): number => i * 8;

  it('keeps a 600 px single event at 125 Hz after steady fast motion', () => {
    const f = new FlickFilter();
    // the hand speeds up, then moves steadily fast: 300 px per 8 ms event
    const steps = [100, 200, 300, 300, 300, 300, 300, 300, 300, 300];
    steps.forEach((d, i) => expect(f.accept(d, 0, at125Hz(i))).toBe(true));
    expect(f.accept(600, 0, at125Hz(steps.length))).toBe(true);
  });

  it('still drops a lone spike after stillness', () => {
    const f = new FlickFilter();
    expect(f.accept(2, 1, 0)).toBe(true);
    expect(f.accept(600, 0, 1000)).toBe(false);
    expect(f.accept(0, 400, 2000)).toBe(false);
  });

  it('a flick that builds up over a few events is kept all the way, however fast it gets', () => {
    const f = new FlickFilter();
    let t = 0;
    for (const d of [60, 180, 500, 1400, 2000, 1400]) expect(f.accept(d, 0, (t += 8))).toBe(true);
  });

  it('a browser jump in the middle of slow motion is dropped', () => {
    const f = new FlickFilter();
    for (let i = 0; i < 20; i++) f.accept(6, 3, i * 8);
    expect(f.accept(900, 0, 168)).toBe(false);
    // and the slow motion goes on being kept
    expect(f.accept(6, 3, 176)).toBe(true);
  });

  it('a dropped spike does not raise the bar for the next one', () => {
    const f = new FlickFilter();
    expect(f.accept(700, 0, 0)).toBe(false);
    expect(f.accept(700, 0, 8)).toBe(false);
  });
});
