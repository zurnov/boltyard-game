// Mesh builders for world objects: pick-ups, destructible props, jump pads, elevators,
// objectives (batteries, bombs, bomb targets) and the bulkhead's energy panel (the deployed device models
// are in devices/deviceModels.ts). Pure builders —
// WorldEntities (entities.ts) places and animates them from map data and sim state.

import * as THREE from 'three';
import { buildLevel, Kit, M, instantiate, type MatSpec, type PartTemplate } from '../parts/kit';
import { TEAM_COLORS } from '../robotModel';
import { glowMaterial, glowSpriteMaterial, paintMaterial, worldMaterial } from './materials';
import { chamferBox, chamferCylinder, cylinder, extrude, finish } from './shapes';
import { surfaceFor, THEMES } from './themes';

export const PICKUP_LOOK: Record<string, { color: string; glow: string }> = {
  energy: { color: '#2fa8ff', glow: '#7fd6ff' },
  repair: { color: '#2fd86a', glow: '#8dffb0' },
  ammo: { color: '#ffbf1f', glow: '#ffe07a' },
  speed: { color: '#ff4fc8', glow: '#ff9ce4' },
};

function mesh(g: THREE.BufferGeometry, m: THREE.Material, cast = true): THREE.Mesh {
  const o = new THREE.Mesh(g, m);
  o.castShadow = cast;
  o.receiveShadow = true;
  return o;
}

// ------------------------------------------------------------------ pick-ups

function boltShape(): THREE.Shape {
  const s = new THREE.Shape();
  s.moveTo(0.08, 0.5);
  s.lineTo(-0.3, -0.04);
  s.lineTo(-0.04, -0.04);
  s.lineTo(-0.14, -0.5);
  s.lineTo(0.3, 0.08);
  s.lineTo(0.04, 0.08);
  s.closePath();
  return s;
}

function crossShape(): THREE.Shape {
  const a = 0.15;
  const b = 0.42;
  const s = new THREE.Shape();
  s.moveTo(-a, b);
  s.lineTo(a, b);
  s.lineTo(a, a);
  s.lineTo(b, a);
  s.lineTo(b, -a);
  s.lineTo(a, -a);
  s.lineTo(a, -b);
  s.lineTo(-a, -b);
  s.lineTo(-a, -a);
  s.lineTo(-b, -a);
  s.lineTo(-b, a);
  s.lineTo(-a, a);
  s.closePath();
  return s;
}

function chevronShape(y: number): THREE.Shape {
  const s = new THREE.Shape();
  s.moveTo(-0.38, y - 0.12);
  s.lineTo(0, y + 0.22);
  s.lineTo(0.38, y - 0.12);
  s.lineTo(0.38, y - 0.34);
  s.lineTo(0, y);
  s.lineTo(-0.38, y - 0.34);
  s.closePath();
  return s;
}

/** The floating item of a pick-up type (about 0.9 m tall), centred at origin. */
export function buildPickupItem(kind: string): THREE.Group {
  const g = new THREE.Group();
  const look = PICKUP_LOOK[kind] ?? { color: '#ffffff', glow: '#ffffff' };
  const body = paintMaterial(look.color, 0.35, look.color, 0.9);
  const rim = paintMaterial('#f6f1e6', 0.4);
  const dark = paintMaterial('#2a2c33', 0.5);
  switch (kind) {
    case 'energy': {
      const b = mesh(extrude(boltShape(), 0.16, 0.04), body);
      b.scale.setScalar(1.25);
      g.add(b);
      const ring = mesh(finish(new THREE.TorusGeometry(0.5, 0.05, 8, 28), { lift: false }), rim);
      g.add(ring);
      break;
    }
    case 'repair': {
      const box = mesh(chamferBox(0.72, 0.72, 0.34, 0.08), rim);
      g.add(box);
      const c = mesh(extrude(crossShape(), 0.12, 0.03), body);
      c.position.z = 0.19;
      g.add(c);
      const c2 = mesh(extrude(crossShape(), 0.12, 0.03), body);
      c2.position.z = -0.19;
      g.add(c2);
      break;
    }
    case 'ammo': {
      const prof = [
        new THREE.Vector2(0, -0.32),
        new THREE.Vector2(0.11, -0.32),
        new THREE.Vector2(0.11, 0.08),
        new THREE.Vector2(0.1, 0.16),
        new THREE.Vector2(0.06, 0.28),
        new THREE.Vector2(0, 0.33),
      ];
      const shell = finish(new THREE.LatheGeometry(prof, 12), { lift: false });
      const tip = paintMaterial('#d9822b', 0.3, '#ff9a3a', 0.3);
      for (let i = -1; i <= 1; i++) {
        const s = mesh(shell.clone(), body);
        s.position.set(i * 0.25, 0.08, 0);
        g.add(s);
        const t = mesh(finish(new THREE.SphereGeometry(0.07, 8, 6), { lift: false }), tip);
        t.position.set(i * 0.25, 0.37, 0);
        g.add(t);
      }
      const clip = mesh(chamferBox(0.86, 0.22, 0.3, 0.05), dark);
      clip.position.y = -0.28;
      g.add(clip);
      break;
    }
    case 'speed': {
      for (const y of [-0.12, 0.22]) {
        const c = mesh(extrude(chevronShape(y), 0.14, 0.035), body);
        c.scale.setScalar(1.15);
        g.add(c);
      }
      break;
    }
    default: {
      g.add(mesh(finish(new THREE.IcosahedronGeometry(0.35, 1), { lift: false }), body));
    }
  }
  const halo = new THREE.Sprite(glowSpriteMaterial(look.glow, 0.55));
  halo.scale.setScalar(2.2);
  halo.name = 'halo';
  g.add(halo);
  return g;
}

/** The pedestal under every pick-up spot (always visible, even while respawning). */
export function buildPickupBase(): { root: THREE.Group; ring: THREE.Mesh } {
  const root = new THREE.Group();
  const plate = mesh(chamferCylinder(0.85, 0.14, 0.05, 24), paintMaterial('#3a3d44', 0.5), false);
  plate.position.y = 0.07;
  root.add(plate);
  const inner = mesh(chamferCylinder(0.62, 0.05, 0.02, 24), paintMaterial('#20232a', 0.3), false);
  inner.position.y = 0.16;
  root.add(inner);
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    const tab = mesh(chamferBox(0.16, 0.08, 0.3, 0.02), paintMaterial('#f2c03c', 0.5), false);
    tab.position.set(Math.cos(a) * 0.78, 0.15, Math.sin(a) * 0.78);
    tab.rotation.y = -a + Math.PI / 2;
    root.add(tab);
  }
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(0.88, 1.12, 40),
    new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.6, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }),
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.03;
  root.add(ring);
  return { root, ring };
}

// ------------------------------------------------------------------ props
// Modelled per theme in props.ts.
export { buildProp, type PropMesh } from './props';

// ------------------------------------------------------------------ jump pad

export function buildJumpPad(radius: number, accent: string): { root: THREE.Group; top: THREE.Object3D; rings: THREE.Mesh[]; arrow: THREE.Mesh } {
  const root = new THREE.Group();
  const dark = paintMaterial('#2b2e35', 0.5);
  const metal = paintMaterial('#8d949c', 0.4);
  const base = mesh(chamferCylinder(radius + 0.25, 0.22, 0.07, 28), dark, false);
  base.position.y = 0.11;
  root.add(base);
  // hazard rim
  const rim = mesh(cylinder(radius + 0.27, radius + 0.27, 0.12, 28, true), worldMaterial(surfaceFor('trim', THEMES.default), '#f2c03c'));
  rim.position.y = 0.12;
  root.add(rim);
  const glowRing = mesh(finish(new THREE.TorusGeometry(radius + 0.05, 0.05, 6, 36), { lift: false }), glowMaterial(accent, 3), false);
  glowRing.rotation.x = Math.PI / 2;
  glowRing.position.y = 0.23;
  root.add(glowRing);
  // spring top that bounces
  const top = new THREE.Group();
  const plate = mesh(chamferCylinder(radius - 0.15, 0.16, 0.05, 28), metal);
  top.add(plate);
  const arrowShape = new THREE.Shape();
  arrowShape.moveTo(0, 0.6);
  arrowShape.lineTo(0.45, 0.1);
  arrowShape.lineTo(0.18, 0.1);
  arrowShape.lineTo(0.18, -0.55);
  arrowShape.lineTo(-0.18, -0.55);
  arrowShape.lineTo(-0.18, 0.1);
  arrowShape.lineTo(-0.45, 0.1);
  arrowShape.closePath();
  const ag = extrude(arrowShape, 0.03, 0.01);
  ag.rotateX(-Math.PI / 2);
  const arrow = mesh(ag, glowMaterial(accent, 2.2), false);
  arrow.position.y = 0.1;
  arrow.scale.setScalar(radius * 0.8);
  top.add(arrow);
  // coil spring under the plate
  const coilPts: THREE.Vector3[] = [];
  for (let i = 0; i <= 60; i++) {
    const a = (i / 60) * Math.PI * 8;
    coilPts.push(new THREE.Vector3(Math.cos(a) * radius * 0.45, -0.05 - (i / 60) * 0.3, Math.sin(a) * radius * 0.45));
  }
  const coil = mesh(finish(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(coilPts), 120, 0.04, 5), { lift: false }), metal);
  top.add(coil);
  top.position.y = 0.42;
  root.add(top);
  // rising rings
  const rings: THREE.Mesh[] = [];
  for (let i = 0; i < 3; i++) {
    const r = new THREE.Mesh(
      new THREE.RingGeometry(radius * 0.7, radius * 0.82, 36),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(accent).multiplyScalar(1.8), transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }),
    );
    r.rotation.x = -Math.PI / 2;
    rings.push(r);
    root.add(r);
  }
  return { root, top, rings, arrow };
}

// ------------------------------------------------------------------ elevator

export function buildElevator(size: [number, number, number], theme: keyof typeof THEMES, rise: number): { root: THREE.Group; platform: THREE.Group; shaft: THREE.Mesh; lamps: THREE.Mesh[] } {
  const T = THEMES[theme] ?? THEMES.default;
  const root = new THREE.Group();
  const platform = new THREE.Group();
  const [w, t, d] = size;
  const deck = mesh(chamferBox(w, t, d, 0.04), worldMaterial(surfaceFor('grate', T), '#7d8a94'));
  deck.position.y = -t / 2;
  platform.add(deck);
  const stripeMat = worldMaterial(surfaceFor('trim', T), '#f2c03c');
  for (const [sx, sz, lw, ld] of [
    [0, 1, w, 0.18],
    [0, -1, w, 0.18],
    [1, 0, 0.18, d],
    [-1, 0, 0.18, d],
  ] as const) {
    const s = mesh(chamferBox(lw + 0.02, 0.06, ld + 0.02, 0.01), stripeMat);
    s.position.set((sx * (w - 0.18)) / 2, 0.02, (sz * (d - 0.18)) / 2);
    platform.add(s);
  }
  root.add(platform);
  // shaft under the platform (scaled to the current offset)
  const shaft = mesh(chamferBox(w * 0.92, 1, d * 0.92, 0.04), worldMaterial(surfaceFor('metal', T), '#4a4f58'));
  root.add(shaft);
  // low caution bollards at the base corners (tall guide rails stood in walkable space and
  // cut across the battle camera — art review 2)
  const rail = paintMaterial('#33363d', 0.5);
  const lamps: THREE.Mesh[] = [];
  for (const sx of [-1, 1])
    for (const sz of [-1, 1]) {
      const px = sx * (w / 2 + 0.2);
      const pz = sz * (d / 2 + 0.2);
      const post = mesh(chamferCylinder(0.09, 0.8, 0.02, 8), rail);
      post.position.set(px, 0.4 - t, pz);
      root.add(post);
      const lamp = mesh(new THREE.SphereGeometry(0.1, 8, 6), glowMaterial('#ffb02e', 3), false);
      lamp.position.set(px, 0.88 - t, pz);
      root.add(lamp);
      lamps.push(lamp);
    }
  return { root, platform, shaft, lamps };
}

// ------------------------------------------------------------------ objectives

// Built with the robots' part kit (one mesh, the robot material: rounded shapes, baked AO, chipped
// paint, team colour). Glowing lamps that blink stay small separate meshes (named for the views).

/**
 * Camera distance (m) beyond which an objective draws its far geometry (±10% hysteresis). Nearer it
 * draws the kit's low level: the full level's segment counts are sized for a robot part seen at
 * arm's length, and the low level keeps big curves round (shapes.ts sagitta rule) at about half
 * the triangles.
 */
export const OBJECTIVE_FAR_DISTANCE = 12;
const kitTemplates = new Map<string, PartTemplate[]>();
/**
 * Kit geometry of an objective: one mesh that swaps between its near and far geometry by the
 * distance to the perspective (main) camera, just before it is drawn. Swapping the geometry rather
 * than toggling two meshes keeps the caster's visibility steady, so the sun's static shadow cache
 * is not re-baked when the player walks past the switch distance; no per-frame allocation.
 */
function kitMesh(key: string, team: string, build: (k: Kit) => void, paint = '#d8cdb2'): THREE.Mesh {
  let t = kitTemplates.get(key);
  if (!t) {
    const make = (): Kit => {
      const k = new Kit();
      build(k);
      return k;
    };
    const full = buildLevel(make);
    t = [buildLevel(make, true, full), buildLevel(make, 'far', full)];
    full.geometry.dispose();
    kitTemplates.set(key, t);
  }
  const col = TEAM_COLORS[team as 'red' | 'blue'] ?? '#ffb02e';
  const mesh = instantiate(t[0]!, { paint: new THREE.Color(paint), team: new THREE.Color(col) }).mesh;
  mesh.userData.robotPart = false;
  const near = t[0]!.geometry;
  const far = t[1]!.geometry;
  let isFar = false;
  mesh.onBeforeRender = (_r, _s, cam) => {
    if (!(cam as THREE.PerspectiveCamera).isPerspectiveCamera) return;
    const a = cam.matrixWorld.elements;
    const b = mesh.matrixWorld.elements;
    const d = Math.hypot(a[12]! - b[12]!, a[13]! - b[13]!, a[14]! - b[14]!);
    const want = d > OBJECTIVE_FAR_DISTANCE * (isFar ? 0.9 : 1.1);
    if (want === isFar) return;
    isFar = want;
    mesh.geometry = want ? far : near;
  };
  return mesh;
}
const KZ = Math.PI / 2;
const CELL_GLOW: MatSpec = { color: 0x9ff7ff, glow: 1, rough: 0.2 };

/** The power cell carried in Batteries mode (~1 m tall, centred on its origin). */
export function buildBattery(team: string): THREE.Group {
  const g = new THREE.Group();
  const col = TEAM_COLORS[team as 'red' | 'blue'] ?? '#ffb02e';
  g.add(
    kitMesh('battery', team, (k) => {
      // glowing core behind four steel ribs, enamel end caps with team bands
      k.can(CELL_GLOW, 0.34, 0.34, 0.5, [0, 0, 0], undefined, 20, 0.01);
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
        k.rbox(M.steel, [0.07, 0.56, 0.05], [Math.cos(a) * 0.35, 0, Math.sin(a) * 0.35], [0, -a, 0], 0.015, 1);
      }
      for (const sy of [-1, 1]) {
        k.can(M.paint, 0.42, 0.42, 0.2, [0, sy * 0.36, 0], undefined, 22, 0.05);
        k.can(M.team, 0.425, 0.425, 0.06, [0, sy * 0.31, 0], undefined, 22, 0.012);
        k.can(M.dark, 0.3, 0.32, 0.05, [0, sy * 0.47, 0], sy > 0 ? undefined : [Math.PI, 0, 0], 18, 0.015);
      }
      // terminals and a carry handle on top
      k.can(M.red, 0.07, 0.07, 0.08, [0.16, 0.53, 0], undefined, 12, 0.015);
      k.can(M.dark, 0.07, 0.07, 0.08, [-0.16, 0.53, 0], undefined, 12, 0.015);
      k.tube(M.rubber, [[-0.2, 0.5, 0.12], [0, 0.66, 0.16], [0.2, 0.5, 0.12]], 0.025, 12);
      k.decal('bolt', M.inkDark, [0, 0.36, 0.425], 0.16);
      k.decal('bolt', M.inkDark, [0, 0.36, -0.425], 0.16, [0, Math.PI, 0]);
    }),
  );
  const halo = new THREE.Sprite(glowSpriteMaterial(col, 0.6));
  halo.scale.setScalar(2.6);
  g.add(halo);
  return g;
}

/** The battery's home stand: a team-ringed base with three clamp arms. */
export function buildBatteryStand(team: string): THREE.Group {
  const g = new THREE.Group();
  g.add(
    kitMesh('battery-stand', team, (k) => {
      k.can(M.dark, 1.3, 1.22, 0.26, [0, 0.13, 0], undefined, 48, 0.06);
      k.can(M.team, 1.31, 1.29, 0.07, [0, 0.12, 0], undefined, 48, 0.015);
      k.can(M.hazard, 1.0, 0.98, 0.04, [0, 0.27, 0], undefined, 26, 0.01);
      k.can(M.iron, 0.8, 0.76, 0.06, [0, 0.3, 0], undefined, 24, 0.02);
      k.can(M.dark, 0.32, 0.36, 0.18, [0, 0.42, 0], undefined, 18, 0.04);
      k.can(CELL_GLOW, 0.2, 0.2, 0.03, [0, 0.52, 0], undefined, 16, 0.008);
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * Math.PI * 2;
        const c = Math.cos(a);
        const sn = Math.sin(a);
        k.limb(M.paint, [c * 0.78, 0.3, sn * 0.78], [c * 0.6, 1.5, sn * 0.6], 0.07);
        k.rbox(M.team, [0.2, 0.26, 0.2], [c * 0.56, 1.6, sn * 0.56], [0, -a, 0], 0.04);
        k.rbox(M.rubber, [0.06, 0.2, 0.14], [c * 0.45, 1.6, sn * 0.45], [0, -a, 0], 0.02, 1);
        k.can(M.iron, 0.09, 0.09, 0.08, [c * 0.78, 0.33, sn * 0.78], undefined, 12, 0.02);
        k.bolt(M.steel, 0.02, [c * 0.67, 1.6, sn * 0.67], [c, 0, sn]);
      }
    }),
  );
  return g;
}

/** The bomb of Bomb Squad (~1.2 m, centred on its origin): blinking lamp `blink`, fuse `spark`. */
export function buildBomb(team: string): THREE.Group {
  const g = new THREE.Group();
  g.add(
    kitMesh('bomb', team, (k) => {
      // segment counts sized for the far level (shapes.ts: ~0.27x): the ball stays round at 15 m
      k.sphere(M.black, 0.55, [0, 0, 0], 1, 40);
      // steel straps with rivets, a team band at the waist
      k.torus(M.steel, 0.56, 0.03, [0, 0, 0], [KZ, 0, 0], 40);
      k.torus(M.steel, 0.56, 0.03, [0, 0, 0], [KZ, KZ, 0], 40);
      k.torus(M.team, 0.555, 0.045, [0, 0, 0], undefined, 40);
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        k.rivet(M.steel, 0.025, [Math.cos(a) * 0.59, 0, Math.sin(a) * 0.59], [Math.cos(a), 0, Math.sin(a)]);
      }
      // fuse collar and the fuse
      k.can(M.brass, 0.16, 0.19, 0.14, [0, 0.58, 0], undefined, 16, 0.03);
      k.can(M.dark, 0.1, 0.1, 0.05, [0, 0.67, 0], undefined, 12, 0.01);
      k.tube(M.cream, [[0, 0.68, 0], [0.08, 0.82, 0], [0.2, 0.9, 0.05]], 0.03, 10);
      // timer box on the front
      k.rbox(M.paint, [0.34, 0.24, 0.12], [0, 0.18, 0.5], [-0.32, 0, 0], 0.04);
      k.rbox(M.dark, [0.24, 0.1, 0.02], [0, 0.2, 0.565], [-0.32, 0, 0], 0.01, 1);
      k.decal('hazard', M.inkRed, [-0.1, 0.12, 0.55], 0.07, [-0.32, 0, 0]);
    }),
  );
  const spark = new THREE.Sprite(glowSpriteMaterial('#ffd27a', 0.95));
  spark.position.set(0.21, 0.92, 0.05);
  spark.scale.setScalar(0.5);
  spark.name = 'spark';
  g.add(spark);
  const lamp = mesh(new THREE.SphereGeometry(0.045, 10, 8), glowMaterial('#ff3a2a', 4), false);
  lamp.position.set(0.08, 0.13, 0.57);
  lamp.name = 'blink';
  g.add(lamp);
  return g;
}

/** Bomb Squad target: a painted target pad, four lamp posts (`lamp`), the planting progress ring. */
export function buildBombTarget(team: string): { root: THREE.Group; progress: THREE.Mesh } {
  const g = new THREE.Group();
  const col = TEAM_COLORS[team as 'red' | 'blue'] ?? '#ffb02e';
  g.add(
    kitMesh('bomb-target', team, (k) => {
      // segment counts sized for the far level (shapes.ts: ~0.27x): a 4.4 m disc stays round at 15 m
      k.can(M.dark, 2.2, 2.12, 0.16, [0, 0.08, 0], undefined, 96, 0.05);
      k.can(M.hazard, 2.21, 2.19, 0.05, [0, 0.1, 0], undefined, 96, 0);
      // big flat paint: little wear, or the chips read as blotches at this size
      const ring = [{ ...M.team, wear: 0.08 }, { ...M.cream, wear: 0.08 }];
      // (no bevel: only their tops show, and a bevelled rim costs ~4x the triangles of a flat one)
      for (let r = 3; r >= 1; r--) k.can(ring[r % 2 ? 0 : 1]!, r * 0.6, r * 0.6, 0.02, [0, 0.17 + (3 - r) * 0.006, 0], undefined, 64, 0);
      k.can(M.iron, 0.2, 0.22, 0.05, [0, 0.2, 0], undefined, 16, 0.015);
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
        const c = Math.cos(a) * 2.1;
        const sn = Math.sin(a) * 2.1;
        k.can(M.iron, 0.16, 0.18, 0.08, [c, 0.2, sn], undefined, 14, 0.02);
        k.rbox(M.paint, [0.18, 0.86, 0.18], [c, 0.66, sn], [0, -a, 0], 0.04);
        k.rbox(M.hazard, [0.185, 0.18, 0.185], [c, 0.4, sn], [0, -a, 0], 0.02, 1);
        k.can(M.dark, 0.13, 0.11, 0.08, [c, 1.12, sn], undefined, 14, 0.02);
      }
    }),
  );
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    const lamp = mesh(new THREE.SphereGeometry(0.12, 10, 6), glowMaterial(col, 3), false);
    lamp.position.set(Math.cos(a) * 2.1, 1.22, Math.sin(a) * 2.1);
    lamp.scale.y = 0.8;
    lamp.name = 'lamp';
    g.add(lamp);
  }
  const progress = new THREE.Mesh(
    new THREE.RingGeometry(2.3, 2.6, 48, 1, 0, Math.PI * 2),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(col).multiplyScalar(2), transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }),
  );
  progress.rotation.x = -Math.PI / 2;
  progress.position.y = 0.05;
  g.add(progress);
  return { root: g, progress };
}

// ------------------------------------------------------------------ bulkhead panel

/** The bulkhead's translucent team-coloured energy panel (hex pattern, scan line), standing on y = 0. */
export function bulkheadPanel(width: number, height: number, team: string): THREE.Mesh {
  const col = new THREE.Color(TEAM_COLORS[team as 'red' | 'blue'] ?? '#7dffa6');
  const mat = new THREE.ShaderMaterial({
    uniforms: { uColor: { value: col }, uTime: { value: 0 }, uFade: { value: 1 } },
    vertexShader: /* glsl */ `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor; uniform float uTime, uFade; varying vec2 vUv;
      float hex(vec2 p){ p.x *= 1.1547; p.y += mod(floor(p.x), 2.0) * 0.5; p = abs(fract(p) - 0.5); return abs(max(p.x * 1.5 + p.y, p.y * 2.0) - 1.0); }
      void main(){
        vec2 p = vUv * vec2(${(width * 2.2).toFixed(1)}, ${(height * 2.2).toFixed(1)});
        float h = smoothstep(0.0, 0.12, hex(p));
        float edge = 1.0 - smoothstep(0.0, 0.06, min(min(vUv.x, 1.0 - vUv.x), min(vUv.y, 1.0 - vUv.y)));
        float scan = smoothstep(0.96, 1.0, sin(vUv.y * 18.0 - uTime * 4.0) * 0.5 + 0.5);
        float a = 0.18 + (1.0 - h) * 0.45 + edge * 0.6 + scan * 0.25;
        gl_FragColor = vec4(uColor * (1.4 + edge * 2.0), a * uFade);
      }`,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
  });
  const panel = new THREE.Mesh(new THREE.PlaneGeometry(width, height), mat);
  panel.position.y = height / 2;
  return panel;
}
