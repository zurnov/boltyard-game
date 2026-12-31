// `?screen=gallery` — art review page: every part on a turntable grouped by category, plus
// a row of varied assembled robots, under neutral studio lighting (gallery only).
//
// URL options (all optional):
//   cat=frame|engine|shell|battery|head|mechanism|barrel|device|robots   one section only
//   part=<id>            one part, big          robot=<n>   one showcase robot, big
//   angle=<deg>          fixed view yaw (turntable stops)    still=1  no turntable
//   walk=<m/s>           drive chassis animation as if moving (walkers step, wheels spin)
//   dmg=0..3             damage level on every module         team=red|blue
//   fire=1               fire weapons repeatedly (recoil)
//   pack=1               content pack 1 parts / robots only (ids from showcase PACK1)
//   fade=0..1            camera-fade opacity on every robot (the in-battle fade twin material)
//   aim=<m>              (with robot=) a target straight ahead at that distance: each arm turns by
//                        the sim's convergeDir angles and tracers run from the visible muzzles to it
//   view=top|game        (with aim=) camera straight down, or behind the robot like the game camera
// Sets window.__gallery = { ready, stats } once the first frames are rendered.

import * as THREE from 'three';
import { allParts, getShell, type PartCategory } from '../../../shared/catalog';
import type { Loadout, Team } from '../../../shared/types';
import { tickRobotMaterials, withDamage } from '../materials/robotMaterial';
import { buildPart, type PartView } from '../parts';
import { lodSettings } from '../parts/kit';
import { buildRobotModel, partPaint, TEAM_COLORS, type RobotModel } from '../robotModel';
import { addStudioLights } from './studio';
import { applyRobotFade } from '../world/fade';
import { AIM_PIVOT_HEIGHT } from '../../../shared/constants';
import { aimDir } from '../../../shared/math';
import { muzzleOffset, twinMuzzleOffset } from '../../../shared/robotLayout';
import { convergeDir } from '../../../sim/weapons/common';
import { PACK1, PACK1_SHOWCASE, SHOWCASE } from './showcase';

/** Part ids of a gallery category: the catalogue's plus content-pack ids not in it yet. */
function idsOf(cat: string, packOnly: boolean): string[] {
  const pack = PACK1[cat] ?? [];
  if (packOnly) return pack;
  const ids = allParts().filter((p) => p.category === cat).map((p) => p.id);
  for (const id of pack) if (!ids.includes(id)) ids.push(id);
  return ids;
}

declare global {
  interface Window {
    __gallery?: { ready: boolean; stats: Record<string, number>; tris: Record<string, number> };
  }
}

const CATS: PartCategory[] = ['frame', 'engine', 'shell', 'battery', 'head', 'mechanism', 'barrel', 'device'];
const CAT_LABEL: Record<string, string> = {
  frame: 'Frames',
  engine: 'Engines',
  shell: 'Shells',
  battery: 'Batteries',
  head: 'Heads',
  mechanism: 'Mechanisms',
  barrel: 'Barrels',
  device: 'Devices',
  robots: 'Robots',
};

interface Item {
  label: string;
  spin: THREE.Object3D;
  anim: ((a: Parameters<NonNullable<PartView['animate']>>[0]) => void) | null;
  model?: RobotModel;
  view?: PartView;
  el: HTMLDivElement;
  anchor: THREE.Vector3;
}

/** `?screen=gallery&icons=1`: a sheet of every part / module / robot icon (PartIcons). */
function iconSheet(): void {
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;inset:0;z-index:10000;background:#3a3f48;overflow:auto;padding:16px;display:flex;flex-wrap:wrap;gap:8px;align-content:flex-start;font:11px system-ui;color:#eee';
  document.body.appendChild(host);
  const add = (url: string, label: string): void => {
    const d = document.createElement('div');
    d.style.cssText = 'width:112px;text-align:center;background:#4a505a;border-radius:8px;padding:4px';
    d.innerHTML = `<img src="${url}" width="104" height="104" style="display:block"><div>${label}</div>`;
    host.appendChild(d);
  };
  void import('../parts/icons').then(({ partIcons }) => {
    const pack = new URLSearchParams(location.search).get('pack') === '1';
    const ids = pack ? Object.values(PACK1).flat() : [...new Set([...allParts().map((p) => p.id), ...Object.values(PACK1).flat()])];
    for (const id of ids) add(partIcons.part(id), id);
    add(partIcons.module('twin', ['arc', 'arc']), 'twin+arc+arc');
    add(partIcons.module('ram', ['churn']), 'ram+churn');
    add(partIcons.module('crate', ['cell', 'dynamo']), 'crate+cell+dynamo');
    add(partIcons.module('scoot', ['sprinter']), 'scoot+sprinter');
    add(partIcons.module('quad', ['cell', 'tank']), 'quad+cell+tank');
    add(partIcons.module('yoke', ['haymaker']), 'yoke+haymaker');
    for (const l of pack ? PACK1_SHOWCASE : SHOWCASE) add(partIcons.robot(l), l.name);
    window.__gallery = { ready: true, stats: {}, tris: {} };
  });
}

export function startGallery(): void {
  const q = new URLSearchParams(location.search);
  if (q.get('icons') === '1') return iconSheet();
  const cat = q.get('cat');
  const partId = q.get('part');
  const robotIdx = q.has('robot') ? Number(q.get('robot')) : null;
  const fixedAngle = q.has('angle') ? THREE.MathUtils.degToRad(Number(q.get('angle'))) : null;
  const still = q.get('still') === '1' || fixedAngle !== null;
  const walk = Number(q.get('walk') ?? 0);
  const dmg = Number(q.get('dmg') ?? 0);
  const team = (q.get('team') === 'blue' ? 'blue' : q.get('team') === 'red' ? 'red' : undefined) as Team | undefined;
  const fire = q.get('fire') === '1';
  const packOnly = q.get('pack') === '1';
  const fade = q.has('fade') ? Number(q.get('fade')) : 1;
  const robots = packOnly ? PACK1_SHOWCASE : SHOWCASE;
  const aimDist = q.has('aim') ? Number(q.get('aim')) : null;
  const view = q.get('view');
  type AimScene = { model: RobotModel; l: Loadout; tracers: THREE.Mesh[][] };
  let aimScene = null as AimScene | null;
  // lod=low / lod=far show those detail levels; default is full detail everywhere
  const lodLevel = q.get('lod') === 'low' || q.get('lod') === 'far' ? (q.get('lod') as 'low' | 'far') : null;
  lodSettings.distance = lodLevel ? 30 : 1e9;

  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;inset:0;z-index:10000;background:#2a2d33;overflow:hidden;font-family:system-ui,sans-serif';
  document.body.appendChild(host);
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  host.appendChild(renderer.domElement);
  const labels = document.createElement('div');
  labels.style.cssText = 'position:absolute;inset:0;pointer-events:none';
  host.appendChild(labels);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x4a4f58);
  scene.fog = new THREE.Fog(0x4a4f58, 40, 90);
  const camera = new THREE.PerspectiveCamera(30, window.innerWidth / window.innerHeight, 0.1, 200);
  const items: Item[] = [];
  const tris: Record<string, number> = {};

  const label = (text: string, big = false): HTMLDivElement => {
    const el = document.createElement('div');
    el.textContent = text;
    el.style.cssText = `position:absolute;transform:translate(-50%,0);color:#f4ead8;font-weight:700;font-size:${big ? 22 : 13}px;text-shadow:0 1px 3px #000;white-space:nowrap;letter-spacing:.04em`;
    labels.appendChild(el);
    return el;
  };

  const addPart = (id: string, x: number, z: number, scale = 1): THREE.Vector3 => {
    const team3 = new THREE.Color(team ? TEAM_COLORS[team] : '#ffb02e');
    const view = buildPart(id, { paint: new THREE.Color(partPaint(id)), team: team3 });
    tris[id] = (q.get('lod') === 'low' ? view.lowTris : view.tris) ?? 0;
    const holder = new THREE.Group();
    const spin = new THREE.Group();
    holder.position.set(x, 0, z);
    holder.add(spin);
    // centre the part on its pedestal by bounding box
    view.root.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(view.root);
    const c = box.getCenter(new THREE.Vector3());
    view.root.position.set(-c.x, -box.min.y + 0.05, -c.z);
    spin.add(view.root);
    spin.scale.setScalar(scale);
    scene.add(holder);
    pedestal(holder, Math.max(partId ? 0.3 : 0.5, Math.hypot(box.max.x - box.min.x, box.max.z - box.min.z) * 0.55) * scale);
    if (dmg > 0) for (const m of view.meshes ?? []) setDamage(m, dmg);
    if (fade < 1) applyRobotFade(view.root, fade);
    items.push({ label: id, spin, anim: view.animate ?? null, view, el: label(id), anchor: new THREE.Vector3(x, -0.05, z + 0.2) });
    return box.getSize(new THREE.Vector3());
  };

  const addRobot = (l: Loadout, x: number, z: number, big = false, idx = 0): void => {
    const model = buildRobotModel(l, { team });
    if (lodLevel) model.showDetailLevel?.(lodLevel);
    tris[l.name] = model.triangles ?? 0;
    tris[`${l.name}|low`] = model.lowTriangles ?? 0;
    const holder = new THREE.Group();
    holder.position.set(x, 0, z);
    const spin = new THREE.Group();
    holder.add(spin);
    spin.add(model.root);
    scene.add(holder);
    pedestal(holder, 1.6);
    if (dmg > 0) for (const s of ['chassis', 'body', 'head', 'weapon0', 'weapon1', 'weapon2', 'weapon3'] as const) model.setDamage?.(s, dmg >= 3 ? 2 : dmg);
    if (dmg >= 3) model.setWrecked?.(true);
    if (fade < 1) applyRobotFade(model.root, fade);
    if (aimDist !== null && big) aimScene = { model, l, tracers: [] };
    items.push({ label: l.name, spin, anim: null, model, el: label(l.name, big), anchor: new THREE.Vector3(x, -0.05, z + 1.4) });
    void idx;
  };

  let extent = { w: 10, d: 6, h: 2, cy: 0.6 };
  if (partId) {
    // frame the single part by its own size (small barrels / heads fill the view too)
    const sz = addPart(partId, 0, 0, 1);
    const r = Math.max(0.55, Math.hypot(sz.x, sz.z) * 1.15, sz.y * 1.3);
    extent = { w: r * 1.6, d: r * 1.6, h: r, cy: sz.y * 0.45 + 0.05 };
  } else if (robotIdx !== null) {
    const l = SHOWCASE[robotIdx % SHOWCASE.length]!;
    addRobot(l, 0, 0, true);
    extent = { w: 3.4, d: 3, h: 3, cy: 1.35 };
  } else {
    const sections = cat ? [cat] : [...CATS, 'robots'];
    let z = 0;
    let maxW = 0;
    for (const s of sections) {
      if (s === 'robots') {
        const n = robots.length;
        const gap = 3.4;
        const perRow = cat ? 4 : Math.min(n, 8);
        robots.forEach((l, i) => addRobot(l, ((i % perRow) - (Math.min(perRow, n) - 1) / 2) * gap, z + Math.floor(i / perRow) * 4, false, i));
        maxW = Math.max(maxW, Math.min(perRow, n) * gap);
        const rows = Math.ceil(n / perRow);
        if (!cat) sectionLabel(s, z);
        z += rows * 4 + 1;
        continue;
      }
      const ids = idsOf(s, packOnly);
      if (!ids.length) continue;
      const big = s === 'frame' || s === 'shell';
      const zoom = cat && !big ? (s === 'barrel' || s === 'mechanism' ? 1.5 : 2) : 1;
      const gap = (big ? 3.0 : s === 'barrel' ? 1.7 : 1.5) * zoom;
      const perRow = cat ? (big ? 4 : 5) : big ? 8 : 15;
      ids.forEach((id, i) => {
        const row = Math.floor(i / perRow);
        const inRow = Math.min(perRow, ids.length - row * perRow);
        addPart(id, ((i % perRow) - (inRow - 1) / 2) * gap, z + row * (gap + 0.4), zoom);
      });
      maxW = Math.max(maxW, Math.min(perRow, ids.length) * gap);
      if (!cat) sectionLabel(s, z);
      z += Math.ceil(ids.length / perRow) * (gap + 0.4) + 0.6;
    }
    extent = { w: maxW, d: z, h: 2, cy: 0.6 };
  }

  function sectionLabel(s: string, z: number): void {
    const el = label(CAT_LABEL[s] ?? s, true);
    el.style.color = '#ffc860';
    items.push({ label: s, spin: new THREE.Group(), anim: null, el, anchor: new THREE.Vector3(-extentGuess() - 0.8, 0, z) });
  }
  function extentGuess(): number {
    return 11.5;
  }

  // floor
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), new THREE.MeshStandardMaterial({ color: 0x5b5f66, roughness: 0.95 }));
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);
  addStudioLights(scene, { shadows: true, span: Math.max(6, extent.w * 0.6, extent.d * 0.6) });

  // aim test scene: target + tracers (sim convention: robot at the origin facing +Z)
  const aimTarget = new THREE.Vector3(0, AIM_PIVOT_HEIGHT, aimDist ?? 0);
  const weaponAim: { yaw: number; pitch: number }[] = [];
  const sc0 = aimScene as AimScene | null;
  if (sc0 && aimDist !== null) {
    const sc = sc0;
    scene.fog = new THREE.Fog(0x4a4f58, 120, 260);
    const tgt = new THREE.Mesh(new THREE.SphereGeometry(Math.max(0.25, aimDist * 0.012), 20, 12), new THREE.MeshBasicMaterial({ color: 0xff3040 }));
    tgt.position.copy(aimTarget);
    scene.add(tgt);
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, AIM_PIVOT_HEIGHT), new THREE.MeshStandardMaterial({ color: 0x777777 }));
    post.position.set(0, AIM_PIVOT_HEIGHT / 2, aimDist);
    scene.add(post);
    const facing = aimDir(0, 0);
    const pt: [number, number, number] = [aimTarget.x, aimTarget.y, aimTarget.z];
    sc.l.weapons.forEach((w, i) => {
      if (!w) return;
      const d = convergeDir(facing, muzzleOffset(i), pt);
      weaponAim[i] = { yaw: Math.atan2(d[0], d[2]), pitch: Math.asin(Math.max(-1, Math.min(1, d[1]))) };
      const n = sc.model.muzzleCount?.(i) ?? 1;
      const row: THREE.Mesh[] = [];
      for (let j = 0; j < n; j++) {
        const m = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 1, 6), new THREE.MeshBasicMaterial({ color: j ? 0x7fffd0 : 0xffe060 }));
        scene.add(m);
        row.push(m);
      }
      sc.tracers[i] = row;
      void twinMuzzleOffset;
    });
  }
  const updateTracers = (): void => {
    if (!aimScene) return;
    const a = new THREE.Vector3();
    aimScene.tracers.forEach((row, i) =>
      row?.forEach((m, j) => {
        aimScene!.model.muzzleWorld(i, a, j);
        const len = a.distanceTo(aimTarget);
        m.position.copy(a).lerp(aimTarget, 0.5);
        m.scale.set(1, len, 1);
        m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), aimTarget.clone().sub(a).normalize());
      }),
    );
  };

  // camera framing
  const yaw0 = fixedAngle ?? 0.5;
  const frame = (): void => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    const single = partId || robotIdx !== null;
    const tgt = new THREE.Vector3(0, extent.cy, single ? 0 : extent.d / 2 - 0.8);
    const fov = THREE.MathUtils.degToRad(camera.fov);
    const fit = Math.max(extent.w / camera.aspect, extent.d * 0.75, extent.h) / 2 / Math.tan(fov / 2);
    const dist = partId ? fit * 1.15 + 0.25 : single ? fit * 1.25 + 1 : fit * 1.02 + 2;
    const pitch = single ? 0.28 : 0.85;
    const yaw = single ? (fixedAngle ?? 0.6) : 0;
    camera.position.set(tgt.x + Math.sin(yaw) * Math.cos(pitch) * dist, tgt.y + Math.sin(pitch) * dist, tgt.z + Math.cos(yaw) * Math.cos(pitch) * dist);
    camera.lookAt(tgt);
    if (aimScene && view === 'top') {
      // straight down, forward (+Z) up the screen, framing the robot and the first metres
      const ahead = Math.min(aimDist ?? 5, 6);
      camera.up.set(0, 0, 1);
      camera.position.set(0, 11 + ahead * 1.1, ahead * 0.4);
      camera.lookAt(0, 0, ahead * 0.4);
    } else if (aimScene && view === 'game') {
      // roughly the battle camera: behind and above, looking down the aim line
      camera.up.set(0, 1, 0);
      camera.position.set(0.5, 4.6, -6.6);
      camera.lookAt(0, 1.4, 9);
    }
  };
  frame();
  window.addEventListener('resize', () => {
    renderer.setSize(window.innerWidth, window.innerHeight);
    frame();
  });

  let t = 0;
  let last = performance.now();
  let frames = 0;
  let fireT = 0;
  const v = new THREE.Vector3();
  const tick = (): void => {
    const now = performance.now();
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    t += dt;
    tickRobotMaterials(dt);
    fireT += dt;
    const shoot = fire && fireT > 0.35;
    if (shoot) fireT = 0;
    for (const it of items) {
      if (!still) it.spin.rotation.y = t * 0.45 + yaw0;
      else if (!(partId || robotIdx !== null)) it.spin.rotation.y = yaw0;
      const input = { time: t, dt, speed: walk, localVel: [0, walk] as [number, number], grounded: true, firing: shoot, spin: 0, turnRate: 0 };
      it.anim?.(input);
      if (it.model) {
        if (aimScene && it.model === aimScene.model) it.model.setPose({ chassisYaw: 0, upperYaw: 0, aimPitch: 0, aimYaw: 0, weaponAim });
        else it.model.setPose({ chassisYaw: 0, upperYaw: 0, aimPitch: 0, aimYaw: Math.sin(t * 0.7) * 0.4 });
        it.model.animate(input);
        if (shoot) for (let i = 0; i < 4; i++) it.model.fire?.(i);
      }
      if (shoot) it.view?.fire?.();
    }
    for (const it of items) {
      v.copy(it.anchor).project(camera);
      it.el.style.left = `${(v.x * 0.5 + 0.5) * window.innerWidth}px`;
      it.el.style.top = `${(-v.y * 0.5 + 0.5) * window.innerHeight}px`;
      it.el.style.display = v.z < 1 ? '' : 'none';
    }
    updateTracers();
    renderer.render(scene, camera);
    frames++;
    if (frames === 3) {
      window.__gallery = {
        ready: true,
        stats: { drawCalls: renderer.info.render.calls, triangles: renderer.info.render.triangles, programs: renderer.info.programs?.length ?? 0 },
        tris,
      };
    }
    requestAnimationFrame(tick);
  };
  // automation panes can throttle rAF: a timer keeps the first frames coming
  const kick = setInterval(() => {
    if (frames > 3) clearInterval(kick);
    else tick();
  }, 120);
  requestAnimationFrame(tick);
  void getShell;
}

function pedestal(holder: THREE.Group, r: number): void {
  const g = new THREE.CylinderGeometry(r, r * 1.04, 0.05, 40);
  const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0x3a3e45, roughness: 0.7, metalness: 0.1 }));
  m.position.y = 0.025;
  m.receiveShadow = true;
  holder.add(m);
}

function setDamage(m: THREE.Mesh, level: number): void {
  m.material = withDamage(m.material as THREE.Material, level);
}
