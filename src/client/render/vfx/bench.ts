// Dev-only effects bench (bench.html): a small lit stage with a stub world so every effect
// can be triggered and screenshotted in isolation. window.__fxBench drives it.
import * as THREE from 'three';
import type { SimEvent } from '../../../sim/events';
import type { World } from '../../../sim/World';
import { Vfx } from './Vfx';

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(1);
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
document.body.appendChild(renderer.domElement);
(window as unknown as { __r: THREE.WebGLRenderer }).__r = renderer;
const scene = new THREE.Scene();
scene.background = new THREE.Color('#8fb0c8');
scene.fog = new THREE.Fog('#8fb0c8', 40, 90);
scene.add(new THREE.HemisphereLight('#fff4dc', '#5a4a3a', 1.6));
const sun = new THREE.DirectionalLight('#fff0d0', 2);
sun.position.set(5, 10, 3);
scene.add(sun);
const ground = new THREE.Mesh(new THREE.PlaneGeometry(200, 200), new THREE.MeshLambertMaterial({ color: '#b59a74' }));
ground.rotation.x = -Math.PI / 2;
scene.add(ground);
const wall = new THREE.Mesh(new THREE.BoxGeometry(8, 3, 0.6), new THREE.MeshLambertMaterial({ color: '#7a8496' }));
wall.position.set(0, 1.5, 22);
scene.add(wall);
const dummy = new THREE.Mesh(new THREE.CapsuleGeometry(0.7, 1.2, 4, 12), new THREE.MeshLambertMaterial({ color: '#d8c8a8' }));
dummy.position.set(0, 1.3, 14);
scene.add(dummy);
const camera = new THREE.PerspectiveCamera(55, window.innerWidth / window.innerHeight, 0.1, 200);

// --- stub world --------------------------------------------------------------
interface StubRobot { [k: string]: unknown }
const robots: StubRobot[] = [];
const projectiles: { id: number; weaponId: string; pos: [number, number, number]; vel: [number, number, number]; age?: number; fuse?: number; gravity?: number }[] = [];
const world = {
  robots,
  projectiles,
  devices: [] as unknown[],
  map: { primitives: [{ kind: 'box', pos: [6, 0.1, 8], size: [6, 0.2, 10], material: 'water', solid: false, slow: 0.3 }] },
  // flat ground at y = 0
  physics: {
    raycast: (o: number[], d: number[], len: number) => {
      if (!(d[1]! < 0)) return null;
      const t = -o[1]! / d[1]!;
      if (t > len) return null;
      return { point: [o[0]! + d[0]! * t, 0, o[2]! + d[2]! * t], distance: t, normal: [0, 1, 0] };
    },
  },
  getRobot: (id: number) => robots.find((r) => r.id === id),
  moduleBox: (r: StubRobot, slot: string) => {
    const p = r.pos as number[];
    const y = slot === 'chassis' ? 0.5 : slot === 'head' ? 2.3 : 1.4;
    const x = slot === 'weapon0' ? 1 : slot === 'weapon1' ? -1 : 0;
    return { center: [p[0]! + x, p[1]! + y, p[2]!], half: [0.5, 0.4, 0.5], yaw: 0 };
  },
} as unknown as World;

function stubRobot(id: number, pos: [number, number, number], extra: Partial<StubRobot> = {}): StubRobot {
  const mod = (hp: number, present = true) => ({ hp, max: 100, destroyed: hp <= 0, present });
  return {
    id, team: 'red', alive: true, pos, vel: [0, 0, 0], hoverHeight: 0, upperYaw: 0, aimYaw: 0, lastAttacker: null,
    effects: { veil: 0, slowTime: 0, speedBoost: 0, ping: 0 },
    loadout: { paint: { all: '#c8a050' } },
    modules: { chassis: mod(100), body: mod(100), head: mod(100), weapon0: mod(100), weapon1: mod(100), weapon2: mod(0, false), weapon3: mod(0, false) },
    weapons: [], weaponStats: () => null,
    ...extra,
  };
}

let vfx = new Vfx();
scene.add(vfx.root);
const ctx = () => ({ world, localId: 99, camera });
const timers: number[] = [];
const later = (ms: number, f: () => void) => timers.push(window.setTimeout(f, ms));
const ev = (e: SimEvent) => vfx.handleEvents([e], ctx());
const shot = (weaponId: string, x: number, toZ = 14, hit = true) => ev({ type: 'shot', robotId: 1, weapon: 0, weaponId, from: [x, 1.4, 0], to: [x * 0.2, 1.4, toZ], hit });

function look(pos: [number, number, number], target: [number, number, number]) {
  camera.position.set(...pos);
  camera.lookAt(...target);
}

const SCENES: Record<string, { at?: number; run: () => void }> = {
  'rapid-rivet-hammer': { at: 40, run: () => { look([7, 3, 2], [0, 1.4, 7]); for (let i = 0; i < 5; i++) later(i * 70, () => { shot('rivet', 1.2); shot('hammer', -1.2); }); } },
  'pellets-pepper-slag': { at: 60, run: () => { look([7, 3, 2], [0, 1.4, 7]); for (let k = 0; k < 5; k++) { ev({ type: 'shot', robotId: 1, weapon: 0, weaponId: 'pepper', from: [1.2, 1.4, 0], to: [1 + (k - 2) * 0.8, 1.4 + (k % 2) * 0.6, 16], hit: false }); ev({ type: 'shot', robotId: 1, weapon: 0, weaponId: 'slag', from: [-1.2, 1.4, 0], to: [-1 + (k - 2) * 0.7, 1.2 + (k % 2) * 0.5, 13], hit: false }); } } },
  'precision-dartline-longshot': { at: 90, run: () => { look([7, 3, 2], [0, 1.4, 7]); shot('dartline', 1.2); shot('longshot', -1.2); } },
  'energy-zapper-lancet': { at: 60, run: () => { look([7, 3, 2], [0, 1.4, 7]); shot('zapper', 1.2); shot('lancet', -1.2); } },
  'penetrating-piercer': { at: 70, run: () => { look([7, 3, 4], [0, 1.4, 12]); ev({ type: 'shot', robotId: 1, weapon: 0, weaponId: 'piercer', from: [0, 1.4, 0], to: [0, 1.4, 30], hit: false }); } },
  'impact-hit-sparks': { at: 60, run: () => { look([3, 2.2, 10], [0, 1.4, 14]); for (let i = 0; i < 4; i++) later(i * 40, () => ev({ type: 'damage', targetId: 2, slot: 'body', amount: 25, sourceId: null, weaponId: 'hammer', pos: [0, 1.5, 13.3], splash: false })); } },
  projectiles: {
    at: 500,
    run: () => {
      look([8, 3, 4], [0, 1.6, 9]);
      const ids = ['needle', 'fizz', 'volley', 'haymaker'];
      ids.forEach((w, i) => projectiles.push({ id: i + 1, weaponId: w, pos: [-3 + i * 2, 1.5, 0], vel: [0, 0.4, 18 + i * 3] }));
    },
  },
  'explosion-haymaker': { at: 140, run: () => { look([9, 4, 4], [0, 1, 12]); ev({ type: 'explosion', pos: [0, 0.5, 12], radius: 4, sourceId: null, weaponId: 'haymaker' }); } },
  'explosion-late-smoke': { at: 900, run: () => { look([9, 4, 4], [0, 1, 12]); ev({ type: 'explosion', pos: [0, 0.5, 12], radius: 4, sourceId: null, weaponId: 'haymaker' }); ev({ type: 'explosion', pos: [-4, 0.5, 10], radius: 2.5, sourceId: null, weaponId: 'fizz' }); } },
  'module-break': { at: 120, run: () => { look([4, 2.5, 9], [0, 1.4, 14]); robots.push(stubRobot(2, [0, 0, 14])); ev({ type: 'moduleDestroyed', robotId: 2, slot: 'weapon0', pos: [0.9, 1.5, 14] }); } },
  'robot-destroyed': { at: 260, run: () => { look([9, 4, 6], [0, 1, 14]); robots.push(stubRobot(2, [0, 0, 14], { alive: false })); ev({ type: 'robotDestroyed', robotId: 2, killerId: null, assistIds: [], pos: [0, 0, 14], weaponId: 'hammer' }); } },
  'damaged-smoke-sparks': { at: 1600, run: () => { look([5, 2.6, 9], [0, 1.4, 14]); const r = stubRobot(2, [0, 0, 14]); (r.modules as Record<string, { hp: number }>).body!.hp = 15; (r.modules as Record<string, { hp: number }>).weapon0!.hp = 35; robots.push(r); } },
  'wreck-smoke': { at: 2500, run: () => { look([8, 3, 6], [0, 1.6, 14]); robots.push(stubRobot(2, [0, 0, 14], { alive: false })); } },
  'flame-furnace': {
    at: 900,
    run: () => {
      look([7, 3.5, 2], [0, 1.4, 6]);
      robots.push(stubRobot(1, [0, 0, 0], { weapons: [{ firing: true, mounted: true, beamEnd: [0, 1.4, 12] }], weaponStats: () => ({ family: 'cone', coneHalfAngleDeg: 12, barrel: { energy: false, id: 'furnace' } }) }));
    },
  },
  'spray-spritz': {
    at: 900,
    run: () => {
      look([7, 3.5, 2], [0, 1.4, 6]);
      robots.push(stubRobot(1, [0, 0, 0], { weapons: [{ firing: true, mounted: true, beamEnd: [0, 1.4, 11] }], weaponStats: () => ({ family: 'cone', coneHalfAngleDeg: 14, barrel: { energy: false, id: 'spritz' } }) }));
    },
  },
  'devices-ping-mines': {
    at: 500,
    run: () => {
      look([0, 14, -6], [0, 0, 10]);
      ev({ type: 'deviceUsed', robotId: 1, deviceId: 'ping', entityId: null, pos: [0, 0.1, 6] });
      ev({ type: 'mineTriggered', entityId: 1, deviceId: 'drainmine', pos: [-6, 0.1, 14] });
      ev({ type: 'mineTriggered', entityId: 2, deviceId: 'tarmine', pos: [6, 0.1, 14] });
    },
  },
  'pickups-collect': {
    at: 160,
    run: () => {
      look([0, 4, 2], [0, 1, 10]);
      ['energy', 'repair', 'ammo', 'speed'].forEach((k, i) => {
        ev({ type: 'pickupTaken', spot: i, kind: k, robotId: 50, pos: [-4.5 + i * 3, 0.2, 10] });
      });
    },
  },
  // ---------------------------------------------------------------- content pack 1 (Stage 7)
  'p1-sparkler': { at: 50, run: () => { look([6, 2.6, 3], [0, 1.4, 7]); for (let v = 0; v < 2; v++) later(v * 160, () => { for (let k = 0; k < 5; k++) ev({ type: 'shot', robotId: 1, weapon: 0, weaponId: 'sparkler', from: [0, 1.4, 0], to: [(k - 2) * 0.6, 1.2 + (k % 2) * 0.5, 9], hit: k % 2 === 0 }); }); } },
  'p1-stitch-burst': { at: 30, run: () => { look([3.5, 2.2, -2.5], [0.4, 1.4, 4]); for (let k = 0; k < 3; k++) later(k * 111, () => shot('stitch', 0.8, 12)); } },
  'p1-churn-spun': { at: 40, run: () => { look([3.5, 2.2, -2.5], [0.4, 1.4, 4]); for (let k = 0; k < 10; k++) later(k * 143, () => ev({ type: 'shot', robotId: 1, weapon: 0, weaponId: 'churn', from: [0.6, 1.4, 0], to: [0.2 + Math.sin(k) * 0.4, 1.3 + Math.cos(k) * 0.3, 14], hit: k % 3 !== 0 })); } },
  'p1-arc-chain': {
    at: 60,
    run: () => {
      look([8, 3.2, 6], [0, 1.4, 13]);
      const d2 = new THREE.Mesh(dummy.geometry, dummy.material);
      d2.position.set(-4, 1.3, 17);
      scene.add(d2);
      later(2000, () => scene.remove(d2));
      ev({ type: 'shot', robotId: 1, weapon: 0, weaponId: 'arc', from: [1, 1.4, 0], to: [0, 1.5, 13.3], hit: true });
      ev({ type: 'chainJump', robotId: 1, weapon: 0, weaponId: 'arc', from: [0, 1.5, 13.3], to: [-4, 1.5, 17], targetId: 3, hop: 1, amount: 13 });
    },
  },
  'p1-sunbeam': {
    at: 1400,
    run: () => {
      look([6, 2.8, 2], [0, 1.2, 8]);
      robots.push(stubRobot(1, [0, 0, 0], { weapons: [{ mounted: true, beamOn: true, firing: true, beamEnd: [0.4, 0, 11] }] }));
      // drag the beam across the ground to lay a scorch line
      for (let k = 0; k < 14; k++) later(k * 90, () => { ((robots[0]!.weapons as { beamEnd: number[] }[])[0]!).beamEnd = [0.4 - k * 0.12, 0, 11 - k * 0.05]; });
    },
  },
  'p1-sunbeam-stop': {
    at: 1000,
    run: () => {
      look([6, 2.8, 2], [0, 1.2, 8]);
      robots.push(stubRobot(1, [0, 0, 0], { weapons: [{ mounted: true, beamOn: true, firing: true, beamEnd: [0, 1.4, 13.3] }] }));
      later(900, () => {
        ((robots[0]!.weapons as { beamOn: boolean }[])[0]!).beamOn = false;
        ev({ type: 'beamStop', robotId: 1, weapon: 0, weaponId: 'sunbeam', reason: 'released' });
      });
    },
  },
  'p1-thumper-flight': {
    at: 700,
    run: () => {
      look([14, 6, 0], [0, 2, 12]);
      robots.push(stubRobot(99, [0, 0, -2]));
      const vel: [number, number, number] = [0, 15, 26];
      ev({ type: 'projectileSpawned', projectileId: 7, robotId: 99, weaponId: 'thumper', pos: [0, 1.6, 0] });
      ev({ type: 'lobLaunch', projectileId: 7, robotId: 99, weapon: 0, weaponId: 'thumper', from: [0, 1.6, 0], vel, gravity: 20 });
      projectiles.push({ id: 7, weaponId: 'thumper', pos: [0, 1.6, 0], vel: [...vel], gravity: 20 });
    },
  },
  'p1-thumper-land': { at: 160, run: () => { look([9, 4, 4], [0, 1, 12]); ev({ type: 'explosion', pos: [0, 0.15, 12], radius: 3.5, sourceId: null, weaponId: 'thumper' }); } },
  'p1-scatterpack': {
    at: 700,
    run: () => {
      look([10, 5, 4], [0, 1, 13]);
      const at: [number, number, number] = [0, 0.2, 13];
      const ids = [21, 22, 23, 24, 25];
      ids.forEach((id, k) => {
        const a = (k / 5) * Math.PI * 2;
        projectiles.push({ id, weaponId: 'scatterpack', pos: [...at], vel: [Math.cos(a) * 4, 6 + k * 0.6, Math.sin(a) * 4], fuse: 1.4, age: 0, gravity: 20 });
      });
      vfx.handleEvents([
        { type: 'explosion', pos: at, radius: 3, sourceId: null, weaponId: 'scatterpack' },
        ...ids.map((id) => ({ type: 'projectileSpawned', projectileId: id, robotId: 1, weaponId: 'scatterpack', pos: at }) as SimEvent),
        { type: 'clusterSplit', projectileId: 20, robotId: 1, weaponId: 'scatterpack', pos: at, bomblets: ids },
      ], ctx());
      ids.forEach((id, k) => later(420 + k * 70, () => {
        const i = projectiles.findIndex((p) => p.id === id);
        const p = projectiles[i]!;
        projectiles.splice(i, 1);
        ev({ type: 'explosion', pos: [p.pos[0], 0.1, p.pos[2]], radius: 2.5, sourceId: null, weaponId: 'scatterpack' });
      }));
    },
  },
  'p1-skipper-bounce': {
    at: 420,
    run: () => {
      look([9, 4, 2], [0, 0.8, 10]);
      projectiles.push({ id: 31, weaponId: 'skipper', pos: [-1, 1.4, 0], vel: [2, -3.2, 40] });
      later(110, () => {
        const p = projectiles[0]!;
        ev({ type: 'ricochet', projectileId: 31, weaponId: 'skipper', pos: [p.pos[0], 0.05, p.pos[2]], normal: [0, 1, 0], bouncesLeft: 0 });
        p.pos[1] = 0.05;
        p.vel = [1.7, 3, 34];
      });
    },
  },
  'p1-slugger': {
    at: 130,
    run: () => {
      look([6, 2.6, 3], [0, 1.4, 9]);
      robots.push(stubRobot(99, [0, 0, -1]));
      ev({ type: 'projectileSpawned', projectileId: 41, robotId: 99, weaponId: 'slugger', pos: [0, 1.4, 0] });
      projectiles.push({ id: 41, weaponId: 'slugger', pos: [0, 1.4, 0], vel: [0, 0, 110] });
      later(110, () => { projectiles.length = 0; ev({ type: 'explosion', pos: [0, 1.5, 13.3], radius: 0.5, sourceId: 99, weaponId: 'slugger' }); });
    },
  },
  'water-wake-jump': {
    at: 900,
    run: () => {
      look([14, 4, 2], [5, 1, 9]);
      robots.push(stubRobot(3, [6, 0.2, 8], { vel: [0, 0, 6] }));
      ev({ type: 'jumpPadLaunch', robotId: 9, pad: 0, from: [-3, 0, 6], target: [-3, 0, 16], flightTime: 1 });
    },
  },
};

function reset() {
  timers.splice(0).forEach((t) => clearTimeout(t));
  vfx.dispose();
  vfx = new Vfx();
  scene.add(vfx.root);
  robots.length = 0;
  projectiles.length = 0;
  vfx.setContext(ctx());
  (window as unknown as { __vfx: Vfx }).__vfx = vfx;
}

let last = performance.now();
function frame() {
  const now = performance.now();
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  for (const p of projectiles) {
    p.vel[1] -= (p.gravity ?? 0) * dt;
    for (let k = 0; k < 3; k++) p.pos[k] += p.vel[k]! * dt;
    if (p.age !== undefined) p.age += dt;
    if (p.gravity && p.pos[1] < 0.15) {
      p.pos[1] = 0.15;
      p.vel = [0, 0, 0];
    }
  }
  for (const r of robots) {
    const v = r.vel as number[];
    const p = r.pos as number[];
    p[2] = p[2]! + v[2]! * dt;
    if (p[2]! > 14) p[2] = 3;
  }
  vfx.update(dt);
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

declare global {
  interface Window { __fxBench: { ready: boolean; scenes(): { name: string; at?: number }[]; play(n: string): void } }
}
window.__fxBench = {
  ready: true,
  scenes: () => Object.entries(SCENES).map(([name, s]) => ({ name, at: s.at })),
  play: (n) => {
    reset();
    document.getElementById('lbl')!.textContent = n;
    SCENES[n]?.run();
  },
};
const qs = new URLSearchParams(location.search).get('scene');
if (qs) window.__fxBench.play(qs);
