// The battle sun's shadow plan, as pure functions (no three.js, no DOM) so it can be unit-tested
// in Node like world/qualityLevels.ts pipelineFor: which shadow maps exist per quality level and
// how big, how the near shadow box follows the camera, when the cached whole-map shadow must be
// re-rendered and which map a robot casts into. render/shadows/SunShadows.ts applies it.

import type { QualityConfig } from '../world/qualityLevels';

export interface NearShadowPlan {
  /** Texels per side. */
  size: number;
  /** Side of the square box, metres. */
  extent: number;
  /** Metres per texel. */
  texel: number;
  /** Width of the band along each edge over which the near shadow hands over to the whole-map one, metres. */
  fade: number;
}

/** The near map's hand-over band as a fraction of its side (the same at every level: the shader uses it). */
export const NEAR_FADE_FRACTION = 0.075;

export interface FarShadowPlan {
  /** Texels per side (the map is fitted to the whole map, like the cached static one). */
  size: number;
  /** Re-rendered every this many frames while robots are in it. */
  every: number;
}

export interface ShadowPlan {
  /** False with Shadows Off (issue #73): no sun shadow map is rendered or looked up; robots get blob shadows. */
  enabled: boolean;
  near: NearShadowPlan;
  farRobots: FarShadowPlan;
  /** The sun's own cached whole-map map. */
  whole: { size: number };
  /** PCF softness radius of every map. */
  radius: number;
}

/**
 * The shadow maps for a config. `maxTextureSize`: the GPU's largest texture side (three's
 * capabilities.maxTextureSize); a map that would be bigger is held to it, and the near box keeps
 * its side, so its shadows get softer instead of shorter (a long Shadow distance on a small GPU).
 */
export function shadowPlanFor(q: QualityConfig, maxTextureSize = Infinity): ShadowPlan {
  const cap = (s: number): number => Math.min(s, maxTextureSize);
  const near = cap(q.nearShadowSize);
  return {
    enabled: q.sunShadows !== false,
    near: { size: near, extent: q.nearShadowExtent, texel: q.nearShadowExtent / near, fade: q.nearShadowExtent * NEAR_FADE_FRACTION },
    farRobots: { size: cap(q.farShadowSize), every: q.farShadowEvery },
    whole: { size: cap(q.shadowMapSize) },
    radius: q.shadowRadius,
  };
}

export type Vec3 = readonly [number, number, number];

const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: Vec3): Vec3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

/**
 * Light space of a directional light shining from `dirFrom`: the axes of its shadow camera as
 * three's lookAt builds them (z toward the light, x = up × z, y = z × x, world up (0, 1, 0)).
 */
export interface LightBasis {
  x: Vec3;
  y: Vec3;
  z: Vec3;
}

export function lightBasis(dirFrom: Vec3): LightBasis {
  const z = norm(dirFrom);
  const x = norm(cross([0, 1, 0], z));
  return { x, y: cross(z, x), z };
}

/** What the near box is fitted to: the battle camera, and the heights receivers can be at. */
export interface ViewForFit {
  position: Vec3;
  /** Unit view direction. */
  forward: Vec3;
  /** Unit camera up. */
  up: Vec3;
  /** Vertical field of view, degrees. */
  fovY: number;
  aspect: number;
  /** Lowest receiver height of interest (the floor under the followed robot). */
  ground: number;
  /** Highest receiver height of interest. */
  ceiling: number;
}

/** The near shadow box: centre in light space (x, y), on the texel grid; half its side. */
export interface NearBox {
  cx: number;
  cy: number;
  half: number;
}

/** View depths the near box is fitted over: it always covers the first FIT_MIN m, and never reaches past FIT_MAX. */
const FIT_MIN = 4;
const FIT_MAX = 80;

/**
 * The near box for a view: the part of the view frustum from the camera out to the farthest depth
 * whose light-space footprint still fits inside the box's sharp core (side − 2 × fade), centred
 * on that footprint, then snapped to whole texels in light space so the shadow does not shimmer
 * as the camera moves or turns. Frustum corner rays stop where they leave the band of receiver
 * heights (ground … ceiling): the view below the floor or up in the sky needs no shadow.
 */
export function fitNearBox(view: ViewForFit, basis: LightBasis, plan: NearShadowPlan): NearBox {
  const p = view.position;
  const f = view.forward;
  const u = view.up;
  const r = cross(f, u);
  const ty = Math.tan(((view.fovY / 2) * Math.PI) / 180);
  const tx = ty * view.aspect;
  // corner rays at view depth 1
  const rays: Vec3[] = [];
  for (const sx of [-1, 1])
    for (const sy of [-1, 1]) rays.push([f[0] + r[0] * tx * sx + u[0] * ty * sy, f[1] + r[1] * tx * sx + u[1] * ty * sy, f[2] + r[2] * tx * sx + u[2] * ty * sy]);
  const px = dot(p, basis.x);
  const py = dot(p, basis.y);
  const footprint = (depth: number): [number, number, number, number] => {
    let x0 = px, x1 = px, y0 = py, y1 = py;
    for (const d of rays) {
      let t = depth;
      if (d[1] < 0 && p[1] > view.ground) t = Math.min(t, (view.ground - p[1]) / d[1]);
      else if (d[1] > 0 && p[1] < view.ceiling) t = Math.min(t, (view.ceiling - p[1]) / d[1]);
      const q: Vec3 = [p[0] + d[0] * t, p[1] + d[1] * t, p[2] + d[2] * t];
      const qx = dot(q, basis.x);
      const qy = dot(q, basis.y);
      x0 = Math.min(x0, qx);
      x1 = Math.max(x1, qx);
      y0 = Math.min(y0, qy);
      y1 = Math.max(y1, qy);
    }
    return [x0, x1, y0, y1];
  };
  const core = plan.extent - 2 * plan.fade;
  const fits = (b: [number, number, number, number]): boolean => b[1] - b[0] <= core && b[3] - b[2] <= core;
  let best = footprint(FIT_MIN);
  if (fits(footprint(FIT_MAX))) best = footprint(FIT_MAX);
  else {
    let lo = FIT_MIN;
    let hi = FIT_MAX;
    for (let i = 0; i < 16; i++) {
      const mid = (lo + hi) / 2;
      const b = footprint(mid);
      if (fits(b)) {
        lo = mid;
        best = b;
      } else hi = mid;
    }
  }
  const snap = (v: number): number => Math.round(v / plan.texel) * plan.texel;
  return { cx: snap((best[0] + best[1]) / 2), cy: snap((best[2] + best[3]) / 2), half: plan.extent / 2 };
}

/** How far `p` is from the box centre in light space (the larger of |dx|, |dy|), metres. */
export function nearBoxOffset(box: NearBox, basis: LightBasis, p: Vec3): number {
  return Math.max(Math.abs(dot(p, basis.x) - box.cx), Math.abs(dot(p, basis.y) - box.cy));
}

/** Where a robot's sun shadow goes: the near map (sharp, from what is drawn) or the far-robot map (proxy). */
export type ShadowRole = 'near' | 'far';

/** Light-space radius of a robot and its weapons, metres: its silhouette must stay in the near box's sharp core. */
export const ROBOT_SHADOW_REACH = 2.5;

/** A robot comes back into the near map only this far inside the line where it leaves it, metres. */
export const ROLE_HYSTERESIS = 2;

/**
 * Which map a robot casts into, from its nearBoxOffset. It leaves the near map once its
 * silhouette could reach the hand-over band, and comes back only ROLE_HYSTERESIS m further in
 * (no flicker between maps at the boundary). `own`: the player's robot, always near (full detail).
 */
export function robotShadowRole(prev: ShadowRole | null, offset: number, plan: NearShadowPlan, own = false): ShadowRole {
  if (own) return 'near';
  const leave = plan.extent / 2 - plan.fade - ROBOT_SHADOW_REACH;
  if (offset > leave) return 'far';
  if (offset <= leave - ROLE_HYSTERESIS) return 'near';
  return prev ?? 'far';
}

/** When the far-robot shadow map is re-rendered: call frame() once per frame with the robots in it. */
export class FarShadowSchedule<K> {
  private since = Infinity;
  private last = new Set<K>();

  constructor(private readonly every: number) {}

  /** True when the map must be rendered this frame. */
  frame(far: ReadonlySet<K>): boolean {
    this.since++;
    let changed = far.size !== this.last.size;
    if (!changed) for (const k of far) if (!this.last.has(k)) changed = true;
    if (changed) this.last = new Set(far);
    if (changed || (far.size > 0 && this.since >= this.every)) {
      this.since = 0;
      return true;
    }
    return false;
  }
}

/** A shadow caster's state as the cache compares it from frame to frame. */
export interface CasterPose {
  /** World matrix (16 numbers). */
  matrix: ArrayLike<number>;
  /** Drawn at all (its own and its parents' visibility). */
  visible: boolean;
  /** Instanced casters: the instance matrices' version (rewritten when an instance is hidden). */
  version?: number;
  /** Bounding radius, metres (unknown = large). */
  radius?: number;
}

interface CasterRecord {
  matrix: number[];
  visible: boolean;
  version: number;
  isStatic: boolean;
  /** Frame of its last move (−∞ before any). */
  movedAt: number;
  /** Frame it was last observed in. */
  seenAt: number;
  /** Frame since which it has not moved. */
  stillSince: number;
  /** Proved to move repeatedly: never joins the cached map. */
  mover: boolean;
}

/** A caster that appeared after the map loaded joins the cached map once it has been still this many frames. */
export const JOIN_STILL_FRAMES = 30;
/** …but only during the first this many frames after the map loaded (entity views built on the first sim frames, not debris settling mid-match). */
export const JOIN_WINDOW_FRAMES = 600;

/**
 * A caster that appears after the map loaded joins the cached map only if at least this big
 * (bounding radius, m): small ones (mines, turrets, debris) only shade the near map anyway.
 */
export const SMALL_CASTER = 0.75;

/** A static caster that moves again within this many frames of its last move is a mover: it leaves the cached map. */
export const MOVER_WINDOW = 120;

/**
 * Which casters belong in the cached whole-map sun shadow, and when it must be rendered again.
 * Call observe() for every shadow caster (robots excluded) once per frame, then endFrame().
 */
export class StaticShadowCache<K> {
  private readonly records = new Map<K, CasterRecord>();
  private dirty = false;
  private baked = false;
  private frameNo = 0;

  /** Records the caster's pose; true while it casts into the whole-map shadow. */
  observe(key: K, pose: CasterPose): boolean {
    let r = this.records.get(key);
    if (!r) {
      r = { matrix: Array.from(pose.matrix), visible: pose.visible, version: pose.version ?? 0, isStatic: !this.baked, movedAt: -Infinity, seenAt: this.frameNo, stillSince: this.frameNo, mover: false };
      this.records.set(key, r);
      if (r.isStatic) this.dirty = true;
      return r.isStatic;
    }
    r.seenAt = this.frameNo;
    if (r.visible !== pose.visible) {
      r.visible = pose.visible;
      if (r.isStatic) this.dirty = true;
    }
    const version = pose.version ?? 0;
    if (r.version !== version) {
      r.version = version;
      if (r.isStatic) this.dirty = true;
    }
    let moved = false;
    for (let i = 0; i < 16; i++) if (r.matrix[i] !== pose.matrix[i]) moved = true;
    if (moved) {
      for (let i = 0; i < 16; i++) r.matrix[i] = pose.matrix[i]!;
      if (r.isStatic) {
        this.dirty = true;
        if (this.frameNo - r.movedAt <= MOVER_WINDOW) {
          r.isStatic = false;
          r.mover = true;
        }
      }
      r.movedAt = this.frameNo;
      r.stillSince = this.frameNo;
    }
    if (!r.isStatic && !r.mover && r.visible && (pose.radius ?? Infinity) >= SMALL_CASTER && this.frameNo <= JOIN_WINDOW_FRAMES && this.frameNo - r.stillSince >= JOIN_STILL_FRAMES) {
      r.isStatic = true;
      this.dirty = true;
    }
    return r.isStatic;
  }

  /** True when the whole-map shadow must be rendered this frame. */
  endFrame(): boolean {
    for (const [k, r] of this.records)
      if (r.seenAt !== this.frameNo) {
        if (r.isStatic) this.dirty = true;
        this.records.delete(k);
      }
    this.baked = true;
    this.frameNo++;
    const d = this.dirty;
    this.dirty = false;
    return d;
  }
}

/** An orthographic shadow camera: where it stands, what it looks at, its box in its own space. */
export interface ShadowCameraSpec {
  position: Vec3;
  target: Vec3;
  left: number;
  right: number;
  bottom: number;
  top: number;
  near: number;
  far: number;
}

/** Depth kept free in front of the highest caster and behind the lowest receiver, metres. */
const DEPTH_PAD = 2;

/**
 * The near light's shadow camera for a box: looking down the light through the box centre, its
 * depth range spanning the whole map's height column along the light (so a tall building outside
 * the box still shades into it), nothing more (depth precision for the biases).
 */
export function nearShadowCamera(box: NearBox, basis: LightBasis, map: { min: Vec3; max: Vec3 }): ShadowCameraSpec {
  let z0 = Infinity;
  let z1 = -Infinity;
  for (const x of [map.min[0], map.max[0]])
    for (const y of [map.min[1], map.max[1]])
      for (const z of [map.min[2], map.max[2]]) {
        const d = x * basis.z[0] + y * basis.z[1] + z * basis.z[2];
        z0 = Math.min(z0, d);
        z1 = Math.max(z1, d);
      }
  const ez = z1 + DEPTH_PAD;
  const at = (zz: number): Vec3 => [
    box.cx * basis.x[0] + box.cy * basis.y[0] + zz * basis.z[0],
    box.cx * basis.x[1] + box.cy * basis.y[1] + zz * basis.z[1],
    box.cx * basis.x[2] + box.cy * basis.y[2] + zz * basis.z[2],
  ];
  return { position: at(ez), target: at(ez - 1), left: -box.half, right: box.half, bottom: -box.half, top: box.half, near: DEPTH_PAD / 2, far: ez - z0 + DEPTH_PAD };
}
