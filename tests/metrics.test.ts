// Issue #52: the live server metrics behind /metrics and /status. Pure collector: rolling windows
// and counters fed by the server, and the Prometheus text the endpoint answers with.

import { describe, expect, it } from 'vitest';
import { LoopLag, prometheusText, spread, TickWindow, WireCounters, type DelayHistogram, type ServerMetrics } from '../server/metrics';

const sample: ServerMetrics = {
  build: 'abc1234',
  sim: 's9',
  startedAtMs: 1_700_000_000_000,
  uptimeS: 3600,
  draining: false,
  memory: { rss: 104857600, heapUsed: 52428800, heapTotal: 67108864, heapLimit: 335544320, external: 1048576 },
  loopLagMs: { p50: 10.5, p99: 21, max: 40 },
  capacity: { clients: 24, rooms: 4, maxRoomLoad: 0.5 },
  game: {
    clients: { new: 0, browse: 1, lobby: 0, match: 2, idle: 3 },
    rooms: { lobby: 0, starting: 0, running: 1, closed: 0 },
    roomLoad: 0.12,
    admitting: true,
    ticksDropped: 7,
    parties: 1,
    roomTicks: [{ room: 'Q7', mode: 'tdm', map: 'highmark', ticks: { count: 600, p50: 2, p99: 8, max: 12.5, over: 0 } }],
    rttMs: { count: 2, p50: 40, p90: 90, p99: 90, max: 90 },
    snapshotStalls: { count: 3, ms: 1500 },
  },
  wire: { bytesOut: 5000, bytesIn: 900, payloadBytesOut: 20000, messagesIn: 40, messagesOut: 60, connections: 7, open: 6 },
};

describe('the /metrics text (Prometheus exposition format)', () => {
  it('every metric with its help and type, in base units (seconds, bytes)', () => {
    expect(prometheusText(sample)).toBe(
      [
        '# HELP boltyard_build_info The build this server runs.',
        '# TYPE boltyard_build_info gauge',
        'boltyard_build_info{build="abc1234",sim="s9"} 1',
        '# HELP process_start_time_seconds When the server started (Unix time).',
        '# TYPE process_start_time_seconds gauge',
        'process_start_time_seconds 1700000000',
        '# HELP boltyard_uptime_seconds Seconds since the server started.',
        '# TYPE boltyard_uptime_seconds gauge',
        'boltyard_uptime_seconds 3600',
        '# HELP boltyard_draining 1 while the server drains before an update.',
        '# TYPE boltyard_draining gauge',
        'boltyard_draining 0',
        '# HELP process_resident_memory_bytes Resident memory of the server process.',
        '# TYPE process_resident_memory_bytes gauge',
        'process_resident_memory_bytes 104857600',
        '# HELP nodejs_heap_size_used_bytes JavaScript heap in use.',
        '# TYPE nodejs_heap_size_used_bytes gauge',
        'nodejs_heap_size_used_bytes 52428800',
        '# HELP nodejs_heap_size_total_bytes JavaScript heap reserved.',
        '# TYPE nodejs_heap_size_total_bytes gauge',
        'nodejs_heap_size_total_bytes 67108864',
        '# HELP nodejs_heap_size_limit_bytes Largest the JavaScript heap may grow (--max-old-space-size).',
        '# TYPE nodejs_heap_size_limit_bytes gauge',
        'nodejs_heap_size_limit_bytes 335544320',
        '# HELP nodejs_external_memory_bytes Memory held outside the JavaScript heap (buffers, WebAssembly).',
        '# TYPE nodejs_external_memory_bytes gauge',
        'nodejs_external_memory_bytes 1048576',
        '# HELP nodejs_eventloop_lag_p50_seconds Event-loop delay over the last 10 s, median.',
        '# TYPE nodejs_eventloop_lag_p50_seconds gauge',
        'nodejs_eventloop_lag_p50_seconds 0.0105',
        '# HELP nodejs_eventloop_lag_p99_seconds Event-loop delay over the last 10 s, 99th percentile.',
        '# TYPE nodejs_eventloop_lag_p99_seconds gauge',
        'nodejs_eventloop_lag_p99_seconds 0.021',
        '# HELP nodejs_eventloop_lag_max_seconds Event-loop delay over the last 10 s, worst.',
        '# TYPE nodejs_eventloop_lag_max_seconds gauge',
        'nodejs_eventloop_lag_max_seconds 0.04',
        '# HELP boltyard_clients Game sockets by state (new, browse, lobby, match, idle = garage party socket).',
        '# TYPE boltyard_clients gauge',
        'boltyard_clients{state="new"} 0',
        'boltyard_clients{state="browse"} 1',
        'boltyard_clients{state="lobby"} 0',
        'boltyard_clients{state="match"} 2',
        'boltyard_clients{state="idle"} 3',
        '# HELP boltyard_clients_max MAX_CLIENTS.',
        '# TYPE boltyard_clients_max gauge',
        'boltyard_clients_max 24',
        '# HELP boltyard_rooms Rooms by state.',
        '# TYPE boltyard_rooms gauge',
        'boltyard_rooms{state="lobby"} 0',
        'boltyard_rooms{state="starting"} 0',
        'boltyard_rooms{state="running"} 1',
        'boltyard_rooms{state="closed"} 0',
        '# HELP boltyard_rooms_max MAX_ROOMS.',
        '# TYPE boltyard_rooms_max gauge',
        'boltyard_rooms_max 4',
        '# HELP boltyard_room_cpu_ratio Share of the server thread the live rooms take at the measured cost of a room tick (last 10 s).',
        '# TYPE boltyard_room_cpu_ratio gauge',
        'boltyard_room_cpu_ratio 0.12',
        '# HELP boltyard_room_cpu_max_ratio MAX_ROOM_CPU: the share no new room may take the rooms past (0 = no CPU check).',
        '# TYPE boltyard_room_cpu_max_ratio gauge',
        'boltyard_room_cpu_max_ratio 0.5',
        '# HELP boltyard_rooms_admitting 1 while a new room may open (under MAX_ROOMS and MAX_ROOM_CPU, loop on time).',
        '# TYPE boltyard_rooms_admitting gauge',
        'boltyard_rooms_admitting 1',
        '# HELP boltyard_room_ticks_dropped_total Overdue room ticks dropped because the server loop fell behind.',
        '# TYPE boltyard_room_ticks_dropped_total counter',
        'boltyard_room_ticks_dropped_total 7',
        '# HELP boltyard_parties Garage parties.',
        '# TYPE boltyard_parties gauge',
        'boltyard_parties 1',
        '# HELP boltyard_room_tick_p50_seconds A running room\'s tick time over its last 600 ticks (10 s), median.',
        '# TYPE boltyard_room_tick_p50_seconds gauge',
        'boltyard_room_tick_p50_seconds{room="Q7",mode="tdm",map="highmark"} 0.002',
        '# HELP boltyard_room_tick_p99_seconds A running room\'s tick time over its last 600 ticks (10 s), 99th percentile.',
        '# TYPE boltyard_room_tick_p99_seconds gauge',
        'boltyard_room_tick_p99_seconds{room="Q7",mode="tdm",map="highmark"} 0.008',
        '# HELP boltyard_room_tick_max_seconds A running room\'s tick time over its last 600 ticks (10 s), worst.',
        '# TYPE boltyard_room_tick_max_seconds gauge',
        'boltyard_room_tick_max_seconds{room="Q7",mode="tdm",map="highmark"} 0.0125',
        '# HELP boltyard_room_ticks_over_budget A running room\'s ticks over 16.7 ms among its last 600.',
        '# TYPE boltyard_room_ticks_over_budget gauge',
        'boltyard_room_ticks_over_budget{room="Q7",mode="tdm",map="highmark"} 0',
        '# HELP boltyard_client_rtt_p50_seconds Ping the pilots in matches last reported, median.',
        '# TYPE boltyard_client_rtt_p50_seconds gauge',
        'boltyard_client_rtt_p50_seconds 0.04',
        '# HELP boltyard_client_rtt_p90_seconds Ping the pilots in matches last reported, 90th percentile.',
        '# TYPE boltyard_client_rtt_p90_seconds gauge',
        'boltyard_client_rtt_p90_seconds 0.09',
        '# HELP boltyard_client_rtt_p99_seconds Ping the pilots in matches last reported, 99th percentile.',
        '# TYPE boltyard_client_rtt_p99_seconds gauge',
        'boltyard_client_rtt_p99_seconds 0.09',
        '# HELP boltyard_client_rtt_max_seconds Ping the pilots in matches last reported, worst.',
        '# TYPE boltyard_client_rtt_max_seconds gauge',
        'boltyard_client_rtt_max_seconds 0.09',
        '# HELP boltyard_client_rtt_pilots Pilots in matches who have reported a ping.',
        '# TYPE boltyard_client_rtt_pilots gauge',
        'boltyard_client_rtt_pilots 2',
        '# HELP boltyard_snapshot_stalls_total Pauses in the stream of game updates that players\' games reported.',
        '# TYPE boltyard_snapshot_stalls_total counter',
        'boltyard_snapshot_stalls_total 3',
        '# HELP boltyard_snapshot_stall_seconds_total Length of those pauses, summed.',
        '# TYPE boltyard_snapshot_stall_seconds_total counter',
        'boltyard_snapshot_stall_seconds_total 1.5',
        '# HELP boltyard_ws_bytes_out_total Bytes the game sockets wrote to the wire (after compression).',
        '# TYPE boltyard_ws_bytes_out_total counter',
        'boltyard_ws_bytes_out_total 5000',
        '# HELP boltyard_ws_bytes_in_total Bytes the game sockets read from the wire.',
        '# TYPE boltyard_ws_bytes_in_total counter',
        'boltyard_ws_bytes_in_total 900',
        '# HELP boltyard_ws_payload_bytes_out_total Text the server sent on the game sockets, before compression.',
        '# TYPE boltyard_ws_payload_bytes_out_total counter',
        'boltyard_ws_payload_bytes_out_total 20000',
        '# HELP boltyard_ws_messages_in_total Messages received on the game sockets.',
        '# TYPE boltyard_ws_messages_in_total counter',
        'boltyard_ws_messages_in_total 40',
        '# HELP boltyard_ws_messages_out_total Messages sent on the game sockets.',
        '# TYPE boltyard_ws_messages_out_total counter',
        'boltyard_ws_messages_out_total 60',
        '# HELP boltyard_ws_connections_total Game sockets opened.',
        '# TYPE boltyard_ws_connections_total counter',
        'boltyard_ws_connections_total 7',
        '# HELP boltyard_ws_open Game sockets open now.',
        '# TYPE boltyard_ws_open gauge',
        'boltyard_ws_open 6',
        '',
      ].join('\n'),
    );
  });

  it('label values are escaped, an unbuilt server says so, and no room means no room lines', () => {
    const text = prometheusText({ ...sample, build: null, sim: null, game: { ...sample.game, roomTicks: [{ ...sample.game.roomTicks[0]!, room: 'a"b\\c\nd' }] } });
    expect(text).toContain('boltyard_build_info{build="unbuilt",sim="unchecked"} 1');
    expect(text).toContain('boltyard_room_tick_p50_seconds{room="a\\"b\\\\c\\nd",mode="tdm",map="highmark"} 0.002');
    const empty = prometheusText({ ...sample, game: { ...sample.game, roomTicks: [] } });
    expect(empty).toContain('# TYPE boltyard_room_tick_p99_seconds gauge\n# HELP boltyard_room_tick_max_seconds');
  });
});

describe('the spread of the pilots’ pings', () => {
  it('median, 90th and 99th percentile and worst of the values given', () => {
    expect(spread([120, 30, 40, 50, 60, 70, 80, 90, 100, 20])).toEqual({ count: 10, p50: 60, p90: 100, p99: 120, max: 120 });
  });

  it('nobody reporting: zeros', () => {
    expect(spread([])).toEqual({ count: 0, p50: 0, p90: 0, p99: 0, max: 0 });
  });
});

describe('the game socket’s wire counters', () => {
  it('bytes out and in are what the sockets really wrote and read (after compression), open or closed', () => {
    const w = new WireCounters();
    const a = { bytesWritten: 100, bytesRead: 40 };
    const b = { bytesWritten: 7, bytesRead: 3 };
    w.open(a);
    w.open(b);
    a.bytesWritten = 1000;
    expect(w.totals()).toMatchObject({ bytesOut: 1007, bytesIn: 43, connections: 2, open: 2 });
    a.bytesWritten = 1500;
    w.close(a);
    w.close(a);
    b.bytesRead = 13;
    expect(w.totals()).toMatchObject({ bytesOut: 1507, bytesIn: 53, connections: 2, open: 1 });
  });

  it('messages are counted with the text the server sent before compression', () => {
    const w = new WireCounters();
    w.messageIn();
    w.messageIn();
    w.messageOut(250);
    w.messageOut(50);
    expect(w.totals()).toEqual({ bytesOut: 0, bytesIn: 0, payloadBytesOut: 300, messagesIn: 2, messagesOut: 2, connections: 0, open: 0 });
  });
});

/** A stand-in for perf_hooks.monitorEventLoopDelay(): nanoseconds, cleared by reset(). */
function fakeHistogram(): DelayHistogram & { samples: number[] } {
  const h = {
    samples: [] as number[],
    get count() {
      return h.samples.length;
    },
    get max() {
      return h.samples.length ? Math.max(...h.samples) : 0;
    },
    percentile(p: number) {
      const s = [...h.samples].sort((a, b) => a - b);
      return s[Math.max(0, Math.ceil((p / 100) * s.length) - 1)] ?? 0;
    },
    reset() {
      h.samples = [];
    },
  };
  return h;
}

describe('the event-loop lag window', () => {
  it('before the first 10 s are over: the lag so far, in ms', () => {
    const h = fakeHistogram();
    h.samples.push(10e6, 11e6, 12e6, 50e6);
    const lag = new LoopLag(h);
    expect(lag.get()).toEqual({ p50: 11, p99: 50, max: 50 });
  });

  it('after a roll: the window that just ended, while the next one fills', () => {
    const h = fakeHistogram();
    const lag = new LoopLag(h);
    h.samples.push(10e6, 20e6, 30e6);
    lag.roll();
    expect(h.samples).toEqual([]);
    h.samples.push(900e6);
    expect(lag.get()).toEqual({ p50: 20, p99: 30, max: 30 });
    lag.roll();
    expect(lag.get()).toEqual({ p50: 900, p99: 900, max: 900 });
  });

  it('no samples yet: zeros', () => {
    expect(new LoopLag(fakeHistogram()).get()).toEqual({ p50: 0, p99: 0, max: 0 });
  });

  it('Node records the whole gap between its sampling timer’s runs: the sampling interval is taken off, so it says how late', () => {
    const h = fakeHistogram();
    h.samples.push(10.2e6, 15.6e6, 15.6e6, 60e6, 9.9e6);
    expect(new LoopLag(h, 10).get()).toEqual({ p50: 5.6, p99: 50, max: 50 });
  });
});

describe('a room’s tick window', () => {
  it('reports the median, 99th percentile and worst of the ticks it holds', () => {
    const w = new TickWindow(600);
    for (const ms of [3, 1, 2, 5, 4, 6, 8, 7, 10, 9]) w.push(ms);
    expect(w.summary()).toEqual({ count: 10, p50: 5, p99: 10, max: 10, over: 0 });
  });

  it('holds only the last ticks it has room for (10 s of play by default)', () => {
    const w = new TickWindow(4);
    for (const ms of [20, 1, 2, 3, 4]) w.push(ms);
    expect(w.summary()).toEqual({ count: 4, p50: 2, p99: 4, max: 4, over: 0 });
    expect(new TickWindow().capacity).toBe(600);
  });

  it('counts the ticks over a tick’s 16.7 ms budget', () => {
    const w = new TickWindow(10);
    for (const ms of [16, 16.6, 17, 30]) w.push(ms);
    expect(w.summary().over).toBe(2);
  });

  it('is empty before the first tick', () => {
    expect(new TickWindow().summary()).toEqual({ count: 0, p50: 0, p99: 0, max: 0, over: 0 });
  });
});
