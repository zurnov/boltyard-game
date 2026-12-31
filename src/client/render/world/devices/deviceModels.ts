// Deployed device models (turrets, mines, the bulkhead), built with the robots' part kit
// (parts/kit.ts) so they look like the same family of parts: rounded shapes, baked AO, chipped
// paint, the robot material with team colour and damage levels. Each model is ONE skinned mesh
// (one draw call per pass, one shadow caster) whose bones carry the moving pieces; the bulkhead
// adds its hex energy panel (own shader) as a second draw.
//
// Turrets reuse the robot barrel of their weapon family (Pal: `hammer` rotary, Torch: `furnace`
// flamer, Lob: `volley` rocket pod) embedded on the pitch bone, its bore through the pivot, so the
// drawn muzzle lies on the sim's shot line (turretAim.ts, tests/turretAim.test.ts).
//
// Bones / named nodes the view (deviceView.ts) drives:
//   turret  leg0..2 (fold out), yaw (turntable), pitch (head), kick (recoil), spin (rotary);
//           `muzzle` (the barrel's tip socket) is not driven: tests check it against turretAim
//   mine    no bones: `body` (the model) sinks while arming, `setLamp` swaps the lit / dark build
//   bulkhead no bones: `body` rises; panel (the energy panel mesh, grows on deploy)
// Turrets upload their skeleton only on frames after `touch()`: at rest they cost no upload.
//
// Detail: full / low / far geometry by camera distance (DEVICE_DETAIL_DISTANCE); the shadow is the
// far geometry on the near-shadow layer (mines cast none). At normal play distance a device draws
// its far level, which costs about what the old loose-mesh devices did.

import * as THREE from 'three';
import type { Team } from '../../../../shared/types';
import { getDevice, isPart } from '../../../../shared/catalog';
import { buildLevel, Kit, M, instantiate, NEAR_SHADOW_LAYER, type MatSpec, type V3 } from '../../parts/kit';
import '../../parts/barrels';
import { TEAM_COLORS } from '../../robotModel';
import { bulkheadPanel } from '../objects';
import { TURRET_MOUNTS, type TurretVariant } from './turretAim';

export interface DeviceModel {
  /** Place at the device's floor point, turn with its yaw (turrets turn their `yaw` bone instead). */
  root: THREE.Group;
  /** The merged kit mesh at full detail (one draw call). */
  mesh: THREE.Mesh;
  /** Full, low and far meshes (one visible at a time). */
  meshes: THREE.Mesh[];
  /** Shadow-only twin (far geometry, near-shadow layer); null for mines (flat, sunk into the floor). */
  shadow: THREE.Mesh | null;
  /** Pick the detail level from the camera distance (m). */
  setDetail(distance: number): void;
  bones: Map<string, THREE.Bone>;
  /** The model inside `root` (all detail levels): mines sink it, the bulkhead raises it. */
  body: THREE.Object3D;
  /** Bulkhead energy panel (its own shader), else null. */
  panel: THREE.Mesh | null;
  /** Triangles drawn per pass at full detail. */
  tris: number;
  /**
   * Turrets: the skeleton is uploaded to the GPU only on frames after `touch()` (a bone moved or
   * the model moved); at rest a turret uploads nothing. No-op for plain meshes.
   */
  touch(): void;
  /** Mines: lamp lit or dark, by swapping between two shared geometries (nothing uploaded). */
  setLamp?: (on: boolean) => void;
}

/** Equipment enamel per device (the team colour rides on the yoke, bands and lamps). */
const DEVICE_PAINT: Record<string, string> = { pal: '#ddd0b2', torch: '#e3a33a', lob: '#7f8c46', default: '#ddd0b2' };
const Z = Math.PI / 2;
const TAU = Math.PI * 2;

// ------------------------------------------------------------------ turrets

/** Leg hinge radius / height on the base and the foot's reach when unfolded (m). */
export const TURRET_LEGS = { count: 3, hinge: 0.26, hingeY: 0.13, reach: 0.64 };
/** Bearing (rad, from +x toward +z) of turret leg `i`. */
export const turretLegAngle = (i: number): number => (i / TURRET_LEGS.count) * TAU + Math.PI / 6;

export interface TurretLook {
  barrel: string;
  /** Barrel origin on the pitch bone (z ahead of the pivot) and its scale. */
  barrelZ: number;
  barrelScale: number;
  /** Turntable height (yaw bone). */
  yawY: number;
  /** Half the gap between the yoke cheeks. */
  cheekX: number;
  /** A telescoping mast (sleeve + piston) instead of a plain post. */
  telescope: boolean;
  /** Motion (deviceView.ts): how far the head rises out of the mast while deploying, recoil length (m). */
  rise: number;
  kick: number;
}

/** Per turret variant: adding a variant is one entry here plus its mount in turretAim.ts. */
export const TURRET_LOOK: Record<TurretVariant, TurretLook> = {
  pal: { barrel: 'hammer', barrelZ: 0.16, barrelScale: 1, yawY: 0.6, cheekX: 0.2, telescope: false, rise: 0.28, kick: 0.035 },
  torch: { barrel: 'furnace', barrelZ: 0.16, barrelScale: 1, yawY: 0.6, cheekX: 0.2, telescope: false, rise: 0.28, kick: 0.02 },
  lob: { barrel: 'volley', barrelZ: -0.08, barrelScale: 1.15, yawY: 1.28, cheekX: 0.26, telescope: true, rise: 0.5, kick: 0.06 },
};
const LOOK = TURRET_LOOK;

function turretBase(k: Kit, l: TurretLook): void {
  // squat drop-foot: dark drum, hazard band, a steel deck
  k.can(M.dark, 0.36, 0.32, 0.15, [0, 0.075, 0], undefined, 24, 0.035);
  k.can(M.hazard, 0.352, 0.338, 0.05, [0, 0.085, 0], undefined, 24, 0.008);
  k.can(M.iron, 0.29, 0.27, 0.05, [0, 0.172, 0], undefined, 22, 0.015);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * TAU + 0.26;
    k.bolt(M.steel, 0.016, [Math.cos(a) * 0.235, 0.198, Math.sin(a) * 0.235], [0, 1, 0]);
  }
  // fold-out legs, each on its own hinge bone
  const L = TURRET_LEGS;
  for (let i = 0; i < L.count; i++) {
    const a = turretLegAngle(i);
    const c = Math.cos(a);
    const s = Math.sin(a);
    const hinge: V3 = [c * L.hinge, L.hingeY, s * L.hinge];
    k.bone(`leg${i}`, hinge);
    k.on(`leg${i}`, () => {
      const foot: V3 = [c * L.reach, 0.04, s * L.reach];
      k.can(M.iron, 0.045, 0.045, 0.07, hinge, [0, -a, Z], 12, 0.01);
      k.limb(M.iron, [c * (L.hinge + 0.02), L.hingeY, s * (L.hinge + 0.02)], [c * (L.reach - 0.04), 0.07, s * (L.reach - 0.04)], 0.042);
      k.rbox(M.paint, [0.05, 0.035, 0.2], [c * (L.hinge + L.reach) * 0.5, (L.hingeY + 0.07) / 2 + 0.04, s * (L.hinge + L.reach) * 0.5], [0, -a + Math.PI / 2, 0], 0.012, 1);
      k.can(M.dark, 0.075, 0.09, 0.05, foot, undefined, 14, 0.015);
      k.can(M.team, 0.05, 0.05, 0.02, [foot[0], 0.072, foot[2]], undefined, 12, 0.006);
    });
  }
  // mast up to the turntable (the Lob's telescopes: a sleeve here, the piston rides the yaw bone and
  // slides down into it when stowed), a power cell on the back
  if (l.telescope) {
    k.can(M.paintPanel, 0.18, 0.15, 0.8, [0, 0.58, 0], undefined, 20, 0.04);
    k.can(M.team, 0.158, 0.158, 0.06, [0, 0.9, 0], undefined, 20, 0.012);
    k.can(M.dark, 0.13, 0.13, 0.06, [0, 0.98, 0], undefined, 18, 0.02);
  } else k.can(M.steel, 0.085, 0.095, l.yawY - 0.2, [0, (l.yawY + 0.2) / 2, 0], undefined, 16, 0.01);
  k.rbox(M.olive, [0.2, 0.17, 0.13], [0, 0.31, -0.2], undefined, 0.03);
  k.rbox(M.dark, [0.21, 0.035, 0.14], [0, 0.35, -0.2], undefined, 0.01, 1);
  k.decal('bolt', M.ink, [0, 0.29, -0.268], 0.08, [0, Math.PI, 0]);
  k.cable(M.rubber, [0.06, 0.38, -0.16], [0.06, l.yawY - 0.12, -0.07], 0.016, 0.03);
}

function turretYoke(k: Kit, l: TurretLook, pivotY: number): void {
  const y = l.yawY;
  // turntable with the team band
  k.can(M.dark, 0.23, 0.25, 0.08, [0, y, 0], undefined, 24, 0.02);
  k.can(M.team, 0.255, 0.255, 0.045, [0, y + 0.005, 0], undefined, 24, 0.01);
  k.can(M.iron, 0.2, 0.22, 0.04, [0, y + 0.06, 0], undefined, 22, 0.012);
  // yoke cheeks up to the trunnions at the pivot
  const h = pivotY + 0.07 - (y + 0.06);
  k.sym((s) => {
    k.rbox(M.team, [0.055, h, 0.25], [s * l.cheekX, y + 0.06 + h / 2, 0], undefined, 0.024);
    k.decal('chevron', M.ink, [s * (l.cheekX + 0.029), y + 0.06 + h * 0.4, 0], 0.1, [0, s * Z, 0]);
    k.can(M.iron, 0.065, 0.065, 0.04, [s * (l.cheekX + 0.035), pivotY, 0], [0, 0, Z], 16, 0.012);
    k.bolt(M.steel, 0.018, [s * (l.cheekX + 0.058), pivotY, 0], [s, 0, 0]);
  });
}

/** The armoured receiver behind the barrel (on the pitch bone). */
function receiver(k: Kit, pivotY: number, w: number, number: number): void {
  k.rbox(M.paintPanel, [w, 0.28, 0.42], [0, pivotY + 0.02, -0.05], undefined, 0.06);
  k.rbox(M.team, [w + 0.006, 0.285, 0.06], [0, pivotY + 0.02, -0.17], undefined, 0.02, 1);
  k.grille(M.dark, M.iron, w * 0.72, 0.17, 4, [0, pivotY + 0.02, -0.262], [0, Math.PI, 0]);
  k.lamp(M.iron, M.teamGlow, 0.03, [w * 0.3, pivotY + 0.1, 0.165]);
  k.number(number, M.inkDark, [0, pivotY + 0.161, -0.02], 0.07, [-Z, 0, 0]);
}

function buildTurret(variant: TurretVariant): Kit {
  const k = new Kit();
  const l = LOOK[variant];
  const pivotY = TURRET_MOUNTS[variant].pivotY;
  turretBase(k, l);
  k.bone('yaw', [0, l.yawY, 0]);
  k.on('yaw', () => {
    turretYoke(k, l, pivotY);
    if (l.telescope) {
      // the mast's piston, down into the sleeve below the turntable
      k.can(M.steel, 0.105, 0.105, l.yawY - 0.5, [0, (l.yawY + 0.5) / 2, 0], undefined, 18, 0.01);
      // two spare rockets racked behind the yoke (the carried Lob pod's olive rounds)
      k.rbox(M.dark, [0.3, 0.05, 0.12], [0, l.yawY + 0.12, -0.24], undefined, 0.015);
      k.sym((s) => {
        k.canZ(M.olive, 0.045, 0.045, 0.3, [s * 0.075, l.yawY + 0.19, -0.24], 12, 0.012);
        k.dome(M.red, 0.045, [s * 0.075, l.yawY + 0.19, -0.09], [Z, 0, 0], [1, 0.8, 1], 10);
      });
    }
  });
  k.bone('pitch', [0, pivotY, 0], 'yaw');
  k.on('pitch', () => {
    if (variant === 'lob') {
      // pod cradle: a counterweight box behind the pivot
      k.rbox(M.paintPanel, [0.32, 0.24, 0.26], [0, pivotY - 0.02, -0.16], undefined, 0.05);
      k.rbox(M.team, [0.326, 0.245, 0.05], [0, pivotY - 0.02, -0.22], undefined, 0.015, 1);
      k.lamp(M.iron, M.teamGlow, 0.028, [0.1, pivotY + 0.04, -0.03]);
      k.number(11, M.inkDark, [0, pivotY + 0.101, -0.17], 0.065, [-Z, 0, 0]);
    } else if (variant === 'torch') {
      receiver(k, pivotY, 0.31, 9);
      // the carried Torch pod's red fuel tank, riding on top
      k.canZ(M.red, 0.075, 0.075, 0.34, [0, pivotY + 0.23, -0.08], 16, 0.05);
      k.can(M.hazard, 0.077, 0.077, 0.05, [0, pivotY + 0.23, -0.08], [Z, 0, 0], 16, 0.01);
      k.sym((s) => k.rbox(M.dark, [0.025, 0.08, 0.04], [s * 0.06, pivotY + 0.18, -0.08], undefined, 0.008, 1));
      k.tube(M.rubber, [[0, pivotY + 0.23, 0.09], [0, pivotY + 0.21, 0.17], [0, pivotY + 0.12, 0.2]], 0.018, 10);
    } else {
      receiver(k, pivotY, 0.31, 8);
      // ammo feed chute from the receiver into the drum
      k.rbox(M.dark, [0.09, 0.05, 0.16], [0.13, pivotY - 0.02, 0.1], [0, 0.4, 0], 0.012, 1);
    }
    k.embed(l.barrel, 'pitch', [0, pivotY, l.barrelZ], undefined, l.barrelScale);
  });
  return k;
}

// ------------------------------------------------------------------ mines

/** The drain mine's charge light: a soft cyan, not a bloom-white glow. */
const DRAIN_GLOW: MatSpec = { color: 0x6fd8ff, glow: 0.55, rough: 0.3 };

/**
 * A mine: one plain mesh (no skeleton: it only sinks, a transform on the model, and blinks its
 * lamp, a swap between the lit and the dark build of the same mine).
 */
function buildMine(effect: string, lit: boolean): Kit {
  const k = new Kit();
  {
    // squat casing with a team band and a team deck ring (the team reads from above at any detail
    // level, as the old all-team top did); the effect reads from the cap's shape, never a team-like colour
    k.can(M.dark, 0.44, 0.38, 0.12, [0, 0.06, 0], undefined, 18, 0.035);
    k.can(M.team, 0.425, 0.405, 0.04, [0, 0.055, 0], undefined, 18, 0.008);
    k.can(M.team, 0.36, 0.3, 0.04, [0, 0.135, 0], undefined, 16, 0.012);
    if (effect === 'drain') {
      // battery-sucker: cream cap with glowing coils and a copper prong
      k.can(M.cream, 0.24, 0.2, 0.07, [0, 0.185, 0], undefined, 20, 0.02);
      for (let i = 0; i < 2; i++) {
        k.torus(M.copper, 0.17 - i * 0.06, 0.018, [0, 0.215 + i * 0.035, 0], undefined, 20);
        k.torus(DRAIN_GLOW, 0.17 - i * 0.06, 0.008, [0, 0.232 + i * 0.035, 0], undefined, 20);
      }
      k.can(M.copper, 0.03, 0.018, 0.14, [0, 0.29, 0], undefined, 10, 0.006);
      k.sphere(DRAIN_GLOW, 0.028, [0, 0.365, 0], 1, 10);
    } else if (effect === 'tar') {
      // tar pot: a black blob under a hazard collar, dripping
      k.can(M.hazard, 0.25, 0.24, 0.05, [0, 0.175, 0], undefined, 20, 0.01);
      k.dome(M.black, 0.22, [0, 0.19, 0], undefined, [1, 0.62, 1], 18);
      k.sphere(M.black, 0.045, [0.13, 0.25, 0.06], [1, 0.7, 1], 10);
      k.sphere(M.black, 0.035, [-0.14, 0.18, 0.12], [1, 1.5, 1], 8);
      k.sphere(M.black, 0.03, [0.04, 0.17, -0.2], [1, 1.6, 1], 8);
    } else {
      // clamp mine: mustard pressure dome, red trigger, steel jaws around the rim
      k.dome(M.mustard, 0.24, [0, 0.15, 0], undefined, [1, 0.5, 1], 16);
      k.can(M.red, 0.065, 0.055, 0.05, [0, 0.275, 0], undefined, 14, 0.012);
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * TAU;
        k.rbox(M.steel, [0.05, 0.1, 0.04], [Math.cos(a) * 0.36, 0.16, Math.sin(a) * 0.36], [0, -a, -0.5], 0.012, 1);
      }
    }
  }
  // the team lamp (glows when lit; a glow piece, so every detail level keeps it)
  k.can(M.iron, 0.04, 0.034, 0.03, [0.31, 0.15, 0], undefined, 10, 0.008);
  k.dome(lit ? M.teamGlow : { ...M.teamGlow, glow: 0 }, 0.028, [0.31, 0.163, 0], undefined, 1, 10);
  return k;
}

// ------------------------------------------------------------------ bulkhead

function buildBulkheadFrame(width: number, height: number): Kit {
  const k = new Kit();
  const W = width / 2;
  k.sym((s) => {
    // emitter posts: enamel columns, a team-glow emitter strip facing the panel, a hazard foot
    k.rbox(M.paintPanel, [0.3, height + 0.3, 0.44], [s * W, (height + 0.3) / 2, 0], undefined, 0.06);
    k.rbox(M.hazard, [0.31, 0.24, 0.45], [s * W, 0.14, 0], undefined, 0.03);
    k.rbox(M.dark, [0.07, height * 0.84, 0.2], [s * (W - 0.15), height / 2 + 0.12, 0], undefined, 0.02);
    k.rbox(M.teamGlow, [0.03, height * 0.8, 0.12], [s * (W - 0.18), height / 2 + 0.12, 0], undefined, 0.01, 1);
    k.can(M.dark, 0.13, 0.15, 0.08, [s * W, height + 0.34, 0], undefined, 16, 0.02);
    k.sphere(M.teamGlow, 0.07, [s * W, height + 0.4, 0], [1, 0.7, 1], 12);
    k.grille(M.dark, M.iron, 0.2, 0.32, 4, [s * W, height * 0.55, 0.225]);
    k.grille(M.dark, M.iron, 0.2, 0.32, 4, [s * W, height * 0.55, -0.225], [0, Math.PI, 0]);
  });
  // sill
  k.rbox(M.dark, [width - 0.2, 0.14, 0.42], [0, 0.07, 0], undefined, 0.04);
  k.rbox(M.team, [width - 0.22, 0.03, 0.43], [0, 0.12, 0], undefined, 0.01, 1);
  return k;
}

// ------------------------------------------------------------------ entry point

type Template = ReturnType<Kit['build']>;
const kits = new Map<string, Template[]>();

/** Full, low and far geometry of a device (the robots' kit levels: small pieces drop, fewer segments). */
function templates(key: string, make: () => Kit): Template[] {
  let t = kits.get(key);
  if (!t) {
    const full = buildLevel(make);
    t = [full, buildLevel(make, true, full), buildLevel(make, 'far', full)];
    kits.set(key, t);
  }
  return t;
}

/** Camera distance (m) beyond which a device shows its low, then its far geometry (±10% hysteresis). */
export const DEVICE_DETAIL_DISTANCE = { low: 6, far: 11 };

/** The deployed model of device `id` for `team`, or null for self-effect devices (ping, veil). */
export function buildDeviceModel(id: string, team: Team): DeviceModel | null {
  if (!isPart(id, 'device')) return null;
  const p = getDevice(id).params;
  let levels: Template[];
  if (p.kind === 'turret') levels = templates(id, () => buildTurret(p.variant));
  else if (p.kind === 'mine') levels = templates(id, () => buildMine(p.effect, true));
  else if (p.kind === 'bulkhead') levels = templates(`${id}|${p.width}x${p.height}`, () => buildBulkheadFrame(p.width, p.height));
  else return null;
  const t = levels[0]!;
  const inst = instantiate(t, { paint: new THREE.Color(DEVICE_PAINT[id] ?? DEVICE_PAINT.default!), team: new THREE.Color(TEAM_COLORS[team]) }, levels[1], levels[2]);
  // the shadow: the far geometry (big shapes, ~12% of the triangles) on the near-shadow layer (drawn
  // by the near sun map only, as a robot's merged shadow is). Mines cast none: 0.2 m tall and
  // screwed into the floor, their shadow is a sliver under the casing (a draw call for nothing).
  if (inst.shadowProxy) inst.shadowProxy.removeFromParent();
  for (const m of inst.meshes) m.castShadow = false;
  let shadow: THREE.Mesh | null = null;
  if (p.kind !== 'mine') {
    if (inst.mesh instanceof THREE.SkinnedMesh) {
      const sm = new THREE.SkinnedMesh(levels[2]!.geometry, inst.mesh.material);
      sm.bind(inst.mesh.skeleton, inst.mesh.bindMatrix);
      shadow = sm;
    } else shadow = new THREE.Mesh(levels[2]!.geometry, inst.mesh.material);
    shadow.name = 'device-shadow';
    shadow.castShadow = true;
    shadow.receiveShadow = false;
    shadow.userData.robotPart = true;
    shadow.layers.set(NEAR_SHADOW_LAYER);
    inst.root.add(shadow);
  }
  let shown = 0;
  const setDetail = (distance: number): void => {
    const D = DEVICE_DETAIL_DISTANCE;
    const h = (level: number, edge: number): number => (shown > level ? edge * 0.9 : edge * 1.1);
    const want = distance > h(1, D.far) ? 2 : distance > h(0, D.low) ? 1 : 0;
    if (want === shown) return;
    shown = want;
    inst.meshes.forEach((m, i) => (m.visible = i === want));
  };
  const root = new THREE.Group();
  root.name = `device-${id}`;
  root.add(inst.root);
  let panel: THREE.Mesh | null = null;
  let tris = t.tris;
  if (p.kind === 'bulkhead') {
    panel = bulkheadPanel(p.width, p.height, team);
    panel.name = 'device-panel';
    root.add(panel);
    tris += 2;
  }
  // turrets: upload the skeleton only when the view says a bone (or the model) moved
  let touch = (): void => {};
  if (inst.mesh instanceof THREE.SkinnedMesh) {
    const sk = inst.mesh.skeleton;
    const upload = sk.update.bind(sk);
    let dirty = true;
    sk.update = (): void => {
      if (!dirty) return;
      dirty = false;
      upload();
    };
    touch = () => {
      dirty = true;
    };
  }
  // mines: the dark-lamp build of the same mine, swapped in geometry by geometry
  let setLamp: ((on: boolean) => void) | undefined;
  if (p.kind === 'mine') {
    const dark = templates(`${id}|dark`, () => buildMine(p.effect, false));
    let lit = true;
    setLamp = (on) => {
      if (on === lit) return;
      lit = on;
      inst.meshes.forEach((m, i) => (m.geometry = (on ? levels[i] : dark[i])!.geometry));
    };
  }
  return { root, mesh: inst.mesh, meshes: inst.meshes, shadow, bones: inst.bones, body: inst.root, panel, tris, setDetail, touch, setLamp };
}

