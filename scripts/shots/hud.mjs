// Screenshot module for scripts/shots.mjs (A3: HUD, theme, effects). Contract:
//   export default async ({ browser, base, out }) => void
// Saves into <out> (= shots/hud/):
//   theme-<size>.png                 every .by-* component and state (theme sample page)
//   hud-<state>-<size>.png           battle HUD in several states at 1280×720, 1920×1080, 800×600
//                                    (recap, killcam: the death recap card and the kill cam, issue #80)
//   hud-mode-<mode>.png              each registered mode once (objective blocks)
//   intro-<mode>-<size>.png          FIGHT banner with the mode's objective sentence (QA round 2)
//   markers-<mode>-<view>-<size>.png objective markers: labels, edge pins, overlap (QA round 2)
//   fx-<name>.png                    effect close-ups (fx test bench page)
//   audio-report.json                offline render of every sound: peak level, duration
//   pack1/fx-<name>.png              Stage 7 effect close-ups (fx bench scenes p1-*)
//   pack1/<weapon>-<close|battle>-N  Stage 7 weapons firing in game (Test Yard, scripted pilot)
//   pack1/hud-<weapon>-<L|R>.png      Stage 7 weapon cards mid-fire (spin, burst pips, beam drain, ×2)
//   pack1/frame-<frame>-<state>.png  Stage 7 frames idle / moving / turning (dust, wash, flames, smoke)
//   pack1/perf.json, perf-*.png      Stage 7 perf: Foundry 5v5 all pack-1 presets vs normal roster (Medium)
import { mkdirSync, writeFileSync } from 'node:fs';

const SIZES = [
  { name: '1280', width: 1280, height: 720 },
  { name: '1920', width: 1920, height: 1080 },
  { name: '800', width: 800, height: 600 },
];

/** HUD states: each is a function run in the page against a frozen match. */
const STATES = {
  full: `() => {}`,
  damaged: `() => {
    const g = window.__game, me = g.world.getRobot(g.localId);
    me.modules.body.hp = me.modules.body.max * 0.42; me.modules.head.hp = me.modules.head.max * 0.7;
    me.modules.weapon0.hp = me.modules.weapon0.max * 0.18; me.modules.chassis.hp = me.modules.chassis.max * 0.55;
    me.energy = me.stats.energyCapacity * 0.3; me.effects.speedBoost = 5.5; me.effects.ping = 4;
    const w = me.weapons.find((x) => x.mounted && x.ammo > 0); if (w) w.ammo = 3;
    window.__hud?.debug({ hits: 4, damageNumbers: true, killfeed: true, banner: ['ENEMY BOMB PLANTED', 'bad'] });
  }`,
  chassis: `() => {
    const g = window.__game, me = g.world.getRobot(g.localId);
    me.modules.chassis.hp = 0; me.modules.chassis.destroyed = true; me.juryRig = 6.2;
    me.modules.head.hp = 0; me.modules.head.destroyed = true; me.reversal = 'both';
    window.__hud?.debug({ banner: ['CHASSIS DESTROYED', 'bad'] });
  }`,
  weapons: `() => {
    const g = window.__game, me = g.world.getRobot(g.localId);
    me.weapons.forEach((w, i) => { if (i % 2 === 0 && w.mounted) { w.mounted = false; me.modules['weapon' + i].hp = 0; me.modules['weapon' + i].destroyed = true; } });
    const r = me.weapons[1]; if (r) { r.enabled = false; }
    const r3 = me.weapons[3]; if (r3 && r3.mounted) r3.ammo = 0;
    me.deviceCooldowns[0] = 9.3;
  }`,
  dead: `() => {
    const g = window.__game, me = g.world.getRobot(g.localId);
    me.alive = false; for (const k of Object.keys(me.modules)) { me.modules[k].hp = 0; }
  }`,
  scoreboard: `() => { window.__hud?.debug({ scoreboard: true }); }`,
  // Issue #80: the local robot is destroyed by two enemies (real damage, fed through the game's own
  // event handling): the death recap card. killcam: then 1.5 s of the fight, the kill cam on the killer.
  recap: `async () => { await window.__shotDeath(); }`,
  killcam: `async () => {
    await window.__shotDeath();
    const game = window.__game.game;
    game.timeScale = 1;
    await new Promise((r) => setTimeout(r, 1500));
    game.timeScale = 0;
  }`,
};

/** Installs window.__shotDeath (recap / killcam states): two enemies destroy the local robot. */
const SHOT_DEATH = `() => {
  window.__shotDeath = async () => {
    const g = window.__game, w = g.world, me = w.getRobot(g.localId);
    g.game.overlay?.hideControls?.(); // the first-battle controls card would cover the recap
    const { applyDamage } = await import('/src/sim/damage.ts');
    const foes = w.robots.filter((r) => r.team !== me.team && r.alive);
    const killer = foes[0], helper = foes[1] ?? foes[0];
    const gun = (r) => r.loadout.weapons.find(Boolean)?.barrels[0] ?? 'rivet';
    killer.modules.body.hp = killer.modules.body.max * 0.45;
    applyDamage(w, me, 'weapon0', me.modules.weapon0.hp + 1, { robotId: helper.id, weaponId: gun(helper) });
    applyDamage(w, me, 'chassis', 40, { robotId: helper.id, weaponId: gun(helper) });
    applyDamage(w, me, 'head', me.modules.head.hp + 1, { robotId: killer.id, weaponId: gun(killer) });
    applyDamage(w, me, 'body', 9999, { robotId: killer.id, weaponId: gun(killer) });
    g.game.handleEvents(w.drainEvents());
  };
}`;

const FOUR_ARM = {
  name: 'Octopus',
  chassis: { frame: 'strut', engine: 'stocker' },
  body: { shell: 'octo', batteries: ['cell', 'dynamo'] },
  head: 'lantern',
  weapons: [
    { mechanism: 'grip', barrels: ['rivet'] }, { mechanism: 'grip', barrels: ['zapper'] },
    { mechanism: 'grip', barrels: ['fizz'] }, { mechanism: 'grip', barrels: ['pepper'] },
  ],
  devices: ['mine', 'ping'],
};

async function startFrozenMatch(page, base, { mode = 'tdm', map = 'foundry2', loadout = null } = {}) {
  await page.goto(new URL(`/?quick=1&autoplay=1&seed=11&mode=${mode}&map=${map}`, base).href);
  await page.waitForFunction(() => window.__game?.world && window.__game.state === 'match', null, { timeout: 30000 });
  if (loadout) {
    await page.evaluate(async (l) => {
      window.__game.setLoadout(l);
      await window.__game.startMatch({ autoplay: true, seed: 11 });
    }, loadout);
    await page.waitForFunction(() => window.__game?.world && window.__game.state === 'match', null, { timeout: 30000 });
  }
  // Let the countdown run and the fight start, then freeze the sim.
  await page.evaluate(() => (window.__game.game.timeScale = 6));
  // Modes without a countdown/timer (e.g. the test range) just run for a few seconds.
  await page
    .waitForFunction(() => window.__game.world?.mode.phase === 'active' && window.__game.world.mode.timer < 290, null, { timeout: 15000 })
    .catch(() => {});
  await page.evaluate(() => (window.__game.game.timeScale = 0));
  await page.waitForTimeout(250);
}

// ------------------------------------------------------------------ Stage 7: content pack 1
// In-game proof shots on the Test Yard: the player robot is a pack-1 bot preset, driven by a
// scripted "brain" (aim at a dummy, hold a trigger, drive), teleported close (≈8 m) or to
// battle distance (≈23 m). Frames: drive forward across the floor. Saves shots/hud/pack1/.

const P1_SETUP = `async (o) => {
  const g = window.__game, game = g.game;
  const { getBotPreset } = await import('/src/sim/ai/presets.ts');
  const loadout = JSON.parse(JSON.stringify(getBotPreset(o.preset).loadout));
  await g.startMatch({ map: 'testyard', mode: 'range', teamSize: 1, team: 'red', testYard: true, loadout, seed: 5 });
  game.overlay?.hideControls?.();
  let seq = 0;
  window.__p1 = { fireL: false, fireR: false, target: [-5, 0.8, 0], move: 0, pitch: null };
  game.localBrain = {
    think: (w) => {
      const me = w.getRobot(g.localId), c = window.__p1;
      const dx = c.target[0] - me.pos[0], dz = c.target[2] - me.pos[2], dy = c.target[1] - (me.pos[1] + 1.4);
      const yaw = c.yaw ?? Math.atan2(dx, dz);
      const pitch = c.pitch ?? Math.atan2(dy, Math.hypot(dx, dz));
      return { seq: ++seq, moveX: 0, moveY: c.move, aimYaw: yaw, aimPitch: pitch, fireL: c.fireL, fireR: c.fireR, sprint: false, device1: false, device2: false, interact: false, zoom: false, weaponToggle: 0 };
    },
  };
}`;

/** Place the player `dist` m west of `at` (on the range axis), facing it. */
const P1_PLACE = `(o) => {
  const g = window.__game, w = g.world, me = w.getRobot(g.localId);
  // a little off the range axis, so shots cross the frame instead of running straight away
  const side = o.side ?? 0.45;
  me.pos = [o.at[0] - o.dist * Math.cos(side), o.y ?? 0, o.at[2] - o.dist * Math.sin(side)]; me.vel = [0, 0, 0];
  const face = Math.atan2(o.at[0] - me.pos[0], o.at[2] - me.pos[2]);
  me.aimYaw = me.upperYaw = me.yaw = face;
  if (o.second) { const d = w.robots.find((r) => r.id !== g.localId && Math.abs(r.pos[0] - 5) < 1); if (d) d.pos = [...o.second]; }
  if (g.game.camera) g.game.camera.yaw = face;
  window.__hud?.showBanner('', '', 0);
  me.energy = me.stats.energyCapacity;
  me.weapons.forEach((x) => { if (x.mounted) { x.ammo = Math.max(x.ammo, 30); x.cooldown = 0; } });
  Object.assign(window.__p1, o.brain);
}`;

/**
 * Camera override for the close-ups: a fixed side view of the firing line (or a view that
 * follows the robot from the side). null = the normal game camera.
 */
const P1_CAM = `(o) => {
  const g = window.__game, game = g.game, r = game.renderer;
  game.__camOv = o;
  if (game.__camPatched) return;
  game.__camPatched = true;
  const orig = r.render.bind(r);
  r.render = (...a) => {
    const c = game.__camOv;
    if (c) {
      let pos = c.pos, look = c.look;
      if (c.follow) {
        const me = g.world.getRobot(g.localId);
        pos = [me.pos[0] + c.follow[0], me.pos[1] + c.follow[1], me.pos[2] + c.follow[2]];
        look = [me.pos[0] + (c.lead?.[0] ?? 0), me.pos[1] + 0.9, me.pos[2] + (c.lead?.[2] ?? 0)];
      }
      r.camera.position.set(pos[0], pos[1], pos[2]);
      r.camera.lookAt(look[0], look[1], look[2]);
      r.camera.updateMatrixWorld();
    }
    return orig(...a);
  };
}`;

/** Side view of the line from the player to the target: `back` m off the line, `up` m high. */
const P1_SIDECAM = `(o) => {
  const g = window.__game, me = g.world.getRobot(g.localId), t = window.__p1.target;
  const dx = t[0] - me.pos[0], dz = t[2] - me.pos[2], L = Math.hypot(dx, dz) || 1;
  const px = -dz / L, pz = dx / L;
  const mx = me.pos[0] + dx * (o.along ?? 0.5), mz = me.pos[2] + dz * (o.along ?? 0.5);
  return { pos: [mx + px * o.back, o.up, mz + pz * o.back], look: [mx, 1.1, mz] };
}`;

const P1_WEAPONS = [
  // name, preset, side (fire key), extra brain, capture times (ms after trigger)
  { name: 'stitch', preset: 'stitcher', brain: { fireL: true }, at: [30, 140] },
  { name: 'skipper', preset: 'stitcher', brain: { fireR: true, pitch: -0.2 }, close: { pitch: -0.32 }, at: [200, 330] },
  { name: 'sparkler', preset: 'sparkplug', brain: { fireL: true }, at: [30, 80] },
  { name: 'thumper', preset: 'mortarman', brain: { fireL: true, pitch: -0.26 }, close: { pitch: -0.46 }, cam: { back: 12, up: 5 }, at: [450, 800] },
  { name: 'slugger', preset: 'mortarman', brain: { fireR: true }, at: [60, 160] },
  { name: 'arc-twin', preset: 'arcwelder', brain: { fireL: true }, at: [50, 140], second: [-2.5, 0, 4] },
  { name: 'churn', preset: 'gatling', brain: { fireL: true }, at: [1800, 2600] },
  { name: 'scatterpack', preset: 'gatling', brain: { fireR: true, pitch: -0.08 }, close: { pitch: -0.2 }, at: [420, 700, 1100] },
  { name: 'sunbeam', preset: 'lighthouse', brain: { fireL: true }, at: [500, 1400] },
];
const P1_FRAMES = [
  { name: 'crawler', preset: 'stitcher' },
  { name: 'skimmer', preset: 'mortarman' },
  { name: 'roller', preset: 'gatling' },
  { name: 'raft', preset: 'lighthouse' },
];

/** Screenshots take ~0.5 s: freeze the sim and the effects for the capture, then resume. */
async function frozenShot(page, path) {
  await page.evaluate(() => { const g = window.__game.game; g.timeScale = 0; g.vfx?.setPaused(true); });
  await page.screenshot({ path });
  await page.evaluate(() => { const g = window.__game.game; g.timeScale = 1; g.vfx?.setPaused(false); });
}

async function pack1Shots(browser, base, dir, errors) {
  const out = `${dir}/pack1`;
  mkdirSync(out, { recursive: true });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  page.on('pageerror', (e) => errors.push(`pack1: ${e.message}`));
  await page.goto(new URL('/?seed=5&quality=medium', base).href);
  await page.waitForFunction(() => !!window.__game, null, { timeout: 30000 });
  const filter = process.env.SHOTS_PACK1;
  for (const w of P1_WEAPONS) {
    if (filter && !filter.split(',').includes(w.name)) continue;
    for (const [range, dist] of [['close', 10], ['battle', 23]]) {
      try {
        await page.evaluate(`(${P1_SETUP})(${JSON.stringify({ preset: w.preset })})`);
        await page.waitForFunction(() => window.__game.world?.mode.phase === 'active', null, { timeout: 15000 }).catch(() => {});
        await page.evaluate(`(${P1_PLACE})(${JSON.stringify({ at: [-5, 0, 0], dist, second: w.second, brain: { fireL: false, fireR: false } })})`);
        await page.waitForTimeout(700); // camera settles behind the robot
        await page.evaluate(`(${P1_CAM})(null)`);
        if (range === 'close') {
          const cam = await page.evaluate(`(${P1_SIDECAM})(${JSON.stringify(w.cam ?? { back: 8, up: 3, along: 0.55 })})`);
          await page.evaluate(`(${P1_CAM})(${JSON.stringify(cam)})`);
        }
        await page.evaluate((b) => Object.assign(window.__p1, b), { ...w.brain, ...(range === 'close' ? w.close : null) });
        let t = 0;
        for (const [k, at] of w.at.entries()) {
          await page.waitForTimeout(Math.max(0, at - t));
          t = at;
          await frozenShot(page, `${out}/${w.name}-${range}-${k + 1}.png`);
        }
        if (range === 'close') {
          // the weapon cards mid-fire (spin meter, burst pips, beam drain, twin badge)
          await page.evaluate(() => (window.__game.game.timeScale = 0));
          for (const side of ['ml', 'mr']) await page.locator(`.hz-${side} .wcol`).screenshot({ path: `${out}/hud-${w.name}-${side === 'ml' ? 'L' : 'R'}.png` }).catch(() => {});
          await page.evaluate(() => (window.__game.game.timeScale = 1));
        }
      } catch (e) {
        errors.push(`pack1 ${w.name} ${range}: ${e.message.split('\n')[0]}`);
      }
    }
  }
  for (const f of P1_FRAMES) {
    if (filter && !filter.split(',').includes(f.name)) continue;
    try {
      await page.evaluate(`(${P1_SETUP})(${JSON.stringify({ preset: f.preset })})`);
      await page.waitForFunction(() => window.__game.world?.mode.phase === 'active', null, { timeout: 15000 }).catch(() => {});
      // drive north across the open floor (yaw 0 = +z), then turn east
      await page.evaluate(`(${P1_PLACE})(${JSON.stringify({ at: [-20, 0, -12], dist: 6, side: 1.5708, brain: { yaw: 0, pitch: -0.1, move: 0 } })})`);
      await page.waitForTimeout(600);
      await page.evaluate(() => Object.assign(window.__p1, { move: 0 }));
      await page.evaluate(`(${P1_CAM})(${JSON.stringify({ follow: [6, 2.4, 2.5], lead: [0, 0, 1.5] })})`);
      await frozenShot(page, `${out}/frame-${f.name}-idle.png`);
      await page.evaluate(() => Object.assign(window.__p1, { move: 1 }));
      await page.waitForTimeout(1600);
      await frozenShot(page, `${out}/frame-${f.name}-moving.png`);
      await page.evaluate(`(${P1_CAM})(null)`);
      await page.waitForTimeout(300);
      await frozenShot(page, `${out}/frame-${f.name}-moving-game.png`);
      await page.evaluate(() => Object.assign(window.__p1, { yaw: Math.PI / 2 }));
      await page.waitForTimeout(700);
      await frozenShot(page, `${out}/frame-${f.name}-turning.png`);
    } catch (e) {
      errors.push(`pack1 frame ${f.name}: ${e.message.split('\n')[0]}`);
    }
  }
  await page.close();
}

/**
 * Perf (Stage 7): Foundry 5v5 with every robot on a pack-1 preset (bots fight normally) vs the
 * normal roster, on Medium at 1920×1080. Measures the render pass (forced GPU sync, as in
 * world.mjs perf), the whole frame (sim + effects + render) over 4 s, and live particle counts.
 */
async function pack1Perf(browser, base, dir) {
  const result = {};
  for (const variant of ['baseline', 'pack1']) {
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
    await page.goto(new URL('/?seed=9&quality=medium', base).href);
    await page.waitForFunction(() => !!window.__game, null, { timeout: 30000 });
    await page.evaluate(async (v) => {
      const { World } = await import('/src/sim/World.ts');
      const { getBotPreset } = await import('/src/sim/ai/presets.ts');
      if (v === 'pack1' && !World.__p1) {
        const ids = ['stitcher', 'sparkplug', 'mortarman', 'arcwelder', 'gatling', 'lighthouse', 'hailstorm', 'gatling', 'lighthouse', 'arcwelder'];
        const orig = World.create;
        World.create = (o) => orig.call(World, { ...o, players: o.players.map((p, i) => ({ ...p, loadout: JSON.parse(JSON.stringify(getBotPreset(ids[i % ids.length]).loadout)), ammo: undefined, condition: undefined })) });
        World.__p1 = true;
      }
      await window.__game.startMatch({ map: 'foundry2', mode: 'tdm', teamSize: 5, autoplay: true, seed: 9 });
    }, variant);
    await page.waitForFunction(() => window.__game.world && window.__game.state === 'match', null, { timeout: 40000 });
    await page.getByText('GOT IT', { exact: false }).first().click({ timeout: 1500 }).catch(() => {});
    await page.evaluate(() => (window.__game.game.timeScale = 4));
    await page.waitForFunction(() => window.__game.world?.mode.phase === 'active', null, { timeout: 60000 }).catch(() => {});
    // let the teams meet (fighting is where the effects are)
    await page.waitForTimeout(9000);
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
      // CPU cost of the effects code (event handling + per-frame emitters + buffer uploads)
      const v = g.vfx, sfx = g.sfx;
      const cost = { fx: 0, sfx: 0, n: 0 };
      const wrap = (obj, k, key) => { const o = obj[k].bind(obj); obj[k] = (...a) => { const t = performance.now(); const r = o(...a); cost[key] += performance.now() - t; return r; }; return o; };
      const u0 = wrap(v, 'update', 'fx'), h0 = wrap(v, 'handleEvents', 'fx'), s0 = wrap(sfx, 'handleEvents', 'sfx');
      const frames = await new Promise((res) => {
        const dts = [];
        let last = performance.now();
        const t0 = last;
        const tick = () => {
          const now = performance.now();
          dts.push(now - last);
          last = now;
          if (now - t0 < 4000) requestAnimationFrame(tick);
          else res(dts);
        };
        requestAnimationFrame(tick);
      });
      v.update = u0; v.handleEvents = h0; sfx.handleEvents = s0;
      frames.sort((a, b) => a - b);
      const w = window.__game.world;
      const shots = w.robots.reduce((n, x) => n + x.weapons.reduce((m, y) => m + (y?.shotsFired ?? 0), 0), 0);
      return {
        renderMsMean: +(times.reduce((a, b) => a + b, 0) / times.length).toFixed(2),
        renderMsP95: +times[Math.floor(times.length * 0.95)].toFixed(2),
        frameMsMean: +(frames.reduce((a, b) => a + b, 0) / frames.length).toFixed(2),
        frameMsP95: +frames[Math.floor(frames.length * 0.95)].toFixed(2),
        fps: +(1000 / (frames.reduce((a, b) => a + b, 0) / frames.length)).toFixed(1),
        fxCpuMsPerFrame: +(cost.fx / frames.length).toFixed(3),
        sfxCpuMsPerFrame: +(cost.sfx / frames.length).toFixed(3),
        drawCalls: r.renderer.info.render.calls,
        robots: w.robots.length,
        alive: w.robots.filter((x) => x.alive).length,
        shotsFired: shots,
        weapons: [...new Set(w.robots.flatMap((x) => x.weapons.map((_, i) => x.weaponStats(i)?.barrel.id).filter(Boolean)))].join(','),
      };
    });
    await page.screenshot({ path: `${dir}/pack1/perf-${variant}.png` });
    result[variant] = res;
    await page.close();
  }
  writeFileSync(`${dir}/pack1/perf.json`, JSON.stringify(result, null, 2));
  console.log('[hud shots] pack1 perf', JSON.stringify(result));
}

export default async function hudShots({ browser, base, out, only }) {
  const dir = out; // the runner passes shots/hud/
  mkdirSync(dir, { recursive: true });
  const errors = [];
  // SHOTS_HUD=hud,modes picks sections and SHOTS_HUD_STATES=recap,killcam picks HUD states (all by default)
  const sections = only ?? process.env.SHOTS_HUD;
  const want = (k) => !sections || sections.split(',').includes(k);
  const states = process.env.SHOTS_HUD_STATES?.split(',');

  // 1) theme sample
  if (want('theme')) {
    for (const s of SIZES) {
      const page = await browser.newPage({ viewport: { width: s.width, height: s.height } });
      page.on('pageerror', (e) => errors.push(`theme: ${e.message}`));
      await page.goto(new URL('/src/client/ui/theme/sample.html', base).href);
      await page.waitForTimeout(600);
      await page.screenshot({ path: `${dir}/theme-${s.name}.png`, fullPage: s.name === '1920' });
      await page.close();
    }
  }

  // 2) HUD states at three sizes (two-arm starter, then a four-arm robot)
  if (want('hud')) {
    for (const s of SIZES) {
      const page = await browser.newPage({ viewport: { width: s.width, height: s.height } });
      page.on('pageerror', (e) => errors.push(`hud: ${e.message}`));
      for (const [name, fn] of Object.entries(STATES)) {
        if (states && !states.includes(name)) continue;
        // retry once: a dev-server reload (other agents editing) can interrupt a capture
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            await startFrozenMatch(page, base, { loadout: name === 'full' || name === 'damaged' || name === 'weapons' ? FOUR_ARM : null });
            await page.evaluate(`(${SHOT_DEATH})()`);
            await page.evaluate(`(${fn})()`);
            await page.waitForTimeout(350);
            await page.screenshot({ path: `${dir}/hud-${name}-${s.name}.png` });
            break;
          } catch (e) {
            if (attempt === 1) errors.push(`hud ${name} ${s.name}: ${e.message.split('\n')[0]}`);
          }
        }
      }
      await page.close();
    }
  }

  // 3) each mode once
  if (want('modes')) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    page.on('pageerror', (e) => errors.push(`modes: ${e.message}`));
    await page.goto(new URL('/?seed=3', base).href);
    await page.waitForFunction(() => !!window.__game, null, { timeout: 30000 });
    const modes = await page.evaluate(async () => (await import('/src/sim/modes/index.ts')).listModes().map((m) => m.id));
    for (const mode of modes) {
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          await startFrozenMatch(page, base, { mode });
          await page.screenshot({ path: `${dir}/hud-mode-${mode}.png` });
          break;
        } catch (e) {
          if (attempt === 1) errors.push(`mode ${mode}: ${e.message.split('\n')[0]}`);
        }
      }
    }
    await page.close();
  }

  // 3b) mode intro sentence and objective markers (Stage 5 QA round 2)
  if (want('intro') || want('markers')) {
    const report = [];
    for (const s of SIZES.filter((x) => x.name !== '800')) {
      const page = await browser.newPage({ viewport: { width: s.width, height: s.height } });
      page.on('pageerror', (e) => errors.push(`intro/markers: ${e.message}`));
      for (const mode of ['tdm', 'batteries', 'bombs']) {
        try {
          await startFrozenMatch(page, base, { mode, map: 'frostworks2' });
          // The first-battle controls card is not what these shots are about.
          await page.evaluate(() => window.__game.game?.overlay?.hideControls?.());
          if (want('intro')) {
            const m = await page.evaluate(async (md) => {
              const info = (await import('/src/sim/modes/index.ts')).getModeInfo(md);
              window.__hud.showBanner('FIGHT', info.description, 999);
              await new Promise((r) => setTimeout(r, 450));
              const sub = document.querySelector('.big-sub');
              const r = sub.getBoundingClientRect();
              const lh = parseFloat(getComputedStyle(sub).lineHeight);
              const boxes = [...document.querySelectorAll('.om')].filter((e) => e.style.display !== 'none').map((e) => { const b = e.getBoundingClientRect(); return { text: e.textContent, l: b.left, t: b.top, r: b.right, b: b.bottom }; });
              const hit = (a, b) => a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b;
              const subBox = { l: r.left, t: r.top, r: r.right, b: r.bottom };
              const markerOverlap = boxes.some((a, i) => hit(a, subBox) || boxes.some((b, j) => j > i && hit(a, b)));
              return { left: r.left, right: r.right, width: r.width, lines: Math.round(r.height / lh), vw: innerWidth, markers: boxes.map((b) => b.text), markerOverlap };
            }, mode);
            report.push({ shot: `intro-${mode}-${s.name}`, ...m, ok: m.left >= 0 && m.right <= m.vw && m.width <= 0.6 * m.vw + 1 && m.lines <= 3 && !m.markerOverlap });
            await page.screenshot({ path: `${dir}/intro-${mode}-${s.name}.png` });
            await page.evaluate(() => window.__hud.showBanner('', '', 0));
          }
          if (want('markers') && mode !== 'tdm') {
            // Put objectives into busy states: a planted bomb on a target (+ a carried one),
            // or a stolen battery, then look forward, sideways and backwards.
            await page.evaluate((md) => {
              const g = window.__game, w = g.world, me = w.getRobot(g.localId), objs = w.mode.objectives;
              const foe = me.team === 'red' ? 'blue' : 'red';
              if (md === 'bombs') {
                const myBomb = objs.find((o) => o.id === `bomb-${me.team}`), theirTarget = objs.find((o) => o.id === `target-${foe}`);
                myBomb.state = 'planted'; myBomb.timer = 34; myBomb.pos = [...theirTarget.pos]; theirTarget.state = 'armed';
                const carrier = w.robots.find((r) => r.team === foe && r.alive);
                const theirBomb = objs.find((o) => o.id === `bomb-${foe}`);
                theirBomb.state = 'carried'; theirBomb.carrierId = carrier.id; carrier.modeData.carrying = theirBomb.id;
              } else {
                const theirBat = objs.find((o) => o.id === `battery-${foe}`);
                const mate = w.robots.find((r) => r.team === me.team && r.alive && r.id !== me.id);
                theirBat.state = 'carried'; theirBat.carrierId = mate.id; mate.modeData.carrying = theirBat.id;
              }
            }, mode);
            const base0 = await page.evaluate(() => { const g = window.__game; return g.world.getRobot(g.localId).aimYaw; });
            for (const [view, dy] of [['ahead', 0], ['side', Math.PI / 2], ['behind', Math.PI]]) {
              await page.evaluate((y) => { const g = window.__game, me = g.world.getRobot(g.localId); me.aimYaw = y; me.prevInput.aimYaw = y; if (g.game?.camera) g.game.camera.yaw = y; }, base0 + dy);
              await page.waitForTimeout(400);
              const marks = await page.evaluate(() => [...document.querySelectorAll('.om')].filter((e) => e.style.display !== 'none').map((e) => {
                const r = e.getBoundingClientRect();
                return { text: e.textContent, l: r.left, t: r.top, r: r.right, b: r.bottom };
              }));
              const inside = marks.every((m) => m.l >= 0 && m.t >= 0 && m.r <= s.width && m.b <= s.height);
              const overlap = marks.some((a, i) => marks.some((b, j) => j > i && a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b));
              report.push({ shot: `markers-${mode}-${view}-${s.name}`, labels: marks.map((m) => m.text), ok: inside && !overlap, inside, overlap });
              await page.screenshot({ path: `${dir}/markers-${mode}-${view}-${s.name}.png` });
            }
          }
        } catch (e) {
          errors.push(`intro/markers ${mode} ${s.name}: ${e.message.split('\n')[0]}`);
        }
      }
      await page.close();
    }
    writeFileSync(`${dir}/intro-markers-report.json`, JSON.stringify(report, null, 2));
    const bad = report.filter((r) => !r.ok);
    console.log(`[hud shots] intro/markers: ${report.length} checks, ${bad.length} failing${bad.length ? ': ' + bad.map((b) => b.shot).join(', ') : ''}`);
  }

  // 4) effect close-ups on the fx bench
  if (want('fx')) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    page.on('pageerror', (e) => errors.push(`fx: ${e.message}`));
    await page.goto(new URL('/src/client/render/vfx/bench.html', base).href);
    await page.waitForFunction(() => window.__fxBench?.ready, null, { timeout: 30000 });
    const scenes = await page.evaluate(() => window.__fxBench.scenes());
    // Content pack 1 close-ups (scenes named p1-*) go to pack1/ (Stage 7 effects).
    mkdirSync(`${dir}/pack1`, { recursive: true });
    const filter = process.env.SHOTS_FX;
    for (const sc of scenes) {
      if (filter && !sc.name.startsWith(filter)) continue;
      await page.evaluate((n) => window.__fxBench.play(n), sc.name);
      await page.waitForTimeout(sc.at ?? 120);
      const p1 = sc.name.startsWith('p1-');
      await page.screenshot({ path: p1 ? `${dir}/pack1/fx-${sc.name.slice(3)}.png` : `${dir}/fx-${sc.name}.png` });
    }
    await page.close();
  }

  // 5) offline audio report
  if (want('audio')) {
    const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
    page.on('pageerror', (e) => errors.push(`audio: ${e.message}`));
    await page.goto(new URL('/src/client/audio/bench.html', base).href);
    await page.waitForFunction(() => window.__audioBench?.ready, null, { timeout: 30000 });
    const report = await page.evaluate(() => window.__audioBench.renderAll());
    writeFileSync(`${dir}/audio-report.json`, JSON.stringify(report, null, 2));
    const bad = report.filter((r) => !r.ok);
    console.log(`[hud shots] audio: ${report.length} sounds rendered, ${bad.length} failing`);
    for (const b of bad) console.log(`  ${b.name}: peak ${b.peak.toFixed(3)} dur ${b.duration.toFixed(2)} ${b.issue}`);
    await page.close();
  }

  // 6) Stage 7: content pack 1 weapons / frames in game, and the perf comparison
  if (want('pack1')) await pack1Shots(browser, base, dir, errors);
  if (want('pack1perf')) {
    mkdirSync(`${dir}/pack1`, { recursive: true });
    await pack1Perf(browser, base, dir);
  }

  if (errors.length) console.log(`[hud shots] page errors:\n  ${errors.join('\n  ')}`);
  console.log(`[hud shots] saved to ${dir}`);
}
