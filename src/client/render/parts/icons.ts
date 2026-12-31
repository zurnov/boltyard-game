// Part, module and robot thumbnails rendered from the real meshes (contract: render/api.ts
// PartIcons). One small off-screen WebGL renderer with its own studio lights renders on
// demand, synchronously; results are cached as PNG data URLs (transparent background).

import * as THREE from 'three';
import { findPart } from '../../../shared/catalog';
import { SOCKETS } from '../../../shared/robotLayout';
import type { Loadout } from '../../../shared/types';
import type { PartIcons } from '../api';
import { addStudioLights } from '../gallery/studio';
import { buildRobotModel, NEUTRAL_TEAM_COLOR, partPaint } from '../robotModel';
import { buildPart, type PartView } from './index';
import { lodSettings } from './kit';

const BLANK = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
const TEAM = new THREE.Color(NEUTRAL_TEAM_COLOR);

let ctx: { renderer: THREE.WebGLRenderer; scene: THREE.Scene; camera: THREE.PerspectiveCamera; stage: THREE.Group } | null = null;
const cache = new Map<string, string>();

function context() {
  if (ctx) return ctx;
  const canvas = document.createElement('canvas');
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(1);
  renderer.setClearColor(0x000000, 0);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.1;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  const scene = new THREE.Scene();
  addStudioLights(scene);
  const camera = new THREE.PerspectiveCamera(26, 1, 0.05, 100);
  const stage = new THREE.Group();
  scene.add(stage);
  ctx = { renderer, scene, camera, stage };
  return ctx;
}

const VIEW = new THREE.Vector3(0.9, 0.62, 1.25).normalize();

function render(obj: THREE.Object3D, size: number, view = VIEW): string {
  const c = context();
  c.renderer.setSize(size, size, false);
  c.stage.clear();
  c.stage.add(obj);
  obj.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(obj);
  const sphere = box.getBoundingSphere(new THREE.Sphere());
  const fov = THREE.MathUtils.degToRad(c.camera.fov);
  // frame by the box's projected extent rather than the (loose) bounding sphere
  const bs = box.getSize(new THREE.Vector3());
  const extent = Math.max(bs.y, Math.hypot(bs.x, bs.z) * 0.8) * 0.5;
  const dist = (Math.min(sphere.radius, extent * 1.08) / Math.tan(fov / 2)) * 1.0;
  c.camera.position.copy(sphere.center).addScaledVector(view, dist);
  c.camera.near = Math.max(0.01, dist - sphere.radius * 2);
  c.camera.far = dist + sphere.radius * 2;
  c.camera.updateProjectionMatrix();
  c.camera.lookAt(sphere.center);
  c.renderer.render(c.scene, c.camera);
  const url = c.renderer.domElement.toDataURL('image/png');
  c.stage.clear();
  return url;
}

/** Socket an inset part goes into on its housing. */
function insetSocket(insetId: string, index: number): { name: string; fallback: readonly number[] } {
  const cat = findPart(insetId)?.category;
  if (cat === 'engine') return { name: 'socket_engine', fallback: SOCKETS.engine };
  if (cat === 'battery') return { name: `socket_battery${index}`, fallback: SOCKETS.batteries[index] ?? SOCKETS.batteries[0]! };
  return { name: 'socket_barrel', fallback: SOCKETS.barrel };
}

function attach(housing: PartView, inset: PartView, socket: { name: string; fallback: readonly number[] }): void {
  const s = housing.root.getObjectByName(`${socket.name}_rest`) ?? housing.root.getObjectByName(socket.name);
  if (s) inset.root.position.copy(s.position);
  else inset.root.position.set(socket.fallback[0] ?? 0, socket.fallback[1] ?? 0, socket.fallback[2] ?? 0);
  housing.root.add(inset.root);
}

function safe(key: string, make: () => string): string {
  const hit = cache.get(key);
  if (hit) return hit;
  let url = BLANK;
  const lod = lodSettings.distance;
  lodSettings.distance = 1e9; // icons always use full detail (no LOD level)
  try {
    if (typeof document !== 'undefined') url = make();
  } catch (e) {
    console.info('[boltyard] icon render failed', key, e);
  } finally {
    lodSettings.distance = lod;
  }
  cache.set(key, url);
  return url;
}

export const partIcons: PartIcons = {
  part(partId, size = 128) {
    return safe(`p|${partId}|${size}`, () => {
      const v = buildPart(partId, { paint: new THREE.Color(partPaint(partId)), team: TEAM });
      v.animate?.({ time: 0.3, dt: 0.016, speed: 0, localVel: [0, 0], grounded: true, firing: false, spin: 0 });
      return render(v.root, size);
    });
  },
  module(housing, insets, size = 128) {
    return safe(`m|${housing}|${insets.join(',')}|${size}`, () => {
      const h = buildPart(housing, { paint: new THREE.Color(partPaint(housing)), team: TEAM });
      let batteries = 0;
      let barrels = 0;
      // multi-barrel mechanisms (Twin) have socket_barrel0..N-1; one barrel id fills them all
      const multi = h.root.getObjectByName('socket_barrel0') ? (h.root.getObjectByName('socket_barrel1') ? 2 : 1) : 0;
      const list = multi > 1 && insets.length === 1 ? [insets[0]!, insets[0]!] : insets;
      for (const id of list) {
        const v = buildPart(id, { paint: new THREE.Color(partPaint(housing)), team: TEAM });
        const cat = findPart(id)?.category;
        const sock = insetSocket(id, cat === 'battery' ? batteries++ : 0);
        if (multi && sock.name === 'socket_barrel') sock.name = `socket_barrel${barrels++}`;
        attach(h, v, sock);
      }
      const back = findPart(housing)?.category === 'shell' || !!h.root.getObjectByName('socket_battery0');
      // shells show their back (batteries) from a three-quarter rear view
      return render(h.root, size, back ? new THREE.Vector3(0.9, 0.55, -1.2).normalize() : VIEW);
    });
  },
  robot(loadout: Loadout, size = 160) {
    return safe(`r|${JSON.stringify(loadout)}|${size}`, () => {
      const m = buildRobotModel(loadout);
      m.setPose({ chassisYaw: 0, upperYaw: 0, aimPitch: 0 });
      m.animate({ time: 0.3, dt: 0.016, speed: 0, localVel: [0, 0], grounded: true, firing: false, spin: 0 });
      return render(m.root, size);
    });
  },
};
