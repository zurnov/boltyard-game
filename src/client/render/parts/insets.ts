// Batteries and device pods.
//
// Batteries: origin = socket_battery on the shell's back; the pack is ~0.3 wide, 0.55 tall,
// its front (+Z) face against the shell's battery plate.
//   cell   — one fat green cell with a label band, terminal cap and glowing charge bars
//   tank   — a blue capacitor rack showing three glass cells behind a frame
//   dynamo — a yellow drum generator wound with copper, glowing core, spinning rotor
//
// Devices: origin = socket_device on the shell's top-rear shoulder; a carried pod in a
// cradle (~0.32 across). Right-hand pods are mirrored by robotModel.
//   mine / drainmine / tarmine — racks of puck mines (yellow / blue glowing / tar canister)
//   pal / torch / lob — folded mini turrets (twin gun / flame nozzle / mortar tube)
//   bulkhead — a folded stack of shield panels;  ping — a spinning radar dish;
//   veil — a violet crystal in counter-rotating rings

import { Kit, M, definePart, type MatSpec } from './kit';
import { registerPartBuilder } from './registry';

// ------------------------------------------------------------------ batteries

function straps(k: Kit, r: number, ys: number[]): void {
  for (const y of ys) {
    k.torus(M.dark, r + 0.012, 0.016, [0, y, 0], undefined, 20);
    k.rbox(M.iron, [0.07, 0.05, 0.06], [0, y, 0.15], undefined, 0.015);
  }
}

registerPartBuilder(
  'cell',
  definePart('cell', (k) => {
    k.can(M.green, 0.135, 0.135, 0.44, [0, -0.02, 0], undefined, 22, 0.04);
    k.can(M.cream, 0.138, 0.138, 0.16, [0, 0.02, 0], undefined, 22, 0.01);
    k.decal('bolt', M.inkDark, [0, 0.02, -0.139], 0.12, [0, Math.PI, 0]);
    k.can(M.brass, 0.05, 0.06, 0.06, [0, 0.23, 0], undefined, 12);
    k.can(M.dark, 0.11, 0.12, 0.04, [0, -0.25, 0], undefined, 18);
    straps(k, 0.135, [-0.14, 0.15]);
    for (let i = 0; i < 4; i++) k.rbox(i < 3 ? M.greenGlow : M.dark, [0.08, 0.025, 0.02], [-0.07, -0.1 + i * 0.04, -0.13], undefined, 0.008, 1);
    k.cable(M.red, [0.03, 0.26, 0], [0.05, 0.2, 0.17], 0.015, 0.04);
  }),
);

registerPartBuilder(
  'tank',
  definePart('tank', (k) => {
    k.rbox(M.blue, [0.32, 0.12, 0.28], [0, 0.22, 0], undefined, 0.04);
    k.rbox(M.blue, [0.32, 0.1, 0.28], [0, -0.23, 0], undefined, 0.04);
    k.sym((s) => k.rbox(M.dark, [0.04, 0.4, 0.04], [s * 0.14, 0, -0.12], undefined, 0.012));
    for (const x of [-0.09, 0, 0.09]) {
      k.can(M.glass, 0.045, 0.045, 0.34, [x, 0, -0.02], undefined, 12, 0.01);
      k.can(M.glow, 0.02, 0.02, 0.3, [x, 0, -0.02], undefined, 8);
    }
    k.rbox(M.blue, [0.32, 0.4, 0.06], [0, 0, 0.12], undefined, 0.02);
    k.sym((s) => k.can(s > 0 ? M.red : M.dark, 0.03, 0.03, 0.05, [s * 0.08, 0.3, 0], undefined, 10));
    k.tube(M.dark, [
      [-0.12, 0.28, 0.05],
      [0, 0.36, 0.05],
      [0.12, 0.28, 0.05],
    ], 0.016, 10);
    k.decal('d2', M.ink, [0.0, 0.22, -0.141], 0.1, [0, Math.PI, 0]);
  }),
);

registerPartBuilder(
  'dynamo',
  definePart(
    'dynamo',
    (k) => {
      k.can(M.yellow, 0.13, 0.13, 0.42, [0, -0.04, 0], undefined, 22, 0.03);
      for (let i = 0; i < 6; i++) k.torus(M.copper, 0.135, 0.018, [0, -0.17 + i * 0.05, 0], undefined, 20);
      k.rbox(M.warmGlow, [0.04, 0.26, 0.02], [0, -0.04, -0.13], undefined, 0.01, 1);
      k.can(M.dark, 0.1, 0.12, 0.05, [0, 0.19, 0], undefined, 16);
      k.can(M.dark, 0.12, 0.1, 0.05, [0, -0.27, 0], undefined, 16);
      straps(k, 0.13, [0.12]);
      k.bone('rotor', [0, 0.25, 0]);
      k.on('rotor', () => {
        k.can(M.steel, 0.03, 0.03, 0.06, [0, 0.24, 0], undefined, 8);
        for (let i = 0; i < 4; i++) k.rbox(M.red, [0.2, 0.012, 0.04], [0, 0.27, 0], [0.3, (i / 4) * Math.PI, 0], 0.006, 1);
      });
    },
    (ctx) => {
      const r = ctx.bone('rotor');
      return (a) => {
        r.rotation.y += a.dt * 9;
      };
    },
  ),
);

// ------------------------------------------------------------------ devices

/** Common cradle: base plate with two straps; returns nothing (adds to kit). */
function cradle(k: Kit, w = 0.32, d = 0.3): void {
  k.rbox(M.dark, [w, 0.05, d], [0, 0.025, 0], undefined, 0.02);
  k.sym((s) => {
    k.rbox(M.iron, [0.04, 0.12, d * 0.9], [s * (w / 2 - 0.03), 0.08, 0], undefined, 0.015);
    k.bolt(M.steel, 0.014, [s * (w / 2 - 0.01), 0.1, d * 0.3], [s, 0, 0]);
    k.bolt(M.steel, 0.014, [s * (w / 2 - 0.01), 0.1, -d * 0.3], [s, 0, 0]);
  });
}

function mineRack(id: string, cap: MatSpec, button: MatSpec, ring?: MatSpec): void {
  registerPartBuilder(
    id,
    definePart(id, (k) => {
      cradle(k);
      for (let i = 0; i < 3; i++) {
        const y = 0.09 + i * 0.075;
        k.can(M.dark, 0.12, 0.12, 0.035, [0, y, 0], undefined, 18, 0.012);
        k.can(cap, 0.11, 0.115, 0.035, [0, y + 0.03, 0], undefined, 18, 0.012);
        if (ring) k.torus(ring, 0.1, 0.008, [0, y + 0.05, 0], undefined, 16);
      }
      k.can(button, 0.035, 0.035, 0.03, [0, 0.33, 0], undefined, 10);
      k.rod(M.iron, [0.13, 0.05, 0.1], [0.13, 0.3, 0.1], 0.012);
      k.rod(M.iron, [-0.13, 0.05, 0.1], [-0.13, 0.3, 0.1], 0.012);
      k.rod(M.iron, [0.13, 0.05, -0.1], [0.13, 0.3, -0.1], 0.012);
      k.rod(M.iron, [-0.13, 0.05, -0.1], [-0.13, 0.3, -0.1], 0.012);
    }),
  );
}

mineRack('mine', M.mustard, M.red);
mineRack('drainmine', M.blue, M.glow, M.glow);

registerPartBuilder(
  'tarmine',
  definePart('tarmine', (k) => {
    cradle(k);
    k.can(M.black, 0.11, 0.12, 0.26, [0, 0.18, 0], undefined, 18, 0.03);
    k.can(M.hazard, 0.122, 0.122, 0.06, [0, 0.2, 0], undefined, 18, 0.01);
    k.can(M.dark, 0.08, 0.08, 0.03, [0, 0.325, 0], undefined, 14);
    // gooey drips
    k.sphere(M.black, 0.035, [0.06, 0.34, 0.03], [1, 0.7, 1], 10);
    k.sphere(M.black, 0.025, [0.1, 0.27, 0.08], [1, 1.5, 1], 8);
    k.sphere(M.black, 0.02, [-0.09, 0.3, 0.07], [1, 1.6, 1], 8);
  }),
);

registerPartBuilder(
  'pal',
  definePart('pal', (k) => {
    cradle(k);
    k.dome(M.team, 0.14, [0, 0.08, 0], undefined, [1, 0.9, 1], 18);
    k.torus(M.dark, 0.14, 0.015, [0, 0.085, 0], undefined, 18);
    k.sym((s) => k.canZ(M.dark, 0.022, 0.02, 0.2, [s * 0.04, 0.15, 0.16], 8));
    k.lamp(M.iron, M.teamGlow, 0.025, [0, 0.19, 0.11], [-0.5, 0, 0]);
  }),
);

registerPartBuilder(
  'torch',
  definePart('torch', (k) => {
    cradle(k);
    k.canZ(M.red, 0.08, 0.08, 0.24, [0, 0.13, -0.02], 16);
    k.can(M.hazard, 0.082, 0.082, 0.05, [0, 0.13, -0.02], [Math.PI / 2, 0, 0], 16, 0.01);
    k.latheZ(M.iron, [
      [0.03, 0.08],
      [0.035, 0.16],
      [0.05, 0.22],
      [0.04, 0.22],
    ], [0, 0.13, 0], 12);
    k.sphere(M.hotGlow, 0.018, [0, 0.1, 0.22], 1, 8);
  }),
);

registerPartBuilder(
  'lob',
  definePart('lob', (k) => {
    cradle(k);
    k.can(M.dark, 0.06, 0.06, 0.08, [0, 0.09, 0], undefined, 12);
    k.group([0, 0.16, 0], [-0.7, 0, 0], () => {
      k.lathe(M.olive, [
        [0.0, -0.04],
        [0.07, -0.04],
        [0.075, 0.18],
        [0.09, 0.2],
        [0.06, 0.21],
        [0.0, 0.21],
      ], [0, 0, 0], undefined, 14);
      k.dome(M.red, 0.05, [0, 0.21, 0], undefined, [1, 0.8, 1], 10);
    });
    k.rod(M.iron, [0.08, 0.06, 0.05], [0.08, 0.17, 0.0], 0.014);
  }),
);

registerPartBuilder(
  'bulkhead',
  definePart('bulkhead', (k) => {
    cradle(k, 0.36, 0.26);
    for (let i = 0; i < 4; i++) {
      k.group([0, 0.11 + i * 0.05, 0], [0, 0, (i % 2 ? 1 : -1) * 0.04], () => {
        k.rbox(M.team, [0.34, 0.04, 0.24], [0, 0, 0], undefined, 0.012);
        k.rbox(M.hazard, [0.35, 0.042, 0.04], [0, 0, 0.1], undefined, 0.01, 1);
      });
    }
    k.sym((s) => k.rod(M.dark, [s * 0.14, 0.05, 0.13], [s * 0.14, 0.3, 0.13], 0.012));
  }),
);

registerPartBuilder(
  'ping',
  definePart(
    'ping',
    (k) => {
      cradle(k, 0.26, 0.26);
      k.can(M.iron, 0.03, 0.04, 0.14, [0, 0.1, 0], undefined, 10);
      k.bone('dish', [0, 0.17, 0]);
      k.on('dish', () => {
        k.group([0, 0.22, 0], [-1.0, 0, 0], () => {
          k.lathe(M.white, [
            [0.0, 0.0],
            [0.08, 0.01],
            [0.15, 0.04],
            [0.16, 0.05],
            [0.14, 0.05],
            [0.07, 0.025],
            [0.0, 0.015],
          ], [0, 0, 0], undefined, 18);
          k.rod(M.iron, [0, 0.02, 0], [0, 0.11, 0], 0.008, 6);
          k.sphere(M.greenGlow, 0.02, [0, 0.12, 0], 1, 8);
        });
        k.can(M.team, 0.035, 0.035, 0.06, [0, 0.19, 0], undefined, 10);
      });
    },
    (ctx) => {
      const d = ctx.bone('dish');
      return (a) => {
        d.rotation.y += a.dt * 2.2;
      };
    },
  ),
);

registerPartBuilder(
  'veil',
  definePart(
    'veil',
    (k) => {
      cradle(k, 0.26, 0.26);
      k.can(M.dark, 0.08, 0.1, 0.06, [0, 0.08, 0], undefined, 14);
      k.lathe(M.purpleGlow, [
        [0, 0.1],
        [0.06, 0.19],
        [0.04, 0.32],
        [0, 0.36],
      ], [0, 0, 0], undefined, 6);
      k.bone('r1', [0, 0.22, 0]);
      k.bone('r2', [0, 0.22, 0]);
      k.on('r1', () => k.torus(M.brass, 0.12, 0.01, [0, 0.22, 0], [0.5, 0, 0], 22));
      k.on('r2', () => k.torus(M.plum, 0.1, 0.01, [0, 0.22, 0], [-0.6, 0, 0.3], 22));
    },
    (ctx) => {
      const r1 = ctx.bone('r1');
      const r2 = ctx.bone('r2');
      return (a) => {
        r1.rotation.y += a.dt * 1.7;
        r2.rotation.y -= a.dt * 2.3;
      };
    },
  ),
);
