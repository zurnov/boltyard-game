// The garage workshop room: a cosy, cluttered robot workshop built from code.
// Layout (metres): floor x −10..10, z −8..12, ceiling 7.2. The turntable sits at the origin;
// the back wall (z = −8) has the tall window with light shafts, the tool wall and the neon
// BOLTYARD sign; the right wall (x = +10) the workbench; the left wall shelving and a
// rolling shutter door; the front wall (behind the default camera) a second shutter and
// racks so orbiting never shows a void. Everything is merged per material.

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { DriftField } from '../world/dressing/ambient';
import { signTexture } from '../world/dressing/art';
import { decalMaterial, glowMaterial, glowSpriteMaterial, isPaintMaterial, paintMaterial, worldMaterial } from '../world/materials';
import { buildProp } from '../world/objects';
import { buildShadowProxy, enableShadowProxies } from '../world/shadowProxy';
import { Batch, cable, chamferBox, chamferCylinder, cylinder, decalQuad, extrude, finish, mergeStatic, pipe, place, wallQuad } from '../world/shapes';
import { canvasTexture, DECAL, decalUV, rng } from '../world/textures';
import { surfaceFor, THEMES } from '../world/themes';

export const ROOM = { minX: -10, maxX: 10, minZ: -8, maxZ: 12, h: 7.2 };
export const BENCH = { x: 7.6, z: -2.5, top: 1.02, len: 4.4, depth: 1.7 };

export interface Room {
  root: THREE.Group;
  /** Turntable top group (rotates; the hub robot stands on it). */
  turntable: THREE.Group;
  /** Rim glow ring of the turntable (pulses). */
  rim: THREE.Mesh;
  /** Where workbench parts are placed. */
  benchAnchor: THREE.Group;
  key: THREE.DirectionalLight;
  /** Cool rim light; the stage keeps it behind the robot as seen from the camera. */
  rimLight: THREE.DirectionalLight;
  lamps: THREE.PointLight[];
  update(time: number, dt: number): void;
}

const T = THEMES.foundry;

function sheet(c: string, look = 'metal', scale?: number): THREE.MeshStandardMaterial {
  return worldMaterial(surfaceFor(look, T), c, scale ? { scale } : {});
}

/** Wrench / hammer / screwdriver / saw silhouettes for the tool wall. */
function toolShapes(): THREE.Shape[] {
  const wrench = new THREE.Shape();
  wrench.moveTo(-0.04, -0.42);
  wrench.lineTo(0.04, -0.42);
  wrench.lineTo(0.04, 0.22);
  wrench.lineTo(0.1, 0.26);
  wrench.lineTo(0.1, 0.4);
  wrench.lineTo(0.04, 0.36);
  wrench.lineTo(0.04, 0.3);
  wrench.lineTo(-0.04, 0.3);
  wrench.lineTo(-0.04, 0.36);
  wrench.lineTo(-0.1, 0.4);
  wrench.lineTo(-0.1, 0.26);
  wrench.lineTo(-0.04, 0.22);
  wrench.closePath();
  const hammer = new THREE.Shape();
  hammer.moveTo(-0.03, -0.4);
  hammer.lineTo(0.03, -0.4);
  hammer.lineTo(0.03, 0.22);
  hammer.lineTo(0.14, 0.22);
  hammer.lineTo(0.14, 0.34);
  hammer.lineTo(-0.16, 0.34);
  hammer.lineTo(-0.2, 0.28);
  hammer.lineTo(-0.03, 0.22);
  hammer.closePath();
  const driver = new THREE.Shape();
  driver.moveTo(-0.05, -0.36);
  driver.lineTo(0.05, -0.36);
  driver.lineTo(0.05, -0.08);
  driver.lineTo(0.015, -0.04);
  driver.lineTo(0.015, 0.34);
  driver.lineTo(-0.015, 0.36);
  driver.lineTo(-0.015, -0.04);
  driver.lineTo(-0.05, -0.08);
  driver.closePath();
  const saw = new THREE.Shape();
  saw.moveTo(-0.08, -0.4);
  saw.lineTo(0.08, -0.4);
  saw.lineTo(0.08, -0.2);
  saw.lineTo(0.12, 0.38);
  for (let i = 0; i < 6; i++) {
    saw.lineTo(0.12 - (i + 0.5) * 0.035, 0.38 - 0.02);
    saw.lineTo(0.12 - (i + 1) * 0.035, 0.38);
  }
  saw.lineTo(-0.08, -0.2);
  saw.closePath();
  return [wrench, hammer, driver, saw];
}

function neonTexture(): THREE.CanvasTexture {
  return canvasTexture(1024, 256, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    g.font = '900 170px "Trebuchet MS", "Arial Black", sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.shadowColor = '#ff9a3a';
    g.shadowBlur = 30;
    g.strokeStyle = '#ffd08a';
    g.lineWidth = 14;
    g.strokeText('BOLTYARD', w / 2, h / 2 + 8);
    g.shadowBlur = 0;
    g.strokeStyle = '#fff6e6';
    g.lineWidth = 5;
    g.strokeText('BOLTYARD', w / 2, h / 2 + 8);
  });
}

function shaftTexture(): THREE.CanvasTexture {
  return canvasTexture(64, 256, (g, w, h) => {
    const grad = g.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, 'rgba(255,230,180,0.9)');
    grad.addColorStop(0.6, 'rgba(255,220,170,0.35)');
    grad.addColorStop(1, 'rgba(255,210,160,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, w, h);
    const side = g.createLinearGradient(0, 0, w, 0);
    side.addColorStop(0, 'rgba(0,0,0,1)');
    side.addColorStop(0.25, 'rgba(0,0,0,0)');
    side.addColorStop(0.75, 'rgba(0,0,0,0)');
    side.addColorStop(1, 'rgba(0,0,0,1)');
    g.globalCompositeOperation = 'destination-out';
    g.fillStyle = side;
    g.fillRect(0, 0, w, h);
  });
}

function pegboardTexture(): THREE.CanvasTexture {
  return canvasTexture(256, 256, (g, w, h) => {
    g.fillStyle = '#b98a5a';
    g.fillRect(0, 0, w, h);
    for (let y = 8; y < h; y += 16)
      for (let x = 8; x < w; x += 16) {
        g.fillStyle = '#4a3322';
        g.beginPath();
        g.arc(x, y, 2.6, 0, Math.PI * 2);
        g.fill();
      }
  }, true);
}

export function buildRoom(density: number): Room {
  const R = rng(2024);
  const root = new THREE.Group();
  root.name = 'garage-room';
  // paint colours merge into one white material per roughness (colour in the vertex colours)
  const near = new Batch(true, true, isPaintMaterial);
  const flat = new Batch(false, true);
  const decals = new Batch(false, false);
  const { minX, maxX, minZ, maxZ, h } = ROOM;
  const W = maxX - minX;
  const D = maxZ - minZ;
  const cx = (minX + maxX) / 2;
  const cz = (minZ + maxZ) / 2;

  const floorMat = sheet('#7b7268', 'concrete', 4);
  const brick = sheet('#a8664a', 'brick', 3);
  const plaster = sheet('#c9b89c', 'concrete', 5);
  const beamMat = sheet('#6b4a32', 'wood', 2);
  const dark = sheet('#3a3330', 'metal');
  const steel = sheet('#7d858d', 'metal');
  const red = sheet('#c8432f', 'metal');
  const yellow = sheet('#f0b437', 'trim');
  const woodMat = sheet('#a8784a', 'wood', 1.6);

  // Shell: floor, walls (brick lower half, plaster upper), ceiling with beams.
  flat.add(floorMat, place(chamferBox(W, 0.4, D, 0), [cx, -0.2, cz]));
  const wall = (x: number, z: number, w: number, d: number): void => {
    near.add(brick, place(chamferBox(w, 3.2, d, 0.04), [x, 1.6, z]));
    near.add(plaster, place(chamferBox(w, h - 3.2, d, 0.04), [x, 3.2 + (h - 3.2) / 2, z]));
    near.add(dark, place(chamferBox(w + 0.06, 0.22, d + 0.06, 0.03), [x, 3.2, z]));
    near.add(dark, place(chamferBox(w + 0.04, 0.3, d + 0.04, 0.03), [x, 0.15, z]));
  };
  wall(cx, minZ - 0.25, W + 1, 0.5);
  wall(cx, maxZ + 0.25, W + 1, 0.5);
  wall(minX - 0.25, cz, 0.5, D);
  wall(maxX + 0.25, cz, 0.5, D);
  flat.add(sheet('#5a4636', 'wood', 3), place(chamferBox(W + 1, 0.3, D + 1, 0), [cx, h + 0.15, cz]));
  for (let x = minX + 2; x < maxX; x += 3) near.add(beamMat, place(chamferBox(0.35, 0.5, D, 0.05), [x, h - 0.25, cz]));
  near.add(beamMat, place(chamferBox(W, 0.6, 0.4, 0.05), [cx, h - 0.6, 0]));
  // Brick pilasters
  for (const x of [-6.5, -2.5, 2.5, 6.5]) near.add(brick, place(chamferBox(0.6, h, 0.35, 0.05), [x, h / 2, minZ + 0.15]));
  for (const z of [-4, 2, 8]) {
    near.add(brick, place(chamferBox(0.35, h, 0.6, 0.05), [minX + 0.15, h / 2, z]));
    near.add(brick, place(chamferBox(0.35, h, 0.6, 0.05), [maxX - 0.15, h / 2, z]));
  }

  // ---- back wall: tall window with shafts, neon sign, tool wall
  const winMat = glowMaterial('#ffe2b0', 1.25);
  const wx = -6.2;
  near.add(winMat, place(wallQuad(3.2, 2.6), [wx, 4.9, minZ + 0.01]));
  for (const ox of [-1.6, -0.53, 0.53, 1.6]) near.add(dark, place(chamferBox(0.12, 2.8, 0.14, 0.02), [wx + ox, 4.9, minZ + 0.06]));
  for (const oy of [-1.3, 0, 1.3]) near.add(dark, place(chamferBox(3.4, 0.12, 0.14, 0.02), [wx, 4.9 + oy, minZ + 0.06]));
  near.add(dark, place(chamferBox(3.6, 0.2, 0.4, 0.04), [wx, 3.5, minZ + 0.15]));
  const shaftMat = new THREE.MeshBasicMaterial({ map: shaftTexture(), transparent: true, opacity: 0.14, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, color: new THREE.Color('#ffd9a0') });
  const shaftGeos: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 4; i++) {
    const s = new THREE.Object3D();
    // from the window down and forward toward the turntable
    s.position.set(wx + (i - 1.5) * 0.85, 2.9, minZ + 3.6);
    s.lookAt(s.position.x, s.position.y - 1, s.position.z + 10);
    s.updateMatrix();
    shaftGeos.push(new THREE.PlaneGeometry(0.9 + R() * 0.6, 9).applyMatrix4(s.matrix));
  }
  const shafts = new THREE.Mesh(mergeGeometries(shaftGeos, false), shaftMat);
  shafts.renderOrder = 5;
  shafts.name = 'light-shafts';
  root.add(shafts);
  // pool of window light on the floor
  decals.add(decalMaterial('glow', '#ffcf90', 1), place(decalQuad(5, 6, decalUV(DECAL.softShadow), undefined, 0.25), [wx + 0.8, 0.02, minZ + 6]));
  // Neon sign, between the middle pilasters: low enough (was 5.3 m) to read in the hub's starting
  // view over the robot's shoulder, below the top bar
  const NEON: [number, number] = [0, 4.5];
  const neon = new THREE.Mesh(new THREE.PlaneGeometry(4.0, 1.0), new THREE.MeshBasicMaterial({ map: neonTexture(), transparent: true, color: new THREE.Color(2.2, 1.6, 1.1), depthWrite: false }));
  neon.position.set(NEON[0], NEON[1], minZ + 0.06);
  root.add(neon);
  near.add(dark, place(chamferBox(4.3, 1.25, 0.06, 0.02), [NEON[0], NEON[1], minZ + 0.02]));
  // Tool wall (pegboard + tools)
  const peg = new THREE.MeshStandardMaterial({ map: pegboardTexture(), roughness: 0.85 });
  peg.map!.repeat.set(3, 2);
  near.add(peg, place(wallQuad(3.2, 2.2), [4.5, 2.25, minZ + 0.04]));
  near.add(woodMat, place(chamferBox(3.4, 0.1, 0.1, 0.02), [4.5, 3.4, minZ + 0.06]));
  near.add(woodMat, place(chamferBox(3.4, 0.1, 0.1, 0.02), [4.5, 1.1, minZ + 0.06]));
  const shapes = toolShapes();
  const toolCols = ['#8d949c', '#c8432f', '#3a7fc4', '#f0b437', '#8d949c'];
  for (let i = 0; i < 10; i++) {
    const shape = shapes[i % shapes.length]!;
    const g = extrude(shape, 0.03, 0.008);
    const s = 0.9 + R() * 0.6;
    g.scale(s, s, 1);
    near.add(paintMaterial(toolCols[i % toolCols.length]!, 0.4), place(g, [3.3 + (i % 5) * 0.6 + R() * 0.08, i < 5 ? 2.8 : 1.75, minZ + 0.08], 0, new THREE.Euler(0, 0, (R() - 0.5) * 0.3)));
  }
  // Workbench-side shelf on the back wall
  for (const y of [1.0, 1.8, 2.6]) near.add(woodMat, place(chamferBox(2.4, 0.08, 0.5, 0.02), [7.6, y, minZ + 0.3]));
  for (const x of [6.5, 8.7]) near.add(dark, place(chamferBox(0.06, 2.0, 0.5, 0.01), [x, 1.8, minZ + 0.3]));

  // ---- shelves + clutter on the left wall
  const canCols = ['#c8432f', '#3a7fc4', '#f0b437', '#4f8f5a', '#e8e2d0'];
  for (const sz of [-5.5, 0.2]) {
    for (const y of [0.5, 1.4, 2.3, 3.2]) near.add(steel, place(chamferBox(0.6, 0.06, 3.6, 0.01), [minX + 0.35, y, sz]));
    for (const oz of [-1.75, 1.75]) near.add(dark, place(chamferBox(0.06, 3.3, 0.06, 0.01), [minX + 0.65, 1.65, sz + oz]));
    for (const y of [0.5, 1.4, 2.3, 3.2]) {
      let z = sz - 1.6;
      while (z < sz + 1.5) {
        const r = R();
        if (r < 0.45) {
          const cr = 0.12 + R() * 0.06;
          const ch = 0.22 + R() * 0.15;
          near.add(paintMaterial(canCols[Math.floor(R() * canCols.length)]!, 0.4), place(chamferCylinder(cr, ch, 0.02, 12), [minX + 0.35, y + 0.03 + ch / 2, z + cr]));
          z += cr * 2 + 0.05;
        } else if (r < 0.85) {
          const bw = 0.35 + R() * 0.3;
          const bh = 0.22 + R() * 0.35;
          near.add(sheet(['#c49a62', '#a8784a', '#8a6a48'][Math.floor(R() * 3)]!, 'crate', 1), place(chamferBox(0.45, bh, bw, 0.02), [minX + 0.38, y + 0.03 + bh / 2, z + bw / 2], (R() - 0.5) * 10));
          z += bw + 0.05;
        } else z += 0.3;
      }
    }
  }
  // Rolling shutter doors (left wall front, front wall)
  const shutter = (x: number, z: number, yaw: number, w: number): void => {
    const g = new THREE.Group();
    const ribs = 18;
    for (let i = 0; i < ribs; i++) near.add(sheet('#6f7b80', 'panel', 2), place(chamferBox(w, 0.24, 0.08, 0.03), [x, 0.15 + i * 0.25, z], yaw));
    near.add(yellow, place(chamferBox(w + 0.6, 0.3, 0.2, 0.03), [x, 4.75, z], yaw));
    void g;
  };
  shutter(minX + 0.05, 6.5, 90, 4.2);
  shutter(-3, maxZ - 0.05, 0, 5);
  // the three wall signs share one atlas (one material)
  const signs = [
    signTexture({ text: 'BAY 01', sub: 'ASSEMBLY', bg: '#2d3a45', fg: '#ffcf5a', icon: 'gear' }),
    signTexture({ text: 'NO SPARKS', bg: '#f0b437', fg: '#2a1d14', stripe: true, icon: 'flame' }),
    signTexture({ text: 'TEST YARD', sub: 'DOWNSTAIRS', bg: '#8c2f22', fg: '#fde6c4', icon: 'arrow' }),
  ];
  const signAtlas = canvasTexture(512, 768, (g) => signs.forEach((t, i) => g.drawImage(t.image as HTMLCanvasElement, 0, i * 256, 512, 256)));
  const signMat = new THREE.MeshStandardMaterial({ map: signAtlas, roughness: 0.6 });
  const signUV = (i: number): [number, number, number, number] => [0, 1 - (i + 1) / 3, 1, 1 - i / 3];
  near.add(signMat, place(wallQuad(2, 1, signUV(0)), [-3, 5.4, maxZ - 0.06], 180));
  near.add(signMat, place(wallQuad(1.6, 0.8, signUV(1)), [maxX - 0.06, 3.9, 4.5], -90));
  near.add(signMat, place(wallQuad(1.6, 0.8, signUV(2)), [minX + 0.06, 5.2, 6.5], 90));

  // ---- front wall racks: tyres and spare-part racks
  for (let i = 0; i < 5; i++) near.add(paintMaterial('#262628', 0.85), place(finish(new THREE.TorusGeometry(0.42, 0.17, 10, 18), { lift: false }), [5 + (i % 2) * 0.15, 0.17 + i * 0.34, maxZ - 0.7], 0, new THREE.Euler(Math.PI / 2, 0, 0)));
  for (let i = 0; i < 3; i++) near.add(paintMaterial('#262628', 0.85), place(finish(new THREE.TorusGeometry(0.42, 0.17, 10, 18), { lift: false }), [6.2, 0.17 + i * 0.34, maxZ - 1.0], 0, new THREE.Euler(Math.PI / 2, 0, 0)));
  for (const y of [1.2, 2.4]) near.add(steel, place(chamferBox(3.2, 0.06, 0.6, 0.01), [1.5, y, maxZ - 0.35]));
  for (let i = 0; i < 6; i++) near.add(sheet(['#c49a62', '#a8784a'][i % 2]!, 'crate', 1), place(chamferBox(0.45, 0.35, 0.45, 0.02), [0.2 + i * 0.5, 1.4, maxZ - 0.4], R() * 20));

  // ---- workbench (right wall)
  const b = BENCH;
  near.add(woodMat, place(chamferBox(b.depth, 0.12, b.len, 0.03), [b.x, b.top - 0.06, b.z]));
  for (const sx of [-1, 1])
    for (const sz of [-1, 1]) near.add(dark, place(chamferBox(0.1, b.top - 0.12, 0.1, 0.02), [b.x + sx * (b.depth / 2 - 0.1), (b.top - 0.12) / 2, b.z + sz * (b.len / 2 - 0.1)]));
  near.add(woodMat, place(chamferBox(b.depth - 0.1, 0.06, b.len - 0.2, 0.02), [b.x, 0.3, b.z]));
  near.add(red, place(chamferBox(0.8, 0.7, 0.9, 0.04), [b.x + 0.3, 0.68, b.z + 1.4]));
  for (let i = 0; i < 3; i++) near.add(dark, place(chamferBox(0.04, 0.03, 0.4, 0.01), [b.x - 0.12, 0.45 + i * 0.22, b.z + 1.4]));
  // cutting mat + vice + lamp + scattered bolts
  near.add(paintMaterial('#2f5d4a', 0.85), place(chamferBox(1.1, 0.02, 1.6, 0.005), [b.x - 0.1, b.top + 0.01, b.z - 0.2]));
  near.add(steel, place(chamferBox(0.3, 0.25, 0.35, 0.03), [b.x + 0.4, b.top + 0.13, b.z + 1.6]));
  near.add(steel, place(chamferBox(0.08, 0.08, 0.5, 0.01), [b.x + 0.4, b.top + 0.2, b.z + 1.95]));
  for (let i = 0; i < 18; i++) near.add(paintMaterial('#b8b0a2', 0.4), place(chamferCylinder(0.03, 0.02, 0.005, 6), [b.x - 0.6 + R() * 1.2, b.top + 0.01, b.z + 0.8 + R() * 0.6]));
  near.add(paintMaterial('#c8432f', 0.4), place(chamferBox(0.5, 0.18, 0.25, 0.03), [b.x + 0.3, b.top + 0.09, b.z - 1.7], 20));
  // pegboard above the bench
  near.add(peg, place(wallQuad(3.6, 1.6), [maxX - 0.04, 2.3, b.z], -90));
  for (let i = 0; i < 9; i++) {
    const g = extrude(shapes[i % shapes.length]!, 0.03, 0.008);
    near.add(paintMaterial(toolCols[(i + 2) % toolCols.length]!, 0.4), place(g, [maxX - 0.08, 2.4 + (i % 2 ? -0.4 : 0.3), b.z - 1.4 + i * 0.35], -90, new THREE.Euler(0, 0, (R() - 0.5) * 0.3)));
  }
  // bench lamp (arm + shade + bulb)
  const lampBase: [number, number, number] = [b.x + 0.5, b.top, b.z - 1.4];
  near.add(dark, place(chamferCylinder(0.14, 0.05, 0.01, 12), [lampBase[0], lampBase[1] + 0.025, lampBase[2]]));
  near.add(dark, pipe([lampBase[0], lampBase[1], lampBase[2]], [lampBase[0] - 0.1, lampBase[1] + 0.7, lampBase[2] + 0.2], 0.025, 6));
  near.add(dark, pipe([lampBase[0] - 0.1, lampBase[1] + 0.7, lampBase[2] + 0.2], [lampBase[0] - 0.5, lampBase[1] + 0.85, lampBase[2] + 0.7], 0.025, 6));
  near.add(paintMaterial('#3a7fc4', 0.4), place(cylinder(0.05, 0.2, 0.22, 12, true), [lampBase[0] - 0.55, lampBase[1] + 0.78, lampBase[2] + 0.75]));
  near.add(glowMaterial('#ffe6b8', 2.6), place(new THREE.SphereGeometry(0.06, 8, 6), [lampBase[0] - 0.55, lampBase[1] + 0.72, lampBase[2] + 0.75]));

  // ---- props: crates, barrels, toolbox chest, hoist over the turntable
  const crates: [number, number, number, number][] = [
    [-8.6, 9.8, 1.6, 10],
    [-8.4, 9.8, 1.2, -5],
    [8.6, 9.6, 1.4, 25],
    [8.5, -6.8, 1.2, 8],
  ];
  for (const [x, z, s, rot] of crates) {
    const c = buildProp('crate', [s, s, s], false, 'foundry');
    c.root.position.set(x, 0, z);
    c.root.rotation.y = (rot * Math.PI) / 180;
    near.addObject(c.root);
  }
  const top = buildProp('crate', [0.9, 0.9, 0.9], false, 'foundry');
  top.root.position.set(-8.5, 1.6, 9.8);
  top.root.rotation.y = 0.4;
  near.addObject(top.root);
  for (const [x, z, exp] of [[-8.7, -7.0, true], [-7.8, -7.1, false], [7.5, 10.8, false]] as [number, number, boolean][]) {
    const br = buildProp('barrel', [0.9, 1.2, 0.9], exp, 'foundry');
    br.root.position.set(x, 0, z);
    near.addObject(br.root);
  }
  // rolling tool chest
  near.add(red, place(chamferBox(1.2, 1.1, 0.6, 0.06), [1.2, 0.65, minZ + 0.45]));
  for (let i = 0; i < 5; i++) near.add(dark, place(chamferBox(1.0, 0.03, 0.02, 0.005), [1.2, 0.3 + i * 0.2, minZ + 0.76]));
  for (const ox of [-0.5, 0.5]) near.add(paintMaterial('#262628', 0.85), place(chamferCylinder(0.08, 0.06, 0.02, 8), [1.2 + ox, 0.08, minZ + 0.45], 0, new THREE.Euler(Math.PI / 2, 0, 0)));
  // chain hoist over the turntable
  near.add(yellow, place(chamferBox(0.4, 0.5, W, 0.04), [0, h - 1.1, -0.4], 90));
  near.add(dark, place(chamferBox(0.6, 0.5, 0.6, 0.05), [1.5, h - 1.6, -0.4]));
  near.add(paintMaterial('#5a5048', 0.6), cable([1.5, h - 1.85, -0.4], [1.5, 4.6, -0.4], 0, 0.03));
  near.add(yellow, place(chamferBox(0.3, 0.3, 0.2, 0.05), [1.5, 4.45, -0.4]));

  // ---- floor decals: painted bay square, oil stains, cables
  const lineMat = paintMaterial('#f0b437', 0.85);
  for (const [x, z, w, d] of [
    [0, -4.5, 9, 0.14],
    [0, 4.5, 9, 0.14],
    [-4.5, 0, 0.14, 9],
    [4.5, 0, 0.14, 9],
  ] as const)
    near.add(lineMat, place(chamferBox(w, 0.01, d, 0), [x, 0.006, z]));
  const grime = decalMaterial('multiply', '#000000', 0.4);
  for (let i = 0; i < Math.round(16 * density) + 4; i++) {
    const x = minX + 1 + R() * (W - 2);
    const z = minZ + 1 + R() * (D - 2);
    if (Math.hypot(x, z) < 3.2) continue;
    decals.add(grime, place(decalQuad(1 + R() * 2, 1 + R() * 2, decalUV(R() < 0.5 ? DECAL.oil : DECAL.grime)), [x, 0.012, z], R() * 360));
  }
  near.add(paintMaterial('#222222', 0.6), cable([-1.5, 0.04, -7.9], [-3.5, 0.04, -2], 0, 0.04));
  near.add(paintMaterial('#222222', 0.6), cable([maxX - 0.1, 0.04, -5], [4, 0.04, -3.5], 0, 0.035));

  // ---- turntable (static base + rotating top)
  const baseMat = sheet('#3a3d44', 'metal');
  decals.add(decalMaterial('multiply', '#000', 0.6), place(decalQuad(8, 8, decalUV(DECAL.softShadow)), [0, 0.008, 0]));
  const turntable = new THREE.Group();
  turntable.position.y = 0.22;
  // the static base rides in the turntable group so the results podium can hide it (a plain
  // disc: its slow turn is invisible)
  const base = new THREE.Mesh(chamferCylinder(2.9, 0.22, 0.08, 40), baseMat);
  base.position.y = -0.11;
  base.receiveShadow = true;
  const baseBand = new THREE.Mesh(cylinder(2.92, 2.92, 0.1, 40, true), yellow);
  baseBand.position.y = -0.1;
  turntable.add(base, baseBand);
  const deck = new THREE.Mesh(chamferCylinder(2.55, 0.16, 0.05, 40), sheet('#7d858d', 'plate', 2));
  deck.position.y = 0.08;
  deck.receiveShadow = true;
  deck.castShadow = true;
  turntable.add(deck);
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const bolt = new THREE.Mesh(chamferCylinder(0.07, 0.04, 0.01, 8), paintMaterial('#c9c2b4', 0.4));
    bolt.position.set(Math.cos(a) * 2.3, 0.18, Math.sin(a) * 2.3);
    turntable.add(bolt);
  }
  mergeStatic(turntable);
  const ring = new THREE.Mesh(finish(new THREE.TorusGeometry(2.6, 0.045, 6, 64), { lift: false }), glowMaterial('#ffb02e', 3).clone());
  ring.rotation.x = Math.PI / 2;
  ring.position.y = 0.12;
  root.add(ring);
  root.add(turntable);

  // ---- hanging lamps (cable + shade + bulb + halo); real lights on the main ones
  const lamps: THREE.PointLight[] = [];
  const lampSpots: [number, number, number][] = [
    [-3.2, 4.8, -1.5],
    [3.4, 4.9, 2.2],
    [7.4, 3.6, -2.5],
    [-6.5, 4.4, 4],
    [4.5, 4.6, 8],
  ];
  lampSpots.forEach(([x, y, z], i) => {
    near.add(paintMaterial('#222', 0.6), pipe([x, h, z], [x, y + 0.3, z], 0.015, 4));
    near.add(paintMaterial(i % 2 ? '#2f5d4a' : '#c8432f', 0.4), place(cylinder(0.12, 0.45, 0.35, 16, true), [x, y + 0.15, z]));
    near.add(paintMaterial('#1c1c1c', 0.6), place(chamferCylinder(0.13, 0.08, 0.02, 10), [x, y + 0.34, z]));
    near.add(glowMaterial('#ffe6b8', 2.6), place(new THREE.SphereGeometry(0.09, 10, 8), [x, y, z]));
    const halo = new THREE.Sprite(glowSpriteMaterial('#ffd9a0', 0.22));
    halo.position.set(x, y - 0.05, z);
    halo.scale.setScalar(1.1);
    root.add(halo);
    // one real light (the lamp in front of the turntable lights the robot); the others are
    // glow only — every point light is paid for on every lit pixel
    if (i === 1) {
      const l = new THREE.PointLight('#ffcf94', 6, 10, 1.6);
      l.position.set(x, y - 0.25, z);
      lamps.push(l);
      root.add(l);
    }
    decals.add(decalMaterial('glow', '#ffcf90', 1), place(decalQuad(i === 1 ? 4 : 5, i === 1 ? 4 : 5, decalUV(DECAL.softShadow), undefined, i === 1 ? 0.16 : 0.24), [x, 0.015, z]));
  });

  // ---- key light through the window (soft shadows), fill, cool rim
  const key = new THREE.DirectionalLight('#ffd9a8', 2.4);
  key.position.set(wx - 2, 11, minZ - 6);
  key.target.position.set(1, 0, 2);
  const cam = key.shadow.camera;
  cam.left = -11;
  cam.right = 11;
  cam.top = 11;
  cam.bottom = -11;
  cam.near = 1;
  cam.far = 40;
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.03;
  root.add(key, key.target);
  root.add(new THREE.HemisphereLight('#ffe6c8', '#5a3f2e', 0.8));
  // strong cool rim from behind the robot (garage/index.ts moves it with the camera): the warm
  // robot separates from the warm brick behind it
  const rimL = new THREE.DirectionalLight('#9fc4ff', 1.5);
  rimL.position.set(-6, 5, -8);
  root.add(rimL, rimL.target);

  root.add(near.build('garage-near'), flat.build('garage-flat'), decals.build('garage-decals'));
  // every static caster in one shadow-only mesh (the turntable turns: it casts on its own)
  buildShadowProxy(root, { skip: [turntable], minSize: 0.5, name: 'garage-shadow' });
  enableShadowProxies(key);
  // dust in the window light, kept out of the robot's volume (specks over the robot read as noise)
  const dust = new DriftField(Math.round(250 * density + 50), { min: new THREE.Vector3(-7, 0.3, -7.5), max: new THREE.Vector3(3, 6, 4) }, { color: '#ffe2b0', size: 0.035, fall: 0.03, sway: 0.15, additive: true, opacity: 0.7, hole: { x: 0, z: 0, r: 3.2 } });
  root.add(dust.points);
  const benchAnchor = new THREE.Group();
  benchAnchor.position.set(b.x - 0.1, b.top + 0.02, b.z - 0.2);
  root.add(benchAnchor);

  return {
    root,
    turntable,
    rim: ring,
    benchAnchor,
    key,
    rimLight: rimL,
    lamps,
    update(time, dt) {
      dust.update(time, dt);
      shaftMat.opacity = 0.12 + 0.03 * Math.sin(time * 0.4);
      lamps.forEach((l, i) => (l.intensity = 6 * (0.96 + 0.04 * Math.sin(time * 9 + i * 3))));
    },
  };
}
