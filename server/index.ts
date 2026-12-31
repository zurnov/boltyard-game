// BOLTYARD online server (Stage 6): authoritative 5v5 rooms on THIS machine.
//
//   npm run server                       # ws://127.0.0.1:8787 (this computer only)
//   npm run server -- --host 0.0.0.0     # also reachable from the home network
//   npm run server -- --port 9000 --lobby 5
//
// Options (or env HOST / PORT): --host <addr> (default 127.0.0.1), --port <n> (8787),
// --lobby <seconds> (20; the match starts at once when 10 humans are in),
// --mode <id> / --map <id> (force instead of the random quick-play pool; for tests),
// --telemetry <folder> (write the telemetry log there, as the production entry does in
// DATA_DIR/telemetry; off by default — see server/TelemetryLog.ts and `npm run telemetry`),
// --workers <n> (or ROOM_WORKERS; issue #53: each match in a worker thread, default the cores but one; 0 = this thread).
// GET http://host:port/status returns a small JSON status (rooms, players, tick cost).
// Imports only src/sim and src/shared (via the core in GameServer.ts).

import { createServer, type IncomingMessage } from 'node:http';
import { availableParallelism } from 'node:os';
import { WebSocketServer, type WebSocket } from 'ws';
import { DEFAULT_PORT, MAX_CLIENT_MESSAGE_BYTES } from '../src/shared/net/protocol';
import { initPhysics } from '../src/sim/physics';
import { installCrashGuard } from './crashGuard';
import { GameServer } from './GameServer';
import { LoopMeter } from './LoopMeter';
import { workerRoomHosts } from './roomHost';
import { compressMessage, DEFLATE_CONCURRENCY } from './socketHealth';
import { TelemetryLog } from './TelemetryLog';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const host = arg('host') ?? process.env.HOST ?? '127.0.0.1';
const port = Number(arg('port') ?? process.env.PORT ?? DEFAULT_PORT);
const lobbySeconds = Math.max(0, Number(arg('lobby') ?? 20));

// Errors outside rooms are logged and the server keeps serving; fatal ones still exit (crashGuard.ts).
const guard = installCrashGuard({ log: (s) => console.log(s) });
await initPhysics();
const telemetryDir = arg('telemetry');
const telemetry = telemetryDir ? TelemetryLog.open({ dir: telemetryDir }) : null;
const meter = new LoopMeter();
// Issue #53: --workers <n> (or ROOM_WORKERS): each match in a worker thread; default the cores but one, 0 = all on this thread.
const workers = Math.max(0, Number(arg('workers') ?? process.env.ROOM_WORKERS ?? availableParallelism() - 1) || 0);
const game = new GameServer({
  lobbySeconds,
  mode: arg('mode'),
  map: arg('map'),
  telemetry: telemetry ? (r) => telemetry.write(r) : undefined,
  ...(workers ? { roomHost: workerRoomHosts(), roomCores: workers } : {}),
});

const http = createServer((req, res) => {
  if (req.url === '/status') {
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify({ ...(game.status() as object), process: meter.status() }));
    return;
  }
  res.writeHead(200, { 'content-type': 'text/plain' });
  res.end('BOLTYARD online server. Open the game and choose "Online battle".\n');
});

const wss = new WebSocketServer({
  server: http,
  maxPayload: MAX_CLIENT_MESSAGE_BYTES,
  // Snapshots are JSON deltas; deflate shrinks them ~3x. Small messages are not compressed
  // (by size in conn.send: ws's threshold needs no context takeover). Issue #136: socketHealth.ts.
  perMessageDeflate: { serverMaxWindowBits: 13, concurrencyLimit: DEFLATE_CONCURRENCY },
});

wss.on('connection', (ws: WebSocket, req: IncomingMessage) => {
  const conn = {
    send: (s: string) => ws.send(s, { compress: compressMessage(s) }),
    close: (code?: number, reason?: string) => ws.close(code, reason),
    get bufferedAmount() {
      return ws.bufferedAmount;
    },
    // Issue #136: the TCP socket's part (bytes the network has not taken), apart from the deflate queue.
    get wireBuffered() {
      return req.socket.writableLength;
    },
  };
  game.connect(conn, performance.now());
  ws.on('message', (data, isBinary) => {
    const text = isBinary ? new Uint8Array(0) : data.toString();
    game.message(conn, text, isBinary, performance.now());
  });
  ws.on('close', () => game.disconnect(conn, performance.now()));
  ws.on('error', () => game.disconnect(conn, performance.now()));
});

// Fixed-rate loop: rooms accumulate real time and run whole 60 Hz ticks.
// Issue #51: the loop's gaps and cost, and the process's CPU and memory, go in /status.
setInterval(() => meter.run(performance.now(), (now) => game.update(now)), 4);

http.listen(port, host, () => {
  guard.serving();
  const where = host === '0.0.0.0' ? `ws://<this computer's LAN address>:${port} (all interfaces)` : `ws://${host === '127.0.0.1' ? 'localhost' : host}:${port}`;
  console.log(`[boltyard] online server listening on ${where}; lobby ${lobbySeconds} s`);
});

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => {
    for (const r of game.rooms.values()) r.close('server shutting down');
    wss.close();
    http.close();
    void Promise.resolve(telemetry?.close()).then(() => process.exit(0));
  });
}
