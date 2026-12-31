// The garage stage (contract: render/api.ts GarageStage): the workshop room with the
// selected robot on its turntable (hub / build), the workbench close-up (a housing part with
// its insets and a translucent ghost of the hovered inset), and the results podium (winning
// robots in a spaced arc facing the camera, MVP in front on a raised step under a spotlight).
// Drag on the canvas orbits, the wheel zooms, both within per-mode limits; the camera glides
// between modes. Robots come from buildRobotModel and parts from buildPart (A1).

import * as THREE from 'three';
import { findPart } from '../../../shared/catalog';
import { SOCKETS } from '../../../shared/robotLayout';
import type { ModuleSlot, RobotBuild } from '../../../shared/types';
import { addedSlots } from './buildDiff';

/** A newly fitted module drops from above and settles with a small bounce. */
const DROP_TIME = 0.42;
const DROP_HEIGHT = 0.6;
/** Orbit by dragging: radians per pixel across and up / down (issue #65's stick turns by the same ratio). */
const DRAG_YAW_PER_PX = 0.006;
const DRAG_PITCH_PER_PX = 0.004;
import type { GarageStage, GarageViewMode, ResultsStageRobot, WorkbenchPreview } from '../api';
import { buildPart } from '../parts';
import { defaultGrade, type Renderer } from '../Renderer';
import { setLodDistance } from '../parts/kit';
import { buildRobotModel, DEFAULT_PAINT, NEUTRAL_TEAM_COLOR, type RobotModel } from '../robotModel';
import { glowMaterial, paintMaterial, WORLD_TIME, worldMaterial } from '../world/materials';
import { currentQuality } from '../world/quality';
import { chamferCylinder, cylinder, finish } from '../world/shapes';
import { surfaceFor, THEMES } from '../world/themes';
import { BENCH, buildRoom, ROOM, type Room } from './room';

interface OrbitLimits {
  target: THREE.Vector3;
  minDist: number;
  maxDist: number;
  minPitch: number;
  maxPitch: number;
  /** Yaw range around `yaw0` (radians); Infinity = free. */
  yawRange: number;
  yaw0: number;
  dist0: number;
  pitch0: number;
}

const HUB_FOV = 34;
const BENCH_FOV = 48;
/**
 * Hub only: the image is shifted (camera film offset, mm on a 35 mm gauge) so the robot stands a
 * little left of centre — about 100 px at 1512 wide — and the back wall's neon sign shows to its
 * right, clear of the stats panel; orbiting still turns about the robot.
 */
const HUB_FILM_OFFSET = 2.3;

const MODES: Record<'hub' | 'workbench' | 'results', OrbitLimits> = {
  // showcase framing: long lens (HUB_FOV), 3/4 view, slightly from above; the robot is drawn a
  // little larger than at the old 48° / 8.2 m (distance × tan(fov/2): 3.65 → 3.27)
  // (start: a flatter, slightly closer view aimed low, so the robot sits higher in the frame, a
  // little larger, with less empty floor in front, and the neon sign over its shoulder between
  // the top bar and the side panels at 1512×900 and 1920×1080; with HUB_FILM_OFFSET)
  hub: { target: new THREE.Vector3(0, 1.5, 0), minDist: 6.5, maxDist: 13.5, minPitch: 0.02, maxPitch: 0.75, yawRange: Infinity, yaw0: 0.5, dist0: 10.3, pitch0: 0.12 },
  workbench: { target: new THREE.Vector3(BENCH.x - 0.1, BENCH.top + 0.55, BENCH.z - 0.2), minDist: 1.8, maxDist: 4.2, minPitch: 0.1, maxPitch: 1.0, yawRange: 1.1, yaw0: -1.15, dist0: 3.0, pitch0: 0.42 },
  results: { target: new THREE.Vector3(0, 2.0, 0), minDist: 7, maxDist: 11.5, minPitch: 0.04, maxPitch: 0.5, yawRange: 0.9, yaw0: 0, dist0: 10.6, pitch0: 0.15 },
};

/** Additive fresnel overlay used for slot highlight and the workbench ghost. */
function overlayMaterial(color: string, strength: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { uColor: { value: new THREE.Color(color) }, uStrength: { value: strength }, uTime: WORLD_TIME },
    // Skinning chunks: wheels and treads are skinned meshes; without them the overlay sat in the
    // bind pose, off the real surface, and z-fought it in dark streaks.
    vertexShader: /* glsl */ `
      #include <common>
      #include <skinning_pars_vertex>
      varying vec3 vN; varying vec3 vV;
      void main() {
        #include <skinbase_vertex>
        #include <beginnormal_vertex>
        #include <skinnormal_vertex>
        #include <begin_vertex>
        #include <skinning_vertex>
        vec4 mv = modelViewMatrix * vec4(transformed, 1.0);
        vN = normalize(normalMatrix * objectNormal); vV = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor; uniform float uStrength, uTime; varying vec3 vN; varying vec3 vV;
      void main() {
        float f = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 2.0);
        float pulse = 0.75 + 0.25 * sin(uTime * 5.0);
        // mostly a rim, with a faint fill: the part keeps its shading and detail under the glow
        gl_FragColor = vec4(uColor * (0.07 + f * 1.25) * uStrength * pulse, 1.0);
      }`,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    depthFunc: THREE.LessEqualDepth,
  });
}

/** Add overlay children to every mesh under `obj`; returns them for removal. */
function addOverlay(obj: THREE.Object3D, mat: THREE.Material): THREE.Mesh[] {
  const out: THREE.Mesh[] = [];
  const meshes: THREE.Mesh[] = [];
  obj.traverse((o) => {
    if (o instanceof THREE.Mesh && !o.userData.isOutline && !o.userData.isOverlay) meshes.push(o);
  });
  for (const m of meshes) {
    const o = overlayCopy(m, mat);
    m.add(o);
    out.push(o);
  }
  return out;
}

/** An overlay drawn exactly over `m`: a skinned mesh follows the same skeleton. */
function overlayCopy(m: THREE.Mesh, mat: THREE.Material): THREE.Mesh {
  let o: THREE.Mesh;
  if (m instanceof THREE.SkinnedMesh) {
    const sm = new THREE.SkinnedMesh(m.geometry, mat);
    sm.bindMode = m.bindMode;
    sm.bind(m.skeleton, m.bindMatrix);
    o = sm;
  } else o = new THREE.Mesh(m.geometry, mat);
  o.userData.isOverlay = true;
  o.renderOrder = 10;
  return o;
}

/** What the platform model depends on: the build without its name (renaming rebuilds nothing). */
function buildKey(b: RobotBuild | null): string {
  return b ? JSON.stringify({ ...b, name: '' }) : '';
}

export function createGarageStage(renderer: Renderer): GarageStage {
  const scene = new THREE.Scene();
  // a cool dark haze on the far walls (the robot at ~11 m stays clear): the warm robot reads
  // against a cooler, darker room instead of the warm brick
  scene.background = new THREE.Color('#1d2128');
  scene.fog = new THREE.Fog('#1d2128', 11, 30);
  const camera = new THREE.PerspectiveCamera(HUB_FOV, window.innerWidth / window.innerHeight, 0.1, 120);
  camera.filmOffset = HUB_FILM_OFFSET;
  camera.updateProjectionMatrix();
  const grade = defaultGrade();
  grade.exposure = 1.0;
  grade.saturation = 1.14;
  grade.lift.setRGB(0.03, 0.018, 0.02);
  grade.gain.setRGB(1.06, 1.0, 0.92);
  grade.vignette = 0.25;
  grade.bloomStrength = 0.32;

  let room: Room | null = null;
  const ensureRoom = (): Room => {
    if (room) return room;
    room = buildRoom(currentQuality().density);
    renderer.configureShadow(room.key, Math.min(2048, currentQuality().shadowMapSize));
    room.key.shadow.bias = -0.0004;
    room.key.shadow.normalBias = 0.03;
    scene.add(room.root);
    scene.add(podium.root, bench);
    return room;
  };

  // ---------------------------------------------------------------- state
  let mode: 'hub' | 'workbench' | 'results' = 'hub';
  let shown = false;
  let time = 0;
  let robot: RobotModel | null = null;
  let robotKey = '';
  let robotBuild: RobotBuild | null = null;
  /** Modules dropping onto the robot: the object, its resting height and scale, and progress. */
  let drops: { obj: THREE.Object3D; y: number; scale: THREE.Vector3; t: number }[] = [];
  let highlight: THREE.Mesh[] = [];
  let highlightSlotName: ModuleSlot | null = null;
  const highlightMat = overlayMaterial('#ffc65a', 1.0);
  const ghostMat = overlayMaterial('#6fe8ff', 1.4);

  // orbit
  const orbit = { yaw: MODES.hub.yaw0, pitch: MODES.hub.pitch0, dist: MODES.hub.dist0 };
  const goal = { yaw: orbit.yaw, pitch: orbit.pitch, dist: orbit.dist };
  const target = MODES.hub.target.clone();
  let idle = 0;
  let dragging = false;
  let lastX = 0;
  let lastY = 0;

  const canvas = renderer.renderer.domElement;
  const onDown = (e: PointerEvent): void => {
    if (!shown || e.button !== 0) return;
    dragging = true;
    lastX = e.clientX;
    lastY = e.clientY;
    idle = 0;
  };
  const onMove = (e: PointerEvent): void => {
    if (!dragging) return;
    const dx = e.clientX - lastX;
    const dy = e.clientY - lastY;
    lastX = e.clientX;
    lastY = e.clientY;
    goal.yaw -= dx * DRAG_YAW_PER_PX;
    goal.pitch += dy * DRAG_PITCH_PER_PX;
    clampGoal();
    idle = 0;
  };
  /** Issue #65: the pad's right stick turns the view the way a drag the same way would. */
  function orbitBy(dx: number, dy: number): void {
    if (!shown) return;
    goal.yaw -= dx;
    goal.pitch += dy * (DRAG_PITCH_PER_PX / DRAG_YAW_PER_PX);
    clampGoal();
    idle = 0;
  }
  const onUp = (): void => {
    dragging = false;
  };
  const onWheel = (e: WheelEvent): void => {
    if (!shown) return;
    goal.dist *= Math.exp(e.deltaY * 0.0012);
    clampGoal();
    idle = 0;
  };
  canvas.addEventListener('pointerdown', onDown);
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  canvas.addEventListener('wheel', onWheel, { passive: true });

  function clampGoal(): void {
    const L = MODES[mode];
    goal.pitch = Math.max(L.minPitch, Math.min(L.maxPitch, goal.pitch));
    goal.dist = Math.max(L.minDist, Math.min(L.maxDist, goal.dist));
    if (Number.isFinite(L.yawRange)) {
      let d = goal.yaw - L.yaw0;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      goal.yaw = L.yaw0 + Math.max(-L.yawRange, Math.min(L.yawRange, d));
    }
  }

  // ---------------------------------------------------------------- hub robot
  function setRobot(l: RobotBuild | null, opts: { animate?: boolean } = {}): void {
    const key = buildKey(l);
    if (key === robotKey) return;
    robotKey = key;
    const added = opts.animate ? addedSlots(robotBuild, l) : [];
    robotBuild = l;
    drops = [];
    clearHighlight();
    if (robot) {
      robot.root.parent?.remove(robot.root);
      robot.dispose();
      robot = null;
    }
    if (!l) return;
    try {
      robot = buildRobotModel(l);
      setLodDistance(robot.root, Infinity);
    } catch (e) {
      console.warn('[garage] robot build failed', e);
      robot = null;
      return;
    }
    robot.root.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.castShadow = true;
        o.receiveShadow = true;
      }
    });
    robot.setPose({ chassisYaw: 0, upperYaw: 0, aimPitch: 0 });
    ensureRoom().turntable.add(robot.root);
    robot.root.position.y = 0.16;
    for (const slot of added) {
      const obj = slot === 'device0' || slot === 'device1' ? robot.devices[Number(slot.slice(6))] : robot.modules[slot];
      if (obj) drops.push({ obj, y: obj.position.y, scale: obj.scale.clone(), t: 0 });
    }
    stepDrops(0);
    if (highlightSlotName) highlightSlot(highlightSlotName);
  }

  function stepDrops(dt: number): void {
    if (!drops.length) return;
    for (const d of drops) {
      d.t = Math.min(1, d.t + dt / DROP_TIME);
      const fall = (1 - d.t) ** 3; // fast, then easing into place
      const c = 1.70158; // easeOutBack: a slight overshoot as it lands
      const back = 1 + (c + 1) * (d.t - 1) ** 3 + c * (d.t - 1) ** 2;
      d.obj.position.y = d.y + fall * DROP_HEIGHT;
      d.obj.scale.copy(d.scale).multiplyScalar(0.8 + 0.2 * back);
    }
    drops = drops.filter((d) => d.t < 1);
  }

  function clearHighlight(): void {
    for (const h of highlight) h.parent?.remove(h);
    highlight = [];
  }

  function highlightSlot(slot: ModuleSlot | null): void {
    highlightSlotName = slot;
    clearHighlight();
    if (!slot || !robot) return;
    const m = robot.modules[slot];
    if (!m) return;
    if (slot === 'chassis') {
      // chassisPivot also contains nothing of the upper body; fine to overlay all of it
      highlight = addOverlay(m, highlightMat);
    } else if (slot === 'body') {
      // shell only: skip children that are other modules (head, weapons)
      const skip = new Set<THREE.Object3D>(Object.entries(robot.modules).filter(([k, v]) => k !== 'body' && v).map(([, v]) => v!));
      const meshes: THREE.Mesh[] = [];
      const walk = (o: THREE.Object3D): void => {
        if (skip.has(o)) return;
        if (o instanceof THREE.Mesh && !o.userData.isOverlay && !o.userData.isOutline) meshes.push(o);
        for (const c of o.children) walk(c);
      };
      walk(m);
      for (const mesh of meshes) {
        const o = overlayCopy(mesh, highlightMat);
        mesh.add(o);
        highlight.push(o);
      }
    } else highlight = addOverlay(m, highlightMat);
  }

  // ---------------------------------------------------------------- workbench
  const bench = new THREE.Group();
  let benchKey = '';
  function setWorkbench(p: WorkbenchPreview | null): void {
    const key = p ? JSON.stringify(p) : '';
    if (key === benchKey) return;
    benchKey = key;
    for (const c of [...bench.children]) {
      bench.remove(c);
      c.traverse((o) => {
        if (o instanceof THREE.Mesh && !o.userData.isOverlay) o.geometry.dispose();
      });
    }
    if (!p || !p.housing) return;
    const r = ensureRoom();
    bench.position.copy(r.benchAnchor.position);
    const colors = { paint: new THREE.Color(DEFAULT_PAINT), team: new THREE.Color(NEUTRAL_TEAM_COLOR) };
    const holder = new THREE.Group();
    // a little rotating jig the part sits on
    const jig = new THREE.Mesh(chamferCylinder(0.55, 0.08, 0.02, 24), worldMaterial(surfaceFor('metal', THEMES.default), '#4a4f58'));
    jig.position.y = 0.04;
    jig.receiveShadow = true;
    holder.add(jig);
    const jigRing = new THREE.Mesh(finish(new THREE.TorusGeometry(0.56, 0.015, 6, 40), { lift: false }), glowMaterial('#6fe8ff', 2));
    jigRing.rotation.x = Math.PI / 2;
    jigRing.position.y = 0.06;
    holder.add(jigRing);
    bench.add(holder);
    let housing: THREE.Group;
    try {
      housing = buildPart(p.housing, colors).root;
    } catch {
      return;
    }
    const cat = findPart(p.housing)?.category;
    // multi-barrel mechanisms (Twin) carry socket_barrel0..N-1 instead of one socket_barrel
    const barrelSockets: string[] = [];
    for (let j = 0; housing.getObjectByName(`socket_barrel${j}`); j++) barrelSockets.push(`socket_barrel${j}`);
    const sockets =
      cat === 'frame' ? ['socket_engine'] : cat === 'shell' ? ['socket_battery0', 'socket_battery1'] : cat === 'mechanism' ? (barrelSockets.length ? barrelSockets : ['socket_barrel']) : [];
    const fallback: Record<string, readonly number[]> = {
      socket_engine: SOCKETS.engine,
      socket_battery0: SOCKETS.batteries[0] ?? [0, 0, 0],
      socket_battery1: SOCKETS.batteries[1] ?? SOCKETS.batteries[0] ?? [0, 0, 0],
      socket_barrel: SOCKETS.barrel,
    };
    const placeAt = (part: THREE.Object3D, socket: string): void => {
      const s = housing.getObjectByName(socket);
      if (s) part.position.copy(s.position);
      else {
        const f = fallback[socket] ?? [0, 0, 0];
        part.position.set(f[0] ?? 0, f[1] ?? 0, f[2] ?? 0);
      }
      (s?.parent ?? housing).add(part);
    };
    p.insets.forEach((id, i) => {
      const sock = sockets[Math.min(i, sockets.length - 1)];
      if (!sock) return;
      try {
        placeAt(buildPart(id, colors).root, sock);
      } catch {
        // missing part art: skip
      }
    });
    for (let j = 0; p.ghost && j < Math.max(1, p.ghostCount ?? 1); j++) {
      const sock = sockets[Math.min(p.insets.length + j, sockets.length - 1)];
      if (sock) {
        try {
          const g = buildPart(p.ghost, colors).root;
          g.traverse((o) => {
            if (o instanceof THREE.Mesh) {
              o.material = ghostMat;
              o.castShadow = false;
            }
          });
          g.userData.ghost = true;
          placeAt(g, sock);
        } catch {
          // ignore
        }
      }
    }
    housing.traverse((o) => {
      if (o instanceof THREE.Mesh && o.material !== ghostMat) {
        o.castShadow = true;
        o.receiveShadow = true;
      }
    });
    // fit the assembled module on the jig: scale to ~0.9 m and stand it on the deck
    const box = new THREE.Box3().setFromObject(housing, true);
    const size = box.getSize(new THREE.Vector3());
    const s = Math.min(1.6, 0.95 / Math.max(0.2, size.x, size.y, size.z));
    const spin = new THREE.Group();
    spin.name = 'spin';
    spin.add(housing);
    housing.scale.setScalar(s);
    const c = box.getCenter(new THREE.Vector3());
    housing.position.set(-c.x * s, -box.min.y * s + 0.09, -c.z * s);
    holder.add(spin);
  }

  // ---------------------------------------------------------------- results podium
  /** The podium stands toward the back wall so the camera has room for five robots. */
  const PODIUM_Z = -2.6;
  const RESULTS_FOV = 58;
  // Winners stand in a spaced arc facing the camera; the MVP stands in front of the arc on a
  // raised step under a spotlight. The layout uses each robot's measured width, and the camera
  // distance is fitted to the group, so 1–5 robots of any size are all fully visible.
  const podium = {
    root: new THREE.Group(),
    platform: new THREE.Group(),
    stage: new THREE.Group(),
    step: new THREE.Group(),
    robots: [] as RobotModel[],
    spot: null as THREE.SpotLight | null,
    cone: null as THREE.Mesh | null,
    /** Bounds of the placed robots (platform space) for the camera fit. */
    box: new THREE.Box3(new THREE.Vector3(-2, 0, -1), new THREE.Vector3(2, 3, 1)),
    fitAspect: 0,
  };
  {
    const dark = worldMaterial(surfaceFor('metal', THEMES.default), '#3a3d44');
    const gold = paintMaterial('#f0b437', 0.35, '#f0b437', 0.15);
    // low stage (unit radius, scaled to the arc in layoutPodium)
    const slab = new THREE.Mesh(chamferCylinder(1, 0.3, 0.05, 64), dark);
    slab.position.y = 0.15;
    slab.castShadow = slab.receiveShadow = true;
    const slabBand = new THREE.Mesh(cylinder(1.004, 1.004, 0.06, 64, true), gold);
    slabBand.position.y = 0.26;
    podium.stage.add(slab, slabBand);
    // MVP step (unit radius, scaled to the MVP's width)
    const step = new THREE.Mesh(chamferCylinder(1, 0.5, 0.06, 48), dark);
    step.position.y = 0.55;
    step.castShadow = step.receiveShadow = true;
    const stepBand = new THREE.Mesh(cylinder(1.006, 1.006, 0.08, 48, true), gold);
    stepBand.position.y = 0.74;
    const glow = new THREE.Mesh(finish(new THREE.TorusGeometry(1.02, 0.035, 6, 48), { lift: false }), glowMaterial('#ffd27a', 2.4));
    glow.rotation.x = Math.PI / 2;
    glow.position.y = 0.81;
    podium.step.add(step, stepBand, glow);
    podium.platform.add(podium.stage, podium.step);
    podium.root.add(podium.platform);
    const spot = new THREE.SpotLight('#fff0d0', 38, 16, 0.3, 0.6, 1.4);
    spot.position.set(0, 7.5, 3);
    podium.root.add(spot, spot.target);
    podium.spot = spot;
    // visible light cone over the MVP (dim, additive: reads as dusty air, never flares)
    const cone = new THREE.Mesh(
      new THREE.ConeGeometry(1.5, 6.2, 32, 1, true),
      new THREE.MeshBasicMaterial({ color: new THREE.Color('#ffe6b0').multiplyScalar(0.22), transparent: true, opacity: 0.3, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }),
    );
    podium.root.add(cone);
    podium.cone = cone;
    podium.root.position.z = PODIUM_Z;
    podium.root.visible = false;
  }

  function setResults(list: ResultsStageRobot[]): void {
    for (const r of podium.robots) {
      r.root.parent?.remove(r.root);
      r.dispose();
    }
    podium.robots = [];
    const mvpIdx = Math.max(0, list.findIndex((r) => r.mvp));
    const others = list.filter((_, i) => i !== mvpIdx);
    const order = list.length ? [list[mvpIdx]!, ...others] : [];
    order.slice(0, 5).forEach((entry, i) => {
      let m: RobotModel;
      try {
        m = buildRobotModel(entry.loadout, { team: entry.team });
        setLodDistance(m.root, Infinity);
      } catch {
        return;
      }
      m.root.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          o.castShadow = true;
          o.receiveShadow = true;
        }
      });
      m.root.userData.phase = i * 1.3;
      podium.platform.add(m.root);
      podium.robots.push(m);
    });
    layoutPodium();
  }

  /** Place the robots (MVP first in podium.robots) and size the stage, step and lights. */
  function layoutPodium(): void {
    const n = podium.robots.length;
    const tmp = new THREE.Box3();
    const size = new THREE.Vector3();
    // measure each robot at rest, unscaled
    const widths = podium.robots.map((m) => {
      m.root.position.set(0, 0, 0);
      m.root.rotation.set(0, 0, 0);
      m.root.scale.setScalar(1);
      m.setPose({ chassisYaw: 0, upperYaw: 0, aimPitch: 0.15 });
      m.root.updateMatrixWorld(true);
      tmp.setFromObject(m.root).getSize(size);
      return { w: Math.max(size.x, size.z * 0.8), h: size.y };
    });
    const STEP_H = 0.8;
    const STAGE_H = 0.3;
    const mvp = widths[0] ?? { w: 2.4, h: 3 };
    const mvpScale = 1.05;
    const otherScale = 0.85;
    const stepR = (mvp.w * mvpScale) / 2 + 0.45;
    const front = n > 1 ? 2.0 : 0; // MVP stands this far in front of the arc line
    // arc of the others, alternating left / right outward from the centre
    const R = 6;
    const placed: { x: number; z: number; y: number; s: number }[] = [{ x: 0, z: front, y: STEP_H, s: mvpScale }];
    const edge = { L: (mvp.w * mvpScale) / 2 * 0.8, R: (mvp.w * mvpScale) / 2 * 0.8 };
    for (let i = 1; i < n; i++) {
      const side = i % 2 ? -1 : 1;
      const key = side < 0 ? 'L' : 'R';
      const half = (widths[i]!.w * otherScale) / 2;
      const x = side * (edge[key] + 0.4 + half);
      edge[key] = Math.abs(x) + half;
      const ang = Math.asin(Math.max(-0.95, Math.min(0.95, x / R)));
      placed.push({ x: Math.sin(ang) * R, z: Math.cos(ang) * R - R, y: STAGE_H, s: otherScale });
    }
    const box = podium.box.makeEmpty();
    podium.robots.forEach((m, i) => {
      const p = placed[i]!;
      m.root.position.set(p.x, p.y, p.z);
      m.root.scale.setScalar(p.s);
      // face the camera (which sits on +Z)
      const yaw = Math.atan2(-p.x, 14 - p.z);
      m.root.userData.yaw = yaw;
      m.setPose({ chassisYaw: yaw, upperYaw: 0, aimPitch: 0.15 });
      const w = widths[i]!;
      box.expandByPoint(new THREE.Vector3(p.x - (w.w * p.s) / 2, 0, p.z - 0.8));
      box.expandByPoint(new THREE.Vector3(p.x + (w.w * p.s) / 2, p.y + w.h * p.s, p.z + 0.8));
    });
    if (box.isEmpty()) box.set(new THREE.Vector3(-2, 0, -1), new THREE.Vector3(2, 3, 1));
    // stage: a disc wide enough for the arc; the step under the MVP
    const reach = Math.max(stepR + 0.6, Math.max(Math.abs(box.min.x), Math.abs(box.max.x)) + 0.5);
    const backZ = box.min.z - 0.5;
    const frontZ = front + stepR + 0.5;
    podium.stage.scale.set(reach, 1, Math.max(2.4, (frontZ - backZ) / 2));
    podium.stage.position.set(0, 0, (frontZ + backZ) / 2);
    podium.step.scale.set(stepR, 1, stepR);
    podium.step.position.set(0, 0, front);
    podium.step.children[0]!.scale.set(1, 1, 1);
    const top = STEP_H + mvp.h * mvpScale;
    podium.spot!.position.set(0, top + 4, front + 2.5);
    podium.spot!.target.position.set(0, STEP_H + 0.8, front);
    podium.cone!.position.set(0, STEP_H + 3.1, front);
    podium.cone!.scale.setScalar(Math.max(0.8, stepR / 1.5));
    podium.fitAspect = 0;
  }

  /** Fit the results camera to the robots for the current aspect ratio. */
  function fitResultsCamera(): void {
    if (podium.fitAspect === camera.aspect) return;
    podium.fitAspect = camera.aspect;
    const b = podium.box;
    const L = MODES.results;
    const vfov = THREE.MathUtils.degToRad(RESULTS_FOV);
    const hfov = 2 * Math.atan(Math.tan(vfov / 2) * camera.aspect);
    const halfW = (b.max.x - b.min.x) / 2;
    const halfH = (b.max.y - b.min.y) / 2;
    // UI panels cover the screen edges: keep the group inside ~62% of the width, 70% height
    const dW = halfW / Math.tan((hfov * 0.86) / 2);
    const dH = halfH / Math.tan((vfov * 0.66) / 2);
    L.target.set((b.min.x + b.max.x) / 2, b.min.y + halfH * 0.95, (b.min.z + b.max.z) / 2 + PODIUM_Z);
    // stay inside the room (front wall at ROOM.maxZ)
    const room = (ROOM.maxZ - 0.8 - L.target.z) / Math.cos(L.pitch0);
    const dist = Math.min(room, Math.max(dW, dH) + (b.max.z - b.min.z) / 2 + 0.6);
    L.dist0 = dist;
    L.minDist = dist * 0.7;
    L.maxDist = dist * 1.15;
    if (mode === 'results') goal.dist = dist;
  }

  // ---------------------------------------------------------------- mode switching
  function show(m: GarageViewMode): void {
    const next = m === 'workbench' ? 'workbench' : m === 'results' ? 'results' : 'hub';
    ensureRoom();
    if (next !== mode || !shown) {
      mode = next;
      if (mode === 'results') {
        podium.fitAspect = 0;
        fitResultsCamera();
      }
      const L = MODES[mode];
      goal.yaw = L.yaw0;
      goal.pitch = L.pitch0;
      goal.dist = L.dist0;
      if (!shown) {
        orbit.yaw = goal.yaw;
        orbit.pitch = goal.pitch;
        orbit.dist = goal.dist;
        target.copy(L.target);
      }
    }
    shown = true;
    const r = room!;
    r.turntable.visible = mode !== 'results';
    r.rim.visible = mode !== 'results';
    podium.root.visible = mode === 'results';
    renderer.setView(scene, camera, grade);
  }

  function hide(): void {
    shown = false;
    dragging = false;
    renderer.clearView(scene);
  }

  function update(rawDt: number): void {
    if (!shown) return;
    const dt = Math.min(0.1, Math.max(0, rawDt));
    time += dt;
    WORLD_TIME.value = time;
    const r = ensureRoom();
    r.update(time, dt);
    idle += dt;
    // camera glide
    if (mode === 'results') fitResultsCamera();
    const L = MODES[mode];
    const k = 1 - Math.exp(-dt * 6);
    if (mode === 'hub' && idle > 6 && !dragging) goal.yaw += dt * 0.08;
    let dy = goal.yaw - orbit.yaw;
    dy = Math.atan2(Math.sin(dy), Math.cos(dy));
    orbit.yaw += dy * k;
    orbit.pitch += (goal.pitch - orbit.pitch) * k;
    orbit.dist += (goal.dist - orbit.dist) * k;
    target.lerp(L.target, 1 - Math.exp(-dt * 4));
    const cp = Math.cos(orbit.pitch);
    const dir = new THREE.Vector3(Math.sin(orbit.yaw) * cp, Math.sin(orbit.pitch), Math.cos(orbit.yaw) * cp);
    // the long hub lens stands far back: stay inside the room's walls when orbiting
    let dist = orbit.dist;
    const wall = (t: number, d: number, lo: number, hi: number): void => {
      if (d > 1e-4) dist = Math.min(dist, (hi - t) / d);
      else if (d < -1e-4) dist = Math.min(dist, (lo - t) / d);
    };
    wall(target.x, dir.x, ROOM.minX + 0.6, ROOM.maxX - 0.6);
    wall(target.z, dir.z, ROOM.minZ + 0.6, ROOM.maxZ - 0.6);
    wall(target.y, dir.y, 0.3, ROOM.h - 0.5);
    camera.position.copy(target).addScaledVector(dir, dist);
    camera.lookAt(target);
    // cool rim from behind the robot, 40° off the camera's line, from above
    const ry = orbit.yaw + Math.PI + 0.7;
    r.rimLight.position.set(Math.sin(ry) * 8, 6, Math.cos(ry) * 8);
    r.rimLight.target.position.set(0, 1.5, 0);
    const wantFov = mode === 'results' ? RESULTS_FOV : mode === 'hub' ? HUB_FOV : BENCH_FOV;
    const wantFilm = mode === 'hub' ? HUB_FILM_OFFSET : 0;
    if (Math.abs(camera.fov - wantFov) > 0.01 || Math.abs(camera.filmOffset - wantFilm) > 0.001) {
      camera.fov += (wantFov - camera.fov) * Math.min(1, k * 1.5);
      if (Math.abs(camera.fov - wantFov) < 0.05) camera.fov = wantFov;
      camera.filmOffset += (wantFilm - camera.filmOffset) * Math.min(1, k * 1.5);
      if (Math.abs(camera.filmOffset - wantFilm) < 0.01) camera.filmOffset = wantFilm;
      camera.updateProjectionMatrix();
    }
    // turntable: slow turn while idle; the robot idles
    r.turntable.rotation.y += dt * (mode === 'hub' ? 0.12 : 0);
    (r.rim.material as THREE.MeshBasicMaterial).color.setRGB(3 * (0.85 + 0.15 * Math.sin(time * 2)), 1.6 * (0.85 + 0.15 * Math.sin(time * 2)), 0.3);
    if (robot) {
      robot.setPose({ chassisYaw: 0, upperYaw: Math.sin(time * 0.6) * 0.25, aimPitch: Math.sin(time * 0.9) * 0.08 });
      robot.animate({ time, dt, speed: 0, localVel: [0, 0], grounded: true, firing: false, spin: 0 });
      stepDrops(dt);
    }
    // workbench part slowly spins on its jig
    const spin = bench.getObjectByName('spin');
    if (spin) spin.rotation.y += dt * 0.35;
    // podium sways gently and robots idle
    if (mode === 'results') {
      podium.platform.rotation.y = Math.sin(time * 0.25) * 0.05;
      for (const m of podium.robots) {
        const ph = m.root.userData.phase as number;
        m.setPose({ chassisYaw: m.root.userData.yaw as number, upperYaw: Math.sin(time * 0.8 + ph) * 0.3, aimPitch: 0.15 + Math.sin(time * 1.3 + ph) * 0.12 });
        m.animate({ time: time + ph, dt, speed: 0, localVel: [0, 0], grounded: true, firing: false, spin: 0 });
      }
    }
  }

  function dispose(): void {
    hide();
    canvas.removeEventListener('pointerdown', onDown);
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    canvas.removeEventListener('wheel', onWheel);
    setRobot(null);
    setResults([]);
    setWorkbench(null);
    scene.traverse((o) => {
      if (o instanceof THREE.Mesh) o.geometry.dispose();
    });
  }

  return { show, hide, setRobot, highlightSlot, setWorkbench, setResults, update, orbitBy, dispose };
}
