// Seam: the device model builder (client: render/world/devices/deviceModels.ts). For every device
// id in the catalog it returns the deployed model within a triangle and draw-call bound for its
// class, with the named nodes the view code drives. Self-effect devices (ping, veil) put nothing in
// the world and build nothing. The client module is imported through a runtime path so the node
// tsconfig does not typecheck client (DOM) code; three runs fine in Node for geometry.
import { describe, expect, it } from 'vitest';
import { DEVICES } from '../src/shared/catalog';

interface Obj {
  name: string;
  visible: boolean;
  isMesh?: boolean;
  isSprite?: boolean;
  layers: { mask: number };
  geometry?: { index: { count: number } | null; attributes: { position: { count: number } } };
  traverse(fn: (o: Obj) => void): void;
  getObjectByName(n: string): Obj | undefined;
}
interface Bone extends Obj {
  rotation: { x: number; y: number; z: number };
}
interface DeviceModel {
  root: Obj & { position: { set(x: number, y: number, z: number): void }; updateMatrixWorld(force: boolean): void };
  mesh: Obj;
  meshes: (Obj & { geometry: unknown })[];
  body: Obj;
  bones: Map<string, Bone>;
  tris: number;
  setLamp?: (on: boolean) => void;
  touch(): void;
}
interface AimModule {
  turretAim(variant: 'pal' | 'torch' | 'lob', pos: [number, number, number], target: [number, number, number]): { yaw: number; pitch: number; muzzle: [number, number, number] };
}
const aimPath = '../src/client/render/world/devices/turretAim.ts';
interface ModelsModule {
  buildDeviceModel(id: string, team: 'red' | 'blue'): DeviceModel | null;
}
const modelsPath = '../src/client/render/world/devices/deviceModels.ts';
const load = async (): Promise<ModelsModule> => (await import(/* @vite-ignore */ modelsPath)) as ModelsModule;

/** Bounds per device class: draw calls in the main pass, triangles. */
const BOUND: Record<string, { calls: number; tris: number }> = {
  turret: { calls: 1, tris: 7000 },
  mine: { calls: 1, tris: 1500 },
  // the hex energy panel keeps its own shader: posts + sill one mesh, the panel one more
  bulkhead: { calls: 2, tris: 3000 },
};

function drawn(root: Obj): { calls: number; tris: number } {
  let calls = 0;
  let tris = 0;
  root.traverse((o) => {
    // hidden meshes (the low / far detail levels while the full one shows) and meshes off layer 0
    // (the shadow-only twin) are not drawn by the main camera
    if ((!o.isMesh && !o.isSprite) || !o.visible || !(o.layers.mask & 1)) return;
    calls++;
    const g = o.geometry;
    if (g) tris += Math.floor((g.index ? g.index.count : g.attributes.position.count) / 3);
  });
  return { calls, tris };
}

describe('device models', () => {
  it('every deployable device builds as one merged model within its class bound; self devices build nothing', async () => {
    const { buildDeviceModel } = await load();
    for (const d of DEVICES) {
      const kind = d.params.kind;
      for (const team of ['red', 'blue'] as const) {
        const m = buildDeviceModel(d.id, team);
        if (kind === 'ping' || kind === 'veil') {
          expect(m, d.id).toBeNull();
          continue;
        }
        expect(m, d.id).not.toBeNull();
        const b = BOUND[kind]!;
        const got = drawn(m!.root);
        expect(got.calls, `${d.id} draw calls`).toBeLessThanOrEqual(b.calls);
        expect(got.tris, `${d.id} triangles`).toBeLessThanOrEqual(b.tris);
        expect(m!.tris, `${d.id} reported triangles`).toBe(got.tris);
      }
    }
  });

  it('turrets: legs, yaw, pitch, recoil and muzzle nodes; posed by turretAim, the drawn muzzle is the aim muzzle', async () => {
    const { buildDeviceModel } = await load();
    const { turretAim } = (await import(/* @vite-ignore */ aimPath)) as AimModule;
    const three = await import(/* @vite-ignore */ 'three');
    for (const variant of ['pal', 'torch', 'lob'] as const) {
      const m = buildDeviceModel(variant, 'blue')!;
      for (const n of ['leg0', 'leg1', 'leg2', 'yaw', 'pitch', 'kick']) expect(m.bones.has(n), `${variant} bone ${n}`).toBe(true);
      // the Pal's rotary (the robot hammer barrel) spins its barrels when it fires
      if (variant === 'pal') expect(m.bones.has('spin'), 'pal bone spin').toBe(true);
      const muzzle = m.root.getObjectByName('muzzle') as unknown as InstanceType<typeof three.Object3D>;
      expect(muzzle, `${variant} muzzle`).toBeTruthy();
      const pos: [number, number, number] = [3, 0.5, -2];
      m.root.position.set(...pos);
      for (const target of [[10, 1.6, 9], [-6, 4, -8], [3.5, -2, -1]] as [number, number, number][]) {
        const aim = turretAim(variant, pos, target);
        m.bones.get('yaw')!.rotation.y = aim.yaw;
        m.bones.get('pitch')!.rotation.x = -aim.pitch;
        m.root.updateMatrixWorld(true);
        const w = muzzle.getWorldPosition(new three.Vector3());
        expect(w.distanceTo(new three.Vector3(...aim.muzzle)), `${variant} muzzle at ${target}`).toBeLessThan(0.005);
      }
    }
  });

  it('mines and the bulkhead are plain meshes (no skeleton); a mine blinks by swapping two shared geometries', async () => {
    const { buildDeviceModel } = await load();
    for (const id of ['mine', 'drainmine', 'tarmine', 'bulkhead']) {
      const m = buildDeviceModel(id, 'red')!;
      let skinned = 0;
      m.root.traverse((o) => {
        if ((o as unknown as { isSkinnedMesh?: boolean }).isSkinnedMesh) skinned++;
      });
      expect(skinned, `${id} skinned meshes`).toBe(0);
    }
    for (const id of ['mine', 'drainmine', 'tarmine']) {
      const m = buildDeviceModel(id, 'red')!;
      expect(m.body, `${id} body`).toBeTruthy();
      expect(typeof m.setLamp, `${id} setLamp`).toBe('function');
      const seen = m.meshes.map(() => new Set<unknown>());
      for (const on of [false, true, false, true, false]) {
        m.setLamp!(on);
        m.meshes.forEach((x, i) => seen[i]!.add(x.geometry));
      }
      // lit and dark: two geometries per detail level, reused (nothing built while blinking)
      for (const s of seen) expect(s.size, `${id} geometries per level`).toBe(2);
      // and the same two for every mine of that kind
      const other = buildDeviceModel(id, 'blue')!;
      other.setLamp!(false);
      m.setLamp!(false);
      expect(other.meshes[0]!.geometry).toBe(m.meshes[0]!.geometry);
    }
    expect(buildDeviceModel('bulkhead', 'blue')!.root.getObjectByName('device-panel')).toBeTruthy();
  });

  it('turrets: a posed bone reaches the GPU only after the model is touched (no per-frame bone upload at rest)', async () => {
    const { buildDeviceModel } = await load();
    const m = buildDeviceModel('pal', 'red')!;
    const sk = (m.mesh as unknown as { skeleton: { update(): void; boneMatrices: Float32Array } }).skeleton;
    m.root.updateMatrixWorld(true);
    sk.update();
    const before = Float32Array.from(sk.boneMatrices);
    m.bones.get('yaw')!.rotation.y = 1.2;
    m.root.updateMatrixWorld(true);
    sk.update();
    expect(Array.from(sk.boneMatrices), 'untouched: the bone matrices stay as uploaded').toEqual(Array.from(before));
    m.touch();
    sk.update();
    expect(Array.from(sk.boneMatrices), 'touched: the new pose goes up').not.toEqual(Array.from(before));
  });
});
