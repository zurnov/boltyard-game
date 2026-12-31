// Varied assembled robots for the gallery, part icons and screenshots. Every part id appears
// in at least one of them. Indices 0–7 are the MVP robots; PACK1_SHOWCASE (appended, 8+)
// mixes the Stage 7 content-pack parts with MVP ones.
import type { Loadout } from '../../../shared/types';

const w = (mechanism: string, barrel: string) => ({ mechanism, barrels: [barrel] });
/** Twin carries two barrels (the same id twice unless given two). */
const tw = (a: string, b = a) => ({ mechanism: 'twin', barrels: [a, b] });

/** Content pack 1 (§2.6b) part ids by gallery category — independent of catalogue data. */
export const PACK1: Record<string, string[]> = {
  frame: ['crawler', 'skimmer', 'roller', 'raft'],
  shell: ['crate', 'boiler', 'citadel'],
  head: ['kettle', 'goggles', 'beacon'],
  mechanism: ['steady', 'twin', 'ram'],
  barrel: ['sparkler', 'skipper', 'stitch', 'arc', 'thumper', 'slugger', 'churn', 'sunbeam', 'scatterpack'],
};

export const PACK1_SHOWCASE: Loadout[] = [
  {
    name: 'Brick',
    chassis: { frame: 'crawler', engine: 'stocker' },
    body: { shell: 'crate', batteries: ['cell', 'dynamo'] },
    head: 'goggles',
    weapons: [w('steady', 'sparkler'), w('twitch', 'stitch')],
    devices: ['mine', null],
  },
  {
    name: 'Kettledrum',
    chassis: { frame: 'skimmer', engine: 'sprinter' },
    body: { shell: 'boiler', batteries: ['tank', 'cell'] },
    head: 'kettle',
    weapons: [tw('arc'), w('clamp', 'thumper')],
    devices: ['ping', null],
  },
  {
    name: 'Steamhammer',
    chassis: { frame: 'roller', engine: 'hauler' },
    body: { shell: 'citadel', batteries: ['tank', 'tank'] },
    head: 'beacon',
    weapons: [w('ram', 'churn'), w('yoke', 'sunbeam')],
    devices: ['bulkhead', 'lob'],
  },
  {
    name: 'Ferryman',
    chassis: { frame: 'raft', engine: 'hauler' },
    body: { shell: 'vault', batteries: ['tank'] },
    head: 'lantern',
    weapons: [w('ram', 'scatterpack'), w('sling', 'churn')],
    devices: ['pal', null],
    paint: { all: '#e0c79a' },
  },
  {
    name: 'Pip',
    chassis: { frame: 'stilt', engine: 'sprinter' },
    body: { shell: 'crate', batteries: ['cell', 'cell'] },
    head: 'kettle',
    weapons: [w('grip', 'skipper'), w('steady', 'sparkler')],
    devices: ['veil', null],
    paint: { all: '#6aa6cf', chassis: '#d98a52' },
  },
  {
    name: 'Duster',
    chassis: { frame: 'dasher', engine: 'stocker' },
    body: { shell: 'boiler', batteries: ['dynamo', 'cell'] },
    head: 'goggles',
    weapons: [tw('slugger'), w('brute', 'arc')],
    devices: ['tarmine', 'ping'],
    paint: { all: '#d98a52', chassis: '#4f9e94' },
  },
];

export const SHOWCASE: Loadout[] = [
  {
    name: 'Patch',
    chassis: { frame: 'scoot', engine: 'stocker' },
    body: { shell: 'tin', batteries: ['cell'] },
    head: 'bucket',
    weapons: [w('grip', 'rivet'), w('grip', 'rivet')],
    devices: ['mine', null],
  },
  {
    name: 'Rally Rex',
    chassis: { frame: 'dasher', engine: 'sprinter' },
    body: { shell: 'keg', batteries: ['dynamo'] },
    head: 'visor',
    weapons: [w('clamp', 'hammer'), w('brute', 'furnace')],
    devices: ['pal', 'ping'],
    paint: { all: '#e2a73c', chassis: '#4f9e94' },
  },
  {
    name: 'Skitter',
    chassis: { frame: 'strut', engine: 'stocker' },
    body: { shell: 'octo', batteries: ['cell', 'dynamo'] },
    head: 'lantern',
    weapons: [w('grip', 'zapper'), w('twitch', 'pepper'), w('grip', 'fizz'), w('twitch', 'spritz')],
    devices: ['veil', 'mine'],
    paint: { all: '#6aa6cf', chassis: '#e0c79a' },
  },
  {
    name: 'Old Stomper',
    chassis: { frame: 'colossus', engine: 'hauler' },
    body: { shell: 'vault', batteries: ['tank'] },
    head: 'periscope',
    weapons: [w('yoke', 'haymaker'), w('sling', 'longshot')],
    devices: ['bulkhead', null],
    paint: { all: '#c4573d', chassis: '#7e8c96' },
  },
  {
    name: 'Tankard',
    chassis: { frame: 'bulwark', engine: 'hauler' },
    body: { shell: 'fortress', batteries: ['tank', 'tank'] },
    head: 'bucket',
    weapons: [w('yoke', 'slag'), w('yoke', 'haymaker'), w('sling', 'longshot'), w('sling', 'slag')],
    devices: ['lob', 'drainmine'],
    paint: { all: '#8a9a4a', chassis: '#d8d2c4' },
  },
  {
    name: 'Wisp',
    chassis: { frame: 'drift', engine: 'sprinter' },
    body: { shell: 'tin', batteries: ['dynamo'] },
    head: 'visor',
    weapons: [w('grip', 'dartline'), w('twitch', 'needle')],
    devices: ['torch', null],
    paint: { all: '#e0c79a', chassis: '#9a6fa8' },
  },
  {
    name: 'Grub',
    chassis: { frame: 'grinder', engine: 'stocker' },
    body: { shell: 'quad', batteries: ['cell', 'tank'] },
    head: 'periscope',
    weapons: [w('clamp', 'volley'), w('brute', 'piercer'), w('clamp', 'lancet'), w('brute', 'hammer')],
    devices: ['tarmine', null],
    paint: { all: '#d98a52', chassis: '#4f9e94' },
  },
  {
    name: 'Heron',
    chassis: { frame: 'stilt', engine: 'sprinter' },
    body: { shell: 'keg', batteries: ['cell'] },
    head: 'lantern',
    weapons: [w('clamp', 'lancet'), w('clamp', 'volley')],
    devices: ['ping', 'mine'],
    paint: { all: '#d8d2c4', chassis: '#c4573d' },
  },
  ...PACK1_SHOWCASE,
];
