// UI scale check (PLAN.md Stage 5 — UI scale). Starts its own Vite server (HMR/watch off) and
// captures hub, store, workbench, build, a battle HUD and results at each window size into
// shots/garage/sizes/, then checks the main layout blocks: each must lie inside the window and
// not overlap another block. Also clicks a tab and hovers a tile at a non-1 scale to check that
// pointer targets and the tooltip line up with the zoomed UI.
// Usage: node scripts/ui-sizes.mjs [WxH ...]   (default: all sizes below)
//        UI_SIZE=1.3 node scripts/ui-sizes.mjs 1280x720   (the "UI size" setting; shots get a -ui130 suffix)
import { chromium } from 'playwright-core';
import { gpuArgs } from './chrome-gpu.ts';
import { mkdirSync } from 'node:fs';

const out = 'shots/garage/sizes';
mkdirSync(out, { recursive: true });
const UI_SIZE = Number(process.env.UI_SIZE ?? 1);
const SUFFIX = UI_SIZE === 1 ? '' : `-ui${Math.round(UI_SIZE * 100)}`;
const SIZES = (process.argv.slice(2).length ? process.argv.slice(2) : ['800x600', '1024x576', '1280x720', '1366x768', '1512x982', '1920x1080', '2560x1440', '3440x1440']).map((s) => s.split('x').map(Number));

const { createServer } = await import('vite');
const server = await createServer({ server: { port: 0, strictPort: false, hmr: false, watch: null }, logLevel: 'warn' });
await server.listen();
const base = server.resolvedUrls?.local?.[0] ?? `http://localhost:${server.config.server.port}/`;
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: [...gpuArgs(), '--enable-gpu'] });
const errors = [];
const problems = [];

async function page(w, h) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h } });
  const pg = await ctx.newPage();
  pg.on('pageerror', (e) => errors.push(`[pageerror ${w}x${h}] ${e.message}`));
  pg.on('console', (m) => m.type() === 'error' && errors.push(`[error ${w}x${h}] ${m.text()}`));
  return pg;
}
// Ready = the game is in one of `states` and the loading screen has gone.
const ready = (pg, states = ['garage', 'results']) => pg.waitForFunction((s) => window.__game && s.includes(window.__game.state) && !document.getElementById('boot'), states, { timeout: 40000 });

/** Layout blocks per screen: must be inside the window and must not overlap each other. */
const BLOCKS = {
  garage: [
    '.g-top__tabs', '.g-top__battle', '.g-top__wallet', '.g-sub > *',
    '.g-main .g-screen:not([hidden]) > *', '.g-hubcol > *', '.g-hubcol [data-action]', '.g-slots-bar > *', '.g-side > *',
  ],
  results: ['.g-results > * > *'],
  hud: ['.hud > .hz'],
};

/** goto + wait; with UI_SIZE set, store the setting in that page's profile and reload once. */
async function open(pg, url, states) {
  await pg.goto(url);
  await ready(pg, states);
  if (UI_SIZE === 1) return;
  const changed = await pg.evaluate((u) => {
    const p = window.__game.profile;
    if (p.data.settings.uiSize === u) return false;
    p.data.settings.uiSize = u;
    p.commit();
    return true;
  }, UI_SIZE);
  if (changed) {
    await pg.reload();
    await ready(pg, states);
  }
}

async function check(pg, name, kind) {
  const res = await pg.evaluate((sels) => {
    const W = innerWidth;
    const H = innerHeight;
    const vis = (e) => {
      const r = e.getBoundingClientRect();
      const cs = getComputedStyle(e);
      return r.width > 2 && r.height > 2 && cs.visibility !== 'hidden' && cs.display !== 'none' && Number(cs.opacity) > 0.05 && e.closest('[style*="display: none"]') === null;
    };
    const els = [...new Set(sels.flatMap((s) => [...document.querySelectorAll(s)]))].filter(vis);
    const label = (e) => `${e.tagName.toLowerCase()}.${[...e.classList].slice(0, 2).join('.')}`;
    const issues = [];
    // Clip each rect by scrolling / clipping ancestors (a scrolled-away card is not an overlap).
    const clipped = (e) => {
      let r = e.getBoundingClientRect();
      let l = r.left, t = r.top, rr = r.right, b = r.bottom;
      for (let a = e.parentElement; a; a = a.parentElement) {
        const cs = getComputedStyle(a);
        if (cs.overflowX !== 'visible' || cs.overflowY !== 'visible') {
          const ar = a.getBoundingClientRect();
          l = Math.max(l, ar.left); t = Math.max(t, ar.top); rr = Math.min(rr, ar.right); b = Math.min(b, ar.bottom);
        }
      }
      return { left: l, top: t, right: Math.max(l, rr), bottom: Math.max(t, b) };
    };
    const rects = els.map((e) => [e, clipped(e)]);
    for (const [e, r] of rects) {
      if (r.left < -1 || r.top < -1 || r.right > W + 1 || r.bottom > H + 1) issues.push(`outside window: ${label(e)} [${r.left | 0},${r.top | 0} → ${r.right | 0},${r.bottom | 0}]`);
    }
    for (let i = 0; i < rects.length; i++)
      for (let j = i + 1; j < rects.length; j++) {
        const [a, ra] = rects[i];
        const [b, rb] = rects[j];
        if (a.contains(b) || b.contains(a)) continue;
        const ox = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left);
        const oy = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
        if (ox > 2 && oy > 2) issues.push(`overlap: ${label(a)} × ${label(b)} (${ox | 0}×${oy | 0})`);
      }
    return { issues, scale: getComputedStyle(document.documentElement).getPropertyValue('--by-ui-scale') };
  }, BLOCKS[kind]);
  for (const i of res.issues) problems.push(`${name}: ${i}`);
  return res.scale;
}

async function shot(pg, name, kind) {
  await pg.waitForTimeout(350);
  const scale = await check(pg, name, kind);
  await pg.screenshot({ path: `${out}/${name}${SUFFIX}.png` });
  console.log(`  shot ${out}/${name}${SUFFIX}.png  (ui scale ${scale.trim()})`);
}

try {
  for (const [w, h] of SIZES) {
    const tag = `${w}x${h}`;
    console.log(`SIZE ${tag}`);
    // Fresh profile hub (welcome card showing), then the rich profile for the other screens.
    let pg = await page(w, h);
    await open(pg, new URL('/?screen=hub', base).href);
    await shot(pg, `hub-${tag}`, 'garage');
    // Fresh profile after its first battle: the "How robots are built" card AND today's missions
    // (with an unopened crate) — the left column must stay clear of the slot bar and the robot.
    await pg.evaluate(() => {
      const p = window.__game.profile;
      p.data.meta.crate = { outcome: 'loss', reward: { credits: 5, xp: 0, components: {} } };
      if (p.data.meta.missions[0]) p.data.meta.missions[0].progress = 1e6;
      p.commit();
    });
    await pg.waitForTimeout(300);
    const cards = await pg.evaluate(() => ({ welcome: !!document.querySelector('.g-hubcol .g-welcome'), missions: !!document.querySelector('.g-hubcol .g-hubmissions') }));
    if (!cards.welcome || !cards.missions) problems.push(`${tag}: fresh hub should show both the tutorial and the missions card (${JSON.stringify(cards)})`);
    await shot(pg, `hub-fresh-cards-${tag}`, 'garage');
    await pg.close();
    pg = await page(w, h);
    for (const screen of ['hub', 'store', 'workbench', 'build', 'missions', 'achievements', 'results']) {
      await open(pg, new URL(`/?profile=rich&screen=${screen}`, base).href);
      if (screen === 'workbench') {
        await pg.locator('[data-action="housing"][data-id="clamp"]').first().click();
        await pg.mouse.move(w / 2, h / 2);
      }
      await shot(pg, `${screen === "hub" ? "rich-hub" : screen}-${tag}`, screen === 'results' ? 'results' : 'garage');
    }
    // Pointer check at this scale: clicking the Store tab must open the Store; hovering a tile
    // must show its tooltip next to the pointer.
    await open(pg, new URL('/?profile=rich&screen=build', base).href);
    await pg.locator('.g-top__tabs .by-tab:text-is("Store")').click();
    const onStore = await pg.locator('.g-store').first().isVisible();
    if (!onStore) problems.push(`${tag}: clicking the Store tab did not open the Store`);
    await pg.locator('.g-top__tabs .by-tab:text-is("Robot")').click();
    const tile = pg.locator('[data-tip-module]').first();
    const tb = await tile.boundingBox();
    if (tb) {
      const mx = tb.x + tb.width / 2;
      const my = tb.y + tb.height / 2;
      await pg.mouse.move(mx, my);
      await pg.waitForTimeout(200);
      const tip = await pg.locator('.g-tip').first().boundingBox();
      if (!tip) problems.push(`${tag}: no tooltip on hover`);
      else if (tip.x > mx + 60 || tip.x + tip.width < mx - 60 || tip.y > my + 60 || tip.y + tip.height < my - 400) problems.push(`${tag}: tooltip at ${tip.x | 0},${tip.y | 0} is far from the pointer ${mx | 0},${my | 0}`);
      else if (tip.x < 0 || tip.y < 0 || tip.x + tip.width > w || tip.y + tip.height > h) problems.push(`${tag}: tooltip runs off the window`);
      await shot(pg, `tooltip-${tag}`, 'garage');
    }
    await pg.close();
    // Issue #22: the garage walkthrough at this size — its ring must sit on the element to click
    // and its card stay inside the window (Robot tab, then the Workbench's first highlight).
    pg = await page(w, h);
    await open(pg, new URL('/?onboarding=1', base).href);
    await pg.evaluate(() => {
      const p = window.__game.profile;
      Object.assign(p.data.flags, { pilotNamed: true, bootcampDone: true, bootcampRewarded: true, controlsSeen: true });
      p.data.inventory.grip = 1;
      p.data.inventory.rivet = 1;
      p.commit();
    });
    await pg.reload();
    await ready(pg);
    for (const step of ['robot', 'workbench', 'module']) {
      const s = await pg
        .waitForFunction((id) => document.querySelector('.g-spot__card')?.dataset.step === id, step, { timeout: 8000 })
        .then(() => pg.waitForTimeout(400))
        .then(() =>
          pg.evaluate(() => {
            const t = window.__game.game.firstRun.spotlightTarget;
            const box = (e) => e && e.getBoundingClientRect();
            return { t: box(t), r: box(document.querySelector('.g-spot__ring')), c: box(document.querySelector('.g-spot__card')) };
          }),
        )
        .catch(() => null);
      if (!s || !s.t) {
        problems.push(`${tag}: walkthrough step "${step}" did not come up with a highlight`);
        break;
      }
      if (!(s.r.left <= s.t.left + 1 && s.r.top <= s.t.top + 1 && s.r.right >= s.t.right - 1 && s.r.bottom >= s.t.bottom - 1)) problems.push(`${tag}: walkthrough "${step}" ring is not around its element`);
      if (s.c.left < 0 || s.c.top < 0 || s.c.right > w + 1 || s.c.bottom > h + 1) problems.push(`${tag}: walkthrough "${step}" card runs off the window`);
      await pg.screenshot({ path: `${out}/walkthrough-${step}-${tag}${SUFFIX}.png` });
      if (step !== 'module') await pg.mouse.click((s.t.left + s.t.right) / 2, (s.t.top + s.t.bottom) / 2);
    }
    await pg.close();
    // Battle HUD.
    pg = await page(w, h);
    await open(pg, new URL('/?quick=1&autoplay=1&mode=tdm&map=foundry2&seed=7&speed=1', base).href, ['match']);
    await pg.waitForTimeout(5000);
    await shot(pg, `battle-${tag}`, 'hud');
    await pg.close();
  }
} catch (e) {
  console.error(e);
  problems.push(`script error: ${e.message}`);
} finally {
  await browser.close();
  await server.close();
}
if (errors.length) console.log(`CONSOLE ERRORS (${errors.length}):\n${[...new Set(errors)].slice(0, 20).join('\n')}`);
console.log(problems.length ? `LAYOUT PROBLEMS (${problems.length}):\n${problems.join('\n')}` : 'NO LAYOUT PROBLEMS');
process.exit(errors.length || problems.length ? 1 : 0);
