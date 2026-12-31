// Sun shadow plan (shadow pass): which shadow maps exist per quality level and how big, how the
// near shadow box follows the camera, when the cached whole-map shadow is re-rendered, which
// map a robot casts into. Pure functions in render/shadows/shadowPlan.ts; Renderer and
// render/shadows/SunShadows.ts apply them to three's lights. Expected values are worked by hand.
import { describe, expect, it } from 'vitest';
import { QUALITY } from '../src/client/render/world/qualityLevels';
import { resolveQuality } from '../src/client/render/world/graphicsSettings';
import { FarShadowSchedule, fitNearBox, lightBasis, nearBoxOffset, nearShadowCamera, robotShadowRole, shadowPlanFor, StaticShadowCache, type ViewForFit } from '../src/client/render/shadows/shadowPlan';

// Worked set-up used below: the sun shines from +Z at 45° (dirFrom (0, 1, 1)), so light-space x is
// world x and light-space y is 0.7071 × (y − z). The camera stands 4 m up at the origin, looks along
// +X pitched 15° down (forward (cos 15°, −sin 15°, 0)), vertical fov 70°, 16:9, ground at y = 0.
const SUN_45: [number, number, number] = [0, 1, 1];
const MEDIUM_TEXEL = 40 / 2048; // 0.01953125 m
function viewAt(x: number, z = 0): ViewForFit {
  const p = (15 * Math.PI) / 180;
  return { position: [x, 4, z], forward: [Math.cos(p), -Math.sin(p), 0], up: [Math.sin(p), Math.cos(p), 0], fovY: 70, aspect: 16 / 9, ground: 0, ceiling: 12 };
}

describe('shadow maps per quality level', () => {
  it('the near map covers ~30–48 m around the view: Low ~3 cm per texel, Medium ≤ 2 cm, High ≤ 1.6 cm', () => {
    // Medium: 40 m over 2048 texels = 1.95 cm; High: 48 m over 3072 = 1.56 cm; Low: 32 m over 1024 = 3.1 cm
    const [low, medium, high] = [QUALITY.low, QUALITY.medium, QUALITY.high].map((q) => shadowPlanFor(q).near);
    expect(medium!.extent).toBeGreaterThanOrEqual(40);
    expect(medium!.texel).toBeLessThanOrEqual(0.02);
    expect(high!.extent).toBeGreaterThanOrEqual(45);
    expect(high!.texel).toBeLessThanOrEqual(0.016);
    expect(low!.extent).toBeGreaterThanOrEqual(30);
    expect(low!.texel).toBeLessThanOrEqual(0.032);
  });
});

// Issue #73: every Shadows choice and Shadow distance through the plan the renderer applies.
describe('shadow plan per Shadows setting and distance', () => {
  const plan = (shadows: string, shadowDistance?: string, maxTextureSize?: number) => shadowPlanFor(resolveQuality('medium', shadowDistance ? { shadows, shadowDistance } : { shadows }), maxTextureSize);

  it('Off: no sun shadow maps at all', () => {
    expect(plan('off').enabled).toBe(false);
  });

  it('Low / Medium / High / Ultra: map sizes, refresh and softness as the setting says', () => {
    // [near texels, near box m, far-robot texels, far refresh every, whole-map texels, PCF radius]
    const rows = ['low', 'medium', 'high', 'ultra'].map((s) => {
      const p = plan(s);
      return [p.enabled, p.near.size, p.near.extent, p.farRobots.size, p.farRobots.every, p.whole.size, p.radius];
    });
    expect(rows).toEqual([
      [true, 1024, 32, 1024, 4, 1024, 1.5],
      [true, 2048, 40, 2048, 3, 2048, 2.5],
      [true, 3072, 48, 2048, 3, 4096, 3],
      [true, 4096, 48, 2048, 2, 4096, 3],
    ]);
    // Ultra: 48 m over 4096 texels = 1.17 cm per texel
    expect(plan('ultra').near.texel).toBeCloseTo(0.01172, 5);
  });

  it('a longer distance keeps the texel size while the GPU allows the bigger map', () => {
    const p = plan('high', '64', 16384);
    expect([p.near.size, p.near.extent, p.near.texel]).toEqual([4096, 64, 0.015625]);
    expect(p.near.fade).toBeCloseTo(4.8, 6);
  });

  it("capped at the GPU's largest texture: the box keeps its distance and the shadows get softer", () => {
    // Ultra at 64 m wants 5504 texels; a GPU that stops at 4096 gets 64 m over 4096 = 1.56 cm per texel
    const p = plan('ultra', '64', 4096);
    expect([p.near.size, p.near.extent]).toEqual([4096, 64]);
    expect(p.near.texel).toBeCloseTo(0.015625, 6);
    expect(plan('ultra', '64', 16384).near.size).toBe(5504);
  });

  it('the cap also holds the whole-map and far-robot maps to the GPU limit', () => {
    const p = plan('ultra', undefined, 2048);
    expect([p.near.size, p.farRobots.size, p.whole.size]).toEqual([2048, 2048, 2048]);
  });
});

describe('near shadow box', () => {
  const near = shadowPlanFor(QUALITY.medium).near;
  const basis = lightBasis(SUN_45);

  it('sits on the texel grid in light space, so a camera move of one texel moves it by exactly one texel and a quarter-texel move never by a fraction', () => {
    const a = fitNearBox(viewAt(0), basis, near);
    expect(Math.abs(a.cx / MEDIUM_TEXEL - Math.round(a.cx / MEDIUM_TEXEL))).toBeLessThan(1e-6);
    expect(Math.abs(a.cy / MEDIUM_TEXEL - Math.round(a.cy / MEDIUM_TEXEL))).toBeLessThan(1e-6);
    const b = fitNearBox(viewAt(MEDIUM_TEXEL), basis, near);
    expect((b.cx - a.cx) / MEDIUM_TEXEL).toBeCloseTo(1, 6);
    expect(b.cy).toBe(a.cy);
    for (let k = 1; k < 4; k++) {
      const q = fitNearBox(viewAt((k * MEDIUM_TEXEL) / 4), basis, near);
      const steps = (q.cx - a.cx) / MEDIUM_TEXEL;
      expect(Math.abs(steps - Math.round(steps))).toBeLessThan(1e-6);
      expect(Math.round(steps)).toBeGreaterThanOrEqual(0);
      expect(Math.round(steps)).toBeLessThanOrEqual(1);
    }
  });

  it('is fitted to the near part of the view, not centred on the camera: it holds the followed robot 6 m ahead and the ground 25 m ahead, not the ground 30 m behind', () => {
    // Medium: 40 m box, the last 3 m of each side fade to the whole-map shadow (sharp core ±17 m)
    const box = fitNearBox(viewAt(0), basis, near);
    expect(nearBoxOffset(box, basis, [6, 0, 0])).toBeLessThanOrEqual(17);
    expect(nearBoxOffset(box, basis, [25, 0, 0])).toBeLessThanOrEqual(20);
    expect(nearBoxOffset(box, basis, [-30, 0, 0])).toBeGreaterThan(20);
  });
});

describe('which shadow a robot casts', () => {
  const near = shadowPlanFor(QUALITY.medium).near;

  it('a robot 10 m from the near box centre casts into the near map, one 30 m out into the whole-map shadow', () => {
    expect(robotShadowRole(null, 10, near)).toBe('near');
    expect(robotShadowRole(null, 30, near)).toBe('far');
  });

  it('in the hand-over band a robot keeps the map it was in, so it does not flicker between maps', () => {
    // Medium: a robot leaves the near map past 14.5 m (20 m half side − 3 m fade − 2.5 m robot reach)
    // and comes back inside 12.5 m; at 13.5 m it stays where it was
    expect(robotShadowRole('near', 13.5, near)).toBe('near');
    expect(robotShadowRole('far', 13.5, near)).toBe('far');
    expect(robotShadowRole('near', 15, near)).toBe('far');
    expect(robotShadowRole('far', 12, near)).toBe('near');
  });

  it("the player's own robot always casts into the near map, wherever the box is", () => {
    expect(robotShadowRole('near', 30, near, true)).toBe('near');
    expect(robotShadowRole(null, 30, near, true)).toBe('near');
  });
});

describe('far-robot shadow refresh', () => {
  it('while far robots stay far, their shadow map is re-rendered every 3rd frame on Medium', () => {
    const s = new FarShadowSchedule<number>(shadowPlanFor(QUALITY.medium).farRobots.every);
    const far = new Set([4, 7]);
    expect([1, 2, 3, 4, 5, 6, 7].map(() => s.frame(far))).toEqual([true, false, false, true, false, false, true]);
  });

  it('a robot crossing between the near and far maps re-renders the far map that same frame, so no stale copy of it is left behind', () => {
    const s = new FarShadowSchedule<number>(3);
    s.frame(new Set([4, 7]));
    expect(s.frame(new Set([4]))).toBe(true); // robot 7 came into the near box
    expect(s.frame(new Set([4, 9]))).toBe(true); // robot 9 left it
    expect(s.frame(new Set([4, 9]))).toBe(false);
  });

  it('with no robots outside the near box the far map is cleared once and then left alone', () => {
    const s = new FarShadowSchedule<number>(3);
    s.frame(new Set([4]));
    const none = new Set<number>();
    expect([1, 2, 3, 4, 5, 6, 7].map(() => s.frame(none))).toEqual([true, false, false, false, false, false, false]);
  });
});

describe('cached whole-map shadow', () => {
  const at = (x: number, visible = true) => ({ matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, 0, 0, 1], visible });
  /** One frame: observe every caster, return whether the whole-map shadow is rendered. */
  const frame = (c: StaticShadowCache<string>, casters: Record<string, ReturnType<typeof at>>): boolean => {
    for (const [k, pose] of Object.entries(casters)) c.observe(k, pose);
    return c.endFrame();
  };

  it('is rendered once when the map loads and not again while nothing static changes', () => {
    const c = new StaticShadowCache<string>();
    const world = { wall: at(0), crate: at(5) };
    expect([1, 2, 3, 4, 5].map(() => frame(c, world))).toEqual([true, false, false, false, false]);
  });

  it('a static caster that disappears (a destroyed prop) re-renders it once', () => {
    const c = new StaticShadowCache<string>();
    frame(c, { wall: at(0), crate: at(5) });
    frame(c, { wall: at(0), crate: at(5) });
    expect([1, 2, 3].map(() => frame(c, { wall: at(0), crate: at(5, false) }))).toEqual([true, false, false]);
  });

  it('a caster that keeps moving (a lift) re-renders the whole-map shadow at most twice, then casts only into the near map', () => {
    const c = new StaticShadowCache<string>();
    frame(c, { wall: at(0), lift: at(10) });
    const renders = [1, 2, 3, 4, 5, 6].map((i) => frame(c, { wall: at(0), lift: at(10 + i * 0.05) }));
    expect(renders).toEqual([true, true, false, false, false, false]);
    expect(c.observe('lift', at(11))).toBe(false);
    expect(c.observe('wall', at(0))).toBe(true);
  });

  it('a static caster removed from the scene re-renders it once', () => {
    const c = new StaticShadowCache<string>();
    frame(c, { wall: at(0), crate: at(5) });
    expect([1, 2, 3].map(() => frame(c, { wall: at(0) }))).toEqual([true, false, false]);
  });

  it('instanced scenery whose instances are rewritten (one car destroyed or faded) re-renders it each time but stays in it', () => {
    const c = new StaticShadowCache<string>();
    const cars = (version: number) => ({ ...at(0), version });
    c.observe('cars', cars(1));
    c.endFrame();
    const renders = [2, 3, 3, 4].map((v) => {
      c.observe('cars', cars(v));
      return c.endFrame();
    });
    expect(renders).toEqual([true, true, false, true]);
    expect(c.observe('cars', cars(4))).toBe(true);
  });

  it('a caster that appears after the map loaded (scenery that finished loading) joins it once it has stood still for 30 frames', () => {
    const c = new StaticShadowCache<string>();
    frame(c, { wall: at(0) });
    const renders: boolean[] = [];
    for (let i = 1; i <= 40; i++) renders.push(frame(c, { wall: at(0), car: at(8) }));
    // seen first on frame 1, still on frames 2…31: joins (one render) on the 31st
    expect(renders.map((r, i) => (r ? i + 1 : 0)).filter(Boolean)).toEqual([31]);
    expect(c.observe('car', at(8))).toBe(true);
  });

  it('a small device placed after the map loaded (a mine: bounding radius under 0.75 m) never joins it: no re-render when it lands, none when it goes', () => {
    const c = new StaticShadowCache<string>();
    frame(c, { wall: at(0) });
    const mine = { ...at(4), radius: 0.3 };
    const renders: boolean[] = [];
    for (let i = 0; i < 40; i++) renders.push(frame(c, { wall: at(0), mine }));
    for (let i = 0; i < 5; i++) renders.push(frame(c, { wall: at(0) }));
    expect(renders.some(Boolean)).toBe(false);
  });

  it('debris that comes to rest later in the match (after the first 10 s) never joins it: no re-render per settling chunk', () => {
    const c = new StaticShadowCache<string>();
    for (let i = 0; i < 700; i++) frame(c, { wall: at(0) });
    const renders: boolean[] = [];
    for (let i = 0; i < 60; i++) renders.push(frame(c, { wall: at(0), plank: at(3) }));
    expect(renders.some(Boolean)).toBe(false);
    expect(c.observe('plank', at(3))).toBe(false);
  });
});

describe('near shadow camera', () => {
  const near = shadowPlanFor(QUALITY.medium).near;
  const basis = lightBasis(SUN_45);
  // a 100 × 100 m map from y = −1 to 16: along the light (0, 0.7071, 0.7071) its corners span
  // 0.7071 × (−1 − 50) = −36.1 m to 0.7071 × (16 + 50) = 46.7 m, 82.7 m in all
  const map = { min: [-50, -1, -50] as const, max: [50, 16, 50] as const };

  it('is centred on the near box and sees every caster in its column of the map, floor to highest roof, with little depth to spare', () => {
    const box = fitNearBox(viewAt(0), basis, near);
    const cam = nearShadowCamera(box, basis, map);
    // light space here: x along (1, 0, 0), y along (0, 0.7071, −0.7071)
    expect(cam.position[0]).toBeCloseTo(box.cx, 6);
    expect(0.7071067811865476 * (cam.position[1] - cam.position[2])).toBeCloseTo(box.cy, 6);
    expect(cam.far - cam.near).toBeGreaterThanOrEqual(82.7);
    expect(cam.far - cam.near).toBeLessThanOrEqual(82.7 + 12);
    // the camera looks down the light: target is below position along (0, −0.7071, −0.7071)
    const d = [cam.target[0] - cam.position[0], cam.target[1] - cam.position[1], cam.target[2] - cam.position[2]];
    const l = Math.hypot(d[0]!, d[1]!, d[2]!);
    expect([d[0]! / l, d[1]! / l, d[2]! / l].map((v) => +v.toFixed(4))).toEqual([0, -0.7071, -0.7071]);
    // and its ortho box is the near box: 40 m square, centred on it
    expect([cam.left, cam.right, cam.bottom, cam.top]).toEqual([-20, 20, -20, 20]);
  });
});

