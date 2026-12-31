// Screenshot module for scripts/shots.mjs: the battle camera from fixed spots and aims, for
// comparing camera variants (`?cam=`, src/shared/cameraRig.ts). Contract:
//   export default async ({ browser, base, out }) => void
// Saves into <out>/<set>/ for each set in SHOTS_CAMERA_SETS (default "after:new,close:close,old:old";
// a set is <folder>:<cam variant>):
//   <map>-<spot>.png   1280×720 with the HUD, time frozen, one enemy placed where the spot says
//   poses.json         per shot: boom, P0, camera position, the robot's screen rect (0..1, y
//                      down), the HUD centre block's top, faded occluders, the cut-away interior
// Spots: open ground; behind a 4 m (full-height) and a 2.2 m (low) cover with an enemy beyond;
// inside a hall (along the hallway and in a room facing a wall); in a tunnel; under a bridge with
// an enemy on the deck above; on a sunk floor. Optional env: SHOTS_CAMERA_MAPS=foundry2
// (default; gulch2, drydock2, frostworks2 and wrenfield2 add their covered sunk spaces and a room).
import { mkdirSync, writeFileSync } from 'node:fs';

const SPOTS = {
  foundry2: [
    { name: 'open', pos: [-20, 0, 2], yaw: 90, pitch: -0.1 },
    { name: 'cover-4m', pos: [-30.2, 0, -10.5], yaw: 90, pitch: -0.1, enemy: [-12, 0, -10.5] },
    { name: 'cover-4m-down', pos: [-30.2, 0, -10.5], yaw: 90, pitch: -0.25, enemy: [-12, 0, -10.5] },
    { name: 'cover-low', pos: [-14.6, 0, 12], yaw: 90, pitch: -0.1, enemy: [2, 0, 12] },
    { name: 'hall', pos: [-64, 0, 52], yaw: 90, pitch: -0.1 },
    { name: 'tunnel', pos: [36, -7, -57], yaw: 90, pitch: -0.1 },
    { name: 'bridge', pos: [0, 0, 50], yaw: 90, pitch: -0.15, enemy: [0, 7, 47] },
    { name: 'sunk', pos: [-40, -7, -62], yaw: 90, pitch: -0.12 },
  ],
  // The rest of the rotation (not in the default set): the covered sunk spaces (6 m clear since
  // the sunk level went to -7) and a room in a house.
  gulch2: [
    { name: 'arch', pos: [0, -7, 54], yaw: -90, pitch: -0.1 },
    { name: 'rail-bridge', pos: [-4, -7, -6], yaw: 0, pitch: -0.12 },
  ],
  drydock2: [{ name: 'keel-tunnel', pos: [-22, -7, -1], yaw: 90, pitch: -0.1 }],
  frostworks2: [
    { name: 'icebore-stem', pos: [16, -7, -44], yaw: 0, pitch: -0.1 },
    { name: 'icebore-east', pos: [36, -7, -51], yaw: 90, pitch: -0.12 },
  ],
  wrenfield2: [
    { name: 'church-underpass', pos: [-31, -7, -7], yaw: 90, pitch: -0.12 },
    { name: 'pub', pos: [-33, 0, -44], yaw: 90, pitch: -0.1 },
  ],
};

const POSE = `async ({ pos: at, yaw, pitch, enemy: foeAt }) => {
  const g = window.__game.game; const w = window.__game.world;
  // onto the floor under the spot (the same spots work before and after a floor height change)
  const snap = (p) => { if (!p) return p; const h = w.physics.raycast([p[0], p[1] + 2.5, p[2]], [0, -1, 0], 6, 1); return h && h.distance > 0 ? [p[0], h.point[1], p[2]] : p; };
  const pos = snap(at); const enemy = snap(foeAt);
  const P = window.__a2probe;
  const me = w.getRobot(g.localId);
  g.timeScale = 0;
  const rad = (d) => (d * Math.PI) / 180;
  const put = (r, p, y, pt) => {
    for (const ps of new Set([g.driver.prevPose(r.id), g.driver.curPose(r.id)])) { ps.pos = [...p]; ps.chassisYaw = y; ps.upperYaw = y; ps.aimPitch = pt; }
    r.pos = [...p]; r.chassisYaw = y; r.upperYaw = y; r.aimYaw = y; r.aimPitch = pt;
  };
  // every other robot out of the way (their own spawns, far off), one enemy where asked
  const foes = w.robots.filter((r) => r.team !== me.team && r.alive);
  w.robots.forEach((r, i) => { if (r !== me) put(r, [w.map.bounds.minX + 4 + i * 3, -40, w.map.bounds.minZ + 4], 0, 0); });
  if (enemy && foes[0]) put(foes[0], enemy, rad(yaw) + Math.PI, 0);
  put(me, pos, rad(yaw), pitch);
  g.camera.yaw = rad(yaw); g.camera.pitch = pitch; g.camera.smoothY = null;
  for (let i = 0; i < 120; i++) g.camera.update([...pos], me.hoverHeight, w, 1 / 60, 0, { robot: me });
  for (const v of g.robotViews.values()) { const r = w.getRobot(v.robotId); v.update(r, g.driver.prevPose(r.id), g.driver.curPose(r.id), 1, 1 / 60, me.team, w); v.root.updateMatrixWorld(true); }
  // whole-frame counts (main, shadow and post passes; renderer.info is reset per render()), the
  // most of four frames so a shadow refresh is included
  let calls = 0; let tris = 0;
  for (let i = 0; i < 4; i++) { g.renderer.render(); const ri = g.renderer.renderer.info.render; calls = Math.max(calls, ri.calls); tris = Math.max(tris, ri.triangles); }
  const view = g.robotViews.get(me.id);
  const rect = P.screenRect(view.root);
  const e = g.renderer.camera.matrixWorld.elements;
  const hud = document.querySelector('.hz-bc');
  const hb = hud ? hud.getBoundingClientRect() : null;
  return {
    boom: +g.camera.boom.toFixed(2), origin: g.camera.origin.map((v) => +v.toFixed(2)), camera: [e[12], e[13], e[14]].map((v) => +v.toFixed(2)),
    robot: { top: +rect.raw[1].toFixed(3), bottom: +rect.raw[3].toFixed(3), left: +rect.raw[0].toFixed(3), right: +rect.raw[2].toFixed(3) },
    hudTop: hb ? +(hb.top / window.innerHeight).toFixed(3) : null, hudLeft: hb ? +(hb.left / window.innerWidth).toFixed(3) : null, hudRight: hb ? +(hb.right / window.innerWidth).toFixed(3) : null,
    calls, tris, opacity: +g.camera.robotOpacity.toFixed(2), fades: [...g.camera.occluderFades().keys()], cut: g.camera.cutRoom()?.name ?? null,
  };
}`;

export default async ({ browser, base, out }) => {
  const sets = (process.env.SHOTS_CAMERA_SETS ?? 'after:new,close:close,old:old').split(',').map((s) => s.split(':'));
  const maps = (process.env.SHOTS_CAMERA_MAPS ?? 'foundry2').split(',');
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  for (const [folder, cam] of sets) {
    const dir = `${out}/${folder}`;
    mkdirSync(dir, { recursive: true });
    const log = {};
    for (const map of maps) {
      await page.goto(new URL(`/?quick=1&autoplay=0&seed=7&mode=tdm&map=${map}&teamSize=5&quality=high&cam=${cam}`, base).href);
      await page.waitForFunction(() => window.__game?.world && window.__game.state === 'match', null, { timeout: 60000 });
      await page.getByText('GOT IT', { exact: false }).first().click({ timeout: 1500 }).catch(() => {});
      // past the countdown (its banner would cover the frame); then time is frozen per pose
      await page.waitForFunction(() => window.__game.world.mode.phase !== 'countdown', null, { timeout: 30000 });
      await page.waitForTimeout(4600); // the FIGHT banner (4 s)
      for (const spot of SPOTS[map] ?? []) {
        const info = await page.evaluate(([fn, o]) => new Function(`return (${fn})`)()(o), [POSE, spot]);
        await page.waitForTimeout(350);
        await page.screenshot({ path: `${dir}/${map}-${spot.name}.png` });
        log[`${map}-${spot.name}`] = info;
      }
    }
    writeFileSync(`${dir}/poses.json`, JSON.stringify(log, null, 1));
    console.log(`camera ${folder} (cam=${cam}): ` + Object.entries(log).map(([k, v]) => `${k} boom ${v.boom} calls ${v.calls} tris ${Math.round(v.tris / 1000)}k robot ${v.robot.top}-${v.robot.bottom} hud ${v.hudTop}${v.fades.length ? ' fades ' + v.fades.length : ''}${v.cut ? ' cut ' + v.cut : ''}`).join(' | '));
  }
  await page.close();
};
