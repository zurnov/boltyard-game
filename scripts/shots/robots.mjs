// Robot art shots (A1): the part gallery, per-category close-ups, single parts, assembled
// robots from several angles, damage / wreck states, and a battle at normal camera distance.
// Env SHOTS_ROBOTS=quick limits it to the overview + robots (faster iteration).
// Content pack 1 (Stage 7) shots go to shots/robots/pack1/: every new part alone and damaged,
// the pack icon sheet, the pack showcase robots (clean / damaged / wreck / faded / moving /
// firing) with triangle + draw-call numbers, and two battle shots with new-part bots.
// Env SHOTS_ROBOTS=pack1 runs only that step.

import { mkdirSync } from 'node:fs';

const CATS = ['frame', 'engine', 'shell', 'battery', 'head', 'mechanism', 'barrel', 'device', 'robots'];
const ROBOTS = 8;
const PACK1 = {
  frame: ['crawler', 'skimmer', 'roller', 'raft'],
  shell: ['crate', 'boiler', 'citadel'],
  head: ['kettle', 'goggles', 'beacon'],
  mechanism: ['steady', 'twin', 'ram'],
  barrel: ['sparkler', 'skipper', 'stitch', 'arc', 'thumper', 'slugger', 'churn', 'sunbeam', 'scatterpack'],
};
/** Gallery indices of the pack showcase robots (showcase.ts PACK1_SHOWCASE, appended at 8). */
const PACK_ROBOTS = [8, 9, 10, 11, 12, 13];

/**
 * Single-crosshair arm aim (shots/robots/aim/): a 2-arm (Patch), 4-arm (Tankard) and Twin
 * (Duster) robot aiming at a target 5 / 15 / 60 m ahead, from above and from the game camera.
 * Arms turn by the sim's convergeDir angles; tracers run from the visible muzzles to the target.
 */
async function aim(page, base, out) {
  const dir = `${out}/aim`;
  mkdirSync(dir, { recursive: true });
  for (const [r, name] of [[0, 'patch-2arm'], [4, 'tankard-4arm'], [13, 'duster-twin']])
    for (const d of [5, 15, 60]) for (const v of ['top', 'game']) await shoot(page, base, dir, `robot=${r}&aim=${d}&view=${v}&still=1`, `${name}-${d}m-${v}`, { w: 1000, h: 800 });
}

async function pack1(page, base, out) {
  const dir = `${out}/pack1`;
  mkdirSync(dir, { recursive: true });
  for (const c of Object.keys(PACK1)) await shoot(page, base, dir, `pack=1&cat=${c}&still=1&angle=35`, `cat-${c}`);
  for (const ids of Object.values(PACK1))
    for (const id of ids) {
      await shoot(page, base, dir, `part=${id}&angle=30`, id, { w: 900, h: 700 });
      await shoot(page, base, dir, `part=${id}&angle=30&dmg=2`, `${id}-dmg`, { w: 900, h: 700 });
    }
  await shoot(page, base, dir, 'icons=1&pack=1', 'icons', { w: 1000, h: 760 });
  const rows = [];
  for (const i of PACK_ROBOTS) {
    const s = await shoot(page, base, dir, `robot=${i}&angle=35`, `robot${i}-three`, { w: 1000, h: 1000 });
    await shoot(page, base, dir, `robot=${i}&angle=200`, `robot${i}-back`, { w: 1000, h: 1000 });
    const name = Object.keys(s.tris).find((k) => !k.includes('|'));
    rows.push(`${name}: ${s.tris[name]} tris full / ${s.tris[`${name}|low`]} at battle LOD, ${s.stats.drawCalls} draw calls (gallery, incl. shadow pass + floor)`);
  }
  for (const r of rows) console.log(`  pack1 ${r}`);
  await shoot(page, base, dir, 'robot=8&angle=35&dmg=2', 'robot8-damaged', { w: 1000, h: 1000 });
  await shoot(page, base, dir, 'robot=10&angle=35&dmg=3', 'robot10-wreck', { w: 1000, h: 1000 });
  await shoot(page, base, dir, 'robot=9&angle=35&fade=0.35', 'robot9-faded', { w: 1000, h: 1000 });
  await shoot(page, base, dir, 'robot=9&angle=150&walk=5', 'robot9-moving', { w: 1000, h: 1000, wait: 900 });
  await shoot(page, base, dir, 'robot=10&angle=20&fire=1', 'robot10-firing', { w: 1000, h: 1000, wait: 900 });
  await shoot(page, base, dir, 'robot=11&angle=35&team=blue', 'robot11-blue', { w: 1000, h: 1000 });
  // Battle with content-pack bots (seed 8 + a rich profile puts five of them on the field).
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto(`${base}?quick=1&autoplay=1&seed=8&teamSize=5&profile=rich`);
  await page.waitForFunction(() => window.__game && window.__game.state === 'match', null, { timeout: 60000 });
  const packIds = new Set(Object.values(PACK1).flat());
  for (let i = 0; i < 2; i++) {
    await page.waitForTimeout(i === 0 ? 17000 : 6000);
    await page.screenshot({ path: `${dir}/battle-${i}.png` });
  }
  const used = await page.evaluate((ids) => {
    const set = new Set(ids);
    return (window.__game.world?.robots ?? []).filter((r) => {
      const l = r.loadout;
      return [l.chassis.frame, l.body.shell, l.head, ...l.weapons.flatMap((w) => (w ? [w.mechanism, ...w.barrels] : []))].some((x) => set.has(x));
    }).length;
  }, [...packIds]);
  console.log(`  pack1 battle: ${used} of 10 robots use content-pack parts`);
}

async function shoot(page, base, out, query, file, { w = 1600, h = 1000, wait = 600 } = {}) {
  await page.setViewportSize({ width: w, height: h });
  await page.goto(`${base}?screen=gallery&${query}`);
  await page.waitForFunction(() => window.__gallery && window.__gallery.ready, null, { timeout: 60000 });
  await page.waitForTimeout(wait);
  await page.screenshot({ path: `${out}/${file}.png` });
  return page.evaluate(() => window.__gallery);
}

export default async ({ browser, base, out }) => {
  const quick = process.env.SHOTS_ROBOTS === 'quick';
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  if (process.env.SHOTS_ROBOTS === 'pack1' || process.env.SHOTS_ROBOTS === 'aim') {
    await (process.env.SHOTS_ROBOTS === 'aim' ? aim : pack1)(page, base, out);
    await page.close();
    if (errors.length) throw new Error(`page errors:\n${errors.join('\n')}`);
    return;
  }

  const g = await shoot(page, base, out, 'still=1&angle=30', 'gallery-all', { w: 2200, h: 1500 });
  console.log('  gallery stats', JSON.stringify(g.stats));
  const tris = Object.entries(g.tris).sort((a, b) => b[1] - a[1]);
  console.log('  tris per part (max..min):', tris.map(([k, v]) => `${k}:${Math.round(v)}`).join(' '));

  for (const c of quick ? ['robots'] : CATS) await shoot(page, base, out, `cat=${c}&still=1&angle=35`, `cat-${c}`);
  for (let i = 0; i < ROBOTS; i++) {
    for (const [a, n] of quick ? [[35, 'three']] : [[0, 'front'], [35, 'three'], [90, 'side'], [180, 'back']]) {
      const s = await shoot(page, base, out, `robot=${i}&angle=${a}`, `robot${i}-${n}`, { w: 1000, h: 1000 });
      if (n === 'three') console.log(`  robot${i} draw calls ${s.stats.drawCalls} triangles ${s.stats.triangles}`);
    }
  }
  if (!quick) {
    await shoot(page, base, out, 'robot=2&angle=35&walk=3', 'robot2-walking', { w: 1000, h: 1000, wait: 900 });
    await shoot(page, base, out, 'robot=3&angle=35&dmg=2', 'robot3-damaged', { w: 1000, h: 1000 });
    await shoot(page, base, out, 'robot=4&angle=35&dmg=3', 'robot4-wreck', { w: 1000, h: 1000 });
    await shoot(page, base, out, 'robot=1&angle=35&team=red', 'robot1-red', { w: 1000, h: 1000 });
    await shoot(page, base, out, 'robot=6&angle=35&team=blue', 'robot6-blue', { w: 1000, h: 1000 });
    await pack1(page, base, out);
    await aim(page, base, out);
  }

  // Battle at normal camera distance.
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto(`${base}?quick=1&autoplay=1&seed=4&teamSize=5`);
  await page.waitForFunction(() => window.__game && window.__game.state === 'match', null, { timeout: 60000 });
  for (let i = 0; i < (quick ? 1 : 3); i++) {
    await page.waitForTimeout(i === 0 ? 7000 : 5000);
    await page.screenshot({ path: `${out}/battle-${i}.png` });
  }
  const perf = await page.evaluate(() => {
    const g = window.__game.game;
    const r = g.renderer.renderer;
    // robot share: meshes + triangles of every robot view (main pass; shadows double it)
    let meshes = 0;
    let tris = 0;
    const views = g.robotViews ? [...g.robotViews.values()] : [];
    for (const v of views)
      v.root.traverse((o) => {
        if (o.isMesh && o.visible && o.userData.robotPart) {
          meshes++;
          const geo = o.geometry;
          tris += (geo.index ? geo.index.count : geo.attributes.position.count) / 3;
        }
      });
    return { frameCalls: r.info.render.calls, frameTriangles: r.info.render.triangles, robots: views.length, robotMeshes: meshes, robotTriangles: Math.round(tris) };
  });
  console.log('  battle frame (last render pass):', JSON.stringify(perf));
  await page.close();
  if (errors.length) throw new Error(`page errors:\n${errors.join('\n')}`);
};
