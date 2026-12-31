// Frame meshes (chassis housings). Origin = ground point (after the sim's hover offset).
// Sockets: socket_body (upper-body pivot, SOCKETS.body) and socket_engine (SOCKETS.engine).
// Each frame exposes `carry` — the upper body follows its bob / sway / suspension.
//
//   scoot    L wheeler — a nippy go-kart on four fat balloon tyres, coil springs exposed
//   dasher   M wheeler — six-wheel rally buggy with fenders, roll hoop and bull bar
//   drift    L hover   — puffy-skirted saucer with twin glowing thruster pods
//   stilt    L walker  — two long backward-kneed bird legs under a little egg hip
//   strut    M walker  — four crab legs splayed from a round hub
//   colossus H walker  — two stompy elephant legs under an armoured hip block
//   grinder  M tracker — compact tracked tug with fenders and mud flaps
//   bulwark  H tracker — a proper tank: armour skirts, dozer blade, big sprockets

import * as THREE from 'three';
import { SOCKETS } from '../../../shared/robotLayout';
import { Kit, M, approach, definePart, type MatSpec, type RigContext, type V3 } from './kit';
import { registerPartBuilder, type PartAnimInput } from './registry';
import * as S from './shapes';

const BY = SOCKETS.body[1];

export function sockets(k: Kit): void {
  k.socket('socket_body', SOCKETS.body);
  k.socket('socket_engine', SOCKETS.engine);
}

/** Slewing ring the upper body sits on (top at socket_body). */
export function turretRing(k: Kit, r: number, y = BY, mat: MatSpec = M.dark): void {
  k.can(mat, r, r * 0.96, 0.1, [0, y - 0.05, 0], undefined, 24, 0.025);
  k.ring(M.steel, r * 0.86, r * 0.62, 0.035, [0, y - 0.005, 0], undefined, 24);
  k.can(M.iron, r * 0.64, r * 0.64, 0.02, [0, y - 0.012, 0], undefined, 20, 0.006);
  k.decal('ring', M.inkTeam, [0, y + 0.0, 0], r * 0.9, [-Math.PI / 2, 0, 0]);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + 0.3;
    k.bolt(M.steel, 0.02, [Math.cos(a) * r * 0.74, y + 0.01, Math.sin(a) * r * 0.74], [0, 1, 0]);
  }
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2;
    k.bolt(M.steel, 0.022, [Math.cos(a) * r * 0.9, y - 0.07, Math.sin(a) * r * 0.9], [Math.cos(a), 0, Math.sin(a)]);
  }
}

/** Engine cradle deck under socket_engine. */
export function engineDeck(k: Kit, w: number, y: number, z = SOCKETS.engine[2]): void {
  // Engine bay: a cradle that still looks finished with no engine fitted (workbench, store).
  k.rbox(M.dark, [w, 0.08, 0.62], [0, y, z], undefined, 0.03);
  k.rbox(M.iron, [w * 0.82, 0.03, 0.5], [0, y + 0.045, z], undefined, 0.012);
  k.ring(M.steel, 0.17, 0.12, 0.04, [0, y + 0.065, z], undefined, 20);
  k.can(M.dark, 0.12, 0.12, 0.02, [0, y + 0.06, z], undefined, 16, 0.005);
  k.decal('arrow', M.inkTeam, [0, y + 0.072, z], 0.14, [-Math.PI / 2, 0, 0]);
  k.sym((s) => {
    k.rbox(M.iron, [0.06, 0.12, 0.5], [s * (w / 2 - 0.05), y + 0.08, z], undefined, 0.02);
    // rubber engine mounts with bolts
    for (const dz of [-0.17, 0.17]) {
      k.can(M.rubber, 0.045, 0.05, 0.05, [s * (w / 2 - 0.16), y + 0.07, z + dz], undefined, 10);
      k.bolt(M.steel, 0.018, [s * (w / 2 - 0.16), y + 0.095, z + dz], [0, 1, 0]);
    }
    k.rivets(M.steel, [s * (w / 2 - 0.02), y + 0.12, z - 0.2], [s * (w / 2 - 0.02), y + 0.12, z + 0.2], 3, 0.014, [s, 0, 0]);
  });
  // loose harness: fuel line + two wires waiting for an engine
  k.tube(M.copper, [
    [w * 0.3, y + 0.06, z + 0.28],
    [w * 0.22, y + 0.12, z + 0.12],
    [w * 0.12, y + 0.09, z + 0.02],
  ], 0.014, 10);
  k.cable(M.red, [-w * 0.32, y + 0.06, z + 0.28], [-w * 0.1, y + 0.1, z + 0.06], 0.012, 0.03);
  k.cable(M.rubber, [-w * 0.26, y + 0.06, z + 0.3], [-w * 0.05, y + 0.08, z + 0.1], 0.014, 0.02);
  k.rbox(M.hazard, [w * 0.6, 0.05, 0.04], [0, y + 0.01, z - 0.31], undefined, 0.012);
}

// ------------------------------------------------------------------ wheel rig

export interface WheelSpec {
  pos: V3;
  r: number;
  steer: boolean;
}

export function wheelBones(k: Kit, wheels: WheelSpec[], build: (w: WheelSpec, i: number) => void): void {
  wheels.forEach((w, i) => {
    k.bone(`sus${i}`, w.pos);
    k.bone(`steer${i}`, w.pos, `sus${i}`);
    k.bone(`wheel${i}`, w.pos, `steer${i}`);
    k.on(`wheel${i}`, () => build(w, i));
  });
}

export function wheelRig(wheels: WheelSpec[], rollGain: number, pitchGain: number) {
  return (ctx: RigContext) => {
    const carry = new THREE.Object3D();
    ctx.view.carry = carry;
    const spin = wheels.map((_, i) => ctx.bone(`wheel${i}`));
    const steer = wheels.map((_, i) => ctx.bone(`steer${i}`));
    const sus = wheels.map((_, i) => ctx.bone(`sus${i}`));
    let roll = 0;
    let pitch = 0;
    let lastSpeed = 0;
    let dist = 0;
    return (a: PartAnimInput) => {
      const dt = a.dt;
      dist += a.speed * dt;
      const turn = a.turnRate ?? 0;
      wheels.forEach((w, i) => {
        spin[i]!.rotation.x += (a.speed / w.r) * dt;
        if (w.steer) steer[i]!.rotation.y = approach(steer[i]!.rotation.y, THREE.MathUtils.clamp(turn * 0.25, -0.45, 0.45), 10, dt);
        // bumpy-road suspension
        const bump = Math.sin(dist * 3.1 + i * 1.7) * 0.5 + Math.sin(dist * 7.3 + i * 2.9) * 0.5;
        const target = Math.min(1, Math.abs(a.speed) * 0.12) * bump * 0.035;
        sus[i]!.position.y = approach(sus[i]!.position.y, sus[i]!.userData.rest.y + target, 18, dt);
      });
      const acc = dt > 0 ? (a.speed - lastSpeed) / dt : 0;
      lastSpeed = a.speed;
      roll = approach(roll, THREE.MathUtils.clamp(-turn * a.speed * rollGain, -0.12, 0.12), 6, dt);
      pitch = approach(pitch, THREE.MathUtils.clamp(-acc * pitchGain, -0.08, 0.08), 5, dt);
      carry.rotation.set(pitch, 0, roll);
      carry.position.y = Math.sin(dist * 3.1) * Math.min(1, Math.abs(a.speed) * 0.1) * 0.015;
    };
  };
}

/** Hub cap with bolts, facing ±X. */
export function hub(k: Kit, r: number, x: number, side: number, cap: MatSpec): void {
  k.can(M.steel, r, r * 0.9, 0.08, [x, 0, 0], [0, 0, Math.PI / 2], 16, 0.02);
  k.dome(cap, r * 0.5, [x + side * 0.04, 0, 0], [0, 0, -side * Math.PI / 2], [1, 0.7, 1], 12);
  for (let j = 0; j < 5; j++) {
    const a = (j / 5) * Math.PI * 2;
    k.bolt(M.dark, 0.018, [x + side * 0.04, Math.cos(a) * r * 0.7, Math.sin(a) * r * 0.7], [side, 0, 0]);
  }
}

// ------------------------------------------------------------------ scoot

const SCOOT_W: WheelSpec[] = [
  { pos: [0.66, 0.31, 0.68], r: 0.31, steer: true },
  { pos: [-0.66, 0.31, 0.68], r: 0.31, steer: true },
  { pos: [0.68, 0.33, -0.66], r: 0.33, steer: false },
  { pos: [-0.68, 0.33, -0.66], r: 0.33, steer: false },
];

registerPartBuilder(
  'scoot',
  definePart(
    'scoot',
    (k) => {
      sockets(k);
      // Kart tub: side profile extruded across.
      k.profileX(
        M.paint,
        [
          [-0.95, 0.3],
          [0.78, 0.3],
          [1.08, 0.46],
          [0.98, 0.62],
          [0.45, 0.72],
          [-0.55, 0.74],
          [-0.95, 0.6],
        ],
        0.86,
        [0, 0, 0],
        [0.1, 0.12, 0.18, 0.12, 0.2, 0.2, 0.12],
        0.05,
      );
      // nose stripe + racing number
      k.profileX(
        M.team,
        [
          [0.55, 0.62],
          [0.98, 0.56],
          [1.06, 0.48],
          [0.7, 0.55],
        ],
        0.9,
        [0, 0.01, 0],
        0.03,
        0.015,
      );
      k.sym((s) => {
        k.decal('d7', M.inkDark, [s * 0.44, 0.52, 0.05], 0.22, [0, s * Math.PI / 2, 0]);
        k.decal('chevron', M.inkTeam, [s * 0.44, 0.5, -0.45], 0.18, [0, s * Math.PI / 2, -Math.PI / 2]);
      });
      k.rbox(M.dark, [0.62, 0.1, 1.7], [0, 0.27, 0], undefined, 0.04);
      // front bumper + lamps
      k.rod(M.steel, [0.42, 0.42, 1.1], [-0.42, 0.42, 1.1], 0.035);
      k.sym((s) => {
        k.rod(M.steel, [s * 0.42, 0.42, 1.1], [s * 0.3, 0.42, 0.9], 0.03);
        k.lamp(M.chrome, M.warmGlow, 0.075, [s * 0.24, 0.6, 0.98], [-0.25, 0, 0]);
      });
      // engine deck + post to the turret ring
      engineDeck(k, 0.66, 0.74);
      k.can(M.iron, 0.2, 0.26, 0.26, [0, 0.86, 0.05], undefined, 16);
      k.spring(M.mustard, 0.22, 0.12, 3, 0.012, [0, 0.82, 0.05]);
      turretRing(k, 0.36);
      // suspension: arms + coil springs to each wheel
      SCOOT_W.forEach((w) => {
        const s = Math.sign(w.pos[0]);
        k.rod(M.dark, [s * 0.3, 0.38, w.pos[2]], [w.pos[0] - s * 0.12, w.pos[1], w.pos[2]], 0.035);
        k.spring(M.mustard, 0.05, 0.3, 5, 0.012, [s * 0.36, 0.42, w.pos[2]], [0, 0, s * -0.9]);
        k.rod(M.chrome, [s * 0.34, 0.66, w.pos[2]], [w.pos[0] - s * 0.18, w.pos[1] + 0.08, w.pos[2]], 0.018);
        // little mudguard
        k.add(torusArc(w.r + 0.06, 0.035, Math.PI * 0.75), M.team, [w.pos[0], w.pos[1], w.pos[2]], undefined, [3.6, 1, 1]);
      });
      // exhaust tip cable
      k.cable(M.rubber, [0.25, 0.7, -0.5], [0.28, 0.6, 0.6], 0.02, 0.05);
      wheelBones(k, SCOOT_W, (w) => {
        const s = Math.sign(w.pos[0]);
        k.group(w.pos, undefined, () => {
          k.tyre(M.rubber, w.r, 0.3, [0, 0, 0], 12);
          hub(k, w.r * 0.62, s * 0.11, s, M.team);
        });
      });
    },
    wheelRig(SCOOT_W, 0.012, 0.008),
  ),
);

/** Arc of a torus around Y, starting at angle (centred on +Y after a Z-rotation of 90°). */
export function torusArc(R: number, r: number, arc: number, plane: 'yz' | 'xz' = 'yz'): THREE.BufferGeometry {
  const g = new THREE.TorusGeometry(R, r, 6, S.arcSegments(R, arc, 16), arc);
  g.rotateZ(Math.PI / 2 - arc / 2); // centre the arc on +Y (ring in XY)
  if (plane === 'yz') g.rotateY(Math.PI / 2); // around X, centred on top
  else g.rotateX(Math.PI / 2); // around Y, centred on +Z
  g.userData.edge = 'none';
  return g;
}

// ------------------------------------------------------------------ dasher

const DASH_W: WheelSpec[] = [];
for (const z of [0.82, 0, -0.82]) for (const x of [0.86, -0.86]) DASH_W.push({ pos: [x, 0.36, z], r: 0.36, steer: z > 0.5 });

registerPartBuilder(
  'dasher',
  definePart(
    'dasher',
    (k) => {
      sockets(k);
      // Buggy tub
      k.profileX(
        M.paintPanel,
        [
          [-1.2, 0.3],
          [1.0, 0.3],
          [1.28, 0.52],
          [1.12, 0.78],
          [0.4, 0.86],
          [-0.9, 0.86],
          [-1.2, 0.66],
        ],
        1.12,
        [0, 0, 0],
        [0.12, 0.14, 0.2, 0.14, 0.2, 0.2, 0.12],
        0.05,
      );
      k.rbox(M.dark, [0.9, 0.1, 2.2], [0, 0.28, 0], undefined, 0.04);
      // checker stripe along the deck
      k.rbox(M.checker, [0.34, 0.03, 1.2], [0, 0.87, 0.35], [0.0, 0, 0], 0.01, 1);
      // fenders over each wheel pair
      for (const z of [0.82, 0, -0.82])
        k.sym((s) => {
          k.add(torusArc(0.45, 0.05, Math.PI * 0.8), M.team, [s * 0.86, 0.36, z], undefined, [3.4, 1, 1]);
          k.rbox(M.dark, [0.3, 0.06, 0.08], [s * 0.66, 0.42, z], undefined, 0.02);
        });
      // bull bar + grille + lamps
      k.grille(M.chrome, M.dark, 0.7, 0.3, 5, [0, 0.55, 1.2], [-0.5, 0, 0]);
      k.tube(M.chrome, [
        [0.55, 0.3, 1.2],
        [0.55, 0.62, 1.38],
        [0, 0.66, 1.42],
        [-0.55, 0.62, 1.38],
        [-0.55, 0.3, 1.2],
      ], 0.035, 24);
      k.sym((s) => {
        k.lamp(M.chrome, M.warmGlow, 0.09, [s * 0.42, 0.78, 1.08], [-0.6, 0, 0]);
        // side exhausts
        k.canZ(M.chrome, 0.05, 0.05, 1.2, [s * 0.6, 0.42, -0.2], 10);
        k.canZ(M.dark, 0.055, 0.06, 0.12, [s * 0.6, 0.42, -0.84], 10);
        k.rivets(M.steel, [s * 0.565, 0.58, -0.9], [s * 0.565, 0.58, 0.8], 8, 0.018, [s, 0, 0]);
        k.decal('d3', M.inkTeam, [s * 0.567, 0.62, 0.55], 0.24, [0, s * Math.PI / 2, 0]);
      });
      // roll hoop behind the turret
      k.tube(M.dark, [
        [0.5, 0.82, -0.55],
        [0.5, 1.12, -0.62],
        [0.25, 1.22, -0.64],
        [-0.25, 1.22, -0.64],
        [-0.5, 1.12, -0.62],
        [-0.5, 0.82, -0.55],
      ], 0.04, 26);
      engineDeck(k, 0.8, 0.88);
      k.can(M.iron, 0.3, 0.36, 0.14, [0, 0.93, 0.1], undefined, 20);
      turretRing(k, 0.45);
      DASH_W.forEach((w) => {
        const s = Math.sign(w.pos[0]);
        k.rod(M.dark, [s * 0.45, 0.4, w.pos[2]], [w.pos[0] - s * 0.15, w.pos[1], w.pos[2]], 0.04);
      });
      wheelBones(k, DASH_W, (w) => {
        const s = Math.sign(w.pos[0]);
        k.group(w.pos, undefined, () => {
          k.tyre(M.rubber, w.r, 0.32, [0, 0, 0], 14);
          hub(k, w.r * 0.6, s * 0.12, s, M.mustard);
        });
      });
    },
    wheelRig(DASH_W, 0.009, 0.006),
  ),
);

// ------------------------------------------------------------------ hover

registerPartBuilder(
  'drift',
  definePart(
    'drift',
    (k) => {
      sockets(k);
      k.bone('float', [0, 0.45, 0]);
      k.bone('fan', [0, 0.16, 0], 'float');
      k.on('float', () => {
        // puffy rubber skirt
        k.torus(M.rubber, 0.88, 0.14, [0, 0.16, 0], undefined, 36);
        k.lathe(M.dark, [
          [0.0, 0.1],
          [0.86, 0.12],
          [0.92, 0.26],
          [0.0, 0.28],
        ], [0, 0, 0], undefined, 32);
        // deck saucer
        k.lathe(M.paintPanel, [
          [0.0, 0.24],
          [0.92, 0.26],
          [0.98, 0.34],
          [0.9, 0.46],
          [0.62, 0.56],
          [0.0, 0.6],
        ], [0, 0, 0], undefined, 32);
        k.torus(M.team, 0.93, 0.035, [0, 0.36, 0], undefined, 36);
        for (let i = 0; i < 16; i++) {
          const a = (i / 16) * Math.PI * 2;
          k.rivet(M.steel, 0.02, [Math.cos(a) * 0.8, 0.5, Math.sin(a) * 0.8], [Math.cos(a) * 0.6, 0.8, Math.sin(a) * 0.6]);
        }
        // underside glow ring (lift)
        k.torus(M.teamGlow, 0.55, 0.04, [0, 0.09, 0], undefined, 30);
        // twin rear thruster pods
        k.sym((s) => {
          const x = s * 0.66;
          k.latheZ(M.paint, [
            [0.0, -0.45],
            [0.15, -0.42],
            [0.2, -0.2],
            [0.19, 0.18],
            [0.12, 0.34],
            [0.0, 0.38],
          ], [x, 0.5, -0.55], 16);
          k.ring(M.iron, 0.19, 0.12, 0.12, [x, 0.5, -1.0], [Math.PI / 2, 0, 0], 16);
          k.can(M.dark, 0.13, 0.13, 0.02, [x, 0.5, -1.0], [Math.PI / 2, 0, 0], 14);
          k.profileX(M.team, [
            [-0.95, 0.6],
            [-0.6, 0.62],
            [-0.85, 0.92],
            [-1.02, 0.9],
          ], 0.04, [x, 0, 0], 0.04, 0.012);
          k.rod(M.dark, [x * 0.55, 0.5, -0.5], [x * 0.85, 0.5, -0.5], 0.06);
          k.decal('bolt', M.inkTeam, [x + s * 0.2, 0.52, -0.55], 0.16, [0, s * Math.PI / 2, 0]);
        });
        // bumper lip + headlamp
        k.add(torusArc(0.97, 0.05, Math.PI * 0.6, 'xz'), M.cream, [0, 0.3, 0], undefined, [1, 1.4, 1]);
        k.lamp(M.chrome, M.warmGlow, 0.08, [0, 0.46, 0.86], [-0.35, 0, 0]);
        k.sym((s) => k.lamp(M.dark, M.teamGlow, 0.04, [s * 0.32, 0.48, 0.84], [-0.4, s * 0.35, 0]));
        engineDeck(k, 0.6, 0.6);
        // pylon from the deck up to the slewing ring
        k.can(M.dark, 0.3, 0.42, 0.14, [0, 0.62, 0.0], undefined, 20);
        k.can(M.iron, 0.2, 0.26, 0.34, [0, 0.82, 0.0], undefined, 18);
        k.spring(M.mustard, 0.25, 0.22, 3, 0.014, [0, 0.7, 0]);
        turretRing(k, 0.36);
      });
      // thruster flames on bones (scaled with throttle in the rig)
      k.sym((s) => {
        k.bone(`thr${s}`, [s * 0.66, 0.5, -1.0], 'float');
        k.on(`thr${s}`, () => {
          k.can(M.hotGlow, 0.12, 0.12, 0.02, [s * 0.66, 0.5, -1.02], [Math.PI / 2, 0, 0], 14);
          k.latheZ(M.warmGlow, [
            [0.09, 0.0],
            [0.05, -0.12],
            [0.0, -0.22],
          ], [s * 0.66, 0.5, -1.02], 10);
        });
      });
      k.on('fan', () => {
        for (let i = 0; i < 6; i++) k.rbox(M.steel, [0.06, 0.02, 0.42], [0, 0.16, 0], [0.3, (i / 6) * Math.PI * 2, 0], 0.01, 1);
        k.can(M.dark, 0.08, 0.08, 0.05, [0, 0.16, 0], undefined, 10);
      });
    },
    (ctx) => {
      const carry = new THREE.Object3D();
      ctx.view.carry = carry;
      const float = ctx.bone('float');
      const fan = ctx.bone('fan');
      const thr = [ctx.bone('thr1'), ctx.bone('thr-1')];
      let tx = 0;
      let tz = 0;
      let throttle = 0;
      return (a) => {
        const bob = Math.sin(a.time * 2.6) * 0.05 + Math.sin(a.time * 4.1) * 0.015;
        tx = approach(tx, THREE.MathUtils.clamp(a.localVel[1] * 0.03, -0.18, 0.18), 3, a.dt);
        tz = approach(tz, THREE.MathUtils.clamp(-a.localVel[0] * 0.03 - (a.turnRate ?? 0) * 0.04, -0.18, 0.18), 3, a.dt);
        float.position.y = float.userData.rest.y + bob;
        float.rotation.set(tx, 0, tz);
        const v = Math.hypot(a.localVel[0], a.localVel[1]);
        fan.rotation.y += a.dt * (14 + v * 3);
        // thruster glow pulses with throttle (and flickers a little at idle)
        throttle = approach(throttle, Math.min(1, v / 8), 4, a.dt);
        const flick = 0.92 + Math.sin(a.time * 31) * 0.05 + Math.sin(a.time * 17.3) * 0.04;
        for (const b of thr) {
          const r = (0.75 + throttle * 0.35) * flick;
          b.scale.set(r, r, (0.5 + throttle * 1.6) * flick);
        }
        carry.position.y = bob;
        carry.rotation.set(tx * 0.8, 0, tz * 0.8);
      };
    },
  ),
);

// ------------------------------------------------------------------ walkers (IK legs)

export interface LegDef {
  hip: V3;
  knee: V3;
  ankle: V3;
  /** Horizontal direction of the leg's swing plane (unit, XZ). */
  dir: [number, number];
  phase: number;
}

/** Leg bones hip → knee → ankle; geometry is built in place by `build`. */
export function legBones(k: Kit, legs: LegDef[], build: (l: LegDef, i: number, part: 'thigh' | 'shin' | 'foot') => void): void {
  legs.forEach((l, i) => {
    k.bone(`hip${i}`, l.hip);
    k.bone(`knee${i}`, l.knee, `hip${i}`);
    k.bone(`ankle${i}`, l.ankle, `knee${i}`);
    k.on(`hip${i}`, () => build(l, i, 'thigh'));
    k.on(`knee${i}`, () => build(l, i, 'shin'));
    k.on(`ankle${i}`, () => build(l, i, 'foot'));
  });
}

export interface WalkStyle {
  stride: number;
  lift: number;
  /** Step frequency per m/s. */
  cadence: number;
  bob: number;
  sway: number;
  /** Knee bends toward +dir (1) or away (-1). */
  kneeSign: number;
}

export function walkerRig(legs: LegDef[], st: WalkStyle) {
  return (ctx: RigContext) => {
    const carry = new THREE.Object3D();
    ctx.view.carry = carry;
    const chain = legs.map((l, i) => {
      const hip = ctx.bone(`hip${i}`);
      const knee = ctx.bone(`knee${i}`);
      const ankle = ctx.bone(`ankle${i}`);
      const d = new THREE.Vector2(l.dir[0], l.dir[1]);
      // 2D coords in the swing plane: u along dir, v up.
      const to2 = (p: V3): [number, number] => [p[0] * d.x + p[2] * d.y, p[1]];
      const H = to2(l.hip);
      const K = to2(l.knee);
      const A = to2(l.ankle);
      const l1 = Math.hypot(K[0] - H[0], K[1] - H[1]);
      const l2 = Math.hypot(A[0] - K[0], A[1] - K[1]);
      const ang = (x: number, y: number): number => Math.atan2(x, y);
      const rest1 = ang(K[0] - H[0], K[1] - H[1]);
      const rest2 = ang(A[0] - K[0], A[1] - K[1]);
      const axis = new THREE.Vector3(d.y, 0, -d.x); // up × dir
      return { hip, knee, ankle, H, A, l1, l2, rest1, rest2, axis, phase: l.phase, dir: d };
    });
    let cycle = 0;
    let amp = 0;
    const q = new THREE.Quaternion();
    return (a: PartAnimInput) => {
      const vx = a.localVel[0];
      const vz = a.localVel[1];
      const v = Math.hypot(vx, vz);
      amp = approach(amp, Math.min(1, v / 3), 6, a.dt);
      cycle += a.dt * (0.6 + v * st.cadence) * (amp > 0.02 ? 1 : 0.3);
      const mvx = v > 0.05 ? vx / v : 0;
      const mvz = v > 0.05 ? vz / v : 1;
      let bobSum = 0;
      for (const c of chain) {
        const p = (((cycle + c.phase) % 1) + 1) % 1;
        // stance (p < .5): foot slides back; swing: lifts and returns forward
        let off: number;
        let lift: number;
        if (p < 0.5) {
          off = (0.5 - p * 2) * st.stride;
          lift = 0;
        } else {
          const s = (p - 0.5) * 2;
          off = (-0.5 + s) * st.stride;
          lift = Math.sin(s * Math.PI) * st.lift;
          bobSum += Math.sin(s * Math.PI);
        }
        // project the movement direction onto this leg's swing plane
        const along = mvx * c.dir.x + mvz * c.dir.y;
        const tu = c.A[0] + off * along * amp;
        const tv = c.A[1] + lift * amp;
        const dx = tu - c.H[0];
        const dy = tv - c.H[1];
        const dist = Math.min(Math.hypot(dx, dy), (c.l1 + c.l2) * 0.999);
        const base = Math.atan2(dx, dy);
        const cosA = THREE.MathUtils.clamp((c.l1 * c.l1 + dist * dist - c.l2 * c.l2) / (2 * c.l1 * dist), -1, 1);
        const alpha = Math.acos(cosA);
        const a1 = base - st.kneeSign * alpha;
        const kx = c.H[0] + Math.sin(a1) * c.l1;
        const ky = c.H[1] + Math.cos(a1) * c.l1;
        const a2 = Math.atan2(c.H[0] + dx - kx, c.H[1] + dy - ky);
        const r1 = a1 - c.rest1;
        const r2 = a2 - c.rest2 - r1;
        c.hip.quaternion.copy(q.setFromAxisAngle(c.axis, r1));
        c.knee.quaternion.copy(q.setFromAxisAngle(c.axis, r2));
        const toe = p >= 0.5 ? Math.sin((p - 0.5) * 2 * Math.PI) * 0.35 * amp : 0;
        c.ankle.quaternion.copy(q.setFromAxisAngle(c.axis, -(r1 + r2) + toe));
      }
      const bob = (Math.sin(cycle * Math.PI * 4) * 0.5 + 0.5) * st.bob * amp;
      const breathe = Math.sin(a.time * 1.6) * 0.012 * (1 - amp);
      carry.position.y = -bob + breathe;
      carry.rotation.z = Math.sin(cycle * Math.PI * 2) * st.sway * amp - vx * 0.01;
      carry.rotation.x = vz * 0.008;
      void bobSum;
    };
  };
}

// --- stilt: a tall, springy strider. Forward knee, backward-angled shin and a long sprung
// stalk down to bird feet, so the leg reads three-jointed and much longer than it is tall.

const STILT: LegDef[] = [0.28, -0.28].map((x, i) => ({
  hip: [x, 0.86, 0] as V3,
  knee: [x * 1.45, 0.62, 0.34] as V3,
  ankle: [x * 1.6, 0.32, -0.2] as V3,
  dir: [0, 1] as [number, number],
  phase: i * 0.5,
}));

registerPartBuilder(
  'stilt',
  definePart(
    'stilt',
    (k) => {
      sockets(k);
      // slim egg hip pod hung under the slewing ring
      k.lathe(M.paint, [
        [0, 0.7],
        [0.14, 0.71],
        [0.22, 0.78],
        [0.24, 0.88],
        [0.2, 0.96],
        [0, 0.98],
      ], [0, 0, 0], undefined, 22, [1.25, 1, 1.2]);
      k.torus(M.team, 0.25, 0.022, [0, 0.86, 0], undefined, 26);
      k.lamp(M.dark, M.teamGlow, 0.035, [0, 0.82, 0.28], [-0.3, 0, 0]);
      k.decal('d1', M.inkDark, [0.17, 0.8, 0.2], 0.12, [0, 0.7, 0]);
      turretRing(k, 0.3);
      // hip actuator drums
      k.sym((s) => {
        k.canX(M.dark, 0.1, 0.12, [s * 0.24, 0.86, 0], 16);
        k.canX(M.team, 0.07, 0.14, [s * 0.25, 0.86, 0], 14);
      });
      // springy tail antenna
      k.bone('tail', [0, 0.84, -0.26], 'root', { k: 50, damp: 3, gain: 0.05, max: 0.7 });
      k.on('tail', () => {
        k.rod(M.steel, [0, 0.84, -0.26], [0, 1.1, -0.5], 0.012, 6);
        k.sphere(M.teamGlow, 0.03, [0, 1.11, -0.51], 1, 8);
      });
      // engine cantilever
      k.rod(M.dark, [0, 0.78, -0.22], [0, 0.6, -0.6], 0.045);
      engineDeck(k, 0.5, 0.52);
      k.rod(M.iron, [0.18, 0.52, -0.6], [0.12, 0.78, -0.2], 0.025);
      k.rod(M.iron, [-0.18, 0.52, -0.6], [-0.12, 0.78, -0.2], 0.025);
      legBones(k, STILT, (l, _i, part) => {
        const s = Math.sign(l.hip[0]);
        if (part === 'thigh') {
          k.limb(M.paint, l.hip, l.knee, 0.058);
          k.rod(M.chrome, [l.hip[0] + s * 0.07, l.hip[1] - 0.06, l.hip[2] + 0.02], [l.knee[0] + s * 0.06, l.knee[1] + 0.06, l.knee[2] - 0.02], 0.016, 8);
          k.rbox(M.team, [0.07, 0.16, 0.09], [(l.hip[0] + l.knee[0]) / 2 + s * 0.04, (l.hip[1] + l.knee[1]) / 2, (l.hip[2] + l.knee[2]) / 2], [-0.75, 0, 0], 0.025);
        } else if (part === 'shin') {
          k.sphere(M.team, 0.065, l.knee);
          k.canX(M.steel, 0.045, 0.17, l.knee, 12);
          k.limb(M.dark, l.knee, l.ankle, 0.04);
          k.limb(M.paint, l.knee, [(l.knee[0] + l.ankle[0]) / 2, (l.knee[1] + l.ankle[1]) / 2, (l.knee[2] + l.ankle[2]) / 2], 0.055);
        } else {
          const [x, y, z] = l.ankle;
          k.sphere(M.dark, 0.055, l.ankle);
          // long sprung stalk to the foot
          k.can(M.iron, 0.04, 0.035, 0.14, [x, y - 0.08, z + 0.02], [0.35, 0, 0], 10);
          k.rod(M.chrome, [x, y - 0.12, z + 0.03], [x, 0.09, z + 0.18], 0.02, 8);
          k.spring(M.mustard, 0.045, 0.2, 5, 0.01, [x, 0.1, z + 0.17], [-0.4, 0, 0]);
          const fz = z + 0.2;
          k.sphere(M.dark, 0.045, [x, 0.07, fz]);
          for (const yaw of [-0.5, 0, 0.5]) {
            const dz = Math.cos(yaw) * 0.25;
            const dx = Math.sin(yaw) * 0.25;
            k.limb(M.paint, [x, 0.06, fz], [x + dx, 0.035, fz + dz], 0.032);
            k.add(clawGeo(), M.steel, [x + dx * 1.12, 0.03, fz + dz * 1.12], [0, yaw, 0]);
          }
          k.limb(M.paint, [x, 0.06, fz], [x, 0.035, fz - 0.15], 0.028);
        }
      });
    },
    walkerRig(STILT, { stride: 0.85, lift: 0.24, cadence: 0.3, bob: 0.07, sway: 0.06, kneeSign: 1 }),
  ),
);

function clawGeo(): THREE.BufferGeometry {
  const g = new THREE.ConeGeometry(0.03, 0.09, 6);
  g.rotateX(Math.PI / 2);
  g.userData.edge = 'none';
  return g;
}

// --- strut: four crab legs, knees up

const STRUT: LegDef[] = (
  [
    [1, 1, 0],
    [-1, 1, 0.5],
    [1, -1, 0.5],
    [-1, -1, 0],
  ] as const
).map(([sx, sz, ph]) => {
  const d = Math.SQRT1_2;
  return {
    hip: [sx * 0.38, 0.78, sz * 0.38] as V3,
    knee: [sx * 0.78, 1.0, sz * 0.78] as V3,
    ankle: [sx * 1.02, 0.12, sz * 1.02] as V3,
    dir: [sx * d, sz * d] as [number, number],
    phase: ph,
  };
});

registerPartBuilder(
  'strut',
  definePart(
    'strut',
    (k) => {
      sockets(k);
      // round hub with a panelled skirt
      k.lathe(M.paintPanel, [
        [0, 0.56],
        [0.5, 0.58],
        [0.58, 0.68],
        [0.58, 0.86],
        [0.48, 0.96],
        [0, 0.98],
      ], [0, 0, 0], undefined, 28);
      k.torus(M.hazard, 0.585, 0.045, [0, 0.72, 0], undefined, 32);
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2 + 0.26;
        k.bolt(M.steel, 0.022, [Math.cos(a) * 0.585, 0.82, Math.sin(a) * 0.585], [Math.cos(a), 0, Math.sin(a)]);
      }
      k.lathe(M.dark, [
        [0, 0.42],
        [0.3, 0.44],
        [0.4, 0.56],
        [0, 0.57],
      ], [0, 0, 0], undefined, 20);
      k.lamp(M.dark, M.teamGlow, 0.05, [0, 0.5, 0.33], [-0.9, 0, 0]);
      k.decal('d4', M.inkTeam, [0, 0.79, 0.585], 0.18);
      turretRing(k, 0.4);
      engineDeck(k, 0.55, 0.53, -0.72);
      legBones(k, STRUT, (l, _i, part) => {
        if (part === 'thigh') {
          k.can(M.dark, 0.11, 0.11, 0.18, l.hip, [0, 0, 0], 14);
          k.limb(M.paint, l.hip, l.knee, 0.07);
          k.rod(M.chrome, [l.hip[0], l.hip[1] - 0.1, l.hip[2]], [l.knee[0] * 0.92, l.knee[1] - 0.06, l.knee[2] * 0.92], 0.02);
        } else if (part === 'shin') {
          k.sphere(M.team, 0.085, l.knee);
          const mid: V3 = [(l.knee[0] + l.ankle[0]) / 2, (l.knee[1] + l.ankle[1]) / 2 + 0.08, (l.knee[2] + l.ankle[2]) / 2];
          k.limb(M.paint, l.knee, mid, 0.06);
          k.limb(M.dark, mid, l.ankle, 0.045);
          k.cable(M.rubber, [l.knee[0] * 0.9, l.knee[1] + 0.05, l.knee[2] * 0.9], [mid[0], mid[1] + 0.05, mid[2]], 0.015, 0.05);
        } else {
          k.sphere(M.dark, 0.05, l.ankle);
          k.lathe(M.rubber, [
            [0, 0.0],
            [0.12, 0.0],
            [0.13, 0.04],
            [0.08, 0.09],
            [0, 0.1],
          ], [l.ankle[0], 0.0, l.ankle[2]], undefined, 14);
        }
      });
    },
    walkerRig(STRUT, { stride: 0.55, lift: 0.18, cadence: 0.42, bob: 0.03, sway: 0.025, kneeSign: 1 }),
  ),
);

// --- colossus: the biggest frame. Wide stance, thick armoured thighs and shins with twin
// rams, a forward knee under a big cap and huge elephant feet.

const COLOSSUS: LegDef[] = [0.7, -0.7].map((x, i) => ({
  hip: [x, 0.84, -0.04] as V3,
  knee: [x * 1.06, 0.5, 0.26] as V3,
  ankle: [x * 1.1, 0.2, -0.04] as V3,
  dir: [0, 1] as [number, number],
  phase: i * 0.5,
}));

/** A box oriented along the segment a→b (in the YZ plane). */
function segBox(k: Kit, mat: MatSpec, a: V3, b: V3, w: number, d: number, extra = 0, r = 0.07): void {
  const mid: V3 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
  const len = Math.hypot(b[1] - a[1], b[2] - a[2]) + extra;
  const ang = Math.atan2(b[2] - a[2], a[1] - b[1]);
  k.rbox(mat, [w, len, d], mid, [-ang, 0, 0], r);
}

registerPartBuilder(
  'colossus',
  definePart(
    'colossus',
    (k) => {
      sockets(k);
      // wide armoured hip block
      k.rbox(M.paintPanel, [1.2, 0.36, 0.92], [0, 0.9, 0], undefined, 0.12);
      k.rbox(M.dark, [1.0, 0.12, 0.8], [0, 0.68, 0], undefined, 0.05);
      k.rbox(M.team, [1.22, 0.07, 0.94], [0, 1.0, 0], undefined, 0.03);
      k.sym((s) => {
        // front/back skirt plates with hazard edges
        k.plate(M.paint, 0.44, 0.3, 0.06, [s * 0.26, 0.74, 0.5], [0.2, 0, 0], 0.08);
        k.plate(M.hazard, 0.44, 0.07, 0.065, [s * 0.26, 0.6, 0.53], [0.2, 0, 0], 0.03);
        k.plate(M.paint, 0.44, 0.3, 0.06, [s * 0.26, 0.74, -0.5], [-0.2, 0, 0], 0.08);
        k.rivets(M.steel, [s * 0.42, 0.85, 0.56], [s * 0.1, 0.85, 0.56], 4, 0.018, [0, 0.2, 1]);
        // hydraulic reservoirs + exhaust stubs
        k.canZ(M.copper, 0.07, 0.07, 0.3, [s * 0.36, 1.06, -0.3], 12, 0.04);
        k.canZ(M.iron, 0.06, 0.05, 0.2, [s * 0.45, 0.96, -0.56], 10);
        k.cable(M.rubber, [s * 0.36, 1.08, -0.12], [s * 0.62, 0.92, -0.04], 0.02, 0.05);
      });
      k.number(9, M.inkDark, [0, 0.86, 0.465], 0.16);
      turretRing(k, 0.48);
      engineDeck(k, 0.7, 0.55, -0.72);
      legBones(k, COLOSSUS, (l, _i, part) => {
        const s = Math.sign(l.hip[0]);
        if (part === 'thigh') {
          // hip drum on the side of the block
          k.canX(M.dark, 0.24, 0.3, l.hip, 22);
          k.dome(M.team, 0.19, [l.hip[0] + s * 0.15, l.hip[1], l.hip[2]], [0, 0, -s * Math.PI / 2], [1, 0.4, 1], 18);
          for (let j = 0; j < 6; j++) {
            const a = (j / 6) * Math.PI * 2;
            k.bolt(M.steel, 0.02, [l.hip[0] + s * 0.16, l.hip[1] + Math.cos(a) * 0.15, l.hip[2] + Math.sin(a) * 0.15], [s, 0, 0]);
          }
          segBox(k, M.paint, l.hip, l.knee, 0.3, 0.32, 0.05, 0.09);
          segBox(k, M.paintPanel, [l.hip[0], l.hip[1] - 0.06, l.hip[2] + 0.12], [l.knee[0], l.knee[1] + 0.1, l.knee[2] + 0.11], 0.32, 0.08, 0, 0.03);
          k.rivets(M.steel, [l.hip[0] + s * 0.155, l.hip[1] - 0.14, l.hip[2] + 0.07], [l.knee[0] + s * 0.155, l.knee[1] + 0.12, l.knee[2] - 0.03], 4, 0.016, [s, 0, 0]);
          k.sym((t) => k.rod(M.chrome, [l.hip[0] + t * 0.12, l.hip[1] - 0.1, l.hip[2] - 0.16], [l.knee[0] + t * 0.12, l.knee[1] + 0.08, l.knee[2] - 0.12], 0.024));
        } else if (part === 'shin') {
          k.canX(M.iron, 0.13, 0.36, l.knee, 18);
          k.dome(M.team, 0.17, [l.knee[0], l.knee[1] + 0.02, l.knee[2] + 0.08], [Math.PI / 2, 0, 0], [1.05, 0.6, 1], 18);
          segBox(k, M.dark, l.knee, l.ankle, 0.26, 0.26, 0.0, 0.08);
          segBox(k, M.paint, [l.knee[0], l.knee[1] - 0.08, l.knee[2] + 0.07], [l.ankle[0], l.ankle[1] + 0.08, l.ankle[2] + 0.1], 0.3, 0.07, 0, 0.03);
          k.sym((t) => {
            k.can(M.iron, 0.04, 0.04, 0.16, [l.knee[0] + t * 0.16, l.knee[1] - 0.12, l.knee[2] - 0.04], [-0.9, 0, 0], 10);
            k.rod(M.chrome, [l.knee[0] + t * 0.16, l.knee[1] - 0.16, l.knee[2] - 0.08], [l.ankle[0] + t * 0.16, l.ankle[1] + 0.04, l.ankle[2] - 0.02], 0.02, 8);
          });
        } else {
          const [x, , z] = l.ankle;
          k.sphere(M.dark, 0.12, l.ankle);
          // huge elephant foot: pad, rubber sole, toe plates, heel spur
          k.lathe(M.paint, [
            [0, 0.0],
            [0.3, 0.0],
            [0.33, 0.07],
            [0.27, 0.19],
            [0.14, 0.24],
            [0, 0.25],
          ], [x, 0, z + 0.06], undefined, 22, [1, 1, 1.2]);
          k.add(S.torus(0.3, 0.04, 6, 26), M.rubber, [x, 0.035, z + 0.06], undefined, [1, 1, 1.2]);
          for (const yaw of [-0.55, 0, 0.55]) k.rbox(M.steel, [0.14, 0.09, 0.12], [x + Math.sin(yaw) * 0.3, 0.05, z + 0.06 + Math.cos(yaw) * 0.37], [0, yaw, 0], 0.035);
          k.rbox(M.iron, [0.16, 0.08, 0.1], [x, 0.05, z - 0.3], undefined, 0.03);
          k.rivets(M.steel, [x - 0.18, 0.14, z + 0.27], [x + 0.18, 0.14, z + 0.27], 4, 0.016, [0, 0.5, 1]);
        }
      });
    },
    walkerRig(COLOSSUS, { stride: 0.7, lift: 0.18, cadence: 0.22, bob: 0.08, sway: 0.06, kneeSign: 1 }),
  ),
);

// ------------------------------------------------------------------ trackers

export interface TrackSpec {
  x: number;
  width: number;
  /** Distance between the sprocket and idler centres. */
  len: number;
  R: number;
  links: number;
  roadWheels: number;
}

export function trackPath(t: TrackSpec): { per: number; at(s: number): { z: number; y: number; ang: number } } {
  const L = t.len;
  const R = t.R;
  const y0 = R + 0.02;
  const per = 2 * L + 2 * Math.PI * R;
  // s = 0 at the front of the bottom run, going backwards along the bottom.
  return {
    per,
    at(s0: number) {
      const s = ((s0 % per) + per) % per;
      if (s < L) return { z: L / 2 - s, y: y0 - R, ang: Math.PI };
      if (s < L + Math.PI * R) {
        const a = (s - L) / R; // rear wheel: going up
        return { z: -L / 2 - Math.sin(a) * R, y: y0 - Math.cos(a) * R, ang: Math.PI + a };
      }
      if (s < 2 * L + Math.PI * R) return { z: -L / 2 + (s - L - Math.PI * R), y: y0 + R, ang: 0 };
      const a = (s - 2 * L - Math.PI * R) / R;
      return { z: L / 2 + Math.sin(a) * R, y: y0 + Math.cos(a) * R, ang: a };
    },
  };
}

export function trackUnit(k: Kit, t: TrackSpec, side: number, ti: number, heavy: boolean): void {
  const path = trackPath(t);
  const x = Math.abs(t.x) * side;
  const y0 = t.R + 0.02;
  // inner wheels
  const wheel = (name: string, z: number, y: number, r: number, sprocket: boolean): void => {
    k.bone(name, [x, y, z]);
    k.on(name, () => {
      if (sprocket) {
        k.gear(M.iron, r, 12, t.width * 0.5, [x, y, z], [0, Math.PI / 2, 0]);
        k.canX(M.team, r * 0.45, t.width * 0.62, [x, y, z], 12);
      } else {
        k.canX(M.dark, r, t.width * 0.78, [x, y, z], 16, 0.03);
        k.canX(M.steel, r * 0.5, t.width * 0.84, [x, y, z], 12);
      }
      for (let j = 0; j < 4; j++) {
        const a = (j / 4) * Math.PI * 2;
        k.bolt(M.steel, 0.016, [x + side * t.width * 0.42, y + Math.cos(a) * r * 0.32, z + Math.sin(a) * r * 0.32], [side, 0, 0]);
      }
    });
  };
  wheel(`spr${ti}`, -t.len / 2, y0, t.R - 0.04, true);
  wheel(`idl${ti}`, t.len / 2, y0, t.R - 0.06, false);
  for (let i = 0; i < t.roadWheels; i++) {
    const z = -t.len / 2 + ((i + 1) / (t.roadWheels + 1)) * t.len;
    wheel(`rw${ti}_${i}`, z, 0.17, 0.15, false);
  }
  // links on bones
  for (let i = 0; i < t.links; i++) {
    const p = path.at((i / t.links) * path.per);
    const name = `lnk${ti}_${i}`;
    k.bone(name, [x, p.y, p.z]);
    k.on(name, () => {
      const lenLink = (path.per / t.links) * 0.9;
      k.box(M.iron, [t.width, 0.05, lenLink], [x, p.y, p.z], [p.ang, 0, 0]);
      if (!S.quality.low) k.box(M.dark, [t.width * 0.84, 0.045, lenLink * 0.4], [x, p.y + Math.cos(p.ang) * 0.035, p.z + Math.sin(p.ang) * 0.035], [p.ang, 0, 0]);
    });
  }
  // inner side plate holding the wheels
  k.rbox(M.dark, [0.06, t.R * 1.1, t.len * 0.95], [x - side * t.width * 0.48, y0 - 0.02, 0], undefined, 0.03);
  if (heavy) {
    // armour skirt over the top half
    k.rbox(M.paintPanel, [0.07, t.R * 1.05, t.len + t.R * 1.4], [x + side * (t.width / 2 + 0.05), y0 + t.R * 0.42, 0], undefined, 0.035);
    k.rivets(M.steel, [x + side * (t.width / 2 + 0.09), y0 + t.R * 0.82, -t.len * 0.62], [x + side * (t.width / 2 + 0.09), y0 + t.R * 0.82, t.len * 0.62], 10, 0.02, [side, 0, 0]);
    k.rivets(M.steel, [x + side * (t.width / 2 + 0.09), y0 + 0.06, -t.len * 0.62], [x + side * (t.width / 2 + 0.09), y0 + 0.06, t.len * 0.62], 10, 0.02, [side, 0, 0]);
    k.decal('d8', M.inkTeam, [x + side * (t.width / 2 + 0.088), y0 + t.R * 0.45, 0.15], 0.34, [0, side * Math.PI / 2, 0]);
    k.rbox(M.paint, [t.width + 0.14, 0.05, t.len + t.R * 1.7], [x + side * 0.02, y0 + t.R + 0.09, 0], undefined, 0.02);
    k.rbox(M.rubber, [t.width, 0.24, 0.03], [x, y0 + t.R - 0.05, -t.len / 2 - t.R - 0.08], undefined, 0.01);
  } else {
    // fender over the top run, with mud flaps
    k.rbox(M.team, [t.width + 0.08, 0.05, t.len + t.R * 1.6], [x, y0 + t.R + 0.09, 0], undefined, 0.02);
    k.rbox(M.rubber, [t.width, 0.22, 0.03], [x, y0 + t.R - 0.04, -t.len / 2 - t.R - 0.05], undefined, 0.01);
  }
}

export function trackRig(tracks: TrackSpec[]) {
  return (ctx: RigContext) => {
    const carry = new THREE.Object3D();
    ctx.view.carry = carry;
    const units = tracks.map((t, ti) => ({
      t,
      path: trackPath(t),
      links: Array.from({ length: t.links }, (_, i) => ctx.bone(`lnk${ti}_${i}`)),
      rest: Array.from({ length: t.links }, (_, i) => trackPath(t).at((i / t.links) * trackPath(t).per)),
      wheels: [ctx.bone(`spr${ti}`), ctx.bone(`idl${ti}`), ...Array.from({ length: t.roadWheels }, (_, i) => ctx.bone(`rw${ti}_${i}`))],
      radii: [t.R - 0.04, t.R - 0.06, ...Array.from({ length: t.roadWheels }, () => 0.15)],
      s: 0,
    }));
    let rumble = 0;
    let pitch = 0;
    let lastSpeed = 0;
    return (a: PartAnimInput) => {
      const turn = a.turnRate ?? 0;
      for (const u of units) {
        // trackers pivot in place: tracks run opposite ways when turning
        const v = a.speed - turn * u.t.x;
        u.s += v * a.dt;
        for (let i = 0; i < u.links.length; i++) {
          const p = u.path.at((i / u.links.length) * u.path.per + u.s);
          const r = u.rest[i]!;
          const b = u.links[i]!;
          b.position.set(b.userData.rest.x, p.y, p.z);
          b.rotation.x = p.ang - r.ang;
        }
        u.wheels.forEach((w, i) => (w.rotation.x += (v / u.radii[i]!) * a.dt));
      }
      rumble += a.dt * 30;
      const moving = Math.min(1, Math.abs(a.speed) * 0.25 + Math.abs(turn) * 0.3);
      const acc = a.dt > 0 ? (a.speed - lastSpeed) / a.dt : 0;
      lastSpeed = a.speed;
      pitch = approach(pitch, THREE.MathUtils.clamp(-acc * 0.006, -0.05, 0.05), 4, a.dt);
      carry.position.y = Math.sin(rumble) * 0.006 * moving;
      carry.rotation.set(pitch, 0, Math.sin(rumble * 0.37) * 0.006 * moving);
    };
  };
}

// The link bones are children of root, so their rest positions are absolute.
// (`rest.x` is read from userData set in instantiate.)

const GRINDER_T: TrackSpec[] = [
  { x: 0.74, width: 0.4, len: 1.6, R: 0.3, links: 24, roadWheels: 3 },
  { x: -0.74, width: 0.4, len: 1.6, R: 0.3, links: 24, roadWheels: 3 },
];

registerPartBuilder(
  'grinder',
  definePart(
    'grinder',
    (k) => {
      sockets(k);
      GRINDER_T.forEach((t, i) => trackUnit(k, t, Math.sign(t.x), i, false));
      // hull with sloped glacis
      k.profileX(
        M.paintPanel,
        [
          [-1.0, 0.3],
          [0.9, 0.3],
          [1.05, 0.55],
          [0.7, 0.86],
          [-0.85, 0.88],
          [-1.02, 0.62],
        ],
        1.0,
        [0, 0, 0],
        [0.08, 0.1, 0.14, 0.16, 0.14, 0.1],
        0.05,
      );
      k.rbox(M.hazard, [1.0, 0.1, 0.1], [0, 0.44, 1.0], [-0.9, 0, 0], 0.03);
      k.sym((s) => {
        k.lamp(M.chrome, M.warmGlow, 0.07, [s * 0.32, 0.74, 0.86], [-0.85, 0, 0]);
        k.bolt(M.steel, 0.03, [s * 0.4, 0.6, 0.97], [0, 0.6, 0.8]);
      });
      k.grille(M.dark, M.iron, 0.4, 0.2, 4, [0, 0.62, 0.93], [-0.85, 0, 0]);
      k.decal('d5', M.inkTeam, [0.5, 0.6, 0.0], 0.26, [0, Math.PI / 2, 0]);
      k.decal('d5', M.inkTeam, [-0.5, 0.6, 0.0], 0.26, [0, -Math.PI / 2, 0]);
      // tow hook
      k.torus(M.steel, 0.07, 0.02, [0, 0.42, -1.04], [0, 0, Math.PI / 2], 14);
      engineDeck(k, 0.75, 0.9);
      turretRing(k, 0.46);
    },
    trackRig(GRINDER_T),
  ),
);

const BULWARK_T: TrackSpec[] = [
  { x: 0.84, width: 0.48, len: 1.8, R: 0.38, links: 28, roadWheels: 4 },
  { x: -0.84, width: 0.48, len: 1.8, R: 0.38, links: 28, roadWheels: 4 },
];

registerPartBuilder(
  'bulwark',
  definePart(
    'bulwark',
    (k) => {
      sockets(k);
      BULWARK_T.forEach((t, i) => trackUnit(k, t, Math.sign(t.x), i, true));
      // tall hull
      k.profileX(
        M.paintPanel,
        [
          [-1.18, 0.32],
          [1.0, 0.32],
          [1.2, 0.62],
          [0.85, 0.94],
          [-1.0, 0.96],
          [-1.2, 0.7],
        ],
        1.1,
        [0, 0, 0],
        [0.08, 0.1, 0.14, 0.16, 0.14, 0.1],
        0.05,
      );
      // dozer blade on arms
      k.add(bladeGeo(), M.hazard, [0, 0.4, 1.42]);
      k.rbox(M.dark, [1.95, 0.08, 0.1], [0, 0.66, 1.36], undefined, 0.03);
      k.sym((s) => {
        k.rod(M.iron, [s * 0.5, 0.45, 1.3], [s * 0.5, 0.55, 0.9], 0.05);
        k.rod(M.chrome, [s * 0.32, 0.62, 1.3], [s * 0.32, 0.8, 0.85], 0.025);
        // caged headlights
        k.lamp(M.chrome, M.warmGlow, 0.085, [s * 0.38, 0.86, 0.95], [-0.7, 0, 0]);
        k.torus(M.dark, 0.1, 0.012, [s * 0.38, 0.9, 1.0], [Math.PI / 2 - 0.7, 0, 0], 12);
        // exhaust stacks
        k.can(M.iron, 0.06, 0.07, 0.5, [s * 0.5, 1.12, -1.05], undefined, 12);
        k.can(M.dark, 0.075, 0.075, 0.06, [s * 0.5, 1.39, -1.05], undefined, 12);
        k.rivets(M.steel, [s * 0.55, 0.92, -0.9], [s * 0.55, 0.92, 0.8], 7, 0.02, [0, 1, 0]);
      });
      k.grille(M.dark, M.iron, 0.6, 0.24, 4, [0, 0.72, 1.05], [-0.95, 0, 0]);
      engineDeck(k, 0.85, 0.98);
      turretRing(k, 0.52);
    },
    trackRig(BULWARK_T),
  ),
);

function bladeGeo(): THREE.BufferGeometry {
  // curved blade: a thin extruded arc in the ZY plane, extruded across X
  const s = new THREE.Shape();
  const pts: [number, number][] = [];
  for (let i = 0; i <= 8; i++) {
    const a = -0.9 + (i / 8) * 1.6;
    pts.push([Math.sin(a) * 0.32 - 0.05, -Math.cos(a) * 0.32 + 0.2]);
  }
  pts.forEach(([z, y], i) => (i ? s.lineTo(z, y) : s.moveTo(z, y)));
  for (let i = 8; i >= 0; i--) {
    const a = -0.9 + (i / 8) * 1.6;
    s.lineTo(Math.sin(a) * 0.4 - 0.05, -Math.cos(a) * 0.4 + 0.2);
  }
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: 1.9, bevelEnabled: true, bevelThickness: 0.02, bevelSize: 0.02, bevelSegments: 2, curveSegments: 4 });
  g.translate(0, 0, -0.95);
  g.rotateY(-Math.PI / 2);
  g.computeVertexNormals();
  g.userData.edge = 'extrude';
  return g;
}
