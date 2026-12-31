// Render budget check (`npm run check:budget`): opens the garage and each battle map in headless
// Chrome, instruments ONE rendered frame (wraps renderer.renderBufferDirect for one
// Renderer.render() call) and reads the renderer's own counters: draw calls and triangles per
// pass (main, shadow, gtao, post) and per category (garage room, robot, map, dressing, world
// objects, sky, vfx ...), plus whole-scene counts (point lights, meshes per category). Fails
// (exit 1) with a clear message when a budget below is exceeded. Counting only, not timing:
// safe to run while the GPU is busy, but run browser checks one at a time.
//
// Deterministic set-up: fixed seed, viewport 1512×900 at device scale 2, `?quality=<tier>&dynres=0`.
// A tier may carry graphics settings (scripts/graphicsTier.mjs): `medium+shadows=off` runs Medium
// with Shadows Off (`?quality=medium&gfx=shadows:off`).
// Battles are frozen (timeScale 0) on the first rendered frame after the match goes active, so
// the camera sits behind the player's robot at its spawn. The garage frame is taken 3 s in.
//
// Scenes: 'garage', a map id, '<map>-devices' (ten devices placed), '<map>-hold' (mode hold, looking at the point).
// Usage: node scripts/budget-check.mjs [--only=garage,foundry2] [--tiers=medium,high] [--shots=dir] [--json=dir] [--list] [--fov=75]
//   --only   scenes to run (default: every scene that has a budget)
//   --list   print every metric of every run (default prints the budgeted ones and the pass totals)
//   --shots  save a screenshot of each measured frame (--noui: without the HUD and menus)
import { chromium } from 'playwright-core';
import { gpuArgs } from './chrome-gpu.ts';
import { mkdirSync, writeFileSync } from 'node:fs';
import { tierQuery } from './graphicsTier.mjs';
import { scriptArgs } from './scriptArgs.mjs';

// ------------------------------------------------------------------------------------- budgets
// Metric keys: `<pass>.<calls|tris>` (pass totals), `<pass>.<calls|tris>:<category>` or
// `<pass>.<calls|tris>:<category>/<sub>` (one category), `meshes:<category>` (visible meshes in
// the whole scene, frustum ignored), `lit:<category>/<sub>` (meshes with a lit material or that
// receive shadows), `points:<category>` (particle count), `lights.point`,
// `<pass>.calls!robot` (pass without robots), `main.opaqueAfterSky`, `shader.worldFetches`.
// Each budget is { scene, tier, metric, max, why }. Values set from the audit (shots/audit) and
// the slice plan; tighten them as slices land, never loosen them to make a change pass.
/** A large blockout map's budgets (spawn frame on Medium). */
function blockoutRework(scene) {
  return [
    { scene, tier: 'medium', metric: 'lights.point', max: 0, why: 'blockout rework point lights' },
    { scene, tier: 'medium', metric: 'main.opaqueAfterSky', max: 0, why: 'opaque draw calls after the sky' },
    { scene, tier: 'medium', metric: 'main.calls', max: 90, why: 'blockout rework main pass at spawn (measured 69-77)' },
    { scene, tier: 'medium', metric: 'main.tris', max: 225000, why: 'blockout rework main-pass triangles at spawn (measured 189-194k)' },
    { scene, tier: 'medium', metric: 'shadow.calls', max: 26, why: 'blockout rework shadow pass (average over a refresh cycle)' },
    { scene, tier: 'medium', metric: 'shadow.tris', max: 115000, why: 'blockout rework shadow triangles per frame (measured 99-101k)' },
    { scene, tier: 'medium', metric: 'main.calls:robots', max: 32, why: 'robot draw calls in the main pass' },
  ];
}

/**
 * A decorated large map's budgets (dressing/large engine; spawn frame on Medium): the four
 * numbers it argues for (main-pass calls and triangles, shadow calls and triangles; never above
 * the Foundry's 180 / 400k / 30 / 200k) and every structural check the Foundry is held to.
 */
function decoratedLargeMap(scene, { calls, tris, shadowCalls, shadowTris }) {
  const b = (metric, max, why) => ({ scene, tier: 'medium', metric, max, why });
  return [
    b('lights.point', 0, 'point lights'),
    b('lit:dressing/dress-far', 0, 'backdrop meshes with lit materials'),
    b('lit:dressing/far-ground', 0, 'far ground disc with a lit material'),
    b('main.opaqueAfterSky', 0, 'opaque draw calls after the sky'),
    b('shadow.calls:dressing/loose', 0, 'static dressing casting on its own'),
    b('shader.worldFetches', 3, 'texture fetches per pixel in the world material'),
    b('autoMatrix:map', 0, 'map meshes recomposing their matrix every frame'),
    b('shadowRefresh.calls', 55, 'a frame that re-renders every sun shadow map (static change)'),
    b('shadow.wholeMapFrames', 0, 'frames (of 12 ordinary ones) that re-rendered the cached whole-map shadow'),
    b('main.calls', Math.min(calls, 180), 'decorated large map main pass'),
    b('main.tris', Math.min(tris, 400000), 'decorated large map main-pass triangles'),
    b('shadow.calls', Math.min(shadowCalls, 30), 'decorated large map shadow pass (average over a refresh cycle)'),
    b('shadow.tris', Math.min(shadowTris, 200000), 'decorated large map shadow triangles (average over a refresh cycle)'),
    b('main.calls:robots', 32, 'robot draw calls in the main pass'),
    b('signs.mirrored', 0, 'sign boards drawn double-sided (text mirrored from behind)'),
  ];
}

/**
 * A map with terrain (issue #90; spawn frame on Medium): the terrain's own limits (one draw call,
 * its measured triangles in the main pass, never above 60k, never casting on its own: the map's
 * shadow proxy holds it, no lights) and the map's four numbers.
 */
function terrainMap(scene, { calls, tris, shadowCalls, shadowTris, terrainTris }) {
  const b = (metric, max, why) => ({ scene, tier: 'medium', metric, max, why });
  return [
    b('lights.point', 0, 'point lights'),
    b('main.opaqueAfterSky', 0, 'opaque draw calls after the sky'),
    b('main.calls:map/map-terrain', 1, 'terrain draw calls (one BatchedMesh, chunks culled per chunk)'),
    b('main.tris:map/map-terrain', Math.min(terrainTris, 60000), 'terrain triangles in the main pass at spawn (measured + ~15%; never above the issue #90 ceiling of 60k)'),
    b('meshes:map/map-terrain', 1, 'terrain meshes'),
    b('shadow.calls:map/map-terrain', 0, 'the terrain casting on its own (it casts through the map shadow proxy)'),
    b('autoMatrix:map', 0, 'map meshes recomposing their matrix every frame'),
    b('shadow.wholeMapFrames', 0, 'frames (of 12 ordinary ones) that re-rendered the cached whole-map shadow'),
    b('main.calls', calls, 'terrain map main pass'),
    b('main.tris', tris, 'terrain map main-pass triangles'),
    b('shadow.calls', shadowCalls, 'terrain map shadow pass (average over a refresh cycle)'),
    b('shadow.tris', shadowTris, 'terrain map shadow triangles (average over a refresh cycle)'),
    b('main.calls:robots', 32, 'robot draw calls in the main pass'),
    { scene, tier: 'high', metric: 'main.calls:map/map-terrain', max: 1, why: 'terrain draw calls on High' },
    { scene, tier: 'low', metric: 'main.calls:map/map-terrain', max: 1, why: 'terrain draw calls on Low' },
  ];
}

const BUDGETS = [
  // --- baseline (numbers measured at this frame before the scenery slices, + ~10 %): nothing
  // gets worse while the slices land. Counts that include robots move a little with the bots.
  { scene: 'garage', tier: 'medium', metric: 'main.calls', max: 100, why: 'garage main pass' },
  { scene: 'garage', tier: 'medium', metric: 'shadow.calls', max: 170, why: 'garage shadow pass' },
  // --- slice 2: garage room merged; small props cast no shadow
  { scene: 'garage', tier: 'medium', metric: 'shadow.calls!robot', max: 45, why: 'garage shadow calls without the robot' },
  { scene: 'garage', tier: 'medium', metric: 'meshes:garage room', max: 40, why: 'garage room meshes (merged per material)' },
  // --- slice 3: accent point lights baked into glow pools (every lit pixel paid for each one)
  { scene: 'garage', tier: 'medium', metric: 'lights.point', max: 1, why: 'garage point lights' },
  // --- slice 4: garage dust halved (additive specks in front of the robot read as noise at 2x)
  { scene: 'garage', tier: 'medium', metric: 'points:garage room', max: 260, why: 'garage dust specks' },
  // (the old small maps' scenes and Highmark's left with those maps, 2026-11-13: each structural
  // check below that ran on them now runs on the Foundry `foundry2`, or on all five large maps
  // through decoratedLargeMap)
  { scene: 'foundry2', tier: 'medium', metric: 'lights.point', max: 0, why: 'Foundry rework point lights' },
  { scene: 'foundry2', tier: 'high', metric: 'lights.point', max: 0, why: 'Foundry point lights on High' },
  // --- slice 5: everything outside the playable bounds is a cheap picture: unlit (lighting
  // baked per vertex), no shadow lookups, one texture fetch
  ...['foundry2'].flatMap((scene) => [
    { scene, tier: 'medium', metric: 'lit:dressing/dress-far', max: 0, why: 'backdrop meshes with lit materials' },
    { scene, tier: 'medium', metric: 'lit:dressing/far-ground', max: 0, why: 'far ground disc with a lit material' },
  ]),
  // --- slice 7: the sky (two 5-octave noise calls per pixel) drawn after the opaque scene, at
  // the far plane, so only the pixels where it shows are shaded
  ...['foundry2'].map((scene) => ({ scene, tier: 'medium', metric: 'main.opaqueAfterSky', max: 0, why: 'opaque draw calls after the sky' })),
  // --- static dressing never casts on its own (it goes through the shadow proxies / near tiles;
  // animated dressing — cranes, swinging hooks: sub 'animated' — casts on its own)
  ...['foundry2'].map((scene) => ({ scene, tier: 'medium', metric: 'shadow.calls:dressing/loose', max: 0, why: 'static dressing casting on its own' })),
  // --- slice 6: the world material samples its painted texture 3 times per pixel, not 5
  // (biplanar instead of triplanar, one macro lookup instead of two)
  ...['foundry2'].map((scene) => ({ scene, tier: 'medium', metric: 'shader.worldFetches', max: 3, why: 'texture fetches per pixel in the world material' })),
  // --- slice 11: effect pools draw only the slots they have used (idle at the match start)
  ...['foundry2'].map((scene) => ({ scene, tier: 'medium', metric: 'main.tris:vfx', max: 2000, why: 'idle effect pools' })),
  // static scenery keeps its matrices (no per-frame recomposition); animated pieces still update
  { scene: 'foundry2', tier: 'medium', metric: 'autoMatrix:map', max: 0, why: 'map meshes recomposing their matrix every frame' },
  // --- slice 8: world objects (pads, pick-ups, props, elevators) merged / animated in the shader
  ...['foundry2'].flatMap((scene) => [
    { scene, tier: 'medium', metric: 'main.calls:world objects', max: 40, why: 'world-object draw calls (props merged)' },
    { scene, tier: 'medium', metric: 'shadow.calls:world objects', max: 20, why: 'world-object shadow calls (props merged)' },
  ]),
  // --- split sun shadow (render/shadows/SunShadows.ts): the whole-map map is cached (rendered on
  // a static change only), the near map follows the camera, far robots refresh every few frames.
  // shadow.* are averages over 12 frames; shadowRefresh.* is one frame with every map rendered.
  ...['foundry2'].map((scene) => ({ scene, tier: 'medium', metric: 'shadowRefresh.calls', max: 55, why: 'a frame that re-renders every sun shadow map (static change)' })),
  // shadow pass by role (per frame, averaged over the 12 frames): `shadow.calls:near-tiles` the
  // static world cut into light-space tiles for the near map (≤ 3 × 3 cells), `near-robots` one
  // merged mesh per robot in the near box, `near-other` small static / moving layer-0 casters,
  // `far-robots` the far-robot map; `shadow.wholeMapFrames` frames (of 12) that re-rendered the
  // cached whole-map shadow (0 while nothing static changes)
  ...['foundry2'].flatMap((scene) => [
    { scene, tier: 'medium', metric: 'shadow.calls:near-tiles', max: 12, why: 'near-map static tiles drawn per frame' },
    { scene, tier: 'medium', metric: 'shadow.wholeMapFrames', max: 0, why: 'frames (of 12 ordinary ones) that re-rendered the cached whole-map shadow' },
    { scene, tier: 'medium', metric: 'shadow.calls:near-robots', max: 10, why: 'near-map robot shadow calls (one merged mesh per robot, 10 robots)' },
  ]),
  { scene: 'foundry2', tier: 'high', metric: 'shadow.calls', max: 30, why: 'Foundry shadow pass on High (average over a refresh cycle)' },
  // the large maps (Stage 15): performance is a rule for every map (research/map-building-guide.md).
  // A new map starts on `...blockoutRework('<id>')`; its decoration pass replaces ITS OWN line below
  // with `...decoratedLargeMap('<id>', { ... })` (one line per map, a comment between them, so
  // builders working on different maps never touch the same lines).
  // gulch2:
  ...decoratedLargeMap('gulch2', { calls: 135, tris: 342000, shadowCalls: 19, shadowTris: 124000 }), // canyon look, second pass (pitched roofs, terraced rim, timber rooms, one sign atlas): measured 128 / 325.8k, shadow 17.7 / 117.4k
  // drydock2:
  ...decoratedLargeMap('drydock2', { calls: 155, tris: 288000, shadowCalls: 18, shadowTris: 94000 }), // orbital second look (ship shape, dock structure; own wall furniture in plain boxes) + the ship's deck as a reachable roof, measured 147 / 274.5k, shadow 16.3 / 89.5k (before the deck 143 / 269.8k)
  // frostworks2:
  ...decoratedLargeMap('frostworks2', { calls: 164, tris: 324000, shadowCalls: 18, shadowTris: 114000 }), // quarry second look (roofs, quarried pit, Icebore ribs, headgear, hold pad), measured 156 / 308.9k, shadow 16.7 / 108.8k
  // wrenfield2:
  ...decoratedLargeMap('wrenfield2', { calls: 145, tris: 354000, shadowCalls: 20, shadowTris: 106000 }), // second look (roof terraces, garden walls, rooms), measured 138 / 337.2k, shadow 18 / 101.0k
  // terrainlab (issue #90, the terrain renderer's test map; blockout look, 120 x 80 m of terrain on a 2 m grid):
  // the terrain is ONE BatchedMesh (its chunks culled per chunk, one draw call), at most the issue's
  // 60k triangles at spawn, casting only through the map's shadow proxy. Measured on the kit-built
  // Terrain Lab (#92): terrain 4.5k triangles; the map main 62-63 calls / 172k triangles (robots:
  // 26 calls), shadow 15.3 / 78.6k
  ...terrainMap('terrainlab', { calls: 70, tris: 190000, shadowCalls: 17, shadowTris: 86000, terrainTris: 5200 }),
  // gulch3 (issue #91, the Gulch on sculpted terrain; a dev map, blockout look; 204 x 140 m of
  // terrain on a 2 m grid): measured at spawn main 77 calls / 210.7k triangles (terrain 11.6k),
  // shadow 17 / 92.5k; the live Gulch in the same blockout look 77 / 194.6k, decorated (canyon)
  // 128 / 325.8k against its 135 / 342k. Budgets + ~10% (terrain + ~15%), under the live Gulch's
  // decorated budget; a theme pass on gulch3 sets its own numbers and stays at or under 135 / 342k
  ...terrainMap('gulch3', { calls: 85, tris: 232000, shadowCalls: 19, shadowTris: 102000, terrainTris: 13400 }),
  // the Foundry rework (ironworks look): held to The Foundry's own budgets (blockout look at spawn: main 71 calls / 191k triangles, shadow 18 / 101k)
  { scene: 'foundry2', tier: 'medium', metric: 'main.calls', max: 180, why: 'Foundry rework main pass' },
  { scene: 'foundry2', tier: 'medium', metric: 'shadow.calls', max: 30, why: 'Foundry rework shadow pass (split sun: average over a refresh cycle)' },
  { scene: 'foundry2', tier: 'medium', metric: 'shadow.tris', max: 200000, why: 'Foundry rework shadow triangles per frame (average over a refresh cycle)' },
  { scene: 'foundry2', tier: 'medium', metric: 'main.tris', max: 400000, why: 'Foundry rework main-pass triangles (merged scenery is drawn whole)' },
  // main-pass draw calls of the robots (the player's and the others'): today's value + 10 %
  // (garage 10, Foundry / Wrenfield 109, Highmark 105 on 2026-11-12); the robots builder lowers it
  { scene: 'garage', tier: 'medium', metric: 'main.calls:robots', max: 11, why: 'garage robot draw calls (main pass)' },
  ...[['foundry2', 32]].map(([scene, max]) => ({ scene, tier: 'medium', metric: 'main.calls:robots', max, why: 'robot draw calls in the main pass: the player per part, 9 others one merged mesh + team marker each' })),
  // --- world polish: point sprites (dust, embers, smoke) sized from the 3D image's own pixel ratio
  // (renderer.getPixelRatio(): supersampled on High, lower under dynamic resolution), not the
  // screen's. Point materials whose size scale differs from it, at render scale 1 and 0.7.
  ...['garage', 'foundry2'].map((scene) => ({ scene, tier: 'medium', metric: 'points.scaleOff', max: 0, why: 'point-sprite materials not sized from the scene pixel ratio (render scale 1 and 0.7)' })),
  // --- world polish: sign boards (text) are single-sided, a readable face each way; a DoubleSide
  // board shows its text mirrored from behind (the old Wrenfield's RED HOUSE board from the red spawn)
  ...['foundry2'].map((scene) => ({ scene, tier: 'medium', metric: 'signs.mirrored', max: 0, why: 'sign boards drawn double-sided (text mirrored from behind)' })),
  // --- device polish: ten deployed devices in front of the player (DEVICE_SCENE: six turrets,
  // three mines, a bulkhead). Each device is one kit mesh (the bulkhead adds its energy panel):
  // before the polish the same ten cost ~106 main-pass and ~85 shadow calls (261 / 107.7 in all).
  // (Measured on the old small Foundry until it left; on `foundry2` since: 162 / 23.3 in all.)
  { scene: 'foundry2-devices', tier: 'medium', metric: 'main.calls:devices', max: 12, why: 'main-pass draw calls of ten deployed devices (one kit mesh each, the bulkhead + its panel)' },
  { scene: 'foundry2-devices', tier: 'medium', metric: 'shadow.calls:devices', max: 8, why: 'shadow draw calls of ten deployed devices (one caster each; mines cast none)' },
  { scene: 'foundry2-devices', tier: 'medium', metric: 'main.tris:devices', max: 6000, why: 'main-pass triangles of ten deployed devices (detail levels by camera distance; the old loose-mesh devices: ~5,100 here)' },
  { scene: 'foundry2-devices', tier: 'medium', metric: 'shadow.tris:devices', max: 5000, why: 'shadow triangles of ten deployed devices (they cast with their far geometry; the old devices: ~4,800)' },
  { scene: 'foundry2-devices', tier: 'medium', metric: 'meshes:devices', max: 24, why: 'meshes of ten devices in the scene (full / low / far levels, one shown)' },
  { scene: 'foundry2-devices', tier: 'medium', metric: 'skin.uploads:devices', max: 0, why: 'bone-texture uploads per frame of ten settled devices (only a bone that moved is uploaded; mines have no skeleton)' },
  { scene: 'foundry2-devices', tier: 'medium', metric: 'lights.point', max: 0, why: 'devices add no lights' },
  { scene: 'foundry2-devices', tier: 'medium', metric: 'main.calls', max: 176, why: 'Foundry main pass with ten devices (Foundry ~151 + the devices)' },
  { scene: 'foundry2-devices', tier: 'medium', metric: 'shadow.calls', max: 34, why: 'Foundry shadow pass with ten devices (Foundry ~16 + the devices)' },
  // --- King of the Yard (mode hold): the point's ring, fence and beam are ONE mesh, no light, no
  // shadow (render/world/holdPoint.ts). HOLD_SCENE: the Foundry in mode hold, the player's robot
  // 16 m from the point looking at it.
  { scene: 'foundry2-hold', tier: 'medium', metric: 'main.calls:world objects/hold-point', max: 2, why: 'main-pass draw calls of the hold point (ring, fence and beam: one mesh)' },
  { scene: 'foundry2-hold', tier: 'medium', metric: 'meshes:world objects/hold-point', max: 1, why: 'meshes of the hold point' },
  { scene: 'foundry2-hold', tier: 'medium', metric: 'shadow.calls:world objects/hold-point', max: 0, why: 'the hold point casts no shadow' },
  { scene: 'foundry2-hold', tier: 'medium', metric: 'lights.point', max: 0, why: 'the hold point adds no lights' },
  { scene: 'foundry2-hold', tier: 'medium', metric: 'main.calls', max: 180, why: 'Foundry main pass in mode hold, looking at the point' },
  { scene: 'foundry2-hold', tier: 'medium', metric: 'shadow.calls', max: 30, why: 'Foundry shadow pass in mode hold' },
  // --- issue #73, Shadows Off: no shadow pass at all (not even a forced refresh), a blob under
  // every robot (`blobs.missing`: visible robots without one), drawn in one call
  ...['foundry2', 'gulch2'].flatMap((scene) => [
    { scene, tier: 'medium+shadows=off', metric: 'shadow.calls', max: 0, why: 'Shadows Off: shadow pass' },
    { scene, tier: 'medium+shadows=off', metric: 'shadowRefresh.calls', max: 0, why: 'Shadows Off: a frame with every map forced' },
    { scene, tier: 'medium+shadows=off', metric: 'blobs.missing', max: 0, why: 'Shadows Off: robots without a blob shadow' },
    { scene, tier: 'medium+shadows=off', metric: 'main.calls:other/blob-shadows', max: 1, why: 'Shadows Off: blob shadows in one draw call' },
  ]),
  // --- issue #73, Shadows Ultra on High (4096 near map, far robots every 2nd frame): the same
  // casters as High, the far-robot map refreshed half as often again. Measured 18.5 / 124.5k,
  // refresh 28 (High: 16.7 / 120.8k); budgets + ~10 %
  { scene: 'foundry2', tier: 'high+shadows=ultra', metric: 'shadow.calls', max: 21, why: 'Shadows Ultra: Foundry shadow pass (average over a refresh cycle)' },
  { scene: 'foundry2', tier: 'high+shadows=ultra', metric: 'shadow.tris', max: 137000, why: 'Shadows Ultra: Foundry shadow triangles (average over a refresh cycle)' },
  { scene: 'foundry2', tier: 'high+shadows=ultra', metric: 'shadowRefresh.calls', max: 31, why: 'Shadows Ultra: a frame that re-renders every sun shadow map' },
];

/**
 * In the page (battle running): the player's robot dropped 2 m above the floor 16 m north of the
 * hold point (it settles on whatever floor is there), facing it, the camera behind it; 1.2 s of
 * play so the camera settles, then frozen. Returns whether the point is drawn. (North, because on
 * the Foundry, the one map with this scene, the crucible and the pour stage close the south since
 * issue #94; there the robot lands on the casting floor's ramp from the north connector.)
 */
const HOLD_SCENE = async () => {
  const g = window.__game.game;
  const w = window.__game.world;
  const me = w.getRobot(g.localId);
  const hp = w.map.holdPoint;
  w.spawnRobotAt(me, [hp.pos[0], hp.pos[1] + 2, hp.pos[2] + 16], Math.PI);
  g.camera.yaw = Math.PI;
  g.camera.pitch = -0.2;
  g.camera.glide = 0;
  g.camera.smoothXZ = null;
  g.camera.smoothY = null;
  g.timeScale = 1;
  await new Promise((res) => setTimeout(res, 1200));
  g.timeScale = 0;
  await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(res))));
  let found = false;
  g.worldView.entities.root.traverse((o) => { if (o.name === 'hold-point' && o.isMesh) found = true; });
  return found;
};

/**
 * In the page: bone-texture uploads per frame of the devices' skeletons over 30 running frames
 * (the game loop on, the battle frozen: every device deployed and settled). A device at rest
 * uploads nothing; only a bone that moved goes to the GPU.
 */
const SKIN_UPLOADS = async () => {
  const wv = window.__game.game.worldView;
  const sks = new Set();
  for (const v of wv.entities.devices.values()) v.root.traverse((o) => { if (o.isSkinnedMesh) sks.add(o.skeleton); });
  const version = () => { let n = 0; for (const sk of sks) n += sk.boneTexture?.version ?? 0; return n; };
  const frames = (k) => new Promise((res) => { const step = () => (--k <= 0 ? res() : requestAnimationFrame(step)); requestAnimationFrame(step); });
  await frames(10);
  const v0 = version();
  await frames(30);
  return (version() - v0) / 30;
};

/**
 * In the page (battle frozen at spawn): ten devices set out 4–15 m ahead of the player's robot,
 * owned by the robots of their team: turrets active (aiming where the sim last turned them),
 * mines still arming (visible to everyone), the bulkhead standing. Returns the device count.
 */
const DEVICE_SCENE = async () => {
  const g = window.__game.game;
  const w = window.__game.world;
  const me = w.getRobot(g.localId);
  const cat = await import('/src/shared/catalog/index.ts');
  const f = [Math.sin(me.upperYaw), 0, Math.cos(me.upperYaw)];
  const r = [-f[2], 0, f[0]];
  const specs = [
    ['pal', me.team, -3, 5], ['torch', me.team, 0, 6], ['lob', me.team, 3, 5],
    ['pal', 'other', -5, 13], ['lob', 'other', 4, 14], ['torch', 'other', 1.5, 10],
    ['mine', me.team, -1.5, 4], ['drainmine', me.team, 1.5, 4], ['tarmine', 'other', -3, 9],
    ['bulkhead', 'other', 0, 15],
  ];
  for (const [id, t, x, z] of specs) {
    const team = t === 'other' ? (me.team === 'red' ? 'blue' : 'red') : t;
    const owner = w.robots.find((q) => q.team === team);
    const p = cat.getDevice(id).params;
    const pos = [me.pos[0] + r[0] * x + f[0] * z, me.pos[1], me.pos[2] + r[2] * x + f[2] * z];
    const hit = w.physics.raycast([pos[0], pos[1] + 2, pos[2]], [0, -1, 0], 6, 0x0001);
    if (hit) pos[1] = hit.point[1];
    const age = p.kind === 'mine' ? 0.5 : 5;
    const data = p.kind === 'turret' ? { cooldown: 0, target: -1, active: true } : p.kind === 'mine' ? { armed: false, buried: false } : { width: p.width, height: p.height };
    w.devices.push({ id: w.newEntityId(), deviceId: id, ownerId: owner.id, team, pos, yaw: me.upperYaw + Math.PI, hp: 100, maxHp: 100, age, ttl: p.duration ?? null, data });
  }
  // a couple of game frames (time is frozen) so the views are built and posed
  await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(res))));
  return w.devices.length;
};

const args = scriptArgs();
const only = args.only ? new Set(args.only.split(',')) : null;
const tiers = args.tiers ? new Set(args.tiers.split(',')) : null;
const W = 1512;
const H = 900;
const DSF = 2;
const SEED = 5;
// issue #76: `--fov=75` measures at that vertical field of view (the menu's widest draws the most)
const FOV = args.fov ? `&fov=${args.fov}` : '';

/** Runs in the page after the frame is frozen: one instrumented frame → flat metrics. */
const MEASURE = () => {
  const g = window.__game.game;
  const R = g.renderer;
  const r = R.renderer;
  const scene = R.activeScene;

  // ---- categories from the scene graph
  const label = new Map();
  const nearestName = (o, stop) => {
    for (let p = o; p && p !== stop; p = p.parent) if (p.name) return p.name.replace(/-\d+$/, '-N');
    return '';
  };
  const tag = (root, top, sub) => root && root.traverse((o) => { if (!label.has(o)) label.set(o, [top, sub(o, root)]); });
  const isGarage = window.__game.state !== 'match';
  if (!isGarage) {
    for (const [id, v] of g.robotViews ?? []) tag(v.root, id === g.localId ? 'robot' : 'other robots', () => 'robot');
    if (g.vfx) tag(g.vfx.root, 'vfx', () => 'vfx');
    if (g.entities) tag(g.entities.root, 'combat entities', (o, root) => nearestName(o, root) || 'loose');
    const wv = g.worldView;
    if (wv) {
      scene.traverse((o) => { if (o.name === 'sky') tag(o, 'sky', () => 'sky'); });
      tag(wv.map.root, 'map', (o, root) => nearestName(o, root) || 'loose');
      tag(wv.dressing.root, 'dressing', (o, root) => nearestName(o, root) || 'loose');
      tag(wv.entities.root, 'world objects', (o, root) => nearestName(o, root) || 'loose');
    }
  } else {
    scene.traverse((o) => { if (o.isMesh && (o.userData?.robotPart || o.userData?.isOverlay)) label.set(o, ['robot', 'robot']); });
    scene.traverse((o) => { if (o.name === 'garage-room') tag(o, 'garage room', (m, root) => nearestName(m, root) || 'loose'); });
  }
  const catOf = (o) => {
    for (let p = o; p; p = p.parent) if (label.has(p)) return label.get(p);
    return ['other', o.name || o.type];
  };

  // ---- one instrumented frame
  const shadowCams = new Set();
  scene.traverse((o) => { if (o.isLight && o.castShadow && o.shadow) shadowCams.add(o.shadow.camera); });
  const calls = [];
  const orig = r.renderBufferDirect;
  const trisOf = (geometry, object, group) => {
    let count = geometry.index ? geometry.index.count : geometry.attributes.position?.count ?? 0;
    const dr = geometry.drawRange;
    count = Math.min(count, dr.count === Infinity ? count : dr.count);
    if (group) count = Math.min(count, group.count);
    let inst = 1;
    if (object.isInstancedMesh) inst = object.count;
    else if (geometry.isInstancedBufferGeometry) inst = Math.min(geometry.instanceCount, geometry._maxInstanceCount ?? Infinity);
    if (object.isPoints || object.isLine) return 0;
    // a BatchedMesh (the terrain's chunks, #90) draws only the ranges its per-chunk culling kept
    // (set in its onBeforeRender / onBeforeShadow, just before this call), not its whole buffer
    if (object.isBatchedMesh) {
      count = 0;
      for (let i = 0; i < object._multiDrawCount; i++) count += object._multiDrawCounts[i];
    }
    return Math.floor(count / 3) * inst;
  };
  r.renderBufferDirect = function (cam, sc, geometry, material, object, group) {
    let pass;
    if (shadowCams.has(cam)) pass = 'shadow';
    else if (!sc || sc.isScene !== true) pass = 'post';
    else {
      let inScene = false;
      for (let p = object; p; p = p.parent) if (p === scene) { inScene = true; break; }
      if (!inScene) pass = 'post';
      else pass = (Array.isArray(object.material) ? object.material.includes(material) : object.material === material) ? 'main' : 'gtao';
    }
    calls.push({ pass, cam, frame: frameNo, obj: object, mat: material, tris: trisOf(geometry, object, group) });
    return orig.apply(this, arguments);
  };
  // The battle sun's shadow maps are not all rendered every frame (render/shadows/SunShadows.ts:
  // the whole-map map is cached, the far-robot map refreshes every few frames), so battle counts
  // are the average over FRAMES frames (a whole refresh cycle on every level; the scene is frozen,
  // so the main pass is the same each frame), plus one frame with every map forced to render
  // (`shadowRefresh.*`: what a static change — a prop broken — costs once).
  const FRAMES = isGarage ? 1 : 12;
  const lightOf = new Map();
  scene.traverse((o) => { if (o.isLight && o.castShadow && o.shadow) lightOf.set(o.shadow.camera, o.name || (o === R.sun ? 'sun' : o.type)); });
  let refresh = [];
  let frameNo = 0;
  try {
    for (let i = 0; i < FRAMES; i++) {
      frameNo = i;
      R.render();
    }
    if (!isGarage && R.sunShadows) {
      const before = calls.length;
      R.sunShadows.invalidate();
      R.render();
      refresh = calls.splice(before);
    }
  } finally {
    r.renderBufferDirect = orig;
  }

  const m = {};
  // split sun (render/shadows/SunShadows.ts): which map a shadow call went to, and what it drew
  const split = !isGarage && !!R.sunShadows;
  const ROLES = ['near-tiles', 'near-robots', 'near-other', 'far-robots', 'whole-map'];
  if (split) for (const role of ROLES) { m[`shadow.calls:${role}`] = 0; m[`shadow.tris:${role}`] = 0; }
  const under = (o, name) => { for (let p = o; p; p = p.parent) if (p.name === name) return true; return false; };
  const roleOf = (c) => {
    const light = lightOf.get(c.cam);
    if (light === 'sun-far-robots-shadow') return 'far-robots';
    if (light === 'sun-near-shadow') {
      if (under(c.obj, 'near-shadow-tiles')) return 'near-tiles';
      const top = catOf(c.obj)[0];
      return top === 'robot' || top === 'other robots' || c.obj.name === 'robot-shadow' ? 'near-robots' : 'near-other';
    }
    return 'whole-map';
  };
  const add = (k, v) => (m[k] = (m[k] ?? 0) + v / FRAMES);
  const addRaw = (k, v) => (m[k] = (m[k] ?? 0) + v);
  for (const c of refresh) {
    if (c.pass !== 'shadow') continue;
    m['shadowRefresh.calls'] = (m['shadowRefresh.calls'] ?? 0) + 1;
    m[`shadowRefresh.calls:${roleOf(c)}`] = (m[`shadowRefresh.calls:${roleOf(c)}`] ?? 0) + 1;
    m['shadowRefresh.tris'] = (m['shadowRefresh.tris'] ?? 0) + c.tris;
  }
  const wholeMapFrames = new Set();
  for (const c of calls) {
    if (c.pass === 'shadow') {
      add(`shadow.calls@${lightOf.get(c.cam)}`, 1);
      add(`shadow.tris@${lightOf.get(c.cam)}`, c.tris);
      if (split) {
        const role = roleOf(c);
        add(`shadow.calls:${role}`, 1);
        add(`shadow.tris:${role}`, c.tris);
        if (role === 'whole-map') wholeMapFrames.add(c.frame);
      }
    }
    if (c.pass === 'main') {
      const top = catOf(c.obj)[0];
      if (top === 'robot' || top === 'other robots') add('main.calls:robots', 1);
    }
    add(`${c.pass}.calls`, 1);
    add(`${c.pass}.tris`, c.tris);
    if (c.pass === 'post') continue;
    const [top, sub] = catOf(c.obj);
    add(`${c.pass}.calls:${top}`, 1);
    add(`${c.pass}.tris:${top}`, c.tris);
    add(`${c.pass}.calls:${top}/${sub}`, 1);
    add(`${c.pass}.tris:${top}/${sub}`, c.tris);
    if (top === 'world objects' && /^device-/.test(sub)) {
      add(`${c.pass}.calls:devices`, 1);
      add(`${c.pass}.tris:devices`, c.tris);
    }
    if (top !== 'robot' && top !== 'other robots') {
      add(`${c.pass}.calls!robot`, 1);
      add(`${c.pass}.tris!robot`, c.tris);
    }
  }
  if (split) m['shadow.wholeMapFrames'] = wholeMapFrames.size;
  // opaque main-pass calls drawn after the sky (the sky should be drawn last, where nothing covers it)
  const main = calls.filter((c) => c.pass === 'main' && c.frame === 0);
  const skyAt = main.findIndex((c) => c.obj.name === 'sky');
  if (skyAt >= 0) m['main.opaqueAfterSky'] = main.slice(skyAt + 1).filter((c) => !c.mat.transparent).length;
  // texture fetches per pixel of the world (scenery) material: tTri lookups in its compiled
  // fragment shader (the plain world material, not the cutaway or backdrop variants)
  const gl = r.getContext();
  for (const p of r.info.programs ?? []) {
    if (!/boltyard-tri(?!-cut)/.test(p.cacheKey) || /boltyard-far/.test(p.cacheKey)) continue;
    const src = gl.getShaderSource(p.fragmentShader) ?? '';
    const n = (src.match(/\btexture(2D|Grad|Lod)?\s*\(\s*tTri\b/g) ?? []).length;
    m['shader.worldFetches'] = Math.max(m['shader.worldFetches'] ?? 0, n);
  }
  // ---- whole scene (visible flags, frustum ignored)
  m['lights.point'] = 0;
  m['lights.spot'] = 0;
  scene.traverseVisible((o) => {
    if (o.isPointLight) m['lights.point']++;
    if (o.isSpotLight) m['lights.spot']++;
    if (o.isPoints) addRaw(`points:${catOf(o)[0]}`, o.geometry.getAttribute('position')?.count ?? 0);
    if (!o.isMesh) return;
    const [top, sub] = catOf(o);
    addRaw(`meshes:${top}`, 1);
    addRaw(`meshes:${top}/${sub}`, 1);
    if (top === 'world objects' && /^device-/.test(sub)) addRaw('meshes:devices', 1);
    if (o.castShadow) addRaw(`casters:${top}`, 1);
    // lit = pays for lights per pixel (standard / lambert / phong) or samples the shadow map
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    if (o.receiveShadow || mats.some((x) => x.isMeshStandardMaterial || x.isMeshLambertMaterial || x.isMeshPhongMaterial)) addRaw(`lit:${top}/${sub}`, 1);
    if (o.matrixAutoUpdate) addRaw(`autoMatrix:${top}`, 1);
    if (mats.some((x) => x.side === 2 && /^sign:/.test(x.map?.name ?? ''))) addRaw('signs.mirrored', 1);
  });
  // Shadows Off (issue #73): every visible battle robot should have a blob shadow
  if (!isGarage && R.quality.sunShadows === false) {
    const blobs = scene.getObjectByName('blob-shadows');
    let robots = 0;
    for (const [, v] of g.robotViews ?? []) {
      let shown = true;
      for (let p = v.root; p; p = p.parent) if (!p.visible) shown = false;
      if (shown) robots++;
    }
    m['blobs'] = blobs?.visible ? blobs.count : 0;
    m['blobs.missing'] = Math.max(0, robots - m['blobs']);
  }
  for (const k of Object.keys(m)) m[k] = Math.round(m[k] * 10) / 10;
  return { metrics: m, state: window.__game.state, buffer: [r.domElement.width, r.domElement.height] };
};

/**
 * In the page: point materials (custom point shaders) whose size scale is not the scene's pixel
 * ratio, rendering at render scale 1 and then 0.7 (restored after). Built-in PointsMaterial is
 * sized by three from the same ratio and is skipped.
 */
const POINT_SCALES = () => {
  const R = window.__game.game.renderer;
  const r = R.renderer;
  const scene = R.activeScene;
  const before = R.renderScale;
  const off = [];
  try {
    for (const scale of [1, 0.7]) {
      R.setRenderScale(scale);
      R.render();
      const want = r.getPixelRatio();
      scene.traverse((o) => {
        if (!o.isPoints || !o.material.isShaderMaterial) return;
        const m = o.material;
        const have = m.uniforms.uPointScale?.value ?? Number(m.defines?.POINT_SCALE ?? NaN);
        if (!(Math.abs(have - want) < 1e-3)) off.push(`${o.name || o.parent?.name || 'points'}@${scale}: ${have} vs ${want.toFixed(3)}`);
      });
    }
  } finally {
    R.setRenderScale(before);
  }
  return off;
};

async function measure(browser, base, sceneName, tier) {
  const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: DSF });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  // shader compile errors arrive as console errors
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text().slice(0, 400));
  });
  if (sceneName === 'garage') {
    await page.goto(new URL(`/?${tierQuery(tier)}&dynres=0`, base).href);
    await page.waitForFunction(() => window.__game?.state === 'garage', null, { timeout: 90000 });
    await page.waitForTimeout(3000);
  } else {
    const map = sceneName.replace(/-(devices|hold)$/, '');
    const mode = sceneName.endsWith('-hold') ? 'hold' : 'tdm';
    await page.goto(new URL(`/?quick=1&autoplay=1&seed=${SEED}&mode=${mode}&map=${map}&teamSize=5&${tierQuery(tier)}&dynres=0${FOV}`, base).href);
    await page.waitForFunction(() => window.__game?.world && window.__game.state === 'match', null, { timeout: 120000 });
    // freeze on the first animation frame after the match goes active
    await page.waitForFunction(
      () => {
        const w = window.__game.world;
        if (w?.mode.phase !== 'active') return false;
        window.__game.game.timeScale = 0;
        return true;
      },
      null,
      { timeout: 60000, polling: 'raf' },
    );
    await page.waitForTimeout(500);
    if (sceneName.endsWith('-devices')) {
      const n = await page.evaluate(DEVICE_SCENE);
      if (n !== 10) failures.push(`${sceneName}/${tier}: placed ${n} devices, expected 10`);
    }
    if (sceneName.endsWith('-hold') && !(await page.evaluate(HOLD_SCENE))) failures.push(`${sceneName}/${tier}: no hold-point mesh in the scene`);
  }
  const res = await page.evaluate(MEASURE);
  if (sceneName.endsWith('-devices')) res.metrics['skin.uploads:devices'] = await page.evaluate(SKIN_UPLOADS);
  {
    const off = await page.evaluate(POINT_SCALES);
    res.metrics['points.scaleOff'] = off.length;
    if (args.list && off.length) console.log(`    point scales off: ${off.slice(0, 6).join('; ')}`);
  }
  if (args.shots) {
    mkdirSync(args.shots, { recursive: true });
    // --noui: scenery only (the HUD, menus and the controls card hidden)
    if (args.noui) await page.addStyleTag({ content: 'body *:not(canvas) { visibility: hidden !important; } canvas { visibility: visible !important; }' });
    await page.screenshot({ path: `${args.shots}/${sceneName}-${tier}.png` });
  }
  await page.close();
  if (errors.length) {
    console.log(`  page errors: ${errors.join(' | ')}`);
    failures.push(`${sceneName}/${tier}: page errors (${errors.length})`);
  }
  return res;
}

const runs = [];
for (const b of BUDGETS) {
  if (only && !only.has(b.scene)) continue;
  if (tiers && !tiers.has(b.tier)) continue;
  if (!runs.some(([s, t]) => s === b.scene && t === b.tier)) runs.push([b.scene, b.tier]);
}
if (only) for (const s of only) for (const t of tiers ?? ['medium']) if (!runs.some(([a, b]) => a === s && b === t)) runs.push([s, t]);

const { createServer } = await import('vite');
const server = await createServer({ server: { port: 0, strictPort: false, hmr: false, watch: null }, logLevel: 'warn' });
await server.listen();
const base = server.resolvedUrls?.local?.[0] ?? `http://localhost:${server.config.server.port}/`;
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: [...gpuArgs(), '--enable-gpu', '--ignore-gpu-blocklist'] });
const failures = [];
const fmt = (n) => (n >= 1e4 ? (n / 1e3).toFixed(1) + 'k' : String(Math.round(n * 10) / 10));
try {
  for (const [sceneName, tier] of runs) {
    const { metrics } = await measure(browser, base, sceneName, tier);
    if (args.json) {
      mkdirSync(args.json, { recursive: true });
      writeFileSync(`${args.json}/${sceneName}-${tier}.json`, JSON.stringify(metrics, null, 1));
    }
    const pass = (p) => `${p} ${metrics[`${p}.calls`] ?? 0}/${fmt(metrics[`${p}.tris`] ?? 0)}`;
    console.log(`\n${sceneName} / ${tier}: ${['main', 'shadow', 'gtao', 'post'].map(pass).join(', ')} (calls/triangles); point lights ${metrics['lights.point']}`);
    if (args.list) for (const k of Object.keys(metrics).sort()) console.log(`    ${k} = ${metrics[k]}`);
    for (const b of BUDGETS.filter((x) => x.scene === sceneName && x.tier === tier)) {
      // a budget above 0 expects the thing to be drawn: a metric never measured (a category that
      // no longer exists after a refactor) fails instead of passing as 0
      if (!(b.metric in metrics) && b.max > 0) {
        console.log(`  FAIL ${b.metric} not measured (budget ≤ ${b.max}) — ${b.why}`);
        failures.push(`${sceneName}/${tier}: ${b.why}: ${b.metric} not measured`);
        continue;
      }
      const v = Math.round((metrics[b.metric] ?? 0) * 10) / 10;
      const ok = v <= b.max;
      console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${b.metric} = ${v} (budget ≤ ${b.max}) — ${b.why}`);
      if (!ok) failures.push(`${sceneName}/${tier}: ${b.why}: ${b.metric} is ${v}, budget ≤ ${b.max}`);
    }
  }
} finally {
  await browser.close();
  await server.close();
}
if (failures.length) {
  console.log(`\n${failures.length} budget(s) exceeded:\n  ${failures.join('\n  ')}`);
  process.exit(1);
}
console.log('\nall budgets met');
