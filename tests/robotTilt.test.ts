// Issue #90: robots tilt on slopes, visual only (src/client/render/robotTilt.ts). The chassis
// follows the ground's normal under it (sampled over its footprint, smoothed over time, at most
// 35°); the upper body, the arms and their muzzles stay where they are, so the aim line and the
// crosshair are untouched (the sim and the camera never see the tilt; owner: "the camera never
// tilts").

import { describe, expect, it } from 'vitest';
import type * as THREE_NS from 'three';
import { chassisTilt, groundNormal, smoothNormal, MAX_TILT_COS } from '../src/client/render/robotTilt';
import { bakeTerrain, type BakedTerrain } from '../src/shared/maps/terrain';
import type { Vec3 } from '../src/shared/types';

const G20 = 0.364; // tan 20°

function slope(grade: number): BakedTerrain {
  const n = 20;
  const h = new Float32Array((n + 1) * (n + 1));
  for (let r = 0; r <= n; r++) for (let c = 0; c <= n; c++) h[r * (n + 1) + c] = grade * r;
  return bakeTerrain({ origin: [-10, -10], cell: 1, cols: n, rows: n, heights: h });
}

const unit = (v: Vec3): Vec3 => {
  const l = Math.hypot(...v);
  return [v[0] / l, v[1] / l, v[2] / l];
};
/** Rotate v by quaternion q (x, y, z, w). */
function rotate(q: readonly number[], v: Vec3): Vec3 {
  const [x, y, z, w] = q as [number, number, number, number];
  const ix = w * v[0] + y * v[2] - z * v[1];
  const iy = w * v[1] + z * v[0] - x * v[2];
  const iz = w * v[2] + x * v[1] - y * v[0];
  const iw = -x * v[0] - y * v[1] - z * v[2];
  return [ix * w + iw * -x + iy * -z - iz * -y, iy * w + iw * -y + iz * -x - ix * -z, iz * w + iw * -z + ix * -y - iy * -x];
}

describe('ground normal under a robot', () => {
  it('is the slope normal on an even 20° slope, whichever way the robot faces', () => {
    const want = unit([0, 1, -G20]);
    for (const yaw of [0, 0.7, 2]) {
      const n = groundNormal(slope(G20), 0.3, -0.4, yaw)!;
      for (let k = 0; k < 3; k++) expect(n[k]).toBeCloseTo(want[k]!, 4);
    }
  });

  it('is null off the terrain', () => {
    expect(groundNormal(slope(G20), 40, 0, 0)).toBeNull();
  });
});

describe('chassis tilt', () => {
  const n = unit([0, 1, -G20]);

  it('turns the chassis up axis onto the ground normal and keeps its foot on the slope', () => {
    const t = chassisTilt(n);
    const up = rotate(t.quaternion, [0, 1, 0]);
    for (let k = 0; k < 3; k++) expect(up[k]).toBeCloseTo(n[k]!, 6);
    // the chassis' foot (its origin) lands on the slope plane through the robot's ground point
    expect(t.offset[1]).toBeCloseTo(G20 * t.offset[2], 6);
    // and the body socket moves little (the upper body itself does not move)
    expect(Math.hypot(t.offset[0], t.offset[2])).toBeLessThan(0.25);
  });

  it('is level on level ground and at most 35° on steeper ground', () => {
    const flat = chassisTilt([0, 1, 0]);
    expect(flat.quaternion).toEqual([0, 0, 0, 1]);
    expect(flat.offset).toEqual([0, 0, 0]);
    const steep = chassisTilt(unit([0.9, 0.6, 0]));
    expect(rotate(steep.quaternion, [0, 1, 0])[1]).toBeCloseTo(MAX_TILT_COS, 6);
  });

  it('eases toward a new ground normal rather than snapping', () => {
    let s: Vec3 = [0, 1, 0];
    s = smoothNormal(s, n, 1 / 60);
    expect(s[1]).toBeLessThan(1);
    expect(s[1]).toBeGreaterThan(n[1]);
    for (let i = 0; i < 120; i++) s = smoothNormal(s, n, 1 / 60);
    for (let k = 0; k < 3; k++) expect(s[k]).toBeCloseTo(n[k]!, 3);
  });
});

// client modules through run-time paths, so the node tsconfig does not typecheck DOM code
const robotModelPath = '../src/client/render/robotModel.ts';
const robotTiltPath = '../src/client/render/robotTilt.ts';
const loadoutPath = '../src/shared/loadout.ts';

describe('a tilted robot', () => {
  it('keeps its upper body, arms and muzzles exactly where they were: the aim line does not change', async () => {
    const THREE = (await import(/* @vite-ignore */ 'three')) as typeof THREE_NS;
    const rm = (await import(/* @vite-ignore */ robotModelPath)) as {
      buildRobotModel(l: unknown): { root: THREE_NS.Group; chassisPivot: THREE_NS.Group; upperPivot: THREE_NS.Group; arms: number; setPose(p: unknown): void; muzzleWorld(i: number, out?: THREE_NS.Vector3): THREE_NS.Vector3 };
    };
    const tiltView = (await import(/* @vite-ignore */ robotTiltPath)) as { applyChassisTilt(pivot: THREE_NS.Object3D, yaw: number, roll: number, drop: number, tilt: ReturnType<typeof chassisTilt>): void };
    const { STARTER_LOADOUT } = (await import(/* @vite-ignore */ loadoutPath)) as { STARTER_LOADOUT: unknown };
    const model = rm.buildRobotModel(STARTER_LOADOUT);
    model.root.position.set(3, 1.2, -2);
    const pose = { chassisYaw: 0.6, upperYaw: 0.9, aimPitch: 0.1 };
    model.setPose(pose);
    model.root.updateMatrixWorld(true);
    const upper = model.upperPivot.matrixWorld.clone();
    const muzzles = Array.from({ length: model.arms }, (_, i) => model.muzzleWorld(i, new THREE.Vector3()).clone());

    const n = unit([0.15, 1, -G20]);
    tiltView.applyChassisTilt(model.chassisPivot, pose.chassisYaw, 0, 0, chassisTilt(n));
    model.root.updateMatrixWorld(true);
    expect(model.upperPivot.matrixWorld.equals(upper)).toBe(true);
    for (let i = 0; i < model.arms; i++) expect(model.muzzleWorld(i, new THREE.Vector3()).distanceTo(muzzles[i]!)).toBeLessThan(1e-9);
    // the chassis itself is tilted onto the normal
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(model.chassisPivot.getWorldQuaternion(new THREE.Quaternion()));
    expect(up.x).toBeCloseTo(n[0], 6);
    expect(up.y).toBeCloseTo(n[1], 6);
    expect(up.z).toBeCloseTo(n[2], 6);
    // and it still faces its yaw (its forward axis seen from above)
    const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(model.chassisPivot.getWorldQuaternion(new THREE.Quaternion()));
    expect(Math.atan2(fwd.x, fwd.z)).toBeCloseTo(pose.chassisYaw, 1);
  });
});
