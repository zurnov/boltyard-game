// Engine meshes. Origin = socket_engine on the frame (rear deck); the block sits on y≈−0.2
// and stays under y≈+0.3 so the upper body can swing over it. All engines idle-shake.
//
//   stocker  — honest workhorse block: cooling fins, rear fan, one bent exhaust, belt pulley
//   sprinter — low red racing lump with four chrome intake trumpets and twin side pipes
//   hauler   — big diesel: turbo snail, tall stack with a flapping rain cap, flywheel

import * as THREE from 'three';
import { Kit, M, definePart, type RigContext } from './kit';
import { registerPartBuilder, type PartAnimInput } from './registry';

function idleRig(shake: number, rpm: number) {
  return (ctx: RigContext) => {
    const block = ctx.bone('block');
    const fan = ctx.bones.get('fan');
    const flap = ctx.bones.get('flap');
    return (a: PartAnimInput) => {
      const load = 1 + Math.min(2, Math.abs(a.speed) * 0.25);
      const t = a.time * rpm * load;
      block.rotation.set(Math.sin(t * 1.3) * shake, 0, Math.sin(t) * shake);
      block.position.y = block.userData.rest.y + Math.abs(Math.sin(t * 0.5)) * shake * 0.3;
      if (fan) fan.rotation.z += a.dt * 18 * load;
      if (flap) flap.rotation.x = -0.25 - Math.abs(Math.sin(t * 0.7)) * 0.5 * load * 0.5;
    };
  };
}

function base(k: Kit, w: number, d: number): void {
  // mounting feet stay still on the deck
  k.sym((s) => k.rbox(M.dark, [0.1, 0.06, d * 0.9], [s * (w / 2 - 0.04), -0.19, 0], undefined, 0.02));
}

registerPartBuilder(
  'stocker',
  definePart(
    'stocker',
    (k) => {
      base(k, 0.5, 0.44);
      k.bone('block', [0, -0.12, 0]);
      k.bone('fan', [0, 0.0, -0.27], 'block');
      k.on('block', () => {
        k.rbox(M.paint, [0.48, 0.3, 0.42], [0, -0.03, 0], undefined, 0.07);
        k.rbox(M.team, [0.38, 0.07, 0.34], [0, 0.14, 0.01], undefined, 0.03);
        for (let i = 0; i < 5; i++) k.box(M.iron, [0.5, 0.06, 0.018], [0, -0.04, -0.14 + i * 0.07]);
        k.sym((s) => {
          for (let i = 0; i < 3; i++) k.bolt(M.steel, 0.016, [s * 0.15, 0.18, -0.1 + i * 0.1], [0, 1, 0]);
        });
        k.can(M.brass, 0.035, 0.035, 0.05, [0.12, 0.2, 0.1], undefined, 8);
        // fan shroud on the back
        k.ring(M.iron, 0.16, 0.12, 0.06, [0, 0.0, -0.24], [Math.PI / 2, 0, 0], 18);
        k.can(M.dark, 0.05, 0.05, 0.05, [0, 0, -0.23], [Math.PI / 2, 0, 0], 10);
        // belt pulley + belt on the side
        k.canX(M.steel, 0.07, 0.05, [0.27, -0.06, 0.08], 14);
        k.canX(M.steel, 0.045, 0.05, [0.27, 0.07, -0.08], 12);
        k.add(beltGeo(0.07, 0.045, 0.21), M.rubber, [0.27, 0, 0]);
        // bent exhaust pipe up and back
        k.tube(M.chrome, [
          [-0.22, 0.02, 0.05],
          [-0.3, 0.06, -0.05],
          [-0.3, 0.2, -0.18],
          [-0.26, 0.28, -0.3],
        ], 0.03, 16);
        k.ring(M.dark, 0.04, 0.025, 0.04, [-0.26, 0.29, -0.31], [0.9, 0, 0], 10);
        k.cable(M.red, [0.1, 0.15, 0.2], [0.2, -0.02, 0.21], 0.012, 0.03);
      });
      k.on('fan', () => {
        for (let i = 0; i < 5; i++) k.rbox(M.steel, [0.04, 0.12, 0.01], [Math.cos((i / 5) * Math.PI * 2) * 0.06, Math.sin((i / 5) * Math.PI * 2) * 0.06, -0.26], [0, 0.4, (i / 5) * Math.PI * 2 + Math.PI / 2], 0.005, 1);
      });
    },
    idleRig(0.012, 22),
  ),
);

function beltGeo(r1: number, r2: number, dist: number): THREE.BufferGeometry {
  // flat loop around two pulleys at y=−0.06 and y=+0.07 (z offsets ±0.08), in the YZ plane
  const pts: THREE.Vector3[] = [];
  const a = new THREE.Vector2(0.08, -0.06);
  const b = new THREE.Vector2(-0.08, 0.07);
  for (let i = 0; i <= 12; i++) {
    const t = -Math.PI / 2 + (i / 12) * Math.PI;
    pts.push(new THREE.Vector3(0, a.y + Math.sin(t + Math.PI / 4) * r1 * 1.05, a.x + Math.cos(t + Math.PI / 4) * r1 * 1.05));
  }
  for (let i = 0; i <= 12; i++) {
    const t = Math.PI / 2 + (i / 12) * Math.PI;
    pts.push(new THREE.Vector3(0, b.y + Math.sin(t + Math.PI / 4) * r2 * 1.1, b.x + Math.cos(t + Math.PI / 4) * r2 * 1.1));
  }
  void dist;
  const curve = new THREE.CatmullRomCurve3(pts, true);
  const g = new THREE.TubeGeometry(curve, 40, 0.012, 4, true);
  g.scale(2.2, 1, 1);
  g.userData.edge = 'none';
  return g;
}

registerPartBuilder(
  'sprinter',
  definePart(
    'sprinter',
    (k) => {
      base(k, 0.52, 0.5);
      k.bone('block', [0, -0.12, 0]);
      k.on('block', () => {
        k.profileX(
          M.red,
          [
            [-0.27, -0.17],
            [0.26, -0.17],
            [0.28, 0.0],
            [0.12, 0.09],
            [-0.24, 0.09],
          ],
          0.46,
          [0, 0, 0],
          0.05,
          0.03,
        );
        k.rbox(M.chrome, [0.34, 0.05, 0.36], [0, 0.11, 0.0], undefined, 0.02);
        k.decal('bolt', M.ink, [0.235, -0.04, 0.02], 0.13, [0, Math.PI / 2, 0]);
        k.decal('bolt', M.ink, [-0.235, -0.04, 0.02], 0.13, [0, -Math.PI / 2, 0]);
        // four intake trumpets
        for (const [x, z] of [
          [0.08, 0.1],
          [-0.08, 0.1],
          [0.08, -0.08],
          [-0.08, -0.08],
        ] as const) {
          k.lathe(M.chrome, [
            [0.035, 0.0],
            [0.035, 0.09],
            [0.05, 0.14],
            [0.065, 0.16],
            [0.05, 0.165],
          ], [x, 0.12, z], undefined, 12);
          k.can(M.dark, 0.042, 0.042, 0.01, [x, 0.285, z], undefined, 10);
        }
        // twin side exhausts sweeping back
        k.sym((s) => {
          for (const y of [-0.06, 0.02])
            k.tube(M.chrome, [
              [s * 0.22, y, 0.12],
              [s * 0.3, y - 0.02, 0.02],
              [s * 0.3, y - 0.02, -0.2],
              [s * 0.28, y + 0.02, -0.34],
            ], 0.022, 14);
          k.can(M.copper, 0.03, 0.035, 0.08, [s * 0.28, -0.0, -0.36], [Math.PI / 2 + 0.2, 0, 0], 10);
        });
        k.gauge([0, 0.02, 0.27], 0.045);
      });
    },
    idleRig(0.016, 34),
  ),
);

registerPartBuilder(
  'hauler',
  definePart(
    'hauler',
    (k) => {
      base(k, 0.62, 0.5);
      k.bone('block', [0, -0.12, 0]);
      k.bone('flap', [-0.2, 0.37, -0.26], 'block');
      k.on('block', () => {
        k.rbox(M.iron, [0.58, 0.34, 0.48], [0, -0.01, 0], undefined, 0.06);
        k.rbox(M.paintPanel, [0.6, 0.12, 0.5], [0, 0.11, 0], undefined, 0.04);
        k.rbox(M.hazard, [0.61, 0.05, 0.12], [0, -0.1, 0.2], undefined, 0.015);
        k.rivets(M.steel, [0.31, 0.11, -0.18], [0.31, 0.11, 0.18], 4, 0.016, [1, 0, 0]);
        k.rivets(M.steel, [-0.31, 0.11, -0.18], [-0.31, 0.11, 0.18], 4, 0.016, [-1, 0, 0]);
        // turbo snail
        k.torus(M.copper, 0.07, 0.04, [0.2, 0.2, 0.05], [0, 0, Math.PI / 2], 16);
        k.canX(M.copper, 0.06, 0.08, [0.2, 0.2, 0.05], 14);
        k.tube(M.steel, [
          [0.2, 0.2, 0.12],
          [0.12, 0.24, 0.2],
          [0.0, 0.2, 0.22],
        ], 0.03, 10);
        // flywheel
        k.gear(M.dark, 0.13, 14, 0.05, [-0.32, -0.04, 0.08], [0, Math.PI / 2, 0]);
        k.canX(M.team, 0.05, 0.06, [-0.34, -0.04, 0.08], 10);
        // tall stack
        k.can(M.iron, 0.045, 0.05, 0.42, [-0.2, 0.15, -0.2], undefined, 12);
        k.ring(M.dark, 0.06, 0.04, 0.04, [-0.2, 0.33, -0.2], undefined, 12);
        k.ring(M.dark, 0.06, 0.04, 0.04, [-0.2, 0.06, -0.2], undefined, 12);
      });
      k.on('flap', () => {
        k.can(M.steel, 0.06, 0.06, 0.012, [-0.2, 0.37, -0.15], [Math.PI / 2, 0, 0], 12);
        k.rbox(M.steel, [0.12, 0.012, 0.11], [-0.2, 0.37, -0.2], undefined, 0.005, 1);
      });
    },
    idleRig(0.01, 16),
  ),
);
