# Telemetry and netcode diagnostics: what to record in live play

Research compiled 2026-11-12 for the rebith project (TypeScript browser client, authoritative Node.js server over WebSocket, shared fixed-tick simulation, friends-only audience).

**Legend**
- **[P]** = checked in a primary source (official docs, the studio's own write-up, or the spec). The link is given.
- **[S]** = only a secondary source, a search snippet, or a community guide. Treat as a lead, not a fact.
- **unverified** = could not be checked in any fetched source. Stated from general knowledge or reasoning, so confirm before relying on it.

Several primary pages returned HTTP 403, 404 or 504 during research (Valve's developer wiki, Riot's technology blog, Unity's Network Profiler manual). Claims that depend on them are marked **[S]**.

---

## Bottom line

**Metrics worth recording (about 14):**

1. RTT per client (median and p95 over a session), from a ping/pong pair.
2. RTT jitter (standard deviation or p95 minus median).
3. Clock offset estimate and its drift over the session.
4. Snapshot interarrival gaps on the client: count of gaps above 2x the send interval, and the largest gap.
5. Interpolation buffer underruns (count and total milliseconds spent extrapolating or holding).
6. Prediction correction count per minute, using a threshold (for example, a position error above a set distance at the acknowledged tick).
7. Correction magnitude histogram (position error at the acked tick, in world units).
8. Inputs re-simulated per reconciliation (replay length), and the maximum unacked input queue depth.
9. Server: inputs received late, dropped, or arriving for an already-processed tick, per player.
10. Server: input-buffer starvation (the tick ran with no fresh input for a player), per player.
11. Server tick duration p50, p95, p99 and max, plus the count of ticks over budget (for example, over 50% of the tick interval).
12. Server event-loop delay p99 and event-loop utilization.
13. Client frame time p50, p95, p99, plus hitch count (frames over a fixed threshold, for example 50 ms, or over 3x the rolling median).
14. Desync checksum mismatches per match, with the tick number of the first mismatch.

Also record, as context on every event: build hash, client platform (`navigator.userAgent`, `WEBGL_debug_renderer_info` renderer string), GPU and quality-scaler level, tab visibility periods (to exclude hidden time from frame statistics), and JS error and `webglcontextlost` counts.

**Mechanisms, ranked by value for effort:**

1. **Periodic aggregated stats and server per-tick stats.** A client message every 5 to 10 seconds carrying histograms and counters (the metrics above). The server writes one line per tick-window (for example, per second) to JSONL. Cost: a few hundred lines of code. This answers "is there a problem, and for whom?"
2. **Player-triggered report with a client ring buffer.** A hotkey marks the moment. The client uploads the last 20 to 30 seconds of its inputs, the snapshots it received, its predicted and authoritative positions, and the stats above. The server adds its own input log for the same window. This gives a reproduction for the bug the player noticed. It is probably the highest-value tool for a friends-only game, and it is the pattern shipping games use.
3. **Desync checksum.** Each side hashes the simulation state at a fixed tick interval (for example, every 30 ticks), and the server or peers compare. A mismatch triggers a dump of state and recent inputs. This is needed only where the same simulation runs on both ends, which is the case here. It is the only method that finds nondeterminism directly.
4. **Server input log for headless replay.** Record every player's input per tick plus the initial state and seed. Because the inputs are tiny, the log is small. Re-simulating it headlessly with the shared code reproduces the match. This needs the simulation to be deterministic (see the desync section), so it is worth doing once item 3 is in place.

---

## 1. Net diagnostics that shipping games expose

**Valve Source.** The Source multiplayer networking page explains `cl_interp` and `net_graph`. I could not fetch it (HTTP 403). A search snippet from it says Source defaults to `cl_interp 0.1` (100 ms interpolation period), and that "you can check your final lerp with net_graph 1" [S: [Source Multiplayer Networking](https://developer.valvesoftware.com/wiki/Source_Multiplayer_Networking)]. The meaning of `loss`, `choke`, and the colour codes comes from community guides, not from Valve [S: [TF2 Network Graph](https://developer.valvesoftware.com/wiki/TF2_Network_Graph)]. Community guides describe `choke` as packets held back by the server because of rate limits, and `loss` as packets lost in transit [S: [Net graph](https://developer.valvesoftware.com/wiki/Net_graph)]. The Source wiki says the simulation runs at a 15 ms tick [S, same search].

The useful lesson is the split between "the network dropped packets" (loss) and "the server throttled us" (choke). Those need different fixes, so record them separately.

**Valorant (Riot).** Riot's own page says 128-tick servers were chosen so defenders have time to react [S: [Riot, VALORANT's 128-tick servers](https://www.riotgames.com/en/news/valorants-128-tick-servers)]. The technology blog post on that topic says the server must process a frame in 7.8125 ms, because at 128 ticks a tick lasts 1000/128 ms [S: [VALORANT's 128-Tick Servers](https://technology.riotgames.com/node/112), via search snippet; the page itself returned HTTP 504]. Riot's netcode lead reportedly put the "fair" window at about 80 ms from pro testing [S: [PC Gamer](https://www.pcgamer.com/valorant-peekers-advantage-interview)]. A secondary guide quotes an average peeker's advantage of 40 to 70 ms [S: [playvalorant.com](https://playvalorant.com/en-us/news/game-updates/04-on-peeker-s-advantage-ranked)]. The lesson: measure the server's tick budget in milliseconds, and measure the time between the client acting and the server acting. Both are in the list above.

**Overwatch.** The GDC 2017 talk "'Overwatch' Gameplay Architecture and Netcode" by Timothy Ford is listed on GDC Vault [P: [GDC Vault listing](https://gdcvault.com/play/1024001)]. I could not access the talk. The listing says it covers how determinism is used for responsiveness and precision. I did not find a confirmed list of its metrics. Treat anything about its internal stats as unverified.

**Halo: Reach.** Aldridge's GDC 2011 talk, "I Shot You First", is the best-known account of Bungie's network diagnostics. Secondary summaries say Reach added network profiling data to every replay, so any replay shows the packets sent to each player on each frame, and that testers had a lag button [S: [Wolfire GDC session summary](https://wolfire-blog.appspot.com/2011/03/GDC-Session-Summary-Halo-networking), [JikGuard video summary](https://www.jikguard.com/news/video-networking-the-online-gameplay-of-halo-reach)]. The GDC Vault recording is the primary source. A useful lesson from the summaries is that players' lag reports were compared with the games they lost, which tied a subjective complaint to measured data.

**Rocket League.** The physics talk "It IS Rocket Science!" by Jared Cone (GDC 2018) is listed on GDC Vault [P: [GDC Vault](https://www.gdcvault.com/play/1024972/)]. The physics rate of 120 Hz and the claim that an empty server input buffer repeats the last input (which causes "minor desyncs") come from secondary write-ups only [S: [Game Developer video summary](https://www.gamedeveloper.com/design/video-the-rocket-science-behind-i-rocket-league-s-i-physics)]. Treat both as unverified until checked against the talk.

**Unreal Engine.** The current tool is **Networking Insights**, part of Unreal Insights. Epic's docs say to start a client with `-trace=net -NetTrace=<VERBOSITY>` [P: [Networking Insights in Unreal Engine](https://dev.epicgames.com/documentation/en-us/unreal-engine/networking-insights-in-unreal-engine)]. The older standalone Network Profiler records `.nprof` files, and its docs say the UDP packet overhead is not included [P: [Using the Network Profiler](https://dev.epicgames.com/documentation/en-us/unreal-engine/using-the-network-profiler-in-unreal-engine)]. I could not confirm `p.NetShowCorrections` or CharacterMovement correction logging from a primary source (unverified). A forum post says the standalone profiler was dropped after UE 5.4, which is also unverified.

**Unity Netcode for GameObjects.** The Multiplayer Tools package ships a **Network Profiler**, which adds netcode data to Unity's profiler, sampled per frame with bytes sent and received, and a **Runtime Network Stats Monitor**, an on-screen overlay that refreshes at 30 fps by default [S: [Unity Multiplayer Tools changelog](https://docs.unity3d.com/Packages/com.unity.multiplayer.tools@2.2/changelog/CHANGELOG.html), [RNSM API](https://docs.unity3d.com/Packages/com.unity.multiplayer.tools@2.0/api/Unity.Multiplayer.Tools.NetStatsMonitor.RuntimeNetStatsMonitor.html)]. The manual page was not fetchable.

**Photon Fusion / Quantum.** Not researched in this pass (unverified).

**Consensus across these:** the metrics that recur are RTT and jitter, packet loss, interpolation delay, prediction correction size, and server tick time. Engines that show these on screen also let the team see them on the server, which is the part a self-hosted game needs.

---

## 2. Measuring misprediction and reconciliation

**What gets counted.** Gabriel Gambetta's reconciliation procedure keeps a copy of each input sent and tags it with a sequence number. When an authoritative state arrives with the last input it processed, the client drops the copies up to that number, sets its state to the server state, and replays the remaining inputs [P: [Client-side prediction and server reconciliation](https://www.gabrielgambetta.com/client-side-prediction-server-reconciliation.html)]. That gives four measurable quantities directly:

- Pending input count before and after each reconciliation (the size of the replay).
- The difference between the predicted state at the acknowledged tick and the authoritative state at that tick. This is the correction size, and it is the single most useful number for "does the player see a snap?"
- How often a reconciliation happens, and whether the difference is zero.
- The maximum unacknowledged input count (Gambetta says the buffer is bounded by the connection timeout, so this also bounds the replay cost).

Note that the correction must be compared at the **acknowledged tick**. Comparing against the newest server state would count network latency as error.

**Snapshot interpolation.** Glenn Fiedler's snapshot interpolation article gives concrete numbers. With 5 to 10% loss the author found that "the amount of delay that works best at 2-5% packet loss is 3X the packet send rate", and that jitter is usually "only one or two frames @ 60fps" [P: [Snapshot interpolation](https://gafferongames.com/post/snapshot_interpolation/)]. At 10 snapshots per second that is 300 ms of delay; the article gives 150 ms at 30 snapshots per second and 85 ms at 60. The rule of thumb is that the buffer should survive two consecutive lost snapshots. For this game, that means logging the buffer depth and underruns, so the delay can be tuned from real data rather than guessed.

**Input starvation on the server.** The server has to decide what to simulate when a player's input for a tick has not arrived. The useful metric is how often it had to guess (repeat the last input, or idle). Rocket League's account (secondary, unverified) describes exactly this as a source of minor desyncs. This is the server-side counterpart to the client's correction count.

**Clock offset and RTT.** The client needs an estimate of the server's clock to know which tick a snapshot refers to. Record the RTT for each ping/pong, its jitter, and the drift of the offset estimate. Source's `cl_interp` and the lerp colour in `net_graph` [S] exist for the same reason: the displayed remote positions are only as good as this timing.

**Head-of-line blocking on TCP (WebSocket).** When a packet is lost, TCP holds back later data until it is retransmitted, so later snapshots arrive in a burst. The application cannot see the TCP layer from the browser. The detectable signal is the gap pattern: a large gap in snapshot arrival followed by several snapshots in quick succession (unverified general knowledge, not from a fetched source). Record the gap and the burst size together.

**Source's prediction-error cvar.** Garry's Mod documents `cl_showerror` with levels 0, 1 and 2, where level 2 prints the error, the affected variable and the difference from the server [S: [Garry's Mod wiki Prediction](https://wiki.facepunch.com/gmod/prediction)]. The Valve developer wiki version was not reached. The design lesson is that the game should log the variable name along with the error, not only the magnitude.

---

## 3. Desync detection in shared simulations

**What a desync is, and what factories do.** The Factorio wiki says desyncs "should not occur during regular play" and can be caused by "a bug in Factorio code", "a bug in a mod/scenario", or "a miscalculation on server or client hardware". It also says: "Networking-, latency or performance problems do not cause desyncs." [P: [Factorio wiki, Desynchronization](https://wiki.factorio.com/Desynchronization)]. That is an important point for this game: a bad connection should not show up as a desync, so the desync check and the network stats should never be mixed. The wiki also says a desync report "contains both the player's and server's copy of the save game" and the player's `log.txt`, and that "the desync report does not state the cause" [P, same page].

**Heavy mode.** Factorio's heavy mode "is an in-game option that can be enabled to make Factorio save and load the game every tick", which shows changes in game state between save and reload [P, same page]. The idea transfers: running the simulation twice, or from a snapshot, and comparing per tick finds the first tick where state diverges. Players report it is slow, so it is a debugging mode, not a live check.

**Checksums in practice.** Gaffer on Games says that with exact determinism, "you could take a checksum of your entire physics state at the end of each frame and it would be identical" [P: [Deterministic lockstep](https://gafferongames.com/post/deterministic_lockstep/)]. The article does not describe a checksum protocol. The practical design is: hash the state every N ticks (for example, 30), send the hash with the tick number in a message the client already sends, and have the server compare. On mismatch, request the state dump and the recent inputs. The GGPO-family rollback libraries use a similar synctest mode, but I could not fetch GGPO's own documentation (unverified). GGRS, a Rust port of the same idea, has a synctest session with a check distance [S: [GGRS source docs](https://docs.rs/ggrs/0.2.0/src/ggrs/lib.rs.html)].

**Age of Empires.** The GDC 2001 paper "1500 Archers on a 28.8" by Paul Bettner and Mark Terrano describes running the same simulation on every machine and exchanging only commands [P: [Game Developer](https://www.gamedeveloper.com/programming/1500-archers-on-a-28-8-network-programming-in-age-of-empires-and-beyond)]. I did not read the paper's section on desync checks, so I cannot cite what it says about them (unverified).

**Pitfalls for this codebase.** These are the common sources of divergence. Gaffer's article lists several and the rest come from general knowledge:

- Floating-point results differ across "compilers, OS's and even instruction sets", and "probably not even deterministic between debug and release builds" [P: Gaffer, deterministic lockstep].
- A solver that uses an internal random generator for ordering broke Gaffer's determinism until the seed was set per frame [P, same].
- Both sides must step with "the same delta time" [P, same].
- `Math.random()`, `Date.now()` and `performance.now()` used in the simulation (unverified in a fetched source for JS specifically, but stated by Factorio forum users for their own platform [S]).
- Transcendental functions such as `Math.sin` and `Math.cos` may give different last bits in different JavaScript engines (unverified general knowledge). This matters here because the Node server runs V8, Chrome also runs V8, but Firefox and Safari do not. A desync that only appears in one browser is a strong hint at this.
- Iteration order over objects with integer-like keys, and any mutation of shared arrays between ticks.

---

## 4. Record and replay

**Minimal data.** For a fixed-tick shared simulation, a replay needs: the build hash, the seed and initial state (or the map and spawn configuration), and the list of inputs per player per tick. Gaffer's example gives an idea of the scale. An input struct of six booleans, sent 60 times per second, is six bits per tick per player, and the article measures 90 bytes of input per 120 unacknowledged inputs [P: Gaffer, deterministic lockstep]. A five-minute match with ten players therefore fits in a few megabytes before compression, which is small enough to keep every match.

**Factorio's approach** is a full save file plus the log, which is heavier than needed here (see section 3). For a game this size, inputs plus a seed and a periodic state hash are enough, and the state hash lets the replay check itself: if the replay's hash differs from the live one at tick N, the bug is nondeterminism in the simulation, not a gameplay bug.

**Pitfalls.** Same as section 3. In addition: any data loaded at runtime (map files, balance tables) must be included in the build hash, or a replay will silently run against different data.

**Halo: Reach** reportedly used its replay system to drive bandwidth work [S: JikGuard summary, above]. This is the clearest example of replays being used as a profiling tool, not only for bugs.

---

## 5. Client performance telemetry in the browser

**Frame time.** Take `performance.now()` deltas inside the `requestAnimationFrame` callback, and feed them into a fixed set of histogram buckets. Report p50, p95 and p99, and the count of hitches. Do not average: a mean hides the frames that matter.

**Hitch definitions from engines and platforms.**
- Android: a "slow" frame is one that takes longer than 16 ms, and a "frozen" frame takes longer than 700 ms [P: [Android, slow rendering and jank](https://developer.android.com/topic/performance/issues/render)]. Android's own jank page recommends frame timing in the field with `FrameMetricsAggregator`, and that the 16 ms budget is the target at 60 fps.
- Unreal Engine: `t.HitchFrameTimeThreshold` sets what counts as a hitch, and hitches are written to the log [P: [Stat commands in Unreal Engine](https://dev.epicgames.com/documentation/unreal-engine/stat-commands-in-unreal-engine)]. The sources disagree on units and default. A community reference gives milliseconds with a default of 60.0 ms, and the official page says seconds. Check the engine version before quoting a value (unverified units). The 4.26 reference also says a frame counts as a hitch only when it is a set multiple slower than the previous frame [S: [FEnginePerformanceTargets](https://docs.unrealengine.com/4.26/API/Runtime/Engine/Performance/FEnginePerformanceTargets/index.html)], which is worth copying: a 50 ms frame after a 10 ms run is a hitch, a 50 ms frame during a 45 ms run is just a slow scene.

A sensible game definition, borrowing from these: a **hitch** is a frame over 50 ms, or over 3x the rolling median, and it is counted only when the tab was visible.

**Long Animation Frames API.** The `long-animation-frame` entry type is the most useful browser signal for "why did the frame take long": it reports `blockingDuration`, `renderStart`, `styleAndLayoutStart`, and a `scripts` array with one `PerformanceScriptTiming` per contributing script [P: [PerformanceLongAnimationFrameTiming](https://developer.mozilla.org/en-US/docs/Web/API/PerformanceLongAnimationFrameTiming)]. It fires for frames delayed beyond 50 ms. The same MDN page says the interface is **"Limited availability"** and "not Baseline", so it cannot be the only signal. Fall back to `longtask` where LoAF is missing (the Long Tasks API page did not fetch: unverified details).

**PerformanceObserver defaults.** Event timing has a default `durationThreshold` of 104 ms and a minimum of 16 ms [P: [PerformanceObserver.observe](https://developer.mozilla.org/en-US/docs/Web/API/PerformanceObserver/observe)]. This is worth knowing because the common assumption is 40 ms.

**GPU time.** `EXT_disjoint_timer_query_webgl2` exposes timer queries in WebGL 2. The `GPU_DISJOINT_EXT` boolean, read with `gl.getParameter`, means the measurements taken since the last check are invalid, and results are asynchronous, so the code must poll `QUERY_RESULT_AVAILABLE` [P: [EXT_disjoint_timer_query_webgl2 registry entry](https://registry.khronos.org/webgl/extensions/EXT_disjoint_timer_query_webgl2/)]. The existing overlay already reports GPU time, so the new part is only to discard samples when `GPU_DISJOINT_EXT` is set.

**GPU name.** `WEBGL_debug_renderer_info` exposes `UNMASKED_VENDOR_WEBGL` and `UNMASKED_RENDERER_WEBGL`. It has been available across browsers since April 2017. It "might only be available to privileged contexts" depending on privacy settings, and in Firefox it is disabled when `privacy.resistFingerprinting` is true [P: [WEBGL_debug_renderer_info](https://developer.mozilla.org/en-US/docs/Web/API/WEBGL_debug_renderer_info)]. Record it as "may be missing", not as required.

**Memory.** `performance.memory` is "non-standard and legacy", Chromium-only, flagged as a candidate for removal, and unreliable as a measure of real use [P: [Performance.memory](https://developer.mozilla.org/en-US/docs/Web/API/Performance/memory)]. For this game, skip it, or use it only as a rough trend on Chrome. `measureUserAgentSpecificMemory()` is its named replacement; its requirements (I believe cross-origin isolation) are unverified.

**Context loss.** Listen for `webglcontextlost` and `webglcontextrestored`, and count them. A loss is always worth a report.

**Errors.** `window.onerror` and `unhandledrejection` capture uncaught errors and rejected promises. Include the build hash and the last 20 log lines in the same record.

**Sending data at session end.** `navigator.sendBeacon()` sends data "asynchronously when the user agent has an opportunity to do so, without delaying unload", and "the data is sent reliably". Its queued data is limited to 64 KiB. MDN recommends sending on `visibilitychange` (when `document.visibilityState` becomes `"hidden"`) rather than `unload`, which breaks the back/forward cache, or `pagehide`, which "suffers from the same reliability problems" [P: [Navigator.sendBeacon](https://developer.mozilla.org/en-US/docs/Web/API/Navigator/sendBeacon)]. For larger payloads, MDN points to `fetch()` with `keepalive: true`; the keepalive size limit is unverified here.

**Practical rule.** Flush the stats on a timer (every 10 seconds), and also on `visibilitychange` to hidden. Keep the last 30 seconds of ring-buffer data in memory only, and send it on request or on a hitch burst.

---

## 6. Server performance telemetry in Node

**Event-loop delay.** `perf_hooks.monitorEventLoopDelay()` returns an `ELDHistogram`, with `enable()`, `disable()` and percentile methods [P: [Node.js perf_hooks](https://nodejs.org/api/perf_hooks.html)]. Use it for event-loop delay p99 and max. The docs page I fetched was truncated before the option names and units (the units are nanoseconds in the histogram API; the options are unverified).

**Utilisation.** `performance.eventLoopUtilization()` returns `idle`, `active` and `utilization`. It is a Node-only API [P, same page]. Its return value is cumulative when called with no arguments, so take differences between two calls for a per-window figure.

**GC.** A `PerformanceObserver` with `entryTypes: ['gc']` receives GC events. Read the kind from `entry.detail.kind` (`entry.kind` is deprecated) [P, same page]. Record major and minor GC pauses per window.

**Histogram precision.** `perf_hooks.createHistogram()` takes `figures` between 1 and 5, default 3 [P, same page].

**Tick overruns.** The server's own tick is the authority: time each tick, store it in a histogram, and count ticks over budget. A useful budget for a 20 Hz or 60 Hz tick is the full interval, and an alarm on p95 at 50% of the interval. The Riot figure (7.8125 ms at 128 ticks) [S] shows that the tick budget is the thing a server team tracks most closely.

**WebSocket backpressure.** `WebSocket.bufferedAmount` is "the number of bytes of data that have been queued using calls to send() but not yet transmitted to the network", and it "does not reset to zero when the connection is closed" [P: [WebSocket.bufferedAmount](https://developer.mozilla.org/en-US/docs/Web/API/WebSocket/bufferedAmount)]. On the server, sample it per client each window and record the maximum. If a client's value keeps growing, the client is not reading fast enough, which points to its network or device. There is no drain event, so the sender must poll (MDN does not give backpressure guidance; the polling pattern is from general practice).

---

## 7. Player-triggered reports

**The pattern.** Shipping games give players a button that marks the moment and saves what the client already knows. Factorio's desync report is the server-triggered version: it saves the save files and log [P: Factorio wiki, above]. Source has a `bug` console command that shows a bug reporter, and related cvars such as `bugreporter_console_bytes`, which caps the console text attached to a report [S: [Left 4 Dead console commands](https://developer.valvesoftware.com/wiki/List_of_Left_4_Dead_console_commands_and_variables)]. The Unreal "Bug It" workflow and Halo's lag button [S, above] are the same pattern.

**Applied here.** A hotkey (for example, F9) marks the time. The client already holds the ring buffer described in section 5. The report contains:

- The last 30 seconds of the client's inputs, received snapshots, and predicted positions with the acked-tick comparison from section 2.
- The client's stats window covering that time.
- The server's stored input log and tick stats for the same ticks (the server can keep 5 to 10 minutes in memory cheaply).
- Build hash, player ID, and a free-text note.

The player does not have to explain the bug, and the report can be replayed against the server log (section 4). A report button also makes the consent model simple: the player chooses to send it.

---

## 8. Storage and visualisation for a single home server

For five to ten players, the cost of the tool matters more than its scale. Recommended order:

**1. Append-only JSONL on the server.** One file per day, one line per event or per stats window. It needs no service, survives crashes better than an in-memory store, and is readable with `grep`, `jq`, or a script. This should be the starting point.

**2. DuckDB over the JSONL for analysis.** DuckDB can query JSON files directly, so the team can run an ad hoc SQL query on a day's logs without loading them anywhere (unverified: not fetched in this pass; DuckDB's `read_json` is the function to check).

**3. A static dashboard page.** A single HTML file that reads a summary JSON produced by a nightly script, with a few charts (RTT, correction histogram, tick p99, hitches per match). The repo's existing artifacts-style pages suit this, and it needs no server beyond the existing one.

**4. SQLite** (for example, `better-sqlite3`), if the team wants to join reports to matches and players. It is a reasonable step up from JSONL once report counts grow. Not needed to start.

**Overkill for this scale:**
- **Grafana with Prometheus or Loki.** Designed for many series and alerting on live services. A single home server and a handful of players do not need alerting. The setup cost is higher than the value.
- **OpenTelemetry collector and backends.** Built for distributed tracing across services. The game has one process.
- **PostHog and similar product-analytics platforms** (not researched in this pass; they are built for event funnels, not netcode metrics, so likely the wrong tool).

**Hosted error tracking.** Sentry's Developer (free) plan lists 5k errors, 5M spans, 50 session replays, 30-day retention, and "one user" for "solo devs working on small projects" [P: [Sentry pricing](https://sentry.io/pricing/)]. The page shows no date, so re-check before relying on the numbers. This is worth it for JavaScript errors and `unhandledrejection` capture on the client alone: it costs nothing, it handles source maps, and it covers the crash side (c) better than anything written here. The limitation is the single user, so the team would need a paid seat for more than one person, or to forward errors from the server into JSONL. Self-hosted GlitchTip is an alternative (unverified; not researched).

**Recommendation for the crash side (c).** Use Sentry free for client JavaScript errors, and write server errors to the same JSONL file as the rest. Do not build an error pipeline.

---

## Sources

Primary (fetched or verified):
- Gabriel Gambetta, Client-side prediction and server reconciliation: https://www.gabrielgambetta.com/client-side-prediction-server-reconciliation.html
- Glenn Fiedler, Snapshot interpolation: https://gafferongames.com/post/snapshot_interpolation/
- Glenn Fiedler, Deterministic lockstep: https://gafferongames.com/post/deterministic_lockstep/
- Factorio wiki, Desynchronization: https://wiki.factorio.com/Desynchronization
- Android, Slow rendering and jank: https://developer.android.com/topic/performance/issues/render
- MDN, PerformanceLongAnimationFrameTiming: https://developer.mozilla.org/en-US/docs/Web/API/PerformanceLongAnimationFrameTiming
- MDN, PerformanceObserver.observe: https://developer.mozilla.org/en-US/docs/Web/API/PerformanceObserver/observe
- MDN, Performance.memory: https://developer.mozilla.org/en-US/docs/Web/API/Performance/memory
- MDN, WebSocket.bufferedAmount: https://developer.mozilla.org/en-US/docs/Web/API/WebSocket/bufferedAmount
- MDN, Navigator.sendBeacon: https://developer.mozilla.org/en-US/docs/Web/API/Navigator/sendBeacon
- MDN, WEBGL_debug_renderer_info: https://developer.mozilla.org/en-US/docs/Web/API/WEBGL_debug_renderer_info
- Khronos registry, EXT_disjoint_timer_query_webgl2: https://registry.khronos.org/webgl/extensions/EXT_disjoint_timer_query_webgl2/
- Node.js, perf_hooks: https://nodejs.org/api/perf_hooks.html
- Epic, Networking Insights in Unreal Engine: https://dev.epicgames.com/documentation/en-us/unreal-engine/networking-insights-in-unreal-engine
- Epic, Using the Network Profiler in Unreal Engine: https://dev.epicgames.com/documentation/en-us/unreal-engine/using-the-network-profiler-in-unreal-engine
- Epic, Stat commands in Unreal Engine: https://dev.epicgames.com/documentation/unreal-engine/stat-commands-in-unreal-engine
- Epic, FEnginePerformanceTargets (4.26): https://docs.unrealengine.com/4.26/API/Runtime/Engine/Performance/FEnginePerformanceTargets/index.html
- Sentry pricing: https://sentry.io/pricing/
- GDC Vault, Overwatch Gameplay Architecture and Netcode: https://gdcvault.com/play/1024001
- GDC Vault, It IS Rocket Science!: https://www.gdcvault.com/play/1024972/
- Unity Multiplayer Tools changelog: https://docs.unity3d.com/Packages/com.unity.multiplayer.tools@2.2/changelog/CHANGELOG.html
- Unity, RuntimeNetStatsMonitor API: https://docs.unity3d.com/Packages/com.unity.multiplayer.tools@2.0/api/Unity.Multiplayer.Tools.NetStatsMonitor.RuntimeNetStatsMonitor.html

Secondary or snippet only (treat as leads):
- Valve, Source Multiplayer Networking (403 on fetch; snippet only): https://developer.valvesoftware.com/wiki/Source_Multiplayer_Networking
- Valve, TF2 Network Graph and Net graph (community-written): https://developer.valvesoftware.com/wiki/TF2_Network_Graph , https://developer.valvesoftware.com/wiki/Net_graph
- Valve, Left 4 Dead console commands (bug reporter cvars): https://developer.valvesoftware.com/wiki/List_of_Left_4_Dead_console_commands_and_variables
- Riot, VALORANT's 128-tick servers (504 on fetch): https://technology.riotgames.com/node/112 ; https://www.riotgames.com/en/news/valorants-128-tick-servers
- PC Gamer, Valorant peeker's advantage: https://www.pcgamer.com/valorant-peekers-advantage-interview
- playvalorant.com, peeker's advantage: https://playvalorant.com/en-us/news/game-updates/04-on-peeker-s-advantage-ranked
- Wolfire, GDC session summary: Halo networking: https://wolfire-blog.appspot.com/2011/03/GDC-Session-Summary-Halo-networking
- JikGuard, video summary: Networking the online gameplay of Halo: Reach: https://www.jikguard.com/news/video-networking-the-online-gameplay-of-halo-reach
- Game Developer video summary, Rocket League physics: https://www.gamedeveloper.com/design/video-the-rocket-science-behind-i-rocket-league-s-i-physics
- Game Developer, 1500 Archers on a 28.8: https://www.gamedeveloper.com/programming/1500-archers-on-a-28-8-network-programming-in-age-of-empires-and-beyond
- Garry's Mod wiki, Prediction (cl_showerror): https://wiki.facepunch.com/gmod/prediction
- Unreal FEnginePerformanceTargets community reference on t.HitchFrameTimeThreshold units: https://indxzero.github.io/ue544cvarwiki/articles/t.hitchframetimethreshold
- GGRS docs (Rust port of GGPO-style rollback): https://docs.rs/ggrs/0.2.0/src/ggrs/lib.rs.html

Not verified (named in the question but not checked in a primary source): GGPO's own SyncTest documentation; Unreal `p.NetShowCorrections` and CharacterMovement correction logging; Unity Network Profiler manual page (404 on fetch); Long Tasks API details; the exact Node `monitorEventLoopDelay` options and units; the Factorio FFF post on desyncs (the post I fetched does not cover detection); Photon Fusion and Quantum; Halo: Reach GDC talk slides; PostHog; GlitchTip; DuckDB `read_json`.
