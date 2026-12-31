// Barrel meshes. Origin = socket_barrel on the mechanism; the barrel runs along +Z and its
// `muzzle` socket sits at the visual tip. Everything except the mount collar rides a recoil
// bone (`fire()` kicks it back); rotary barrels also spin while firing. Each look says what
// it fires:
//
//  rapid      rivet (L) finned stub + rivet hopper · hammer (M) three-barrel rotary + drum
//  pellets    pepper (L) five-bore pepperbox · slag (H) side-by-side scattergun + shell belt
//  energy     zapper (L) coil rod with a glowing ball · lancet (M) twin prongs, glowing core
//  precision  dartline (L) slim long barrel + scope · longshot (H) huge rifle, brake, scope
//  projectile needle (L) pressure tank + needle tip
//  aoe        fizz (L) fizzy bottle launcher · volley (M) 2×2 rocket pod · haymaker (H) mortar
//  cone       spritz (L) pump sprayer with fan nozzle · furnace (M) flamer + fuel tank
//  penetrate  piercer (M) fluted drill bit with violet core

import * as THREE from 'three';
import { Kit, M, definePart, type RigContext } from './kit';
import { registerPartBuilder, type PartAnimInput } from './registry';
import * as S from './shapes';

export interface BarrelOpts {
  tip: number;
  kick: number;
  spin?: number;
}

export function barrel(id: string, o: BarrelOpts, build: (k: Kit) => void, mount: (k: Kit) => void = defaultMount): void {
  registerPartBuilder(
    id,
    definePart(
      id,
      (k) => {
        k.socket('muzzle', [0, 0, o.tip]);
        mount(k);
        k.bone('kick', [0, 0, 0]);
        if (o.spin) k.bone('spin', [0, 0, 0], 'kick');
        k.on('kick', () => build(k));
      },
      (ctx: RigContext) => {
        const kick = ctx.bone('kick');
        const spin = ctx.bones.get('spin');
        let kv = 0;
        let sv = 0;
        ctx.view.fire = () => {
          kv = 1;
          sv = 1;
        };
        return (a: PartAnimInput) => {
          kv = Math.max(0, kv - a.dt * 7);
          kick.position.z = -kv * kv * o.kick;
          if (spin) {
            sv = Math.max(0, sv - a.dt * 1.2);
            spin.rotation.z += a.dt * (o.spin ?? 0) * sv;
          }
        };
      },
    ),
  );
}

export function defaultMount(k: Kit): void {
  k.can(M.dark, 0.075, 0.075, 0.06, [0, 0, 0.02], [Math.PI / 2, 0, 0], 14);
}

const Z = Math.PI / 2;

// ------------------------------------------------------------------ rapid

barrel('rivet', { tip: 0.66, kick: 0.05 }, (k) => {
  k.canZ(M.iron, 0.055, 0.05, 0.62, [0, 0, 0.33], 12);
  // cooling fins: solid discs (a ring's inner wall would be buried in the barrel anyway)
  const fin = S.canProfile(0.075, 0.075, 0.03, 0.011, 1);
  for (let i = 0; i < 5; i++) k.lathe(M.steel, fin, [0, 0, 0.12 + i * 0.07], [Z, 0, 0], 12);
  k.latheZ(M.dark, [
    [0.05, 0.56],
    [0.07, 0.6],
    [0.07, 0.66],
    [0.045, 0.66],
  ], [0, 0, 0], 12);
  // rivet hopper on top
  k.rbox(M.team, [0.12, 0.12, 0.22], [0, 0.13, 0.16], undefined, 0.03);
  for (let i = 0; i < 4; i++) k.rivet(M.brass, 0.025, [0, 0.19, 0.08 + i * 0.055], [0, 1, 0]);
  k.rbox(M.dark, [0.04, 0.06, 0.04], [0, 0.07, 0.24], undefined, 0.01);
});

barrel('hammer', { tip: 0.86, kick: 0.03, spin: 28 }, (k) => {
  k.can(M.dark, 0.13, 0.13, 0.2, [0, 0, 0.12], [Z, 0, 0], 16);
  k.can(M.mustard, 0.1, 0.1, 0.2, [0.17, -0.02, 0.12], [0, 0, Z], 16);
  k.can(M.dark, 0.06, 0.06, 0.22, [0.17, -0.02, 0.12], [0, 0, Z], 12);
  k.on('spin', () => {
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2;
      k.canZ(M.steel, 0.035, 0.035, 0.66, [Math.cos(a) * 0.065, Math.sin(a) * 0.065, 0.53], 10);
    }
    k.can(M.iron, 0.11, 0.11, 0.04, [0, 0, 0.45], [Z, 0, 0], 14);
    k.can(M.iron, 0.11, 0.11, 0.05, [0, 0, 0.82], [Z, 0, 0], 14);
    k.canZ(M.dark, 0.03, 0.03, 0.66, [0, 0, 0.53], 8);
  });
});

// ------------------------------------------------------------------ pellets

barrel('pepper', { tip: 0.5, kick: 0.07, spin: 6 }, (k) => {
  k.on('spin', () => {
    k.can(M.paint, 0.13, 0.13, 0.36, [0, 0, 0.28], [Z, 0, 0], 16, 0.03);
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      k.canZ(M.iron, 0.035, 0.04, 0.06, [Math.cos(a) * 0.075, Math.sin(a) * 0.075, 0.47], 10);
      k.can(M.dark, 0.025, 0.025, 0.012, [Math.cos(a) * 0.075, Math.sin(a) * 0.075, 0.5], [Z, 0, 0], 8);
      k.box(M.dark, [0.012, 0.02, 0.3], [Math.cos(a + 0.6) * 0.13, Math.sin(a + 0.6) * 0.13, 0.28]);
    }
  });
  k.ring(M.brass, 0.14, 0.11, 0.05, [0, 0, 0.12], [Z, 0, 0], 16);
});

barrel('slag', { tip: 0.86, kick: 0.09 }, (k) => {
  k.sym((s) => {
    k.canZ(M.iron, 0.08, 0.075, 0.8, [s * 0.08, 0, 0.44], 14);
    k.ring(M.steel, 0.09, 0.06, 0.06, [s * 0.08, 0, 0.82], [Z, 0, 0], 14);
  });
  k.rbox(M.wood, [0.3, 0.13, 0.36], [0, -0.08, 0.2], undefined, 0.05);
  k.rbox(M.steel, [0.06, 0.03, 0.8], [0, 0.07, 0.44], undefined, 0.01);
  // shell belt on the side
  k.rbox(M.dark, [0.04, 0.1, 0.34], [0.17, -0.04, 0.22], undefined, 0.015);
  for (let i = 0; i < 5; i++) {
    k.can(M.red, 0.022, 0.022, 0.08, [0.2, -0.04, 0.08 + i * 0.07], [0, 0, Z], 8, 0.005);
    k.can(M.brass, 0.024, 0.024, 0.02, [0.23, -0.04, 0.08 + i * 0.07], [0, 0, Z], 8, 0.005);
  }
});

// ------------------------------------------------------------------ energy

barrel('zapper', { tip: 0.78, kick: 0.03 }, (k) => {
  k.canZ(M.copper, 0.03, 0.03, 0.62, [0, 0, 0.32], 10);
  for (const [z, r] of [
    [0.16, 0.06],
    [0.3, 0.075],
    [0.44, 0.09],
  ] as const) {
    k.torus(M.glow, r, 0.014, [0, 0, z], [Z, 0, 0], 18);
    k.can(M.cream, r * 0.7, r * 0.7, 0.03, [0, 0, z], [Z, 0, 0], 12);
  }
  k.sym((s) => k.tube(M.steel, [
    [s * 0.04, 0, 0.5],
    [s * 0.1, 0, 0.6],
    [s * 0.08, 0, 0.72],
  ], 0.012, 8));
  k.sphere(M.glow, 0.055, [0, 0, 0.72], 1, 12);
});

barrel('lancet', { tip: 0.96, kick: 0.05 }, (k) => {
  k.sym((s) => {
    k.rbox(M.steel, [0.04, 0.07, 0.86], [s * 0.07, 0, 0.47], undefined, 0.015);
    k.rbox(M.dark, [0.05, 0.08, 0.1], [s * 0.07, 0, 0.88], undefined, 0.02);
  });
  k.canZ(M.glow, 0.018, 0.018, 0.78, [0, 0, 0.5], 8);
  for (let i = 0; i < 3; i++) k.torus(M.copper, 0.1, 0.02, [0, 0, 0.1 + i * 0.05], [Z, 0, 0], 16);
  k.can(M.cream, 0.09, 0.09, 0.04, [0, 0, 0.26], [Z, 0, 0], 14);
  k.can(M.cream, 0.09, 0.09, 0.04, [0, 0, 0.62], [Z, 0, 0], 14);
  k.can(M.glow, 0.04, 0.04, 0.02, [0, 0, 0.92], [Z, 0, 0], 10);
});

// ------------------------------------------------------------------ precision

barrel('dartline', { tip: 0.92, kick: 0.04 }, (k) => {
  k.canZ(M.steel, 0.04, 0.03, 0.9, [0, 0, 0.45], 10);
  k.canZ(M.paint, 0.06, 0.055, 0.28, [0, 0, 0.14], 12);
  k.latheZ(M.brass, [
    [0.035, 0.86],
    [0.045, 0.88],
    [0.02, 0.94],
    [0.0, 0.95],
  ], [0, 0, 0], 10);
  // scope
  k.canZ(M.dark, 0.035, 0.04, 0.3, [0, 0.11, 0.2], 12);
  k.can(M.glass, 0.032, 0.032, 0.01, [0, 0.11, 0.355], [Z, 0, 0], 10);
  k.rbox(M.dark, [0.03, 0.06, 0.04], [0, 0.065, 0.2], undefined, 0.01);
  // little stabiliser fins
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + Math.PI / 2;
    k.rbox(M.team, [0.012, 0.06, 0.1], [Math.cos(a) * 0.05, Math.sin(a) * 0.05, 0.72], [0, 0, a - Math.PI / 2], 0.004, 1);
  }
});

barrel('longshot', { tip: 1.32, kick: 0.12 }, (k) => {
  k.canZ(M.iron, 0.07, 0.05, 1.2, [0, 0, 0.62], 14);
  k.canZ(M.paint, 0.1, 0.09, 0.34, [0, 0, 0.18], 16);
  // muzzle brake
  k.rbox(M.dark, [0.13, 0.1, 0.16], [0, 0, 1.24], undefined, 0.03);
  k.sym((s) => k.rbox(M.iron, [0.02, 0.06, 0.03], [s * 0.066, 0, 1.22], undefined, 0.006, 1));
  // big scope
  k.canZ(M.dark, 0.06, 0.07, 0.46, [0, 0.17, 0.26], 16);
  k.ring(M.team, 0.08, 0.06, 0.05, [0, 0.17, 0.49], [Z, 0, 0], 14);
  k.can(M.glass, 0.062, 0.062, 0.01, [0, 0.17, 0.51], [Z, 0, 0], 14);
  k.can(M.iron, 0.03, 0.03, 0.06, [0, 0.25, 0.26], undefined, 8);
  k.can(M.iron, 0.03, 0.03, 0.06, [0.07, 0.17, 0.26], [0, 0, Z], 8);
  k.sym((s) => k.rod(M.dark, [s * 0.03, 0.1, 0.14], [s * 0.03, 0.06, 0.38], 0.012));
  // folded bipod
  k.sym((s) => k.rod(M.steel, [s * 0.04, -0.07, 0.8], [s * 0.05, -0.08, 0.5], 0.012));
  k.rbox(M.cream, [0.06, 0.04, 0.12], [0, -0.06, 0.82], undefined, 0.015);
});

// ------------------------------------------------------------------ projectile

barrel('needle', { tip: 0.86, kick: 0.06 }, (k) => {
  k.canZ(M.cream, 0.055, 0.05, 0.7, [0, 0, 0.37], 12);
  k.ring(M.red, 0.065, 0.045, 0.04, [0, 0, 0.7], [Z, 0, 0], 12);
  k.latheZ(M.chrome, [
    [0.02, 0.7],
    [0.02, 0.76],
    [0.0, 0.88],
  ], [0, 0, 0], 8);
  // pressure tank below with a gauge
  k.canZ(M.red, 0.06, 0.06, 0.34, [0, -0.11, 0.22], 14, 0.05);
  k.gauge([0, -0.11, 0.4], 0.035);
  k.tube(M.rubber, [
    [0, -0.08, 0.05],
    [0, -0.02, 0.0],
    [0, 0, 0.08],
  ], 0.014, 8);
});

// ------------------------------------------------------------------ aoe

barrel('fizz', { tip: 0.68, kick: 0.07 }, (k) => {
  // soda bottle lying forward
  k.latheZ(M.mint, [
    [0.0, 0.05],
    [0.1, 0.06],
    [0.115, 0.1],
    [0.115, 0.36],
    [0.09, 0.46],
    [0.05, 0.54],
    [0.05, 0.62],
  ], [0, 0, 0], 16);
  k.can(M.cream, 0.118, 0.118, 0.12, [0, 0, 0.24], [Z, 0, 0], 16, 0.005);
  k.decal('star', M.inkRed, [0, 0.12, 0.24], 0.08, [-Z, 0, 0]);
  k.gear(M.red, 0.065, 12, 0.04, [0, 0, 0.64], undefined, 0.035);
  // CO2 bulb
  k.canZ(M.steel, 0.035, 0.035, 0.16, [0.12, -0.06, 0.1], 10, 0.03);
});

barrel('volley', { tip: 0.66, kick: 0.05 }, (k) => {
  k.rbox(M.paintPanel, [0.36, 0.36, 0.56], [0, 0.02, 0.3], undefined, 0.06);
  k.rbox(M.hazard, [0.37, 0.37, 0.08], [0, 0.02, 0.1], undefined, 0.04);
  for (const [x, y] of [
    [0.085, 0.105],
    [-0.085, 0.105],
    [0.085, -0.065],
    [-0.085, -0.065],
  ] as const) {
    k.can(M.dark, 0.06, 0.06, 0.04, [x, y, 0.58], [Z, 0, 0], 12);
    k.latheZ(M.cream, [
      [0.04, 0.5],
      [0.04, 0.6],
      [0.0, 0.66],
    ], [x, y, 0], 10);
    k.can(M.red, 0.042, 0.042, 0.02, [x, y, 0.6], [Z, 0, 0], 10);
  }
  k.rod(M.dark, [0.19, 0.12, 0.18], [0.19, 0.12, 0.42], 0.02);
});

barrel('haymaker', { tip: 0.86, kick: 0.14 }, (k) => {
  k.latheZ(M.iron, [
    [0.0, 0.0],
    [0.16, 0.02],
    [0.18, 0.14],
    [0.15, 0.3],
    [0.13, 0.62],
    [0.16, 0.7],
    [0.19, 0.78],
    [0.19, 0.84],
    [0.14, 0.86],
    [0.11, 0.8],
  ], [0, 0, 0], 20);
  for (const z of [0.3, 0.5]) k.torus(M.team, 0.14, 0.02, [0, 0, z], [Z, 0, 0], 18);
  k.can(M.dark, 0.11, 0.11, 0.02, [0, 0, 0.8], [Z, 0, 0], 16);
  k.rivets(M.steel, [0.0, 0.17, 0.06], [0.0, 0.17, 0.22], 3, 0.02, [0, 1, 0]);
  // spare shells rack
  k.rbox(M.dark, [0.06, 0.14, 0.26], [0.18, -0.02, 0.2], undefined, 0.02);
  for (let i = 0; i < 3; i++) {
    k.canX(M.brass, 0.035, 0.07, [0.22, -0.02, 0.12 + i * 0.08], 10);
    k.dome(M.red, 0.035, [0.255, -0.02, 0.12 + i * 0.08], [0, 0, -Z], [1, 0.9, 1], 8);
  }
});

// ------------------------------------------------------------------ cone

barrel('spritz', { tip: 0.74, kick: 0.03 }, (k) => {
  k.sphere(M.teal, 0.13, [0, 0, 0.16], [1, 1, 1.15], 16);
  k.torus(M.dark, 0.13, 0.015, [0, 0, 0.16], [Z, 0, 0], 18);
  // pump handle
  k.rod(M.steel, [0, 0.12, 0.16], [0, 0.24, 0.16], 0.015);
  k.rod(M.red, [-0.07, 0.24, 0.16], [0.07, 0.24, 0.16], 0.02);
  // wand + fan nozzle
  k.canZ(M.steel, 0.025, 0.025, 0.42, [0, -0.02, 0.48], 8);
  k.add(fanNozzle(), M.brass, [0, -0.02, 0.68]);
  k.tube(M.rubber, [
    [0.08, -0.08, 0.2],
    [0.12, -0.12, 0.3],
    [0.04, -0.06, 0.32],
  ], 0.015, 10);
});

function fanNozzle(): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(0.09, 0.03, 0.1, 12, 1, true);
  g.rotateX(Math.PI / 2);
  g.scale(1, 0.35, 1);
  g.userData.edge = 'none';
  return g;
}

barrel('furnace', { tip: 0.86, kick: 0.02 }, (k) => {
  // flared nozzle
  k.latheZ(M.iron, [
    [0.0, 0.0],
    [0.08, 0.0],
    [0.08, 0.5],
    [0.1, 0.7],
    [0.13, 0.82],
    [0.11, 0.84],
    [0.07, 0.74],
  ], [0, 0, 0], 16);
  k.can(M.copper, 0.105, 0.105, 0.06, [0, 0, 0.72], [Z, 0, 0], 16);
  // perforated heat shield
  k.canZ(M.dark, 0.11, 0.11, 0.3, [0, 0, 0.32], 16, 0.02);
  for (let i = 0; i < (S.quality.far ? 0 : 4); i++)
    for (let j = 0; j < 6; j++) {
      const a = (j / 6) * Math.PI * 2;
      const p: [number, number, number] = [Math.cos(a) * 0.112, Math.sin(a) * 0.112, 0.22 + i * 0.065];
      // low level: the glowing holes as plain blocks (12 triangles, not ~50)
      if (S.quality.low) k.box(M.hotGlow, [0.025, 0.01, 0.025], p, [0, 0, a - Math.PI / 2]);
      else k.can(M.hotGlow, 0.014, 0.014, 0.01, p, [0, 0, a - Math.PI / 2], 6);
    }
  // fuel tank under
  k.canZ(M.red, 0.075, 0.075, 0.36, [0, -0.16, 0.2], 14, 0.06);
  k.can(M.hazard, 0.077, 0.077, 0.06, [0, -0.16, 0.2], [Z, 0, 0], 14, 0.01);
  k.tube(M.rubber, [
    [0, -0.12, 0.38],
    [0, -0.08, 0.46],
    [0, -0.07, 0.5],
  ], 0.018, 8);
  // pilot light
  k.can(M.dark, 0.02, 0.02, 0.08, [0, -0.1, 0.8], [Z, 0, 0], 8);
  k.sphere(M.hotGlow, 0.025, [0, -0.1, 0.85], 1, 8);
});

// ------------------------------------------------------------------ penetrating

barrel('piercer', { tip: 0.9, kick: 0.04, spin: 22 }, (k) => {
  // chuck with jaws
  k.latheZ(M.dark, [
    [0.0, 0.0],
    [0.13, 0.0],
    [0.14, 0.12],
    [0.1, 0.22],
    [0.0, 0.22],
  ], [0, 0, 0], 16);
  k.torus(M.purpleGlow, 0.13, 0.018, [0, 0, 0.06], [Z, 0, 0], 18);
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2;
    k.rbox(M.steel, [0.04, 0.06, 0.08], [Math.cos(a) * 0.08, Math.sin(a) * 0.08, 0.25], [0, 0, a], 0.01);
  }
  k.on('spin', () => {
    // fluted drill bit: twisted stack of flats
    const n = 14;
    for (let i = 0; i < n; i++) {
      const t = i / n;
      const r = 0.075 * (1 - t * 0.75);
      k.box(M.steel, [r * 2, r * 0.6, 0.06], [0, 0, 0.26 + t * 0.6], [0, 0, t * Math.PI * 2.5]);
    }
    k.canZ(M.purpleGlow, 0.022, 0.006, 0.6, [0, 0, 0.56], 8);
    k.latheZ(M.steel, [
      [0.02, 0.84],
      [0.0, 0.92],
    ], [0, 0, 0], 8);
  });
});
