# BOLTYARD on a Windows 11 machine (no containers)

How the friends' server is set up. One Node process serves the game page and the game
socket on TCP 8080, on this machine only (`HOST=127.0.0.1`). Friends reach it over HTTPS/WSS
through a Cloudflare Tunnel (the `cloudflared` service connects outwards and forwards the game
domain to `http://localhost:8080`); no router forward, no firewall rule for the port. Until
issue #41 the router also forwarded 8080 as a plain-HTTP address; "Close the plain-HTTP
address" below is the one-time switch.

## Layout on the machine

| Path | What |
|---|---|
| `C:\boltyard\dist\` | the built game page (`npm run build:deploy`) |
| `C:\boltyard\dist-server\serve.mjs` | the server, one bundled file (no `node_modules`) |
| `C:\boltyard\run.cmd` | settings + start line (see `run.cmd.example`); holds the join code |
| `C:\boltyard\data\` | `DATA_DIR`: pilot accounts in `boltyard.db` (SQLite, with `boltyard.db-wal` / `-shm` beside it while the server runs); the old `<id>.json` files from before issue #32 stay as the rollback copy |
| `C:\boltyard\data\backups\` | a snapshot of the account database per day, `boltyard-<day>.db`, kept `BACKUP_DAYS` (14) days — **copy this folder off the machine** with your other backups |
| `C:\boltyard\data\telemetry\` | the telemetry log, one `<day>.jsonl` per day, 30 days / 200 MB kept (main README, "Telemetry"); read it from the Mac with `npm run telemetry`. Safe to delete |
| `C:\boltyard\logs\server.log` | log, written by the server itself (`LOG_DIR`): moved aside daily as `server-<day>.log`, 14 days / 50 MB kept. `console.log` catches only crashes (rotated to `console.old.log` above 5 MB at start). With an older `run.cmd` (no `LOG_DIR`) the console output still goes to `server.log`, rotated to `server.old.log` at start |

- Node.js LTS installed machine-wide (`winget install OpenJS.NodeJS.LTS --scope machine`).
- Scheduled task **Boltyard**: at startup, runs `run.cmd` as `NT AUTHORITY\LOCAL SERVICE`,
  restarts every minute if it stops, no time limit.
- `cloudflared` as the automatic Windows service `Cloudflared` (the tunnel).
- Optional: scheduled task **BoltyardWatchdog** (`install-watchdog.ps1`, issue #52): checks the
  server every minute and writes alerts to `logs\watchdog.log`; settings in `C:\boltyard\watchdog.cmd`.
  See "Is it healthy?" below.
- No Windows Firewall rule for 8080 (the old `boltyard-8080` is removed by `close-plain-http.ps1`).

## What limits the damage if the game server had a bug

- It runs as `LOCAL SERVICE` (no admin rights, no access to user files).
- Node's permission system: network, read access to its own two folders, read + write in
  `data\` and `logs\` only — no other file writes, no child processes, no native add-ons. Worker
  threads only with `--allow-worker` (issue #53, the room workers, below): a worker thread keeps
  every one of these limits (checked on this host: a worker cannot read outside the allowed
  folders, write, or start a process). One gap: Node does not check SQLite's own file access against these flags (the account
  database, `node:sqlite`); the server only ever gives SQLite paths inside `data\` that it builds
  itself, and SQLite extensions stay off.
- `C:\boltyard` is writable by administrators only; the service account can read it and
  write only in `logs\` and `data\`.
- It listens on 127.0.0.1 only: from outside it is reachable only through the tunnel, over
  HTTPS/WSS, so Cloudflare sits in front of it and the join code never travels in clear.
- Server limits (see the Deploy section of the main README): join code with 5 tries a minute
  per address, 8 sockets per address, 24 players, 8 KiB messages, flood and silence
  disconnects, sockets that do not join within 20 s are closed, `/status` and `/metrics` answer
  only callers on this machine or the home network (never through the tunnel), same-origin
  check on the socket, security headers.

## Is it healthy? (issue #52)

**At a glance**, on the PC: `curl http://127.0.0.1:8080/healthz` →
`{"ok":true,"uptimeS":…,"draining":false,"rooms":…,"clients":…}`. Not answering, or `ok:false`
(503 while it stops), means the server is down; the `Boltyard` task restarts it within a minute.

**Live figures**: `curl http://127.0.0.1:8080/metrics` (Prometheus text, seconds and bytes) or
`/status` (JSON; its `live` object holds the same figures in ms). In PowerShell, the lines that
matter most:

```
(Invoke-WebRequest -UseBasicParsing http://127.0.0.1:8080/metrics).Content -split "`n" | Select-String -Pattern '^(nodejs_eventloop_lag_p99|boltyard_room_tick_p99|boltyard_room_ticks_over|boltyard_clients\{|boltyard_rooms\{|nodejs_heap_size_(used|limit)|boltyard_client_rtt_p90|boltyard_ws_bytes_out)'
```

| Metric | Healthy | Worry when |
|---|---|---|
| `nodejs_eventloop_lag_p99_seconds` (how late timers ran, last 10 s) | under 0.03; an idle server on Windows already shows about 0.006–0.012 (the 15.6 ms timer, #55) | over 0.1: every room's ticks run late |
| `boltyard_room_tick_p99_seconds{room=…}` (each running room, last 600 ticks) | under 0.008 | over 0.0167: ticks longer than a tick |
| `boltyard_room_ticks_over_budget{room=…}` | 0 | more than a few: that room cannot keep up |
| `nodejs_heap_size_used_bytes` / `nodejs_heap_size_limit_bytes` | under 70% | over 85% (the heap is capped by `--max-old-space-size=320`) |
| `boltyard_clients{state="match"}`, `boltyard_rooms{state="running"}` | under `boltyard_clients_max` / `boltyard_rooms_max` | at the cap: new players are refused |
| `boltyard_client_rtt_p90_seconds` (pings the pilots' games report) | under 0.15 | over 0.25: play feels laggy |
| `boltyard_snapshot_stalls_total` (pauses in the update stream the games report) | grows slowly | jumps by many in a minute |

**Bytes on the wire per player**: read `boltyard_ws_bytes_out_total` twice, 60 s apart, and divide
the difference by 60 and by `boltyard_clients{state="match"}`. It counts what every game socket
really wrote, after permessage-deflate (about 5 KB/s for one player against bots in a first check);
sockets on the room list or in the garage send little, so with them open the figure comes out a
little high. `boltyard_ws_payload_bytes_out_total` is the same traffic as text before compression.

Every `room` record in the telemetry log also carries `loopMs` (the event-loop delay of the
server's last 10 s), so `npm run telemetry` can line up slow ticks with a late loop afterwards.

**Who can read them.** Only callers on this machine or the home network. Through the tunnel every
request arrives from 127.0.0.1, so the server does not trust the socket address alone: a request
that carries a proxy's headers (`X-Forwarded-For`, `CF-Connecting-IP`, `Forwarded`, …) counts only
with `TRUST_PROXY=1` and only when the visitor address the proxy names is private
(`server/serveConfig.ts`, `localCaller`). So `https://<game domain>/metrics` and `/status` are 404.
Check it from a phone on mobile data.

### The watchdog: an alert when the server is down or slow

A scheduled task, **BoltyardWatchdog**, runs `C:\boltyard\watchdog.cmd` every minute as LOCAL
SERVICE. It runs `dist-server\watchdog.mjs` (shipped with every build) once: it reads `/healthz`
and `/metrics` on 127.0.0.1 and writes a line to **`C:\boltyard\logs\watchdog.log`** when:

| Check | Alert after | Example line |
|---|---|---|
| down: `/healthz` does not answer, or not `ok` | 2 checks in a row (one is a restart) | `… ALERT down: the game server does not answer on /healthz: connection refused (2 checks in a row)` |
| slow: event-loop delay p99 over 100 ms | 3 checks in a row | `… ALERT loop: event-loop delay p99 142 ms (limit 100 ms) (3 checks in a row)` |
| slow: a room's tick p99 over 16.7 ms | 3 checks in a row | `… ALERT tick: room Q7 (hold on highmark) tick p99 21.3 ms (limit 16.7 ms) (3 checks in a row)` |
| memory: heap over 85% of its limit | 3 checks in a row | `… ALERT memory: JavaScript heap 290 of 320 MB in use (91%, limit 85%) (3 checks in a row)` |
| `/metrics` cannot be read while `/healthz` answers | 3 checks in a row | `… ALERT metrics: /metrics cannot be read: HTTP 404 (3 checks in a row)` |
| tunnel (only with `WATCHDOG_PUBLIC_URL`): the game domain's `/healthz` fails while the server is fine | 2 checks in a row | `… ALERT tunnel: the game domain does not answer through the tunnel: HTTP 502 (2 checks in a row)` |

While a problem lasts it is said again every hour (`STILL`), and once when it is over
(`RECOVERED … (it was down for 4 min)`). Nothing is written while all is well; a stopped server
is in the log within about 3 minutes. A drain before an update is not an alert, and neither is a
restart that takes less than a minute (a deploy).

**Optional, off by default:**
- `ALERT_WEBHOOK_URL` in `watchdog.cmd`: the same lines are also posted to a Discord channel
  (Channel settings > Integrations > Webhooks > Copy Webhook URL). This is the only outside call,
  and only if you set it. Only `https://` addresses are used. The address is a secret: the
  watchdog never logs or prints it, and the installer makes `watchdog.cmd` readable only by
  Administrators, SYSTEM and LOCAL SERVICE. The game server runs as LOCAL SERVICE too; only its
  Node flags in `run.cmd` (no read access outside `dist`, `dist-server`, `data`, `logs`) keep it
  from reading `watchdog.cmd`, and Node calls those flags a seat belt, not a sandbox. If the
  server were taken over, treat the webhook address as known: delete the webhook in Discord and
  make a new one.
- `WATCHDOG_PUBLIC_URL=https://<game domain>`: also checks the game through the tunnel, which
  catches a stopped `cloudflared`.
- The limits (`WATCHDOG_LOOP_P99_MS`, `WATCHDOG_TICK_P99_MS`, `WATCHDOG_HEAP_SHARE`,
  `WATCHDOG_DOWN_AFTER`, `WATCHDOG_SLOW_AFTER`, `WATCHDOG_REPEAT_MINUTES`) are in the same file.

**What it cannot see**: the PC itself being off, asleep or without internet. A watchdog on the
same machine cannot report its own machine down, and the owner's rule is no outside monitoring
service. If friends say the game is gone and the log is quiet, check the PC.

**Install it (the owner, once, elevated)**, after a build with the watchdog is deployed (it needs
`C:\boltyard\dist-server\watchdog.mjs`), from a checkout of the reviewed commit:

```
powershell -NoProfile -ExecutionPolicy Bypass -File deploy\windows\install-watchdog.ps1 -WhatIf   # the plan, changes nothing
powershell -NoProfile -ExecutionPolicy Bypass -File deploy\windows\install-watchdog.ps1
```

It creates `C:\boltyard\watchdog.cmd` from `watchdog.cmd.example` if there is none (never
overwrites yours), sets that file's permissions, registers the task (every minute, indefinitely;
a second start while one runs is ignored; stopped after 2 minutes), runs it once and prints the
result. It refuses unelevated (except `-WhatIf`) and when `dist-server\watchdog.mjs` or `logs\` is
missing. Running it again re-applies everything. Remove: `install-watchdog.ps1 -Uninstall`
(the task only; delete `watchdog.cmd` and `logs\watchdog*` by hand). `-EveryMinutes <n>` checks
less often.

**Try it without touching the server**: in `C:\boltyard\watchdog.cmd`, set
`WATCHDOG_URL=http://127.0.0.1:1` (nothing listens there). Within about 3 minutes
`logs\watchdog.log` (and Discord, if set) shows `ALERT down`. Set it back to
`http://127.0.0.1:8080` and the next run writes `RECOVERED`. If nothing appears, look in
`logs\watchdog-errors.log` and at the task's last result in Task Scheduler.

## Pilot accounts (Stage 9)

Each friend makes a pilot account in the game (name + a pilot code the server hands out) so
their progress follows them to any browser or device. The accounts live in `data\`.

One-time setup, as administrator (after copying the new `run.cmd` lines from
`run.cmd.example`: `set DATA_DIR=…` and the two `--allow-fs-*=C:\boltyard\data\*` flags):

```
mkdir C:\boltyard\data
icacls C:\boltyard\data /grant "NT AUTHORITY\LOCAL SERVICE:(OI)(CI)M"
```

The service account needs **modify** rights on `data\` (inherited by the files in it). If the
folder is missing or not writable the server logs one line (`[accounts] OFF …`) and runs as
before without accounts. `MAX_ACCOUNTS` (default 50) caps how many accounts can be made.

**Back up `data\backups\`** with the rest of your backups — it is the friends' progress, one
complete database per day (`BACKUP_DAYS`, 14 days). Do not copy `data\boltyard.db` itself while the
server runs: what is still in `boltyard.db-wal` would be missing. For a copy right now, run
`accounts backup` (below) and copy the file it names. Restore and the move from the old account
files: main README, "Account storage, backups, restore".

**A friend lost their pilot code** (or wants to sign out every device): open a command prompt
as administrator and run

```
cd C:\boltyard
set DATA_DIR=C:\boltyard\data
"C:\Program Files\nodejs\node.exe" dist-server\serve.mjs accounts list
"C:\Program Files\nodejs\node.exe" dist-server\serve.mjs accounts reset-code <name>
"C:\Program Files\nodejs\node.exe" dist-server\serve.mjs accounts delete <name>
"C:\Program Files\nodejs\node.exe" dist-server\serve.mjs accounts undelete <name>
"C:\Program Files\nodejs\node.exe" dist-server\serve.mjs accounts backup
```

These run and exit; they do not start a second server. `reset-code` prints a new code (give it
to the friend) and signs out all of that pilot's devices; `delete` keeps the account 7 days
(`list` shows it, `undelete` brings it back), then the running server removes it for good; `backup`
writes a snapshot to `data\backups` now. The running server notices a change within about 10
seconds — no restart needed. They write `data\boltyard.db` from an administrator prompt while the
service has it open; that is fine (SQLite lets one wait for the other), and new files SQLite makes
in `data\` inherit the folder's rights for LOCAL SERVICE.

**Restore a snapshot.** Only while nobody plays (`/healthz` shows `clients: 0`). In an elevated
PowerShell, stop the server, restore, start it again (the restore refuses while any process still
has the database open, so it tells you if the server is still running):

```
Stop-ScheduledTask -TaskName Boltyard
Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object CommandLine -like '*boltyard\dist-server\serve.mjs*' | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
cd C:\boltyard
$env:DATA_DIR = 'C:\boltyard\data'
& 'C:\Program Files\nodejs\node.exe' dist-server\serve.mjs accounts restore boltyard-2026-11-20.db
Start-ScheduledTask -TaskName Boltyard
```

The database it replaces is kept as `data\backups\boltyard-<day>-before-restore-<time>.db`.

**First start after issue #32 (account files → database).** Nothing to do by hand: the first
start imports every `data\<id>.json` exactly as it is into `data\boltyard.db`, logs
`[accounts] imported N account file(s) into boltyard.db`, and leaves the files untouched. Check
the log and `accounts list` (same names, same rev numbers as before). To roll back, stop the
server and put the previous build back: it reads the `.json` files, i.e. the accounts as they were
at the import (anything changed since is not in them); leave `boltyard.db` in `data\` — the old
build ignores it and the database build continues from it if you deploy it again. Details: main
README, "Account storage, backups, restore".

**Privacy notice.** `/privacy` and `/terms` need `OPERATOR_NAME` and `OPERATOR_CONTACT` (and
`BACKUP_DAYS` if not the default 14) in `run.cmd` (see `run.cmd.example`); the logs need `LOG_DIR` and the two
`--allow-fs-*=C:\boltyard\logs\*` flags. LOCAL SERVICE must be able to rename and delete files
in `logs\` (modify rights) for the daily rotation.

## Router

**No port forward** for the game: the tunnel connects outwards. Never forward 22, 445 or 3389.
Give the machine a fixed address (DHCP reservation). Turn UPnP off if nothing needs it.

## Close the plain-HTTP address (issue #41, once)

Before #41 the router forwarded external TCP 8080 to this machine, so the game also answered
on `http://<public address>:8080`: join code, pilot codes and session tokens in clear, and the
origin exposed to attacks that Cloudflare would otherwise absorb. Closing it:

| Where | Change | Who |
|---|---|---|
| `C:\boltyard\run.cmd` | `HOST=127.0.0.1`, `ALLOWED_ORIGINS=https://<game domain>` only, `TRUST_PROXY=1` (old file kept as `run.cmd.before-https-only.bak`) | the script |
| Windows Firewall | inbound rule `boltyard-8080` removed | the script |
| game server | restarted so the settings apply (refused while players are connected), then checked: `127.0.0.1:8080` answers, the machine's network addresses do not, `https://<domain>/healthz` is 200 and `/status` 404 through the tunnel | the script |
| router | delete the forward "external TCP 8080 -> this PC" | the owner, by hand |
| Cloudflare dashboard (the domain's zone, SSL/TLS > Edge Certificates) | Always Use HTTPS on; HSTS with a short max-age first (1 day), include-subdomains and preload off; minimum TLS 1.2 | the owner, by hand |

In an **elevated** PowerShell on the PC, from a checkout of the reviewed commit (or over SSH
with the administrator key, after copying the script as for `setup-agent-deploy.ps1`):

```
powershell -NoProfile -ExecutionPolicy Bypass -File deploy\windows\close-plain-http.ps1 -WhatIf   # the plan, changes nothing
powershell -NoProfile -ExecutionPolicy Bypass -File deploy\windows\close-plain-http.ps1
```

The game domain is read from the https origin already in `run.cmd`'s `ALLOWED_ORIGINS`;
`-Domain <name>` names it explicitly. The script prints every setting it changes (old -> new;
the join code line is never printed), refuses to run unelevated (except `-WhatIf`), refuses
while `/healthz` shows players or cannot be read, and prints the router and Cloudflare steps at
the end. Undo: the lines at the top of the script (restore the `.bak`, re-add the rule, restart,
re-add the forward).

Afterwards: from a phone on mobile data the old `http://<public address>:8080` must not load
and the game domain must load and join online. A page opened over plain HTTP from a name on
the internet shows a one-line "Use the https address" notice with the link. Friends on the home
network also use the domain now (the LAN address `http://<this PC>:8080` stops answering too).

## Room workers: each match on a core of its own (issue #53, once)

Since issue #53 the server runs each match in a worker thread of its own (`ROOM_WORKERS`, see the
main README "Capacity"), so one room's slow tick or bot route plan no longer holds up the others or
the sockets, and the 8-core PC uses its cores. Under Node's permission model a worker thread needs
`--allow-worker`; until `run.cmd` has it the server runs every match on the main thread as before
and its log says so (`WARNING: ROOM_WORKERS=… but node runs with --permission and without
--allow-worker`). The change, in an **elevated** PowerShell on the PC from a checkout of the
reviewed commit, when nobody plays (drain first, or at a quiet time):

```
powershell -NoProfile -ExecutionPolicy Bypass -File deploy\windows\enable-room-workers.ps1 -WhatIf   # the plan, changes nothing
powershell -NoProfile -ExecutionPolicy Bypass -File deploy\windows\enable-room-workers.ps1 -MaxRooms 20
```

It keeps `run.cmd` as `run.cmd.before-room-workers.bak`, adds `--allow-worker` and
`--disable-warning=PERM0006` (Node's notice that the flag exists) to the node line, sets
`ROOM_WORKERS` (default: the logical cores minus one) and, with `-MaxRooms`, `MAX_ROOMS`; then,
only while `/healthz` shows nobody connected, restarts the task and prints the start-up line, which
must read `each match in a worker thread, heap cap 256 MB`. `-Workers 0` goes back to the main
thread; undo: the lines at the top of the script. Memory: each running match then takes about
60–70 MB of its own (its worker's heap and physics), returned when the match ends; the main
thread's 320 MB heap cap does not cover the workers, `ROOM_WORKER_HEAP_MB` (256) caps each one.

## Update the game

```
npm run build:deploy                                         # on the dev machine
COPYFILE_DISABLE=1 tar --no-xattrs -czf build.tgz dist dist-server
scp build.tgz        User@<host>:C:/boltyard/boltyard-build.tgz
scp deploy/windows/redeploy.ps1 User@<host>:C:/Users/User/redeploy.ps1
ssh User@<host> "powershell -NoProfile -ExecutionPolicy Bypass -File C:\Users\User\redeploy.ps1"
```

From the Windows machine itself, without a permission prompt: `npm run deploy:windows`, after
the one-time setup in "Unattended deploys" below.

`redeploy.ps1` stops the task, replaces `dist` and `dist-server`, starts the task and prints
the health check. **It refuses while players are connected** (`/healthz` reports clients) so a
restart never cuts off a match; `-Force` overrides that. `data\` and `logs\` are not touched.
If `run.cmd` changed, copy the new one to `C:\boltyard\run.new.cmd` first.
More than one person or session may deploy to this machine: check the tail of
`logs\server.log` for a recent start you did not make before replacing a build.

## Update while people play: drain first (issue #50)

`drain-update.ps1` wraps the update script so a deploy never cuts a match. It asks the
running server to drain, waits until its last match is over and nobody is connected, runs the
update, then calls the drain off. While draining, the server:

- opens no new rooms: Quick play, Create lobby and joining by code answer "Server updating —
  back in a few minutes" (players who open the Online panel see that line and the room list);
- closes lobbies that have not started; their players go back to the room list, told why;
- lets running matches play to their end (their players see "The server will update after
  this match"); results are recorded as usual;
- once no room is left, lets the players still looking at the room list go with the same
  line and refuses new sockets, so `/healthz` shows `draining: true, rooms: 0, clients: 0`
  and the update script's "nobody connected" check passes.

**Install it (once, and again when it changes)**: copy `deploy\windows\drain-update.ps1` from
a checkout of the reviewed commit to `C:\boltyard\update\drain-update.ps1`, next to
`update-boltyard.ps1`, in an elevated shell. Nothing else changes on the machine.

**Use it** in an elevated PowerShell, in the folder you run `update-boltyard.ps1` from:

```
powershell -NoProfile -ExecutionPolicy Bypass -File C:\boltyard\update\drain-update.ps1 -Zip boltyard-<commit>.zip -WhatIf   # the plan; only reads /healthz
powershell -NoProfile -ExecutionPolicy Bypass -File C:\boltyard\update\drain-update.ps1 -Zip boltyard-<commit>.zip
```

It prints the server's state as it changes and how long the drain took. A match lasts about
6 minutes; after 20 (`-TimeoutMinutes`) it gives up, calls the drain off (the server takes
players again) and exits 3 without updating. `-UpdateScript <path>` names another update
script (default `C:\boltyard\update\update-boltyard.ps1`; `redeploy.ps1`, without `-Zip`, works
too). Ctrl+C at any time calls the drain off.

**How the drain is asked for.** The script writes `C:\boltyard\data\drain` and touches it every
5 s. The server looks every 2 s and drains while the file was touched after the server started
and within the last 5 minutes. So a file left behind never drains the new server, and if the
script dies the old server opens again by itself. A file, not an HTTP call: every request
through the tunnel arrives from 127.0.0.1, so a "loopback only" admin URL would be open to the
internet, and no signal reaches the server on Windows. Only administrators (and the server's
own account) can write `data\`; the server's Node flags already let it read there. By hand:
create or touch the file to drain, delete it to call it off, and watch
`http://127.0.0.1:8080/healthz`.

**The first time**: the server running before the first build with drain support cannot
drain (its `/healthz` has no `draining`). The script then updates only if nobody is
connected, as before, and otherwise exits 3. From the next deploy on, it drains.

The unattended path (`agent-deploy.ps1`, below) does not drain yet: it still refuses while
anyone is connected.

## Unattended deploys (no permission prompt)

**What the standing permission is.** After a one-time setup by the owner, the everyday account
`User` can, without elevation and without anyone clicking a Windows prompt, ask for exactly one
thing: "install the build archive I put in `C:\boltyard-deploy\incoming` as the game server's
build". It works like a letterbox with a fixed procedure behind it. `User` may drop a file
into `incoming\` and press the button (start the scheduled task **BoltyardDeploy**). The
procedure behind the button is `C:\boltyard-deploy\agent-deploy.ps1`, run as SYSTEM. Only
administrators can change it, and it takes no input other than the file. It checks the file,
refuses while anyone is playing, swaps the build, checks the server and puts the old build
back if the new one does not come up. `User` cannot change the procedure, pass it options,
run anything else as SYSTEM, or touch `run.cmd`, `data\` or `logs\` through it.

### One-time setup (the owner, once)

On the PC, in an **elevated** PowerShell, from a checkout of the reviewed commit:

```
powershell -NoProfile -ExecutionPolicy Bypass -File deploy\windows\setup-agent-deploy.ps1 -WhatIf   # the plan, changes nothing
powershell -NoProfile -ExecutionPolicy Bypass -File deploy\windows\setup-agent-deploy.ps1
```

From the Mac over SSH (the administrator key gives an elevated session):

```
scp deploy/windows/setup-agent-deploy.ps1 deploy/windows/agent-deploy.ps1 User@<host>:C:/Users/User/
ssh User@<host> "powershell -NoProfile -ExecutionPolicy Bypass -File C:\Users\User\setup-agent-deploy.ps1"
shasum -a 256 deploy/windows/agent-deploy.ps1     # must equal the sha256 the setup printed
ssh User@<host> "del C:\Users\User\setup-agent-deploy.ps1 C:\Users\User\agent-deploy.ps1"
```

Compare the hashes. `C:\Users\User` can be written by any program running as `User`, so
the hash check proves that what was installed is what you reviewed. The repository stores
LF line endings, so the hashes match on both machines. The setup prints every change it makes.
It refuses to run unelevated, and running it again re-applies everything. Run it again (same
commands) whenever `agent-deploy.ps1` changes: the installed copy is the one that runs, not
the one in the repository. `-Account <name>` names a different local account (default `User`).

**What the setup changes on the machine**, and nothing else:

| What | Detail |
|---|---|
| folder `C:\boltyard-deploy\` | owner Administrators, inheritance from `C:\` cut: SYSTEM + Administrators full; `User` may list it and read the files directly in it |
| `C:\boltyard-deploy\agent-deploy.ps1` | the copied script: SYSTEM + Administrators full, `User` read |
| `C:\boltyard-deploy\incoming\` | `User` may list it and create files in it, and change/delete files in it. No sub-folders, and `User` cannot delete or rename the folder |
| `C:\boltyard-deploy\log\` | `User` may read (status.json, deploy-*.log); only SYSTEM / Administrators write |
| `C:\boltyard-deploy\staging\` | SYSTEM + Administrators only (extraction, lock, swap journal) |
| scheduled task `\BoltyardDeploy` | no triggers (on demand only); runs as SYSTEM, highest privileges; action `powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "C:\boltyard-deploy\agent-deploy.ps1"`; a second start while running is ignored; stopped after 15 min |
| the task's permission list | ONE added entry `(A;;GRGX;;;<User's SID>)`: `User` may see and start the task. It cannot change, delete or stop it |

Not touched: `C:\boltyard` and its permissions, the `Boltyard` task, sshd, UAC, the firewall,
accounts. Check it from a **non-elevated** shell: `schtasks /query /tn BoltyardDeploy`
must list the task (before the setup it says "Access is denied", as for `Boltyard`).

### Deploy

```
npm run deploy:windows             # packs the existing dist + dist-server
npm run deploy:windows -- --build  # npm run build:deploy first (refused if tracked files changed)
```

It stops with exit 3 if `/healthz` shows players. Otherwise it packs `dist` and `dist-server`
(Windows' `tar`) and drops the archive into `incoming\` (written as `.part`, then renamed).
It runs `schtasks /run /tn BoltyardDeploy` and waits for a new
`C:\boltyard-deploy\log\status.json`. Then it checks that `C:\boltyard\dist` now holds the
same `index.html` and build id as the local `dist`. Exit 0 only if all of that holds.

By hand: copy an archive to `C:\boltyard-deploy\incoming\boltyard-build.tgz`, run
`schtasks /run /tn BoltyardDeploy` and read `status.json`. Its `result` is one of:

| result | meaning | server touched? |
|---|---|---|
| `deployed` | new build running, `/healthz` + `/config.json` ok, `/` serves the new `index.html` | yes |
| `nothing` | no archive in `incoming\` | no |
| `refused-players` | `/healthz` showed clients (checked before the archive check and again right before the restart) | no |
| `refused-health` | `/healthz` answered but unreadably, or timed out (a server that is down = connection refused is fine) | no |
| `rejected` | the archive failed a check (reason given) | no |
| `rolled-back` | the new build did not come up; the old one is back and healthy | restarted twice, old build |
| `failed` | anything else (reason given); if a swap journal is left, every later run refuses until an admin looks | see reason |

Every drop is consumed (deleted from `incoming\`) whatever the result. The only exception is
a drop that is not a plain file at exactly that path, which is left alone. The last 20 logs
are kept in `log\`. Checks on the archive (in `agent-deploy.ps1`, before the server is
touched):
- 100 KB to 200 MB compressed, at most 1 GB and 20 000 entries expanded.
- gzip + tar (ustar, pax or GNU long names), every header checksum valid, a complete end marker.
- Only plain files and folders: no links, devices or sparse files.
- Every name under `dist/` or `dist-server/`, built from `A-Z a-z 0-9 . _ -` only. No `..`, no
  absolute paths or drive letters, no `\` or `:`, no device names, no part longer than 100
  characters, no name used twice (ignoring case).
- `dist/index.html` and `dist-server/serve.mjs` present.

The same reader then extracts into `staging\`. The extracted tree is checked again (same files
and sizes, no links). The swap is: `previous\dist*` → staging,
`dist*` → `previous\`, new → `C:\boltyard\`. These are renames on one drive. Then the
installed files' permissions are reset to inherit from `C:\boltyard`, exactly what a new file
there gets, as today. A rename alone would keep staging's permissions, and LOCAL SERVICE could
not read the files. File times from the archive are kept: the server only serves `foo.br` /
`foo.gz` when they are not older than `foo`.

### Roll back by hand (elevated)

`C:\boltyard\previous\` holds the build before the current one.

```
Stop-ScheduledTask Boltyard
Get-CimInstance Win32_Process -Filter "name='node.exe'" | ? { $_.CommandLine -like '*C:\boltyard\dist-server\serve.mjs*' } | % { Stop-Process -Id $_.ProcessId -Force }
cd C:\boltyard
Rename-Item dist dist.bad; Rename-Item dist-server dist-server.bad
Move-Item previous\dist dist; Move-Item previous\dist-server dist-server
icacls dist /reset /T /Q; icacls dist-server /reset /T /Q
Start-ScheduledTask Boltyard
```

Delete the `*.bad` folders once the server is fine. After an interrupted swap
(`status.json` says so, and `C:\boltyard-deploy\staging\swap-journal.json` exists), the journal
lists the planned moves and the run folder. Put `dist`, `dist-server` and `previous\` right by
hand, then delete the journal.

### Remove it all (elevated, or over SSH as above)

```
powershell -NoProfile -ExecutionPolicy Bypass -File setup-agent-deploy.ps1 -Uninstall
```

This removes the task and `C:\boltyard-deploy`, and nothing else.

### Security note

**What this lets any program running as `User` do:** replace the game server's code and page
with code of its choosing, at any moment nobody is connected. It cannot do it while players are
connected, and the archive must have the right shape. The checks are about shape, not content:
nothing proves that a build came from this repository. That replaced code is not harmless:
- It runs as LOCAL SERVICE under Node's permission flags (network; read `dist`, `dist-server`
  and `data`; write `data`).
- So it can read and change the pilot accounts in `data\`. It can read the join code from
  its environment and serve anything to friends' browsers on the game's origin.
- Node calls its permission model a seat belt against mistakes, not a sandbox against hostile
  code. LOCAL SERVICE also holds the impersonation privilege, which known local exploits have
  turned into SYSTEM.

So treat this as "anything running as `User` can deploy".

**What it does not let it do:**
- Run its own code as SYSTEM or administrator through this path. The script and task are
  fixed and admin-owned. The task takes no arguments, and the archive is only read and copied.
- Change the start command: `run.cmd`, with its Node flags, is never written.
- Touch `data\`, `logs\` or anything else in `C:\boltyard` through the deploy itself.
- Write into staging or forge `status.json`.

**Residual risks:**
- `User` is an administrator behind UAC, and Microsoft does not treat UAC as a security
  boundary. A hostile program running as `User` can probably reach admin anyway; this path adds
  a quiet, prompt-free way to change what friends download.
- `agent-deploy.ps1` parses hostile input as SYSTEM. It is memory-safe managed code with strict
  rules, tested against crafted archives, but it is still code.
- The drop is opened with a handle that must resolve to exactly
  `C:\boltyard-deploy\incoming\boltyard-build.tgz`, so a junction or link is refused, not
  followed for the delete. The directory checks and the open are not one atomic step against
  every Windows link trick.
- The `Boltyard` task's own "restart every minute" could start the server in the seconds
  between stop and swap. Before starting it, the script stops any such server again, so the
  process that answers the health check started after the swap. This step only runs on the
  real machine, so the tests do not exercise it.

Safer later: a dedicated non-admin Windows account for everyday work and Claude sessions, so
UAC stops being the only line, and a signature or hash allow-list on builds if the build
machine becomes separate.

## Host hardening

`harden-windows.ps1` (run once as admin): SSH keys only, SSH reachable only from the home
network. Keep Windows Update working — an internet-facing machine needs its monthly patches.
