// One headless bot match from start whistle to end, with what the match tools report about it:
// how and when it ended, objective activity, the first fight (when, where, who hit first),
// robots that got stuck, and when each side first did each objective action. Used by
// `npm run sim` (scripts/headless-match.ts) and the side-swap test.
// Stage 11 measures: `contact` = seconds from the start whistle to the first robot-on-robot
// damage; `stuck` = robots that wanted to move but stayed within 1.5 m for 20 s or more at some
// point while alive and mobile (each robot counted once per match).
import type { MapDef } from '../src/shared/maps';
import type { PlayerSpec, Team, Vec3 } from '../src/shared/types';
import { BotController, World } from '../src/sim';
import type { SimEvent } from '../src/sim';
import { canMove } from '../src/sim/movement';
import type { SideRecord } from './side-stats';

export type EndClass = 'elimination' | 'objective' | 'timeout' | 'draw';

export interface BotMatchOptions {
  map: string | MapDef;
  mode: string;
  players: PlayerSpec[];
  seed: number;
  aimOriginRise?: number;
  /** Called once per robot when it is first counted stuck. */
  onStuck?: (line: string) => void;
}

export interface BotMatchResult {
  /** Match length after the 5 s countdown. */
  time: number;
  ended: boolean;
  end: EndClass;
  endReason: string;
  winner: Team | 'draw';
  score: { red: number; blue: number };
  /** Objective banners by text, counted. */
  obj: Record<string, number>;
  pickups: number;
  pads: number;
  props: number;
  /** Seconds from the whistle to the first robot-on-robot damage; -1 if none. */
  contact: number;
  stuck: number;
  objectiveGoal: number;
  /** Objective points per team at the end (King of the Yard; 0 in modes without a points goal). */
  objScore: { red: number; blue: number };
  /** The first fight for the side tables (SideRecord.contact). */
  firstContact: SideRecord['contact'];
  /** Where the first fight was: the midpoint of the hitter and the robot hit. */
  firstContactPos: Vec3 | null;
  objectives: SideRecord['objectives'];
}

const MAX_TICKS = 60 * 60 * 8;
/** A first fight further than this from every contested point is 'elsewhere'. */
const ZONE_RADIUS = 20;

function classify(reason: string): EndClass {
  if (reason === 'elimination') return 'elimination';
  if (reason === 'time') return 'timeout';
  if (reason === 'batteries delivered' || reason === 'bomb detonated' || reason === 'objective') return 'objective';
  return 'draw';
}

/** Share of the way from red's base (0) to blue's base (1), measured along the line between them. */
function alongBases(map: MapDef, p: Vec3): number {
  const a = map.bases.red;
  const b = map.bases.blue;
  const dx = b[0] - a[0];
  const dz = b[2] - a[2];
  const len2 = dx * dx + dz * dz;
  return len2 > 0 ? ((p[0] - a[0]) * dx + (p[2] - a[2]) * dz) / len2 : 0.5;
}

/** The nearest contested point the map declares within ZONE_RADIUS (3D), else 'elsewhere'. */
function zoneOf(map: MapDef, p: Vec3): string {
  let best = 'elsewhere';
  let bestD = ZONE_RADIUS;
  for (const c of map.fairness?.contested ?? []) {
    const d = Math.hypot(p[0] - c.pos[0], p[1] - c.pos[1], p[2] - c.pos[2]);
    if (d < bestD) {
      bestD = d;
      best = c.name;
    }
  }
  return best;
}

export async function playBotMatch(opts: BotMatchOptions): Promise<BotMatchResult> {
  const world = await World.create({ map: opts.map, mode: opts.mode, players: opts.players, seed: opts.seed, aimOriginRise: opts.aimOriginRise });
  try {
    const bots = BotController.forWorld(world);
    const counts: Record<string, number> = {};
    const obj: Record<string, number> = {};
    const objectives: SideRecord['objectives'] = [];
    let ticks = 0;
    let startT = -1;
    let contact = -1;
    let firstContact: SideRecord['contact'] = null;
    let firstContactPos: Vec3 | null = null;
    // stuck: per robot, last position it moved 1.5 m away from and when
    const anchor = new Map<number, { pos: [number, number]; t: number }>();
    const stuck = new Set<number>();
    while (world.mode.phase !== 'ended' && ticks < MAX_TICKS) {
      const inputs = bots.computeInputs(world);
      world.step(inputs);
      ticks++;
      for (const e of world.drainEvents() as SimEvent[]) {
        counts[e.type] = (counts[e.type] ?? 0) + 1;
        if (e.type === 'matchStart') startT = world.time;
        if (e.type === 'modeMessage') {
          obj[e.text] = (obj[e.text] ?? 0) + 1;
          const team = e.team;
          if (team && startT >= 0 && !objectives.some((x) => x.team === team && x.text === e.text)) objectives.push({ text: e.text, team, time: world.time - startT });
        }
        if (e.type === 'damage' && contact < 0 && startT >= 0 && e.sourceId !== null && e.sourceId !== e.targetId) {
          contact = world.time - startT;
          const src = world.getRobot(e.sourceId);
          const tgt = world.getRobot(e.targetId);
          if (src && tgt) {
            const p: Vec3 = [(src.pos[0] + tgt.pos[0]) / 2, (src.pos[1] + tgt.pos[1]) / 2, (src.pos[2] + tgt.pos[2]) / 2];
            firstContactPos = p;
            firstContact = { time: contact, along: alongBases(world.map, p), zone: zoneOf(world.map, p), team: src.team };
          }
        }
      }
      if (startT < 0 || ticks % 30 !== 0) continue;
      for (const r of world.robots) {
        if (!r.alive) {
          anchor.delete(r.id);
          continue;
        }
        const inp = inputs.get(r.id);
        const wants = !!inp && Math.hypot(inp.moveX, inp.moveY) > 0.1 && !inp.interact && canMove(r);
        const a = anchor.get(r.id);
        if (!a || Math.hypot(r.pos[0] - a.pos[0], r.pos[2] - a.pos[1]) > 1.5 || !wants) anchor.set(r.id, { pos: [r.pos[0], r.pos[2]], t: world.time });
        else if (world.time - a.t >= 20 && !stuck.has(r.id)) {
          stuck.add(r.id);
          opts.onStuck?.(`robot ${r.id} (${r.team}) at ${r.pos.map((v) => v.toFixed(1)).join(', ')} t=${(world.time - startT).toFixed(0)}s`);
        }
      }
    }
    const s = world.mode.state;
    const ended = s.phase === 'ended';
    const w = s.winner;
    return {
      time: world.time - 5,
      ended,
      end: ended ? classify(s.endReason) : 'draw',
      endReason: s.endReason,
      winner: w === 'red' || w === 'blue' ? w : 'draw',
      score: { red: s.score.red, blue: s.score.blue },
      obj,
      pickups: counts['pickupTaken'] ?? 0,
      pads: counts['jumpPadLaunch'] ?? 0,
      props: counts['propDestroyed'] ?? 0,
      contact,
      stuck: stuck.size,
      objectiveGoal: s.objectiveGoal,
      objScore: { ...s.objectiveScore },
      firstContact,
      firstContactPos,
      objectives,
    };
  } finally {
    world.dispose();
  }
}
