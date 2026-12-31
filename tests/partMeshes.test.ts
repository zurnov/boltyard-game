// Every catalogue part id has a placeholder mesh builder, and shells draw arms only for
// their weapon slots. The client module is imported through a runtime path so the node
// tsconfig does not typecheck client (DOM) code; three runs fine in Node for geometry.
import { describe, expect, it } from 'vitest';
import { allParts, getShell } from '../src/shared/catalog';
import { STARTER_LOADOUT } from '../src/shared/loadout';

interface PartsModule {
  hasPartBuilder(id: string): boolean;
  buildPart(id: string, colors: unknown): { root: { getObjectByName(n: string): unknown } };
}

const partsPath = '../src/client/render/parts/index.ts';
const kitPath = '../src/client/render/parts/kit.ts';
const robotModelPath = '../src/client/render/robotModel.ts';

describe('part meshes', () => {
  it('has a builder for every catalogue part and arms per shell weapon slot', async () => {
    const parts = (await import(/* @vite-ignore */ partsPath)) as PartsModule;
    const missing = allParts().filter((p) => !parts.hasPartBuilder(p.id)).map((p) => p.id);
    expect(missing).toEqual([]);
    const three = (await import(/* @vite-ignore */ 'three')) as { Color: new (c: string) => unknown };
    const colors = { paint: new three.Color('#cccccc'), team: new three.Color('#ff0000') };
    for (const p of allParts().filter((x) => x.category === 'shell')) {
      const slots = getShell(p.id).arms;
      const root = parts.buildPart(p.id, colors).root;
      for (let i = 0; i < 4; i++) expect(!!root.getObjectByName(`socket_weapon${i}`), `${p.id} socket_weapon${i}`).toBe(i < slots);
    }
    expect(STARTER_LOADOUT.weapons.length).toBe(2);
  });

  it('detail switch: by size on screen for other robots, never for the player\'s own robot', async () => {
    const three = await import(/* @vite-ignore */ 'three');
    const kit = (await import(/* @vite-ignore */ kitPath)) as { setLodDistance(root: unknown, d: number): void };
    const robotModel = (await import(/* @vite-ignore */ robotModelPath)) as {
      buildRobotModel(l: unknown, o?: unknown): {
        root: InstanceType<typeof three.Object3D>;
        detailLevel?: string;
        setDetailFromView?(c: unknown, h: number, dpr: number): void;
      };
    };
    // The play camera: 62° field of view, 12 m behind the robot. On the Mac (900 CSS px tall at
    // pixel ratio 2) a 3 m robot there is ~380 device px tall; on a 1080p screen ~230 px.
    const at = (m: ReturnType<typeof robotModel.buildRobotModel>, d: number, h: number, dpr: number): string | undefined => {
      const cam = new three.PerspectiveCamera(62, 16 / 9, 0.1, 900);
      cam.position.set(0, 1.5, d);
      cam.updateMatrixWorld(true);
      m.root.updateMatrixWorld(true);
      m.setDetailFromView!(cam, h, dpr);
      return m.detailLevel;
    };
    const other = robotModel.buildRobotModel(STARTER_LOADOUT);
    expect(at(other, 12, 900, 2)).toBe('full');
    expect(at(other, 12, 1080, 1)).toBe('low');
    expect(at(other, 200, 900, 2)).toBe('far');
    const own = robotModel.buildRobotModel(STARTER_LOADOUT);
    kit.setLodDistance(own.root, Infinity);
    expect(at(own, 12, 1080, 1)).toBe('full');
    expect(at(own, 500, 900, 2)).toBe('full');
  });
});
