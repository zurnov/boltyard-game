// World objects synced from map data and sim state every frame: pick-up spots, destructible
// props (intact → flying debris), jump pads, elevators, spawn markers, objectives (battery
// stands and batteries, bombs and bomb targets, delivery zones) and deployed devices.
// Unknown entity kinds (new devices, new objective kinds, new prop kinds) get a sensible
// generic look instead of nothing.

import * as THREE from 'three';
import { applyRobotFade } from './fade';
import type { Team } from '../../../shared/types';
import { launchVelocity } from '../../../sim/traversal';
import type { SimEvent } from '../../../sim/events';
import type { World } from '../../../sim/World';
import { TEAM_COLORS } from '../robotModel';
import type { MapAnalysis } from './analysis';
import { decalMaterial, glowMaterial, paintDecalMaterial } from './materials';
import { buildBattery, buildBatteryStand, buildBomb, buildBombTarget, buildElevator, buildJumpPad, buildPickupBase, buildProp, type PropMesh } from './objects';
import { makeDeviceView, type DeviceView as DeviceModelView } from './devices/deviceView';
import { HOLD_OPEN_DELAY } from '../../../sim/modes/hold';
import { buildHoldPoint } from './holdPoint';
import { mergeTagged, padRingMaterial, padTopMaterial } from './animated';
import { PickupField } from './pickupField';
import { PropBatch } from './propBatch';
import { Batch, decalQuad, mergeStatic, place } from './shapes';
import { glowTexture } from './textures';
import { SceneryInstances, type Placement } from './scenery/instancer';
import { hasSceneryVisual } from './scenery/registry';
import { DECAL, decalUV } from './textures';
import { objectTheme } from './themes';

interface PropView {
  /** Per-prop mesh (older kinds); null for registry kinds drawn by the instancer. */
  mesh: PropMesh | null;
  destroyed: boolean;
  blink: THREE.Object3D | null;
}

interface Debris {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  spin: THREE.Vector3;
  floor: number;
  age: number;
}

/** A deployed device's visual: a kit model view (devices/deviceView.ts) or the fallback beacon. */
type DeviceView = Pick<DeviceModelView, 'root' | 'update' | 'fired' | 'firePoint'> & Partial<Pick<DeviceModelView, 'setDistance' | 'dispose'>>;

interface ObjectiveView {
  root: THREE.Group;
  update(o: World['mode']['objectives'][number], world: World, time: number): void;
}

export class WorldEntities {
  readonly root = new THREE.Group();
  private readonly pickups: PickupField;
  private readonly props = new Map<number, PropView>();
  private readonly debris: Debris[] = [];
  /** Battle camera (set by WorldView), used to keep pick-up items off the lens. */
  camera: THREE.Camera | null = null;
  private readonly elevators: { root: THREE.Group; platform: THREE.Group; shaft: THREE.Mesh; lamps: THREE.Object3D[]; baseY: number; thick: number }[] = [];
  private readonly devices = new Map<number, DeviceView>();
  private readonly objectives = new Map<string, ObjectiveView>();
  private readonly accent: string;
  /** Stage 11: registry kinds (scenery/catalog.ts) drawn instanced; index = MapDef.props index. */
  private instances: SceneryInstances | null = null;
  private readonly instanceOf = new Map<number, number>();
  /** Code-built props, merged (propBatch.ts). */
  private readonly propBatch = new PropBatch();
  private readonly blinkBatch = new PropBatch();

  constructor(private readonly a: MapAnalysis) {
    this.root.name = 'entities';
    this.pickups = new PickupField(a.map.pickups);
    this.root.add(this.pickups.root);
    this.accent = '#ffb02e';
    this.buildStatic();
  }

  // ------------------------------------------------------------------ static (map data)

  private buildStatic(): void {
    const m = this.a.map;
    const decals = new Batch(false, false);
    // fixed parts of every pad, pedestal and elevator on the map: one mesh per material
    const fixed = new Batch(false, true);
    const padTops = new Map<THREE.Material, { geo: THREE.BufferGeometry; phase: number }[]>();
    const padRings: { geo: THREE.BufferGeometry; phase: number; center: THREE.Vector3 }[] = [];
    // Spawn markers: painted team chevrons facing the spawn yaw.
    for (const team of ['red', 'blue'] as const) {
      const yaw = m.spawnYaw[team];
      // both teams' chevrons in one material: the team colour rides in the vertex colour (exact)
      for (const s of m.spawns[team]) decals.add(paintDecalMaterial('#ffffff', 0.55), place(decalQuad(1.6, 1.6, decalUV(DECAL.chevron), new THREE.Color(TEAM_COLORS[team])), [s[0], s[1] + 0.03, s[2]], yaw + 180));
    }
    // Jump pads + dotted flight arc + landing ring.
    (m.jumpPads ?? []).forEach((p, i) => {
      const radius = p.radius ?? 1.6;
      const pad = buildJumpPad(radius, this.accent);
      pad.root.position.set(p.pos[0], p.pos[1], p.pos[2]);
      const dir = Math.atan2(p.target[0] - p.pos[0], p.target[2] - p.pos[2]);
      pad.arrow.rotation.z = 0;
      pad.top.rotation.y = dir + Math.PI;
      pad.root.updateMatrixWorld(true);
      // base → the fixed batch; top and rings → merged across pads, animated in the shader
      for (const ch of pad.root.children) if (ch !== pad.top && !pad.rings.includes(ch as THREE.Mesh)) fixed.addObject(ch, null);
      pad.top.traverse((o) => {
        if (!(o instanceof THREE.Mesh)) return;
        const list = padTops.get(o.material) ?? [];
        list.push({ geo: (o.geometry as THREE.BufferGeometry).clone().applyMatrix4(o.matrixWorld), phase: i * 0.37 });
        padTops.set(o.material, list);
      });
      pad.rings.forEach((r, k) => padRings.push({ geo: (r.geometry as THREE.BufferGeometry).clone().applyMatrix4(r.matrixWorld), phase: k / pad.rings.length + i * 0.37, center: new THREE.Vector3(...p.pos) }));
      const { vel, time } = launchVelocity(p.pos, p.target, p.apex);
      const dots = 14;
      const dp: number[] = [];
      for (let k = 1; k < dots; k++) {
        const t = (k / dots) * time;
        dp.push(p.pos[0] + vel[0] * t, p.pos[1] + 0.5 + vel[1] * t - 10 * t * t, p.pos[2] + vel[2] * t);
      }
      const dg = new THREE.BufferGeometry();
      dg.setAttribute('position', new THREE.Float32BufferAttribute(dp, 3));
      const dotPts = new THREE.Points(
        dg,
        new THREE.PointsMaterial({ map: glowTexture(), color: new THREE.Color(this.accent).multiplyScalar(0.8), size: 0.5, transparent: true, opacity: 0.6, blending: THREE.AdditiveBlending, depthWrite: false }),
      );
      this.root.add(dotPts);
      // additive: strength (opacity × intensity) in the vertex colour, one material for both
      decals.add(decalMaterial('glow', this.accent, 1), place(decalQuad(radius * 2.2, radius * 2.2, decalUV(DECAL.ring), undefined, 0.6), [p.target[0], p.target[1] + 0.03, p.target[2]]));
      decals.add(decalMaterial('glow', this.accent, 1), place(decalQuad(radius * 3.4, radius * 3.4, decalUV(DECAL.softShadow), undefined, 0.35), [p.pos[0], p.pos[1] + 0.02, p.pos[2]]));
    });
    // Elevators.
    for (const e of m.elevators ?? []) {
      const el = buildElevator([e.size[0], e.size[1], e.size[2]], objectTheme(this.a.theme), e.rise);
      el.root.position.set(e.pos[0], e.pos[1], e.pos[2]);
      el.root.rotation.y = ((e.rotY ?? 0) * Math.PI) / 180;
      mergeStatic(el.platform);
      el.root.updateMatrixWorld(true);
      for (const ch of [...el.root.children]) {
        if (ch === el.platform || ch === el.shaft || el.lamps.includes(ch as THREE.Mesh)) continue;
        fixed.addObject(ch, null);
        el.root.remove(ch);
      }
      // the four corner lamps blink together: one merged mesh
      const lamps = new THREE.Group();
      el.root.add(lamps);
      for (const l of el.lamps) lamps.attach(l);
      mergeStatic(lamps);
      this.root.add(el.root);
      this.elevators.push({ ...el, lamps: [lamps], baseY: e.pos[1], thick: Math.max(0.1, e.size[1]) });
      decals.add(paintDecalMaterial('#f2c03c', 0.8), place(decalQuad(e.size[0] + 1.2, e.size[2] + 1.2, decalUV(DECAL.crossHatch)), [e.pos[0], e.pos[1] + 0.02, e.pos[2]], e.rotY ?? 0));
    }
    // Pick-up pedestals (fixed parts; rings and items: pickupField.ts).
    m.pickups.forEach((p) => {
      const b = buildPickupBase();
      b.root.position.set(p[0], p[1], p[2]);
      b.root.updateMatrixWorld(true);
      for (const ch of b.root.children) if (ch !== b.ring) fixed.addObject(ch, null);
    });
    // Props from map data (state comes from world.props when the sim has them). Kinds in the
    // scenery registry are drawn instanced (scenery/instancer.ts); the rest keep their own mesh.
    const placements: Placement[] = [];
    (m.props ?? []).forEach((p, i) => {
      decals.add(decalMaterial('multiply', '#000', 0.5), place(decalQuad(p.size[0] * 1.8, p.size[2] * 1.8, decalUV(DECAL.softShadow)), [p.pos[0], p.pos[1] + 0.02, p.pos[2]], p.rotY ?? 0));
      if (hasSceneryVisual(p.kind)) {
        this.instanceOf.set(i, placements.length);
        placements.push({ kind: p.kind, pos: [p.pos[0], p.pos[1], p.pos[2]], rotY: p.rotY ?? 0, height: p.size[1], seed: i * 7 + 3 });
        this.props.set(i, { mesh: null, destroyed: false, blink: null });
        return;
      }
      const pm = buildProp(p.kind, [p.size[0], p.size[1], p.size[2]], !!p.explode, objectTheme(this.a.theme), i + 1);
      pm.root.position.set(p.pos[0], p.pos[1], p.pos[2]);
      pm.root.rotation.y = ((p.rotY ?? 0) * Math.PI) / 180;
      pm.root.traverse((o) => {
        if (o instanceof THREE.Mesh) o.castShadow = true;
      });
      const blink = pm.root.getObjectByName('blink') ?? null;
      mergeStatic(pm.root, blink ? [blink] : []);
      this.root.add(pm.root);
      // drawn by the merged props; its own mesh only while the camera fades it
      this.propBatch.add(i, pm.root, blink ? [blink] : []);
      pm.root.visible = false;
      // warning lamps of every explosive prop: one merged mesh (they blink in step), no shadow
      if (blink) {
        blink.castShadow = false;
        this.blinkBatch.add(i, blink);
        blink.visible = false;
      }
      this.props.set(i, { mesh: pm, destroyed: false, blink: null });
    });
    this.propBatch.build();
    this.blinkBatch.build();
    this.blinkBatch.root.name = 'prop-blinks';
    this.root.add(this.propBatch.root, this.blinkBatch.root);
    if (placements.length) {
      this.instances = new SceneryInstances(placements, 'props');
      this.root.add(this.instances.root);
    }
    for (const [mat, parts] of padTops) {
      const geo = mergeTagged(parts);
      if (!geo) continue;
      const mesh = new THREE.Mesh(geo, padTopMaterial(mat));
      mesh.name = 'pad-tops';
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false;
      this.root.add(mesh);
    }
    const ringGeo = mergeTagged(padRings);
    if (ringGeo) {
      const rings = new THREE.Mesh(ringGeo, padRingMaterial(new THREE.Color(this.accent).multiplyScalar(1.8)));
      rings.name = 'pad-rings';
      rings.frustumCulled = false; // rings rise above their rest bounds
      rings.matrixAutoUpdate = false;
      this.root.add(rings);
    }
    this.root.add(fixed.build('object-fixed'), decals.build('entity-decals'));
  }

  // ------------------------------------------------------------------ per frame

  private readonly fadedKeys = new Set<string>();

  /** Fade props (`r<index>`) and deployed devices (`d<id>`) the camera looks through. */
  applyFades(fades: ReadonlyMap<string, number>): void {
    const rootOf = (key: string): THREE.Object3D | null => {
      const n = Number(key.slice(1));
      if (key[0] === 'r') return this.props.get(n)?.mesh?.root ?? null;
      if (key[0] === 'd') return this.devices.get(n)?.root ?? null;
      return null;
    };
    const inst = (key: string): number | undefined => (key[0] === 'r' ? this.instanceOf.get(Number(key.slice(1))) : undefined);
    for (const key of this.fadedKeys) {
      if (fades.has(key)) continue;
      const ii = inst(key);
      if (ii !== undefined) this.instances?.fade(ii, 1);
      const o = rootOf(key);
      if (o) applyRobotFade(o, 1);
      this.unfadeProp(key);
      this.fadedKeys.delete(key);
    }
    for (const [key, v] of fades) {
      const ii = inst(key);
      if (ii !== undefined && this.instances) {
        this.instances.fade(ii, v);
        this.fadedKeys.add(key);
        continue;
      }
      const o = key[0] === 'r' || key[0] === 'd' ? rootOf(key) : null;
      if (!o) continue;
      if (key[0] === 'r') {
        // a faded prop draws its own mesh (the merged copy is hidden meanwhile)
        const n = Number(key.slice(1));
        const pv = this.props.get(n);
        if (pv && !pv.destroyed) {
          this.propBatch.setVisible(n, false);
          o.visible = true;
        }
      }
      applyRobotFade(o, v);
      this.fadedKeys.add(key);
    }
  }

  /** A prop the camera no longer fades: back to the merged copy. */
  private unfadeProp(key: string): void {
    if (key[0] !== 'r') return;
    const n = Number(key.slice(1));
    const v = this.props.get(n);
    if (!v?.mesh) return;
    v.mesh.root.visible = false;
    if (!v.destroyed) this.propBatch.setVisible(n, true);
  }

  sync(world: World, dt: number, time: number, viewerTeam: Team): void {
    this.syncPickups(world, time);
    this.syncProps(world, time);
    this.syncDebris(dt);
    this.syncElevators(world, time);
    this.syncDevices(world, time, dt, viewerTeam);
    this.syncObjectives(world, time);
  }

  private syncPickups(world: World, time: number): void {
    for (const spot of world.pickups) this.pickups.set(spot.index, spot.kind, time);
    this.pickups.update();
  }

  /** `propDestroyed` scatters the prop's debris (stronger when it exploded). */
  handleEvents(events: readonly SimEvent[], world?: World): void {
    for (const e of events) {
      if (e.type === 'propDestroyed') {
        const v = this.props.get(e.index);
        if (v && !v.destroyed) this.breakProp(e.index, v, e.exploded);
      } else if (world && ((e.type === 'shot' || e.type === 'coneShot') && e.weapon === null)) this.deviceFired(world, e.weaponId, e.from);
      else if (world && e.type === 'projectileSpawned') this.deviceFired(world, e.weaponId, e.pos);
    }
  }

  /** A turret's shot (the sim fires from its pivot): recoil on the device standing there. */
  private deviceFired(world: World, deviceId: string, from: readonly number[]): void {
    for (const d of world.devices) {
      if (d.deviceId !== deviceId) continue;
      const v = this.devices.get(d.id);
      const p = v?.firePoint(d);
      if (p && Math.abs(p[0] - from[0]!) + Math.abs(p[1] - from[1]!) + Math.abs(p[2] - from[2]!) < 0.05) v!.fired();
    }
  }

  private syncProps(world: World, time: number): void {
    // State sync only: a prop found destroyed without its event (e.g. a missed frame) just
    // disappears; a rebuilt prop comes back.
    const states = (world as { props?: { index: number; destroyed: boolean }[] }).props ?? [];
    for (const st of states) {
      const v = this.props.get(st.index);
      if (!v) continue;
      if (st.destroyed && !v.destroyed) {
        v.destroyed = true;
        this.setPropVisible(st.index, v, false);
      }
      else if (!st.destroyed && v.destroyed) {
        v.destroyed = false;
        this.setPropVisible(st.index, v, true);
      }
    }
    this.blinkBatch.root.visible = Math.sin(time * 5) > 0;
    this.instances?.update(time);
  }

  private setPropVisible(index: number, v: PropView, visible: boolean): void {
    if (v.mesh) {
      // shown through the merged props; its own mesh only while faded (and never when broken)
      if (!visible) v.mesh.root.visible = false;
      this.propBatch.setVisible(index, visible && !this.fadedKeys.has(`r${index}`));
      this.blinkBatch.setVisible(index, visible);
      if (visible && this.fadedKeys.has(`r${index}`)) v.mesh.root.visible = true;
    }
    const ii = this.instanceOf.get(index);
    if (ii !== undefined) this.instances?.setVisible(ii, visible);
  }

  private breakProp(index: number, v: PropView, exploded = false): void {
    v.destroyed = true;
    const ii = this.instanceOf.get(index);
    const box = v.mesh ? new THREE.Box3().setFromObject(v.mesh.root, true) : ii !== undefined && this.instances ? this.instances.box(ii) : new THREE.Box3();
    this.setPropVisible(index, v, false);
    const chunks = v.mesh ? v.mesh.chunks : ii !== undefined && this.instances ? this.instances.chunks(ii) : [];
    const c = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    // every chunk template once (planks, panels, hoops…), plus repeats for big props
    const n = Math.min(18, Math.max(chunks.length, 6));
    const kick = exploded ? 2.2 : 1;
    for (let i = 0; i < n && chunks.length; i++) {
      const ch = chunks[i % chunks.length]!;
      const m = new THREE.Mesh(ch.geo, ch.mat);
      m.castShadow = true;
      m.position.set(c.x + (Math.random() - 0.5) * size.x * 0.8, c.y + (Math.random() - 0.3) * size.y * 0.6, c.z + (Math.random() - 0.5) * size.z * 0.8);
      m.rotation.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
      const dir = m.position.clone().sub(c).setY(0).normalize();
      const vel = dir.multiplyScalar((2 + Math.random() * 4) * kick).setY((3 + Math.random() * 5) * Math.sqrt(kick));
      this.root.add(m);
      this.debris.push({ mesh: m, vel, spin: new THREE.Vector3(Math.random() * 10 - 5, Math.random() * 10 - 5, Math.random() * 10 - 5), floor: box.min.y + 0.05, age: 0 });
    }
  }

  private syncDebris(dt: number): void {
    for (let i = this.debris.length - 1; i >= 0; i--) {
      const d = this.debris[i]!;
      d.age += dt;
      if (d.mesh.position.y > d.floor || d.vel.y > 0) {
        d.vel.y -= 20 * dt;
        d.mesh.position.addScaledVector(d.vel, dt);
        d.mesh.rotation.x += d.spin.x * dt;
        d.mesh.rotation.y += d.spin.y * dt;
        d.mesh.rotation.z += d.spin.z * dt;
        if (d.mesh.position.y < d.floor) {
          d.mesh.position.y = d.floor;
          d.vel.multiplyScalar(0.35);
          d.vel.y = Math.abs(d.vel.y) > 1.2 ? -d.vel.y * 0.4 : 0;
          d.spin.multiplyScalar(0.4);
        }
      }
      if (d.age > 6) d.mesh.position.y -= dt * 0.25;
      if (d.age > 8) {
        this.root.remove(d.mesh);
        this.debris.splice(i, 1);
      }
    }
  }

  private syncElevators(world: World, time: number): void {
    const states = (world as { elevators?: { index: number; offset: number; phase?: string }[] }).elevators ?? [];
    this.elevators.forEach((el, i) => {
      const st = states[i];
      const off = st?.offset ?? 0;
      el.platform.position.y = off;
      const h = Math.max(0.01, off);
      el.shaft.scale.y = h;
      el.shaft.position.y = -el.thick - h / 2 + 0.01;
      el.shaft.visible = off > 0.05;
      const moving = st?.phase === 'up' || st?.phase === 'down';
      for (const l of el.lamps) l.visible = !moving || Math.sin(time * 10) > 0;
    });
  }

  // ------------------------------------------------------------------ devices

  private syncDevices(world: World, time: number, dt: number, viewerTeam: Team): void {
    const seen = new Set<number>();
    for (const e of world.devices) {
      seen.add(e.id);
      let v = this.devices.get(e.id);
      if (!v) {
        v = this.makeDevice(e);
        this.devices.set(e.id, v);
        this.root.add(v.root);
      }
      v.root.position.set(e.pos[0], e.pos[1], e.pos[2]);
      if (this.camera && v.setDistance) v.setDistance(this.camera.position.distanceTo(v.root.position));
      v.update(e, world, time, dt, viewerTeam);
    }
    for (const [id, v] of this.devices) {
      if (seen.has(id)) continue;
      this.root.remove(v.root);
      v.dispose?.();
      this.devices.delete(id);
    }
  }

  private makeDevice(e: World['devices'][number]): DeviceView {
    // turrets, mines and the bulkhead: kit-built models, one skinned mesh each (devices/)
    const kit = makeDeviceView(e);
    if (kit) return kit;
    // Unknown device kind: a team-coloured beacon so it is at least visible.
    const g = new THREE.Group();
    const col = TEAM_COLORS[e.team];
    const box = new THREE.Mesh(new THREE.OctahedronGeometry(0.35), glowMaterial(col, 2));
    box.position.y = 0.6;
    g.add(box);
    return {
      root: g,
      update(_ent, _world, time) {
        box.rotation.y = time * 2;
      },
      fired() {},
      firePoint: () => null,
    };
  }

  // ------------------------------------------------------------------ objectives

  private syncObjectives(world: World, time: number): void {
    const seen = new Set<string>();
    for (const o of world.mode.objectives) {
      seen.add(o.id);
      let v = this.objectives.get(o.id);
      if (!v) {
        v = this.makeObjective(o, world);
        this.objectives.set(o.id, v);
        this.root.add(v.root);
      }
      v.update(o, world, time);
    }
    for (const [id, v] of this.objectives) {
      if (seen.has(id)) continue;
      this.root.remove(v.root);
      this.objectives.delete(id);
    }
  }

  private makeObjective(o: World['mode']['objectives'][number], world: World): ObjectiveView {
    const team = o.team ?? 'red';
    const col = o.team ? TEAM_COLORS[o.team] : '#ffb02e';
    const carriedPos = (id: number | null, out: THREE.Vector3): boolean => {
      if (id === null) return false;
      const r = world.getRobot(id);
      if (!r) return false;
      out.set(r.pos[0], r.pos[1] + r.hoverHeight + 3.6, r.pos[2]);
      return true;
    };
    if (o.kind === 'battery') {
      const root = new THREE.Group();
      const stand = buildBatteryStand(team);
      const home = world.map.batteries[team];
      stand.position.set(home[0], home[1], home[2]);
      mergeStatic(stand);
      root.add(stand);
      const bat = buildBattery(team);
      mergeStatic(bat);
      root.add(bat);
      const tmp = new THREE.Vector3();
      return {
        root,
        update(ob, w, time) {
          const hidden = ob.state === 'pending' || ob.state === 'gone';
          bat.visible = !hidden;
          if (ob.state === 'carried' && carriedPos(ob.carrierId, tmp)) {
            bat.position.copy(tmp);
            bat.position.y += Math.sin(time * 6) * 0.05;
            bat.scale.setScalar(0.75);
          } else {
            bat.position.set(ob.pos[0], ob.pos[1] + 1.55 + Math.sin(time * 2) * 0.08, ob.pos[2]);
            bat.scale.setScalar(1);
          }
          bat.rotation.y = time * 1.2;
          void w;
        },
      };
    }
    if (o.kind === 'bomb') {
      const root = new THREE.Group();
      const bomb = buildBomb(team);
      root.add(bomb);
      const blink = bomb.getObjectByName('blink');
      mergeStatic(bomb, blink ? [blink] : []);
      const spark = bomb.getObjectByName('spark');
      const pad = new THREE.Mesh(decalQuad(2.4, 2.4, decalUV(DECAL.ring)), decalMaterial('glow', col, 0.6, 1.2));
      const sp = world.map.bombSpawns[team];
      pad.position.set(sp[0], sp[1] + 0.03, sp[2]);
      root.add(pad);
      const tmp = new THREE.Vector3();
      return {
        root,
        update(ob, _w, time) {
          const gone = ob.state === 'detonated';
          bomb.visible = !gone;
          const planted = ob.state === 'planted';
          if (ob.state === 'carried' && carriedPos(ob.carrierId, tmp)) {
            bomb.position.copy(tmp);
            bomb.scale.setScalar(0.7);
          } else {
            bomb.position.set(ob.pos[0], ob.pos[1] + (planted ? 0.75 : 1.0 + Math.sin(time * 2) * 0.08), ob.pos[2]);
            bomb.scale.setScalar(1);
          }
          bomb.rotation.y = planted ? 0 : time * 0.8;
          const timer = typeof ob.timer === 'number' ? ob.timer : null;
          const rate = planted ? (timer !== null && timer < 10 ? 16 : 6) : 2;
          if (blink) blink.visible = Math.sin(time * rate) > 0;
          if (spark) spark.scale.setScalar(planted ? 0.6 + 0.2 * Math.sin(time * 40) : 0.35);
          pad.visible = ob.state === 'home';
        },
      };
    }
    if (o.kind === 'bombTarget') {
      const t = buildBombTarget(team);
      t.root.position.set(o.pos[0], o.pos[1], o.pos[2]);
      const lamps: THREE.Object3D[] = [];
      t.root.traverse((c) => {
        if (c.name === 'lamp') lamps.push(c);
      });
      mergeStatic(t.root, [...lamps, t.progress]);
      let lastProg = -1;
      return {
        root: t.root,
        update(ob, _w, time) {
          const active = ob.state === 'planting' || ob.state === 'defusing';
          const armed = ob.state === 'armed';
          const prog = typeof ob.progress === 'number' ? Math.max(0, Math.min(1, ob.progress)) : 0;
          t.progress.visible = active;
          if (active && Math.abs(prog - lastProg) > 0.01) {
            t.progress.geometry.dispose();
            t.progress.geometry = new THREE.RingGeometry(2.3, 2.6, 48, 1, Math.PI / 2, Math.max(0.01, prog * Math.PI * 2));
            lastProg = prog;
          }
          for (const l of lamps) l.visible = armed ? Math.sin(time * 12) > 0 : active ? Math.sin(time * 6) > 0 : true;
        },
      };
    }
    if (o.kind === 'base') {
      // delivery zone: pulsing team ring at the stand
      const root = new THREE.Group();
      const ring = new THREE.Mesh(decalQuad(6, 6, decalUV(DECAL.ring)), decalMaterial('glow', col, 0.5, 1.3));
      ring.position.set(o.pos[0], o.pos[1] + 0.035, o.pos[2]);
      root.add(ring);
      return {
        root,
        update(_ob, _w, time) {
          ring.scale.setScalar(1 + 0.04 * Math.sin(time * 3));
        },
      };
    }
    if (o.kind === 'hold') {
      // King of the Yard: ring, fence and beam in one mesh; per frame only uniforms (holdPoint.ts)
      const hp = buildHoldPoint(world, o.pos, o.radius ?? 8, HOLD_OPEN_DELAY);
      return {
        root: hp.root,
        update(ob) {
          hp.update(ob);
        },
      };
    }
    // Unknown objective kind: a light beacon column.
    const root = new THREE.Group();
    const beam = new THREE.Mesh(
      new THREE.CylinderGeometry(0.4, 0.6, 6, 16, 1, true),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(col).multiplyScalar(1.5), transparent: true, opacity: 0.25, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }),
    );
    beam.position.y = 3;
    root.add(beam);
    return {
      root,
      update(ob) {
        root.position.set(ob.pos[0], ob.pos[1], ob.pos[2]);
      },
    };
  }

  dispose(): void {
    // instanced props share the session's scenery templates: only their instance buffers go
    this.instances?.dispose();
    this.instances = null;
    for (const v of this.devices.values()) v.dispose?.();
    this.root.traverse((o) => {
      if (o instanceof THREE.Mesh) o.geometry.dispose();
    });
  }

  /** Which visual each registry kind uses on this map ('model' | 'code'). */
  scenerySources(): Record<string, string> {
    return this.instances?.sources() ?? {};
  }
}
