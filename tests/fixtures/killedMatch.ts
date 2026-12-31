// Child process for tests/owedPayKill.test.ts (issue #118, "a hard kill mid-match pays a draw from
// the last saved tally at the next start"): a real account store in <DATA_DIR> and a GameServer
// running a quick-play match for one signed-in pilot (fake socket), its tally kept every 200 ms.
// Once the pilot's robot has done something and a tally with it has been kept, it prints one JSON
// line {token, match} and plays on in real time, still writing tallies, until the test kills it.
// Run: node --import tsx tests/fixtures/killedMatch.ts <DATA_DIR>

import { Accounts } from '../../server/accounts';
import type { Conn } from '../../server/Client';
import { GameServer } from '../../server/GameServer';
import { defaultProfile } from '../../src/client/profile/model';
import { STARTER_LOADOUT, cloneLoadout } from '../../src/shared/loadout';
import { PROTOCOL_VERSION } from '../../src/shared/net/protocol';
import { initPhysics } from '../../src/sim/physics';
import { reportLoaded } from '../helpers';

const dir = process.argv[2]!;
await initPhysics();
const accounts = await Accounts.open({ dir, log: () => undefined, watch: false });
if (!accounts) throw new Error('account store did not open');
const s = new GameServer({ lobbySeconds: 1, log: () => undefined, mode: 'tdm', map: 'foundry2', accounts, owedSaveMs: 200 });
const made = await accounts.handle({ method: 'POST', path: '/api/account/create', ip: '198.51.100.7', body: { name: 'Wrench', profile: defaultProfile() } });
const token = made.body.token as string;

const sent: string[] = [];
const conn: Conn = { ip: '203.0.113.7', bufferedAmount: 0, send: (m) => void sent.push(m), close: () => undefined };
let now = 1000;
s.connect(conn, now);
s.message(conn, JSON.stringify({ t: 'hello', v: PROTOCOL_VERSION, name: 'x', loadout: cloneLoadout(STARTER_LOADOUT), level: 3, token }), false, now);
s.message(conn, JSON.stringify({ t: 'quick' }), false, now);

const tick = async (): Promise<void> => {
  now += 16;
  s.update(now);
  reportLoaded(s, now);
  if (now % 1000 < 16) s.message(conn, JSON.stringify({ t: 'ping', c: now }), false, now);
  await new Promise((r) => setImmediate(r)); // the room's start is async (the world loads)
};

// The match starts (lobby, loading, countdown), then the pilot's robot deals 1,000 damage with 2 kills and 1 objective.
let start: { config: { room: string; match: string } } | undefined;
for (let i = 0; i < 2000 && !start; i++) {
  await tick();
  start = sent.map((m) => JSON.parse(m) as { t: string; config: { room: string; match: string } }).find((m) => m.t === 'start');
}
if (!start) throw new Error('match did not start');
for (let i = 0; i < 300; i++) await tick();
const room = s.rooms.get(start.config.room)!;
for (const id of room.config!.humans) Object.assign(room.world!.getRobot(id)!, { damageDealt: 1000, kills: 2, objectiveActions: 1 });
// Past one more tally period (200 ms of server time): the tally with those counters is kept.
for (let i = 0; i < 30; i++) await tick();
process.stdout.write(`${JSON.stringify({ token, match: start.config.match })}\n`);
// Plays on in real time (tallies keep being written) until killed.
setInterval(() => void tick(), 16);
