// Dev-only measuring helpers for the battle-camera test (scripts/shots/world.mjs, "camera"):
// installed as window.__a2probe by the Renderer when import.meta.env.DEV.
//  - nearCoverage(maxDist, hide): fraction of the frame covered by geometry closer than
//    maxDist to the camera (a real render with the far plane at maxDist, particles, sprites
//    and the given objects hidden);
//  - screenRect(obj): the object's bounding box projected to the screen, clipped, in 0..1
//    (y down), plus its unclipped height;
//  - ray(origin, dir, len): distance to the first map / deployed-solid collider, or null.
//  - silhouette(obj, radiusPx): render obj alone — pixels of it inside a circle of radiusPx at
//    the centre of a 1280×720 frame, and its topmost row as a fraction of screen height;
//  - aim: the sim's aim-line functions (the same module instances the game uses);
//  - buildModel(loadout): a robot model for the build sweep.

import * as THREE from 'three';
import { MASK_SHOTS, MASK_WORLD, shotMask } from '../../../sim/physics';
import { aimLineDir, aimOrigin, aimPoint, ignoreRobot, muzzlePos, SHOT_REACH_TOL, shotDir, shotEnd, sideFireState } from '../../../sim/weapons/common';
import type { Loadout } from '../../../shared/types';
import { buildRobotModel } from '../robotModel';
import { applyRobotFade } from './fade';
import type { World } from '../../../sim/World';
import type { Renderer } from '../Renderer';

export function installCameraProbe(r: Renderer): void {
  const rt = new THREE.WebGLRenderTarget(160, 90);
  const white = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide });
  // white only above a world height (geometry that can hide the robot, not the floor it stands on)
  const above = new THREE.ShaderMaterial({
    uniforms: { uMinY: { value: 0 } },
    side: THREE.DoubleSide,
    vertexShader: 'varying float vY; void main() { vec4 w = modelMatrix * vec4(position, 1.0); vY = w.y; gl_Position = projectionMatrix * viewMatrix * w; }',
    fragmentShader: 'uniform float uMinY; varying float vY; void main() { gl_FragColor = vec4(vec3(step(uMinY, vY)), 1.0); }',
  });
  const px = new Uint8Array(160 * 90 * 4);
  const rtC = new THREE.WebGLRenderTarget(1280, 720);
  const rtS = new THREE.WebGLRenderTarget(320, 180);
  const pxS = new Uint8Array(320 * 180 * 4);
  const probe = {
    aim: { aimLineDir, aimOrigin, aimPoint, ignoreRobot, muzzlePos, SHOT_REACH_TOL, shotDir, shotEnd, sideFireState, shotMask, MASK_SHOTS, MASK_WORLD },
    buildModel: (l: Loadout) => buildRobotModel(l, {}),
    fade: applyRobotFade,
    /**
     * Render `obj` alone with the active camera: `centre` = its pixels inside a circle of
     * radiusPx at the centre of a 1280×720 frame; `top` = its topmost row (fraction of the
     * screen height from the top, null when off screen). Sprites / points are skipped.
     */
    silhouette(obj: THREE.Object3D, radiusPx = 20): { centre: number; top: number | null } {
      const cam = r.activeCamera as THREE.PerspectiveCamera;
      const scene = new THREE.Scene();
      const parent = obj.parent;
      scene.add(obj);
      const hidden: THREE.Object3D[] = [];
      obj.traverse((o) => {
        if (o.visible && ((o as THREE.Points).isPoints || (o as THREE.Sprite).isSprite || (o as THREE.Line).isLine)) hidden.push(o);
      });
      for (const o of hidden) o.visible = false;
      scene.overrideMaterial = white;
      const gl = r.renderer;
      const prevTarget = gl.getRenderTarget();
      const cc = new THREE.Color();
      gl.getClearColor(cc);
      const ca = gl.getClearAlpha();
      gl.setClearColor(0x000000, 1);
      const R = Math.ceil(radiusPx);
      const n = 2 * R + 1;
      const pc = new Uint8Array(n * n * 4);
      gl.setRenderTarget(rtC);
      gl.clear();
      gl.render(scene, cam);
      gl.readRenderTargetPixels(rtC, 640 - R, 360 - R, n, n, pc);
      let centre = 0;
      for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if ((x - R) ** 2 + (y - R) ** 2 <= radiusPx * radiusPx && pc[(y * n + x) * 4]! > 127) centre++;
      gl.setRenderTarget(rtS);
      gl.clear();
      gl.render(scene, cam);
      gl.readRenderTargetPixels(rtS, 0, 0, 320, 180, pxS);
      let top: number | null = null;
      for (let y = 179; y >= 0 && top === null; y--) for (let x = 0; x < 320; x++) if (pxS[(y * 320 + x) * 4]! > 127) { top = (179 - y) / 180; break; }
      gl.setRenderTarget(prevTarget);
      gl.setClearColor(cc, ca);
      for (const o of hidden) o.visible = true;
      if (parent) parent.add(obj);
      else scene.remove(obj);
      return { centre, top };
    },
    /**
     * Fraction of the frame (or of its bottom `bottom` fraction, columns x0..x1) covered by
     * geometry closer than maxDist; with `minY`, only geometry above that world height counts.
     */
    nearCoverage(maxDist: number, hide: THREE.Object3D[] = [], opts: { minY?: number; bottom?: number; x0?: number; x1?: number } = {}): number {
      const scene = r.activeScene;
      const cam = r.activeCamera as THREE.PerspectiveCamera;
      const c2 = cam.clone();
      c2.near = 0.03;
      c2.far = maxDist;
      c2.updateProjectionMatrix();
      const hidden: THREE.Object3D[] = [];
      // see-through things (additive glows, faint transparent shells) do not block the view
      const seeThrough = (o: THREE.Object3D): boolean => {
        const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
        if (!m || Array.isArray(m)) return false;
        return m.blending === THREE.AdditiveBlending || (m.transparent && m.opacity < 0.6);
      };
      scene.traverse((o) => {
        if (o.visible && ((o as THREE.Points).isPoints || (o as THREE.Sprite).isSprite || (o as THREE.Line).isLine || (o as THREE.InstancedMesh).isInstancedMesh || seeThrough(o))) hidden.push(o);
      });
      for (const o of hide) if (o.visible) hidden.push(o);
      for (const o of hidden) o.visible = false;
      const bg = scene.background;
      const fog = scene.fog;
      scene.background = new THREE.Color(0);
      scene.fog = null;
      if (opts.minY !== undefined) above.uniforms.uMinY.value = opts.minY;
      scene.overrideMaterial = opts.minY !== undefined ? above : white;
      const gl = r.renderer;
      const prevTarget = gl.getRenderTarget();
      gl.setRenderTarget(rt);
      gl.clear();
      gl.render(scene, c2);
      gl.readRenderTargetPixels(rt, 0, 0, 160, 90, px);
      gl.setRenderTarget(prevTarget);
      scene.overrideMaterial = null;
      scene.background = bg;
      scene.fog = fog;
      for (const o of hidden) o.visible = true;
      // pixel rows are bottom-up
      const rows = opts.bottom ? Math.max(1, Math.round(90 * opts.bottom)) : 90;
      const c0 = Math.round(160 * (opts.x0 ?? 0));
      const c1 = Math.round(160 * (opts.x1 ?? 1));
      let n = 0;
      for (let y = 0; y < rows; y++) for (let x = c0; x < c1; x++) if (px[(y * 160 + x) * 4]! > 127) n++;
      return n / (Math.max(1, c1 - c0) * rows);
    },
    screenRect(obj: THREE.Object3D): { x0: number; y0: number; x1: number; y1: number; rawH: number; raw: [number, number, number, number]; behind: boolean } {
      const cam = r.activeCamera as THREE.PerspectiveCamera;
      obj.updateMatrixWorld(true);
      // visible meshes only (hidden markers, effect anchors and spare parts do not count);
      // each mesh's own box corners are projected, so a rotated robot is not inflated
      let x0 = Infinity;
      let y0 = Infinity;
      let x1 = -Infinity;
      let y1 = -Infinity;
      let behind = false;
      const v = new THREE.Vector3();
      const camInv = cam.matrixWorldInverse;
      const walk = (o: THREE.Object3D): void => {
        if (!o.visible) return;
        const mesh = o as THREE.Mesh;
        if (mesh.isMesh && mesh.geometry) {
          if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
          const bb = mesh.geometry.boundingBox!;
          for (let i = 0; i < 8; i++) {
            v.set(i & 1 ? bb.max.x : bb.min.x, i & 2 ? bb.max.y : bb.min.y, i & 4 ? bb.max.z : bb.min.z).applyMatrix4(mesh.matrixWorld);
            const vc = v.clone().applyMatrix4(camInv);
            if (vc.z > -cam.near) {
              behind = true;
              continue;
            }
            v.project(cam);
            const sx = (v.x + 1) / 2;
            const sy = (1 - v.y) / 2;
            x0 = Math.min(x0, sx);
            x1 = Math.max(x1, sx);
            y0 = Math.min(y0, sy);
            y1 = Math.max(y1, sy);
          }
        }
        for (const c of o.children) walk(c);
      };
      walk(obj);
      const rawH = y1 - y0;
      return { x0: Math.max(0, x0), y0: Math.max(0, y0), x1: Math.min(1, x1), y1: Math.min(1, y1), rawH, raw: [x0, y0, x1, y1], behind };
    },
    /**
     * Share of `obj`'s pixels (320×180) left visible in the full scene with depth testing:
     * every other mesh drawn black and opaque (faded / transparent ones count as hiding),
     * `hide` objects (other robots) left out, points / sprites / lines and additive glows skipped.
     */
    visibleFraction(obj: THREE.Object3D, hide: THREE.Object3D[] = []): { visible: number; alone: number; fraction: number } {
      const scene = r.activeScene;
      const cam = r.activeCamera as THREE.PerspectiveCamera;
      const black = new THREE.MeshBasicMaterial({ color: 0x000000 });
      const blackDouble = new THREE.MeshBasicMaterial({ color: 0x000000, side: THREE.DoubleSide });
      const mine = new Set<THREE.Object3D>();
      obj.traverse((o) => mine.add(o));
      const swapped: [THREE.Mesh, THREE.Material | THREE.Material[]][] = [];
      const hidden: THREE.Object3D[] = [];
      for (const o of hide) if (o.visible) hidden.push(o);
      scene.traverse((o) => {
        if (!o.visible) return;
        if ((o as THREE.Points).isPoints || (o as THREE.Sprite).isSprite || (o as THREE.Line).isLine || o.name === 'sky') return void hidden.push(o);
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) return;
        const m = mesh.material as THREE.Material | THREE.Material[];
        const m0 = Array.isArray(m) ? m[0] : m;
        if (!mine.has(o) && m0 && m0.blending === THREE.AdditiveBlending) return void hidden.push(o);
        swapped.push([mesh, m]);
        mesh.material = mine.has(o) ? white : m0 && m0.side === THREE.DoubleSide ? blackDouble : black;
      });
      for (const o of hidden) o.visible = false;
      const bg = scene.background;
      const fog = scene.fog;
      scene.background = new THREE.Color(0);
      scene.fog = null;
      const gl = r.renderer;
      const prevTarget = gl.getRenderTarget();
      const count = (): number => {
        gl.readRenderTargetPixels(rtS, 0, 0, 320, 180, pxS);
        let n = 0;
        for (let i = 0; i < 320 * 180; i++) if (pxS[i * 4]! > 127) n++;
        return n;
      };
      gl.setRenderTarget(rtS);
      gl.clear();
      gl.render(scene, cam);
      const visible = count();
      for (const [mesh, m] of swapped) mesh.material = m;
      for (const o of hidden) o.visible = true;
      scene.background = bg;
      scene.fog = fog;
      gl.setRenderTarget(prevTarget);
      const parent = obj.parent;
      const solo = new THREE.Scene();
      solo.add(obj);
      solo.overrideMaterial = white;
      const cc = new THREE.Color();
      gl.getClearColor(cc);
      const ca = gl.getClearAlpha();
      gl.setClearColor(0x000000, 1);
      gl.setRenderTarget(rtS);
      gl.clear();
      gl.render(solo, cam);
      const alone = count();
      gl.setRenderTarget(prevTarget);
      gl.setClearColor(cc, ca);
      if (parent) parent.add(obj);
      black.dispose();
      blackDouble.dispose();
      return { visible, alone, fraction: alone ? visible / alone : 0 };
    },
    /**
     * Pixels (320×180) below the horizon where nothing is drawn: the scene rendered without
     * sky dome and fog on a sentinel background; any sentinel pixel under the horizon line is void.
     */
    voidBelowHorizon(): number {
      const scene = r.activeScene;
      const cam = r.activeCamera as THREE.PerspectiveCamera;
      const sky: THREE.Object3D[] = [];
      scene.traverse((o) => { if (o.visible && o.name === 'sky') sky.push(o); });
      for (const o of sky) o.visible = false;
      const bg = scene.background;
      const fog = scene.fog;
      scene.background = new THREE.Color(1, 0, 1);
      scene.fog = null;
      const gl = r.renderer;
      const prevTarget = gl.getRenderTarget();
      gl.setRenderTarget(rtS);
      gl.clear();
      gl.render(scene, cam);
      gl.readRenderTargetPixels(rtS, 0, 0, 320, 180, pxS);
      gl.setRenderTarget(prevTarget);
      scene.background = bg;
      scene.fog = fog;
      for (const o of sky) o.visible = true;
      cam.updateMatrixWorld();
      const ndc = new THREE.Vector3();
      let n = 0;
      for (let y = 0; y < 180; y++) {
        for (let x = 0; x < 320; x++) {
          const i = (y * 320 + x) * 4;
          if (!(pxS[i]! > 250 && pxS[i + 1]! < 5 && pxS[i + 2]! > 250)) continue;
          // pixel rows are bottom-up; the view ray through this pixel points down?
          ndc.set(((x + 0.5) / 320) * 2 - 1, ((y + 0.5) / 180) * 2 - 1, 0.5).unproject(cam).sub(cam.position);
          if (ndc.y < 0) n++;
        }
      }
      return n;
    },
    /**
     * Names of rendered meshes the camera sits inside (it would see their culled back faces /
     * the void through them): the camera point is in the mesh's world box and a ray from it
     * meets a back face first in all six axis directions.
     */
    insideMeshes(): string[] {
      const scene = r.activeScene;
      const cam = r.activeCamera as THREE.PerspectiveCamera;
      const p = cam.getWorldPosition(new THREE.Vector3());
      const out: string[] = [];
      const box = new THREE.Box3();
      const rc = new THREE.Raycaster();
      const dirs = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]].map((d) => new THREE.Vector3(d[0], d[1], d[2]));
      scene.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh || !o.visible || (o as THREE.InstancedMesh).isInstancedMesh || o.name === 'sky' || !mesh.geometry) return;
        if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
        box.copy(mesh.geometry.boundingBox!).applyMatrix4(mesh.matrixWorld);
        if (!box.containsPoint(p)) return;
        const m = mesh.material as THREE.Material | THREE.Material[];
        const mats = Array.isArray(m) ? m : [m];
        const sides = mats.map((x) => x.side);
        for (const x of mats) x.side = THREE.DoubleSide;
        let inside = true;
        for (const d of dirs) {
          rc.set(p, d);
          const h = rc.intersectObject(mesh, false)[0];
          const n = h?.face ? h.face.normal.clone().transformDirection(mesh.matrixWorld) : null;
          if (!n || n.dot(d) <= 0) { inside = false; break; }
        }
        mats.forEach((x, i) => (x.side = sides[i]!));
        if (inside) out.push(mesh.name || mesh.parent?.name || mesh.type);
      });
      return out;
    },
    /** The last coverage mask as a PNG data URL (debugging the test). */
    lastMask(): string {
      const c = document.createElement('canvas');
      c.width = 160;
      c.height = 90;
      const ctx = c.getContext('2d')!;
      const img = ctx.createImageData(160, 90);
      for (let y = 0; y < 90; y++)
        for (let x = 0; x < 160; x++) {
          const si = ((89 - y) * 160 + x) * 4;
          const di = (y * 160 + x) * 4;
          img.data[di] = img.data[di + 1] = img.data[di + 2] = px[si]!;
          img.data[di + 3] = 255;
        }
      ctx.putImageData(img, 0, 0);
      return c.toDataURL('image/png');
    },
    ray(world: World, o: [number, number, number], d: [number, number, number], len: number): number | null {
      const l = Math.hypot(d[0], d[1], d[2]) || 1;
      const hit = world.physics.raycast(o, [d[0] / l, d[1] / l, d[2] / l], len, MASK_WORLD);
      return hit ? hit.distance : null;
    },
  };
  (window as unknown as { __a2probe: typeof probe }).__a2probe = probe;
}
