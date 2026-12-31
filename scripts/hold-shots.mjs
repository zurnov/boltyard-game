// King of the Yard review shots: the game in mode `hold` on one map, the bots switched off and
// every robot placed by hand (as blockout-shots.mjs "inside" does), so the point's state is
// driven by who stands on it:
//   countdown-intro      the countdown with the mode's intro line
//   point-locked-40m     the point from about 40 m while locked (the HUD at 0–0)
//   point-empty-40m      open, nobody on it
//   point-red-40m        held by red (two red robots on it)
//   point-blue-40m       held by blue (two blue robots on it)
//   point-contested-40m  two of each
//   on-point             standing on the point (the "on the point" cue)
//   hud-mid              mid-match: red 31 – blue 22, red holding
//   hud-10-to-go         blue 51 (10 to go: the enemy alarm), last 30 s (the time-out rule)
//   hud-end              red reaches 60 (the end banner), then results
// Points for the HUD shots are written into the mode state (offline only); everything else is
// the sim's own state. The 40 m spot is found in the page: the first floor point 36–44 m from
// the centre, near its height, inside the bounds, with a clear line of sight to the point.
// Usage: node scripts/hold-shots.mjs [--map=foundry2] [--size=1920x1080] [--quality=medium] [--url=http://…]
//        → shots/hold/<map>/<size>/*.png. Starts (and closes) its own Vite server unless --url is given.
import { chromium } from 'playwright-core';
import { mkdirSync, writeFileSync } from 'node:fs';

const args = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, '').split('=')));
const map = args.map ?? 'foundry2';
const [W, H] = (args.size ?? '1920x1080').split('x').map(Number);
const quality = args.quality ?? 'medium';
const gpuArgs = process.platform === 'darwin' ? ['--use-angle=metal', '--enable-gpu'] : process.platform === 'win32' ? ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] : ['--enable-gpu', '--ignore-gpu-blocklist'];

let server = null;
let base = args.url;
if (!base) {
  const { createServer } = await import('vite');
  server = await createServer({ server: { port: 0, strictPort: false, hmr: false, watch: null }, logLevel: 'warn' });
  await server.listen();
  base = server.resolvedUrls?.local?.[0] ?? `http://localhost:${server.config.server.port}/`;
}
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: gpuArgs });
const errors = [];
try {
  const dir = `shots/hold/${map}/${W}x${H}`;
  mkdirSync(dir, { recursive: true });
  const page = await browser.newPage({ viewport: { width: W, height: H } });
  page.on('console', (m) => m.type() === 'error' && errors.push(`[${m.type()}] ${m.text()}`));
  page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));
  await page.goto(new URL(`/?quick=1&map=${map}&mode=hold&team=red&teamSize=5&seed=4&quality=${quality}&dynres=0`, base).href);
  await page.waitForFunction(() => window.__game?.world && window.__game.state === 'match', null, { timeout: 90000 });
  const mode = await page.evaluate(() => window.__game.world.mode.state.id);
  if (mode !== 'hold') throw new Error(`the game started mode "${mode}", not hold (map without a hold point?)`);
  const shot = async (name) => {
    const gotIt = page.getByText('GOT IT', { exact: false }).first();
    if (await gotIt.isVisible().catch(() => false)) {
      await gotIt.click({ timeout: 1000 }).catch(() => {});
      await page.waitForTimeout(150);
    }
    const st = await page.evaluate(() => {
      const w = window.__game.world;
      const o = w.mode.state.objectives[0];
      return { phase: w.mode.phase, state: o.state, team: o.team, timer: o.timer === null ? null : +o.timer.toFixed(1), points: w.mode.state.objectiveScore, onPoint: w.mode.state.extra.onPoint };
    });
    console.log(name, JSON.stringify(st));
    await page.screenshot({ path: `${dir}/${name}.png` });
  };
  // Set-up in the page: bots off, a pin loop (pinned robots are put back every frame, full health),
  // helpers to park robots and to find the 40 m spot.
  await page.evaluate(() => {
    const g = window.__game.game;
    const w = window.__game.world;
    g.bots.computeInputs = () => new Map();
    const hp = w.map.holdPoint;
    const H = window.__hold = { pins: new Map(), hp };
    const loop = () => {
      if (window.__game.world !== w) return; // the match is over and its world gone
      for (const [id, [p, yaw]] of H.pins) {
        const r = w.getRobot(id);
        if (r) w.spawnRobotAt(r, p, yaw);
      }
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
    H.me = () => w.getRobot(window.__game.localId);
    H.team = (t) => w.robots.filter((r) => r.team === t);
    H.spawnOf = (r) => {
      const list = w.map.spawns[r.team];
      const i = H.team(r.team).indexOf(r);
      return list[i % list.length];
    };
    H.parkAll = () => {
      H.pins.clear();
      for (const r of w.robots) H.pins.set(r.id, [[...H.spawnOf(r)], w.map.spawnYaw?.[r.team] ?? 0]);
    };
    // floor spots inside the circle at the point's level (not on or in the Foundry's crucible),
    // red takes the west-most free ones, blue the east-most, at least 2.6 m apart
    const floorSpots = [];
    for (const f of [0.55, 0.35, 0.75, 0.15]) {
      for (let k = 0; k < 24; k++) {
        const a = (k / 24) * Math.PI * 2;
        const x = hp.pos[0] + Math.sin(a) * hp.radius * f;
        const z = hp.pos[2] + Math.cos(a) * hp.radius * f;
        const top = hp.pos[1] + 1.4;
        const hit = w.physics.raycast([x, top, z], [0, -1, 0], 4, 1);
        if (!hit || hit.point[1] > top - 0.05 || Math.abs(hit.point[1] - hp.pos[1]) > 1) continue;
        floorSpots.push([x, hit.point[1], z]);
      }
    }
    H.floorSpots = floorSpots;
    H.onPoint = (t, ids) => {
      const taken = [...H.pins.values()].map(([p]) => p);
      const order = [...floorSpots].sort((a, b) => (t === 'red' ? a[0] - b[0] : b[0] - a[0]));
      for (const id of ids) {
        const p = order.find((q) => taken.every((o) => Math.hypot(o[0] - q[0], o[2] - q[2]) > 2.6));
        if (!p) continue;
        taken.push(p);
        H.pins.set(id, [[...p], Math.atan2(hp.pos[0] - p[0], hp.pos[2] - p[2])]);
      }
    };
    // the best view: the floor spot 36-44 m out from which the camera sees most of the rim
    H.spot = (() => {
      const b = w.map.bounds;
      let best = null;
      for (const dist of [40, 38, 42, 36, 44]) {
        for (let k = 0; k < 48; k++) {
          const a = (k / 48) * Math.PI * 2;
          const x = hp.pos[0] + Math.sin(a) * dist;
          const z = hp.pos[2] + Math.cos(a) * dist;
          if (x < b.minX + 4 || x > b.maxX - 4 || z < b.minZ + 4 || z > b.maxZ - 4) continue;
          // not on a jump pad or a lift (they would launch or carry the robot)
          if ((w.map.jumpPads ?? []).some((j) => Math.hypot(j.pos[0] - x, j.pos[2] - z) < 4) || (w.map.elevators ?? []).some((e) => Math.hypot(e.pos[0] - x, e.pos[2] - z) < 5)) continue;
          const hit = w.physics.raycast([x, hp.pos[1] + 9, z], [0, -1, 0], 20, 1);
          if (!hit) continue;
          const y = hit.point[1];
          if (y < hp.pos[1] - 1 || y > hp.pos[1] + 7.5) continue;
          const yaw = Math.atan2(hp.pos[0] - x, hp.pos[2] - z);
          const cam = [x - Math.sin(yaw) * 6, y + 5, z - Math.cos(yaw) * 6];
          if (!w.physics.lineOfSight([x, y + 3.5, z], [hp.pos[0], hp.pos[1] + 0.5, hp.pos[2]], 1)) continue;
          let seen = 0;
          for (let j = 0; j < 16; j++) {
            const t = (j / 16) * Math.PI * 2;
            if (w.physics.lineOfSight(cam, [hp.pos[0] + Math.sin(t) * hp.radius, hp.pos[1] + 0.4, hp.pos[2] + Math.cos(t) * hp.radius], 1)) seen++;
          }
          const score = seen - Math.abs(dist - 40) * 0.1;
          if (!best || score > best.score) best = { pos: [x, y, z], yaw, dist, seen, score };
        }
      }
      return best;
    })();
  });
  const spot = await page.evaluate(() => window.__hold.spot);
  console.log('40 m spot', JSON.stringify(spot));
  if (!spot) throw new Error('no spot 36-44 m from the point with a clear view');
  const view = async (pos, yaw, pitch = -0.1) => {
    await page.evaluate(([pos, yaw, pitch]) => {
      const g = window.__game.game;
      const H = window.__hold;
      H.pins.set(window.__game.localId, [pos, yaw]);
      g.camera.yaw = yaw;
      g.camera.pitch = pitch;
      g.camera.boom = g.camera.rig.boom;
      g.camera.want = g.camera.rig.boom;
      g.camera.glide = 0;
      g.camera.smoothXZ = null;
      g.camera.smoothY = null;
    }, [pos, yaw, pitch]);
  };
  const at40 = () => view(spot.pos, spot.yaw, -0.2);
  // top view (canvas only): from above and to the north of the point, looking down at it
  const top = async (name) => {
    const data = await page.evaluate(() => {
      const g = window.__game.game;
      const hp = window.__hold.hp;
      const cam = g.renderer.camera;
      const fov = cam.fov;
      cam.fov = 50;
      cam.updateProjectionMatrix();
      cam.position.set(hp.pos[0] + 5, hp.pos[1] + 26, hp.pos[2] + 15);
      cam.lookAt(hp.pos[0], hp.pos[1], hp.pos[2]);
      cam.updateMatrixWorld();
      g.renderer.render();
      const url = g.renderer.renderer.domElement.toDataURL('image/png');
      cam.fov = fov;
      cam.updateProjectionMatrix();
      return url;
    });
    writeFileSync(`${dir}/${name}.png`, Buffer.from(data.split(',')[1], 'base64'));
  };
  const setPoints = (p) =>
    page.evaluate((p) => {
      const s = window.__game.world.mode.state;
      s.extra.points = { red: p.red, blue: p.blue };
      s.objectiveScore = { red: Math.floor(p.red), blue: Math.floor(p.blue) };
      if (p.warned) s.extra.warned = p.warned;
      if (p.timer !== undefined) s.timer = p.timer;
    }, p);
  const ids = await page.evaluate(() => ({ red: window.__hold.team('red').map((r) => r.id), blue: window.__hold.team('blue').map((r) => r.id), me: window.__game.localId }));
  const redMates = ids.red.filter((id) => id !== ids.me);

  // ---- countdown: park everyone, me at the 40 m spot
  await page.evaluate(() => window.__hold.parkAll());
  await at40();
  await page.waitForTimeout(1200);
  if (await page.evaluate(() => window.__game.world.mode.phase === 'countdown')) await shot('countdown-intro');
  await page.waitForFunction(() => window.__game.world.mode.phase === 'active', null, { timeout: 30000 });
  await page.waitForTimeout(900);
  await shot('point-locked-40m');
  await top('point-locked-top');
  // ---- open it (fast forward the lock)
  await page.evaluate(() => (window.__game.game.timeScale = 6));
  await page.waitForFunction(() => window.__game.world.mode.state.objectives[0].state !== 'locked', null, { timeout: 30000 });
  await page.evaluate(() => (window.__game.game.timeScale = 1));
  await page.waitForTimeout(1500);
  await shot('point-empty-40m');
  await top('point-empty-top');
  const state = async (name, red, blue) => {
    await page.evaluate(() => window.__hold.parkAll());
    await at40();
    await page.evaluate(([red, blue]) => {
      window.__hold.onPoint('red', red);
      window.__hold.onPoint('blue', blue);
    }, [red, blue]);
    await page.waitForTimeout(1800);
    await shot(name);
    if (name.endsWith('-40m')) await top(name.replace('-40m', '-top'));
  };
  await state('point-red-40m', redMates.slice(0, 2), []);
  await state('point-blue-40m', [], ids.blue.slice(0, 2));
  await state('point-contested-40m', redMates.slice(0, 2), ids.blue.slice(0, 2));
  // ---- standing on the point (alone: red holds it)
  await page.evaluate(() => window.__hold.parkAll());
  // me on a floor spot of the point on the side of the 40 m spot, facing across the circle
  const mine = await page.evaluate((spot) => {
    const H = window.__hold;
    const far = [...H.floorSpots].sort((a, b) => Math.hypot(b[0] - spot.pos[0], b[2] - spot.pos[2]) - Math.hypot(a[0] - spot.pos[0], a[2] - spot.pos[2]));
    const p = far[far.length - 1];
    return { pos: p, yaw: Math.atan2(H.hp.pos[0] - p[0], H.hp.pos[2] - p[2]) };
  }, spot);
  await view(mine.pos, mine.yaw, -0.3);
  await page.waitForTimeout(1800);
  await shot('on-point');
  // ---- HUD: mid-match (red holding), 10 to go for blue in the last 30 s, the end
  await setPoints({ red: 31.3, blue: 22.6, warned: { red: [30], blue: [] } });
  await state('hud-mid', redMates.slice(0, 2), []);
  await setPoints({ red: 38.2, blue: 49.6, warned: { red: [30], blue: [30] }, timer: 26 });
  await state('hud-10-to-go', [], ids.blue.slice(0, 3));
  await setPoints({ red: 59.2, blue: 51.4, warned: { red: [30, 10], blue: [30, 10] } });
  await page.evaluate(() => window.__hold.parkAll());
  await at40();
  await page.evaluate((r) => window.__hold.onPoint('red', r), redMates.slice(0, 2));
  await page.waitForFunction(() => window.__game.world.mode.phase === 'ended', null, { timeout: 20000 });
  await page.waitForTimeout(700);
  await shot('hud-end');
  await page.waitForFunction(() => window.__game.state === 'results', null, { timeout: 30000 }).catch(() => {});
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${dir}/results.png` });
  console.log('results', await page.evaluate(() => JSON.stringify({ reason: window.__game.game.lastResults?.reason, outcome: window.__game.game.lastResults?.outcome })));
  const stats = await page.evaluate(() => {
    const r = window.__game.game.renderer.renderer.info.render;
    return { calls: r.calls, triangles: r.triangles };
  });
  console.log('render', JSON.stringify(stats));
} finally {
  await browser.close();
  if (server) await server.close();
}
if (errors.length) {
  console.log(`console errors (${errors.length}):\n${[...new Set(errors)].slice(0, 20).join('\n')}`);
  process.exitCode = 1;
}
