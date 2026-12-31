// Everything the battle scene shows that is not a robot or a combat effect: the arena
// (MapView), set dressing, sky, theme lighting and world objects (pick-ups, props, jump pads,
// elevators, objectives, deployed devices). One object for Game.ts:
//
//   renderer.applyPalette(world.map);
//   const wv = new WorldView(world, renderer);  matchRoot.add(wv.root);
//   wv.update(dt, alpha, viewerTeam);            // every rendered frame
//   wv.handleEvents(events);                     // sim events (prop debris)
//   wv.dispose();

import * as THREE from 'three';
import { heightRangeAt } from '../../../shared/maps/solids';
import type { InteriorDef } from '../../../shared/maps/types';
import type { Team } from '../../../shared/types';
import type { SimEvent } from '../../../sim/events';
import type { World } from '../../../sim/World';
import type { Renderer } from '../Renderer';
import { analyzeMap, insidePiece, type MapAnalysis } from './analysis';
import { terrainContains, terrainHeightAt } from '../../../shared/maps/terrain';
import { buildDressing, type Dressing } from './dressing';
import { WorldEntities } from './entities';
import { LightBudget } from './lights';
import { MapView } from './MapView';
import { FAR_LIGHT, SIGHT, WORLD_TIME } from './materials';
import { currentQuality } from './quality';
import { buildShadowProxy, enableShadowProxies } from './shadowProxy';
import { createSky } from './sky';

const SIGHT_DIR = new THREE.Vector3();
/** Followed robot: its ground point within this of the view ray seen from above (interpolation slack). */
const SIGHT_LATERAL = 1.2;
/** ... and no farther than this from the camera horizontally (boom 12 m). */
const SIGHT_MAX_DIST = 16;
/** Cone aim point above the robot's ground point (its chest), cone radii at the camera and at the robot, and how far short of the robot it stops. */
const SIGHT_CHEST = 1.3;
const SIGHT_RADIUS_CAMERA = 0.8;
const SIGHT_RADIUS_ROBOT = 2.2;
const SIGHT_STOP = 1.4;

export class WorldView {
  readonly root = new THREE.Group();
  readonly analysis: MapAnalysis;
  readonly map: MapView;
  readonly entities: WorldEntities;
  private readonly dressing: Dressing;
  private readonly lights = new LightBudget();
  private time = 0;

  constructor(
    private readonly world: World,
    private readonly renderer: Renderer,
  ) {
    this.root.name = 'world';
    this.analysis = analyzeMap(world.map);
    const a = this.analysis;
    const theme = a.theme;
    const q = currentQuality();
    this.applyThemeLighting(renderer);

    this.map = new MapView(a, this.lights);
    this.dressing = buildDressing(a, this.lights, q.density);
    this.entities = new WorldEntities(a);
    const sunDir = new THREE.Vector3(...(theme.sunDir ?? world.map.palette.sunDir)).normalize();
    this.root.add(createSky(theme.sky, sunDir), this.map.root, this.dressing.root, this.entities.root);
    // static shadow casters drawn by one shadow-only mesh each (shadowProxy.ts); animated
    // dressing (cranes, swaying hooks) keeps casting on its own
    buildShadowProxy(this.map.root, { name: 'map-shadow' });
    buildShadowProxy(this.dressing.root, { name: 'dressing-shadow', minSize: 0.5, skip: this.dressing.root.children.filter((c) => c.userData.animated === true && !c.userData.shadowStill) });
    enableShadowProxies(renderer.sun);
    // accent lights are baked into floor glow (no real point lights: lights.ts)
    this.lights.build(this.root, (x, z, below) => {
      // on terrain (issue #90) the ground under the light, unless a piece's top is higher
      const t = a.terrain;
      const g = t && terrainContains(t, x, z) ? terrainHeightAt(t, x, z) : -Infinity;
      let y = g < below ? g : -Infinity;
      for (const s of a.solids) {
        if (s.prim.navIgnore || s.prim.kind === 'ramp' || !insidePiece(s, x, z)) continue;
        const top = s.prim.kind === 'convex' ? (heightRangeAt(s.prim, x, z)?.[1] ?? -Infinity) : s.top;
        if (top < below && top > y) y = top;
      }
      return y === -Infinity ? a.floorY : y;
    });
    this.root.updateMatrixWorld(true);
  }

  /**
   * Theme atmosphere (sky, fog, key/fill colours) on top of the map palette. Known themes
   * use their painted look; unknown themes keep the palette's colours.
   */
  private applyThemeLighting(r: Renderer): void {
    const a = this.analysis;
    const t = a.theme;
    const p = this.world.map.palette;
    const known = t.id !== 'default';
    const fogColor = known ? t.fog : p.fog;
    const near = known ? a.halfDiag * t.fogNear : p.fogNear;
    const far = known ? a.halfDiag * t.fogFar : p.fogFar;
    r.scene.fog = new THREE.Fog(fogColor, near, far);
    r.scene.background = new THREE.Color(known ? t.sky.horizon : p.sky);
    r.hemi.color.set(known ? t.hemiSky : p.sky);
    r.hemi.groundColor.set(known ? t.hemiGround : p.hemiGround);
    r.hemi.intensity = t.hemiIntensity;
    r.sun.color.set(known ? t.sun : p.sun);
    r.sun.intensity = known ? t.sunIntensity : p.sunIntensity;
    const b = this.world.map.bounds;
    // shadow volume from the lowest floor (The Gulch's riverbed) to above the walls
    // (and over the whole terrain, issue #90: its hollows and hills)
    const low = Math.min(a.floorY, ...a.floors.map((f) => f.top), ...a.solids.filter((s) => s.top < a.floorY - 0.5).map((s) => s.top), a.terrain?.min ?? Infinity);
    r.fitSunShadow(new THREE.Vector3(...(t.sunDir ?? p.sunDir)), b.minX, b.maxX, b.minZ, b.maxZ, low - 1, Math.max(a.floorY + 16, (a.terrain?.max ?? -Infinity) + 12));
    // the backdrop's baked light (materials.ts farTwin) follows the same sun and sky
    FAR_LIGHT.sunDir.value.subVectors(r.sun.position, r.sun.target.position).normalize();
    FAR_LIGHT.sun.value.copy(r.sun.color).multiplyScalar(r.sun.intensity);
    FAR_LIGHT.sky.value.copy(r.hemi.color).multiplyScalar(r.hemi.intensity);
    FAR_LIGHT.ground.value.copy(r.hemi.groundColor).multiplyScalar(r.hemi.intensity);
    r.grade.exposure = t.exposure;
    r.grade.saturation = t.saturation;
  }

  /** Sim events: `propDestroyed` scatters that prop's debris. */
  handleEvents(events: readonly SimEvent[]): void {
    this.entities.handleEvents(events, this.world);
  }

  /**
   * Fade the thin occluders the camera reports (camera.ts occluderFades): `p<i>` map pillars and
   * posts, `r<i>` props, `d<id>` deployed devices; anything not listed is drawn solid.
   */
  applyOccluderFades(fades: ReadonlyMap<string, number>): void {
    this.map.applyFades(fades);
    this.entities.applyFades(fades);
  }

  /** Stage 11: cut away the house the camera's robot is in (roof, walls above the sills). */
  updateCutaway(room: InteriorDef | null, dt: number, focus: readonly [number, number, number] | null = null): void {
    this.map.updateCutaway(room, dt, this.renderer.camera.position, focus);
  }

  update(dt: number, _alpha: number, viewerTeam: Team): void {
    this.updateSight();
    this.time += dt;
    WORLD_TIME.value = this.time;
    this.dressing.update(this.time, dt);
    this.lights.update(this.time);
    this.entities.camera = this.renderer.camera;
    this.entities.sync(this.world, dt, this.time, viewerTeam);
  }

  /**
   * Sight cut (materials.ts SIGHT): the cone from the camera to the robot it follows. The battle
   * camera looks through that robot's aim origin, which stands straight above its ground point
   * (camera.ts), so the followed robot is the one whose ground point lies on the view ray seen
   * from above. No such robot (a free camera) → no cut.
   */
  private updateSight(): void {
    const cam = this.renderer.camera;
    const f = cam.getWorldDirection(SIGHT_DIR);
    const h2 = f.x * f.x + f.z * f.z;
    let best: { x: number; y: number; z: number } | null = null;
    let bestLat = SIGHT_LATERAL;
    if (h2 > 1e-4) {
      for (const r of this.world.robots) {
        const dx = r.pos[0] - cam.position.x;
        const dz = r.pos[2] - cam.position.z;
        const t = (dx * f.x + dz * f.z) / h2;
        if (t <= 0 || t * Math.sqrt(h2) > SIGHT_MAX_DIST) continue;
        const lat = Math.hypot(dx - f.x * t, dz - f.z * t);
        if (lat < bestLat) {
          bestLat = lat;
          best = { x: r.pos[0], y: r.pos[1] + r.hoverHeight + SIGHT_CHEST, z: r.pos[2] };
        }
      }
    }
    if (!best) {
      SIGHT.r.value.set(0, 0, 0);
      return;
    }
    SIGHT.a.value.copy(cam.position);
    SIGHT.b.value.set(best.x, best.y, best.z);
    SIGHT.r.value.set(SIGHT_RADIUS_CAMERA, SIGHT_RADIUS_ROBOT, SIGHT_STOP);
  }

  dispose(): void {
    SIGHT.r.value.set(0, 0, 0);
    this.map.dispose();
    this.dressing.dispose();
    this.entities.dispose();
  }
}
