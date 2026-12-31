// Frame pipeline (perf pass): which passes run at what resolution (pipelineFor) and the
// buffer sizes (renderSizes). Renderer.buildComposer / resize are driven by these.
import { describe, expect, it } from 'vitest';
import { pipelineFor, QUALITY, renderSizes, type AntiAliasing, type QualityConfig } from '../src/client/render/world/qualityLevels';

describe('pipeline choice', () => {
  it('at 2× Retina on High there are two full-screen passes (scene, final) and no ambient-occlusion pass', () => {
    const p = pipelineFor(QUALITY.high, 2);
    expect(p.fullResPasses).toBe(2);
    expect(p.ao).toBe(false);
  });

  it('on a 2× screen nothing smears the image: no post anti-aliasing; only High pays for 2× MSAA', () => {
    // measured on the M1 Pro at 1512×900 @2: FXAA softens painted detail, MSAA 2 ≈ +1.5 ms, MSAA 4 ≈ +3 ms
    expect([QUALITY.low, QUALITY.medium, QUALITY.high].map((q) => pipelineFor(q, 2).postAA)).toEqual(['none', 'none', 'none']);
    expect([QUALITY.low, QUALITY.medium, QUALITY.high].map((q) => pipelineFor(q, 2).msaa)).toEqual([0, 0, 2]);
  });

  it('on a 1× screen High supersamples with 2× MSAA and keeps half-resolution AO; Medium and Low use FXAA in the final pass', () => {
    const high = pipelineFor(QUALITY.high, 1);
    expect(high).toMatchObject({ supersample: 1.5, msaa: 2, postAA: 'none', ao: true, aoScale: 0.5, fullResPasses: 2 });
    expect([QUALITY.low, QUALITY.medium].map((q) => [pipelineFor(q, 1).postAA, pipelineFor(q, 1).msaa])).toEqual([
      ['fxaa', 0],
      ['fxaa', 0],
    ]);
  });

  it('an upscaled image is sharpened subtly at every level (RCAS at half strength, its own limiter keeps it from ringing)', () => {
    for (const q of [QUALITY.low, QUALITY.medium, QUALITY.high]) for (const dpr of [1, 2]) expect(pipelineFor(q, dpr).sharpen).toBe(0.5);
  });
});

describe('render sizes', () => {
  it('the canvas buffer stays at native size at every scale; only the internal image shrinks', () => {
    // 1512×900 CSS on a 2× Retina screen: native buffer 3024×1800
    const full = renderSizes(1512, 900, 2, QUALITY.high, 1);
    const scaled = renderSizes(1512, 900, 2, QUALITY.high, 0.7);
    expect(full.canvas).toEqual({ width: 3024, height: 1800 });
    expect(scaled.canvas).toEqual({ width: 3024, height: 1800 });
    expect(full.scene).toEqual({ width: 3024, height: 1800 });
    expect(scaled.scene).toEqual({ width: 2117, height: 1260 }); // 3024 × 0.7 = 2116.8
  });

  it('High on a 1× screen supersamples: the scene renders at 1.5× and the canvas stays native', () => {
    const s = renderSizes(1920, 1080, 1, QUALITY.high, 1);
    expect(s.canvas).toEqual({ width: 1920, height: 1080 });
    expect(s.scene).toEqual({ width: 2880, height: 1620 });
  });

  it('supersampling never makes the internal image bigger than a Retina laptop screen (3024×1800)', () => {
    // 2560×1440 at 1.5× would be 3840×2160 (8.3 M pixels)
    const s = renderSizes(2560, 1440, 1, QUALITY.high, 1).scene;
    expect(s.width * s.height).toBeLessThanOrEqual(3024 * 1800 * 1.01);
    expect(s.width).toBeGreaterThan(2560);
    expect(s.width / s.height).toBeCloseTo(2560 / 1440, 2);
  });
});

// Issue #74: the Anti-aliasing setting. Off / FXAA / MSAA 2× (+ FXAA) / 4× / 8× pick the scene
// target's samples and the final pass's FXAA at any screen density; without a choice each level
// keeps its own rule (the table above), and no pipeline asks for more samples than the GPU has.
describe('anti-aliasing choice', () => {
  const LEVELS = [QUALITY.low, QUALITY.medium, QUALITY.high];
  const DPRS = [1, 1.25, 2];

  it("with no choice every level at DPR 1 / 1.25 / 2 keeps today's pipeline (1.25 is a 1× screen for AA)", () => {
    const aa = (q: QualityConfig, dpr: number): [number, string] => [pipelineFor(q, dpr, 8).msaa, pipelineFor(q, dpr, 8).postAA];
    expect(LEVELS.map((q) => DPRS.map((d) => aa(q, d)))).toEqual([
      [[0, 'fxaa'], [0, 'fxaa'], [0, 'none']],
      [[0, 'fxaa'], [0, 'fxaa'], [0, 'none']],
      [[2, 'none'], [2, 'none'], [2, 'none']],
    ]);
  });

  const choices: [AntiAliasing, number, string][] = [
    ['off', 0, 'none'],
    ['fxaa', 0, 'fxaa'],
    ['msaa2', 2, 'none'],
    ['msaa2+fxaa', 2, 'fxaa'],
    ['msaa4', 4, 'none'],
    ['msaa8', 8, 'none'],
  ];
  it.each(choices)('%s: %i samples, post AA %s, at every level and DPR 1 / 1.25 / 2', (choice, msaa, postAA) => {
    for (const q of LEVELS)
      for (const dpr of DPRS) {
        const p = pipelineFor({ ...q, antiAliasing: choice }, dpr, 8);
        expect([p.msaa, p.postAA]).toEqual([msaa, postAA]);
        // the rest of the frame is the level's own (High on a 1× screen still supersamples, keeps AO)
        const { msaa: _m, postAA: _p, ...rest } = p;
        const { msaa: _m2, postAA: _p2, ...own } = pipelineFor(q, dpr, 8);
        expect(rest).toEqual(own);
      }
  });

  it('never asks for more samples than the GPU has for the HDR target: the next count it has', () => {
    expect(pipelineFor({ ...QUALITY.medium, antiAliasing: 'msaa8' }, 2, 4).msaa).toBe(4);
    expect(pipelineFor({ ...QUALITY.medium, antiAliasing: 'msaa4' }, 2, 2).msaa).toBe(2);
    expect(pipelineFor({ ...QUALITY.medium, antiAliasing: 'msaa8' }, 2, 6).msaa).toBe(4);
    expect(pipelineFor(QUALITY.high, 2, 4).msaa).toBe(2);
  });

  it('a GPU without multisampled HDR targets gets FXAA for any MSAA choice, and nothing for the High rule', () => {
    expect(pipelineFor({ ...QUALITY.medium, antiAliasing: 'msaa4' }, 2, 1)).toMatchObject({ msaa: 0, postAA: 'fxaa' });
    expect(pipelineFor({ ...QUALITY.medium, antiAliasing: 'msaa2+fxaa' }, 1, 0)).toMatchObject({ msaa: 0, postAA: 'fxaa' });
    expect(pipelineFor(QUALITY.high, 2, 0)).toMatchObject({ msaa: 0, postAA: 'none' });
  });
});

