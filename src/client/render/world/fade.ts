// Fades one robot view (the followed robot when the camera is close, see camera.ts
// robotOpacity).
//
// Robot materials come from a shared cache (robotMaterial.ts), so their opacity cannot be set
// in place without fading every robot with the same paint. Instead a faded mesh wears a
// transparent twin of its CURRENT material, looked up every frame — nothing is snapshotted:
//  - the live material is `mesh.userData.robotMat` when the robot model keeps one (it updates
//    it when damage / wreck looks are applied), else whatever non-twin material the mesh has;
//  - when damage changes the live material while faded, the next frame picks the new twin;
//  - fading back in puts the live material back (never a copy saved before the fade).
// Twins are cached per live material. Depth writes stay on, so only the nearest shell shows
// (no see-through insides); at 0 the robot is hidden.

import * as THREE from 'three';

type Mat = THREE.Material;
const TWIN = new WeakMap<Mat, Mat>();
/** twin → the live material it was made from */
const LIVE_OF = new WeakMap<Mat, Mat>();
const BASE_OPACITY = new WeakMap<Mat, number>();
const FADED = new WeakMap<THREE.Object3D, number>();

function twinOf(live: Mat): Mat {
  let t = TWIN.get(live);
  if (!t) {
    t = live.clone();
    BASE_OPACITY.set(t, live.transparent ? live.opacity : 1);
    t.transparent = true;
    TWIN.set(live, t);
    LIVE_OF.set(t, live);
  }
  return t;
}

/** The mesh's live (unfaded) material(s) right now. */
function liveOf(mesh: THREE.Mesh): Mat | Mat[] {
  const kept = mesh.userData.robotMat as Mat | undefined;
  if (kept && !LIVE_OF.has(kept)) return kept;
  const cur = mesh.material as Mat | Mat[];
  return Array.isArray(cur) ? cur.map((m) => LIVE_OF.get(m) ?? m) : (LIVE_OF.get(cur) ?? cur);
}

/** Apply `opacity` (0..1) to every mesh under `root`. Cheap at full opacity. */
export function applyRobotFade(root: THREE.Object3D, opacity: number): void {
  const prev = FADED.get(root) ?? 1;
  if (opacity >= 0.999 && prev >= 0.999) return;
  FADED.set(root, opacity);
  root.visible = opacity > 0.02;
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const live = liveOf(mesh);
    if (opacity >= 0.999) {
      mesh.material = live;
      return;
    }
    // the robot model applies damage to userData.robotMat (falling back to mesh.material):
    // make sure it always finds the live material there, never a twin
    if (!Array.isArray(live) && !mesh.userData.robotMat) mesh.userData.robotMat = live;
    const twins = Array.isArray(live) ? live.map(twinOf) : twinOf(live);
    for (const t of Array.isArray(twins) ? twins : [twins]) t.opacity = (BASE_OPACITY.get(t) ?? 1) * opacity;
    if (Array.isArray(twins)) {
      const cur = mesh.material as Mat[];
      if (!Array.isArray(cur) || cur.length !== twins.length || cur.some((m, i) => m !== twins[i])) mesh.material = twins;
    } else if (mesh.material !== twins) mesh.material = twins;
  });
}
