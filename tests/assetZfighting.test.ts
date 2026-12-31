// Z-fighting in built assets: every robot part (full detail), deployable device, objective,
// pick-up and prop, built in node, must have no two faces that lie in one plane, face the same
// way, overlap and look different (render/flushPieces.ts separates them when the kits build).
// Faces pointing down at the asset's lowest point rest on the ground and are not counted.
// Client modules are imported through runtime paths so the node tsconfig does not typecheck
// client (DOM) code; tests/canvasStub.ts stands in for the canvas the textures draw on.

import { describe, expect, it } from 'vitest';
import type * as THREE_NS from 'three';
import { allParts, BARRELS, BATTERIES, DEVICES, ENGINES, FRAMES, HEADS, MECHANISMS, SHELLS } from '../src/shared/catalog';
import { installCanvasStub } from './canvasStub';
import { collectTriangles, findFights, type Fight, type Tri } from './coplanar';

installCanvasStub();

// a computed path: tsc does not follow it into the client (DOM) code
const CLIENT = '../src/client/render/';
const load = async <T>(p: string): Promise<T> => (await import(/* @vite-ignore */ CLIENT + p)) as T;

/** Plane tolerance (m): faces closer than this flicker on a robot a few metres away. */
const TOL = 0.0008;
/** Smallest overlap counted (m²): 0.2 cm². */
const MIN = 2e-5;

function fights(tris: Tri[]): Fight[] {
  let lo = Infinity;
  for (const t of tris) for (const q of t.p) lo = Math.min(lo, q[1]);
  return findFights(tris, TOL, MIN).filter((f) => f.a.look !== f.b.look && !(f.a.n[1] < -0.99 && f.at[1] < lo + 0.001));
}

describe('flush faces in built assets', () => {
  it('robot parts, devices, objectives, pick-ups and props have none', async () => {
    const three = (await import(/* @vite-ignore */ 'three')) as typeof THREE_NS;
    await load('parts/index');
    const kit = await load<{ templateFor(id: string): { geometry: THREE_NS.BufferGeometry } | null }>('parts/kit');
    const objects = await load<Record<string, (...a: unknown[]) => { root?: THREE_NS.Object3D } & THREE_NS.Object3D>>('world/objects');
    const devices = await load<{ buildDeviceModel(id: string, team: string): { root: THREE_NS.Object3D } | null }>('world/devices/deviceModels');
    const mat = new three.MeshBasicMaterial({ vertexColors: true });
    const bad: string[] = [];
    const check = (name: string, root: THREE_NS.Object3D): void => {
      root.updateMatrixWorld(true);
      const f = fights(collectTriangles(three, root));
      if (f.length) bad.push(`${name}: ${f.length} faces, ${(f.reduce((s, x) => s + x.area, 0) * 1e4).toFixed(1)} cm² (e.g. at ${f[0]!.at.map((v) => v.toFixed(3)).join(', ')})`);
    };
    for (const p of allParts()) {
      const t = kit.templateFor(p.id);
      if (t) check(`part ${p.id}`, new three.Mesh(t.geometry, mat));
    }
    for (const d of DEVICES) {
      const m = devices.buildDeviceModel(d.id, 'red');
      if (!m) continue;
      // the coarser levels and the shadow-only caster are not drawn with the full model
      m.root.traverse((o) => {
        if (/low|far|shadow/i.test(o.name)) o.visible = false;
      });
      check(`device ${d.id}`, m.root);
    }
    const obj = (name: string, o: { root?: THREE_NS.Object3D } & THREE_NS.Object3D): void => check(name, o.root ?? o);
    for (const k of Object.keys(objects.PICKUP_LOOK as unknown as Record<string, unknown>)) obj(`pickup ${k}`, objects.buildPickupItem!(k));
    obj('pickup base', objects.buildPickupBase!());
    obj('jump pad', objects.buildJumpPad!(1.5, '#ffcc00'));
    obj('battery', objects.buildBattery!('red'));
    obj('battery stand', objects.buildBatteryStand!('red'));
    obj('bomb', objects.buildBomb!('red'));
    obj('bomb target', objects.buildBombTarget!('red'));
    obj('elevator', objects.buildElevator!([3, 0.4, 3], 'default', 4));
    for (const theme of ['default', 'drydock', 'frostworks', 'gulch', 'wrenfield', 'testyard'])
      for (const kind of ['crate', 'barrel', 'sleeper', 'stack', 'canister'])
        for (const seed of [1, 2, 3]) obj(`prop ${theme} ${kind} #${seed}`, objects.buildProp!(kind, [1.2, 1.1, 1.2], seed === 2, theme, seed));
    expect(bad).toEqual([]);
  }, 120000);

  it('robots put together have none between their parts (every frame with every shell)', async () => {
    const three = (await import(/* @vite-ignore */ 'three')) as typeof THREE_NS;
    const rm = await load<{ buildRobotModel(l: unknown, o: { team: string }): { root: THREE_NS.Object3D } }>('robotModel');
    const { barrelFits } = await import('../src/shared/loadout');
    let seed = 7;
    const pick = <T>(a: readonly T[]): T => a[Math.floor((seed = (seed * 16807) % 2147483647) / 2147483647 * a.length)]!;
    const bad: string[] = [];
    for (const f of FRAMES)
      for (const s of SHELLS) {
        const mech = pick(MECHANISMS);
        const barrel = BARRELS.find((b) => barrelFits(mech.id, b.id));
        const l = { name: 'x', chassis: { frame: f.id, engine: pick(ENGINES).id }, body: { shell: s.id, batteries: [pick(BATTERIES).id] }, head: pick(HEADS).id, weapons: [{ mechanism: mech.id, barrels: barrel ? [barrel.id] : [] }, null], devices: [null, null] };
        const { root } = rm.buildRobotModel(l, { team: 'red' });
        root.traverse((o) => {
          if (o.name === 'shadowProxy') o.visible = false;
        });
        // pieces of one part are the kit test's business: here, faces of two different parts
        const fs = fights(collectTriangles(three, root)).filter((x) => x.a.src !== x.b.src);
        if (fs.length) bad.push(`${f.id} ${s.id} ${l.head} ${mech.id}: ${fs.length} faces, ${(fs.reduce((a, x) => a + x.area, 0) * 1e4).toFixed(1)} cm²`);
      }
    expect(bad).toEqual([]);
  }, 300000);
});
