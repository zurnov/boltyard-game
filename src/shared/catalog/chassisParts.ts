// Frames and engines (PLAN.md §2.6). Frame weight is 0 (kept out of the weight sum).

import type { EngineDef, FrameDef, FrameType, PartClass } from './types';

function frame(
  id: string,
  name: string,
  cls: PartClass,
  type: FrameType,
  durability: number,
  speed: number,
  weightLimit: number,
  terrain: number,
  turnRate: number,
  price: number,
  unlockLevel: number,
  description: string,
): FrameDef {
  return { category: 'frame', id, name, cls, type, durability, speed, weightLimit, terrain, turnRate, price, unlockLevel, description, weight: 0 };
}

export const FRAMES: readonly FrameDef[] = [
  frame('scoot', 'Scoot', 'L', 'wheeler', 150, 11.5, 130, 0.2, 170, 400, 1, 'Four little wheels. The quickest thing in the yard.'),
  frame('drift', 'Drift', 'L', 'hover', 145, 10.0, 140, 1.0, 170, 900, 3, 'Hover skirt. Slides over water and rough ground.'),
  frame('stilt', 'Stilt', 'L', 'walker', 155, 10.5, 160, 0.5, 170, 1100, 5, 'Two springy legs that carry a surprising load.'),
  frame('dasher', 'Dasher', 'M', 'wheeler', 190, 9.5, 255, 0.2, 130, 1800, 6, 'Six-wheel runabout for mid-weight builds.'),
  frame('grinder', 'Grinder', 'M', 'tracker', 240, 8.5, 270, 0.6, 130, 2200, 8, 'Tracks that shrug off hits and pivot in place.'),
  frame('strut', 'Strut', 'M', 'walker', 210, 9.0, 295, 0.5, 130, 2500, 10, 'Four-legged strider with a big weight limit.'),
  frame('bulwark', 'Bulwark', 'H', 'tracker', 190, 6.5, 410, 0.6, 95, 4200, 14, 'Slab-sided tank tracks. Very hard to stop.'),
  frame('colossus', 'Colossus', 'H', 'walker', 195, 7.0, 450, 0.5, 95, 4800, 16, 'Stomping giant that hauls the heaviest kit.'),
  // Stage 7 (§2.6b): every class now has a wheeler, hover, tracker and walker.
  frame('crawler', 'Crawler', 'L', 'tracker', 175, 9.5, 145, 0.6, 170, 1300, 7, 'Stubby little tracks. The toughest light chassis.'),
  frame('skimmer', 'Skimmer', 'M', 'hover', 175, 8.0, 265, 1.0, 130, 2700, 11, 'Mid-size hover skirt. Ignores water and rough ground.'),
  frame('roller', 'Roller', 'H', 'wheeler', 185, 7.5, 400, 0.2, 95, 4500, 15, 'Big balloon wheels. The fastest heavy chassis.'),
  frame('raft', 'Raft', 'H', 'hover', 190, 6.0, 425, 1.0, 95, 5000, 17, 'A floating heavy deck. Slow, but nothing underfoot slows it.'),
];

function engine(id: string, name: string, speedMult: number, weightLimitMod: number, price: number, unlockLevel: number, description: string): EngineDef {
  return { category: 'engine', id, name, speedMult, weightLimitMod, price, unlockLevel, description, durability: 0, weight: 0 };
}

export const ENGINES: readonly EngineDef[] = [
  engine('stocker', 'Stocker', 1, 0, 200, 1, 'Plain, dependable engine block.'),
  engine('sprinter', 'Sprinter', 1.1, -25, 900, 4, '+10% speed, but the frame carries 25 less.'),
  engine('hauler', 'Hauler', 0.92, 40, 900, 4, '+40 weight limit at the cost of 8% speed.'),
];
