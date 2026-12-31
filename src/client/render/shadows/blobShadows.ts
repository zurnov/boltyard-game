// Issue #73, Shadows Off: a soft dark disc on the ground under each battle robot, so robots stay
// grounded without any shadow pass. ONE instanced draw for every robot (unlit, no depth write,
// no texture lookup beyond one small radial falloff). render/shadows/SunShadows.ts drives it while
// the sun shadows are off and hides it otherwise.

import * as THREE from 'three';

/** Radius of a blob on the ground, metres (the robot capsule is 0.9 m; the falloff is soft). */
const BLOB_RADIUS = 1.6;
/** A blob shrinks to nothing as its robot rises this high above the ground it left, metres. */
const BLOB_FADE_HEIGHT = 3;
/** Lift over the floor (with polygon offset) so the disc never fights the floor's depth, metres. */
const BLOB_LIFT = 0.03;
const CAPACITY = 32;

/** Where a robot's feet are this frame (RobotView): its ground point and whether it stands on something. */
export interface RobotFeet {
  x: number;
  y: number;
  z: number;
  grounded: boolean;
}

/**
 * The blob for a robot: the ground height it lies on and its size (1 on the ground). Airborne, it
 * stays on the floor the robot left and shrinks as the robot rises; a robot that drops below that
 * floor (off a ledge) loses its blob until it lands.
 */
export function blobPlacement(feetY: number, grounded: boolean, lastGround: number | undefined): { ground: number; scale: number } {
  const ground = grounded || lastGround === undefined ? feetY : lastGround;
  const h = feetY - ground;
  if (h < -0.25) return { ground, scale: 0 };
  return { ground, scale: Math.max(0, Math.min(1, 1 - h / BLOB_FADE_HEIGHT)) };
}

/** A 64 × 64 radial falloff (alpha only): dark centre, soft edge. */
function falloffTexture(): THREE.DataTexture {
  const n = 64;
  const data = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const dx = (x + 0.5) / n - 0.5;
      const dy = (y + 0.5) / n - 0.5;
      const r = Math.min(1, Math.hypot(dx, dy) * 2);
      const a = 1 - r * r * (3 - 2 * r); // smoothstep falloff to 0 at the rim
      const i = (y * n + x) * 4;
      data[i] = data[i + 1] = data[i + 2] = 255;
      data[i + 3] = Math.round(a * 255);
    }
  const t = new THREE.DataTexture(data, n, n, THREE.RGBAFormat);
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearFilter;
  t.name = 'blob-shadow';
  t.needsUpdate = true;
  return t;
}

const _m = new THREE.Matrix4();
const _p = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();

export class BlobShadows {
  readonly mesh: THREE.InstancedMesh;
  /** The floor each robot last stood on (robot roots as keys). */
  private readonly ground = new WeakMap<object, number>();

  constructor() {
    const geo = new THREE.PlaneGeometry(2, 2);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({
      color: 0x000000,
      map: falloffTexture(),
      transparent: true,
      opacity: 0.5,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    mat.name = 'blob-shadow';
    this.mesh = new THREE.InstancedMesh(geo, mat, CAPACITY);
    this.mesh.name = 'blob-shadows';
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.castShadow = false;
    this.mesh.receiveShadow = false;
    this.mesh.visible = false;
  }

  /** Show a blob under each robot (`key`: its root, remembered between frames for the floor it left). */
  update(robots: readonly { key: object; feet: RobotFeet }[]): void {
    let n = 0;
    for (const { key, feet } of robots) {
      if (n >= CAPACITY) break;
      const { ground, scale } = blobPlacement(feet.y, feet.grounded, this.ground.get(key));
      this.ground.set(key, ground);
      if (scale <= 0) continue;
      const r = BLOB_RADIUS * (0.6 + 0.4 * scale);
      _m.compose(_p.set(feet.x, ground + BLOB_LIFT, feet.z), _q, _s.set(r, 1, r));
      this.mesh.setMatrixAt(n++, _m);
    }
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.mesh.visible = n > 0;
  }

  hide(): void {
    this.mesh.visible = false;
    this.mesh.count = 0;
  }
}
