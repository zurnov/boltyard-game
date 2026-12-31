// How far the battle camera can stay back inside each map's interiors (halls, tunnels, houses,
// under bridges). Samples standing spots on a grid inside every `interiors` footprint, settles the
// default camera at several aims and reports the boom it ends on. The full boom is the rig's
// (src/shared/cameraRig.ts). Usage: npx tsx scripts/interior-boom.ts [mapId ...]
import * as THREE from 'three';
import { ThirdPersonCamera } from '../src/client/camera';
import { CAMERA_RIGS } from '../src/shared/cameraRig';
import { BATTLE_MAP_IDS, getMap } from '../src/shared/maps';
import type { Vec3 } from '../src/shared/types';
import { MASK_WORLD } from '../src/sim/physics';
import { World } from '../src/sim/World';
import { cloneLoadout, STARTER_LOADOUT } from '../src/shared/loadout';

const ids = process.argv.slice(2).length ? process.argv.slice(2) : [...BATTLE_MAP_IDS];
const YAWS = [0, 45, 90, 135, 180, 225, 270, 315];
const PITCHES = [0, -0.12, -0.25];
const FULL = CAMERA_RIGS.new.boom;

function q(xs: number[], f: number): number {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(f * s.length))] ?? NaN;
}

for (const id of ids) {
  const src = getMap(id);
  // NOCEIL=1: drop every piece lying wholly above an interior's ceiling inside its footprint, to
  // see how much of the shortening the ceiling causes (the walls stay).
  const map = process.env.NOCEIL
    ? { ...src, primitives: src.primitives.filter((p) => !(src.interiors ?? []).some((r) => p.pos[1] - p.size[1] / 2 >= r.top - 0.05 && p.pos[1] - p.size[1] / 2 < r.top + 1.5 && Math.abs(p.pos[0] - (r.min[0] + r.max[0]) / 2) + p.size[0] / 2 <= (r.max[0] - r.min[0]) / 2 + 0.6 && Math.abs(p.pos[2] - (r.min[1] + r.max[1]) / 2) + p.size[2] / 2 <= (r.max[1] - r.min[1]) / 2 + 0.6)) }
    : src;
  const lo = cloneLoadout(STARTER_LOADOUT);
  const w = await World.create({ map, mode: 'tdm', players: [{ name: 'A', team: 'red', loadout: lo, isBot: true }, { name: 'B', team: 'blue', loadout: lo, isBot: true }], seed: 1 });
  console.log(`\n${id} (full boom ${FULL} m)`);
  for (const r of map.interiors ?? []) {
    const base = r.base ?? 0;
    const booms: number[] = [];
    const byPitch = PITCHES.map(() => [] as number[]);
    let spots = 0;
    for (let x = r.min[0] + 1.5; x <= r.max[0] - 1.5; x += 2) {
      for (let z = r.min[1] + 1.5; z <= r.max[1] - 1.5; z += 2) {
        // floor under the spot, no higher than half a metre over the interior's base
        const down = w.physics.raycast([x, base + 1.5, z], [0, -1, 0], 3, MASK_WORLD);
        if (!down) continue;
        const gy = base + 1.5 - down.distance;
        if (gy > base + 0.5) continue;
        // room for the robot: nothing within 1.2 m at waist height, 3.2 m of headroom
        const waist: Vec3 = [x, gy + 1.4, z];
        if ([[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1]].some((d) => w.physics.raycast(waist, d as Vec3, 1.2, MASK_WORLD))) continue;
        if (w.physics.raycast([x, gy + 0.2, z], [0, 1, 0], 3.0, MASK_WORLD)) continue;
        spots++;
        for (const yaw of YAWS) for (const pitch of PITCHES) {
          const three = new THREE.PerspectiveCamera(62, 16 / 9, 0.1, 900);
          const cam = new ThirdPersonCamera(three, 'new');
          cam.yaw = (yaw * Math.PI) / 180;
          cam.pitch = pitch;
          for (let t = 0; t < 1.2; t += 1 / 60) cam.update([x, gy, z], 0, w, 1 / 60, 0, {});
          booms.push(cam.boom);
          byPitch[PITCHES.indexOf(pitch)]!.push(cam.boom);
        }
      }
    }
    const h = r.top - base;
    if (!booms.length) { console.log(`  ${(r.name ?? '?').padEnd(24)} clear ${h.toFixed(1)} m  no spots`); continue; }
    const short = booms.filter((b) => b < FULL - 1.5).length / booms.length;
    console.log(`  ${(r.name ?? `${r.min}`).padEnd(24)} clear ${h.toFixed(1)} m  spots ${String(spots).padStart(3)}  boom p10 ${q(booms, 0.1).toFixed(1)}  median ${q(booms, 0.5).toFixed(1)}  under ${(FULL - 1.5).toFixed(1)} m: ${(short * 100).toFixed(0)}%  median by pitch ${byPitch.map((b) => q(b, 0.5).toFixed(1)).join(' / ')}`);
  }
  w.dispose();
}
