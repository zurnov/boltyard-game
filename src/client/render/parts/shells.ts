// Shell meshes (body housings). Origin = socket_body (upper-body pivot); the body occupies
// y 0..~1.15 (the body hitbox). Shells grow one shoulder per weapon socket — 2-arm shells
// have one pair at the upper height, 4-arm shells are designed around side pylons carrying
// an upper and a lower shoulder. Sockets: socket_head, socket_weapon0..N-1,
// socket_battery0..1 (back), socket_device0..1 (top-rear shoulders).
//
//   tin      L 2-arm — a wind-up tin-toy can with a riveted hatch and a big key on the back
//   octo     L 4-arm — an egg pod with a porthole, side rails carrying four skinny shoulders
//   keg      M 2-arm — a hooped brewery keg with a tap, a fat gauge and dome pauldrons
//   quad     M 4-arm — a workshop cabinet: grille face, twin shoulder pillars with pistons
//   vault    H 2-arm — a walking safe: spoked vault door, massive riveted pauldrons
//   fortress H 4-arm — a sloped bunker with a glowing gun slit, four big shoulder turrets

import { getShell, isPart } from '../../../shared/catalog';
import { SOCKETS } from '../../../shared/robotLayout';
import { Kit, M, definePart, type MatSpec, type V3 } from './kit';
import * as S from './shapes';
import { registerPartBuilder } from './registry';

const UP = SOCKETS.weapons[0]![1];
const LO = SOCKETS.weapons[2]![1];
const AX = SOCKETS.weapons[0]![0];

export function shellSockets(k: Kit, id: string): void {
  // catalogue data may land after the art (Stage 7 pack): default to 2 arms / 2 batteries
  const def = isPart(id, 'shell') ? getShell(id) : { arms: 2, batterySlots: 2, deviceSlots: 2 };
  k.socket('socket_head', SOCKETS.head);
  for (let i = 0; i < def.arms; i++) k.socket(`socket_weapon${i}`, SOCKETS.weapons[i]!);
  for (let i = 0; i < def.batterySlots; i++) k.socket(`socket_battery${i}`, SOCKETS.batteries[i]!);
  for (let i = 0; i < def.deviceSlots; i++) k.socket(`socket_device${i}`, SOCKETS.devices[i]!);
}

/** Shoulder: strut from the body side (x0) to a round joint cap just inside the socket. */
export function shoulder(k: Kit, s: number, y: number, x0: number, r: number, cap: MatSpec, strut: MatSpec = M.dark): void {
  const xc = s * (AX - 0.21);
  k.rod(strut, [s * x0, y, 0], [xc, y, 0], r * 0.55, 12);
  k.canX(M.iron, r, 0.1, [xc, y, 0], 18);
  k.canX(cap, r * 0.8, 0.12, [xc + s * 0.02, y, 0], 18);
  for (let j = 0; j < 6; j++) {
    const a = (j / 6) * Math.PI * 2;
    k.bolt(M.steel, 0.014, [xc - s * 0.05, y + Math.cos(a) * r * 0.85, Math.sin(a) * r * 0.85], [-s, 0, 0]);
  }
  // hydraulic brace under the strut
  k.rod(M.chrome, [s * (x0 - 0.02), y - 0.2, 0.0], [s * (x0 + (AX - 0.21 - x0) * 0.7), y - 0.04, 0], 0.018, 8);
}

/** Neck collar under socket_head. */
export function collar(k: Kit, y: number, r = 0.2): void {
  k.can(M.dark, r, r * 1.1, 0.08, [0, y, SOCKETS.head[2]], undefined, 20);
  k.torus(M.steel, r * 0.95, 0.018, [0, y + 0.04, SOCKETS.head[2]], undefined, 20);
}

/** Back plate the batteries strap onto. */
export function batteryPlate(k: Kit, z: number, w = 0.95): void {
  k.rbox(M.dark, [w, 0.5, 0.06], [0, 0.62, z], undefined, 0.03);
  k.sym((s) => {
    k.rbox(M.iron, [0.06, 0.6, 0.05], [s * 0.35, 0.62, z - 0.03], undefined, 0.02);
    k.bolt(M.steel, 0.02, [s * (w / 2 - 0.06), 0.82, z - 0.03], [0, 0, -1]);
    k.bolt(M.steel, 0.02, [s * (w / 2 - 0.06), 0.42, z - 0.03], [0, 0, -1]);
  });
}

/** Little mounting pads under the device sockets. */
export function devicePads(k: Kit, y: number): void {
  for (const d of SOCKETS.devices) {
    k.rbox(M.dark, [0.3, 0.05, 0.28], [d[0], y, d[2]], undefined, 0.02);
    k.can(M.iron, 0.05, 0.06, Math.max(0.02, d[1] - y - 0.02), [d[0], (y + d[1]) / 2, d[2]], undefined, 10);
  }
}

// ------------------------------------------------------------------ tin

registerPartBuilder(
  'tin',
  definePart(
    'tin',
    (k) => {
      shellSockets(k, 'tin');
      k.lathe(M.paint, [
        [0, 0.03],
        [0.42, 0.04],
        [0.5, 0.1],
        [0.54, 0.3],
        [0.55, 0.6],
        [0.54, 0.86],
        [0.49, 1.0],
        [0.4, 1.06],
        [0, 1.08],
      ], [0, 0, 0], undefined, 26);
      k.torus(M.dark, 0.47, 0.035, [0, 0.07, 0], undefined, 28);
      k.torus(M.team, 0.545, 0.03, [0, 0.3, 0], undefined, 28);
      k.torus(M.team, 0.545, 0.03, [0, 0.82, 0], undefined, 28);
      k.torus(M.iron, 0.42, 0.03, [0, 1.04, 0], undefined, 28);
      // front hatch with hinges, rivets, gauge, number
      k.plate(M.cream, 0.44, 0.36, 0.05, [0, 0.56, 0.535], undefined, 0.07);
      k.rivets(M.steel, [-0.18, 0.7, 0.565], [0.18, 0.7, 0.565], 4, 0.016);
      k.rivets(M.steel, [-0.18, 0.42, 0.565], [0.18, 0.42, 0.565], 4, 0.016);
      k.can(M.iron, 0.025, 0.025, 0.09, [-0.24, 0.66, 0.53], undefined, 8);
      k.can(M.iron, 0.025, 0.025, 0.09, [-0.24, 0.46, 0.53], undefined, 8);
      k.number(12, M.inkDark, [0.02, 0.55, 0.562], 0.14);
      k.gauge([0.3, 0.86, 0.43], 0.06, [-0.15, 0.6, 0]);
      k.decal('chevron', M.inkTeam, [0.0, 0.18, 0.535], 0.18, [-0.15, 0, 0]);
      collar(k, 1.1, 0.17);
      batteryPlate(k, -0.55, 0.8);
      // wind-up key on the back
      k.bone('key', [0, 0.95, -0.56]);
      k.on('key', () => {
        k.rod(M.brass, [0, 0.95, -0.5], [0, 0.95, -0.72], 0.03);
        k.sym((s) => k.torus(M.brass, 0.09, 0.025, [s * 0.11, 0.95, -0.73], [0, 0, Math.PI / 2], 16));
      });
      devicePads(k, 1.02);
      k.sym((s) => shoulder(k, s, UP, 0.48, 0.14, M.team));
    },
    (ctx) => {
      const key = ctx.bone('key');
      return (a) => {
        key.rotation.z = a.time * 1.4;
      };
    },
  ),
);

// ------------------------------------------------------------------ octo

registerPartBuilder(
  'octo',
  definePart(
    'octo',
    (k) => {
      shellSockets(k, 'octo');
      k.lathe(M.paint, [
        [0, 0.02],
        [0.3, 0.04],
        [0.48, 0.16],
        [0.56, 0.4],
        [0.56, 0.7],
        [0.46, 0.94],
        [0.26, 1.06],
        [0, 1.09],
      ], [0, 0, 0], undefined, 26, [1, 1, 0.95]);
      k.torus(M.team, 0.565, 0.035, [0, 0.5, 0], undefined, 28);
      // porthole
      k.ring(M.brass, 0.22, 0.15, 0.08, [0, 0.66, 0.5], [Math.PI / 2, 0, 0], 20, true);
      k.dome(M.glass, 0.16, [0, 0.66, 0.5], [Math.PI / 2, 0, 0], [1, 0.45, 1], 16, true);
      for (let j = 0; j < 8; j++) {
        const a = (j / 8) * Math.PI * 2;
        k.bolt(M.steel, 0.014, [Math.cos(a) * 0.19, 0.66 + Math.sin(a) * 0.19, 0.545], [0, 0, 1]);
      }
      k.decal('star', M.inkTeam, [0, 0.28, 0.52], 0.16, [-0.35, 0, 0]);
      // side rails carrying both shoulders
      k.sym((s) => {
        k.rbox(M.dark, [0.12, 0.92, 0.2], [s * 0.66, 0.6, 0], undefined, 0.05);
        k.rod(M.iron, [s * 0.5, 0.75, 0], [s * 0.62, 0.75, 0], 0.04);
        k.rod(M.iron, [s * 0.5, 0.45, 0], [s * 0.62, 0.45, 0], 0.04);
        k.rivets(M.steel, [s * 0.725, 0.25, 0], [s * 0.725, 0.95, 0], 5, 0.016, [s, 0, 0]);
        shoulder(k, s, UP, 0.7, 0.12, M.team);
        shoulder(k, s, LO, 0.7, 0.12, M.mustard);
        // back fins
        k.profileX(M.team, [
          [-0.4, 0.2],
          [-0.62, 0.15],
          [-0.66, 0.5],
          [-0.45, 0.55],
        ], 0.04, [s * 0.2, 0, 0], 0.05, 0.012);
      });
      collar(k, 1.1, 0.15);
      batteryPlate(k, -0.5, 0.85);
      devicePads(k, 0.98);
      k.cable(M.rubber, [0.3, 1.0, -0.2], [0.62, 0.95, -0.05], 0.02, 0.06);
    },
  ),
);

// ------------------------------------------------------------------ keg

registerPartBuilder(
  'keg',
  definePart(
    'keg',
    (k) => {
      shellSockets(k, 'keg');
      k.lathe(M.paint, [
        [0, 0.02],
        [0.55, 0.03],
        [0.65, 0.12],
        [0.7, 0.35],
        [0.71, 0.6],
        [0.68, 0.86],
        [0.6, 1.0],
        [0.4, 1.06],
        [0, 1.07],
      ], [0, 0, 0], undefined, 28, [1, 1, 0.9]);
      for (const [y, r] of [
        [0.14, 0.665],
        [0.56, 0.715],
        [0.92, 0.655],
      ] as const) {
        k.add(S.torus(r, 0.035, 7, 30), M.iron, [0, y, 0], undefined, [1, 1, 0.9]);
        for (let j = 0; j < 10; j++) {
          const a = (j / 10) * Math.PI * 2;
          k.rivet(M.steel, 0.016, [Math.cos(a) * (r + 0.03), y, Math.sin(a) * (r + 0.03) * 0.9], [Math.cos(a), 0, Math.sin(a)]);
        }
      }
      // tap valve + big gauge + vent
      k.canZ(M.brass, 0.06, 0.05, 0.16, [0.24, 0.34, 0.68], 12);
      k.rod(M.red, [0.24, 0.34, 0.74], [0.24, 0.48, 0.76], 0.02);
      k.sphere(M.red, 0.035, [0.24, 0.5, 0.76], 1, 10);
      k.gauge([-0.18, 0.76, 0.6], 0.11, [-0.2, -0.25, 0]);
      k.grille(M.dark, M.iron, 0.3, 0.2, 4, [0.12, 0.76, 0.6], [-0.2, 0.15, 0]);
      k.decal('d3', M.inkDark, [-0.3, 0.36, 0.6], 0.16, [0, -0.45, 0]);
      // dome pauldrons
      k.sym((s) => {
        shoulder(k, s, UP, 0.6, 0.15, M.team);
        k.dome(M.team, 0.26, [s * 0.74, UP + 0.08, 0], [0, 0, -s * 0.5], [1, 0.75, 1.05], 18);
        k.torus(M.iron, 0.255, 0.025, [s * 0.74, UP + 0.08, 0], [0, 0, -s * 0.5], 20);
        k.bolt(M.steel, 0.02, [s * 0.86, UP + 0.27, 0], [s * 0.5, 1, 0]);
      });
      collar(k, 1.09, 0.2);
      batteryPlate(k, -0.6, 0.95);
      devicePads(k, 1.02);
    },
  ),
);


// ------------------------------------------------------------------ quad

registerPartBuilder(
  'quad',
  definePart(
    'quad',
    (k) => {
      shellSockets(k, 'quad');
      k.rbox(M.paintPanel, [1.12, 1.0, 1.02], [0, 0.56, 0], undefined, 0.18);
      k.rbox(M.hazard, [1.14, 0.1, 1.04], [0, 0.16, 0], undefined, 0.04);
      // recessed face
      k.rbox(M.dark, [0.74, 0.5, 0.06], [0, 0.62, 0.5], undefined, 0.05);
      k.grille(M.iron, M.steel, 0.6, 0.3, 5, [0, 0.56, 0.53]);
      k.lamp(M.chrome, M.teamGlow, 0.05, [0.24, 0.8, 0.53]);
      k.lamp(M.chrome, M.warmGlow, 0.05, [-0.24, 0.8, 0.53]);
      k.number(44, M.inkDark, [0.33, 0.3, 0.515], 0.13);
      k.sym((s) => {
        // shoulder pillar with two hubs and pistons
        k.rbox(M.team, [0.14, 0.95, 0.42], [s * 0.6, 0.58, 0], undefined, 0.06);
        k.rivets(M.steel, [s * 0.675, 0.2, 0.15], [s * 0.675, 0.98, 0.15], 6, 0.016, [s, 0, 0]);
        k.rivets(M.steel, [s * 0.675, 0.2, -0.15], [s * 0.675, 0.98, -0.15], 6, 0.016, [s, 0, 0]);
        shoulder(k, s, UP, 0.66, 0.14, M.mustard);
        shoulder(k, s, LO, 0.66, 0.14, M.mustard);
        k.rod(M.chrome, [s * 0.72, UP - 0.12, -0.12], [s * 0.72, LO + 0.12, -0.12], 0.025);
        k.can(M.iron, 0.04, 0.04, 0.22, [s * 0.72, UP - 0.2, -0.12], undefined, 10);
        k.grille(M.dark, M.iron, 0.3, 0.18, 3, [s * 0.565, 0.56, -0.28], [0, s * Math.PI / 2, 0]);
      });
      // top vents
      for (let i = 0; i < 3; i++) k.rbox(M.iron, [0.5, 0.03, 0.06], [0, 1.065, -0.15 + i * 0.12], undefined, 0.012, 1);
      collar(k, 1.1, 0.18);
      batteryPlate(k, -0.55, 0.95);
      devicePads(k, 1.06);
    },
  ),
);

// ------------------------------------------------------------------ vault

registerPartBuilder(
  'vault',
  definePart(
    'vault',
    (k) => {
      shellSockets(k, 'vault');
      k.rbox(M.paintPanel, [1.36, 1.06, 1.12], [0, 0.56, 0], undefined, 0.16);
      k.rbox(M.dark, [1.2, 0.1, 1.0], [0, 0.04, 0], undefined, 0.04);
      // vault door
      const z = 0.57;
      k.ring(M.steel, 0.4, 0.31, 0.08, [0, 0.58, z], [Math.PI / 2, 0, 0], 28);
      k.can(M.paint, 0.32, 0.32, 0.05, [0, 0.58, z - 0.01], [Math.PI / 2, 0, 0], 28, 0.02);
      for (let j = 0; j < 12; j++) {
        const a = (j / 12) * Math.PI * 2;
        k.bolt(M.steel, 0.022, [Math.cos(a) * 0.355, 0.58 + Math.sin(a) * 0.355, z + 0.04], [0, 0, 1]);
      }
      k.bone('wheel', [0, 0.58, z + 0.08]);
      k.on('wheel', () => {
        k.can(M.brass, 0.06, 0.06, 0.06, [0, 0.58, z + 0.06], [Math.PI / 2, 0, 0], 14);
        for (let j = 0; j < 3; j++) {
          const a = (j / 3) * Math.PI * 2;
          k.rod(M.brass, [0, 0.58, z + 0.08], [Math.cos(a) * 0.2, 0.58 + Math.sin(a) * 0.2, z + 0.08], 0.018, 8);
          k.sphere(M.brass, 0.035, [Math.cos(a) * 0.21, 0.58 + Math.sin(a) * 0.21, z + 0.08], 1, 10);
        }
      });
      k.sym((s) => {
        k.can(M.iron, 0.04, 0.04, 0.12, [-0.42, 0.58 + s * 0.22, z], undefined, 10);
      });
      k.number(7, M.inkTeam, [0.48, 0.92, 0.565], 0.12);
      // massive riveted pauldrons
      k.sym((s) => {
        shoulder(k, s, UP, 0.66, 0.17, M.team);
        k.group([s * 0.8, UP + 0.1, 0], [0, 0, -s * 0.42], () => {
          k.dome(M.paint, 0.34, [0, 0, 0], undefined, [1, 0.55, 1.2], 20);
          k.add(S.torus(0.335, 0.03, 6, 24), M.team, [0, 0, 0], undefined, [1, 1, 1.2]);
          for (let j = 0; j < 8; j++) {
            const a = (j / 8) * Math.PI * 2;
            k.rivet(M.steel, 0.02, [Math.cos(a) * 0.27, 0.1, Math.sin(a) * 0.32], [Math.cos(a) * 0.5, 1, Math.sin(a) * 0.5]);
          }
          k.rbox(M.iron, [0.1, 0.08, 0.5], [0, 0.18, 0], undefined, 0.03);
        });
        k.rivets(M.steel, [s * 0.685, 0.2, -0.4], [s * 0.685, 0.2, 0.4], 6, 0.018, [s, 0, 0]);
        k.rivets(M.steel, [s * 0.685, 0.9, -0.4], [s * 0.685, 0.9, 0.4], 6, 0.018, [s, 0, 0]);
      });
      collar(k, 1.12, 0.22);
      batteryPlate(k, -0.58, 1.0);
      devicePads(k, 1.1);
    },
  ),
);

// ------------------------------------------------------------------ fortress

registerPartBuilder(
  'fortress',
  definePart(
    'fortress',
    (k) => {
      shellSockets(k, 'fortress');
      const pts: [number, number][] = [
        [-0.74, 0.04],
        [0.74, 0.04],
        [0.7, 0.82],
        [0.56, 1.1],
        [-0.56, 1.1],
        [-0.7, 0.82],
      ];
      k.profileZ(M.paintPanel, pts, 1.1, [0, 0, 0], 0.1, 0.05);
      // glowing gun slit
      k.rbox(M.dark, [0.8, 0.14, 0.1], [0, 0.82, 0.54], undefined, 0.05);
      k.rbox(M.warmGlow, [0.66, 0.05, 0.04], [0, 0.82, 0.585], undefined, 0.02, 1);
      k.rbox(M.iron, [0.86, 0.05, 0.14], [0, 0.92, 0.55], undefined, 0.02);
      // hazard skirt + rivets on the slope
      k.plate(M.hazard, 1.3, 0.16, 0.06, [0, 0.14, 0.56], undefined, 0.04);
      k.rivets(M.steel, [-0.6, 0.5, 0.56], [0.6, 0.5, 0.56], 9, 0.018);
      k.rivets(M.steel, [-0.55, 0.68, 0.56], [0.55, 0.68, 0.56], 8, 0.018);
      k.number(10, M.inkDark, [0.0, 0.32, 0.555], 0.16);
      // crenellations
      for (const x of [-0.44, -0.15, 0.15, 0.44]) {
        k.rbox(M.paint, [0.18, 0.1, 0.16], [x, 1.14, 0.45], undefined, 0.03);
      }
      k.sym((s) => {
        k.rbox(M.dark, [0.14, 0.95, 0.5], [s * 0.72, 0.56, 0], undefined, 0.05);
        shoulder(k, s, UP, 0.74, 0.19, M.team, M.iron);
        shoulder(k, s, LO, 0.74, 0.19, M.team, M.iron);
        k.grille(M.dark, M.iron, 0.34, 0.2, 3, [s * 0.795, 0.6, -0.1], [0, s * Math.PI / 2, 0]);
      });
      collar(k, 1.13, 0.2);
      batteryPlate(k, -0.57, 1.0);
      devicePads(k, 1.1);
    },
  ),
);

export type { V3 };
