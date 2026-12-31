// Public sim entry point for client, server and tests.

export { World, type WorldOptions, type WorldSnapshot } from './World';
export { Robot } from './Robot';
export type { SimEvent } from './events';
export { BotBrain, BotController, DIFFICULTY, DIFFICULTY_PROFILES, TeamBoard } from './ai/BotBrain';
export { buildBotTeam, buildRoster, buildTestYardRoster } from './ai/roster';
export { rankedBuilds, rankedLoadout } from './ai/ranked';
export { getBotPreset, listBotPresets, registerBotPreset } from './ai/presets';
export { createMode, hasMode, listModes, modeFitsMap, registerMode } from './modes';
export { registerBarrelFamily } from './weapons';
export { registerPickupType } from './pickups';
export { registerDevice } from './devices';
export { initPhysics } from './physics';
