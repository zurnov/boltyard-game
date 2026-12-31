// Worker thread for tests/terrain.test.ts: bakes every map with terrain in a fresh thread (as a
// room worker does, issue #53) and posts back [id, terrainHash] for each.
import { parentPort } from 'node:worker_threads';
import { terrainMaps } from '../../src/shared/maps/devMaps';
import { bakeTerrain, terrainHash } from '../../src/shared/maps/terrain';

parentPort!.postMessage(terrainMaps().map((m) => [m.id, terrainHash(bakeTerrain(m.terrain!))]));
