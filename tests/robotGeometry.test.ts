// Robot geometry budgets, tested through the part and robot builders (buildPart, buildRobotModel).
// Expected numbers are measurements of the build before the robot-density pass (2026-11-11), or
// targets set in the brief for that pass; they are literals on purpose.
// Client modules are imported through runtime paths so the node tsconfig does not typecheck
// client (DOM) code; three runs fine in Node for geometry.
import { describe, expect, it } from 'vitest';
import type * as THREE_NS from 'three';

type Three = typeof THREE_NS;
interface PartView {
  root: THREE_NS.Group;
  meshes?: THREE_NS.Mesh[];
  levels?: THREE_NS.Mesh[];
  tris?: number;
  lowTris?: number;
}
interface PartsModule {
  buildPart(id: string, colors: unknown): PartView;
}

const partsPath = '../src/client/render/parts/index.ts';
const robotModelPath = '../src/client/render/robotModel.ts';
const loadoutPath = '../src/shared/loadout.ts';

interface RobotModel {
  root: THREE_NS.Group;
  triangles?: number;
  lowTriangles?: number;
  setShadowDetail?(mode: 'full' | 'proxy' | 'near' | 'near-low'): void;
  setModuleVisible(slot: string, visible: boolean): void;
  setDetailFromView?(camera: THREE_NS.PerspectiveCamera, viewportHeight: number, pixelRatio: number): void;
  readonly detailLevel?: 'full' | 'low' | 'far';
  keepFullDetail?(on?: boolean): void;
  showDetailLevel?(level: 'full' | 'low' | 'far'): void;
  drawMerged?(on?: boolean): void;
  setDamage?(slot: string, level: number): void;
}
async function starterRobot(): Promise<RobotModel> {
  const rm = (await import(/* @vite-ignore */ robotModelPath)) as { buildRobotModel(l: unknown, o?: unknown): RobotModel };
  const { STARTER_LOADOUT } = (await import(/* @vite-ignore */ loadoutPath)) as { STARTER_LOADOUT: unknown };
  return rm.buildRobotModel(STARTER_LOADOUT);
}

async function load(): Promise<{ three: Three; parts: PartsModule; colors: unknown }> {
  const three = (await import(/* @vite-ignore */ 'three')) as Three;
  const parts = (await import(/* @vite-ignore */ partsPath)) as PartsModule;
  const colors = { paint: new three.Color('#cccccc'), team: new three.Color('#ff0000') };
  return { three, parts, colors };
}

const kitPath = '../src/client/render/parts/kit.ts';

/**
 * The starter robot's low-detail triangles. 14,018 after the cheaper-primitives pass; 2026-11-12
 * the low level keeps its stencils (+22: scoot 12, tin 6, cell 2, bucket 2, counted on the full
 * level before), pieces 4-9 cm across (pupils, caps, buttons: +1,116, measured), the tin's
 * gauge dial (+252, measured) and round bodies of 45 cm radius and up kept within 8 mm of the full
 * surface (+784, measured) = 16,192.
 */
const STARTER_LOW = 16192;

/**
 * Triangles of the meshes a shadow camera would draw for this robot, with detail picked as the
 * play camera does for a robot 12 m away; and how many of those meshes the main camera draws.
 */
function shadowCasters(three: Three, robot: RobotModel, shadowLayers?: THREE_NS.Layers): { triangles: number; seenByMain: number } {
  const cam = new three.PerspectiveCamera();
  cam.position.set(0, 0, 12);
  cam.updateMatrixWorld(true);
  robot.root.updateMatrixWorld(true);
  robot.root.traverse((o) => {
    if (o instanceof three.LOD) o.update(cam);
  });
  let layers = shadowLayers;
  if (!layers) {
    layers = new three.Layers();
    layers.enable(1); // a shadow camera seeing layers 0 and 1
  }
  const visibleChain = (o: THREE_NS.Object3D): boolean => {
    for (let p: THREE_NS.Object3D | null = o; p; p = p.parent) if (!p.visible) return false;
    return true;
  };
  let tris = 0;
  let seenByMain = 0;
  robot.root.traverse((o) => {
    const m = o as THREE_NS.Mesh;
    if (!m.isMesh || !visibleChain(m) || !m.castShadow || !m.layers.test(layers)) return;
    tris += triangles(m.geometry);
    if (m.layers.test(cam.layers)) seenByMain++;
  });
  return { triangles: tris, seenByMain };
}

/** Draw calls (casting meshes) and triangles a shadow camera seeing only `layer` draws for this robot. */
function castersOn(three: Three, robot: RobotModel, layer: number): { calls: number; triangles: number } {
  const layers = new three.Layers();
  layers.set(layer);
  robot.root.updateMatrixWorld(true);
  let calls = 0;
  let tris = 0;
  robot.root.traverse((o) => {
    const m = o as THREE_NS.Mesh;
    for (let p: THREE_NS.Object3D | null = o; p; p = p.parent) if (!p.visible) return;
    if (!m.isMesh || !m.castShadow || !m.layers.test(layers)) return;
    calls++;
    tris += triangles(m.geometry);
  });
  return { calls, triangles: tris };
}

const triangles = (g: THREE_NS.BufferGeometry): number => (g.index ? g.index.count : g.getAttribute('position').count) / 3;

/** The full-detail mesh of a part (the first of its meshes). */
function fullMesh(v: PartView): THREE_NS.Mesh {
  const m = v.meshes?.find((x) => !x.userData.lowLod);
  if (!m) throw new Error('part has no full mesh');
  return m;
}

const viewAt = (three: Three, robot: RobotModel, d: number): void => {
  const cam = new three.PerspectiveCamera(50, 16 / 9, 0.1, 900);
  cam.position.set(0, 1.5, d);
  cam.lookAt(0, 1.5, 0);
  cam.updateMatrixWorld(true);
  robot.root.updateMatrixWorld(true);
  robot.setDetailFromView!(cam, 900, 2);
};

describe('robot geometry', () => {
  it('a part is built as indexed geometry that shares vertices between triangles', async () => {
    const { parts, colors } = await load();
    const g = fullMesh(parts.buildPart('scoot', colors)).geometry;
    expect(g.index).not.toBeNull();
    // Before indexing every triangle had its own 3 vertices (scoot: 14,744 triangles from 44,232
    // vertices). Shared vertices: at least 40% fewer than that, i.e. at most 1.8 per triangle.
    expect(g.getAttribute('position').count).toBeLessThanOrEqual(triangles(g) * 1.8);
  });

  it('the starter robot at full detail costs at least 30% fewer triangles than before', async () => {
    await load();
    const robot = await starterRobot();
    // Measured before the pass: 39,486 triangles at full detail. 70% of that = 27,640.
    expect(robot.triangles).toBeLessThanOrEqual(27640);
  });

  it('the heaviest frames cost at least 30% fewer triangles at full detail than before', async () => {
    const { parts, colors } = await load();
    // Measured before the pass: raft 22,228, bulwark 19,172, dasher 18,140 (70%: 15,560 / 13,420 / 12,698).
    const budget: Record<string, number> = { raft: 15560, bulwark: 13420, dasher: 12698 };
    for (const [id, max] of Object.entries(budget)) expect(triangles(fullMesh(parts.buildPart(id, colors)).geometry), id).toBeLessThanOrEqual(max);
  });

  it('starter parts and the heaviest frames keep their outer dimensions', async () => {
    const { parts, colors } = await load();
    // Bounding boxes [min, max] of the full-detail geometry, measured before the pass (m).
    // Allowed: no side moves in by more than 1 mm; a side may move out by up to 4 mm, where a
    // round outline now has a vertex on the axis that the old polygon stopped short of.
    const before: Record<string, [number[], number[]]> = {
      scoot: [[-0.9016, 0.002, -1.08], [0.9016, 1.072, 1.135]],
      tin: [[-1.02, 0.03, -0.8394], [1.02, 1.1571, 0.5756]],
      bucket: [[-0.4, -0.13, -0.3971], [0.4, 0.7785, 0.3971]],
      stocker: [[-0.3374, -0.22, -0.3463], [0.2964, 0.3296, 0.222]],
      grip: [[-0.257, -0.2802, -0.32], [0.257, 0.2, 0.455]],
      rivet: [[-0.0731, -0.075, -0.01], [0.0731, 0.2065, 0.66]],
      raft: [[-1.1638, 0.01, -1.6], [1.1638, 1.0956, 1.3975]],
      bulwark: [[-1.1832, -0.0375, -1.375], [1.1832, 1.42, 1.6557]],
      dasher: [[-1.0956, 0.0019, -1.2955], [1.0956, 1.2716, 1.455]],
    };
    for (const [id, [min, max]] of Object.entries(before)) {
      const g = fullMesh(parts.buildPart(id, colors)).geometry;
      g.computeBoundingBox();
      const bb = g.boundingBox!;
      const now = [bb.min.x, bb.min.y, bb.min.z, bb.max.x, bb.max.y, bb.max.z];
      const was = [...min, ...max];
      for (let i = 0; i < 6; i++) {
        const outward = i < 3 ? was[i]! - now[i]! : now[i]! - was[i]!;
        expect(outward, `${id} side ${i}`).toBeGreaterThanOrEqual(-0.001);
        expect(outward, `${id} side ${i}`).toBeLessThanOrEqual(0.004);
      }
    }
  });

  it("a robot can cast its sun shadow from the low-detail geometry, which the main camera never draws", async () => {
    const { three } = await load();
    const robot = await starterRobot();
    robot.setShadowDetail!('proxy');
    const s = shadowCasters(three, robot);
    expect(s.triangles).toBe(STARTER_LOW);
    expect(s.seenByMain).toBe(0);
  });

  it('by default, and after switching back, a robot casts its shadow from the meshes on screen', async () => {
    const { three } = await load();
    const robot = await starterRobot();
    // The starter robot at full detail after the cheaper-primitives pass: 26,840 triangles.
    expect(shadowCasters(three, robot).triangles).toBe(26840);
    robot.setShadowDetail!('proxy');
    robot.setShadowDetail!('full');
    expect(shadowCasters(three, robot).triangles).toBe(26840);
  });

  it("a robot casting from its proxy costs one shadow draw call for the whole robot (not one per part), with the same low-detail triangles", async () => {
    const { three } = await load();
    const robot = await starterRobot();
    robot.setShadowDetail!('proxy');
    // the starter robot's low-detail triangles (STARTER_LOW)
    expect(castersOn(three, robot, 1)).toEqual({ calls: 1, triangles: STARTER_LOW });
  });

  it("a robot casting into the near sun shadow costs one draw call there, from the detail drawn (full: 26,840 triangles), and casts on no other layer", async () => {
    const { three } = await load();
    const robot = await starterRobot();
    robot.setShadowDetail!('near');
    // layer 4: seen only by the near shadow camera (render/shadows/SunShadows.ts)
    expect(castersOn(three, robot, 4)).toEqual({ calls: 1, triangles: 26840 });
    expect(castersOn(three, robot, 0).calls).toBe(0);
    expect(castersOn(three, robot, 1).calls).toBe(0);
  });

  it('another robot near the player can cast into the near sun shadow from its low detail: one draw call, all its low-detail triangles', async () => {
    const { three } = await load();
    const robot = await starterRobot();
    robot.setShadowDetail!('near-low');
    expect(castersOn(three, robot, 4)).toEqual({ calls: 1, triangles: STARTER_LOW });
    expect(castersOn(three, robot, 1).calls).toBe(0);
  });

  it('a weapon torn off leaves the merged shadow too (still one draw call)', async () => {
    const { three } = await load();
    const robot = await starterRobot();
    robot.setShadowDetail!('near');
    robot.setModuleVisible('weapon0', false);
    const s = castersOn(three, robot, 4);
    expect(s.calls).toBe(1);
    expect(s.triangles).toBeLessThan(26840);
  });

  it('a light set up for robot shadows has a shadow camera that sees the proxies', async () => {
    const { three } = await load();
    const kit = (await import(/* @vite-ignore */ kitPath)) as { enableShadowProxyLayer(l: THREE_NS.DirectionalLight): void };
    const robot = await starterRobot();
    robot.setShadowDetail!('proxy');
    const sun = new three.DirectionalLight();
    kit.enableShadowProxyLayer(sun);
    expect(shadowCasters(three, robot, sun.shadow.camera.layers).triangles).toBe(STARTER_LOW);
    expect(sun.shadow.camera.layers.isEnabled(0)).toBe(true);
  });

  // Detail by size on screen. The starter robot stands 3.03 m tall (measured). Seen through a
  // 50° camera on a 900 px tall view at pixel ratio 2 it is 5,848 / d device pixels tall at d m:
  // 10 m → 585 px, 17 m → 344 px, 25 m → 234 px, 80 m → 73 px.

  it('a robot over ~350 device pixels tall draws full detail, a smaller one low detail', async () => {
    const { three } = await load();
    const robot = await starterRobot();
    viewAt(three, robot, 10);
    expect(robot.detailLevel).toBe('full');
    viewAt(three, robot, 25);
    expect(robot.detailLevel).toBe('low');
    viewAt(three, robot, 10);
    expect(robot.detailLevel).toBe('full');
  });

  it('near the switch (344 px) a robot keeps whichever detail it had: no flicker', async () => {
    const { three } = await load();
    const robot = await starterRobot();
    viewAt(three, robot, 10);
    viewAt(three, robot, 17);
    expect(robot.detailLevel).toBe('full');
    viewAt(three, robot, 25);
    viewAt(three, robot, 17);
    expect(robot.detailLevel).toBe('low');
  });

  it('a robot under ~100 device pixels tall draws a far level of at most 5,000 triangles', async () => {
    const { three } = await load();
    const robot = await starterRobot();
    viewAt(three, robot, 80);
    expect(robot.detailLevel).toBe('far');
    expect(drawnTriangles(three, robot)).toBeLessThanOrEqual(5000);
    viewAt(three, robot, 25);
    expect(robot.detailLevel).toBe('low');
  });

  it("a far robot's shadow proxy uses its far level too", async () => {
    const { three } = await load();
    const robot = await starterRobot();
    robot.setShadowDetail!('proxy');
    viewAt(three, robot, 80);
    const layers = new three.Layers();
    layers.set(1); // the proxies' own layer
    let tris = 0;
    robot.root.traverse((o) => {
      const m = o as THREE_NS.Mesh;
      if (m.isMesh && m.visible && m.castShadow && m.layers.test(layers)) tris += triangles(m.geometry);
    });
    // The starter robot's far level, measured when it was built: 4,250 triangles.
    expect(tris).toBe(4250);
  });

  it("the player's own robot and the garage robot keep full detail at any size on screen", async () => {
    const { three } = await load();
    const own = await starterRobot();
    own.keepFullDetail!();
    viewAt(three, own, 80);
    expect(own.detailLevel).toBe('full');
    expect(drawnTriangles(three, own)).toBe(26840);
    // the garage's older call: setLodDistance(root, Infinity)
    const kit = (await import(/* @vite-ignore */ kitPath)) as { setLodDistance(r: THREE_NS.Object3D, d: number): void };
    const garage = await starterRobot();
    kit.setLodDistance(garage.root, Infinity);
    viewAt(three, garage, 80);
    expect(garage.detailLevel).toBe('full');
  });

  it('a chosen detail level can be shown directly (gallery review of the low and far levels)', async () => {
    const { three } = await load();
    const robot = await starterRobot();
    robot.showDetailLevel!('low');
    expect(drawnTriangles(three, robot)).toBe(STARTER_LOW);
    robot.showDetailLevel!('far');
    expect(drawnTriangles(three, robot)).toBe(4250);
  });
});

// Stencils (number plates, chevrons, stars, arrows...) are flat quads in the robot material's
// stencil pattern (pattern 6 in aAux.y). They cost two triangles each, so the low level keeps them:
// a missing number plate is what first gives the full -> low switch away (brief, 2026-11-12).
describe('robot detail levels keep their markings', () => {
  it('the low level of the Tin shell keeps its stencilled number and chevron (6 stencil triangles)', async () => {
    const { parts, colors } = await load();
    const low = parts.buildPart('tin', colors).levels![1]!;
    // tin builder: number(12) = two digit quads + one chevron quad = 3 quads = 6 triangles
    expect(stencilTriangles(low.geometry)).toBe(6);
  });

  it('the low level of the Bucket head keeps its pupils (5 cm dark balls in the lamp eyes)', async () => {
    const { three, parts, colors } = await load();
    const low = parts.buildPart('bucket', colors).levels![1]!;
    // heads.ts bucket: k.sphere(M.dark, 0.025, [±0.13, 0.25, 0.36]); M.dark = 0x3a3d44
    const dark = new three.Color(0x3a3d44);
    for (const x of [0.13, -0.13]) expect(verticesNear(three, low.geometry, [x, 0.25, 0.36], 0.03, dark), `pupil at x ${x}`).toBeGreaterThan(0);
  });

  it('the low level of the Tin shell keeps its gauge dial (12 cm cream face, upper right)', async () => {
    const { three, parts, colors } = await load();
    const low = parts.buildPart('tin', colors).levels![1]!;
    // shells.ts tin: k.gauge([0.3, 0.86, 0.43], 0.06, ...): a cream (M.cream = 0xf0e2bf) dial
    expect(verticesNear(three, low.geometry, [0.3, 0.86, 0.43], 0.07, new three.Color(0xf0e2bf))).toBeGreaterThan(0);
  });

  it('the low level of the Boiler shell keeps its round body within 8 mm of the full surface (flush details do not poke out)', async () => {
    const { three, parts, colors } = await load();
    const low = parts.buildPart('boiler', colors).levels![1]!;
    // pack1Body.ts boiler: a lathe of radius 0.62 m between y 0.3 and 0.78. Rays from outside toward
    // the axis at y 0.42, all round the back half (nothing mounted there at that height).
    const mesh = new three.Mesh(low.geometry, new three.MeshBasicMaterial({ side: three.DoubleSide }));
    const ray = new three.Raycaster();
    let nearest = Infinity;
    for (let i = 0; i <= 64; i++) {
      const a = Math.PI / 2 + (i / 64) * Math.PI;
      const dir = new three.Vector3(-Math.sin(a), 0, -Math.cos(a));
      ray.set(new three.Vector3(Math.sin(a) * 1.5, 0.42, Math.cos(a) * 1.5), dir);
      const hit = ray.intersectObject(mesh)[0];
      if (hit) nearest = Math.min(nearest, Math.hypot(hit.point.x, hit.point.z));
    }
    expect(nearest).toBeGreaterThanOrEqual(0.612);
  });

  it('the low level of the Citadel shell keeps all five bars of its gate window', async () => {
    const { three, parts, colors } = await load();
    const low = parts.buildPart('citadel', colors).levels![1]!;
    // pack1Body.ts citadel: iron (M.iron = 0x55585e) bars 46 cm tall at x = -0.14 .. 0.14 step 0.07,
    // centred y 0.36, z = 0.76 cos(pi/8) + 0.045 = 0.747; their bottom ends at y 0.13
    const iron = new three.Color(0x55585e);
    for (const x of [-0.14, -0.07, 0, 0.07, 0.14]) expect(verticesNear(three, low.geometry, [x, 0.13, 0.747], 0.025, iron), `bar at x ${x}`).toBeGreaterThan(0);
  });

  it('the low level of the Quad shell keeps all five slats of its front grille', async () => {
    const { three, parts, colors } = await load();
    const low = parts.buildPart('quad', colors).levels![1]!;
    // shells.ts quad: k.grille(M.iron, M.steel, 0.6, 0.3, 5, [0, 0.56, 0.53]): five steel (0x9ba2a8)
    // slats 48 cm wide (plain boxes, kit.ts grille). A box has 12 vertices at its +x end (4 corners x 3
    // face normals): five slats = 60 steel vertices beyond x = 0.2 on the grille.
    const steel = new three.Color(0x9ba2a8);
    const pos = low.geometry.getAttribute('position');
    const col = low.geometry.getAttribute('color');
    let n = 0;
    for (let i = 0; i < pos.count; i++) {
      const same = Math.abs(col.getX(i) - steel.r) + Math.abs(col.getY(i) - steel.g) + Math.abs(col.getZ(i) - steel.b) < 0.01;
      if (same && pos.getX(i) > 0.2 && Math.abs(pos.getY(i) - 0.56) < 0.13 && Math.abs(pos.getZ(i) - 0.56) < 0.04) n++;
    }
    expect(n).toBe(60);
  });

  it('the low level of the Vault shell keeps its door face free of chipped-edge paint, like the full level', async () => {
    const { parts, colors } = await load();
    const low = parts.buildPart('vault', colors).levels![1]!;
    // shells.ts vault: a painted door disc (radius 0.32, centre y 0.58) facing +z at z 0.585. On the
    // full level its face vertices have chip factor 0 (measured 2026-11-12); on the low level its
    // coarser bevel gave the rim 0.71, which spread chipped paint across the whole door.
    const g = low.geometry;
    const pos = g.getAttribute('position');
    const nor = g.getAttribute('normal');
    const mat = g.getAttribute('aMat');
    const edge = g.getAttribute('aEdge');
    let worst = 0;
    for (let i = 0; i < pos.count; i++) {
      if (mat.getX(i) < 0.5 || nor.getZ(i) < 0.9 || Math.abs(pos.getZ(i) - 0.585) > 0.005) continue;
      if (Math.hypot(pos.getX(i), pos.getY(i) - 0.58) > 0.33) continue;
      worst = Math.max(worst, edge.getX(i));
    }
    expect(worst).toBeLessThanOrEqual(0.05);
  });

  it('the low level of the Lantern head keeps its eyeball within 8 mm of the full sphere (the pupil inside stays hidden)', async () => {
    const { three, parts, colors } = await load();
    const low = parts.buildPart('lantern', colors).levels![1]!;
    // heads.ts lantern: a glowing sphere of radius 0.21 at y 0.33; rays toward its centre from all round
    // the front half; its dark pupil dome reaches 0.201 m from the centre, under the full sphere's facets
    const mesh = new three.Mesh(low.geometry, new three.MeshBasicMaterial({ side: three.DoubleSide }));
    const ray = new three.Raycaster();
    const c = new three.Vector3(0, 0.33, 0);
    let nearest = Infinity;
    for (let i = 0; i <= 24; i++)
      for (let j = -3; j <= 3; j++) {
        const a = -Math.PI / 3 + (i / 24) * (2 * Math.PI / 3);
        const e = j * 0.12;
        const dir = new three.Vector3(Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e));
        ray.set(c.clone().addScaledVector(dir, 0.5), dir.clone().negate());
        ray.far = 0.5;
        const hits = ray.intersectObject(mesh);
        // the first surface inside 23 cm: the eyeball, or the pupil where it pokes through (bars sit outside)
        const inner = hits.find((h) => h.point.distanceTo(c) < 0.23);
        if (inner) nearest = Math.min(nearest, inner.point.distanceTo(c));
      }
    expect(nearest).toBeGreaterThanOrEqual(0.202);
  });

  it('with its markings kept, the starter robot\'s low level stays within 16,500 triangles', async () => {
    await load();
    const robot = await starterRobot();
    // The brief suggested 15,500; keeping round bodies within 8 mm of the full surface costs 784
    // more (measured), so the stated budget is 16,500 (62% of the full level's 26,840).
    expect(robot.lowTriangles).toBeLessThanOrEqual(16500);
  });
});

// Other robots in battle draw each detail level as one merged skinned mesh (one main-pass draw
// call per robot) on their own part nodes and bones; the player's own robot and the garage keep
// per-part meshes (brief 2026-11-12, slice 2).
describe('other robots drawn merged', () => {
  it('a robot drawn merged draws its low level in one main-pass draw call, with all its low-detail triangles', async () => {
    const { three } = await load();
    const robot = await starterRobot();
    robot.drawMerged!();
    robot.showDetailLevel!('low');
    expect(drawnMeshes(three, robot)).toEqual({ calls: 1, triangles: STARTER_LOW });
  });

  it('a weapon torn off leaves the merged draw: still one draw call, without that weapon\'s triangles', async () => {
    const { three } = await load();
    const robot = await starterRobot();
    robot.drawMerged!();
    robot.showDetailLevel!('low');
    robot.setModuleVisible('weapon0', false);
    // weapon 0 at low detail: Grip 1,028 + Rivet 588 triangles (measured per part)
    expect(drawnMeshes(three, robot)).toEqual({ calls: 1, triangles: STARTER_LOW - 1616 });
  });

  it('a robot drawn merged keeps paint per module: the head painted one colour, the rest another', async () => {
    const { three } = await load();
    const rm = (await import(/* @vite-ignore */ robotModelPath)) as { buildRobotModel(l: unknown, o?: unknown): RobotModel };
    const { STARTER_LOADOUT } = (await import(/* @vite-ignore */ loadoutPath)) as { STARTER_LOADOUT: Record<string, unknown> };
    const robot = rm.buildRobotModel({ ...STARTER_LOADOUT, paint: { all: '#2266aa', head: '#cc3311' } }, { team: 'red' });
    robot.drawMerged!();
    robot.showDetailLevel!('low');
    // the merged mesh carries each vertex's module paint (aPaintDmg.rgb, linear) for the robot material
    const paints = new Set<string>();
    robot.root.traverse((o) => {
      const m = o as THREE_NS.Mesh;
      if (!m.isMesh || !m.visible || !m.geometry.getAttribute('aPaintDmg')) return;
      const a = m.geometry.getAttribute('aPaintDmg');
      for (let i = 0; i < a.count; i++) paints.add(new three.Color(a.getX(i), a.getY(i), a.getZ(i)).getHexString());
    });
    expect([...paints].sort()).toEqual(['2266aa', 'cc3311']);
  });

  it('robots of one team drawn merged share one material whatever their paint (paint rides per vertex)', async () => {
    await load();
    const rm = (await import(/* @vite-ignore */ robotModelPath)) as { buildRobotModel(l: unknown, o?: unknown): RobotModel };
    const { STARTER_LOADOUT } = (await import(/* @vite-ignore */ loadoutPath)) as { STARTER_LOADOUT: Record<string, unknown> };
    const material = (paint: string): unknown => {
      const robot = rm.buildRobotModel({ ...STARTER_LOADOUT, paint: { all: paint } }, { team: 'blue' });
      robot.drawMerged!();
      robot.showDetailLevel!('far');
      let mat: unknown = null;
      robot.root.traverse((o) => {
        const m = o as THREE_NS.Mesh;
        if (m.isMesh && m.visible) mat = m.material;
      });
      return mat;
    };
    expect(material('#2266aa')).toBe(material('#88aa22'));
  });

  it('a robot drawn merged shows damage per module: a burning head, the rest clean; a wreck burnt all over', async () => {
    const { three } = await load();
    const rm = (await import(/* @vite-ignore */ robotModelPath)) as { buildRobotModel(l: unknown, o?: unknown): RobotModel & { setWrecked?(on: boolean): void } };
    const { STARTER_LOADOUT } = (await import(/* @vite-ignore */ loadoutPath)) as { STARTER_LOADOUT: Record<string, unknown> };
    const robot = rm.buildRobotModel({ ...STARTER_LOADOUT, paint: { all: '#2266aa', head: '#cc3311' } }, { team: 'red' });
    robot.drawMerged!();
    robot.showDetailLevel!('low');
    robot.setDamage!('head', 2);
    // damage level per vertex (aPaintDmg.w): by paint, head vertices vs the rest
    const levels = (): Record<string, number[]> => {
      const out: Record<string, Set<number>> = {};
      robot.root.traverse((o) => {
        const m = o as THREE_NS.Mesh;
        if (!m.isMesh || !m.visible || !m.geometry.getAttribute('aPaintDmg')) return;
        const a = m.geometry.getAttribute('aPaintDmg');
        for (let i = 0; i < a.count; i++) (out[new three.Color(a.getX(i), a.getY(i), a.getZ(i)).getHexString()] ??= new Set()).add(a.getW(i));
      });
      return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, [...v].sort()]));
    };
    expect(levels()).toEqual({ cc3311: [2], '2266aa': [0] });
    robot.setWrecked!(true);
    expect(levels()).toEqual({ cc3311: [3], '2266aa': [3] });
  });

  it('a robot drawn merged switches detail with its size on screen, one draw call at every level', async () => {
    const { three } = await load();
    const robot = await starterRobot();
    robot.drawMerged!();
    viewAt(three, robot, 80);
    // the starter robot's far level: 4,250 triangles (measured when it was built)
    expect(drawnMeshes(three, robot)).toEqual({ calls: 1, triangles: 4250 });
    viewAt(three, robot, 25);
    expect(drawnMeshes(three, robot)).toEqual({ calls: 1, triangles: STARTER_LOW });
    viewAt(three, robot, 10);
    expect(drawnMeshes(three, robot)).toEqual({ calls: 1, triangles: 26840 });
  });

  it('a robot drawn merged that casts its shadow from what is drawn casts it from the merged mesh', async () => {
    const { three } = await load();
    const robot = await starterRobot();
    robot.drawMerged!();
    robot.showDetailLevel!('low');
    robot.setShadowDetail!('full');
    expect(castersOn(three, robot, 0)).toEqual({ calls: 1, triangles: STARTER_LOW });
  });
});

/** Vertices of colour `c` within `r` m of `p` (part space, bind pose). */
function verticesNear(three: Three, g: THREE_NS.BufferGeometry, p: [number, number, number], r: number, c: THREE_NS.Color): number {
  const pos = g.getAttribute('position');
  const col = g.getAttribute('color');
  const at = new three.Vector3(...p);
  const v = new three.Vector3();
  let n = 0;
  for (let i = 0; i < pos.count; i++) {
    if (Math.abs(col.getX(i) - c.r) + Math.abs(col.getY(i) - c.g) + Math.abs(col.getZ(i) - c.b) > 0.01) continue;
    if (v.fromBufferAttribute(pos, i).distanceTo(at) <= r) n++;
  }
  return n;
}

/** Triangles drawn in the stencil-decal pattern (aAux.y = 6). */
function stencilTriangles(g: THREE_NS.BufferGeometry): number {
  const aux = g.getAttribute('aAux');
  const idx = g.index!;
  let n = 0;
  for (let t = 0; t < idx.count; t += 3) if (Math.round(aux.getY(idx.getX(t))) === 6) n++;
  return n;
}

/** Triangles of the robot's meshes the main camera draws now (visible, on its layers). */
function drawnTriangles(three: Three, robot: RobotModel): number {
  const main = new three.Layers();
  let n = 0;
  robot.root.traverse((o) => {
    const m = o as THREE_NS.Mesh;
    if (!m.isMesh || !m.layers.test(main)) return;
    for (let p: THREE_NS.Object3D | null = m; p; p = p.parent) if (!p.visible) return;
    n += triangles(m.geometry);
  });
  return n;
}

/** Meshes (draw calls) and triangles the main camera draws for this robot now. */
function drawnMeshes(three: Three, robot: RobotModel): { calls: number; triangles: number } {
  const main = new three.Layers();
  let calls = 0;
  let n = 0;
  robot.root.updateMatrixWorld(true);
  robot.root.traverse((o) => {
    const m = o as THREE_NS.Mesh;
    if (!m.isMesh || !m.layers.test(main)) return;
    for (let p: THREE_NS.Object3D | null = m; p; p = p.parent) if (!p.visible) return;
    calls++;
    const g = m.geometry;
    n += Math.min(triangles(g), g.drawRange.count / 3);
  });
  return { calls, triangles: n };
}

describe('half-built robots (garage preview)', () => {
  interface PreviewModel {
    root: THREE_NS.Group;
    modules: Record<string, THREE_NS.Object3D | null>;
    devices: (THREE_NS.Object3D | null)[];
  }
  const build = async (b: unknown): Promise<PreviewModel> =>
    ((await import(/* @vite-ignore */ robotModelPath)) as { buildRobotModel(l: unknown): PreviewModel }).buildRobotModel(b);
  const meshCount = (o: THREE_NS.Object3D): number => {
    let n = 0;
    o.traverse((c) => {
      if ((c as THREE_NS.Mesh).isMesh) n++;
    });
    return n;
  };

  it('a chassis alone builds, with no body or head', async () => {
    const m = await build({ name: 'Robot 2', chassis: { frame: 'scoot', engine: 'stocker' }, body: null, head: null, weapons: [], devices: [null, null] });
    expect(m.modules.chassis).not.toBeNull();
    expect(m.modules.body).toBeNull();
    expect(m.modules.head).toBeNull();
    expect(meshCount(m.modules.chassis!)).toBeGreaterThan(0);
  });

  it('a chassis and body build before the head and arms go on', async () => {
    const m = await build({ name: 'Robot 2', chassis: { frame: 'scoot', engine: 'stocker' }, body: { shell: 'tin', batteries: ['cell'] }, head: null, weapons: [null, null], devices: ['mine', null] });
    expect(m.modules.body).not.toBeNull();
    expect(m.modules.head).toBeNull();
    expect(m.modules.weapon0).toBeNull();
    // device pods are reachable too (the garage drops a newly fitted one into place)
    expect(m.devices[0]).not.toBeNull();
    expect(m.devices[1]).toBeNull();
  });
});
