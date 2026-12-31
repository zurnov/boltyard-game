// Non-robot asset shots for the asset audit (research/asset-audit.md) and the device polish:
// every world asset class rendered by the real battle renderer (Foundry `foundry2`, High, frozen match),
// set out in a row beside the player's robot for scale, from fixed angles, plus game-camera
// frames at 10 m and 30 m (silhouette test). Same angles every run, so before/after compare.
//
// Usage: node scripts/asset-shots.mjs --out=shots/assets/after [--only=devices,turrets,...]
//   classes: turrets (close-ups + states), devices (every deployable), pickups, objectives,
//            traversal (jump pad, lift), props (crates / drums / stacks per theme + registry kinds),
//            projectiles (effects bench: lob / volley / fizz shells in flight), match (game camera)
// Starts its own Vite server on a free port (never 5173). Saves PNGs and cost.json (draw calls /
// triangles of the device scene) into --out.
import { chromium } from 'playwright-core';
import { gpuArgs } from './chrome-gpu.ts';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const args = Object.fromEntries(process.argv.slice(2).map((a) => { const [k, v] = a.replace(/^--/, '').split('='); return [k, v ?? '1']; }));
const out = resolve(args.out ?? 'shots/assets/after');
const only = args.only ? new Set(args.only.split(',')) : null;
const want = (c) => !only || only.has(c);
mkdirSync(out, { recursive: true });
const W = 1280;
const H = 800;

/**
 * In the page: set out a stage in front of the player's robot. Hides the HUD and every other
 * robot, returns the stage frame (origin on the floor, forward / right unit vectors).
 */
const STAGE = () => {
  const g = window.__game.game;
  const w = window.__game.world;
  const me = w.getRobot(g.localId);
  g.timeScale = 0;
  const hud = document.querySelector('.ui-layer');
  if (hud) hud.style.visibility = 'hidden';
  for (const [id, v] of g.robotViews) v.root.visible = id === g.localId;
  const yaw = me.upperYaw;
  const f = [Math.sin(yaw), 0, Math.cos(yaw)];
  const rgt = [-f[2], 0, f[0]];
  // the spot near the spawn whose 14 m × 12 m patch (x −7…7, z −2…10) is the most plain floor at
  // one height: fewest samples on a prop, a hazard / slow liquid or a step
  const prims = w.map.primitives.filter((p) => p.hazard || p.slow || /molten|water|coolant|slush|sand/.test(p.kind ?? ''));
  const props = (w.map.props ?? []).map((p) => p.pos);
  // score = samples that are not plain floor at the patch's height (a prop, a liquid, a step)
  const score = (ox, oz) => {
    const h0 = w.physics.raycast([ox, me.pos[1] + 2.5, oz], [0, -1, 0], 5, 0x0001);
    if (!h0) return Infinity;
    const y0 = h0.point[1];
    let bad = 0;
    for (let x = -7; x <= 7; x += 1) for (let z = -2; z <= 10; z += 1) {
      const px = ox + rgt[0] * x + f[0] * z;
      const pz = oz + rgt[2] * x + f[2] * z;
      const h = w.physics.raycast([px, y0 + 2.5, pz], [0, -1, 0], 5, 0x0001);
      if (!h || Math.abs(h.point[1] - y0) > 0.08) bad++;
      else if (props.some((q) => Math.hypot(q[0] - px, q[2] - pz) < 1.2)) bad++;
      else if (prims.some((p) => Math.abs(px - p.pos[0]) < p.size[0] / 2 + 0.6 && Math.abs(pz - p.pos[2]) < p.size[2] / 2 + 0.6 && Math.abs(y0 - p.pos[1]) < 2)) bad++;
    }
    return bad;
  };
  let best = null;
  let bestScore = Infinity;
  for (let rad = 0; rad <= 40; rad += 2)
    for (let a = 0; a < (rad ? 24 : 1); a++) {
      const ox = me.pos[0] + Math.cos((a / 24) * Math.PI * 2) * rad;
      const oz = me.pos[2] + Math.sin((a / 24) * Math.PI * 2) * rad;
      const sc = score(ox, oz) + rad * 0.05;
      if (sc < bestScore) {
        bestScore = sc;
        const h = w.physics.raycast([ox, me.pos[1] + 2.5, oz], [0, -1, 0], 5, 0x0001);
        best = [ox, h.point[1], oz];
      }
    }
  const why = { score: bestScore };
  best ??= [me.pos[0] + f[0] * 7, me.pos[1], me.pos[2] + f[2] * 7];
  window.__stage = { o: best, f, r: rgt, yaw, why, me: me.pos.slice() };
  // the player's robot stands on the stage for scale (left of the row, facing the camera side)
  const rp = [best[0] + rgt[0] * -5.6 + f[0] * 3.2, best[1], best[2] + rgt[2] * -5.6 + f[2] * 3.2];
  const ry = yaw + Math.PI - 0.5;
  for (const ps of new Set([g.driver.prevPose?.(me.id), g.driver.curPose?.(me.id)])) if (ps) { ps.pos = rp.slice(); ps.chassisYaw = ry; ps.upperYaw = ry; ps.aimPitch = 0; }
  me.pos = rp.slice();
  me.chassisYaw = ry;
  me.upperYaw = ry;
  me.aimYaw = ry;
  me.aimPitch = 0;
  return window.__stage;
};

/** In the page: point the battle camera from a stage-relative spot at a stage-relative target and grab the canvas. */
const GRAB = ([eye, look, fov]) => {
  const g = window.__game.game;
  const s = window.__stage;
  const at = (p) => [s.o[0] + s.r[0] * p[0] + s.f[0] * p[2], s.o[1] + p[1], s.o[2] + s.r[2] * p[0] + s.f[2] * p[2]];
  const cam = g.renderer.camera;
  const e = at(eye);
  const l = at(look);
  cam.fov = fov ?? 40;
  cam.updateProjectionMatrix();
  cam.position.set(e[0], e[1], e[2]);
  cam.lookAt(l[0], l[1], l[2]);
  cam.updateMatrixWorld();
  // device detail levels follow the camera each game frame; the game is frozen, so set them from
  // this shot's eye (objectives pick theirs while drawing)
  for (const v of g.worldView?.entities?.devices?.values() ?? []) v.setDistance?.(cam.position.distanceTo(v.root.getWorldPosition(v.root.position.clone())));
  g.renderer.render();
  return g.renderer.renderer.domElement.toDataURL('image/png');
};

/** In the page: remove every device and every staged mesh. */
const CLEAR = () => {
  const w = window.__game.world;
  w.devices.length = 0;
  for (const o of window.__staged ?? []) o.parent?.remove(o);
  window.__staged = [];
};

/**
 * In the page: place devices on the stage. Each spec: { id, team, x, z, yaw (deg, 0 = facing the
 * camera side), age, hpFrac, target: 'enemy' | null }. 'enemy' parks an enemy robot at (tx, tz)
 * and points the turret at it the way the sim does (yaw toward the body centre).
 */
const DEVICES = async (specs) => {
  const g = window.__game.game;
  const w = window.__game.world;
  const s = window.__stage;
  const cat = await import('/src/shared/catalog/index.ts');
  const at = (x, z) => [s.o[0] + s.r[0] * x + s.f[0] * z, s.o[1], s.o[2] + s.r[2] * x + s.f[2] * z];
  for (const sp of specs) {
    const def = cat.getDevice(sp.id);
    const p = def.params;
    const pos = at(sp.x, sp.z);
    const owner = w.robots.find((r) => r.team === sp.team) ?? w.getRobot(g.localId);
    const hp = (p.hp ?? 100) * 3;
    const e = { id: w.newEntityId(), deviceId: sp.id, ownerId: owner.id, team: sp.team, pos, yaw: s.yaw + Math.PI + ((sp.yaw ?? 0) * Math.PI) / 180, hp: hp * (sp.hpFrac ?? 1), maxHp: hp, age: sp.age ?? 5, ttl: p.duration ?? null, data: {} };
    if (p.kind === 'turret') e.data = { cooldown: 0, target: -1, active: (sp.age ?? 5) >= p.activationDelay };
    if (p.kind === 'mine') e.data = { armed: (sp.age ?? 5) >= p.armTime, buried: (sp.age ?? 5) >= p.armTime };
    if (p.kind === 'bulkhead') e.data = { width: p.width, height: p.height };
    if (sp.target) {
      const foe = w.robots.find((r) => r.team !== sp.team && r.id !== g.localId);
      const tp = at(sp.tx, sp.tz);
      tp[1] += sp.ty ?? 0;
      foe.pos = tp.slice();
      for (const ps of new Set([g.driver.prevPose?.(foe.id), g.driver.curPose?.(foe.id)])) if (ps) ps.pos = tp.slice();
      const v = g.robotViews.get(foe.id);
      if (v) v.root.visible = true;
      e.data.target = foe.id;
      const c = w.moduleBox(foe, 'body').center;
      e.yaw = Math.atan2(c[0] - pos[0], c[2] - pos[2]);
    }
    w.devices.push(e);
  }
  // one game frame so the views are built and posed (time is frozen)
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
};

/** In the page: build world-object meshes with the game's own builders and set them on the stage. */
const OBJECTS = async (specs) => {
  const s = window.__stage;
  const g = window.__game.game;
  const ob = await import('/src/client/render/world/objects.ts');
  const reg = await import('/src/client/render/world/scenery/registry.ts');
  const root = g.worldView.root;
  window.__staged ??= [];
  for (const sp of specs) {
    let o;
    if (sp.kind === 'pickup') {
      o = ob.buildPickupBase().root;
      const it = ob.buildPickupItem(sp.arg);
      it.position.y = 1.15;
      o.add(it);
    } else if (sp.kind === 'battery') o = ob.buildBattery(sp.arg);
    else if (sp.kind === 'stand') o = ob.buildBatteryStand(sp.arg);
    else if (sp.kind === 'bomb') o = ob.buildBomb(sp.arg);
    else if (sp.kind === 'bombTarget') o = ob.buildBombTarget(sp.arg).root;
    else if (sp.kind === 'pad') o = ob.buildJumpPad(1.6, '#ffb02e').root;
    else if (sp.kind === 'lift') o = ob.buildElevator([3, 0.3, 3], 'foundry', 7).root;
    else if (sp.kind === 'prop') o = ob.buildProp(sp.arg, sp.size, !!sp.explode, sp.theme, sp.seed ?? 3).root;
    else if (sp.kind === 'scenery') {
      const v = reg.sceneryVisual(sp.arg, sp.h ?? 0);
      // the page's own three.js classes, taken from objects already in the scene
      let MeshC = null;
      root.traverse((x) => { if (!MeshC && x.isMesh && !x.isInstancedMesh && !x.isSkinnedMesh) MeshC = x.constructor; });
      o = new root.constructor();
      for (const part of v.tpl.parts) o.add(new MeshC(part.geo, part.mat));
      o.scale.setScalar(v.scale);
    }
    if (!o) continue;
    o.position.set(s.o[0] + s.r[0] * sp.x + s.f[0] * sp.z, s.o[1] + (sp.y ?? 0), s.o[2] + s.r[2] * sp.x + s.f[2] * sp.z);
    o.rotation.y = s.yaw + Math.PI + ((sp.yaw ?? 0) * Math.PI) / 180;
    root.add(o);
    window.__staged.push(o);
  }
};

/** In the page: draw calls / triangles of one frame (main pass and every sun shadow map re-rendered). */
const COST = () => {
  const g = window.__game.game;
  const R = g.renderer;
  const r = R.renderer;
  const scene = R.activeScene;
  const shadowCams = new Set();
  scene.traverse((o) => { if (o.isLight && o.castShadow && o.shadow) shadowCams.add(o.shadow.camera); });
  const c = { mainCalls: 0, mainTris: 0, shadowCalls: 0, shadowTris: 0 };
  const orig = r.renderBufferDirect;
  r.renderBufferDirect = function (cam, sc, geometry, material, object, group) {
    let n = geometry.index ? geometry.index.count : geometry.attributes.position?.count ?? 0;
    if (geometry.drawRange.count !== Infinity) n = Math.min(n, geometry.drawRange.count);
    if (group) n = Math.min(n, group.count);
    const tris = object.isPoints || object.isLine ? 0 : Math.floor(n / 3) * (object.isInstancedMesh ? object.count : 1);
    const pass = shadowCams.has(cam) ? 'shadow' : sc && sc.isScene ? 'main' : 'post';
    if (pass !== 'post') {
      c[`${pass}Calls`]++;
      c[`${pass}Tris`] += tris;
    }
    return orig.apply(this, arguments);
  };
  try {
    R.sunShadows?.invalidate?.();
    R.render();
  } finally {
    r.renderBufferDirect = orig;
  }
  return { ...c, devices: window.__game.world.devices.length };
};

/** In the page: meshes (≈ draw calls when not merged) and triangles of each world-object builder and device view. */
const COUNTS = async () => {
  const g = window.__game.game;
  const w = window.__game.world;
  const ob = await import('/src/client/render/world/objects.ts');
  const count = (root) => {
    let meshes = 0, tris = 0, shadow = 0;
    root.traverse((o) => {
      if ((!o.isMesh && !o.isSprite) || !o.visible) return;
      meshes++;
      if (o.castShadow) shadow++;
      const geo = o.geometry;
      const n = geo.index ? geo.index.count : geo.attributes.position.count;
      tris += Math.floor(n / 3);
    });
    return { meshes, shadowCasters: shadow, tris };
  };
  const res = {};
  for (const k of ['energy', 'repair', 'ammo', 'speed']) res[`pickup-${k}`] = count(ob.buildPickupItem(k));
  res['pickup-base'] = count(ob.buildPickupBase().root);
  res['battery'] = count(ob.buildBattery('red'));
  res['battery-stand'] = count(ob.buildBatteryStand('red'));
  res['bomb'] = count(ob.buildBomb('red'));
  res['bomb-target'] = count(ob.buildBombTarget('red').root);
  res['jump-pad'] = count(ob.buildJumpPad(1.6, '#ffb02e').root);
  res['lift'] = count(ob.buildElevator([3, 0.3, 3], 'foundry', 7).root);
  for (const [k, size, ex] of [['crate', [1.2, 1.2, 1.2]], ['barrel', [0.9, 1.3, 0.9]], ['barrel', [0.9, 1.3, 0.9], true], ['stack', [2, 1.8, 1.6]], ['sleeper', [2.4, 0.5, 1]]]) res[`prop-${k}${ex ? '-explosive' : ''}`] = count(ob.buildProp(k, size, !!ex, 'foundry', 3).root);
  // device views as the game builds them (the live entity views of the staged devices)
  const ent = g.worldView.entities;
  for (const [id, v] of ent.devices ?? []) {
    const e = w.devices.find((d) => d.id === id);
    if (e && !res[`device-${e.deviceId}`]) res[`device-${e.deviceId}`] = count(v.root);
  }
  return res;
};

async function save(page, name, view) {
  const data = await page.evaluate(GRAB, view);
  writeFileSync(`${out}/${name}.png`, Buffer.from(data.split(',')[1], 'base64'));
  console.log('  ', name);
}

// stage-relative camera spots: [eye, look, fov]; x right, z away from the robot, y up
const SHEET = [[-1.5, 4.2, -6.5], [0, 0.8, 2.5], 42];
const SHEET_HIGH = [[5, 7.5, -5.5], [0, 0.4, 3], 40];

const { createServer } = await import('vite');
const server = await createServer({ server: { port: 0, strictPort: false, hmr: false, watch: null }, logLevel: 'warn' });
await server.listen();
const base = server.resolvedUrls?.local?.[0] ?? `http://localhost:${server.config.server.port}/`;
if (/:5173\//.test(base)) throw new Error('never port 5173');
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: [...gpuArgs(), '--enable-gpu', '--ignore-gpu-blocklist'] });
const errors = [];
try {
  const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 2 });
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text().slice(0, 300)));
  await page.goto(new URL(`/?quick=1&autoplay=1&seed=5&mode=tdm&map=${args.map ?? "foundry2"}&teamSize=5&quality=high&dynres=0`, base).href);
  await page.waitForFunction(() => window.__game?.world && window.__game.state === 'match' && window.__game.world.mode.phase === 'active', null, { timeout: 120000, polling: 250 });
  console.log('stage', JSON.stringify(await page.evaluate(STAGE)));
  if (args.only === 'none') process.exit(0);
  await page.waitForTimeout(300);

  if (want('turrets')) {
    // the three turrets active, aiming at an enemy off to the right on the camera's side
    await page.evaluate(CLEAR);
    await page.evaluate(DEVICES, [
      { id: 'pal', team: 'red', x: -3, z: 1, target: 'enemy', tx: 9, tz: -4 },
      { id: 'torch', team: 'red', x: 0, z: 1, target: 'enemy', tx: 9, tz: -4 },
      { id: 'lob', team: 'red', x: 3, z: 1, target: 'enemy', tx: 9, tz: -4 },
    ]);
    await save(page, 'turrets-sheet', SHEET);
    await save(page, 'turrets-sheet-high', SHEET_HIGH);
    for (const [i, id] of ['pal', 'torch', 'lob'].entries()) {
      const x = -3 + i * 3;
      await save(page, `turret-${id}-front`, [[x - 1.2, 1.6, -2.4], [x, 0.95, 1], 38]);
      await save(page, `turret-${id}-side`, [[x + 2.6, 1.5, 1.2], [x, 0.95, 1], 38]);
      await save(page, `turret-${id}-back`, [[x + 1.4, 2.0, 3.6], [x, 0.9, 1], 38]);
      await save(page, `turret-${id}-three`, [[x + 2.2, 1.9, -2.6], [x, 0.85, 1], 40]);
    }
    // team colours and states: blue team, mid-deploy, damaged
    await page.evaluate(CLEAR);
    await page.evaluate(DEVICES, [
      { id: 'pal', team: 'blue', x: -3, z: 1, target: 'enemy', tx: -8, tz: 6 },
      { id: 'pal', team: 'red', x: 0, z: 1, age: 0.6 },
      { id: 'lob', team: 'red', x: 3, z: 1, age: 0.6 },
    ]);
    await save(page, 'turrets-states-blue-deploy', SHEET);
    await page.evaluate(CLEAR);
    await page.evaluate(DEVICES, [
      { id: 'pal', team: 'red', x: -3, z: 1, hpFrac: 0.6 },
      { id: 'torch', team: 'red', x: 0, z: 1, hpFrac: 0.35 },
      { id: 'lob', team: 'red', x: 3, z: 1, hpFrac: 0.15 },
    ]);
    await save(page, 'turrets-states-damaged', SHEET);
  }

  if (want('live')) {
    // a running match: the three turrets beside an enemy bot, time on for a moment, then frozen
    // mid-burst (tracers, flame and rockets in flight) to see where the shots leave the guns
    await page.evaluate(CLEAR);
    await page.evaluate(DEVICES, [
      { id: 'pal', team: 'red', x: -3, z: 1, target: 'enemy', tx: 3, tz: 9 },
      { id: 'torch', team: 'red', x: 1.5, z: 5, target: 'enemy', tx: 3, tz: 9 },
      { id: 'lob', team: 'red', x: 4, z: -1, target: 'enemy', tx: 3, tz: 9 },
    ]);
    for (const [i, ms] of [[0, 450], [1, 250], [2, 900]]) {
      await page.evaluate(async (ms) => {
        const g = window.__game.game;
        g.timeScale = 1;
        await new Promise((r) => setTimeout(r, ms));
        g.timeScale = 0;
      }, ms);
      await save(page, `live-${i}`, [[-5.5, 3.2, -4.5], [1, 1, 5], 50]);
    }
  }

  if (want('devices')) {
    await page.evaluate(CLEAR);
    await page.evaluate(DEVICES, [
      { id: 'mine', team: 'red', x: -4.5, z: -1, age: 0.4 },
      { id: 'drainmine', team: 'red', x: -3, z: -1, age: 0.4 },
      { id: 'tarmine', team: 'red', x: -1.5, z: -1, age: 0.4 },
      { id: 'mine', team: 'red', x: -4.5, z: 0.5, age: 5 },
      { id: 'pal', team: 'red', x: 0.5, z: 0 },
      { id: 'torch', team: 'blue', x: 2.2, z: 0 },
      { id: 'lob', team: 'red', x: 3.9, z: 0 },
      { id: 'bulkhead', team: 'blue', x: 0, z: 5, age: 2 },
    ]);
    await save(page, 'devices-sheet', SHEET);
    await save(page, 'devices-sheet-high', SHEET_HIGH);
    await save(page, 'mines-close', [[-2.6, 2.3, -3.2], [-3, 0.1, -0.3], 38]);
    await save(page, 'bulkhead-close', [[-3.5, 2.2, 0.5], [0, 1.4, 5], 44]);
  }

  if (want('pickups')) {
    await page.evaluate(CLEAR);
    await page.evaluate(OBJECTS, ['energy', 'repair', 'ammo', 'speed'].map((k, i) => ({ kind: 'pickup', arg: k, x: -3.6 + i * 2.4, z: 1 })));
    await save(page, 'pickups-sheet', SHEET);
    await save(page, 'pickups-close', [[-1.2, 1.9, -2.5], [-1.2, 1, 1], 44]);
  }

  if (want('objectives')) {
    await page.evaluate(CLEAR);
    await page.evaluate(OBJECTS, [
      { kind: 'stand', arg: 'red', x: -4, z: 2 },
      { kind: 'battery', arg: 'red', x: -4, z: 2, y: 1.55 },
      { kind: 'battery', arg: 'blue', x: -1.2, z: 0, y: 0.9 },
      { kind: 'bomb', arg: 'red', x: 1, z: 0, y: 1 },
      { kind: 'bombTarget', arg: 'blue', x: 4.5, z: 3 },
    ]);
    await save(page, 'objectives-sheet', [[-1.5, 5, -8], [0, 0.8, 2.5], 44]);
  }

  if (want('traversal')) {
    await page.evaluate(CLEAR);
    await page.evaluate(OBJECTS, [{ kind: 'pad', x: -3, z: 1.5 }, { kind: 'lift', x: 3, z: 1.5 }]);
    await save(page, 'traversal-sheet', SHEET);
  }

  if (want('props')) {
    await page.evaluate(CLEAR);
    const themes = ['foundry', 'drydock', 'frostworks', 'gulch'];
    const specs = [];
    themes.forEach((t, row) => {
      specs.push({ kind: 'prop', arg: 'crate', size: [1.2, 1.2, 1.2], theme: t, x: -4.5, z: row * 3 });
      specs.push({ kind: 'prop', arg: 'barrel', size: [0.9, 1.3, 0.9], theme: t, x: -2.5, z: row * 3 });
      specs.push({ kind: 'prop', arg: 'barrel', size: [0.9, 1.3, 0.9], theme: t, x: -1, z: row * 3, explode: true });
      specs.push({ kind: 'prop', arg: 'stack', size: [2, 1.8, 1.6], theme: t, x: 1.2, z: row * 3 });
      specs.push({ kind: 'prop', arg: 'sleeper', size: [2.4, 0.5, 1], theme: t, x: 4, z: row * 3 });
    });
    await page.evaluate(OBJECTS, specs);
    await save(page, 'props-sheet', [[-2, 7, -7.5], [0, 0.5, 4.5], 46]);
  }

  if (want('match')) {
    // game-camera frames: ten devices around the robot, seen from behind it at 10 m and 30 m
    await page.evaluate(CLEAR);
    const ten = [
      { id: 'pal', team: 'red', x: -3, z: 2 }, { id: 'torch', team: 'red', x: 0, z: 3 }, { id: 'lob', team: 'red', x: 3, z: 2 },
      { id: 'pal', team: 'blue', x: -6, z: 9 }, { id: 'lob', team: 'blue', x: 5, z: 10 },
      { id: 'mine', team: 'red', x: -1.5, z: 0, age: 0.5 }, { id: 'drainmine', team: 'red', x: 1.5, z: 0, age: 0.5 }, { id: 'tarmine', team: 'blue', x: -4, z: 6, age: 0.5 },
      { id: 'bulkhead', team: 'blue', x: 0, z: 12, age: 2 }, { id: 'torch', team: 'blue', x: 2.5, z: 7 },
    ];
    await page.evaluate(DEVICES, ten);
    await save(page, 'match-10m', [[0.6, 4.2, -10], [0, 1, 4], 60]);
    await save(page, 'match-30m', [[1.5, 7.5, -28], [0, 1, 5], 60]);
    const counts = await page.evaluate(COUNTS);
    writeFileSync(`${out}/counts.json`, JSON.stringify(counts, null, 1));
    for (const [k, v] of Object.entries(counts)) console.log(`   ${k}: ${v.meshes} meshes, ${v.shadowCasters} casters, ${v.tris} tris`);
    // cost of the ten devices: the same 10 m frame with and without them (difference = devices)
    await page.evaluate(GRAB, [[0.6, 4.2, -10], [0, 1, 4], 60]);
    const withDev = await page.evaluate(COST);
    await page.evaluate(CLEAR);
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    await page.evaluate(GRAB, [[0.6, 4.2, -10], [0, 1, 4], 60]);
    const without = await page.evaluate(COST);
    const cost = { withDevices: withDev, withoutDevices: without, devices: {} };
    for (const k of ['mainCalls', 'mainTris', 'shadowCalls', 'shadowTris']) cost.devices[k] = withDev[k] - without[k];
    writeFileSync(`${out}/cost.json`, JSON.stringify(cost, null, 1));
    console.log('   ten devices cost (10 m frame, all shadow maps re-rendered):', JSON.stringify(cost.devices));
  }
  await page.close();

  if (want('projectiles')) {
    const p2 = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 2 });
    await p2.goto(new URL('/src/client/render/vfx/bench.html', base).href);
    await p2.waitForFunction(() => window.__fxBench?.ready, null, { timeout: 60000 });
    const scenes = await p2.evaluate(() => window.__fxBench.scenes());
    for (const sc of scenes.filter((x) => /lob|volley|fizz|haymaker|needle|rocket|turret|pal|torch/i.test(x.name))) {
      await p2.evaluate((n) => window.__fxBench.play(n), sc.name);
      await p2.waitForTimeout(Math.round((sc.at ?? 0.5) * 1000));
      await p2.screenshot({ path: `${out}/projectile-${sc.name.replace(/[^a-z0-9]+/gi, '-')}.png` });
      console.log('   projectile', sc.name);
    }
    await p2.close();
  }
} finally {
  await browser.close();
  await server.close();
}
if (errors.length) console.log('page errors:', errors.slice(0, 8).join(' | '));
console.log('saved to', out);
