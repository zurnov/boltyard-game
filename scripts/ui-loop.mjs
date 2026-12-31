// Garage loop check (PLAN.md Stage 3, G). Starts its own Vite server on a free port, then in
// headless Chrome from a FRESH profile: opens the garage, buys parts, builds a module on the
// Workbench, mounts it on the robot, fights a battle (PLAY → Practice vs bots → Start, all on
// Random; ?autoplay=1&speed=20), reads the
// results, checks the robot came back intact and ready (Stage 7: no repairs, no Supply tab),
// loses a battle on purpose for the shots/garage/norepair/ screenshots, buys a part and
// upgrades a part — asserting the profile after every step. Then the PLAY menu (issue #18) on a
// page with no game server and on one whose /config.json names a server (answered by the check). Fails on any console error (warnings are listed, not fatal). Screenshots of every screen
// go to shots/garage/ (1280×720 for the loop, 1920×1080 with ?profile=rich for each screen), and
// the component sheet (issue #28) to shots/garage/component-sheet-{1280,1920}.png.
// Usage: node scripts/ui-loop.mjs [outDir]
// BROWSER=firefox|webkit runs it on playwright's Firefox or WebKit build instead of Chrome
// (scripts/browser-engine.ts; install them once with `npx playwright-core install firefox webkit`).
import { launchBrowser } from './browser-engine.ts';
import { mkdirSync } from 'node:fs';

const out = process.argv[2] ?? 'shots/garage';
mkdirSync(out, { recursive: true });
mkdirSync(`${out}/meta`, { recursive: true });
mkdirSync(`${out}/norepair`, { recursive: true });

const { createServer } = await import('vite');
// No HMR / file watching: other people edit files while this runs, and a full reload would
// wipe the page mid-loop.
const server = await createServer({ server: { port: 0, strictPort: false, hmr: false, watch: null }, logLevel: 'warn' });
await server.listen();
const base = server.resolvedUrls?.local?.[0] ?? `http://localhost:${server.config.server.port}/`;
console.log('server', base);

let exitCode = 1;
const errors = [];
const warnings = [];
const browser = await launchBrowser();

function assert(cond, msg) {
  if (!cond) throw new Error(`ASSERT: ${msg}`);
  console.log(`  ok  ${msg}`);
}

async function newPage(width, height) {
  const ctx = await browser.newContext({ viewport: { width, height } });
  const page = await ctx.newPage();
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`[error] ${m.text()}`);
    else if (m.type() === 'warning') warnings.push(`[warning] ${m.text()}`);
  });
  page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}\n    ${(e.stack ?? '').split('\n').slice(1, 5).join('\n    ')}`));
  return page;
}

const prof = (page) => page.evaluate(() => JSON.parse(JSON.stringify(window.__game.profile.data)));
const state = (page) => page.evaluate(() => window.__game.state);
async function shot(page, name) {
  await page.waitForTimeout(250);
  await page.screenshot({ path: `${out}/${name}.png` });
  console.log(`  shot ${out}/${name}.png`);
}
async function click(page, sel) {
  await page.locator(sel).first().click();
  await page.waitForTimeout(120);
}
/** Store (Showroom layout): pick the part's card, then press Buy in the side panel. */
async function buy(page, id) {
  await click(page, `[data-action="pick"][data-id="${id}"]`);
  await click(page, `[data-action="buy"][data-id="${id}"]`);
}
async function tab(page, label) {
  await click(page, `.g-top__tabs .by-tab:text-is("${label}")`);
}
async function sub(page, label) {
  await click(page, `.g-sub .by-tab:has-text("${label}")`);
}
async function confirmModal(page) {
  await click(page, '.g-modal [data-m="ok"]');
}

/** PLAY → Practice vs bots → Start (Random mode, map and team: the old BATTLE button). */
async function practice(page) {
  await click(page, '[data-action="play"]');
  await click(page, '.g-play [data-play="practice"]');
  await click(page, '.g-custom [data-m="start"]');
}

/** Start a practice battle, handle the "not ready" prompt, wait for the results screen. */
async function fight(page, label, first = false) {
  // The first battle's card and pause steps run at real speed (issue #117): at ?speed=20 a busy
  // machine or a slow engine could see the match end before the steps are through. The card
  // itself counts rendered time, not sim time, so this does not make it last longer.
  const speed = first ? await page.evaluate(() => { const g = window.__game.game; const s = g.timeScale; g.timeScale = 1; return s; }) : 0;
  // Issue #23: what the loading screen showed on the way in (rosters, objective, tip, your line).
  if (first) {
    await page.evaluate(() => {
      const seen = (window.__loadSeen = { red: 0, blue: 0, goal: '', tip: '', you: '', pic: false, bots: 0 });
      new MutationObserver(() => {
        const el = document.querySelector('.by-loading');
        if (!el) return;
        seen.red = Math.max(seen.red, el.querySelectorAll('.by-loading__team.is-red li').length);
        seen.blue = Math.max(seen.blue, el.querySelectorAll('.by-loading__team.is-blue li').length);
        seen.bots = Math.max(seen.bots, el.querySelectorAll('li.is-bot').length);
        seen.goal ||= el.querySelector('.by-loading__goal')?.textContent ?? '';
        seen.tip ||= el.querySelector('.by-loading__tip')?.textContent ?? '';
        seen.you ||= el.querySelector('li.is-you .by-loading__nm')?.textContent ?? '';
        seen.pic ||= !!el.querySelector('.by-loading__pic img');
      }).observe(document.body, { subtree: true, childList: true, characterData: true });
    });
  }
  await practice(page);
  if (await page.locator('.g-modal [data-m="ok"]:visible').count()) await confirmModal(page);
  // The world as well as the state: Firefox can run the script between the two (issue #44).
  await page.waitForFunction(() => window.__game.state === 'match' && window.__game.world, null, { timeout: 90000 });
  console.log(`  battle ${label} started on`, await page.evaluate(() => `${window.__game.world.map.id}/${window.__game.world.mode.state.id}`));
  if (first) {
    const ls = await page.evaluate(() => ({ ...window.__loadSeen, size: window.__game.world.robots.length, name: window.__game.profile.data.name }));
    console.log('  loading screen showed', JSON.stringify(ls));
    assert(ls.red + ls.blue === ls.size && ls.red > 0 && ls.blue > 0, `the loading screen lists both teams' robots (${ls.red} + ${ls.blue} of ${ls.size})`);
    assert(ls.bots === ls.size - 1 && ls.you === ls.name, `the loading screen marks you (${JSON.stringify(ls.you)}) and the bots (${ls.bots})`);
    assert(ls.goal.length > 10 && /^Tip: /.test(ls.tip) && ls.pic, `the loading screen shows the objective, a tip and the map (${JSON.stringify(ls.goal)}, ${JSON.stringify(ls.tip)}, picture ${ls.pic})`);
    // The card comes up with the match view, in the same task that flips the state to 'match'.
    await page.locator('.g-controls').first().waitFor({ state: 'visible', timeout: 15000 }).catch(() => {});
    const card = await page.evaluate(() => ({ shown: window.__game.game.overlay.controlsShown, phase: window.__game.world.mode.phase, seen: window.__game.profile.data.flags.controlsSeen }));
    assert(await page.locator('.g-controls:visible').count() === 1, `first battle shows the controls card ${JSON.stringify(card)}`);
    await shot(page, 'battle-controls-card');
    assert(/Esc\s*Pause/.test(await page.locator('.g-controls').innerText()), 'offline the controls card says Esc pauses');
    await click(page, '[data-action="controls-ok"]');
    assert(await page.evaluate(() => window.__game.profile.data.flags.controlsSeen === true), 'controls card dismissed and remembered');
    // Esc pauses: the sim tick must not advance.
    await page.keyboard.press('Escape');
    const t1 = await page.evaluate(() => window.__game.world.tick);
    await page.waitForTimeout(700);
    const t2 = await page.evaluate(() => window.__game.world.tick);
    assert(await page.evaluate(() => window.__game.game.paused) && t1 === t2, `Esc pauses the battle (tick frozen at ${t1})`);
    // #21: offline the Esc menu stays a pause; the scoreboard and the invite are online only.
    const pauseView = await page.evaluate(() => ({
      title: document.querySelector('.g-pause .by-modal__title')?.textContent,
      line: document.querySelector('.g-pause__line')?.textContent,
      board: !!document.querySelector('.g-pause__board'),
      invite: !!document.querySelector('.g-pause [data-action="invite"]'),
      buttons: [...document.querySelectorAll('.g-pause button')].map((b) => b.textContent),
    }));
    assert(
      pauseView.title === 'Paused' && /is paused/.test(pauseView.line) && !pauseView.board && !pauseView.invite && pauseView.buttons.join('|') === 'Resume|Settings|Leave battle',
      `offline Esc menu is the pause: ${JSON.stringify(pauseView)}`,
    );
    await shot(page, 'battle-paused');
    await click(page, '.g-pause [data-action="resume"]');
    await page.waitForTimeout(500);
    assert(!(await page.evaluate(() => window.__game.game.paused)) && (await page.evaluate(() => window.__game.world.tick)) > t2, 'Resume continues the battle');
    // #24: the held-Tab board (set on the input directly: the first-time mode card may hold the keys here); offline it has no
    // Ping column and no BOT marks (everyone but you is a bot), one "You" row, kills in each header, and it fits.
    await page.evaluate(() => { window.__game.game.input.scoreboard = true; });
    await page.waitForTimeout(300);
    const tabBoard = await page.evaluate(() => {
      const b = document.querySelector('.board.on');
      return b && { columns: [...b.querySelectorAll('thead tr')][0] ? [...[...b.querySelectorAll('thead tr')][0].querySelectorAll('th')].map((th) => th.textContent) : [], headers: [...b.querySelectorAll('.tn')].map((e) => e.textContent), you: b.querySelectorAll('.board-you').length, bots: b.querySelectorAll('tr.bot, .board-ping').length, rows: b.querySelectorAll('tbody tr').length, overflow: [...b.querySelectorAll('table')].some((t) => t.scrollWidth > t.parentElement.clientWidth + 1) };
    });
    await shot(page, 'battle-scoreboard');
    await page.evaluate(() => { window.__game.game.input.scoreboard = false; });
    assert(
      !!tabBoard && tabBoard.rows >= 2 && !tabBoard.overflow && !tabBoard.columns.includes('Ping') && tabBoard.bots === 0 && tabBoard.you === 1 && tabBoard.headers.length === 2 && tabBoard.headers.every((h) => /\d+ kills?/.test(h)),
      `offline Tab scoreboard: ${JSON.stringify(tabBoard)}`,
    );
    await page.evaluate((s) => { window.__game.game.timeScale = s; }, speed);
  } else if (await page.locator('.g-controls:visible').count()) {
    throw new Error('controls card shown again after the first battle');
  }
  await page.waitForTimeout(4000);
  await shot(page, `battle-${label}`);
  await page.waitForFunction(() => window.__game.state === 'results', null, { timeout: 240000, polling: 1000 });
  await page.waitForTimeout(400);
}

// ==================================================================== first-time flow (issue #22)
// Kept in this one block (other sections are edited by other work). Pages here use ?onboarding=1:
// automated browsers skip the first-time flow by default so the other checks keep a plain fresh
// garage. Covers: the name step (bad names refused), Boot camp skipped → the first-battle pointer
// → PLAY never blocked; Boot camp completed from REAL keyboard and mouse input (every step, timed)
// → reward → garage walkthrough (each highlighted element clicked, the highlight re-checked after
// a resize to 1920×1080) → first battle pointer; a mode card exactly once; an invite link reaching
// the online panel with only the name step in between and the controls card beside it.
// UI_LOOP_ONLY=first-run node scripts/ui-loop.mjs runs just this block.
const SKIP_REST = Symbol('skip the rest');

/** In the page: what steering and aiming need, read from the game the player sees. */
const campView = (page) =>
  page.evaluate(() => {
    const g = window.__game;
    const w = g.world;
    if (!w) return null;
    const me = w.getRobot(g.localId);
    const obj = (id) => w.mode.objectives.find((o) => o.id === id) ?? null;
    return {
      mode: w.mode.state.id,
      step: document.querySelector('.g-bootcamp__title')?.dataset.step ?? null,
      pos: me.pos,
      yaw: me.aimYaw,
      marker: obj('bootcamp-marker'),
      battery: obj('battery-blue'),
      stand: obj('base-red'),
    };
  });

/** Screen position (px) of a world point, through the battle camera. */
const screenOf = (page, p) =>
  page.evaluate((pt) => {
    const cam = window.__game.game.renderer.camera;
    const v = new cam.position.constructor(pt[0], pt[1], pt[2]).project(cam);
    return { x: ((v.x + 1) / 2) * innerWidth, y: ((1 - v.y) / 2) * innerHeight, behind: v.z > 1 };
  }, p);

/** Real mouse under pointer lock: the cursor position only matters for the movement it makes. */
function makeMouse(page, w, h) {
  let x = w / 2;
  let y = h / 2;
  return {
    async move(dx, dy) {
      x += dx;
      y += dy;
      await page.mouse.move(x, y, { steps: 2 });
    },
  };
}

async function firstTimeFlow() {
  mkdirSync(`${out}/firstrun`, { recursive: true });
  const fshot = (pg, name) => shot(pg, `firstrun/${name}`);
  const ready = (pg) => pg.waitForFunction(() => window.__game && window.__game.state === 'garage' && !document.getElementById('boot'), null, { timeout: 30000 });

  // ---------------------------------------------------------------- name step + Boot camp skipped
  console.log('FIRST-TIME FLOW: skipped (1280×720)');
  const a = await newPage(1280, 720);
  await a.goto(new URL('/?onboarding=1', base).href);
  await ready(a);
  await a.locator('.g-namestep input').waitFor({ state: 'visible', timeout: 10000 });
  const suggested = await a.locator('.g-namestep input').inputValue();
  assert(/^[A-Za-z]+\d\d$/.test(suggested), `fresh profile is asked for a pilot name (suggested "${suggested}")`);
  await fshot(a, 'name-step');
  for (const [bad, why] of [['Al', /At least 3/], ['Bad<name>', /Letters, digits/], ['x'.repeat(17), /At most 16/]]) {
    await a.locator('.g-namestep input').fill(bad);
    const err = await a.locator('.g-namestep__err').innerText();
    assert(why.test(err) && (await a.locator('.g-namestep [data-m="ok"]').isDisabled()), `name "${bad}" refused: ${err}`);
  }
  await a.locator('.g-namestep input').fill('  Rookie   Ace ');
  await click(a, '.g-namestep [data-m="ok"]');
  let p = await prof(a);
  assert(p.name === 'Rookie Ace' && p.flags.pilotNamed === true && (await a.locator('.g-namestep').count()) === 0, 'name stored cleaned ("Rookie Ace"), step gone');
  assert(/Boot camp/i.test(await a.locator('.g-modal:visible .by-modal__title').innerText()), 'Boot camp offered after the name');
  await fshot(a, 'bootcamp-offer');
  await click(a, '.g-modal [data-m="cancel"]');
  p = await prof(a);
  assert(p.flags.bootcampSkipped === true && (await state(a)) === 'garage', 'Skip leaves Boot camp for the garage');
  await a.locator('.g-spot__card[data-step="firstMatch"]').waitFor({ state: 'visible', timeout: 5000 });
  const ringOnPlay = await a.evaluate(() => {
    const r = document.querySelector('.g-spot__ring').getBoundingClientRect();
    const t = document.querySelector('[data-action="play"]').getBoundingClientRect();
    return r.left <= t.left && r.top <= t.top && r.right >= t.right && r.bottom >= t.bottom;
  });
  assert(ringOnPlay && (await a.locator('.g-battle:not([disabled])').count()) === 1, 'first-battle pointer rings PLAY, and PLAY is enabled');
  await fshot(a, 'first-battle-pointer');
  await click(a, '[data-action="play"]');
  assert((await a.locator('.g-play [data-play]').count()) === 4 && (await a.locator('.g-spot').count()) === 0, 'PLAY opens the Play panel through the pointer; the pointer is done');
  assert((await prof(a)).flags.firstMatch === true, 'first-battle pointer remembered');
  await a.keyboard.press('Escape');
  // #29: closing PLAY steps the history back to #/garage asynchronously; reloading before that step
  // lands raced it ("waiting for navigation until load" now and then), so wait for the address to settle
  await a.waitForFunction(() => !location.hash.startsWith('#/play'), null, { timeout: 5000 }).catch(() => {});
  await a.waitForTimeout(200);
  await a.reload();
  await ready(a);
  await a.waitForTimeout(600);
  assert((await a.locator('.g-namestep, .g-spot, .g-modal:visible').count()) === 0, 'after a reload nothing first-time comes back');
  await a.close();

  // ---------------------------------------------------------------- Boot camp completed, real input
  console.log('FIRST-TIME FLOW: Boot camp from real input (1280×720)');
  const W = 1280;
  const H = 720;
  const b = await newPage(W, H);
  await b.goto(new URL('/?onboarding=1', base).href);
  await ready(b);
  await b.locator('.g-namestep input').waitFor({ state: 'visible', timeout: 10000 });
  await b.keyboard.press('Enter');
  await b.locator('.g-modal:visible [data-m="ok"]').waitFor({ state: 'visible', timeout: 5000 });
  assert((await state(b)) === 'garage' && /Boot camp/i.test(await b.locator('.g-modal:visible .by-modal__title').innerText()), 'Enter in the name field names the pilot and does not also answer the Boot camp offer');
  const before = await prof(b);
  // A brisk mouse: fewer pixels per turn under pointer lock.
  await b.evaluate(() => {
    window.__game.profile.data.settings.sensitivity = 2.5;
    window.__game.profile.commit();
  });
  await click(b, '.g-modal [data-m="ok"]');
  await b.waitForFunction(() => window.__game.state === 'match' && window.__game.world?.mode.state.id === 'bootcamp', null, { timeout: 60000 });
  await b.locator('.g-bootcamp').waitFor({ state: 'visible', timeout: 10000 });
  assert((await b.locator('.g-controls:visible').count()) === 0, 'Boot camp teaches the keys itself (no controls card)');
  await fshot(b, 'bootcamp-drive');
  const t0 = Date.now();
  const stepOf = async () => (await campView(b))?.step;
  const waitStep = async (id, ms = 8000) => {
    await b.waitForFunction((s) => document.querySelector('.g-bootcamp__title')?.dataset.step === s, id, { timeout: ms });
  };
  const mouse = makeMouse(b, W, H);
  // capture the mouse: a real click on the battle view
  await b.mouse.click(W / 2, H / 2);
  await b.waitForFunction(() => !!document.pointerLockElement, null, { timeout: 5000 });
  await b.waitForTimeout(300); // look deltas right after the capture are ignored (input.ts LOCK_SETTLE_MS)
  // calibrate: radians of aim per pixel of mouse movement
  const y0 = (await campView(b)).yaw;
  await mouse.move(60, 0);
  await b.waitForTimeout(250);
  const k = ((await campView(b)).yaw - y0) / 60;
  assert(Math.abs(k) > 1e-4, `mouse turns the aim (${k.toFixed(5)} rad/px)`);
  const turnTo = async (target) => {
    const s = await campView(b);
    let d = Math.atan2(target[0] - s.pos[0], target[2] - s.pos[2]) - s.yaw;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    await mouse.move(Math.max(-180, Math.min(180, d / k)), 0);
    return s;
  };
  /** Hold W and steer at `target` until within `radius` or `until()` says so. */
  const driveTo = async (target, radius, until = async () => false, ms = 30000) => {
    const end = Date.now() + ms;
    await turnTo(target);
    await b.waitForTimeout(150);
    await b.keyboard.down('KeyW');
    try {
      while (Date.now() < end) {
        const s = await turnTo(target);
        if (Math.hypot(target[0] - s.pos[0], target[2] - s.pos[2]) <= radius || (await until())) return true;
        await b.waitForTimeout(70);
      }
      return false;
    } finally {
      await b.keyboard.up('KeyW');
    }
  };
  /** Put the centre crosshair on a world point (both axes), closed loop on its screen position. */
  const aimAt = async (point) => {
    let gain = 0.45;
    let last = Infinity;
    for (let i = 0; i < 30; i++) {
      const sp = await screenOf(b, await b.evaluate(point));
      const ex = sp.behind ? W : sp.x - W / 2;
      const ey = sp.behind ? 0 : sp.y - H / 2;
      const err = Math.hypot(ex, ey);
      if (err < 5) return true;
      if (err > last * 1.2) gain = -gain * 0.7;
      last = err;
      await mouse.move(Math.max(-150, Math.min(150, ex * gain)), Math.max(-120, Math.min(120, ey * gain)));
      await b.waitForTimeout(60);
    }
    return false;
  };
  const steps = {};
  const mark = (id) => (steps[id] = ((Date.now() - t0) / 1000).toFixed(1));

  // 1. drive to the marker
  const m1 = (await campView(b)).marker;
  assert(m1.state !== 'inactive', 'step 1 shows the objective marker');
  await driveTo(m1.pos, 2.2, async () => (await stepOf()) !== 'drive');
  await waitStep('fireLeft');
  mark('drive');
  // 2–3. left then right guns
  await b.mouse.down({ button: 'left' });
  await b.waitForTimeout(500);
  await b.mouse.up({ button: 'left' });
  await waitStep('fireRight');
  mark('fireLeft');
  await b.mouse.down({ button: 'right' });
  await b.waitForTimeout(500);
  await b.mouse.up({ button: 'right' });
  await waitStep('toggle');
  mark('fireRight');
  // 4. weapon 1 off and on
  await b.keyboard.press('Digit1');
  await b.waitForTimeout(250);
  await b.keyboard.press('Digit1');
  await waitStep('device');
  mark('toggle');
  // 5. device
  await b.keyboard.press('KeyQ');
  await waitStep('pickup');
  mark('device');
  await fshot(b, 'bootcamp-pickup');
  // 6. drive over the marked pick-up
  const pk = (await campView(b)).marker.pos;
  await driveTo(pk, 0.3, async () => (await stepOf()) !== 'pickup');
  await waitStep('breakWeapon');
  mark('pickup');
  // 7. shoot the gun off Target 1: drive close, crosshair on its gun module, both triggers
  // Stand 6 m out on the side its gun is on (so the body never hides the gun), at a spot the
  // straight drive reaches without touching the dummy.
  const near = await b.evaluate(() => {
    const w = window.__game.world;
    const me = w.getRobot(window.__game.localId).pos;
    const t = w.robots.find((r) => r.name === 'Target 1');
    const g = w.moduleBox(t, 'weapon0').center;
    const gx = g[0] - t.pos[0];
    const gz = g[2] - t.pos[2];
    const gl = Math.hypot(gx, gz) || 1;
    let best = null;
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * Math.PI * 2;
      const p = [t.pos[0] + Math.cos(a) * 6, 0, t.pos[2] + Math.sin(a) * 6];
      // distance from the dummy to the straight path me → p
      const vx = p[0] - me[0];
      const vz = p[2] - me[2];
      const s = Math.max(0, Math.min(1, ((t.pos[0] - me[0]) * vx + (t.pos[2] - me[2]) * vz) / (vx * vx + vz * vz || 1)));
      const clear = Math.hypot(me[0] + vx * s - t.pos[0], me[2] + vz * s - t.pos[2]) > 3;
      const score = (Math.cos(a) * gx + Math.sin(a) * gz) / gl + (clear ? 2 : 0);
      if (!best || score > best.score) best = { p, score };
    }
    return best.p;
  });
  await driveTo(near, 1.2);
  await b.waitForTimeout(400);
  const shootUntil = async (point, leave, ms = 30000) => {
    const end = Date.now() + ms;
    await aimAt(point);
    await b.mouse.down({ button: 'left' });
    await b.mouse.down({ button: 'right' });
    try {
      while (Date.now() < end && (await stepOf()) === leave) {
        await aimAt(point);
        await b.waitForTimeout(100);
      }
    } finally {
      await b.mouse.up({ button: 'left' });
      await b.mouse.up({ button: 'right' });
    }
  };
  await fshot(b, 'bootcamp-break-weapon');
  await shootUntil(() => {
    const w = window.__game.world;
    const t = w.robots.find((r) => r.name === 'Target 1');
    return w.moduleBox(t, 'weapon0').center;
  }, 'breakWeapon', 45000);
  await waitStep('destroy').catch(async (e) => {
    // say why: where we stand, the gun's state and how much we fired
    console.log('  break-weapon state:', JSON.stringify(await b.evaluate(() => {
      const w = window.__game.world;
      const me = w.getRobot(window.__game.localId);
      const t = w.robots.find((r) => r.name === 'Target 1');
      return { me: me.pos, t1: t.pos, alive: t.alive, gun: t.weapons[0], shots: me.weapons.map((x) => x.shotsFired) };
    })));
    throw e;
  });
  mark('breakWeapon');
  // 8. destroy a target: crosshair on the nearest dummy's body
  await shootUntil(() => {
    const w = window.__game.world;
    const me = w.getRobot(window.__game.localId);
    const t = w.robots.filter((r) => r.team !== me.team && r.alive).sort((u, v) => Math.hypot(u.pos[0] - me.pos[0], u.pos[2] - me.pos[2]) - Math.hypot(v.pos[0] - me.pos[0], v.pos[2] - me.pos[2]))[0];
    return w.moduleBox(t, 'body').center;
  }, 'destroy', 45000);
  await waitStep('battery');
  mark('destroy');
  // 9. battery to the stand
  const cv = await campView(b);
  assert(cv.battery.state === 'home' && cv.stand.state !== 'inactive', 'battery step puts the battery and the stand on the map');
  await driveTo(cv.battery.pos, 0.5, async () => (await campView(b)).battery.state === 'carried');
  assert((await campView(b)).battery.state === 'carried', 'drove into the battery: carried');
  await fshot(b, 'bootcamp-battery');
  await driveTo(cv.stand.pos, 1.0, async () => !!(await b.locator('.g-bootcamp.is-complete').count()));
  await b.locator('.g-bootcamp.is-complete').waitFor({ state: 'visible', timeout: 8000 });
  mark('battery');
  const secs = (Date.now() - t0) / 1000;
  console.log(`  Boot camp steps done at (s): ${JSON.stringify(steps)}`);
  assert(secs < 180, `Boot camp's Test Yard part completed from real input in ${secs.toFixed(1)} s (< 180 s)`);
  await fshot(b, 'bootcamp-complete');
  await b.waitForFunction(() => window.__game.state === 'garage', null, { timeout: 15000 });
  p = await prof(b);
  assert(p.credits === before.credits + 250 && p.inventory.grip === 1 && p.inventory.rivet === 1 && p.flags.bootcampDone && p.flags.controlsSeen, `reward paid once (credits ${before.credits} → ${p.credits}, a Grip and a Rivet), back in the garage`);

  // ---------------------------------------------------------------- garage walkthrough
  console.log('FIRST-TIME FLOW: garage walkthrough');
  const spot = () =>
    b.evaluate(() => {
      const card = document.querySelector('.g-spot__card');
      const t = window.__game.game.firstRun.spotlightTarget;
      const ring = document.querySelector('.g-spot__ring');
      const rect = (e) => {
        const r = e.getBoundingClientRect();
        return { l: r.left, t: r.top, r: r.right, b: r.bottom };
      };
      return { step: card?.dataset.step ?? null, target: t ? rect(t) : null, ring: ring && ring.style.display !== 'none' ? rect(ring) : null, card: card ? rect(card) : null };
    });
  const ringHolds = (s) => !!s.target && !!s.ring && s.ring.l <= s.target.l + 1 && s.ring.t <= s.target.t + 1 && s.ring.r >= s.target.r - 1 && s.ring.b >= s.target.b - 1;
  const seen = [];
  let resized = false;
  for (let i = 0; i < 24; i++) {
    await b.waitForTimeout(350);
    const s = await spot();
    if (!s.step || s.step === 'firstMatch') break;
    if (seen.at(-1) !== s.step) {
      seen.push(s.step);
      await fshot(b, `tour-${seen.length}-${s.step}`);
    }
    if (s.step === 'upgradeInfo') {
      await click(b, '.g-spot__card [data-spot="next"]');
      continue;
    }
    assert(ringHolds(s), `walkthrough "${s.step}": the ring is around the element to click`);
    if (s.step === 'module' && !resized) {
      // survives a window resize: 1920×1080 and back
      for (const [w, h] of [[1920, 1080], [1280, 720]]) {
        await b.setViewportSize({ width: w, height: h });
        await b.waitForTimeout(500);
        const r = await spot();
        assert(ringHolds(r) && r.card.r <= w && r.card.b <= h && r.card.l >= 0 && r.card.t >= 0, `walkthrough ring and card fit at ${w}×${h}`);
        await fshot(b, `tour-resize-${w}x${h}`);
      }
      resized = true;
      continue;
    }
    await b.mouse.click((s.target.l + s.target.r) / 2, (s.target.t + s.target.b) / 2);
  }
  assert(seen.join() === 'robot,workbench,module,mount,upgrade,upgradeInfo', `walkthrough went Robot → Workbench → module → mount → Upgrade (${seen.join(' → ')})`);
  p = await prof(b);
  assert(p.flags.tourDone === true && p.flags.savedModule === true && p.robots[0].weapons[0].mechanism === 'grip' && p.modules.length === 1, 'built a module from the Grip + Rivet and put it on the robot');
  await b.locator('.g-spot__card[data-step="firstMatch"]').waitFor({ state: 'visible', timeout: 5000 });
  await fshot(b, 'tour-first-battle');
  await click(b, '.g-spot__card [data-spot="next"]');
  assert((await b.locator('.g-spot').count()) === 0 && (await prof(b)).flags.firstMatch === true, 'first-battle pointer closed with Got it');

  // ---------------------------------------------------------------- mode cards
  console.log('FIRST-TIME FLOW: mode card once');
  const tdm = () => b.evaluate(() => window.__game.startMatch({ map: 'foundry2', mode: 'tdm', teamSize: 1, difficulty: 'easy', team: 'red', autoplay: false }));
  await tdm();
  await b.waitForFunction(() => window.__game.state === 'match', null, { timeout: 60000 });
  await b.locator('.g-modecard').waitFor({ state: 'visible', timeout: 5000 });
  assert(/Team Deathmatch/i.test(await b.locator('.g-modecard').innerText()) && (await prof(b)).flags['modeCard.tdm'] === true, 'first Team Deathmatch shows its mode card');
  assert((await b.locator('.g-controls:visible').count()) === 0, 'no controls card after Boot camp');
  await fshot(b, 'mode-card-tdm');
  await b.keyboard.press('Escape');
  await click(b, '.g-pause [data-action="leave"]');
  await b.waitForFunction(() => window.__game.state === 'garage', null, { timeout: 15000 });
  await tdm();
  await b.waitForFunction(() => window.__game.state === 'match', null, { timeout: 60000 });
  await b.waitForTimeout(1500);
  assert((await b.locator('.g-modecard:visible').count()) === 0, 'the second Team Deathmatch shows no mode card');
  await b.keyboard.press('Escape');
  await click(b, '.g-pause [data-action="leave"]');
  // Settings offers Boot camp again
  await b.waitForFunction(() => window.__game.state === 'garage', null, { timeout: 15000 });
  await b.waitForTimeout(300);
  await click(b, '[data-action="settings"]');
  assert((await b.locator('.g-settings [data-m="bootcamp"]').count()) === 1, 'Settings offers Boot camp again');
  await b.keyboard.press('Escape');
  await b.close();

  // A pilot's very first battle has both cards to show: the mode card waits for the controls card.
  const d = await newPage(1280, 720);
  await d.goto(new URL('/?onboarding=0', base).href);
  await ready(d);
  await d.evaluate(() => window.__game.startMatch({ map: 'foundry2', mode: 'tdm', teamSize: 1, difficulty: 'easy', team: 'red', autoplay: false }));
  await d.locator('.g-controls').waitFor({ state: 'visible', timeout: 60000 });
  assert((await d.locator('.g-modecard:visible').count()) === 0 && !(await prof(d)).flags['modeCard.tdm'], 'first battle: the mode card waits while the controls card is up');
  await click(d, '[data-action="controls-ok"]');
  await d.locator('.g-modecard').waitFor({ state: 'visible', timeout: 3000 });
  assert((await prof(d)).flags['modeCard.tdm'] === true, 'first battle: the mode card follows once the controls card is closed');
  await fshot(d, 'mode-card-after-controls');
  await d.close();

  // ---------------------------------------------------------------- invite link
  console.log('FIRST-TIME FLOW: invite link');
  const c = await newPage(1280, 720);
  await c.route('**/config.json', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ boltyard: 1, ws: '/ws', joinCode: true, accounts: false }) }));
  await c.goto(new URL('/?onboarding=1&online=1&room=ABCD', base).href);
  await ready(c);
  await c.locator('.g-namestep input').waitFor({ state: 'visible', timeout: 10000 });
  assert((await c.locator('.net-modal:visible').count()) === 0, 'invite link: the name step comes first');
  await c.keyboard.press('Enter');
  await c.locator('.net-modal').first().waitFor({ state: 'visible', timeout: 10000 });
  assert(!/Boot camp/i.test(await c.locator('.ui-layer').innerText()) && !(await prof(c)).flags.bootcampSkipped, 'invite link: straight to the online panel after the name, Boot camp not offered and not marked skipped');
  assert(await c.locator('.net-modal .net-box > .net-extra .g-lobbykeys').isVisible(), 'invite link: the controls card is shown inside the online panel (in its flow, never over the lobby)');
  await fshot(c, 'invite-lobby-controls');
  await click(c, '[data-action="lobbykeys-ok"]');
  assert((await prof(c)).flags.controlsSeen === true, 'lobby controls card dismissed and remembered');
  await c.close();
}

// ==================================================================== error reports and feedback (issue #46)
// A page whose /config.json says its server takes error reports and feedback (answered by the
// check, like the requests themselves): an error raised in the garage with no battle reaches
// POST /api/report/error within seconds; "Send feedback" in the Test Yard's Esc menu (with the
// performance numbers) and on the results sends POST /api/report/feedback; keys typed in the box
// never reach the game. UI_LOOP_ONLY=feedback node scripts/ui-loop.mjs runs just this block.
async function feedbackChecks() {
  console.log('ERROR REPORTS AND FEEDBACK (issue #46)');
  const pg = await newPage(1280, 720);
  const posts = [];
  await pg.route('**/config.json', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ boltyard: 1, ws: '/ws', joinCode: true, accounts: false, errors: true, feedback: true }) }));
  // Issue #82: the Play panel asks this server who is on.
  await pg.route('**/api/presence', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ presence: { online: 1, lobby: 0, battle: 0, lobbies: 0 } }) }));
  await pg.route('**/api/report/**', (r) => {
    posts.push({ path: new URL(r.request().url()).pathname, body: r.request().postDataJSON() });
    return r.fulfill({ status: 202, contentType: 'application/json', body: '{"ok":true}' });
  });
  const ready = (p) => p.waitForFunction(() => window.__game && window.__game.state === 'garage' && !document.getElementById('boot'), null, { timeout: 30000 });
  await pg.goto(new URL('/', base).href);
  await ready(pg);

  // An error in the garage, no battle: on the server within a few seconds.
  const errReq = pg.waitForRequest((r) => r.url().endsWith('/api/report/error'), { timeout: 10000 });
  const t0 = Date.now();
  await pg.evaluate(() => window.dispatchEvent(new ErrorEvent('error', { message: 'ui-check: raised with no battle', error: new Error('ui-check: raised with no battle') })));
  const sentErr = (await errReq).postDataJSON().errors?.[0] ?? {};
  const secs = (Date.now() - t0) / 1000;
  assert(sentErr.message === 'ui-check: raised with no battle' && sentErr.state === 'garage' && typeof sentErr.build === 'string' && /ui-check/.test(sentErr.stack) && secs < 6, `a garage error is reported over HTTP in ${secs.toFixed(1)} s: ${JSON.stringify({ ...sentErr, stack: sentErr.stack?.slice(0, 60) })}`);

  // The Test Yard's Esc menu: Send feedback, with the performance numbers.
  await click(pg, '[data-action="play"]');
  await click(pg, '.g-play [data-play="testyard"]');
  await pg.waitForFunction(() => window.__game.state === 'match' && window.__game.world, null, { timeout: 60000 });
  await pg.waitForTimeout(1500);
  // Issue #61, Sprint on Toggle with the real keyboard: one Shift tap while driving sprints with
  // Shift up, in the frames the sim receives; stopping ends it, so driving on walks. Then Hold:
  // sprinting only while Shift is down.
  const sprintBit = () => pg.evaluate(() => window.__game.world.getRobot(window.__game.localId).prevInput.sprint);
  const sprintMode = (m) => pg.evaluate((x) => {
    const g = window.__game;
    g.profile.data.settings.access.sprint = x;
    g.profile.commit();
    g.game.applySettings(g.profile.data.settings);
  }, m);
  await pg.waitForFunction(() => window.__game.world?.mode.phase === 'active', null, { timeout: 15000 });
  await sprintMode('toggle');
  await pg.keyboard.down('KeyW');
  await pg.keyboard.press('ShiftLeft');
  await pg.waitForTimeout(300);
  const toggled = await sprintBit();
  await pg.keyboard.up('KeyW');
  await pg.waitForTimeout(200);
  await pg.keyboard.down('KeyW');
  await pg.waitForTimeout(300);
  const walkedOn = await sprintBit();
  await sprintMode('hold');
  await pg.keyboard.press('ShiftLeft');
  await pg.waitForTimeout(300);
  const held = await sprintBit();
  await pg.keyboard.up('KeyW');
  assert(toggled === true && walkedOn === false && held === false, `Sprint Toggle: a tap sprints with Shift up (${toggled}), stopping ends it (${walkedOn}); Hold: Shift up walks (${held})`);
  await pg.keyboard.press('Escape');
  await pg.waitForFunction(() => window.__game.game.paused, null, { timeout: 5000 });
  const buttons = await pg.evaluate(() => [...document.querySelectorAll('.g-pause button')].map((b) => b.textContent));
  assert(buttons.join('|') === 'Resume|Settings|Send feedback|Leave the Test Yard', `the Esc menu offers Send feedback: ${buttons.join('|')}`);
  await click(pg, '.g-pause [data-action="feedback"]');
  await pg.locator('.g-feedback').waitFor({ state: 'visible', timeout: 5000 });
  assert(await pg.locator('.g-feedback [data-action="feedback-send"]').isDisabled(), 'Send is disabled while the box is empty');
  await pg.locator('.g-feedback__text').click();
  await pg.keyboard.type('Turning felt sluggish');
  // Escape belongs to the dialog: it closes it and the battle stays paused.
  await pg.keyboard.press('Escape');
  assert((await pg.locator('.g-feedback').count()) === 0 && (await pg.evaluate(() => window.__game.game.paused)), 'Esc closes the feedback box and leaves the battle paused');
  await click(pg, '.g-pause [data-action="feedback"]');
  await pg.locator('.g-feedback__text').click();
  await pg.keyboard.type('Turning felt sluggish w');
  assert((await pg.locator('.g-feedback__count').textContent()) === '23 / 500' && (await pg.evaluate(() => window.__game.game.paused)), 'the counter follows the text; keys typed in it do not reach the game');
  await pg.locator('.g-feedback__perf').click();
  await shot(pg, 'feedback-pause');
  const fbReq = pg.waitForRequest((r) => r.url().endsWith('/api/report/feedback'), { timeout: 10000 });
  await click(pg, '.g-feedback [data-action="feedback-send"]');
  const fb = (await fbReq).postDataJSON();
  assert(fb.text === 'Turning felt sluggish w' && fb.state === 'pause' && fb.mode && fb.map === 'testyard' && fb.online === false && typeof fb.build === 'string' && fb.perf && typeof fb.perf.fps === 'number' && typeof fb.perf.gpu === 'string' && Array.isArray(fb.perf.screen), `pause feedback sent with mode, map, build and the numbers: ${JSON.stringify(fb)}`);
  await pg.waitForFunction(() => /Thanks/.test(document.querySelector('.g-feedback__status')?.textContent ?? ''), null, { timeout: 5000 });
  await pg.waitForFunction(() => !document.querySelector('.g-feedback'), null, { timeout: 5000 });
  assert(true, 'the box thanks the player and closes');
  await pg.close();

  // The results: Send feedback; no numbers to attach on this sample screen; Enter in the box is a new line, not Continue.
  const res = await newPage(1280, 720);
  await res.route('**/config.json', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ boltyard: 1, ws: '/ws', joinCode: true, accounts: false, errors: true, feedback: true }) }));
  await res.route('**/api/report/**', (r) => r.fulfill({ status: 202, contentType: 'application/json', body: '{"ok":true}' }));
  await res.goto(new URL('/?profile=rich&screen=results', base).href);
  await res.waitForFunction(() => window.__game && window.__game.state === 'results' && !document.getElementById('boot'), null, { timeout: 30000 });
  await res.locator('.g-res__feedback').waitFor({ state: 'visible', timeout: 10000 });
  await click(res, '.g-res__feedback');
  await res.locator('.g-feedback__text').click();
  await res.keyboard.type('Great match');
  await res.keyboard.press('Enter');
  await res.keyboard.type('but the crate sound is loud');
  assert((await res.evaluate(() => window.__game.state)) === 'results' && (await res.locator('.g-feedback__perf input').isDisabled()), 'Enter in the box stays in it; no numbers to attach without a battle');
  await shot(res, 'feedback-results');
  const resReq = res.waitForRequest((r) => r.url().endsWith('/api/report/feedback'), { timeout: 10000 });
  await click(res, '.g-feedback [data-action="feedback-send"]');
  const rb = (await resReq).postDataJSON();
  assert(rb.text === 'Great match\nbut the crate sound is loud' && rb.state === 'results' && rb.mode && rb.map && !('perf' in rb), `results feedback sent: ${JSON.stringify(rb)}`);
  await res.close();
  // (The loop below runs on a page with no game server: its Esc menu has no Send feedback.)
  console.log(`  (${posts.length} report requests seen on the first page)`);
}

try {
  if (process.env.UI_LOOP_ONLY !== 'feedback') await firstTimeFlow();
  if (process.env.UI_LOOP_ONLY === 'first-run') throw SKIP_REST;
  await feedbackChecks();
  if (process.env.UI_LOOP_ONLY === 'feedback') throw SKIP_REST;

  // ================================================================ the loop, fresh profile
  console.log('LOOP (fresh profile, 1280×720)');
  const page = await newPage(1280, 720);
  await page.goto(new URL('/?autoplay=1&speed=20', base).href);
  await page.waitForFunction(() => window.__game && window.__game.state === 'garage', null, { timeout: 30000 });
  let p = await prof(page);
  assert(p.credits === 1500 && p.robots[0].name === 'Patch' && p.robots.length === 3, 'fresh profile: Patch, 3 platforms, 1500 credits');
  assert(await page.locator('.g-welcome:visible').count() === 1, 'how-robots-are-built card shown to a new player');
  await shot(page, '01-hub');

  // Store: buy a Grip and a Rivet
  await tab(page, 'Store');
  await shot(page, '02-store');
  await buy(page, 'grip');
  await buy(page, 'rivet');
  p = await prof(page);
  assert(p.inventory.grip === 1 && p.inventory.rivet === 1 && p.credits === 1500 - 150 - 200, 'bought Grip + Rivet');

  // Workbench: housing + inset with ghost preview, save
  await tab(page, 'Robot');
  await sub(page, 'Workbench');
  await click(page, '.g-workbench .by-tab:text-is("Weapon")');
  await click(page, '[data-action="housing"][data-id="grip"]');
  await page.locator('[data-action="add-inset"][data-id="rivet"]').hover();
  await page.waitForTimeout(150);
  assert((await page.locator('.g-sock.is-ghost').count()) === 1, 'ghost preview shown while hovering the inset');
  await shot(page, '03-workbench-ghost');
  await click(page, '[data-action="add-inset"][data-id="rivet"]');
  await shot(page, '04-workbench-ready');
  await click(page, '[data-action="save"]');
  p = await prof(page);
  assert(p.modules.length === 1 && p.modules[0].housing === 'grip' && !p.inventory.grip, 'module saved from Grip + Rivet');
  await shot(page, '05-workbench-saved');

  // Build: put it on arm R1 (swap) of Patch
  await sub(page, 'Build robot');
  await click(page, '.g-slots [data-action="target"][data-slot="weapon1"]');
  await shot(page, '06-build-target');
  await click(page, `[data-action="mount-module"][data-uid="${p.modules[0].uid}"]`);
  p = await prof(page);
  assert(p.robots[0].weapons[1].mechanism === 'grip' && p.modules.length === 1 && !('ammo' in p.modules[0]) && !('condition' in p.modules[0]), 'new module on arm R1, old one back in inventory (no ammo or damage stored)');
  await shot(page, '07-build');
  // Stage 7: no Supply tab — a robot is always loaded and intact.
  assert((await page.locator('.g-top__tabs .by-tab:text-is("Supply")').count()) === 0, 'no Supply tab in the garage');

  // Battle → results
  await tab(page, 'Store');
  await click(page, '.g-top__tabs .by-tab[data-v="hub"]');
  assert(await page.locator('.g-welcome:visible').count() === 0, 'how-to card gone once a module was saved');
  await fight(page, '1', true);
  await shot(page, '09-results');
  // Stage 7: mission progress lines and the free crate on the results screen.
  assert((await page.locator('.g-res__missions .g-res__mline').count()) === 3, 'results show the 3 daily mission lines');
  const cBefore = (await prof(page)).credits;
  assert((await prof(page)).meta.crate !== null, 'finished battle earned a free crate');
  await click(page, '.g-res__crate [data-action="open-crate"]');
  await page.waitForTimeout(450);
  await shot(page, 'meta/crate-opening-1280');
  await page.waitForTimeout(1100);
  await shot(page, 'meta/crate-opened-1280');
  p = await prof(page);
  assert(p.meta.crate === null && p.meta.counters.crates === 1 && p.credits > cBefore && (await page.locator('.g-crate-loot .by-chip').count()) > 0, `crate opened with a reward (credits ${cBefore} → ${p.credits})`);
  assert(p.stats.battles === 1 && p.credits > 1500 - 350 - 48, `battle applied to profile (credits ${p.credits}, xp ${p.xp})`);
  const after1 = p;
  await click(page, '[data-action="continue"]');
  assert((await state(page)) === 'garage', 'continue returns to the garage');
  await shot(page, '10-hub-after-battle');
  assert((await page.locator('.g-hubmissions .g-mission').count()) === 3, "hub shows today's missions card");
  await shot(page, 'meta/hub-card-1280');

  // Stage 7 "no repairs": after the battle the robot is intact, loaded and ready; no repair UI.
  const noRepairUi = async (pg, where) => {
    const text = await pg.locator('.ui-layer').innerText();
    assert(!/repair|damaged|resupply|no ammo|in battle|durability \d+%/i.test(text), `no repair / resupply / damage text ${where}`);
  };
  p = await prof(page);
  assert(p.robots.every((r) => !('condition' in r) && !('ammo' in r) && !('locked' in r)) && !('autoRepair' in p) && p.credits === after1.credits, 'robot stores no damage, ammo or lock; nothing was charged after the battle');
  assert(/Ready/.test(await page.locator('.g-slotcard').first().innerText()), 'robot slot 1 shows Ready after the battle');
  await noRepairUi(page, 'on the hub after a battle');

  // A battle lost on purpose (1v1, own body destroyed) → results, hub and robot slots.
  console.log('NO REPAIRS (lost battle, 1280×720)');
  const lostBefore = await prof(page);
  await page.evaluate(() => window.__game.startMatch({ map: 'foundry2', mode: 'tdm', teamSize: 1, difficulty: 'easy', team: 'red', autoplay: false }));
  await page.waitForFunction(() => window.__game.state === 'match' && window.__game.world && window.__game.world.mode.phase !== 'countdown', null, { timeout: 60000, polling: 200 });
  await page.waitForTimeout(500);
  // Same module instance the game uses (Vite serves the source): destroy our body → defeat.
  await page.evaluate(async () => {
    const { applyDamage } = await import('/src/sim/damage.ts');
    const g = window.__game;
    const me = g.world.getRobot(g.localId);
    const foe = g.world.robots.find((r) => r.team !== me.team);
    applyDamage(g.world, me, 'body', 1e7, { robotId: foe.id, weaponId: 'test' });
  });
  await page.waitForFunction(() => window.__game.state === 'results', null, { timeout: 240000, polling: 500 });
  await page.waitForTimeout(600);
  assert(/DEFEAT/.test(await page.locator('.ui-layer').innerText()), 'the battle was lost');
  await shot(page, 'norepair/results-1280');
  await noRepairUi(page, 'on the results screen after a defeat');
  await click(page, '[data-action="continue"]');
  await page.waitForTimeout(400);
  p = await prof(page);
  assert(p.stats.losses > lostBefore.stats.losses && p.credits > lostBefore.credits, `defeat still paid credits (${lostBefore.credits} → ${p.credits})`);
  assert(p.robots.every((r) => !('condition' in r) && !('ammo' in r) && !('locked' in r)), 'after the defeat the robot stores no damage or ammo');
  assert(/Ready/.test(await page.locator('.g-slotcard').first().innerText()) && (await page.locator('.g-battle:not([disabled])').count()) === 1, 'after the defeat the robot is Ready and PLAY is enabled');
  await noRepairUi(page, 'on the hub after a defeat');
  await page.waitForTimeout(3500); // let the crate / away toasts clear for the shot
  await shot(page, 'norepair/hub-1280');
  await page.screenshot({ path: `${out}/norepair/slots-1280.png`, clip: { x: 0, y: 560, width: 1280, height: 160 } });
  console.log(`  shot ${out}/norepair/slots-1280.png`);
  // The robot's live stats in Build: full durability, nothing missing.
  await tab(page, 'Robot');
  await sub(page, 'Build robot');
  await noRepairUi(page, 'in Build robot after a defeat');
  await shot(page, 'norepair/build-1280');

  // Buy another part
  await tab(page, 'Store');
  const c0 = (await prof(page)).credits;
  await buy(page, 'bucket');
  p = await prof(page);
  assert(p.inventory.bucket === 1 && p.credits === c0 - 100, 'bought a Bucket head');
  // Sell it back (confirm)
  await click(page, '[data-action="mode"][data-v="sell"]');
  await click(page, '[data-action="pick"][data-id="bucket"]');
  await click(page, '[data-action="sell"][data-id="bucket"]');
  await shot(page, '12-store-sell-confirm');
  await confirmModal(page);
  p = await prof(page);
  assert(!p.inventory.bucket && p.credits === c0 - 50, 'sold it back for 50%');

  // Upgrade: fight until level 2 + a matching component for an owned part
  const upgradable = (pd) => {
    const lvl = (() => { let l = 1; while (l < 30 && pd.xp >= 150 * l * (l + 1)) l++; return l; })();
    if (lvl < 2) return null;
    const cat = { gears: ['scoot', 'stocker'], plates: ['tin', 'cell'], coils: ['grip', 'rivet'], chips: ['bucket'], circuits: ['mine'] };
    for (const [t, ids] of Object.entries(cat)) if (pd.components[t] >= 1) for (const id of ids) if (!(pd.upgrades[id] > 0)) return id;
    return null;
  };
  let target = upgradable(await prof(page));
  for (let i = 2; !target && i <= 5; i++) {
    await fight(page, String(i));
    await click(page, '[data-action="continue"]');
    target = upgradable(await prof(page));
  }
  assert(!!target, `upgrade possible for "${target}"`);
  await tab(page, 'Robot');
  await sub(page, 'Upgrade');
  await click(page, `[data-action="sel"][data-id="${target}"]`);
  await shot(page, '13-upgrade');
  await click(page, '[data-action="upgrade"]');
  p = await prof(page);
  assert(p.upgrades[target] === 1, `upgraded ${target} to level 1`);
  await shot(page, '14-upgrade-done');

  // Paint, Stats, Settings, Custom battle, Test Yard + pause overlay
  await sub(page, 'Paint');
  await click(page, '[data-action="paint"][data-v="#3f8fd8"]');
  p = await prof(page);
  assert(p.robots[0].paint.all === '#3f8fd8', 'painted the robot');
  await shot(page, '15-paint');
  // Missions: claim a finished mission (made finished through the profile), the daily re-roll,
  // the achievements grid, and Stats (now a sub-tab of Missions).
  await page.evaluate(() => {
    const g = window.__game;
    g.profile.data.meta.missions[0].progress = 1e9; // loading clamps it to the target: finished
    g.profile.commit();
  });
  await page.reload();
  await page.waitForFunction(() => window.__game && window.__game.state === 'garage' && !document.getElementById('boot'), null, { timeout: 30000 });
  await click(page, '.g-top__tabs [data-tab="missions"]');
  assert((await page.locator('.g-top__tabs [data-tab="missions"] .by-tab__count').count()) === 1, 'Missions tab shows a badge when something is claimable');
  await shot(page, 'meta/missions-1280');
  const mBefore = await prof(page);
  await click(page, '.g-missions [data-action="claim-mission"][data-v="0"]');
  await page.waitForTimeout(300);
  await shot(page, 'meta/missions-claimed-1280');
  p = await prof(page);
  assert(p.meta.missions[0].claimed && p.credits > mBefore.credits, `claimed a daily mission (credits ${mBefore.credits} → ${p.credits})`);
  // re-roll the first mission that offers it (a fresh profile's random missions may already
  // have one finished by the steps above — finished missions show Claim, not the re-roll)
  const rr = Number(await page.locator('.g-missions [data-action="reroll-mission"]').first().getAttribute('data-v'));
  const otherId = p.meta.missions[rr].id;
  await click(page, `.g-missions [data-action="reroll-mission"][data-v="${rr}"]`);
  p = await prof(page);
  assert(p.meta.rerolled && p.meta.missions[rr].id !== otherId && (await page.locator('.g-missions [data-action="reroll-mission"]').count()) === 0, 'free daily re-roll swapped a mission, once');
  await click(page, '.g-sub .by-tab:has-text("Achievements")');
  const achCards = await page.locator('.g-ach__panel [data-ach]').count();
  assert(achCards >= 24, `achievements grid shows ${achCards} achievements`);
  await shot(page, 'meta/achievements-1280');
  const claimable = page.locator('.g-ach__panel [data-action="claim-ach"]');
  if (await claimable.count()) {
    const aBefore = (await prof(page)).meta.claimed.length;
    await claimable.first().click();
    await page.waitForTimeout(200);
    assert((await prof(page)).meta.claimed.length === aBefore + 1, 'claimed an achievement');
  } else console.log('  (no achievement unlocked yet in this run)');
  await click(page, '.g-sub .by-tab:has-text("Pilot record")');
  await shot(page, '16-stats');
  await click(page, '[data-action="settings"]');
  await shot(page, '17-settings');
  // UI size: 80% shrinks the whole UI (--by-ui-scale) once the slider is released; back to 100%.
  const uiScale = () => page.evaluate(() => Number(getComputedStyle(document.documentElement).getPropertyValue('--by-ui-scale')));
  const setUiSize = (v) => page.locator('input[data-k="uiSize"]').evaluate((el, x) => { el.value = String(x); el.dispatchEvent(new Event('change', { bubbles: true })); }, v);
  const scale0 = await uiScale();
  await setUiSize(0.8);
  await page.waitForTimeout(100);
  const scale1 = await uiScale();
  assert(Math.abs(scale1 - scale0 * 0.8) < 0.01 && (await prof(page)).settings.uiSize === 0.8, `UI size 80% scales the UI (${scale0} → ${scale1}) and is saved`);
  await setUiSize(1);
  await page.waitForTimeout(100);
  assert(Math.abs((await uiScale()) - scale0) < 0.001, 'UI size 100% restores the scale');
  // Issue #70: Graphics → Advanced. An override applies at once (no reload) and shows the preset
  // as Custom; picking the preset again clears it.
  const gfx = () => page.evaluate(() => window.__game.game.renderer.quality.bloomScale);
  const presetText = () => page.locator('.g-settings select[data-k="quality"]').evaluate((el) => el.selectedOptions[0]?.textContent ?? '');
  const bloom0 = await gfx();
  await click(page, '.g-settings details[data-adv] > summary');
  const bloomTo = bloom0 > 0 ? 'off' : 'on';
  await page.locator('.g-settings select[data-g="bloom"]').selectOption(bloomTo);
  await page.waitForTimeout(150);
  const bloom1 = await gfx();
  const custom = await presetText();
  assert((await prof(page)).settings.graphics.bloom === bloomTo && bloom1 > 0 === (bloomTo === 'on') && /^Custom \(based on /.test(custom), `Advanced → Bloom ${bloomTo} applies at once and the preset reads "${custom}" (bloom ${bloom0} → ${bloom1})`);
  assert(await page.locator('.g-settings details[data-adv]').evaluate((d) => d.open), 'the Advanced section stays open after a change');
  await shot(page, '17b-settings-advanced');
  await page.locator('.g-settings select[data-k="quality"]').selectOption((await prof(page)).settings.quality);
  await page.waitForTimeout(150);
  const bloom2 = await gfx();
  assert(Object.keys((await prof(page)).settings.graphics).length === 0 && bloom2 === bloom0 && !/^Custom/.test(await presetText()), `picking the preset again clears the overrides (bloom ${bloom2}, "${await presetText()}")`);
  // Issue #62: Sound offers menu-sound volume, mono and sound in the background; each is saved
  // and reaches the mix. Defaults: menu sounds 80%, stereo, muted in the background.
  const s0 = (await prof(page)).settings;
  assert(s0.uiVolume === 0.8 && s0.monoAudio === false && s0.backgroundSound === 'mute', `sound defaults: menu sounds ${s0.uiVolume}, mono ${s0.monoAudio}, background ${s0.backgroundSound}`);
  const mixOf = () => page.evaluate(() => {
    const m = window.__game.game.sfx.mix;
    return { prefs: { ...m.prefs }, silent: m.silent, master: m.gains.master };
  });
  await page.locator('input[data-k="uiVolume"]').evaluate((el) => { el.value = '0.3'; el.dispatchEvent(new Event('input', { bubbles: true })); });
  await page.locator('.g-settings [data-row="backgroundSound"] select').selectOption('quieter');
  await page.locator('input[data-k="monoAudio"]').evaluate((el) => { el.checked = true; el.dispatchEvent(new Event('change', { bubbles: true })); });
  const s1 = (await prof(page)).settings;
  const m1 = await mixOf();
  assert(s1.uiVolume === 0.3 && s1.monoAudio === true && s1.backgroundSound === 'quieter' && m1.prefs.ui === 0.3 && m1.prefs.mono === true && m1.prefs.background === 'quieter', 'Menu sounds, Mono audio and Sound in the background are saved and reach the mix');
  await page.locator('input[data-k="uiVolume"]').evaluate((el) => { el.value = '0.8'; el.dispatchEvent(new Event('input', { bubbles: true })); });
  await page.locator('.g-settings [data-row="backgroundSound"] select').selectOption('mute');
  await page.locator('input[data-k="monoAudio"]').evaluate((el) => { el.checked = false; el.dispatchEvent(new Event('change', { bubbles: true })); });
  // The window loses the focus (faked: headless pages keep it): the game goes silent; back, it plays again.
  const blurred = await page.evaluate(async () => {
    const real = document.hasFocus;
    document.hasFocus = () => false;
    window.dispatchEvent(new Event('blur'));
    const m = window.__game.game.sfx.mix;
    const away = { silent: m.silent, master: m.gains.master };
    await new Promise((r) => setTimeout(r, 400));
    const ac = window.__game.game.sfx.ctx;
    const heard = ac && ac.state === 'running' ? window.__game.game.sfx.master.gain.value : null;
    document.hasFocus = real;
    window.dispatchEvent(new Event('focus'));
    return { away, heard, back: { silent: m.silent, master: m.gains.master } };
  });
  assert(blurred.away.silent && blurred.away.master === 0 && (blurred.heard === null || blurred.heard < 0.001) && !blurred.back.silent && blurred.back.master > 0.5, `unfocused, the game is muted (master gain ${blurred.heard ?? 'no running context'}); focused again, it plays`);
  // Issue #61: Settings → Accessibility. Reduced motion On stops the HUD's alert pulse (a probe
  // with the HUD alert's classes), Off brings it back whatever the OS says; Sprint → Toggle is saved.
  const setAccess = (k, v) => page.locator(`.g-settings [data-a="${k}"]`).evaluate((el, x) => { el.value = String(x); el.dispatchEvent(new Event('change', { bubbles: true })); }, v);
  const pulse = () => page.evaluate(() => {
    const d = document.createElement('div');
    d.className = 'hk-alert bad';
    document.body.appendChild(d);
    const name = getComputedStyle(d).animationName;
    d.remove();
    return { name, calm: document.documentElement.classList.contains('by-calm') };
  });
  assert((await page.locator('.g-settings .g-set__group:has-text("Accessibility")').count()) === 1, 'Settings has an Accessibility section');
  await setAccess('reducedMotion', 'on');
  const calmOn = await pulse();
  assert(calmOn.calm && calmOn.name === 'none' && (await prof(page)).settings.access.reducedMotion === 'on', `reduced motion On: HUD alerts do not pulse (${JSON.stringify(calmOn)})`);
  await setAccess('reducedMotion', 'off');
  const calmOff = await pulse();
  assert(!calmOff.calm && calmOff.name === 'hud-pulse', `reduced motion Off: HUD alerts pulse again (${JSON.stringify(calmOff)})`);
  await setAccess('reducedMotion', 'auto');
  // Auto follows the OS preference, also when it changes while the game runs.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.waitForTimeout(100);
  const osOn = await pulse();
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.waitForTimeout(100);
  const osOff = await pulse();
  assert(osOn.calm && osOn.name === 'none' && !osOff.calm && osOff.name === 'hud-pulse', `reduced motion Auto: with the OS preference on, HUD alerts do not pulse (${JSON.stringify(osOn)} / off ${JSON.stringify(osOff)})`);
  await setAccess('sprint', 'toggle');
  assert((await prof(page)).settings.access.sprint === 'toggle', 'Sprint: Toggle is saved');
  await setAccess('sprint', 'hold');
  // Issue #75: Render scale 50 % with Dynamic resolution off holds a scene buffer of half the
  // screen's resolution (what the perf overlay shows as the buffer); the preset puts it back.
  const sceneInfo = () => page.evaluate(() => { const g = window.__game.game; const r = g.renderer; return { scene: r.sceneSize, w: innerWidth, h: innerHeight, dpr: devicePixelRatio || 1, maxPr: r.quality.maxPixelRatio, dynres: g.perf.dynresEnabled, buffer: g.perf.report().buffer }; });
  const full = await sceneInfo();
  await page.locator('.g-settings select[data-g="renderScale"]').selectOption('50');
  await page.locator('.g-settings select[data-g="dynres"]').selectOption('off');
  await page.waitForTimeout(300);
  const halfRes = await sceneInfo();
  const wantW = Math.round(halfRes.w * Math.min(halfRes.dpr, halfRes.maxPr) * 0.5);
  assert(!halfRes.dynres && halfRes.scene.width === wantW && halfRes.buffer[0] === wantW && halfRes.buffer[1] === halfRes.scene.height, `Render scale 50 %, dynamic resolution off: scene buffer ${halfRes.scene.width}×${halfRes.scene.height} (want width ${wantW}; was ${full.scene.width}×${full.scene.height})`);
  await page.locator('.g-settings select[data-k="quality"]').selectOption((await prof(page)).settings.quality);
  await page.waitForTimeout(300);
  const back = await sceneInfo();
  assert(back.dynres === full.dynres && back.scene.width === full.scene.width, `the preset restores the buffer (${back.scene.width}×${back.scene.height}) and dynamic resolution (${back.dynres})`);
  // Issue #76 (and #75's limit): Display → Field of view, Brightness, Vignette, Frame-rate limit
  // apply at once and are saved; the defaults put today's picture back.
  const slide = (k, v) => page.locator(`.g-settings input[data-k="${k}"]`).evaluate((el, x) => { el.value = String(x); el.dispatchEvent(new Event('input', { bubbles: true })); }, v);
  const look = () => page.evaluate(() => { const g = window.__game.game; return { fov: g.camera.baseFov, exposure: g.renderer.exposureScale, vignette: g.renderer.vignetteOn, cap: g.perf.debug().pacer.capDivisor, display: g.perf.pacer.displayMs }; });
  await slide('fov', 75);
  await slide('brightness', 0.5);
  await page.locator('.g-settings input[data-k="vignette"]').evaluate((el) => el.click());
  await page.locator('.g-settings select[data-k="frameCap"]').selectOption('30');
  await page.waitForTimeout(400);
  const changed = await look();
  const saved = (await prof(page)).settings;
  const fovText = await page.locator('.g-settings [data-v="fov"]').textContent();
  const capWant = changed.display ? Math.max(1, Math.round(1000 / 30 / changed.display)) : 1;
  assert(changed.fov === 75 && fovText === '108°' && changed.exposure === 1.5 && changed.vignette === false && changed.cap === capWant && saved.fov === 75 && saved.brightness === 0.5 && saved.vignette === false && saved.frameCap === '30', `Display: FOV ${changed.fov} (${fovText}), exposure ×${changed.exposure}, vignette ${changed.vignette}, limit every ${changed.cap} callbacks (want ${capWant}), saved`);
  await page.locator('.g-settings [data-row="calib"]').scrollIntoViewIfNeeded();
  await shot(page, '17c-settings-display');
  await slide('fov', 62);
  await slide('brightness', 0);
  await page.locator('.g-settings input[data-k="vignette"]').evaluate((el) => el.click());
  await page.locator('.g-settings select[data-k="frameCap"]').selectOption('display');
  await page.waitForTimeout(200);
  const restored = await look();
  assert(restored.fov === 62 && restored.exposure === 1 && restored.vignette === true && restored.cap === 1, `Display defaults restore today's picture (${JSON.stringify(restored)})`);
  await page.keyboard.press('Escape');
  await click(page, '[data-action="play"]');
  await click(page, '.g-play [data-play="practice"]');
  // innerText follows the title's text-transform: uppercase
  assert(/Practice vs bots/i.test(await page.locator('.g-custom .by-modal__title').innerText()), 'PLAY → Practice vs bots opens the practice screen (two clicks)');
  await shot(page, '18-custom-battle');
  await page.keyboard.press('Escape');
  assert((await page.locator('.g-modal:visible').count()) === 0, 'Esc closes modals');
  await page.keyboard.press('Escape');
  assert(await page.evaluate(() => window.__game.game.garageScreen === 'hub'), 'Esc backs out to the hub');

  await click(page, '[data-action="testyard"]');
  await page.waitForFunction(() => window.__game.state === 'match', null, { timeout: 30000 });
  await page.waitForTimeout(1500);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);
  await shot(page, '19-testyard-pause');
  await click(page, '.g-pause [data-action="leave"]');
  assert((await state(page)) === 'garage', 'left the Test Yard back to the garage');

  // Leave a real battle early → the robot is ready at once → the result is applied later
  const battlesBefore = (await prof(page)).stats.battles;
  // Real-time speed here so the left battle is still running when we reload.
  await page.evaluate(() => { window.__game.game.timeScale = 1; });
  await practice(page);
  if (await page.locator('.g-modal [data-m="ok"]:visible').count()) await confirmModal(page);
  await page.waitForFunction(() => window.__game.state === 'match', null, { timeout: 30000 });
  await page.waitForTimeout(1000);
  await page.keyboard.press('Escape');
  await click(page, '.g-pause [data-action="leave"]');
  p = await prof(page);
  assert(!('locked' in p.robots[0]) && (await page.locator('.g-battle:not([disabled])').count()) === 1 && /Ready/.test(await page.locator('.g-slotcard').first().innerText()), 'after leaving early the robot is Ready and PLAY is enabled');
  await shot(page, '20-hub-after-leaving');
  // Reload while that battle is unresolved: it must be resumed and applied, not dropped.
  await page.waitForTimeout(3500); // let a snapshot be stored
  assert((await prof(page)).pendingBattles.length === 1, 'left battle stored in the profile');
  await page.reload();
  await page.waitForFunction(() => window.__game && window.__game.state === 'garage', null, { timeout: 30000 });
  assert((await prof(page)).pendingBattles.length === 1, 'after reload the left battle is still pending');
  await page.waitForFunction(() => /While you were away/.test(document.querySelector('.g-toast')?.textContent ?? ''), null, { timeout: 240000, polling: 250 });
  await shot(page, '21-while-you-were-away');
  p = await prof(page);
  assert(p.stats.battles > battlesBefore && p.pendingBattles.length === 0, 'resumed battle resolved after reload: result applied');
  await noRepairUi(page, 'after "While you were away"');
  await page.close();

  // ================================================================ the PLAY menu (issue #18)
  console.log('PLAY MENU (1280×720)');
  const tiles = (pg) => pg.evaluate(() => [...document.querySelectorAll('.g-play [data-play]')].map((b) => ({ id: b.dataset.play, on: !b.disabled, text: b.innerText })));
  const focusedTile = (pg) => pg.evaluate(() => document.activeElement?.getAttribute('data-play'));
  // A page with no game server (this Vite server's public/config.json says ws: null).
  const off = await newPage(1280, 720);
  await off.goto(new URL('/', base).href);
  await off.waitForFunction(() => window.__game && window.__game.state === 'garage' && !document.getElementById('boot'), null, { timeout: 30000 });
  assert((await off.locator('.g-battle').innerText()).trim() === 'PLAY' && (await off.locator('[data-action="custom"], [data-action="online"]').count()) === 0, 'the top button says PLAY; no Custom battle or Online battle buttons');
  await click(off, '[data-action="play"]');
  await off.waitForFunction(() => !!document.querySelector('.g-play [data-play="quick"][disabled]'), null, { timeout: 15000 });
  let t = await tiles(off);
  assert(t.map((x) => x.id).join() === 'quick,lobbies,practice,testyard', 'PLAY shows Quick match, Lobbies, Practice vs bots, Test Yard');
  assert(!t[0].on && /no game server/i.test(t[0].text), 'no server: Quick match is greyed out with the reason');
  assert((await focusedTile(off)) === 'practice', 'no server: Practice vs bots is the default');
  await shot(off, 'play-menu-noserver');
  await click(off, '.g-play [data-play="lobbies"]');
  await off.waitForSelector('.net-modal .net-addr', { state: 'visible', timeout: 15000 });
  assert(await off.locator('.net-addr').isVisible(), 'no server: Lobbies shows the Server address (Advanced open)');
  await shot(off, 'play-lobbies-noserver');
  await off.keyboard.press('Escape');
  await off.close();

  // A page whose /config.json names a game server that wants a join code (so nothing connects).
  const on = await newPage(1280, 720);
  await on.route('**/config.json', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ boltyard: 1, ws: '/ws', joinCode: true, accounts: false }) }));
  // Issue #82: the server's counts (numbers only) and a play night three days ahead.
  const night = Date.now() + 3 * 86_400_000;
  await on.route('**/api/presence', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ presence: { online: 3, lobby: 1, battle: 0, lobbies: 1 }, playNight: { start: night, end: night + 3 * 3_600_000 } }) }));
  await on.goto(new URL('/', base).href);
  await on.waitForFunction(() => window.__game && window.__game.state === 'garage' && !document.getElementById('boot'), null, { timeout: 30000 });
  await click(on, '[data-action="play"]');
  await on.waitForFunction(() => !!document.querySelector('.g-play [data-play="quick"]:not([disabled])'), null, { timeout: 15000 });
  t = await tiles(on);
  assert(t[0].on && (await focusedTile(on)) === 'quick', 'with a server: Quick match is enabled and the default');
  await on.waitForSelector('.g-play__live', { state: 'visible', timeout: 15000 });
  const liveLine = await on.locator('.g-play__live').innerText();
  assert(/3 pilots online · 1 lobby open/.test(liveLine) && /Next play night: /.test(liveLine), `with a server: the Play panel says who is on and the next play night (issue #82): "${liveLine.replace(/\s+/g, ' ')}"`);
  assert((await focusedTile(on)) === 'quick', 'the live line arriving keeps Quick match focused');
  assert(!t.some((x) => /home network/i.test(x.text)), 'no tile mentions the home network');
  await shot(on, 'play-menu-online');
  await click(on, '.g-play [data-play="lobbies"]');
  await on.waitForSelector('.net-modal .net-code', { state: 'visible', timeout: 15000 });
  assert(!(await on.locator('.net-addr').isVisible()) && (await on.locator('.net-adv summary').isVisible()), 'with a server: the Server address is hidden behind Advanced');
  assert(!/home network/i.test(await on.locator('.net-modal').innerText()), 'the online panel does not mention the home network on a page with its own server');
  await shot(on, 'play-lobbies-online');
  await on.keyboard.press('Escape');
  await click(on, '[data-action="play"]');
  await click(on, '.g-play [data-play="quick"]');
  await on.waitForFunction(() => /join code/i.test(document.querySelector('.net-connect .net-status')?.textContent ?? ''), null, { timeout: 15000 });
  assert(true, 'with a server: Quick match connects at once (here it stops to ask for the join code)');
  await on.keyboard.press('Escape');
  await on.close();

  // ================================================================ every screen, rich profile, 1920×1080
  console.log('SCREENS (?profile=rich, 1920×1080)');
  for (const screen of ['garage', 'workbench', 'store', 'results']) {
    const pg = await newPage(1920, 1080);
    await pg.goto(new URL(`/?profile=rich&screen=${screen}`, base).href);
    await pg.waitForFunction(() => window.__game && (window.__game.state === 'garage' || window.__game.state === 'results'), null, { timeout: 30000 });
    if (screen === 'workbench') {
      await click(pg, '[data-action="housing"][data-id="clamp"]');
      await pg.locator('[data-action="add-inset"][data-id="hammer"]').hover();
    }
    await shot(pg, `rich-${screen}-1080`);
    await pg.close();
  }
  const pg = await newPage(1920, 1080);
  await pg.goto(new URL('/?profile=rich&screen=build', base).href);
  await pg.waitForFunction(() => window.__game && window.__game.state === 'garage', null, { timeout: 30000 });
  await shot(pg, 'rich-build-1080');
  await pg.locator('[data-tip-module]').first().hover();
  await shot(pg, 'rich-build-tooltip-1080');
  await click(pg, '.g-sub .by-tab:has-text("Upgrade")');
  await shot(pg, 'rich-upgrade-1080');
  await click(pg, '[data-action="slot"][data-v="1"]');
  await click(pg, '.g-sub .by-tab:has-text("Build robot")');
  await shot(pg, 'rich-build-octo-1080');
  await pg.close();
  // Stage 7 screens with the rich profile at both sizes.
  for (const [w, hgt, tag] of [[1280, 720, '1280'], [1920, 1080, '1920']]) {
    const pg = await newPage(w, hgt);
    await pg.goto(new URL('/?profile=rich&screen=hub', base).href);
    await pg.waitForFunction(() => window.__game && window.__game.state === 'garage' && !document.getElementById('boot'), null, { timeout: 30000 });
    await pg.evaluate(() => {
      const d = window.__game.profile.data;
      d.flags.howtoDismissed = true;
      d.meta.missions[0].progress = 1e9; // finished (clamped below)
      d.meta.missions[1].progress = 1;
      window.__game.profile.commit();
    });
    await pg.reload();
    await pg.waitForFunction(() => window.__game && window.__game.state === 'garage' && !document.getElementById('boot'), null, { timeout: 30000 });
    await shot(pg, `meta/rich-hub-card-${tag}`);
    await pg.locator('.g-top__tabs [data-tab="missions"]').click();
    await shot(pg, `meta/rich-missions-${tag}`);
    await pg.locator('.g-sub .by-tab:has-text("Achievements")').click();
    await shot(pg, `meta/rich-achievements-${tag}`);
    await pg.goto(new URL('/?profile=rich&screen=results', base).href);
    await pg.waitForFunction(() => window.__game && window.__game.state === 'results' && !document.getElementById('boot'), null, { timeout: 30000 });
    await shot(pg, `meta/rich-results-${tag}`);
    await pg.locator('.g-res__crate [data-action="open-crate"]').click();
    await pg.waitForTimeout(350);
    await shot(pg, `meta/rich-crate-opening-${tag}`);
    await pg.waitForTimeout(1200);
    await shot(pg, `meta/rich-crate-opened-${tag}`);
    await pg.close();
  }

  // Issue #28: the component sheet (src/client/ui/theme/sample.html) renders every part and its
  // colour tokens, and is screenshotted whole at both sizes for review.
  for (const [w, hgt] of [[1280, 720], [1920, 1080]]) {
    const pg = await newPage(w, hgt);
    await pg.goto(new URL('/src/client/ui/theme/sample.html', base).href);
    await pg.waitForSelector('[data-swatches] .sw', { timeout: 30000 });
    await pg.evaluate(() => document.fonts.ready);
    const sheet = await pg.evaluate(() => ({
      parts: [...document.querySelectorAll('[data-sheet]')].map((e) => e.getAttribute('data-sheet')).join(','),
      swatches: document.querySelectorAll('[data-swatches] .sw').length,
      display: document.fonts.check('16px "Lilita One"'),
    }));
    assert(sheet.parts === 'tokens,type,lobby,play,party,loading' && sheet.swatches >= 30 && sheet.display, `component sheet at ${w}: parts ${sheet.parts}, ${sheet.swatches} colour tokens, display font loaded`);
    await pg.waitForTimeout(250);
    await pg.screenshot({ path: `${out}/component-sheet-${w}.png`, fullPage: true });
    console.log(`  shot ${out}/component-sheet-${w}.png`);
    await pg.close();
  }

  const small = await newPage(1280, 720);
  for (const screen of ['workbench', 'store', 'results', 'build']) {
    await small.goto(new URL(`/?profile=rich&screen=${screen}`, base).href);
    await small.waitForFunction(() => window.__game && (window.__game.state === 'garage' || window.__game.state === 'results'), null, { timeout: 30000 });
    await shot(small, `rich-${screen}-720`);
  }
  // Issue #118: an online battle whose server pay was delayed says so on the results screen.
  await small.goto(new URL('/?profile=rich&screen=results&pay=delayed', base).href);
  await small.waitForFunction(() => window.__game && window.__game.state === 'results', null, { timeout: 30000 });
  const delayedNote = (await small.locator('.g-results [data-pay-note="delayed"]').textContent({ timeout: 5000 }).catch(() => null)) ?? '';
  assert(/^Payment delayed/.test(delayedNote) && (await small.locator('.g-results .g-res__rewards').count()) === 0, `results say the server pay is delayed (no amounts): "${delayedNote}"`);
  await shot(small, 'rich-results-pay-delayed-720');
  await small.close();

  const uniq = [...new Set(warnings)];
  if (uniq.length) console.log(`console warnings (not fatal, ${warnings.length}):\n${uniq.slice(0, 10).join('\n')}`);
  console.log(errors.length ? `CONSOLE ERRORS (${errors.length}):\n${errors.join('\n')}` : 'NO CONSOLE ERRORS');
  exitCode = errors.length ? 1 : 0;
} catch (e) {
  if (e === SKIP_REST) {
    console.log(errors.length ? `CONSOLE ERRORS (${errors.length}):\n${errors.join('\n')}` : 'NO CONSOLE ERRORS');
    exitCode = errors.length ? 1 : 0;
  } else {
    console.error(e);
    if (errors.length) console.log(`CONSOLE ISSUES (${errors.length}):\n${errors.join('\n')}`);
  }
} finally {
  await browser.close();
  await server.close();
}
console.log(exitCode === 0 ? 'UI LOOP PASSED' : 'UI LOOP FAILED');
process.exit(exitCode);
