// Content pack 1 frames (§2.6b). Same conventions as frames.ts: origin = ground point,
// socket_body / socket_engine, `carry` for the upper body, plus motion effect anchors
// (PartView.anchors: userData.fx = 'dust' | 'thrust' | 'exhaust', userData.intensity 0..1).
//
//   crawler  L tracker — a stubby bathtub tank: narrow shrouded tracks, rubber bumper, jerrycan
//   skimmer  M hover   — an airboat: long oval skirt, a ducted pusher prop and twin rudders
//   roller   H wheeler — a steamroller: steered front drum, giant lugged tractor wheels, stack
//   raft     H hover   — a landing barge: wide pleated skirt, bow ramp, corner lift fans, rails

import * as THREE from 'three';
import { SOCKETS } from '../../../shared/robotLayout';
import { Kit, M, approach, definePart, type RigContext, type V3 } from './kit';
import { registerPartBuilder, type PartAnimInput } from './registry';
import * as S from './shapes';
import {
  engineDeck,
  hub,
  sockets,
  torusArc,
  trackRig,
  trackUnit,
  turretRing,
  wheelBones,
  wheelRig,
  type TrackSpec,
  type WheelSpec,
} from './frames';

void SOCKETS;
const Z = Math.PI / 2;

type FxKind = 'dust' | 'thrust' | 'exhaust';

/** A motion effect anchor on a bone (or the part root). */
function anchor(ctx: RigContext, kind: FxKind, pos: V3, bone?: string): THREE.Object3D {
  const o = new THREE.Object3D();
  o.name = `fx_${kind}`;
  o.userData.fx = kind;
  o.userData.intensity = 0;
  const parent = bone ? ctx.bone(bone) : ctx.root;
  const origin = bone ? ctx.template.bones.find((b) => b.name === bone)!.pos : new THREE.Vector3();
  o.position.set(pos[0] - origin.x, pos[1] - origin.y, pos[2] - origin.z);
  parent.add(o);
  (ctx.view.anchors ??= []).push(o);
  return o;
}

/** Wrap a rig so its anchors' intensity follows ground speed (dust) / a throttle value. */
function withAnchors(
  rig: (ctx: RigContext) => ((a: PartAnimInput) => void) | void,
  place: (ctx: RigContext) => { o: THREE.Object3D; idle: number; perMs: number }[],
) {
  return (ctx: RigContext) => {
    const inner = rig(ctx);
    const list = place(ctx);
    let v = 0;
    return (a: PartAnimInput) => {
      inner?.(a);
      v = approach(v, Math.hypot(a.localVel[0], a.localVel[1]) + Math.abs(a.turnRate ?? 0) * 0.8, 5, a.dt);
      for (const it of list) it.o.userData.intensity = Math.min(1, it.idle + v * it.perMs);
    };
  };
}

// ------------------------------------------------------------------ crawler

const CRAWLER_T: TrackSpec[] = [
  { x: 0.56, width: 0.3, len: 1.1, R: 0.24, links: 20, roadWheels: 2 },
  { x: -0.56, width: 0.3, len: 1.1, R: 0.24, links: 20, roadWheels: 2 },
];

registerPartBuilder(
  'crawler',
  definePart(
    'crawler',
    (k) => {
      sockets(k);
      CRAWLER_T.forEach((t, i) => trackUnit(k, t, Math.sign(t.x), i, false));
      // Bathtub hull: deep rounded tub with a rolled lip
      k.rbox(M.paintPanel, [0.78, 0.44, 1.5], [0, 0.5, 0], undefined, 0.2);
      k.rbox(M.team, [0.82, 0.07, 1.54], [0, 0.69, 0], undefined, 0.035);
      k.rbox(M.dark, [0.6, 0.08, 1.3], [0, 0.29, 0], undefined, 0.03);
      // track shrouds: side skirts with round inspection ports (reads tougher than grinder's fenders)
      k.sym((s) => {
        k.rbox(M.paint, [0.05, 0.26, 1.42], [s * 0.735, 0.4, 0], undefined, 0.025);
        for (const z of S.quality.far ? [] : [-0.36, 0.36]) {
          k.ring(M.iron, 0.085, 0.055, 0.03, [s * 0.765, 0.38, z], [0, 0, Z], 14);
          k.can(M.dark, 0.056, 0.056, 0.02, [s * 0.76, 0.38, z], [0, 0, Z], 12);
        }
        k.rivets(M.steel, [s * 0.765, 0.5, -0.6], [s * 0.765, 0.5, 0.6], 6, 0.014, [s, 0, 0]);
        k.decal('d2', M.inkTeam, [s * 0.763, 0.38, 0.0], 0.16, [0, s * Z, 0]);
      });
      // rubber bumper roll + ram plate on the nose
      k.capsule(M.rubber, 0.08, 0.62, [0, 0.36, 0.8], [0, 0, Z]);
      k.plate(M.hazard, 0.6, 0.16, 0.04, [0, 0.52, 0.76], [-0.35, 0, 0], 0.05);
      k.sym((s) => k.bolt(M.steel, 0.02, [s * 0.22, 0.52, 0.79], [0, 0.35, 1]));
      // eyebrow lamps (the crawler's "face")
      k.sym((s) => {
        if (!S.quality.far) k.rbox(M.dark, [0.2, 0.05, 0.12], [s * 0.2, 0.72, 0.7], [0.25, 0, 0], 0.02);
        k.lamp(M.chrome, M.warmGlow, 0.06, [s * 0.2, 0.64, 0.76], [-0.15, 0, 0]);
      });
      // toolbox on the left, spare road wheel on the back, jerrycan on the right
      k.rbox(M.red, [0.16, 0.12, 0.34], [0.26, 0.78, 0.36], undefined, 0.025);
      k.rod(M.dark, [0.26, 0.85, 0.26], [0.26, 0.85, 0.46], 0.012);
      k.rbox(M.olive, [0.12, 0.2, 0.16], [-0.27, 0.82, 0.38], undefined, 0.03);
      k.rbox(M.dark, [0.04, 0.04, 0.1], [-0.27, 0.94, 0.38], undefined, 0.01);
      if (!S.quality.far) {
        k.canX(M.rubber, 0.13, 0.08, [0, 0.52, -0.8], 16);
        k.canX(M.steel, 0.07, 0.09, [0, 0.52, -0.8], 12);
      }
      // exhaust chimney with a flapping rain cap
      k.can(M.iron, 0.035, 0.035, 0.28, [-0.3, 0.86, -0.38], undefined, 10);
      k.bone('cap', [-0.3, 1.0, -0.38], 'root', { k: 140, damp: 6, gain: 0.05, max: 0.6 });
      k.on('cap', () => k.dome(M.dark, 0.05, [-0.3, 1.01, -0.36], [0.4, 0, 0], [1, 0.5, 1.2], 10));
      // pedestal up to the slewing ring
      k.can(M.dark, 0.3, 0.34, 0.1, [0, 0.76, 0.06], undefined, 18);
      k.can(M.iron, 0.22, 0.26, 0.2, [0, 0.9, 0.06], undefined, 16);
      engineDeck(k, 0.56, 0.74);
      turretRing(k, 0.32);
    },
    withAnchors(trackRig(CRAWLER_T), (ctx) => [
      { o: anchor(ctx, 'dust', [0.56, 0.05, -0.75]), idle: 0, perMs: 0.12 },
      { o: anchor(ctx, 'dust', [-0.56, 0.05, -0.75]), idle: 0, perMs: 0.12 },
      { o: anchor(ctx, 'exhaust', [-0.3, 1.05, -0.38]), idle: 0.25, perMs: 0.06 },
    ]),
  ),
);

// ------------------------------------------------------------------ hover rig (skimmer, raft)

interface HoverRig {
  /** Fans spinning around their local axis ('y' lift fans, 'z' pusher props). */
  fans: { bone: string; axis: 'y' | 'z'; idle: number; gain: number }[];
  /** Thruster flame bones scaled with throttle. */
  flames: string[];
  /** Rudder bones yawing with the turn rate. */
  rudders: string[];
  bob: number;
  tilt: number;
}

function hoverRig(o: HoverRig) {
  return (ctx: RigContext) => {
    const carry = new THREE.Object3D();
    ctx.view.carry = carry;
    const float = ctx.bone('float');
    const fans = o.fans.map((f) => ({ ...f, b: ctx.bone(f.bone) }));
    const flames = o.flames.map((n) => ctx.bone(n));
    const rudders = o.rudders.map((n) => ctx.bone(n));
    let tx = 0;
    let tz = 0;
    let throttle = 0;
    let rud = 0;
    return (a: PartAnimInput) => {
      const bob = (Math.sin(a.time * 2.2) * 0.8 + Math.sin(a.time * 3.7) * 0.25) * o.bob;
      tx = approach(tx, THREE.MathUtils.clamp(a.localVel[1] * o.tilt, -0.14, 0.14), 3, a.dt);
      tz = approach(tz, THREE.MathUtils.clamp(-a.localVel[0] * o.tilt - (a.turnRate ?? 0) * 0.035, -0.14, 0.14), 3, a.dt);
      float.position.y = float.userData.rest.y + bob;
      float.rotation.set(tx, 0, tz);
      const v = Math.hypot(a.localVel[0], a.localVel[1]);
      throttle = approach(throttle, Math.min(1, v / 7 + Math.abs(a.turnRate ?? 0) * 0.2), 4, a.dt);
      for (const f of fans) {
        const w = a.dt * (f.idle + throttle * f.gain);
        if (f.axis === 'y') f.b.rotation.y += w;
        else f.b.rotation.z += w;
      }
      const flick = 0.92 + Math.sin(a.time * 29) * 0.05 + Math.sin(a.time * 13.7) * 0.04;
      for (const b of flames) {
        const r = (0.7 + throttle * 0.4) * flick;
        b.scale.set(r, r, (0.45 + throttle * 1.7) * flick);
      }
      rud = approach(rud, THREE.MathUtils.clamp(-(a.turnRate ?? 0) * 0.35, -0.5, 0.5), 6, a.dt);
      for (const b of rudders) b.rotation.y = rud;
      carry.position.y = bob;
      carry.rotation.set(tx * 0.8, 0, tz * 0.8);
    };
  };
}

/** Thruster flame (glow disc + cone) facing −Z, built on its own bone. */
function flame(k: Kit, name: string, p: V3, r: number, parent = 'float'): void {
  k.bone(name, p, parent);
  k.on(name, () => {
    k.can(M.hotGlow, r, r, 0.02, [p[0], p[1], p[2] - 0.01], [Z, 0, 0], 14);
    k.latheZ(M.warmGlow, [
      [r * 0.75, 0.0],
      [r * 0.42, -r],
      [0.0, -r * 1.9],
    ], [p[0], p[1], p[2] - 0.01], 10);
  });
}

// ------------------------------------------------------------------ skimmer

const SK = [0.78, 1, 1.18] as V3; // oval stretch of the round hull pieces

registerPartBuilder(
  'skimmer',
  definePart(
    'skimmer',
    (k) => {
      sockets(k);
      k.bone('float', [0, 0.42, 0]);
      k.on('float', () => {
        // long oval bladder skirt + dark under-plate
        k.add(S.torus(0.9, 0.15, 8, 40), M.rubber, [0, 0.17, 0], undefined, SK);
        k.lathe(M.dark, [
          [0.0, 0.1],
          [0.88, 0.12],
          [0.94, 0.27],
          [0.0, 0.29],
        ], [0, 0, 0], undefined, 32, SK);
        // boat deck: low oval with a raised bow cowl
        k.lathe(M.paintPanel, [
          [0.0, 0.26],
          [0.92, 0.28],
          [0.96, 0.36],
          [0.86, 0.46],
          [0.5, 0.52],
          [0.0, 0.54],
        ], [0, 0, 0], undefined, 32, SK);
        k.add(S.torus(0.94, 0.03, 6, 40), M.team, [0, 0.37, 0], undefined, SK);
        k.profileX(M.paint, [
          [0.55, 0.44],
          [1.12, 0.38],
          [1.0, 0.56],
          [0.6, 0.66],
        ], 0.62, [0, 0, 0], [0.04, 0.12, 0.12, 0.06], 0.03);
        k.profileX(M.team, [
          [0.75, 0.6],
          [1.0, 0.55],
          [1.05, 0.5],
          [0.8, 0.58],
        ], 0.64, [0, 0.005, 0], 0.02, 0.01);
        // windscreen + bow lamps
        k.plate(M.glass, 0.5, 0.14, 0.02, [0, 0.66, 0.6], [-0.9, 0, 0], 0.04);
        k.rbox(M.dark, [0.54, 0.03, 0.06], [0, 0.6, 0.66], [-0.9, 0, 0], 0.01, 1);
        k.lamp(M.chrome, M.warmGlow, 0.075, [0, 0.47, 1.12], [-0.3, 0, 0]);
        k.sym((s) => {
          k.lamp(M.dark, M.teamGlow, 0.035, [s * 0.4, 0.44, 0.98], [-0.3, s * 0.5, 0]);
          // side pontoon stripes and grab rails
          k.rivets(M.steel, [s * 0.7, 0.42, -0.7], [s * 0.7, 0.42, 0.7], 7, 0.016, [s, 0.4, 0]);
          k.tube(M.chrome, [
            [s * 0.62, 0.5, 0.45],
            [s * 0.66, 0.6, 0.3],
            [s * 0.66, 0.6, -0.3],
            [s * 0.62, 0.5, -0.45],
          ], 0.018, 14);
          k.decal('bolt', M.inkTeam, [s * 0.74, 0.34, 0.2], 0.2, [0, s * 1.35, 0]);
          // duct struts
          k.rod(M.dark, [s * 0.3, 0.5, -0.8], [s * 0.36, 0.95, -1.18], 0.035);
        });
        // ducted pusher fan at the stern
        k.add(S.torus(0.44, 0.07, 8, 32), M.paint, [0, 0.96, -1.22], [Z, 0, 0]);
        k.torus(M.team, 0.44, 0.075, [0, 0.96, -1.17], [Z, 0, 0], 32);
        k.ring(M.iron, 0.4, 0.37, 0.14, [0, 0.96, -1.22], [Z, 0, 0], 28);
        k.rod(M.dark, [0, 0.54, -1.22], [0, 0.6, -1.22], 0.05);
        k.rbox(M.dark, [0.16, 0.12, 0.18], [0, 0.54, -1.14], undefined, 0.03);
        // guard cross-bars behind the prop
        for (const a of [0.6, -0.6]) k.rbox(M.iron, [0.86, 0.025, 0.025], [0, 0.96, -1.33], [0, 0, a], 0.008, 1);
        engineDeck(k, 0.56, 0.56);
        // pylon to the ring
        k.can(M.dark, 0.28, 0.38, 0.14, [0, 0.6, 0.05], undefined, 20);
        k.can(M.iron, 0.2, 0.25, 0.32, [0, 0.82, 0.05], undefined, 18);
        turretRing(k, 0.4);
      });
      // prop on a bone (spins about Z)
      k.bone('prop', [0, 0.96, -1.22], 'float');
      k.on('prop', () => {
        k.can(M.dark, 0.08, 0.06, 0.12, [0, 0.96, -1.22], [Z, 0, 0], 12);
        for (let i = 0; i < 4; i++) {
          const a = (i / 4) * Math.PI * 2;
          k.rbox(M.wood, [0.07, 0.36, 0.02], [Math.cos(a) * 0.2, 0.96 + Math.sin(a) * 0.2, -1.22], [0.35, 0, a - Z], 0.012, 1);
        }
      });
      flame(k, 'thr', [0, 0.96, -1.29], 0.06);
      // twin rudders behind the duct
      k.sym((s) => {
        k.bone(`rud${s}`, [s * 0.2, 0.96, -1.4], 'float');
        k.on(`rud${s}`, () => {
          k.profileX(M.team, [
            [-0.02, -0.36],
            [-0.24, -0.3],
            [-0.24, 0.32],
            [-0.02, 0.38],
          ], 0.03, [s * 0.2 + 0.015, 0.96, -1.4], 0.04, 0.01);
          k.can(M.dark, 0.02, 0.02, 0.8, [s * 0.2, 0.96, -1.4], undefined, 8);
        });
      });
    },
    withAnchors(
      hoverRig({ fans: [{ bone: 'prop', axis: 'z', idle: 10, gain: 40 }], flames: ['thr'], rudders: ['rud1', 'rud-1'], bob: 0.045, tilt: 0.028 }),
      (ctx) => [
        { o: anchor(ctx, 'thrust', [0, 0.96, -1.35], 'float'), idle: 0.2, perMs: 0.11 },
        { o: anchor(ctx, 'dust', [0, 0.02, 0], 'float'), idle: 0.25, perMs: 0.08 },
      ],
    ),
  ),
);

// ------------------------------------------------------------------ roller

const ROLLER_W: WheelSpec[] = [
  { pos: [0, 0.5, 1.02], r: 0.5, steer: true },
  { pos: [0.86, 0.6, -0.62], r: 0.6, steer: false },
  { pos: [-0.86, 0.6, -0.62], r: 0.6, steer: false },
];

registerPartBuilder(
  'roller',
  definePart(
    'roller',
    (k) => {
      sockets(k);
      // heavy chassis beam + belly
      k.profileX(M.paintPanel, [
        [-1.15, 0.42],
        [0.55, 0.42],
        [0.72, 0.62],
        [0.62, 0.92],
        [-0.95, 0.94],
        [-1.18, 0.72],
      ], 1.02, [0, 0, 0], [0.08, 0.1, 0.14, 0.16, 0.14, 0.1], 0.05);
      k.rbox(M.dark, [0.8, 0.12, 1.9], [0, 0.4, -0.2], undefined, 0.04);
      k.rbox(M.hazard, [1.04, 0.08, 0.06], [0, 0.48, -1.17], undefined, 0.02);
      // headstock casting that carries the drum's steering yoke
      k.rbox(M.iron, [0.5, 0.42, 0.34], [0, 0.88, 0.62], undefined, 0.08);
      k.can(M.dark, 0.2, 0.2, 0.08, [0, 1.12, 0.92], undefined, 18);
      k.sym((s) => {
        k.rivets(M.steel, [s * 0.52, 0.86, -0.9], [s * 0.52, 0.86, 0.5], 7, 0.02, [s, 0, 0]);
        k.decal('d9', M.inkTeam, [s * 0.515, 0.66, -0.1], 0.3, [0, s * Z, 0]);
        // rear mudguards: arc + flat top
        k.add(torusArc(0.7, 0.05, Math.PI * 0.7), M.team, [s * 0.86, 0.6, -0.62], undefined, [5, 1, 1]);
        k.rbox(M.dark, [0.3, 0.06, 0.08], [s * 0.6, 0.62, -0.62], undefined, 0.02);
        k.rod(M.dark, [s * 0.4, 0.55, -0.62], [s * 0.66, 0.6, -0.62], 0.06);
        // rear lamps
        k.lamp(M.dark, M.hotGlow, 0.04, [s * 0.36, 0.8, -1.17], [0, Math.PI, 0]);
      });
      // big spoked flywheel on the left flank (spins with the drive)
      k.can(M.dark, 0.06, 0.06, 0.12, [0.56, 0.86, -0.02], [0, 0, Z], 10);
      k.bone('fly', [0.6, 0.86, -0.02]);
      k.on('fly', () => {
        k.torus(M.iron, 0.24, 0.035, [0.62, 0.86, -0.02], [0, 0, Z], 26);
        for (let i = 0; i < (S.quality.low ? 0 : 5); i++) {
          const a = (i / 5) * Math.PI * 2;
          k.rod(M.steel, [0.62, 0.86, -0.02], [0.62, 0.86 + Math.cos(a) * 0.23, -0.02 + Math.sin(a) * 0.23], 0.016, 6);
        }
        k.canX(M.team, 0.05, 0.06, [0.64, 0.86, -0.02], 10);
      });
      // coal / tool bunker on the back
      k.rbox(M.olive, [0.7, 0.26, 0.24], [0, 1.04, -1.0], undefined, 0.04);
      k.rbox(M.dark, [0.72, 0.04, 0.26], [0, 1.18, -1.0], undefined, 0.015);
      engineDeck(k, 0.74, 0.96);
      k.can(M.iron, 0.34, 0.4, 0.1, [0, 0.98, 0.05], undefined, 20);
      turretRing(k, 0.52);
      // the steered drum: yoke on the steer bone, roller on the wheel bone
      wheelBones(k, ROLLER_W, (w, i) => {
        k.group(w.pos, undefined, () => {
          if (i === 0) {
            k.canX(M.steel, w.r, 1.24, [0, 0, 0], 26, 0.04);
            k.sym((s) => {
              k.canX(M.team, w.r * 0.92, 0.04, [s * 0.63, 0, 0], 24);
              k.canX(M.dark, 0.1, 0.06, [s * 0.66, 0, 0], 12);
              for (let j = 0; j < 8; j++) {
                const a = (j / 8) * Math.PI * 2;
                k.bolt(M.steel, 0.022, [s * 0.655, Math.cos(a) * w.r * 0.72, Math.sin(a) * w.r * 0.72], [s, 0, 0]);
              }
            });
            // weld seams so the spin reads
            for (let j = 0; j < 3; j++) k.rbox(M.iron, [1.2, 0.012, 0.03], [0, Math.cos((j / 3) * Math.PI * 2) * w.r, Math.sin((j / 3) * Math.PI * 2) * w.r], [(j / 3) * Math.PI * 2, 0, 0], 0.005, 1);
          } else {
            const s = Math.sign(w.pos[0]);
            k.add(S.tyre(w.r, 0.46, 10, w.r * 0.11), M.rubber, [0, 0, 0]);
            hub(k, w.r * 0.56, s * 0.17, s, M.mustard);
            k.torus(M.team, w.r * 0.6, 0.025, [s * 0.2, 0, 0], [0, 0, Z], 22);
          }
        });
      });
      k.on('steer0', () => {
        const [, y, z] = ROLLER_W[0]!.pos;
        k.sym((s) => {
          k.profileX(M.paint, [
            [-0.22, -0.08],
            [0.22, -0.08],
            [0.12, 0.66],
            [-0.12, 0.66],
          ], 0.08, [s * 0.74, y, z], 0.06, 0.02);
          k.canX(M.iron, 0.11, 0.06, [s * 0.72, y, z], 14);
        });
        k.rbox(M.paint, [1.56, 0.14, 0.28], [0, y + 0.62, z], undefined, 0.05);
        k.rbox(M.hazard, [1.58, 0.05, 0.3], [0, y + 0.55, z], undefined, 0.02);
        // scraper bar in front of the drum
        k.rbox(M.dark, [1.3, 0.05, 0.05], [0, y - 0.2, z + 0.52], [0.5, 0, 0], 0.015);
        k.sym((s) => k.rod(M.dark, [s * 0.6, y - 0.2, z + 0.5], [s * 0.7, y + 0.1, z + 0.28], 0.02));
        // smokestack on the yoke's left shoulder (keeps the shell's face clear), ember glow inside
        const cx = 0.5;
        k.can(M.iron, 0.075, 0.09, 0.5, [cx, y + 0.92, z + 0.05], undefined, 14);
        k.lathe(M.dark, [
          [0.07, 0.0],
          [0.14, 0.08],
          [0.14, 0.12],
          [0.07, 0.1],
        ], [cx, y + 1.16, z + 0.05], undefined, 14);
        k.can(M.hotGlow, 0.06, 0.06, 0.02, [cx, y + 1.22, z + 0.05], undefined, 10);
        k.torus(M.brass, 0.085, 0.015, [cx, y + 0.8, z + 0.05], undefined, 14);
        k.lamp(M.chrome, M.warmGlow, 0.08, [0, y + 0.62, z + 0.16], [-0.1, 0, 0]);
        k.lamp(M.dark, M.teamGlow, 0.04, [-0.5, y + 0.66, z + 0.14], [-0.1, 0, 0]);
      });
    },
    withAnchors(
      (ctx) => {
        const wr = wheelRig(ROLLER_W, 0.008, 0.005)(ctx);
        const fly = ctx.bone('fly');
        return (a: PartAnimInput) => {
          wr(a);
          fly.rotation.x += a.dt * (0.6 + a.speed * 2.4);
        };
      },
      (ctx) => [
        { o: anchor(ctx, 'dust', [0.86, 0.04, -0.62]), idle: 0, perMs: 0.13 },
        { o: anchor(ctx, 'dust', [-0.86, 0.04, -0.62]), idle: 0, perMs: 0.13 },
        { o: anchor(ctx, 'dust', [0, 0.04, 1.02], 'steer0'), idle: 0, perMs: 0.1 },
        { o: anchor(ctx, 'exhaust', [0.5, 1.75, 1.07], 'steer0'), idle: 0.35, perMs: 0.08 },
      ],
    ),
  ),
);

// ------------------------------------------------------------------ raft

registerPartBuilder(
  'raft',
  definePart(
    'raft',
    (k) => {
      sockets(k);
      k.bone('float', [0, 0.44, 0]);
      k.on('float', () => {
        // wide skirt: a fat inflated tube round a rounded rectangle (like a rescue boat), with
        // grab-rope loops, over a dark plenum
        const ring: V3[] = [];
        const hx = 0.94;
        const hz = 1.14;
        const cr = 0.3;
        for (let i = 0; i < 4; i++) {
          const [sx, sz] = [
            [1, 1],
            [-1, 1],
            [-1, -1],
            [1, -1],
          ][i]!;
          const a0 = [0, Z, Math.PI, Math.PI * 1.5][i]!;
          for (let j = 0; j <= 3; j++) {
            const a = a0 + (j / 3) * Z;
            ring.push([sx * (hx - cr) + Math.cos(a) * cr, 0.2, sz * (hz - cr) + Math.sin(a) * cr]);
          }
        }
        k.add(S.quality.low ? S.tube(ring, 0.19, 36, 6, true) : S.tube(ring, 0.19, 72, 10, true), M.rubber, undefined, undefined, 1, false);
        k.rbox(M.dark, [1.9, 0.2, 2.3], [0, 0.16, 0], undefined, 0.08);
        k.sym((s) => {
          for (const z of S.quality.low ? [] : [-0.6, 0, 0.6])
            k.tube(M.wood, [
              [s * 1.08, 0.33, z - 0.13],
              [s * 1.15, 0.16, z],
              [s * 1.08, 0.33, z + 0.13],
            ], 0.014, 10);
          k.rbox(M.team, [0.03, 0.06, 1.2], [s * 1.125, 0.3, 0], [0, 0, s * -0.6], 0.012, 1);
        });
        // deck
        k.rbox(M.paintPanel, [2.06, 0.22, 2.46], [0, 0.46, 0], undefined, 0.08);
        k.rbox(M.hazard, [2.1, 0.06, 2.5], [0, 0.38, 0], undefined, 0.03);
        k.rbox(M.dark, [1.6, 0.04, 1.4], [0, 0.58, -0.1], undefined, 0.02);
        // bow ramp: a hinged landing plate in the team colour
        k.plate(M.team, 1.5, 0.5, 0.06, [0, 0.66, 1.18], [-1.0, 0, 0], 0.06);
        k.plate(M.hazard, 1.3, 0.1, 0.07, [0, 0.82, 1.08], [-1.0, 0, 0], 0.03);
        for (let i = 0; i < (S.quality.far ? 0 : 4); i++) {
          const at: [number, number, number] = [0, 0.58 + i * 0.07, 1.25 - i * 0.045];
          // low level: plain bars (12 triangles, not ~100)
          if (S.quality.low) k.box(M.iron, [1.3, 0.025, 0.03], at, [-1.0, 0, 0]);
          else k.rbox(M.iron, [1.3, 0.025, 0.03], at, [-1.0, 0, 0], 0.01, 1);
        }
        k.canX(M.iron, 0.05, 1.56, [0, 0.58, 1.3], 12);
        k.sym((s) => {
          k.lamp(M.chrome, M.warmGlow, 0.07, [s * 0.6, 0.98, 1.0], [-0.5, 0, 0]);
          // side rails: stanchions + top tube
          for (const z of S.quality.low ? [-0.95, 0.7] : [-0.95, -0.4, 0.15, 0.7]) k.rod(M.steel, [s * 0.96, 0.57, z], [s * 0.96, 0.86, z], 0.018, 8);
          k.tube(M.chrome, [
            [s * 0.96, 0.86, -0.95],
            [s * 0.96, 0.86, 0.7],
          ], 0.022, 8);
          // corner bollards
          for (const z of S.quality.far ? [] : [-1.08, 0.95]) {
            k.can(M.dark, 0.06, 0.06, 0.14, [s * 0.86, 0.64, z], undefined, 10);
            k.can(M.dark, 0.085, 0.085, 0.03, [s * 0.86, 0.72, z], undefined, 12);
          }
          k.decal('d4', M.inkTeam, [s * 1.035, 0.47, -0.2], 0.3, [0, s * Z, 0]);
          // rear thruster nacelles
          k.latheZ(M.paint, [
            [0.0, -0.36],
            [0.15, -0.34],
            [0.18, -0.14],
            [0.17, 0.2],
            [0.1, 0.34],
            [0.0, 0.36],
          ], [s * 0.78, 0.74, -1.02], 16);
          k.ring(M.iron, 0.17, 0.11, 0.1, [s * 0.78, 0.74, -1.38], [Z, 0, 0], 16);
          k.can(M.dark, 0.11, 0.11, 0.02, [s * 0.78, 0.74, -1.38], [Z, 0, 0], 14);
          k.rod(M.dark, [s * 0.5, 0.6, -1.0], [s * 0.7, 0.72, -1.0], 0.05);
          k.profileX(M.team, [
            [-0.9, 0.86],
            [-0.7, 0.86],
            [-0.86, 1.1],
            [-1.02, 1.08],
          ], 0.04, [s * 0.78, 0, 0], 0.04, 0.012);
        });
        // life ring hung on the left rail
        k.torus(M.white, 0.13, 0.035, [0.99, 0.72, -0.12], [0, 0, Z], 18);
        for (let j = 0; j < (S.quality.far ? 0 : 4); j++) {
          const a = (j / 4) * Math.PI * 2;
          k.box(M.red, [0.08, 0.08, 0.05], [0.99, 0.72 + Math.cos(a) * 0.13, -0.12 + Math.sin(a) * 0.13], [a, 0, 0]);
        }
        // corner lift-fan grilles (fans on their own bones below)
        for (const [x, z] of [
          [0.66, 0.72],
          [-0.66, 0.72],
          [0.66, -0.62],
          [-0.66, -0.62],
        ] as const) {
          k.ring(M.iron, 0.24, 0.2, 0.05, [x, 0.585, z], undefined, 22);
          k.can(M.dark, 0.2, 0.2, 0.02, [x, 0.55, z], undefined, 20);
          k.can(M.teamGlow, 0.16, 0.16, 0.01, [x, 0.535, z], undefined, 16);
          if (!S.quality.far) {
            k.rbox(M.iron, [0.42, 0.02, 0.025], [x, 0.6, z], [0, 0.7, 0], 0.006, 1);
            k.rbox(M.iron, [0.42, 0.02, 0.025], [x, 0.6, z], [0, -0.7, 0], 0.006, 1);
          }
        }
        engineDeck(k, 0.8, 0.62);
        k.can(M.dark, 0.42, 0.5, 0.14, [0, 0.64, 0.05], undefined, 22);
        k.can(M.iron, 0.3, 0.36, 0.3, [0, 0.84, 0.05], undefined, 18);
        k.spring(M.mustard, 0.36, 0.2, 3, 0.016, [0, 0.72, 0.05]);
        turretRing(k, 0.55);
      });
      // lift fans
      [
        [0.66, 0.72],
        [-0.66, 0.72],
        [0.66, -0.62],
        [-0.66, -0.62],
      ].forEach(([x, z], i) => {
        k.bone(`fan${i}`, [x!, 0.57, z!], 'float');
        k.on(`fan${i}`, () => {
          const n = S.quality.far ? 2 : 5;
          for (let j = 0; j < n; j++) {
            // low level: every blade, as a plain block
            if (S.quality.low) k.box(M.steel, [0.04, 0.015, 0.36], [x!, 0.57, z!], [0.35, (j / n) * Math.PI, 0]);
            else k.rbox(M.steel, [0.04, 0.015, 0.36], [x!, 0.57, z!], [0.35, (j / n) * Math.PI, 0], 0.006, 1);
          }
          k.can(M.dark, 0.05, 0.05, 0.04, [x!, 0.57, z!], undefined, 10);
        });
      });
      k.sym((s) => flame(k, `thr${s}`, [s * 0.78, 0.74, -1.4], 0.1));
    },
    withAnchors(
      hoverRig({
        fans: [0, 1, 2, 3].map((i) => ({ bone: `fan${i}`, axis: 'y' as const, idle: 16 + i, gain: 14 })),
        flames: ['thr1', 'thr-1'],
        rudders: [],
        bob: 0.035,
        tilt: 0.02,
      }),
      (ctx) => [
        { o: anchor(ctx, 'thrust', [0.78, 0.74, -1.5], 'float'), idle: 0.2, perMs: 0.12 },
        { o: anchor(ctx, 'thrust', [-0.78, 0.74, -1.5], 'float'), idle: 0.2, perMs: 0.12 },
        { o: anchor(ctx, 'dust', [0, 0.02, 0], 'float'), idle: 0.3, perMs: 0.08 },
      ],
    ),
  ),
);
