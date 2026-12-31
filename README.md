# BOLTYARD

> **This project is not being maintained.** I don't have time to work on it right now, so I've
> made all of it open source. Clone it, play it, host it, fork it, change it. Issues and pull
> requests may go unanswered; if you want to take it further, please fork it.

**Play now, free, in your browser:** <https://zurnov.github.io/boltyard-game/> (solo battles
against bots; needs a computer with a keyboard and mouse)

**Run it yourself** ([Git](https://git-scm.com) and [Node.js 22.18 or newer](https://nodejs.org)):

```sh
git clone https://github.com/zurnov/boltyard-game.git
cd boltyard-game
npm install
npm run dev          # then open http://localhost:5173
```

| I want to… | Do this |
|---|---|
| Play against bots | The link above, or the commands above |
| Play with people on my home network | [Play online on your own machine or home network](#play-online-on-your-own-machine-or-home-network) |
| Run a server on the internet | [Deploy](#deploy-a-small-internet-host-friends-only): one Docker container on any small host |
| Put my own solo copy online for free | Fork the repo, set Settings → Pages → Source to "GitHub Actions", run the Pages workflow |

There is no official online server. Community: [Discord](https://discord.gg/GqAQ8pex6M).
Licence: [MIT](LICENSE). The sound effects are CC0 ([credits](assets-src/CREDITS.md)). BOLTYARD is
a fan-made game inspired by *Guns and Robots* (Masthead Studios) and is not affiliated with it.

Numbers like `#121` in the code and docs point to the original private issue tracker, which is
not part of this repository.

## About

Build a robot from parts in a garage, then fight other robots in small team arenas.
Against bots offline, or 5v5 online on a server you host; third-person, cartoon look,
part-by-part destruction. TypeScript + Vite + Three.js + Rapier. Where things come from:
- **Made in code:** robot and scenery meshes, the painted textures (drawn on canvases at load),
  the maps and the music (generative, `src/client/audio/music.ts`).
- **Sampled:** the sound effects, 203 MP3s in `public/audio/` cut from CC0 packs
  (`npm run build:audio`; licences in `assets-src/CREDITS.md`).
- **glTF pipeline:** scenery models can come from `.glb` files (`npm run build:assets` into
  `public/models/`), but none ship today.
- **Fonts:** the two UI fonts come from `@fontsource` npm packages.

`PLAN.md` is the source of truth for design, numbers and stages; its "Deviations" section
records every change from the plan.

## Run it

```sh
npm install
npm run dev          # http://localhost:5173 — open it in a supported browser (below)
npm run build        # typecheck + production bundle in dist/  (npm run preview serves it)
```

A loading screen with a progress bar shows while the three big chunks arrive (three.js,
the Rapier physics engine with its WASM, then the game). Progress is saved in the browser
(`localStorage`), so use the same browser profile to keep your robots — or, on a server
started with `npm run start` / the container, make a **pilot account** (see "Pilot accounts"
under Deploy) and keep it on every device.

### Supported browsers

BOLTYARD needs a computer with a keyboard and a mouse (or trackpad), and a desktop browser with
WebGL 2, WebAssembly and pointer lock.

| Browser | Minimum | Tried |
|---|---|---|
| Chrome, Edge | 98 | Every check runs in Chrome (Windows, macOS, and Linux in CI) |
| Firefox | 115 | `BROWSER=firefox npm run check:browser` with Playwright's Firefox 159 on Windows. The notices are right and a bot-driven match reaches the results screen. It passes (two Firefox-only engine notes are listed, not fatal). Automated runs only: no battle played by a person in Firefox is on record |
| Safari (macOS) | 16.4 (18 or later recommended) | The same with Playwright's WebKit 27.2 on Windows (`BROWSER=webkit`). **A full battle has not yet been played in a real Safari**: pointer lock and sound are untested there |
| iPhone, iPad, Android phones and tablets | not supported | Touch-only devices get a notice with the link to open on a computer |

- The minimum versions come from what the game uses, not from testing old versions:
  - three.js uses class static blocks (Chrome 94, Firefox 93, Safari 16.4).
  - The game uses `structuredClone` (Chrome 98, Safari 15.4).
  - The game uses module workers (Firefox 114; 115 is the extended-support release).
- WebKit bug [272136](https://bugs.webkit.org/show_bug.cgi?id=272136) broke pointer lock in some Safari 17.x releases, hence 18 or later.
- iOS and iPadOS Safari have no pointer lock (WebKit bug [216621](https://bugs.webkit.org/show_bug.cgi?id=216621)), so an iPad with a trackpad still cannot aim.
- Before anything big downloads, the loading screen checks the browser and device (`src/client/capability.ts`). If it is missing WebGL 2, WebAssembly or pointer lock, or if the device is touch-only, it says what is missing and what to do. "Continue anyway" is offered where the game can still start: no pointer lock, or a touch device that is wrongly detected.

## Play online on your own machine or home network

BOLTYARD can run 5v5 battles between people over an authoritative server that **you** run.
Nothing is hosted anywhere. (The development server has no accounts; the production server
in "Deploy" can keep pilot accounts.)

```sh
npm run server     # the online server, ws://localhost:8787 (only this computer can join)
npm run dev        # the game, http://localhost:5173
```

1. Open the game in two windows — use **two different browsers, or a normal and a private
   window**: tabs of one browser share one profile (one robot, one wallet).
2. In the garage press **PLAY** → **Lobbies**; under **Advanced** keep the address
   `ws://localhost:8787`, **Connect**. (**Quick match** is greyed out on a page with no game
   server of its own, such as `npm run dev`; on the deployed site it joins quick play in one click.)
   You see the server's **lobbies**: the open ones (join with one click) and the battles in
   progress. From there:
   - **Quick play** — everyone who presses it within 20 s lands in the same room (mode and map
     are random, as with Practice's Random); the match starts when the countdown ends or at
     once with 10 players. Players are split evenly (you may switch to the smaller team) and
     mixed bots fill the empty seats.
   - **Create lobby** — you are the host. Pick the mode and the **map pool**: tick one map to
     play it, or several (any arena, not only the rotation) and the match is played on a random
     one of them; a new lobby starts with the rotation maps ticked. Then team size 1v1 to 5v5, what fills the empty seats (no bots, Easy, Normal, Hard
     or Mixed) and whether the lobby is listed or private (join by code). Add bots to either
     team and give each its own skill, move players between teams or remove them, or apply a
     preset: Classic 5v5, Co-op vs bots (all players on Red), Players only, Duel, Hard bots.
     Players pick their team (taking a bot's seat if the team is full) and press **Ready**;
     the host presses **Start battle** once everyone is ready. If the host leaves, the next
     player becomes host. A lobby that has not started after an hour closes.
   - **Join with code** — any room, listed or private. **Copy invite** in a lobby copies a
     link that opens the game straight into that lobby.
   Bots are built to your robots' rank in every room. The lobby has a chat line; each other
   player's seat has Mute, Block and Report (Mute and Block stay in your browser).
3. It is the normal battle: one round, one life, the same rules, HUD, scoreboard and results.
   Rewards go to your profile exactly as offline. **Enter** opens the
   chat line (Tab switches team / all). Leaving (Esc → Leave) hands your robot to a bot on
   the server for good and the result arrives when the match ends. **Seats move between people
   and bots mid-match** (the kill feed says each time):
   - **Rejoin.** If the connection drops or the page is reloaded, a bot flies your robot and
     you can take it back for 60 s: the server knows you by your pilot account, or by a resume
     token it gave this browser for that match (never shown or logged). A match whose only
     player dropped keeps running for that minute. After it, the bot finishes the match and
     your browser finishes the battle offline from the last state it saw (no dodging a defeat).
     Either way the battle counts once. Taking the robot back from another tab moves it there;
     the first tab is told why (that tab never reconnects by itself).
   - **Connection problems** (issue #26) show in a banner at the top of the battle: "Connection
     unstable…" when no update has come for over half a second (or the ping stays at 400 ms or
     more), and "Reconnecting… attempt n of 5" with the seconds left when the connection drops.
     The battle then waits, frozen, while the game reconnects by itself (5 tries over 15 to 20 s;
     an open connection silent for 8 s is dropped and tried again). If that fails, **Rejoin
     battle** tries again, or **Garage** leaves it for now. In the garage, and after a reload, a
     **Rejoin battle · 48 s** button under PLAY counts down the time left. In the lobby a dropped
     connection is tried again 3 times (after 1, 3 and 7 s) before the connect screen asks you,
     also while the Online panel is closed in the garage (issue #119; the online chip shows it).
   - **Idle.** 30 s without moving, turning, firing or using a device while your robot lives
     in the active phase brings "Move or a bot takes over in 10 s"; at 40 s a bot flies it. Any
     of those inputs takes it back.
   - **Late joiners.** Quick match during a quick-play match's countdown or first 60 s (when no
     lobby is waiting) takes over a living bot on the team with fewer humans, with its current
     damage; joining a running room by its code does the same. Later, Quick match opens a new
     room. A custom lobby's host can turn late joiners and the idle hand-off off ("During the
     match"); quick play always has both. While the server drains for a deploy, nobody new
     joins a running match, but a dropped player may still come back.
4. To play together on purpose, one player creates a lobby and sends the invite link (or the
   room code); the others join from the lobby list, the link or the code.

**Home network.** Run `npm run play:lan` (the stable build, port 4173) and `npm run server:lan`
(the game server, port 8787), then on the other computer open
`http://<your computer's LAN IP>:4173`. The online panel defaults to the game server on
the same host the page came from, so no address needs typing. Your firewall may ask to allow
both. (For the in-development version use `npm run dev -- --host` and port 5173 instead.)
Other options: `--port 9000` (or `PORT=`), `HOST=` instead of `--host`, `--lobby <seconds>`.
`http://localhost:8787/status` shows the rooms as JSON. The address you typed is remembered;
`?server=ws://…` in the page URL overrides it.

**Limits — read before inviting anyone.** The server checks everything it can: the build
rules (known parts, class matching, slot counts, upgrade levels 0–10, weight penalty computed
by the server), input values, message size and rate, chat; hits, positions and results come
only from the server's simulation. What it **cannot** check on this dev server is what lives in the browser
profile: whether you own the parts and their upgrade levels — a modified browser can bring any legal
build (every robot joins intact and fully loaded anyway), and each
browser applies its own rewards to its own profile. (The deployed server with pilot accounts
checks a signed-in pilot's robot against the account and pays its online matches itself; see "Pilot accounts".) Plain `ws://` (no encryption): meant for
your own machine and home network, not for the internet — for that, see "Deploy".

**Capacity.** One server process; since issue #53 each match runs in a worker thread of its own
(`ROOM_WORKERS`, below), with `ROOM_WORKERS=0` every room on one thread as before. The figures in
this paragraph and the next are from that one thread. `npm run bench:server` (fake sockets, one human per room) puts one 5v5 room at 0.6–0.7 ms
of CPU per 60 Hz tick on an M1 Pro (Stage 6) and ~1.1 ms on the Windows host (2026-11-15), but
rooms together cost more: 16 rooms took 17.07 ms per tick on the host, over the 16.7 ms budget
(issue #53), and one room's bot-path spike stalls them all. In the first 20 s of a TDM fight
(issue #129, Windows host) a room averages 1.1–2.0 ms per tick by map, its p99 is 16–32 ms and
its worst (the match-start path plans) 90–137 ms; 16 rooms average 18–26 ms per loop tick. The load test (`npm run load:test`,
#51: bot clients over real WebSockets with deflate, against the production bundle) measured on
the Windows host on 2026-11-15, with other work loading the machine: 5 full rooms (50 humans)
took 52% of one core with the machine about 35% busy, but fell behind in two repeats with it
79–85% busy; 7 rooms of 1–2 humans and 8–9 bots took 64% of one core, holding their ticks but
with snapshot stalls; 14 such rooms could not run the ticks due (about 500 of 840 a second),
and before issue #132 that dropped every player as silent. Bot-filled rooms, the live shape,
cost more per tick than full rooms. So plan on about **5 rooms per core** at 50% load (with
room workers: per room core, below). The load client itself used about a quarter of one core
for 50 clients.

The server now sets its room cap from what it measures (issues #54, #132). A new room (quick
play, Create, a party queueing) opens only while every live room plus the new one, at the
measured cost of a room tick over the last 10 s and 60 ticks a second each, would take at most
`MAX_ROOM_CPU` (default 50%) of the server thread, under `MAX_ROOMS`, and not while the loop is
dropping ticks. Before any tick is measured a room counts as a tenth of the thread (five rooms).
Players it cannot place get the readable "server is running as many matches as it can"
(`server-full`) and stay at the room list; quick play still fills an open lobby or takes over a
bot in a running match first. After a hiccup each room catches up on its overdue ticks only
while the loop pass has spent under 50 ms on ticks (every room still runs one tick a pass); the
rest are dropped (the match slows for a moment; counted on `/metrics` as
`boltyard_room_ticks_dropped_total` and logged). While the rooms keep dropping ticks (5% of
those due over 10 s, at least 60), the server opens no new room and drops nobody as silent, nor
for 15 s after. Measured on the Windows host on 2026-11-15 (`npm run load:test --
--clients=14 --mix=1c --room-cpu=50`, machine about 40% busy with other work): the server opened
5 bot-filled rooms (1.1 ms a tick on average, 49% of one core, every tick due run; tick p99
9 ms, above #54's 8 ms target on that busy machine) and refused the other 9 clients with
`server-full`, all of them still connected at the end; with the machine fully busy the ticks
measured 2.4 ms and it opened 3 rooms, refusing 11 the same way. The same 14 rooms with the CPU check off
(`--room-cpu=0`) still overload the thread. Before issue #136 every player was then dropped:
`ws` compresses and decompresses for every socket through one queue that moves only as the
event loop turns, and one loop pass of 14 rooms took 80 ms, so the snapshots backed up ("connection
too slow") and the pongs waited behind each socket's unread inputs (the keep-alive closed it).
Now a loop pass hands out rooms in slices of 3 ms of ticks (the event loop turns between them),
that queue has no cap beyond ws's own one job per direction per socket, messages under 256
characters go uncompressed, a socket with more than 8 KB still unsent skips snapshots (its next
one is a delta from the state it holds, with the events it missed), and the keep-alive counts
bytes read as alive. "Connection too slow" now means bytes stuck in the TCP socket itself: over
8 KB for 15 s, or over 1 MB. Measured the same day: the 14 bot-filled rooms with the machine
over 80% busy (568 of 840 ticks a second run, 60 s) dropped nobody, snapshot gap p50 62 ms, p99
254 ms, round trip p50 36 ms; 28 such rooms on a quieter machine (894 of 1680 ticks run, 120 s)
dropped nobody, snapshot gap p50 74 ms, p99 297 ms, round trip p50 22 ms; 140 humans in 14 full
rooms dropped nobody either, though their inputs then queue for tens of seconds (decompressing 8,400 input
messages a second does not fit beside the ticks on one thread: #53). A catch-up delta after
skipped snapshots averaged 2.0–3.7 KB against 1.6–2.0 KB for a delta on the chain (a full
snapshot is about 16 KB). Keep `MAX_ROOM_CPU` on. Rooms per core on the target VPS are not
measured yet: run the same load test there.

**Room workers** (issue #53). Each match now runs in a worker thread of its own
(`server/roomWorker.ts`, one Rapier instance each): its ticks, bot route plans and snapshot
encoding never hold up the sockets or another room, and the PC's cores are used. The main thread
keeps the sockets, lobbies, accounts, parties and presence; it forwards each pilot's input frames
and the passing time to the match's worker in one message per tick and writes the snapshot text
the worker encoded per client to the sockets as it is (the seam: `server/roomProtocol.ts`; the
same inputs give the same snapshots byte for byte, `tests/roomWorker.test.ts`, lag-compensated
hits included: issue #56's round trip from the echo and the view-tick clamp run in the worker,
on its stand-in for the client, at the room's clock of the moment the frames were sent). One
timing differs: the match's first snapshot, sent when the last pilot has loaded, reaches the
pilots one loop pass (up to 16 ms) later than from a room on one thread. A worker that
throws or dies ends its room alone, its players closed with "This match hit a server error". The
load test on the Windows host (16 logical cores, 16 GB, 2026-11-16, other work loading it
35–80%), `--room-cpu=0`, 60 s, `ROOM_WORKERS=0` (before) against the default 15 (after):

| run | ticks run of due | tick p99 | snapshot gap p99 | round trip p50 / p99 | server CPU (of one core) | rss |
|---|---|---|---|---|---|---|
| 14 bot-filled rooms, before | 553 of 840 (behind) | 12 ms | 549 ms | 28 ms / 8.9 s | 75% | 213 MB |
| 14 bot-filled rooms, after | 839 of 840 | 5.8 ms | 67 ms | 0.8 / 4.4 ms | 187% | 1109 MB |
| 28 bot-filled rooms, before | 737 of 1680 (behind) | 5.3 ms | 334 ms | 30 / 173 ms | 109% | 225 MB |
| 28 bot-filled rooms, after | 1680 of 1680 | 7.3 ms | 70 ms | 1.0 / 8.8 ms | 349% | 1813 MB |
| 42 bot-filled rooms, after | 2520 of 2520 | 14 ms | 85 ms | 1.6 / 145 ms | 530% | 2401 MB |
| 20 rooms of 2 humans (#53's test), before | 1128 of 1200 (behind) | 2.5 ms | 150 ms | 18 / 42 ms | 107% | 233 MB |
| 20 rooms of 2 humans, after | 1200 of 1200 | 4.8 ms | 66 ms | 1.3 / 4.7 ms | 214% | 1207 MB |
| 50 humans in 5 full rooms, before (3 runs) | 297–299 of 300 | 2.8–3.5 ms | 69–72 ms | 4–6 / 21–110 ms | 58–62% | 200–209 MB |
| 50 humans in 5 full rooms, after (3 runs) | 300 of 300 | 4–9.5 ms | 64–93 ms | 1.3–2.3 / 8–366 ms (one run: 366, the other two 8 and 11) | 84% | 429–443 MB |

So about **28 bot-filled rooms at a tick p99 under 8 ms** on that machine, against about 5 on
one thread; a room costs about 12% of a core in its worker, and its tick costs about the same as
on one thread (it is p99 that grows as the workers share the cores with other work). What a room
worker costs is memory: about **60 MB a running match** (its V8 heap ~22–38 MB live of ~34–40 MB
with an 8 MB young generation, its own physics memory ~16 MB, its copy of the code), returned
when the match ends (`npm run check:room-workers`, fake sockets: rss back within 2–6 MB of where
it started 10–20 s after 9 rooms closed; the stopped workers' memory goes back to the system a few
seconds after they end). The same check runs 8 rooms beside a ninth whose worker holds its
thread for 200 ms once a second: the 8 others' snapshot gaps were p99 65–66 ms, worst 77 ms, against
p99 65 ms, worst 73 ms for the 8 alone (two runs each; 50 ms is the nominal gap, the rest is
the main loop's 16 ms timer steps), so the slow room delays the others by about 1 ms at p99 and
4 ms at worst, every tick due run. Issue #53's other criterion, the main thread's event-loop delay
p99 ≤ 5 ms, cannot be shown on this Windows host: Node's own delay monitor reads p99 16–17 ms
in an idle `node` (the system timer's 15.6 ms steps), and 16–18 ms under the load tests, before
and after; the main thread's busy share (below) is the figure to go by. The main thread's 320 MB heap cap does not cover the workers; each
has its own cap, `ROOM_WORKER_HEAP_MB` (256 MB; a room past it ends alone). The main thread with
50 humans was busy 13.5% of one core (profiled over 40 s): permessage-deflate (snapshots
compressed per socket, inputs inflated) and the socket writes take most of it, inflating the
3,000 input messages a second about 2%, the messages to and from the room workers about 3%; so the
transport has about seven times that headroom on one core and stays as it is. New rooms open
while the rooms take at most `MAX_ROOM_CPU` of each of `ROOM_WORKERS` cores (measured in the
workers), not while ticks are dropped, and not while the main thread's event loop runs late (p99
over 50 ms, well above the 16 ms Windows shows at rest). Every room worker is started for a
match and stopped after it; there is no fixed number of them (the issue's "cores − 1 workers" would
have held the host to 7 matches), so `MAX_ROOMS` and the CPU check bound them. With workers, set `MAX_ROOMS` from
memory: 60 MB a room plus about 150 MB for the main thread. Small hosts and containers keep
`ROOM_WORKERS=0` (the Dockerfile's default).

For testing, `?lag=80&loss=2` simulates 80 ms of extra latency in each direction and 2%
packet loss (on TCP a lost packet arrives late and holds up the ones behind it, which is what
is simulated).

**Parties** (issue #120). A party keeps up to 5 pilots together apart from any room: press
**+ Party** in the garage's bottom bar (shown when the page has a game server), then **Copy invite**:
whoever opens the `?party=CODE` link joins your party, guests included. The party panel lists the
members (a crown on the leader, ✓ on signed-in pilots) and has party chat, tagged **Party**. The
leader can remove a member (who cannot rejoin until the leader makes a **New code**, which also kills
the old link) or make someone else the leader; when the leader leaves, the member who joined earliest
leads. The party has its own light socket (it never takes a player seat: `MAX_IDLE` counts it) and
lasts while you play, practise or open the Test Yard; leaving the party closes it. Parties live in the
server's memory only: nothing about them is written to disk, and a restart ends them ("Your party
ended (server restarted)"; a drain before a deploy says so in the party chat first).

**A party survives drops and tabs** (issue #122). A member whose connection drops (a reload, a Wi-Fi
blip, a closed laptop) keeps their place for **5 minutes**, shown as *away*; the page reconnects by
itself and the server puts them back by account, or a guest by the tab's party token. A reload in
the garage or mid-match finds the party again. A leader away for **60 s** (counted from when the
server last heard them) passes the lead to the longest-tenured connected member. One party socket
per pilot: a newer one (another tab or device) takes the party over and the older tab lets go
(close code 4000, never retried). A `?party=` link opened while another tab of the same browser holds
a party is joined in that tab ("Joined the party in your other tab"), and **+ Party** there leaves
the party where it is; a tab whose robot is taken by another tab of the same browser hands its party
to that tab. During a drain (#50) the party lives on: once the server lets everyone go, the page keeps
trying, and the restarted server's answer shows "Your party ended (server restarted)".

**Queueing as a party** (issue #121). In a party of two or more the leader starts the matches:
their **PLAY → Quick match**, **Create lobby** or **Join** takes the whole party, seated on one team.
Members whose online panel is closed are pulled in from the garage (or from a results screen); a
member who wants to play alone leaves the party first. Each member shows a ✔ when ready, or a dot
and where they are (Away, Practice, In a lobby, In a battle, Not ready); members can switch their own
**Ready**. The leader's Quick match waits until everyone is ready and says who it waits for
("Waiting for Bo (Practice)"). Quick play puts the party in an open lobby with room on one team, else
in a running match's first minute where enough bots on one team can be taken over, else in a new
room; solo players fill the other side first, and two parties play on opposite teams. Party members
cannot switch teams one by one in quick play. After a quick match only the leader is offered
**Queue again**, which seats the whole party again; a custom room keeps the party seated in its lobby.
Joining a room with too few seats says so ("Room has 2 free seats; your party is 3"). The garage chip
shows a **Party 3/5** badge.

## Deploy (a small internet host, friends only)

One container serves everything on **one port**: the game page, its assets and the game
server's WebSocket (`/ws`). It runs anywhere that runs a Docker container and passes
WebSockets through. Nothing in it calls any other service: its telemetry log, error reports and feedback (see "Telemetry" below) stay on the server's own disk, and there is no analytics or error-tracking service. It can keep
simple pilot accounts so friends keep their progress across devices ("Pilot accounts" below).

```sh
npm run docker:build                      # docker build -t boltyard .
docker run -d --init --restart unless-stopped -p 8080:8080 \
  -e JOIN_CODE=pick-a-phrase -v boltyard-data:/data --name boltyard boltyard
# local test: http://localhost:8080/ ; on the internet only https://your.domain/ behind a TLS proxy
```

**HTTPS and WSS only on the internet.** A public server is reached only through an https
address (a TLS proxy, a platform router or a Cloudflare Tunnel in front of it); its own plain
HTTP port is not reachable from outside. On plain HTTP the join code, pilot codes and session
tokens travel in clear, and browsers keep gamepads (Firefox), the clipboard and sign-in methods
such as passkeys from insecure pages. So: `HOST=127.0.0.1` (or a localhost-only port mapping) when
the proxy runs on the same machine, `ALLOWED_ORIGINS` = the https origin only, `TRUST_PROXY=1`,
and no firewall rule or router forward for the port. The server logs a `WARNING` line at start
when its settings leave a plain path open (an `http://` origin on the internet, or `TRUST_PROXY=1`
on a port open to the network). A page opened over plain HTTP from a host on the internet shows a
one-line "Use the https address" notice with the link; this machine and the home network
(`localhost`, private addresses, `*.local`) keep plain `http://` and `ws://` for development.
The friends' Windows server: `deploy/windows/close-plain-http.ps1` (issue #41, in
[deploy/windows/README.md](deploy/windows/README.md)).

`npm run docker:run` runs it in the foreground on port 8080. Without Docker: `npm run build:deploy`
then `npm run start` (Node 22+).

| Variable | Default | What it does |
|---|---|---|
| `PORT` / `HOST` | `8080` / `0.0.0.0` | where the server listens (inside the container `0.0.0.0` is right; without one, behind a proxy or tunnel on the same machine, `127.0.0.1`) |
| `JOIN_CODE` | unset | friends only: the Online panel asks for this code once and remembers it; wrong codes are refused with a message, 5 wrong tries per address per minute, then a one-minute wait. Unset = anyone with the address can join |
| `MAX_ROOMS` | `8` | rooms at once at most (a room is one 5v5 match; bots fill the empty seats); `MAX_ROOM_CPU` usually stops new rooms earlier |
| `MAX_ROOM_CPU` | `50` | issue #54: a new room opens only while the live rooms and it, at the measured cost of a room tick, take at most this % of the server thread (with room workers: of each of `ROOM_WORKERS` cores, and not while the main thread's event loop is late), and not while the loop is dropping ticks (see "Capacity"); `0` = `MAX_ROOMS` alone |
| `ROOM_WORKERS` | cores − 1 | issue #53: each match runs in a worker thread of its own, on up to this many cores; about 60 MB of memory a running match (see "Capacity"); `0` = every room on the main thread (the container's default). Under `node --permission` it needs `--allow-worker`, else the server runs every match on the main thread and logs why |
| `ROOM_WORKER_HEAP_MB` | `256` | issue #53: each room worker's V8 heap cap; a room past it ends alone, as a crash |
| `MAX_CLIENTS` | `60` | connected players at once (extra ones get "server is full") |
| `MAX_IDLE` | `60` | garage party sockets at once (issue #120; signed-in pilots with friends keep one open for online status, #124), counted apart from `MAX_CLIENTS`; `0` turns parties and online status off |
| `MAX_CONN_PER_IP` | `8` | open game sockets per address (friends behind one router share one) |
| `ALLOWED_ORIGINS` | same host | comma list of page origins allowed to open `/ws` and call `/api/…` (e.g. `https://game.example.com`); `*` allows any. On the internet list only the https origin |
| `TRUST_PROXY` | `0` | `1` behind a reverse proxy / platform router: per-address limits use the address the proxy appends to `X-Forwarded-For` (and the origin check accepts `X-Forwarded-Host`). Never set it when the container is reachable directly |
| `LOBBY_SECONDS` | `20` | lobby countdown before bots fill the seats |
| `PLAY_NIGHTS` | unset | issue #82: weekly play nights, e.g. `Fri 20:00-23:00 Europe/Sofia` (several with `;`: weekday, 24-hour local start and end, an IANA time zone, so summer time follows; an end before the start ends the next day). The garage's Play panel shows the next one in each player's own time, and during one quick play waits 60 s instead of the usual countdown while fewer than 4 humans are queued. Unset = no play nights; one the server cannot read is off, with a `WARNING` line at start |
| `LOBBY_WEBHOOK_URL` | unset | issue #82: an `https://` Discord-compatible webhook. The server posts "A quick-play room is waiting (2/10). Join: <link>" at most once every 15 minutes, and, with `PLAY_NIGHTS`, a reminder 30 minutes before each play night. The link is the https origin in `ALLOWED_ORIGINS` with `?lobby=quick`. A post never holds a join code, room code, name or address, and "Appear offline" pilots are not counted in it. Unset = nothing is posted and the server makes no outside call; the address is never logged (it holds the webhook's token). `/privacy` describes the posts while it is set |
| `DATA_DIR` | `../data` next to `dist-server/` (`/data` in the image) | pilot accounts in `DATA_DIR/boltyard.db` (SQLite, see "Pilot accounts"), their daily snapshots in `DATA_DIR/backups/`, moderation and telemetry. If it cannot be created or written, accounts are off (one log line) and the game works as without them. In Docker mount a volume there |
| `MAX_ACCOUNTS` | `50` | how many pilot accounts the server keeps |
| `ACCOUNTS_REQUIRED` | `0` | `1` = online play only for signed-in pilot accounts (no guests); with accounts off, nobody gets in |
| `CHAT` | `on` | `off` = no chat at all: the server drops every chat line and the game hides the chat line (players can also turn chat off or to team only in Settings) |
| `TELEMETRY_DAYS` | `30` | days of the telemetry log kept in `DATA_DIR/telemetry/` (see "Telemetry" below); `0` turns it off |
| `TELEMETRY_MB` | `200` | size cap of that folder: the oldest days go first, and a day that fills it alone takes no more |
| `FEEDBACK_DAYS` | `90` | days the "Send feedback" box's messages are kept in `DATA_DIR/feedback/` (at most 20 MB; see "Telemetry" below); `0` = no feedback kept, the box is not offered. Shown on `/privacy` |
| `LOG_DIR` | unset | the server writes its log to `LOG_DIR/server.log` instead of the console, moved aside daily as `server-<day>.log`. Unset = console only (the host decides how long it is kept, and `/privacy` says so) |
| `LOG_DAYS` / `LOG_MB` | `14` / `50` | days and total size of the log files kept in `LOG_DIR` |
| `OPERATOR_NAME` | unset | who runs this server, shown on `/privacy` and `/terms` (a handle is fine among friends; a real name before any public listing) |
| `OPERATOR_CONTACT` | unset | a contact address made for the game (e-mail or web address), shown on `/privacy` and `/terms` |
| `BACKUP_DAYS` | `14` | the server writes a snapshot of the account database each UTC day to `DATA_DIR/backups/` and removes those older than this many days (`0` = no snapshots). Shown on `/privacy`, so keep any copies you make yourself no longer |
| `MATCH_DAYS` | `180` | finished online matches (the match history, issue #39) are kept this many days in the account database, then removed. Shown on `/privacy` |

Endpoints: `/healthz` (200 `{ok, uptimeS, draining, rooms, clients}` while running, 503 while
stopping — the image's `HEALTHCHECK` uses it), `/status` (rooms and players as JSON, plus `live`: the figures of `/metrics` in ms), `/metrics` (live metrics in the Prometheus text format, issue #52: event-loop delay, each room's tick times over its last 10 s, sockets and rooms by state, wire bytes, pings, memory; both answer only callers on the same machine or home network, and a request a proxy forwarded counts only with `TRUST_PROXY=1` and a private visitor address; see deploy/windows/README.md, "Is it healthy?"), `/config.json` (what the page asks
to find its server; also says whether accounts, error reports and feedback are on), `/api/presence` (issue #82: `{presence: {online, lobby, battle, lobbies}, playNight?: {start, end}}`, how many pilots are on, as numbers only with "Appear offline" pilots left out, and the play night on now or next; the garage's Play panel asks every 30 s while it is open, and `/config.json` carries the same fields), `/api/…` (pilot accounts, below;
`POST /api/report/error|feedback`, error reports and feedback, see "Telemetry").

Running it on a Windows machine without containers (how the friends' server is set up, including
unattended deploys from that machine with `npm run deploy:windows`):
[deploy/windows/README.md](deploy/windows/README.md).

**What the host needs.** One container, one TCP port, WebSockets allowed, ~128 MB of RAM for
one match (256 MB recommended for up to 4 rooms; the heap is capped at 320 MB; with room workers,
`ROOM_WORKERS` above 0, add about 60 MB a running match, so the image keeps `ROOM_WORKERS=0`) and a share of
one CPU core: one 5v5 room averaged 25% of one Apple-M1 core inside Docker (Stage 8, 2 players),
so a small 1-vCPU machine should carry the expected ~10 players (one or two rooms). These are
estimates from single-room runs (see "Capacity" above for the load test). Traffic per player in
a 5v5, measured on the wire by `npm run load:test` (permessage-deflate with context, as browsers
negotiate it; 2026-11-15): **~7 KB/s down** (about 38 KB/s of JSON, deflated 5.4x) and ~1.2 KB/s
up (`boltyard_ws_bytes_out_total`, issue #52, agrees: about 5 KB/s for one player against bots). The image is ~66 MB compressed.
Built on an Apple-silicon Mac the image is arm64; for a typical x86 host build it with
`docker build --platform linux/amd64 -t boltyard .`.

**The page finds its server by itself.** It asks its own origin for `/config.json`; the
production server answers, so the Online panel defaults to `wss://<host>/ws` on an https page
and `ws://<host>:<port>/ws` on plain http. An https page never opens `ws://`. With `npm run dev`
or `play:lan` the answer is `public/config.json` ("no server here") and the default stays
`ws://<page host>:8787`.
`?server=` and an address the player typed still win.

**VPS with Docker.** Run the `docker run` line above. For https, put a reverse proxy with
automatic certificates in front of it (Caddy: `your.domain { reverse_proxy localhost:8080 }`;
nginx also needs `proxy_http_version 1.1; proxy_set_header Upgrade $http_upgrade;
proxy_set_header Connection "upgrade"; proxy_set_header Host $host;` — the socket's origin check
compares the page's origin with the Host the server sees, or set `ALLOWED_ORIGINS`), publish the container only on localhost (`-p 127.0.0.1:8080:8080`) and set
`TRUST_PROXY=1`. `docker stop` (SIGTERM) tells everyone in a match that the server is
restarting and ends the rooms cleanly (their battles finish offline on each player's machine).
To update without ending any match, drain first: while `DATA_DIR/drain` is being touched (at
least every 5 minutes, after the server started) no new rooms open, lobbies close and running
matches play to their end; `/healthz` then shows `draining: true, rooms: 0, clients: 0` and
the restart cuts nobody off. Delete the file to call it off. On the Windows host
`deploy/windows/drain-update.ps1` does this around the update.

**Container platform** (any service that runs a Dockerfile or an image and routes https to a
port): point it at this repository's `Dockerfile` or a built image, set the internal port to
`8080` (or set `PORT` to the port it gives you), turn on WebSockets if it has a switch, set
`TRUST_PROXY=1`, `JOIN_CODE`, and use `/healthz` as the health check. Keep it at **one
instance**: rooms live in the process memory, so players must all reach the same container
(no scaling out, no sleep-on-idle while a match runs). The server pings every socket every
25 s, so platform idle timeouts of 60 s do not cut matches.

**Pilot accounts.** Progress normally lives in one browser. On this server each friend can make
a pilot account from the chip at the top left of the garage: pick a name, and the server hands
out a **pilot code** (`XXXX-XXXX-XXXX`, 60 random bits). The browser remembers the sign-in, so
day to day nobody types anything; on another device or browser you sign in with name + pilot
code. The code is shown once, at creation — write it down: since issue #33 the browser keeps only
the sign-in token, never the code (a code an older build stored is shown once more under Account,
then forgotten). There are no chosen passwords: we chose server-made codes. They were first picked because
the server ran plain HTTP, where a password would travel in clear; it is HTTPS-only now, so
passwords (or passkeys and OAuth sign-in, which need a secure page) would be possible, but
codes still spare friends from reusing a password. Creating an account uploads the browser's current
progress once, capped at about two hours of play (level 14, 13,600 credits' worth, parts up to
that level; beyond that the full guest save is kept aside); signing in on a browser that has guest
progress keeps that guest save aside and brings it back on sign-out. Settings (quality,
sensitivity, volumes) stay per device. **The server owns the progress** (issue #37): every
Store, Workbench, Build, Upgrade and Missions action is sent as an operation that the server
applies itself with the same rules, about 2 s after the click; the browser shows the result at
once and corrects itself from the server's answer. If the server cannot be reached the game
keeps everything locally and sends the queued actions later ("Offline" on the chip); actions
made on two devices both count (one the server refuses, say a purchase the credits no longer
cover, is undone with a notice). An edited save is never uploaded. Battles against bots still
pay from the result the browser reports, clamped per battle and capped per day (UTC) at
148,920 credits, 199,680 XP and 720 components, which is 120 strong battles; normal play never
gets near it. **Online matches are paid by the server** (issue #39): when a match ends, the
server works out each signed-in pilot's result from its own simulation (damage, kills,
objectives, the winner; the same economy rules as offline, its own roll for components and the
crate) and pays the account itself, once per match and account — also a pilot who left or lost
the connection, whose robot a bot finished (the free crate goes only to pilots still flying at
the end), and a pilot who rejoined (#25) or took over a bot mid-match (counted from the
takeover). The results screen shows what the server paid. A battle reported with an online
match's id (an older page that finished it offline) counts only if the server never paid that
match, and never twice. A match that stops on a server
error or restart pays as a draw from what was played. Every finished online match is kept in the
match history (`MATCH_DAYS`, 180 days), guests by name only; a pilot sees their recent matches
under Missions → Stats (`GET /api/matches`), and their rows are in "download my data"; deleting
the account turns their name there into "Deleted pilot" at once and removes their rows with the
account for good. Guests are paid by their own browser, as before. A reload or a dropped
connection never makes a signed-in pilot's browser pay an online battle itself: the pilot can
rejoin, and otherwise the server pays at the end.
Creating an account needs the join code (if set); 3 new accounts per address per hour; sign-in
allows 5 wrong codes per address per minute and 10 per pilot per hour from new devices — a
browser that signed in to that account before shows a **device proof** (an HMAC the server handed
it; key in `DATA_DIR/device-proof.key`, outside the database and its snapshots; a new pilot code
voids every proof) and is not held back by a stranger's wrong tries for its name. A refusal says
how long to wait. The server stores only a salted hash of the code and hashes of the session tokens.

**Friends** (issue #123, parties phase 4): **Friends** in the chip's menu, for pilot accounts only
(a guest sees the panel disabled with "Sign in to add friends").
- **Add a friend** by their exact pilot name (any capitals); they accept or decline. Asking someone
  who already asked you makes you friends at once. A request nobody answers goes after 30 days; a
  declined one keeps the asker from asking again for 7 days (the one who declined may still ask).
  Remove a friend, or withdraw a request, at any time.
- **Blocks between pilot accounts are kept on the server**: the lobby's Block on a ✓ pilot, while you
  are signed in, also ends your friendship and drops their friend requests without telling them
  (they see "Request sent"). The panel lists them with Unblock (which lets them back on that device
  too). Mutes, and blocks of or by guests, stay in the browser as before (#38).
- **Who can send you requests**: everyone (default) or nobody.
- **Online status** (issue #124): each friend shows where they are, live: in the garage, queueing,
  in a lobby (with its code when it is listed), in a battle, practising (an offline battle or the
  Test Yard) or away (the game hidden 5 minutes), with their party's size; online friends come
  first, and friends in one party are grouped. A signed-in pilot with friends keeps the garage's
  party socket open for it (counted against `MAX_IDLE`); changes reach friends within about a
  second. Worked out from the connections and never stored. **Privacy** in the panel: **who sees
  you online** (friends, or **Appear offline**: friends see you offline, you still see them), **who
  can invite you to a party** (friends or nobody; a party link always works; invites come with
  #125) and who can send you requests. A blocked pilot never sees your status. Changes made with the
  `accounts` admin commands (delete, undelete) reach online status within 5 minutes.
- Limits: 10 lookups by name an hour (requests, and blocks by name), 30 requests waiting at once, 100 friends. Stored in `boltyard.db` (schema step 3:
  `friendships`, `social_settings`, `blocks`); requests past 30 days and finished declines are swept
  hourly. In "download my data" (`friends`); deleting the account takes the pilot off every friend's
  list at once, `accounts undelete` brings them back, and the rows go with the account for good.
- API (signed in, Bearer token): `GET /api/friends`; `POST /api/friends/request {name}`,
  `answer {id, accept}`, `remove {id}`, `block|unblock {id|name}`, `settings {showOnline?, invites?,
  requests?}` — each answers with the whole list. Party invites and Join (#125) come later.

**Account settings** (issue #33): **Account** in the chip's menu.
- **Change name**: the new-account rules and the name filter; once every 30 days; the old name
  stays reserved for that pilot 30 days (no other account and no guest takes it).
- **New pilot code**: shown once; the old code stops working and every device is signed out
  (this one gets a fresh sign-in).
- **Sign out all devices**, this one too.
- **Download my data**: a JSON file of everything kept about the account — the record without the
  code and token hashes, older copies from before format updates, its telemetry (only its own
  part of shared records), the feedback it sent while signed in (issue #46), its bans and the
  reports it made or that name it (without who reported it or other players' chat), with notes on
  each part. 3 a day.
- **Delete account**: type the name. At once: every device is signed out, the telemetry and the
  feedback lose the account id and the name ("Deleted pilot"). Kept 7 days for `accounts undelete`, then removed for
  good with its bans. A snapshot restored later does not bring it back: `DATA_DIR/deletions.json`
  (ids and dates only, kept until no snapshot can still hold them) makes the next start delete it
  again; `accounts undelete` takes it off that list.
- Changing the name and a new code need the current pilot code, or a sign-in on that browser in
  the last 15 minutes; deleting needs the name typed (a pilot who lost the code can still delete).
  A lost code is still the admin's `reset-code`. At most 20 such requests per account an hour; 5
  wrong codes per account an hour (plus the per-address limit). Online battles are tied to the
account: a signed-in browser sends its session token in the game socket's first message (only to
this site's own server, never in an address), and the server then uses the account's name and the
level its saved progress earned, whatever the browser says; the lobby and the scoreboard mark
such pilots with a ✓. A signed-in pilot flies only what the account owns: a robot with a part the
account does not have, or an upgrade above its own, is refused with a message naming it. One
account flies one robot at a time (a second tab waits until the first is gone). Guests still
play, tagged "Guest · unverified" in the lobby (their robot is not checked), but never under a
registered pilot name in any casing (they become `Guest-<name>`, and are told why); an expired
sign-in joins as a guest with a message. `ACCOUNTS_REQUIRED=1` turns guests away instead.
**Limits:** results of battles against bots come from the browser (capped as above, not
re-simulated); accounts made before the switch to server-owned progress kept what they had; a
guest's online result is still the browser's own.

Admin, for a friend who lost their code (runs and exits, does not start a server; uses
`DATA_DIR`): `node dist-server/serve.mjs accounts list` (also lists deleted accounts still kept),
`… accounts reset-code <name>` (prints a new code, signs out that pilot's devices), `… accounts delete
<name>` (kept 7 days, then removed for good), `… accounts undelete <name>` (brings a deleted account
back within those days), `… accounts rename <name> <new name>` (a forced rename; the name filter
applies; quote names with spaces), `… accounts suspend <name> <days>` (a ban of that account for some
days). A running server picks the change up within about 10 seconds.

**Moderation** (issue #38; same rules: runs and exits, uses `DATA_DIR`, a running server picks changes
up within about 10 seconds, no restart). Pilot, guest and robot names and chat lines go through a name
and chat filter on the server (the MIT `obscenity` word list with its leetspeak and look-alike folding,
plus Greek and Cyrillic look-alikes and letters typed apart): a rude or reserved name (admin, moderator,
BOLTYARD, server, the bots' names…) is refused with a neutral message, a rude robot name shows as
"Robot", rude chat words become `***`. Tune it without a deploy in `DATA_DIR/moderation/words.json`
(`{"block": [], "allow": [], "reserved": []}`, written empty at the first start). Players can mute
or block a pilot (kept in their own browser; block also hides the lobbies that pilot hosts) and report
one from a lobby seat or the online scoreboard (name, chat, cheating, other; 3 per player per room, one
per pilot, 10 per address an hour). `node dist-server/serve.mjs moderation reports [days]` lists the reports
(`DATA_DIR/moderation/reports.jsonl`, each with the room's last 20 chat lines, kept 30 days),
`… moderation bans` the bans in force, `… moderation ban <name> [days]` bans a pilot (their account if one
has that name, otherwise that name for guests; no days = until lifted) and `… moderation unban <name>`
lifts it. A banned pilot is refused at connect and at sign-in with the date the ban ends; one who is
connected is let go, and the address they used takes no new guests or accounts for up to a day (held in
memory only, never written to disk; signed-in pilots behind the same address still get in). The
strongest lever against ban dodging is `ACCOUNTS_REQUIRED=1` with a `JOIN_CODE`.
When an update changes the save format, account records are migrated, never wiped: each is
upgraded on its next save, and the old copy is kept in the database until the account is deleted. A
record from a newer build is left untouched and not loaded. In Docker:
`docker exec boltyard node dist-server/serve.mjs accounts list`.

**Account storage, backups, restore** (issue #32). The accounts live in one SQLite database,
`DATA_DIR/boltyard.db`, through Node's built-in `node:sqlite` (Node 22.13 or newer; no native
add-on, so it runs under `node --permission`). It is in WAL mode (`boltyard.db-wal` and `-shm` sit
beside it while it is open): every change is one transaction, written at once, so a server killed at
any moment loses at most the change it was writing. Do not copy `boltyard.db` while the server runs
(the copy can miss what is still in the WAL); copy the snapshots instead:
- **Snapshots.** Each UTC day the server writes `DATA_DIR/backups/boltyard-<day>.db` (`VACUUM INTO`: a
  complete, consistent database in one file) and removes those older than `BACKUP_DAYS` (14). `…
  accounts backup` writes one now (`boltyard-<day>-manual-<time>.db`), e.g. before a deploy. Copy
  `DATA_DIR/backups` off the machine with your other backups.
- **Restore** (the server must be stopped; refused while it has the database open): `… accounts
  restore boltyard-<day>.db` (a name in `DATA_DIR/backups`, or a path). The database it replaces is
  kept first as `backups/boltyard-<day>-before-restore-<time>.db`, so a restore can be undone the
  same way. Then start the server. Accounts deleted since the snapshot are deleted again at that
  start (issue #33, `deletions.json`; the log says "deleted again"); bring one back on purpose with
  `accounts undelete <name>` while its 7 days last. `npm run check:accounts` runs this drill.
- **Off-machine, continuous (optional).** [Litestream](https://litestream.io/getting-started/) can
  stream the WAL to a folder, an SFTP host or S3-compatible storage. It runs as its own process
  next to the server (the server under `--permission` never starts it); not set up here.
- **Moving from the account files.** Before issue #32 each account was a file `DATA_DIR/<id>.json`.
  The first start of a build with the database imports every readable `<id>.json` exactly as it is
  (any record version; migrated when loaded, as before) and remembers which files it imported, so
  a later start imports nothing twice (a new `<id>.json` put in the folder is imported then). The
  files themselves are never changed: they stay as the copy an older build reads. An account file
  from a newer build is stored as it is and its name stays taken. Pre-#32 `.bak` files stay where
  they are; `<id>.json.deleted` files are still removed 7 days after their delete. A deleted
  account's `<id>.json` goes when the account is removed for good. Once the new build has run fine
  for a while, the remaining `*.json` and `*.bak` files in `DATA_DIR` can be deleted by hand.
- **Rolling back to a build from before #32** (stop the server first). That build reads the
  `<id>.json` files, which hold the accounts as they were at the import: progress made since, new
  accounts and new codes are not in them. Keep `boltyard.db` (and `DATA_DIR/backups`) where they
  are: the old build ignores them. To come back to the database build later, start it again: it
  uses `boltyard.db` as it was when you rolled back. A file the old build changed meanwhile is
  logged at start ("changed after it was imported") and not imported over the database; to take
  the files instead, stop the server and move `boltyard.db`, `boltyard.db-wal` and
  `boltyard.db-shm` out of `DATA_DIR`: the next start imports the files afresh.

**Privacy: the operator's duties.** `/privacy` and `/terms` describe this server with its live settings (`DATA_DIR/privacy.md` / `terms.md` replace the text; `{{operator}}`, `{{contact}}`, `{{stored}}`, `{{retention}}` fill in the live values).
1. Set `OPERATOR_NAME` and `OPERATOR_CONTACT` (never in the repository); until then the pages say "not configured".
2. Set `LOG_DIR` (or rotate the host's logs yourself) and `BACKUP_DAYS`, so every period on `/privacy` is real.
3. Pilots with an account can download and delete their data themselves (Account panel, "Account settings" above). Answer other requests to see, export or delete data within a month; delete with `accounts delete <name>` (gone for good after 7 days; a restored snapshot does not bring it back).
4. Update the notice (or `privacy.md`) before adding anything that stores more, and keep players under 13 out.

**Security in short.** Same build rules and limits as the home-network server (see "Limits"
above: the server owns hits and results; with pilot accounts it also owns signed-in pilots' progress and checks their robots), plus: join code, room
and player caps, per-address socket limit, origin check, 10 s limit for request headers
(slow upgrades), 8 KB message cap, rate limits, idle and dead sockets dropped, GET/HEAD only,
a strict Content-Security-Policy, the process runs as a non-root user, a name and chat filter, player
reports, bans by account or name ("Moderation" above) and `CHAT=off`; none of it calls an outside
service — word lists, reports and bans stay in `DATA_DIR/moderation` on this machine. GET/HEAD only except the
account API (`/api/…`: JSON only, same origin, 256 KiB body cap, no cookies, `no-store`). Serve
it over https only (above): the join code travels in the first message.

### Releases and versions

- `npm run release -- patch` (or `minor`) bumps `package.json` and puts a `CHANGELOG.md` section
  listing the commits since the last `v*` tag on top. Rewrite it for players, then
  `npm run release -- tag` commits the release and makes the annotated tag `vX.Y.Z`. Nothing is
  pushed: `git push origin main vX.Y.Z` starts the Release workflow, which attaches the deploy
  zip and takes its notes from that section.
- Every build stamps in its build id, a fingerprint of `src/sim` and `src/shared` (the rules both
  sides run) and the newest changelog section (`scripts/build-info.ts`). `/config.json` reports
  `build` and `sim`. The server refuses a page built from other rules with "The game was
  updated", and the page offers a Reload button.
- An open garage asks for `/config.json` every 5 minutes and shows "Update available · Reload"
  when the server's build has changed. It never shows during a battle. The newest changelog
  section opens once per version as "What's new". `npm run check:update` tests both in Chrome.

## Controls

The default keys and buttons (every one can be rebound: "Rebinding" below).

| Key | Action |
|---|---|
| Mouse | Aim (click the battle view to capture the mouse; that click never fires) |
| Left mouse | Fire every **left-side** weapon (hold for sustained fire) |
| Right mouse | Fire every **right-side** weapon |
| Middle mouse | Ping: mark what the crosshair points at (enemy, pick-up, device, objective or a spot) for your team for 6 s — up to 2 at a time, 3 per 5 s |
| W A S D / arrows | Move relative to the camera: W forward, S back, A/D strafe |
| Shift | Sprint (+35% speed, drains energy) |
| Q / E | Device 1 / device 2 (a "Recharging" / "Not enough energy" note if it can't fire) |
| 1 – 4 | Switch weapon 1–4 off / on (saves ammo or energy) |
| F | Interact: pick up / plant / defuse (hold) in Battery Run and Bomb Squad |
| V or mouse wheel | Zoom to the close / first-person view |
| Tab (hold) | Scoreboard |
| Enter | Chat line in online battles (Tab: team / all) |
| Esc | Pause menu (Resume · Settings · Leave). Esc again resumes |

There is no jump: height comes from ramps, jump pads and elevators. All chassis share one
movement scheme; they differ in speed, acceleration, turn rate and terrain handling —
wheelers swing round before they reach full speed sideways, walkers side-step, trackers
pivot in place, hovers slide and ignore water / rough ground. Mouse settings are in Settings →
Controls (the gear button in the garage, or the pause menu; issue #67): **Raw mouse input** (on
by default: the pointer lock asks for unadjusted movement, without the system's pointer
acceleration, where the browser has it, and a plain lock where not; the row under it says what the
last lock got), **Mouse sensitivity** 0.05–5 with a number field and a "cm per 360° at <DPI>"
readout, **Zoomed sensitivity** 0.3–1.5× (0.6 by default), invert X and invert Y. Hip-fire
sensitivity does not change with the field of view (a 360° turn is the same distance of mouse
travel whatever the FOV); zoomed, the turn follows the zoom's magnification. A single mouse event
far larger than the mouse's recent movement is taken for a browser jump and dropped; a real flick
builds up over a few events and is kept, however fast (`src/client/lookTransfer.ts`).

**Controller (issue #60).** A pad that the browser reports with the "standard" mapping (Xbox,
PlayStation and most others in Chrome, Edge, Firefox and Safari) plays a battle; it can be
plugged in or pulled out mid-match, and keyboard and mouse keep working beside it (the larger
move wins, buttons add up). Any other pad gets a "Controller not recognised" line in the feed.

| Pad | Action |
|---|---|
| Left stick | Move (analog: half tilt is about half speed) |
| Right stick | Aim (about 200°/s across, 150°/s up and down at full tilt by default, speeding up across to 360°/s when held all the way over; a small push still turns a little; zoomed at the Zoomed sensitivity) |
| RT / LT | Fire the right-side / left-side weapons (no mouse capture needed) |
| RB / LB | Device 2 / device 1 (E / Q) |
| L3 (click the left stick) | Sprint: a toggle by default (until clicked again or the robot stops) |
| R3 | Zoom |
| X (left face button) | Interact |
| Y (top face button) | Ping for your team |
| D-pad up / right / down / left | Switch weapon 1 / 2 / 3 / 4 off / on |
| View (hold) | Scoreboard |
| Menu | Pause menu; Menu again resumes |

The last device used is the one in use: while it is the pad, the mouse cursor is hidden over the
battle view, the first-battle controls card closes on its first input, and pulling the pad out
pauses the battle (online: opens the menu, as Esc does). Zoom, scoreboard and interact follow the
same hold-or-toggle settings as V, Tab and F. Settings → Controls has **Controller sprint (L3)**
(Toggle / Hold) and **Controller vibration** (a short, light rumble when hit, firing a heavy gun or
destroyed; Chrome, Edge and Safari can, Firefox cannot and is skipped). Sticks use a radial
deadzone, rescaled (0.08 aim, 0.15 move by default). Once a controller has driven a battle on the device (or
while the browser shows one), Settings → Controls also shows its tuning (issue #67): vibration
strength, look speed across and up/down, the look response curve (Precision, the default:
0.25·m + 0.75·m², so a 0.2 push turns about 10°/s; Linear; Exponential, the old m²; or Custom: an
exponent and a small-push share), turn acceleration (on by default: held all the way over for
0.1 s, the turn speeds up across by +160°/s over 0.25 s; never while zoomed; its extra speed and
ramp time), the look stick's inner and outer deadzone and the move stick's, invert X / Y of each
stick, and swapped sticks (left-handed). There is no smoothing filter on the stick: the turn is
the rate times each drawn frame's real time, so it adds no latency.

**Trying stick values quickly.** `?padtune=` overrides the stick numbers for that page only
(nothing is stored), e.g. `/?padtune=inner:0.05,curve:linear,yaw:240,extra:200`. Keys: `inner`,
`outer` (look stick deadzones, 0–1), `minner`, `mouter` (move stick), `curve`
(`precision` / `linear` / `exponential` / `custom`), `exp` and `lin` (the custom curve's exponent
and small-push share), `yaw`, `pitch` (°/s), `accel` (`1` / `0`), `extra` (°/s), `ramp` (s).
Values outside the Settings ranges are clamped; unknown keys are ignored.

**Aim slowdown (issue #68)**, off by default: with it on, while a controller drives the look and
the crosshair is over an enemy the player can see (never through a wall, never a veiled robot),
the right stick turns at 55 % of its rate, easing out over about a metre around the robot and
over the last quarter of the guns' range. It never turns the camera by itself: with the stick at
rest nothing moves. Mouse aim is never touched. Pad use is disclosed: frames a controller drove
carry a flag the server counts, the lobby, the scoreboard and the results mark controller pilots with a small
pad, and the telemetry log records the device. A custom room's host can switch slowdown off for
the room ("No slowdown" under During the match); quick play allows it
(`src/client/aimSlowdown.ts`). The code: `src/client/padMapping.ts` (the layout table and stick maths),
`padReader.ts` (plugging, pulling, edges, drift), `padActions.ts` (into the input frames),
`gamepad.ts` (the browser side, rumble).

**Rebinding (issue #66).** The tables above are the defaults. Settings → Controls → **Bindings**
changes every action: move, look (keys or pad buttons; unbound by default: a digital alternative
to the mouse and the right stick, turning at the stick's full rate), both fire buttons, sprint,
both devices, interact, zoom, ping, weapons 1–4, scores and pause. Each action takes two keys or
mouse buttons and one controller button (the sticks stay: left moves, right looks). Click a slot
(or Enter on it) and press the key, mouse button or pad button; Esc cancels, and a pad slot gives
up after 8 s. A key already in use is offered as a **swap**, never doubled. Some keys are never
bound: **Esc** always opens the menu and cancels a capture (browsers use Esc to leave the mouse
capture and full screen, so a game cannot take it), and the OS keys and the browser's F5, F11
and F12 belong to them; pause takes a key but no mouse button. A key bound to pause pauses and
resumes beside Esc. The controller always keeps a pause button (it can be moved or swapped, not
cleared). Reset is per device. A key bound to a gun fires without the mouse capture, so the game
can be played from the keyboard alone. Changes apply at once. The bindings are stored with the
other settings **on this device only**: an account sync keeps each device's own (a different
machine means a different keyboard and pad). The code: `src/client/bindings.ts` (the store:
defaults, conflicts, reset, repair of a saved map) and `ui/settings/bindingsPanel.ts`.

**Prompts (issue #64).** Every hint names the key or button the player has bound, for the device
in use: touching the pad turns the HUD's device and weapon keys, the controls card, the pause
menu, the spectator line, the plant / defuse bar, mode descriptions, loading tips and Boot camp
into controller glyphs (drawn in the page, no image files) within the frame; a key turns them back.
The glyphs follow the pad: Xbox (vendor 045e or an XInput pad), PlayStation (054c; ✕ ○ □ △, Share
on a PS4 pad, Create on a DualSense), Nintendo (057e; B A Y X in their places: bottom, right, left,
top; Safari reports those buttons by their printed letter and is named that way) and a generic
set (face buttons by compass position, L1 / R1 / L2 / R2). Settings → Controls → **Controller
button prompts** fixes one family instead of Auto. Letter keys follow the keyboard layout where
the browser tells it (Chromium: Z Q S D on AZERTY). Texts carry tokens such as `{action:interact}`
instead of letters (also the sim's mode descriptions); the client fills them
(`src/client/prompts.ts`, `promptHub.ts`, `ui/promptView.ts`).

**Graphics quality** defaults to **Auto**: the game guesses a level from the GPU, measures the
garage for about half a second the first time on each device, and shows its pick as
"Auto (Medium)". During play it lowers the 3D resolution when frames run long (the HUD stays
sharp) and raises it again when there is room; if that is not enough, Auto drops one level and
says so. Low / Medium / High in Settings always win. The pick is stored per device
(`localStorage boltyard.perf.v1`, re-measured when the GPU changes) and is never synced to an
account. Settings → **Performance overlay** (or `?perf=1`) shows fps, frame times, the level and
the GPU, with a **Copy** button for reports. Settings → **Network readout** shows, in online
battles, under the pilot card: the ping, how often the server moved your robot by more than
5 cm in the last minute (and the largest move), and whether the snapshot stream stalled.
Graphics → **Advanced** also sets the **Render scale** (50–100 %, and 125–200 % supersampling on
screens under 150 % scaling), **Dynamic resolution** on / off and its **Target frame rate** (30, 60,
or the display's rate up to 144: a 120 Hz Mac can aim for 120). Settings → **Display** holds the
picture choices outside the preset: **Field of view** (94°–108° horizontal at 16:9; framing only,
the aim is untouched), **Brightness** (−50…+50 % with a calibration picture), **Vignette** and a
**Frame-rate limit** (display rate / 120 / 60 / 30; browsers always draw in step with the display,
so a limit is the display rate over a whole number).

### Telemetry (the server's own log; nothing leaves it)

In an online battle every player's game tells the server, over the game socket, how it is
doing, and the server writes that with its own figures to `DATA_DIR/telemetry/<day>.jsonl`
(one JSON object per line, UTC days). `npm run telemetry` copies the files from the home
server over SSH and prints one table per match. What is in it:

| Record | From | Holds |
|---|---|---|
| `match` | server | start (room, mode, map, seed, pilots, bots) and end (mode, map, winner, length, and `robots`: what each robot did, issue #83) |
| `room` | server, every 10 s | tick time median / 99th percentile / worst, ticks over 16.7 ms; the event loop's delay over the server's last 10 s (`loopMs`, issue #52); per pilot: ticks run without a fresh input (`starved`), inputs dropped from a backlog (`trimmed`), longest input queue, bytes waiting in the socket |
| `stats` | each game, every 10 s | frames drawn and frame time median / 95th / 99th / worst, hitches (frames over 50 ms), ping (latest and highest), snapshots, corrections (all, and each one over 5 cm with its size and the distance to the nearest robot), stalls (over 150 ms without a snapshot), quality level and render scale |
| `client` | each game, once per battle | build, browser string, graphics card, window size, CPU cores |
| `err` | each game | uncaught errors, rejected promises, a lost WebGL context: message, stack, the screen it happened on, how often it repeated. One raised with no battle socket open (garage, battles against bots) goes within a few seconds to `POST /api/report/error` on the page's own server, without a pilot name (issue #46); on a static host, or while that fails, it waits (up to 4, also across a reload) and goes with the next battle |

Stored per player: the pilot name and the fields above; no addresses. The server picks every
field by name and clamps it (`server/telemetry.ts`), takes at most 6 reports at once per client
(one more every 2 s), and a bad report is dropped without touching the player's connection.
`POST /api/report/error` (`server/reports.ts`) takes the same fields, at most 6 errors per
request and 5 requests a minute per address, writes them without any name and puts one line per
error in the server log; it answers 404 when `TELEMETRY_DAYS=0`.

**Source maps.** The production build makes hidden source maps (`sourcemap: 'hidden'`: no
link to them in the scripts). `npm run build:server` (part of `build:deploy`) moves them from
`dist/` to `dist-server/maps/<BUILD_ID>/` (the newest 3 builds are kept), which the server never
serves; `server/static.ts` refuses any `.map` anyway. `npm run telemetry` prints each error's
stack with the original `file:line`, from the maps of the build that reported it (`maps=PATH`,
else `dist-server/maps/`, else the server's maps copied once into `data/maps-home/`).

**Feedback.** In a battle's Esc menu and on the results, **Send feedback** opens a box: up to 500
characters, and a box to tick to attach the performance numbers from the end of the last battle
(fps, frame / GPU / CPU times, quality, draw calls, triangles, graphics card, window size). Mode,
map, online or not and `BUILD_ID` go with it; a signed-in pilot's account id and name are added
by the server from the session token (never from the page). `POST /api/report/feedback`, 3 per
address in 10 minutes, kept `FEEDBACK_DAYS` (90) in `DATA_DIR/feedback/<day>.jsonl` (20 MB cap),
listed on `/privacy`, in a signed-in pilot's "download my data", and stripped of their name and
account id when the account is deleted. Read it with `npm run telemetry -- --feedback`. The box
is offered only on a page served by a server that keeps feedback.

**Balance (issue #83).** Each `match` end record lists every robot, humans' and bots' alike: its
seat, team, whether a player flew it (`human`; `left` when no player finished it, `late` when a
player took it over from a bot), the result, its rank and parts with their upgrade levels (no
robot name or paint), damage dealt and taken (as it hit: the hit that breaks a part counts in
full, 0.4% over the damage applied), damage per barrel or device (`dmgBy`), kills, deaths,
assists, shots and hits, objective actions, device uses and pick-ups (`server/combatStats.ts`).
No pilot names; the signed-in pilots who flew a robot are there by account id only (`accounts`),
so it is in their "download my data" (with only their own id) and their id goes when they
delete the account. The room adds up the sim events as they come and builds the list once, at the end.
`npm run telemetry -- --balance` prints, for humans and bots apart, per part: robots that carried
it, wins-losses-draws, the win rate over decided matches with its 95% Wilson interval, damage
per match, the damage dealt with that barrel or device and its average upgrade level. Robots
that changed hands (`left` or `late`) are only counted. `min=N` hides parts fewer than N
robots carried (default 10); `mode=`, `map=` and `day=` pick matches, `local` / `dir=` as above.

## How to play

0. **First visit.** Pick a pilot name (the account-name rules; an invite link then goes straight
   on to its lobby). **Boot camp** is offered next and can be skipped at any point: about three
   minutes in the Test Yard (drive, left and right guns, switching a weapon, a device, a pick-up,
   breaking a module, destroying a target, carrying a battery), then a walk through the garage
   (build a module from the Grip and Rivet it pays you, put it on Patch, Upgrade). Settings →
   *Boot camp* plays it again. Each battle mode explains itself the first time you play it.
1. **Garage.** You start with *Patch* (a light wheeler with two rivet guns and a mine) and
   1,500 credits. Press **PLAY** and pick one:
   - **Quick match** — straight into a 5v5 quick-play room on the site's server; bots fill
     the empty seats. Greyed out, with the reason, when the page has no game server (then
     Practice is the default).
   - **Lobbies** — the lobby browser: create a lobby, join one with a code, or pick one from
     the list (see "Play online" above).
   - **Practice vs bots** — offline. Mode, map and team start on **Random** (a random battle
     mode on a rotation map it fits); or choose them, with team size (1v1–5v5) and bot
     difficulty.
   - **Test Yard** — a practice range with target dummies and no consequences — try new
     builds there (also on the button beside the robot slots).
2. **Battle.** One life per round, about five minutes. A 5-second countdown, then:
   - *Team Deathmatch* — destroy the whole enemy team.
   - *Battery Run* — steal the enemy battery from their base and bring it to your stand,
     twice (hold F near a battery to grab it). Wiping out the enemy also wins.
   - *Bomb Squad* — carry your bomb to the enemy base and plant it (hold F 3 s); it blows
     after 40 s unless defused (hold F 5 s). Wiping out the enemy also wins. Carrying a
     bomb (or a battery) slows you a little, so bring an escort.
   - *King of the Yard* — one point in the middle of the map opens 12 s in; the team with more
     robots on it holds it and scores 1 point a second (equal numbers: nobody scores). 60 points
     win, as does wiping out the enemy; at time-out the higher score wins, equal is a draw.
   Every module (chassis, body, head, each weapon) has its own durability: lose the body
   and you are out; a broken chassis immobilises you until a 10 s jury-rig gets you moving
   at 25%; a broken head scrambles your controls for the rest of the battle; a broken weapon
   falls off. Pick-ups on the map give energy, repairs, ammo or speed. Guns do not converge:
   each side's reticle shows where that side's guns point.
   After you are destroyed you can watch teammates or leave to the garage (the battle
   finishes in the background and its result still counts).
3. **Results.** Credits and XP for damage dealt, kills, objectives and a win; 2–5 upgrade
   components; a daily-mission line and a free crate.
4. **Back in the garage.** The robot is back as new: every module intact, every weapon fully
   loaded, ready for the next battle at once — after a win, a loss, a draw or leaving early.
   There is nothing to repair or buy back. Ammo still runs out *within* a battle. *Store* sells parts as your
   player level unlocks them. *Robot → Workbench* turns a housing + inset into a module,
   *Build* puts modules on a robot (watch the weight limit), *Upgrade* spends credits and
   components to raise a part's level (0–10), *Paint* colours it.

Bot difficulty is the skill of the **enemy** team; your bot teammates play at Normal. **Mixed**
gives both teams the same spread instead — per five robots one ace (Hard), two regulars
(Normal) and two rookies (Easy); you take a regular's place on yours — and online rooms always
use Mixed. Bots of one skill also differ a little in aim and reaction. Every bot also has a
**style**, dealt to suit its build: *brawler* (closes in, rarely hides), *hunter* (shoots the
legs of fast enemies — the only style that does), *marksman* (hangs back, takes perches,
hides and peeks), *wingman* (sticks with teammates and shoots what they shoot), *flanker*
(comes at you from the side, picks lone robots), *scrapper* (from close in, shoots your
strongest gun off). Bots facing a new player use parts a player of that level could own, and
are built to your robot's rank.

## Scripts

```sh
npm run typecheck      # client (DOM) + sim/shared (no DOM, no node) + tests/scripts (node)
npm test               # vitest: sim + shared + profile rules, incl. full headless bot matches
npm run build          # typecheck + production bundle
npm run check:browser  # own Vite server on a free port. First the "cannot play here" notices
                       # (simulated: no WebGL 2, no pointer lock, a touch-only device), then
                       # /?quick=1&autoplay=1&speed=4 in headless Chrome (playwright-core). Fails on
                       # console errors/warnings, a wrong notice, or if the results screen is not
                       # reached. Args: [path-or-full-url] [outDir] [maxSeconds]
npm run check:ui       # garage loop from a fresh profile in headless Chrome, screenshots to shots/garage/
                       # check:browser and check:ui take BROWSER=firefox|webkit (Playwright's builds:
                       # npx playwright-core install firefox webkit, into the user cache). Chrome is the
                       # default, and CI runs only Chrome
npm run check:perf     # performance safety net in headless Chrome: the Auto benchmark, the render scale
                       # dropping under GPU / CPU load (big viewport, CDP CPU throttling) and recovering,
                       # an Auto quality step-down, a manual level left alone; numbers per second,
                       # log + screenshots in shots/perf/. Load-sensitive: run it alone
npm run bench:render   # GPU-synced battle frame time per quality level and map (--q=low,medium,high,auto
                       # --maps=foundry2,gulch2 --size=1920x1080 --dsf=1 --runs=2; --breakdown = what each
                       # High feature costs). JSON to shots/perf/. Load-sensitive: run it alone.
                       # --q also takes graphics settings (medium+shadows=off, high+aa=msaa4); --pipes
                       # adds shadows-off|low|medium|high|ultra, dist-24|64, aa-off|fxaa|msaa2|msaa2fxaa|msaa4|msaa8
npm run check:graphics # Shadows and Anti-aliasing changed in a running battle (Foundry, Gulch): a shot of
                       # every choice, AA crops, the worst frame after each change (fails over 100 ms for
                       # Shadows) and page errors; --dsf=1|2 --size= --maps=; to shots/graphics/
node scripts/ui-sizes.mjs  # UI scale: every main screen at 8 window sizes, overlap check, shots/garage/sizes/
npm run shots          # screenshots of gallery, garage, every map, HUD and effects to shots/
npm run sim            # headless 5v5 bot matches: every mode x map, summary of length / outcome,
                       # first contact (s) and stuck bots (alive, mobile, wanting to move, < 1.5 m in 20 s);
                       # --stuckpos prints where they stuck
                       # (--modes= --maps= --size= --difficulty= --rank= --quiet, seeds...)
                       # --swap: each seed twice, the rosters exchanged between red and blue the second
                       # time, then a side table (red's share of games with a 95% Wilson interval and of
                       # pairs with a 95% t interval, paired tests with adjusted p, first contact,
                       # objective timings); --json=<file> writes every match
npm run eval:maps      # map side balance (issue #88): 32 paired seeds (--swap) x modes x maps in child
                       # processes (--jobs=, default half the cores), report to research/map-balance.md
                       # (--seeds=32 --first=1 --maps= --modes= --chunk=8 --out=); --json=<file> keeps
                       # the matches, --from=<file> rewrites the report from them
npx tsx scripts/balance.ts   # Stage 5 balance report: rank-matched mixed rosters, win / survival
                       # by weight class, weapon count and preset, damage per barrel, lengths, draws.
                       # --ranks=1,3 --seeds=10; --proxy=easy|normal puts Patch (driven by a bot of that
                       # skill, as a stand-in for a player) into game-style rosters: --difficulty=easy|normal|hard
npx tsx scripts/bot-eval.ts  # bot quality: same builds on both teams, only the brains differ —
                       # win rate, kills, where hits land (chassis/body/head/guns), robots immobilised,
                       # K/D per style and per skill. --red=hard --blue=normal (easy|normal|hard|mixed)
                       # --seeds=8 --modes=tdm --maps=... --rank=3; --proxy=normal puts Patch on red
                       # (what a starter robot takes); --neutral makes every style play the same (control);
                       # --baseline=blue plays blue without the #84 bot pass (the pass head to head);
                       # --pass=turrets,pads,veil,kite: only those parts on the other side
npx tsx scripts/economy.ts   # economy pacing: a fresh profile plays N battles with the real profile
                       # rules (missions/crates/achievements with --meta=1) — credits, levels, first part/upgrade
npm run server         # online server (see "Play online"); --host 0.0.0.0, --port N, --lobby S
npm run check:online   # online end to end, two scenarios: (1) server + 3 headless pages (2 autoplay
                       # pilots reach the same results; 1 disconnects mid-match), chat; (2) the Gulch (gulch2) with
                       # 3 robots built from Stage 7 parts: new weapon state in snapshots, same results,
                       # shown vs fired rounds, crate + missions registered. Screenshots: shots/online/
npm run check:online-input  # real keyboard/mouse with ?lag=80: key-to-move frames, correction
                       # sizes, mouse-to-aim frames. Args: [lagMs] [lossPct] [map]
npm run check:gamepad  # issue #60: an offline battle with a fake standard gamepad (navigator.getGamepads
                       # replaced in the page): plug in mid-match, half tilt ≈ half speed, look, both
                       # triggers without mouse capture, weapon toggle, rumble, Menu pause / resume,
                       # pull out → pause, keyboard still drives; #68: aim slowdown off by default,
                       # slower over an enemy when on, never a turn with the stick at rest. Screenshots: shots/gamepad/
npm run check:padfeel  # right-stick feel: a fake pad on a fake 60 / 120 / 144 Hz display (and 120 paced
                       # to 60): turn rate at tiny pushes (0.1–0.3), jitter at a held stick, robot shake,
                       # turn acceleration, step latency, sine roughness. Args: [--hz=60,120,144,120h]
                       # [--pad-hz=250] [--load=ms] [--query=padtune=…] [--json=file] [--dump=prefix] [--check]
npx tsx scripts/pace-sim.ts  # frame pacing (#155): the real pacer + dynamic resolution on a fake 60 / 120 / 144 Hz
                       # display, frame costs 6–19 ms with noise: interval mean / SD / p95, late frames,
                       # rate switches. Args: [--case=120:9] [--seconds=120] [--noise=0.12]
npm run check:telemetry     # telemetry end to end: 25 s online at ?lag=80 against a dev server with
                       # --telemetry <temp folder>; the log must hold the match, the client, stats
                       # windows with the simulated ping, room reports and an error thrown on purpose;
                       # the network readout must show that ping. Args: [lagMs] [WIDTHxHEIGHT]
npm run telemetry           # copy the home server's telemetry files over SSH (data/telemetry-home/)
                       # and print the latest day's matches, error stacks with the original file:line.
                       # Args: [day=YYYY-MM-DD] [local] [dir=PATH] [maps=PATH] [--feedback: the feedback
                       # players sent]; BOLTYARD_TELEMETRY_FROM / _FEEDBACK_FROM / _MAPS_FROM override the scp sources
npm run check:online-fire   # every barrel + Twin online with the real mouse at ?lag=80: trigger to
                       # first effect (ms / frames), server rounds vs rounds shown. Args: [lagMs] [ids]
npm run bench:server   # server CPU per tick: one 5v5 room (bytes per client), then 1/4/8/16 rooms on each
                       # rotation map: per-room median/p95/p99/worst and the loop's cost (~8 min).
                       # Args: [seconds=180 rooms=1,4,8,16 ticks=1200 maps=foundry2,gulch2 mode=tdm]
npx tsx scripts/cull-yield.ts [--modes=tdm,hold --maps=… --size=5] [seeds]  # #131: share of enemy-ticks
                       # line-of-sight culling could ever hide (far, quiet, moving, sampled-occluded)
npm run load:test      # load test (#51): bot clients over real WebSockets (deflate) against its own
                       # production server on a free port: server CPU, tick p50/p95/p99/worst, loop
                       # gaps, memory; per client wire KB/s, snapshot gaps, round trips; per room.
                       # Args: --clients=20 --mix=full|live|10q*2,2c,1c --seconds=120 --warmup=20
                       # --server=ws://host:port/ws (refuses 8080 and internet hosts without --i-know)
                       # --workers=N (ROOM_WORKERS of its own server; 0 = every room on one thread)
npm run check:room-workers # issue #53 in real time with fake sockets: N rooms in worker threads plus
                       # one whose worker sleeps 200 ms a second; the others' snapshot gaps, the main
                       # loop's delay, tick costs, each worker's heap and CPU, rss before / during /
                       # after. Args: [rooms=8 seconds=20 workers=N sleep=200 heap=MB] (built worker)
npm run check:presence # presence load test (#124): 50 pilot accounts x 10 friends on the real server
                       # core; flush time against 1% of the 60 Hz tick budget. Args: [seconds=360]
npm run build:assets   # scenery models: assets-src/models/*.glb -> optimised public/models/*.glb +
                       # manifest.json (dedup, weld, join, prune, meshopt; refuses a model without a
                       # licence entry in assets-src/credits.json — see assets-src/CREDITS.md)
npm run build:audio    # sound effects: cut assets-src/audio/sources/ by assets-src/audio/sounds.json
                       # into public/audio/*.mp3 + manifest.json (refuses a source without a licence record)
node scripts/blockout-shots.mjs  # large-map review shots (--map=foundry2 by default): views, hallway / tunnel cutaway, battle
npx tsx scripts/map-plan.ts foundry2 --out=shots/blockout  # top-down plan of any map from its data (layout.png + layout-upper.png)
npx tsx scripts/map-areas.ts foundry2  # named areas (MapDef.areas, issue #97) over the nav grid: unclaimed floor + a picture per layer
npm run build:deploy   # client build + one-file server bundle (dist-server/serve.mjs) + .br/.gz assets
npm run start          # production server: page + /ws on one port (PORT, default 8080); see "Deploy"
npm run docker:build   # the container image (boltyard); docker:run runs it on port 8080
npm run check:deploy   # builds the image, runs it with a join code, 2 headless pages play a match
                       # through it (+ one through a local https proxy: wss://, restart notice),
                       # then check:accounts
npm run check:accounts # built server under node --permission + temp DATA_DIR: create / sign in /
                       # sync / 409 / restart / sign-out / admin reset in headless Chrome; the import
                       # of an old account file, the daily snapshot and a restore drill (#32)
npm run check:secure-notice # built server set up HTTPS-only (127.0.0.1, one https origin): no start-up
                       # warning, no answer on the network addresses, socket refuses the http page,
                       # and Chrome shows the "use the https address" notice on a plain-HTTP name
npm run deploy:windows # ON the Windows game server: drop the build into the unattended deploy path
                       # (--build to build first); see deploy/windows/README.md "Unattended deploys"
npm run check:agent-deploy # Windows: the unattended deploy scripts against temp folders + an HTTP stub
npx tsx scripts/nav-map.ts <map>             # ASCII nav grid
npx tsx scripts/sim-debug.ts <mode> <map> <seed>
```

## URL parameters and debug hooks

| Param | Effect |
|---|---|
| `?quick=1` | Skip the garage, start a match immediately |
| `?autoplay=1` | A bot brain drives your robot (no pointer lock needed) |
| `?mode=tdm\|batteries\|bombs\|hold\|range` `?map=foundry2\|gulch2\|drydock2\|frostworks2\|wrenfield2\|testyard` | Mode / map (the five large maps, about 200 × 144 m on three levels; a map id the game does not have starts the default, foundry2) |
| `?team=red\|blue` `?difficulty=easy\|normal\|hard` `?teamSize=1..5` `?seed=N` | Match setup |
| `?speed=N` | Sim time scale (1–20) for automated checks |
| `?quality=low\|medium\|high` | Pin render quality (also turns dynamic resolution off unless `&dynres=1`) |
| `?gfx=shadows:off,aa:msaa4` | With `?quality=`: pin graphics settings on top of that level (`setting:value` pairs as in Settings → Graphics → Advanced: `shadows`, `shadowDistance`, `aa`, …); used by `check:budget` and `bench:render` tiers such as `medium+shadows=off` |
| `?perf=1` | Show the performance overlay (fps, pacing (display rate, paced rate, how often it switched), frame ms avg ± spread / p95 / worst and late frames (missed a vsync) over 5 s, GPU/CPU ms, level and who chose it, render scale, draw calls, GPU name; **Copy** button). Also in Settings → Performance overlay |
| `?dynres=0\|1` | Dynamic resolution off / on (wins over the setting) |
| `?fov=N` | Battle field of view in vertical degrees (clamped to the menu's 62–75), wins over the setting; for screenshots and `check:budget --fov=` |
| `?bench=1` | Run the Auto quality benchmark again (next time the garage shows) |
| `?screen=hub\|build\|workbench\|upgrade\|paint\|store\|stats\|missions\|achievements\|results\|gallery` | Open a screen directly |
| `?profile=rich` | Level 30, lots of credits, every part (separate storage key; your profile is untouched) |
| `?online=1` | Open the online panel and connect at once (`&autoplay=1` lets a bot fly your robot online) |
| `?lobby=quick` `?room=CODE` | Online: once connected, join quick play / the room with that code (the invite link is `?online=1&room=CODE`); in the PLAY menu `?room=` makes Lobbies (joining that room) the default tile |
| `?party=CODE` | Join that party from the garage (issue #120; the party's invite link). A `?room=` in the same link wins |
| `?server=ws://host:port` `?name=Pilot` | Online: server address, pilot name override |
| `?lag=N` `?loss=P` | Online: simulated latency (ms each way) and packet loss (%) |

`window.__game` exposes `{ world, state, localId, startMatch(opts), setLoadout(loadout), profile, account, game }`;
`state` is `'garage' | 'loading' | 'match' | 'results'`; `game.paused` / `game.setPaused(on)` /
`game.onPauseChange(fn)`. The profile (`localStorage` key `boltyard.profile.v2`, `version: 3`) is
modelled by the pure functions in `src/client/profile/model.ts`; damaged or old saves are repaired
or replaced on load. A battle in progress is stored with a snapshot every 3 s, so reloading the page
cannot dodge it: it finishes in the background and the result is applied ("While you were away…").

## How the code is organised

```
src/shared/   pure data + helpers: types, constants, catalog/ (every part), loadout.ts (validate,
              computeStats, rank), economy.ts (rewards, levels, prices, upgrades),
              maps/, robotLayout.ts (module hitboxes + sockets), rng, math
src/sim/      the game rules — no three.js, no DOM, runs in Node. World (create/step/drainEvents/
              snapshot), Robot, movement, damage, weapons/ (barrel families), devices/, pickups,
              props, traversal (jump pads, elevators), modes/, nav/ (2.5D grid + A*), ai/ (bot brain,
              presets, rank-matched rosters, difficulty)
src/shared/net/  online protocol (messages, input packing, limits, text cleaning) + snapshot deltas
src/client/   main.ts (loader) → boot.ts → Game.ts (screen state machine + fixed 60 Hz loop),
              match/ (MatchDriver: LocalDriver steps the sim here, net/NetDriver mirrors the server),
              net/ (connection + lag simulator, prediction, interpolation, fire prediction, online
              panel, chat; telemetry: sessionStats.ts sums up a stats window, Telemetry.ts sends
              it and the errors, netReadout.ts + NetReadoutOverlay.ts are the on-screen readout), input.ts, camera.ts, render/ (robot parts, world, garage, VFX),
              audio/ (sampled effects + generative music), ui/ (garage screens, HUD, battle overlay, results, settings,
              Play panel and Practice vs bots: ui/play, ui/setup; ui/common/reportDialog.ts: Report a pilot),
              profile/ (model, localStorage, account.ts: account sync, chatPrefs.ts: mute / block / chat setting,
              friends.ts: the friends API; its panel is ui/garage/FriendsUI.ts)
server/       online server (Node + ws): index.ts (dev CLI, sockets), serve.ts (production: static
              files + /ws on one port, env settings, accounts API + admin command), accounts.ts (pilot
              accounts: hashing, limits, admin commands), accountStore.ts + accountSchema.ts (the
              SQLite account database: migrations, JSON import, snapshots), friends.ts (friends, requests,
              server-side blocks; schema step 3), static.ts, GameServer.ts (lobby browser, quick play,
              custom lobbies, checks, limits, join code), Room.ts (lobby + one authoritative 60 Hz World;
              the lobby rules are src/shared/net/lobby.ts), Client.ts, validate.ts,
              telemetry.ts (the fields a client's report may hold), TelemetryLog.ts (the log on disk),
              reports.ts (POST /api/report/error|feedback: page errors with no socket, Send feedback),
              textFilter.ts (name and chat filter), moderation.ts (word lists, bans, reports in
              DATA_DIR/moderation), moderationAdmin.ts (the accounts + moderation admin commands)
tests/        vitest for shared + sim + profile rules
scripts/      headless sim, balance and economy reports, browser checks, screenshots
```

Rules that keep it extensible: the sim never imports client code (checked by a test); only the
sim changes game state and bots act only through `InputFrame`s exactly like the player; the sim
steps at a fixed 60 Hz and rendering interpolates; content lives in registries keyed by id.

Yaw convention: yaw 0 faces +Z, positive yaw turns toward +X (`rotation.y = yaw`, model front on
+Z), so in that frame the robot's LEFT is +X. Weapon slot 0 = left upper, 1 = right upper,
2 = left lower, 3 = right lower; even = left side (LMB), odd = right side (RMB).

### Assembled robot view

`src/client/render/robotModel.ts` builds a robot mesh from a Loadout (battle, garage, podium):

```ts
const model = buildRobotModel(loadout, { team: 'red' });   // omit team in the garage
scene.add(model.root);
model.setPose({ chassisYaw, upperYaw, aimPitch });         // radians, sim conventions
model.animate({ time, dt, speed, localVel, grounded, firing: false, spin: 0 });
model.muzzleWorld(0, outVector3);
model.dispose();
```

## Adding content (registries — never edit World.ts)

| Content | Where | How |
|---|---|---|
| **Part** (stats) | `src/shared/catalog/*.ts` | Add a record to the right file (`chassisParts.ts` frames/engines, `bodyParts.ts` shells/batteries/heads, `weaponParts.ts` mechanisms/barrels, `devices.ts`). Ids are unique across categories (checked at load). Give it a `price` and an `unlockLevel` (Store gate). Then add a mesh (below). |
| **Part mesh** | `src/client/render/parts/` | `registerPartBuilder('partId', (colors) => ({ root, animate? }))` in the file for its category. Sockets: frames `socket_body`/`socket_engine`; shells `socket_head`, `socket_weapon0..3`, `socket_battery0..1`, `socket_device0..1`; mechanisms `socket_barrel`; barrels `muzzle` — positions in `shared/robotLayout.ts`. `tests/partMeshes.test.ts` checks every catalogue id has a builder. |
| **Barrel family** | `src/sim/weapons/` | Add the name to `BarrelFamily` in `shared/catalog/types.ts`, write a `BarrelFamilyHandler` (`fire(ctx)` produces ONE shot — ammo, energy, fire rate and toggles are handled by the generic loop; optional `tick(ctx)`), `registerBarrelFamily(handler)` in `weapons/index.ts`. Helpers: `shotDir`, `applySpread`, `fireRay`, `firePenetratingRay`, `resolveHit` (`weapons/common.ts`), `spawnProjectile`, `fireCone`. Mechanism modifiers arrive pre-applied in `ctx.stats`. Add a sound in `client/audio/Sfx.ts` `soundForWeapon` and a look in `render/vfx`. |
| **Device** | `src/sim/devices/` | Add the `DeviceDef` (energy, cooldown, `params`) to `shared/catalog/devices.ts` (new `DeviceParams` variant if it is a new kind), write a `DeviceHandler` (`activate(world, robot, def)` returns false to refuse without spending; optional `tick(world, entity, dt)`; use `canDeployAt` / `makeEntity`; pass a `createMoveBlocker` collider to `addDevice` if robots must not drive through it), `registerDevice(...)` in `devices/index.ts`. |
| **Mode** | `src/sim/modes/` | Extend `BaseMode` (state in `this.state`; override `tickActive` (call `checkElimination`), `onRobotDestroyed`, `canAct`, optional `botTask()` for bot roles), `registerMode({ id, name, description, create })` in `modes/index.ts`, add the id to `BATTLE_MODE_IDS` if Practice's Random may pick it. Countdown, timeout draw, banners and `end()` come from `BaseMode`; helpers in `modes/objectives.ts`. |
| **Map** | `src/shared/maps/` | Export a `MapDef` (primitives, spawns, `pickups`, `batteries` / `bombSpawns` / `bombTargets`, `jumpPads`, `elevators`, `props`, palette, theme), `registerMap(MY_MAP)` in `maps/index.ts` (and `BATTLE_MAP_IDS`). Helpers in `maps/kit.ts`. Floors may stack up to three deep (the layered nav grid, `src/sim/nav/grid.ts`); every area reachable by ramp, or by a jump pad / elevator with a walk or drop back (`stopOnLanding` pads for roofs; `perches` = high spots bots may hold; `interiors` = enterable houses: walls with door / window gaps under a roof, which the client dresses and cuts away while the camera's robot is inside); `tests/maps.test.ts` checks size, three levels and fairness measured on the nav grid for a map with `fairness` data (the five large maps, none mirrored) or mirror symmetry for one without, reachability, pad arcs and pits. Optional dressing in `client/render/world/`. Prop `kind`s listed in `client/render/world/scenery/catalog.ts` draw from a glTF model (public/models, loaded on the match loading screen, code mesh as fallback) or a code mesh, instanced; the map data stays boxes. |
| **Pick-up** | `src/sim/pickups.ts` | `registerPickupType({ id, name, apply(world, robot) })`; add a look in `client/render/world/entities.ts`. |
| **Bot preset** | `src/sim/ai/presets.ts` | `registerBotPreset({ id, name, loadout, weight?, style? })` at upgrade level 0; `ai/ranked.ts` scales it to any robot rank and the tier cap only offers it once the player's level reaches its parts' unlock level − 3. |

Mode state for the HUD (`world.mode.state`): `phase`, `timer`, `score`, `winner`, `endReason`,
`objectiveScore` / `objectiveGoal`, `overtime`, `messages`, and `objectives[]`
(`{ id, kind, pos, team, label, state, carrierId, progress, timer }`).

## Balance and economy (Stage 5)

Numbers live in data: the catalogue files, `DURABILITY_SCALE` (`shared/constants.ts`), the
economy constants (`shared/economy.ts`), `CLASS_HITBOX_SCALE` (`shared/robotLayout.ts`),
`DIFFICULTY_PROFILES` (`sim/ai/difficulty.ts`). Re-run `scripts/balance.ts` and
`scripts/economy.ts` after changing them; PLAN.md "Deviations → Stage 5 — QA" lists the
measured results and every number that changed.

## Known limitations

- Online play runs on your own machine, home network or one small container (see "Deploy";
  "Play online" lists what the server cannot check). One server process holds all rooms, each
  match in a worker thread of its own (see "Capacity"); about 60 MB of memory a running match. Parties queue together (#121) but nothing matches them by skill; no
  warm-up area while waiting; no spectating a match that is too far along to join. Your own shots show at once (every
  weapon, Twin included); what they hit, chain jumps and cluster bomblets arrive one round trip
  later. Driving pressed along a wall can now and then be corrected by up to ~0.5 m (smoothed
  over ~0.1 s): the server's and your copy of the physics scene can snag on the wall at
  slightly different points.
- Bots are decent but readable. Since #84 they shoot enemy turrets in reach (an enemy robot in
  reach still comes first), take a jump pad within 10 m in a fight (onto high ground, away when
  hurt, across a gap), kite enemies with shorter guns, and lose an enemy that goes under Veil the
  way a player does: they shoot where it vanished for a moment, answer with their Ping, and know
  it again only on their own Ping's radar or within 8 m (heard, aimed at less well); under their
  own Veil they hold fire until close. They still neither place nor read callouts, and hunt an
  unseen enemy by where it really is (players see name tags through walls within 45 m, not
  beyond). The pass measured even against the bots before it (`bot-eval --baseline`). Light
  builds still win a little less often than heavy ones at the same rank (see PLAN Deviations).
- Floors stack at most three deep (the nav grid keeps up to three layers per column).
- Sound effects are sampled CC0 recordings and the music is generative; both have been checked
  for wiring and levels, not tuned by ear in all situations. The pause menu ducks the music
  rather than silencing it.
- Pointer lock needs a real browser window: in some embedded browsers the mouse cannot be
  captured, and then guns cannot fire. A browser with no pointer lock at all gets a notice at load.
- The physics chunk (Rapier with its WASM inlined) is ~1.7 MB gzipped; first load on a slow
  connection takes a few seconds.
- Performance is measured on the owner's Apple M1 Pro (the target machine, native Retina
  resolution) and an RTX 3060 Ti PC (PLAN §5 "Stage 13"); not on integrated Intel graphics.
