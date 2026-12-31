// Gamepad browser check (issue #60): `npm run check:gamepad [-- url|path]`.
//
// Headless Chrome plays an offline quick match with a FAKE gamepad: the page's
// navigator.getGamepads is replaced before the game loads, by a "standard" pad whose sticks and
// buttons the script sets (window.__pad), with a vibration actuator that records its effects.
// The mouse is never captured. Checks, in order:
//   - plugging the pad in mid-match makes it the device in use, hides the cursor over the battle
//     view and closes the controls card on the first input
//   - half left-stick tilt sends a moveY below 1 and drives at about half speed; full tilt 1
//   - the right stick turns the camera (yaw and pitch) at a rate
//   - issue #68: aim slowdown is off by default; turned on, the stick turns slower with an enemy
//     on the reticle and at full rate without one, and with the stick at rest the camera never
//     moves (the pad is remembered as seen, so Settings shows its stick rows, #67)
//   - RT / LT fire the right / left guns without the pointer lock; the D-pad toggles a weapon
//   - taking damage rumbles; a pad without an actuator (Firefox) is skipped without errors
//   - Menu opens and closes the pause menu
//   - pulling the pad out pauses; plugging it back and pressing Menu resumes
//   - the keyboard still drives with the pad at rest
//
// Then (issue #65) the garage and the menus with the pad alone, from a fresh garage: the first
// press lands on PLAY; RB / LB step through the garage screens; the robot-name box ("press A
// to type", A engages, B lets go, B closes, the focus comes back); buying a part in the Store;
// a focused workbench tile shows its tooltip; a Settings slider moves with left / right; PLAY →
// Practice vs bots (the focus survives the panel's redraws) → Start battle; the pause menu with
// Settings over it, Resume and Leave; and a short keyboard-only pass (arrows, Tab, Enter, Esc).
//
//   - issue #64: while the pad is in use every prompt (HUD device and weapon keys, the controls
//     card) shows pad glyphs; a key flips them back to key caps
//   - issue #66: rebinding a pad button through Settings → Bindings, with the pad alone too (A on
//     a focused slot listens and binds nothing; B while listening binds, it does not back out; the
//     press that made the binding is not also a confirm): the slot takes the pressed
//     button, the rebound button does the action, the old one no longer does, the HUD follows;
//     and on the keyboard: a key is bound, a key in use is offered as a swap, Esc closes only the
//     bindings panel, the rebound key works and the HUD shows it
// Fails (exit 1) on any failed step or console error / warning. Screenshots: shots/gamepad/.
import { chromium } from 'playwright-core';
import { gpuArgs } from './chrome-gpu.ts';
import { mkdirSync } from 'node:fs';

const arg = process.argv[2] ?? '/?quick=1';
const out = 'shots/gamepad';
mkdirSync(out, { recursive: true });

let server = null;
let url = arg;
if (!/^https?:/.test(arg)) {
  const { createServer } = await import('vite');
  server = await createServer({ server: { port: 0, strictPort: false, hmr: false, watch: null }, logLevel: 'warn' });
  await server.listen();
  url = new URL(arg, server.resolvedUrls?.local?.[0] ?? `http://localhost:${server.config.server.port}/`).href;
}
console.log('checking', url);

// Standard-mapping indices (src/client/padMapping.ts STD)
const B = { A: 0, B: 1, X: 2, Y: 3, LB: 4, RB: 5, LT: 6, RT: 7, MENU: 9, UP: 12, DOWN: 13, LEFT: 14, RIGHT: 15 };

/** What the prompts show (issue #64): pad glyph or key cap, spoken name and text. */
function readPrompts() {
  const of = (sel) => [...document.querySelectorAll(sel)].map((e) => ({ pad: e.classList.contains('pr-pad'), svg: !!e.querySelector('svg'), name: e.getAttribute('aria-label') ?? '', text: e.textContent ?? '' }));
  return { dev: of('.dev-k'), wpn: of('.wpn-key'), card: of('.g-controls [data-prompt]') };
}

/** Replaces navigator.getGamepads in the page with the fake pad (runs before the game's code). */
function installFakePad() {
  window.__pad = { connected: false, actuator: true, id: 'Fake pad (STANDARD GAMEPAD Vendor: 045e Product: 0b13)', axes: [0, 0, 0, 0], buttons: new Array(17).fill(0) };
  window.__rumbles = [];
  const snapshot = () => {
    const p = window.__pad;
    if (!p.connected) return [null, null, null, null];
    // like Chrome: the timestamp moves only when the pad's data changes
    const key = `${p.axes.join()}|${p.buttons.join()}`;
    if (key !== p.key) {
      p.key = key;
      p.ts = performance.now();
    }
    const gp = { index: 0, id: p.id, mapping: 'standard', connected: true, timestamp: p.ts, axes: p.axes.slice(), buttons: p.buttons.map((v) => ({ pressed: v > 0.118, touched: v > 0, value: v })) };
    if (p.actuator) gp.vibrationActuator = { effects: ['dual-rumble'], playEffect: (type, params) => (window.__rumbles.push({ type, ...params }), Promise.resolve('complete')) };
    return [gp, null, null, null];
  };
  Object.defineProperty(Navigator.prototype, 'getGamepads', { value: snapshot, configurable: true, writable: true });
}

const failures = [];
const check = (ok, what, detail = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures.push(what);
};

/**
 * Issue #65: the garage and the menus with the pad alone (and a short keyboard-only pass). The
 * script only presses pad buttons; `padTo` steers with the D-pad the way a player looking at the
 * screen would (towards the element it wants), and fails if the focus cannot get there.
 */
async function menuPhase(browser) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  page.on('console', (m) => (m.type() === 'error' || m.type() === 'warning') && errors.push(`[${m.type()}] ${m.text()}`));
  page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));
  await page.addInitScript(installFakePad);
  await page.goto(new URL('/?onboarding=0', url).href);
  await page.waitForFunction(() => window.__game?.state === 'garage' && document.querySelector('[data-action="play"]'), null, { timeout: 120000 });
  await page.waitForTimeout(500);

  const button = (i, v) => page.evaluate(([i, v]) => (window.__pad.buttons[i] = v), [i, v]);
  const tap = async (i, hold = 90) => {
    await button(i, 1);
    await page.waitForTimeout(hold);
    await button(i, 0);
    await page.waitForTimeout(110);
  };
  const st = () => page.evaluate(() => {
    const gm = window.__game.game;
    const a = document.activeElement;
    const tip = document.querySelector('.g-tip');
    const hint = document.querySelector('.nav-hint');
    return {
      state: gm.state,
      screen: gm.garageScreen,
      paused: gm.paused,
      credits: gm.profile.data.credits,
      loose: Object.values(gm.profile.data.inventory).reduce((s, n) => s + n, 0),
      master: gm.profile.data.settings.masterVolume,
      focus: a && a !== document.body ? a.outerHTML.slice(0, 120) : '(none)',
      modal: [...document.querySelectorAll('.by-modal')].filter((m) => m.getClientRects().length).length,
      nav: document.documentElement.dataset.nav ?? '',
      tip: tip && tip.style.display !== 'none' ? tip.textContent.trim().slice(0, 60) : '',
      hint: hint && hint.style.display !== 'none' ? hint.textContent : '',
      ring: a && a !== document.body ? getComputedStyle(a).outlineStyle : 'none',
    };
  });
  const focused = (sel) => page.evaluate((sel) => !!document.activeElement?.matches(sel), sel);
  /** D-pad towards the first visible element matching `sel` until it has the focus. */
  const padTo = async (sel, what = sel) => {
    const trail = [];
    for (let i = 0; i < 30; i++) {
      trail.push((await st()).focus.replace(/\s+/g, ' ').slice(0, 70));
      const d = await page.evaluate((sel) => {
        const t = [...document.querySelectorAll(sel)].find((e) => e.getClientRects().length && !e.disabled);
        const a = document.activeElement;
        if (!t) return 'missing';
        if (a === t) return 'done';
        if (!a || a === document.body) return 'down';
        const p = a.getBoundingClientRect();
        const q = t.getBoundingClientRect();
        const dy = q.top + q.height / 2 - (p.top + p.height / 2);
        const dx = q.left + q.width / 2 - (p.left + p.width / 2);
        const overlapY = q.top < p.bottom && q.bottom > p.top;
        if (!overlapY && Math.abs(dy) > 4 && Math.abs(dx) < 2 * Math.abs(dy)) return dy > 0 ? 'down' : 'up';
        return dx > 0 ? 'right' : 'left';
      }, sel);
      if (d === 'done') return true;
      if (d === 'missing') break;
      const before = (await st()).focus;
      await tap({ up: B.UP, down: B.DOWN, left: B.LEFT, right: B.RIGHT }[d]);
      if ((await st()).focus === before) {
        // blocked that way (something in between): try across first
        const alt = d === 'up' || d === 'down' ? [B.RIGHT, B.LEFT] : [B.DOWN, B.UP];
        for (const b of alt) {
          await tap(b);
          if ((await st()).focus !== before) break;
        }
      }
    }
    check(false, `pad reaches ${what}`, `went through:\n      ${trail.join('\n      ')}`);
    return false;
  };

  try {
    await page.evaluate(() => {
      window.__pad.connected = true;
      window.dispatchEvent(new Event('gamepadconnected'));
    });
    await page.waitForTimeout(100);
    // --- the first press lands on PLAY, with a ring
    await tap(B.DOWN);
    let s = await st();
    check(await focused('[data-action="play"]'), 'the first D-pad press lands on PLAY', s.focus);
    check(s.nav === 'pad' && s.ring === 'solid', 'the pad focus shows a ring', `${s.nav} ${s.ring}`);

    // --- RB to Build robot; rename: a text field says "press A to type"
    await tap(B.RB);
    check((await st()).screen === 'build', 'RB: the next garage screen (Build robot)', (await st()).screen);
    if (await padTo('[data-action="rename"]', 'the robot name')) {
      await tap(B.A);
      s = await st();
      check(s.modal === 1 && (await focused('.by-modal input')), 'A on the name opens the rename box, focus in its field', s.focus);
      check(/Press A to type/.test(s.hint), 'a text field hints "Press A to type"', s.hint);
      await tap(B.A);
      check(/keyboard/.test((await st()).hint), 'A engages the field for typing', (await st()).hint);
      await tap(B.DOWN);
      check(await focused('.by-modal input'), 'an engaged field keeps the focus on D-pad');
      await tap(B.B);
      check(/Press A/.test((await st()).hint) && (await st()).modal === 1, 'B lets the field go, the box stays');
      await tap(B.B);
      s = await st();
      check(s.modal === 0 && (await focused('[data-action="rename"]')), 'B again closes the box; focus back on the name', s.focus);
    }

    // --- RB to the Store; buy the selected part
    for (let i = 0; i < 4; i++) await tap(B.RB);
    check((await st()).screen === 'store', 'RB through the tabs to the Store', (await st()).screen);
    const before = await st();
    if (await padTo('[data-action="buy"]:not([disabled])', 'the Buy button')) {
      await tap(B.A);
      await page.waitForTimeout(200);
      s = await st();
      check(s.credits < before.credits && s.loose === before.loose + 1, 'A buys the part', `credits ${before.credits} → ${s.credits}, loose parts ${before.loose} → ${s.loose}`);
      check(s.focus !== '(none)', 'the focus survives the redraw after buying', s.focus);
    }
    await page.screenshot({ path: `${out}/menu-store.png` });

    // --- the Workbench: a focused part tile shows its tooltip
    for (let i = 0; i < 3; i++) await tap(B.LB);
    check((await st()).screen === 'workbench', 'LB back to the Workbench', (await st()).screen);
    if (await padTo('[data-tip-part]', 'a part tile')) {
      s = await st();
      check(s.tip.length > 0, 'a focused part tile shows its tooltip', s.tip);
      await page.screenshot({ path: `${out}/menu-workbench-tip.png` });
    }

    // --- B back to the hub; Settings: a slider moves with left / right; B closes, focus returns
    await tap(B.B);
    if ((await st()).screen !== 'hub') await tap(B.B);
    check((await st()).screen === 'hub', 'B goes back to the garage hub', (await st()).screen);
    if (await padTo('[data-action="settings"]', 'Settings')) {
      await tap(B.A);
      s = await st();
      check(s.modal === 1 && (await focused('.g-settings [data-m="close"]')), 'Settings opens with the focus on Done', s.focus);
      if (await padTo('.g-settings input[data-k="masterVolume"]', 'the master volume slider')) {
        const m0 = (await st()).master;
        await tap(B.LEFT);
        const m1 = (await st()).master;
        check(m1 < m0, 'left turns the slider down (no holding)', `${m0} → ${m1}`);
        await tap(B.RIGHT);
        check((await st()).master === m0, 'right turns it back up', `${(await st()).master}`);
        check(/to adjust/.test((await st()).hint), 'a slider hints how to adjust it', (await st()).hint);
      }
      await tap(B.B);
      s = await st();
      check(s.modal === 0 && (await focused('[data-action="settings"]')), 'B closes Settings; focus back on its button', s.focus);
    }

    // --- PLAY → Practice vs bots → Start battle
    await padTo('[data-action="play"]', 'PLAY');
    await tap(B.A);
    check((await st()).modal === 1, 'A on PLAY opens the Play panel', (await st()).focus);
    if (await padTo('[data-play="practice"]', 'Practice vs bots')) {
      await tap(B.A);
      await page.waitForTimeout(150);
      s = await st();
      check(await focused('.g-custom [data-m="start"]'), 'Practice vs bots opens with the focus on Start battle', s.focus);
      // a choice redraws the whole panel: the focus stays on the picked card
      if (await padTo('.g-custom [data-k="teamSize"][data-v="1"]', 'the 1v1 team size')) {
        await tap(B.A);
        await page.waitForTimeout(100);
        check(await focused('.g-custom [data-k="teamSize"][data-v="1"]'), 'picking a choice keeps the focus on it', (await st()).focus);
        await tap(B.RB);
        check(await focused('.g-custom [data-k="teamSize"][data-v="1"].is-active'), 'RB leaves a row of choices alone (a setting, not tabs)', (await st()).focus);
      }
      await padTo('.g-custom [data-m="start"]', 'Start battle');
      await tap(B.A);
    }
    await page.waitForFunction(() => window.__game?.state === 'match' && window.__game.world?.mode.phase === 'active', null, { timeout: 120000 });
    await page.waitForTimeout(400);

    // --- the pause menu with the pad: Settings over it and back, Resume, then Leave
    await tap(B.MENU);
    await page.waitForTimeout(100);
    s = await st();
    check(s.paused && (await focused('[data-action="resume"]')), 'Menu pauses with the focus on Resume', s.focus);
    if (await padTo('.g-pause [data-action="settings"]', 'the pause menu Settings')) {
      await tap(B.A);
      check((await st()).modal === 2, 'A opens Settings over the pause menu');
      await tap(B.B);
      s = await st();
      check(s.modal === 1 && s.paused && (await focused('.g-pause [data-action="settings"]')), 'B closes Settings, back on the pause menu button', s.focus);
    }
    await padTo('[data-action="resume"]', 'Resume');
    await tap(B.A);
    check(!(await st()).paused, 'A on Resume resumes the battle');
    await page.waitForTimeout(400);
    await tap(B.MENU);
    if (await padTo('.g-pause [data-action="leave"]', 'Leave')) {
      await tap(B.A);
      await page.waitForFunction(() => window.__game?.state === 'garage', null, { timeout: 20000 }).catch(() => undefined);
      check((await st()).state === 'garage', 'A on Leave goes back to the garage', (await st()).state);
    }
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${out}/menu-back.png` });

    // --- the keyboard alone: arrows move the focus, Enter opens PLAY, Esc closes it, focus returns
    await page.evaluate(() => (window.__pad.connected = false));
    await page.waitForTimeout(100);
    await page.keyboard.press('ArrowUp');
    await page.waitForTimeout(100);
    let k = 0;
    while (!(await focused('[data-action="play"]')) && k++ < 12) {
      await page.keyboard.press('Tab');
    }
    check(await focused('[data-action="play"]'), 'the keyboard reaches PLAY', (await st()).focus);
    await page.keyboard.press('Enter');
    await page.waitForTimeout(150);
    check((await st()).modal === 1, 'Enter opens the Play panel');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowRight');
    check(await focused('.g-play [data-play], .g-play [data-play-close]'), 'arrows move the focus inside the panel', (await st()).focus);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(150);
    s = await st();
    check(s.modal === 0 && (await focused('[data-action="play"]')), 'Esc closes it; the focus goes back to PLAY', s.focus);
  } catch (e) {
    failures.push(`menu phase exception: ${e.message}`);
    console.log(e);
  } finally {
    await page.close();
  }
}

const browser = await chromium.launch({ channel: 'chrome', headless: true, args: [...gpuArgs(), '--enable-gpu'] });
const errors = [];
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  page.on('console', (m) => (m.type() === 'error' || m.type() === 'warning') && errors.push(`[${m.type()}] ${m.text()}`));
  page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));
  await page.addInitScript(installFakePad);
  await page.goto(url);
  await page.waitForFunction(() => window.__game?.state === 'match' && window.__game.world?.mode.phase === 'active', null, { timeout: 120000 });
  await page.waitForTimeout(500);

  const pad = (patch) => page.evaluate((p) => Object.assign(window.__pad, p), patch);
  const button = (i, v) => page.evaluate(([i, v]) => (window.__pad.buttons[i] = v), [i, v]);
  const tap = async (i) => {
    await button(i, 1);
    await page.waitForTimeout(120);
    await button(i, 0);
    await page.waitForTimeout(120);
  };
  const axes = (a) => page.evaluate((a) => (window.__pad.axes = a), a);
  const g = () => page.evaluate(() => {
    const gm = window.__game.game;
    const me = window.__game.world.getRobot(window.__game.localId);
    return { device: gm.input.device, paused: gm.paused, yaw: gm.camera.yaw, pitch: gm.camera.pitch, cursor: document.querySelector('canvas')?.style.cursor ?? '', locked: !!document.pointerLockElement, speed: Math.hypot(me.vel[0], me.vel[2]) / me.stats.topSpeed, shots: me.weapons.map((w) => w.shotsFired), card: gm.overlay.controlsShown, alive: me.alive };
  });
  // Every input frame the game builds from here on (to read what the sim / server would get).
  await page.evaluate(() => {
    const inp = window.__game.game.input;
    const build = inp.buildFrame.bind(inp);
    window.__frames = [];
    inp.buildFrame = (...a) => {
      const f = build(...a);
      window.__frames.push(f);
      return f;
    };
  });
  const frames = () => page.evaluate(() => window.__frames.splice(0));

  // --- plug in mid-match; the controls card goes on the first pad input
  await page.evaluate(() => window.__game.game.overlay.showControls(false));
  check((await g()).card, 'controls card up before the pad');
  await pad({ connected: true });
  await tap(B.A);
  let s = await g();
  check(s.device === 'pad', 'pad plugged in mid-match is the device in use', s.device);
  check(s.cursor === 'none', 'cursor hidden over the battle view', JSON.stringify(s.cursor));
  check(!s.card, 'controls card closed on the first pad input');
  let pr = await page.evaluate(readPrompts);
  check(pr.dev.length === 2 && pr.dev.every((d) => d.pad && d.svg), 'HUD device keys show pad glyphs while the pad is in use', pr.dev.map((d) => d.name).join(', '));
  check(pr.dev[0]?.name === 'left bumper' && pr.dev[1]?.name === 'right bumper', 'an Xbox pad (vendor 045e) names LB / RB');
  check(pr.wpn.length > 0 && pr.wpn.every((d) => d.pad && d.svg), 'HUD weapon keys show the D-pad', pr.wpn.map((d) => d.name).join(', '));
  check(pr.card.length >= 10 && pr.card.every((d) => d.pad), 'the controls card flipped to pad glyphs too', `${pr.card.filter((d) => d.pad).length}/${pr.card.length}`);
  await page.screenshot({ path: `${out}/pad-prompts.png` });

  // --- half tilt, then full tilt
  await frames();
  await axes([0, -0.5, 0, 0]);
  await page.waitForTimeout(1500);
  s = await g();
  let f = await frames();
  const halfY = f.slice(-10).map((x) => x.moveY);
  check(halfY.every((y) => y > 0.4 && y < 0.5), 'half tilt sends moveY ≈ 0.44', halfY.slice(-3).map((y) => y.toFixed(3)).join(' '));
  check(s.speed > 0.3 && s.speed < 0.6, 'half tilt drives at about half speed', `${(s.speed * 100).toFixed(0)}% of top speed`);
  await axes([0, -1, 0, 0]);
  await page.waitForTimeout(800);
  f = await frames();
  check(f.slice(-5).every((x) => x.moveY === 1), 'full tilt sends moveY 1');
  await axes([0, 0, 0, 0]);
  await page.waitForTimeout(200);

  // --- look
  const y0 = (await g()).yaw;
  const t0 = Date.now();
  await axes([0, 0, 1, 0]);
  await page.waitForTimeout(500);
  await axes([0, 0, 0, 0]);
  const dt = (Date.now() - t0) / 1000;
  s = await g();
  const dyaw = s.yaw - y0;
  // 200°/s, plus the turn acceleration held at full tilt: +160°/s ramped in from 0.1 s over 0.25 s (padMapping.ts TurnRamp)
  const ramped = (t) => { const a = Math.min(Math.max(t - 0.1, 0), 0.25); return (a * a) / 0.5 + Math.max(0, t - 0.35); };
  const expect = (-(200 * dt + 160 * ramped(dt)) * Math.PI) / 180;
  check(dyaw < expect * 0.5 && dyaw > expect * 1.3, 'right stick turns the camera at about 200°/s, faster held at full tilt', `${((dyaw * 180) / Math.PI).toFixed(0)}° in ${dt.toFixed(2)} s (about ${((-expect * 180) / Math.PI).toFixed(0)}° expected)`);
  const p0 = s.pitch;
  await axes([0, 0, 0, -1]);
  await page.waitForTimeout(250);
  await axes([0, 0, 0, 0]);
  check((await g()).pitch > p0 + 0.05, 'stick up looks up');

  // --- issue #68: aim slowdown. Off by default; on, the stick turns slower over an enemy, and with
  // the stick at rest the camera never moves. An enemy is held 8 m ahead on the reticle every frame
  // (a page loop after the game's), in a direction with nothing in the way.
  const settingsNow = () => page.evaluate(() => ({ ...window.__game.profile.data.settings.pad }));
  check((await settingsNow()).slowdown === false, 'aim slowdown is off by default');
  check((await settingsNow()).seen === true, 'a pad that drove the battle is remembered (Settings shows the stick rows)');
  const held = await page.evaluate(() => {
    const gm = window.__game.game;
    const w = window.__game.world;
    const me = w.getRobot(window.__game.localId);
    const foe = w.robots.find((r) => r.alive && r.team !== me.team && r.effects.veil <= 0);
    if (!foe) return false;
    const dir = (yaw, pitch) => [Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)];
    const o = gm.camera.origin;
    let clear = null;
    for (let k = 0; k < 16 && clear === null; k++) {
      const yaw = (k * Math.PI) / 8;
      const d = dir(yaw, 0);
      if (w.physics.lineOfSight(o, [o[0] + d[0] * 14, o[1], o[2] + d[2] * 14])) clear = yaw;
    }
    if (clear === null) return false;
    gm.camera.yaw = clear;
    gm.camera.pitch = 0;
    window.__foe = { id: foe.id, on: false, dist: 8 };
    const loop = () => {
      const h = window.__foe;
      if (h.on) {
        const f = w.getRobot(h.id);
        const d = dir(gm.camera.yaw, gm.camera.pitch);
        const c = gm.camera.origin;
        f.pos = [c[0] + d[0] * h.dist, c[1] + d[1] * h.dist - (f.hoverHeight + 1.2), c[2] + d[2] * h.dist];
        f.vel = [0, 0, 0];
      }
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
    return true;
  });
  check(held, 'an enemy and a clear direction for the slowdown check');
  const hold = (on) => page.evaluate((on) => (window.__foe.on = on), on);
  const slowdown = (on) => page.evaluate((on) => (window.__game.profile.data.settings.pad.slowdown = on), on);
  /** Degrees per second the right stick at `x` turns over ~0.6 s. */
  const turnRate = async (x = 0.6) => {
    const a = await g();
    const ta = Date.now();
    await axes([0, 0, x, 0]);
    await page.waitForTimeout(600);
    await axes([0, 0, 0, 0]);
    const b = await g();
    return (Math.abs(b.yaw - a.yaw) * 180) / Math.PI / ((Date.now() - ta) / 1000);
  };
  await hold(true);
  await page.waitForTimeout(200);
  const offRate = await turnRate();
  await slowdown(true);
  const onRate = await turnRate();
  await hold(false);
  await page.waitForTimeout(100);
  const awayRate = await turnRate();
  const ratio = onRate / Math.max(1e-6, offRate);
  check(ratio > 0.4 && ratio < 0.8, 'with slowdown on, the stick turns slower over an enemy', `${offRate.toFixed(0)}°/s off, ${onRate.toFixed(0)}°/s on (×${ratio.toFixed(2)})`);
  check(awayRate / Math.max(1e-6, offRate) > 0.85, 'with no enemy on the reticle, the stick turns at its full rate', `${awayRate.toFixed(0)}°/s`);
  // stick at rest with an enemy held on the reticle: the camera never moves by itself
  await hold(true);
  await page.waitForTimeout(150);
  const r0 = await g();
  await page.waitForTimeout(1000);
  const r1 = await g();
  check(r1.yaw === r0.yaw && r1.pitch === r0.pitch, 'with the stick at rest the camera never moves, an enemy on the reticle or not', `Δyaw ${r1.yaw - r0.yaw}, Δpitch ${r1.pitch - r0.pitch}`);
  await hold(false);
  await slowdown(false);

  // --- fire without the pointer lock, a weapon toggle
  await frames();
  const shots0 = (await g()).shots;
  await button(B.RT, 1);
  await page.waitForTimeout(400);
  await button(B.RT, 0);
  await button(B.LT, 0.8);
  await page.waitForTimeout(400);
  await button(B.LT, 0);
  await page.waitForTimeout(100);
  f = await frames();
  s = await g();
  check(!s.locked, 'the mouse was never captured');
  check(f.some((x) => x.fireR && !x.fireL), 'RT fires the right guns');
  check(f.some((x) => x.fireL && !x.fireR), 'LT fires the left guns');
  check(s.shots.some((n, i) => n > shots0[i]), 'the robot fired', `${shots0.join(',')} → ${s.shots.join(',')}`);
  await tap(B.UP);
  check((await frames()).some((x) => x.weaponToggle === 1), 'D-pad up toggles weapon 1');
  await tap(B.UP); // and back on

  // --- rumble on damage; a pad without an actuator is skipped
  const hurt = () => page.evaluate(() => {
    const w = window.__game.world;
    const me = w.getRobot(window.__game.localId);
    w.emit({ type: 'damage', targetId: me.id, slot: 'body', amount: 1, sourceId: null, weaponId: 'rivet', pos: [...me.pos], splash: false });
  });
  await hurt();
  await page.waitForTimeout(300);
  const rumbles = await page.evaluate(() => window.__rumbles.slice());
  check(rumbles.length >= 1 && rumbles[0].type === 'dual-rumble' && rumbles[0].duration <= 400, 'taking damage rumbles the pad', JSON.stringify(rumbles[0] ?? null));
  await pad({ actuator: false });
  // let the swapped pad reach a poll and any rumble still due from the first hit land, then count
  await page.waitForTimeout(500);
  const before = await page.evaluate(() => window.__rumbles.length);
  await hurt();
  await page.waitForTimeout(300);
  check((await page.evaluate(() => window.__rumbles.length)) === before, 'a pad without an actuator (Firefox) is skipped');
  await pad({ actuator: true });

  // --- Menu pauses and resumes
  await tap(B.MENU);
  check((await g()).paused, 'Menu opens the pause menu');
  await page.screenshot({ path: `${out}/paused.png` });

  // --- issue #66: rebind weapon 1 from D-pad up to A in Settings → Bindings (still paused)
  await page.click('.g-pause [data-action="settings"]');
  await page.click('.g-settings [data-m="bindings"]');
  await page.click('.g-binds [data-tab="pad"]');
  // with the pad alone (#65's menus): A on the focused slot starts listening, and that A binds nothing
  await page.evaluate(() => document.querySelector('.g-binds [data-bind="toggle1"]').focus());
  await tap(B.A);
  const listening = (await page.locator('.g-binds .g-binds__listen').count()) === 1;
  check(listening && (await page.evaluate(() => window.__game.profile.data.settings.bindings.pad.toggle1)) === B.UP, 'A on a focused slot starts listening and does not bind itself');
  // B binds (the menus are held while a slot listens: B does not back out of the panel)
  await tap(B.B);
  check((await page.evaluate(() => window.__game.profile.data.settings.bindings.pad.toggle1)) === B.B && (await page.locator('.g-binds').count()) === 1, 'B while listening is the binding, not Back');
  // and A once more, now with the mouse on the slot
  await page.click('.g-binds [data-bind="toggle1"]');
  await page.waitForTimeout(100);
  await tap(B.A);
  await page.waitForTimeout(150);
  const slotName = (await page.locator('.g-binds [data-bind="toggle1"]').getAttribute('aria-label')) ?? '';
  check(/A button/.test(slotName), 'the controller slot takes the pressed button', slotName);
  check((await page.evaluate(() => window.__game.profile.data.settings.bindings.pad.toggle1)) === B.A, 'the binding is saved in the settings');
  check((await page.locator('.g-binds .g-binds__listen').count()) === 0, 'the press that made the binding was not also a confirm (the slot is not listening again)');
  check((await g()).paused, 'pressing A while the slot listened did not resume or close anything');
  await page.screenshot({ path: `${out}/bindings.png` });
  await page.click('.g-binds [data-m="done"]');
  await page.click('.g-settings [data-m="close"]');
  await tap(B.MENU);
  check(!(await g()).paused, 'Menu closes it');
  await frames();
  await tap(B.A);
  let rf = await frames();
  check(rf.some((x) => x.weaponToggle === 1), 'the rebound button (A) toggles weapon 1');
  await tap(B.UP);
  rf = await frames();
  check(!rf.some((x) => x.weaponToggle === 1), 'D-pad up no longer does');
  await tap(B.A); // weapon 1 back on
  pr = await page.evaluate(readPrompts);
  check(pr.wpn[0]?.name === 'A button', 'the HUD weapon 1 key shows the new button', pr.wpn[0]?.name);

  // --- pull the pad out: pause; plug it back, Menu resumes
  await axes([0, -1, 0, 0]);
  await page.waitForTimeout(200);
  await pad({ connected: false });
  await page.waitForTimeout(300);
  s = await g();
  check(s.paused, 'pulling the pad out pauses the battle');
  check(s.device === 'kbm' && s.cursor === '', 'and gives the cursor back');
  await page.screenshot({ path: `${out}/unplugged.png` });
  await axes([0, 0, 0, 0]);
  await pad({ connected: true });
  await page.waitForTimeout(150);
  await tap(B.MENU);
  s = await g();
  check(!s.paused && s.device === 'pad', 'plugging it back and pressing Menu resumes');

  // --- the keyboard still drives
  await frames();
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(300);
  await page.keyboard.up('KeyW');
  f = await frames();
  check(f.some((x) => x.moveY === 1), 'W still drives with the pad at rest');
  check((await g()).device === 'kbm', 'a key makes keyboard and mouse the device again');
  pr = await page.evaluate(readPrompts);
  check(pr.dev.every((d) => !d.pad) && pr.dev.map((d) => d.text).join(' ') === 'Q E', 'and the prompts flip back to key caps', pr.dev.map((d) => d.text).join(' '));

  // --- issue #66, keyboard: G for device 1, then E for interact as a swap (device 2 takes F)
  await page.keyboard.press('Escape');
  await page.waitForTimeout(150);
  check((await g()).paused, 'Esc pauses');
  await page.click('.g-pause [data-action="settings"]');
  await page.click('.g-settings [data-m="bindings"]');
  await page.click('.g-binds [data-bind="device1"][data-slot="0"]');
  await page.keyboard.press('KeyG');
  await page.click('.g-binds [data-bind="interact"][data-slot="0"]');
  await page.keyboard.press('KeyE');
  const offer = (await page.locator('.g-binds__msg').innerText()).trim();
  check(/E is already used by Device 2/.test(offer), 'a key in use is offered as a swap', offer);
  await page.click('.g-binds [data-m="swap"]');
  const kb = await page.evaluate(() => window.__game.profile.data.settings.bindings.kbm);
  check(kb.device1[0] === 'KeyG' && kb.interact[0] === 'KeyE' && kb.device2[0] === 'KeyF', 'the keys are bound and swapped', `${kb.device1} / ${kb.interact} / ${kb.device2}`);
  await page.keyboard.press('Escape'); // closes the bindings panel only
  check((await page.locator('.g-settings').count()) === 1 && (await page.locator('.g-binds').count()) === 0, 'Esc closes the bindings panel and leaves Settings open');
  await page.click('.g-settings [data-m="close"]');
  await page.waitForTimeout(400);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(150);
  check(!(await g()).paused, 'Esc resumes');
  await frames();
  await page.keyboard.down('KeyG');
  await page.waitForTimeout(150);
  await page.keyboard.up('KeyG');
  f = await frames();
  check(f.some((x) => x.device1) && !f.some((x) => x.device2), 'the rebound key G uses device 1');
  pr = await page.evaluate(readPrompts);
  check(pr.dev.map((d) => d.text).join(' ') === 'G F', 'the HUD device keys show the new keys', pr.dev.map((d) => d.text).join(' '));
  await page.screenshot({ path: `${out}/end.png` });
  await page.close();

  await menuPhase(browser);
} catch (e) {
  failures.push(`exception: ${e.message}`);
  console.log(e);
} finally {
  await browser.close();
  await server?.close();
}
for (const e of errors) console.log('console:', e);
if (errors.length) failures.push(`${errors.length} console error(s) / warning(s)`);
console.log(failures.length ? `GAMEPAD CHECK FAILED: ${failures.join('; ')}` : 'GAMEPAD CHECK PASSED');
process.exit(failures.length ? 1 : 0);
