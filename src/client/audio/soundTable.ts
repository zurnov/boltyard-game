// The sound table: which built sound (an id in public/audio/manifest.json, recipe in
// assets-src/audio/sounds.json) the game plays for each weapon, device, pick-up, chassis kind,
// UI action and sim event. Pure data, no audio code; Sfx.ts reads it, tests/soundTable.test.ts
// proves every catalog entry and event type is covered.

import { getBarrel, isPart } from '../../shared/catalog';
import type { BarrelFamily, FrameType } from '../../shared/catalog';
import type { SimEvent } from '../../sim/events';

/** Weapons with a voice of their own (barrel ids; turret device ids fire through `shot`). */
const WEAPON_SOUND: Record<string, string> = {
  rivet: 'rivet',
  pepper: 'pepper',
  zapper: 'zapper',
  dartline: 'dartline',
  needle: 'needle',
  fizz: 'fizz',
  spritz: 'spritz',
  hammer: 'hammer',
  furnace: 'flameStart',
  lancet: 'lancet',
  volley: 'volley',
  piercer: 'piercer',
  longshot: 'longshot',
  haymaker: 'haymaker',
  slag: 'slag',
  sparkler: 'sparkler',
  skipper: 'skipper',
  stitch: 'stitch',
  arc: 'arc',
  thumper: 'thumper',
  slugger: 'slugger',
  churn: 'churn',
  sunbeam: 'beamOn',
  scatterpack: 'scatterpack',
  // deployed turrets
  pal: 'pal',
  torch: 'flameStart',
  lob: 'volley',
};

/** Fallback by family, for a barrel without its own entry. */
export const FAMILY_SOUND: Record<BarrelFamily, string> = {
  rapid: 'rivet',
  pellets: 'pepper',
  precision: 'dartline',
  projectile: 'needle',
  aoe: 'volley',
  cone: 'flameStart',
  penetrating: 'piercer',
  ricochet: 'skipper',
  burst: 'stitch',
  chain: 'arc',
  lob: 'thumper',
  spinup: 'churn',
  beam: 'beamOn',
  cluster: 'scatterpack',
};

/** The sound of one shot (or, for the flame and the beam, its start) of a weapon or turret. */
export function weaponSound(weaponId: string): string {
  const own = WEAPON_SOUND[weaponId];
  if (own) return own;
  if (isPart(weaponId, 'barrel')) {
    const b = getBarrel(weaponId);
    if (b.energy && b.family === 'rapid') return 'zapper';
    if (b.energy && b.family === 'precision') return 'lancet';
    return FAMILY_SOUND[b.family] ?? 'rivet';
  }
  return 'rivet';
}

/**
 * Weapons whose fire is a held loop (start sound + loop + fade), keyed by weapon id: the flame
 * runs while its cone keeps firing; the beam while `beamOn` (its stop plays beamOff).
 */
export const SUSTAINED: Record<string, { loop: string }> = {
  furnace: { loop: 'flameLoop' },
  torch: { loop: 'flameLoop' },
  sunbeam: { loop: 'beamLoop' },
};

const DEVICE_SOUND: Record<string, string> = {
  mine: 'devMine',
  drainmine: 'devMine',
  tarmine: 'devMine',
  pal: 'devDeploy',
  torch: 'devDeploy',
  lob: 'devDeploy',
  bulkhead: 'devWall',
  ping: 'devPing',
  veil: 'devVeil',
};

/** The sound of placing or using a device. */
export function deviceSound(deviceId: string): string {
  return DEVICE_SOUND[deviceId] ?? 'devDeploy';
}

export const PICKUP_SOUND: Record<string, string> = { energy: 'pickEnergy', repair: 'pickRepair', ammo: 'pickAmmo', speed: 'pickSpeed' };

/**
 * Movement per chassis kind: an engine loop (and a rolling texture under it) that follows speed,
 * or, for legs, a footfall per stride.
 */
export const MOVEMENT: Record<FrameType, { engine?: string; texture?: string; step?: string }> = {
  wheeler: { engine: 'engineWheels', texture: 'roll' },
  tracker: { engine: 'engineTracks', texture: 'roll' },
  hover: { engine: 'engineHover' },
  walker: { step: 'step' },
};

export type UiSound = 'click' | 'hover' | 'confirm' | 'error' | 'purchase' | 'upgrade' | 'callout';
export const UI_SOUND: Record<UiSound, string> = {
  click: 'uiClick',
  hover: 'uiHover',
  confirm: 'uiConfirm',
  error: 'uiError',
  purchase: 'purchase',
  upgrade: 'upgrade',
  callout: 'callout',
};

/**
 * Every sim event type and the sounds it can play (Sfx.onEvent picks among them); [] means
 * deliberately silent. Typed over the event union, so a new event type will not compile until
 * it is listed here.
 */
export const EVENT_SOUNDS: Record<SimEvent['type'], readonly string[]> = {
  shot: [...new Set(Object.values(WEAPON_SOUND))].filter((s) => s !== 'beamOn').concat('hitWorld'),
  coneShot: ['flameStart', 'flameLoop', 'spritz'],
  projectileSpawned: ['volley', 'fizz', 'needle', 'skipper', 'slugger', 'haymaker', 'thumper', 'scatterpack'],
  explosion: ['explosion', 'explosionSmall', 'explosionBig', 'slugHit', 'bomblet'],
  damage: ['hitMetal', 'hitMe', 'hitTick'],
  moduleDestroyed: ['moduleBreak'],
  juryRigged: ['uiConfirm'],
  controlsReversed: ['warnTone'],
  robotDestroyed: ['explosionBig', 'killConfirm'],
  weaponToggled: ['toggleOn', 'toggleOff'],
  outOfAmmo: ['outOfAmmo'],
  deviceUsed: [...new Set(Object.values(DEVICE_SOUND))],
  deviceExpired: ['explosionSmall'],
  mineTriggered: ['drain', 'tar'],
  pickupSpawned: ['pickupSpawn'],
  pickupTaken: Object.values(PICKUP_SOUND),
  matchStart: ['countGo'],
  matchEnd: ['victory', 'defeat', 'draw'],
  modeMessage: ['objGood', 'objBad', 'objNeutral', 'warnTone'],
  jumpPadLaunch: ['jumpPad'],
  elevatorDeparted: ['elevator'],
  propDamaged: ['hitWorld'],
  propDestroyed: ['propBreak', 'explosion'],
  projectileExpired: [],
  deviceDamaged: ['hitWorld', 'hitMetal'],
  mineArmed: ['mineArm'],
  turretActivated: ['turretOn'],
  statusApplied: ['drain', 'tar'],
  veilEnded: ['veilEnd'],
  robotRepaired: ['pickRepair'],
  deviceDenied: ['uiError'],
  beamStart: ['beamOn', 'beamLoop'],
  beamStop: ['beamOff'],
  chainJump: ['arcJump'],
  ricochet: ['ricochet'],
  lobLaunch: [],
  clusterSplit: ['clusterPop'],
  holdSecond: [],
  holdPoint: [],
};
