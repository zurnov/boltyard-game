// Content pack 1 shells and heads (§2.6b). Conventions as shells.ts / heads.ts.
//
// Shells — two arms and TWO battery sockets (the energy-weapon bodies): each carries a twin
// battery rack on its back (two saddles joined by a copper bus bar), so both batteries read.
//   crate    L — a painted shipping crate: plank faces, steel corner brackets, rope handles
//   boiler   M — an upright riveted boiler: glowing firebox door, gauge, whistle, steam pipes
//   citadel  H — an octagonal castle keep: portcullis gate, arrow slits, team banners,
//                round turret pauldrons with cone roofs
//
// Heads (eyes glow in the team colour, like the MVP heads):
//   kettle   — a pot-bellied kettle: spout nose, rattling lid, arched handle, blinking eyes
//   goggles  — an aviator cap with big brass goggles, floppy ear flaps and a beanie propeller
//   beacon   — a squat can face under a caged warning beacon whose reflector sweeps round

import * as THREE from 'three';
import { SOCKETS } from '../../../shared/robotLayout';
import { Kit, M, approach, definePart, type V3 } from './kit';
import { registerPartBuilder, type PartAnimInput } from './registry';
import * as S from './shapes';
import { collar, devicePads, shellSockets, shoulder } from './shells';
import { SOFT, SPRING, blinkRig, neck } from './heads';

const UP = SOCKETS.weapons[0]![1];
const Z = Math.PI / 2;

/**
 * Twin battery rack on the shell's back: a carrier plate, a saddle and strap under each
 * battery socket, and a copper bus bar between the two terminals. `zFace` = the shell's back.
 */
function twinRack(k: Kit, zFace: number, w = 0.98): void {
  const zp = SOCKETS.batteries[0]![2] + 0.17; // plate just in front of the batteries
  k.rbox(M.dark, [w, 0.6, 0.06], [0, 0.6, zp], undefined, 0.035);
  k.sym((s) => {
    const x = s * Math.abs(SOCKETS.batteries[0]![0]);
    // standoffs from the shell
    for (const y of S.quality.far ? [] : [0.4, 0.82]) k.rod(M.iron, [x, y, zFace], [x, y, zp + 0.02], 0.03, 8);
    // saddle + strap
    k.rbox(M.iron, [0.32, 0.06, 0.2], [x, 0.3, zp - 0.12], undefined, 0.02);
    if (S.quality.far) return;
    k.rbox(M.team, [0.34, 0.04, 0.05], [x, 0.29, zp - 0.21], undefined, 0.012);
    k.rbox(M.iron, [0.05, 0.62, 0.05], [x + s * 0.18, 0.6, zp - 0.03], undefined, 0.015);
    k.bolt(M.steel, 0.02, [x + s * 0.18, 0.88, zp - 0.06], [0, 0, -1]);
    k.bolt(M.steel, 0.02, [x + s * 0.18, 0.34, zp - 0.06], [0, 0, -1]);
    // terminal clamp
    k.can(M.brass, 0.035, 0.035, 0.06, [x, 0.95, zp - 0.12], undefined, 10);
  });
  // copper bus bar joining the two batteries (reads as "two cells")
  k.rbox(M.copper, [0.74, 0.035, 0.05], [0, 0.98, zp - 0.12], undefined, 0.012);
  k.lamp(M.dark, M.greenGlow, 0.025, [0, 0.98, zp - 0.15], [0, Math.PI, 0]);
  k.decal('bolt', M.inkTeam, [0, 0.62, zp - 0.032], 0.16, [0, Math.PI, 0]);
}

// ------------------------------------------------------------------ crate

registerPartBuilder(
  'crate',
  definePart('crate', (k) => {
    shellSockets(k, 'crate');
    const W = 0.9;
    const H = 0.92;
    const y0 = 0.06;
    const yc = y0 + H / 2;
    k.rbox(M.paint, [W, H, W], [0, yc, 0], undefined, 0.05);
    // plank grooves on the four sides
    for (let i = 1; i < 4; i += S.quality.far ? 2 : 1) {
      const y = y0 + (i / 4) * H;
      k.rbox(M.dark, [W + 0.012, 0.018, W + 0.012], [0, y, 0], undefined, 0.006, 1);
    }
    // steel corner brackets (vertical edges) + top / bottom frames
    k.sym((s) => {
      for (const zs of [1, -1]) {
        k.rbox(M.iron, [0.12, H + 0.02, 0.12], [s * (W / 2 - 0.035), yc, zs * (W / 2 - 0.035)], undefined, 0.025);
        for (const y of [y0 + 0.12, yc, y0 + H - 0.12]) k.rivet(M.steel, 0.018, [s * (W / 2 + 0.03), y, zs * (W / 2 - 0.035)], [s, 0, 0]);
      }
      // rope handle on each side
      k.tube(M.wood, [
        [s * 0.47, 0.66, 0.2],
        [s * 0.53, 0.56, 0.12],
        [s * 0.54, 0.52, 0],
        [s * 0.53, 0.56, -0.12],
        [s * 0.47, 0.66, -0.2],
      ], 0.022, 14);
      if (!S.quality.far) {
        k.can(M.dark, 0.035, 0.035, 0.04, [s * 0.46, 0.66, 0.2], [0, 0, Z], 8);
        k.can(M.dark, 0.035, 0.035, 0.04, [s * 0.46, 0.66, -0.2], [0, 0, Z], 8);
      }
      shoulder(k, s, UP, 0.45, 0.13, M.team);
    });
    k.rbox(M.iron, [W + 0.04, 0.06, W + 0.04], [0, y0 + 0.02, 0], undefined, 0.02);
    // hinged lid in the team colour
    k.rbox(M.team, [W + 0.06, 0.07, W + 0.06], [0, y0 + H + 0.02, 0], undefined, 0.03);
    k.sym((s) => k.can(M.iron, 0.025, 0.025, 0.12, [s * 0.28, y0 + H + 0.02, -W / 2 - 0.03], [0, 0, Z], 8));
    // stencils: this-way-up arrows, a number, a fragile mark
    k.decal('arrow', M.inkDark, [-0.26, 0.74, W / 2 + 0.002], 0.16);
    k.decal('arrow', M.inkDark, [0.26, 0.74, W / 2 + 0.002], 0.16);
    k.number(5, M.inkDark, [0, 0.42, W / 2 + 0.002], 0.17);
    k.decal('hazard', M.inkRed, [0, 0.2, W / 2 + 0.002], 0.1);
    // peephole hatch with a glowing slit (the crate is occupied)
    k.rbox(M.dark, [0.26, 0.09, 0.04], [0, 0.74, W / 2 + 0.01], undefined, 0.03);
    k.rbox(M.teamGlow, [0.18, 0.025, 0.02], [0, 0.74, W / 2 + 0.03], undefined, 0.008, 1);
    collar(k, 1.0, 0.16);
    k.can(M.dark, 0.1, 0.12, 0.2, [0, 1.06, SOCKETS.head[2]], undefined, 12);
    twinRack(k, -W / 2, 0.92);
    devicePads(k, y0 + H + 0.06);
  }),
);

// ------------------------------------------------------------------ boiler

registerPartBuilder(
  'boiler',
  definePart(
    'boiler',
    (k) => {
      shellSockets(k, 'boiler');
      k.lathe(M.paint, [
        [0, 0.03],
        [0.5, 0.04],
        [0.6, 0.12],
        [0.62, 0.3],
        [0.62, 0.78],
        [0.58, 0.92],
        [0.46, 1.04],
        [0.24, 1.1],
        [0, 1.11],
      ], [0, 0, 0], undefined, 28);
      // riveted seams (rows of rivets, no hoops: this is a boiler, not a keg)
      for (const y of [0.22, 0.55, 0.86]) {
        const r = y > 0.8 ? 0.6 : 0.62;
        k.torus(M.iron, r + 0.005, 0.012, [0, y, 0], undefined, 28);
        for (let j = 0; j < 14; j++) {
          const a = (j / 14) * Math.PI * 2 + 0.1;
          k.rivet(M.steel, 0.015, [Math.sin(a) * (r + 0.015), y, Math.cos(a) * (r + 0.015)], [Math.sin(a), 0, Math.cos(a)]);
        }
      }
      k.rivets(M.steel, [-0.44, 0.25, 0.44], [-0.44, 0.8, 0.44], 6, 0.015, [-0.7, 0, 0.7]);
      // firebox door: round-top iron plate, hinges, glowing grate
      const z = 0.6;
      k.profileZ(M.iron, [
        [-0.2, 0.12],
        [0.2, 0.12],
        [0.2, 0.36],
        [0.1, 0.46],
        [-0.1, 0.46],
        [-0.2, 0.36],
      ], 0.05, [0, 0, z - 0.02], [0.03, 0.03, 0.1, 0.06, 0.06, 0.1], 0.015);
      k.rbox(M.dark, [0.28, 0.12, 0.03], [0, 0.26, z + 0.035], undefined, 0.02);
      for (let i = 0; i < 4; i++) k.rbox(M.hotGlow, [0.045, 0.08, 0.02], [-0.09 + i * 0.06, 0.26, z + 0.045], undefined, 0.008, 1);
      k.sym((s) => k.can(M.dark, 0.025, 0.025, 0.1, [-0.2, 0.2 + (s + 1) * 0.08, z + 0.02], undefined, 8));
      k.rod(M.brass, [0.12, 0.38, z + 0.05], [0.22, 0.38, z + 0.05], 0.016);
      k.sphere(M.red, 0.025, [0.23, 0.38, z + 0.05], 1, 8);
      // big pressure gauge + sight glass + number
      k.gauge([0.22, 0.72, 0.56], 0.11, [-0.1, 0.36, 0]);
      if (!S.quality.far) {
        k.can(M.glass, 0.03, 0.03, 0.32, [-0.3, 0.66, 0.52], undefined, 10, 0.01);
        k.can(M.glow, 0.018, 0.018, 0.18, [-0.3, 0.6, 0.52], undefined, 8);
        k.sym((s) => k.can(M.brass, 0.04, 0.04, 0.03, [-0.3, 0.66 + s * 0.17, 0.52], undefined, 10));
      }
      k.number(8, M.inkDark, [-0.1, 0.72, 0.6], 0.13, [0, -0.15, 0]);
      // steam pipes up and out to each shoulder
      k.sym((s) => {
        k.tube(M.copper, [
          [s * 0.3, 1.0, -0.2],
          [s * 0.5, 1.02, -0.12],
          [s * 0.66, 0.98, 0.0],
          [s * 0.7, UP + 0.12, 0.0],
        ], 0.028, S.quality.low ? 6 : 14);
        k.can(M.brass, 0.045, 0.045, 0.05, [s * 0.3, 1.0, -0.2], [0, 0, Z], 10);
        shoulder(k, s, UP, 0.6, 0.15, M.team);
        k.canX(M.team, 0.2, 0.08, [s * 0.62, UP, 0], 20);
        for (let j = 0; j < 6; j++) {
          const a = (j / 6) * Math.PI * 2;
          k.bolt(M.steel, 0.016, [s * 0.665, UP + Math.cos(a) * 0.16, Math.sin(a) * 0.16], [s, 0, 0]);
        }
      });
      // safety valve with lever + weight
      k.can(M.brass, 0.045, 0.05, 0.1, [0.3, 1.04, 0.12], undefined, 10);
      k.rod(M.dark, [0.3, 1.1, 0.12], [0.5, 1.12, 0.22], 0.012);
      k.sphere(M.iron, 0.04, [0.5, 1.12, 0.22], 1, 10);
      // steam whistle on a spring bone
      k.can(M.dark, 0.035, 0.035, 0.06, [-0.32, 1.04, 0.1], undefined, 8);
      k.bone('whistle', [-0.32, 1.06, 0.1], 'root', SPRING);
      k.on('whistle', () => {
        k.can(M.brass, 0.04, 0.035, 0.18, [-0.32, 1.16, 0.1], undefined, 12);
        k.dome(M.brass, 0.045, [-0.32, 1.25, 0.1], undefined, 1, 10);
      });
      collar(k, 1.1, 0.2);
      twinRack(k, -0.55, 0.98);
      devicePads(k, 1.04);
    },
    (ctx) => {
      // the whistle gives a little toot-shiver now and then
      const w = ctx.bone('whistle');
      let t = Math.random() * 4;
      return (a: PartAnimInput) => {
        t += a.dt;
        const p = t % 6;
        w.scale.y = p < 0.3 ? 1 + Math.sin(p * 40) * 0.05 : 1;
      };
    },
  ),
);

// ------------------------------------------------------------------ citadel

registerPartBuilder(
  'citadel',
  definePart(
    'citadel',
    (k) => {
      shellSockets(k, 'citadel');
      const oct = [0, Math.PI / 8, 0] as V3; // flat face forward
      // battered octagonal keep with a corbelled ledge
      k.lathe(M.paintPanel, [
        [0, 0.04],
        [0.76, 0.05],
        [0.74, 0.12],
        [0.68, 0.86],
        [0.76, 0.92],
        [0.76, 1.02],
        [0, 1.03],
      ], [0, 0, 0], oct, 8);
      k.lathe(M.dark, [
        [0, 0.0],
        [0.8, 0.0],
        [0.8, 0.1],
        [0, 0.1],
      ], [0, 0, 0], oct, 8);
      k.lathe(M.team, [
        [0.69, 0.82],
        [0.765, 0.88],
        [0.765, 0.91],
        [0.69, 0.88],
      ], [0, 0, 0], oct, 8);
      // merlons on the parapet (8, one per face) and corbels under the ledge
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        const r = 0.66;
        k.rbox(M.paint, [0.22, 0.13, 0.12], [Math.sin(a) * r, 1.08, Math.cos(a) * r], [0, a, 0], 0.03);
        if (!S.quality.far) k.rbox(M.iron, [0.08, 0.08, 0.06], [Math.sin(a + 0.2) * 0.7, 0.83, Math.cos(a + 0.2) * 0.7], [0, a + 0.2, 0], 0.015, 1);
      }
      // portcullis gate: arch, dark opening, warm firelight behind iron bars
      const fz = 0.76 * Math.cos(Math.PI / 8) - 0.02;
      const arch = (w: number, h: number): [number, number][] => {
        const pts: [number, number][] = [[-w, 0], [w, 0]];
        for (let i = 0; i <= 6; i++) {
          const t = (i / 6) * Math.PI;
          pts.push([Math.cos(t) * w, h + Math.sin(t) * w]);
        }
        return pts;
      };
      if (!S.quality.far) k.profileZ(M.iron, arch(0.26, 0.34), 0.06, [0, 0.1, fz - 0.02], 0.02, 0.015);
      k.profileZ(M.dark, arch(0.2, 0.3), 0.04, [0, 0.12, fz + 0.025], 0.02, 0.01);
      k.profileZ(M.warmGlow, arch(0.16, 0.28), 0.01, [0, 0.14, fz + 0.04], 0.02, 0.004);
      // every bar on the low level too: a gate with half its bars gives the switch away
      for (let i = -2; i <= 2; i += S.quality.far ? 2 : 1) k.rbox(M.iron, [0.025, 0.46, 0.025], [i * 0.07, 0.36, fz + 0.065], undefined, 0.006, 1);
      for (const y of S.quality.far ? [0.38] : [0.24, 0.38, 0.52]) k.rbox(M.iron, [0.36, 0.022, 0.025], [0, y, fz + 0.075], undefined, 0.006, 1);
      k.sym((s) => k.lamp(M.dark, M.warmGlow, 0.035, [s * 0.33, 0.62, fz + 0.01]));
      // arrow slits on the front-diagonal faces
      k.sym((s) => {
        const a = s * Math.PI / 4;
        const r = 0.71 * Math.cos(Math.PI / 8);
        k.group([Math.sin(a) * r, 0.62, Math.cos(a) * r], [0, a, 0], () => {
          k.rbox(M.dark, [0.08, 0.28, 0.04], [0, 0, 0], undefined, 0.02);
          k.rbox(M.teamGlow, [0.025, 0.22, 0.02], [0, 0, 0.02], undefined, 0.008, 1);
          k.rbox(M.dark, [0.16, 0.035, 0.04], [0, 0, 0.005], undefined, 0.01, 1);
        });
      });
      k.decal('star', M.inkTeam, [0, 0.8, fz + 0.03], 0.14);
      // round turret pauldrons with cone roofs
      k.sym((s) => {
        shoulder(k, s, UP, 0.7, 0.18, M.team, M.iron);
        const x = s * 0.86;
        k.can(M.paint, 0.2, 0.22, 0.36, [x, UP + 0.12, 0], undefined, 18, 0.03);
        k.torus(M.iron, 0.21, 0.022, [x, UP + 0.29, 0], undefined, 18);
        k.lathe(M.team, [
          [0, 0.0],
          [0.26, 0.0],
          [0.22, 0.05],
          [0.02, 0.34],
          [0, 0.35],
        ], [x, UP + 0.3, 0], undefined, 16);
        k.rbox(M.dark, [0.04, 0.12, 0.03], [x, UP + 0.14, 0.215], undefined, 0.01, 1);
        k.can(M.dark, 0.012, 0.012, 0.14, [x, UP + 0.72, 0], undefined, 6);
        // team banners hung from the ledge, on soft spring bones
        k.bone(`banner${s}`, [s * 0.74, 0.9, -0.18], 'root', SOFT);
        k.on(`banner${s}`, () => {
          k.rod(M.dark, [s * 0.74, 0.9, -0.36], [s * 0.74, 0.9, 0.0], 0.014, 6);
          k.profileX(M.team, [
            [-0.34, 0.0],
            [-0.02, 0.0],
            [-0.02, -0.46],
            [-0.18, -0.38],
            [-0.34, -0.46],
          ], 0.02, [s * 0.75 + 0.01, 0.89, 0], 0.02, 0.006);
          k.decal('star', M.ink, [s * 0.767, 0.68, -0.18], 0.13, [0, s * Z, 0]);
        });
      });
      collar(k, 1.13, 0.22);
      k.can(M.dark, 0.2, 0.24, 0.12, [0, 1.07, SOCKETS.head[2]], undefined, 16);
      twinRack(k, -0.66, 1.02);
      devicePads(k, 1.1);
    },
  ),
);

// ------------------------------------------------------------------ kettle

registerPartBuilder(
  'kettle',
  definePart(
    'kettle',
    (k) => {
      neck(k, 0.14);
      k.lathe(M.paint, [
        [0, 0.03],
        [0.27, 0.04],
        [0.33, 0.12],
        [0.35, 0.26],
        [0.31, 0.4],
        [0.2, 0.48],
        [0.13, 0.5],
        [0, 0.5],
      ], [0, 0, 0], undefined, 24);
      k.torus(M.team, 0.345, 0.02, [0, 0.2, 0], undefined, 26);
      k.torus(M.dark, 0.275, 0.02, [0, 0.05, 0], undefined, 24);
      // spout nose with a brass whistle cap
      k.tube(M.paint, [
        [0, 0.16, 0.28],
        [0, 0.2, 0.4],
        [0, 0.27, 0.48],
        [0, 0.34, 0.53],
      ], 0.045, 14);
      k.can(M.brass, 0.045, 0.04, 0.06, [0, 0.36, 0.545], [0.75, 0, 0], 10);
      // round eyes with chrome rims + blinking lids
      k.sym((s) => {
        k.ring(M.chrome, 0.085, 0.06, 0.05, [s * 0.15, 0.3, 0.28], [Z - 0.35, s * 0.45, 0], 16, true);
        k.dome(M.teamGlow, 0.064, [s * 0.155, 0.3, 0.285], [Z - 0.35, s * 0.45, 0], [1, 0.5, 1], 12, true);
        k.sphere(M.dark, 0.02, [s * 0.17, 0.31, 0.32], 1, 8);
        k.bone(`lid${s}`, [s * 0.155, 0.37, 0.29]);
        k.on(`lid${s}`, () => k.rbox(M.paint, [0.15, 0.13, 0.03], [s * 0.16, 0.31, 0.33], [-0.35, s * 0.45, 0], 0.02));
      });
      // rattling lid with a team knob
      k.bone('top', [0, 0.49, 0]);
      k.on('top', () => {
        k.lathe(M.paint, [
          [0, 0.48],
          [0.15, 0.48],
          [0.16, 0.5],
          [0.1, 0.55],
          [0, 0.56],
        ], [0, 0, 0], undefined, 18);
        k.can(M.dark, 0.025, 0.025, 0.04, [0, 0.58, 0], undefined, 8);
        k.sphere(M.team, 0.045, [0, 0.63, 0], [1, 0.8, 1], 10);
      });
      // arched handle over the back
      k.tube(M.dark, [
        [0, 0.42, -0.22],
        [0, 0.64, -0.2],
        [0, 0.7, -0.02],
        [0, 0.62, 0.14],
        [0, 0.47, 0.17],
      ], 0.02, 16);
      k.can(M.wood, 0.035, 0.035, 0.2, [0, 0.68, -0.08], [Z + 0.6, 0, 0], 10);
      k.decal('d6', M.inkDark, [0.24, 0.12, 0.22], 0.1, [0, 0.8, 0]);
    },
    (ctx) => {
      const blink = blinkRig(['lid1', 'lid-1'])(ctx);
      const top = ctx.bone('top');
      let t = Math.random() * 3;
      return (a: PartAnimInput) => {
        blink(a);
        // the lid rattles in short bursts, harder while firing
        t += a.dt * (a.firing ? 2.5 : 1);
        const p = t % 3.2;
        const r = p < 0.5 ? Math.sin(p * 55) * (0.5 - p) : 0;
        top.position.y = top.userData.rest.y + Math.abs(r) * 0.03;
        top.rotation.z = r * 0.12;
      };
    },
  ),
);

// ------------------------------------------------------------------ goggles

registerPartBuilder(
  'goggles',
  definePart(
    'goggles',
    (k) => {
      neck(k, 0.14, false);
      k.can(M.dark, 0.05, 0.05, 0.1, [0, -0.02, 0], undefined, 10);
      // leathery aviator cap
      k.lathe(M.paint, [
        [0, 0.04],
        [0.26, 0.05],
        [0.33, 0.16],
        [0.34, 0.32],
        [0.3, 0.46],
        [0.18, 0.56],
        [0, 0.59],
      ], [0, 0, 0], undefined, 24, [1, 1, 1.06]);
      // strap band + goggles
      k.add(S.torus(0.335, 0.03, 6, 26), M.wood, [0, 0.34, 0], [0.12, 0, 0], [1, 1, 1.06]);
      k.sym((s) => {
        const p: V3 = [s * 0.14, 0.34, 0.31];
        k.ring(M.brass, 0.12, 0.085, 0.08, p, [Z, s * 0.35, 0], 18);
        k.dome(M.teamGlow, 0.09, [p[0] + s * 0.012, p[1], p[2] + 0.03], [Z, s * 0.35, 0], [1, 0.55, 1], 14);
        k.dome(M.white, 0.025, [p[0] + s * 0.035, p[1] + 0.035, p[2] + 0.075], [Z, 0, 0], [1, 0.4, 1], 8);
        for (let j = 0; j < 4; j++) {
          const a = (j / 4) * Math.PI * 2 + 0.4;
          k.bolt(M.steel, 0.012, [p[0] + Math.cos(a) * 0.105, p[1] + Math.sin(a) * 0.105, p[2] + 0.04], [s * 0.35, 0, 1]);
        }
        // floppy ear flaps on soft bones
        k.bone(`flap${s}`, [s * 0.31, 0.3, 0.0], 'root', SOFT);
        k.on(`flap${s}`, () => {
          k.plate(M.wood, 0.2, 0.26, 0.035, [s * 0.335, 0.18, 0.0], [0, s * Z, s * 0.12], 0.08);
          k.rbox(M.paint, [0.02, 0.04, 0.12], [s * 0.36, 0.06, 0.0], [0, 0, s * 0.12], 0.01, 1);
        });
      });
      k.rbox(M.brass, [0.07, 0.03, 0.04], [0, 0.35, 0.39], undefined, 0.01, 1);
      // little mouth grille
      k.grille(M.iron, M.dark, 0.16, 0.06, 2, [0, 0.13, 0.34], [-0.3, 0, 0]);
      // beanie propeller (spins on top)
      k.can(M.dark, 0.03, 0.03, 0.06, [0, 0.61, 0], undefined, 8);
      k.bone('prop', [0, 0.64, 0]);
      k.on('prop', () => {
        k.sphere(M.team, 0.03, [0, 0.645, 0], 1, 8);
        k.sym((s) => k.rbox(M.team, [0.2, 0.012, 0.05], [s * 0.1, 0.645, 0], [s * 0.3, 0, 0], 0.01, 1));
      });
    },
    (ctx) => {
      const prop = ctx.bone('prop');
      let w = 4;
      return (a: PartAnimInput) => {
        w = approach(w, 6 + Math.hypot(a.localVel[0], a.localVel[1]) * 3, 2, a.dt);
        prop.rotation.y += a.dt * w;
      };
    },
  ),
);

// ------------------------------------------------------------------ beacon

registerPartBuilder(
  'beacon',
  definePart(
    'beacon',
    (k) => {
      neck(k, 0.12);
      // squat can face
      k.can(M.paint, 0.3, 0.29, 0.34, [0, 0.21, 0], undefined, 22, 0.05);
      k.torus(M.team, 0.3, 0.025, [0, 0.07, 0], undefined, 24);
      k.can(M.dark, 0.26, 0.3, 0.05, [0, 0.4, 0], undefined, 22);
      // heavy brow + two lamp eyes with lids + mouth grille
      k.rbox(M.team, [0.46, 0.06, 0.12], [0, 0.32, 0.25], [0.25, 0, 0], 0.025);
      k.sym((s) => {
        k.lamp(M.chrome, M.teamGlow, 0.055, [s * 0.12, 0.24, 0.28]);
        k.bone(`lid${s}`, [s * 0.12, 0.3, 0.3]);
        k.on(`lid${s}`, () => k.rbox(M.paint, [0.14, 0.12, 0.03], [s * 0.12, 0.25, 0.33], undefined, 0.02));
        k.bolt(M.steel, 0.018, [s * 0.25, 0.12, 0.2], [s * 0.6, 0, 0.8]);
      });
      k.grille(M.dark, M.iron, 0.2, 0.07, 3, [0, 0.11, 0.29]);
      k.decal('hazard', M.inkDark, [0.29, 0.22, -0.02], 0.12, [0, Z, 0]);
      // caged warning beacon on top
      k.can(M.dark, 0.13, 0.15, 0.06, [0, 0.45, 0], undefined, 18);
      k.dome(M.glass, 0.12, [0, 0.48, 0], undefined, [1, 1.3, 1], 18);
      for (let i = 0; i < 6; i += S.quality.far ? 2 : 1) {
        const a = (i / 6) * Math.PI * 2;
        k.tube(M.iron, [
          [Math.cos(a) * 0.135, 0.48, Math.sin(a) * 0.135],
          [Math.cos(a) * 0.12, 0.58, Math.sin(a) * 0.12],
          [0, 0.66, 0],
        ], 0.01, 8);
      }
      k.can(M.dark, 0.03, 0.03, 0.03, [0, 0.66, 0], undefined, 8);
      k.bone('sweep', [0, 0.53, 0]);
      k.on('sweep', () => {
        k.can(M.steel, 0.02, 0.02, 0.1, [0, 0.53, 0], undefined, 8);
        k.dome(M.chrome, 0.07, [0, 0.54, -0.01], [-Z, 0, 0], [1, 0.45, 1], 12);
        k.sphere(M.teamGlow, 0.045, [0, 0.54, 0.03], 1, 10);
      });
    },
    (ctx) => {
      const blink = blinkRig(['lid1', 'lid-1'])(ctx);
      const sweep = ctx.bone('sweep');
      return (a: PartAnimInput) => {
        blink(a);
        sweep.rotation.y += a.dt * (a.firing ? 9 : 4);
      };
    },
  ),
);

void THREE;
