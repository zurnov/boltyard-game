// Issue #53: where a room's match runs. A RoomHost carries RoomBatch messages to a RoomRunner and
// its RoomReply messages back: in a worker thread of its own (workerRoomHosts, the server), or on
// this thread with the same copying and the same asynchrony (InlineRoomHost, tests).

import { Worker } from 'node:worker_threads';
import { RoomRunner } from './RoomRunner';
import type { RoomBatch, RoomReply } from './roomProtocol';

/** A room worker's own V8 heap figures (bytes) and CPU time so far (µs). */
export interface WorkerUsage {
  heapUsed: number;
  heapTotal: number;
  mallocedMemory: number;
  externalMemory: number;
  cpuUs: number;
}

export interface RoomHost {
  /** Start listening: each reply, and (once) the host dying on its own. */
  listen(reply: (m: RoomReply) => void, died: (err: Error) => void): void;
  post(batch: RoomBatch): void;
  /** Stop it now (its room is done with, or it crashed). Nothing is heard from it afterwards. */
  terminate(): void;
  /** A worker thread's own V8 heap (bytes) and CPU time (µs) so far (measurements). */
  usage?(): Promise<WorkerUsage>;
}

/** A new host for each match that starts. */
export type RoomHostFactory = () => RoomHost;

/**
 * A room's runner on this thread, behind the same boundary as a worker: every message is
 * structured-cloned and delivered on a later turn of the event loop. Tests reach the runner.
 */
export class InlineRoomHost implements RoomHost {
  readonly runner: RoomRunner;
  private reply: ((m: RoomReply) => void) | null = null;
  private dead = false;

  constructor() {
    this.runner = new RoomRunner((m) => {
      const copy = structuredClone(m);
      setImmediate(() => {
        if (!this.dead) this.reply?.(copy);
      });
    });
  }

  listen(reply: (m: RoomReply) => void): void {
    this.reply = reply;
  }

  post(batch: RoomBatch): void {
    const copy = structuredClone(batch);
    setImmediate(() => {
      if (!this.dead) this.runner.receive(copy);
    });
  }

  terminate(): void {
    this.dead = true;
    this.runner.dispose();
  }
}

/**
 * A room worker's young generation (MB). V8's default let each worker's heap reach ~63 MB for
 * ~31 MB live; 8 MB brings it to ~40 MB (about 22 MB less memory a room) with the same tick costs
 * (npm run check:room-workers, 2026-11-15); 4 MB made ticks slower (collections too often).
 */
export const ROOM_WORKER_YOUNG_MB = 8;

/** A room in a worker thread (server/roomWorker.ts; the built server's dist-server/roomWorker.mjs). */
class WorkerRoomHost implements RoomHost {
  private readonly worker: Worker;
  private ended = false;

  constructor(entry: URL, execArgv: string[], heapMb: number | undefined) {
    const resourceLimits = { maxYoungGenerationSizeMb: ROOM_WORKER_YOUNG_MB, ...(heapMb ? { maxOldGenerationSizeMb: heapMb } : {}) };
    this.worker = new Worker(entry, { execArgv, name: 'boltyard-room', resourceLimits });
  }

  listen(reply: (m: RoomReply) => void, died: (err: Error) => void): void {
    const gone = (err: Error): void => {
      if (this.ended) return;
      this.ended = true;
      died(err);
    };
    this.worker.on('message', (m: RoomReply) => {
      if (!this.ended) reply(m);
    });
    this.worker.on('error', (err) => gone(err instanceof Error ? err : new Error(String(err))));
    this.worker.on('exit', (code) => gone(new Error(`the room's worker thread stopped (exit code ${code})`)));
  }

  post(batch: RoomBatch): void {
    if (!this.ended) this.worker.postMessage(batch);
  }

  terminate(): void {
    this.ended = true;
    void this.worker.terminate();
  }

  async usage(): Promise<WorkerUsage> {
    const [h, cpu] = await Promise.all([this.worker.getHeapStatistics(), this.worker.cpuUsage()]);
    return { heapUsed: h.used_heap_size, heapTotal: h.total_heap_size, mallocedMemory: h.malloced_memory, externalMemory: h.external_memory, cpuUs: cpu.user + cpu.system };
  }
}

/**
 * Hosts in worker threads. From the TypeScript sources (`npm run server`, tests, benchmarks) the
 * worker loads server/roomWorker.ts through tsx; from the bundle, roomWorker.mjs next to it.
 * `heapMb` caps each worker's V8 heap (ROOM_WORKER_HEAP_MB; unset: V8's default). `entry`: a
 * built roomWorker.mjs to load instead (measurements from the sources: a worker loading the
 * TypeScript through tsx carries the compiler too).
 */
export function workerRoomHosts(o: { heapMb?: number; entry?: URL } = {}): RoomHostFactory {
  const fromSource = !o.entry && import.meta.url.endsWith('.ts');
  const entry = o.entry ?? new URL(fromSource ? './roomWorker.ts' : './roomWorker.mjs', import.meta.url);
  const execArgv = fromSource ? ['--import', 'tsx'] : [];
  return () => new WorkerRoomHost(entry, execArgv, o.heapMb);
}

/** Inline hosts (tests). */
export function inlineRoomHosts(made?: (h: InlineRoomHost) => void): RoomHostFactory {
  return () => {
    const h = new InlineRoomHost();
    made?.(h);
    return h;
  };
}
