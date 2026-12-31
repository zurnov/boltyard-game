// Battle HUD (§2.11), drawn in our own style (hud.css + inline SVG icons):
//  top centre   mode, timer, per team crest / alive "4/5" / pips / kills / objective icons,
//               objective banner beneath (green own, red enemy, amber neutral)
//  top left     name + level, durability (red) and energy (blue) bars, speed gauge,
//               active buffs, kill feed and system lines
//  top right    map name, circular radar (teammates always; enemies while Ping is active or
//               within 15 m; above/below arrows; objectives), under it the named area the
//               followed robot is in (issue #97)
//  edges        one card per weapon on its side: icon, key, durability, ammo column (yellow)
//               or energy mark (blue), OFF / LOST / EMPTY states
//  bottom       device Q / E (cooldown sweep, energy cost), robot diagram with per-module %
//               (2 or 4 arms) and the jury-rig timer; spectator bar after death
//  centre       ONE crosshair (all guns converge on it, §2.4) with a small left / right tick
//               per weapon side (dim = that side's line of fire is blocked or out of range,
//               red = dry, hidden = no gun on that side), hit markers,
//               floating damage numbers, nameplates, objective markers (pinned to the screen
//               edge when off-screen), countdown, big banners, reversed-controls / ammo
//               warnings, low-durability vignette, damage direction arcs, scoreboard (Tab).
// Everything reads sim state generically (mode objectives included) so new modes need no
// HUD code; King of the Yard adds its points meters, standing chip and on-point cue (holdView.ts). Public entry points used by Game: constructor, update(frame, dt), showBanner,
// pushKill, hitMarker, dispose; plus handleEvents(events, localId) for richer feedback.

import type * as THREE from 'three';
import { getDevice } from '../../../shared/catalog';
import { JURY_RIG_TIME } from '../../../shared/constants';
import { areaAt } from '../../../shared/maps/areas';
import { mapRangeScale } from '../../../shared/maps/types';
import { CAMERA_BOOM } from '../../../shared/robotLayout';
import type { ModuleSlot, RobotId, Team, Vec3, WeaponSide } from '../../../shared/types';
import { MAX_WEAPONS, weaponSide, weaponSlot } from '../../../shared/types';
import type { SimEvent } from '../../../sim/events';
import type { Objective } from '../../../sim/modes';
import { aliveCounts } from '../../../sim/modes';
import type { Robot } from '../../../sim/Robot';
import { MASK_MAP_ONLY } from '../../../sim/physics';
import { radarContacts } from '../../../sim/status';
import type { World } from '../../../sim/World';
import { hudScaleFor, uiSizeSetting } from '../scale';
import { killFeedArea } from './areaText';
import { CalloutLayer } from './CalloutLayer';
import { HEIGHT_ARROW } from './radar';
import { SoundCueLayer } from './SoundCueLayer';
import { holdView, modeIntro, modeMessageTone, type HoldView } from './holdView';
import { familyIcon, icon } from './icons';
import { boardModel, type BoardOnline } from './scoreboard';
import { boardView, type BoardPilots, type BoardView } from './boardView';
import { drawBoard } from './boardDom';
import { prompts } from '../../promptHub';
import { degToPx, sidePatternDeg, sideSpreadDeg } from './spreadGap';
import './hud.css';

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, parent?: HTMLElement, html?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.className = cls;
  if (html !== undefined) e.innerHTML = html;
  parent?.appendChild(e);
  return e;
}

function fmtTime(s: number): string {
  const t = Math.max(0, Math.ceil(s));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
}

/** Green → yellow → red by fraction. */
export function hpColor(f: number): string {
  const x = Math.max(0, Math.min(1, f));
  return x > 0.5 ? `hsl(${Math.round(52 + (x - 0.5) * 2 * 50)}, 78%, 52%)` : `hsl(${Math.round(4 + x * 2 * 48)}, 84%, 54%)`;
}

function setText(e: HTMLElement, t: string): void {
  if (e.textContent !== t) e.textContent = t;
}
function setHtml(e: HTMLElement, h: string): void {
  if ((e as HTMLElement & { __h?: string }).__h !== h) {
    e.innerHTML = h;
    (e as HTMLElement & { __h?: string }).__h = h;
  }
}
function setVar(e: HTMLElement, k: string, v: string): void {
  if (e.style.getPropertyValue(k) !== v) e.style.setProperty(k, v);
}

export interface ScreenPoint {
  x: number;
  y: number;
}

export interface HudFrame {
  world: World;
  robot: Robot | null;
  spectating: Robot | null;
  /** Line-of-fire state per weapon side for the crosshair's side ticks (null = no gun there). */
  aimSides: Record<WeaponSide, { blocked: boolean; outOfRange: boolean; impact?: Vec3 | null } | null>;
  modeName: string;
  mapName: string;
  scoreboard: boolean;
  autoplay: boolean;
  pointerLocked: boolean;
  /** Optional: the render camera, for nameplates, damage numbers and objective markers. */
  camera?: THREE.Camera;
  /** Optional: floating damage numbers setting (default on). */
  damageNumbers?: boolean;
  /** Optional: the local player's level (shown next to the name). */
  playerLevel?: number;
  /** Optional, online: what the scoreboard shows of the battle — verified pilots (#31), pings, BOT marks and the room (#24). */
  board?: BoardOnline;
}

/** Resting distance (px) of a side tick's inner edge from the crosshair centre (hud.css .xs-l / .xs-r); the tick moves out only past it. */
const XS_REST_GAP = 20;

const DIAGRAM: { slot: ModuleSlot; cls: string; label: string }[] = [
  { slot: 'head', cls: 'm-head', label: 'HEAD' },
  { slot: 'body', cls: 'm-body', label: 'BODY' },
  { slot: 'chassis', cls: 'm-chas', label: 'CHASSIS' },
  { slot: 'weapon0', cls: 'm-w0', label: 'L1' },
  { slot: 'weapon1', cls: 'm-w1', label: 'R1' },
  { slot: 'weapon2', cls: 'm-w2', label: 'L2' },
  { slot: 'weapon3', cls: 'm-w3', label: 'R2' },
];

const FAMILY_COLOR: Record<string, string> = {
  rapid: '#ffd257', pellets: '#ffb03a', precision: '#a8f0ff', projectile: '#ffcf7a', aoe: '#ff8a3c', cone: '#ff7a3c', penetrating: '#c79bff', energy: '#7fd6ff',
  // Stage 7
  ricochet: '#ffc27a', burst: '#ffe27a', chain: '#86d4ff', lobshell: '#ff9a4a', spinup: '#ffb44a', beam: '#ffb35a', cluster: '#ffb05a',
};
const DEVICE_COLOR: Record<string, string> = {
  mine: '#ffb22e', drainmine: '#5ac8ff', tarmine: '#b48cff', pal: '#ffd257', torch: '#ff8a3c', lob: '#ff6a55', bulkhead: '#7dffa6', ping: '#7ff0c0', veil: '#c9c4ff',
};
const DEVICE_ICON: Record<string, string> = { mine: 'mine', drainmine: 'drainmine', tarmine: 'tarmine', pal: 'pal', torch: 'torch', lob: 'lob', bulkhead: 'bulkhead', ping: 'ping', veil: 'veil' };
const OBJ_ICON: Record<string, string> = { hold: 'target', battery: 'battery', bomb: 'bomb', bombTarget: 'target', target: 'target', base: 'base', flag: 'base', stand: 'base' };
/** Issue #81: a nameplate title's characters, as a share of a name character's width (the title is set smaller). */
const TITLE_CHAR_WIDTH = 0.8;

interface DmgNum { el: HTMLDivElement; pos: Vec3; t: number; amount: number; target: RobotId; dx: number; active: boolean; kind: string }
interface FeedRow { el: HTMLDivElement; t: number }
interface WeaponEls {
  box: HTMLDivElement;
  cnt: HTMLDivElement;
  ammo: HTMLElement;
  dur: HTMLElement;
  name: HTMLDivElement;
  tag: HTMLDivElement;
  lastAmmo: number;
  /** Stage 7 extras: Churn spin meter, Stitch burst pips, Sunbeam drain readout. */
  spin?: HTMLElement;
  pips?: HTMLElement[];
  sig?: string;
}
interface DeviceEls { box: HTMLDivElement; cd: HTMLDivElement; t: HTMLDivElement; e: HTMLDivElement; wasReady: boolean }

declare global {
  interface Window {
    __hud?: Hud;
  }
}

export class Hud {
  readonly root: HTMLDivElement;
  private now = 0;
  private scale = 1;
  // centre
  private hm: HTMLDivElement;
  private xs: Record<WeaponSide, HTMLDivElement>;
  /** Where a side's shots really land when they cannot reach the crosshair point (§2.4). */
  private xm: Record<WeaponSide, HTMLDivElement>;
  /** Issue #144: a pattern weapon's pellet points round the crosshair, per side. */
  private xp: Record<WeaponSide, HTMLDivElement>;
  // top centre
  private teams: Record<'l' | 'r', { box: HTMLDivElement; crest: HTMLDivElement; alive: HTMLDivElement; pips: HTMLDivElement; kills: HTMLDivElement; obj: HTMLDivElement; you: HTMLDivElement }>;
  private clock: HTMLDivElement;
  private clockMode: HTMLDivElement;
  private clockTime: HTMLDivElement;
  private ban: HTMLDivElement;
  private banUntil = 0;
  // top left
  private pcLvl: HTMLDivElement;
  private pcName: HTMLDivElement;
  private durFill: HTMLElement;
  private durGhost: HTMLElement;
  private durTxt: HTMLElement;
  private enBar: HTMLDivElement;
  private enFill: HTMLElement;
  private enTxt: HTMLElement;
  private gauge: HTMLDivElement;
  private gaugeArc: SVGPathElement;
  private gaugeNeedle: SVGLineElement;
  private spd: HTMLDivElement;
  private buffs: HTMLDivElement;
  private feed: HTMLDivElement;
  private feedRows: FeedRow[] = [];
  // top right
  private mapName: HTMLDivElement;
  private radar: HTMLCanvasElement;
  private radarCtx: CanvasRenderingContext2D | null;
  private radarPing: HTMLDivElement;
  /** Issue #97: the area the followed robot is in (MapDef.areas); the last one it was in while it is in none. */
  private areaName: HTMLDivElement;
  // edges
  private wcols: Record<WeaponSide, HTMLDivElement>;
  private weaponEls: WeaponEls[] = [];
  // bottom
  private devEls: DeviceEls[] = [];
  private diag: HTMLDivElement;
  private dg: HTMLDivElement;
  private mods: Record<ModuleSlot, HTMLDivElement>;
  private modHp: Partial<Record<ModuleSlot, number>> = {};
  private rig: HTMLDivElement;
  private rigFill: HTMLElement;
  private rigTxt: HTMLElement;
  private spec: HTMLDivElement;
  private specWho: HTMLDivElement;
  // overlays
  private warns: HTMLDivElement;
  private big: HTMLDivElement;
  private bigMain: HTMLDivElement;
  private bigSub: HTMLDivElement;
  /** The big banner's sub line as given, with its prompt tokens. */
  private bigSubRaw = '';
  private readonly offPrompts = prompts.onChange(() => {
    if (this.bigSubRaw) this.bigSub.textContent = prompts.text(this.bigSubRaw);
  });
  private bigUntil = 0;
  private cdNum: HTMLDivElement;
  private cdCap: HTMLDivElement;
  private lastCount = -1;
  private hint: HTMLDivElement;
  private vigLow: HTMLDivElement;
  private vigHit: HTMLDivElement;
  private vigDir: HTMLDivElement;
  private board: HTMLDivElement;
  private hold: HTMLDivElement;
  /** King of the Yard: points meters, standing chip, alert, time-out rule; the on-point cue; the countdown intro. */
  private hk: { box: HTMLDivElement; mine: HTMLDivElement; theirs: HTMLDivElement; mineFill: HTMLElement; theirsFill: HTMLElement; mineN: HTMLElement; theirsN: HTMLElement; chip: HTMLDivElement; st: HTMLElement; cnt: HTMLElement; alert: HTMLDivElement; rule: HTMLDivElement; you: HTMLDivElement; intro: HTMLDivElement };
  private holdV: HoldView | null = null;
  private wl: HTMLDivElement;
  /** Team callouts (middle-click pings): world markers and radar marks. */
  readonly callouts: CalloutLayer;
  private dmgNums: DmgNum[] = [];
  private nameplates = new Map<RobotId, { el: HTMLDivElement; bar: HTMLElement }>();
  private los = new Map<RobotId, { t: number; vis: boolean }>();
  private lastHurt = new Map<RobotId, number>();
  private objMarks = new Map<string, HTMLDivElement>();
  private builtFor = -1;
  private builtArms = -1;
  private localId: RobotId = -1;
  private outOfAmmoUntil = 0;
  private forceBoard = false;
  private lastFrame: HudFrame | null = null;
  private onResize = (): void => this.layout();

  constructor(parent: HTMLElement) {
    this.root = el('div', 'hud', parent);
    window.__hud = this;
    const R = this.root;
    this.vigLow = el('div', 'vig-low', R);
    this.vigHit = el('div', 'vig-hit', R);
    this.vigDir = el('div', 'vig-dir', R);
    this.wl = el('div', 'wl', R);
    this.callouts = new CalloutLayer(this.wl, (cam, p) => this.project(cam, p));

    // centre
    const cc = el('div', 'hz-cc', R);
    cc.style.position = 'absolute';
    el('div', 'xh', cc);
    el('div', 'xh-dot', cc);
    this.hm = el('div', 'hm', cc, '<i></i><i></i><i></i><i></i>');
    this.xs = { L: el('div', 'xs xs-l', cc), R: el('div', 'xs xs-r', cc) };
    this.xm = { L: el('div', 'xm xm-l', cc), R: el('div', 'xm xm-r', cc) };
    this.xp = { L: el('div', 'xp xp-l', cc), R: el('div', 'xp xp-r', cc) };

    // top centre
    const tc = el('div', 'hz hz-tc', R);
    const score = el('div', 'score', tc);
    const team = (side: 'l' | 'r') => {
      const box = el('div', `team team-${side}`, score);
      const crest = el('div', 'team-crest', box);
      const mid = el('div', 'team-mid', box);
      const alive = el('div', 'team-alive', mid);
      const pips = el('div', 'team-pips', mid);
      const kills = el('div', 'team-kills', box);
      const obj = el('div', 'team-obj', box);
      const you = el('div', 'team-you', box, 'YOUR TEAM');
      return { box, crest, alive, pips, kills, obj, you };
    };
    const l = team('l');
    this.clock = el('div', 'clock', score);
    this.clockMode = el('div', 'clock-mode', this.clock);
    this.clockTime = el('div', 'clock-time', this.clock, '5:00');
    const r = team('r');
    score.appendChild(r.box);
    this.teams = { l, r };
    // King of the Yard: both teams' points out of the goal, the point's standing between them
    const hkBox = el('div', 'hk', tc);
    const meter = (cls: string): [HTMLDivElement, HTMLElement, HTMLElement] => {
      const m = el('div', `hk-m ${cls}`, hkBox);
      const fill = el('i', 'hk-fill', m);
      const n = el('span', 'hk-n', m);
      return [m, fill, n];
    };
    const [mine, mineFill, mineN] = meter('hk-mine');
    const chip = el('div', 'hk-chip', hkBox);
    const st = el('b', 'hk-st', chip);
    const cnt = el('span', 'hk-c', chip);
    const [theirs, theirsFill, theirsN] = meter('hk-theirs');
    hkBox.appendChild(theirs);
    const hkAlert = el('div', 'hk-alert', tc);
    const hkRule = el('div', 'hk-rule', tc);
    this.ban = el('div', 'ban', tc);

    // top left
    const tl = el('div', 'hz hz-tl', R);
    const pc = el('div', 'hp pc', tl);
    const nm = el('div', 'pc-name', pc);
    this.pcLvl = el('div', 'pc-lvl', nm, '1');
    this.pcName = el('div', 'pc-nm', nm);
    this.gauge = el('div', 'pc-gauge', pc);
    this.gauge.innerHTML = `<svg viewBox="0 0 66 66"><path d="M10 50 A27 27 0 1 1 56 50" fill="none" stroke="rgba(0,0,0,0.55)" stroke-width="8" stroke-linecap="round"/><path class="ga" d="M10 50 A27 27 0 1 1 56 50" fill="none" stroke="#ffd257" stroke-width="5" stroke-linecap="round" pathLength="100" stroke-dasharray="0 100"/><line class="gn" x1="33" y1="38" x2="33" y2="18" stroke="#fff4dc" stroke-width="3" stroke-linecap="round"/><circle cx="33" cy="38" r="4" fill="#fff4dc" stroke="#1a1410" stroke-width="2"/></svg>`;
    this.gaugeArc = this.gauge.querySelector('.ga')!;
    this.gaugeNeedle = this.gauge.querySelector('.gn')!;
    this.spd = el('div', 'pc-spd', this.gauge, '0<small>M/S</small>');
    const dur = el('div', 'hbar hbar-dur', pc);
    this.durGhost = el('i', 'hbar-ghost', dur);
    this.durFill = el('i', 'hbar-fill', dur);
    el('i', 'hbar-ticks', dur);
    this.durTxt = el('span', 'hbar-txt', dur);
    this.enBar = el('div', 'hbar hbar-en', pc);
    this.enFill = el('i', 'hbar-fill', this.enBar);
    el('i', 'hbar-ticks', this.enBar);
    this.enTxt = el('span', 'hbar-txt', this.enBar);
    this.buffs = el('div', 'buffs', tl);
    this.feed = el('div', 'feed', tl);

    // top right
    const tr = el('div', 'hz hz-tr', R);
    this.mapName = el('div', 'map-name', tr);
    const rad = el('div', 'radar', tr);
    this.radar = el('canvas', '', rad);
    this.radar.width = this.radar.height = 312;
    this.radarCtx = this.radar.getContext('2d');
    this.radarPing = el('div', 'radar-ping', rad);
    this.areaName = el('div', 'area-name', tr);

    // edges
    this.wcols = { L: el('div', 'wcol', el('div', 'hz hz-ml', R)), R: el('div', 'wcol', el('div', 'hz hz-mr', R)) };

    // bottom
    const bc = el('div', 'hz hz-bc', R);
    // issue #64: the device, weapon and spectator keys are live prompts (promptHub.ts): they
    // follow the bindings and flip to pad glyphs while the pad is in use
    const dev = (k: 'device1' | 'device2'): DeviceEls => {
      const box = el('div', 'dev none', bc);
      const holder = el('div', '', box);
      holder.style.cssText = 'width:100%;height:100%';
      const cd = el('div', 'dev-cd', box);
      const t = el('div', 'dev-t', box);
      box.insertAdjacentHTML('beforeend', prompts.span(`action:${k}`, 'hud-key dev-k'));
      const e = el('div', 'dev-e', box);
      return { box, cd, t, e, wasReady: true };
    };
    this.devEls.push(dev('device1'));
    const mid = el('div', '', bc);
    mid.style.cssText = 'display:flex;flex-direction:column;align-items:center';
    this.spec = el('div', 'hp spec', mid);
    el('div', 'spec-eye', this.spec, icon('eye'));
    this.specWho = el('div', 'spec-who', this.spec);
    el('div', 'spec-tip', this.spec, `${prompts.span('action:pause', 'hud-key')} leave to garage`);
    this.diag = el('div', 'hp diag', mid);
    this.dg = el('div', 'dg', this.diag);
    this.mods = {} as Record<ModuleSlot, HTMLDivElement>;
    for (const d of DIAGRAM) {
      const m = el('div', `m ${d.cls}`, this.dg, `<b>100</b><small>${d.label}</small>`);
      this.mods[d.slot] = m;
    }
    for (let i = 0; i < 4; i++) el('div', `arm arm${i}`, this.dg);
    this.rig = el('div', 'rig', this.diag);
    this.rigFill = el('i', '', this.rig);
    this.rigTxt = el('span', '', this.rig);
    this.devEls.push(dev('device2'));
    bc.appendChild(this.devEls[1]!.box);

    // overlays
    this.warns = el('div', 'warns', R);
    this.big = el('div', 'big', R);
    this.bigMain = el('div', 'big-main', this.big);
    this.bigSub = el('div', 'big-sub', this.big);
    this.cdCap = el('div', 'cd-cap', R, 'Get ready');
    this.cdNum = el('div', 'cd-num', R);
    this.hint = el('div', 'hint', R);
    this.board = el('div', 'hp board', R);
    this.hold = el('div', 'holdbar', R, '<i></i><span></span>');
    this.hk = { box: hkBox, mine, theirs, mineFill, theirsFill, mineN, theirsN, chip, st, cnt, alert: hkAlert, rule: hkRule, you: el('div', 'hk-you', R), intro: el('div', 'cd-intro', R) };

    window.addEventListener('resize', this.onResize);
    this.layout();
  }

  private layout(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    // Window curve × the UI size setting, grown above 1080p (one UI scale: ui/scale.ts).
    this.scale = hudScaleFor(w, h, uiSizeSetting());
    this.root.style.setProperty('--s', this.scale.toFixed(3));
  }

  // ------------------------------------------------------------------ public API

  /**
   * Objective banner under the timer. `tone`: good (own team), bad (enemy), info.
   * Big centre text is used for match-level moments (FIGHT, VICTORY…) via `big`.
   */
  showBanner(main: string, sub = '', seconds = 2.5, tone: 'good' | 'bad' | 'info' | 'big' = 'big'): void {
    if (tone === 'big') {
      this.bigMain.textContent = main;
      this.bigMain.className = `big-main ${/VICTORY|FIGHT/.test(main) ? 'good' : /DEFEAT|DESTROYED/.test(main) ? 'bad' : ''}`;
      // issue #64: a sub line may name keys ({action:…}): filled now and again if the device or bindings change
      this.bigSubRaw = sub;
      this.bigSub.textContent = prompts.text(sub);
      this.bigUntil = this.now + seconds;
      return;
    }
    const ic = tone === 'good' ? 'base' : tone === 'bad' ? 'skull' : 'bolt';
    this.ban.className = `ban ${tone}`;
    this.ban.innerHTML = `<i>${icon(ic)}</i><span></span>`;
    this.ban.querySelector('span')!.textContent = sub ? `${main} — ${sub}` : main;
    void this.ban.offsetWidth;
    this.ban.classList.add('on');
    this.banUntil = this.now + seconds;
  }

  private pilotTitles = new Map<RobotId, string>();
  /** Issue #81: pilot titles (shared/progression.ts pilotTitle) shown under those robots' names. */
  setPilotTitles(titles: ReadonlyMap<RobotId, string>): void {
    this.pilotTitles = new Map(titles);
  }

  private damageNumbersOn = true;
  /** Settings hook: floating damage numbers on/off. */
  setDamageNumbers(on: boolean): void {
    this.damageNumbersOn = on;
  }

  private interactLatch = false;
  /** Issue #61: interact on Latch (a tap holds interact), so the plant / defuse bar says "tap <key>". */
  setInteractLatch(on: boolean): void {
    this.interactLatch = on;
  }

  /** Issue #63: the sound cue ring while "Show sound cues" is on (null = off, no cost). */
  private cues: SoundCueLayer | null = null;
  /** Settings hook: "Show sound cues" on/off. */
  setSoundCues(on: boolean): void {
    if (on && !this.cues) {
      this.cues = new SoundCueLayer(this.root);
      // under the world labels, scoreboard and banners, beside the damage arcs
      this.root.insertBefore(this.cues.root, this.wl);
    } else if (!on && this.cues) {
      this.cues.dispose();
      this.cues = null;
    }
  }

  /** Issue #63: a positional sound was heard (audio/Sfx.ts PositionalSink). */
  soundCue(name: string, category: string, x: number, y: number, z: number, gain: number): void {
    this.cues?.push(name, category, x, y, z, gain);
  }

  /**
   * Issue #63: ages and places the sound cues for the listener Sfx hears from: the player's
   * robot's feet (else the watched robot's, else the point the camera looks at), facing the camera's way.
   */
  private updateSoundCues(f: HudFrame, dt: number): void {
    const cues = this.cues;
    if (!cues) return;
    if (!f.camera) return cues.hide(dt);
    const e = f.camera.matrixWorld.elements;
    const h = Math.hypot(e[8]!, e[10]!) || 1;
    const fx = -e[8]! / h;
    const fz = -e[10]! / h;
    const who = f.robot?.alive ? f.robot : f.spectating;
    if (who) cues.update(dt, who.pos[0], who.pos[1], who.pos[2], fx, fz);
    else cues.update(dt, e[12]! - e[8]! * CAMERA_BOOM, e[13]! - e[9]! * CAMERA_BOOM, e[14]! - e[10]! * CAMERA_BOOM, fx, fz);
  }

  /** Kill feed line. `cls` may carry `kf-red`/`kf-blue` (legacy) — names are coloured by team. */
  pushKill(text: string, cls = ''): void {
    const row = el('div', `feed-row ${cls}`);
    row.textContent = text;
    this.addFeed(row);
  }

  /** System line in the feed (objective events, eliminations). */
  pushSystem(text: string, tone: 'good' | 'bad' | '' = ''): void {
    const row = el('div', `feed-row sys ${tone}`);
    row.textContent = text;
    this.addFeed(row);
  }

  private addFeed(row: HTMLDivElement): void {
    this.feed.appendChild(row);
    this.feedRows.push({ el: row, t: this.now });
    while (this.feedRows.length > 5) this.feedRows.shift()!.el.remove();
  }

  hitMarker(kind: 'hit' | 'brk' | 'kill' = 'hit', amount = 10): void {
    this.hm.className = `hm ${kind === 'hit' ? '' : kind}`;
    const s = kind === 'kill' ? 1.5 : kind === 'brk' ? 1.25 : 0.85 + Math.min(0.35, amount / 80);
    this.hm.animate(
      [
        { opacity: 1, transform: `scale(${s * 1.35}) rotate(${kind === 'kill' ? 12 : 0}deg)` },
        { opacity: 1, transform: `scale(${s})`, offset: 0.25 },
        { opacity: 0, transform: `scale(${s * 1.1})` },
      ],
      { duration: kind === 'kill' ? 520 : 260, easing: 'ease-out' },
    );
  }

  /** Richer feedback from sim events (hit markers, damage numbers, feed, banners). */
  handleEvents(events: SimEvent[], world: World, localId: RobotId): void {
    this.localId = localId;
    const me = world.getRobot(localId);
    for (const e of events) {
      switch (e.type) {
        case 'damage': {
          if (e.amount <= 0.05) break;
          this.lastHurt.set(e.targetId, this.now);
          if (e.sourceId === localId && e.targetId !== localId) {
            this.hitMarker('hit', e.amount);
            this.addDamageNumber(e.targetId, e.pos, e.amount, e.slot === 'body' ? 'body' : 'mod');
          }
          if (e.targetId === localId) this.tookDamage(world, e.pos, e.amount);
          break;
        }
        case 'moduleDestroyed': {
          const src = world.getRobot(e.robotId);
          if (src && src.lastAttacker === localId && e.robotId !== localId) {
            this.hitMarker('brk');
            const dn = this.dmgNums.find((d) => d.active && d.target === e.robotId && d.t < 0.4);
            if (dn) {
              dn.kind = 'brk';
              dn.t = 0;
            }
          }
          if (e.robotId === localId) {
            const m = this.mods[e.slot];
            m?.classList.remove('hit');
            void m?.offsetWidth;
            m?.classList.add('hit');
          }
          break;
        }
        case 'robotDestroyed': {
          if (e.killerId === localId && e.robotId !== localId) this.hitMarker('kill');
          const v = world.getRobot(e.robotId);
          const k = e.killerId !== null ? world.getRobot(e.killerId) : undefined;
          if (!v) break;
          const row = el('div', `feed-row ${e.killerId === localId || e.robotId === localId ? 'me' : ''}`);
          const name = (r: Robot): string => `<span class="t-${r.team}">${escapeHtml(r.name)}</span>`;
          row.innerHTML = k ? `${name(k)}<i class="kx">${icon('skull')}</i>${name(v)}` : `<i class="kx">${icon('skull')}</i>${name(v)} <span>wrecked</span>`;
          // issue #97: where the wreck lies (in the team's event cut), never where the killer is
          const at = killFeedArea(world.map, e);
          if (at) row.insertAdjacentHTML('beforeend', `<span class="kf-at">at ${escapeHtml(at)}</span>`);
          this.addFeed(row);
          const alive = aliveCounts(world);
          if (me && alive[v.team] === 0) this.pushSystem(v.team === me.team ? 'Your team is destroyed' : 'Enemy team is destroyed', v.team === me.team ? 'bad' : 'good');
          break;
        }
        case 'outOfAmmo':
          if (e.robotId === localId) this.outOfAmmoUntil = this.now + 2.5;
          break;
        case 'modeMessage': {
          const tone = modeMessageTone(world.mode.state.id, e.text, e.team, me ? me.team : null);
          this.showBanner(e.text, '', 3, tone);
          this.pushSystem(e.text, tone === 'info' ? '' : tone);
          break;
        }
        default:
          break;
      }
    }
  }

  /** Screenshot/debug helper (scripts/shots/hud.mjs). */
  debug(o: { hits?: number; damageNumbers?: boolean; killfeed?: boolean; banner?: [string, 'good' | 'bad' | 'info']; scoreboard?: boolean }): void {
    const f = this.lastFrame;
    if (!f) return;
    const w = f.world;
    const foes = w.robots.filter((r) => f.robot && r.team !== f.robot.team);
    if (o.banner) this.showBanner(o.banner[0], '', 999, o.banner[1]);
    if (o.killfeed && foes.length >= 2 && f.robot) {
      this.pushKill(`${f.robot.name} ✕ ${foes[0]!.name}`);
      this.pushSystem('Enemy battery taken', 'bad');
      this.pushKill(`${foes[1]!.name} ✕ ${w.robots.find((r) => r.team === f.robot!.team && r !== f.robot)?.name ?? '?'}`);
    }
    if (o.damageNumbers) {
      for (const [i, t] of foes.slice(0, 3).entries()) {
        this.addDamageNumber(t.id, [t.pos[0], t.pos[1] + 1.6, t.pos[2]], [12, 31, 64][i]!, ['body', 'mod', 'brk'][i]);
      }
    }
    if (o.hits) this.hitMarker('brk');
    if (o.scoreboard) this.forceBoard = true;
    if (f.robot && o.hits) this.tookDamage(w, [f.robot.pos[0] + 5, 0, f.robot.pos[2] + 3], 30);
    this.update(f, 0.05);
  }

  // ------------------------------------------------------------------ feedback helpers

  private addDamageNumber(target: RobotId, pos: Vec3, amount: number, kind = 'body'): void {
    // Merge rapid hits on the same target into one growing number.
    const recent = this.dmgNums.find((d) => d.active && d.target === target && d.t < 0.35);
    if (recent) {
      recent.amount += amount;
      if (recent.kind !== 'brk') recent.kind = kind;
      recent.t = 0;
      recent.pos = [pos[0], pos[1], pos[2]];
      return;
    }
    let d = this.dmgNums.find((x) => !x.active);
    if (!d) {
      if (this.dmgNums.length >= 24) d = this.dmgNums.reduce((a, b) => (a.t > b.t ? a : b));
      else {
        d = { el: el('div', 'dmg', this.wl), pos, t: 0, amount: 0, target, dx: 0, active: false, kind };
        this.dmgNums.push(d);
      }
    }
    d.active = true;
    d.pos = [pos[0], pos[1], pos[2]];
    d.t = 0;
    d.amount = amount;
    d.target = target;
    d.kind = kind;
    d.dx = (Math.random() - 0.5) * 30;
  }

  private tookDamage(world: World, from: Vec3, amount: number): void {
    const me = world.getRobot(this.localId);
    this.vigHit.animate([{ opacity: Math.min(1, 0.35 + amount / 40) }, { opacity: 0 }], { duration: 450, easing: 'ease-out' });
    if (!me || !this.lastFrame?.camera) return;
    // Direction arc: angle of the hit relative to the camera's facing.
    const cam = this.lastFrame.camera;
    const fx = -cam.matrixWorld.elements[8]!;
    const fz = -cam.matrixWorld.elements[10]!;
    const dx = from[0] - me.pos[0];
    const dz = from[2] - me.pos[2];
    if (Math.hypot(dx, dz) < 1.2) return;
    const ang = Math.atan2(dx, dz) - Math.atan2(fx, fz);
    const arc = el('i', '', this.vigDir);
    arc.style.transform = `rotate(${-ang}rad)`;
    arc.animate([{ opacity: 1 }, { opacity: 1, offset: 0.4 }, { opacity: 0 }], { duration: 1100, easing: 'ease-out' }).onfinish = () => arc.remove();
  }

  private buildWeapons(r: Robot): void {
    this.builtFor = r.id;
    this.builtArms = r.stats.arms;
    this.wcols.L.innerHTML = '';
    this.wcols.R.innerHTML = '';
    this.weaponEls = [];
    for (let i = 0; i < MAX_WEAPONS; i++) {
      const s = r.weaponStats(i);
      const col = this.wcols[weaponSide(i)];
      const box = el('div', `wpn ${s ? '' : 'empty-slot'} ${s && s.maxAmmo === 0 ? 'en' : ''}`, col);
      const fam = s ? familyIcon(s.family, s.energy) : 'rapid';
      box.style.setProperty('--wc', FAMILY_COLOR[fam] ?? '#ffd257');
      const ico = el('div', 'wpn-ico', box, icon(fam));
      ico.insertAdjacentHTML('beforeend', prompts.span(`action:toggle${i + 1}`, 'hud-key wpn-key'));
      const mid = el('div', 'wpn-mid', box);
      const name = el('div', 'wpn-name', mid);
      name.textContent = s ? s.barrel.name : '';
      if (s?.twin) el('b', 'wpn-twin', name, '×2');
      const cnt = el('div', 'wpn-cnt', mid);
      // Stage 7: what matters for the new families, in the card's own style
      let spin: HTMLElement | undefined;
      let pips: HTMLElement[] | undefined;
      if (s?.family === 'spinup') {
        const m = el('div', 'wpn-spin', mid);
        m.title = 'Spin';
        spin = el('i', '', m);
      } else if (s?.family === 'burst') {
        const p = el('div', 'wpn-pips', box);
        pips = Array.from({ length: Math.max(1, s.barrel.burst ?? 3) }, () => el('i', '', p));
      }
      const durBar = el('div', 'wpn-dur', mid);
      const dur = el('i', '', durBar);
      const ammoCol = el('div', 'wpn-ammo', box);
      const ammo = el('i', '', ammoCol);
      const tag = el('div', 'wpn-tag', box);
      if (s?.family === 'beam') box.classList.add('beam');
      this.weaponEls.push({ box, cnt, ammo, dur, name, tag, lastAmmo: -1, spin, pips });
    }
    this.dg.classList.toggle('two', r.stats.arms <= 2);
    for (const [i, d] of r.loadout.devices.entries()) {
      const de = this.devEls[i];
      if (!de) continue;
      de.box.classList.toggle('none', !d);
      if (!d) continue;
      const def = getDevice(d);
      de.box.style.setProperty('--dc', DEVICE_COLOR[d] ?? '#ffd257');
      (de.box.firstChild as HTMLElement).innerHTML = icon(DEVICE_ICON[d] ?? 'bolt');
      de.e.textContent = `⚡${def.energy}`;
      de.box.title = def.name;
    }
    this.modHp = {};
  }

  // ------------------------------------------------------------------ frame

  update(f: HudFrame, dt: number): void {
    this.now += dt;
    this.lastFrame = f;
    const w = f.world;
    const m = w.mode;
    const r = f.robot;
    if (r) this.localId = r.id;
    const myTeam: Team = r?.team ?? 'red';
    const enemy: Team = myTeam === 'red' ? 'blue' : 'red';
    const view = r && r.alive ? r : null;
    this.root.classList.toggle('dead', !view);
    this.updateSoundCues(f, dt);

    // ---- top centre
    const alive = aliveCounts(w);
    const sides: ['l' | 'r', Team][] = [['l', myTeam], ['r', enemy]];
    for (const [side, team] of sides) {
      const t = this.teams[side];
      t.box.classList.toggle('team-red', team === 'red');
      t.box.classList.toggle('team-blue', team === 'blue');
      t.you.style.display = side === 'l' && r ? '' : 'none';
      setHtml(t.crest, icon(team === 'red' ? 'crestRed' : 'crestBlue'));
      const members = w.robots.filter((x) => x.team === team);
      setHtml(t.alive, `${alive[team]}<small>/${members.length}</small>`);
      setHtml(t.pips, members.map((x) => `<i class="${x.alive ? '' : 'dead'}"></i>`).join(''));
      setHtml(t.kills, `<i>${icon('skull')}</i>${m.score[team]}`);
      setHtml(t.obj, this.objectiveIcons(w, team));
    }
    const counting = m.phase === 'countdown';
    setText(this.clockMode, `${f.modeName}`);
    setText(this.clockTime, fmtTime(m.timer));
    this.clock.classList.toggle('hurry', m.phase === 'active' && m.timer <= 30);
    if (this.now > this.banUntil) this.ban.classList.remove('on');
    this.big.classList.toggle('on', this.now < this.bigUntil);

    // countdown
    const n = counting ? Math.ceil(m.timer) : -1;
    this.cdNum.classList.toggle('on', n > 0);
    this.cdCap.classList.toggle('on', n > 0);
    if (n > 0 && n !== this.lastCount) {
      this.cdNum.textContent = String(n);
      this.cdNum.classList.remove('on');
      void this.cdNum.offsetWidth;
      this.cdNum.classList.add('on');
    }
    this.lastCount = n;
    const intro = counting ? modeIntro(m.state.id) : null;
    this.hk.intro.classList.toggle('on', !!intro && n > 0);
    if (intro) setText(this.hk.intro, intro);
    this.updateHold(f, myTeam);

    // ---- top right
    setText(this.mapName, f.mapName);
    this.drawRadar(f);
    this.updateArea(f);

    // ---- player-specific
    if (r) {
      if (this.builtFor !== r.id || this.builtArms !== r.stats.arms) this.buildWeapons(r);
      setText(this.pcName, r.name);
      setText(this.pcLvl, String(f.playerLevel ?? r.stats.rank));
      const dur = r.alive ? r.durabilityFraction() : 0;
      this.durFill.style.transform = `scaleX(${dur})`;
      this.durGhost.style.transform = `scaleX(${dur})`;
      setHtml(this.durTxt, `<span>DURABILITY</span><b>${Math.round(dur * 100)}%</b>`);
      const cap = r.stats.energyCapacity;
      const ef = cap > 0 ? r.energy / cap : 0;
      this.enFill.style.transform = `scaleX(${ef})`;
      this.enBar.classList.toggle('low', ef < 0.2 && r.alive);
      setHtml(this.enTxt, `<span>ENERGY${r.sprinting ? ' · SPRINT' : ''}</span><b>${Math.round(r.energy)}</b>`);
      // speed gauge
      const spd = Math.hypot(r.vel[0], r.vel[2]);
      const top = Math.max(1, r.stats.topSpeed * 1.35 * 1.4);
      const g = Math.min(1, spd / top);
      this.gaugeArc.setAttribute('stroke-dasharray', `${(g * 100).toFixed(1)} 100`);
      this.gaugeArc.setAttribute('stroke', r.sprinting ? '#ffd257' : r.effects.speedBoost > 0 ? '#ff7ad9' : '#7ff0c0');
      this.gaugeNeedle.setAttribute('transform', `rotate(${(-135 + g * 270).toFixed(1)} 33 38)`);
      this.gauge.classList.toggle('sprint', r.sprinting);
      setHtml(this.spd, `${spd.toFixed(spd < 10 ? 1 : 0)}<small>M/S</small>`);
      this.updateBuffs(r);
      this.updateDiagram(r);
      this.updateWeapons(r, f);
      this.updateDevices(r);
      this.vigLow.classList.toggle('on', r.alive && r.modules.body.hp / Math.max(1, r.modules.body.max) < 0.25);
    }

    // ---- crosshair side ticks (one crosshair; guns converge on it)
    for (const side of ['L', 'R'] as const) {
      const p = f.aimSides[side];
      const e = this.xs[side];
      const on = !!(p && view);
      e.classList.toggle('on', on);
      e.classList.toggle('dim', !!(on && p && (p.blocked || p.outOfRange)));
      if (view && on) {
        const idx = [0, 1, 2, 3].filter((i) => weaponSide(i) === side && view.weapons[i]?.mounted && view.weaponStats(i));
        const usable = idx.filter((i) => view.weapons[i]!.enabled);
        const dry = usable.length > 0 && usable.every((i) => {
          const s = view.weaponStats(i)!;
          return s.maxAmmo > 0 ? view.weapons[i]!.ammo < 1 : view.energy < s.energyPerShot;
        });
        e.classList.toggle('off', usable.length === 0);
        e.classList.toggle('dry', dry);
      }
      // honest spread (issue #144): the tick sits at the side's live cone (never inside its resting
      // gap), and a pattern weapon shows where each of its pellets goes
      const fov = f.camera && 'fov' in f.camera ? (f.camera as THREE.PerspectiveCamera).fov : 70;
      const h = window.innerHeight;
      const open = on && view ? Math.max(0, degToPx(sideSpreadDeg(view, side), fov, h) - XS_REST_GAP) : 0;
      e.style.transform = open > 0.5 ? `translateX(${(side === 'L' ? -open : open).toFixed(1)}px)` : '';
      const dots = on && view ? sidePatternDeg(view, side) : null;
      const xp = this.xp[side];
      xp.classList.toggle('on', !!dots);
      if (dots) {
        while (xp.children.length < dots.length) el('i', '', xp);
        for (let k = 0; k < xp.children.length; k++) {
          const d = xp.children[k] as HTMLElement;
          const p = dots[k];
          d.style.display = p ? '' : 'none';
          if (p) d.style.transform = `translate(${degToPx(p[0], fov, h).toFixed(1)}px, ${(-degToPx(p[1], fov, h)).toFixed(1)}px)`;
        }
      }
      // honest crosshair: a small marker where this side's shots will land instead
      const m = this.xm[side];
      const imp = on && p?.impact && f.camera ? this.project(f.camera, p.impact) : null;
      const showM = !!imp && !imp.behind;
      m.classList.toggle('on', showM);
      if (imp && showM) m.style.transform = `translate(${(imp.x - window.innerWidth / 2).toFixed(1)}px, ${(imp.y - window.innerHeight / 2).toFixed(1)}px)`;
    }

    // ---- warnings
    const warns: string[] = [];
    if (view) {
      if (view.reversal !== 'none') {
        const ax = view.reversal === 'both' ? 'all directions' : view.reversal === 'forward' ? 'forward / back' : 'left / right';
        warns.push(`<div class="warn"><i>${icon('reversed')}</i>Controls reversed: ${ax}</div>`);
      }
      const armed = [0, 1, 2, 3].filter((i) => view.weapons[i]?.mounted && view.weaponStats(i));
      const ammoW = armed.filter((i) => view.weaponStats(i)!.maxAmmo > 0);
      const dryAll = armed.length > 0 && armed.every((i) => {
        const s = view.weaponStats(i)!;
        return s.maxAmmo > 0 ? view.weapons[i]!.ammo < 1 : false;
      });
      if (dryAll) warns.push(`<div class="warn"><i>${icon('ammo')}</i>Out of ammo — find an ammo pick-up</div>`);
      else if (this.now < this.outOfAmmoUntil && ammoW.some((i) => view.weapons[i]!.ammo < 1))
        warns.push(`<div class="warn amber"><i>${icon('ammo')}</i>Weapon out of ammo</div>`);
      if (armed.length === 0 && view.stats.weaponCount > 0) warns.push(`<div class="warn amber"><i>${icon('skull')}</i>All weapons lost</div>`);
    }
    setHtml(this.warns, warns.join(''));

    // ---- spectator
    // G's battle overlay owns the interactive spectator bar; ours shows only without it.
    const specOn = !!(r && !r.alive) && !document.querySelector('.g-spec');
    this.spec.classList.toggle('on', specOn);
    if (specOn) setHtml(this.specWho, f.spectating ? `<small>Destroyed — spectating</small>${escapeHtml(f.spectating.name)}` : '<small>Robot destroyed</small>Wreck cam');

    setText(this.hint, f.autoplay ? 'AUTOPLAY — a bot is driving' : !f.pointerLocked && m.phase !== 'ended' ? 'Click to capture the mouse' : '');

    // ---- feed fade
    for (const row of this.feedRows) if (this.now - row.t > 7) row.el.classList.add('out');
    while (this.feedRows.length && this.now - this.feedRows[0]!.t > 7.5) this.feedRows.shift()!.el.remove();

    // ---- world-projected layer
    this.updateWorldLayer(f, dt);
    this.callouts.update(f.camera, (f.spectating ?? f.robot)?.pos ?? null, this.scale, this.now);

    // ---- scoreboard
    const showBoard = f.scoreboard || this.forceBoard;
    this.board.classList.toggle('on', showBoard);
    if (showBoard) drawBoard(this.board, worldBoardView(w, { localId: r?.id ?? -1, modeName: f.modeName, mapName: f.mapName, ...(f.board ?? { online: false }) }));
  }

  /**
   * Issue #97: the area under the radar: where the robot the player follows is (their own, the
   * teammate they spectate, else their wreck). Allocates nothing; the text changes only on a move.
   * Hidden information (#40): the robot followed is always one the team is sent: a teammate, or
   * the kill cam's killer, which it follows only with no Veil running (killCam.ts), and
   * netView hides only robots under Veil.
   */
  private updateArea(f: HudFrame): void {
    const who = f.robot?.alive ? f.robot : (f.spectating ?? f.robot);
    if (!who) return setText(this.areaName, '');
    const a = areaAt(f.world.map, who.pos[0], who.pos[1], who.pos[2]);
    if (a) setText(this.areaName, a.name);
  }

  /** King of the Yard: meters, chip, alert, time-out rule, the on-point cue (hidden in other modes). */
  private updateHold(f: HudFrame, myTeam: Team): void {
    const r = f.robot;
    const v = holdView(f.world.mode.state, myTeam, r ? { pos: r.pos, alive: r.alive } : null);
    this.holdV = v;
    const k = this.hk;
    k.box.classList.toggle('on', !!v);
    k.alert.classList.toggle('on', !!v?.alert);
    k.rule.classList.toggle('on', !!v?.timeRule);
    k.you.classList.toggle('on', !!v?.youCue);
    if (!v) return;
    for (const [box, fill, num, m] of [[k.mine, k.mineFill, k.mineN, v.mine], [k.theirs, k.theirsFill, k.theirsN, v.theirs]] as const) {
      box.classList.toggle('team-red', m.team === 'red');
      box.classList.toggle('team-blue', m.team === 'blue');
      box.classList.toggle('holding', m.holding);
      box.classList.toggle('near', m.toGo <= 10 && m.toGo > 0);
      fill.style.transform = `scaleX(${m.frac.toFixed(4)})`;
      setHtml(num, `${m.points}<small>/${v.goal}</small>`);
    }
    k.chip.className = `hk-chip st-${v.standing}`;
    setText(k.st, v.label);
    setText(k.cnt, v.standing === 'locked' ? 'KING OF THE YARD' : `ON IT ${v.counts}`);
    if (v.alert) {
      k.alert.className = `hk-alert on ${v.alert.tone}`;
      setText(k.alert, v.alert.text);
    }
    if (v.timeRule) {
      k.rule.className = `hk-rule on ${v.timeRule.startsWith('AHEAD') ? 'good' : v.timeRule.startsWith('BEHIND') ? 'bad' : ''}`;
      setText(k.rule, `${v.timeRule} · HIGHER SCORE WINS AT TIME-UP`);
    }
    if (v.youCue) {
      k.you.className = `hk-you on st-${v.standing}`;
      setText(k.you, v.youCue);
    }
  }

  private objectiveIcons(w: World, team: Team): string {
    // King of the Yard has its own meters (updateHold); its extra.points would read as a counter here
    if (w.mode.state.id === 'hold') return '';
    const objs = w.mode.objectives.filter((o) => o.team === team && OBJ_ICON[o.kind] !== 'target' && o.kind !== 'base');
    const extra = w.mode.state.extra as Record<string, unknown>;
    let html = objs
      .slice(0, 3)
      .map((o) => {
        const t = (o as Objective & { timer?: number | null }).timer;
        const n = typeof t === 'number' && t > 0 && o.state !== 'home' ? `<span class="obj-n">${Math.ceil(t)}</span>` : '';
        return `<div class="obj st-${escapeHtml(o.state)}" title="${escapeHtml(o.label)}">${icon(OBJ_ICON[o.kind] ?? 'bolt')}${n}</div>`;
      })
      .join('');
    // Generic per-team objective counter in mode extra (e.g. { delivered: { red: 1, blue: 0 } }).
    for (const [k, v] of Object.entries(extra)) {
      if (v && typeof v === 'object' && !Array.isArray(v) && typeof (v as Record<string, unknown>)[team] === 'number' && /deliver|capture|point|score|plant/i.test(k)) {
        const ic = /plant|bomb/i.test(k) ? 'bomb' : 'battery';
        html = `<div class="obj">${icon(ic)}<span class="obj-n">${(v as Record<string, number>)[team]}</span></div>` + html;
        break;
      }
    }
    return html;
  }

  private updateBuffs(r: Robot): void {
    const b: string[] = [];
    const add = (ic: string, c: string, t: string, bad = false): void => {
      b.push(`<div class="buff ${bad ? 'bad' : ''}" style="--c:${c}"><i>${icon(ic)}</i>${t}</div>`);
    };
    if (r.effects.speedBoost > 0) add('speed', '#ff7ad9', `${Math.ceil(r.effects.speedBoost)}s`);
    if (r.effects.ping > 0) add('ping', '#7ff0c0', `${Math.ceil(r.effects.ping)}s`);
    if (r.effects.veil > 0) add('veil', '#c9c4ff', `${Math.ceil(r.effects.veil)}s`);
    if (r.effects.slowTime > 0) add('tar', '#b48cff', `${Math.ceil(r.effects.slowTime)}s`, true);
    if (r.reversal !== 'none') add('reversed', '#ff7a5c', 'REV', true);
    if (r.stats.overweight) add('weight', '#ffcc33', `${Math.round(r.stats.weightMult * 100)}%`, true);
    if (r.terrainSlow > 0.05) add('tar', '#8fb4c9', `-${Math.round(r.terrainSlow * 100)}%`);
    setHtml(this.buffs, b.join(''));
  }

  private updateDiagram(r: Robot): void {
    for (const d of DIAGRAM) {
      const mod = r.modules[d.slot];
      const e = this.mods[d.slot];
      e.classList.toggle('gone', !mod.present);
      if (!mod.present) continue;
      const frac = r.alive ? Math.max(0, mod.hp / Math.max(1, mod.max)) : 0;
      const dead = mod.destroyed || !r.alive;
      e.classList.toggle('dead', dead);
      if (!dead) setVar(e, '--mc', hpColor(frac));
      const prev = this.modHp[d.slot];
      if (prev !== undefined && mod.hp < prev - 0.5 && !dead) {
        e.classList.remove('hit');
        void e.offsetWidth;
        e.classList.add('hit');
      }
      this.modHp[d.slot] = mod.hp;
      setText(e.firstChild as HTMLElement, dead ? '✕' : `${Math.ceil(frac * 100)}`);
    }
    const rigging = r.modules.chassis.destroyed && r.juryRig > 0 && r.alive;
    this.rig.classList.toggle('on', rigging);
    if (rigging) {
      this.rigFill.style.transform = `scaleX(${1 - r.juryRig / JURY_RIG_TIME})`;
      setText(this.rigTxt, `JURY-RIGGING CHASSIS  ${r.juryRig.toFixed(1)}s`);
    }
  }

  private updateWeapons(r: Robot, f: HudFrame): void {
    const cap = r.stats.energyCapacity;
    for (let i = 0; i < MAX_WEAPONS; i++) {
      const s = r.weaponStats(i);
      const ws = r.weapons[i];
      const e = this.weaponEls[i];
      if (!s || !ws || !e) continue;
      const mod = r.modules[weaponSlot(i)];
      const lost = !ws.mounted;
      const energyW = s.maxAmmo === 0;
      const frac = energyW ? (cap > 0 ? r.energy / cap : 0) : ws.ammo / Math.max(1, s.maxAmmo);
      e.ammo.style.transform = `scaleY(${Math.max(0, Math.min(1, frac))})`;
      const df = lost ? 0 : mod.hp / Math.max(1, mod.max);
      e.dur.style.transform = `scaleX(${df})`;
      setVar(e.dur, 'background', hpColor(df));
      e.box.classList.toggle('off', ws.enabled === false && !lost);
      e.box.classList.toggle('lost', lost);
      const dry = !lost && (energyW ? r.energy < s.energyPerShot : ws.ammo < 1);
      e.box.classList.toggle('dry', dry);
      if (ws.ammo < e.lastAmmo && f.world.mode.phase === 'active') {
        e.box.classList.add('fire');
        setTimeout(() => e.box.classList.remove('fire'), 60);
      }
      e.lastAmmo = ws.ammo;
      if (s.family === 'beam') {
        // Sunbeam: energy drain per second, and while it is on, how long the battery lasts
        const drain = s.energyPerShot * s.rate;
        const on = !!ws.beamOn && !lost;
        e.box.classList.toggle('live', on);
        setHtml(e.cnt, on ? `${Math.max(0, r.energy / Math.max(0.01, drain)).toFixed(1)}<small>s left</small>` : `⚡${+drain.toFixed(1)}<small> /s</small>`);
      } else {
        const per = s.twin ? 2 : 1;
        setHtml(e.cnt, energyW ? `⚡${+(s.energyPerShot * per).toFixed(1)}<small> /shot</small>` : `${Math.floor(ws.ammo)}<small>/${s.maxAmmo}</small>`);
      }
      if (e.spin) {
        const sp = Math.max(0, Math.min(1, ws.spin ?? 0));
        e.spin.style.transform = `scaleX(${sp})`;
        e.box.classList.toggle('spun', sp > 0.97);
      }
      if (e.pips) {
        // rounds left in this burst; all lit = a fresh burst is ready
        const n = e.pips.length;
        const left = ws.burstLeft > 0 ? ws.burstLeft : ws.cooldown <= 0.001 ? n : 0;
        const sig = `${left}`;
        if (sig !== e.sig) {
          e.sig = sig;
          e.pips.forEach((p, k) => p.classList.toggle('on', k < left));
        }
      }
      setText(e.tag, lost ? 'LOST' : ws.enabled === false ? 'OFF' : '');
    }
  }

  private updateDevices(r: Robot): void {
    r.loadout.devices.forEach((id, i) => {
      const de = this.devEls[i];
      if (!id || !de) return;
      const def = getDevice(id);
      const cd = r.deviceCooldowns[i] ?? 0;
      const total = def.cooldown * (r.stats.deviceCooldownMult[i] ?? 1);
      const p = total > 0 ? Math.max(0, Math.min(1, cd / total)) : 0;
      setVar(de.cd, '--p', `${(p * 100).toFixed(1)}%`);
      setText(de.t, cd > 0 ? String(Math.ceil(cd)) : '');
      const noEn = r.energy < def.energy;
      de.box.classList.toggle('noen', noEn);
      const ready = cd <= 0 && !noEn && r.alive;
      de.box.classList.toggle('ready', ready);
      if (ready && !de.wasReady) {
        de.box.classList.remove('flash');
        void de.box.offsetWidth;
        de.box.classList.add('flash');
      }
      de.wasReady = ready;
    });
  }

  // ------------------------------------------------------------------ radar

  private drawRadar(f: HudFrame): void {
    const ctx = this.radarCtx;
    if (!ctx) return;
    const me = f.spectating ?? f.robot;
    const W = this.radar.width;
    const c = W / 2;
    // 42 m on the small maps, up to 84 m on the largest (mapRangeScale)
    const RANGE = 42 * mapRangeScale(f.world.map);
    const k = (c - 10) / RANGE;
    ctx.clearRect(0, 0, W, W);
    // backdrop
    const g = ctx.createRadialGradient(c, c, 10, c, c, c);
    g.addColorStop(0, '#24443f');
    g.addColorStop(1, '#0e1d1f');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, W);
    ctx.strokeStyle = 'rgba(140, 255, 210, 0.16)';
    ctx.lineWidth = 2;
    for (const rr of [15, 30]) {
      ctx.beginPath();
      ctx.arc(c, c, rr * k, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(c, 6);
    ctx.lineTo(c, W - 6);
    ctx.moveTo(6, c);
    ctx.lineTo(W - 6, c);
    ctx.stroke();
    if (!me) return;
    // facing: camera if available, else the robot's aim
    let yaw = me.aimYaw;
    if (f.camera) {
      const el = f.camera.matrixWorld.elements;
      yaw = Math.atan2(-el[8]!, -el[10]!);
    }
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    const rx = -fz;
    const rz = fx;
    const toRadar = (p: Vec3): [number, number, number] => {
      const dx = p[0] - me.pos[0];
      const dz = p[2] - me.pos[2];
      return [c + (dx * rx + dz * rz) * k, c - (dx * fx + dz * fz) * k, Math.hypot(dx, dz)];
    };
    const clampR = (x: number, y: number): [number, number] => {
      const dx = x - c;
      const dy = y - c;
      const d = Math.hypot(dx, dy);
      const max = c - 12;
      return d > max ? [c + (dx / d) * max, c + (dy / d) * max] : [x, y];
    };
    // view cone
    ctx.fillStyle = 'rgba(255, 244, 220, 0.08)';
    ctx.beginPath();
    ctx.moveTo(c, c);
    ctx.arc(c, c, c, -Math.PI / 2 - 0.6, -Math.PI / 2 + 0.6);
    ctx.closePath();
    ctx.fill();
    // objectives
    for (const o of f.world.mode.objectives) {
      const [x0, y0] = toRadar(o.pos);
      const [x, y] = clampR(x0, y0);
      if (o.kind === 'hold' && this.holdV) {
        this.drawRadarHold(ctx, x0, y0, x, y, (o.radius ?? 8) * k, this.holdV);
        continue;
      }
      ctx.fillStyle = o.team === null ? '#ffd257' : o.team === me.team ? '#8cff6a' : '#ff6a55';
      ctx.strokeStyle = '#0b0d12';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(x, y - 9);
      ctx.lineTo(x + 9, y);
      ctx.lineTo(x, y + 9);
      ctx.lineTo(x - 9, y);
      ctx.closePath();
      ctx.stroke();
      ctx.fill();
    }
    const local = f.robot;
    const pinging = !!(local && local.effects.ping > 0);
    setText(this.radarPing, pinging ? `PING ${Math.ceil(local!.effects.ping)}s` : '');
    for (const c of radarContacts(f.world, me)) {
      if (c.relation === 'self') continue;
      const mate = c.relation === 'ally';
      const [x0, y0] = toRadar(c.pos);
      const [x, y] = clampR(x0, y0);
      ctx.fillStyle = mate ? '#5ff07a' : '#ff4b3a';
      ctx.strokeStyle = '#0b0d12';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(x, y, 8, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fill();
      if (Math.abs(c.dy) > HEIGHT_ARROW) {
        ctx.fillStyle = '#fff';
        ctx.beginPath();
        const s = c.dy > 0 ? -1 : 1;
        ctx.moveTo(x - 6, y + s * 11);
        ctx.lineTo(x + 6, y + s * 11);
        ctx.lineTo(x, y + s * 19);
        ctx.closePath();
        ctx.fill();
      }
    }
    this.callouts.drawRadar(ctx, me.pos, yaw, RANGE, W);
    // self arrow
    ctx.fillStyle = '#ffd257';
    ctx.strokeStyle = '#0b0d12';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(c, c - 13);
    ctx.lineTo(c + 9, c + 9);
    ctx.lineTo(c, c + 4);
    ctx.lineTo(c - 9, c + 9);
    ctx.closePath();
    ctx.stroke();
    ctx.fill();
  }

  /**
   * King of the Yard on the radar: the point's true radius as a ring (when in range) and a
   * diamond in its standing colour; contested = the diamond split in both colours and the ring
   * dashed and turning (pattern and motion, not colour alone); locked = grey, dashed.
   */
  private drawRadarHold(ctx: CanvasRenderingContext2D, x0: number, y0: number, x: number, y: number, rpx: number, v: HoldView): void {
    const OWN = '#8cff6a';
    const FOE = '#ff6a55';
    const col = { locked: '#9aa3b5', neutral: '#ffd257', own: OWN, foe: FOE, contested: '#ffffff' }[v.tone];
    const inRange = x0 === x && y0 === y;
    ctx.save();
    if (inRange) {
      ctx.lineWidth = 5;
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.55)';
      ctx.beginPath();
      ctx.arc(x0, y0, rpx, 0, Math.PI * 2);
      ctx.stroke();
      ctx.lineWidth = 3;
      ctx.strokeStyle = col;
      if (v.tone === 'locked' || v.tone === 'contested') {
        ctx.setLineDash([6, 5]);
        ctx.lineDashOffset = -this.now * 12;
      }
      ctx.beginPath();
      ctx.arc(x0, y0, rpx, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    const s = 10;
    const diamond = (): void => {
      ctx.beginPath();
      ctx.moveTo(x, y - s);
      ctx.lineTo(x + s, y);
      ctx.lineTo(x, y + s);
      ctx.lineTo(x - s, y);
      ctx.closePath();
    };
    ctx.strokeStyle = '#0b0d12';
    ctx.lineWidth = 3;
    diamond();
    ctx.stroke();
    if (v.tone === 'contested') {
      ctx.save();
      diamond();
      ctx.clip();
      ctx.fillStyle = OWN;
      ctx.fillRect(x - s, y - s, s, s * 2);
      ctx.fillStyle = FOE;
      ctx.fillRect(x, y - s, s, s * 2);
      ctx.restore();
    } else {
      ctx.fillStyle = col;
      diamond();
      ctx.fill();
    }
    ctx.restore();
  }

  // ------------------------------------------------------------------ world layer

  private project(cam: THREE.Camera, p: Vec3): { x: number; y: number; behind: boolean } {
    const e = cam.matrixWorldInverse.elements;
    const pe = (cam as THREE.PerspectiveCamera).projectionMatrix.elements;
    const vx = e[0]! * p[0] + e[4]! * p[1] + e[8]! * p[2] + e[12]!;
    const vy = e[1]! * p[0] + e[5]! * p[1] + e[9]! * p[2] + e[13]!;
    const vz = e[2]! * p[0] + e[6]! * p[1] + e[10]! * p[2] + e[14]!;
    const cx = pe[0]! * vx + pe[4]! * vy + pe[8]! * vz + pe[12]!;
    const cy = pe[1]! * vx + pe[5]! * vy + pe[9]! * vz + pe[13]!;
    const cw = pe[3]! * vx + pe[7]! * vy + pe[11]! * vz + pe[15]!;
    const behind = cw <= 0.01;
    const w = Math.abs(cw) < 1e-4 ? 1e-4 : cw;
    const W = window.innerWidth;
    const H = window.innerHeight;
    let x = (cx / w) * 0.5 * W + W / 2;
    let y = (-cy / w) * 0.5 * H + H / 2;
    if (behind) {
      x = W - x;
      y = H - y;
    }
    return { x, y, behind };
  }

  private updateWorldLayer(f: HudFrame, dt: number): void {
    const cam = f.camera;
    const showDmg = f.damageNumbers !== false && this.damageNumbersOn;
    for (const d of this.dmgNums) {
      if (!d.active) continue;
      d.t += dt;
      const life = 0.75;
      if (d.t > life || !cam || !showDmg) {
        d.active = false;
        d.el.style.display = 'none';
        continue;
      }
      const p = this.project(cam, d.pos);
      if (p.behind) {
        d.el.style.display = 'none';
        continue;
      }
      const a = d.amount;
      const cls = `dmg ${d.kind}`;
      if (d.el.className !== cls) d.el.className = cls;
      setText(d.el, String(Math.round(a)));
      const k = d.t / life;
      const pop = d.t < 0.08 ? 1.35 - (d.t / 0.08) * 0.35 : 1;
      const sz = (0.85 + Math.min(0.4, a / 120) + (d.kind === 'brk' ? 0.25 : 0)) * pop;
      d.el.style.display = 'block';
      d.el.style.opacity = String(k > 0.45 ? Math.max(0, 1 - (k - 0.45) / 0.55) : 1);
      d.el.style.transform = `translate(${(p.x + 26 * this.scale + d.dx * k).toFixed(1)}px, ${(p.y - 34 - k * 60).toFixed(1)}px) translate(-50%, -50%) scale(${sz.toFixed(2)})`;
    }

    // nameplates: hidden behind walls (line of sight re-checked a few times a second), faded
    // and shrunk with distance, nudged apart vertically; health bars only for the robot near
    // the reticle and for recently damaged ones. Teammates get a small marker + name.
    const viewer = f.spectating ?? f.robot;
    const seen = new Set<RobotId>();
    if (cam && viewer) {
      const ce = cam.matrixWorld.elements;
      const camPos: Vec3 = [ce[12]!, ce[13]!, ce[14]!];
      const W = window.innerWidth;
      const H = window.innerHeight;
      const plates: { id: RobotId; x: number; y: number; w: number; h: number; k: number; bar: boolean; frac: number; d: number }[] = [];
      for (const r of f.world.robots) {
        if (r === viewer || !r.alive) continue;
        const mate = r.team === viewer.team;
        if (!mate && r.effects.veil > 0) continue;
        const d = Math.hypot(r.pos[0] - viewer.pos[0], r.pos[2] - viewer.pos[2]);
        // enemies to 45 m and mates to 70 m on the small maps, up to twice that on large ones
        if (d > (mate ? 70 : 45) * mapRangeScale(f.world.map)) continue;
        const head: Vec3 = [r.pos[0], r.pos[1] + r.hoverHeight + 2.7, r.pos[2]];
        const p = this.project(cam, head);
        if (p.behind || p.x < -40 || p.x > W + 40 || p.y < 0 || p.y > H * 0.85) continue;
        // line of sight, cached for 0.25 s per robot
        let los = this.los.get(r.id);
        if (!los || this.now - los.t > 0.25) {
          let vis = true;
          try {
            vis = f.world.physics.lineOfSight(camPos, head, MASK_MAP_ONLY);
          } catch {
            vis = true;
          }
          los = { t: this.now + Math.random() * 0.05, vis };
          this.los.set(r.id, los);
        }
        if (!los.vis && !(mate && d < 25)) continue;
        const k = Math.max(0.62, 1 - d / 70);
        const near = Math.hypot(p.x - W / 2, p.y - H / 2) < 90 * this.scale;
        const hurt = this.now - (this.lastHurt.get(r.id) ?? -99) < 3;
        const bar = !mate && (near || hurt);
        const title = this.pilotTitles.get(r.id);
        const chars = Math.max(r.name.length, title ? Math.ceil(title.length * TITLE_CHAR_WIDTH) : 0);
        plates.push({ id: r.id, x: p.x, y: p.y, w: (chars * 7 + 14) * k * this.scale, h: ((bar ? 20 : 14) + (title ? 10 : 0)) * k * this.scale, k, bar, frac: r.durabilityFraction(), d });
      }
      // nudge overlapping plates apart (closest robots keep their place)
      plates.sort((a, b2) => a.d - b2.d);
      for (let i = 0; i < plates.length; i++) {
        const A = plates[i]!;
        for (let j = 0; j < i; j++) {
          const B = plates[j]!;
          if (Math.abs(A.x - B.x) < (A.w + B.w) / 2 && Math.abs(A.y - B.y) < (A.h + B.h) / 2) A.y = B.y - (A.h + B.h) / 2 - 1;
        }
      }
      for (const pl of plates) {
        const r = f.world.getRobot(pl.id)!;
        const mate = r.team === viewer.team;
        let np = this.nameplates.get(r.id);
        if (!np) {
          const e = el('div', `np ${r.team} ${mate ? 'mate' : 'foe'}`, this.wl);
          const n = el('div', 'np-n', e);
          n.textContent = r.name;
          const title = this.pilotTitles.get(r.id);
          if (title) el('div', 'np-t', e).textContent = title;
          const b = el('div', 'np-b', e);
          np = { el: e, bar: el('i', '', b) };
          this.nameplates.set(r.id, np);
        }
        seen.add(r.id);
        np.el.style.display = 'flex';
        np.el.classList.toggle('bar', pl.bar);
        np.el.style.opacity = String(Math.max(0.4, 1 - pl.d / 75).toFixed(2));
        np.el.style.transform = `translate(${pl.x.toFixed(1)}px, ${pl.y.toFixed(1)}px) translate(-50%, -100%) scale(${pl.k.toFixed(2)})`;
        if (pl.bar) np.bar.style.transform = `scaleX(${pl.frac.toFixed(3)})`;
      }
    }
    for (const [id, np] of this.nameplates) if (!seen.has(id)) np.el.style.display = 'none';

    // objective markers: one short label + one distance each, kept fully on screen (pinned
    // to the edge with an arrow when off-screen), never on top of each other or of the
    // weapon panels / radar. Markers that would duplicate another (a target with a bomb
    // planted on it, a base under its own battery) are hidden — see markerLabel().
    const objs: Objective[] = f.world.mode.objectives;
    const keep = new Set<string>();
    let hold: { p: number; label: string } | null = null;
    if (cam && viewer) {
      const W = window.innerWidth;
      const H = window.innerHeight;
      const pad = 6 * this.scale;
      const top = 120 * this.scale;
      const bottom = 190 * this.scale;
      const blockers: DOMRect[] = Object.values(this.wcols).map((c) => c.getBoundingClientRect());
      if (this.radar.parentElement) blockers.push(this.radar.parentElement.getBoundingClientRect());
      // The FIGHT / objective sentence must stay readable while it is up.
      if (this.big.classList.contains('on')) for (const b of [this.bigMain, this.bigSub]) if (b.textContent) blockers.push(b.getBoundingClientRect());
      const placed: { e: HTMLDivElement; x: number; y: number; w: number; h: number; edge: boolean; dist: number }[] = [];
      for (const o of objs) {
        if (/^(delivered|done|inactive|gone|detonated|pending)$/.test(o.state)) continue;
        const label = markerLabel(o, viewer.team, objs);
        if (!label) continue;
        keep.add(o.id);
        let e = this.objMarks.get(o.id);
        if (!e) {
          e = el('div', 'om', this.wl, `<div class="om-i">${icon(OBJ_ICON[o.kind] ?? 'bolt')}<div class="om-a"></div></div><div class="om-d"></div>`);
          this.objMarks.set(o.id, e);
        }
        const tone = o.kind === 'hold' && this.holdV ? this.holdV.tone : o.team === null ? 'neutral' : o.team === viewer.team ? 'own' : 'foe';
        const carrier = o.carrierId !== null ? f.world.getRobot(o.carrierId) : undefined;
        const pos: Vec3 = carrier ? [carrier.pos[0], carrier.pos[1] + carrier.hoverHeight + 3.9, carrier.pos[2]] : [o.pos[0], o.pos[1] + 2.2, o.pos[2]];
        const p = this.project(cam, pos);
        const edge = p.behind || p.x < 0 || p.x > W || p.y < top || p.y > H - bottom;
        e.className = `om ${tone}${edge ? ' edge' : ''}`;
        const dist = Math.hypot(pos[0] - viewer.pos[0], pos[2] - viewer.pos[2]); // carrier, when carried
        setText(e.querySelector('.om-d')!, `${label} · ${Math.round(dist)} m`);
        e.style.display = 'flex';
        let x = p.x;
        let y = p.y;
        if (edge) {
          // Project the direction onto the screen border (behind the camera = flip to the bottom half).
          const cx = W / 2;
          const cy = H / 2;
          const dx = x - cx;
          let dy = y - cy;
          if (p.behind && dy < 0) dy = Math.abs(dy) + 1;
          const sx = (W / 2) / Math.max(1e-3, Math.abs(dx));
          const sy = dy < 0 ? (cy - top) / Math.max(1e-3, -dy) : (H - bottom - cy) / Math.max(1e-3, dy);
          const k = Math.min(sx, sy);
          x = cx + dx * k;
          y = cy + dy * k;
          e.querySelector<HTMLElement>('.om-a')!.style.transform = `rotate(${Math.atan2(dy, dx) + Math.PI / 2}rad) translateY(-${24 * this.scale}px)`;
        }
        placed.push({ e, x, y, w: 0, h: 0, edge, dist });
        const pr = o.progress ?? 0;
        if (o.kind !== 'hold' && pr > 0 && dist < 6 && !hold) hold = { p: pr, label: o.state === 'planted' || o.state === 'defusing' ? 'Defusing' : 'Planting' };
      }
      // Measure (one layout), then clamp inside the screen, step around HUD panels and
      // push overlapping markers apart (nearest objective keeps its spot).
      for (const m of placed) {
        m.w = m.e.offsetWidth + 52 * this.scale; // room for the edge arrow on either side
        m.h = m.e.offsetHeight + 4 * this.scale;
      }
      const clamp = (m: (typeof placed)[number]): void => {
        m.x = Math.max(m.w / 2 + pad, Math.min(W - m.w / 2 - pad, m.x));
        m.y = Math.max(top + m.h / 2, Math.min(H - bottom - m.h / 2, m.y));
      };
      const hits = (m: (typeof placed)[number], r: { left: number; right: number; top: number; bottom: number }): boolean =>
        m.x + m.w / 2 > r.left && m.x - m.w / 2 < r.right && m.y + m.h / 2 > r.top && m.y - m.h / 2 < r.bottom;
      placed.sort((u, v) => u.dist - v.dist);
      for (let i = 0; i < placed.length; i++) {
        const m = placed[i]!;
        clamp(m);
        for (let pass = 0; pass < 6; pass++) {
          const r = [...blockers, ...placed.slice(0, i).map((q) => ({ left: q.x - q.w / 2, right: q.x + q.w / 2, top: q.y - q.h / 2, bottom: q.y + q.h / 2 }))].find((rr) => rr.right > rr.left && hits(m, rr));
          if (!r) break;
          // Step vertically to whichever side of the obstacle is closer and still on screen.
          const up = r.top - m.h / 2 - 1;
          const down = r.bottom + m.h / 2 + 1;
          const upOk = up >= top + m.h / 2;
          const downOk = down <= H - bottom - m.h / 2;
          m.y = upOk && (!downOk || m.y - up <= down - m.y) ? up : downOk ? down : m.y;
          if (!upOk && !downOk) {
            // No vertical room: step sideways instead.
            m.x = m.x < (r.left + r.right) / 2 ? r.left - m.w / 2 - 1 : r.right + m.w / 2 + 1;
          }
          clamp(m);
        }
      }
      for (const m of placed) {
        m.e.style.transform = `translate(${m.x.toFixed(1)}px, ${m.y.toFixed(1)}px) translate(-50%, -50%)`;
        const nearRet = !m.edge && Math.hypot(m.x - W / 2, m.y - H / 2) < 70 * this.scale;
        m.e.style.opacity = !m.edge && (m.dist < 6 || nearRet) ? '0.4' : '1';
      }
    }
    for (const [id, e] of this.objMarks) if (!keep.has(id)) e.style.display = 'none';
    this.hold.classList.toggle('on', !!hold);
    if (hold) {
      (this.hold.firstChild as HTMLElement).style.transform = `scaleX(${hold.p.toFixed(3)})`;
      setText(this.hold.lastChild as HTMLElement, `${hold.label}… ${this.interactLatch ? `tap ${prompts.label('interact')} to stop` : `hold ${prompts.label('interact')}`}`);
    }
  }

  dispose(): void {
    this.offPrompts();
    window.removeEventListener('resize', this.onResize);
    if (window.__hud === this) window.__hud = undefined;
    this.root.remove();
  }
}

/**
 * Short marker label for an objective from the viewer's side, or null when another marker
 * already says the same thing at the same place.
 */
export function markerLabel(o: Objective, viewer: Team, objs: readonly Objective[]): string | null {
  const own = o.team === viewer;
  const secs = typeof o.timer === 'number' ? ` ${Math.ceil(o.timer)}s` : '';
  switch (o.kind) {
    case 'bomb':
      if (o.state === 'planted') return own ? `BOOM${secs}` : `DEFUSE${secs}`;
      if (o.state === 'carried') return own ? 'ESCORT' : 'STOP CARRIER';
      if (o.state === 'dropped') return own ? 'PICK UP' : 'RETURN';
      return own ? 'YOUR BOMB' : 'ENEMY BOMB';
    case 'bombTarget': {
      // The planted bomb sits on the target and has its own marker.
      if (o.state === 'armed' || o.state === 'defusing') return null;
      return own ? 'DEFEND' : 'PLANT';
    }
    case 'battery':
      if (o.state === 'carried') return own ? 'STOP THIEF' : 'ESCORT';
      if (o.state === 'dropped') return own ? 'RETURN' : 'PICK UP';
      // Your battery sits on your base: while you carry theirs, the base marker says DELIVER.
      if (own && objs.some((b) => b.kind === 'battery' && b.team !== viewer && b.state === 'carried')) return null;
      return own ? 'GUARD' : 'STEAL';
    case 'hold': {
      // King of the Yard (holdView.ts says the same in the HUD chip)
      if (o.state === 'locked') return `OPENS${secs}`;
      if (o.state === 'contested') return 'CONTESTED';
      return o.state === 'held' && own ? 'DEFEND' : 'TAKE IT';
    }
    case 'base': {
      // Only your own base, and only while your team carries their battery.
      if (!own) return null;
      return objs.some((b) => b.kind === 'battery' && b.team !== viewer && b.state === 'carried') ? 'DELIVER' : null;
    }
    default:
      return o.label.toUpperCase();
  }
}

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/** What the scoreboard shows besides the world (issue #24): whose board it is, what it knows of an online battle and, in the Esc menu, Mute / Report (#38). */
export interface BoardSource extends BoardOnline {
  localId: RobotId;
  modeName: string;
  mapName: string;
  /** Issue #38: Mute / Report on the other human pilots' rows (the Esc menu's board). */
  pilots?: BoardPilots;
}

/**
 * The two-team scoreboard (Tab, and inside the online Esc menu) for a live world, as drawn
 * (boardView.ts; boardDom.ts's drawBoard puts it on the page, patched in place: issue #159).
 * Columns, headers and order come from the scoreboard model (issue #24); verified pilots get a
 * ✓ (#31) and, in the Esc menu, the other pilots get Mute / Report (#38). Styled by hud.css `.board`.
 */
export function worldBoardView(world: World, v: BoardSource): BoardView {
  const s = world.mode.state;
  const { pilots, ...state } = v;
  const model = boardModel({
    ...state,
    robots: world.robots.map((r) => ({ id: r.id, name: r.name, team: r.team, alive: r.alive, isBot: r.isBot, kills: r.kills, assists: r.assists, damageDealt: r.damageDealt, objectiveActions: r.objectiveActions, rank: r.stats.rank })),
    mode: { id: s.id, score: s.score, objectiveScore: s.objectiveScore, objectiveGoal: s.objectiveGoal, objectives: s.objectives },
  });
  return boardView(model, pilots);
}
