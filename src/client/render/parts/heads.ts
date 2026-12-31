// Head meshes. Origin = socket_head on the shell; a skinny neck runs down to the collar
// (y ≈ −0.12), the head itself fills y ≈ 0.05..0.65 (head hitbox). Eyes glow in the team
// colour. Antennae, handles and periscopes sit on spring bones and jiggle.
//
//   bucket    — an upturned pail with a swinging wire handle and two big round lamp eyes
//   visor     — a rounded helmet with a wide glowing visor band, ear discs and a whip antenna
//   lantern   — one giant glowing eyeball in a wire cage, a cap with a ring handle on top
//   periscope — a squat box face with a tall bent periscope tube ending in a lens eye

import { Kit, M, definePart, type JiggleSpec, type RigContext } from './kit';
import { registerPartBuilder, type PartAnimInput } from './registry';

export const SPRING: JiggleSpec = { k: 90, damp: 5, gain: 0.03, max: 0.5 };
export const SOFT: JiggleSpec = { k: 45, damp: 3.2, gain: 0.05, max: 0.7 };

export function neck(k: Kit, h = 0.16, coil = true): void {
  k.can(M.dark, 0.07, 0.08, 0.06, [0, -0.1, 0], undefined, 12);
  if (coil) k.spring(M.steel, 0.06, h, 4, 0.014, [0, -0.1, 0]);
  k.can(M.iron, 0.035, 0.035, h, [0, -0.1 + h / 2, 0], undefined, 8);
}

/** Blink: eyelid bones scale to close for a moment every few seconds. */
export function blinkRig(lids: string[]) {
  return (ctx: RigContext) => {
    const bones = lids.map((n) => ctx.bone(n));
    let next = 1.5 + Math.random() * 3;
    let t = 0;
    return (a: PartAnimInput) => {
      t += a.dt;
      let s = 0.02;
      if (t > next) {
        const p = (t - next) / 0.16;
        s = p < 1 ? Math.sin(p * Math.PI) : 0.02;
        if (p >= 1) {
          next = t + 2 + Math.random() * 4;
        }
      }
      for (const b of bones) b.scale.y = Math.max(0.02, s);
    };
  };
}

// ------------------------------------------------------------------ bucket

registerPartBuilder(
  'bucket',
  definePart(
    'bucket',
    (k) => {
      neck(k);
      // the pail: wider at the bottom (it is upside down), with a rolled rim
      k.lathe(M.paint, [
        [0, 0.04],
        [0.36, 0.05],
        [0.38, 0.09],
        [0.35, 0.12],
        [0.31, 0.5],
        [0.29, 0.56],
        [0, 0.57],
      ], [0, 0, 0], undefined, 24);
      k.torus(M.iron, 0.37, 0.03, [0, 0.08, 0], undefined, 26);
      k.torus(M.team, 0.325, 0.022, [0, 0.36, 0], undefined, 26);
      k.decal('d1', M.inkDark, [0.2, 0.28, 0.27], 0.11, [0, 0.62, 0]);
      // big round lamp eyes
      k.sym((s) => {
        k.ring(M.chrome, 0.11, 0.075, 0.07, [s * 0.13, 0.25, 0.31], [Math.PI / 2 - 0.1, 0, 0], 18, true);
        k.dome(M.teamGlow, 0.078, [s * 0.13, 0.25, 0.32], [Math.PI / 2 - 0.1, 0, 0], [1, 0.5, 1], 14, true);
        k.sphere(M.dark, 0.025, [s * 0.13, 0.25, 0.36], 1, 8);
        // handle pivots
        k.can(M.dark, 0.035, 0.035, 0.05, [s * 0.31, 0.44, 0], [0, 0, Math.PI / 2], 10);
      });
      // eyelids
      k.sym((s) => {
        k.bone(`lid${s}`, [s * 0.13, 0.34, 0.33]);
        k.on(`lid${s}`, () => k.rbox(M.paint, [0.2, 0.17, 0.04], [s * 0.13, 0.26, 0.37], [-0.1, 0, 0], 0.02));
      });
      // mouth grille dent
      k.rbox(M.dark, [0.16, 0.04, 0.03], [0, 0.12, 0.34], [-0.1, 0, 0], 0.015, 1);
      // swinging wire handle
      k.bone('handle', [0, 0.44, 0], 'root', SOFT);
      k.on('handle', () => {
        k.tube(M.steel, [
          [0.33, 0.44, 0],
          [0.3, 0.62, 0],
          [0.15, 0.73, 0],
          [0, 0.75, 0],
          [-0.15, 0.73, 0],
          [-0.3, 0.62, 0],
          [-0.33, 0.44, 0],
        ], 0.014, 20);
        k.can(M.wood, 0.03, 0.03, 0.18, [0, 0.75, 0], [0, 0, Math.PI / 2], 10);
      });
    },
    blinkRig(['lid1', 'lid-1']),
  ),
);

// ------------------------------------------------------------------ visor

registerPartBuilder(
  'visor',
  definePart(
    'visor',
    (k) => {
      neck(k, 0.15, false);
      k.can(M.dark, 0.05, 0.05, 0.1, [0, -0.02, 0], undefined, 10);
      // helmet: rounded dome on a jaw
      k.lathe(M.paint, [
        [0, 0.03],
        [0.28, 0.04],
        [0.36, 0.14],
        [0.38, 0.3],
        [0.35, 0.46],
        [0.24, 0.58],
        [0, 0.62],
      ], [0, 0, 0], undefined, 26, [1, 1, 1.08]);
      // visor band: dark recess + team glow strip
      k.add(visorBand(0.39, 0.13, 2.3), M.dark, [0, 0.33, 0], undefined, [1, 1, 1.08]);
      k.add(visorBand(0.4, 0.06, 2.0), M.teamGlow, [0, 0.33, 0], undefined, [1, 1, 1.08]);
      // crest fin
      k.profileX(M.team, [
        [-0.38, 0.4],
        [-0.1, 0.56],
        [0.22, 0.56],
        [0.1, 0.72],
        [-0.12, 0.76],
        [-0.36, 0.62],
      ], 0.07, [0, 0, 0], [0.04, 0.1, 0.04, 0.08, 0.1, 0.06], 0.02);
      // chin vent
      k.grille(M.iron, M.dark, 0.2, 0.08, 3, [0, 0.13, 0.37], [-0.25, 0, 0]);
      // ear discs
      k.sym((s) => {
        k.canX(M.iron, 0.1, 0.06, [s * 0.38, 0.32, 0], 16);
        k.canX(M.team, 0.06, 0.08, [s * 0.39, 0.32, 0], 12);
      });
      k.bone('ant', [0.39, 0.4, -0.02], 'root', SOFT);
      k.on('ant', () => k.antenna([0.39, 0.4, -0.02], 0.42, M.teamGlow, 0.01));
    },
  ),
);

function visorBand(R: number, h: number, arc: number) {
  // open lathe band around the front (arc centred on +Z)
  const prof: [number, number][] = [
    [R - 0.02, -h / 2],
    [R, -h / 2 + 0.015],
    [R, h / 2 - 0.015],
    [R - 0.02, h / 2],
  ];
  return S.lathe(prof, 20, -arc / 2, arc);
}
import * as S from './shapes';

// ------------------------------------------------------------------ lantern

registerPartBuilder(
  'lantern',
  definePart(
    'lantern',
    (k) => {
      neck(k, 0.14);
      k.lathe(M.brass, [
        [0, 0.02],
        [0.26, 0.03],
        [0.29, 0.08],
        [0.24, 0.12],
        [0, 0.12],
      ], [0, 0, 0], undefined, 22);
      // the big eyeball
      k.sphere(M.teamGlow, 0.21, [0, 0.33, 0], 1, 20);
      k.bone('pupil', [0, 0.33, 0]);
      k.on('pupil', () => {
        k.dome(M.dark, 0.09, [0, 0.33, 0.165], [Math.PI / 2, 0, 0], [1, 0.4, 1], 14);
        k.dome(M.white, 0.03, [0.03, 0.36, 0.2], [Math.PI / 2, 0, 0], [1, 0.4, 1], 8);
      });
      // cage bars
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
        const x = Math.cos(a);
        const z = Math.sin(a);
        k.tube(M.iron, [
          [x * 0.24, 0.1, z * 0.24],
          [x * 0.27, 0.33, z * 0.27],
          [x * 0.22, 0.54, z * 0.22],
        ], 0.014, 10);
      }
      k.torus(M.iron, 0.27, 0.018, [0, 0.33, 0], undefined, 26);
      // cap + ring handle
      k.lathe(M.paint, [
        [0, 0.52],
        [0.25, 0.52],
        [0.27, 0.56],
        [0.18, 0.63],
        [0.05, 0.66],
        [0, 0.66],
      ], [0, 0, 0], undefined, 22);
      k.torus(M.team, 0.255, 0.02, [0, 0.545, 0], undefined, 24);
      k.can(M.dark, 0.03, 0.03, 0.06, [0, 0.68, 0], undefined, 8);
      k.bone('ring', [0, 0.7, 0], 'root', SOFT);
      k.on('ring', () => k.torus(M.brass, 0.07, 0.014, [0, 0.77, 0], [Math.PI / 2, 0, 0], 16));
    },
    (ctx) => {
      const pupil = ctx.bone('pupil');
      return (a) => {
        // the eye darts about
        const t = a.time;
        pupil.rotation.y = Math.sin(t * 0.7) * 0.35 + (Math.sin(t * 3.1) > 0.95 ? 0.2 : 0);
        pupil.rotation.x = Math.sin(t * 0.5 + 1) * 0.15;
      };
    },
  ),
);

// ------------------------------------------------------------------ periscope

registerPartBuilder(
  'periscope',
  definePart(
    'periscope',
    (k) => {
      neck(k, 0.12);
      k.rbox(M.paint, [0.56, 0.32, 0.46], [0, 0.2, 0.02], undefined, 0.1);
      k.rbox(M.team, [0.58, 0.06, 0.48], [0, 0.33, 0.02], undefined, 0.03);
      // two small eyes + mouth grille
      k.sym((s) => {
        k.lamp(M.iron, M.teamGlow, 0.045, [s * 0.14, 0.22, 0.25]);
        k.bolt(M.steel, 0.02, [s * 0.25, 0.08, 0.25], [0, 0, 1]);
      });
      k.grille(M.dark, M.iron, 0.2, 0.08, 3, [0, 0.1, 0.25]);
      k.decal('ring', M.inkDark, [0.285, 0.2, 0.02], 0.14, [0, Math.PI / 2, 0]);
      // periscope tube on a spring bone
      k.can(M.dark, 0.08, 0.09, 0.06, [0, 0.38, -0.1], undefined, 14);
      k.bone('scope', [0, 0.38, -0.1], 'root', SPRING);
      k.on('scope', () => {
        k.can(M.steel, 0.05, 0.05, 0.4, [0, 0.6, -0.1], undefined, 12);
        k.ring(M.iron, 0.065, 0.045, 0.04, [0, 0.5, -0.1], undefined, 12);
        k.rbox(M.paint, [0.14, 0.16, 0.22], [0, 0.82, -0.04], undefined, 0.05);
        k.lamp(M.chrome, M.teamGlow, 0.05, [0, 0.83, 0.075]);
        k.rbox(M.team, [0.16, 0.03, 0.26], [0, 0.91, -0.03], undefined, 0.012);
      });
    },
  ),
);
