// Online match driver (Stage 6). The client keeps a MIRROR of the server's World (same map,
// mode, players and seed); every snapshot from the server is applied to it, so the normal
// HUD, renderer, effects and results code read it exactly like an offline World.
//
// What the player sees, in the order of the feel requirements:
//  (a) Aim and camera: never wait for the server (the camera turns from the mouse in
//      Game.renderFrame; the local robot's aim is set by the local prediction every tick).
//  (b) Other robots are INTERPOLATED between the last server snapshots, VIEW_INTERP_TICKS
//      (100 ms) behind the estimated server clock. Their fire events, and projectiles, are
//      shown on the same delayed clock so tracers leave their guns.
//  (c) The local robot is PREDICTED: each local 60 Hz tick runs the sim's own
//      stepRobotMovement (Rapier character controller, same code as the server) on the
//      mirror World with the local input, plus elevators. When a snapshot arrives the robot
//      is reset to the server's state for the last input the server applied (`ack`) and the
//      unacknowledged inputs are replayed. The difference to the old prediction becomes a
//      visual offset that decays over ~100 ms (no snapping).
//  (d) Weapon fire shows at once (FirePredictor: every barrel family and Twin — tracers,
//      projectiles, beam on/off, spin-up, bursts); hits and damage come from the server.
// Events about the local robot (damage dealt or taken, kills, denied devices…) are shown as
// soon as they arrive; other events wait for the interpolation clock.
// After the match (issue #20) the connection is not closed but handed back (release()) with the
// messages about what comes next (the room's lobby again, the room list, refusals), for the
// Online panel to carry on.

import { CalloutBoard, type CalloutTarget } from '../../shared/callouts';
import { DT } from '../../shared/constants';
import { VIEW_INTERP_TICKS } from '../../shared/lagComp';
import { applyPatch } from '../../shared/net/delta';
import { packInput, unpackInput, type ClientMessage, type LoadProgress, type PackedInput, type ReportReason, type ServerMessage, type TickEvents } from '../../shared/net/protocol';
import type { InputFrame, RobotId, Vec3 } from '../../shared/types';
import { emptyInput } from '../../shared/types';
import { calloutRequest } from '../../sim/callouts';
import type { SimEvent } from '../../sim/events';
import { stepRobotMovement } from '../../sim/movement';
import type { Projectile } from '../../sim/projectiles';
import type { Robot } from '../../sim/Robot';
import { tickElevators } from '../../sim/traversal';
import type { World, WorldSnapshot } from '../../sim/World';
import type { DriverHooks, MatchDriver } from '../match/driver';
import { poseOf, type RobotPose } from '../match/pose';
import { FirePredictor, isBarrelId } from './FirePredictor';

/** Correction offset half-life (s). */
const CORRECTION_HALF_LIFE = 0.06;
/** A wait between snapshots longer than this is a stall (ms): three snapshot intervals, more than a late one or two. */
export const STALL_MS = 150;
/** A ping this often (ms). */
const PING_INTERVAL_MS = 2000;
/** Corrections larger than this are applied at once (teleports, respawn safety net). */
const SNAP_DISTANCE = 4;

/** How a connection closed (NetClient's NetCloseInfo). */
type CloseInfo = { code: number; reason: string };

/** What the driver needs of the connection: NetClient in the game, a loopback in the tests. */
export interface NetLink {
  onClose: ((info: CloseInfo) => void) | null;
  listen(fn: (m: ServerMessage) => void): void;
  send(m: ClientMessage): void;
  close(): void;
}

/** What release() hands on after a match (issue #20): the messages about what comes next, and how the connection closed if it has. */
export interface MatchHandBack {
  pending: ServerMessage[];
  closed: CloseInfo | null;
}

/** A message about what comes after the match: the room's lobby again, the room list, a refusal. */
const isAfterMatch = (m: ServerMessage): boolean => m.t === 'lobby' || m.t === 'rooms' || m.t === 'denied' || m.t === 'error';

export interface NetHooks extends DriverHooks {
  onChat(from: string, team: string, teamOnly: boolean, text: string): void;
  onSystem(text: string): void;
}

interface PoseSample {
  pos: Vec3;
  vel: Vec3;
  chassisYaw: number;
  upperYaw: number;
  aimYaw: number;
  aimPitch: number;
}

interface Frame {
  tick: number;
  robots: Map<RobotId, PoseSample>;
}

export interface NetStats {
  snapshots: number;
  corrections: number;
  /** Largest single reconciliation error (m) — what would have snapped without smoothing. */
  maxCorrection: number;
  sumCorrection: number;
  /** Largest visual move caused by a correction in one rendered frame (m). */
  maxCorrectionStep: number;
  replayedMax: number;
  /** Snapshots that matched the prediction for their input (state kept, nothing replayed). */
  kept: number;
  unacked: number;
  interpUnderruns: number;
  /** Latest round trip to the server and back (ms): a ping every 2 s, timed when its pong arrives. Null before the first. */
  rttMs: number | null;
  /** Longest wait between two snapshots arriving (ms); 50 on a steady connection, more when the stream stalls. */
  snapGapMaxMs: number;
  /** Recent stalls — waits of over STALL_MS between two snapshots: [driver clock ms when it ended, ms waited]. */
  stalls: [number, number][];
  /**
   * Recent corrections over 5 cm: [driver clock ms, metres, inputs replayed, metres to the
   * nearest other robot]. Near another robot a correction is expected now and then: where
   * that robot will be a round trip ahead is only its last velocity carried on.
   */
  big: [number, number, number, number][];
  /**
   * Fire prediction per weapon slot: barrel id ('' = none), rounds the server fired and
   * rounds shown locally that the server has acknowledged (both since the match start).
   */
  fire: { ids: string[]; server: number[]; shown: number[]; serverEventsDropped: number };
}

/** The local robot's movement state (what stepRobotMovement and elevators change). */
interface MoveState {
  pos: Vec3;
  vel: Vec3;
  chassisYaw: number;
  upperYaw: number;
  aimYaw: number;
  aimPitch: number;
  grounded: boolean;
  launch: Robot['launch'];
  padCooldown: number;
  terrainSlow: Robot['terrainSlow'];
  sprinting: boolean;
  prevInput: InputFrame;
}
function moveStateOf(r: Robot): MoveState {
  return {
    pos: [...r.pos] as Vec3,
    vel: [...r.vel] as Vec3,
    chassisYaw: r.chassisYaw,
    upperYaw: r.upperYaw,
    aimYaw: r.aimYaw,
    aimPitch: r.aimPitch,
    grounded: r.grounded,
    launch: r.launch ? structuredClone(r.launch) : null,
    padCooldown: r.padCooldown,
    terrainSlow: structuredClone(r.terrainSlow),
    sprinting: r.sprinting,
    prevInput: r.prevInput,
  };
}
function restoreMoveState(r: Robot, m: MoveState): void {
  r.pos = [...m.pos] as Vec3;
  r.vel = [...m.vel] as Vec3;
  r.chassisYaw = m.chassisYaw;
  r.upperYaw = m.upperYaw;
  r.aimYaw = m.aimYaw;
  r.aimPitch = m.aimPitch;
  r.grounded = m.grounded;
  r.launch = m.launch ? structuredClone(m.launch) : null;
  r.padCooldown = m.padCooldown;
  r.terrainSlow = structuredClone(m.terrainSlow);
  r.sprinting = m.sprinting;
  r.prevInput = m.prevInput;
}
/**
 * Does the server's (quantised) state for an input match what was predicted for it? Then the
 * prediction is kept as it is: re-simulating from rounded positions would only add noise
 * (a robot sliding along a wall can snag differently over a dozen replayed ticks).
 */
function sameMove(server: Robot, predicted: MoveState): boolean {
  const d = (a: Vec3, b: Vec3): number => Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]));
  return (
    d(server.pos, predicted.pos) < 0.012 &&
    d(server.vel, predicted.vel) < 0.03 &&
    Math.abs(lerpAngle(0, server.chassisYaw - predicted.chassisYaw, 1)) < 0.003 &&
    server.grounded === predicted.grounded &&
    !server.launch === !predicted.launch &&
    server.sprinting === predicted.sprinting
  );
}

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
function lerpAngle(a: number, b: number, t: number): number {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

export class NetDriver implements MatchDriver {
  readonly online = true;
  readonly world: World;
  readonly localId: RobotId;
  readonly client: NetLink;
  /** No prediction or rendering: the player left, snapshots are only kept up to date for the result. */
  headless = false;
  /** The connection closed before the match ended. */
  lost = false;
  lostReason = '';
  /** Issue #26: how the connection closed (null while open, or when this driver dropped it itself: dropConnection). */
  closeCode: number | null = null;
  /** The server sent `end`. */
  ended = false;
  /** Issue #39: what the server paid this pilot account for the match (`reward`, sent with `end`); null for a guest or before it came. */
  private reward: { match: string; summary: Record<string, unknown> } | null = null;
  /** Issue #118: matches whose pay the server said is delayed (`rewardDelayed`). */
  private readonly delayed = new Set<string>();

  /** Issue #39: the server's reward for this match, also when it is still waiting in the inbox; null when none came. */
  serverReward(): { match: string; summary: Record<string, unknown> } | null {
    for (const m of this.inbox) {
      if (m.t === 'reward') this.reward = { match: m.match, summary: m.summary };
      else if (m.t === 'rewardDelayed') this.delayed.add(m.match);
    }
    return this.reward;
  }
  /** Issue #118: whether the server said it could not pay this match yet (also when that is still waiting in the inbox). */
  serverPayDelayed(match: string): boolean {
    this.serverReward();
    return this.delayed.has(match);
  }
  /** Issue #24: the server's latest list of connected pilots and their round trips (robot id -> ms, null before their first), for the scoreboard; undefined until the first. */
  pilotPings: ReadonlyMap<RobotId, number | null> | undefined;
  /** Issue #68: robots whose pilot used a controller in this match (the scoreboard's pad mark), from the same pong. */
  pilotPads: ReadonlySet<RobotId> = new Set();
  /**
   * Issue #25: a bot flies the local robot (the pilot was idle). Nothing is predicted; the robot is
   * drawn from the snapshots like the others. Frames are still sent: meaningful input takes it back.
   */
  autopilot = false;
  readonly stats: NetStats = { snapshots: 0, corrections: 0, maxCorrection: 0, sumCorrection: 0, maxCorrectionStep: 0, replayedMax: 0, kept: 0, unacked: 0, interpUnderruns: 0, rttMs: null, snapGapMaxMs: 0, stalls: [], big: [], fire: { ids: [], server: [0, 0, 0, 0], shown: [0, 0, 0, 0], serverEventsDropped: 0 } };

  private readonly hooks: NetHooks;
  private inbox: ServerMessage[] = [];
  private state: unknown = undefined;
  private frames: Frame[] = [];
  private serverProjectiles: Projectile[] = [];
  private lastTick = 0;
  /** Issue #56: the server tick the other robots were drawn at by the last interpolate() (null before any): every frame sends it. */
  private drawnTick: number | null = null;
  private clockOffset: number | null = null;
  private seq = 0;
  private history: InputFrame[] = [];
  private outgoing: PackedInput[] = [];
  private acc = 0;
  private ack = 0;
  private eventQueue: { tick: number; e: SimEvent }[] = [];
  private immediate: SimEvent[] = [];
  private readonly fire: FirePredictor;
  private offset: Vec3 = [0, 0, 0];
  private prevLocal: RobotPose;
  private curLocal: RobotPose;
  private remotePose = new Map<RobotId, RobotPose>();
  private hideServerProjectiles = new Set<number>();
  /** Remote weapons that fired on the interpolation clock this frame: robot id -> weapon -> beam end. */
  private remoteFiring = new Map<RobotId, Map<number, Vec3 | null>>();
  private lastPing = 0;
  private lastSnapAt: number | null = null;
  /** Milliseconds, monotonic (the page's performance.now(); tests pass their own clock). */
  private readonly now: () => number;
  /** Local ticks predicted since the state of the last applied snapshot. */
  private ahead = 0;
  /** Predicted movement state after each unacknowledged input seq. */
  private predicted = new Map<number, MoveState>();
  /** Server projectile ids fired by the local robot (their ricochet events are predicted). */
  private ownProjectiles = new Set<number>();
  /** Remote Sunbeams: the beam end point of the latest snapshot, robot id * 8 + weapon. */
  private remoteBeamEnd = new Map<number, Vec3>();
  private disposed = false;
  /** release() handed the connection on: dispose() leaves it open. */
  private released = false;
  /** Messages about what comes after the match (lobby, room list, refusals), kept for release(). */
  private afterMatch: ServerMessage[] = [];
  /** The connection closed after the match had ended (no longer a lost match: told to release()). */
  private closedAfterEnd: CloseInfo | null = null;
  /** The callout rules on the mirror world's clock: spam stops here; the server's board decides. */
  private readonly calloutGate = new CalloutBoard();
  /** Issue #23: the latest `loading` from the room. */
  private loadState: LoadProgress | null = null;
  private sentLoaded = false;
  /** The last three round trips (ms), for rttMedianMs. */
  private rttRecent: number[] = [];

  /**
   * `pending`: messages that arrived after `start` while the match was being built (the loading
   * screen read them), handled first, in order.
   */
  constructor(o: { world: World; localId: RobotId; client: NetLink; hooks: NetHooks; seed: number; now?: () => number; pending?: readonly ServerMessage[] }) {
    this.world = o.world;
    this.localId = o.localId;
    this.client = o.client;
    this.hooks = o.hooks;
    this.now = o.now ?? (() => performance.now());
    this.fire = new FirePredictor();
    const me = this.world.getRobot(this.localId)!;
    this.prevLocal = poseOf(me);
    this.curLocal = poseOf(me);
    for (const r of this.world.robots) this.remotePose.set(r.id, poseOf(r));
    const take = (m: ServerMessage): void => {
      // Timed on arrival, not when the next frame reads the inbox.
      if (m.t === 'pong') {
        // A negative probe is a keep-alive (KEEP_ALIVE_PROBE in keepAlive.ts), not a round trip.
        if (m.c >= 0) {
          this.stats.rttMs = Math.max(0, this.now() - m.c);
          this.rttRecent.push(this.stats.rttMs);
          if (this.rttRecent.length > 3) this.rttRecent.shift();
        }
        // Issue #24: every pilot's ping, for the scoreboard.
        if (m.p) this.pilotPings = new Map(m.p);
        // issue #68: robots flown with a controller this match: a match pong (it lists the pilots) without it means none
        if (m.p) this.pilotPads = new Set(m.pad ?? []);
        return;
      }
      if (m.t === 'loading') {
        // Issue #23: the room's word on who has loaded; read by the loading screen (Game).
        const { t: _t, ...p } = m;
        this.loadState = p;
        return;
      }
      if (m.t === 'snap') {
        const at = this.now();
        if (this.lastSnapAt !== null) {
          const gap = at - this.lastSnapAt;
          this.stats.snapGapMaxMs = Math.max(this.stats.snapGapMaxMs, gap);
          if (gap > STALL_MS) {
            this.stats.stalls.push([Math.round(at), Math.round(gap)]);
            if (this.stats.stalls.length > 60) this.stats.stalls.shift();
          }
        }
        this.lastSnapAt = at;
      }
      this.inbox.push(m);
    };
    for (const m of o.pending ?? []) take(m);
    this.client.listen(take);
    this.client.onClose = (info) => {
      if (this.ended) {
        this.closedAfterEnd = info;
        return;
      }
      this.lost = true;
      this.lostReason = info.reason || `code ${info.code}`;
      this.closeCode = info.code;
    };
  }

  /** Issue #26: milliseconds since the last snapshot arrived (the banner's stall clock); null before the first. */
  msSinceSnapshot(): number | null {
    return this.lastSnapAt === null ? null : Math.max(0, this.now() - this.lastSnapAt);
  }

  /** Issue #26: the last stall (NetStats.stalls): how long ago it ended and how long it was (ms); null if none. */
  lastStall(): { endedMsAgo: number; gapMs: number } | null {
    const s = this.stats.stalls[this.stats.stalls.length - 1];
    return s ? { endedMsAgo: Math.max(0, this.now() - s[0]), gapMs: s[1] } : null;
  }

  /** Issue #26: the median of the last three round trips (ms), so one slow ping does not call the connection unstable; null before the first. */
  get rttMedianMs(): number | null {
    const r = [...this.rttRecent].sort((a, b) => a - b);
    return r.length ? r[Math.floor(r.length / 2)]! : null;
  }

  /**
   * Issue #26: give up a connection that has gone silent (the socket is still open but nothing
   * comes): close it and count the match as lost, so the reconnect can begin. No close code.
   */
  dropConnection(reason: string): void {
    if (this.lost || this.ended || this.disposed) return;
    this.lost = true;
    this.lostReason = reason;
    this.closeCode = null;
    this.client.onClose = null;
    this.client.close();
  }

  private get me(): Robot {
    return this.world.getRobot(this.localId)!;
  }

  /** Issue #23: the room's latest word on who has loaded (`loading`), null before the first. */
  get loadProgress(): LoadProgress | null {
    return this.loadState;
  }

  /** Issue #23: tell the room this game's battle view is built (once); the countdown waits for it. */
  sendLoaded(): void {
    if (this.sentLoaded) return;
    this.sentLoaded = true;
    this.client.send({ t: 'loaded' });
  }

  /** The local robot is predicted while it is alive and the player is flying it (not a bot: issue #25). */
  private get predicting(): boolean {
    return !this.headless && !this.autopilot && this.me.alive;
  }

  // ---------------------------------------------------------------- frame

  advance(dt: number, maxSteps: number): void {
    if (this.disposed) return;
    this.processInbox();
    if (!this.headless) {
      this.acc += dt;
      let steps = 0;
      // Catch up after a frame hitch (the server covered the gap with repeated frames and
      // expects one frame per tick); beyond 1 s the time is dropped.
      const cap = 60;
      while (this.acc >= DT && steps < cap) {
        this.localTick();
        this.acc -= DT;
        steps++;
      }
      if (steps === cap) this.acc = Math.min(this.acc, DT);
      this.flushInputs();
    }
    // Keep-alive when headless (no inputs are sent) and the round-trip probe while playing.
    if (this.now() - this.lastPing > PING_INTERVAL_MS) {
      this.lastPing = this.now();
      // Issue #24: with the last round trip, which the server shows on everyone's scoreboard.
      const r = this.stats.rttMs;
      this.client.send(r === null ? { t: 'ping', c: this.lastPing } : { t: 'ping', c: this.lastPing, r: Math.round(r) });
    }
    this.interpolate();
    this.showEvents();
    this.decayOffset(dt);
    this.hooks.afterTick(this.world);
  }

  hold(): void {
    /* online battles never pause */
  }

  get alpha(): number {
    return 0;
  }

  prevPose(id: RobotId): RobotPose {
    return this.curPose(id);
  }

  curPose(id: RobotId): RobotPose {
    if (id === this.localId && this.predicting) {
      const a = Math.min(1, this.acc / DT);
      const p = this.prevLocal;
      const c = this.curLocal;
      return {
        pos: [lerp(p.pos[0], c.pos[0], a) + this.offset[0], lerp(p.pos[1], c.pos[1], a) + this.offset[1], lerp(p.pos[2], c.pos[2], a) + this.offset[2]],
        chassisYaw: lerpAngle(p.chassisYaw, c.chassisYaw, a),
        upperYaw: lerpAngle(p.upperYaw, c.upperYaw, a),
        aimPitch: lerp(p.aimPitch, c.aimPitch, a),
        aimYaw: c.aimYaw,
      };
    }
    return this.remotePose.get(id) ?? poseOf(this.world.getRobot(id)!);
  }

  /** Zero the prediction / correction statistics (automated checks measure one run). */
  resetStats(): void {
    Object.assign(this.stats, { corrections: 0, maxCorrection: 0, sumCorrection: 0, maxCorrectionStep: 0, replayedMax: 0, kept: 0, interpUnderruns: 0, snapGapMaxMs: 0, stalls: [], big: [] });
  }

  /** Estimated current server tick (fractional). */
  serverTickNow(): number {
    if (this.clockOffset === null) return this.lastTick;
    return (this.now() / 1000 - this.clockOffset) / DT;
  }

  // ---------------------------------------------------------------- local prediction

  private localTick(): void {
    const world = this.world;
    const me = this.me;
    // Predict with exactly the frame the server will get (aim and stick rounded by packInput).
    // Issue #56: with the tick the other robots were drawn at (what the crosshair was on, and what
    // the fire prediction's rays hit), so the server rewinds them there for this frame's hitscan shots.
    const view = this.drawnTick === null ? {} : { viewTick: this.drawnTick };
    const packed = packInput({ ...this.hooks.localInput(world), seq: ++this.seq, ...view }, this.hooks.padDriving?.() ?? false);
    const f: InputFrame = unpackInput(packed)!;
    this.history.push(f);
    if (this.history.length > 240) this.history.shift();
    this.outgoing.push(packed);
    this.prevLocal = this.curLocal;
    if (!me.alive || this.autopilot) {
      // Spectating (or a bot flies the robot, issue #25): keep the elevators moving between snapshots.
      world.time += DT;
      tickElevators(world);
      world.drainEvents();
      this.curLocal = poseOf(me);
      // every tick, as the local driver does: sound follows movement between events
      this.hooks.onEvents([]);
      return;
    }
    const can = this.canActNext();
    // Move against the other robots where the server will have them for this input (not where
    // they are drawn, 100 ms back), then put them back for the fire prediction's rays. The
    // server moves every robot against the others' places of the tick before.
    this.placeRemotes('latest', this.ahead);
    this.predictStep(f, can);
    this.placeRemotes('drawn');
    const ev = this.fire.tick(world, me, f, can);
    this.applyFireState();
    // every tick, events or not (as the local driver does): movement sound and footfalls follow
    // the robots between events
    this.hooks.onEvents(ev);
    this.curLocal = poseOf(me);
  }

  /**
   * May the local robot act on the next predicted tick? As World.step, but the countdown is
   * run forward from the last snapshot so movement starts on the same tick as on the server.
   */
  private canActNext(): boolean {
    const w = this.world;
    const me = this.me;
    if (w.mode.canAct(w, me)) return true;
    const s = w.mode.state;
    return me.alive && s.phase === 'countdown' && s.timer - this.ahead * DT <= 1e-6;
  }

  /**
   * Remote robots' colliders at their drawn (interpolated) pose, or where the server will have
   * them `ticks` ticks after the latest snapshot: its position there, carried on along its
   * velocity on the ground plane. The local robot is predicted a round trip ahead of the
   * snapshot; against robots left where the snapshot had them it drove through team mates
   * the server made it bump into (and bumped into ones that had already gone).
   */
  private placeRemotes(which: 'latest' | 'drawn', ticks = 0): void {
    const latest = this.frames[this.frames.length - 1];
    if (!latest) return;
    for (const r of this.world.robots) {
      if (r.id === this.localId || !r.alive) continue;
      const s = which === 'latest' ? latest.robots.get(r.id) : this.remotePose.get(r.id);
      if (!s) continue;
      const v = which === 'latest' ? latest.robots.get(r.id)!.vel : null;
      r.pos = v ? [s.pos[0] + v[0] * ticks * DT, s.pos[1], s.pos[2] + v[2] * ticks * DT] : [s.pos[0], s.pos[1], s.pos[2]];
      this.world.syncRobotColliders(r);
    }
    this.world.physics.step();
  }

  /** One tick of the local robot's movement on the mirror World (same code as World.step). */
  private predictStep(f: InputFrame, can: boolean): void {
    const world = this.world;
    const me = this.me;
    const inp = can ? f : { ...emptyInput(f.seq), aimYaw: f.aimYaw, aimPitch: f.aimPitch };
    this.ahead++;
    world.time += DT;
    stepRobotMovement(me, inp, DT, world);
    tickElevators(world);
    world.syncRobotColliders(me);
    world.physics.step();
    me.prevInput = inp;
    world.drainEvents(); // the server reports pad launches etc.; nothing local to show
    this.predicted.set(f.seq, moveStateOf(me));
  }

  private flushInputs(): void {
    // At most 10 frames per message (server limit).
    // issue #56: `k`, the newest snapshot tick here, lets the server time the round trip itself
    while (this.outgoing.length) this.client.send({ t: 'in', f: this.outgoing.splice(0, 10), k: this.lastTick });
  }

  /** The predicted weapon state over the server's (one round trip old) view of it. */
  private applyFireState(): void {
    const me = this.me;
    for (let i = 0; i < me.weapons.length; i++) {
      const w = me.weapons[i]!;
      const p = this.fire.state(i);
      if (!p) continue;
      w.firing = p.firing;
      w.beamEnd = p.beamEnd ? ([...p.beamEnd] as Vec3) : null;
      w.beamOn = p.beamOn;
      w.spin = p.spin;
      w.burstLeft = p.burstLeft;
      w.bloom = p.bloom; // the crosshair ticks show the predicted cone (issue #144)
      w.bloomRest = p.bloomRest;
      w.cooldown = p.cooldown;
      w.muzzle = 0;
    }
  }

  // ---------------------------------------------------------------- server messages

  private processInbox(): void {
    if (!this.inbox.length) return;
    const msgs = this.inbox.splice(0);
    let snapped = false;
    for (const m of msgs) {
      switch (m.t) {
        case 'snap':
          this.onSnapshotData(m.k, m.a, m.d, m.ev);
          snapped = true;
          break;
        case 'end':
          this.ended = true;
          break;
        case 'reward':
          this.reward = { match: m.match, summary: m.summary };
          break;
        case 'rewardDelayed':
          this.delayed.add(m.match);
          break;
        case 'chat':
          this.hooks.onChat(m.from, m.team, m.teamOnly, m.text);
          break;
        case 'callout':
          this.hooks.onCallout(m.c);
          break;
        case 'sys':
          this.hooks.onSystem(m.text);
          break;
        case 'autopilot':
          this.autopilot = m.on;
          break;
        case 'denied':
          // A refusal mid-battle (issue #38: a report over the limit) is said in the feed; after the
          // match it is kept for the lobby (issue #20).
          if (this.ended) this.afterMatch.push(m);
          else this.hooks.onSystem(m.message);
          break;
        case 'error':
          this.hooks.onSystem(m.message);
          if (this.ended) this.afterMatch.push(m);
          break;
        default:
          if (this.ended && isAfterMatch(m)) this.afterMatch.push(m);
          break;
      }
    }
    if (snapped && this.state !== undefined) this.applyLatest();
  }

  /** Patch the state and buffer poses / events (cheap; done for every snapshot). */
  private onSnapshotData(tick: number, ack: number, d: Parameters<typeof applyPatch>[1], ev: TickEvents[]): void {
    // A delta needs the full state first (always the first snapshot; the stream is in order).
    if (this.state === undefined && !(d && typeof d === 'object' && !Array.isArray(d) && 's' in d)) return;
    this.state = applyPatch(this.state, d);
    this.ack = ack;
    this.lastTick = tick;
    this.stats.snapshots++;
    const now = this.now() / 1000;
    const sample = now - tick * DT;
    if (this.clockOffset === null || sample < this.clockOffset) this.clockOffset = sample;
    else this.clockOffset += (sample - this.clockOffset) * 0.02;
    const s = this.state as WorldSnapshot;
    const robots = new Map<RobotId, PoseSample>();
    for (const r of s.robots) {
      // Issue #40: an enemy hidden under Veil (sim/netView.ts) has no pose to draw: none is
      // buffered, so it is never drawn on its way up from the parking spot under the map.
      if (r.hidden) continue;
      robots.set(r.id, { pos: r.pos, vel: r.vel, chassisYaw: r.chassisYaw, upperYaw: r.upperYaw, aimYaw: r.aimYaw, aimPitch: r.aimPitch });
    }
    this.frames.push({ tick, robots });
    while (this.frames.length > 40) this.frames.shift();
    for (const [t, list] of ev) {
      // Cluster bomblets are spawned before their split is reported in the same tick.
      let bomblets: Set<number> | null = null;
      for (const raw of list) {
        const e = raw as SimEvent;
        if (e.type === 'clusterSplit') for (const id of e.bomblets) (bomblets ??= new Set()).add(id);
      }
      for (const raw of list) {
        const e = raw as SimEvent;
        if (e.type === 'projectileSpawned' && e.robotId === this.localId && !bomblets?.has(e.projectileId)) {
          this.ownProjectiles.add(e.projectileId);
          if (this.ownProjectiles.size > 512) this.ownProjectiles.delete(this.ownProjectiles.values().next().value!);
        }
        if (this.isPredictedFire(e, bomblets)) {
          this.stats.fire.serverEventsDropped++;
          continue;
        }
        if (this.aboutMe(e)) this.immediate.push(e);
        else this.eventQueue.push({ tick: t, e });
      }
    }
  }

  /** Apply the newest state to the mirror World and reconcile the local robot. */
  private applyLatest(): void {
    const world = this.world;
    const me = this.me;
    const wasPredicting = this.predicting;
    const before: Vec3 = [...me.pos] as Vec3;
    const now = wasPredicting ? moveStateOf(me) : null;
    world.applySnapshot(this.state as WorldSnapshot);
    this.ahead = 0;
    this.serverProjectiles = world.projectiles;
    this.remoteBeamEnd.clear();
    for (const r of world.robots) {
      if (r.id === this.localId) continue;
      r.weapons.forEach((w, i) => w.beamOn && w.beamEnd && this.remoteBeamEnd.set(r.id * 8 + i, [...w.beamEnd] as Vec3));
    }
    const fs = this.stats.fire;
    for (let i = 0; i < 4; i++) {
      fs.ids[i] = me.weaponStats(i)?.barrel.id ?? '';
      fs.server[i] = me.weapons[i]?.shotsFired ?? 0;
    }
    this.hideServerProjectiles = this.fire.reconcile(this.serverProjectiles, this.localId, this.ack);
    for (let i = 0; i < 4; i++) fs.shown[i] = this.fire.rounds[i]! - this.fire.unacked(i);
    // Inputs the server has applied are confirmed; replay the rest on top of its state.
    this.history = this.history.filter((f) => f.seq > this.ack);
    this.stats.unacked = this.history.length;
    if (!this.predicting) {
      this.predicted.clear();
      this.fire.reset();
      this.offset = [0, 0, 0];
      return;
    }
    // the predicted cones restart from the server's and run forward over the unapplied inputs (issue #143)
    this.fire.resyncBloom(me, this.history.map((f) => f.seq));
    for (const k of this.predicted.keys()) if (k < this.ack) this.predicted.delete(k);
    const atAck = this.predicted.get(this.ack);
    let replayed = 0;
    if (now && atAck && sameMove(me, atAck)) {
      // The server agrees with the prediction for its last input: keep the local state
      // (unrounded); only the elevators are run forward to the present, as a replay would.
      this.stats.kept++;
      for (let k = 0; k < this.history.length; k++) {
        world.time += DT;
        tickElevators(world);
      }
      restoreMoveState(me, now);
      world.syncRobotColliders(me);
      world.physics.step();
      world.drainEvents();
      this.ahead = this.history.length;
    } else {
      // The physics scene first has to match the snapshot (the character controller queries
      // it): every robot's colliders where the server has them.
      for (const r of world.robots) world.syncRobotColliders(r);
      world.physics.step();
      for (const f of this.history) {
        this.placeRemotes('latest', this.ahead);
        this.predictStep(f, this.canActNext());
        replayed++;
      }
      // (the mirror keeps the other robots where the snapshot has them)
      this.placeRemotes('latest');
    }
    this.stats.replayedMax = Math.max(this.stats.replayedMax, replayed);
    // Local fire state over the server's (lagging) view: firing flags, ammo and energy.
    this.applyFireState();
    for (let i = 0; i < me.weapons.length; i++) {
      const w = me.weapons[i]!;
      if (me.weaponStats(i)?.maxAmmo) w.ammo = Math.max(0, w.ammo - this.fire.unacked(i));
    }
    me.energy = Math.max(0, me.energy - this.fire.unackedEnergy());
    const after: Vec3 = [...me.pos] as Vec3;
    if (!wasPredicting) {
      this.prevLocal = poseOf(me);
      this.curLocal = poseOf(me);
      return;
    }
    const err: Vec3 = [before[0] - after[0], before[1] - after[1], before[2] - after[2]];
    const len = Math.hypot(err[0], err[1], err[2]);
    this.stats.corrections++;
    this.stats.sumCorrection += len;
    this.stats.maxCorrection = Math.max(this.stats.maxCorrection, len);
    if (len > 0.05) {
      let near = Infinity;
      for (const r of world.robots) if (r.id !== this.localId && r.alive) near = Math.min(near, Math.hypot(r.pos[0] - after[0], r.pos[2] - after[2]));
      this.stats.big.push([Math.round(this.now()), +len.toFixed(3), replayed, +Math.min(near, 999).toFixed(2)]);
      if (this.stats.big.length > 60) this.stats.big.shift();
    }
    const cur = poseOf(me);
    if (len > SNAP_DISTANCE) {
      this.offset = [0, 0, 0];
      this.prevLocal = cur;
      this.curLocal = cur;
      return;
    }
    // Keep what is on screen continuous: shift the tick poses, absorb the error in the offset.
    this.prevLocal = { ...this.prevLocal, pos: [this.prevLocal.pos[0] - err[0], this.prevLocal.pos[1] - err[1], this.prevLocal.pos[2] - err[2]] };
    this.curLocal = { ...cur, aimYaw: cur.aimYaw };
    this.offset = [this.offset[0] + err[0], this.offset[1] + err[1], this.offset[2] + err[2]];
  }

  private decayOffset(dt: number): void {
    const k = Math.pow(0.5, dt / CORRECTION_HALF_LIFE);
    const o = this.offset;
    const n: Vec3 = [o[0] * k, o[1] * k, o[2] * k];
    if (Math.hypot(n[0], n[1], n[2]) < 0.002) n[0] = n[1] = n[2] = 0;
    const step = Math.hypot(o[0] - n[0], o[1] - n[1], o[2] - n[2]);
    this.stats.maxCorrectionStep = Math.max(this.stats.maxCorrectionStep, step);
    this.offset = n;
  }

  /**
   * The server's own fire events for what the client already showed: the local robot's
   * tracers, cone ticks, projectile launches (not cluster bomblets), lob launches, beam
   * start / stop and its projectiles' ricochets. Chain jumps, splits, explosions and damage
   * are the server's and always shown.
   */
  private isPredictedFire(e: SimEvent, bomblets: Set<number> | null): boolean {
    if (!this.predicting) return false;
    const id = this.localId;
    switch (e.type) {
      case 'shot':
      case 'coneShot':
        return e.robotId === id && e.weapon !== null;
      case 'beamStart':
      case 'beamStop':
      case 'lobLaunch':
        return e.robotId === id;
      case 'projectileSpawned':
        return e.robotId === id && isBarrelId(e.weaponId) && !bomblets?.has(e.projectileId);
      case 'ricochet':
        return this.ownProjectiles.has(e.projectileId);
      default:
        return false;
    }
  }

  private aboutMe(e: SimEvent): boolean {
    const id = this.localId;
    const o = e as unknown as Record<string, unknown>;
    return o.robotId === id || o.targetId === id || o.sourceId === id || o.killerId === id;
  }

  // ---------------------------------------------------------------- remote robots + events

  private interpolate(): void {
    const world = this.world;
    const renderTick = this.serverTickNow() - VIEW_INTERP_TICKS;
    const fr = this.frames;
    if (!fr.length) return;
    let a = fr[0]!;
    let b = fr[fr.length - 1]!;
    if (renderTick >= b.tick) {
      a = b;
      if (renderTick > b.tick + 1) this.stats.interpUnderruns++;
    } else if (renderTick <= a.tick) {
      b = a;
    } else {
      for (let i = fr.length - 1; i > 0; i--) {
        if (fr[i - 1]!.tick <= renderTick) {
          a = fr[i - 1]!;
          b = fr[i]!;
          break;
        }
      }
    }
    const t = b.tick > a.tick ? Math.max(0, Math.min(1, (renderTick - a.tick) / (b.tick - a.tick))) : 0;
    // issue #56: the tick the robots are really drawn at (the clock, held to the snapshots there are)
    this.drawnTick = a.tick + (b.tick - a.tick) * t;
    for (const r of world.robots) {
      if (r.id === this.localId && this.predicting) continue;
      // Not in the later sample: hidden there (issue #40). It keeps the state the latest snapshot
      // gave it and has no drawn pose, so placeRemotes leaves its collider parked with it, not
      // where it was last seen. Not in the earlier sample only: just revealed: the later one.
      const pb = b.robots.get(r.id);
      if (!pb) {
        this.remotePose.delete(r.id);
        continue;
      }
      const pa = a.robots.get(r.id) ?? pb;
      r.pos = [lerp(pa.pos[0], pb.pos[0], t), lerp(pa.pos[1], pb.pos[1], t), lerp(pa.pos[2], pb.pos[2], t)];
      r.vel = [...pb.vel] as Vec3;
      r.chassisYaw = lerpAngle(pa.chassisYaw, pb.chassisYaw, t);
      r.upperYaw = lerpAngle(pa.upperYaw, pb.upperYaw, t);
      r.aimYaw = lerpAngle(pa.aimYaw, pb.aimYaw, t);
      r.aimPitch = lerp(pa.aimPitch, pb.aimPitch, t);
      world.syncRobotColliders(r);
      this.remotePose.set(r.id, poseOf(r));
      r.weapons.forEach((w, i) => {
        w.firing = false;
        // Sunbeam: on / off and the end point come with the snapshots (beamOn / beamEnd).
        w.beamEnd = w.beamOn ? (this.remoteBeamEnd.get(r.id * 8 + i) ?? null) : null;
      });
    }
    // Projectiles on the same delayed clock (hidden until they would have been fired);
    // the local robot's own shots are its predictions (FirePredictor).
    const back = (renderTick - this.lastTick) * DT;
    const list: Projectile[] = [];
    for (const p of this.serverProjectiles) {
      if (this.hideServerProjectiles.has(p.id)) continue;
      const own = p.ownerId === this.localId && this.predicting;
      const dt = own ? (this.serverTickNow() - this.lastTick) * DT : back;
      if (p.age + dt < 0) continue;
      list.push({ ...p, pos: [p.pos[0] + p.vel[0] * dt, p.pos[1] + p.vel[1] * dt - 0.5 * p.gravity * dt * dt, p.pos[2] + p.vel[2] * dt] });
    }
    if (this.predicting) list.push(...this.fire.visibleProjectiles());
    world.projectiles = list;
  }

  private showEvents(): void {
    const out: SimEvent[] = this.immediate.splice(0);
    const renderTick = this.serverTickNow() - VIEW_INTERP_TICKS;
    // Fire visuals on the interpolation clock; anything older than 0.5 s is shown regardless.
    let n = 0;
    while (n < this.eventQueue.length && (this.eventQueue[n]!.tick <= renderTick || this.eventQueue[n]!.tick < this.lastTick - 30)) n++;
    for (const q of this.eventQueue.splice(0, n)) {
      out.push(q.e);
      const e = q.e;
      if ((e.type === 'shot' || e.type === 'coneShot') && e.weapon !== null) this.markRemoteFiring(e.robotId, e.weapon, e.type === 'coneShot' ? e.to : null);
    }
    for (const [id, ws] of this.remoteFiring) {
      const r = this.world.getRobot(id);
      if (!r || (id === this.localId && this.predicting)) continue;
      for (const [i, end] of ws) {
        const w = r.weapons[i];
        if (!w) continue;
        w.firing = true;
        if (end) w.beamEnd = end;
      }
    }
    this.remoteFiring.clear();
    if (out.length) this.hooks.onEvents(out);
  }

  private markRemoteFiring(id: RobotId, weapon: number, end: Vec3 | null): void {
    let m = this.remoteFiring.get(id);
    if (!m) this.remoteFiring.set(id, (m = new Map()));
    m.set(weapon, end);
  }

  // ---------------------------------------------------------------- lifecycle

  /** The player left the battle: a bot flies the robot on the server; keep the result coming. */
  goHeadless(): void {
    this.headless = true;
    this.client.send({ t: 'leave' });
    this.fire.reset();
  }

  /** Ask the server to show a callout to the team; the same rules apply here first, so a refused one is never sent. */
  callout(t: CalloutTarget): void {
    const me = this.me;
    if (this.headless || this.disposed) return;
    // the mirror's clock is the server's sim clock (one trip behind), so both boards count alike
    if (!this.calloutGate.place(calloutRequest(me, t), this.world.time)) return;
    const cm = (v: number): number => Math.round(v * 100) / 100; // centimetres keep the message short
    this.client.send({ t: 'callout', kind: t.kind, pos: [cm(t.pos[0]), cm(t.pos[1]), cm(t.pos[2])], target: t.targetId });
  }

  sendChat(text: string, team: boolean): void {
    this.client.send({ t: 'chat', text, team });
  }

  /** Report a pilot in this match (issue #38); the server answers with a `sys` line. */
  sendReport(pilot: string, reason: ReportReason): void {
    this.client.send({ t: 'report', pilot, reason });
  }

  /**
   * The match is over (the server sent `end`): stop driving and hand the connection on instead of
   * closing it (issue #20). Returns the messages about what comes next that arrived meanwhile,
   * and how the connection closed if it already has. Null (nothing to hand on) when the match did
   * not end normally or the driver is gone.
   */
  release(): MatchHandBack | null {
    if (this.disposed || !this.ended || this.lost) return null;
    // Still in the inbox: all came after `end` (processed with the snapshots before it).
    this.serverReward();
    for (const m of this.inbox.splice(0)) if (isAfterMatch(m)) this.afterMatch.push(m);
    this.disposed = true;
    this.released = true;
    this.client.onClose = null;
    return { pending: this.afterMatch.splice(0), closed: this.closedAfterEnd };
  }

  dispose(): void {
    this.disposed = true;
    if (!this.released) this.client.close();
  }
}
