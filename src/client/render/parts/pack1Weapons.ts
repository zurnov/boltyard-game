// Content pack 1 mechanisms and barrels (§2.6b). Conventions as mechanisms.ts / barrels.ts.
//
// Mechanisms
//   steady  L — a gyro-stabilised mount: gimbal ring, spinning gyro, diagonal brace struts
//   twin    M — a wide saddle carrying TWO barrels side by side (socket_barrel0 / 1), with a
//               Y-shaped feed splitter; robotModel mounts a barrel on each and alternates kicks
//   ram     H — a heavy reinforced mount: armoured sleeve, studded ram collar, twin recoil
//               cylinders that compress on every shot
//
// Barrels (each says what it fires at battle distance)
//   sparkler    L energy pellets — trumpet bell full of glowing prongs, capacitor bulb
//   skipper     L ricochet      — letterbox slot launcher fed from a stack of skipping discs
//   stitch      L burst         — slim shrouded barrel, bobbing needle-bar bolt, thread spool
//   arc         M chain         — insulator column, copper coils, forked prongs, crackling orb
//   thumper     M lob           — short fat mortar tube cocked upward, shell nose in the mouth
//   slugger     M heavy slug    — thick barrel, bulbous muzzle brake, cycling lever, slug rack
//   churn       H spin-up       — six-barrel rotary; spin follows the weapon's spin-up / firing
//   sunbeam     H beam          — finned emitter, chrome reflector, big lens that blazes while
//                                 firing, fins heat up while the beam is held
//   scatterpack H cluster       — hex pack of seven tubes, bomblet noses, banded frame

import * as THREE from 'three';
import { SOCKETS, TWIN_BARREL_OFFSETS } from '../../../shared/robotLayout';
import { Kit, M, approach, definePart, type RigContext, type V3 } from './kit';
import { registerPartBuilder, type PartAnimInput } from './registry';
import * as S from './shapes';
import { defaultMount } from './barrels';
import { collar, hub, mech } from './mechanisms';

const Z = Math.PI / 2;
const BZ = SOCKETS.barrel[2];

/** Twin barrel spacing (± x from the arm axis): the shared layout's TWIN_BARREL_OFFSETS. */
export const TWIN_BARREL_X = Math.abs(TWIN_BARREL_OFFSETS[0]![0]);

// ------------------------------------------------------------------ mechanisms

mech(
  'steady',
  (k, s) => {
    hub(k, s);
    k.rbox(M.paint, [0.2, 0.2, 0.5], [0, 0.0, 0.14], undefined, 0.06);
    k.rbox(M.dark, [0.07, 0.035, 0.36], [0, 0.115, 0.14], undefined, 0.012);
    // diagonal brace struts with dampers back to the hub
    k.sym((x) => {
      k.rod(M.chrome, [x * 0.12, -0.08, -0.04], [x * 0.07, -0.12, 0.34], 0.014, 8);
      k.spring(M.mustard, 0.025, 0.16, 5, 0.006, [x * 0.1, -0.1, 0.1], [Z - 0.12, 0, 0]);
      k.can(M.iron, 0.03, 0.03, 0.05, [x * 0.07, -0.12, 0.35], [Z, 0, 0], 8);
    });
    k.rbox(M.dark, [0.18, 0.05, 0.08], [0, -0.12, 0.35], undefined, 0.015);
    // gimbal ring (wobbles gently as it stabilises) + gyro disc on top
    k.bone('gimbal', [0, 0, 0.2]);
    k.on('gimbal', () => {
      k.torus(M.team, 0.16, 0.018, [0, 0, 0.2], [Z, 0, 0], 22);
      k.sym((x) => k.can(M.iron, 0.025, 0.025, 0.05, [x * 0.15, 0, 0.2], [0, 0, Z], 8));
    });
    k.can(M.dark, 0.03, 0.03, 0.05, [0, 0.13, 0.04], undefined, 8);
    k.bone('gyro', [0, 0.17, 0.04]);
    k.on('gyro', () => {
      k.gear(M.brass, 0.075, 10, 0.025, [0, 0.17, 0.04], [Z, 0, 0], 0.02);
      k.can(M.red, 0.02, 0.02, 0.04, [0, 0.18, 0.04], undefined, 8);
    });
    collar(k, 0.095, M.team);
    k.rbox(M.iron, [0.15, 0.15, 0.14], [0, 0.0, -0.2], undefined, 0.04);
  },
  (ctx) => {
    const gyro = ctx.bone('gyro');
    const gimbal = ctx.bone('gimbal');
    let kick = 0;
    ctx.view.fire = () => (kick = 1);
    return (a: PartAnimInput) => {
      kick = Math.max(0, kick - a.dt * 4);
      gyro.rotation.y += a.dt * 18;
      gimbal.rotation.z = Math.sin(a.time * 3.1) * 0.04 + kick * 0.25 * Math.sin(a.time * 40);
    };
  },
  'L',
);

mech(
  'twin',
  (k, s) => {
    hub(k, s);
    // barrel k at SOCKETS.barrel + TWIN_BARREL_OFFSETS[k] (k = 0 on the robot's left, +X)
    TWIN_BARREL_OFFSETS.forEach((o, j) => k.socket(`socket_barrel${j}`, [SOCKETS.barrel[0] + o[0], SOCKETS.barrel[1] + o[1], BZ + o[2]]));
    // central spine + wide front yoke holding both barrel collars
    k.rbox(M.paint, [0.2, 0.22, 0.46], [0, 0.0, 0.08], undefined, 0.06);
    k.rbox(M.team, [0.66, 0.16, 0.16], [0, 0.0, 0.34], undefined, 0.05);
    k.rbox(M.dark, [0.6, 0.05, 0.1], [0, -0.1, 0.3], undefined, 0.02);
    k.sym((x) => {
      const bx = x * TWIN_BARREL_X;
      k.ring(M.steel, 0.12, 0.072, 0.07, [bx, 0, BZ - 0.03], [Z, 0, 0], 16);
      k.rivets(M.steel, [bx - 0.08, 0.085, 0.3], [bx + 0.08, 0.085, 0.3], 3, 0.013, [0, 1, 0]);
      // Y feed from the hopper to each barrel
      k.tube(M.copper, [
        [0, 0.2, 0.06],
        [bx * 0.5, 0.2, 0.2],
        [bx, 0.11, 0.3],
      ], 0.02, 10);
    });
    k.rbox(M.mustard, [0.16, 0.12, 0.18], [0, 0.18, 0.02], undefined, 0.03);
    k.can(M.dark, 0.04, 0.04, 0.03, [0, 0.25, 0.02], undefined, 8);
    // sync link bar across the barrels' breeches
    k.rod(M.chrome, [-TWIN_BARREL_X, 0.1, 0.42], [TWIN_BARREL_X, 0.1, 0.42], 0.014, 8);
    k.rbox(M.dark, [0.2, 0.2, 0.18], [0, 0.0, -0.24], undefined, 0.05);
  },
  undefined,
  'M',
);

mech(
  'ram',
  (k, s) => {
    hub(k, s);
    // armoured sleeve
    k.rbox(M.paint, [0.42, 0.38, 0.6], [0, 0.0, 0.12], undefined, 0.1);
    k.rbox(M.hazard, [0.36, 0.05, 0.3], [0, 0.19, 0.04], undefined, 0.02);
    k.sym((x) => {
      k.plate(M.iron, 0.48, 0.26, 0.05, [x * 0.215, 0.0, 0.14], [0, Z, 0], 0.07);
      k.rivets(M.steel, [x * 0.245, 0.09, -0.06], [x * 0.245, 0.09, 0.34], 4, 0.018, [x, 0, 0]);
      k.rivets(M.steel, [x * 0.245, -0.09, -0.06], [x * 0.245, -0.09, 0.34], 4, 0.018, [x, 0, 0]);
      // recoil cylinders: fixed barrel + chrome rod on a bone
      k.canZ(M.iron, 0.055, 0.055, 0.32, [x * 0.29, -0.06, 0.04], 12, 0.02);
      k.bone(`rod${x}`, [x * 0.29, -0.06, 0.2]);
      k.on(`rod${x}`, () => {
        k.canZ(M.chrome, 0.026, 0.026, 0.26, [x * 0.29, -0.06, 0.3], 10, 0.008);
        k.can(M.dark, 0.045, 0.045, 0.04, [x * 0.29, -0.06, 0.43], [Z, 0, 0], 10);
      });
    });
    // studded ram collar at the front
    k.ring(M.iron, 0.22, 0.12, 0.1, [0, 0, BZ - 0.06], [Z, 0, 0], 20);
    k.torus(M.team, 0.2, 0.025, [0, 0, BZ - 0.12], [Z, 0, 0], 20);
    for (let j = 0; j < 8; j++) {
      const a = (j / 8) * Math.PI * 2;
      k.dome(M.steel, 0.028, [Math.cos(a) * 0.18, Math.sin(a) * 0.18, BZ - 0.01], [Z, 0, 0], 1, 8);
    }
    // ribbed counterweight
    k.rbox(M.dark, [0.34, 0.32, 0.22], [0, 0.0, -0.3], undefined, 0.06);
    for (let i = 0; i < 3; i++) k.rbox(M.iron, [0.36, 0.34, 0.03], [0, 0, -0.38 + i * 0.07], undefined, 0.012, 1);
  },
  (ctx) => {
    const rods = [ctx.bone('rod1'), ctx.bone('rod-1')];
    let kv = 0;
    ctx.view.fire = () => (kv = 1);
    return (a: PartAnimInput) => {
      kv = Math.max(0, kv - a.dt * 3.5);
      for (const r of rods) r.position.z = r.userData.rest.z - kv * kv * 0.12;
    };
  },
  'H',
);

// ------------------------------------------------------------------ barrel helper

interface Barrel2 {
  /** Muzzle point (part space); a number = straight ahead at that z. */
  tip: number | V3;
  kick: number;
  /** Extra per-instance animation (spin, glow); `fire` is chained after the recoil kick. */
  rig?: (ctx: RigContext) => { fire?: () => void; animate?: (a: PartAnimInput) => void };
}

function barrel2(id: string, o: Barrel2, build: (k: Kit) => void, mount: (k: Kit) => void = defaultMount): void {
  registerPartBuilder(
    id,
    definePart(
      id,
      (k) => {
        k.socket('muzzle', typeof o.tip === 'number' ? [0, 0, o.tip] : o.tip);
        mount(k);
        k.bone('kick', [0, 0, 0]);
        k.on('kick', () => build(k));
      },
      (ctx) => {
        const kick = ctx.bone('kick');
        const extra = o.rig?.(ctx);
        let kv = 0;
        ctx.view.fire = () => {
          kv = 1;
          extra?.fire?.();
        };
        return (a: PartAnimInput) => {
          kv = Math.max(0, kv - a.dt * 7);
          kick.position.z = -kv * kv * o.kick;
          extra?.animate?.(a);
        };
      },
    ),
  );
}

// ------------------------------------------------------------------ sparkler (L energy pellets)

barrel2(
  'sparkler',
  {
    tip: 0.58,
    kick: 0.04,
    rig: (ctx) => {
      const core = ctx.bone('spark');
      let f = 0;
      return {
        fire: () => (f = 1),
        animate: (a) => {
          f = Math.max(0, f - a.dt * 5);
          const s = 0.8 + Math.sin(a.time * 23) * 0.08 + f * 0.6;
          core.scale.setScalar(s);
        },
      };
    },
  },
  (k) => {
    // capacitor bulb with a glowing core
    k.sphere(M.glass, 0.085, [0, 0.0, 0.12], 1, 14);
    k.bone('spark', [0, 0, 0.12], 'kick');
    k.on('spark', () => k.sphere(M.glow, 0.045, [0, 0, 0.12], 1, 10));
    k.torus(M.dark, 0.085, 0.014, [0, 0, 0.12], [Z, 0, 0], 16);
    for (let i = 0; i < 3; i++) k.torus(M.copper, 0.06, 0.016, [0, 0, 0.22 + i * 0.04], [Z, 0, 0], 14);
    k.can(M.cream, 0.05, 0.05, 0.03, [0, 0, 0.33], [Z, 0, 0], 12);
    // flared trumpet bell
    k.latheZ(M.iron, [
      [0.045, 0.33],
      [0.055, 0.42],
      [0.09, 0.5],
      [0.15, 0.56],
      [0.155, 0.58],
      [0.13, 0.57],
      [0.07, 0.5],
      [0.035, 0.42],
    ], [0, 0, 0], 16);
    k.torus(M.team, 0.15, 0.016, [0, 0, 0.565], [Z, 0, 0], 18);
    // glowing prongs fanned inside the bell
    for (let i = 0; i < 6; i += S.quality.far ? 2 : 1) {
      const a = (i / 6) * Math.PI * 2;
      const tip: V3 = [Math.cos(a) * 0.1, Math.sin(a) * 0.1, 0.57];
      k.rod(M.steel, [Math.cos(a) * 0.03, Math.sin(a) * 0.03, 0.42], tip, 0.008, 6);
      k.sphere(M.glow, 0.018, tip, 1, 6);
    }
  },
);

// ------------------------------------------------------------------ skipper (L ricochet)

barrel2('skipper', { tip: 0.62, kick: 0.06 }, (k) => {
  // flat launcher body with a letterbox slot muzzle
  k.rbox(M.teal, [0.24, 0.12, 0.46], [0, 0, 0.3], undefined, 0.04);
  k.rbox(M.dark, [0.3, 0.07, 0.1], [0, 0, 0.56], undefined, 0.03);
  k.rbox(M.team, [0.32, 0.03, 0.1], [0, 0.05, 0.56], undefined, 0.012);
  k.rbox(M.team, [0.32, 0.03, 0.1], [0, -0.05, 0.56], undefined, 0.012);
  k.rbox(M.black, [0.24, 0.025, 0.04], [0, 0, 0.6], undefined, 0.01, 1);
  k.decal('chevron', M.inkDark, [0, 0.062, 0.36], 0.12, [-Z, 0, Math.PI]);
  // stack of skipping discs in an open cage on top
  if (S.quality.far) k.can(M.red, 0.075, 0.075, 0.13, [0, 0.14, 0.2], undefined, 10, 0.01);
  else {
    for (let i = 0; i < 5; i++) k.can(i % 2 ? M.cream : M.red, 0.075, 0.075, 0.022, [0, 0.085 + i * 0.026, 0.2], undefined, 14, 0.008);
    k.sym((s) => k.rod(M.steel, [s * 0.085, 0.07, 0.2], [s * 0.085, 0.22, 0.2], 0.008, 6));
    k.rod(M.steel, [-0.085, 0.22, 0.2], [0.085, 0.22, 0.2], 0.008, 6);
  }
  // spring plunger out the back
  k.spring(M.steel, 0.035, 0.14, 5, 0.008, [0, 0, 0.0], [Z, 0, 0]);
  k.sphere(M.red, 0.035, [0, 0, 0.04], 1, 8);
});

// ------------------------------------------------------------------ stitch (L burst)

barrel2(
  'stitch',
  {
    tip: 0.68,
    kick: 0.03,
    rig: (ctx) => {
      const bar = ctx.bone('needle');
      const lamps = [0, 1, 2].map((i) => ctx.bone(`lamp${i}`));
      let shots = 0;
      let t = 0;
      return {
        fire: () => {
          shots++;
          t = 0;
        },
        animate: (a) => {
          t += a.dt;
          // needle bar hammers down on each shot; the three lamps count the burst
          const k = Math.max(0, 1 - t * 12);
          bar.position.y = bar.userData.rest.y - k * 0.05;
          const lit = t < 0.6 ? ((shots - 1) % 3) + 1 : 0;
          lamps.forEach((l, i) => l.scale.setScalar(i < lit ? 1 : 0.35));
        },
      };
    },
  },
  (k) => {
    k.rbox(M.cream, [0.14, 0.14, 0.24], [0, 0, 0.13], undefined, 0.04);
    k.canZ(M.dark, 0.05, 0.05, 0.3, [0, 0, 0.38], 12, 0.012);
    for (let i = 0; i < (S.quality.far ? 0 : 4); i++) k.ring(M.iron, 0.056, 0.045, 0.025, [0, 0, 0.27 + i * 0.07], [Z, 0, 0], 12);
    k.canZ(M.steel, 0.026, 0.022, 0.62, [0, 0, 0.36], 10);
    k.latheZ(M.brass, [
      [0.03, 0.62],
      [0.034, 0.66],
      [0.018, 0.68],
    ], [0, 0, 0], 10);
    // needle-bar bolt on top (bobs on every shot)
    k.rbox(M.dark, [0.06, 0.12, 0.06], [0, 0.11, 0.14], undefined, 0.015);
    k.bone('needle', [0, 0.16, 0.14], 'kick');
    k.on('needle', () => {
      k.rod(M.chrome, [0, 0.12, 0.14], [0, 0.26, 0.14], 0.012, 6);
      k.rbox(M.red, [0.05, 0.03, 0.05], [0, 0.26, 0.14], undefined, 0.01);
    });
    // thread-spool drum magazine on the side
    k.canX(M.wood, 0.075, 0.025, [0.12, 0, 0.14], 14);
    k.canX(M.team, 0.058, 0.07, [0.165, 0, 0.14], 14);
    k.canX(M.wood, 0.075, 0.025, [0.21, 0, 0.14], 14);
    // burst counter lamps
    for (let i = 0; i < 3; i++) {
      k.bone(`lamp${i}`, [-0.04 + i * 0.04, 0.075, 0.04], 'kick');
      k.on(`lamp${i}`, () => k.sphere(M.warmGlow, 0.014, [-0.04 + i * 0.04, 0.075, 0.04], 1, 6));
    }
  },
);

// ------------------------------------------------------------------ arc (M chain lightning)

barrel2(
  'arc',
  {
    tip: 0.84,
    kick: 0.03,
    rig: (ctx) => {
      const orb = ctx.bone('orb');
      let f = 0;
      return {
        fire: () => (f = 1),
        animate: (a) => {
          f = Math.max(0, f - a.dt * 4);
          // crackle: jittery flicker, bigger flash on a shot
          const n = Math.sin(a.time * 47) * Math.sin(a.time * 31.7);
          orb.scale.setScalar(0.75 + n * 0.15 + f * 0.7);
        },
      };
    },
  },
  (k) => {
    // insulator column with ceramic fins and stacked copper coils
    k.canZ(M.cream, 0.05, 0.05, 0.34, [0, 0, 0.22], 12, 0.012);
    for (let i = 0; i < 4; i += S.quality.far ? 2 : 1) k.can(M.cream, 0.1, 0.1, 0.025, [0, 0, 0.1 + i * 0.075], [Z, 0, 0], 16, 0.01);
    for (let i = 0; i < 3; i++) k.torus(M.copper, 0.075, 0.022, [0, 0, 0.14 + i * 0.075], [Z, 0, 0], 16);
    k.can(M.dark, 0.08, 0.08, 0.06, [0, 0, 0.42], [Z, 0, 0], 14);
    k.torus(M.glow, 0.08, 0.01, [0, 0, 0.42], [Z, 0, 0], 16);
    // forked prongs
    k.sym((s) => {
      k.tube(M.steel, [
        [s * 0.05, 0, 0.44],
        [s * 0.13, 0.0, 0.58],
        [s * 0.12, 0.0, 0.74],
        [s * 0.07, 0.0, 0.84],
      ], 0.016, 12);
      k.sphere(M.glow, 0.022, [s * 0.07, 0, 0.84], 1, 8);
      k.can(M.cream, 0.03, 0.03, 0.04, [s * 0.12, 0, 0.6], [Z, 0, 0], 8);
    });
    k.tube(M.steel, [
      [0, 0.05, 0.44],
      [0, 0.12, 0.6],
      [0, 0.06, 0.76],
    ], 0.012, 10);
    k.bone('orb', [0, 0, 0.74], 'kick');
    k.on('orb', () => k.sphere(M.glow, 0.05, [0, 0, 0.74], 1, 12));
  },
);

// ------------------------------------------------------------------ thumper (M lob mortar)

const THUMP_PITCH = 0.5; // the tube is cocked up so the arc reads
const thumpAt = (d: number, y0 = 0.04, z0 = 0.06): V3 => [0, y0 + Math.sin(THUMP_PITCH) * d, z0 + Math.cos(THUMP_PITCH) * d];

barrel2('thumper', { tip: thumpAt(0.56), kick: 0.1 }, (k) => {
  // base plate + trunnion block
  k.rbox(M.dark, [0.3, 0.14, 0.26], [0, -0.02, 0.12], undefined, 0.04);
  k.sym((s) => {
    k.canX(M.iron, 0.07, 0.06, [s * 0.17, 0.04, 0.1], 12);
    k.bolt(M.steel, 0.018, [s * 0.2, 0.04, 0.1], [s, 0, 0]);
    // support struts under the tube
    k.rod(M.dark, [s * 0.1, -0.06, 0.2], [s * 0.1, thumpAt(0.36)[1] - 0.1, thumpAt(0.36)[2]], 0.02, 8);
  });
  // short fat tube cocked upward
  k.group(thumpAt(0), [-THUMP_PITCH, 0, 0], () => {
    k.latheZ(M.olive, [
      [0.0, 0.0],
      [0.13, 0.0],
      [0.15, 0.06],
      [0.14, 0.44],
      [0.16, 0.5],
      [0.16, 0.56],
      [0.12, 0.56],
      [0.115, 0.5],
    ], [0, 0, 0], 18);
    for (const z of [0.18, 0.34]) k.torus(M.team, 0.142, 0.02, [0, 0, z], [Z, 0, 0], 18);
    // shell nose waiting in the mouth
    k.dome(M.red, 0.1, [0, 0, 0.5], [Z, 0, 0], [1, 0.9, 1], 12);
    k.torus(M.brass, 0.1, 0.012, [0, 0, 0.5], [Z, 0, 0], 14);
    k.rivets(M.steel, [0, 0.145, 0.06], [0, 0.145, 0.4], 4, 0.016, [0, 1, 0]);
    k.decal('hazard', M.inkDark, [0.14, 0, 0.26], 0.09, [0, Z, 0]);
  });
});

// ------------------------------------------------------------------ slugger (M heavy slug)

barrel2(
  'slugger',
  {
    tip: 0.9,
    kick: 0.11,
    rig: (ctx) => {
      const lever = ctx.bone('lever');
      let t = 9;
      return {
        fire: () => (t = 0),
        animate: (a) => {
          t += a.dt;
          // lever cycles down and back after each shot
          const p = t < 0.5 ? Math.sin((t / 0.5) * Math.PI) : 0;
          lever.rotation.x = p * 0.9;
        },
      };
    },
  },
  (k) => {
    k.rbox(M.paint, [0.18, 0.18, 0.3], [0, 0.0, 0.16], undefined, 0.05);
    k.canZ(M.iron, 0.08, 0.072, 0.6, [0, 0, 0.5], 16, 0.02);
    k.rbox(M.dark, [0.05, 0.03, 0.5], [0, 0.085, 0.5], undefined, 0.01);
    // bulbous ported muzzle brake
    k.latheZ(M.dark, [
      [0.07, 0.74],
      [0.12, 0.78],
      [0.125, 0.85],
      [0.09, 0.9],
      [0.05, 0.9],
    ], [0, 0, 0], 16);
    k.sym((s) => k.rbox(M.iron, [0.03, 0.08, 0.05], [s * 0.115, 0, 0.82], undefined, 0.01, 1));
    // side rack of fat brass slugs
    for (let i = 0; i < 3; i++) {
      k.canX(M.brass, 0.04, 0.06, [0.13, -0.02, 0.06 + i * 0.09], 12);
      k.dome(M.iron, 0.038, [0.16, -0.02, 0.06 + i * 0.09], [0, 0, -Z], [1, 1.1, 1], 8);
    }
    k.rbox(M.dark, [0.04, 0.12, 0.3], [0.1, -0.02, 0.15], undefined, 0.015);
    // cycling lever under the receiver
    k.bone('lever', [0, -0.09, 0.22], 'kick');
    k.on('lever', () => {
      k.tube(M.steel, [
        [0, -0.09, 0.22],
        [0, -0.2, 0.18],
        [0, -0.22, 0.06],
        [0, -0.12, 0.02],
      ], 0.016, 12);
    });
  },
);

// ------------------------------------------------------------------ churn (H spin-up rotary)

barrel2(
  'churn',
  {
    tip: 1.24,
    kick: 0.02,
    rig: (ctx) => {
      const spin = ctx.bone('spin');
      let w = 0;
      let pulse = 0;
      return {
        // each shot nudges the spin (works with or without a sim-side spin-up value)
        fire: () => (pulse = Math.min(1, pulse + 0.25)),
        animate: (a) => {
          pulse = Math.max(0, pulse - a.dt * 0.8);
          const target = a.spin > 0 ? a.spin : a.firing ? Math.max(0.6, pulse) : pulse;
          // spins up slowly, winds down slower still
          w = approach(w, target * 40, target * 40 > w ? 1.6 : 0.7, a.dt);
          spin.rotation.z += w * a.dt;
        },
      };
    },
  },
  (k) => {
    // motor housing with cooling fins
    k.canZ(M.dark, 0.17, 0.16, 0.26, [0, 0, 0.16], 18, 0.03);
    for (let i = 0; i < 4; i += S.quality.far ? 2 : 1) k.ring(M.iron, 0.185, 0.15, 0.025, [0, 0, 0.07 + i * 0.06], [Z, 0, 0], 18);
    k.can(M.team, 0.172, 0.172, 0.04, [0, 0, 0.3], [Z, 0, 0], 18);
    // ammo drum + feed chute
    k.canX(M.mustard, 0.19, 0.16, [0.3, -0.04, 0.14], 18);
    k.canX(M.dark, 0.08, 0.17, [0.3, -0.04, 0.14], 12);
    k.decal('d6', M.inkDark, [0.385, -0.04, 0.14], 0.12, [0, Z, 0]);
    k.tube(M.iron, [
      [0.24, 0.1, 0.14],
      [0.16, 0.16, 0.2],
      [0.08, 0.14, 0.26],
    ], 0.035, 10);
    k.bone('spin', [0, 0, 0], 'kick');
    k.on('spin', () => {
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        k.canZ(M.steel, 0.032, 0.03, 0.94, [Math.cos(a) * 0.09, Math.sin(a) * 0.09, 0.76], 10);
        k.can(M.dark, 0.02, 0.02, 0.012, [Math.cos(a) * 0.09, Math.sin(a) * 0.09, 1.235], [Z, 0, 0], 8);
      }
      k.canZ(M.dark, 0.035, 0.035, 0.94, [0, 0, 0.76], 8);
      for (const z of [0.5, 0.86]) k.can(M.iron, 0.14, 0.14, 0.05, [0, 0, z], [Z, 0, 0], 16, 0.012);
      k.can(M.team, 0.135, 0.135, 0.06, [0, 0, 1.18], [Z, 0, 0], 16, 0.015);
      // a painted stripe so the spin speed reads
      k.box(M.hazard, [0.03, 0.03, 0.06], [0.13, 0, 0.5]);
    });
  },
);

// ------------------------------------------------------------------ sunbeam (H beam)

barrel2(
  'sunbeam',
  {
    tip: 0.9,
    kick: 0.01,
    rig: (ctx) => {
      const core = ctx.bone('core');
      const heat = ctx.bone('heat');
      let on = 0;
      let h = 0;
      let flash = 0;
      return {
        fire: () => (flash = 1),
        animate: (a) => {
          flash = Math.max(0, flash - a.dt * 3);
          const firing = a.firing || flash > 0;
          on = approach(on, firing ? 1 : 0, firing ? 12 : 5, a.dt);
          h = THREE.MathUtils.clamp(h + (firing ? a.dt * 0.4 : -a.dt * 0.25), 0, 1);
          const flick = 1 + Math.sin(a.time * 37) * 0.04 * on;
          // the lens blazes over while the beam is on (hidden when idle)
          core.scale.setScalar(on < 0.03 ? 0.001 : (0.55 + on * 0.5) * flick);
          heat.scale.set(0.4 + h * 0.6, 0.4 + h * 0.6, 1);
        },
      };
    },
  },
  (k) => {
    // capacitor housing
    k.canZ(M.cream, 0.15, 0.16, 0.28, [0, 0, 0.17], 18, 0.04);
    k.torus(M.team, 0.16, 0.022, [0, 0, 0.24], [Z, 0, 0], 20);
    k.can(M.dark, 0.1, 0.1, 0.04, [0, 0, 0.32], [Z, 0, 0], 14);
    // radial heat fins with a heat glow between them
    k.bone('heat', [0, 0, 0.45], 'kick');
    k.on('heat', () => k.canZ(M.hotGlow, 0.11, 0.11, 0.24, [0, 0, 0.45], 14));
    k.canZ(M.dark, 0.08, 0.08, 0.3, [0, 0, 0.45], 12);
    const fins = S.quality.far ? 5 : 10;
    for (let i = 0; i < fins; i++) {
      const a = (i / fins) * Math.PI * 2;
      k.rbox(M.iron, [0.012, 0.11, 0.26], [Math.cos(a) * 0.16, Math.sin(a) * 0.16, 0.45], [0, 0, a - Z], 0.004, 1);
    }
    // chrome reflector bell + big lens
    k.latheZ(M.chrome, [
      [0.08, 0.58],
      [0.14, 0.62],
      [0.21, 0.72],
      [0.235, 0.8],
      [0.22, 0.81],
      [0.18, 0.75],
      [0.07, 0.64],
    ], [0, 0, 0], 20);
    k.torus(M.brass, 0.225, 0.02, [0, 0, 0.8], [Z, 0, 0], 22);
    k.dome(M.glass, 0.2, [0, 0, 0.78], [Z, 0, 0], [1, 0.45, 1], 18);
    k.can(M.warmGlow, 0.035, 0.035, 0.02, [0, 0, 0.87], [Z, 0, 0], 10);
    k.bone('core', [0, 0, 0.78], 'kick');
    k.on('core', () => k.dome(M.warmGlow, 0.205, [0, 0, 0.78], [Z, 0, 0], [1, 0.5, 1], 18));
    // lens shutter clamps
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
      k.rbox(M.dark, [0.04, 0.06, 0.06], [Math.cos(a) * 0.22, Math.sin(a) * 0.22, 0.8], [0, 0, a], 0.01);
    }
  },
);

// ------------------------------------------------------------------ scatterpack (H cluster)

barrel2('scatterpack', { tip: 0.74, kick: 0.07 }, (k) => {
  const tubes: [number, number][] = [[0, 0]];
  for (let i = 0; i < 6; i++) tubes.push([Math.cos((i / 6) * Math.PI * 2) * 0.165, Math.sin((i / 6) * Math.PI * 2) * 0.165]);
  for (const [x, y] of tubes) {
    k.canZ(M.dark, 0.072, 0.072, 0.56, [x, y, 0.42], 12, 0.012);
    // bomblet noses (red with a cream band), three-quarters loaded
    k.dome(M.red, 0.058, [x, y, 0.69], [Z, 0, 0], [1, 0.8, 1], 10);
    if (!S.quality.far) k.can(M.cream, 0.06, 0.06, 0.02, [x, y, 0.68], [Z, 0, 0], 10);
  }
  // banded frame
  for (const z of [0.24, 0.6]) k.add(S.torus(0.25, 0.03, 6, 24), M.team, [0, 0, z], [Z, 0, 0]);
  k.add(S.torus(0.25, 0.04, 6, 24), M.hazard, [0, 0, 0.42], [Z, 0, 0]);
  k.can(M.iron, 0.25, 0.25, 0.08, [0, 0, 0.15], [Z, 0, 0], 20, 0.02);
  // carry handle + tail fins
  k.tube(M.steel, [
    [0, 0.27, 0.26],
    [0, 0.34, 0.36],
    [0, 0.34, 0.5],
    [0, 0.27, 0.58],
  ], 0.018, 12);
  for (let i = 0; i < (S.quality.far ? 0 : 4); i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    k.rbox(M.team, [0.012, 0.09, 0.14], [Math.cos(a) * 0.27, Math.sin(a) * 0.27, 0.16], [0, 0, a - Z], 0.004, 1);
  }
});
