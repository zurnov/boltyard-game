// Screenshot module for scripts/shots.mjs (A2: world art). Contract:
//   export default async ({ browser, base, out }) => void
// Saves into <out>/:
//   map-<id>-<view>.png       every registered map from fixed vantage points (canvas only):
//                             overview, base-red, base-blue, mid (robot eye level), hazard
//   map-<id>-play.png         a live autoplay frame with the HUD (third-person camera)
//   battle-<id>.png           mid-battle frame (5v5 autoplay, HUD on)
//   garage-<mode>.png         the garage stage in hub / workbench / results (with UI) and
//   garage-<mode>-canvas.png  the same without the DOM UI
//   quality-<level>.png       the same live Foundry battle frame at low / medium / high
//   perf.json                 render cost per quality level (forced GPU sync), Foundry 5v5 at 1920×1080,
//                             plus every combat map at Medium (maps.<id>)
//   spawn/<map>-<team>.png    first frame of a live match per team (Test Yard: red) at 1280×720 with
//                             the HUD, + spawn/spawn-test.json: match-start view test (boom, robot
//                             visible and solid, nothing see-through, no void) at every spawn
//   camera-test.json          aim / camera test per combat map (§2.4 aim model: aim invariance, first
//                             shots, walls / clipping, crosshair clear, stability) and every build
//   camera-worst-<id>.png     contact sheet of the 12 worst camera samples on that map
//   aim/<case>.png            the aim model at 1280×720 with the HUD (open, wall, pillars,
//                             steep aim, tallest / smallest build) + aim/poses.json
// Optional env: SHOTS_WORLD_ONLY=maps,battle,garage,perf,spawn,camera,aim  SHOTS_WORLD_MAPS=foundry2,gulch2
import { writeFileSync } from 'node:fs';
// the camera rig (pure TS, no imports: node strips its types)
const { CAMERA_RIGS } = await import('../../src/shared/cameraRig.ts');

const W = 1600;

/** Vite full-reloads the page when other agents edit files; retry a step a few times. */
async function retry(fn, n = 4) {
  for (let i = 0; ; i++) {
    try {
      return await fn();
    } catch (e) {
      if (i >= n - 1) throw e;
      await new Promise((r) => setTimeout(r, 1500));
    }
  }
}
const H = 900;

async function grabCanvas(page, path) {
  const data = await page.evaluate(() => {
    const g = window.__game.game;
    g.renderer.render();
    return g.renderer.renderer.domElement.toDataURL('image/png');
  });
  writeFileSync(path, Buffer.from(data.split(',')[1], 'base64'));
}

async function startMatch(page, base, { map, mode = 'tdm', quality = 'high', teamSize = 5, seed = 7 }) {
  await page.goto(new URL(`/?quick=1&autoplay=1&seed=${seed}&mode=${mode}&map=${map}&teamSize=${teamSize}&quality=${quality}`, base).href);
  await page.waitForFunction(() => window.__game?.world && window.__game.state === 'match', null, { timeout: 40000 });
  await page.waitForTimeout(400);
  // the first-match controls card (G) would cover the frame
  await page.getByText('GOT IT', { exact: false }).first().click({ timeout: 1500 }).catch(() => {});
}

/** Vantage points derived from the map data (never hard-coded per map). */
const VIEWS = `(view) => {
  const g = window.__game.game; const w = window.__game.world; const m = w.map; const b = m.bounds;
  const cx = (b.minX + b.maxX) / 2, cz = (b.minZ + b.maxZ) / 2, Wd = b.maxX - b.minX, D = b.maxZ - b.minZ;
  const red = m.bases.red, blue = m.bases.blue;
  const ax = blue[0] - red[0], az = blue[2] - red[2]; const al = Math.hypot(ax, az) || 1;
  const ux = ax / al, uz = az / al; // red -> blue
  const cam = g.renderer.camera;
  let pos, look;
  if (view === 'overview') { pos = [cx - uz * D * 0.95 - ux * Wd * 0.25, Math.max(Wd, D) * 0.55, cz + ux * D * 0.95 - uz * Wd * 0.25]; look = [cx, 0, cz]; }
  else if (view === 'base-red') { pos = [red[0] + ux * 15 - uz * 8, red[1] + 6, red[2] + uz * 15 + ux * 8]; look = [red[0] - ux * 2, red[1] + 1, red[2] - uz * 2]; }
  else if (view === 'base-blue') { pos = [blue[0] - ux * 15 + uz * 8, blue[1] + 6, blue[2] - uz * 15 - ux * 8]; look = [blue[0] + ux * 2, blue[1] + 1, blue[2] + uz * 2]; }
  else if (view === 'mid') { pos = [cx - ux * Wd * 0.22 + uz * D * 0.12, 3.2, cz - uz * Wd * 0.22 - ux * D * 0.12]; look = [cx + ux * 20, 1.5, cz + uz * 20]; }
  else if (view === 'hazard') {
    const hz = m.primitives.find((p) => p.hazard || p.slow) ?? m.primitives[0];
    pos = [hz.pos[0] - uz * 9 - ux * 4, 5, hz.pos[2] + ux * 9 - uz * 4]; look = [hz.pos[0], 0.3, hz.pos[2]];
  }
  else if (view === 'props') {
    // the prop with the most neighbours, seen from the arena centre side
    const ps = m.props ?? [];
    let best = ps[0], bn = -1;
    for (const p of ps) { const n = ps.filter((q) => Math.hypot(q.pos[0] - p.pos[0], q.pos[2] - p.pos[2]) < 7).length; if (n > bn) { bn = n; best = p; } }
    const p = best ? best.pos : [cx, 0, cz];
    let dx = cx - p[0], dz = cz - p[2]; const dl = Math.hypot(dx, dz) || 1; dx /= dl; dz /= dl;
    pos = [p[0] + dx * 4.2 - dz * 2.2, p[1] + 2.3, p[2] + dz * 4.2 + dx * 2.2]; look = [p[0], p[1] + 0.7, p[2]];
  }
  cam.fov = 60; cam.updateProjectionMatrix();
  cam.position.set(pos[0], pos[1], pos[2]); cam.lookAt(look[0], look[1], look[2]);
}`;

async function mapShots(browser, base, out, maps) {
  const page = await browser.newPage({ viewport: { width: W, height: H } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  for (const id of maps) {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        await oneMap(page, base, out, id);
        break;
      } catch (e) {
        // Vite may full-reload the page when other agents edit files; retry the map.
        if (attempt === 2) throw e;
        await page.waitForTimeout(1500);
      }
    }
  }
  await page.close();
  return errors;
}

async function oneMap(page, base, out, id) {
  {
    await startMatch(page, base, { map: id });
    // freeze and hide robots/HUD for clean set shots
    await page.evaluate(() => {
      window.__game.game.timeScale = 0;
      const hud = document.querySelector('.ui-layer');
      if (hud) hud.style.visibility = 'hidden';
    });
    // the game loop overwrites the camera every frame; set + render + read in one task
    for (const v of ['overview', 'base-red', 'base-blue', 'mid', 'hazard', 'props']) {
      const data = await page.evaluate(
        ([fn, view]) => {
          const g = window.__game.game;
          // advance animations a little so liquids / particles are mid-motion
          new Function(`return (${fn})`)()(view);
          g.renderer.render();
          return g.renderer.renderer.domElement.toDataURL('image/png');
        },
        [VIEWS, v],
      );
      writeFileSync(`${out}/map-${id}-${v}.png`, Buffer.from(data.split(',')[1], 'base64'));
    }
    await page.evaluate(() => {
      const hud = document.querySelector('.ui-layer');
      if (hud) hud.style.visibility = '';
      window.__game.game.timeScale = 1;
    });
    await page.waitForFunction(() => window.__game.world?.mode.phase === 'active' || window.__game.world?.mode.id === 'range', null, { timeout: 30000 }).catch(() => {});
    await page.waitForTimeout(2500);
    await page.screenshot({ path: `${out}/map-${id}-play.png` });
  }
}

async function battleShots(browser, base, out, maps) {
  const page = await browser.newPage({ viewport: { width: W, height: H } });
  for (const id of maps.filter((m) => m !== 'testyard')) {
    await retry(async () => {
      await startMatch(page, base, { map: id, seed: 3 });
      await page.evaluate(() => (window.__game.game.timeScale = 4));
      await page.waitForFunction(() => window.__game.world?.mode.phase === 'active' && window.__game.world.mode.timer < 280, null, { timeout: 60000 }).catch(() => {});
      await page.evaluate(() => (window.__game.game.timeScale = 1));
      await page.waitForTimeout(1500);
      await page.screenshot({ path: `${out}/battle-${id}.png` });
    });
  }
  await page.close();
}

const STARTER = {
  name: 'Patch',
  chassis: { frame: 'scoot', engine: 'stocker' },
  body: { shell: 'tin', batteries: ['cell'] },
  head: 'bucket',
  weapons: [{ mechanism: 'grip', barrels: ['rivet'] }, { mechanism: 'grip', barrels: ['rivet'] }],
  devices: ['mine', null],
};
const BIG = {
  name: 'Mangler',
  chassis: { frame: 'bulwark', engine: 'hauler' },
  body: { shell: 'fortress', batteries: ['tank', 'cell'] },
  head: 'periscope',
  weapons: [
    { mechanism: 'yoke', barrels: ['haymaker'] }, { mechanism: 'yoke', barrels: ['longshot'] },
    { mechanism: 'sling', barrels: ['slag'] }, { mechanism: 'yoke', barrels: ['haymaker'] },
  ],
  devices: ['pal', 'bulkhead'],
};
const MID = {
  name: 'Strider',
  chassis: { frame: 'strut', engine: 'stocker' },
  body: { shell: 'quad', batteries: ['cell', 'dynamo'] },
  head: 'lantern',
  weapons: [
    { mechanism: 'clamp', barrels: ['hammer'] }, { mechanism: 'clamp', barrels: ['volley'] },
    { mechanism: 'clamp', barrels: ['furnace'] }, { mechanism: 'brute', barrels: ['piercer'] },
  ],
  devices: ['ping', null],
};

async function garageShots(browser, base, out) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await garageOnce(browser, base, out);
    } catch (e) {
      if (attempt === 2) throw e;
    }
  }
}

async function garageOnce(browser, base, out) {
  const page = await browser.newPage({ viewport: { width: W, height: H } });
  await page.goto(new URL('/?quality=high&profile=rich', base).href);
  await page.waitForFunction(() => window.__game?.game, null, { timeout: 30000 });
  await page.waitForTimeout(1500);
  const step = async (name, fn, arg) => {
    await page.evaluate(fn, arg);
    await page.waitForTimeout(1200);
    await page.screenshot({ path: `${out}/garage-${name}.png` });
    await page.evaluate(() => {
      const ui = document.querySelector('.ui-layer');
      if (ui) ui.style.visibility = 'hidden';
    });
    await page.waitForTimeout(100);
    await grabCanvas(page, `${out}/garage-${name}-canvas.png`);
    await page.evaluate(() => {
      const ui = document.querySelector('.ui-layer');
      if (ui) ui.style.visibility = '';
    });
  };
  await step(
    'hub',
    (l) => {
      const s = window.__game.game.stage;
      s.setRobot(l);
      s.show('hub');
    },
    MID,
  );
  await step(
    'hub-big',
    (l) => {
      const s = window.__game.game.stage;
      s.setRobot(l);
      s.highlightSlot('weapon1');
      s.show('hub');
    },
    BIG,
  );
  await step('workbench', () => {
    const s = window.__game.game.stage;
    s.highlightSlot(null);
    s.setWorkbench({ housing: 'quad', insets: ['cell'], ghost: 'dynamo' });
    s.show('workbench');
  });
  await step('workbench-weapon', () => {
    const s = window.__game.game.stage;
    s.setWorkbench({ housing: 'yoke', insets: [], ghost: 'haymaker' });
    s.show('workbench');
  });
  await step(
    'results',
    ([a, b, c]) => {
      const s = window.__game.game.stage;
      s.setResults([
        { name: 'Patch', loadout: a, team: 'red', mvp: false },
        { name: 'Mangler', loadout: b, team: 'red', mvp: true },
        { name: 'Strider', loadout: c, team: 'red', mvp: false },
        { name: 'Patch II', loadout: a, team: 'red', mvp: false },
        { name: 'Strider II', loadout: c, team: 'red', mvp: false },
      ]);
      s.show('results');
    },
    [STARTER, BIG, MID],
  );
  await page.close().catch(() => {});
}

async function perf(browser, base, out, maps = ['foundry2']) {
  const result = {};
  for (const quality of ['low', 'medium', 'high']) result[quality] = await retry(() => perfOne(browser, base, quality, out));
  // every combat map at Medium, ten robots (the per-map budget check)
  result.maps = {};
  for (const id of maps.filter((m) => m !== 'testyard')) result.maps[id] = await retry(() => perfOne(browser, base, 'medium', out, id));
  writeFileSync(`${out}/perf.json`, JSON.stringify(result, null, 2));
  console.log('world perf', JSON.stringify(result));
}

async function perfOne(browser, base, quality, out, map = null) {
  {
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
    await startMatch(page, base, { map: map ?? 'foundry2', quality, seed: 5 });
    await page.evaluate(() => (window.__game.game.timeScale = 4));
    await page.waitForFunction(() => window.__game.world?.mode.phase === 'active', null, { timeout: 60000 }).catch(() => {});
    await page.evaluate(() => (window.__game.game.timeScale = 1));
    await page.waitForTimeout(1500);
    const res = await page.evaluate(async () => {
      const g = window.__game.game;
      const r = g.renderer;
      const gl = r.renderer.getContext();
      const times = [];
      for (let i = 0; i < 90; i++) {
        const t0 = performance.now();
        r.render();
        gl.finish();
        const px = new Uint8Array(4);
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
        times.push(performance.now() - t0);
        if (i % 10 === 0) await new Promise((res) => setTimeout(res, 0));
      }
      times.sort((a, b) => a - b);
      const mean = times.reduce((a, b) => a + b, 0) / times.length;
      // also observed rAF cadence over 3 s of normal play
      const frames = await new Promise((res) => {
        let n = 0;
        const t0 = performance.now();
        const tick = () => {
          n++;
          if (performance.now() - t0 < 3000) requestAnimationFrame(tick);
          else res(n / ((performance.now() - t0) / 1000));
        };
        requestAnimationFrame(tick);
      });
      return {
        renderMsMean: +mean.toFixed(2),
        renderMsP95: +times[Math.floor(times.length * 0.95)].toFixed(2),
        drawCalls: r.renderer.info.render.calls,
        triangles: r.renderer.info.render.triangles,
        rafFps: +frames.toFixed(1),
        size: [r.renderer.domElement.width, r.renderer.domElement.height],
        robots: window.__game.world.robots.length,
      };
    });
    if (!map) await page.screenshot({ path: `${out}/quality-${quality}.png` });
    await page.close();
    return res;
  }
}


// ------------------------------------------------------------------ aim / camera test (§2.4 aim model)
// Per combat map, ≥ 200 robot positions (spawns, pick-up spots, a 5 m grid over every walkable
// surface, 2.2 m off each wall, corners, beside every pillar, under platforms and the Gulch deck,
// on ramps, beside props) × 8 yaws × aim pitches −25°, −8°, 0°, +15°, plus the match-start cases.
// For each case the battle camera is settled on the pose and measured:
//  - aim invariance: the screen-centre ray (the real render camera) against the sim's aim line
//    from P0 (sim/weapons/common.ts aimOrigin / aimLineDir): offset at 10 / 30 / 60 m, and the
//    world point under the screen centre against the sim's aimPoint;
//  - first shot: each mounted gun's (spread-free) shot from its muzzle reaches the aimed point,
//    or the HUD's impact marker (sideFireState.impact) is shown within 1 m of where it lands;
//  - no view through walls (solid geometry between P0 and the camera), no camera inside or
//    within the near plane of geometry, no near-plane clip of the (unfaded) robot;
//  - crosshair clear: the robot's silhouette inside a 20 px circle at the centre of 1280×720
//    (counted only while the robot is drawn solid; with a shortened boom the self-fade applies);
//  - comfort: geometry closer than 1.5 m covering ≥ 15% of the frame.
const AIM_TEST = `async ({ mapId, sheet }) => {
  const g = window.__game.game; const w = window.__game.world; const m = w.map; const b = m.bounds;
  const P = window.__a2probe; const A = P.aim;
  const me = w.getRobot(g.localId);
  const view = g.robotViews.get(me.id);
  g.timeScale = 0;
  const hud = document.querySelector('.ui-layer'); if (hud) hud.style.visibility = 'hidden';
  const floorY = Math.min(...m.spawns.red.map((s) => s[1]), ...m.spawns.blue.map((s) => s[1]));
  const ray = (o, d, l) => P.ray(w, o, d, l);
  const ground = (x, z, from = floorY + 25) => { const h = ray([x, from, z], [0, -1, 0], 60); return h === null ? null : from - h; };
  const fits = (x, y, z) => {
    for (const hy of [0.6, 1.8]) for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      if (ray([x, y + hy, z], [Math.cos(a), 0, Math.sin(a)], 1.05) !== null) return false;
    }
    return ray([x, y + 0.3, z], [0, 1, 0], 2.9) === null;
  };
  const samples = [];
  const key = new Set();
  // small fixed offsets keep rays out of exact box face planes (a ray lying in a face plane
  // grazes it or not by float noise — never the case in play)
  const add = (kind, x0, z0, from) => {
    const x = x0 + 0.137, z = z0 + 0.091;
    for (const [ox, oz] of [[0, 0], [0.8, 0], [-0.8, 0], [0, 0.8], [0, -0.8], [1.5, 1.5], [-1.5, -1.5]]) {
      const y = ground(x + ox, z + oz, from);
      if (y === null || y < floorY - 12 || !fits(x + ox, y, z + oz)) continue;
      const k = Math.round((x + ox) * 2) + ':' + Math.round(y * 2) + ':' + Math.round((z + oz) * 2);
      if (key.has(k)) return;
      key.add(k);
      samples.push({ kind, x: x + ox, y, z: z + oz });
      return;
    }
  };
  for (const t of ['red', 'blue']) for (const s of m.spawns[t]) add('spawn', s[0], s[2], s[1] + 2);
  for (const p of m.pickups) add('pickup', p[0], p[2], p[1] + 2);
  const Wd = b.maxX - b.minX, D = b.maxZ - b.minZ, off = 2.2;
  for (const f of [0.15, 0.38, 0.62, 0.85]) {
    add('wall', b.minX + off, b.minZ + D * f); add('wall', b.maxX - off, b.minZ + D * f);
    add('wall', b.minX + Wd * f, b.minZ + off); add('wall', b.minX + Wd * f, b.maxZ - off);
  }
  for (const [x, z] of [[b.minX + off, b.minZ + off], [b.maxX - off, b.minZ + off], [b.minX + off, b.maxZ - off], [b.maxX - off, b.maxZ - off]]) add('corner', x, z);
  m.primitives.forEach((p) => {
    if (p.kind === 'ramp') add('ramp', p.pos[0], p.pos[2]);
    const thin = p.kind !== 'ramp' && p.size[1] >= 0.3 && p.size[0] <= 1.6 && p.size[2] <= 1.6 && p.solid !== false;
    if (thin) for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2; const r = 0.8 + 1.3; add('pillar', p.pos[0] + Math.cos(a) * r, p.pos[2] + Math.sin(a) * r, p.pos[1] + p.size[1] / 2 - 0.5); }
    // under a raised piece (a platform, the Gulch deck): a grid below it
    const bottom = p.pos[1] - p.size[1] / 2;
    if (p.kind === 'box' && p.size[0] > 4 && p.size[2] > 4) {
      const below = ground(p.pos[0], p.pos[2], bottom - 0.3);
      if (below !== null && bottom - below > 3.6) for (let u = -0.4; u <= 0.41; u += 0.4) for (let v = -0.4; v <= 0.41; v += 0.4) add('under', p.pos[0] + p.size[0] * u, p.pos[2] + p.size[2] * v, bottom - 0.3);
    }
  });
  const cx = (b.minX + b.maxX) / 2, cz = (b.minZ + b.maxZ) / 2;
  for (const p of m.props ?? []) {
    let dx = cx - p.pos[0], dz = cz - p.pos[2]; const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
    const r = Math.max(p.size[0], p.size[2]) / 2 + 1.4;
    add('prop', p.pos[0] + dx * r, p.pos[2] + dz * r, p.pos[1] + 3);
  }
  for (let step = 5; samples.length < 230 && step >= 3; step--) for (let x = b.minX + step / 2; x < b.maxX; x += step) for (let z = b.minZ + step / 2; z < b.maxZ; z += step) add('grid', x, z);
  const starts = [];
  for (const t of ['red', 'blue']) for (const sp of m.spawns[t]) for (const dy of [0, -45, 45]) starts.push({ kind: 'start', x: sp[0], y: sp[1], z: sp[2], yaw: ((m.spawnYaw[t] + dy) * Math.PI) / 180 });
  const place = (s, yaw, pitch) => {
    for (const ps of new Set([g.driver.prevPose(me.id), g.driver.curPose(me.id)])) { ps.pos = [s.x, s.y, s.z]; ps.chassisYaw = yaw; ps.upperYaw = yaw; ps.aimPitch = pitch; }
    me.pos = [s.x, s.y, s.z]; me.chassisYaw = yaw; me.upperYaw = yaw; me.aimYaw = yaw; me.aimPitch = pitch;
    g.camera.yaw = yaw; g.camera.pitch = pitch; g.camera.boom = g.camera.rig.boom; g.camera.smoothY = null; // settled (no vertical ease left over from the last case)
    for (let i = 0; i < 24; i++) g.camera.update([s.x, s.y, s.z], me.hoverHeight, w, 1 / 60, 0, { robot: me });
    view.update(me, g.driver.prevPose(me.id), g.driver.curPose(me.id), 1, 1 / 60, me.team, w);
    view.root.updateMatrixWorld(true);
  };
  const robotsRoots = [...g.robotViews.values()].map((v) => v.root);
  const ign = A.ignoreRobot(w, me.id);
  const thinPrim = m.primitives.map((p) => p.kind !== 'ramp' && p.size[1] >= 0.3 && p.size[0] <= 1.6 && p.size[2] <= 1.6);
  const solidOnly = (t) => (t.kind === 'map' ? !thinPrim[t.primIndex] : t.kind === 'elevator');
  const results = [];
  const cases = [];
  const pitches = [-25, -8, 0, 15].map((d) => (d * Math.PI) / 180 + 0.0071);
  for (const s of samples) for (let k = 0; k < 8; k++) for (const pitch of pitches) cases.push({ s, yaw: (k / 8) * Math.PI * 2 + 0.0123, pitch });
  for (const st of starts) cases.push({ s: st, yaw: st.yaw + 0.0123, pitch: -0.1 });
  let n = 0;
  for (const { s, yaw, pitch } of cases) {
    if (++n % 64 === 0) await new Promise((r) => setTimeout(r, 0));
    place(s, yaw, pitch);
    const cam = g.renderer.camera;
    const e = cam.matrixWorld.elements;
    const C = [e[12], e[13], e[14]];
    const F = [-e[8], -e[9], -e[10]];
    const fl = Math.hypot(F[0], F[1], F[2]); F[0] /= fl; F[1] /= fl; F[2] /= fl;
    const O = A.aimOrigin(w, me);
    const L = A.aimLineDir(me);
    // the screen ray's point at P0's depth, then offsets to the sim line at 10 / 30 / 60 m
    const dO = (O[0] - C[0]) * F[0] + (O[1] - C[1]) * F[1] + (O[2] - C[2]) * F[2];
    const S0 = [C[0] + F[0] * dO, C[1] + F[1] * dO, C[2] + F[2] * dO];
    const lineErr = [10, 30, 60].map((t) => Math.hypot(S0[0] + F[0] * t - O[0] - L[0] * t, S0[1] + F[1] * t - O[1] - L[1] * t, S0[2] + F[2] * t - O[2] - L[2] * t));
    // the world point under the screen centre (first hit beyond P0's depth), sim aimPoint
    const sh = w.physics.raycast(S0, F, 250, A.shotMask(me.team), ign);
    const sd = sh ? Math.max(sh.distance, 1.5) : 250;
    const SP = [S0[0] + F[0] * sd, S0[1] + F[1] * sd, S0[2] + F[2] * sd];
    const AP = A.aimPoint(w, me);
    const pointErr = Math.hypot(SP[0] - AP[0], SP[1] - AP[1], SP[2] - AP[2]);
    const aimDist = Math.hypot(AP[0] - O[0], AP[1] - O[1], AP[2] - O[2]);
    const why = pointErr > 0.05 ? (() => {
      const lh = w.physics.raycast(O, L, 250, A.shotMask(me.team), ign);
      const dsc = (h) => h && { d: +h.distance.toFixed(3), kind: h.tag.kind, id: h.tag.robotId ?? h.tag.primIndex ?? h.tag.index ?? h.tag.entityId, slot: h.tag.slot };
      return { screen: dsc(sh), line: dsc(lh), SP: SP.map((v) => +v.toFixed(2)), AP: AP.map((v) => +v.toFixed(2)), O: O.map((v) => +v.toFixed(2)), tick: w.tick };
    })() : undefined;
    // first shot of each mounted gun
    let shotsReach = 0, shotsMarked = 0, shotsSurprise = 0, shotsOut = 0;
    const sideState = { L: A.sideFireState(w, me, 'L'), R: A.sideFireState(w, me, 'R') };
    me.weapons.forEach((wp, i) => {
      const st = me.weaponStats(i);
      if (!st || !wp.mounted) return;
      const mz = A.muzzlePos(me, i);
      const d = A.shotDir(w, me, i);
      const range = Math.min(st.range || 250, 250);
      const want = Math.hypot(AP[0] - mz[0], AP[1] - mz[1], AP[2] - mz[2]);
      const e = A.shotEnd(w, me, mz, d, want, range);
      const end = e.point;
      const blocked = e.hit && e.dist < Math.min(want, range) - A.SHOT_REACH_TOL;
      const off = Math.hypot(end[0] - AP[0], end[1] - AP[1], end[2] - AP[2]);
      if (!blocked && want > range) { shotsOut++; return; }
      if (!blocked && off <= A.SHOT_REACH_TOL) { shotsReach++; return; }
      const side = i % 2 === 0 ? 'L' : 'R';
      const imp = sideState[side] && sideState[side].impact;
      if (imp && Math.hypot(imp[0] - end[0], imp[1] - end[1], imp[2] - end[2]) < 1.5) shotsMarked++;
      else shotsSurprise++;
    });
    // walls: solid geometry between P0 and the camera; camera inside / within the near plane
    const toCam = [C[0] - O[0], C[1] - O[1], C[2] - O[2]];
    const tl = Math.hypot(...toCam);
    const wh = tl > 0.01 ? w.physics.raycast(O, [toCam[0] / tl, toCam[1] / tl, toCam[2] / tl], tl, A.MASK_WORLD, (t) => !solidOnly(t)) : null;
    const throughWall = !!wh && wh.distance < tl - 0.01;
    let nearClip = false;
    for (const dv of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) { const h = w.physics.raycast(C, dv, 0.12, A.MASK_WORLD, (t) => !solidOnly(t)); if (h) nearClip = true; }
    const gy = s.y + me.hoverHeight;
    const robotDist = Math.hypot(Math.max(0, Math.hypot(C[0] - s.x, C[2] - s.z) - 1.4), Math.max(0, gy - C[1], C[1] - (gy + 3.2)));
    const robotClip = robotDist < 0.25 && g.camera.robotOpacity > 0.5;
    // crosshair clear (only while the robot is drawn solid)
    const solid = g.camera.robotOpacity > 0.5;
    const sil = P.silhouette(view.root, 20);
    const overlap = solid && sil.centre > 0;
    const cover = P.nearCoverage(1.5, robotsRoots);
    const boom = g.camera.boom;
    results.push({ kind: s.kind, x: +s.x.toFixed(2), y: +s.y.toFixed(2), z: +s.z.toFixed(2), yaw: +yaw.toFixed(3), pitch: +pitch.toFixed(3), boom: +boom.toFixed(2), opacity: +g.camera.robotOpacity.toFixed(2), lineErr: lineErr.map((v) => +v.toFixed(4)), pointErr: +pointErr.toFixed(4), aimDist: +aimDist.toFixed(1), shotsReach, shotsMarked, shotsSurprise, shotsOut, throughWall, nearClip, robotClip, overlap, why, silCentre: sil.centre, top: sil.top === null ? null : +sil.top.toFixed(3), cover: +cover.toFixed(3) });
  }
  const bad = (r) => (r.throughWall ? 4 : 0) + (r.nearClip ? 2 : 0) + (r.robotClip ? 2 : 0) + (r.overlap ? 2 : 0) + (r.shotsSurprise ? 2 : 0) + (r.pointErr > 0.05 ? 1 : 0) + (r.cover >= 0.15 ? r.cover : 0);
  const worst = [...results].sort((a, c) => bad(c) - bad(a)).slice(0, 12);
  let sheetURL = null;
  if (sheet) {
    const cw = 400, ch = 225;
    const cv = document.createElement('canvas'); cv.width = cw * 4; cv.height = ch * 3;
    const ctx = cv.getContext('2d');
    for (let i = 0; i < worst.length; i++) {
      const r = worst[i];
      place({ x: r.x, y: r.y, z: r.z }, r.yaw, r.pitch);
      for (const v of g.robotViews.values()) P.fade(v.root, g.camera.opacityOf(v.robotId));
      g.worldView.applyOccluderFades(g.camera.occluderFades());
      g.renderer.render();
      const img = new Image();
      img.src = g.renderer.renderer.domElement.toDataURL('image/jpeg', 0.85);
      await img.decode();
      const X = (i % 4) * cw, Y = Math.floor(i / 4) * ch;
      ctx.drawImage(img, X, Y, cw, ch);
      ctx.strokeStyle = '#fff'; ctx.beginPath(); ctx.arc(X + cw / 2, Y + ch / 2, 20 * ch / 720, 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = 'rgba(0,0,0,0.6)'; ctx.fillRect(X, Y, cw, 34);
      ctx.fillStyle = bad(r) ? '#ff7d6a' : '#7dff9a'; ctx.font = '13px sans-serif';
      ctx.fillText(r.kind + ' yaw ' + Math.round(r.yaw * 57.3) + '° pitch ' + Math.round(r.pitch * 57.3) + '°  boom ' + r.boom + ' fade ' + r.opacity, X + 6, Y + 14);
      ctx.fillText('err ' + r.pointErr + ' m  wall ' + (r.throughWall ? 'THROUGH' : 'ok') + ' clip ' + (r.nearClip || r.robotClip ? 'YES' : 'no') + ' xhair ' + (r.overlap ? 'COVERED' : 'clear') + ' near ' + Math.round(r.cover * 100) + '%', X + 6, Y + 29);
    }
    sheetURL = cv.toDataURL('image/png');
  }
  if (hud) hud.style.visibility = '';
  g.timeScale = 1;
  return { mapId, positions: samples.length, kinds: samples.reduce((o, s) => ((o[s.kind] = (o[s.kind] || 0) + 1), o), {}), results, worst, sheetURL };
}`;

// Stability: walking past a pillar, a prop and another robot with the mouse still. The robot
// slides sideways so the camera → P0 line sweeps across the occluder; the view direction (camera
// quaternion) and the FOV must stay bitwise identical and the boom length must not change.
const STABILITY_TEST = `async ({ mapId }) => {
  const g = window.__game.game; const w = window.__game.world; const m = w.map;
  const P = window.__a2probe; const A = P.aim;
  const me = w.getRobot(g.localId);
  const other = w.robots.find((r) => r.id !== me.id);
  const otherHome = [...other.pos];
  g.timeScale = 0;
  const ray = (o, d, l) => P.ray(w, o, d, l);
  const fits = (x, y, z) => {
    for (const hy of [0.6, 1.8]) for (let i = 0; i < 8; i++) { const a = (i / 8) * Math.PI * 2; if (ray([x, y + hy, z], [Math.cos(a), 0, Math.sin(a)], 1.05) !== null) return false; }
    return ray([x, y + 0.3, z], [0, 1, 0], 2.9) === null;
  };
  const groundAt = (x, z, from) => { const h = ray([x, from, z], [0, -1, 0], 30); return h === null ? null : from - h; };
  const occluders = [];
  // how far behind the robot the occluder stands: a tall pillar halfway along the boom (it
  // crosses the camera → P0 line), a prop / robot just behind the robot (where it hides it)
  m.primitives.forEach((p, i) => { if (p.kind !== 'ramp' && p.size[1] >= 0.3 && p.size[0] <= 1.6 && p.size[2] <= 1.6 && p.solid !== false) occluders.push({ kind: 'pillar', key: 'p' + i, pos: p.pos, base: p.pos[1] - p.size[1] / 2, behind: 6 }); });
  (m.props ?? []).forEach((p, i) => { if (p.size[1] >= 1.3) occluders.push({ kind: 'prop', key: 'r' + i, pos: p.pos, base: p.pos[1], behind: Math.max(p.size[0], p.size[2]) / 2 + 1.1 }); });
  const out = [];
  const pitch = -0.12;
  const run = (oc, robotOcc) => {
    for (let k = 0; k < 16; k++) {
      const yaw = (k / 16) * Math.PI * 2;
      const fx = Math.sin(yaw), fz = Math.cos(yaw), rx = Math.cos(yaw), rz = -Math.sin(yaw);
      const half = robotOcc ? 3 : oc.behind;
      const cx = oc.pos[0] + fx * half, cz = oc.pos[2] + fz * half;
      const y0 = groundAt(cx, cz, oc.base + 3);
      if (y0 === null || Math.abs(y0 - oc.base) > 0.6) continue;
      const path = [];
      let ok = true;
      for (let t = -4; t <= 4.001; t += 0.25) { const x = cx + rx * t, z = cz + rz * t; const y = groundAt(x, z, y0 + 2); if (y === null || Math.abs(y - y0) > 0.05 || !fits(x, y, z)) { ok = false; break; } path.push([x, y, z]); }
      if (!ok) continue;
      // solids only (independent of the camera code): nothing but the occluder may come near the boom
      const solid = (t) => (t.kind === 'map' ? !(w.map.primitives[t.primIndex].kind !== 'ramp' && w.map.primitives[t.primIndex].size[1] >= 0.3 && w.map.primitives[t.primIndex].size[0] <= 1.6 && w.map.primitives[t.primIndex].size[2] <= 1.6) : t.kind === 'elevator');
      const bd = [-fx * Math.cos(pitch), -Math.sin(pitch), -fz * Math.cos(pitch)];
      for (const p of path) {
        me.pos = [...p];
        const O = A.aimOrigin(w, me);
        for (const [ox, oy, oz] of [[0, 0, 0], [rx * 0.35, 0, rz * 0.35], [-rx * 0.35, 0, -rz * 0.35], [0, 0.35, 0], [0, -0.35, 0]]) if (w.physics.raycast([O[0] + ox, O[1] + oy, O[2] + oz], bd, 12.6, A.MASK_WORLD, (t) => !solid(t))) ok = false;
      }
      if (!ok) continue;
      if (robotOcc) {
        other.pos = [oc.pos[0], y0, oc.pos[2]];
        for (const ps of new Set([g.driver.prevPose(other.id), g.driver.curPose(other.id)])) ps.pos = [...other.pos];
      }
      g.camera.yaw = yaw; g.camera.pitch = pitch; g.camera.boom = g.camera.rig.boom;
      me.aimYaw = yaw; me.aimPitch = pitch;
      const p0 = path[0];
      for (let i = 0; i < 60; i++) g.camera.update(p0, me.hoverHeight, w, 1 / 60, 0, { robot: me });
      const cam = g.renderer.camera;
      const q0 = cam.quaternion.toArray(); const fov0 = cam.fov; const boom0 = g.camera.boom;
      if (boom0 !== g.camera.rig.boom) continue; // a solid shortens the boom here: pick another direction
      let qSame = true, fovSame = true, boomSame = true, minFade = 1, minOther = 1;
      for (const p of path) for (let i = 0; i < 6; i++) {
        g.camera.update(p, me.hoverHeight, w, 1 / 60, 0, { robot: me });
        const q = cam.quaternion.toArray();
        if (q.some((v, j) => v !== q0[j])) qSame = false;
        if (cam.fov !== fov0) fovSame = false;
        if (g.camera.boom !== boom0) boomSame = false;
        minFade = Math.min(minFade, g.camera.occluderFades().get(oc.key) ?? 1);
        if (robotOcc) minOther = Math.min(minOther, g.camera.opacityOf(other.id));
      }
      if (robotOcc) { other.pos = [...otherHome]; for (const ps of new Set([g.driver.prevPose(other.id), g.driver.curPose(other.id)])) ps.pos = [...otherHome]; }
      return { occluder: robotOcc ? 'robot' : oc.kind, yawDeg: Math.round((yaw * 180) / Math.PI), viewSame: qSame, fovSame, boomSame, boom: boom0, minFade: +(robotOcc ? minOther : minFade).toFixed(2) };
    }
    return null;
  };
  for (const kind of ['pillar', 'prop']) {
    for (const oc of occluders.filter((o) => o.kind === kind)) { const r = run(oc, false); if (r) { out.push(r); break; } }
  }
  // another robot standing where a prop's open side is
  for (const oc of occluders.filter((o) => o.kind === 'prop')) { const r = run({ ...oc, key: 'x', base: oc.base }, true); if (r) { out.push(r); break; } }
  g.timeScale = 1;
  return { mapId, runs: out };
}`;

// Crosshair clear for every build: every frame × shell with the tallest head (Periscope) and the
// shortest (Goggles), devices on both slots and every arm armed, at an open spot (full boom), aim
// pitches −35°…+35° in 5° steps. Counts silhouette pixels inside the 20 px centre circle at
// 1280×720 and records the robot's topmost row (fraction of screen height).
const BUILDS_TEST = `async () => {
  const g = window.__game.game; const w = window.__game.world; const m = w.map;
  const P = window.__a2probe;
  const cat = await import('/src/shared/catalog/index.ts');
  const { STARTER_LOADOUT, cloneLoadout } = await import('/src/shared/loadout.ts');
  const me = w.getRobot(g.localId);
  g.timeScale = 0;
  const hud = document.querySelector('.ui-layer'); if (hud) hud.style.visibility = 'hidden';
  // an open spot: full boom at every yaw for pitches ±35°
  const b = m.bounds;
  let spot = null;
  for (let x = b.minX + 6; x < b.maxX - 6 && !spot; x += 3) for (let z = b.minZ + 6; z < b.maxZ - 6 && !spot; z += 3) {
    const h = P.ray(w, [x, 30, z], [0, -1, 0], 60); if (h === null) continue;
    const y = 30 - h; let ok = true;
    for (let k = 0; k < 8 && ok; k++) for (const pd of [-35, 0, 35]) {
      g.camera.yaw = (k / 8) * Math.PI * 2; g.camera.pitch = (pd * Math.PI) / 180; g.camera.boom = g.camera.rig.boom;
      for (let i = 0; i < 6; i++) g.camera.update([x, y, z], 0.5, w, 1 / 60, 0, {});
      if (g.camera.boom < g.camera.rig.boom - 0.01) { ok = false; break; }
    }
    if (ok) spot = [x, y, z];
  }
  if (!spot) return { error: 'no open spot' };
  const yaw = 0.6;
  const rows = [];
  const tops = { tall: [], short: [] };
  let overlaps = 0, cases = 0;
  for (const f of cat.FRAMES) for (const s of cat.SHELLS) for (const head of ['periscope', 'goggles']) {
    const l = cloneLoadout(STARTER_LOADOUT);
    l.chassis.frame = f.id; l.body.shell = s.id; l.head = head; l.devices = ['pal', 'pal'];
    l.body.batteries = Array(s.batterySlots ?? 1).fill('cell');
    l.weapons = Array(s.arms).fill(0).map(() => ({ mechanism: 'clamp', barrels: ['hammer'] }));
    const model = P.buildModel(l);
    const hover = f.type === 'hover' ? 0.5 : 0;
    model.root.position.set(spot[0], spot[1] + hover, spot[2]);
    g.renderer.scene.add(model.root);
    let worst = 0, topMin = 1, topMax = 0;
    for (let pd = -35; pd <= 35; pd += 5) {
      const pitch = (pd * Math.PI) / 180;
      model.setPose({ chassisYaw: yaw, upperYaw: yaw, aimPitch: pitch });
      model.root.updateMatrixWorld(true);
      g.camera.yaw = yaw; g.camera.pitch = pitch; g.camera.boom = g.camera.rig.boom;
      for (let i = 0; i < 6; i++) g.camera.update(spot, hover, w, 1 / 60, 0, { head });
      const sil = P.silhouette(model.root, 20);
      cases++;
      if (sil.centre > 0) { overlaps++; worst = Math.max(worst, sil.centre); }
      if (sil.top !== null) { topMin = Math.min(topMin, sil.top); topMax = Math.max(topMax, sil.top); }
    }
    g.renderer.scene.remove(model.root);
    model.dispose();
    (head === 'periscope' ? tops.tall : tops.short).push(topMin, topMax);
    rows.push({ frame: f.id, shell: s.id, head, overlapPx: worst, top: [+topMin.toFixed(3), +topMax.toFixed(3)] });
  }
  if (hud) hud.style.visibility = '';
  g.timeScale = 1;
  const rng = (a) => [+Math.min(...a).toFixed(3), +Math.max(...a).toFixed(3)];
  return { spot, builds: rows.length, cases, overlaps, topTallest: rng(tops.tall), topShortest: rng(tops.short), rows };
}`;

// ------------------------------------------------------------------ aim model screenshots
// aim/<case>.png at 1280×720 with the HUD (crosshair, side ticks, impact markers): open field,
// back against a wall, pillar right behind the robot (faded), pillar between camera and robot
// (faded), steep aim up and down, the tallest and the smallest build.
const AIM_POSE = `async ({ kind, head, pitchDeg }) => {
  const g = window.__game.game; const w = window.__game.world; const m = w.map; const b = m.bounds;
  const P = window.__a2probe; const A = P.aim;
  const me = w.getRobot(g.localId); const view = g.robotViews.get(me.id);
  g.timeScale = 0;
  const ray = (o, d, l) => P.ray(w, o, d, l);
  const fits = (x, y, z) => { for (const hy of [0.6, 1.8]) for (let i = 0; i < 8; i++) { const a = (i / 8) * Math.PI * 2; if (ray([x, y + hy, z], [Math.cos(a), 0, Math.sin(a)], 1.05) !== null) return false; } return ray([x, y + 0.3, z], [0, 1, 0], 2.9) === null; };
  const groundAt = (x, z, from = 30) => { const h = ray([x, from, z], [0, -1, 0], 60); return h === null ? null : from - h; };
  const settle = (pos, yaw, pitch) => {
    for (const ps of new Set([g.driver.prevPose(me.id), g.driver.curPose(me.id)])) { ps.pos = [...pos]; ps.chassisYaw = yaw; ps.upperYaw = yaw; ps.aimPitch = pitch; }
    me.pos = [...pos]; me.chassisYaw = yaw; me.upperYaw = yaw; me.aimYaw = yaw; me.aimPitch = pitch;
    g.camera.yaw = yaw; g.camera.pitch = pitch; g.camera.boom = g.camera.rig.boom; g.camera.smoothY = null;
    for (let i = 0; i < 90; i++) g.camera.update(pos, me.hoverHeight, w, 1 / 60, 0, { robot: me });
  };
  let pos = null, yaw = 0;
  const pitch = ((pitchDeg ?? -7) * Math.PI) / 180;
  if (head) me.loadout.head = head;
  const fullBoomAt = (p, y, pd) => { settle(p, y, pd); return g.camera.boom >= g.camera.rig.boom - 0.01; };
  if (kind === 'open' || kind === 'up' || kind === 'down' || kind === 'tall' || kind === 'small') {
    for (let x = b.minX + 8; x < b.maxX - 8 && !pos; x += 2.5) for (let z = b.minZ + 8; z < b.maxZ - 8 && !pos; z += 2.5) {
      const y = groundAt(x, z); if (y === null || !fits(x, y, z)) continue;
      if ([-35, 0, 35].every((pd) => fullBoomAt([x, y, z], 0.9, (pd * Math.PI) / 180))) { pos = [x, y, z]; yaw = 0.9; }
    }
  } else if (kind === 'wall') {
    // beside the spawn yard (22 m along z): the end wall there is solid, not the camera bay
    const t = 'red'; const sp0 = m.spawns[t][0]; const sp = [sp0[0], sp0[1], sp0[2] - 22];
    yaw = (m.spawnYaw[t] * Math.PI) / 180;
    const back = [-Math.sin(yaw), 0, -Math.cos(yaw)];
    const d = ray([sp[0], sp[1] + 1, sp[2]], back, 30);
    const k = d - 2.0; pos = [sp[0] + back[0] * k, sp[1], sp[2] + back[2] * k];
  } else if (kind === 'pillar-behind' || kind === 'pillar-between') {
    const pills = m.primitives.filter((p) => p.kind !== 'ramp' && p.size[0] <= 1.6 && p.size[2] <= 1.6 && p.size[1] > 3);
    const dist = kind === 'pillar-behind' ? 2.4 : 6;
    for (const p of pills) for (let k = 0; k < 16 && !pos; k++) {
      const yy = (k / 16) * Math.PI * 2;
      const x = p.pos[0] + Math.sin(yy) * dist, z = p.pos[2] + Math.cos(yy) * dist;
      const y = groundAt(x, z, p.pos[1] + p.size[1] / 2 - 0.3);
      if (y === null || Math.abs(y - (p.pos[1] - p.size[1] / 2)) > 0.3 || !fits(x, y, z)) continue;
      settle([x, y, z], yy, pitch);
      if (g.camera.boom >= g.camera.rig.boom - 0.01) { pos = [x, y, z]; yaw = yy; }
    }
  }
  if (!pos) return { error: 'no spot for ' + kind };
  settle(pos, yaw, pitch);
  // the replacement build for the tallest / smallest cases
  if (window.__a2model) { window.__a2model.root.parent?.remove(window.__a2model.root); window.__a2model = null; view.root.visible = true; }
  if (kind === 'tall' || kind === 'small') {
    const cat = await import('/src/shared/catalog/index.ts');
    const { STARTER_LOADOUT, cloneLoadout } = await import('/src/shared/loadout.ts');
    const l = cloneLoadout(STARTER_LOADOUT);
    if (kind === 'tall') { l.chassis.frame = 'colossus'; l.body.shell = 'fortress'; l.head = 'periscope'; l.body.batteries = ['cell', 'cell']; l.weapons = [0, 1, 2, 3].map(() => ({ mechanism: 'clamp', barrels: ['hammer'] })); l.devices = ['pal', 'lob']; }
    else { l.chassis.frame = 'scoot'; l.body.shell = 'tin'; l.head = 'goggles'; }
    me.loadout.head = l.head;
    settle(pos, yaw, pitch);
    const model = P.buildModel(l);
    model.root.position.set(pos[0], pos[1] + me.hoverHeight, pos[2]);
    model.setPose({ chassisYaw: yaw, upperYaw: yaw, aimPitch: pitch });
    view.root.parent.add(model.root);
    view.root.visible = false;
    window.__a2model = model;
  }
  const O = A.aimOrigin(w, me); const ap = A.aimPoint(w, me);
  return { pos: pos.map((v) => +v.toFixed(2)), yawDeg: Math.round((yaw * 180) / Math.PI), pitchDeg: Math.round((pitch * 180) / Math.PI), boom: +g.camera.boom.toFixed(2), opacity: +g.camera.robotOpacity.toFixed(2), fades: [...g.camera.occluderFades()].map(([k, v]) => k + ':' + v.toFixed(2)), aimDist: +Math.hypot(ap[0] - O[0], ap[1] - O[1], ap[2] - O[2]).toFixed(1) };
}`;

async function aimShots(browser, base, out, maps) {
  const { mkdirSync } = await import('node:fs');
  const dir = `${out}/aim`;
  mkdirSync(dir, { recursive: true });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const cases = [
    ['open-field', 'foundry2', { kind: 'open' }],
    ['back-against-wall', 'foundry2', { kind: 'wall' }],
    ['pillar-right-behind', 'foundry2', { kind: 'pillar-behind' }],
    ['pillar-between', 'foundry2', { kind: 'pillar-between' }],
    ['aim-up-35', 'foundry2', { kind: 'up', pitchDeg: 35 }],
    ['aim-down-35', 'foundry2', { kind: 'down', pitchDeg: -35 }],
    ['tallest-robot', 'foundry2', { kind: 'tall' }],
    ['smallest-robot', 'foundry2', { kind: 'small' }],
  ];
  const log = {};
  let cur = null;
  for (const [name, map, opts] of cases) {
    if (!maps.includes(map)) continue;
    await retry(async () => {
      if (cur !== map) {
        await startMatch(page, base, { map, quality: 'medium', seed: 3 });
        cur = map;
      }
      const info = await page.evaluate(([fn, o]) => new Function(`return (${fn})`)()(o), [AIM_POSE, opts]);
      log[name] = info;
      await page.waitForTimeout(400);
      await page.screenshot({ path: `${dir}/${name}.png` });
    }, 2);
  }
  writeFileSync(`${dir}/poses.json`, JSON.stringify(log, null, 1));
  console.log('aim shots: ' + Object.entries(log).map(([k, v]) => `${k} boom ${v.boom} fade ${v.opacity}${v.fades?.length ? ' occl ' + v.fades.join(',') : ''}${v.error ? ' ERROR ' + v.error : ''}`).join(' | '));
  await page.close();
}

// Match start (§5 Stage 7 — match-start view): at every spawn of both teams (Test Yard: the
// player's red firing line) × the spawn facing and ±45°, pitch −0.1 rad (the camera's start
// pitch), the battle camera settled on the pose:
//  - boom at full length (≥ 95% of CAMERA_BOOM);
//  - the robot drawn solid (no self-fade), ≥ 99% of its pixels visible past the map (other
//    robots left out: teammates crossing the boom fade by design), its top at 0.55–0.60 of the
//    screen height and its bottom above the HUD's lower strip;
//  - nothing see-through: no map / prop / device fade at all;
//  - no void (nothing drawn under the horizon), camera inside no rendered mesh, no solid within
//    the near plane, no solid between P0 and the camera.
const SPAWN_TEST = `async ({ mapId, teams }) => {
  const g = window.__game.game; const w = window.__game.world; const m = w.map;
  const P = window.__a2probe; const A = P.aim;
  const me = w.getRobot(g.localId);
  const view = g.robotViews.get(me.id);
  g.timeScale = 0;
  const hud = document.querySelector('.ui-layer'); if (hud) hud.style.visibility = 'hidden';
  const others = [...g.robotViews.values()].filter((v) => v !== view).map((v) => v.root);
  const thinPrim = m.primitives.map((p) => p.kind !== 'ramp' && p.size[1] >= 0.3 && p.size[0] <= 1.6 && p.size[2] <= 1.6);
  const solidOnly = (t) => (t.kind === 'map' ? !thinPrim[t.primIndex] : t.kind === 'elevator');
  const place = (s, yaw, pitch) => {
    for (const ps of new Set([g.driver.prevPose(me.id), g.driver.curPose(me.id)])) { ps.pos = [...s]; ps.chassisYaw = yaw; ps.upperYaw = yaw; ps.aimPitch = pitch; }
    me.pos = [...s]; me.chassisYaw = yaw; me.upperYaw = yaw; me.aimYaw = yaw; me.aimPitch = pitch;
    g.camera.yaw = yaw; g.camera.pitch = pitch; g.camera.boom = g.camera.rig.boom; g.camera.smoothY = null;
    for (let i = 0; i < 40; i++) g.camera.update([...s], me.hoverHeight, w, 1 / 60, 0, { robot: me });
    view.update(me, g.driver.prevPose(me.id), g.driver.curPose(me.id), 1, 1 / 60, me.team, w);
    view.root.updateMatrixWorld(true);
    for (const v of g.robotViews.values()) P.fade(v.root, g.camera.opacityOf(v.robotId));
    g.worldView.applyOccluderFades(g.camera.occluderFades());
    g.renderer.render();
  };
  const out = [];
  for (const t of teams) for (const s of m.spawns[t]) for (const dy of [0, -45, 45]) {
    const yaw = ((m.spawnYaw[t] + dy) * Math.PI) / 180;
    place(s, yaw, -0.1);
    const cam = g.renderer.camera;
    const e = cam.matrixWorld.elements;
    const C = [e[12], e[13], e[14]];
    const O = A.aimOrigin(w, me);
    const toCam = [C[0] - O[0], C[1] - O[1], C[2] - O[2]];
    const tl = Math.hypot(...toCam);
    const wh = tl > 0.01 ? w.physics.raycast(O, [toCam[0] / tl, toCam[1] / tl, toCam[2] / tl], tl, A.MASK_WORLD, (x) => !solidOnly(x)) : null;
    let nearClip = false;
    for (const dv of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) if (w.physics.raycast(C, dv, 0.12, A.MASK_WORLD)) nearClip = true;
    const fades = [...g.camera.occluderFades().entries()].filter(([, v]) => v < 0.999).map(([k]) => k);
    const vis = P.visibleFraction(view.root, others);
    const sil = P.silhouette(view.root, 20);
    const rect = P.screenRect(view.root);
    out.push({
      team: t, spawn: s, yawDeg: dy, boom: +g.camera.boom.toFixed(2), opacity: +g.camera.robotOpacity.toFixed(2), visible: +vis.fraction.toFixed(4),
      top: sil.top === null ? null : +sil.top.toFixed(3), bottom: +rect.raw[3].toFixed(3), fades, voidPx: P.voidBelowHorizon(), inside: P.insideMeshes(),
      nearClip, throughWall: !!wh && wh.distance < tl - 0.01, camera: C.map((v) => +v.toFixed(2)),
    });
  }
  if (hud) hud.style.visibility = '';
  g.timeScale = 1;
  return { mapId, results: out };
}`;

/** HUD's lower strip (ability / armour / ammo boxes) starts about here at 1280×720 (reported, not a failure: same at full boom anywhere). */
const HUD_BOTTOM = 0.88;

/**
 * Match start: the spawn test above per map, and the first frame of a live match for each team
 * at 1280×720 with the HUD → spawn/<map>-<team>.png (Test Yard: red, its only player team).
 */
async function spawnStep(browser, base, out, maps) {
  const { mkdirSync } = await import('node:fs');
  const dir = `${out}/spawn`;
  mkdirSync(dir, { recursive: true });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const report = {};
  for (const id of maps) {
    const ty = id === 'testyard';
    const teams = ty ? ['red'] : ['red', 'blue'];
    // the range has no countdown: no autoplay there, so the first frame is the robot on its spawn
    const q = (team, shot = false) => `/?quick=1&autoplay=${ty && shot ? 0 : 1}&seed=7&mode=${ty ? 'range' : 'tdm'}&map=${id}&teamSize=5&team=${team}&quality=medium`;
    for (const team of teams) {
      await retry(async () => {
        await page.goto(new URL(q(team, true), base).href);
        await page.waitForFunction(() => window.__game?.world && window.__game.state === 'match', null, { timeout: 40000 });
        await page.getByText('GOT IT', { exact: false }).first().click({ timeout: 1500 }).catch(() => {});
        await page.waitForTimeout(250);
        await page.screenshot({ path: `${dir}/${id}-${team}.png` });
      }, 3);
    }
    const res = await retry(async () => {
      await page.goto(new URL(q('red'), base).href);
      await page.waitForFunction(() => window.__game?.world && window.__game.state === 'match', null, { timeout: 40000 });
      await page.getByText('GOT IT', { exact: false }).first().click({ timeout: 1500 }).catch(() => {});
      return page.evaluate(([fn, o]) => new Function(`return (${fn})`)()(o), [SPAWN_TEST, { mapId: id, teams }]);
    }, 2);
    const R = res.results;
    const rng = (a) => (a.length ? [+Math.min(...a).toFixed(3), +Math.max(...a).toFixed(3)] : null);
    const fail = (r) => [
      r.boom < 0.95 * CAMERA_RIGS.new.boom && 'boom', r.opacity < 0.999 && 'faded', r.visible < 0.99 && 'hidden', (r.top === null || r.top < 0.55 || r.top > 0.6) && 'top',
      r.fades.length && 'see-through ' + r.fades.join(','), r.voidPx && 'void', r.inside.length && 'inside ' + r.inside.join(','),
      r.nearClip && 'near clip', r.throughWall && 'through wall',
    ].filter(Boolean);
    const bad = R.map((r) => ({ r, f: fail(r) })).filter((x) => x.f.length);
    const sum = {
      cases: R.length, failures: bad.length, boom: rng(R.map((r) => r.boom)), visible: rng(R.map((r) => r.visible)), opacity: rng(R.map((r) => r.opacity)),
      top: rng(R.filter((r) => r.top !== null).map((r) => r.top)), bottom: rng(R.map((r) => r.bottom)), seeThrough: R.filter((r) => r.fades.length).length,
      voidPx: Math.max(0, ...R.map((r) => r.voidPx)), inside: R.filter((r) => r.inside.length).length, nearClip: R.filter((r) => r.nearClip).length, throughWall: R.filter((r) => r.throughWall).length,
    };
    report[id] = { ...sum, bad: bad.map((x) => ({ team: x.r.team, spawn: x.r.spawn, yawDeg: x.r.yawDeg, why: x.f })), results: R };
    console.log(`spawn ${id}: ${sum.cases} cases (${teams.join('+')} × 5 spawns × facing, ±45°), failures ${sum.failures} | boom ${JSON.stringify(sum.boom)} | robot opacity ${JSON.stringify(sum.opacity)}, visible ${JSON.stringify(sum.visible)}, top ${JSON.stringify(sum.top)}, bottom ${JSON.stringify(sum.bottom)} (below ${HUD_BOTTOM}: ${R.filter((r) => r.bottom > HUD_BOTTOM).length}) | see-through ${sum.seeThrough}, void px ${sum.voidPx}, inside mesh ${sum.inside}, near clip ${sum.nearClip}, through wall ${sum.throughWall}${bad.length ? ' | e.g. ' + JSON.stringify(report[id].bad.slice(0, 3)) : ''}`);
  }
  writeFileSync(`${dir}/spawn-test.json`, JSON.stringify(report, null, 1));
  await page.close();
}

async function cameraTest(browser, base, out, maps) {
  const page = await browser.newPage({ viewport: { width: W, height: H } });
  const report = {};
  const stats = (a) => (a.length ? { mean: +(a.reduce((x, y) => x + y, 0) / a.length).toFixed(4), max: +Math.max(...a).toFixed(4) } : null);
  for (const id of maps.filter((m) => m !== 'testyard')) {
    const res = await retry(async () => {
      await startMatch(page, base, { map: id, quality: 'medium' });
      return page.evaluate(([fn, mapId]) => new Function(`return (${fn})`)()({ mapId, sheet: true }), [AIM_TEST, id]);
    }, 2);
    if (res.sheetURL) writeFileSync(`${out}/camera-worst-${id}.png`, Buffer.from(res.sheetURL.split(',')[1], 'base64'));
    const stab = await retry(async () => {
      await startMatch(page, base, { map: id, quality: 'medium' });
      return page.evaluate(([fn, mapId]) => new Function(`return (${fn})`)()({ mapId }), [STABILITY_TEST, id]);
    }, 2);
    const R = res.results;
    const tests = R.filter((r) => r.kind !== 'start');
    const pct = (list, f) => (list.length ? +((100 * list.filter(f).length) / list.length).toFixed(2) : null);
    const full = R.filter((r) => r.boom >= CAMERA_RIGS.new.boom - 0.01);
    const short = R.filter((r) => r.boom < CAMERA_RIGS.new.boom - 0.01);
    const sum = {
      positions: res.positions,
      kinds: res.kinds,
      cases: R.length,
      lineErr: { at10: stats(R.map((r) => r.lineErr[0])), at30: stats(R.map((r) => r.lineErr[1])), at60: stats(R.map((r) => r.lineErr[2])) },
      pointErr: stats(R.map((r) => r.pointErr)),
      pointErrOver5cm: R.filter((r) => r.pointErr > 0.05).length,
      shots: { reach: R.reduce((a, r) => a + r.shotsReach, 0), marked: R.reduce((a, r) => a + r.shotsMarked, 0), surprise: R.reduce((a, r) => a + r.shotsSurprise, 0), outOfRange: R.reduce((a, r) => a + r.shotsOut, 0) },
      throughWall: R.filter((r) => r.throughWall).length,
      nearClip: R.filter((r) => r.nearClip).length,
      robotClip: R.filter((r) => r.robotClip).length,
      crosshairCovered: { fullBoom: full.filter((r) => r.overlap).length, shortBoom: short.filter((r) => r.overlap).length, selfFaded: R.filter((r) => r.opacity <= 0.5).length },
      boomShortened: pct(tests, (r) => r.boom < CAMERA_RIGS.new.boom - 0.01),
      nearCover15: pct(tests, (r) => r.cover >= 0.15),
      startShortBoom: R.filter((r) => r.kind === 'start' && r.boom < CAMERA_RIGS.new.boom - 0.01).map((r) => ({ x: r.x, z: r.z, yaw: r.yaw, boom: r.boom })),
      openTop: (() => { const t = full.filter((r) => r.top !== null).map((r) => r.top); return t.length ? [+Math.min(...t).toFixed(3), +Math.max(...t).toFixed(3)] : null; })(),
      stability: stab.runs,
    };
    report[id] = { ...sum, worst: res.worst, results: R };
    const st = stab.runs.map((r) => `${r.occluder}: view ${r.viewSame ? 'same' : 'CHANGED'}, fov ${r.fovSame ? 'same' : 'CHANGED'}, boom ${r.boomSame ? 'same' : 'CHANGED'}, fade ${r.minFade}`).join('; ');
    console.log(`camera ${id}: ${res.positions} positions, ${R.length} cases | line error mean/max @10 ${sum.lineErr.at10.mean}/${sum.lineErr.at10.max} @30 ${sum.lineErr.at30.mean}/${sum.lineErr.at30.max} @60 ${sum.lineErr.at60.mean}/${sum.lineErr.at60.max} m | centre point error mean ${sum.pointErr.mean} max ${sum.pointErr.max} (>5 cm: ${sum.pointErrOver5cm}) | shots reach ${sum.shots.reach}, marked ${sum.shots.marked}, out of range ${sum.shots.outOfRange}, surprise ${sum.shots.surprise} | through wall ${sum.throughWall}, near clip ${sum.nearClip}, robot clip ${sum.robotClip} | crosshair covered full-boom ${sum.crosshairCovered.fullBoom}, short-boom ${sum.crosshairCovered.shortBoom}, self-faded ${sum.crosshairCovered.selfFaded} | boom shortened ${sum.boomShortened}%, near≥15% ${sum.nearCover15}% | starts with short boom ${sum.startShortBoom.length} | open top ${JSON.stringify(sum.openTop)} | stability ${st}`);
  }
  // every build's silhouette against the centre circle (Foundry)
  const builds = await retry(async () => {
    await startMatch(page, base, { map: maps.includes('foundry2') ? 'foundry2' : maps[0], quality: 'medium' });
    return page.evaluate((fn) => new Function(`return (${fn})`)()(), BUILDS_TEST);
  }, 2);
  report.builds = builds;
  console.log(`camera builds: ${builds.builds} builds × 15 pitches (−35°…+35°) = ${builds.cases} cases | crosshair covered ${builds.overlaps} | top of tallest ${JSON.stringify(builds.topTallest)} shortest ${JSON.stringify(builds.topShortest)}`);
  writeFileSync(`${out}/camera-test.json`, JSON.stringify(report, null, 1));
  await page.close();
}

export default async function worldShots({ browser, base, out }) {
  const only = (process.env.SHOTS_WORLD_ONLY ?? 'maps,battle,garage,perf,spawn,camera,aim').split(',');
  const page = await browser.newPage();
  await page.goto(new URL('/', base).href);
  await page.waitForFunction(() => window.__game?.game, null, { timeout: 30000 });
  const all = await page.evaluate(async () => (await import('/src/shared/maps/index.ts')).listMaps().map((m) => m.id));
  await page.close();
  const maps = process.env.SHOTS_WORLD_MAPS ? process.env.SHOTS_WORLD_MAPS.split(',') : all;
  const errors = [];
  if (only.includes('maps')) errors.push(...(await mapShots(browser, base, out, maps)));
  if (only.includes('battle')) await battleShots(browser, base, out, maps);
  if (only.includes('garage')) await garageShots(browser, base, out);
  if (only.includes('perf')) await perf(browser, base, out, maps);
  if (only.includes('spawn')) await spawnStep(browser, base, out, maps);
  if (only.includes('camera')) await cameraTest(browser, base, out, maps);
  if (only.includes('aim')) await aimShots(browser, base, out, maps);
  if (errors.length) console.warn('world shots page errors:\n' + errors.join('\n'));
}
