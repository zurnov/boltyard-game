// Camera rig geometry (src/shared/cameraRig.ts): where the robot sits on screen, and what the
// camera sees over cover — pure functions of the boom, the aim-origin rise, the field of view and
// the aim pitch. Expected values are worked by hand from the projection.

import { describe, expect, it } from 'vitest';
import { CAMERA_RIGS, robotOnScreen, seenOverWall } from '../src/shared/cameraRig';
import { HEAD_VISUAL_TOP } from '../src/shared/robotLayout';
import { FOV_MAX, FOV_MIN } from '../src/client/profile/displayPrefs';

describe('framing: where the robot falls on screen', () => {
  // The camera sits B behind P0 on the aim line; the robot stands on the vertical through P0, its
  // top `rise` below P0 and its feet `rise + top` below. A point h below P0 projects at
  //   0.5 + 0.5 · h·cos(p) / ((B − h·sin(p)) · tan(fov/2))
  // of screen height from the top (tan 31° = 0.60086).
  it('boom 12, rise 2.52, fov 62°, a 3.18 m robot, level aim: top 0.6747, feet 0.8953', () => {
    const s = robotOnScreen({ boom: 12, rise: 2.52, fovDeg: 62 }, 0, 3.18);
    expect(s.top).toBeCloseTo(0.6747, 4);
    expect(s.bottom).toBeCloseTo(0.8953, 4);
  });

  it('the same rig aiming 0.3 rad down: top 0.6572, feet 0.8311', () => {
    // top: 2.52·cos 0.3 / (12 + 2.52·sin 0.3) = 2.4075 / 12.7447 = 0.18890 → 0.5 + 0.5·0.18890/0.60086
    const s = robotOnScreen({ boom: 12, rise: 2.52, fovDeg: 62 }, -0.3, 3.18);
    expect(s.top).toBeCloseTo(0.6572, 4);
    expect(s.bottom).toBeCloseTo(0.8311, 4);
  });

  it('the rear of the chassis, nearer the camera, projects lower: depth 1 m, 3.03 m robot, 0.1 rad down → 0.9047', () => {
    // A point h below P0 and f along the aim (f < 0: toward the camera) projects at
    //   0.5 + 0.5 · (h·cos p + f·sin p) / ((B + f·cos p − h·sin p) · tan 31°).
    // h = 2.52 + 3.03 = 5.55, f = −1: (5.5223 + 0.0998) / (12 − 0.9950 + 0.5541) = 5.6221 / 11.5591.
    // (The game measured 0.908 for the starter robot's bounding box at this pose, shots/camera.)
    const s = robotOnScreen({ boom: 12, rise: 2.52, fovDeg: 62 }, -0.1, 3.03, 1);
    expect(s.bottom).toBeCloseTo(0.9047, 4);
  });

  // The original game (gameplay footage, research/video-notes.md; six frames measured for this
  // rig): the robot's top at 0.55–0.58 of screen height, just under the centre crosshair, its
  // wheels down to 0.87–0.88 where its HUD starts — about 0.30–0.33 of the screen tall. Ours: the
  // HUD's centre block starts at 0.88 (1280×720, shots/camera/*/poses.json) and must not hide the
  // robot; the chassis reaches up to 1.25 m toward the camera (its hitbox half-length).
  const pitches = (lo: number, hi: number): number[] => Array.from({ length: Math.round((hi - lo) / 0.05) + 1 }, (_, i) => lo + i * 0.05);
  it('the default rig: every build\'s top at 0.55–0.60, just under the crosshair, at aim pitches -0.6…+0.1', () => {
    for (const [head, top] of Object.entries(HEAD_VISUAL_TOP))
      for (const p of pitches(-0.6, 0.1)) {
        const s = robotOnScreen(CAMERA_RIGS.new, p, top);
        expect(s.top, `${head} ${p.toFixed(2)}`).toBeGreaterThanOrEqual(0.55);
        expect(s.top, `${head} ${p.toFixed(2)}`).toBeLessThanOrEqual(0.6);
      }
  });

  // (A chassis turned 45° to the aim brings its near corner ~1.6–1.8 m toward the camera: at level
  // aim that corner reaches the HUD block's top edge, 0.88–0.90 — as the original's HUD covered
  // its wheels. Clearing it too would take a 10.8 m boom: the robot back to 0.27 of the screen.)
  it('the default rig: the rear of every build, chassis facing the aim, above the HUD centre block (0.88) from level aim down', () => {
    for (const [head, top] of Object.entries(HEAD_VISUAL_TOP))
      for (const p of pitches(-0.6, 0)) expect(robotOnScreen(CAMERA_RIGS.new, p, top, 1.25).bottom, `${head} ${p.toFixed(2)}`).toBeLessThanOrEqual(0.88);
  });

  it('the default rig: at level aim every build stands at least 0.28 of the screen tall (the old rig: 0.24)', () => {
    for (const [head, top] of Object.entries(HEAD_VISUAL_TOP)) {
      const s = robotOnScreen(CAMERA_RIGS.new, 0, top, 1.25);
      expect(s.bottom - s.top, head).toBeGreaterThanOrEqual(0.28);
    }
  });
});

// Issue #76: the player's field of view changes only the projection (the camera stays at the same
// boom on the same aim line). Framing bounds at both ends of the range, for the smallest
// (goggles / beacon, 2.93 m) and tallest (periscope, 3.18 m) builds: the robot's top stays under
// the crosshair (0.53–0.60), the rear of its chassis stays above the HUD's centre block (0.88)
// from level aim down, and it stands at least 0.22 of the screen tall at level aim.
describe('framing at the field-of-view extremes', () => {
  const heights = Object.values(HEAD_VISUAL_TOP);
  const builds = { smallest: Math.min(...heights), tallest: Math.max(...heights) };
  const pitches = (lo: number, hi: number): number[] => Array.from({ length: Math.round((hi - lo) / 0.05) + 1 }, (_, i) => lo + i * 0.05);
  for (const fovDeg of [FOV_MIN, FOV_MAX])
    for (const [name, top] of Object.entries(builds))
      it(`${fovDeg}° vertical, the ${name} build (${top} m)`, () => {
        const rig = { ...CAMERA_RIGS.new, fovDeg };
        for (const p of pitches(-0.6, 0.1)) {
          const s = robotOnScreen(rig, p, top);
          expect(s.top, `top at ${p.toFixed(2)}`).toBeGreaterThanOrEqual(0.53);
          expect(s.top, `top at ${p.toFixed(2)}`).toBeLessThanOrEqual(0.6);
        }
        for (const p of pitches(-0.6, 0)) expect(robotOnScreen(rig, p, top, 1.25).bottom, `rear at ${p.toFixed(2)}`).toBeLessThanOrEqual(0.88);
        const level = robotOnScreen(rig, 0, top, 1.25);
        expect(level.bottom - level.top).toBeGreaterThanOrEqual(0.22);
      });

  it('a field of view narrower than the minimum would put the rear of the tallest build in the HUD', () => {
    const rig = { ...CAMERA_RIGS.new, fovDeg: FOV_MIN - 2 };
    expect(robotOnScreen(rig, 0, builds.tallest, 1.25).bottom).toBeGreaterThan(0.88);
  });
});

describe('sight over cover: what the camera sees over a wall in front of the robot', () => {
  // The robot stands at x = 0 on its floor; a wall of height H fills x = d … d + t in front of it;
  // an enemy's near side is at x = L beyond the wall, its top `enemyTop` up. The camera sits at
  // P0 − B·(cos p, sin p) with P0 = (0, ownTop + rise). Part of the enemy shows when the line from
  // the camera to the enemy's top clears the wall's top at both its faces.
  it('the old rig aiming 0.1 rad down sees a robot 60 m off over a 6 m wall 2 m ahead, not one 30 m off', () => {
    // camera (−11.940, 6.898). L = 60: the line is at 6.178 m over x = 2 and 6.126 m over x = 3
    // (both > 6). L = 30: 5.662 and 5.574 m (< 6).
    const wall = { wallHeight: 6, wallDist: 2, wallThick: 1, enemyTop: 3.18, ownTop: 3.18 };
    expect(seenOverWall(CAMERA_RIGS.old, -0.1, { ...wall, enemyDist: 60 })).toBe(true);
    expect(seenOverWall(CAMERA_RIGS.old, -0.1, { ...wall, enemyDist: 30 })).toBe(false);
  });

  // Heights the maps use (src/shared/maps/foundry2.ts, kit.ts): parapets 1.2 m,
  // docks 1.4 m and low cover 2.2 m ("waist-high: hides a hull, the turret shoots over"); upper
  // screens 3 m, ingot stacks and blocks 4 m; storey walls, tunnel walls and halls 6 m; masses
  // 7–14 m. Robots stand 2.93–3.18 m. Aim pitches −10°…+10° cover looking across one floor: from
  // P0 (≤ 4 m) to the middle of a robot 13.5 m or more away is above −10°.
  const builds = Object.values(HEAD_VISUAL_TOP);
  const deg = (d: number): number => (d * Math.PI) / 180;
  const sweep = (rig: typeof CAMERA_RIGS.new, H: number, pitchLo: number, pitchHi: number): string[] => {
    const seen: string[] = [];
    for (const ownTop of builds)
      for (const enemyTop of builds)
        for (const d of [1, 2, 4, 8])
          for (let L = d + 1.5; L <= 150; L += 0.5)
            for (let p = pitchLo; p <= pitchHi + 1e-9; p += 0.5)
              if (seenOverWall(rig, deg(p), { wallHeight: H, wallDist: d, wallThick: 1, enemyDist: L, enemyTop, ownTop })) seen.push(`wall ${d} m ahead, enemy ${L} m, pitch ${p}°`);
    return seen;
  };

  it('the default rig: a 6 m wall hides every robot behind it, for every build, at aim pitches -10°…+10°', () => {
    expect(sweep(CAMERA_RIGS.new, 6, -10, 10)).toEqual([]);
  });

  it('the default rig: a 4 m block hides every robot behind it at level and upward aim, and P0 stays below its top', () => {
    expect(sweep(CAMERA_RIGS.new, 4, 0, 10)).toEqual([]);
    for (const top of builds) expect(top + CAMERA_RIGS.new.rise).toBeLessThan(4);
  });

  it('the default rig: over 2.2 m low cover the robots behind it still show, at level aim', () => {
    for (const ownTop of builds)
      for (const enemyTop of builds)
        for (const d of [1, 2, 4])
          for (let L = d + 1.5; L <= 100; L += 0.5) expect(seenOverWall(CAMERA_RIGS.new, 0, { wallHeight: 2.2, wallDist: d, wallThick: 1, enemyDist: L, enemyTop, ownTop })).toBe(true);
  });
});
