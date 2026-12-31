// Bot preset builds in the v2 Loadout shape (§2.1). Registry keyed by id; add a preset with
// one registerBotPreset call. 16 original builds spanning light / medium / heavy and 2 / 4
// weapons, each with a play style the brain's range keeping and devices bring out.
// Presets are stored at upgrade level 0; ai/ranked.ts scales them to a robot rank.

import { validateLoadout, weaponModule as wm } from '../../shared/loadout';
import type { Rng } from '../../shared/rng';
import type { Loadout } from '../../shared/types';

export type BotWeightClass = 'light' | 'medium' | 'heavy';

export interface BotPreset {
  id: string;
  name: string;
  loadout: Loadout;
  /** Rough class for variety when picking a team (optional). */
  weight?: BotWeightClass;
  /** One-line description of how it plays. */
  style?: string;
}

const presets = new Map<string, BotPreset>();

export function registerBotPreset(p: BotPreset): void {
  const v = validateLoadout(p.loadout);
  if (!v.ok) throw new Error(`Bot preset "${p.id}" is invalid: ${v.errors.join('; ')}`);
  presets.set(p.id, p);
}

export function getBotPreset(id: string): BotPreset {
  const p = presets.get(id);
  if (!p) throw new Error(`Unknown bot preset "${id}"`);
  return p;
}

export function listBotPresets(): BotPreset[] {
  return [...presets.values()];
}

export function randomBotPreset(rng: Rng): BotPreset {
  return rng.pick(listBotPresets());
}

function build(name: string, frame: string, engine: string, shell: string, batteries: string[], head: string, weapons: Loadout['weapons'], devices: (string | null)[]): Loadout {
  return { name, chassis: { frame, engine }, body: { shell, batteries }, head, weapons, devices };
}

// --- registry lines ---
// Light, 2 weapons
registerBotPreset({
  id: 'patchwork',
  name: 'Patchwork',
  weight: 'light',
  style: 'Starter-style rapid fire skirmisher',
  loadout: build('Patchwork', 'scoot', 'stocker', 'tin', ['cell'], 'bucket', [wm('grip', 'rivet'), wm('grip', 'rivet')], ['mine', null]),
});
registerBotPreset({
  id: 'peppermill',
  name: 'Peppermill',
  weight: 'light',
  style: 'Shotgun + precision walker, tars chasers',
  loadout: build('Peppermill', 'stilt', 'stocker', 'tin', ['dynamo'], 'visor', [wm('grip', 'pepper'), wm('grip', 'dartline')], ['tarmine', null]),
});
registerBotPreset({
  id: 'sparky',
  name: 'Sparky',
  weight: 'light',
  style: 'Energy hover: zaps, leads needles, pings and drains',
  loadout: build('Sparky', 'drift', 'stocker', 'tin', ['cell'], 'lantern', [wm('twitch', 'zapper'), wm('grip', 'needle')], ['ping', 'drainmine']),
});
registerBotPreset({
  id: 'skitter',
  name: 'Skitter',
  weight: 'light',
  style: 'Fast cloaked flanker with spray and fizz',
  loadout: build('Skitter', 'scoot', 'stocker', 'tin', ['dynamo'], 'visor', [wm('grip', 'spritz'), wm('grip', 'fizz')], ['veil', null]),
});
// Low-tier light builds (Stage 5): only parts a level 1–4 player can own, so a new player's
// first battles are against robots like their own.
registerBotPreset({
  id: 'rattletrap',
  name: 'Rattletrap',
  weight: 'light',
  style: 'Rivet and scattergun rusher that pings ahead',
  loadout: build('Rattletrap', 'scoot', 'stocker', 'tin', ['cell'], 'visor', [wm('grip', 'rivet'), wm('grip', 'pepper')], ['ping', null]),
});
registerBotPreset({
  id: 'gnat',
  name: 'Gnat',
  weight: 'light',
  style: 'Hovering zapper with a rivet backup',
  loadout: build('Gnat', 'drift', 'stocker', 'tin', ['dynamo'], 'lantern', [wm('twitch', 'zapper'), wm('grip', 'rivet')], ['mine', null]),
});
registerBotPreset({
  id: 'picket',
  name: 'Picket',
  weight: 'light',
  style: 'Patient dart rifle with a rivet, mines its lane',
  loadout: build('Picket', 'scoot', 'hauler', 'tin', ['tank'], 'bucket', [wm('grip', 'dartline'), wm('grip', 'rivet')], ['mine', null]),
});
// Medium, 2 weapons
registerBotPreset({
  id: 'scorcher',
  name: 'Scorcher',
  weight: 'medium',
  style: 'Flame brawler on wheels',
  loadout: build('Scorcher', 'dasher', 'stocker', 'keg', ['tank'], 'visor', [wm('clamp', 'furnace'), wm('clamp', 'hammer')], ['mine', null]),
});
registerBotPreset({
  id: 'boomer',
  name: 'Boomer',
  weight: 'medium',
  style: 'Rocket volleys and wall-piercing shots behind a bulkhead',
  loadout: build('Boomer', 'grinder', 'hauler', 'keg', ['cell'], 'bucket', [wm('brute', 'volley'), wm('clamp', 'piercer')], ['bulkhead', null]),
});
registerBotPreset({
  id: 'longneck',
  name: 'Longneck',
  weight: 'medium',
  style: 'Mid-range marksman: lancet + piercer, radar, mines its perch',
  loadout: build('Longneck', 'strut', 'stocker', 'keg', ['tank'], 'periscope', [wm('clamp', 'lancet'), wm('clamp', 'piercer')], ['ping', 'mine']),
});
registerBotPreset({
  id: 'mauler',
  name: 'Mauler',
  weight: 'medium',
  style: 'Tracked close-range bruiser: flame and rockets',
  loadout: build('Mauler', 'grinder', 'stocker', 'keg', ['cell'], 'lantern', [wm('brute', 'furnace'), wm('brute', 'volley')], ['tarmine', 'bulkhead']),
});
// Heavy, 2 weapons
registerBotPreset({
  id: 'warden',
  name: 'Warden',
  weight: 'heavy',
  style: 'Slow artillery: haymaker + longshot, lob turret',
  loadout: build('Warden', 'bulwark', 'hauler', 'vault', ['tank'], 'visor', [wm('yoke', 'haymaker'), wm('sling', 'longshot')], ['lob', null]),
});
// 4 weapons
registerBotPreset({
  id: 'octopus',
  name: 'Octopus',
  weight: 'medium',
  style: 'Four light guns of every kind',
  loadout: build(
    'Octopus',
    'strut',
    'hauler',
    'octo',
    ['cell', 'dynamo'],
    'lantern',
    [wm('grip', 'rivet'), wm('grip', 'spritz'), wm('grip', 'fizz'), wm('grip', 'pepper')],
    ['mine', null],
  ),
});
registerBotPreset({
  id: 'torchbearer',
  name: 'Torchbearer',
  weight: 'medium',
  style: 'Sprayers and a zapper, cloaks in, torch turret on arrival',
  loadout: build(
    'Torchbearer',
    'strut',
    'hauler',
    'octo',
    ['tank', 'dynamo'],
    'bucket',
    [wm('grip', 'spritz'), wm('grip', 'spritz'), wm('twitch', 'zapper'), wm('grip', 'rivet')],
    ['torch', 'veil'],
  ),
});
registerBotPreset({
  id: 'quadgun',
  name: 'Quadgun',
  weight: 'heavy',
  style: 'Walking gun platform: drills, lancet, flame, pal turret',
  loadout: build(
    'Quadgun',
    'colossus',
    'hauler',
    'quad',
    ['cell', 'cell'],
    'periscope',
    [wm('clamp', 'hammer'), wm('clamp', 'hammer'), wm('clamp', 'lancet'), wm('brute', 'furnace')],
    ['pal', null],
  ),
});
registerBotPreset({
  id: 'bastion',
  name: 'Bastion',
  weight: 'heavy',
  style: 'Fortress of drills and rivets holding ground with a pal turret',
  loadout: build(
    'Bastion',
    'colossus',
    'hauler',
    'fortress',
    ['tank', 'cell'],
    'visor',
    [wm('clamp', 'hammer'), wm('clamp', 'hammer'), wm('grip', 'rivet'), wm('grip', 'rivet')],
    ['pal', null],
  ),
});
// Stage 7 — content pack 1 builds (§2.6b): the new frames, shells, mechanisms and barrel
// families across tiers (part levels 7–18), so bots show the new guns at every rank.
registerBotPreset({
  id: 'stitcher',
  name: 'Stitcher',
  weight: 'light',
  style: 'Tracked burst-rifle skirmisher with a bouncing Skipper for corners',
  loadout: build('Stitcher', 'crawler', 'stocker', 'crate', ['cell'], 'goggles', [wm('grip', 'stitch'), wm('steady', 'skipper')], ['mine', null]),
});
registerBotPreset({
  id: 'sparkplug',
  name: 'Sparkplug',
  weight: 'light',
  style: 'Close-in energy scattergun rusher with a burst rifle; tars its chasers',
  loadout: build('Sparkplug', 'stilt', 'stocker', 'crate', ['cell', 'dynamo'], 'kettle', [wm('grip', 'sparkler'), wm('grip', 'stitch')], ['tarmine', null]),
});
registerBotPreset({
  id: 'mortarman',
  name: 'Mortarman',
  weight: 'medium',
  style: 'Hovering mortar: drops Thumper shells over cover, Slugger up close',
  loadout: build('Mortarman', 'skimmer', 'hauler', 'boiler', ['tank'], 'beacon', [wm('clamp', 'thumper'), wm('brute', 'slugger')], ['ping', null]),
});
registerBotPreset({
  id: 'arcwelder',
  name: 'Arcwelder',
  weight: 'medium',
  style: 'Twin Arc brawler (bolts jump between huddled enemies) with a Slugger',
  loadout: build('Arcwelder', 'dasher', 'hauler', 'boiler', ['cell'], 'goggles', [wm('twin', 'arc'), wm('clamp', 'slugger')], ['tarmine', null]),
});
registerBotPreset({
  id: 'gatling',
  name: 'Gatling',
  weight: 'heavy',
  style: 'Rolling rotary gun: spins up the Churn and holds the trigger',
  loadout: build('Gatling', 'roller', 'hauler', 'citadel', ['tank', 'cell'], 'beacon', [wm('ram', 'churn'), wm('yoke', 'scatterpack')], ['bulkhead', null]),
});
registerBotPreset({
  id: 'lighthouse',
  name: 'Lighthouse',
  weight: 'heavy',
  style: 'Hover raft with a Sunbeam and cluster shells; rests the beam to recharge',
  loadout: build('Lighthouse', 'raft', 'hauler', 'citadel', ['cell', 'cell'], 'beacon', [wm('ram', 'sunbeam'), wm('sling', 'scatterpack')], ['ping', null]),
});
registerBotPreset({
  id: 'hailstorm',
  name: 'Hailstorm',
  weight: 'medium',
  style: 'Four light pack-1 guns: bursts, skippers and a sparkler',
  loadout: build(
    'Hailstorm',
    'strut',
    'hauler',
    'octo',
    ['cell', 'dynamo'],
    'kettle',
    [wm('grip', 'stitch'), wm('steady', 'skipper'), wm('grip', 'sparkler'), wm('grip', 'stitch')],
    ['mine', null],
  ),
});
