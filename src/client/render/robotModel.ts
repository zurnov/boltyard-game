// Assembled robot view from a Loadout — THE way the client builds a robot mesh (battle
// RobotView, garage platform, workbench preview, results podium all use this).
//
//   const model = buildRobotModel(loadout, { team: 'red' });
//   scene.add(model.root);
//   model.setPose({ chassisYaw, upperYaw, aimPitch, aimYaw? });   // radians, sim conventions
//   model.setModuleVisible('weapon2', false);              // lost weapon / empty slot
//   model.animate({ time, dt, speed, localVel, grounded, firing: false, spin: 0 });
//   model.fire(0);                                          // recoil on weapon 0 (optional)
//   model.setDamage('body', 1);                             // 0 clean, 1 scorched, 2 burning
//   model.setWrecked(true);                                 // slumped, burnt wreck
//   model.muzzleWorld(0, out);                              // muzzle flash position
//   model.dispose();
//
// Hierarchy (parts -> modules -> robot, §2.1):
//   root
//   ├─ chassisPivot (rotation.y = chassisYaw)
//   │   └─ frame mesh, engine mesh at socket_engine            = chassis module
//   └─ upperMount at frame.socket_body (rotation.y = chassisYaw, + the frame's bob/sway)
//       └─ upperPivot (rotation.y = upperYaw − chassisYaw)
//           └─ shell mesh                                      = body module
//               ├─ batteries at socket_battery0..1, device pods at socket_device0..1
//               ├─ head at socket_head (turns toward the aim)  = head module
//               └─ weaponPivot[i] at socket_weapon{i} (rotation.x = −aimPitch)
//                   └─ mechanism, barrel at socket_barrel      = weapon module i
// Effect anchors: every module group holds Object3Ds named fx_smoke*, fx_spark*, fx_fire*
// (userData.fx = 'smoke' | 'spark' | 'fire'); see emitters().
// Paint: loadout.paint[slot] ?? loadout.paint.all ?? defaultPaint(loadout, slot);
// team colour from opts.team.

import * as THREE from 'three';
import { SOCKETS } from '../../shared/robotLayout';
import type { ModuleSlot, RobotBuild, Team } from '../../shared/types';
import { MAX_WEAPONS, weaponSlot } from '../../shared/types';
import { robotMaterial, withDamage } from './materials/robotMaterial';
import { buildPart, type PartAnimInput, type PartColors, type PartView } from './parts';
import { FLUSH_STEP, NEAR_SHADOW_LAYER, SHADOW_PROXY_LAYER } from './parts/kit';
import { applyMoves, separateAttached, type PartMove } from './flushPieces';
import { mergeRobotDraw, type MergedDraw } from './parts/mergedDraw';
import { mergeRobotShadow } from './shadows/robotShadow';

export const TEAM_COLORS: Record<Team, string> = { red: '#ff4b3e', blue: '#3e8cff' };
export const NEUTRAL_TEAM_COLOR = '#ffb02e';
export const DEFAULT_PAINT = '#d8d2c4';

/** Warm enamel palette used when a loadout has no paint (picked per loadout name). */
export const PAINT_PALETTE = ['#d8d2c4', '#e2a73c', '#4f9e94', '#c4573d', '#8a9a4a', '#6aa6cf', '#e0c79a', '#9a6fa8', '#d98a52', '#7e8c96'];

function hashStr(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** Each part's own factory colour (unpainted display, store / workbench icons). */
export const PART_PAINT: Record<string, string> = {
  // frames
  scoot: '#e2a73c', dasher: '#4f9e94', drift: '#9a6fa8', stilt: '#d98a52',
  strut: '#6aa6cf', colossus: '#c4573d', grinder: '#8a9a4a', bulwark: '#7e8c96',
  // shells
  tin: '#c4573d', octo: '#6aa6cf', keg: '#e2a73c', quad: '#d98a52', vault: '#4f9e94', fortress: '#8a9a4a',
  // heads
  bucket: '#9a6fa8', visor: '#e0c79a', lantern: '#d8d2c4', periscope: '#e2a73c',
  // mechanisms
  grip: '#d8d2c4', twitch: '#e2a73c', clamp: '#6aa6cf', brute: '#c4573d', yoke: '#7e8c96', sling: '#4f9e94',
  // content pack 1 (§2.6b)
  crawler: '#d8b04a', skimmer: '#5e9fb8', roller: '#b84a3a', raft: '#6f8a5a',
  crate: '#c9a46a', boiler: '#2f6e6a', citadel: '#9a8f80',
  kettle: '#c4573d', goggles: '#8a5a3c', beacon: '#e2a73c',
  steady: '#6aa6cf', twin: '#e2a73c', ram: '#8a4a3a',
};

/** Factory colour of a part id (falls back to a palette pick by id). */
export function partPaint(id: string): string {
  return PART_PAINT[id] ?? PAINT_PALETTE[hashStr(id) % PAINT_PALETTE.length]!;
}

/**
 * Default module paint for an unpainted loadout: the factory colour of the module's housing
 * (frame, shell, head, mechanism). 'all' = the shell's colour.
 */
export function defaultPaint(l: RobotBuild, slot: ModuleSlot | 'all'): string {
  if (slot === 'chassis') return partPaint(l.chassis.frame);
  if (slot === 'head') return l.head ? partPaint(l.head) : DEFAULT_PAINT;
  if (slot.startsWith('weapon')) {
    const w = l.weapons[Number(slot.slice(6))];
    return w ? partPaint(w.mechanism) : DEFAULT_PAINT;
  }
  return l.body ? partPaint(l.body.shell) : DEFAULT_PAINT;
}

export interface RobotModelOptions {
  /** Team colour; omit for the garage (neutral accent). */
  team?: Team;
}

export interface RobotPoseAngles {
  chassisYaw: number;
  upperYaw: number;
  aimPitch: number;
  /** Where the robot is aiming (world yaw); the head looks there. Defaults to upperYaw. */
  aimYaw?: number;
  /**
   * Per weapon index: the mount's aim toward the single crosshair (sim weaponAimAngles) — yaw
   * relative to the upper body (+ = toward the robot's left) and absolute pitch, radians.
   * Omitted / null = straight ahead at aimPitch (garage, icons). Smoothed in animate().
   */
  weaponAim?: ({ yaw: number; pitch: number } | null | undefined)[];
}

/** Largest yaw a weapon mount turns inward / outward (matches the sim's MAX_CONVERGE_DEG). */
export const ARM_YAW_MAX = THREE.MathUtils.degToRad(15);
/** Critically damped arm aim spring (rad/s): settles in ~0.3 s, never snaps. */
const ARM_OMEGA = 14;

export type FxKind = 'smoke' | 'spark' | 'fire';
export type ShadowDetail = 'full' | 'proxy' | 'near' | 'near-low';
export type DetailLevel = 'full' | 'low' | 'far';

/** Device-pixel height around which a robot switches between full and low detail. */
export const FULL_DETAIL_PX = 350;
/** Device-pixel height below which a robot draws its far level (a few thousand triangles). */
export const FAR_DETAIL_PX = 100;
/** Hysteresis: a level changes only once the height is this fraction past the threshold. */
const DETAIL_HYSTERESIS = 0.1;

export interface DamageEmitter {
  slot: ModuleSlot;
  kind: FxKind;
  obj: THREE.Object3D;
  /** 0..1 */
  intensity: number;
}

export interface RobotModel {
  readonly root: THREE.Group;
  readonly chassisPivot: THREE.Group;
  readonly upperPivot: THREE.Group;
  /** Module groups by slot (null for absent weapons). */
  readonly modules: Record<ModuleSlot, THREE.Object3D | null>;
  /** Device (Q/E) pods on the body, by device slot; null when empty. */
  readonly devices: (THREE.Object3D | null)[];
  readonly arms: number;
  setPose(p: RobotPoseAngles): void;
  setModuleVisible(slot: ModuleSlot, visible: boolean): void;
  /** Drive part animations (wheels, legs, hover bob) from rendered motion. */
  animate(a: PartAnimInput): void;
  /** Muzzle of weapon i; `j` picks the barrel on a multi-barrel mechanism (Twin: 0 / 1). */
  muzzleWorld(i: number, out?: THREE.Vector3, j?: number): THREE.Vector3;
  /** Number of barrels (muzzles) on weapon i — 2 on a Twin, else 1 (0 when empty). */
  muzzleCount?(i: number): number;
  /** The frame's motion effect anchors (dust, thrusters): see PartView.anchors. */
  motionAnchors?(): THREE.Object3D[];
  dispose(): void;
  /** Recoil kick on weapon i (call once per shot). */
  fire?(i: number): void;
  /** Damage look of a module: 0 clean, 1 scorched (<50%), 2 burning (<25%). */
  setDamage?(slot: ModuleSlot, level: number): void;
  /** Burnt, slumped wreck (robot destroyed). */
  setWrecked?(on: boolean): void;
  /** Active damage effect anchors (by module health / wreck). */
  emitters?(): DamageEmitter[];
  /** A loose copy of a module (weapon / head) for tear-off debris, at its current world pose. */
  buildDebris?(slot: ModuleSlot): THREE.Object3D | null;
  /**
   * Where the robot's sun shadow comes from. 'full' (the default): the meshes on screen cast it.
   * 'proxy': its low-detail (far robots: far-detail) geometry merged into one mesh on
   * SHADOW_PROXY_LAYER, one draw call (lights need enableShadowProxyLayer()). 'near': the detail
   * drawn, merged into one mesh on NEAR_SHADOW_LAYER (the battle sun's near map); 'near-low': the
   * same from the low (far robots: far) detail (other robots in the near map).
   */
  setShadowDetail?(mode: ShadowDetail): void;
  /**
   * Pick the detail level from the robot's height on screen in device pixels: full above ~350 px,
   * low below (with hysteresis so it does not flicker). `viewportHeight` in CSS pixels.
   */
  setDetailFromView?(camera: THREE.PerspectiveCamera, viewportHeight: number, pixelRatio: number): void;
  /** The detail level drawn now. */
  readonly detailLevel?: DetailLevel;
  /**
   * Full detail whatever the size on screen (the player's own robot, the garage): detail must not
   * visibly change with camera distance there (owner request). `false` hands it back to
   * setDetailFromView. The older `setLodDistance(root, Infinity)` does the same.
   */
  keepFullDetail?(on?: boolean): void;
  /** Show one detail level now (gallery review); setDetailFromView may change it again. */
  showDetailLevel?(level: DetailLevel): void;
  /**
   * Draw each detail level as one merged skinned mesh (one main-pass draw call) instead of one mesh
   * per part: other robots in battle. Off (the default) for the player's own robot and the garage.
   */
  drawMerged?(on?: boolean): void;
  /** Triangles in the whole robot. */
  readonly triangles?: number;
  /** Triangles at the low detail level (also what its shadow proxy costs). */
  readonly lowTriangles?: number;
}

function colorsFor(l: RobotBuild, slot: ModuleSlot, team: THREE.Color): PartColors {
  const p = l.paint?.[slot] ?? l.paint?.['all'] ?? defaultPaint(l, slot);
  return { paint: new THREE.Color(p), team };
}

function socketPos(parent: THREE.Object3D, name: string, fallback: readonly number[]): THREE.Vector3 {
  const s = parent.getObjectByName(`${name}_rest`) ?? parent.getObjectByName(name);
  return s ? s.position.clone() : new THREE.Vector3(fallback[0] ?? 0, fallback[1] ?? 0, fallback[2] ?? 0);
}

function at(parent: THREE.Object3D, part: PartView, socketName: string, fallback: readonly number[]): void {
  part.root.position.copy(socketPos(parent, socketName, fallback));
  parent.add(part.root);
}

function fxAnchor(parent: THREE.Object3D, kind: FxKind, name: string, pos: THREE.Vector3): THREE.Object3D {
  const o = new THREE.Object3D();
  o.name = `fx_${kind}_${name}`;
  o.userData.fx = kind;
  o.position.copy(pos);
  parent.add(o);
  return o;
}

/** Part moves that keep flush faces between parts apart, by the robot's parts (separateAttached). */
const attachMoves = new Map<string, PartMove[]>();

/** Builds a robot model. A complete Loadout gives the battle robot; the garage also passes a
 *  half-built robot (no body or head yet), whose missing modules are simply absent. */
export function buildRobotModel(l: RobotBuild, opts: RobotModelOptions = {}): RobotModel {
  const team = new THREE.Color(opts.team ? TEAM_COLORS[opts.team] : NEUTRAL_TEAM_COLOR);
  const views: PartView[] = [];
  const bySlot = new Map<ModuleSlot, PartView[]>();
  const slotOf = new Map<PartView, ModuleSlot>();
  const partIds: string[] = [];
  const make = (id: string, slot: ModuleSlot): PartView => {
    const v = buildPart(id, colorsFor(l, slot, team));
    views.push(v);
    partIds.push(`${slot}:${id}`);
    slotOf.set(v, slot);
    const list = bySlot.get(slot) ?? [];
    list.push(v);
    bySlot.set(slot, list);
    return v;
  };

  const root = new THREE.Group();
  const chassisPivot = new THREE.Group();
  const upperMount = new THREE.Group();
  upperMount.rotation.order = 'YXZ';
  const upperPivot = new THREE.Group();
  upperMount.add(upperPivot);
  root.add(chassisPivot, upperMount);

  // Chassis module: frame + engine.
  const frame = make(l.chassis.frame, 'chassis');
  chassisPivot.add(frame.root);
  const engine = make(l.chassis.engine, 'chassis');
  at(frame.root, engine, 'socket_engine', SOCKETS.engine);
  const bodyBase = socketPos(frame.root, 'socket_body', SOCKETS.body);
  upperMount.position.copy(bodyBase);

  // Body module: shell + batteries + device pods.
  const shell = l.body ? make(l.body.shell, 'body') : null;
  if (shell) upperPivot.add(shell.root);
  if (shell) l.body!.batteries.forEach((b, i) => at(shell.root, make(b, 'body'), `socket_battery${i}`, SOCKETS.batteries[i] ?? SOCKETS.batteries[0]!));
  const deviceRoots: (THREE.Object3D | null)[] = [null, null];
  l.devices.forEach((d, i) => {
    if (d && shell) {
      const v = make(d, 'body');
      deviceRoots[i] = v.root;
      at(shell.root, v, `socket_device${i}`, SOCKETS.devices[i] ?? SOCKETS.devices[0]!);
      // the right-hand pod is a mirror image
      if ((SOCKETS.devices[i]?.[0] ?? 1) < 0) v.root.scale.x = -1;
    }
  });

  // Head.
  const head = l.head && shell ? make(l.head, 'head') : null;
  if (head) at(shell!.root, head, 'socket_head', SOCKETS.head);

  // Weapon modules: mechanism + barrel on a pitch pivot at each arm socket.
  const weaponPivots: (THREE.Group | null)[] = [];
  const muzzles: (THREE.Object3D | null)[][] = [];
  const weaponViews: PartView[][] = [];
  /** Per weapon: the barrel views (two on a Twin) — fire() alternates between them. */
  const barrelViews: PartView[][] = [];
  const shotCount = new Array<number>(MAX_WEAPONS).fill(0);
  const modules: Record<ModuleSlot, THREE.Object3D | null> = {
    chassis: chassisPivot,
    body: shell?.root ?? null,
    head: head?.root ?? null,
    weapon0: null,
    weapon1: null,
    weapon2: null,
    weapon3: null,
  };
  for (let i = 0; i < MAX_WEAPONS; i++) {
    const spec = shell ? l.weapons[i] : null;
    if (!spec || !shell) {
      weaponPivots.push(null);
      muzzles.push([]);
      weaponViews.push([]);
      barrelViews.push([]);
      modules[weaponSlot(i)] = null;
      continue;
    }
    const pivot = new THREE.Group();
    pivot.position.copy(socketPos(shell.root, `socket_weapon${i}`, SOCKETS.weapons[i]!));
    shell.root.add(pivot);
    const mech = make(spec.mechanism, weaponSlot(i));
    pivot.add(mech.root);
    const barrels = mountBarrels(mech, spec.barrels, (id) => make(id, weaponSlot(i)));
    // right-side arms are mirror images so asymmetric details face outward
    if (SOCKETS.weapons[i]![0] < 0) {
      mech.root.scale.x = -1;
      // keep barrel k on the robot's left for k = 0 (shared twinMuzzleOffset convention)
      barrels.reverse();
    }
    weaponPivots.push(pivot);
    muzzles.push(barrels.map((b) => b.root.getObjectByName('muzzle') ?? b.root));
    weaponViews.push([mech, ...barrels]);
    barrelViews.push(barrels);
    modules[weaponSlot(i)] = pivot;
  }

  // Mirrored (scale −1) parts flip triangle winding: give them double-sided-safe culling.
  root.traverse((o) => {
    if (o instanceof THREE.Mesh) o.userData.robotModel = true;
  });

  // Effect anchors per module (local positions from module bounds).
  const fx: { slot: ModuleSlot; kind: FxKind; obj: THREE.Object3D }[] = [];
  const addFx = (slot: ModuleSlot, parent: THREE.Object3D, kinds: [FxKind, THREE.Vector3][]): void => {
    kinds.forEach(([k, p], j) => fx.push({ slot, kind: k, obj: fxAnchor(parent, k, `${slot}${j}`, p) }));
  };
  const enginePos = engine.root.position.clone();
  addFx('chassis', chassisPivot, [
    ['smoke', enginePos.clone().add(new THREE.Vector3(0, 0.3, -0.1))],
    ['spark', new THREE.Vector3(0.4, 0.55, 0.3)],
    ['fire', enginePos.clone().add(new THREE.Vector3(0, 0.15, 0))],
  ]);
  if (shell) addFx('body', shell.root, [
    ['smoke', new THREE.Vector3(-0.25, 1.05, -0.25)],
    ['spark', new THREE.Vector3(0.45, 0.7, 0.4)],
    ['fire', new THREE.Vector3(0.1, 0.9, 0.1)],
  ]);
  if (head) addFx('head', head.root, [
    ['smoke', new THREE.Vector3(0, 0.55, -0.1)],
    ['spark', new THREE.Vector3(0.2, 0.3, 0.25)],
  ]);
  for (let i = 0; i < MAX_WEAPONS; i++) {
    const p = weaponPivots[i];
    if (p)
      addFx(weaponSlot(i), p, [
        ['smoke', new THREE.Vector3(0, 0.15, -0.1)],
        ['spark', new THREE.Vector3(0, 0.05, 0.45)],
      ]);
  }

  const damage: Partial<Record<ModuleSlot, number>> = {};
  let wrecked = false;
  const applyMat = (slot: ModuleSlot, level: number): void => {
    for (const d of draws) d?.setSlotDamage(slot, level);
    // Work from the robot's own material (kept in userData), never from a temporary faded
    // clone the camera fade may have swapped in.
    for (const v of bySlot.get(slot) ?? []) {
      for (const m of v.meshes ?? []) {
        const base = (m.userData.robotMat ??= m.material) as THREE.Material;
        m.material = m.userData.robotMat = withDamage(base, level);
      }
    }
  };

  // faces where one part meets another in one plane flicker: the later part is moved a hair off
  // (render/flushPieces.ts); worked out once per set of parts, replayed on later builds
  {
    const parts = views.flatMap((v) => {
      const m = (v.levels?.length ? v.levels : v.meshes)?.[0];
      return m ? [{ mesh: m, node: v.root }] : [];
    });
    const key = partIds.join('|');
    const known = attachMoves.get(key);
    if (known) applyMoves(parts.map((p) => p.node), known);
    else attachMoves.set(key, separateAttached(root, parts, FLUSH_STEP / 2));
  }

  // robot height (bind pose) for the on-screen size
  root.updateMatrixWorld(true);
  const bindBox = new THREE.Box3().setFromObject(root);
  const height = bindBox.getSize(new THREE.Vector3()).y;
  // culling sphere of a merged draw: the robot in its bind pose plus room for arms, recoil and wrecks
  const mergedBounds = bindBox.getBoundingSphere(new THREE.Sphere());
  mergedBounds.radius += 0.6;
  const centre = new THREE.Vector3();
  let detail: DetailLevel = 'full';
  // Merged draws per detail level (parts/mergedDraw.ts), built on first use while drawMerged is on.
  let mergedOn = false;
  const draws: (MergedDraw | null | undefined)[] = [undefined, undefined, undefined];
  const levelMesh = (v: PartView, k: number): THREE.Mesh | undefined => {
    const lv = v.levels && v.levels.length ? v.levels : v.meshes;
    return lv?.[Math.min(k, lv.length - 1)];
  };
  const drawFor = (k: number): MergedDraw | null => {
    let d = draws[k];
    if (d === undefined) {
      const parts = [];
      for (const v of views) {
        const m = levelMesh(v, k);
        if (m) parts.push({ mesh: m, slot: slotOf.get(v)!, paint: colorsFor(l, slotOf.get(v)!, team).paint });
      }
      d = draws[k] = mergeRobotDraw(root, parts, robotMaterial({ paint: team, team, merged: true }), mergedBounds);
      // modules already lost stay out of it; damage looks carry over
      for (const [slot, m] of Object.entries(modules)) if (m && !m.visible) d?.setSlotVisible(slot, false);
      for (const slot of bySlot.keys()) {
        const lv = wrecked ? 3 : (damage[slot] ?? 0);
        if (lv) d?.setSlotDamage(slot, lv);
      }
    }
    return d;
  };
  const showDetail = (lv: DetailLevel): void => {
    detail = lv;
    const k = lv === 'full' ? 0 : lv === 'low' ? 1 : 2;
    const merged = mergedOn && !root.userData.fullDetail;
    for (const v of views) {
      const ms = v.levels;
      if (!ms || ms.length < 2) {
        for (const m of v.meshes ?? []) m.visible = !merged;
        continue;
      }
      const j = Math.min(k, ms.length - 1);
      ms.forEach((m, i) => (m.visible = !merged && i === j));
      // the shadow proxy follows: far geometry for a far robot, else the low geometry
      if (v.shadowProxy) v.shadowProxy.geometry = ms[Math.max(1, j)]!.geometry;
    }
    for (let i = 0; i < 3; i++) {
      const d = merged && i === k ? drawFor(i) : draws[i];
      if (d) d.mesh.visible = merged && i === k;
    }
    applyShadow();
  };

  // Shadow casters merged per detail level (shadows/robotShadow.ts): one draw call per shadow map
  // for the whole robot. Built on first use (battle robots), rebuilt when a module is lost.
  let shadowMode: ShadowDetail = 'full';
  let merged: (THREE.SkinnedMesh | null)[] | null = null;
  const moduleShown = (v: PartView): boolean => {
    for (let p: THREE.Object3D | null = v.root; p && p !== root; p = p.parent) if (!p.visible) return false;
    return true;
  };
  const buildMerged = (): (THREE.SkinnedMesh | null)[] => {
    const out: (THREE.SkinnedMesh | null)[] = [];
    for (let k = 0; k < 3; k++) {
      const ms: THREE.Mesh[] = [];
      for (const v of views) {
        if (!moduleShown(v)) continue;
        const lv = v.levels && v.levels.length ? v.levels : v.meshes;
        const m = lv?.[Math.min(k, lv.length - 1)];
        if (m) ms.push(m);
      }
      out.push(mergeRobotShadow(root, ms));
    }
    return out;
  };
  const disposeMerged = (): void => {
    for (const m of merged ?? []) {
      if (!m) continue;
      m.removeFromParent();
      m.geometry.dispose();
      m.skeleton.dispose();
    }
    merged = null;
  };
  function applyShadow(): void {
    const k = detail === 'full' ? 0 : detail === 'low' ? 1 : 2;
    const usesMerged = shadowMode !== 'full';
    if (usesMerged && !merged) merged = buildMerged();
    for (const v of views) {
      if (v.shadowProxy) v.shadowProxy.visible = false;
      for (const m of v.meshes ?? []) m.castShadow = !usesMerged;
    }
    for (const d of draws) if (d) d.mesh.castShadow = !usesMerged;
    (merged ?? []).forEach((m, i) => {
      if (!m) return;
      // near: what is drawn, seen by the near sun shadow only; proxy: low or far, far-robot map
      m.visible = usesMerged && i === (shadowMode === 'near' ? k : Math.max(1, k));
      m.layers.set(shadowMode === 'near' || shadowMode === 'near-low' ? NEAR_SHADOW_LAYER : SHADOW_PROXY_LAYER);
    });
  }

  let triangles = 0;
  let lowTriangles = 0;
  for (const v of views) {
    triangles += v.tris ?? 0;
    lowTriangles += v.lowTris ?? v.tris ?? 0;
  }

  let lastChassisYaw: number | null = null;
  let yawDelta = 0;
  let headYaw = 0;
  let headPitch = 0;
  let aimYawRel = 0;
  let aimPitch = 0;
  const kicks = new Array<number>(MAX_WEAPONS).fill(0);
  // per weapon mount: smoothed yaw / pitch (+ velocities) and the current targets
  const armYaw = new Array<number>(MAX_WEAPONS).fill(0);
  const armPitch = new Array<number>(MAX_WEAPONS).fill(0);
  const armYawV = new Array<number>(MAX_WEAPONS).fill(0);
  const armPitchV = new Array<number>(MAX_WEAPONS).fill(0);
  const armYawT = new Array<number>(MAX_WEAPONS).fill(0);
  const armPitchT = new Array<number>(MAX_WEAPONS).fill(0);
  let armInit = false;
  for (const w of weaponPivots) if (w) w.rotation.order = 'YXZ';
  const carryPos = new THREE.Vector3();

  return {
    root,
    chassisPivot,
    upperPivot,
    modules,
    devices: deviceRoots,
    arms: l.weapons.length,
    get triangles() {
      return triangles;
    },
    get lowTriangles() {
      return lowTriangles;
    },
    setPose(p) {
      if (lastChassisYaw !== null) {
        let d = p.chassisYaw - lastChassisYaw;
        d = Math.atan2(Math.sin(d), Math.cos(d));
        yawDelta += d;
      }
      lastChassisYaw = p.chassisYaw;
      chassisPivot.rotation.y = p.chassisYaw;
      upperMount.rotation.y = p.chassisYaw;
      upperPivot.rotation.y = p.upperYaw - p.chassisYaw;
      const ay = p.aimYaw ?? p.upperYaw;
      aimYawRel = Math.atan2(Math.sin(ay - p.upperYaw), Math.cos(ay - p.upperYaw));
      aimPitch = p.aimPitch;
      for (let i = 0; i < MAX_WEAPONS; i++) {
        const a = p.weaponAim?.[i];
        armYawT[i] = a ? THREE.MathUtils.clamp(a.yaw, -ARM_YAW_MAX, ARM_YAW_MAX) : 0;
        armPitchT[i] = a ? a.pitch : p.aimPitch;
        if (!armInit) {
          armYaw[i] = armYawT[i]!;
          armPitch[i] = armPitchT[i]!;
        }
      }
      armInit = true;
      // Three's rotation.x positive tilts +Z downward, so nose-up pitch is negative.
      if (!wrecked) weaponPivots.forEach((w, i) => w?.rotation.set(-armPitch[i]!, armYaw[i]!, 0));
    },
    setModuleVisible(slot, visible) {
      const m = modules[slot];
      if (m && slot !== 'chassis' && slot !== 'body' && m.visible !== visible) {
        m.visible = visible;
        for (const d of draws) d?.setSlotVisible(slot, visible);
        // a lost module leaves the merged shadow
        if (merged) {
          disposeMerged();
          applyShadow();
        }
      }
    },
    animate(a) {
      const turnRate = a.dt > 0 ? yawDelta / a.dt : 0;
      yawDelta = 0;
      const input: PartAnimInput = { ...a, turnRate: a.turnRate ?? turnRate };
      if (!wrecked) {
        const inWeapon = new Set<PartView>();
        weaponViews.forEach((ws, i) => {
          const st = a.weapons?.[i];
          const wi: PartAnimInput = st ? { ...input, firing: st.firing, spin: st.spin ?? input.spin } : input;
          for (const v of ws) {
            inWeapon.add(v);
            v.animate?.(wi);
          }
        });
        for (const v of views) if (!inWeapon.has(v)) v.animate?.(input);
      }
      const carry = frame.carry;
      if (carry && !wrecked) {
        carryPos.copy(carry.position).applyAxisAngle(THREE.Object3D.DEFAULT_UP, chassisPivot.rotation.y);
        upperMount.position.copy(bodyBase).add(carryPos);
        upperMount.rotation.x = carry.rotation.x;
        upperMount.rotation.z = carry.rotation.z;
      }
      if (!wrecked) {
        // Head: looks toward the aim (leads the slower upper body), nods with pitch, idles.
        const idle = Math.sin(a.time * 0.9) * 0.08 + Math.sin(a.time * 2.3) * 0.03;
        const k = 1 - Math.exp(-8 * a.dt);
        headYaw += (THREE.MathUtils.clamp(aimYawRel * 0.9, -0.7, 0.7) + idle - headYaw) * k;
        headPitch += (THREE.MathUtils.clamp(-aimPitch * 0.5, -0.35, 0.35) + Math.sin(a.time * 1.3) * 0.03 - headPitch) * k;
        head?.root.rotation.set(headPitch, headYaw, 0, 'YXZ');
        // Recoil on the weapon pivot (the barrel parts add their own kick).
        for (let i = 0; i < MAX_WEAPONS; i++) {
          const w = weaponPivots[i];
          if (!w) continue;
          kicks[i] = Math.max(0, kicks[i]! - a.dt * 6);
          const kk = kicks[i]! * kicks[i]!;
          // aim spring toward the crosshair angles (critically damped)
          const dt = Math.min(a.dt, 0.05);
          armYawV[i]! += (ARM_OMEGA * ARM_OMEGA * (armYawT[i]! - armYaw[i]!) - 2 * ARM_OMEGA * armYawV[i]!) * dt;
          armYaw[i]! += armYawV[i]! * dt;
          armPitchV[i]! += (ARM_OMEGA * ARM_OMEGA * (armPitchT[i]! - armPitch[i]!) - 2 * ARM_OMEGA * armPitchV[i]!) * dt;
          armPitch[i]! += armPitchV[i]! * dt;
          w.rotation.set(-armPitch[i]! - kk * 0.12, armYaw[i]!, 0);
          w.position.z = socketZ(i) - kk * 0.06;
        }
      }
    },
    get detailLevel() {
      return detail;
    },
    showDetailLevel(level) {
      showDetail(level);
    },
    drawMerged(on = true) {
      mergedOn = on;
      showDetail(detail);
    },
    keepFullDetail(on = true) {
      root.userData.fullDetail = on;
      if (on && detail !== 'full') showDetail('full');
    },
    setDetailFromView(camera, viewportHeight, pixelRatio) {
      if (root.userData.fullDetail) {
        if (detail !== 'full') showDetail('full');
        return;
      }
      root.getWorldPosition(centre);
      centre.y += height / 2;
      const d = Math.max(0.1, centre.distanceTo(camera.position));
      const px = (height / (2 * d * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) / camera.zoom)) * viewportHeight * pixelRatio;
      const h = DETAIL_HYSTERESIS;
      // the level each band asks for, with the current level kept inside the hysteresis margins
      const lo = (t: number): boolean => px < t * (1 - h);
      const hi = (t: number): boolean => px > t * (1 + h);
      let next = detail;
      if (hi(FULL_DETAIL_PX)) next = 'full';
      else if (lo(FAR_DETAIL_PX)) next = 'far';
      else if (detail === 'full' && lo(FULL_DETAIL_PX)) next = 'low';
      else if (detail === 'far' && hi(FAR_DETAIL_PX)) next = 'low';
      if (next !== detail) showDetail(next);
    },
    setShadowDetail(mode) {
      shadowMode = mode;
      applyShadow();
    },
    muzzleWorld(i, out = new THREE.Vector3(), j = 0) {
      const ms = muzzles[i] ?? [];
      const m = ms[Math.min(j, ms.length - 1)] ?? weaponPivots[i] ?? upperPivot;
      return m.getWorldPosition(out);
    },
    muzzleCount(i) {
      return muzzles[i]?.length ?? 0;
    },
    motionAnchors() {
      return frame.anchors ?? [];
    },
    fire(i) {
      if (!weaponPivots[i]) return;
      kicks[i] = 1;
      const bs = barrelViews[i] ?? [];
      // multi-barrel mechanisms alternate their barrels shot by shot
      const b = bs[shotCount[i]! % Math.max(1, bs.length)];
      shotCount[i]!++;
      for (const v of weaponViews[i] ?? []) if (!bs.includes(v) || v === b) v.fire?.();
    },
    setDamage(slot, level) {
      const lv = Math.max(0, Math.min(2, Math.round(level)));
      if ((damage[slot] ?? 0) === lv || wrecked) return;
      damage[slot] = lv;
      applyMat(slot, lv);
    },
    setWrecked(on) {
      if (wrecked === on) return;
      wrecked = on;
      for (const slot of bySlot.keys()) applyMat(slot, on ? 3 : (damage[slot] ?? 0));
      if (on) {
        upperMount.position.copy(bodyBase).add(new THREE.Vector3(0, -0.22, 0));
        upperMount.rotation.x = 0.28;
        upperMount.rotation.z = 0.16;
        chassisPivot.position.y = -0.12;
        chassisPivot.rotation.z = 0.1;
        head?.root.rotation.set(0.5, 0.35, 0.3, 'YXZ');
        weaponPivots.forEach((w, i) => {
          if (w) w.rotation.set(0.75 + (i % 2) * 0.25, 0, (i % 2 ? -1 : 1) * 0.15);
        });
      } else {
        upperMount.position.copy(bodyBase);
        upperMount.rotation.set(0, upperMount.rotation.y, 0);
        chassisPivot.position.y = 0;
        chassisPivot.rotation.z = 0;
        weaponPivots.forEach((w) => w?.rotation.set(0, 0, 0));
      }
    },
    emitters() {
      const out: DamageEmitter[] = [];
      for (const f of fx) {
        const m = modules[f.slot];
        if (!m || !m.visible) continue;
        const lv = wrecked ? 3 : (damage[f.slot] ?? 0);
        if (lv <= 0) continue;
        if (f.kind === 'spark' && lv >= 1 && lv < 3) out.push({ slot: f.slot, kind: 'spark', obj: f.obj, intensity: lv === 1 ? 0.5 : 1 });
        else if (f.kind === 'smoke' && lv >= 2) out.push({ slot: f.slot, kind: 'smoke', obj: f.obj, intensity: lv === 3 ? 1 : 0.6 });
        else if (f.kind === 'fire' && lv >= 3) out.push({ slot: f.slot, kind: 'fire', obj: f.obj, intensity: 0.8 });
      }
      return out;
    },
    buildDebris(slot) {
      const m = modules[slot];
      if (!m) return null;
      const g = new THREE.Group();
      const c = colorsFor(l, slot, team);
      const burn = (v: PartView): void => {
        for (const mesh of v.meshes ?? []) mesh.material = withDamage(robotMaterial({ paint: c.paint, team: c.team }), 2);
      };
      if (slot === 'head' && l.head) {
        const v = buildPart(l.head, c);
        burn(v);
        g.add(v.root);
      } else if (slot.startsWith('weapon')) {
        const i = Number(slot.slice(6));
        const spec = l.weapons[i];
        if (!spec) return null;
        const mech = buildPart(spec.mechanism, c);
        const barrels = mountBarrels(mech, spec.barrels, (id) => buildPart(id, c));
        if (SOCKETS.weapons[i]![0] < 0) mech.root.scale.x = -1;
        burn(mech);
        barrels.forEach(burn);
        g.add(mech.root);
      } else return null;
      m.updateWorldMatrix(true, false);
      m.matrixWorld.decompose(g.position, g.quaternion, g.scale);
      return g;
    },
    dispose() {
      // Geometry is shared per part id (built once) and materials are shared per paint; only the
      // merged shadow casters and merged draws are this robot's own.
      disposeMerged();
      for (let i = 0; i < 3; i++) {
        draws[i]?.dispose();
        draws[i] = undefined;
      }
    },
  };
}

/**
 * Barrels onto a mechanism: one at socket_barrel, or one per socket_barrel0..N-1 when the
 * mechanism has several (Twin). A Twin given a single barrel id mounts that barrel twice.
 */
function mountBarrels(mech: PartView, ids: readonly string[], build: (id: string) => PartView): PartView[] {
  const multi: string[] = [];
  for (let j = 0; mech.root.getObjectByName(`socket_barrel${j}`); j++) multi.push(`socket_barrel${j}`);
  const sockets = multi.length ? multi : ['socket_barrel'];
  return sockets.map((s, j) => {
    const b = build(ids[j] ?? ids[0]!);
    at(mech.root, b, s, SOCKETS.barrel);
    return b;
  });
}

function socketZ(i: number): number {
  return SOCKETS.weapons[i]?.[2] ?? 0;
}
