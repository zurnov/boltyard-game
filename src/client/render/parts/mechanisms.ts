// Mechanism meshes (weapon housings = the robot's forearms). Origin = socket_weaponN on the
// shell: an axle hub sits there (the shoulder joint), the housing runs forward to
// socket_barrel (SOCKETS.barrel, +Z) and a tail runs back. Class sets the size.
//
//   grip   L — slim receiver with a pistol grip underneath and a sight rail
//   twitch L — hair-trigger receiver: exposed coil springs, a ratchet gear, hazard top
//   clamp  M — a big C-clamp holding the barrel, screw and T-handle on top
//   brute  M — armoured knuckle housing with a chunky hydraulic ram
//   yoke   H — heavy U-yoke: two side cheeks on a trunnion, counterweight tail
//   sling  H — rail launcher with twin flywheels and a copper coil

import type { PartClass } from '../../../shared/catalog';
import { SOCKETS } from '../../../shared/robotLayout';
import { Kit, M, definePart, type RigContext } from './kit';
import { registerPartBuilder, type PartAnimInput } from './registry';

const SC: Record<PartClass, number> = { L: 0.85, M: 1, H: 1.2 };
const BZ = SOCKETS.barrel[2];

export function hub(k: Kit, s: number): void {
  k.canX(M.dark, 0.12 * s, 0.4, [0, 0, 0], 18);
  k.sym((x) => {
    k.canX(M.team, 0.09 * s, 0.06, [x * 0.21, 0, 0], 14);
    k.bolt(M.steel, 0.02, [x * 0.245, 0, 0], [x, 0, 0]);
  });
}

export function collar(k: Kit, r: number, mat = M.steel): void {
  k.ring(mat, r, r * 0.6, 0.07, [0, 0, BZ - 0.03], [Math.PI / 2, 0, 0], 16);
}

export function mech(id: string, build: (k: Kit, s: number) => void, rig?: (ctx: RigContext) => ((a: PartAnimInput) => void) | void, cls?: PartClass): void {
  registerPartBuilder(
    id,
    definePart(
      id,
      (k) => {
        k.socket('socket_barrel', SOCKETS.barrel);
        build(k, SC[cls ?? (id === 'grip' || id === 'twitch' ? 'L' : id === 'clamp' || id === 'brute' ? 'M' : 'H')]);
      },
      rig,
    ),
  );
}

mech('grip', (k, s) => {
  hub(k, s);
  k.rbox(M.paint, [0.24, 0.24, 0.56], [0, 0.0, 0.14], undefined, 0.07);
  k.rbox(M.dark, [0.08, 0.04, 0.4], [0, 0.135, 0.16], undefined, 0.015);
  k.rbox(M.dark, [0.04, 0.06, 0.04], [0, 0.17, 0.32], undefined, 0.01);
  k.rbox(M.wood, [0.1, 0.22, 0.12], [0, -0.17, 0.02], [0.35, 0, 0], 0.04);
  k.rbox(M.dark, [0.06, 0.02, 0.1], [0, -0.1, 0.13], undefined, 0.008);
  k.sym((x) => k.rivets(M.steel, [x * 0.122, 0.06, -0.05], [x * 0.122, 0.06, 0.35], 4, 0.013, [x, 0, 0]));
  k.rbox(M.team, [0.245, 0.06, 0.12], [0, 0.0, 0.38], undefined, 0.02);
  collar(k, 0.1);
  k.rbox(M.dark, [0.18, 0.18, 0.2], [0, 0.0, -0.22], undefined, 0.05);
});

mech(
  'twitch',
  (k, s) => {
    hub(k, s);
    k.rbox(M.mustard, [0.22, 0.22, 0.56], [0, 0, 0.14], undefined, 0.06);
    k.rbox(M.hazard, [0.23, 0.04, 0.36], [0, 0.12, 0.16], undefined, 0.015);
    k.sym((x) => {
      k.spring(M.steel, 0.035, 0.42, 7, 0.009, [x * 0.14, -0.04, -0.06], [Math.PI / 2, 0, 0]);
      k.rod(M.dark, [x * 0.14, -0.04, -0.08], [x * 0.14, -0.04, 0.4], 0.012);
    });
    k.bone('gear', [0.13, 0.06, 0.0]);
    k.on('gear', () => k.gear(M.brass, 0.07, 10, 0.03, [0.13, 0.06, 0.0], [0, Math.PI / 2, 0]));
    k.rbox(M.dark, [0.05, 0.1, 0.05], [0, -0.15, 0.1], [0.3, 0, 0], 0.015);
    collar(k, 0.095, M.team);
    k.rbox(M.dark, [0.16, 0.16, 0.18], [0, 0.0, -0.2], undefined, 0.05);
  },
  (ctx) => {
    const g = ctx.bone('gear');
    let k = 0;
    ctx.view.fire = () => (k = 1);
    return (a) => {
      k = Math.max(0, k - a.dt * 5);
      g.rotation.x += a.dt * (0.5 + k * 25);
    };
  },
);

mech('clamp', (k, s) => {
  hub(k, s);
  // C-shaped frame in the side profile
  k.profileX(M.mustard, [
    [-0.12, -0.16],
    [0.44, -0.16],
    [0.44, -0.06],
    [0.06, -0.06],
    [0.06, 0.08],
    [0.44, 0.08],
    [0.44, 0.2],
    [-0.12, 0.2],
  ], 0.26, [0, 0, 0], 0.04, 0.025);
  k.rbox(M.paint, [0.2, 0.12, 0.34], [0, 0.01, 0.26], undefined, 0.04);
  // screw + T-handle through the top jaw
  k.rod(M.steel, [0, 0.12, 0.3], [0, 0.34, 0.3], 0.025);
  k.rod(M.dark, [-0.12, 0.34, 0.3], [0.12, 0.34, 0.3], 0.02);
  k.sym((x) => k.sphere(M.red, 0.03, [x * 0.13, 0.34, 0.3], 1, 8));
  k.can(M.steel, 0.05, 0.05, 0.03, [0, 0.11, 0.3], undefined, 10);
  k.sym((x) => k.rivets(M.steel, [x * 0.135, 0.14, -0.05], [x * 0.135, 0.14, 0.4], 4, 0.014, [x, 0, 0]));
  collar(k, 0.12);
  k.rbox(M.dark, [0.2, 0.2, 0.2], [0, 0.02, -0.24], undefined, 0.06);
});

mech('brute', (k, s) => {
  hub(k, s);
  k.rbox(M.red, [0.32, 0.3, 0.6], [0, 0.0, 0.13], undefined, 0.09);
  // knuckle plates on top
  for (let i = 0; i < 3; i++) k.rbox(M.team, [0.3, 0.07, 0.13], [0, 0.17, 0.0 + i * 0.15], [0.12, 0, 0], 0.03);
  k.sym((x) => {
    k.plate(M.iron, 0.4, 0.22, 0.04, [x * 0.17, -0.02, 0.15], [0, Math.PI / 2, 0], 0.06);
    k.bolt(M.steel, 0.022, [x * 0.195, 0.05, 0.02], [x, 0, 0]);
    k.bolt(M.steel, 0.022, [x * 0.195, 0.05, 0.28], [x, 0, 0]);
    k.bolt(M.steel, 0.022, [x * 0.195, -0.09, 0.15], [x, 0, 0]);
  });
  // hydraulic ram underneath
  k.can(M.iron, 0.05, 0.05, 0.3, [0, -0.19, -0.02], [Math.PI / 2, 0, 0], 12);
  k.rod(M.chrome, [0, -0.19, 0.12], [0, -0.16, 0.38], 0.025);
  k.cable(M.rubber, [0.05, -0.2, -0.17], [0.1, -0.05, -0.3], 0.016, 0.03);
  collar(k, 0.13, M.iron);
  k.rbox(M.dark, [0.24, 0.24, 0.2], [0, 0.0, -0.26], undefined, 0.06);
});

mech('yoke', (k, s) => {
  hub(k, s);
  k.sym((x) => {
    k.profileX(M.paint, [
      [-0.15, -0.18],
      [0.3, -0.16],
      [0.48, -0.06],
      [0.48, 0.08],
      [0.3, 0.2],
      [-0.15, 0.2],
    ], 0.07, [x * 0.17, 0, 0], 0.07, 0.025);
    k.canX(M.iron, 0.09, 0.1, [x * 0.19, 0.0, 0.4], 14);
    k.bolt(M.steel, 0.025, [x * 0.24, 0.0, 0.4], [x, 0, 0]);
    k.rivets(M.steel, [x * 0.21, 0.13, -0.08], [x * 0.21, 0.13, 0.26], 4, 0.016, [x, 0, 0]);
  });
  k.rbox(M.dark, [0.3, 0.1, 0.34], [0, -0.1, 0.15], undefined, 0.04);
  k.canX(M.steel, 0.06, 0.3, [0, 0.0, 0.4], 12);
  // counterweight tail
  k.rbox(M.iron, [0.32, 0.3, 0.24], [0, 0.0, -0.3], undefined, 0.07);
  k.rbox(M.hazard, [0.33, 0.08, 0.25], [0, 0.0, -0.3], undefined, 0.03);
  collar(k, 0.15, M.iron);
});

mech(
  'sling',
  (k, s) => {
    hub(k, s);
    k.rbox(M.sky, [0.24, 0.22, 0.74], [0, 0.0, 0.08], undefined, 0.06);
    k.rbox(M.dark, [0.1, 0.06, 0.66], [0, 0.13, 0.08], undefined, 0.02);
    for (let i = 0; i < 4; i++) k.torus(M.copper, 0.135, 0.02, [0, 0, -0.18 + i * 0.06], [Math.PI / 2, 0, 0], 16);
    k.sym((x) => {
      k.bone(`fly${x}`, [x * 0.18, 0, 0.3]);
      k.on(`fly${x}`, () => {
        k.gear(M.brass, 0.13, 12, 0.04, [x * 0.18, 0, 0.3], [0, Math.PI / 2, 0], 0.03);
        k.canX(M.dark, 0.04, 0.07, [x * 0.18, 0, 0.3], 10);
      });
    });
    k.cable(M.red, [0.06, 0.12, -0.3], [0.08, 0.12, 0.2], 0.014, 0.04);
    collar(k, 0.13);
    k.rbox(M.dark, [0.22, 0.22, 0.14], [0, 0.0, -0.33], undefined, 0.05);
  },
  (ctx) => {
    const a1 = ctx.bone('fly1');
    const a2 = ctx.bone('fly-1');
    let k = 0;
    ctx.view.fire = () => (k = 1);
    return (a) => {
      k = Math.max(0, k - a.dt * 1.5);
      const w = a.dt * (2 + k * 30);
      a1.rotation.x += w;
      a2.rotation.x -= w;
    };
  },
);
