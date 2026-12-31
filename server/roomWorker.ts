// Issue #53: a room worker thread: one running match (server/RoomRunner.ts) with its own Rapier
// instance, so its ticks, bot route plans and snapshot encoding never hold up the sockets or the
// other rooms, and its memory goes back when the match ends (the worker is stopped).
// Started by server/roomHost.ts workerRoomHosts; bundled as dist-server/roomWorker.mjs.

import { parentPort } from 'node:worker_threads';
import { initPhysics } from '../src/sim/physics';
import { RoomRunner } from './RoomRunner';
import type { RoomBatch } from './roomProtocol';

if (!parentPort) throw new Error('server/roomWorker.ts runs as a worker thread (server/roomHost.ts)');
const port = parentPort;
// Messages posted meanwhile wait in the port until the listener is on.
await initPhysics();
const runner = new RoomRunner((m) => port.postMessage(m));
port.on('message', (b: RoomBatch) => runner.receive(b));
