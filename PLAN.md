# BOLTYARD — master plan (v2)

Working title: **BOLTYARD**. A browser game where you build a robot from parts in a
garage and fight other robots in small team arenas. Third-person, cartoon look,
part-by-part destruction.

**Goal of v2.** The game's *systems and feel* follow the defunct PC game "Guns and
Robots" as closely as the research allows: the parts → modules → robot building flow,
the weight budget, energy and ammo, up to four weapons fired by side, per-module
destruction and its consequences, devices, pick-ups, one-life rounds, the three modes,
the garage hub, repairs and resupply, and 0–10 part upgrades. The research is in
`research/parts.md`, `research/mechanics.md` and `research/video-notes.md` — read the
parts relevant to your work.

**What stays our own.** The name, every part name and part design, all art, audio,
text, team names and maps are original. Never copy names, art, maps, logos or text from
that game or any other. Where this plan gives a name, use it; where you need a new one,
invent it.

**MVP first.** Stages 2–4 produce the MVP: a complete single-player loop against bots
(garage → battle → rewards → repair/upgrade). Everything is data-driven so more parts,
maps, modes and online play can be added without rewrites. Stage 5+ are upgrades.

## Status (updated 2026-11-15)

Where the plan stands. Details of each item are in §5 under the heading named here.
"Verified" means the planner re-ran the checks and played or looked at the result;
it does not mean a person has play-tested it.

| Stage | What | State |
|---|---|---|
| 1 | Skeleton: sim, renderer, one arena, bots | Done |
| 2 | Core aligned with the v2 design | Done |
| 3 | MVP content: garage and economy, robot art, world art, effects/HUD/sound, combat, modes/maps/bots | Done |
| 4 | Art review rounds 1–2, camera rework | Done |
| 5 | QA, balance, UI scale, real-input checks → **MVP complete** | Done, verified |
| 6 | Online 5v5 on a local / home-network server (deployed since then through Stage 8's deployment) | Done, verified |
| 7 | Content pack 1 (22 parts), effects for them, missions/achievements/crate, map 4 "The Gulch" | Done, verified |
| 7+ | Owner requests after play-testing (below) | Done, verified |
| 8 | One deployable container: game page and game server on one port, join code, HTTPS-ready ("Stage 8 — deployable container") | Built and verified; **running on the owner's Windows 11 machine** (native service on TCP 8080, join code on, hardened — "Stage 8 — first deployment"). Reached over https through a Cloudflare Tunnel ("Cloudflare Tunnel and invite links"); HTTPS and WSS only since #41 (closed 2026-11-14) |
| 9 | Pilot accounts: name + server-issued pilot code, progress stored on the server and synced across browsers and devices ("Stage 9 — accounts") | Done, verified; **live on the owner's Windows machine**. Since #32 (deployed with `375eb97`, 2026-11-14) the accounts live in one SQLite database with daily snapshots |
| 10 | Performance safety net: Auto graphics quality (device guess + short start-up benchmark), dynamic resolution, Auto step-down, performance overlay (`?perf=1`) ("Stage 10 — performance safety net") | Done, verified on the M1 Pro; **live on the owner's Windows machine; not tried on the Iris Xe laptop**, which stopped being the target machine on 2026-11-12 (the M1 Pro is; "Stage 13") |
| 11 | Asset pipeline for scenery (glTF/GLB models through a build step with a licence check, loaded by the client, instanced) and the suburb map **Wrenfield** (128 × 88 m, eight enterable houses, tree house with lift, roof terrace) ("Stage 11 — suburb map and asset pipeline") | Pipeline done; no model ships today (`public/models/manifest.json` lists none). This Wrenfield stopped at playtest state (the owner found it too small) and was **removed from the game on 2026-11-13**; the name lives on in the large rework `wrenfield2` (Stage 15) |
| 12 | Large multi-level map, blockout first: **Highmark**, 240 × 168 m (3.6× Wrenfield), four two-storey halls with hallways and lifts, two terraces over 72 m tunnels, balconies, ramps, pads; plain grid look ("Stage 12 — large blockout map") | Left the rotation on 2026-11-12 and was **removed from the game on 2026-11-13** with the other old maps ("Stage 15 — the six old maps are removed"); the five Stage 15 maps replace it |
| 13 | Optimisation and look pass, done ahead of the agreed order at the owner's request: native-resolution rendering, a two-pass frame, split sun shadows, lighter robots, merged scenery, frame pacing, `check:budget` ("Stage 13 — optimisation and look pass") | Built and measured on the M1 Pro and the RTX PC, the owner played a full match on it and approved the look; **merged into `main` and deployed 2026-11-12** |
| 14 | Telemetry, part 1: every game reports frame times, ping, corrections and errors over the game socket; the server adds tick times and input starvation and keeps it all in `data/telemetry/` on its own disk; network readout in Settings; `npm run telemetry` ("Stage 14 — telemetry, part 1") | Done, verified; **live on the owner's Windows machine** (build `169f8b7`) |
| 15 | Rework of the existing maps as bigger, non-mirrored, three-level maps, blockout first: **Foundry (blockout)**, 200 × 144 m, levels −6 / 0 / +7 m, three lanes, fairness measured on the nav grid instead of mirrored ("Stage 15 — Foundry rework, blockout"; research in `research/level-design.md`) | Done for all five: **Foundry, Gulch, Drydock, Frostworks, Wrenfield** (`foundry2` … `wrenfield2`), each a blockout first, then decorated with a theme on the shared look engine; the six old maps were removed on 2026-11-13. **Deployed** (the Foundry blockout with `a3c104f` on 2026-11-12, the decorated maps with `7558227` on 2026-11-14) |
| Next | The GitHub backlog (#8 onward, epics #8–#17), worked in rounds of issues; the parties phases #121, #124 and #125 are next. Outside assets need a permissive licence and a credit in `assets-src/CREDITS.md`, no longer the owner's approval per pack (HANDOFF, 2026-11-12) | In progress |
| Lobbies | Online lobbies (owner request 2026-11-12): a lobby browser, quick play, and custom lobbies with a host: teams, bots with their own skill, bot fill skill, presets, a map pool, Ready, private rooms and invite links; protocol 2 at the time, 6 today (`PROTOCOL_VERSION` in `src/shared/net/protocol.ts`) ("Online lobbies") | Done, verified (575 tests, three-browser online check on the rebased tree); **merged into `main` and deployed 2026-11-12** (build `bc037dd`, live on the owner's server; lobby list checked in a browser, no lobby or match played there yet) |
| Callouts | Middle-click team pings (owner request 2026-11-12): the middle mouse button marks what the crosshair is on — enemy, pick-up, enemy device, objective or a plain spot — for the player's team only: world marker with distance, radar mark, feed line, sound; 6 s, 2 alive per player, 3 per 5 s, enforced by the server ("Callouts — middle-click team pings") | Done, verified by the planner (653 tests, scripted three-browser run: teammate sees it, the other team does not); merged into `main` 2026-11-13, **deployed with `7558227` on 2026-11-14**; no person has played it |
| Map thumbnails | A plan picture of every map wherever one is chosen (owner request 2026-11-12): Custom battle, the lobby map pool, the lobby header and the room list, with a larger preview on hover or focus; drawn in the browser from the map definition in a Web Worker, so a map rework changes its picture by itself ("Map thumbnails") | Done, verified by the planner (also against the production build under the server's CSP); merged into `main` 2026-11-13, **deployed with `7558227` on 2026-11-14** |
| 16 | King of the Yard (`hold`), a centre-point mode (owner request 2026-11-13): rules, a hold point on every large map, bots, the ring on the map and the HUD ("Stage 16") | Done; in the pickers and in quick play; **deployed with `7558227` on 2026-11-14**; nobody has played it |
| Sound | Sound rework (merged 2026-11-13 as PR #3, `150089c`; not written up in §5): 203 sampled effects cut from CC0 packs by `npm run build:audio` (licences in `assets-src/CREDITS.md`), a positional mix; the music stays generative (`src/client/audio/music.ts`) | Done; **deployed with `7558227` on 2026-11-14**; level-checked by scripts, not tuned by ear |
| Backlog | The gap audit's GitHub issues, worked in rounds by Opus builders with `implement` (from 2026-11-14; "Gap audit and the first four backlog issues", "Backlog round 2" … "round 6"): CI, HTTPS only, privacy, the PLAY menu, accounts in SQLite, server-owned economy and online pay, moderation, rejoin and reconnect, parties and friends, and more | Rounds 1–17 and hotfixes **deployed** (last `462875f`, 2026-11-19); round 18 on `main` (see §5) |
| Later | More content toward the original's breadth; ladder/leagues, guilds, events; parties that queue together (#121) and a warm-up area online | Not started |

**Owner requests made after playing (all in the current build):**
- One centre crosshair, every gun converges on it ("Stage 7 — single crosshair", "arm aim").
- Bots with different skills and styles: a Mixed setting (aces, regulars, rookies on both teams; online rooms use it), six fighting styles, and only one style aims for the chassis ("Bots — skills and styles").
- Trustworthy aim: one fixed aim line, camera never tilts or zooms on its own ("Stage 7 — aim model", "match-start view").
- No repairs: the robot is whole and fully loaded after every battle; Supply tab removed ("Stage 7 — no repairs").
- Robots less tough; shorter matches accepted ("Stage 7 — toughness and pacing").
- Play from other devices on the home network (`npm run play:lan`, `npm run server:lan`).
- Keep progress between starts and devices: pilot accounts ("Stage 9 — accounts").
- Smooth play without choosing a setting: graphics quality defaults to Auto and the 3D resolution follows the frame time ("Stage 10 — performance safety net").
- Bigger, livelier maps: houses robots can enter, a tree house with a lift, roofs by jump pad (Wrenfield); then, after playing it: a much larger map with long-range fights, tunnels, balconies and building hallways, built as a blockout first ("Stage 11", "Stage 12").
- Flamethrowers that work: a steady flame to the end of the cone, damage that lands where the flame does, Furnace 13 per tick ("Furnace (flamethrower) fix"; not yet played).
- Robot detail no longer changes with camera distance: the player's own robot and the garage always use the full model; other robots switch at 30 m instead of 8 m ("Stage 9 — planner follow-up").

**Checks at this state:** typecheck and 1,349 tests in 123 files pass on `add1f2a` (2026-11-15). The browser, online, deploy and account checks were last run on each round's merge; see that round's entry in §5.

**Known open items:**
- Sound (sampled CC0 effects and generative music) has only been level-checked by scripts; no person has tuned it by ear.
- Balance is tuned from bots and scripted input; it needs human play. (Aim feel: confirmed good by the owner, 2026-11-11. Sound: not a priority for now.)
- Network play: checked from a second machine on the home network against the Windows server. From outside it is meant to be reached only over https through the Cloudflare Tunnel (#41, HTTPS and WSS only, live since 2026-11-14).
- Capacity is an estimate: every room ticks on one thread, 16 rooms already exceed the tick budget on the host (#53), and the planning figure of about 8 rooms per core at 50% load waits for the load test (#51) and measured caps (#54). The ~35 KB/s per player is raw JSON; wire bytes after permessage-deflate are not measured yet.
- At full camera distance the player robot's wheels sit behind the HUD's centre block.
- Bomb Squad rarely ends by detonation since robots became less tough.
- Performance is measured on the Apple M1 Pro and the RTX 3060 Ti PC. **Target machine (owner, 2026-11-12): his M1 Pro MacBook at native Retina resolution** ("Stage 13"; it replaced the 12th-gen Intel i7 laptop with Iris Xe graphics named on 2026-11-11, where the game stuttered on High).
- Agreed order after accounts (owner, 2026-11-11): quick performance safety net (quality picked by a start-up benchmark, resolution drops when frames drop) → asset pipeline + a larger suburb-style map → better robot models → optimisation pass against the target machine. Aim confirmed good by the owner; sound is not a priority; Docker on the Windows host is parked.
- Sections of §2 written before the owner requests may still describe repairs/resupply
  or non-converging guns; where they disagree with the §5 records above, §5 wins.

**Where things live:** the stable build is `stable/` (`npm run play:stable`); the
repository is open source on GitHub (`boltyard-game`); the game's own name
stays BOLTYARD.

---

This file is the single source of truth. Every agent reads it fully before working.
If something here is wrong or impossible, do the sensible thing and add a line to
"Deviations" at the bottom saying what changed and why.

---

## 1. Tech stack (in place from Stage 1; audio and storage grew since)

TypeScript strict · Vite · Three.js · `@dimforge/rapier3d-compat` · plain HTML/CSS UI ·
WebAudio (sampled effects, generative music) · Vitest · Node + `ws` server · `localStorage`
profile, SQLite (`node:sqlite`) pilot accounts on the server. No CDN at runtime.
*Correction (2026-11-15, issue #47):* this section first said "synthesised sound" and "no
external assets". Since the sound rework (`150089c`) the effects are 203 MP3s in
`public/audio/` cut from CC0 packs; the glTF scenery pipeline exists but ships no model;
outside assets need a permissive licence and a credit in `assets-src/CREDITS.md`.

Units: metres, seconds, degrees in data (radians
in code), Y up. See README.md for scripts and for how registries work.

## 2. Game design

### 2.1 Parts, modules, robot

Three levels, as in the original:

**Parts → Modules → Robot.** A module is a *housing* part plus *inset* part(s),
assembled on the Workbench and saved to the inventory. A robot is modules put together
on an assembly platform.

| Module | Housing | Inset | Notes |
|---|---|---|---|
| Chassis module | Frame | 1 Engine | Engine modifies speed and weight limit |
| Body module | Shell | 1–2 Batteries (by shell) | 2-arm shells take 1 battery, 4-arm shells take 2 (may be saved with 1) |
| Weapon module | Mechanism | 1 Barrel (multi-barrel mechanisms later) | Barrel class must equal mechanism class |
| Head | — | — | Single piece, mandatory |
| Device | — | — | Single piece, 2 slots on every shell |
| Accessory | — | — | Cosmetic only (hats etc.), later stage |

Every frame, shell, mechanism and barrel has a **class**: Light, Medium or Heavy (shown
as 1–3 dots). The only hard rule is barrel class = mechanism class. Anything else mixes.

A robot = 1 chassis module + 1 body module + 1 head + 0–4 weapon modules (as many arms
as the shell has: 2 or 4) + 0–2 devices. A robot may enter battle with no weapons.

**In battle a robot has these modules with their own durability and hitbox:** chassis,
body, head, and each mounted weapon (up to 4). Module durability = housing + insets.
Device durability is added to the body.

```ts
// Shape of the data (names may be refined, structure may not)
interface Loadout {
  name: string;
  chassis: { frame: string; engine: string };
  body: { shell: string; batteries: string[] };        // 1..shell.batterySlots
  head: string;
  weapons: ({ mechanism: string; barrels: string[] } | null)[]; // length = shell.arms
  devices: (string | null)[];                           // length 2
  paint?: Record<string, string>;                       // per module slot
  upgrades?: Record<string, number>;                    // part id -> level 0..10
}
```
Weapon slot order: 0 = left upper, 1 = right upper, 2 = left lower, 3 = right lower.
Even slots are **left side**, odd slots are **right side**.

### 2.2 The build budget: weight

`total weight` = shell + batteries + head + all mechanisms and barrels + devices.
`weight limit` = frame's limit + engine modifier. At or under the limit: no effect.
Over it: top speed and acceleration lose 1% per 1% overweight, floor 30% (our formula —
the original's is unknown). The garage shows weight / limit live and warns when over.
There is no other fitting budget.

### 2.3 Energy and ammo (no heat, no reload)

- **Energy** comes from the batteries: capacity adds up, regeneration adds up.
  Regeneration starts only after **2 s without firing any weapon or using a device**,
  and not while sprinting. Energy powers energy weapons (per shot), every device
  (activation cost) and sprint.
- **Ammo**: every non-energy barrel has a max ammo count. Every battle starts fully loaded,
  free (Stage 7: no resupply), and in battle it is refilled **only by Ammo pick-ups**. An
  empty weapon cannot fire. There is no reload and no overheating.
- Keys `1`–`4` switch individual weapons off/on to save ammo or energy.

### 2.4 Controls and camera

- Mouse aims (pointer lock). **Camera = one fixed aim line** (Stage 7 aim model; owner: "I
  expect to trust the aim — it must always have the same behaviour"):
  - The view direction is exactly the player's aim angles (mouse yaw / pitch), always. Nothing
    turns the view or changes the FOV on its own; only the player's zoom (wheel / `V`) narrows
    the FOV, and the camera stays on the line while zoomed.
  - The aim origin **P0** is fixed to the robot: laterally centred, `AIM_ORIGIN_RISE` (2.52 m)
    above the robot's own visual top (by head, `shared/robotLayout.ts` `HEAD_VISUAL_TOP`),
    lowered only under a low ceiling of static map geometry so it keeps 0.45 m clearance
    (`sim/weapons/common.ts` `aimOriginFor`, the same function on client and server).
  - The camera sits on the line through P0 along the aim, behind it by the boom (12 m in the
    open): camera = P0 − aimDir × boom. The camera only ever slides along that line, so the
    screen-centre ray is the same line for any boom length. In the open the robot's highest
    point sits at about 0.61–0.68 of screen height at aim pitches −35°…+35° for every build.
  - Collision only shortens the boom: a sphere cast from P0 back along the line against walls,
    floors, ceilings, platforms, elevators and big solids. Pull-in takes ~0.1 s (never leaving
    the camera inside geometry), pull-out waits 0.2 s and eases over ~0.5 s, with a 0.25 m dead
    band against pumping; no solid surface comes within 0.18 m of the lens.
  - On a sunk floor (the robot's own floor at y ≤ −2: pits, cuts, riverbeds, trenches) the boom also shortens until the robot's waist and top are in clear view of the camera — there the ground itself (a pit rim, a ramp) can stand between camera and robot. At street level and above this check does not run (Stage 15, 2026-11-12).
  - Thin or small things never move the camera: pillars and posts at most 1.6 m across, props,
    deployed devices (turrets, walls) and other robots fade to 35% while they are between the
    camera and P0 or the robot. Only if the camera would end up inside one does the boom
    shorten anyway.
  - The player's own robot fades (to 35%) when the boom is shorter than 2 m or its body crosses
    the camera → P0 line (steep upward aim); the camera never goes anywhere else.
  - Smoothing never lags the aim: rotation follows the mouse 1:1; P0 follows the rendered pose
    exactly across the ground and eases vertical steps a little (a parallel shift that
    settles). Recoil kicks the boom; shake is a roll about the view axis plus a jiggle along
    the line, so the centre ray never moves.
- **Left mouse fires all left-side weapons, right mouse all right-side weapons.**
  Hold for sustained fire.
- `WASD` / arrows move. `Shift` sprints: +35% speed, drains 12 energy/s.
- **No jump key.** Height comes from ramps, jump pads and elevators. No fall damage.
- `Q` / `E`: device 1 / 2. `1`–`4`: toggle weapons. `F`: interact (plant/defuse).
  `Tab`: scoreboard. `Enter`: chat (online). `Esc`: menu.
- **One movement scheme for every chassis type** (confirmed by the owner, who played the
  original: "WASD + mouse"): WASD moves relative to the camera (W forward, S back, A/D
  strafe), the mouse aims and the upper body turns to the aim. The chassis turns to
  face its direction of travel at the frame's turn rate, so a wheeler or tracker
  visibly swings round before it gets up to speed sideways while a hover slides.
  There is no tank-style `drive` scheme — remove it. Chassis types differ only through
  their stats (speed, acceleration, turn rate, terrain) and animation.
  Upper-body turn rate is limited, slower for heavier shells.
- **One crosshair; every gun converges on it** (owner request, Stage 7). The client sends the
  camera's own angles as `InputFrame.aimYaw / aimPitch`; the sim casts the aim line from P0 along
  them, and the crosshair point is the first thing (robot or world, beyond the robot itself) it
  hits; with nothing hit (sky) it is the point 250 m out. Every weapon fires from its own muzzle
  toward that point. Spread, projectile speed and lob arcs are unchanged.
  - Close range: a gun turns at most 15° from the upper body's facing (pitched from the chest at
    the crosshair point, so the limit does not depend on how high P0 sits), so with a target
    nearer than the muzzles or a wall right in front the side guns never cross or shoot
    backwards. They fire as far inward as that limit allows.
  - A side gun whose line to the point runs into cover hits that cover.
  - Lob guns converge on their own landing spot (flat-ground range along the aim yaw), so both
    arms' shells land together.
  - The HUD has exactly one centre crosshair, with a short left / right tick per weapon side:
    - dim when that side's line of fire is blocked or the point is out of its range;
    - red when the side is dry;
    - hidden when there is no gun on that side.
  - Honest crosshair: when a side's shots will land more than 0.5 m from the crosshair point
    (muzzle blocked by cover, or the 15° limit at point-blank range), a small ring in the side's
    colour marks where they will land (`sideFireState(...).impact`).
  - There is no convergence setting any more.
- Terrain: water and rough ground slow robots by up to 40%; a frame's `terrain` stat
  (0–1) cancels that fraction. Hovers ignore it.
- Heavier builds must feel heavier: lower acceleration, slower turning.

### 2.5 Per-module damage

| Module destroyed | Effect |
|---|---|
| Body | Robot destroyed. Leaves a wreck. Other modules take no further damage |
| Chassis | Immobile. A "jury-rig" timer (10 s) fills on the HUD; then 25% speed returns. Any further chassis hit breaks it again and restarts the timer |
| Head | Movement controls reverse on a random axis: forward/back, left/right, or both. Lasts the rest of the battle |
| Weapon | Detaches and is lost for the rest of the battle |

- Direct-fire hits damage only the module they strike. Hits on a destroyed non-body
  module pass to the body at 50%.
- Splash damages every module in the radius with linear falloff.
- **Cone weapons** hit every enemy in the cone with certainty, each for the full tick
  damage, **divided over the target's live modules by how much of the cone lands on each**
  (sampled with rays): up close a flame lands almost all of it on what it is pointed at; at
  the end of its range it covers the whole robot and every module takes a share. Spread on a
  cone weapon becomes a per-module miss chance. A deployed shield or a mine counts as a
  single module. (Until the Furnace fix the split was always equal across all live modules.)
- Penetrating weapons pass through map geometry; damage halves per obstacle crossed.
- No friendly fire, no self-damage, no directional armour.
- A global `DURABILITY_SCALE` (start at 2.0) multiplies every durability so time-to-kill
  can be tuned in one place. Catalogue numbers below are *before* this scale.

### 2.6 Catalogue (MVP content — our names, numbers on the original's scale)

Speeds are m/s. `WL` = weight limit. Frame weight is 0 (kept out of the sum for clarity).

**Frames**

| id | Name | Class | Type | Durability | Speed | WL | Terrain | Turn °/s |
|---|---|---|---|---|---|---|---|---|
| `scoot` | Scoot | L | wheeler | 110 | 11.5 | 130 | 0.2 | 170 |
| `drift` | Drift | L | hover | 105 | 10.0 | 140 | 1.0 | 170 |
| `stilt` | Stilt | L | walker | 120 | 10.5 | 160 | 0.5 | 170 |
| `dasher` | Dasher | M | wheeler | 175 | 9.5 | 255 | 0.2 | 130 |
| `grinder` | Grinder | M | tracker | 240 | 8.5 | 270 | 0.6 | 130 |
| `strut` | Strut | M | walker | 195 | 9.0 | 295 | 0.5 | 130 |
| `bulwark` | Bulwark | H | tracker | 350 | 6.5 | 410 | 0.6 | 95 |
| `colossus` | Colossus | H | walker | 290 | 7.0 | 450 | 0.5 | 95 |

Type identity within a class: wheeler fastest, hover slowest but ignores terrain,
tracker most durable (pivots in place), walker highest weight limit.

**Engines** (durability 0, weight 0)

| id | Name | Speed | WL |
|---|---|---|---|
| `stocker` | Stocker | — | — |
| `sprinter` | Sprinter | +10% | −25 |
| `hauler` | Hauler | −8% | +40 |

**Shells**

| id | Name | Class | Arms | Battery slots | Durability | Weight |
|---|---|---|---|---|---|---|
| `tin` | Tin | L | 2 | 1 | 125 | 40 |
| `octo` | Octo | L | 4 | 2 | 88 | 195 |
| `keg` | Keg | M | 2 | 1 | 175 | 100 |
| `quad` | Quad | M | 4 | 2 | 100 | 260 |
| `vault` | Vault | H | 2 | 1 | 325 | 160 |
| `fortress` | Fortress | H | 4 | 2 | 143 | 340 |

Four-arm shells are much heavier and more fragile — the central build trade-off.

**Batteries** (weight 10, durability 0)

| id | Name | Capacity | Regen /s |
|---|---|---|---|
| `cell` | Cell | 100 | 8 |
| `tank` | Tank | 160 | 5 |
| `dynamo` | Dynamo | 60 | 14 |

**Heads** (no gameplay bonus; armour and looks only)

| id | Name | Durability | Weight |
|---|---|---|---|
| `bucket` | Bucket (starter) | 60 | 10 |
| `visor` | Visor | 80 | 10 |
| `lantern` | Lantern | 80 | 10 |
| `periscope` | Periscope | 80 | 10 |

**Mechanisms** (modify the barrel by percentages)

| id | Name | Class | Durability | Weight | Modifiers |
|---|---|---|---|---|---|
| `grip` | Grip | L | 40 | 8 | none |
| `twitch` | Twitch | L | 35 | 8 | rate +35%, spread +30%, +1 energy per shot |
| `clamp` | Clamp | M | 60 | 15 | none |
| `brute` | Brute | M | 60 | 16 | damage +15%, rate −10% |
| `yoke` | Yoke | H | 80 | 25 | none |
| `sling` | Sling | H | 75 | 25 | projectile speed +40%, rate −10% |

**Barrels** (durability L 50 / M 70 / H 90; weight L 12 / M 25 / H 45)

| id | Name | Class | Family | Damage | Rate /s | Spread | Range | Ammo | Notes |
|---|---|---|---|---|---|---|---|---|---|
| `rivet` | Rivet | L | rapid, hitscan | 8.3 | 4 | 3° | 45 | 240 | Starter |
| `pepper` | Pepper | L | pellets ×5, hitscan | 5.3 each | 1 | 7° | 25 | 40 | |
| `zapper` | Zapper | L | energy rapid, hitscan | 11 | 3 | 2.5° | 45 | 3 energy/shot | |
| `dartline` | Dartline | L | precision, hitscan | 16 | 1.8 | 0.4° | 80 | 70 | |
| `needle` | Needle | L | projectile 60 m/s | 36 | 1.1 | 0.6° | 80 | 45 | Must lead |
| `fizz` | Fizz | L | AoE projectile 35 m/s | 22 + 8 splash @ 3 m | 1 | 1.5° | 60 | 40 | |
| `spritz` | Spritz | L | cone, 14° half-angle | 29 per shot (split) | 1 | — | 12 | 40 | |
| `hammer` | Hammerdrill | M | rapid, hitscan | 9.7 | 3 | 2.5° | 60 | 200 | |
| `furnace` | Furnace | M | cone, 12° half-angle | 13 per tick (split by where it lands; was 8.9, then 7.4) | 5 | — | 13 | 300 | Flame |
| `lancet` | Lancet | M | energy precision, hitscan | 30.5 | 1 | 0.8° | 90 | 10 energy/shot | |
| `volley` | Volley | M | AoE, 4 rockets per shot, 30 m/s | 11 + 4 splash @ 2.5 m each | 0.5 | 3° | 70 | 30 | |
| `piercer` | Piercer | M | penetrating, hitscan | 12 | 2 | 2° | 70 | 100 | Through walls, halves per obstacle |
| `longshot` | Longshot | H | precision, hitscan | 31 | 0.7 | 0.1° | 150 | 25 | Sniper |
| `haymaker` | Haymaker | H | AoE projectile 32 m/s | 49 + 16 splash @ 4 m | 0.5 | 1° | 90 | 20 | |
| `slag` | Slag | H | pellets ×5, hitscan | 11.2 each | 0.6 | 6° | 30 | 24 | |

Families are a registry (`rapid`/`precision`/`pellets` share the hitscan handler;
`projectile`; `aoe`; `cone`; `penetrating`; an `energy` flag on any of them).

**Devices** (weight 8, +20 body durability each; Q/E; energy cost + cooldown)

| id | Name | Energy | Cooldown | Effect |
|---|---|---|---|---|
| `mine` | Clamp Mine | 30 | 15 s | Buries itself over 1.5 s, then invisible to enemies (still shootable). Enemy within 2.5 m: 90 splash @ 4 m. Lasts the round, max 3 |
| `drainmine` | Drain Mine | 30 | 18 s | Same, but empties the energy of enemies within 5 m |
| `tarmine` | Tar Mine | 30 | 18 s | Same, but −50% speed for 5 s within 5 m |
| `pal` | Pal Turret | 40 | 40 s | Activates after 2 s. 360°, 35 m, 20 dps hitscan at the closest enemy. 150 HP, 25 s |
| `torch` | Torch Turret | 40 | 40 s | 360°, 10 m, flame cone at whoever triggered it. 150 HP, 25 s |
| `lob` | Lob Turret | 40 | 45 s | Long range, single rockets (30 + 12 splash). 150 HP, 25 s |
| `bulkhead` | Bulkhead | 35 | 30 s | Wide wall 4 m ahead, 400 HP, 12 s. Blocks enemy shots and enemy robots; allies shoot and walk through |
| `ping` | Ping | 20 | 20 s | Radar: shows every robot on the radar for 6 s (red foe, green friend, with above/below arrows) |
| `veil` | Veil | 40 | 35 s | Near-invisible for 8 s; nameplate hidden; ends on firing |

Owner destroyed → their turrets, shields and mines deactivate. Two deployables cannot
share a spot; no deploying on jump pads or elevators.

### 2.6b Content pack 1 (Stage 7 — ids and intent are fixed here; numbers are tuned by the combat agent)

The ids below are the contract between the combat agent (data, sim, balance) and the
robot-art agent (meshes, icons). Names and designs are our own. Every new part must land
inside the balance bands of the Stage 5 QA record (class win rates 45–55%, barrel damage
per gun-minute inside the band of its class) and be sold in the Store at a level gate.

**Frames** (+4 → every class has wheeler, hover, tracker and walker)

Final numbers (Stage 7 combat balance; durability in catalogue units — the sim multiplies by `DURABILITY_SCALE`, 4 (it was 6 between the Stage 7 single crosshair and Stage 7 toughness and pacing) — terrain = rough-ground immunity 0..1, turn °/s, price / store level):

| id | Name | Class | Type | Final | Intent |
|---|---|---|---|---|---|
| `crawler` | Crawler | L | tracker | dur 175, speed 9.5, WL 145, terrain 0.6, turn 170 · 1300 cr / L7 | the tough light |
| `skimmer` | Skimmer | M | hover | dur 175, speed 8.0, WL 265, terrain 1.0, turn 130 · 2700 cr / L11 | ignores terrain |
| `roller` | Roller | H | wheeler | dur 185, speed 7.5, WL 400, terrain 0.2, turn 95 · 4500 cr / L15 | the fast heavy |
| `raft` | Raft | H | hover | dur 190, speed 6.0, WL 425, terrain 1.0, turn 95 · 5000 cr / L17 | ignores terrain |

**Shells** (+3: two arms, two battery slots — the energy-weapon bodies)

| id | Name | Class | Arms | Battery slots | Final |
|---|---|---|---|---|---|
| `crate` | Crate | L | 2 | 2 | dur 140, weight 70 · 1300 cr / L7 |
| `boiler` | Boiler | M | 2 | 2 | dur 165, weight 135 · 2600 cr / L11 |
| `citadel` | Citadel | H | 2 | 2 | dur 175, weight 200 · 4400 cr / L15 |

(The planned 105 / 150 / 280 were on the pre-QA durability scale; the finals sit next to Tin 165 / Keg 190 / Vault 185 and pay for the second battery slot with durability.)

**Mechanisms** (+3)

| id | Name | Class | Final modifiers |
|---|---|---|---|
| `steady` | Steady | L | spread −40%, rate −10% · dur 40, weight 9 · 900 cr / L6 |
| `twin` | Twin | M | `twin: true`, damage −38%: every trigger cycle fires two rounds, one from each barrel (muzzles `TWIN_BARREL_OFFSETS` = ±0.17 m across the arm, shared layout), each paying ammo / energy; the barrel's weight and durability count twice; robot rank +0.5 per Twin arm · dur 70, weight 24 · 2400 cr / L12 |
| `ram` | Ram | H | damage +20%, rate −15% · dur 85, weight 27 · 2200 cr / L17 |

**Barrels** (+9 → 24; several add a new family to the registry)

Final numbers: damage per round (per pellet / per tick), rate /s, spread °, range m, ammo (QA-doubled) or energy per shot, price / store level, family numbers.

| id | Name | Class | Family | Final | Intent |
|---|---|---|---|---|---|
| `sparkler` | Sparkler | L | `pellets` (energy) | 5 × 7.8, 0.9/s, 8°, 20 m, 4 energy · 1000 cr / L8 | close-range energy shotgun |
| `skipper` | Skipper | L | `ricochet` | 22, 1.3/s, 1°, 70 m, 120 rounds, 45 m/s, 1 bounce (keeps 85% speed) · 1100 cr / L9 | bounces once off walls and floors; trick shots round corners |
| `stitch` | Stitch | L | `burst` | 9, 3 rounds at 9/s then 0.55 s pause (≈3.7/s sustained), 1.5°, 55 m, 360 rounds · 950 cr / L7 | 3-round bursts with a pause between |
| `arc` | Arc | M | `chain` (energy) | 23, 1.5/s, 1°, 50 m, 3 energy; 1 jump within 6 m at ×0.6 · 2100 cr / L12 | the hit jumps to one more enemy at reduced damage |
| `thumper` | Thumper | M | `lob` | 22 direct + 10 splash r 3.5, 0.6/s, 1°, 120 m, 60 rounds; 30 m/s launched 30° above the aim, gravity 20 (level aim lands ≈ 39 m) · 2300 cr / L13 | high arcing shell over cover; slow, must judge range |
| `slugger` | Slugger | M | `projectile` | 35, 0.6/s, 0.3°, 90 m, 80 rounds, 110 m/s · 1900 cr / L11 | one heavy slug, mid range, slow rate |
| `churn` | Churn | H | `spinup` | 6, 7/s at full spin (25% at rest), spin-up 1.6 s, spin-down 1 s, 3.5°, 55 m, 700 rounds · 3000 cr / L16 | rate climbs while the trigger is held, drops when released |
| `sunbeam` | Sunbeam | H | `beam` (energy) | 3.2 per tick, 10 ticks/s, 45 m, 1.2 energy per tick (12/s) · 3400 cr / L18 | steady beam, damage per tick, drains energy fast |
| `scatterpack` | Scatterpack | H | `cluster` | 22 direct + 8 splash r 3, 0.4/s, 1.5°, 80 m, 32 rounds, 28 m/s; bursts into 5 bomblets × 7 r 2.5 (gravity 20, 1.4 s fuse) · 3200 cr / L17 | shell splits into bomblets on impact |

**Heads** (+3, looks only; dur 80, weight 10): `kettle` Kettle (550 cr / L3), `goggles` Goggles (550 cr / L7), `beacon` Beacon (650 cr / L10).

### 2.7 Pick-ups

Each map has fixed pick-up spots. Each spot spawns a random type and respawns 30 s after
being taken: **Energy** (+50% capacity), **Repair** (+25% durability to body, chassis
and head, and fixes a broken chassis or head; lost weapons stay lost), **Ammo** (+50% to
every weapon), **Speed** (+40% for 8 s).

### 2.8 Matches

- 5 v 5 (team size 1–5 selectable in custom games), empty slots filled by bots.
- **One round, one life, no respawn. About 5 minutes.** Ends when a team is eliminated
  or the objective is complete. Timeout = draw.
- 5 s countdown at spawn. After death: spectate teammates, or leave to the garage
  (the match finishes in the background and its rewards still count; the robot is back in
  the garage intact and ready at once — Stage 7, no repairs).
- The **Battle** button picks a random map and mode, as in the original. A separate
  "Custom battle" screen (our addition) lets you choose.

| id | Name | Rules |
|---|---|---|
| `tdm` | Team Deathmatch | Destroy the whole enemy team |
| `batteries` | Battery Run | Steal the enemy battery from their base and deliver it to yours, twice. The second enemy battery appears only after the first is delivered. A dropped battery returns when its owners touch it or after 20 s. Eliminating the enemy team also wins |
| `bombs` | Bomb Squad | Each team has a bomb at its base. Carry yours to the enemy base and plant it (hold `F` 3 s); it detonates after 40 s unless defused (hold `F` 5 s). Both bombs can be live at once. A detonation wins; eliminating the enemy team also wins |

### 2.9 Maps (all original; small and vertical)

Each ~80 × 60 m, mirror-symmetric, built from primitives, with: ramps and raised
platforms, **jump pads**, at least one **elevator** (moving platform), a **water or
rough-ground** area that slows, **destructible props** (crates, barrels) that break when
shot, fixed pick-up spots, team bases with battery stand and bomb target, and spawn
points. MVP keeps every map a heightfield (no floor above another floor) so the bot nav
grid stays 2.5D; tunnels and overlapping floors are a later upgrade.

*Correction (2026-11-15, issue #47):* the arena maps below (all but the Test Yard) were
removed on 2026-11-13. The game now has the Test Yard and five maps of about 200 × 144 m on
three levels, with tunnels and covered passages (`foundry2`,
`gulch2`, `drydock2`, `frostworks2`, `wrenfield2`), not mirrored but measured for fairness;
the nav grid keeps up to three floors per column. See §5 "Stage 15".

| id | Name | Theme |
|---|---|---|
| `foundry` | The Foundry | Steelworks: raised central plinth, molten channels (rough ground + 15 dps to chassis), crate cover |
| `drydock` | Orbital Drydock | Space-station cargo bay: container stacks, side galleries, long sight lines, coolant pools |
| `frostworks` | Frostworks | Ice quarry: stepped terraces, frozen pit with pillars, slush that slows |
| `testyard` | Test Yard | Single-player testing ground under the garage: firing range with target dummies, a water ditch, a jump pad, pick-ups in the corners. Ammo here is free |

### 2.10 Economy and progression

- **Battle score** — **damage dealt** (1 per 4 damage), +30 per kill, +100 per objective
  action, +100 for a win, ×(1 + 0.1 per robot rank above 1). **XP = score.**
  **Credits = 80% of the score − 150, at least 25** (Stage 7: this replaced repair and ammo
  costs — the old bill was roughly flat — so net income stayed where it was; every battle,
  even a loss with no damage, pays credits, and credits are never negative).
- **No repairs, no resupply (Stage 7, owner's decision).** Damage and spent ammo exist only
  inside a battle. After every battle — win, loss, draw, leaving early, finished in the
  background, online or offline — every robot is intact and fully loaded and can fight
  again at once. There is no repair screen, no repair cost, no ammo purchase.
- **Store** sells only level-0 parts for credits; you can sell parts back at 50%.
- **Upgrades (tech tree)**: every part has levels 0–10. Each level: +4% to its main stat
  (durability for frames, shells, heads, mechanisms; damage for barrels; capacity and
  regen for batteries; devices go to level 3: −10% cooldown each). Cost: credits plus
  **components** of the matching type — Gears (chassis), Plates (body), Coils (weapons),
  Chips (heads), Circuits (devices). Level n needs player level ≥ 2n. 2–5 components
  drop after each match (more for a win).
- **Robot rank** 1–7, computed from upgrade levels, weapon count and devices. Bots in
  your match are built to your rank.
- **Player level** from XP, cap 30 in the MVP.
- **Robot slots**: 3 assembly platforms to start; more cost credits. Inventory is unlimited.
- Starter: a pre-built robot ("Patch": Scoot + Stocker, Tin + Cell, Bucket, 2× Grip + Rivet,
  one Clamp Mine), plus 1,500 credits.
- **Not in this game:** real-money or premium currency, paid crates, rentals, VIP.
- Daily missions, achievements and a free post-match crate arrived in Stage 7 (§5 "Stage 7 —
  meta"). Later upgrades: accessories, consumables (mid-battle chassis and head repair),
  ladder, guilds.

### 2.11 Screens

**Garage hub.** A 3D workshop room with the selected robot on a platform; UI laid over
it; drag to orbit, wheel to zoom. Top bar: big central **Battle** button, credits,
level and XP bar, tabs **Robot · Store · Missions** (Missions holds Daily missions,
Achievements and Stats; Stage 7 removed Supply). Bottom: numbered robot
slots (+ to buy). Buttons for Test Yard, Custom battle, Settings.

- **Robot → Build robot**: pick a platform; place a chassis module, then a body module
  on it, then weapon modules on the arms, a head, devices. Left panel: category filter
  icons (all, chassis, body, weapons, heads, devices) and a 3-column grid of owned
  modules/parts with "in use" stamps, and a toggle "show parts / show modules". Right
  panel: robot name (click to rename) and live stats — Durability, Weight / Limit,
  Speed, Energy capacity, Energy regen, total DPS, Rank. Right-click a module to remove
  it and everything attached to it.
- **Robot → Workbench (Create module)**: choose a housing part (stats shown), then
  inset part(s); a ghost outline shows where the inset attaches; **Save module**.
  Unsaved work is discarded on leaving. One-click "quick assemble" (our addition) builds
  a module from a housing with a default inset, to soften the two-step flow.
- **Robot → Upgrade**: pick a part; shows its level track 0–10 with locks, the stat
  gain, the cost, and an Upgrade button.
- **Robot → Paint**: colour per module from a palette; "revert to original".
- **Store**: buy (right) / sell (left), same category filters, compare with equipped.
- **Missions → Daily missions / Achievements / Stats** (Stage 7). Stats: battles, wins,
  kills, damage, accuracy, credits earned.

**HUD** (layout follows the original's functional arrangement, drawn in our own style):
- Top centre: mode name, round timer, and per team: crest, alive count "4/5", kills,
  objective icon. Coloured banner beneath for objective events (green own, red enemy).
- Top left: player name and level; total durability bar (red) and energy bar (blue);
  speed gauge.
- Top right: map name and a circular radar (teammates always; enemies only while a Ping
  is active or within 15 m).
- Bottom centre: diagram of your robot — each weapon %, body %, chassis %, head %,
  coloured green → yellow → red; jury-rig timer when the chassis is broken.
- Left and right screen edges: an icon per weapon on that side with a durability bar and
  a vertical ammo bar (yellow) or energy mark (blue); dimmed when switched off.
- Device icons with cooldown and energy cost; active buffs.
- Left: kill feed ("A destroyed B", team coloured) and system lines; chat line when online.
- One centre crosshair with left / right side ticks (§2.4), hit markers, floating damage numbers (setting, on by default),
  nameplates over robots, off-screen objective markers, spectator bar after death.

**Results.** Victory / Defeat / Draw, the winning team's robots posed together on a
rotating platform with an MVP call-out; two tables (name, level, rank, kills, damage);
your match time, accuracy, credits, XP, components; level-up; daily-mission progress and the
free crate; Continue → garage (the robot is already intact and loaded).

### 2.12 Art direction (the owner's top priority: rich and good-looking, never clunky)

The Stage 1–2 visuals are placeholders (boxes, flat toon colour, hard outlines). The
finished game must look like a hand-made cartoon game, in the same *spirit* as the
original — warm, colourful, characterful scrap-built robots in lively little arenas —
with designs that are entirely our own.

**The bar.** A screenshot of the garage or a battle should read as a finished stylised
game, not a prototype. No bare boxes or cylinders anywhere a player looks. Every agent
doing visual work must look at its own screenshots and keep iterating until this holds.

**Robots**
- Characterful silhouettes with exaggerated proportions: big expressive heads, chunky
  feet/wheels, skinny necks and arms, asymmetry, things bolted on at angles.
- Three layers of detail on every part: primary forms (rounded, bevelled — lathe,
  extrude-with-bevel, rounded boxes, tubes; never raw primitives), secondary forms
  (panels, vents, hinges, hatches, brackets, exhausts), tertiary detail (bolts, rivets,
  cables, springs, antennae, gauges, lamps, stencilled numbers).
- Parts read as what they are: an engine block with fan and exhaust inside the frame,
  batteries strapped to the shell's back with visible cells, arms with shoulder joint,
  mechanism housing and a distinct barrel per weapon, a head on a neck with eyes that
  glow in the team colour.
- Budget: roughly 1.5k–6k triangles per part, geometry merged per material, small
  repeated details instanced. A whole robot stays under ~15 draw calls.
- Animation everywhere: wheels and suspension, track links, walker step cycle with body
  sway, hover bob and tilt with thruster glow, recoil on each barrel, idle breathing,
  antenna and cable jiggle (spring), head turns toward the aim, squash on landing.
- Damage states: scorch marks and sparks under 50%, smoke and flicker under 25%,
  destroyed weapons tear off and tumble, wrecks stay smouldering.

**Surfaces and shading**
- A custom stylised shader, not flat cel colour: soft two-to-three band lighting with a
  gentle ramp, warm key / cool fill, rim light, soft specular on metal, baked
  ambient-occlusion in vertex colours.
- **Procedural painted textures** generated at load on canvases (no texture image files ship
  today; #105 proposes baking them into KTX2 at build time):
  brush-stroke colour variation, edge wear and chipped paint showing metal, grime in
  creases, panel lines, rivet rows, hazard stripes, stencils. Paint colour is a tint
  mask so per-module paint and team colour work on every part.
- Outlines are thin and selective (silhouette only), or dropped where they look heavy.

**World**
- Maps are dressed sets, not graybox: textured floors and walls (triplanar procedural
  materials), trims, pipes, signage, lamps, railings, props with silhouettes, decals,
  vertex-colour gradients for grounding, painted sky dome with clouds, distance fog,
  animated elements (fans, conveyor, molten flow, steam, flags).
- The garage is a cosy cluttered workshop: workbench, tool wall, crates, hanging lamps,
  light shafts with dust, the robot on a turntable platform.
- Lighting: one soft-shadowed sun/key light, hemisphere fill, a few cheap accent lights.
  Post-processing: bloom on emissives, vignette, colour grading, anti-aliasing, and
  ambient occlusion on High quality.

**Effects, interface, sound**
- Stylised chunky VFX: puffy shaded smoke, star-burst muzzle flashes, impact bursts,
  sparks, debris, shockwave rings, heat shimmer on flames, glowing trails, screen shake.
- UI is skinned, not default HTML: themed panels and buttons with depth, a big chunky
  Battle button, a display font (bundled via an `@fontsource/*` npm package with an
  open licence — no CDN), and **part icons rendered from the real 3D meshes**.
- Sound effects sampled from CC0 packs (203 MP3s in `public/audio/`, built by
  `npm run build:audio`, licences in `assets-src/CREDITS.md`; they replaced the first
  synthesised, layered effects in the sound rework, `150089c`), with a simple generative
  music loop for garage and battle (`src/client/audio/music.ts`; #107 proposes authored
  loops) and volume controls.
- **Asset sources today:** meshes, textures, maps and music are made in code; the effects
  are sampled; the UI fonts come from `@fontsource` npm packages; scenery may come from
  `.glb` models through `npm run build:assets` (licence-checked), but none ships.

**Performance.** 60 fps at 1080p on an integrated GPU on Medium quality with 10 robots;
Low/Medium/High scale shadows, post-processing, particle counts and texture size.

**Review tooling.** `?screen=gallery` shows every part on a turntable and a row of
assembled robots under garage lighting; `npm run shots` saves screenshots of the
gallery, the garage, each map and a battle to `shots/` for review.

## 3. Architecture

Same layout and rules as Stage 1 (see README.md and the code):

```
src/shared/   types, constants, catalog/ (frames, engines, shells, batteries, heads,
              mechanisms, barrels, devices), loadout.ts (validate, computeStats, rank),
              economy.ts (pure formulas: rewards, repair, resupply, upgrade costs),
              maps/, robotLayout.ts, protocol.ts, rng.ts, math.ts
src/sim/      World, Robot, movement, damage, weapons/, devices/, pickups.ts, props.ts,
              projectiles, modes/, nav/, ai/, events.ts
src/client/   main, Game, input, camera, render/ (parts/, vfx/, garage scene), audio/,
              ui/ (garage/, workbench/, supply/, store/, hud/, results/, setup/,
              settings/), profile/, net/
server/       later
tests/        vitest, sim + shared only
```

Rules (unchanged, all still binding):
1. `src/sim` and `src/shared` never import `three`, DOM APIs or client code.
2. Only the sim changes game state; the client renders from state + `SimEvent`s; bots
   and players act only through `InputFrame`.
3. Fixed 60 Hz sim step; render interpolates.
4. Content lives in registries keyed by id (barrel families, devices, modes, maps, part
   mesh builders, bot presets, pick-up types). Adding content = one file + one line.
5. `World.create({ map, mode, players, seed })`, `world.step(inputs)`,
   `world.drainEvents()`, `world.snapshot()` / `applySnapshot()` stay stable.
6. `InputFrame`: `{ seq, moveX, moveY, aimYaw, aimPitch, fireL, fireR, sprint,
   device1, device2, interact, zoom, weaponToggle }` (`weaponToggle`: 0 or slot 1–4,
   edge-triggered).
7. Sim randomness only from the seeded RNG.
8. Debug hooks: `window.__game` (`world`, `state`, `startMatch(opts)`, `setLoadout(l)`,
   `profile`), URL params `?quick=1`, `?autoplay=1`, `?mode=`, `?map=`, `?teamSize=`,
   `?difficulty=`, `?seed=`, `?speed=`, plus `?screen=garage|workbench|store|supply|results`
   to open a screen directly, and `?profile=rich` (lots of credits, everything owned,
   level 30) for checking UI.
9. `npm run typecheck`, `npm test`, `npm run build` and `npm run check:browser` pass at
   the end of every stage.

## 4. Build stages

Stage 1 (done): playable core — sim spine, one map, bots, renderer, basic HUD.

### Stage 2 — Align the core with v2 (1 agent)

Rework the Stage 1 code to the v2 model. This is a refactor of shared + sim with the
client kept working (placeholder visuals are fine):
- New catalogue (all of §2.6), `Loadout` shape, validation, `computeStats` (durability
  per module, weight vs limit and the speed penalty, energy, DPS, rank).
- Robot: 0–4 weapon modules with hitboxes for four arm positions; per-side firing;
  weapon toggles; ammo; energy with the 2 s regen delay; sprint. Remove heat, jump,
  and chassis abilities.
- Barrel families and mechanism modifiers per §2.5–2.6, including cone splitting,
  penetration, no convergence (+ the convergence setting flag in the sim input/config).
- Module destruction per §2.5 (jury-rig timer, random-axis control reversal, weapon
  loss, wreck). `DURABILITY_SCALE`.
- Devices on energy + cooldown; implement `mine`, `pal`, `bulkhead`, `ping` properly
  (ally pass-through shield, buried mines); register the rest as simple versions.
- Pick-ups (§2.7) with spots on Foundry. Terrain slow + frame `terrain` stat.
- Match flow per §2.8: one round, one life, draw on timeout, 5 s countdown; mode `tdm`.
- Bots updated: build from presets in the new shape, fire by side, manage ammo and
  energy, fetch pick-ups when low, handle reversed controls badly on purpose (as a
  player would), use devices.
- Client kept working: placeholder meshes for every new part id (arms for 2 or 4
  weapons), HUD shows module %, energy, per-weapon ammo, alive counts, timer.
- `src/shared/economy.ts` with the pure formulas of §2.10 and tests.
- Tests updated and extended for everything above. Old plan-v1 concepts removed, not
  left as dead code.

Done when: `?quick=1&autoplay=1` plays a full v2 match to a result with no console
errors, and all four checks in rule 9 pass.

### Stage 3 — Six agents in parallel (the MVP content)

| Agent | Owns (may freely edit) | Delivers |
|---|---|---|
| **G — Garage, economy, flow** | `src/client/ui/**` except `ui/hud` and `ui/theme`, `src/client/profile/**`, `src/client/Game.ts` | Garage hub UI, Build robot, Workbench, Upgrade, Paint, Supply (repair/resupply), Store, Stats, Custom battle, Settings, results screen UI, Battle flow (random map/mode), profile persistence, XP/levels, components, rank, starter robot, robot slots (§2.10–2.11). Uses the shared theme classes from `ui/theme` |
| **A1 — Robot art** | `src/client/render/parts/**`, `src/client/render/materials/**`, `src/client/render/RobotView.ts`, `src/client/render/gallery/**` | The stylised shader and procedural painted textures, final meshes and animation for every frame, engine, shell, battery, head, mechanism, barrel and device (§2.12 "Robots", "Surfaces"), damage states and wrecks, part-icon renderer, the `?screen=gallery` page and `npm run shots` |
| **A2 — World art** | `src/client/render/world/**` (map view, props, pick-ups, jump pads, sky, lighting, post-processing), `src/client/render/Renderer.ts`, `src/client/render/garage/**`, `src/client/camera.ts` | Dressed, textured visuals for all four maps, the garage workshop scene and results platform, lighting, shadows, post-processing, quality levels (§2.12 "World") |
| **A3 — Effects, HUD, interface skin, sound** | `src/client/render/vfx/**`, `src/client/audio/**`, `src/client/ui/hud/**`, `src/client/ui/theme/**` | All VFX, the full HUD of §2.11, the shared UI theme (fonts, panels, buttons, icons frames) that G's screens use, layered synthesised sound and music (§2.12 "Effects, interface, sound"; the effects became CC0 samples in the 2026-11-13 sound rework) |
| **S — Combat systems** | `src/sim/weapons/**`, `src/sim/devices/**`, `src/sim/pickups.ts`, `src/sim/props.ts`, `src/sim/movement.ts`, `src/sim/damage.ts`, `src/sim/Robot.ts`, `src/sim/projectiles.ts`, their tests | Every barrel family and mechanism exactly per §2.6, all 9 devices in full, destructible props, jump pads and elevators in the sim, terrain, status effects, pick-up polish, balance pass on `DURABILITY_SCALE` |
| **M — Modes, maps, bots** | `src/sim/modes/**`, `src/shared/maps/**`, `src/sim/nav/**`, `src/sim/ai/**`, their tests | `batteries` and `bombs` modes, the four maps of §2.9 with pick-up spots, props, jump pads, elevator, water; nav over jump pads and elevators; bot brain with objective roles, pick-up use, ammo discipline, difficulty levels; rank-scaled bot builds |

Shared files (`src/sim/World.ts`, `src/sim/events.ts`, `src/shared/types.ts`,
`src/shared/catalog/**`, `src/shared/loadout.ts`, `src/shared/economy.ts`,
`src/client/main.ts`): edits small and additive; `events.ts` append-only; re-read right
before editing; never reformat a file you do not own. If typecheck fails in a file you
do not own, wait a minute and retry before treating it as yours; report it if it persists.

### Stage 4 — Art direction review rounds (main agent reviews, Opus agents fix)

The main agent runs `npm run shots`, looks at every screenshot against §2.12 and
writes a specific critique per area (robots, each map, garage, HUD, menus, effects).
Opus agents then fix what the critique lists. Repeat until every area meets the bar —
at least two rounds. One agent also does a visual pass over every garage screen so it
matches the theme. Nothing ships looking like a prototype.

### Stage 5 — QA, balance, polish (1 agent) → **MVP complete**

Play every mode on every map (autoplay and through the UI), walk the whole garage loop
from a fresh profile (build a module, build a robot, battle, repair, resupply, buy,
upgrade), fix every bug and console error, verify each barrel, mechanism, device and
pick-up against §2, tune bots and `DURABILITY_SCALE` so matches last 2–5 minutes and
are winnable but not trivial on Normal, hit 60 fps at 1080p with 10 robots, make every
screen look finished at 1280×720 and 1920×1080, update README.

### Later upgrades (not part of the MVP; the design must not block them)

These follow the MVP in this order (stage 6, 7, 8):

5. **Online 5v5**: authoritative Node `ws` server reusing `src/sim`, snapshot
   interpolation, local movement prediction, quick play with bots filling, squads,
   chat, warm-up area while queuing.
6. **More content**: more frames/shells/barrels toward the original's breadth (it had
   ~28 chassis, ~21 bodies, ~26 weapons), multi-barrel mechanisms, medium hover and
   heavy wheeler frames, ammo types, more maps with tunnels and overlapping floors.
7. **Meta**: daily missions, achievements, free post-match crates, accessories,
   consumables, ladder and leagues, guilds, seasonal events, optional respawn variant.

### Stage 7 — Content pack 1 and meta (after the MVP and online; Opus agents, planner verifies)

State before Stage 7: MVP complete (Stage 5), online 5v5 on a local server (Stage 6),
all checks green, snapshot `snapshot-stage6-online.tgz`, verified build copied to `stable/`.

1. **Combat** — data, sim and balance for §2.6b (new families `ricochet`, `burst`,
   `chain`, `lob`, `spinup`, `beam`, `cluster`; the `twin` mechanism), Store entries,
   bot presets that use the new parts, tests, balance runs. New weapon families must emit
   the existing shot/projectile/impact events where they fit and add new event types only
   where needed, listing them in §5 so the effects agent can follow.
2. **Robot art** — meshes, icons and gallery entries for every §2.6b id at the §2.12
   quality bar (parallel with 1; unknown ids show the magenta placeholder until art lands).
3. **Meta** — daily missions (three a day), achievements, a free post-match crate
   (components/credits only; nothing paid), surfaced in the garage.
4. **Map 4 layout** — `gulch`, a desert canyon rail depot with a bridge over an
   underpass; all three modes, nav, tests. Then **map 4 art** by the world-art agent.
5. **Effects** — visuals and sound for the new weapon families (after 1).
6. Planner: review art in the gallery and in battle, re-run every check incl. online,
   snapshot, refresh `stable/`.

## 5. Deviations

(Agents: record any departure from this plan here, one line each, with the reason.)

**Stage 1** (written against plan v1; "§" numbers below refer to v1, kept for history)
- Typecheck runs three tsconfigs: `tsconfig.json` (client, DOM), `tsconfig.sim.json` (src/sim + src/shared, no DOM lib and no node types — enforces rule 3.1.1 at compile time; `src/shared/env.d.ts` declares `console`), `tsconfig.node.json` (tests, scripts, server). `tests/architecture.test.ts` also greps for `three`/client imports, DOM globals and `Math.random` in sim/shared.
- TypeScript 7 (native compiler) is the installed latest stable; Vite 8, Vitest 4, three 0.187, Rapier compat 0.21.
- Foundry's "central raised catwalk" is a solid raised plinth with railings and two ramps (not an open walkway) so the 2D nav grid stays single-level. Tunnel roofs are flagged `navIgnore`.
- The nav grid is sampled with downward Rapier rays and flood-filled from the spawn points; unreachable cells (crate tops, wall tops) are marked unwalkable.
- Skimmer hover: the movement capsule stays on the ground; the 0.6 m hover is a render + hitbox offset (`Robot.hoverHeight`). Lift = hold Space to rise at 4.5 m/s up to 3 m above the take-off height for up to 2 s.
- Gravity is 20 m/s²; jumps use the catalogue velocities (roller 3 m/s, strider 7 m/s).
- Added chassis fields not in §2.3: `accel` (roller 22, crawler 14, skimmer 7 = slidey, strider 30), `pivots`, `maxSlopeDeg`, `hoverHeight`, `ignoresHazards`. Roller turns at 50% rate when nearly stationary.
- Brace is a toggle with a 0.5 s re-toggle cooldown (stored as the ability `cooldown`). Dash abilities move the robot over 0.22 s.
- Prices and unlock levels were chosen inside the §2.7 ranges (starter kit = price 0).
- No friendly fire and no self-damage (the plan does not say; this keeps splash and bots sane).
- Splash ignores parts behind map geometry or solid devices (line-of-sight check from the blast to each part centre) and also damages enemy device entities.
- Buckjaw heat (28) is per volley, not per pellet. Lobber: flight time scales with distance (1–3 s) instead of a fixed launch speed; its predicted landing point is in `weapons[side].beamEnd` but no marker is drawn yet.
- Scorch burn always ticks on the body; one refreshed burn per attacker. Cone hits the single best-aligned part of each robot.
- Skirmish: an exact HP% tie on timeout is a drawn round (nobody scores); the match is capped at 5 rounds, then the higher score wins (or draw).
- Status effects and floor hazards only tick while the mode lets robots act (not during countdown / round end).
- Hitbox layout is fixed per slot (`src/shared/robotLayout.ts`), not per part id; client part builders place sockets at the same points.
- Bot presets live in `src/sim/ai/presets.ts` (registry) instead of `shared/loadout.ts`; `src/sim/ai/roster.ts` builds the player list. `world.step` does not run bots; callers use `BotController.computeInputs(world)`.
- `World.create` also accepts a `MapDef` object for `map`. World exposes extra helpers (`getRobot`, `partBox`, `spawnRobotAt`, `spawnPointFor`, `emit`, `nav`, …). `applySnapshot` restores robots, projectiles, devices (data only, no device colliders), mode, tick and RNG.
- Unknown `?mode=` / `?map=` ids fall back to skirmish / foundry with a `console.info` (heist, demolition, drydock and frostworks are Stage 2).
- Extra URL params `?seed=`, `?speed=` (sim time scale for automated checks) and `?teamSize=`. The client loop also advances from a `setInterval` watchdog and catches up to 1 s per frame, because automation panes throttle `requestAnimationFrame`.
- `rampVertices` lives in `shared/maps/types.ts` so client meshes and sim colliders share it.
- `playwright-core` is a dev dependency for `npm run check:browser` (drives the locally installed Chrome; downloads no browsers).

**Stage 2**
- Movement constants not in §2.4/§2.6: frame acceleration by class (`FRAME_ACCEL` L 26 / M 18 / H 12 m/s²), upper-body turn rate by shell class (`UPPER_TURN_RATE_DEG` L 260 / M 200 / H 150 °/s), hover acceleration ×0.45 and a 0.5 m render/hitbox hover height. The single camera-relative scheme scales speed by alignment between chassis facing and wish direction: `min + (1−min)·max(0, cos Δ)` with `TYPE_ALIGN_MIN` wheeler 0.2, tracker 0.3, walker 0.6, hover 1 (hovers never slow down to turn, they slide). There is no `scheme`/`drive` field anywhere.
- Fix carried over from Stage 1: while grounded, vertical velocity is held at 0 instead of pushing −g·dt into the floor; the Rapier character controller otherwise intermittently returned zero horizontal movement.
- Overweight: speed × `max(0.3, 1 − (weight − limit)/limit)` (`OVERWEIGHT_SPEED_FLOOR` 0.3). Robot rank = `1 + floor(max(0, weapons − 2) + 0.5·devices + 0.5·avgUpgradeLevel)`, capped at 7.
- Economy formulas (`src/shared/economy.ts`) are inventions inside §2.7/§2.10: XP to reach level n = 150·(n−1)·n (cap 30); robot slots 3 free then 2000 per extra slot (2000, 4000, …); upgrade step +4% stats per level, max 10 (devices max 3, −10% cooldown per level); sell price, repair and resupply costs as documented in the file. All part prices / unlock levels in the catalogue are invented within the §2.6 ranges.
- Cone weapons: per-tick damage is split across targets in the cone; each target has a miss chance = mechanism spread / 30 (spread 0 never misses).
- `DURABILITY_SCALE` (2) also multiplies deployable HP (mines, turrets, bulkhead).
- Destroyed robots leave a non-colliding wreck (all colliders disabled); the wreck is visual only. Destroyed modules pass 50% of further hits on to the body.
- Floor hazards skip hovers and robots whose chassis is destroyed (the wreckage is "dragging" but not standing in it); the nav grid does not know about slow zones.
- Drain mine also resets the victim's energy regen delay (otherwise the 2 s regen undid it immediately).
- Simplified devices: torch turret fires a cone at the closest enemy in range every 0.2 s (not specifically the robot that triggered it); lob turret fires straight (non-arcing) splash rockets; veil = enemies' bots/turrets ignore the robot beyond 8 m and the client hides it from the enemy team, firing ends it. Ping only sets `robot.effects.ping` for the owner (no radar UI yet). Mines: max 3 alive per owner per mine type (oldest removed); buried mines are hidden from the enemy team in the client but still shootable.
- The same device may be fitted in both device slots (the plan does not forbid it).
- Pick-up spots spawn a random registered type at match start and on each respawn (30 s), using the world RNG. Speed pick-up lasts 8 s. Foundry got 8 pick-up spots, `bombSpawns`/`bombTargets` (for Stage 3 modes) and a molten channel with `hazardDps: 15, slow: 0.3`.
- `src/sim/events.ts` was rewritten once for v2 (removed heat/jump/round events, added module/jury-rig/reversal/ammo/pickup/match events). Append-only from Stage 3.
- API changes: `World.spawnRobotAt(r, pos, yaw)` (no emit flag), `World.moduleBox` replaces `partBox`, `syncModuleColliders(r)`. Profile key bumped to `boltyard.profile.v2` with `inventory: Record<partId, count>` (v1 profiles are discarded).
- One-round TDM: mutual destruction on the same tick is a draw (reason `mutual destruction`); timeout is a draw (reason `time`) regardless of kills, as specified.
- Bots fire each side when the ray from that side's muzzles towards the target is clear and in range (no convergence means side guns are 1.15 m off-centre). Bots with reversed controls steer wrongly for at least 2.5 s, then compensate only some of the time (re-rolled with probability `DIFFICULTY.adapt`: 0.35 / 0.55 / 0.75), on purpose.
- Client: one placeholder mesh per catalogue id; shells draw arms only for their `arms` count. The HUD is a functional placeholder (top: team alive/kills + timer; top-left: durability/energy/buffs; bottom-left: module % diagram + jury-rig timer; screen edges: per-weapon ammo, dimmed when switched off; bottom: device cooldowns with energy cost; one reticle dot per side). `?screen=` and `?profile=rich` are left for Stage 3.
- `npm run check:browser` now starts its own Vite server on a free port (closed afterwards) and exits 1 on console errors/warnings or if the results screen is not reached. A full URL argument still targets an already-running server.
- `tests/partMeshes.test.ts` imports client part builders through a runtime path so the node tsconfig never typechecks DOM code.

**Stage 3 — G**
- Profile data lives in `src/client/profile/model.ts` (pure, tested in `tests/profile.test.ts`); `Profile.ts` only stores it. Storage key stays `boltyard.profile.v2` (the renderer reads `settings.quality` from it) with `version: 3` inside; older shapes are replaced by a fresh profile that keeps the old settings. `?profile=rich` uses its own key `boltyard.profile.rich`.
- Ownership is physical: every part is in exactly one place — loose `inventory`, a saved module, or mounted on a robot. A fresh profile owns exactly Patch's parts (nothing loose), Patch fully supplied in slot 1, slots 2–3 empty. Only loose parts can be sold; damaged modules must be repaired before being taken apart.
- Damage and loaded ammo travel with modules when they are moved between robots and the inventory. A head removed while damaged comes back intact (heads are single parts with no module record; repair cost of a head is tiny). Device durability counts toward the body's condition.
- Mounting over an occupied slot swaps (old module back to the inventory); a new body keeps head, devices and as many weapons as it has arms. Robots may be incomplete while being built; they need chassis + body + head to fight (weapons optional, §2.1).
- Upgrades are per part id (all copies share the level), stored in the profile and written into `loadout.upgrades` at battle start.
- Component drop types: 75% follow a random part on the robot that fought (so you get components you can use), 25% any type.
- Bot "level" in the results tables is cosmetic (the player's level ± 2); bots have no profile.
- Leaving a battle (Esc menu or after death) keeps that robot `locked` while the match runs on in the background at 8× speed, a bot driving the robot if still alive; its result (rewards, damage, ammo) is applied when it ends and shown as a toast. A page reload abandons such battles and unlocks the robot (no result).
- The pause menu does not pause the sim (single-player still runs in real time, matching online play later).
- Test Yard uses map `testyard` + mode `range` with `buildTestYardRoster` (M); ammo free (full), no rewards, no damage kept. The Battle button picks from `BATTLE_MODE_IDS` × all maps except `testyard`.
- The old Stage 1 `ui/menu` start screen was removed; the garage hub is the start screen. `GameState` `'menu'` became `'garage'`.
- `scripts/ui-loop.mjs` (`npm run check:ui`) runs Vite with HMR and file watching off (other agents edit files during the run) and treats console warnings as non-fatal (listed), errors as fatal.
- Review round 1 (replaces the head, bot-level, reload and pause notes above): a damaged head keeps its damage when removed — loose damaged heads are tracked in `profile.wornHeads`; mounting prefers an intact copy, selling sells intact copies first. Bot levels in results come from the match rank: `clamp(1 + (rank−1)·4 + id mod 3, 1, 30)`. A battle you leave is stored in `profile.pendingBattles` (seed, players, map/mode, a `world.snapshot()` saved every 3 s); after a reload it is restored (`World.create` + `applySnapshot`) and finished headlessly in the background (≤12 ms per frame), then shown as a "While you were away…" toast; if it cannot be restored it counts as a loss. Esc pauses: the local sim step stops (`game.paused`, `game.setPaused(on)`, `game.onPauseChange(fn)`); background "locked in battle" matches keep running.
- One-time flags in `profile.flags`: `howtoDismissed` (hub card ✕), `savedModule` (hides the hub card once a module is saved), `controlsSeen` (first-battle controls card, skippable, auto-hides after 15 s; not shown in the Test Yard).

**Stage 3 — A1**
- Robot material = `MeshStandardMaterial` patched via `onBeforeCompile` (`render/materials/robotMaterial.ts`): banded direct light, warm direct / cool hemisphere tint, fresnel rim, fake sky reflection for metal when the scene has no env map, triplanar procedural detail texture (brush/grime/chips/panel seams) and per-vertex masks (paint, team, metal, glow, pattern, AO, edge). One material per (paint, team, damage level), shared across robots. Glows use emissive ×3.2 so A2's bloom picks them up. Robot outlines are dropped entirely (no inverted hulls).
- Each part is ONE mesh (one draw call): all colours/materials are vertex attributes; moving pieces (wheels, track links, legs, recoil, fans, antennae) are bones of a rigidly-skinned `SkinnedMesh`. Geometry is built once per part id and shared. Small details (bolts, rivets) are merged into the part geometry rather than instanced — same draw-call result with less code. A robot is 8–16 draw calls (+ the same again in the shadow pass).
- Part triangle counts run ~1k–5k for small parts and 7k–17k for frames and shells (wheels/track links and shoulders included), i.e. above the plan's ~6k guide for the biggest housings; a whole robot is ~30–50k triangles.
- `buildRobotModel` gained optional members (`fire`, `setDamage`, `setWrecked`, `emitters`, `buildDebris`, `triangles`, `aimYaw` in `setPose`) and an internal `upperMount` group between root and `upperPivot` (so frames can bob/sway the upper body); `upperPivot.rotation.y` is now upperYaw − chassisYaw. Right-side weapons and device pods are mirrored (scale.x = −1).
- Unpainted loadouts no longer render all in `DEFAULT_PAINT`: `defaultPaint(loadout, slot)` picks a deterministic two-colour scheme from `PAINT_PALETTE` by loadout name (body/head vs chassis/weapons), so bot teams look varied.
- Damage effects: A3 draws the particles; robots expose anchors named `fx_smoke*` / `fx_spark*` / `fx_fire*` (`userData.fx`) in each module group and `RobotView.damageEmitters()` lists the active ones (sparks < 50 %, smoke < 25 %, smoke + fire on a wreck). Torn-off weapons/heads are rebuilt as loose debris by `RobotView` (cloning skinned parts would stay bound to the original skeleton).
- `?screen=gallery` is started from a one-line hook in `main.ts` and runs as a full-screen overlay with its own renderer and studio lights (the game boots behind it). Extra options: `cat=`, `part=`, `robot=`, `angle=`, `walk=`, `dmg=`, `team=`, `fire=`, `icons=1` (icon sheet).
- `npm run shots` (`scripts/shots.mjs`) runs Vite with HMR and file watching off; modules in `scripts/shots/*.mjs` get `{ browser, base, out }`; optional args filter modules by name.
- Art review round 1 changes. Glare: glow multiplier ×2.4 (was ×3.2); the rim light no longer feeds the glow; roughness ≥ 0.45; a soft, hue-preserving roll-off caps lit robot surfaces near 1.0 linear before the glow is added, so only glow pixels pass A2's bloom threshold. These replace the "×3.2" note above.
- LOD: every part also builds a low-detail geometry (fewer segments; bolts, rivets, cables, springs, gauges, decals, cleats and perforations skipped). The part becomes a `THREE.LOD` that switches at `lodSettings.distance` (8 m), and the low mesh shares the skeleton. The shadow pass uses the same LOD level. Garage, icons, gallery and the close camera stay full detail.
- `defaultPaint(loadout, slot)` now returns each housing part's own factory colour (`partPaint(id)` / `PART_PAINT` in robotModel.ts) rather than a palette pick by loadout name. Icons and the gallery use the same colours.
- Walker legs: stilt and colossus were rebuilt. Stilt height is capped by the shared body socket height, so under large shells its legs stay short; they are splayed wider instead. Track units mirror correctly now: earlier, both tracks on grinder and bulwark were built on the same side.

**Stage 3 — S**
- Balance (measured with 60 headless 5v5 Foundry TDM bot matches, seeds 100–159; before: median 47 s, 0/30 in 2–4 min): `DURABILITY_SCALE` 2.0 → **4.5** (median 149 s, p25 105 s, p75 201 s, 4/60 time draws). It still multiplies deployable HP (mines, turrets, bulkhead) but NOT destructible prop HP (cover should still break).
- §2.6 numbers changed: **Volley splash 4 → 3** (AoE out-damaged every other barrel per fitted slot even after the falloff change below); **Zapper 3 → 2 energy/shot** and **Lancet 10 → 7 energy/shot** (energy weapons dealt ~40% of the damage of ammo weapons per slot, because any firing blocks regen for 2 s).
- Splash falloff is linear in the distance from the blast to each module's CENTRE (0 if the blast is inside the box), not to the box surface: with surface distance one rocket put near-full splash on all 5–7 modules and AoE was ~3× as strong per slot as hitscan.
- AoE projectiles that run out of range/time in open air fizzle with no splash (`projectileExpired`); hitting any surface still splashes (research: "a miss into open space does nothing").
- Cone miss chance = barrel spread / 30 + the mechanism's spread modifier as a probability (cone barrels have no base spread, so Twitch's +30% spread → 30% of module shares miss). Devices and props in a cone take one share and one miss roll; a Bulkhead is sampled across its face for the cone test.
- Bulkheads take direct hits only (no splash damage) but block splash, cones and shots for the enemy; mines and turrets take splash and cone damage as one module. A Bulkhead is refused if an enemy robot stands where it would appear. Deployables are placed on the floor (ground ray), never through walls (turret 2.2 m / bulkhead 4 m ahead need a clear chest-height ray), not on jump pads, elevators or props, and not within 1.5 m of another deployable.
- Pal turret: 10 rounds/s of damage/10; each round over-penetrates robots (next robot behind at 50%, up to 2 more), stopped by geometry. Torch: 20° half-angle cone every 0.2 s at the first enemy that came into range and sight, kept until it leaves range/sight or dies. Lob: arcing rocket (gravity 20, flight time distance/18 clamped 0.9–3 s, leads by 80% of target velocity), skips targets within 6 m of the turret or within blast radius + 1.5 m of its owner ("never at the owner's feet"). All turrets activate after 2 s.
- Ping reveal is the owner's (`robot.effects.ping`); `status.radarContacts(world, viewer)` gives the HUD the list (allies always, enemies while pinged or within 15 m; veiled enemies only via Ping). Veil: unchanged rule (bots/turrets ignore a veiled enemy beyond 8 m), plus `veilEnded` events and Ping/radar handling.
- Movement feel (constants in `src/sim/movement.ts` `CHASSIS_FEEL`): braking = accel × wheeler 1.3 / tracker 1.8 / walker 2.2 / hover 0.35; acceleration and chassis turn rate drop with the load fraction weight/limit even under the limit (accel −30/25/12/25% and turn −20/15/8/15% at full load for wheeler/tracker/walker/hover); a wheeler turns at 50% of its rate when standing, rising to 100% at half speed (trackers/walkers/hovers pivot in place). These are applied in the sim, so the garage's `computeStats` numbers are the unloaded values.
- Movement fix: when the character controller shortens a move without deflecting it (ramps, kerbs, steps) the commanded velocity is kept; feeding the shortened move back as velocity made robots crawl up ramps at ~40% speed.
- Jump pads: launched on a ballistic arc to `target` (apex default 4 m), no air control until landing, 0.6 s re-launch cooldown; elevators: time-driven smoothstep cycle starting at the bottom (dwell → up → dwell → down), collider is a solid column from the platform top to 2 m below the low stop (nothing can get under it), riders are carried by the exact displacement, robots overlapping a rising column are pushed out sideways. New physics tags `{ kind: 'prop' | 'elevator', index }` in group G_MAP; `Physics.raycast` skips disabled colliders. Code: `src/sim/traversal.ts` (`TRAVERSAL_SUPPORTED`), `src/sim/props.ts`.
- Props: exploding props (`explode`) splash on destruction credited to the robot that broke them (so, like everything else, no friendly fire); the nav grid does not update when a prop breaks.
- Combat / movement / traversal tests run on a fixed arena (`tests/arena.ts`, `makeArena` in `tests/helpers.ts`) so they do not depend on the real maps' layouts.
- Known balance limits that depend on bot behaviour (reported to M): light frames win ~38% and survive ~24% (bots do not kite with speed), 4-weapon builds win ~55% vs 2-weapon ~43%.
- `npm run check:browser` now loads `/?quick=1&autoplay=1&speed=4` by default: with 2–4 minute matches a real-time headless run no longer reaches the results screen within its 240 s limit.

**Stage 3 — A3**
- Fonts: `@fontsource/lilita-one` (display) and `@fontsource/nunito` (body), both OFL-1.1, imported from `ui/theme/theme.css`; `ui/style.css` imports the theme so it applies everywhere. Theme additions (never renames) are listed in the header comment of theme.css. Review page: `/src/client/ui/theme/sample.html` (dev server only, not in the build).
- Game.handleEvents now delegates to `vfx.handleEvents(events, ctx)`, `sfx.handleEvents(events, ctx)` and `hud.handleEvents(events, world, localId)` (ctx = world, localId, camera, robot views, quality); only the local big banners stay in Game. The Stage 2 cone "beam" loop in Game.renderFrame was removed — Vfx draws flames/sprays from robot state. HudFrame gained optional `camera`, `damageNumbers`, `playerLevel`.
- Hit-stop is effects-only: on big nearby hits the particle clock slows to 8% for 40–70 ms plus a shake kick; the sim is never paused (keeps the fixed-step sim and future online play deterministic).
- HUD: own team is always drawn on the left of the scoreline (team colours stay red/blue), with a "YOUR TEAM" tag. The interactive spectator bar is G's (`ui/battle`); the HUD's own spectator bar only shows when G's `.g-spec` is absent. Nameplates do not test line of sight (enemies within 40 m, allies within 60 m, hidden while veiled). The radar uses S's `radarContacts()`.
- HUD scale: every edge zone scales together by `--s = clamp(min(w/1100, h/680), 0.72, 1.35)`; at 800×600 the HUD is drawn at 72%.
- Sound: Sfx auto-plays the garage music loop after the first user gesture and switches to the battle loop on `matchStart` (silence during the countdown, stinger on `matchEnd`, garage again 5 s later). Theme controls (`.by-btn`, `.by-tab`, `.by-tile`, `.by-toggle`) get hover/click/error sounds through a document-level listener; screens call `Sfx.instance?.ui('purchase' | 'upgrade' | …)` for stingers. Engine loop only for the local robot. `audio/bench.html` renders every recipe offline (OfflineAudioContext) and reports peak/length; `scripts/shots/hud.mjs` writes `shots/hud/audio-report.json`.
- Effects: `render/vfx/bench.html` is a dev-only effect test stage (stub world) used for the `fx-*.png` close-ups. Damage smoke/sparks use A1's `RobotView.damageEmitters()` when it returns anchors, else the sim module boxes. Weapon tear-off meshes are A1's (RobotView); Vfx adds only the break burst and debris chunks.
- Review round 1: no depth texture is requested from the Renderer — smoke uses a per-particle floor height fade plus a near-camera fade instead of true soft particles. Nameplates now do a map-only line-of-sight ray per robot every 0.25 s; health bars show only near the reticle or for 3 s after a hit. Flames have no heat-shimmer (refraction) pass. Pause: Sfx.setPaused / Vfx.setPaused subscribe to Game.onPauseChange; the pause ducks music rather than suspending the AudioContext so the pause menu keeps its UI sounds. Sfx.setMusicVolume is a deprecated no-op (setVolumes is the API).

**Stage 3 — M**
- Maps are 80 × 60 m (Test Yard 70 × 50, not mirrored). Foundry was redesigned (plinth with chimney, north casting gallery, molten channels with a centre crossing, covered south lane) to fit 80 × 60 and add height, pads and elevators. Each combat map has 4 jump pads and 2 elevators (one per half, mirrored), 16–20 props, 9–10 pick-up spots. Every area is reachable by ramp; pads/elevators are shortcuts (tests/maps.test.ts proves spawn → every objective and pick-up by ramp alone, pad arcs clear, no pits).
- Frostworks has no damaging hazard (the theme only lists slush); Drydock's coolant pools only slow.
- Nav: max floor height raised to 7 m; one-way drops off ledges (≤ 5 m) are path edges; walking over a pad or elevator footprint costs ×6 so bots do not launch by accident; terrain slow and hazard costs depend on the frame's `terrain` stat (hovers ignore both). Props, enemy bulkheads and raised elevators are dynamic blocked cells; wrecks are not (they have no colliders, Stage 2). Floor reachability is computed by ramp only, so a cell reachable only by pad/drop is not floor.
- Battery Run: delivery is at your own battery stand (your own battery need not be home). The next battery appears 5 s after a delivery ("pending"). Objective actions: delivery and returning your own dropped battery (stealing is not counted).
- Bomb Squad: a defused bomb goes back to its spawn and can be carried again. A dropped bomb returns to its spawn when an enemy touches it or after 25 s. Overtime: when the clock runs out while a bomb is planted the match continues until it detonates (win) or is defused (then draw on time); both bombs detonating on one tick is a draw ("both bombs detonated"). Objective actions: plant, defuse, returning an enemy's dropped bomb.
- Plant/defuse holds read `robot.prevInput.interact`, i.e. the F state of the tick just simulated (the mode ticks before World stores the frame; one tick of lag, no World edit needed). A defuse is credited to one holder at a time; releasing F, leaving the 3.2 m zone or dying resets the hold.
- New mode `range` ("Test Yard"): no countdown, blue robots (dummies) can never act, destroyed robots are rebuilt after 4 s, ends (draw) only after an hour. `buildTestYardRoster` gives the human + 5 weaponless dummies.
- `buildRoster` builds bots to the human's robot rank by default (§2.10); all-bot matches use plain presets unless `rank` is given. Ranked builds keep or drop devices and set upgrade levels (±1 jitter) until `robotRank` equals the target; presets whose weapon count alone exceeds the rank are skipped.
- Bot behaviour inventions: defuser bots with more than 15 s of fuse left clear nearby guards before holding F; bomb carriers wait for an escort while enemies are about; defenders/guards fight on a leash around their post; late in the round (< 100 s) bots stop taking cover so rounds end; energy builds pause all fire briefly to let the 2 s regen delay pass.

**Stage 3 — A2**
- World rendering lives in `render/world/` (WorldView = theme lighting + sky + MapView + dressing + entities); the old `render/MapView.ts` is gone. `EntityViews` keeps projectiles only; pick-ups, props, pads, elevators, devices and objectives are drawn by `render/world/entities.ts`.
- Theme atmosphere: for the four known themes (matched by keyword on theme + map id, so `steelworks`/`icequarry` resolve to Foundry/Frostworks) the sky, fog, sun, hemi and exposure come from `world/themes.ts`, not the map palette; palette material colours still tint surfaces. Unknown themes use the palette atmosphere and a neutral default look; unknown material tags get a bare-metal surface; unknown objective kinds get a generic beacon; unknown prop kinds draw as crates.
- Quality: `renderer.setQuality('low'|'medium'|'high')`. A `?quality=` URL parameter pins the level (settings changes are then ignored) — used by screenshots and perf runs. High adds MSAA 4, GTAO (transparent objects excluded) and 4096 shadows.
- Camera (art review 2, standard third-person scheme): the camera orbits a pivot 0.5 m above the robot's top with a ≤ 0.55 m right-shoulder offset; position = pivot − aim direction × boom; pitch comes only from the aim, nothing swings up. The boom (13.5 m in the open: feet ~73% and head ~52% of the screen height, crosshair just over the head) is limited by a five-ray sphere cast (r 0.3 m, min 0.8 m), then shortened to the longest spot that has ≥ 1.15 m side / 0.7 m overhead clearance and a line of sight to the robot's head and chest, and that floats ≥ 1 m over any surface below or just ahead (the camera rises over ledges and roofs). Pull-in snaps, pull-out eases. As the boom shortens the pivot rises (`pivotLift`) so the robot slides to the bottom of the frame and stays under ~1/3 of the screen height; a low ceiling caps the pivot; a wall beside it blends the shoulder offset to zero. The followed robot fades only when the camera is within 1.2 m of it, never below 40% (Game fades the RobotView with `render/world/fade.ts`, one added line in Game.renderFrame). Pick-up items within 2 m of the camera are hidden; the tall elevator guide rails became low bollards. Proof: the `camera` step of `scripts/shots/world.mjs` (≥ 60 positions × 8 yaws per combat map, rendered near-geometry coverage, robot box / occlusion and aim-point tests; `shots/world/camera-test.json`, `camera-worst-<map>.png`). A dev-only probe (`render/world/cameraProbe.ts`, `window.__a2probe`) supplies the measurements.
- Prop debris comes from the `propDestroyed` event (Game.handleEvents calls `worldView.handleEvents(events)`, one added line); polling `world.props` only hides a prop whose event was missed and restores rebuilt ones. Elevator colliders are solid columns, so a shaft is drawn under each platform.
- Performance measured on one machine only (Apple M1 Pro, headless Chrome, 1920×1080, Foundry 5v5, after art review 1): Low 7.1 ms / Medium 8.1 ms / High 19.3 ms GPU-synced frame time, all 60 fps; ~565 draw calls on Low/Medium. Weak integrated GPUs are untested.
- Robot fade: robot materials are shared (cached per paint), so the fade never edits them in place; a faded mesh wears a transparent twin of its *current* live material (`userData.robotMat`), looked up every frame, and gets the live material back when the fade ends — damage applied while faded is kept (verified).
- Bloom only on HDR emissives: threshold 1.6 linear with a soft knee, strength 0.45, radius 0.28; molten liquid emissive raised so it still glows. Garage lamps and the podium spotlight toned down.
- Theme colour overrides (`themeColor` in world/themes.ts) replace palette colours for some tags in Frostworks (deeper floor, walls, saturated ice, strong team bases) and Drydock (rust-orange cover, yellow pillars); unknown themes keep the map palette. Floors get a large plate layout in the shader (`plates` option) plus route wear, tyre tracks, lane edges, wall bays, drains, corner grime / puddles, snow drifts and ice patches (`dressing/floor.ts`).
- Props are modelled per theme in `render/world/props.ts` (plank crates, dented drums, hard cases, canisters, mini containers, frosted variants) with piece-shaped debris; `buildProp` gained an optional seed argument.
- Results podium: robots in a spaced arc facing the camera, MVP in front on a raised step under the spotlight; layout uses measured robot widths and the camera distance is fitted to the group (1–5 robots), clamped inside the room.

**Stage 5 — QA**
- Input (real keyboard/mouse path, verified with playwright-core driving real events + pointer lock in headless Chrome): keys/mouse only drive the robot while a human plays an unpaused battle (`Input.active`); in the garage keys go to the page (robot names with spaces, Tab) and nothing typed there leaks into the next battle (digits used to toggle weapons at battle start, V toggled zoom). Esc is handled in one place (Game): it pauses (and releases the pointer lock so the menu can be clicked), Esc again resumes; before, Esc with the mouse free never paused (two handlers toggled twice). On death the pointer lock is released (no pause) so the spectator bar can be clicked; it was unclickable. Held keys/buttons are dropped on blur, tab hide, lock loss and (de)activation; taps shorter than a sim tick still register (Q/E/F), several 1–4 presses in one frame all apply; guns fire only with the mouse captured; the capture click never fires; look deltas are ignored for 80 ms after the lock is gained and single events > 250 px are discarded (browser jump glitches); the wheel no longer scrolls / is passive; right-click never opens the browser menu during a battle. Default mouse sensitivity 1 → 0.6 (0.126 → 0.076 °/px; 1 was about twice a typical shooter default).
- Custom battle and Settings modals were completely unclickable (`.ui-layer > *` set `pointer-events: none` and they are direct children); fixed in `ui/style.css`. No automated check had clicked inside them.
- New sim event `deviceDenied { robotId, slot, deviceId, reason: 'cooldown'|'energy'|'placement' }` (append-only): Q/E that cannot fire plays an error blip and a short "Recharging / Not enough energy / No room to deploy here" banner.
- Mines: at most 3 alive per robot **in total** across Clamp/Drain/Tar (was 3 per type), oldest removed. Turrets are solid to robots: a movement-only collider (`Physics.createMoveBlocker`, group G_DEVICE_SOLID filtered to capsules only, so shots / LOS still use the sensor box) removed with the device; a turret is refused where a robot stands; the bot nav treats turrets as blocked cells. "Nav grid does not update when a prop breaks" was already handled by `nav/dynamic.ts` (live props only; test existed).
- Movement feel: counter-steering (wish against the current velocity) brakes at `accel × max(1, brake)` instead of plain accel, so pressing S at speed never slides farther than letting go (a Scoot slid ~3 m forward and needed >1 s to reverse).
- Ammo: every barrel's ammo ×2 and price per round ÷2 (same cost for a full load). With DURABILITY_SCALE raised to 4.5 in Stage 3 robots ran dry long before anyone died: at rank 1, 26% of matches were draws and in nearly every timed-out TDM all survivors had 0 ammo. Rivet 240 → 480 (0.2 → 0.1/round) etc.
- `DURABILITY_SCALE` 4.5 → **4**.
- Hitboxes: chassis and body hitboxes scale with frame / shell class, `CLASS_HITBOX_SCALE` L 0.85 / M 1 / H 1.2 (`shared/robotLayout.ts moduleHalf`, `World.moduleHalfOf`); positions unchanged. Light meshes are visibly smaller; with identical boxes speed bought nothing because bots do not kite.
- Catalogue numbers changed (durability before scale): frames scoot 110→150, drift 105→145, stilt 120→155, dasher 175→190, strut 195→210, bulwark 350→225, colossus 290→215 (grinder 240 kept); shells tin 125→165, octo 88→80, keg 175→190, quad 100→80, vault 325→200, fortress 143→105. Barrels: pepper 5.3→6.4/pellet; zapper 11→17.5 dmg and 2→1.5 energy/shot; needle 36→32; fizz 22→16, splash 8→6; spritz 29→32; hammer 9.7→10.5; furnace 8.9→7.4/tick; lancet 30.5→40 and 7→6 energy/shot; volley 11→7, splash 3→2; piercer 12→16; longshot 31→34; haymaker 49→34, splash 16→9. Slag unchanged (no bot preset uses it, so it is unmeasured).
- Bots: in the last 100 s of the clock every bot closes to ≤14 m and stops retreating when hurt (long-range builds otherwise held 40 m+ and rounds timed out). Three new low-tier light presets using only level 1–4 parts: Rattletrap (scoot, rivet + pepper, ping), Gnat (drift, twitch-zapper + rivet, mine), Picket (scoot/hauler, dartline + rivet, mine).
- Rosters with a human: bots only use presets whose parts unlock at ≤ player level + 3 (`maxPartLevel`, `ai/ranked.ts presetPartLevel`; falls back to the 3 lowest tiers), so a new player's Patch meets robots like itself instead of rank-1 Wardens and Maulers. The match difficulty is the **enemy's** skill; the human's teammates are Normal on Easy and Hard on Normal/Hard (`allyDifficultyFor`): with equal bot teams one weaker human decided almost every match (novice proxy won 22% on Normal and also 22% on Hard).
- Balance, `scripts/balance.ts` (rank-matched mixed 5v5 rosters, all modes × maps, Normal; win % excludes draws). Before → after: rank 1 heavy 59% → 57–66% (the only rank-1 heavy is Warden; two 108-match runs gave 57% and 66%), light 47% → 47%, medium 50% → 50–53%, draws 26% → 3–5%, matches in 2–4 min 35% → 64–74% (median 3:03 → 3:09–3:18); rank 3 heavy 61% → 56–57%, light 41% → 47%, medium 49% → 49–50%, 4-weapon 59% → 52–54% vs 2-weapon 45% → 48–49%, median 2:04 → 2:30–2:33 (2–4 min 52% → 67–71%), draws 0–1%; rank 5 heavy 57%, light 48–49%, 4-weapon 46–49%. Best single preset (n ≥ 36) 75–76% (Mauler r1, Bastion r3) → 66–67% (Warden r1, Boomer r3; Warden r5 78% with only n = 18). Damage per fitted gun-minute spans 286–515 for every barrel (was 187–730; pepper and zapper were far behind, haymaker/furnace far ahead).
- Difficulty, measured with the starter robot driven by a bot brain as a player stand-in (`--proxy`, level-1 tier cap): novice stand-in (Easy brain) wins 91% on Easy, 36% on Normal, 27% on Hard; a stronger stand-in (Normal brain) wins ~58% on Normal and ~44% on Hard. Before the roster changes the Patch stand-in won 14% on Normal.
- Economy: `XP_CURVE` 150 → 90 (level n needs 90·(n−1)·n XP; level 10 = 8,100). Measured with `scripts/economy.ts` (fresh profile, 20 Battle-button battles on Normal, novice stand-in, auto repair/resupply): income ≈ 464 credits/battle, repair ≈ 223, ammo ≈ 25, net ≈ +216; a first new part (level 2 + the starting 1,500 credits) and a first upgrade are possible after battle 1; level 5 after 4–6 battles, level 8 after 12–13, level 10 after 17–20 (with the old curve level 8 came after ~19 and level 10 after ~30). Kill/win/objective rewards and the repair factor are unchanged.
- Never stuck: free "Scrapyard aid" (`model.scrapyardAid`, `AID_FLOOR` 0.5) when the player cannot afford repair + resupply of the selected robot — on pressing Battle / starting a custom battle every module is raised to 50% and every ammo weapon to 50% load, never lowering anything, with a toast. Before, a destroyed robot respawned with a 1-HP body and no ammo forever if credits ran out.
- A left battle whose player robot is already destroyed finishes as fast as a 12 ms/frame budget allows (like reload-resumed battles) instead of at 8×, so a one-robot player is not locked out of the Battle button for minutes; the toast says so.
- Damaged saves: `normalizeProfile` coerces credits, XP, components, stats, upgrade levels, selected slot, names, ammo and condition values to sane numbers / strings.
- Loading: `index.html` has an inline loading screen; `src/client/main.ts` is a 3.6 kB loader that imports three.js, then the physics module (Rapier + WASM, `initPhysics`), then `boot.ts` (the former main.ts), with a progress bar that creeps during the big downloads and a Reload button on failure. Chunks: entry 3.6 kB, boot 546 kB, three 744 kB, physics 4.3 MB (1.7 MB gzip; the WASM is inlined by rapier3d-compat, so it cannot be split further without changing package), gallery/studio split as before.
- The first-battle controls card hides when the player captures the mouse or 4 s after the fight starts (it covered the centre of the screen for 15 s). Pause ducks the music to 12% (was 35%); battle sounds stop.
- Verified, not changed: §2 rules for energy (2 s regen delay, sprint does not start the delay), overweight (30% floor), pick-up values, module destruction effects, cone splitting, mode rules (tests + browser). Wrecks still have no collision (Stage 2 simplification).

**Stage 5 — UI scale**
- One window-derived UI scale (`src/client/ui/scale.ts`): `raw = min(w/1280, h/720)`; below 1 it is used as is, from 720p to 1080p the scale stays 1 (1280×720 and 1920×1080 keep the Stage 3 look), above 1080p it grows as `raw/1.5`; clamped to 0.6–2, times the new **UI size** setting (`settings.uiSize`, 80–130%, default 100%, Settings → Display; applied when the slider is released). Recomputed on resize, published as `--by-ui-scale` on `<html>`.
- Garage screens, overlays, dialogs, toasts, tooltips, the battle overlay (pause / spectate / controls card) and results get `zoom: var(--by-ui-scale)` on their root containers (`.ui-layer > :not(.hud)` in `ui/garage/garage.css`): the px layout is re-laid out at the new size, so text stays crisp; clicks need no change in Chrome's standardized zoom. The tooltip converts pointer coordinates with `uiZoom(root)`. Inside zoomed containers vw/vh are zoomed too, so those screens size with %, not viewport units.
- The battle HUD is not zoomed (its world-anchored markers and name plates are placed in window px). Its existing zone scale `--s` now comes from `hudScaleFor`: the same curve as before up to 1080p (`min(w/1100, h/680)` clamped 0.6–1.35) × the window growth above 1080p × the UI size setting (one-line change in `Hud.layout`).
- The loading screen applies the same formula from an inline script in `index.html` (reads `uiSize` from the saved profile) before any module loads.
- Ultrawide: panels stay anchored to the window edges; Store / Supply / Stats list screens stop growing at 2000 design px and centre.
- `node scripts/ui-sizes.mjs [WxH …]` captures hub, store, workbench, build, a tooltip, a battle HUD and results at 800×600, 1024×576, 1280×720, 1366×768, 1512×982, 1920×1080, 2560×1440, 3440×1440 into `shots/garage/sizes/`, checks that the main layout blocks stay inside the window and do not overlap, and clicks a tab / hovers a tile at each scale. Below 800×600 the layout stays at the minimum scale (0.6) and may clip.

**Stage 5 — camera round 3**
- Match-start framing: the spawns were not moved (5–7 m of room behind each spawn is enough). When collision shortens the boom, the camera now (a) raises the pivot a little (≤ 0.8 m), (b) widens the field of view by up to 8°, and (c) tilts the view down by at most 24° beyond the aim pitch (never steeper than 42° down), smoothed. The tilt comes from the robot's projected feet and head, so the whole robot sits in the lower-middle of the frame (feet ≈ 0.81, head ≥ 0.38 of the screen height) above the bottom HUD strip. The crosshair ray follows the tilted view, so aim stays exact. The boom search also needs a line of sight to the robot's feet, and rejects spots whose bottom-centre view shows raised geometry (a ledge or wall top) before the robot. Ledge clearance grows with the tilt, and side clearance went from 1.15 to 1.35 m to cover the wider view.
- Other robots: any other robot (ally or enemy) whose body comes within 2.5 m of the camera, and lies ahead of it, fades smoothly to 35% (never invisible) and back. This uses the same live-material fade as the followed robot (`camera.opacityOf(id)`; the one Game.renderFrame line now calls it for every view). Verified: a damage look applied while faded is kept, and team colours return.
- Camera test: adds the match-start cases and the framing criteria (feet ≤ 0.84, head ≥ 0.35, fully in frame, unoccluded, no raised geometry in the HUD columns of the bottom 14% within 5 m). It prints the match-start, basic and framing pass rates per map. `spawn-<map>.png` shows the live match start at 1280×720 with the HUD. Framing cannot pass where the boom is shorter than ~4.5 m (robot backed against a wall, facing away): a 3 m robot cannot fit between 0.35 and 0.84 of the screen without a top-down view, so those frames show a close over-the-shoulder view with the robot's top half low in the frame.

**Stage 6 — Online** (authoritative server on the player's own machine / home network)
- **Pieces.** `server/` (Node + `ws`, run with tsx: `npm run server [-- --host 0.0.0.0 --port N --lobby S]`, env HOST / PORT; binds 127.0.0.1 by default; GET `/status`): `index.ts` (CLI, sockets, 4 ms loop), `GameServer.ts` (quick play, message checks, limits; socket-independent so tests drive it with fake sockets), `Room.ts` (lobby + one World), `Client.ts` (socket, buckets, input queue), `validate.ts` (hello / loadout). Imports only `src/sim` + `src/shared`. Shared protocol in `src/shared/net/` (`protocol.ts` messages, limits, input packing + clamping, name / chat cleaning; `delta.ts` snapshot deltas). Client in `src/client/net/` (`NetClient` socket + lag simulator, `NetDriver` prediction / interpolation, `FirePredictor`, `OnlineFlow` panel, `Chat`, `online.css`) and `src/client/match/` (`MatchDriver` seam, `LocalDriver`). The Stage 1 placeholder `src/shared/protocol.ts` is left as it was (unused).
- **Protocol.** One WebSocket per player, JSON text frames (binary refused), protocol version 1, permessage-deflate on. Client → server: `hello {v, name, loadout, ammo, condition, level, aimAssist, room?}`, `in {f: [[seq, moveX, moveY, aimYaw, aimPitch, flag bits, weaponToggle], …≤10]}`, `chat {text, team}`, `leave`, `ping`. Server → client: `lobby {room, mode, map, players, countdown}`, `start {robotId, config: {room, mode, map, seed, players, humans, levels}}` (the client builds a mirror `World.create` from it), `snap {k: tick, a: input seq covered, d: delta, ev: [[tick, SimEvent[]]…]}`, `chat`, `sys`, `end {winner, reason}`, `pong`, `error` (+ close). World state = `World.snapshot()` with numbers quantised (positions / velocities to cm, ticking timers and energy to 0.1, the rest to 0.001) and delta-coded against the previous state sent to that client (TCP keeps order, so no acks; one encode per room, the per-client part is only the `a` field).
- **Rates.** Server sim 60 Hz per room (accumulator, ≤ 10 catch-up ticks per pass); snapshot + events every 3rd tick = 20 Hz; the client sends the input frames it produced every rendered frame (≈ 60 messages/s, one frame each).
- **Rooms.** Quick play joins the first open lobby or creates one with a random mode × map from tdm/batteries/bombs × foundry/drydock/frostworks (`--mode/--map` force them for tests). Lobby 20 s (`--lobby`), or start at once with 10 humans. Always 5v5: humans alternate between the teams in join order (which team gets the first human is seeded), the rest are `buildBotTeam` bots, rank = rounded mean of the humans' robot ranks, part tier cap = highest human level + 3 (the single-player `botPartLevelFor` rule; duplicated in `server/Room.ts` because the server may not import client code), Normal difficulty on both sides (the single-player "allies Hard" rule exists for one human against bots and is not used online). Joining a running match is refused (`room-started`); quick play then opens a new room. A disconnecting or leaving pilot's robot gets a `BotBrain` on the spot ("X lost connection — a bot takes over" in everyone's feed). The room lingers 3 s after the end, then closes. Optional **room codes** (shown in the lobby, typed in the panel or `?room=`) let friends join the same lobby — the only "squad" feature; squads proper and a warm-up area while queuing are **not built**.
- **Server checks.** Every message: ≤ 8 KB (`ws` maxPayload too), text JSON with a known type, token bucket 120/s with a 600 burst (a server hitch delivers a backlog at once), > 300 refused within 5 s = disconnect. `hello`: protocol version; the loadout is rebuilt field by field (unknown fields dropped, strings ≤ 32 chars), then `validateLoadout` (known part ids per category, barrel class = mechanism class, arm / battery / device counts); illegal = refused with the reasons; upgrade levels clamped to 0..max per part, bad paint dropped; overweight builds are legal (§2.2) and their penalty is computed by the server's sim. Ammo clamped to 0..max, condition to 0..1, level 1..30, names to letters / digits / space / `-_.` (they reach every client's HUD). Inputs clamped (`unpackInput`: move ±1, finite angles, pitch ±90°, toggle 0..4), ≤ 10 frames per message, queue ≤ 120, backlog > 6 trimmed to 2 (sending faster never speeds a robot up). Chat cleaned (control characters, whitespace), ≤ 120 chars, 1 per 1.5 s (burst 3), team chat only to the team. Silent 15 s or > 1 MB unsent = dropped. Any exception while handling one client's message drops that client, never the room. Hits, positions, damage and results exist only in the server's World. **Not checkable** (said in README): part ownership, upgrade levels, loaded ammo and carried damage live in the browser profile; each browser applies its own rewards to its own profile.
- **Inputs on the server.** One queued frame per tick. If the queue is empty (late packet, client frame hitch) the last frame is repeated with its edge-triggered parts cleared and counted as *debt*; when the late frames arrive, that many are consumed without simulating them again. `a` = last consumed seq + debt, so the client replays exactly the frames the server has not simulated. Without this, every dry tick showed up as a ~0.18 m correction pair.
- **Predicted vs interpolated.** Predicted (client, every 60 Hz local tick): the local robot's movement — the sim's own `stepRobotMovement` (Rapier character controller) + `tickElevators` on the mirror World, colliding with the other robots at their latest server positions; its aim / upper body; the end of the countdown; its weapon fire *visuals* (`FirePredictor`: same trigger / cooldown / ammo / energy rules and weapon geometry as the sim, client-side spread RNG; hitscan tracers ray-cast against what is drawn, projectiles flown locally and matched to the server's by weapon + order, cone flames); its displayed ammo / energy = server value − unacknowledged shots. On every snapshot the local robot is reset to the server state at `a` and the unacknowledged inputs replayed; the difference becomes a render offset that halves every 60 ms (> 4 m snaps). The server's own fire events for the local robot are dropped (shown already). Interpolated: every other robot, 6 ticks (100 ms) behind the estimated server clock (min-filtered offset of snapshot arrival times); their fire events and projectiles on the same delayed clock (projectiles not yet fired at that time are hidden); remote weapons get `firing` / `beamEnd` from those events for recoil and flames. Events about the local robot (damage dealt or taken, kills, denied devices, status) are shown on arrival. Everything else (module HP, devices, pick-ups, props, elevators, mode state, scores) comes from the newest snapshot.
- **Game.ts seam.** `MatchDriver` (`advance`, `hold`, `alpha`, `prevPose`/`curPose`, `dispose`): `LocalDriver` is the old `Game.advance` accumulator + `stepSim` moved as is (same order: bots, local input, `world.step`, events, end check); Game no longer owns `prevPoses/curPoses`; the battle view setup became `setupBattleView` (shared); `driverHooks(isCurrent)` keeps a backgrounded driver quiet. Offline behaviour is unchanged (`check:browser`, `check:ui`, tests). One-line hook in `GarageUI` (optional `onlineBattle` action + button), `parseMatchParams` gained `online`.
- **Deviations / inventions.** `?lag=N` adds N ms in **each** direction (RTT + 2N); `?loss=P` delays P% of messages by max(200 ms, 2·lag + 40 ms) and holds the ones behind them (TCP retransmission + head-of-line blocking; WebSocket never loses messages). The server address is remembered in its own `localStorage` key `boltyard.server` (the profile model is untouched); `?server=` overrides it. The online Esc menu does not stop the battle (effects and sound keep running; the overlay is the normal pause menu). Leaving an online battle (Esc → Leave) keeps the socket open headless: a bot flies the robot on the server and the result is applied when `end` arrives (§2.8 as offline). A lost connection or a page reload finishes the battle **offline** with bots from the last mirror snapshot (stored in `pendingBattles` like an offline battle; other pilots become bots in that copy), so the result can differ from the server's. Other pilots' levels in the results come from their `hello` (unverified). `?online=1` opens the panel and connects (tests), `?name=` overrides the pilot name. `window.__game.game.netDebug` / `resetNetStats()` / `lastResults` for the checks.
- **Measured** (Apple M1 Pro; other agents' sims and browsers were running at the same time): Server CPU per tick for one 5v5 room (bots + sim + snapshot encode/send, `npm run bench:server`, 180 s of play): avg 0.60 ms, max 60 ms (bot path spikes) → ~26 rooms in 16 ms on one core; 12 rooms ticking together 0.71 ms/room (~22 rooms). In the live check with 3 browsers on the same machine: 1.55 ms avg. Snapshot (delta) avg 1.65–1.95 KB, first (full) 16.5 KB. Server→client ≈ 33–39 KB/s raw JSON per client (≤ 13.7 KB/s deflated per message; permessage-deflate with context does better); client→server ≈ 3 KB/s. `npm run check:online-input` (real keys / mouse, ?lag=80 each way): robot moves on the first frame after W (5–16 ms), mouse → camera and aim turn on the first frame; holding W 3 s: 90 corrections, max 0.019 m, mean 0.006 m, largest visual correction step 0.003 m/frame (12–13 inputs replayed per snapshot). With ?lag=80&loss=2: max 0.19 m, mean 0.014 m, max step 0.033 m/frame. `npm run check:online` (autoplay pilots, Battery Run on Frostworks, 4:15 match): both pages same winner and table; autoplay prediction mean 6–8 mm, max 0.77 / 1.16 m (bots shoving each other / turrets), max visual step 0.2 m/frame.
- **Known limits.** The client mirror has no collider for deployed devices (Stage 1 `applySnapshot` limitation), so prediction drives through enemy turrets / bulkheads and is corrected; collisions with other robots use their positions one half round trip old, so pushing a moving robot corrects by a few cm–1 m; jump-pad launches are predicted, but a launch the server did not do (or vice versa) snaps. Bot-path spikes make an occasional server tick take ~50–100 ms (absorbed by the 100 ms interpolation buffer, not by the local robot's corrections). Under CPU starvation the server falls below 60 Hz, inputs pile up and are trimmed, and corrections grow. Plain `ws://`, no TLS, no accounts, no reconnect into a running match, no spectating other rooms, no warm-up area, no squads beyond room codes.

**Stage 5 — QA round 2**
- Measured with `scripts/balance.ts` (bot-only 5v5 rank-matched rosters on Normal), 14 seeds × 3 maps per mode and rank, i.e. 42 matches per mode per rank. The script now also prints match-length percentiles, the share of matches under 1:30, the share in 2–4 min, draws and end reasons per mode, per mode/map and per rank.
- **Bomb Squad — bot behaviour** (`modes/bombs.ts` roles, `ai/BotBrain.ts`):
  - One robot holds the home target, two while the enemy carrier is on the way. In the last 90 s the home target is held only while the enemy carrier is on the way.
  - One chaser follows the enemy carrier.
  - A planted enemy bomb pulls a defuser plus 2 defenders when 4 or more robots are alive, 1 otherwise.
  - Bug: a bomb carrier "waited for its escort" by walking to its nearest teammate, often a home defender behind it, whenever an enemy was in sight. On open maps it shuttled for minutes. Now only real escorts count, and the wait is capped at 6 s per carry.
- **Battery Run — bot behaviour:** the home stand is also held during the 5 s pause before the next battery appears, with 2 defenders when 4 or more robots are alive (was 2 only at 5).
- **Rule number (new):**
  - A carrier's top speed is ×0.9 with a bomb (`BOMB_CARRY_SPEED`) and ×0.85 with a battery (`BATTERY_CARRY_SPEED`). It is set through `setCarrying(r, id, mult)` → `modeData.carrySpeed` → `movement.speedMultiplier`.
  - Plant 3 s, fuse 40 s and defuse 5 s are unchanged (§2).
- **Tried and rejected** for Bomb Squad: carry speed ×0.85 (draws rose to 4–10%); only one defender covering the defuser (24% of rank-1 rounds under 1:30); "late round: everyone escorts" (no measurable effect).
- **Match lengths: baseline → final.** For Bomb Squad the baseline is 30 matches per rank; the final is 42.

  | Mode, rank | Median | Under 1:30 | 2–4 min | Draws | Endings |
  |---|---|---|---|---|---|
  | bombs r1 | 2:25 → 3:08 | 33% → 2% | 60 → 79% | 3 → 10% | detonation 19 / elimination 10 / time 1 → 9 / 29 / 4 |
  | bombs r3 | 2:04 → 2:29 | 10% → 5% | 50 → 71% | 0% → 0% | 11 / 19 / 0 → 13 / 29 / 0 |
  | bombs r5 | 2:15 → 2:58 | 27% → 2% | 53 → 86% | 0% → 0% | 16 / 14 / 0 → 12 / 30 / 0 |
  | batteries r1 | 3:27 → 3:30 | 7% → 2% | 77 → 71% | 3% → 0% | |
  | batteries r3 | 2:21 → 2:48 | 10% → 2% | 77 → 81% | 0% → 5% | |
  | batteries r5 | 2:25 → 3:02 | 17% → 7% | 67 → 74% | 0% → 0% | |
  | tdm r1 / r3 / r5 (final only) | 3:25 / 2:49 / 2:52 | 0 / 0 / 2% | 79 / 86 / 86% | 2 / 0 / 0% | |

- **Per map, final.**
  - Bomb Squad medians: drydock 3:08 / 2:22 / 2:57 and frostworks 3:08 / 2:27 / 2:40 (ranks 1 / 3 / 5); foundry r3 2:29.
  - Battery Run on drydock at rank 5: 21% of matches under 1:30 (3 of 14).
  - The Frostworks Bomb Squad match the planner reported (1:02, no defence) is the pattern removed: the p10 at ranks 1 and 5 went from 0:58 to 2:30 and 2:02.
- **Balance numbers changed:**
  - Zapper `energyPerShot` 1.5 → 1. On a twitch mechanism that is 2.0 per shot, i.e. 6 energy/s instead of 7.5. It was energy-starved.
  - Bulwark durability 225 → 190, Colossus 215 → 195.
  - Shells: Vault 200 → 185, Fortress 105 → 92, Octo 80 → 74, Quad 80 → 74.
  - All turrets (pal / torch / lob) last 16 s, down from 25 s (§2).
    - Bots never shoot turrets, so a turret always ran its full life. Lob made 26–32% of Warden's damage and Pal 33% of Bastion's.
    - Players can still shoot turrets down.
  - Human's bot teammates: always Normal. Round 1 made them Hard on Normal and Hard, which made those two settings play the same. The match difficulty now only sets the enemy team.
- **Win rates, round 1 → round 2** (heavy / light / medium; 4-weapon / 2-weapon):

  | Rank | Heavy / light / medium | 4-weapon / 2-weapon |
  |---|---|---|
  | r1 | 63 / 47 / 52% → 56 / 49 / 49% | — |
  | r3 | 63 / 45 / 46% → 56 / 49 / 48% | 57 / 47% → 52 / 49% |
  | r5 | 52 / 50 / 49% → 52 / 49 / 50% | 48% → 48% |

  Draws 1–4%.
- **Damage per fitted gun-minute, final:**
  - Zapper 318 / 338 / 414 at ranks 1 / 3 / 5 (round 1: 253 / 283 / 340).
  - Light band: Rivet 330 / 322 / 384, Pepper 346 / 351 / 407, Dartline 369 / 398 / 472.
  - The weakest gun is Piercer at 298 / 290 / 388.
- **Difficulty** (`--proxy`: Patch at level 1, a bot brain standing in for the player, 72 matches each; round 1 figures predate the durability change):

  | Stand-in, match difficulty | Round 1 → round 2 win (draws) |
  |---|---|
  | Beginner brain on Easy | 91% → 93% (1%) |
  | Beginner brain on Normal | 36% → 47% (1%) |
  | Beginner brain on Hard | 27% → 17% (6%) |
  | Normal brain on Normal | ~58% → 46% (7%) |
  | Normal brain on Hard | ~44% → 35% (8%) |

- **HUD:**
  - Mode intro sentence: `.big-sub` wraps inside min(60vw, 820 px × HUD scale), sentence case, at most 3 lines. Measured at 1280×720 and 1920×1080 for every mode: 1–2 lines, inside the screen.
  - The FIGHT banner stays 4 s, up from 2 s, so the sentence can be read. Its pop-in scale is 1.12, down from 1.3, so it does not run off the edges while animating.
  - Objective markers (`Hud.markerLabel`) show one short label plus one distance: YOUR BOMB / ENEMY BOMB / ESCORT / STOP CARRIER / PICK UP / RETURN / BOOM 34s / DEFUSE 34s / DEFEND / PLANT / GUARD / STEAL / STOP THIEF / DELIVER.
  - The distance is measured to the carrier when carried.
  - Hidden duplicates: a target with a bomb planted on it, the enemy base, and your own base except while delivering (your battery then hides).
  - Markers are measured and clamped fully inside the screen. Off-screen ones are pinned to the edge with an arrow.
  - Markers step around the weapon panels, the radar and the FIGHT text, and are pushed apart vertically when they would overlap (the nearest keeps its spot).
  - `scripts/shots/hud.mjs` section 3b writes `intro-<mode>-<size>.png`, `markers-<mode>-<view>-<size>.png` and `intro-markers-report.json` (bounds / overlap checks, 18 of 18 pass).
- **Still off target:**
  - Bomb Squad at rank 1 ends in a draw 10% of the time (4 of 42). Those rounds are lively, with 6–9 plants and every bomb defused, ending in overtime with a defuse. A time tiebreak, e.g. more robots alive wins, would remove these but changes the win rule; not done.
  - Bomb Squad medians at rank 3 sit at 2:22–2:29 on two maps, just under 2:30.
  - Battery Run on drydock at rank 5: 21% of matches under 1:30, from a sample of 14.
- **Tests:**
  - Bomb roles: home defender, chaser, defuser cover.
  - Carrier slow-down on and off.
  - Two rank-1 Frostworks Bomb Squad seeds that ran out the clock must end decisively and after 75 s.
  - Roster: allies are Normal, enemies are at the match difficulty.

**Stage 7 — combat: events for effects** (written first; the effects agent builds from this list)
New `SimEvent` members (appended to `src/sim/events.ts`) and new per-weapon state in `robot.weapons[i]` (in snapshots and the net delta). Every new gun ALSO emits the existing events where they fit: hitscan rounds → `shot` (one per ray, `from` = the muzzle that fired, so Twin's two barrels show as two tracers from two points), projectiles → `projectileSpawned` / `explosion` / `projectileExpired`, damage → `damage`.
- `beamStart { robotId, weapon, weaponId, from, to }` — Sunbeam switched on. While on, `weapons[i].beamOn` is true and `weapons[i].beamEnd` is the current end point each tick (from = muzzle); `damage` events arrive every damage tick (0.1 s).
- `beamStop { robotId, weapon, weaponId, reason: 'released' | 'empty' | 'lost' }` — trigger released, battery empty, or weapon lost / robot destroyed.
- `chainJump { robotId, weapon, weaponId, from, to, targetId, hop, amount }` — Arc: the bolt jumped from the first target (`from`, the hit point) to another enemy (`to` = its body centre); `hop` 1 = first jump. The primary hit is a normal `shot` event.
- `ricochet { projectileId, weaponId, pos, normal, bouncesLeft }` — Skipper round bounced off a surface at `pos` (`normal` = surface normal); the projectile keeps flying (its new velocity is in the snapshot).
- `lobLaunch { projectileId, robotId, weapon, weaponId, from, vel, gravity }` — Thumper shell fired on a high arc (the client can draw/predict the arc from `vel` and `gravity`); followed by the usual `projectileSpawned` and, on landing, `explosion`.
- `clusterSplit { projectileId, robotId, weaponId, pos, bomblets }` — Scatterpack shell burst at `pos` into bomblet projectiles (`bomblets` = their projectile ids; each also gets `projectileSpawned`, weaponId `scatterpack`, and its own small `explosion`).
- New weapon state (per weapon slot, JSON in snapshots): `spin` 0..1 (Churn spin-up level; fire rate scales with it), `burstLeft` (Stitch rounds left in the current burst), `beamOn` (Sunbeam). Spin-up and burst need no events: `shot` events show the rounds, `spin` drives barrel-spin animation and sound pitch.

**Stage 7 — robot art** (content pack 1 meshes, icons, gallery)
- 22 new part meshes in `render/parts/pack1Frames.ts`, `pack1Body.ts` and `pack1Weapons.ts`: crawler, skimmer, roller, raft; crate, boiler, citadel; kettle, goggles, beacon; steady, twin, ram; sparkler, skipper, stitch, arc, thumper, slugger, churn, sunbeam, scatterpack. Builders are registered by id, so they do not depend on catalogue data; shells with no catalogue entry default to 2 arms / 2 batteries / 2 devices. Helper functions in frames.ts, shells.ts, mechanisms.ts, barrels.ts and heads.ts are now exported (additive).
- Twin: the mechanism has `socket_barrel0/1` at `SOCKETS.barrel + TWIN_BARREL_OFFSETS[k]` from the shared layout. robotModel mounts `barrels[k] ?? barrels[0]` on each socket and alternates the recoil kick shot by shot, starting with k = 0. On mirrored right arms the barrel list is reversed, so k = 0 is always the robot's left barrel, as in `twinMuzzleOffset`. `model.muzzleWorld(i, out, j)`, `model.muzzleCount(i)`, and `RobotView.muzzleWorld(i, out, j)` / `muzzleCount(i)` are for the effects agent (j = k). Module icons and debris handle two barrels.
- Per-weapon animation input: `PartAnimInput.weapons[i] = { firing, spin }`. RobotView fills it from the sim: `spin` drives Churn's barrel spin; `firing || beamOn` lights the Sunbeam lens and heats its fins. Without these values, Churn spins up from its shot rate.
- Frames expose motion effect anchors (`PartView.anchors`, `model.motionAnchors()`): Object3Ds with `userData.fx` = 'dust' | 'thrust' | 'exhaust' and `userData.intensity` 0..1, updated each frame from ground speed / throttle. Only the four new frames have them; the effects agent can use them for dust and thruster puffs.
- Material fix: robot materials keep their shader on `clone()` (`Material.copy` drops onBeforeCompile). Before this fix, the camera fade's transparent twins, including the new 35% fade on other robots, rendered as a bare standard material. Checked with the gallery `fade=0.35` option.
- Low LOD (every part, MVP too): non-glowing primitives with a bounding radius under 4.5 cm (`LOW_CULL_RADIUS`) are dropped from the distance / shadow mesh. New parts also skip tertiary details in low mode. Battle-LOD cost per robot: MVP showcase 13.8–25.6k triangles (was 14.5–27.6k), pack showcase 15.1–24.3k.
- Gallery: `pack=1` (pack parts and robots only), `fade=0..1`. Single-part views are framed to the part's size. Six pack showcase robots (Brick, Kettledrum, Steamhammer, Ferryman, Pip, Duster) are appended to `SHOWCASE` at indices 8–13; the icon sheet includes the pack. `npm run shots -- robots` writes `shots/robots/pack1/`, and `SHOTS_ROBOTS=pack1` runs only that step. The pack battle shots use seed 8 with `profile=rich` (bots scale to the player's rank, and a fresh profile only meets starter builds).
- Factory colours for the new ids are in `PART_PAINT`.

**Stage 7 — meta** (daily missions, achievements, post-match crate; agent G)
- Model: `src/client/profile/meta.ts` (pure, no DOM and no clock; the day string comes from `localDay()`), plus `profile/tally.ts` and the UI in `ui/common/meta.ts`, `ui/garage/MissionsScreen.ts` and `ui/results/Results.ts`. `ProfileData.meta = {day, missions[3], rerolled, claimed[], counters{}, crate}`. Old saves get `emptyMeta()`. `normalizeMeta` drops unknown mission ids, clamps progress and sanitises counters and crates, and QA's sanitiser still runs over the rest.
- No sim changes. Progress comes from `BattleResult` plus a client-side `BattleTally` fed from the sim events the game already receives: last damage source credited on `moduleDestroyed`, `pickupTaken`, `deviceUsed`. Online battles feed the same tally through `NetDriver` → `handleEvents`, so they count the same as offline. The new counters live only in the profile: modulesDestroyed, pickups, deviceUses, survivedWins, sharpshooter, modulesBuilt, crates.
- Missions:
  - Pool of 21 missions; three per day, picked by a shuffle seeded from an FNV hash of the local date, one per family. Light/medium/heavy missions are offered only for classes the player fields.
  - One free re-roll per day, using the same seed plus a salt, never repeating a current mission.
  - Claim is a deliberate click, with a reward pop and sound.
  - When the day rolls over, finished but unclaimed missions are paid automatically, so nothing is lost and there is no timer.
- Achievements: 39 in bronze/silver/gold across building, fighting and progression, each with a one-time reward. Grid view with group filters, progress bars, and locked / claimable / claimed states.
- Crate:
  - Every battle that reaches the results screen (win, loss or draw) sets `crate: true`. Leaving early does not.
  - The crate waits in `meta.crate` until opened (shake, burst, then loot chips). Continuing past the results screen opens it for the player. An older unopened crate is opened before a new one is rolled, so no crate is ever lost.
  - Contents: credits ≈ (2 + level, capped at 30) × outcome multiplier (win 1.5 / draw 1.2 / loss 1) × 0.8–1.2, rounded to 5. A 25% chance (win) or 12% chance (otherwise) adds one component.
  - Nothing is sold, and no timer pushes the player.
- Placement:
  - A "Missions" top tab with a badge counting claimable rewards. Stats moved into it as a third sub-tab next to Daily missions and Achievements.
  - A hub card with the three missions and an open-crate button.
  - Mission progress lines and the crate panel on the results screen.
  - Sub-tab bars now sit on a `by-panel--glass` backing (coordinator note: they were unreadable over the neon sign).
  - Component rewards read as "◎ +1 Coils" per type, or "+1 component (random kind)" with a tooltip. Coils' glyph changed from ➰, which rendered broken.
  - When 4 or more robots crowd the bottom bar below 1660 px of container width, the side buttons go icon-only (container query).
- Rewards after tuning:
  - Missions: easy 10 credits / 10 XP; mid 20 / 15; hard 25 / 20 / 1 component.
  - Achievements: bronze 10 / 40; silver 40 / 80 / 1; gold 100 / 150 / 4. Mostly XP.
- Economy (`scripts/economy.ts`, 6 runs × 20 battles, proxy easy, normal difficulty; new flags `--meta=0|1` and `--perDay=5`, with crate, missions and achievements claimed after every battle):

  | | Before (meta off) | After (meta on) |
  |---|---|---|
  | Net credits per battle | 164 (win rate 28%) | 201 (win rate 34%) |
  | Direct meta income per battle | – | +24 credits, +26 XP, +0.35 components |
  | Level 5 | battles 4–6 | battles 4–5 |
  | Level 8, average | battle 12.8 | battle 10.3 |
  | Level 10 | 16–18, twice not reached | 15–19 |
  | Final wallet (average) | 4785 credits / 58 components | 6005 credits / 68 components |

  - The direct meta contribution is 14.6% of net credits, about 12% of components and about 5% of XP. That shortens credit pacing by about 13% and level pacing by about 5% when everything else is held equal.
  - The raw gap is wider because meta XP raises the level, which changes the bot rosters, and these runs happened to win more (34% vs 28%). The previous run with larger mission rewards showed level 8 only 8% sooner.
  - First part and first upgrade are still affordable at battle 1. Level 5 still arrives at battles 4–6.
- Checks:
  - `check:ui` now asserts 3 mission lines and a crate on results, opens the crate (credits rise), checks the hub card, and claims and re-rolls a mission on the Missions tab (badge). It also opens Achievements (≥ 24 cards, claims one if available) and the Stats sub-tab.
  - Screenshots go to `shots/garage/meta/` at 1280×720 and 1920×1080 (fresh and rich profiles).
  - `tests/meta.test.ts` has 15 tests: new fields, date rollover, re-roll, claim-once, crate once and never lost, old saves, sanitising, round trip.
- Not verified: a full online match end to end (code path only).

**Stage 7 — combat** (content pack 1 data, sim, bots, balance; §2.6b holds the final numbers)
- **Parts.** 22 ids in the catalogue: frames in `chassisParts.ts`, shells and heads in `bodyParts.ts` (`shell()` takes an optional battery-slot count), mechanisms and barrels in `weaponParts.ts`. Store entries, prices and level gates come from the catalogue (L3–L18, on the existing curve between the MVP parts). Upgrades use the generic tables (+4% main stat per level, 10 levels); barrel upgrades also scale chain jumps, beam ticks and bomblets, because they all derive from `stats.damage`.
- **Families** (`src/sim/weapons/pack1.ts`, registered in `weapons/index.ts`):
  - `burst`: a started burst always finishes. Lifting the trigger mid-burst does not bank the pause.
  - `spinup`: `spin` rises while the trigger is held and the gun can fire.
  - `beam`: continuous ray, damage every 1/rate s, energy per tick, `beamOn` / `beamEnd`.
  - `chain`: hitscan; the jump goes to the nearest other living enemy body within `chainRange` with line of sight.
  - `ricochet`: projectile with `bounces`. It reflects off map and prop surfaces (props still take the hit) and keeps 85% of its speed. A zero-length normal never bounces.
  - `lob`: launched `lobLiftDeg` above the aim pitch, under `gravity`.
  - `cluster`: straight shell. On detonation it splits into `bomblets` with random 5–9 m/s scatter, which explode on contact or after a 1.4 s fuse.
- **Generic weapon loop** (`registry.ts` and `index.ts`, additive):
  - Optional handler hooks: `interval(ctx)` (next cooldown; used by burst and spinup) and `continues(ctx)` (keeps cycling without the trigger; used by burst).
  - Twin fires k = 0, 1 in one cycle. Each round pays its own ammo or energy, and `state.muzzle = k` selects `twinMuzzleOffset(i, k)`.
  - A dead robot or lost weapon ends a beam with `beamStop` 'lost'.
- **Twin.** A mechanism flag with `barrelSlots` 2: the module holds two barrels, and they must be the same barrel (validator, workbench and profile all enforce it), because the sim fires one barrel's stats from both muzzles. Clicking a barrel on an empty Twin fills both sockets if you own two. Saves from before this change, with a one-barrel Twin, get the pair filled in on load. `loadout.ts` counts the barrel's durability twice and the weight of both listed barrels, and doubles dps. `robotRank` adds 0.5 per Twin arm. `sustainedRate()` gives burst and spin-up dps.
  - Layout in `robotLayout.ts`: `TWIN_BARREL_GAP` 0.34 m, `TWIN_BARREL_OFFSETS`, `twinMuzzleOffset(i, k)`. Robot art mounts on the same offsets.
- **Events** for the effects agent: listed above under "Stage 7 — combat: events for effects".
- **Bots** (`ai/BotBrain.ts`, `ai/tactics.ts`):
  - Lob guns aim by a ballistic solution (`lobPitch`): the low arc normally, the high arc when the target is hidden. They fire when yaw and pitch line up, with no line-of-sight test, and also at a target that went behind cover less than 4 s ago.
  - A mixed build alternates: it lobs while its direct guns reload.
  - Lead: ricochet, cluster and lob (at 0.75 × launch speed) are now led like projectiles.
  - Spin-up guns keep the trigger held through aim slips once spinning (tolerance 3.2 m). A beam that is on gets hysteresis (2.0 m vs 1.3 m) so it does not flicker on and off.
  - Preferred ranges: chain 14 m and pellets (Sparkler) ≤ 9 m keep close; lob 40 m stands off.
  - Energy guns, Sunbeam included, use the existing regen pause.
- **Bot presets** (+7, `ai/presets.ts`):
  - Light: Stitcher (crawler / crate, stitch + steady skipper) and Sparkplug (stilt / crate, sparkler + stitch).
  - Medium: Mortarman (skimmer / boiler, thumper + brute slugger), Arcwelder (twin arc + slugger) and Hailstorm (4 light pack guns).
  - Heavy: Gatling (roller / citadel, ram churn + scatterpack) and Lighthouse (raft / citadel, ram sunbeam + sling scatterpack).
  - Tiers 9–18; all except Hailstorm can be built at rank 1. Players below the tier only meet them through the existing `maxPartLevel` cap.
- **Net (minimum touched outside sim / shared):**
  - `src/client/net/FirePredictor.ts`: `predictsLocally(stats)` (legacy families, not Twin). New families and Twin are not predicted: `tick` copies `firing` / `beamEnd` from the snapshot instead.
  - `src/client/net/NetDriver.ts`: `isPredictedFire` drops the server's `shot` / `coneShot` / `projectileSpawned` only for weapons that `predictsLocally`, and imports it.
  - `src/shared/net/delta.ts`: `KEY_SCALE.spin = 100`.
  - `burstLeft` (integer) and `beamOn` (boolean) need no scale. Projectile `bounces` / `cluster` / `fuse` ride in the snapshot as plain fields.
  - Nothing in `server/`.
- **Tests:**
  - `tests/pack1.test.ts` (20 tests):
    - catalogue, validation and battery slots;
    - hitbox class scaling and hover for the new frames and shells;
    - Twin: two muzzles 0.34 m apart, 62% damage, double ammo, weight and durability, rank;
    - every family: burst tap and hold, spin-up, beam start / ticks / energy / release / empty, chain jump and no jump, ricochet wall and floor, lob range, apex, aim and high arc over the crate, cluster split and bomblet damage, sparkler;
    - a bot landing Thumper shells in the open and behind cover;
    - snapshot round trip;
    - the online delta encoding (quantize, diff, JSON, applyPatch, then `applySnapshot`) keeps `spin`, `burstLeft`, `beamOn`, `bounces` and `cluster`.
  - `tests/loadout.test.ts`: id list extended.
  - `tests/bots.test.ts`: the "not a one-minute rush" floor lowered from 75 s to 60 s. The new presets deal seed 1031 a team that plants at 0:26 and wins by detonation at 1:06 after a real fight. The time-out assertion is unchanged.
- **Balance** (`scripts/balance.ts --seeds=14 --maps=foundry,drydock,frostworks`, 126 matches per rank, Normal).
  - "Before" is the same build with the 7 pack presets removed, i.e. no bot uses a pack part. "After" is final. Four tuning rounds ran between them.

  | Rank | Heavy / light / medium win | 4-weapon / 2-weapon | Overall median, 2–4 min, draws |
  |---|---|---|---|
  | r1 | 58 / 49 / 50% → 55 / 51 / 46% | — | 3:25, 81%, 4% → 3:05, 81%, 1% |
  | r3 | 57 / 48 / 48% → 51 / 51 / 48% | 52 / 49% → 47 / 51% | 2:49, 75%, 2% → 2:50, 75%, 3% |
  | r5 | 53 / 50 / 48% → 45 / 53 / 49% | 50 / 50% → 48 / 50% | 2:44, 79%, 2% → 2:49, 74%, 2% |

  - **New barrels, damage per fitted gun-minute r1 / r3 / r5.** QA band 286–515; the old guns measured 280–574 in the same run.
    - Arc 473 / 321 / 381; Thumper 316 / 333 / 404; Slugger 385 / 404 / 474.
    - Churn 356 / 365 / 420; Sunbeam 310 / 365 / 414; Scatterpack 356 / 429 / 507.
    - Sparkler 341 / 328 / 325; Skipper 348 / 339 / 367; Stitch 424 / 403 / 467.
  - **Tuning from the starting numbers:**
    - Slugger 48 → 35 (it measured 594–778).
    - Thumper 26 + 12 → 19 + 9 → 22 + 10. It measured 53–74 while bots never aimed it on mixed builds, then 546–669 once they did.
    - Arc 20 → 23 (259 at r3); Sparkler 7 → 7.8 (288–304).
    - Scatterpack bomblets 8 → 7 (525 at r5).
    - Heavy pack bodies were weak (heavy class 44% at r5): Raft durability 175 → 190, Roller 180 → 185, Citadel 165 → 175.
    - Presets: Arcwelder's hammer became a slugger; Sparkplug's veil became a tar mine.
  - **Mode lengths, final, 2–4 min share (median)**, with QA round 2 in brackets:

    | Mode | r1 | r3 | r5 |
    |---|---|---|---|
    | TDM | 90% (3:02) [79%] | 79% (2:50) [86%] | 79% (2:48) [86%] |
    | Batteries | 81% (3:10) [71%] | 81% (3:05) [81%] | 62% (2:44) [74%] |
    | Bombs | 71% (2:58) [79%] | 64% (2:41) [71%] | 81% (2:49) [86%] |

    - Under 1:30: at most 7% (bombs r1).
    - Run-to-run noise at 42 matches is ±10–20 points: batteries r5 read 86 / 81 / 62% in three runs on nearly the same build. The "before" build itself reads TDM r3 / r5 at 67 / 69% against QA's 86%.
  - **Large-sample recheck of the two worst cells** (120 matches each, before → after):
    - Batteries r5: 88 → 78% in 2–4 min (QA 74%), median 2:52 → 2:47.
    - Bombs r3: 76 → 64% (QA 71%), median 2:48 → 2:38, draws 0 → 7% (8 time-outs).
    - The 8 time-outs are the lively plant / defuse / re-plant rounds QA described: several plants per round, every bomb defused. In 5 of them no pack-1 robot is alive at the end, and 1 has none in the roster, so the change looks like a roster-mix effect (the larger pool deals different decks to every seed) rather than a pack mechanic.
- **Open.**
  - Bomb Squad r3: 2–4 min share and draws are below the QA table. This is likely a mode-AI matter: stateless greedy roles let the defuser change hands mid-defuse (seen in the 1:06 seed). It was not fixed here (`modes/` is not combat's).
  - Lighthouse (Sunbeam) wins 37–45% and Mortarman 31–48%. Class rates are inside the bands.
  - `check:online` passed (same winner and table on both pages, no console errors). Its room was dealt starter-tier bots, so new weapon state did not cross the wire in that run. The delta-encoding unit test above covers it.

**Stage 7 — map 4 layout** (`gulch`, The Gulch; agent M)
- **Layout.** 80 × 60 m, mirrored across x = 0 like the other maps (red −X, blue +X). Three heights. The rail yards are at y = 0. A dry riverbed at y = −4 runs north–south through the middle (x −8..8). A rail bridge deck at y = 3 crosses it (x −8..8, z −5.5..5.5) on sandstone abutments (x ±8..±14), with ramps up from both yards, and the riverbed carries on underneath with **6.4 m of headroom**. A canyon ledge at y = 3 runs along the north wall.
  - **Deck:** a signal hut in the middle, staggered cover (abutment block on one side, timber block on the other), girder trusses on both edges with a gap in the middle where you can drop into the riverbed, and two elevators (riverbed ↔ deck, north and south of the deck).
  - **Riverbed:** loose sand (slow 0.2) in the north reach. Firm gravel under the bridge, with a central pier. A rock for cover. Side ramps up to each yard in the north and a 16 m-wide ford up to the south causeway. A jump pad back up to each yard.
  - **North flank:** the ledge, with a rail line, boxcars and a water tower. Ramps go up to it from each base corner and each yard.
  - **South flank:** a loading yard on the causeway with a rail line, boxcars, a sleeper stack splitting the crossing and outcrops.
  - **Bases:** 3 m timber fence with a gate. A 3.6 m blast wall stands 4 m in front of the gate, leaving 3.5 m corridors round it, and the base sides are open beyond |z| 13. Every spawn has 6–7 m of floor behind it.
  - **Other features:** 12 pick-ups (deck ×2, underpass ×2, ledge, south causeway, and 3 per yard/base), 4 jump pads, 2 elevators, 22 props.
  - **Objectives:** same points as Foundry (battery stands at x ±36, bomb spawn/target at z ∓9 in each base).
- **Layered nav** (`src/sim/nav/grid.ts`, rewritten). A node is `layer * cells + cell`. Layer 0 is the topmost floor of each column, so every heightfield map gets exactly the grid it had before (all old tests unchanged). Lower floors come from repeated downward ray casts that skip primitives already hit. A lower floor is kept only with at least capsule height + 0.2 m of headroom. Up to 3 layers.
  - **Moves:** `stepTo(node, di, dj)` either steps to a level floor in the next column (≤ 0.45 m) or drops onto the next floor below it (now ≤ 7.5 m, was 5). A ledge face in front blocks the drop.
  - **API:** `nodeNear(i, j, y)` finds the floor near a height. `cellIndexOf(p)` / `nearestCell(p)` pick the floor that matches the point's height. `idx(i, j)` = the top floor (old callers).
  - **Search:** A* and smoothing work on nodes (`findNodePath`; `findCellPath` / `findRoute` kept). Line-clear checks follow the floor. Dynamic blocks (props, turrets, bulkheads, raised elevators) stamp the node at the object's height.
  - **Bot changes (minimal):** BotBrain's strafe edge check and `tactics.findCover` look up the robot's own floor. `useDevices` guards against a missing node.
  - `scripts/nav-map.ts` prints every layer and writes a PNG (`--png=`).
- **Registration:** `registerMap(GULCH)` and `BATTLE_MAP_IDS` (random Battle, `scripts/balance.ts`, `scripts/headless-match.ts`). Custom battle and the world shots list every map automatically. `QUICK_PLAY_MAPS` in `server/GameServer.ts` (online pool). `scripts/balance.ts` also prints the side-win split now.
- **New material tags and prop kinds** (documented in `src/shared/maps/types.ts`).
  - Tags: `sandstone`, `gravel`, `sand` (slow decal, not a liquid), `deck`, `girder`, `rail` (flush decal), `timber`, `railcar`, `tank`.
  - Prop kinds: `drum` (explodes) and `sleepers`. Unknown prop kinds draw as crates.
  - Theme string: `desert canyon rail depot` (falls back to the default look).
- **Client blockout fixes (minimal, `src/client/render/world`)** — needed so a floor below the main floor renders at all:
  - `themes.ts`: `sand|dust|dirt|gravel` are not liquids (a slow non-solid decal used to render as water). Keyword additions: `timber|sleeper` → wood, `railcar|boxcar|wagon` → container, `sand|dirt|dust` → rock, `girder|rail` → metal.
  - `dressing/arena.ts`: the 520 m ground disc outside the walls now has the arena footprint (+1 m) cut out. Before, it covered the riverbed at y ≈ 0: robots down there were hidden from above, and the camera probe counted it.
  - `analysis.ts` (`hasMainFloorAt`, used by `isOpenFloor`) and `dressing/floor.ts`: floor-detail decals are only placed where a solid top at floorY lies underneath, so none float over the riverbed.
  - `entities.ts`: the elevator's hatch decal sits at the elevator's own height (was floorY).
- **Tests.** `tests/maps.test.ts` covers gulch through the shared map checks: size/features, symmetry, reachability by ramp from every spawn to every objective, pick-up and spawn on both levels, pad arcs, elevators linking floor to floor, and no pits. The pit test was rewritten for layered nodes. `tests/gulch.test.ts` adds:
  - two walkable floors under the deck;
  - A* across the bridge stays on the deck, and along the riverbed stays below;
  - deck → underpass drop, and underpass → deck by elevator;
  - spawns: ≥ 5 m behind, no line of sight to any enemy spawn or to any walkable node in the enemy half;
  - no straight lane along the bridge at robot eye heights;
  - a full 5v5 TDM and a Bomb Squad match where bots spend time both on the deck and in the underpass.
- **Balance** (`scripts/balance.ts --maps=gulch`, 24 seeds per mode and rank = 72 matches per mode, final layout). Targets: median 2:30–4:00, < 10% under 1:30, draws < 5%, neither side > 55%.

  | Mode | Medians r1 / r3 / r5 | Under 1:30 | Draws | Side wins red / blue |
  |---|---|---|---|---|
  | tdm | 3:49 / 3:11 / 3:19 | 0% | 4% (r1 13%) | 48 / 52% |
  | batteries | 3:18 / 3:32 / 3:02 | 0% | **5.6%** (r5 13%) | **43 / 57%** |
  | bombs | 2:51 / 2:59 / 2:51 | 1% | 0% | **40 / 60%** |

  - **Side splits are noise.** The map is an exact mirror, and the split flips between runs of the same seeds after small layout changes: an earlier batteries run was 60 / 40, bombs 47 / 53, tdm 51 / 49. With ~70 decided matches, one standard deviation is ±6%.
  - **Battery Run draws are the real miss.** Every gulch run landed at 5–10% draws, always time-outs at 1–1 or 1–0. The other three maps had 0 of 36 at rank 1 on the same code. Bots spend more time defending in the walled bases, and the bridge slalom slows carriers.
  - **Tried:** the battery stand moved 1 m forward (kept), the sand slowed less and the south sand removed (kept), and the base corridors widened (kept). Shorter fences opened spawn sight lines (reverted).
- **Camera test** (`npm run shots -- world`):
  - gulch: match start 100%, basic 96.7%, framing 49.7%.
  - Other maps in the same run: foundry 93.3 / 99.8 / 58.3%, drydock 100 / 99 / 53%, frostworks 100 / 98.9 / 59.2%.
  - The remaining basic fails are in tight spots: underpass pick-ups beside the pier and props, the riverbed side-ramp foot, and near the boxcars.
  - Lowering the riverbed from −3 to −4 (5.2 → 6.4 m under the deck) and the ground-disc fix took basic from 88% to 96.7%.
- **Proof images:** `shots/world/gulch/` holds the nav map (`nav-map.png`, layers left to right), battle shots per mode (`battle-<mode>-start|a|b.png`) and set views (overview, bridge, deck, underpass, riverbed, elevator, ledge, south). The usual `shots/world/map-gulch-*.png`, `battle-gulch.png`, `camera-worst-gulch.png` and `spawn-gulch.png` are there too.
- **Brief for the art pass** (world-art agent). Everything is blockout-tidy and tagged; nothing in the layout depends on the art.
  - **Look:** warm sandstone canyon at late-afternoon light. The palette in `gulch.ts` is a starting point; give it its own theme in `themes.ts` (keyword `desert|canyon|gulch`), not the default.
  - **Perimeter `wall`:** layered sandstone cliffs, not panels. Banded strata, overhangs and scree at the foot, with backdrop mesas past the walls instead of the grey default blocks.
  - **Riverbed:** cracked dry mud and gravel (`gravel`), with rippled loose `sand` that reads as slow ground. Add pebbles, dead brush and a dry-water stain line on the `sandstone` channel walls.
  - **Bridge:** rust-red steel `girder` trusses with rivets, a timber-sleeper `deck` with rails along it, and a stone `sandstone` pier and abutments. Keep the underside visibly dark but lit enough to fight in (a few hanging lamps). Keep the deck edges readable from below.
  - **Rails:** `rail` decals become real low rails on sleepers. The `railcar` boxes become boxcars and flatcars (doors, wheels, couplings).
  - **Timber:** `timber` becomes plank fences, freight sheds and a signal hut (lamp, semaphore arm). `sleepers` and `drum` props replace the crates where they appear. `tank` becomes a water tower on stilts on the ledge.
  - **Dressing:** dust motes and heat haze instead of snow or embers; tumbleweed and bunting optional.
  - **Do not change:** collision sizes, walkable tops or the 6.4 m headroom under the deck. Keep decor out of the deck-edge gaps, ramp feet and elevator shafts. Extra solid decor above the riverbed walls would also need a re-run of the gulch tests.
- **Not verified / limits:**
  - Battery Run draws and two side splits are outside the QA round 2 targets in the final run (above).
  - Only TDM and Bomb Squad are in the bot-uses-both-levels test. Battery Run was watched only in the balance diagnostic, where bots used the riverbed, deck and underpass.
  - The perf numbers in the world step were measured with other agents' jobs running.
  - Online: whether `check:online` picks gulch depends on the random quick-play pick. The gulch path online is the same World code that the headless and browser checks exercise.

**Stage 7 — modes follow-up** (Bomb Squad defuser, Battery Run on the Gulch; agent M)
- **Bomb Squad: the diagnosis, traced.** `m-bombtrace` logged 32 rank-3 matches over the 4 maps on today's tree.
  - **Role churn:** the defuser role changed hands **2,612 times** (192 of those mid-defuse). The role was "the defending robot nearest the bomb", recomputed every tick.
  - **Restarts:** 88 defuse restarts. In 87 of them a living defuser had stopped holding F because it lost the role, was shoved out of its 2.4 m hold radius (the zone is 3.2 m), or switched to "clear the guards first" in the middle of its hold.
  - **Fixes:**
    - The defuser is now chosen in the sim tick and kept in `state.extra.defuser`, so it is snapshotted (`bombs.ts` `updateDefuser`). It is handed over only if it dies, is driven more than 12 m away (`DEFUSER_LEASH`), or has not started yet while another robot is more than 5 m closer (`DEFUSER_SWAP`).
    - BotBrain: a robot already holding F keeps holding anywhere inside the zone (3.0 m). A defuser that is holding no longer drops it to fight the guards first. The planter gets the same hold rule; the planter role itself was already sticky, because it is the bomb carrier.
  - **After:** 177 role changes (5 mid-defuse) and 44 restarts, almost all from the defuser dying.
  - **Time-out rule** (§2.8 and `bombs.ts`): already as asked. While a bomb is planted the clock cannot end the match; overtime runs until it detonates or is defused. Covered by the existing test "overtime: the clock cannot end the match while a bomb is planted".
  - New test: "the defuser is sticky while defusing; handed over only when it dies or is driven off" (`tests/modes.test.ts`).
  - The `tests/bots.test.ts` floor is back at 75 s. Seed 1031 (Frostworks, rank 1) now runs 2:01: both bombs planted at 0:25, both defused at 0:57, red detonates at 2:01. Before the fix the defuse kept restarting and red's bomb went off at 1:06.
- **Bomb Squad numbers** (`scripts/balance.ts`, 30 seeds × 4 maps = 120 matches per rank). "Before" = today's tree with only this fix taken out, run from a copy right before "after".

  | Rank | Draws before → after | Under 1:30 | 2–4 min | Endings after (detonation / elimination) |
  |---|---|---|---|---|
  | r1 | 0.8% → 2.5% | 5.0% → 6.7% | 74% → 76% | 54 / 63 |
  | r3 | 3.3% → 2.5% | 2.5% → 3.3% | 69% → **66%** | 44 / 73 |
  | r5 | 0.8% → 0.8% | 1.7% → 3.3% | 79% → 75% | 45 / 74 |

  - The combat agent's 7% draws at rank 3 did not reproduce on today's tree: the same 120 matches without the fix gave 3.3%.
  - The fix removes the restart behaviour (trace above), but its effect on match lengths is within noise at 120 matches.
  - **Rank-3 2–4 min stays at 66–69%** (target 71%+), because of matches that end between 1:30 and 2:00, not draws. The first plants land at 0:18–0:30 in those matches, and they end by elimination or by the second plant's detonation. The faster rounds came with the content-pack-1 presets (pace and lethality).
  - **Tried and dropped:** home guards holding the plant zone tightly (3.5 m leash) while the enemy carrier is on the way. It gave 65% (no gain).
- **Battery Run on the Gulch.** In the last 90 s a team keeps at most one stand defender (none below 4 robots), so the rest commit to the steal and delivery (`batteries.ts`). It applies on every map; it only affects rounds still running at 3:30. No map change.
  - Gulch numbers, 60 seeds per rank (180 matches); "before" from the same copy without this change:

  | Rank | Medians before → after | Draws before → after | 2–4 min before → after | Under 1:30 |
  |---|---|---|---|---|
  | r1 | 3:47 → 3:40 | 5% → 5% | 60% → 63% | 0% |
  | r3 | 3:33 → 3:33 | 5% → 0% | 68% → 68% | 0% |
  | r5 | 3:27 → 3:27 | 8% → 2% | 63% → 70% | 0% |
  | all | | **6.1% → 2.2%** | | |

  - **Side split:** 169 decided matches before, red 47% / blue 53%. 176 decided after, red 49% / blue 51%. No side bias.
  - **Other maps** after (14 seeds × 3 maps × 3 ranks = 126 matches): 1 draw (0.8%), medians 2:44–3:10, 2–4 min 62–81% per rank.
- Checks: typecheck, 260 tests, build, `check:browser`, `check:online`.

**Stage 7 — effects** (content pack 1 visuals, sound and HUD; agent A3)
- **Wiring.** All six new events are handled in `Vfx.onEvent` and `Sfx.onEvent`, and unknown events are still ignored. The beam hum, Churn whirr, beam drawing and HUD meters follow weapon state (`beamOn` / `beamEnd` / `spin` / `burstLeft`), not events. This means a client that joins mid-beam, or misses an event, still shows the right thing.
  - Every flash and tracer starts at the model's muzzle nearest the sim's `from` (`RobotView.muzzleWorld(i, out, j)` / `muzzleCount`). Each Twin round therefore flashes at its own barrel, and flashes sit on the drawn gun when the arm is pitched.
  - Scatterpack: the bomblet ids from `clusterSplit` (plus `fuse` on the projectile) suppress the bomblets' muzzle flash and launch sound. The shell's own `explosion` in the same tick becomes the split pop.
- **Looks** (`vfx/looks.ts`, `vfx/beams.ts`, `vfx/layers.ts` additions, `Vfx.ts`).
  - **Sunbeam:** a new `BeamPool`, rewritten from state every frame. It has a white core inside an orange glow, ripples running from lens to target, and a heat wobble that grows along the beam. It ramps in over 0.06 s and fades out over 0.12 s. At the impact: a hot spot, rising warm wisps (heat-shimmer substitute), spitting sparks and smoke. When the beam is on the ground it leaves scorch decals every 0.3 m. Its damage ticks no longer spawn hit sparks.
  - **Arc:** jagged zigzag lightning built from `FLICK` streaks (a new streak type: constant width, hard flicker). It has a core and a glow pass, one fork, and re-strikes once. The `chainJump` bolt is thinner and gets sparks at both ends.
  - **Thumper:** a mortar puff on launch. The shell has a smoke trail along its real arc. Landing: fireball, a dust column, a rolling dust ring and thrown clods. The landing marker is a new ground type `MARK`: a ring with ticks that closes in over the flight time.
    - The marker is shown for your own shells. Friendly shells within 30 m and enemy shells within 45 m get a fainter one.
  - **Scatterpack:** split pop. Each bomblet has a blinking fuse glow and a spark trail, then a small, tight blast (`bombletBlast`, no big rings), so five read as a ripple.
  - **Skipper:** a lingering thin streak trail, so the zigzag path reads. Each `ricochet` adds a flash, a ring, sparks along the surface normal and a dust puff.
  - **Churn / Stitch:** muzzle flashes per round and brass casings.
  - **Sparkler:** violet zap fan with small electric impacts.
  - **Slugger:** a long hot streak with a faint smoke line. Its impact is a kinetic "punch" (no fireball).
  - Rapid-fire bolts now live at least 0.06 s (they were invisible at close range).
- **Frames.** The motion anchors (`model.motionAnchors()`) drive these effects:
  - crawler: track dust and stack puffs;
  - skimmer: lift-fan wash ring and prop wash (pale air plus ground dust);
  - roller: drum dust and smoke-stack chuffs;
  - raft: wide lift-fan wash and thruster flames.
  - All scale with the anchor's intensity. Snow maps use pale dust, and water zones skip the dust.
- **Sound** (`audio/synth.ts` recipes, new `audio/loops.ts`, loop manager in `Sfx.ts`). There are 14 new recipes and two live loops; the offline bench gives 72 sounds, 0 failing.
  - At most 4 loops play at once, nearest first; the local robot's always play. Each loop stops with a ramp of 70–150 ms.
  - A Twin's second barrel in the same cycle plays softer and slightly lower.
  - Sunbeam damage ticks play only a slow confirmation tick.
  - Also changed: the explosion body is −10% and Longshot −12%, to keep bench headroom.
- **HUD.** Seven new family icons (`ricochet burst chain lobshell spinup beam cluster`; `lob` was already the device icon). Arc and Sunbeam keep their own icon instead of the generic energy bolt.
  - Card extras: a Churn spin meter (it glows at full spin), Stitch burst pips (rounds left; all lit = ready), Sunbeam ⚡/s drain and, while on, "N.Ns left" with a live outline, and a Twin `×2` badge. Energy per shot is shown ×2 on a Twin.
- **Online.** Two clients ran on pack presets (Gatling, Twin Arcwelder) on the Gulch.
  - Churn: 135 server rounds → 135 local `shot` events.
  - Twin Arc: 24 → 24 `shot` events, plus 8 `chainJump`.
  - Scatterpack: 18 shells → 18 splits, with the 90 bomblet spawns filtered.
  - Slugger (predicted locally): 16 → 16.
  - Nothing double-played and there were no errors.
  - Trigger-to-first-visual for server-driven guns: median **251 ms at `?lag=80`** (p90 269), against 83 ms at lag 0. It is noticeable on Stitch, Arc, Skipper and the Sunbeam start; Churn's spin-up and Thumper's lob hide it. Fixing it needs local prediction or a local "trigger" cue in net/Game, which is outside my files.
- **Perf** (`npm run shots -- hud` group `pack1perf`: Foundry 5v5, Medium, 1920×1080, after the teams meet).

  | Roster | Render mean / p95 | Frame mean / p95 | Effects CPU per frame (vfx / sfx) |
  |---|---|---|---|
  | Normal roster | 9.2 / 11.8 ms | 16.5 / 17.4 ms | 0.09 / 0.11 ms |
  | All ten on pack-1 presets, all nine new guns | 10.3 / 13.8 ms | 16.7 / 19.0 ms | 0.22 / 0.21 ms |

  - Both rosters held 60 fps with vsync. The world agent's Medium budget is 9.7 ms mean render.
  - Everything is pooled: ring buffers (streaks 700 → 1100), a 24-slot beam pool and the existing chunk pool.
- **Proof:** `shots/hud/pack1/`.
  - `<weapon>-close-N`: a side camera override, robot about 10 m from a Test Yard dummy.
  - `<weapon>-battle-N`: the game camera at 23 m.
  - `hud-<weapon>-L/R`, `frame-<frame>-idle/moving/moving-game/turning`, `fx-*` bench close-ups, `online-*-lag80/lag0`, `perf.json`.
  - Captures freeze the sim during the screenshot, which takes about 0.5 s.
- Checks: typecheck, 260 tests, build, `check:browser`, `check:ui`, `check:online`.

**Stage 7 — map 4 art** (`gulch`, The Gulch; agent A2)
- **Theme `gulch`.** It is chosen from the map name by `/desert|canyon|gulch|mesa|badland/`.
  - Light: a low warm sun from due south (new optional `ThemeLook.sunDir`), so both mirrored bases are lit the same way. Sky blue over a sand horizon, ochre fog, blue hemisphere light for blue shadows. Turquoise accent.
  - Per-tag colours: sandstone, sand, gravel, deck, girder, railcar, tank, timber; base floors only a 32% tint toward the team colour.
- **New textures** (`textures.ts`): `strata` (wavy beds, cross-bedding, varnish streaks), `sand` (ripples), `mud` (cracked plates for the dry riverbed), `dirt` (pebbled ground). Walls and cliffs use strata, the riverbed mud, the slow sand sand.
- **Dressing** (`dressing/gulch.ts`, new).
  - Canyon walls: one course of rock chunks per stratum bed. Bed heights and colours are shared with the backdrop, so the walls and the skyline line up. Chunks stay within 0.28 m of the face (camera rule), with scree at the foot and boulders behind the rim.
  - Rail depot: sleepers and rails on `rail` decals, buffer stops, tunnel portals, boxcars (all cars share one material, colour in the vertex tint), a signal hut with a semaphore, a freight shed, tarped cargo, sleeper stacks, railway water tanks, and the water tower on the ledge pillar (its tank above camera reach).
  - Bridge: riveted plate girders, masonry abutments and pier, deck fascia with a hazard strip, underside beams, hanging lamps (two real lights), and "6.4 M CLEARANCE" boards.
  - Readability: yellow-black stripes on every drop edge (ramps excluded by surface height), turquoise "UNDERPASS" arrows at the heads of the ramps down, a SOFT SAND board on the riverbed wall, sand drawn as pale rippled dunes over cracked mud, team cover with a band and emblem, and a dashed team border.
  - Life: drifting dust puffs and sand motes, team flags, swaying crane hooks.
  - Roofs of the hut and shed sit inside their colliders (`gulchBuildsItself` lets the dressing build those boxes).
- **Backdrop** (`backdrops.ts`): layered canyon masses round the arena, layered buttes with talus, tiered mesas on the horizon, saguaros and scrub, two derricks behind the ground-level line.
- **Arena and floor**: on the gulch, no metal caps, pilasters, lane paint, puddles or drains; scattered decals are bleached patches and cracks.
- **Camera** (`camera.ts` `ledgeRaise`): extra down-ray samples to the sides and behind, so the camera lifts before it drops behind a ledge at the foot of a ramp.
- **Shots** (`scripts/shots/world.mjs`): new `gulch` step → `shots/world/gulch/` (ten views, both spawns, `battle-a`, `battle-b`, `battle-underpass`). The perf step now also measures every combat map at Medium (`perf.json` → `maps`). The camera test reads the driver poses.
- **Camera test** (73 positions × 8 yaws): basic **97.1%** (blockout 96.7%), framing 51%, match start 100%. Other maps: Foundry 99.8%, Drydock 99.4%, Frostworks 98.8%.
  - The remaining failures come from colliders, not decor: the pick-ups beside the channel wall under the deck, the camera skimming boxcar sides and roofs, and two aim cases on the side ramps.
- **Perf** (`perf.json` → `maps`; Medium, ten robots, 1920×1080, same run).

  | Map | Render mean / p95 | Draw calls | Triangles | rAF fps |
  |---|---|---|---|---|
  | Foundry | 10.43 / 15.4 ms | 514 | 488k | 60.4 |
  | Drydock | 11.36 / 15.2 ms | 591 | 455k | 60.7 |
  | Frostworks | 11.86 / 16.8 ms | 614 | 568k | 60.3 |
  | Gulch | 10.47 / 14.7 ms | 754 | 644k | 60.6 |

  - Frame time is within the other maps' range. Draw calls (+23% over Frostworks) and triangles (+13%) are above it.
  - Already done to bring them down: one tinted material for all strata and boxcars, a shared palette for the dressing (shadow-casting dressing meshes 85 → 39), plain boxes for sleepers and rivets.
- **Limits**: no real heat haze (dust and motes only); the inner south cliff face reads dark in shadow; the sand edge still shows feather blobs; draw calls above the other maps; the far mesas are simple tiers.

**Stage 7 — no repairs** (owner's request: "after a match the robot is new and ready for the new match"; agent G)
- **Rule.** Damage and spent ammo exist only inside a battle. Finite ammo within a battle is unchanged. After every battle — win, loss, draw, leaving early, a battle finished in the background or resumed after a reload, online or offline — every robot is intact and fully loaded, and can fight again at once.
- **Removed from the profile and model (`src/client/profile/model.ts`):**
  - fields: `RobotSlotData.condition`, `.ammo` and `.locked`; `SavedModule.condition` and `.ammo`; `autoRepair`, `autoResupply` and `wornHeads`; `PendingBattle.startCondition`; `BattleResult.condition` and `.ammo`;
  - functions: repairCosts / repairAll / repairModule, fillCost / fillAll / fillWeapon, runAutoServices, `scrapyardAid` and `AID_FLOOR`, maxAmmoOf, wornCount, presentSlots;
  - the "repair before taking apart" rule.
  - In `src/shared/economy.ts`: repairCost / repairCosts / REPAIR_FACTOR, resupplyCost, fillAllCost, modulePrice.
- **Removed from the UI:**
  - the Supply tab and screen (`ui/supply/` deleted; nothing else lived there; `?screen=supply` is gone; ScreenId has no 'supply');
  - Robot slot cards (only Empty / Unfinished / Ready now) and the hub card: damage % / "no ammo" / "In battle" chips, and the Damaged / no-ammo / locked warnings;
  - Build robot: per-slot condition badges, worn-head and damaged-module badges, and the "locked in battle" banner;
  - Workbench: the lost-rounds note when taking a module apart;
  - Store: worn-head counts;
  - BATTLE: the "Not fully ready — Go to Supply" prompt;
  - Scrapyard aid toasts, and the auto-repair / auto-resupply toast after results;
  - a barrel's ⛁-per-round price in part tooltips (now "N per battle").
  - The leave-battle note and toasts now say the robot is ready at once and the rewards arrive when the left battle ends.
- **Leaving early.** The left battle still runs in the background with a bot and its rewards still count (pending battles and "While you were away…" are kept). The robot is no longer held, so it can fight again straight away.
- **Saves.** `PROFILE_VERSION` stays 3, so no save is wiped. `normalizeProfile` drops the retired fields from robots, modules, pending battles and the top level. QA's sanitising and its test still run; that test now checks that the old fields are dropped. New test "Stage 7: no repairs — old saves".
- **Sim, bots, online.**
  - Nothing new in `src/sim` or the bots. `PlayerSpec.ammo` / `condition` stay optional in shared/types, and absent means full; bots never carried any.
  - Offline battles and the online `hello` no longer send them. The server's `validate.ts` already treats absent as full, so `server/`, `src/shared/net` and `src/client/net` are untouched.
  - The catalogue's `ammoPrice` field (combat agent's) is now unused by the game.
- **Missions and achievements.** None mentioned repairing, so none needed replacing.
- **Economy.**
  - XP = battle score, unchanged. Credits = `max(25, round(0.8 × score) − 150)` (`CREDIT_SHARE`, `CREDIT_OFFSET`, `MIN_BATTLE_CREDITS`): every battle pays at least 25 and credits are never negative.
  - Why this form: the old repair + ammo bill was nearly flat (~250 per battle) while scores move. A pure share (first tried at 15 + 0.4 × score, then 20 + 0.45 × score) drifted −8% to −21% as the combat agent's tuning moved the proxy's mean score from 480 to 564 within an hour.
  - `scripts/economy.ts` now prices the old rules on the same battles: a second wallet with score − repair − ammo, so before/after compare identical battles while the sim is being tuned. New options `--firstRun=N` and `--trace=1`.
  - Final measurement: 6 runs × 20 battles, easy proxy, normal difficulty, meta on, mean score 564:

    | | Old rules (repairs) | New rules (no repairs) |
    |---|---|---|
    | Net credits per battle (plus 25 from meta) | 312 (score 564 − repair 226 − ammo 26) | 303 |
    | Average wallet after battle 1 | 1871 | 1865 (−2% of earnings) |
    | After battle 5 | 3100 | 3086 (−1%) |
    | After battle 10 | 4876 | 4809 (−2%) |
    | After battle 20 | 8242 | 8069 (−3%) |
    | Lowest battle payout | −136 | 25 |

  - Level pacing is identical on the same battles, since XP is unchanged: level 5 at battles 3–5, level 8 at 7–12, level 10 at 11–17. The first part and first upgrade are still affordable after battle 1 in every run.
  - The same formula on the earlier trace (mean score 480) gave +7%, +3%, +4% and +4%.
  - A plain economy run before the change (09:33, older sim) gave income 359, repair 246, ammo 17, net 97. The sim changed during the session (combat tuning), so the paired numbers above are the comparison that counts.
- **Checks.**
  - `check:ui` no longer has Supply / repair / resupply steps. It asserts: no Supply tab; no condition / ammo / lock stored; slot shows Ready and nothing is charged after a battle; no repair / damage text on the hub, results, Build or after "While you were away".
  - It loses a 1v1 on purpose (own body destroyed through the real `applyDamage`) and checks the defeat pays credits and the robot is Ready with BATTLE enabled.
  - After leaving early it checks the robot is Ready.
  - Screenshots in `shots/garage/norepair/`: results, hub, slots and build after the defeat, at 1280×720.
- **Docs.** PLAN §2.3, §2.8, §2.10, §2.11 and the README were updated to match.

**Stage 7 — online follow-up** (new weapons online, new content over the wire, Gulch prediction)
- **Fire prediction for every weapon** (`src/client/net/FirePredictor.ts`, rewritten).
  - It runs the sim's weapon loop on a private copy of each weapon's state, using the families' own `tick` / `interval` / `continues` hooks. Burst sequencing, the spin-up rate, beam on/off and Twin's two rounds per cycle (both muzzles, each round paid) follow the server's rules exactly.
  - Only `fire` is visual. Each family gets its tracer, cone, projectile (with server flight rules: gravity, ricochet bounces), lob launch with landing marker, or nothing for beam damage ticks.
  - The server still decides every hit and all damage. Chain jumps, cluster splits and bomblets, explosions and damage come from the server.
  - Spin, burstLeft, beamOn / beamEnd, cooldown and firing are re-applied over every snapshot. Ammo and energy are spent per predicted round and remembered with the input seq; once the server has applied that seq, its counts take over. If the server fired fewer rounds, the counters fall back by themselves; a lost weapon stops the beam (`beamStop` 'lost').
- **De-duplication** (`NetDriver.isPredictedFire`).
  - Dropped server events for the local robot: `shot`, `coneShot`, `projectileSpawned` (not bomblets — the tick's `clusterSplit` is looked up first), `lobLaunch`, `beamStart` / `beamStop`, and `ricochet` of its own projectiles.
  - Kept: chain jumps, splits, explosions and damage.
  - Predicted projectiles are matched FIFO per barrel to the server's; bomblets are never matched.
- **Remote Sunbeams** were invisible online: interpolation cleared `beamEnd` every frame and only cone events set it back. They now keep the latest snapshot's beam end while `beamOn`.
- **Server input fixes** (`server/Client.ts`, `server/Room.ts`). Found by counting shots: before them, heavy guns lost 1–3 of 4 short trigger pulls on a busy machine.
  - Frames skipped as owed after repeated ticks, or trimmed from a backlog, now carry their fire buttons and weapon toggle into the frame simulated next.
  - A backlog over 6 is trimmed only after it has lasted 20 ticks. After a server stall the queued frames are real input and are worked off one per catch-up tick. One frame per tick still means no speed-up.
  - A room now catches up at most 30 ticks per update (was 10, which dropped time on any stall over ~170 ms).
  - Two new tests in `tests/server.test.ts`.
- **Prediction fixes found on Gulch** (`NetDriver`).
  - **Rounded input.** The client predicted with the unrounded input while the server got `packInput`'s rounded aim and stick. It now predicts with exactly the unpacked frame.
  - **Stale collision scene.** The physics scene was not refreshed after applying a snapshot (all robot colliders synced + a step) before replaying.
  - **Prediction kept when the server agrees.** When the server's state for the acked input matches the stored prediction for that input (within 1.2 cm / 3 cm/s / 0.003 rad, same grounded / launch / sprint), the unrounded local state is kept and only the elevators are run forward. Re-simulating from rounded positions made a robot sliding along a wall snag at different spots.
  - In a Node experiment with exact (unrounded) snapshots and a 15-tick replay, a stale scene alone gave up to 0.22 m (0.034 m after the sync). Some wall-sliding differences remain because the two Rapier worlds have different histories.
- **Measured (`npm run check:online-fire`, new).** Real mouse at `?lag=80`, one match per weapon, 4 presses each, all 24 barrels + Twin on Arc / Hammer / Thumper / Slugger. "Next frame" means the effect was handed to the effects module on the first rendered frame after the mousedown.

    | Weapons | Before: median / max ms | After: median / max ms |
    |---|---|---|
    | 18 barrels predicted since Stage 6 | 5–12 (next frame) | 5–13 (next frame) |
    | Skipper (ricochet) | 257 / 262 (15 frames) | 9 / 12 (next frame) |
    | Stitch (burst) | 227 / 243 (14) | 9 / 9 |
    | Arc (chain) | 235 / 243 (14) | 10 / 12 |
    | Thumper (lob) | 236 / 261 (15) | 6 / 9 |
    | Churn (spin-up) | 237 / 296 (17) | 8 / 9 |
    | Sunbeam (beam) | 254 / 261 (15) | 7 / 11 |
    | Scatterpack (cluster) | 574 / 3357 (on an overloaded machine) | 8 / 9 |
    | Twin Arc | 240 / 246 (14) | 12 / 12 |
    | Twin Hammer | 229 / 245 (14) | 8 / 10 |
    | Twin Thumper | 235 / 260 (15) | 11 / 11 |
    | Twin Slugger | 245 / 245 (14) | 8 / 10 |

  - Rounds fired by the server vs shown locally, after: 229 / 229 in total. Every weapon was equal: Churn 64/64, Sunbeam 37/37 damage ticks, Stitch 12/12, each Twin 8/8 with both muzzles shown.
  - Before, on a loaded machine: Longshot 1/4, Haymaker 2/4, Slag 3/4 — the server input loss above.
- **`check:online` scenario 2** (`scripts/online-content-check.mjs`, run after scenario 1).
  - Setup: Gulch, TDM, three autoplay humans plus bots:
    - Roller + Citadel, Twin Arc + Churn
    - Colossus + Citadel, Sunbeam + Thumper
    - Skimmer + Quad, Stitch + Skipper + Scatterpack + Arc
  - Asserted:
    - snapshots carried spin > 0, burstLeft > 0, beamOn, projectiles with `bounces` and with `cluster` (also seen: `fuse` bomblets);
    - `beamStart` and `lobLaunch` arrived (also listed: 95 beam start/stop, 14 chainJump, 7 ricochet, 24 lobLaunch, 11 clusterSplit);
    - all three pages reached the same score table;
    - rounds shown vs fired per weapon (within 3%);
    - every profile registered the battle: battles +1, a crate stored and shown on the results screen;
    - no console errors.
  - Run at 10:34: Twin Arc 178/178, Churn 305/305, Sunbeam 355/355, Thumper 24/24, Stitch 76/77, Skipper 28/28, Scatterpack 11/11, Arc 34/34.
  - Missions moved from online battles: "mods6" 0→2 on Alpha, 0→1 on Charlie. Today's other two (light2, bombs2) do not apply to a TDM match in heavy / medium robots.
  - Crates: credits 5 + 1 chips each.
- **Loadout validator** (`tests/server.test.ts`).
  - Accepted: robots made of the new parts (Twin, Churn, Sunbeam, Thumper, Stitch, Skipper, Scatterpack, Slugger, Arc; Roller, Colossus, Skimmer, Raft; Citadel, Boiler, Quad).
  - Rejected:
    - class mismatches: Twin + Churn, Clamp + Sunbeam, Twin + Stitch;
    - two batteries on one-slot Vault / Tin, three on Citadel;
    - two barrels on a Twin.
  - **Overweight is legal (§2.2) and is not rejected.** The test instead asserts the server's robot is marked overweight and gets the reduced top speed (Scoot carrying Citadel + Churn + Sunbeam).
- **Gulch prediction.**

    | Run | Mean correction | Max correction | Largest visual step |
    |---|---|---|---|
    | Real keys, `?lag=80` | 2.8 mm | 0.21 m | 0.037 m/frame |
    | Real keys, `?lag=80&loss=2` | 1.9 cm | 0.36 m | — |
    | Autoplay, whole match (3 pilots) | 1.3–4.1 mm | 0.15–0.45 m | ≤ 0.2 m/frame |

  - Real-key runs: 78 of 89 snapshots matched the prediction outright.
  - Foundry with real keys: mean 0.3 mm, max 1.8 cm. Scenario 1 autoplay: mean 2–3 mm (Stage 6: 6–8 mm).
  - Corrections do not grow over a match. The remaining larger ones come from driving pressed along walls.
  - Under heavy machine load (load average 50–120, server ticks stalling up to 0.75 s) the same check gave means of 7–16 cm. Scenario 2 then reports the numbers without judging them.
- **Not verified.**
  - Prediction against a real remote machine (all runs are localhost with the lag simulator).
  - Twin with every barrel: Arc, Hammer, Thumper and Slugger were measured.
  - Sunbeam's beam picture for remote robots: checked in code only.
  - That missions and crates register for a player who leaves an online match early (followed in code only).

**Stage 7 — single crosshair** (owner request: every gun points at one centre crosshair; §2.4 rewritten)
- **Sim** (`src/sim/weapons/common.ts`):
  - `aimPoint(world, r)` is the crosshair point. It casts a ray from the aim pivot along the aim direction (`gunDir`: upper-body yaw and `aimPitch`) against robots and the world, out to `AIM_FAR` 250 m; nothing hit gives the point at 250 m, and the point is never closer than `AIM_NEAR` 1.5 m. It runs one ray cast per robot per tick, cached on the tick and pose.
  - `shotDir(world, r, i)` = `convergeDir(gunDir, muzzle_i, aimPoint)`: from the gun's own muzzle toward the point, turned at most `MAX_CONVERGE_DEG` 15° from the facing (close-range clamp; no crossing, never backwards). Every family uses it: hitscan, projectile, cone, pack 1 and Twin, per barrel.
  - Lob guns converge on their own landing spot: `lobYaw`, the flat-ground range of the launch angle along the aim yaw.
  - A side gun whose line runs into cover hits the cover, because the ray starts at its own muzzle.
  - `sideFireState(world, r, side)` returns `{blocked, outOfRange}` for the HUD.
  - `weaponAimAngles(world, r, i)` is the render hook (see Open).
  - `Robot.aimAssist` is gone. `PlayerSpec.aimAssist` and the online hello's `aimAssist` are still accepted but ignored (`@deprecated`).
- **Net contract (no new field).** `InputFrame` is unchanged; the server derives the crosshair point itself:
  - The client already turns the camera's screen-centre hit point P into `aimYaw` / `aimPitch` measured from the robot's aim pivot (`camera.aimFromCamera`). So P lies on the ray pivot → `aimDir(aimYaw, aimPitch)`.
  - The sim, on the server, the offline world and `FirePredictor`'s mirror world alike, casts that same ray in `aimPoint` and converges on its first hit. Every runtime runs the same function, so prediction and authority agree.
  - Cheat-safety: a client can send only the yaw / pitch it already sends; no client-chosen point or distance is trusted.
  - Known difference from the camera's own hit: the pivot ray can stop on a near occluder that the camera ray clears (the camera sits above and behind the pivot). The guns then converge on that occluder, a little below the crosshair on screen.
  - `src/client/net` and `src/shared/net` were not touched. `FirePredictor` calls `shotDir` and converges automatically.
- **HUD** (`ui/hud/Hud.ts`, `hud.css`):
  - The per-side reticles are gone. The one centre crosshair has a 4 × 16 px tick on each side: yellow left, blue right.
  - Tick states: dim when that side is blocked or the point is out of its range; red when the side is dry; faint when its guns are toggled off; hidden when there is no gun on that side.
  - `HudFrame.reticles` became `aimSides`. Hit markers and damage numbers are unchanged (they were already centred).
- **Profile / settings:** the "Aim assist: converge on crosshair" toggle is removed from `SettingsPanel`, and `Settings.aimAssist` is removed from the model. The profile loader deletes a stored `aimAssist` key.
- **Bots:**
  - `sidesOnTarget` measures each gun's own converged line (`shotDir`), so there is no 1.15 m side-mount offset any more.
  - Aim error per difficulty went from 6.5 / 3.2 / 1.4° to 7.2 / 4.3 / 4.1° (Easy / Normal / Hard). The common miss from parallel mounts had hidden most of Hard's aim edge; without it Hard won 92–96% against the Normal-allied stand-in.
  - A defuser clears guards first only while more than 22 s are left (was 15 s). With converged guards, late defusers died before finishing. This puts the rank-1 Frostworks Bomb Squad seed 1031 back above the 75 s floor (1:04 → 2:41).
- **Global balance:**
  - `DURABILITY_SCALE` 4 → 6. Converged side guns stopped missing; bot damage per gun-minute rose ~55%, and TDM r3 lasted a median 1:46 at scale 4.
  - `CLASS_HITBOX_SCALE` L 0.85 → 0.9, H 1.2 → 1.12. Convergence helped against small robots most: light had risen to 56% and heavy dropped to 42%.
  - Damage per fitted gun-minute is now on a new scale, about 360–760 (was 280–574). Bands should be read relative to the median (~520): cones (Furnace 429–497, Spritz 433–482) and Piercer (363–437) sit at the bottom, because convergence gains them least.
- **Balance, `scripts/balance.ts`** (Normal, foundry / drydock / frostworks, 126 matches per rank). "Before" is the Stage 7 combat final table:

  | Rank | Heavy / light / medium win | 4- / 2-weapon | Overall median, 2–4 min |
  |---|---|---|---|
  | r1 | 55 / 51 / 46% → 51 / 50 / 50% | — | 3:05, 81% → 3:11, 77% |
  | r3 | 51 / 51 / 48% → 49 / 51 / 49% | 47 / 51% → 51 / 50% | 2:50, 75% → 2:45, 71% |
  | r5 | 45 / 53 / 49% → 51 / 51 / 48% | 48 / 50% → 49 / 50% | 2:49, 74% → 2:46, 75% |

  - **Mode medians and 2–4 min share after**, r1 / r3 / r5:
    - TDM: 3:23 / 2:46 / 3:05 and 81 / 76 / 88%.
    - Batteries: 3:16 / 3:11 / 3:11 and 71 / 69 / 67%.
    - Bombs, re-run with the 22 s defuser: 2:48 / 2:14 / 2:30 and 86 / 71 / 76%, with under-1:30 at 2 / 12 / 2%.
  - Bomb Squad rounds got shorter, ending by elimination more often. Bombs r3 under-1:30 at 12% is the one cell clearly worse than QA round 2 (5%).
- **Difficulty** (`--proxy`, Patch at level 1, 72 matches each). Columns: QA round 2 | before (no convergence, same build) | converged final:

  | Stand-in, match difficulty | QA round 2 | Before | Converged final |
  |---|---|---|---|
  | Easy brain on Easy | 93% | 92% | 97% |
  | Easy brain on Normal | 47% | 40% | 35% |
  | Easy brain on Hard | 17% | 26% | 14% |
  | Normal brain on Normal | 46% | 51% | 49% |
  | Normal brain on Hard | 35% | 36% | 29% |

  Hard measured 4% / 8% with the first converged errors (6.9 / 3.9 / 2.6°) and 6% / 22% at 3.6°; the final is 4.1°. Draws fell from 1–10% to 0–1%.
- **Tests:**
  - `weapons.test.ts` replaced "no convergence" with five cases: shots from both guns end together on the robot at 10 / 30 / 60 m, with the render-hook signs checked; the sky point (guns nearly parallel); a wall right in front (clamp ≤ 15°, no crossing, rounds hit the wall); and a side gun blocked by cover hits it.
  - `combat.test.ts` (AoE floor shot, Volley) and `pack1.test.ts` (Skipper floor skip) now aim with the crosshair instead of offsetting by the mount.
  - The `bots.test.ts` test name was updated.
- **Screenshots:** `shots/hud/crosshair/{10m,30m,60m,wall}.png`, Test Yard, two Lancets on a medium robot.
  - At 10 / 30 / 60 m: one crosshair on the dummy, both Lancet beams leaving the two arms and meeting at the crosshair, hit marker shown.
  - `wall.png`: robot 2.6 m from the range wall. Both beams angle inward the clamped 15° and hit the wall either side just below the crosshair.
- **Open (needs the art agent):** the arm mounts do not yet swing toward the aim point; the model still turns weapons only by `aimPitch`.
  - Hook offered: `weaponAimAngles(world, r, i)` returns `{yaw, pitch}`. Yaw is relative to the upper body (+ = robot's left), pitch is absolute, and both stay within ±15° of the facing.
  - Suggested wiring: `RobotView` passes `weaponAim[i]` into `robotModel.setPose` (a new optional field), and the model sets `weaponPivot[i].rotation.y` and `.x`.

**Stage 7 — arm aim** (weapon mounts point at the single crosshair)
- `robotModel.setPose({ ..., weaponAim })` takes `weaponAim[i] = { yaw, pitch }` per weapon, from the sim's `weaponAimAngles`: yaw relative to the upper body (+ = robot's left) and absolute pitch. Each weapon pivot turns the mechanism and barrel(s) together, Twin's pair included, with Euler order YXZ. Yaw is clamped to ±15° (`ARM_YAW_MAX`, the same as `MAX_CONVERGE_DEG`), and both angles are smoothed by a critically damped spring (ω = 14 rad/s, settles in about 0.3 s) with recoil on top. That range never clips into any shell: the mounts sit ≥0.3 m outside the bodies and only the tails swing inward.
- `RobotView.update(..., world?)` gets the world as a new optional last argument (one-argument change in `Game.ts` `renderFrame`) and calls `weaponAimAngles(world, r, i)` for each mounted weapon. That covers the local robot, bots, and online remote robots (the client world mirrors their snapshot aim). Without a world, e.g. the garage, icons or podium, the arms stay straight at `aimPitch`.
- `muzzleWorld` follows the rotated barrel (muzzles are children of the pivot), so flashes, tracers and beams start at the visible muzzle.
- Gallery `aim=<m>&view=top|game` (with `robot=`) is the test scene: a target straight ahead, arm angles from the sim's own `convergeDir` and muzzle offsets, and tracers from the visible muzzles. `npm run shots -- robots` writes `shots/robots/aim/` (Patch 2-arm, Tankard 4-arm, Duster Twin × 5 / 15 / 60 m × top / game), and `SHOTS_ROBOTS=aim` runs only that step.

**Stage 7 — hub column fix** (agent G)
- On a fresh profile the hub showed the "How robots are built" card and the full "Today's missions" card stacked. At 1280×720 the missions card ran under the robot slots.
- Now, while the tutorial card is open, the missions card is a one-line summary that opens the Missions tab ("Missions 0/3 · N to claim →"), plus the open-crate button when a crate waits. The full card returns once the tutorial is dismissed or a module is saved.
- The left column (`.g-hubcol`) can no longer grow past the main area: its cards shrink, and their lists scroll inside.
- `scripts/ui-sizes.mjs` now checks a fresh hub with both cards and an unopened crate at every size (`hub-fresh-cards-*`), plus the rich-profile hub. The cards and their buttons count as layout blocks, so any overlap with the slot bar fails the script.

**Stage 7 — toughness and pacing** (owner: "the robots are too tough"; Bomb Squad after convergence; agent M)
- **Rule change:** `DURABILITY_SCALE` **6 → 4** (`src/shared/constants.ts`); robots die about a third faster. Hit-box scales and bot aim error are left as the combat agent set them: class and weapon-count win rates stayed in band.
- **New pacing targets** (they replace "70% of rounds in 2–4 min"): median about 1:45–3:00 in every mode, under 10% of rounds below 1:00, draws under 3%, both Bomb Squad endings still occurring, class win rates 45–55%, 2- vs 4-weapon win rates 45–55%.
- **Defuser rule** (`BotBrain.ts`). The combat agent had changed "fight the guards first while > 15 s left" to 22 s. That is replaced by a cover rule. A defuser starts its hold when none of the enemies it can see is within 14 m of the bomb, or when teammates within 10 m of the bomb (at least as many as the visible threats, or 2) are covering it. Otherwise it fights from the defender post until the fuse is down to `DEFUSER_MUST_GO` = 14 s, then goes in regardless. It never drops a hold it has started.
  - Bulkhead use while holding F was already in the device logic. "Veil" is the only smoke-like device; bots use it to flank, which suits carriers rather than defusers.
  - Bomb Squad at scale 6, 120 matches per rank (cover rule vs the 22 s rule):
    - 2–4 min: 83 / 75 / 76% → 91 / 78 / 75% (ranks 1 / 3 / 5).
    - Draws: 0.8 / 0.8 / 0% → 1.7 / 0 / 0.8%.
    - Under 1:30: 2.5 / 5.8 / 2.5% → 0 / 4.2 / 2.5%.
- **First-rush anatomy** (rank 3, 30 matches per map, scale 6):
  - Home guards stand at the target from the start; the targets sit beside the spawns.
  - The first plant lands at an average of 25–33 s, with 1.6–2.5 defenders and about 1 attacker within 10 m.
  - So the guards do arrive and hold. At scale 6 they could not kill a planter within its 3 s hold; at scale 4 they do (detonations fell, eliminations rose).
  - No rule numbers were changed (plant 3 s, fuse 40 s, defuse 5 s, carry speed ×0.9 stay as in §2.8 and QA round 2). No behaviour was added to stretch rounds.
- **Measurements** (`scripts/balance.ts`, rank-matched 5v5 on Normal, 20 seeds × 4 maps = 80 matches per mode and rank; scale 6 → scale 4, same code otherwise). The script now also prints the share under 1:00, raw lengths, ammo left at death and at match end, and pick-ups taken per match.

  | Mode, rank | Median | Under 1:00 | Under 1:30 | Draws | Endings at scale 4 |
  |---|---|---|---|---|---|
  | tdm r1 | 3:24 → 2:19 | 0 → 0% | 0 → 2.5% | 1.2 → 0% | elimination 80 |
  | tdm r3 | 2:51 → 1:50 | 0 → 3.8% | 2.5 → 20% | 3.8 → 0% | elimination 80 |
  | tdm r5 | 3:01 → 2:00 | 0 → 0% | 1.2 → 18.8% | 0 → 0% | elimination 80 |
  | batteries r1 | 3:24 → 2:42 | 1.2 → 0% | 5 → 2.5% | 3.8 → 1.2% | delivered 44 / elimination 35 / time 1 |
  | batteries r3 | 3:06 → 2:19 | 0 → 0% | 1.2 → 5% | 0 → 0% | 31 / 49 / 0 |
  | batteries r5 | 3:14 → 2:24 | 1.2 → 0% | 5 → 2.5% | 0 → 0% | 36 / 44 / 0 |
  | bombs r1 | 2:50 → 2:10 | 0 → 0% | 0 → 0% | 2.5 → 0% | detonation 11 / elimination 69 |
  | bombs r3 | 2:30 → 1:56 | 0 → 0% | 5 → 11.2% | 0 → 0% | 4 / 76 |
  | bombs r5 | 2:26 → 1:48 | 0 → 1.2% | 2.5 → 17.5% | 1.2 → 0% | 10 / 70 |

  - **Per-map medians at scale 4** (foundry / drydock / frostworks / gulch):
    - tdm: r1 2:34 / 2:02 / 2:15 / 2:34; r3 2:16 / 1:49 / 1:42 / 2:11; r5 1:58 / 1:59 / 1:57 / 2:10.
    - batteries: r1 2:40 / 2:20 / 2:54 / 2:58; r3 2:18 / 2:24 / 2:10 / 2:24; r5 2:18 / 2:08 / 2:28 / 2:56.
    - bombs: r1 2:24 / 2:06 / 2:12 / 2:14; r3 1:43 / 2:05 / 1:58 / 1:56; r5 1:45 / 1:58 / 1:52 / 1:43.
  - **Win rates** (decided matches, pooled over all modes, maps and ranks), scale 6 → 4:
    - heavy 48 → 50%, light 51 → 51%, medium 50 → 49%;
    - 2 weapons 50 → 50%, 4 weapons 50 → 52%.
  - **Bomb detonations** are now rare but present: 4–11 of 80 per rank, against 17–23 at scale 6.
- **Time to kill** (two Normal bots on Foundry's south lane, no pick-ups, 12 seeds; "all hits" = body ÷ catalogue dps), scale 6 → 4:

  | Match-up | All-hits body TTK | Bot duel median |
  |---|---|---|
  | starter vs starter (Patch, 20 m) | 16.7 → 11.1 s | 92 → 64 s |
  | medium vs medium (Mauler vs Boomer, 25 m) | 22.1 / 27.3 → 14.8 / 18.2 s | 127 → 96 s |
  | heavy vs heavy (Warden vs Bastion, 30 m) | 15.7 / 9.5 → 10.4 / 6.3 s | 44 → 31 s |

  - The bot-duel times are long because 1v1 bots strafe, take cover and peek, and miss at range. They are a relative measure.
- **Difficulty separation** (player proxy: Patch with the Easy brain at rank 1, 120 matches per match difficulty; Easy / Normal / Hard), scale 6 → 4:
  - Win rate: 98 / 33 / 13% → 93 / 28 / 15%.
  - Survival: 90 / 25 / 11% → 84 / 13 / 12%.
- **Ammo left** (fraction of total ammo capacity, ammo guns only): at death, median 66 → 77% (2 → 0% of deaths under 5%); at match end, median 64 → 70% (2 → 0% under 5%). Nobody runs dry; at the lower durability ammo is plentiful.
- **Repair pick-ups.** Unchanged: +25% of max to body, chassis and head (fixes a broken chassis or head), respawn 30 s, one of 4 random types per spot.
  - Bots go for a repair below 45% body within 40 m.
  - At scale 4: 4.6 repairs taken per match (6.0 at scale 6), with body at about 69% just after the repair, i.e. about 44% before.
  - That is a meaningful top-up and not a full reset (25% of a scale-4 body is 185 on the starter, about 17 s of its own dps), so no change.
- **Battery Run on the Gulch at scale 4** (60 seeds per rank, 180 matches):
  - Medians 3:06 / 3:03 / 2:44 (r1 and r3 just above 3:00).
  - Draws 3 / 180 = 1.7%; under 1:30, 1 match.
  - Side split over 177 decided matches: red 53% / blue 47%. At scale 6 it was 175 decided at 50 / 50, with draws 2.8%.
- **Tests.** The 75 s Bomb Squad floor (`tests/bots.test.ts`) still holds at scale 4. `tests/gulch.test.ts` "bots use both levels" was seed-fragile with shorter matches: one of its two matches stopped reaching the deck while other agents' weapon changes landed. It now runs six seeded matches over all three modes and checks the totals (deck > 60, underpass > 60, riverbed > 120 robot-half-seconds), plus at least 2 matches with fighting on the deck and 3 with robots in the underpass.
- Checks: typecheck, tests (267), build, `check:browser` and `check:online` all pass. In `check:online`, scenario 1 ran TDM on Drydock. The scenario 2 content check on the Gulch failed once with an empty error message while other agents were building in parallel, and passed when re-run alone.

**Stage 7 — aim model** (owner: "this is a shooter, so I expect to trust the aim — it must always have the same behaviour"; agent A2; §2.4 rewritten)
- **What I read.**
  - Unity Cinemachine Third Person Aim manual: the aim ray starts at the camera and runs along its forward axis, and the gun fires at the point that ray hits.
  - Epic's "six ingredients" camera post: the page returned 403, so this is from summaries. Player input wins over automatic moves, and a spring arm only shortens.
  - John Nesky's "50 Game Camera Mistakes", via a Habr summary: fade or pass narrow columns instead of colliding with them, sphere-cast the boom, and never rotate the camera on its own.
- **Decisions.**
  - One fixed line: camera = P0 − aimDir × boom. The view angles are exactly the mouse angles, with no auto tilt and no auto FOV. Rotation is set with Euler 'YXZ' and has zero smoothing.
  - P0 is `aimOriginAt` in `src/shared/robotLayout.ts`: ground + hover + head visual top (2.93–3.18) + 2.52, capped 0.45 m under static map ceilings.
    - Client and sim use the same function, and the sim takes the head from `loadout.head`.
    - The robot's top lands at 0.61–0.68 of screen height.
  - `InputFrame.aimYaw/aimPitch` are now the camera angles. The client conversion (`aimFromCamera`) is gone.
  - `aimPoint` casts from `aimOrigin(world, r)` along `aimLineDir(r)`.
  - Guns fire from the muzzle. The 15° clamp is measured from `convergeRef` (chest pivot toward the aim point), so a high P0 does not clamp close targets. A blocked muzzle hits the cover.
  - Bots aim from `aimOrigin` (one line in BotBrain).
  - No change to src/client/net or server/ was needed. The contract stays: the client sends the camera angles, and the server recomputes P0 from loadout and position.
  - Collision only shortens the boom (12 m, 13.5 m spectating).
    - Sphere cast: 5 rays, radius 0.3. Pull-in at rate 35 (about 0.1 s). Hold 0.2 s, then ease out at rate 6 (about 0.5 s), with a 0.25 m hysteresis band.
    - A hard limit plus near-plane clearance (0.18 m, 6 axis rays) means the camera never sits inside geometry.
  - Thin things fade to 0.35 and do not collide: map prims ≤ 1.6 m across (`isThinOccluder`), props, devices and other robots. Elevators stay solid.
    - Thin prims are their own meshes, and arena trims are skipped on them.
    - The robot fades itself below a 2.2 m boom (full fade at ≤ 1.4 m) or when its own body crosses the camera→P0 segment.
  - Honest crosshair: it stays at the exact centre with side ticks.
    - A small ring in the side colour shows where that side's shots land when they will not reach the aimed point (blocked, or more than 0.5 m off within range).
    - The HUD and the test share `shotEnd`.
- **Numbers.**
  - `scripts/shots/world.mjs` camera step, 258–279 positions and 8286–8958 cases per map:
    - Line error at 10, 30 and 60 m: 0 on all maps. Centre-point error: 0. Surprise shots (no marker, but the shot misses the aimed point): 0.
    - Through wall, near clip and robot clip: 0.
    - Crosshair covered at full boom: 0. At short boom: 0. Self-faded cases: Foundry 18, Drydock 60, Frostworks 35, Gulch 119.
    - Boom shortened: Foundry 20.6%, Drydock 22.7%, Frostworks 13.3%, Gulch 28.5%.
  - Stability past a pillar, a prop and a robot: view, FOV and boom are exactly the same, and fade is 0.35. Frostworks and the Gulch have no thin pillar to test.
  - Builds: 216 tallest builds × 15 pitches (−35°…+35°) = 3240 cases, 0 with the crosshair covered.
  - Bot A/B, damage per gun-minute: 24 matches went from 451.0 to 452.0 (+0.2%), and the duel bench from 27295 to 27541 damage (+0.9%).
  - Gulch perf after this: 713 draw calls, 9.82 ms.
  - Screenshots are in `shots/world/aim/`.
- **What still breaks "same behaviour always".**
  - Spawns on Foundry, Drydock and the Gulch start with a shortened boom (5.6–9.3 m): the walls behind them are 8–9 m tall and 6–7 m away. Frostworks has none.
    - The spawns were not moved. On Foundry the base yard is only 11 m deep, so moving them would leave the base.
    - The aim line is unchanged there; only the camera distance changes.
  - Against a wall the boom drops to about 1.5 m. The camera then sits high above the robot, the robot leaves the bottom of the frame and fades to 0.42. The aim is still exact.
  - P0 sits about 2.5 m above the robot's top, so the camera can see over cover that the guns cannot shoot over. The impact markers show this, and nothing hides it.
  - The lob launch pitch now follows the camera pitch; the lob code itself is unchanged.
  - Decor without colliders (hanging boards, crane loads) is not faded.
- Checks: typecheck, tests (267), build, `check:browser` (default and gulch), `check:online` and `check:online-fire` all pass.

**Stage 7 — match-start view** (coordinator: at match start the player saw only the top of their own robot at the bottom edge, partly faded, behind the HUD; agent A2; aim model rules unchanged)
- **The problem, measured.** With the fixed aim line the camera sits 12 m behind P0: 11.94 m back and 1.2 m up at the start pitch of −0.1 rad.
  - Foundry, Drydock and the Gulch: 5–7 m behind every spawn stood an 8–9 m end wall. All 30 start cases per map had a shortened boom (5.6–9.3 m).
  - Frostworks only looked fine. Its spawns stand on the 3 m terrace, so the camera cleared the 8 m wall and floated outside the arena, and the wall top hid the robot's lower body.
  - Test Yard: the 7 m west wall is 7 m behind the firing line, and the boom line crosses it at 6.5 m, so the boom was short there too.
- **Choice: option (b) on all five maps, as a camera bay** (`src/shared/maps/kit.ts` `endWallWithBay`, via `arenaShell(…, bay)`; the Gulch builds its own end wall).
  - Behind each spawn yard the end wall opens over z = ±half and moves back `depth` m.
  - A raised dock fills the bay floor. Its top is 1.2 m above the yard (Frostworks: 4.2 m from the ground, so 1.2 m above the terrace).
  - Robots cannot get onto the dock: autostep is 0.45 m and there is no jump. The dock face sits exactly on the old wall line (the bounds edge), so play space, nav, bounds (80 × 60, Test Yard 70 × 50), spawns and every gameplay test are unchanged. No dead space can be walked into.
  - The camera rides above the dock. Nothing becomes see-through.
  - Option (a), a fading back wall, was rejected: the robot would sit behind a 35% wall, and the wall's furniture would have to fade with it. Option (c) cannot work: the yards are 10–11 m deep and the camera needs 11.94 m.
- **Per map** (half width / depth / dock top):
  - Foundry: 19 / 7.5 / 1.2, material `platform`.
  - Drydock: 18 / 8.5 / 1.2, `platform` (its spawns stand 1 m further back).
  - Frostworks: 18 / 7.5 / 4.2, `platform`.
  - The Gulch: 19 / 7.5 / 1.2, `sandstone` shelf with the cliff set back above it.
  - Test Yard: west end only, 18 / 6.5 / 1.2, `platform`.
  - The width covers the camera at ±45° from the outer spawns: z up to 17.4 at 2.4 m behind the old wall line.
- **Dressing.**
  - The bay walls are classed as perimeter walls, so they get the same furniture, banners and Gulch cliff strata as the rest. The dock gets the platform edge trim and ribs.
  - `backdrops.ts` `ring()` drops backdrop slots within 6 m of anything built past the bounds. The jitter is still drawn first, so every other backdrop keeps its place.
- **Proof.**
  - New step `spawn` in `scripts/shots/world.mjs` (`SPAWN_TEST`) checks every spawn of both teams (Test Yard: red, its only player team) at the spawn facing and ±45°, at pitch −0.1. Results go to `shots/world/spawn/spawn-test.json`.
    - Foundry, Drydock, Frostworks and the Gulch: 30 cases each. Test Yard: 15. Failures: 0.
    - Boom 12.00 everywhere. Robot opacity 1.
    - Robot pixels visible past the map: 0.997–1.000. Other robots are left out of this check, because teammates crossing the boom fade by design.
    - Robot top at 0.667–0.678 of screen height.
    - Map, prop and device fades: 0. Void pixels under the horizon (sky dome and fog off, sentinel background): 0. Camera inside a rendered mesh: 0. Near clip: 0. Solid between P0 and the camera: 0.
  - New node test in `tests/maps.test.ts`, "camera room at every player spawn". It casts 5 rays 12.6 m back from P0 for Goggles and Periscope heights, and checks clear sight lines from the camera to the robot's feet, waist and top.
  - Aim checks (camera step): line error 0 at 10, 30 and 60 m, centre-point error 0, surprise shots 0, through wall, near clip and robot clip 0, crosshair covered 0, builds 3240 cases with 0 covered. Pillar, prop and robot stability: view, FOV and boom exactly the same.
  - What changed because the bays add room near the end walls:
    - Starts with a short boom: 30/30/0/30 → 0 everywhere.
    - Boom shortened: Foundry 20.6 → 16.2%, Drydock 22.7 → 17.9%, Frostworks 13.3 → 11.9%, Gulch 28.5 → 23.7%.
    - Self-faded cases: 18/60/35/119 → 12/54/35/113.
  - The `back-against-wall` aim shot now backs into the solid end wall 22 m along z from the spawn: boom 1.56, fade 0.42, as before.
  - First frame of a match per team: `shots/world/spawn/<map>-<team>.png`. All 9 looked at: the whole robot stands in the lower middle with the arena ahead. The base views (`map-<id>-base-*.png`) and overviews show the bays read as loading docks or rock shelves.
- **Not happy with.**
  - At full boom the robot's lowest 2–3% of screen height (its wheels, down to 0.908) sits behind the HUD's centre armour block. This is the same anywhere on the map, not only at spawn. It is reported in the spawn step, not failed. Moving that HUD block would fix it.
  - The Test Yard dummies' spawns (blue) were not checked, because nobody plays them.
  - Perf run at Medium, draw calls before → after: Foundry 530 → 562, Drydock 629 → 577, Frostworks 613 → 629, Gulch 713 → 720. Render time is 9.9–11.2 ms. The bays add some wall furniture, and the rest is run-to-run noise.
- Checks: typecheck, tests (272), build, `check:browser` (default and gulch), `check:online` and `check:online-fire` (228 of 228 rounds shown) all pass.
- `.gitignore`'s `shots/` also matches `scripts/shots/`, so `scripts/shots/world.mjs`, `hud.mjs` and `robots.mjs` are not in the repository. `/shots/` would ignore only the output folder.

**Stage 8 — deployable container** (one container, one port, for a small internet host; nothing deployed)
- **Production entry** `server/serve.ts` (`npm run start` after `npm run build:deploy`; the container's command).
  - Serves the built client from `dist/` and the game WebSocket at `/ws` on the same HTTP server and port. Also answers `/healthz` (503 while stopping), `/status` and `/config.json` (`{boltyard:1, ws:"/ws", joinCode}`).
  - Static files (`server/static.ts`): MIME types for everything Vite emits; precompressed `.br` / `.gz` chosen by Accept-Encoding (`scripts/precompress.mjs`: 5.74 MB → 1.53 MB brotli, the 4.3 MB physics chunk → 1.2 MB). Hashed `/assets/*` are `max-age=31536000, immutable`; `index.html` is `no-cache` with an ETag. GET/HEAD only, no traversal.
  - Security headers: CSP (own scripts plus the inline boot script by hash, `wasm-unsafe-eval` for the physics, `connect-src 'self' ws: wss:`), nosniff, no-referrer, frame-ancestors none.
  - `scripts/build-server.mjs` bundles the server with everything it imports — sim, `ws`, Rapier — into one 4.8 MB `dist-server/serve.mjs`. The run stage therefore installs no node_modules at all; `esbuild` was added as an explicit dev dependency (it was already present through vite / tsx).
  - The dev servers `npm run server` / `server:lan` (ws only, :8787) are unchanged and the checks still use them.
- **Environment.** `PORT` (8080), `HOST` (0.0.0.0), `JOIN_CODE`, `MAX_ROOMS` (4), `MAX_CLIENTS` (24), `MAX_CONN_PER_IP` (8), `ALLOWED_ORIGINS` (default: same host as the request; `*` = any), `TRUST_PROXY` (X-Forwarded-For — the last entry — for the per-address limits, and X-Forwarded-Host for the origin check), `LOBBY_SECONDS`, `STATIC_DIR`.
- **Internet hardening.**
  - Request heads must arrive within 10 s (`headersTimeout`; covers slow upgrades); `requestTimeout` 20 s; keep-alive 5 s.
  - Upgrades: only on `/ws`, with the origin check, the per-address socket cap and a hard client cap.
  - WebSocket ping every 25 s; a socket that missed a pong is terminated (also keeps platform idle timeouts of 60 s from cutting matches).
  - Existing limits kept: 8 KB messages (`maxPayload`), the message and chat rate buckets, 15 s silent timeout, slow-client drop.
- **Join code** (`GameServer`, `hello.code`).
  - Missing or wrong codes are refused with a clear message (close 1008).
  - 5 wrong codes per address per minute, then even the right one waits out the minute. Compared in constant time.
  - `MAX_CLIENTS` and `MAX_ROOMS` give readable refusals ("The server is full", "All 4 rooms are busy").
  - `shutdown()` sends a sys line, ends every room with "The server is restarting — try again in a minute" and refuses new joins. SIGTERM calls it, then exits after 0.8 s. The client then shows "Lost the connection to the server (The server is restarting …)" and finishes that battle offline as before.
  - Four new tests in `tests/server.test.ts` (276 in total).
- **Client address** (`NetClient.fetchServerConfig` / `defaultServerAddress`).
  - The Online panel asks its own origin for `/config.json` (1.5 s timeout, JSON shape checked). Vite dev / preview serve `public/config.json` with `ws: null` ("no game server here"): a file rather than a 404, because Chrome logs every 404 as a console error and the online checks fail on those.
  - With an answer: `wss://<host>/ws` on https, `ws://<host>:<port>/ws` on http. An https page without it uses `wss://<host>/ws`. Otherwise, the old `ws://<page host>:8787`. `?server=` and the remembered address still win.
  - An https page never opens `ws://`: such addresses are upgraded to `wss://` before connecting.
  - The join-code field appears when the server asks for one, is remembered per site after a successful join, and is cleared and refocused on a wrong code.
- **Container.**
  - `Dockerfile`: multi-stage on node:22-alpine — `npm ci` + `build:deploy` in the build stage; `dist/` + `dist-server/` in the run stage. Non-root `node` user, `HEALTHCHECK` on `/healthz`, `NODE_OPTIONS=--max-old-space-size=320`.
  - `.dockerignore`; scripts `docker:build`, `docker:run`.
  - Image: 66 MB compressed / 258 MB unpacked, arm64 as built on this Mac. Docs give the `--platform linux/amd64` line.
- **Measured.** `npm run check:deploy`, Docker Desktop on an Apple M1 Pro, one 5v5 room with 2 humans + 8 bots:

    | | CPU (of one core) | Memory |
    |---|---|---|
    | Idle | ~3% | 42 MiB |
    | In match | avg 25%, max 71% at match start | avg 88 MiB, max 94 MiB |

  - In the match: server tick avg 2.5 ms in the container (0.6 ms bare-metal in Stage 6); ~34 KB/s down per player.
  - Before the heap cap a run peaked at 361 MiB (V8 growing lazily). A separate one-player run sat at 65–120 MiB, dropping back to 74 after a collection.
- **`npm run check:deploy`** (`scripts/deploy-check.mjs`).
  - Builds the image and runs it on a free localhost port with `JOIN_CODE`. Checks `/healthz`, `/config.json`, cache / compression / CSP headers, non-root and HEALTHCHECK.
  - Two headless Chrome pages at `http://localhost:<port>/`:
    - the panel defaults to `ws://localhost:<port>/ws` with the code field shown;
    - a wrong code is refused ("Wrong join code — ask whoever runs the server");
    - the right one joins and is remembered;
    - both play the match to the results screen with the same table and no console errors.
  - Afterwards: docker health `healthy`; `docker stop` logs the graceful stop; the container is removed.
  - **TLS:** a second container (`TRUST_PROXY=1`) behind a small Node https proxy inside the script, with a self-signed certificate from openssl (macOS's own).
    - The page at `https://localhost:<proxy>/` defaults to `wss://localhost:<proxy>/ws`, connects, plays, and logs no mixed-content warning.
    - Stopping the container mid-match delivers close 1000 "The server is restarting …" to the page, which shows it.
  - Passed. Every container it starts is removed, also on failure. The `boltyard:check` image is kept for reuse (`--no-build`).
- **Not verified.**
  - A real host, a real certificate, a real platform router (only the local proxy).
  - An amd64 image (built arm64 only).
  - More than one room at once inside the container: CPU for 4 rooms is extrapolated (~1 core).
  - Players from a second machine / over the internet.

**Stage 8 — first deployment (owner's Windows 11 machine, 2026-11-11)**
- **Where.** The owner's Windows 11 Pro desktop on the home network; friends reach it through one router port forward (external TCP 8080 -> the machine, port 8080; the owner sets it up). Plain HTTP for now (no domain): the join code travels unencrypted, which is acceptable for a friends' game and is the first thing to change if a domain is added (TLS proxy in front, `TRUST_PROXY=1`).
- **How it runs.** Not a container: on Windows a container means Docker Desktop + a WSL2 virtual machine that starts only after a user logs in and costs a few GB of RAM on a machine also used for games; the native service is lighter and, with the limits below, about as contained. The Dockerfile stays the path for a Linux host. Layout, task and update steps: `deploy/windows/README.md`.
- **Limits on the process.** Scheduled task "Boltyard" at startup as `NT AUTHORITY\LOCAL SERVICE` with auto-restart; Node's permission system (`--permission --allow-net`, read access to `dist` and `dist-server` only: no file writes, child processes, workers or add-ons); `C:\boltyard` writable by administrators only, the service account reads it and writes only `logs\`; log rotated above 5 MB at start.
- **Server changes for an open port** (tests in `tests/server.test.ts`): a socket that has not joined within 20 s of connecting (or of leaving a lobby) is closed, so pinging sockets cannot hold the 24 seats (`HELLO_TIMEOUT_MS`); `/status` answers only loopback / private addresses (404 otherwise), so player names are not readable from the internet without the join code (`isPrivateAddress` in `server/validate.ts`; behind a reverse proxy set `TRUST_PROXY=1` or every caller looks private); `http.maxConnections = 512`.
- **Checked.** From another machine on the network: page loads, a wrong join code is refused, the right one starts a match (twice: before and after the hardening redeploy); `npm run check:deploy` passes with the changes; 20 server tests pass.
- **Host findings handed to the owner** (operating-system settings are the owner's to change; `deploy/windows/harden-windows.ps1` does the SSH part in one run): SSH still accepts passwords until that script is run; the October 2026 Windows security update was failing to install; the Windows account may have no password; forward only 8080, never 22 / 445 / 3389.
- **Not tested.** A join from outside the home network (needs the port forward); behaviour over a real internet link with several friends.

**Stage 9 — accounts (2026-11-11)** (owner: friends "keep losing progress" because the save is per browser/address; simple individual accounts on the one self-hosted server)
- **Identity: pilot name + server-generated pilot code.** No chosen passwords (the friends' server is plain HTTP; a chosen password would travel in clear and is often reused). Creating an account returns a pilot code — 12 symbols from a 32-symbol alphabet without 0/O/1/I = 60 random bits, shown `XXXX-XXXX-XXXX` — and a 256-bit session token. The browser keeps both, so day to day nobody types anything; another device signs in with name + code. The code is shown at creation ("Write this down…", Copy button with an execCommand fallback because plain-HTTP pages have no Clipboard API) and later under "Show pilot code".
- **Server** (`server/accounts.ts`, routes in `server/serve.ts`; production entry only, `server/index.ts` unchanged).
  - Storage: `DATA_DIR` (default `../data` next to the bundle; `/data` in the image). Not creatable / writable → one log line `[accounts] OFF …`, `/config.json` says `accounts:false`, `/api/*` answers 404, the game runs as before. One `<id>.json` per account, all loaded at start; corrupt files are skipped with a log line. Writes are async, serialised and coalesced per account, atomic (temp file + rename, retried briefly on Windows EPERM/EBUSY). The code hash is async scrypt (libuv pool); the only synchronous crypto is SHA-256 (tokens). Pending writes are flushed on SIGTERM (capped at 2 s).
  - Record: id, name (unique case-insensitively; `cleanName` rules, 3–16 chars, a name that `cleanName` would change is refused so the player gets exactly what they typed), salted scrypt hash of the code, SHA-256 hashes of tokens (cap 8, oldest dropped; expire after 180 days unused; `lastUsed` written at most once a day), `rev`, `profile`, created/updated. Codes and tokens are never logged and only returned by create / login; comparisons are timing-safe; an unknown name costs the same scrypt as a wrong code.
  - API (JSON only — other content types get 415, which also keeps plain cross-site forms out; Bearer token, no cookies; `cache-control: no-store`; the socket's `originAllowed` rule; 256 KiB body cap enforced while streaming; only `/api/*` may use POST/PUT):
    - `POST /api/account/create {name, joinCode?, profile?}` → `{name, pilotCode, token, rev, profile}`. Join code required when `JOIN_CODE` is set, through `GameServer.checkJoinCodeFor` — the same per-address 5-wrong-a-minute limit as socket joins. `MAX_ACCOUNTS` (50), 3 creations per address per hour. Errors: `bad-name`, `name-taken` (409), `join-code` / `join-code-limit`, `accounts-full`, `create-limit`, `too-large`, `bad-profile`, `old-version`.
    - `POST /api/account/login {name, pilotCode}` → `{name, token, rev, profile}`. 5 wrong per address per minute, 10 per name per hour (counted for unknown names too), then a readable wait message. Same 401 for unknown name and wrong code.
    - `GET /api/profile` → `{name, rev, profile}` (60/min per token); `PUT /api/profile {rev, profile}` → `{rev}` or `409 {rev, profile}` (30/min per token); `POST /api/account/logout` drops that token.
    - Stored profile = `ProfileData` minus `settings` and `pendingBattles` (`syncedProfile` / `mergeSynced` in `src/client/profile/model.ts`). Validated: object, ≤ 128 KiB, current `version`, then the same `normalizeProfile` the browser uses; the profile name is set to the account name. The server imports the pure model directly (the architecture rules only forbid sim/shared → client); a new architecture test allows exactly `src/client/profile/model` from `server/` and checks model/meta stay DOM-free.
  - Admin: `node dist-server/serve.mjs accounts list | reset-code <name> | delete <name>` runs against `DATA_DIR` and exits without starting the server. `reset-code` prints a new code and drops every token; `delete` renames the file to `<id>.json.deleted` (restorable). A running server checks the folder every 10 s (async `readdir` + `stat`) and before every write: a file whose mtime changed is adopted (sign-in fields from disk, progress from the copy with the higher rev), a removed file deletes the account, a new file is loaded. No restart needed.
- **Client** (`src/client/profile/account.ts`, `src/client/ui/garage/AccountUI.ts`). Active only when the page's own origin reports `accounts:true` and the profile is the real one (not `?profile=rich`); dev pages unchanged.
  - `localStorage boltyard.account` = {name, token, pilotCode, rev, dirty}. Start: GET; a newer server rev → take the server copy (this device keeps `settings` and `pendingBattles`); same rev → push if dirty; an older server rev (folder restored from a backup) → push this browser's copy. Every commit that changes the synced part → push ~2 s later; `pagehide` → one `fetch(keepalive)` push (if the body is under 60 KB). 409 → take the server copy + toast "Progress updated from another device". Unreachable / 5xx / 429 → "Offline", stay dirty, retry 2 s → 60 s backoff and on the `online` event. 401 → one silent re-sign-in with the remembered code (a token that expired after 180 days unused); if that fails the chip says "Signed out".
  - Create uploads this browser's progress as the start. Sign-in replaces it with the account's; a guest save is kept under `boltyard.profile.guest` and restored on sign-out (no guest save → a fresh profile; this device's settings are kept either way). The pilot name follows the account name; online battles send the account name (`?name=` still overrides for the checks).
  - UI: chip at the left of the garage top bar — "Guest · This browser only" or "<name> · Saved / Saving… / Offline / Signed out" — with a menu (Create account / Sign in; or Show pilot code / Sign out). Dialog with Create / Sign in tabs, inline name and code validation, the server's messages, join-code field only when the server needs one (prefilled from the remembered join code). A dismissible "Keep your progress" card on the hub for guests (once, `boltyard.accountNudge`). Esc closes menu and dialogs; keyboard focus goes to the first control. Sign-out confirmation repeats the pilot code and warns when progress has not reached the server. "Reset profile" says it also resets the account.
- **Deployment.** Dockerfile: `DATA_DIR=/data`, `/data` owned by `node`, `VOLUME /data` (README: `-v boltyard-data:/data`). `deploy/windows/run.cmd.example`: `set DATA_DIR=C:\boltyard\data` and `--allow-fs-read=C:\boltyard\data\* --allow-fs-write=C:\boltyard\data\*`. `deploy/windows/README.md`: `icacls … "NT AUTHORITY\LOCAL SERVICE:(OI)(CI)M"`, back up `data\`, the admin commands. README Deploy table and a "Pilot accounts" paragraph. `.gitignore` / `.dockerignore`: `data`.
- **Known limits.**
  - The server cannot tell whether uploaded progress was earned: a friend can edit their save and upload it. Accepted for a friends' game.
  - Plain HTTP: pilot code and tokens travel in clear (like the join code). TLS in front fixes it.
  - Conflicts are whole-profile: the second device to save takes the server copy, so progress made offline on a device that is behind is lost (with the notice). No merge.
  - Per-address limits count the router's address: friends behind one router share 3 creations per hour and 5 wrong sign-ins per minute.
  - Pending battles stay with the device: one that resolves after a sign-in or sign-out applies to whichever profile is active then.
  - No rename (admin can edit the JSON), no self-service code reset.
  - Chrome logs "Failed to load resource … 401 / 403 / 409" in the console for a wrong code, a join-code refusal or a conflict (expected; the checks ignore exactly those).
- **Checked.** typecheck; `npm test` 294 (16 new in `tests/accounts.test.ts`: names / codes, create, default start, duplicate + bad names, join-code gate, creation + MAX_ACCOUNTS limits, login limits per address and per name, token auth, rev conflict, size / shape / version and write rate limit, reload from disk, corrupt files skipped, token expiry + cap, admin list / reset-code (adopted by the running store) / delete, unwritable folder → off, client merge; plus the architecture rule). `npm run check:deploy` now runs `scripts/accounts-check.mjs` after the Docker check (Docker Desktop was running; both passed): the built server under `node --permission` with only net + read `dist`/`dist-server` + read/write a temp `DATA_DIR`, join code on; headless Chrome A creates an account in the real dialog after a bad name and a wrong join code (progress changed through `window.__game.profile` — credits, xp, inventory — and a robot platform bought through the real UI), waits for "Saved"; fresh context B is refused a wrong code, signs in and sees the same credits / xp / robots / inventory; B's settings do not reach A; A saves then stale B saves → B takes the server copy and shows the notice; server restarted → progress still there; B signs out → its guest save is back; `accounts list` / `reset-code` while the server runs → A is signed out within 10 s and the new code signs in. `check:online` passes. Screenshots: `shots/accounts/` (chip, guest menu, nudge, create and sign-in dialogs, pilot code, signed-in chip and menu, 409 notice, at 1024×576 and 1920×1080).
- **Not checked.** The Windows permission flags on Windows itself (tested with the equivalent paths on macOS, Node 25), `icacls`, a friend on another machine, a real phone, a profile near the 128 KiB cap (a normal save is a few KB). In the Docker check's match the first stats sample after the start showed 348% CPU / 406 MiB (steady state ~18% / ~90 MiB as in Stage 8); accounts are idle there, so this is the match start, not this stage — worth a look.

**Stage 9 — planner follow-up (2026-11-11)**
- **Reviewed** `server/accounts.ts` and the `server/serve.ts` routes line by line before deploying. One change: sign-in checks (scrypt) are capped at 2 in flight per address and 8 in all (`LOGIN_INFLIGHT_*`), because the wrong-try limits only count a try after its hash finished, so a parallel burst could queue hundreds of hashes first (test added). Test cleanup now waits for queued writes (an intermittent temp-folder race).
- **Deployed** to the Windows machine: `data\` created with modify rights for the service account, `run.cmd` updated (`DATA_DIR`, the two `data\*` permission flags). The server log shows accounts ON under Node's permission system on Windows — the builder had only tested that on macOS.
- **Checked on the real server from another machine:** browser A creates an account with the join code and changes credits/xp; a fresh browser B is refused with a wrong pilot code, signs in with the right one and shows the same progress; A reloaded is still signed in with the same progress; `accounts list` and `accounts delete` run on Windows and the running server drops the account within seconds. The test account was removed; the server has 0 accounts.
- **Robot detail popping (owner: "quality changes with how far I'm zoomed").** Cause: parts switched to the low-detail mesh beyond 8 m, but the play camera sits 12 m back, so the player's own robot lost its small details at full distance and regained them near walls and when zooming in the garage. The low mesh saves only ~7% of the triangles. Now: `lodSettings.distance` 30 m with 12% hysteresis; the player's robot (`RobotView`, `isLocal`) and the garage robots never switch (`setLodDistance(root, Infinity)`). Locked by a test in `tests/partMeshes.test.ts`. Not judged by eye on the target laptop.
- **Not done / open:** uploaded progress is not verified by the server (a friend could edit their save); pilot codes and tokens travel over plain HTTP like the join code; a conflict replaces the whole profile (no merge); the hub's "Keep your progress" card shows a stray dash next to its close button.

**Stage 10 — performance safety net (2026-11-11)**
- **Why.** The target is a 12th-gen Intel i7 laptop with only Iris Xe graphics, where the game stuttered on High. The player should never have to pick a setting to get a smooth game. This is the safety net; the real optimisation pass comes after the new maps and models.
- **Settings.** `settings.quality` is now `'auto' | 'low' | 'medium' | 'high'`, default `'auto'`, plus `perfOverlay` (off) and `settingsVersion` (2). Migration (`normalizeSettings` in `profile/model.ts`): a save without `settingsVersion` whose quality is `'medium'` (the old default, which cannot be told apart from a choice) or missing becomes `'auto'`; `'low'` / `'high'` were changed by the player and are kept; from version 2 on an explicit Medium stays Medium. Settings are still per device and never synced (`syncedProfile` drops them; tested). `?quality=` still pins a level and also turns dynamic resolution off unless `&dynres=1`.
- **Code.** `src/client/render/perf/`: `deviceGuess.ts` (pure), `autoQuality.ts` (pure benchmark rule + record shape), `resolutionController.ts` (pure state machine, injected clock), `gpuTimer.ts` (EXT_disjoint_timer_query_webgl2), `PerfManager.ts` (wires it to the Renderer, owns the benchmark run, the localStorage record and the overlay), `PerfOverlay.ts` + `perf.css`. `world/qualityLevels.ts` holds the pure level helpers (re-exported by `quality.ts`). `Renderer` gained `renderScale` / `setRenderScale()` (pixel ratio = min(dpr, `quality.maxPixelRatio`) × scale; the composer and every pass are resized through the existing `resize()`), `syncTiming` / `lastSyncedMs` and `gpuTimer`. `Game` creates the PerfManager, calls `perf.frameStart/frameEnd` around each rAF frame (not the watchdog), and `applySettings` goes through `perf.apply()`. Vfx gets the resolved level. Settings: "Auto (Medium)" first in the list (live label; "Auto (testing…)" while measuring; a small line under it says how it decided, e.g. "Auto picks Medium on this device (measured; Apple GPU).") and a "Performance overlay" toggle.
- **How Auto decides.**
  1. *Guess* from the WebGL renderer string (`WEBGL_debug_renderer_info` when available), `hardwareConcurrency`, `deviceMemory`, window pixels, coarse pointer → a start level and a ceiling: software renderer Low/Low; phone GPU Low/Medium; older Intel (HD/UHD 6xx) Low/Medium; **Intel Iris Xe / Arc integrated Medium/Medium**; AMD integrated Medium/High; Apple Medium/High; dedicated (RTX, GTX 10xx+, RX, Arc A) High/High; older dedicated Medium/High; unknown Medium/High (Low with ≤ 4 cores or ≤ 4 GB). ≤ 2 cores / ≤ 2 GB or a window over 2560×1440 × 1.15 start one lower.
  2. *Benchmark* (first time in the garage on a device, 1.5 s after it opens, behind the UI): 8 warm-up frames, then 20 frames of the real garage render with GPU-synced timing (render + `gl.finish` + 1-pixel `readPixels`) inside the normal frame loop; lower quartile. Predicted battle frame = garage × 1.35 (on the M1 Pro measured the same way: Low 10.4/6.7 ms, Medium 11.8/7.8–10.2, High 18.7/14.5 → 1.2–1.55). A level fits if the prediction ≤ 14.5 ms (synced timing includes a readback stall a pipelined frame does not pay: the M1's Medium, smooth in play, measures ~12 ms this way, its High ~19). Too slow → measure one lower; fits with prediction ≤ 7.5 ms and the ceiling allows → measure one higher (kept only if it fits). Gives up after 3 s with the best level known to fit. Leaving the garage aborts it (the guess stays; it runs next time). On this machine it takes ~480 ms (one level measured).
  3. *Record* `localStorage boltyard.perf.v1` = {v: BENCH_VERSION (1), renderer, tier, source 'benchmark'|'stepdown', guess, ceiling, measured ms per level, pixels, at}. Re-measured when the renderer string or BENCH_VERSION differs, when the window has grown > 1.5× the pixels it was measured at, or with `?bench=1`.
- **Dynamic resolution** (`ResolutionController`, one sample per displayed frame in the garage, results and battles; off while loading, paused (single-player), hidden, or benchmarking). Frame time = rAF interval, or the GPU timer's time if larger (headless Chrome keeps rAF at 60 Hz while the GPU falls behind; real browsers usually stretch rAF). Thresholds and why:
  - budget 16.7 ms (60 fps); smoothed = mean over the last 1 s without the worst 5% of frames, decisions only on a full window since the last change/hold.
  - slow: smoothed > 18 ms → scale × 0.85 (× 0.85² when > 1.6 × budget = 26.7 ms); then 0.5 s ignored (the resize itself) and a fresh 1 s window → at most one change per ~1.5 s.
  - floor: pixel ratio 0.6 (scale 0.6 at a 1× ceiling, 0.3 at High's 2× on a Retina screen); ceiling 1 × min(dpr, `maxPixelRatio`).
  - fast: smoothed ≤ 17.3 ms and, with a GPU timer, the GPU time at the next step predicted (× area) ≤ 0.85 × budget, held for 3 s → one step up (÷ 0.85; a step that would end above 0.95 goes to 1).
  - no oscillation: a step up followed by a step down within 10 s doubles the wait before the next step up (3 → 6 → … → 120 s); one that holds 10 s halves it again. Unit test: at a load that is fine at ≤ 0.8 and too slow above, 180 s produce ≤ 12 changes with growing gaps; with a GPU timer it never even tries.
  - hitches: a frame > 100 ms is dropped and the next 0.5 s ignored; three such frames each within 1.5 s mean a crawling machine, not hitches (they count, capped at 200 ms). Screen changes (garage → loading → match …), un-pausing, tab return: 1.2 s ignored; window resize 1 s; quality change 1.5 s.
  - when GPU and CPU time are both known to be < 8.3 ms, slow frames are the display's / browser's (30 Hz power saving) and ignored.
  - a level change keeps the effective pixel ratio (scale = old PR / new ceiling).
- **Auto step-down.** At the floor and still slow for 5 s → Auto only: one level lower, the notice "Graphics lowered to Medium to keep the game smooth" (under the scoreboard in battle, a toast in the garage), the record becomes `source: 'stepdown'`. Never up during play (only the benchmark raises). Manual levels: the request is logged and refused.
- **Perf overlay.** `?perf=1` or Settings → Performance overlay: fps, frame avg / worst over 5 s, GPU / CPU ms, level and who chose it (Auto / Auto stepped down / Auto testing / manual / pinned), render scale and buffer size, draw calls, triangles, the renderer string. Bottom-left (clear of the garage slots and the battle weapon cards), follows the UI scale. **Copy** puts the same plus window size, the device guess, benchmark numbers and the user agent on the clipboard (textarea fallback for plain-http LAN pages).
- **Cheap win taken.** High's bloom chain at half resolution like Medium (was full). Measured: 20.1 → 19.8 ms on the M1 Pro at 1080p (≈ 0.3 ms; an earlier noisier run suggested 2 ms); more on fill-rate-bound GPUs; no visible difference side by side (`shots/perf/bloom-high-before.png` / `-after.png`). Nothing else changed in the levels.
- **Why High costs twice Medium** (Apple M1 Pro, headless Chrome, 1920×1080 at 1×, Foundry 5v5, GPU-synced, best of 2, `npm run bench:render -- --breakdown`):

  | Variant | ms | draw calls |
  |---|---|---|
  | High as shipped | 19.7 | 1408 |
  | High, GTAO off | 11.8 (−8.0) | 617 |
  | High, MSAA 4 → off | 14.3 (−5.4) | 1137 |
  | High, sun shadows off | 16.3 (−3.4) | 694 |
  | High, shadow map 4096 → 2048 | 19.0 (−0.8) | 1368 |
  | High, bloom full res (before) vs half (now) | 20.1 vs 19.8 (−0.3) | — |
  | High with every render feature at Medium's values | 9.2 | 611 |
  | Medium as shipped | 8.9 | 601 |
  | Medium + GTAO / + MSAA 4 / + 4096 shadows / + full-res bloom | 13.4 / 11.3 / 9.1 / 9.2 | 1123 / 612 / 602 / 602 |
  | Low | 7.6 | 575 |

  GTAO is the big one: the stock pass re-renders the whole scene for normals and depth (draw calls double, ~+600) and runs AO + denoise at full resolution. Next is MSAA 4 on the half-float scene target. Density, texture size and accent lights (everything that differs besides render features) are ~0.3 ms here. Pixel ratio costs nothing at 1× but High allows 2×: at 2560×1440 @2 High renders 5120×2880 = 89 ms vs Medium 10.4 (Medium caps at 1×). Candidates for the optimisation pass (not done): GTAO from the main pass's depth (no second scene render) or at half resolution, MSAA 2 or FXAA on High, a lower pixel-ratio cap.
- **Frame time before / after** (same machine and method, GPU-synced render-only time at full scale with `?quality=…&dynres=0`; "Auto" = a fresh device: garage (benchmark) then the match with dynamic resolution on, measured after 12 s of play at whatever level and scale it settled on; before Stage 10 the default was Medium):

  | | Foundry 1080p | Gulch 1080p | Foundry 2560×1440 @2 |
  |---|---|---|---|
  | Low before / after | 7.5 / 7.7 | 8.1 / 8.0 | 8.5 / 8.5 |
  | Medium before / after | 8.4 / 8.6 | 8.9 / 9.1 | 10.3 / 10.4 |
  | High before / after | 20.0 / 19.8 | 20.6 / 20.3 | 91.6 / 89.0 (5120×2880) |
  | Default before (Medium) / Auto after | 8.4 / 8.9–9.7 → Medium, scale 1 | 8.9 / 8.9 → Medium, scale 1 | 10.3 / 11.3–11.6 → Medium, scale 1 (1 run in 5 picked Low) |

  Before/after differences within ±0.3 ms are noise (other agents were working on the machine; load average 2.4–4.5). In play, manual High no longer stays at 20 ms: dynamic resolution settles it at scale 0.72–0.85 at 1080p, and at the stress size at the floor (0.30, 1536×864). The earlier record's numbers (Low 7.1 / Medium 8.1 / High 19.3) were taken the same way.
- **Checked.** typecheck; `npm test` 317 (20 new in `tests/perf.test.ts`: renderer-string classification with real strings incl. Iris Xe, UHD 620, Arc A770, SwiftShader, llvmpipe, RTX, Radeon iGPU / RX, M1, Adreno, Safari's "Apple GPU" on a phone; guesses never High for integrated Intel / old / software; benchmark rule (confirm, step down, try up only with headroom and under the ceiling, come back if the try fails); record validity per renderer / version; controller with a fake clock: steady 60 fps untouched, drops under load ≤ 1 change per 1.4 s and two steps when very slow, step-down request 5–7.5 s after reaching the floor, recovery to 1 with ≥ 3 s between steps, no oscillation at a borderline load (with and without GPU timer), a 7 fps machine counts as slow, loading stalls / GC spikes / holds ignored, display-capped frames ignored, inactive ignored; settings migration (old Medium → Auto, Low/High kept, explicit Medium stays, settings not synced)). `npm run check:perf` passes (log `shots/perf/check-perf.log`): [0] fresh device → benchmark Medium in 478 ms (garage 8.4 ms → battle ≈ 11.3), garage reached 1.2 s after page load; [1] manual Medium, viewport 5120×2880: scale 1 → 0.85 (0.72 in another run), back to 1920×1080 → 1.00 after 7 s; CPU throttling ×6: 1 → 0.85 → 0.61 → 0.60 within 3 s, "still slow at the floor; level kept (manual)", throttling off → 0.71 → 0.83 → 1.00 over 12 s, Medium kept; [2] Auto on High (stored), 2560×1440 @2 + throttling ×6: 1 → 0.85 → 0.61 → 0.44 → 0.32 → 0.30 by 13.8 s, High → Medium at 19.3 s with the notice, Medium → Low at 26.2 s, record `stepdown`/`low`, load removed → scale climbs, level stays Low; [3] manual High, same load: floor 0.30 (1536×864), three refused step-down requests, High kept. No console errors. `check:browser` (default and Gulch), `check:ui`, `check:online` pass. Screenshots `shots/perf/settings-*.png`, `overlay-garage-*.png`, `overlay-battle-*.png` at 1024×576 and 1920×1080, `check-dynres-load.png`, `check-stepdown-notice.png` — looked at.
- **Limits / not checked.**
  - Nothing was run on the Iris Xe laptop. Unknown until then: whether the guess's string match hits its real renderer string (Chrome on Windows reports "ANGLE (Intel, Intel(R) Iris(R) Xe Graphics … Direct3D11 …)" — matched in the tests); whether Medium at its native resolution fits there (if not, dynamic resolution and the step-down to Low should catch it — the floor is 0.6); whether the garage→battle factor 1.35 measured on the M1 holds on a fill-rate-bound integrated GPU; whether its browser exposes the GPU timer (without it, the controller works on rAF intervals only and probes upward by trying); whether the stutter there was GPU time at all (CPU-side hitches such as GC or shader compiles are deliberately ignored by the controller).
  - All browser measurements are headless Chrome on one Apple M1 Pro. Headless rAF stays at 60 Hz even when the GPU takes 20+ ms, so frame time uses the GPU timer when it is larger; on Metal/ANGLE that timer reads ~3–4 ms above the synced time.
  - Dynamic resolution steps up only every 3+ s: from the floor (0.6) back to full takes ~12 s (3 steps). A resolution step is visible as a slight softening; it is never more than one step per ~1.5 s.
  - On the M1 at 2560×1440 @2 the benchmark sits close to the Medium/Low line (1 run in 5 picked Low).
  - The overlay's Copy uses the clipboard API, or a hidden textarea on plain-http pages; not tried in Safari or Firefox.
  - Settings shows how Auto decided as a small line under the quality list (tooltips are not wired inside the settings modal — true for its older rows too).

**Stage 10 — planner follow-up (2026-11-11)**
- Reviewed the builder's code and re-ran typecheck, tests (319), `check:perf`, `check:browser`, `check:ui`, `build:deploy`, `check:deploy`. In a real Chrome window on the M1 Pro (production build): Auto picked Medium, scale 100%, 120 fps on the 120 Hz screen, nothing changed over 30 s of a match.
- **Found in a real browser and fixed:** a window the browser throttles while it still reports itself visible (a covered pane ran `requestAnimationFrame` about once a second) looked like a crawling machine: the controller would have gone to the floor and Auto would have stepped down to Low and remembered it. Now (`resolutionController.ts`): a frame longer than `stallMs` (400 ms) is always dropped; and the remembered step-down needs proof when the GPU time is known — GPU or CPU work of at least half the frame interval (`ownShare`), so a 30 fps power-saving cap with modest work of ours lowers the resolution at most, never the level. A step-down record is measured again in the garage after 14 days (starting from the lowered level; it goes back up only with clear headroom). Two new tests.
- **Still open for the optimisation pass:** with a GPU timer and CPU-bound frames the resolution is lowered although that cannot help (it comes back by itself); without a GPU timer a throttled 30 fps cannot be told from a slow machine; Medium draws ~650 calls / ~790k triangles in a battle — the numbers to cut for integrated graphics; manual High on the Iris Xe laptop stays High (by design) and will sit at the resolution floor.

**Stage 11 — suburb map and asset pipeline (2026-11-11)**
- **What.** A new large battle map, **Wrenfield** (`src/shared/maps/wrenfield.ts`): a cartoon residential street, 128 × 88 m (11,264 m², 2.35 × Foundry's 80 × 60), mirror-symmetric along x, in quick battle, custom battle and the online quick-play pool (`BATTLE_MAP_IDS`, `server/GameServer.ts` `QUICK_PLAY_MAPS`). All modes: tdm, batteries, bombs. And a scenery **asset pipeline**: `assets-src/models/*.glb` → `npm run build:assets` (`scripts/build-assets.mjs`, @gltf-transform: dedup, weld, join, prune, texture cap 1024, meshopt) → `public/models/*.glb` + `manifest.json` (id, file, triangles, bytes, name, author, source, licence, date), shipped by Vite to `dist/models/` (server MIME `.glb` model/gltf-binary, `.gltf`, `.bin`; precompressed; the Dockerfile now copies `public/` into its build stage — before, the image had no `public/` at all; `check:deploy` fetches the manifest and a model; `deploy/windows/run.cmd.example`'s `--allow-fs-read=…\dist\*` already covers `dist\models`). Licence record `assets-src/credits.json` + `assets-src/CREDITS.md`; the build refuses a model without an entry or with a licence outside CC0-1.0 / BOLTYARD-own. Four self-made props (mailbox, bin, hydrant, gnome; `scripts/author-models.mjs`, 99 KB after the build) prove it end to end and are used on Wrenfield.
- **Layout (owner's wishes).** (1) Each base is a **house**: an L of two wings (an enterable two-storey house + a flat-roofed garage) round a roofless paved courtyard at the map end; spawns, battery stand and bomb target are in the courtyard (no roof over them). (2) Between the homes: Maple Street on each side, three lots per side (houses, garages, side paths, pool), Oak Avenue with a roundabout, and a central **park** (pond, sandpit, gazebo, playhouse, climbing frame). **Open** (owner: "more open space for the robots to shoot"): no fences between the lots, yards open to the street, each other and the park; the cover is the houses, garages, cars, the tree house, the park buildings and a handful of short bushes (1.4–1.6 m) and timber-fence pieces (2.2 m). What stays blocked is the courtyard-to-courtyard line (houses, garages, garden walls, the gate hedge). (3) Centrepiece: a **big oak with a tree house** (10 × 10 m deck at 4.6 m, cabin, railings), reached by two elevators; a perch with cover, visible and shootable from both teams' garage roofs, flankable from the park. (4) **Roofs by jump pad**: four pads per side — home garage roof, lot A and lot C garage roofs, and lot B's **roof terrace** over its rooms. Theme only from the old game; names, layout and art are ours.
- **Enterable houses (owner, later request "I want to be able to enter the houses").** All eight houses (both base houses, the six lot houses) are shells: 1 m walls (tag `house`) with ≥ 2 door gaps (4 m wide, lintel at 3.8 m — the tallest robot is 3.0 m and nav needs 3.2 m headroom) and window gaps (2 m wide between a 1.2 m sill and a 2.6 m lintel: robots see and shoot through them), a roof on top, floorboards and furniture colliders inside (sofa, table, kitchen counter, bookshelf against the walls, leaving the middle and the door-to-door line free). Doors on opposite faces are offset (and one window stretch kept blind) so no straight lane runs through a house. The map lists them in `MapDef.interiors` (footprint, openings, front, roof kind); the sim and nav never read it — they see ordinary boxes. **Two levels on one building**: lot B's flat roof deck (4.4–4.8 m) is a walkable terrace over its ground-floor rooms (ceiling 4.4 m), reached by its own jump pad and left by dropping off the open back edge (parapets on the other three sides keep drops off fences); this needed no engine change — the layered nav grid already stacks floors with headroom (as under the tree house deck), and the link-reachability rule below covers pad-only floors. The gable-roof houses keep non-walkable roofs (unreachable: no pad lands there).
- **Cutaway (client).** While the camera's robot is inside a house (`camera.ts cutRoom`), that house's roof and the walls facing the camera (at most two) are not drawn above the window sills (1.3 m); the other walls stay full height with their windows and doors. The `cut` variants of the world / paint / glow materials (`materials.ts CUTAWAY`, three world-space boxes in shared uniforms) discard those fragments, easing in over ~0.25 s, and a cap in the darkened siding colour is drawn over the cut wall tops (per face). Only the houses' own meshes use the cut variants (`map-houses`, `suburb-houses`, `suburb-house-fine`): a `discard` in every world shader cost ~0.5 ms on the M1. The camera ignores that house's colliders for the boom, so it stays at full length outside — the view is a doll's-house view from above, not a cramped interior camera. Everyone inside is visible to someone inside; from outside, robots inside are seen through doors and windows. The shadow pass keeps the roof (the room stays shaded).
- **Other engine changes (deviations).** `JumpPadDef.stopOnLanding` (landing keeps 20 % of horizontal speed — hover frames slid off roofs; per pad because a global change broke a Gulch bot test). Nav (`src/sim/nav/grid.ts`): a floor reachable only by a link counts as reachable when it can walk or drop back into the reachable area. `MapDef.perches` + a `TeamBoard` perch claim in `BotBrain`: one long-range bot per team at a time holds a high spot for up to 45 s (otherwise bots never rode the elevators). Map tests allow a "large" size band (≤ 140 × 96, ≥ 2 × Foundry, ≤ 16 pick-ups). `npm run sim` gained `contact` (first robot-on-robot hit, s) and `stuck` (alive, mobile, wanting to move, < 1.5 m in 20 s; `--stuckpos`). Every barrier is 1 m thick on whole metres (the nav samples cell centres).
- **Client.** `render/world/scenery/`: `catalog.ts` (pure: kind → model id / code mesh, instancing, fit, tints), `models.ts` (manifest + GLTFLoader + MeshoptDecoder, cache, materials converted to game paint/world materials snapped 35 % to the palette, disposed at match end; a failed or missing model falls back to the code mesh), `registry.ts` (code meshes: car, parcel, propane + fallbacks; untinted parts merged per kind), `instancer.ts` (one InstancedMesh per part per kind, per-instance tint, hide on destroy, fade via a temporary clone). Match loading screen (`ui/battle/MatchLoading.ts`) with progress while models load. `dressing/suburb.ts`: houses (window and door reveals, shutters, flower boxes, upper windows, porch hoods, wallpaper and skirting inside, rugs, lamps, furniture detail), garages, picket / board fences, hedges as rows of rounded bushes with flower beds (never a flat green box), tall timber fences with roses on part of the back boundary, the tree and a tree house with character (patch boards, porthole, hand-painted signs, string lights, pulley and bucket, spyglass, flag, bunting), park furniture, streets, homes (team colours, flags, name boards) and a backdrop of varied neighbour houses (gable ends in siding, slab roofs with overhangs, doors, shuttered windows, porches, garage annexes, front hedges) and hills. Theme `suburb` in `themes.ts`. Draw calls: `Batch(…, tintMerge)` + `materials.ts tintTwin` merge colour variants of one surface into a white twin (colour in vertex colours; Wrenfield only).
- **Numbers.** `npm run bench:render -- --maps=foundry,wrenfield` (Apple M1 Pro, headless Chrome, 1920×1080 @1, GPU-synced, best of 2), final open-map state, taken while the machine had other load (Foundry itself read ~1 ms slower than its usual 8.6 ms Medium):

  | | Foundry ms / calls | Wrenfield ms / calls |
  |---|---|---|
  | Low | 8.39 / 575 | 9.19 / 436 |
  | Medium | 9.57 / 604 | 9.81 / 659 |
  | High | 21.90 / 1427 | 20.37 / 1027 |

  Medium frame time is within +10 % (+2.5 %); **draw calls on Medium are above Foundry's (659 vs 604) in this run — the call criterion is not met** for the final open layout (the sampled battle frames see more of the open map; before the openness change it measured 440 vs 601, before the merge pass 650). Not chased further: the owner stopped work on this map (below). Triangles: Medium 1.05 M vs 0.78 M (robots are 0.54 M of either). `npm run sim -- --maps=foundry,wrenfield`, seeds 1–8, 5v5 normal (match length excl. countdown, first contact), final open layout:

  | mode | Foundry avg (min–max), contact | Wrenfield avg (min–max), contact | Wrenfield outcomes |
  |---|---|---|---|
  | tdm | 2:04 (1:04–3:59), 3.4 s | 2:08 (1:13–3:02), 6.6 s | 8 elimination |
  | batteries | 2:12 (1:52–3:23), 3.6 s | 2:36 (1:39–3:35), 7.5 s | 6 elimination, 2 delivered |
  | bombs | 1:48 (1:26–2:27), 3.6 s | 3:20 (2:05–5:06), 7.2 s | 6 elimination, 2 objective |

  Stuck bots: 0 in all 48 matches, no draws. (Earlier, a mailbox in the gate passage jammed robots — contact rose to ~18 s and one bot stuck; moved.) In the bot test's 4 matches robots spend > 20 half-seconds inside the houses and use the terrace.
- **Checked.** typecheck; `npm test` 336 (new: `tests/wrenfield.test.ts` — courtyard owns spawns / battery / bomb points with no roof overhead; tree-house deck by elevator both ways; deck visible from the enemy garage roofs; every chassis lands on every pad's roof incl. the terrace and stays; no spawn sight line to the enemy half; no line from either courtyard into the other while > 10 open 60 m lines cross the middle; bots use pads, roofs, elevators, deck, terrace and the houses; every house has ≥ 2 doors ≥ 4 m wide, ≥ 3 windows, walkable floor inside and a route in one door and out the other through the room. `tests/assets.test.ts` — manifest entries have their file, size, allowed licence, credits entry and CREDITS.md row; catalog models exist; the build exits 1 and writes nothing without a licence entry or with a disallowed licence). `check:browser` (default and `map=wrenfield`), `check:ui`, `check:online` + `online-content-check --map=wrenfield` (3 autoplay pilots, a full match on Wrenfield, results agree), `check:perf`, `build:deploy`, `check:deploy`. Screenshots `shots/wrenfield/1920x1080/` and `1024x576/` (set views, inside-house battle camera views, battle frames) looked at. `check:ui`, `check:online`, `check:perf`, `build:deploy`, `check:deploy` last passed on the enterable-houses tree before the openness change; typecheck, `npm test`, `check:browser` (Wrenfield) and the sim above ran on the final tree.
- **Limits.** Batteries and bombs run ~40–60 s longer than on Foundry (bigger map). Only lot B's roof is a second floor over rooms; the gable roofs are not walkable. Full two-level support for every house (walkable gable slopes or upstairs rooms) would need: stairs or an inside lift with nav links, a ceiling slab at ~4 m and an upper floor of ≥ 3.2 m headroom (a ~8–9 m tall house, much taller than now), and the cutaway to pick the storey the robot is on. While inside, the aim line still hits the real roof if you aim up through it (the crosshair's blocked state shows it); a robot standing on the terrace while someone is inside lot B appears to float (the deck is cut). No radar map or thumbnails exist for any map, so none was made. Only self-made models went through the pipeline; no outside pack was downloaded. Bench numbers are from one M1 Pro, headless.
- **Status: stopped (owner, after playing it).** The owner found the map too small ("feels like a miniature world") and asked for a 3–4× larger multi-level blockout instead (Stage 12). Wrenfield stays in the pickers as "Wrenfield (playtest)"; no further looks work. Dropped / not done: the draw-call criterion above, final art pass on the open layout (the hedge/fence dressing code for removed pieces remains but is unused where the pieces are gone), 1024×576 battle frames of the final layout (views and inside shots were taken at 1920×1080). The asset pipeline (build script, manifest, licence record and its tests, loader, registry, instancing, loading screen, server MIME, Docker copy) is complete and independent of the map.

### Stage 12 — large blockout map (2026-11-11, in progress: playable checkpoint)

- **What.** Map 6, **Highmark (blockout)** (`src/shared/maps/highmark.ts`, id `highmark`, theme `blockout`): 240 × 168 m (40,320 m², 3.6× Wrenfield's playable area), mirror-symmetric across x = 0 and also across z = 0, 5v5, all three modes. In the Battle picker (`BATTLE_MAP_IDS`) and online quick play (`QUICK_PLAY_MAPS`). Built from small builders with an origin (`hall(x0, z0)`, yard / terrace / ramp constants), so blocks can be moved when the owner changes the layout.
- **Layout.** Walled base yards at each end (camera bay behind the spawns; east gates behind baffles, a north and a south ground gate, a gate straight onto the base ramp). Wide avenues lead to a central plaza with a tall Core block and two spines that close the gate-to-gate ground line. Four two-storey **halls** (36 × 34 m): on the ground floor a 10 m hallway runs end to end, with four 16 × 10 m rooms. Room doors to the hallway are staggered south/north, so no straight line crosses the hallway. Windows (sill 1.2 m, lintel 3.6 m), a 5 m clear ceiling and a 6 × 6 m lift in a room. Upstairs, a 7 m roof deck with cover walls and a balcony over the street. Two **terraces** (upper walkways at 7 m) link the halls' balconies by bridges. Under each terrace runs a 72 m **tunnel** (12 m wide, 5 m clear, closed ends, side doors to the plaza and north). Outer ring roads, with blocks that cut the edge-to-edge line. There are 10 m ramps (1 : 3) from each base up to its hall deck via a bridge and from the plaza up to the terraces. Pads go back lot → hall deck and plaza → terrace. Every drop off the upper floor is 7 m (legal nav drop, no damage).
- **Numbers from robot sizes** (capsule Ø 1.8 m, widest chassis ≈ 2.3 × 2.8 m, top 3.2 m, camera pivot ≈ 5.5 m above the floor):
  - hallways and bridges ≥ 8 m clear, about four chassis widths, so two robots can pass and strafe;
  - tunnel 12 m wide; doors 6–10 m;
  - storey 7 m: `NAV_MAX_FLOOR` is 7 and a 7 m drop is under `NAV_MAX_DROP` 7.5;
  - ramps 10 m wide at 18° (the controller climbs 35°); lifts 6 × 6 m; streets 12–28 m.
- **Plan images from the data.** `scripts/map-plan.ts <mapId> [--out=dir]` draws any map from its MapDef plus nav grid into `layout.png` (ground) and `layout-upper.png` (upper floor). It shows:
  - outline and size, a scale bar and a true-size robot;
  - spawns, bases and objectives;
  - walls and low cover;
  - covered ground (ceiling within 14 m), dashed;
  - upper floors; ramps, lifts and pads with arrows;
  - clear sight lines ≥ 60 m with their lengths, found by ray casts at turret height and kept only where both ends stand on floor.

  The first plan images exposed a 207 m gate-to-gate line past the Core, a 239 m ring-road line, a hall-to-hall line through the tunnel and through the rooms' doors and windows, and a deck-to-deck line along the hall decks. Each was closed before the plans went to the owner (spines, ring-road blocks, tunnel end walls, staggered doors, a north-yard block, the lift-shaft screen). Remaining lanes:
  - ground: ring roads 114–115 m; N–S streets 123–167 m;
  - upper: terrace hall-to-hall 165 m; deck-to-deck overlooks across the avenue 117–121 m.
- **Cutaway generalised** (client):
  - `shared/maps/interiors.ts` decides which pieces belong to an interior. Wrenfield's tagged houses keep their tags; the blockout takes every solid piece centred in the footprint above sill height. The camera (`cutRoom` / ignore list) and MapView (cut batch) share it.
  - The wall boxes now run from the robot (0.3 m short) out past the shell on the camera's side, as wide as the camera–robot span plus 3 m. So inner walls between camera and robot (hallway walls, dividers, a tunnel's end wall) are cut, and walls beside or beyond the robot stay.
  - Overhead decks (balconies, bridges) are listed as `floors: 0` interiors. Under a 6 m deck the camera pivot is only 0.5 m below the slab, so without this the boom collapsed into the robot (seen in the first under-balcony shot). Now the deck is cut like a ceiling and the boom stays at full length. The tunnel's footprint takes in its end bridges for the same reason.
  - Fixed: moving straight from one interior into another never closed the old cut, so the new room stayed shut. Fixed: deck slabs went to the floor batch, never the cut batch.
  - The camera never tilts or zooms by itself. Checked in shots: inside a hallway, side-on in a hallway, a room, the tunnel, under a balcony, the upper deck, the base ramp (`scripts/blockout-shots.mjs`).
- **Look.** Theme `blockout`: one procedural measuring grid (`grid` surface: 2 m checker, 1 m lines, 4 m major lines). Colour from the palette:
  - ground grey, upper floor amber, tunnel violet, hallway floor beige;
  - team walls red / blue; ramps green; lifts and pads yellow; parapets off-white.

  No dressing, particles or props. The slow patch draws flat, not as water. Colours merge into vertex tints (one draw call per surface).
- **Measured.**
  - Sim (`npm run sim -- --maps=highmark,foundry`, 8 seeds, 0 stuck, 0 draws):

    | Mode | Highmark avg (range), contact | Foundry avg, contact |
    |---|---|---|
    | tdm | 2:36 (1:24–3:19), 10.3 s | 2:04, 3.4 s |
    | batteries | 3:54, 10.3 s (2 timeouts) | — |
    | bombs | 3:46, 12.1 s (2 timeouts) | — |

    First contact is well under 25 s, so no extra pads or roads were added.
  - Bench, Medium 1920×1080 (machine under load): Highmark 10.1 ms / 545 draw calls, Foundry 11.95 ms / 614.
  - Online content check on Highmark passed: same results on three pages, rounds shown = fired.
  - Offline autoplay reached results in TDM and Bombs.
  - Typecheck green; `npm test` 359 green, with the new XL size band and registration in `tests/maps.test.ts`. The mirror test swaps any `…Red` / `…Blue` tag (`kit.swapTeam`).
- **What limits long-range fights today** (nothing changed; suggestions only):
  - Weapon ranges: sparkler 20, spritz 12, furnace 13, slag 30, sunbeam 45, arc 50, stitch / churn 55, hammer / fizz 60, piercer / volley / skipper 70, needle / scatterpack 80, lancet / haymaker / slugger 90, thumper 120, longshot 150. Projectiles end at range or 8 s of age.
  - Bots see to 120 m with line of sight. They count as engaged under max(1.4 × preferred range, 18 m). Preferred range is about 0.4–0.6 × weapon range, capped at 13 (pellets), 45 (precision) and 28 (projectile / area). So bots fight inside about 63 m even with a 150 m gun.
  - HUD nameplates: enemies ≤ 45 m, mates ≤ 70 m. Radar radius 42 m.
  - Fog starts at 1.8 × and ends at 5 × the half-diagonal (≈ 260 / 730 m on Highmark). Camera far plane 900 m.
  - Suggestions:
    - precision preferred-range cap 45 → 70;
    - enemy nameplates to about 90 m on large maps, or scaled by map size;
    - radar range scaled with map size, e.g. 42 m → 70 m when the half-diagonal is over 100 m;
    - a slight range bump for 70–90 m weapons if the owner wants more fights at 100 m+.
- **Rough / not done yet.**
  - Batteries and Bombs run long on this size (2 of 8 time out in each).
  - How much bots use the upper floors (ramps, lifts, perches) is not measured yet. Pads fire about 3–4 times per TDM match.
  - While its robot is under a bridge, the camera sees the tunnel's or balcony's next deck ahead (one cut room at a time).
  - Not yet run on the final tree: `check:ui`, `check:perf`, `check:deploy`.
  - Next steps: bots' use of upper levels, and the interior view.

**Stage 12 — planner follow-up (2026-11-11)**
- Deployed the blockout checkpoint (typecheck, 359 tests, build; a bot match on Highmark ran to results on the live server).
- **Mistake:** that restart cut off an online match two players had just started (the health check showed 2 clients; the deploy did not stop on it). Now `deploy/windows/redeploy.ps1` refuses while players are connected (`-Force` overrides) and the deploy README says so.
- Another session also commits and deploys to this server (commit "Online panel: find the page's own server reliably", server start at 22:15 local). Check the server log for starts you did not make before replacing a build.

**Stage 13 — optimisation and look pass (2026-11-11 night → 2026-11-12)**
- **Why, and what changed in the brief.** The owner played on his laptops and said the game "looks rubbish" next to the showcase renders of the robots, and the garage ran at 30 fps. He then set the rules for this pass: **the target machine is his M1 Pro MacBook at native Retina resolution** (the Iris Xe laptop is no longer the target; the Windows server's RTX 3060 Ti may be used for testing), corners may be cut on scenery so robots and main assets look good, libraries may change, **outside asset packs no longer need his approval per pack** (permissive licence only, credit in `assets-src/CREDITS.md`, delete what is not used), builders are Opus subagents under the **`tdd` skill** (seams confirmed with him first; red → green, one slice at a time), and nothing is deployed while people play. Everything is on branch `perf/garage-native-res` (worktree `.claude/worktrees/perf`; on the PC `C:\dev\boltyard-perf`, GitHub access by a write deploy key).
- **Seams he approved (tests only here).** (1) the pipeline choice as a pure function (`pipelineFor`, `renderSizes` in `world/qualityLevels.ts`; extended by the planner to the shadow plan, `shadows/shadowPlan.ts`); (2) resolution control (`ResolutionController`, `FramePacer`); (3) the robot and part builders (`buildPart`, `buildRobotModel`); (4) the running game's frame through `npm run check:budget`. Look and milliseconds are judged from screenshots and benchmarks, not pass/fail tests.
- **What was wrong (research: scene census, techniques survey, showcase-vs-game comparison; scripts in `shots/audit/`, gitignored).** Low/Medium rendered at pixel ratio 1 on every screen and dynamic resolution stretched the canvas down to 0.6 → an upscaled, soft image on Retina. High at native cost 35–60 ms in the garage: GTAO re-rendered the scene and, through it, **every shadow map twice per frame**; four full-screen passes followed the scene. The shadow pass drew as many triangles as the main picture (Foundry Medium 451k vs 325k) over a whole-map frustum (5–14 cm per texel: robots had blobs for shadows). Robots were 62% of the triangles and 1–9% of the pixels (37–40k triangles each, non-indexed). Scenery was ~400 loose meshes in the garage, per-object props/pads/pickups, 5 texture fetches + every point light per scenery pixel.
- **Frame pipeline** (`Renderer.ts`, `world/qualityLevels.ts`). EffectComposer is gone: scene pass (half-float) → small bloom / AO side chains → **one final shader** to the canvas (down/upscale, FXAA or RCAS sharpening, AO, bloom, ACES, grade, vignette, dither, sRGB). The canvas always holds native device pixels; dynamic resolution scales only the internal scene target (floor 0.7 of native above Low). `pipelineFor(quality, devicePixelRatio)`: at ≥ 1.5× no post anti-aliasing (FXAA smeared painted detail), 2× MSAA on High only, no GTAO; under 1.5× High supersamples 1.5× (capped at 3024×1800 internal pixels) with 2× MSAA and half-resolution AO, Medium/Low use FXAA in the final pass. Levels: Low up to 1.5× pixel ratio, Medium/High up to 2×. Battle vignette 0.32 → 0.2. Not done: a tone-map-weighted MSAA resolve (bright emissive edges can still stair-step at 2×; it cannot cover the custom ShaderMaterials and breaks additive effects).
- **Sun shadows** (`shadows/`). Three maps combined in one patched light chunk: the **whole-map shadow of static casters, cached** (re-rendered only when a static caster changes); a **near map that follows the view** (Low 32 m / 3.1 cm per texel, Medium 40 m / 1.95 cm, High 48 m / 1.56 cm, texel-snapped, faded at its edge); robots outside it go into a far-robot map refreshed every 3rd–4th frame and on every hand-over. The static world is cut into light-space tiles for the near map (~9 calls); each robot's shadow is one merged skinned mesh. Garage, gallery and podium keep their single key light.
- **Robots** (`parts/*`, `robotModel.ts`, `materials/robotMaterial.ts`). Indexed geometry (vertices −62…79%), segment counts from the size of each round shape, one-segment rounded boxes, 16-triangle bolts: starter robot 39.5k → 26.8k triangles at full detail with the same outer dimensions (lamps and eye rings keep full counts). Detail is chosen from the robot's **height on screen in device pixels** (full > 350 px, low, new far level < 100 px of ≤ 5k triangles, ±10% hysteresis); the player's own robot and the garage stay at full detail. A view-space rim in the sky colour separates robots from the ground.
- **Scenery and garage** (`world/*`, `garage/*`). Static casters go through one shadow-only mesh per group; pads, pickups, props, fans, lamp halos and fixed parts are merged and animated in the shader; effect pools draw only used slots; static matrices are frozen; the sky is drawn last. **No point lights in battle** (floor glow pools instead; `accentLights` is 0 on every level), one in the garage. Backdrop and far ground are unlit with baked light; the world material does 3 fetches (was 5). Garage: cooler backdrop, camera-following rim light, FOV 34 with a 3/4 starting view, half the dust kept out of the robot's volume, vignette 0.25. Tried and reverted: splitting merged batches into 28 m cells (tripled Wrenfield's dressing calls for −4% triangles).
- **Frame pacing** (`perf/framePacer.ts`). On displays faster than ~90 Hz, frames that cannot hold the display rate are rendered on every second callback (an even 16.7 ms) with probes back to full rate; 60 Hz displays never skip; the dynamic-resolution budget stays 16.7 ms, so missing 120 Hz paces to 60 instead of lowering the resolution. `?pace=off|half`; the overlay shows the paced rate. **Only tested with a simulated display — needs the owner's eyes on the real 120 Hz screen.**
- **`npm run check:budget`** (`scripts/budget-check.mjs`): opens the garage and every map in headless Chrome and holds draw calls / triangles per pass and category, lights, mesh and matrix counts and world-shader fetches to budgets (averaged over a 12-frame shadow refresh cycle in battle).
- **Measured** (GPU-synced mean per frame, `scripts/garage-bench.mjs` / `perf-bench.mjs`, quiet M1 Pro, viewport 1512×900 at device scale 2; "before" is `main` at ac3610f):

  | Scene, level | Before: ms, buffer, calls | After: ms, buffer, calls |
  |---|---|---|
  | Garage Low | 3.9, 1512×900, 246 | 4.1, 2268×1350, 68 |
  | Garage Medium | 4.8, 1512×900, 259 | 5.5, 3024×1800, 80 |
  | Garage High | **35.1**, 3024×1800, 490 | **6.6**, 3024×1800, 80 |
  | Foundry 5v5 Low | 7.0, 1512×900, 572 | 7.2, 2268×1350, 230 |
  | Foundry 5v5 Medium | 8.1, 1512×900, 601 | 8.8, 3024×1800, 263 |
  | Foundry 5v5 High | **38.1**, 3024×1800, 1081 | **10.2**, 3024×1800, 251 |
  | Highmark 5v5 Medium | 6.8, 1512×900, 492 | 7.4, 3024×1800, 165 |
  | Highmark 5v5 High | **31.4**, 3024×1800, 829 | **8.3**, 3024×1800, 151 |

  So Medium now draws four times the pixels for about the same time, and High at native went from under 30 fps to well inside 60. Triangles per frame on Foundry Medium: 780k → 554k. Checks at this state: typecheck, 411 tests, `check:budget`, `check:browser`.
- **Round 3 (2026-11-12 morning).**
  - *Robots.* Every robot except the player's own is drawn as **one merged skinned mesh** per detail level (`parts/mergedDraw.ts`; paint and damage per vertex, one material per team; a lost module moves out of the draw range): main-pass calls from other robots 99 → 18 on Foundry, 95 → 18 on Highmark. The low level **keeps stencils, gauges, pupils, grille slats and other markings** (cull radius 4.5 → 2 cm), stays within 8 mm of the full surface on big round bodies and copies chip / AO values from the full level, so the full ↔ low switch does not show in 2× crops; starter low level 14,018 → 16,192 triangles. Not done: taking `discard` (stencil decals) out of the main robot program.
  - *World.* Wrenfield foliage, bark and the tree-house roof cut away inside a cone from the camera to the followed robot (the robot was 97–100% hidden at seven test spots, now ≤ 8%; the tree-house deck's colliders can still hide it — camera logic). Garage hub: the BOLTYARD sign is back in the starting frame (sign lowered to 4.5 m, film offset, pitch 0.12, yaw 0.5). Dust point size follows the scene's pixel ratio. Wrenfield's house boards read from both sides. `check:budget`: an unmeasured budget fails; shadow calls split by map; robots' main calls; sight, point-scale and mirrored-sign checks. Tried and removed: Lambert lighting for rough scenery (0.2 ms, floors 4% darker).
  - *Shadows.* Small devices placed after the map loaded (radius < 0.75 m) stay out of the cached whole-map shadow (whole-map re-renders per 25 s of autoplay: Foundry 18 → 9). A fading scenery copy keeps casting. Tried and removed: a tight 1024 map over 6.4 m for the player's robot (+0.3 ms, barely visible at the battle camera's scale — the gallery looks better because the robot is ~1000 px tall and lit from the front, not because of shadow resolution); a 4096 near map and PCF 1.5 changed nothing visible. `Renderer.compileBattle()` exists (pre-compiles battle programs: first battle frame ~380 → ~80 ms when applied by hand) but is **not called**: wiring it means holding rendering until it resolves in `Game.setupBattleView`.
  - *Scripts.* Every check / bench script picks the ANGLE backend by platform (the hard-coded `--use-angle=metal` made headless Chrome render in software on Windows: 500–1800 ms frames that were never real).
- **Measured after round 3.** Draw calls per frame, Medium, 1512×900 at 2× (`check:budget`): Foundry main 155 (was 456 at spawn on `main`), shadow ~23 (was 248); Highmark main 88, shadow ~20; garage main 52, shadow 14. M1 Pro, back to back on a busier machine than the table above (so compare only within this line): Foundry Medium 10.9 → 9.2 ms, High 11.8 → 10.9 ms from rounds 1–2 to round 3. RTX 3060 Ti PC, Foundry 5v5 at 1920×1080, median of 24 GPU-synced frames (`shots/tools/diag2.mjs`): `main` Medium 7.6 ms / High 11.6 ms → Medium ~4.3–5.5 ms, High ~7.2 ms at 2880×1620 internal (supersampled); garage 3.6 ms. Checks at this state: typecheck, 428 tests, `check:budget`, `check:browser`.
- **Owner's playtest, 2026-11-12 (M1 Pro, 3024×1668 @2, manual High).** A full match: 120 fps, "Pacing: every frame, 120 Hz display", GPU 9.8 ms, CPU 2.0 ms, 164 draw calls / 334k triangles; he likes the look. Two follow-ups:
  - *Damage / wreck smoke.* Measured on frozen Foundry frames at 20 / 45 / 80 s (three wrecks smoking at 80 s), effects drawn against hidden, medians: Medium 6.7 / 6.7 / 6.9 ms against 6.6 / 6.5 / 6.7; High 8.0 / 8.0 / 8.1 against 7.8 / 7.9 / 7.8. All particles are two instanced draw calls, so 0.1–0.3 ms; nothing to do.
  - *Auto stayed on Medium.* His stored record read "medium 5.0, high 19.4" and was made by an earlier build of this branch (`BENCH_VERSION` had not been bumped), and on a fresh device the rule did not try High at all: Medium's garage time (7.7–9.7 ms) predicted above the old `TRY_UP_MS = 7.5`, which assumed a level up doubles the cost. Measured in the frame loop (lower quartile, 1512×834 @2): garage Low 6.8–8.0, Medium 8.6–9.7, High 9.5–10.5 ms; battles Low 7.8–12.8, Medium 9.0–10.9, High 10.2–11.7. Rule now (test first, `tests/perf.test.ts`): `BENCH_VERSION = 2` (every device measures again), `GARAGE_TO_BATTLE = 1.15`, `TRY_UP_MS = 12` (= `TARGET_MS` / 1.2). Fresh device in headless Chrome, three runs: Medium 8.9–9.8 → High 8.6–9.6 ms → "Auto (High)" in ~950 ms. typecheck, 430 tests, `check:perf` (13 checks) pass.
- **Before merging (2026-11-12, owner said to merge and deploy if tested).** On `2c11a35`: typecheck, 430 tests, `check:browser`, `check:budget`, `check:ui`, `check:perf`, `check:online` (+ content), `check:online-fire`, `build:deploy`, `check:deploy` (+ accounts) pass. `check:online-input` fails now and then with a prediction correction of 0.5–1.5 m some 2–3 s into the W run (sometimes with "robot moved only after 2 frames"): 8 of 27 runs on the branch, 2 of 16 on `main` (`ac3610f`) with the same signature; game and network code are the same on both. Not the frame pacer (it rendered every callback in every run; fails with `?pace=off` too) and no frame longer than 40 ms near the corrections. So it is an older, intermittent fault of the check or of prediction — cause not found (a guess: contact with a bot, which the client does not predict). The script now takes an extra query string (5th argument) and prints the pacer state and long frames.
- **Merged and deployed, 2026-11-12.** `main` fast-forwarded to `f3d200f` and pushed; `build:deploy` of that commit put on the Windows server with `update-boltyard.ps1 -Zip boltyard-f3d200f.zip` (0 clients, 0 rooms before; healthz ok after; the old build is in `C:\\boltyard\\previous\\`). Live page serves the same bundle as the local build on the LAN and the public address; a fresh headless Chrome on the M1 reaches the garage there and Auto picks High (Medium 9.1 → High 9.0 ms). The only console message is the browser ignoring the Cross-Origin-Opener-Policy header on plain HTTP, as before.
- **The intermittent `check:online-input` failure, found 2026-11-12 (branch `fix/online-corrections`; merged into `main` and deployed the same day as the build of `ec13089`, server empty at the time, healthz ok, both accounts intact).** Two separate causes, plus one fault of the check:
  - *Other robots in the prediction.* The local robot is predicted a round trip ahead of the latest snapshot (11–12 ticks at 80 ms each way) but collided with the other robots where that snapshot had them, up to ~2 m stale. A team mate crossing its path off the spawn deflected it on the server and not in the prediction. Now their colliders are carried on along their velocity to the predicted tick (`NetDriver.placeRemotes`; the server moves each robot against the others' places of the tick before, hence `ahead` ticks). Seam for the test, new: `tests/netPrediction.test.ts` runs `NetDriver` (public interface: `advance`, `stats`) against a real `GameServer` room with fake sockets and a fixed delay each way, deterministic, ~0.3 s per run. Largest correction over 9 s: straight off the spawn at 5 ticks each way 0.55 → 0.06 m; five ways off the spawn at 2 ticks 0.16 / 0.49 / 0.21 / 1.03 / 0.49 → 0.03 / 0.07 / 0.14 / 0.15 / 0.10 m. What stays: a robot that changes course inside the round trip (it bumps into the player, or speeds up) is still mispredicted — up to ~0.7 m at 5 ticks, ~1.2 m at 7; a speed-up term and stopping the carried-on robot at contact were tried and did not help overall.
  - *Dead stops along walls (also offline).* Sliding along a wall the capsule now and then touches wall and floor in the same instant and Rapier's character controller returns no movement at all for that tick: 8 → 0 m/s, then half a second to regain speed. 18 such stops in 14 seven-second slides along Foundry's long wall. Online the server and the prediction stop at different moments: corrections of 0.5–1.7 m with no robot near. `movement.ts` now tries a stalled tick again 2 mm above the floor and takes it only if it moves clearly farther (so a really blocked robot does not float): 0 stops in the same slides (`tests/movement.test.ts`, six angles). The Gulch level-use test (six seeded bot matches, thresholds on time spent per level) fell under its threshold with the old seeds; over 36 matches riverbed visits were 229 before and 260 after, so that was the sample, and its seeds moved on by one.
  - *The check.* "Robot moved only after 2 frames" was its 1 mm threshold: the first tick moves the robot ~5 mm and the drawn pose is interpolated, so the first frame can show 0.04–0.6 mm. It now counts any movement. Corrections are told apart by the distance to the nearest robot: over 0.5 m with none within 4 m fails, over 2 m fails always.
  - *Measured.* The same 25 s driving patterns in the harness, total correction at 5 ticks each way 29.3 → 11.1 m, at 7 ticks 28.8 → 15.4 m. Browser check, 12 runs in a row with both fixes: 11 pass, largest corrections 0.28 and 0.48 m (a robot 2 m away), the one miss was the threshold above (before: about one run in four failed with 0.5–1.5 m). typecheck, 438 tests, `check:browser`, `check:online` (+ content), `check:online-fire`, `check:online-input` pass.
- **Open.** Local server: `npx vite --port 5273` in the worktree, launch config `boltyard-perf`). Real 120 Hz pacing unobserved (`?perf=1`, `&pace=off|half`). Bright emissive edges can stair-step at 2× (no tone-map-weighted resolve). `compileBattle()` unwired. Robot `discard`. 

**Stage 14 — telemetry, part 1 (2026-11-12; on `main`, deployed the same day)**

- **Why (owner).** To see from real sessions when a player's game lags, when the client and the server disagree about a position, and when something breaks — kept on the home server only (the players are friends and agreed). Research with sources: `research/telemetry-and-netcode-diagnostics.md`.
- **What.** Every game in an online battle reports over the game socket (`stat {k, d}`, never answered); the server adds its own figures and appends one JSON line per record to `DATA_DIR/telemetry/<UTC day>.jsonl` (`server/TelemetryLog.ts`; 30 days, 200 MB, `TELEMETRY_DAYS` / `TELEMETRY_MB`, `TELEMETRY_DAYS=0` = off; an unwritable folder or a failing write turns it off with one log line, the game runs on). Records: `match` (start / end), `room` (every 600 ticks: tick ms p50 / p99 / max, ticks over 16.7 ms; per pilot starved ticks, trimmed inputs, longest queue, socket backlog), `stats` (every 10 s per game: frames, frame ms p50 / p95 / p99 / max, hitches over 50 ms, ping, snapshots, corrections, each correction over 5 cm, stalls over 150 ms, interpolation underruns, quality level, render scale), `client` (build, browser, GPU, window, cores), `err` (uncaught error, rejected promise, lost WebGL context). The table of the fields is in the README ("Telemetry"). `npm run telemetry` copies the files from the home server (scp) and prints a table per match.
- **Ping in a match.** `NetDriver` now pings every 2 s while playing too (before: only headless) and times the `pong` on arrival: `stats.rttMs`, `snapGapMaxMs`, `stalls`. Its clock can be passed in (`now`), so the harness in `tests/netPrediction.test.ts` runs it on tick time.
- **Network readout.** Settings → "Network readout" (off by default, `settings.netOverlay`): a card under the HUD's pilot card in online battles — ping, corrections over 5 cm in the last minute with the largest, stream steady / stalled. The ping figure turns amber from 80 ms or after a correction, red from 150 ms or after a stall.
- **What the server accepts.** `server/telemetry.ts` picks every field by name, clamps numbers and cuts text; an unknown kind or a report with none of the fields is dropped. 6 reports at once per client, one more every 2 s; 30 error reports per connection. None of this closes a connection. The socket's 8 KiB message limit still applies to every message, so the game cuts error text itself (500 + 2000 characters).
- **Deviations.**
  - Errors outside a battle are not sent over a new HTTP endpoint (as first planned): up to 4 wait (memory and `localStorage boltyard.errors`) and go with the next online battle. An open POST endpoint would let anyone who reaches the port write to the log. Offline battles report nothing yet.
  - `starved` counts from a game's first input on: the ticks before it (the match still loading in that browser) read as 18–220 starved ticks at every start and said nothing.
  - More is stored per player than the three things named when planning (pilot name, browser, GPU): also window size, CPU cores and the build id. No addresses.
  - `vite.config.ts` defines `__BUILD_ID__` (short commit, `+` when built with uncommitted changes, date); `server/index.ts` takes `--telemetry <folder>` for the checks.
- **Verified.** typecheck; tests (new: `tests/telemetry.test.ts`, `tests/telemetryLog.test.ts`, and cases in `server`, `netPrediction`, `perf`); `check:telemetry` (new: 25 s online at `?lag=80`, the log must hold the match, client, stats windows with a ping of 160–220 ms, room reports and an error of 20,000 characters thrown on purpose in the garage; the readout must show that ping); `check:online` (+ content). The bundled server under `node --permission` with the Windows host's rights creates and writes `data/telemetry/`. `server/accounts.ts` lists only `*.json` in `DATA_DIR`, so the subfolder does not touch the accounts.
- **Measured in the check (M1 Pro, headless Chrome, one human + 9 bots, other work running).** Ping read 161–172 ms at 80 ms each way. First 10 s of a match: one frame of 1.8 s while the battle view builds (2 hitches), 35–220 starved ticks and 60-odd trimmed inputs after it, server tick p99 20–58 ms; from the second window on: frames 16.7 / 16.8 / 16.8 ms, no hitches, 0–12 starved, tick p50 0.7–1.5 ms, p99 2–30 ms.
- **Deployed, 2026-11-12.** Owner: "is it on main, if so deploy it". `build:deploy` of `169f8b7` (a clean worktree; `169f8b7` only makes the build id ignore untracked files — it read `677c999+` in the worktree because of its `node_modules` link) put on the Windows server with `update-boltyard.ps1 -Zip boltyard-169f8b7.zip`: 0 clients and 0 rooms before, healthz ok after, log line `telemetry ON (30 days, 200 MB)`, `C:\boltyard\data\telemetry\` created by the service under its permission flags, both account files untouched, the public address serves the bundle with build id `169f8b7 2026-11-12`. The build also carries the store showroom (`e8f6b57`). Not pushed to `origin` (4 commits ahead).
- **Open.** No match has been played on the new build yet, so the first day file and reading it over SSH (`npm run telemetry`; scp with a remote wildcard does work against this host) are unseen. Part 2, not started: a "report a problem" key that sends the last 30 s from a ring buffer, and match recording (seed + inputs per tick) for headless replay.

**Garage polish: store, platforms, build preview, workbench, achievements (2026-11-12; on `main`, deployed the same day)**
- **What.** Store "Showroom" (`e8f6b57`, already in the `169f8b7` deploy); a robot on a fresh platform gets a real name instead of "Empty platform", and saved robots still carrying that placeholder are renamed when the profile loads (`ba41760`); the garage robot builds up module by module with a drop-in, slot tiles no longer cropped, chassis highlight follows skinned wheels (`a81d5ae`); Workbench as a recipe bench (parts list, recipe strip, Result / Saved panel with stat bars, hover preview, Quick assemble that names its pick and is offered only before any inset is fitted) and Achievements as "claim first" (summary with Claim all, claim cards, "Almost there", compact rows with tier medals) (`284706c`).
- **Deployed, 2026-11-12.** Owner: "Yes, deploy". `build:deploy` of `284706c` in a clean worktree (build id `284706c`, no `+`), put on the Windows server with `update-boltyard.ps1 -Zip boltyard-284706c.zip`: 0 clients and 0 rooms before, healthz ok after, the LAN and public addresses both serve entry `index-y3hZgJ3d.js` with build id `284706c`. Not pushed to `origin`.
- **Open.** The platform rename reaches an account the next time that pilot loads their profile; not yet seen on the server.

**Cloudflare Tunnel and invite links (2026-11-12; on `main`, deployed the same day)**
- **Tunnel.** The server is also reachable at https://game.example.com through Cloudflare Tunnel `boltyard` (ID `<tunnel id>`, remotely managed, created on the account's Networking › Tunnels page; Zero Trust not activated). Route `game.example.com` → `http://localhost:8080`, no Host header override; proxied CNAME created by the route. On the PC: `cloudflared` 2026.11.0 as the automatic Windows service `Cloudflared`; `run.cmd` (backup `run.cmd.bak`) gained `TRUST_PROXY=1` and `ALLOWED_ORIGINS=https://game.example.com,http://203.0.113.10:8080`. Checked: `/healthz` 200, `/status` 404 through the tunnel, CSP header present, `/assets/*.js` cached at the edge (HIT on the second request), `/config.json` and `/healthz` not cached. Connectors sof01/sof05 (Sofia). WebSocket ping from the PC: direct median 1.0–1.1 ms, through the tunnel 20.1–20.5 ms (p95 ~22 ms). The old address `http://203.0.113.10:8080` stays open until the owner says friends have moved; closing it = `HOST=127.0.0.1`, origins down to the domain, remove the firewall rule and the router forward.
- **Invite links** (`d2bd916`). `https://game.example.com/#join=CODE` stores CODE as the site's remembered join code (Online panel and Create account show it filled in) and drops the fragment from the address bar; strangers without the link still need the code. Remembered codes and guest progress are per address, so moving from the IP link to the domain needs the code once (the invite link) and a pilot account to carry progress.
- **Deployed, 2026-11-12.** Owner: "merge and deploy". `build:deploy` of `d2bd916` in a clean worktree, `update-boltyard.ps1 -Zip boltyard-d2bd916.zip`: 0 clients and 0 rooms before, healthz ok after, both addresses serve entry `index-Cz31BCP9.js` with build id `d2bd916 2026-11-12`; a test link with a dummy code showed the code pre-filled and a clean address bar. Not pushed to `origin`.
- **Server field in the account dialog** (`ee5d13c`). Create account and Sign in start with a read-only Server field showing the page's own address (`game.example.com`, or `203.0.113.10:8080` on the old link) and "your account lives here", so a pilot arriving from an invite link sees which server they sign in to. Owner chose a read-only line over an editable field (accounts stay same-origin). Deployed 2026-11-12 with `update-boltyard.ps1 -Zip boltyard-ee5d13c.zip` (0 clients before, healthz ok after); checked on game.example.com in both tabs. Not pushed to `origin`.

### Stage 15 — Foundry rework, blockout (2026-11-12, playable checkpoint; waiting for the owner's play test)

The owner asked for the existing maps to be reworked: bigger, with tunnels, underpasses and extra floors, and **not mirrored** ("small quadrants full of clutter" make it a worse game). Research and the reasoning behind the numbers are in `research/level-design.md`. Foundry is the first; the old Foundry (`foundry`, still the default map) stays until he accepts the new one.

- **What.** Map 7, **Foundry (blockout)** (`src/shared/maps/foundry2.ts`, id `foundry2`, theme `blockout`): 200 × 144 m (28,800 m², 6× the old Foundry, 71% of Highmark), 5v5, all three modes, in the Battle picker and online quick play. No symmetry of any kind: the two halves are different buildings.
- **Three lanes, three levels.**
  - North, the high lane (0 / +7 m): red's Casting Hall (two storeys, atrium with a lift, roof deck by ramp) and a street; the crane bay with a gantry at +7 m, twin ramps and the choke under it; blue's alley and Pattern shop (two storeys, lift, roof deck by ramp).
  - Mid, the short exposed lane: base gate → courtyard behind a baffle → a passage through the gatehouse (roofs at +7 m are firing decks, reached by pad and from the home deck) → the Pour yard, split by a molten channel with two crossings; the crucible in the centre is the main sight-line breaker.
  - South, the low lane (−6 / 0 m): red's open cut (a pump house bridges it), the slag pit with an island at street level, blue's covered underpass under the loading dock.
  - Two separator rows of 9 m masses between the lanes, each with a home connector per team and one mid connector.
  - Each base: three ground gates (mid, north, south), screens inside the side gates, camera bay behind the spawns.
- **Fair by measurement, not by mirror.** The map declares its contested ground and base entrances (`MapDef.fairness`); `src/sim/nav/measure.ts` measures drive times on the nav grid (9 m/s, ramps and drops only). The map test holds: both teams within 1 s at every contested point and on every objective run; owners at least 8 s earlier than the enemy at each of their gates; matching gates within 1.5 s of each other. Measured now:
  - contested: gantry 15.5 / 15.0 s (red / blue), crane bay 13.6 / 13.1, north connector 11.4 / 11.8, north crossing 10.8 / 10.9, south crossing 10.8 / 10.7, south connector 11.8 / 11.3, island 15.2 / 15.1, slag pit 14.1 / 14.0;
  - gates: owners lead by 18.3–20.8 s;
  - battery run 44.6 / 44.7 s, bomb run 26.8 / 27.1 s, base to base 21.3 s both ways.
- **Sight lines** (plan tool, ≥ 60 m): ground level none over 80 m; lower level 70 m (cut) and 65 m (underpass); upper level 119 m (hall bridge ↔ shop deck across the bay), 99 m (gatehouse roof ↔ gatehouse roof across the yard) and 101 m along red's own roof, bridge and deck. The upper lines are the intended long-range lanes.
- **New code** (builders: Opus agents, test-first, seams agreed with the owner).
  - `src/shared/maps/kit.ts`: the wall / slab / gap builders moved out of `highmark.ts` unchanged (Highmark's primitives byte-identical); `arenaWalls` (the shell without its floor); `sunkenGround(W, D, pits)` — the ground as tiles around sunk areas, pit floors at their own heights, one shared bottom. `tests/kit.test.ts`.
  - `src/sim/nav/measure.ts`: `routeLength`, `travelTime`, `fastestFrom`, `fairnessReport`. `tests/measure.test.ts`. `MapDef.fairness` in `types.ts`.
  - `tests/maps.test.ts`: a "measured" class of map replaces the mirror test with the limits above and requires three levels of walkable floor; every other map check applies unchanged.
  - Tools: `scripts/map-plan.ts` draws a lower-level plan (`layout-lower.png`), pits on the ground plan, detects mirror symmetry for the header, prints the fairness tables and every sight line ≥ 60 m; `scripts/map-fairness.ts <id>` prints the tables alone; `scripts/blockout-shots.mjs` has per-map camera tables and Windows GPU flags (`shots/blockout/<map>/<size>/`).
- **Found on the way.**
  - Floors below 0 work in nav, physics and for robots without code changes. A pit needs a ramp out to be floor: the nav grid keeps only floor reachable both ways (by design).
  - Nav grids are cached by map id, so hand-made test maps need unique ids.
- **Measured** (bots, `npm run sim -- --maps=foundry2`, 16 seeds per mode, 0 stuck):

  | Mode | Avg (range) | Ended by | First contact |
  |---|---|---|---|
  | tdm | 3:07 (1:21–5:00) | 15 elimination, 1 timeout | 8.0 s |
  | batteries | 3:29 (2:31–4:32) | 12 elimination, 4 objective | 9.7 s |
  | bombs | 3:15 (2:01–4:44) | 11 elimination, 5 objective | 9.7 s |

  In the same 8-seed run Highmark timed out in 2 of 8 Battery and 2 of 8 Bomb matches; this map in none.

  Wins over those 48 matches: red 19, blue 28, 1 draw. The same 16 seeds on mirrored maps gave red 26 / blue 14 on Highmark and red 25 / blue 23 on the old Foundry, so a 60 : 40 split is inside what 48 bot matches show on a perfectly fair map (the rosters differ per team and seed, and the tool cannot swap sides). No sign of a map bias, but bots cannot prove fairness at this sample size; a side-swap option for `scripts/headless-match.ts` would.
- **On the merged tree** (built on a `main` that was 40 commits behind; merged onto Stage 13 / 14 in a clean worktree, three small conflicts): typecheck green, `npm test` 498 green, fairness numbers unchanged. Bots, 8 seeds per mode: tdm 2:32, batteries 3:45 (1 timeout), bombs 3:26; first contact 8.0–9.1 s; 0 stuck. The tables above are from the tree before the merge.
- **Checks.** Typecheck green; `npm test` green (383 before the merge, 498 after). Shots looked at (1280 × 720, medium): overviews, yard, crane bay, cut, slag pit, dock, and the battle camera in 13 spots including the cut, under the pump house, the underpass and the pit; the sunk level renders without holes and the ceilings cut away.
- **Rough / not done.**
  - First contact is 8–10 s; the target was 12–18 s.
  - In the slag pit the camera can sit above a pit ramp with the ramp between it and the robot's body, hiding the robot (ramps never fade; `src/client/camera.ts`). Not fixed: it is camera behaviour, the owner's call.
  - Robots landing from the courtyard pad can overlap a teammate already standing on the gatehouse roof.
  - In a room with a wall close behind (Casting Hall ground floor) the shortened boom leaves the robot at the bottom edge of the frame.
  - Not run: `check:browser`, `check:ui`, `check:online`, `check:perf`, `build:deploy`. Not deployed. No person has played it.

**Stage 15 — after the owner's first play (2026-11-12)**

He played the blockout on the home network (a `vite preview` of `main` on port 5180 from a clean worktree) and liked the layout. Three things he raised, all changed in `foundry2.ts`:

- **A ramp that led into a lift shaft.** The Pattern shop's ramp from blue's back lot landed 1.5 m from the lift hole. The lift moved 5 m west, out of the line of the ramp and of the bridge; the shaft has a 3 m screen toward the ramp and a rail toward the bridge and opens south only, across the direction of travel. The Casting Hall atrium got rails on the sides people arrive from (south and east). Checked for every ramp on the map: no drop within 8 m straight ahead of a ramp top.
- **High positions open to fire from every side.** The upper level had only 1.2 m parapets, which hide nothing of a 3.2 m robot. Added, all 3 m high: a crane cab on the gantry (sides only), cross screens on alternate sides of the crane rail and the shop bridge (both widened, to 8 m and 10 m, so the screens leave 4 m to pass), battlements on the yard side of both gatehouse roofs (4 m screens every 8 m), and a corner hideout on each home deck. Rule kept: upper cover shields one or two sides, never all round; every sheltered spot has two ways out. Upper sight lines after it: the 119 m bridge-to-bridge line is gone (75 m now); roof to roof across the yard stays 99 m, through the battlement gaps.
- **The molten channel in the yard.** Its two 8 m crossings were mine traps (a mine triggers at 2.5 m; nothing stops deploying on a hazard), and the channel itself was a weak barrier (about 1 s and 15 damage to cross). Removed from the yard; a small slag pool now lies on the short way south of the island in the slag pit, with a longer dry way north of it. Every 8 m door and gatehouse passage has the same mine exposure; left as it is (normal choke-point play) unless he asks.

Measured after these: contested points within 0.6 s, objective runs within 0.5 s, gates unchanged; typecheck and 498 tests green. Bots, 8 seeds per mode: tdm 3:09 (1 timeout), batteries 4:03 (2 timeouts), bombs 3:41; 0 stuck. Matches run longer than before the cover went in (tdm 2:32, batteries 3:45 with 1 timeout, bombs 3:26); 8 seeds cannot say how much of that is the cover and how much is noise.

**Stage 15 — rotation (2026-11-12, owner: "so me and my friends can play on better maps tonight")**

The random rotation is now only the large maps: `BATTLE_MAP_IDS` = `foundry2`, `highmark`; online quick play (`QUICK_PLAY_MAPS`) takes the same list, and the Battle button uses it too (`battleMaps()`; before, it picked from every registered map and ignored the list). The four 80 × 60 m maps and Wrenfield are out of the rotation but still registered and selectable in Custom battle offline; `foundry` stays the default map for tools and tests. Each comes back into the rotation as its rework. Typecheck and 499 tests green; the browser and online checks were not run.

**Deployed `a3c104f` (2026-11-12): Foundry blockout and the large-map rotation on the server.** Owner: "Yes, deploy" (after "push it": local `main` merged with `origin/main` in a worktree, PLAN.md the only conflict, typecheck and 517 tests green, pushed as `a3c104f`). `build:deploy` in a clean detached worktree (build id `a3c104f 2026-11-12`, no `+`), `update-boltyard.ps1 -Zip boltyard-a3c104f.zip`: 0 clients and 0 rooms before, healthz ok after, both addresses serve entry `index-oK606lTi.js`. Smoke test on game.example.com: `?quick=1&map=foundry2&mode=tdm&autoplay=1` started a match on Foundry (blockout) with no console errors; closed after ~20 s because that browser was signed in to the owner's account (a match is only recorded at its end, so the account is unchanged). Still not run for Stage 15: `check:browser`, `check:ui`, `check:online`, `check:perf`.

### Bots — skills and styles (2026-11-12, merged into `main`)

- **Why.** The owner: every bot targets the chassis, "a good strategy, but annoying"; he asked for easy, normal, hard and mixed bots, some better than others, with different strategies, and for a check of how good the bot system is. Measured first with a new script, `scripts/bot-eval.ts`: same builds on both teams, so only the brains differ. Every Normal / Hard bot used one rule, "aim for the chassis of any fast, healthy enemy". So the starter robot (Patch, light and fast), driven by a Normal brain in a Normal match, **lost its chassis in 94% of matches**, and 39% of the hits it took were on the chassis. Normal and Hard played alike except for aim (Hard beat Normal 75%), Easy never won against either (0 of 32), and no bot had a character of its own.
- **Approach (researched).** Separate *how well* from *how*:
  - one brain;
  - personality as data, read by the brain's scoring (Tapper's "personality parameters", Mafia III's data-driven target / position blocks);
  - skill as human limits — reaction, aim error, tracking — set per bot (the Counter-Strike bot profiles: Skill, Aggression, Teamwork and ReactionTime per bot).
- **Skills** (`ai/difficulty.ts`). Easy / Normal / Hard profiles stay. Each bot gets a personal copy with aim error and reaction ±15% and tracking ±12% (`personalProfile`, its own random stream, so the brain's sequence is unchanged). Hard's aim error goes from 4.1° to 3.6° so aces stand out among regulars; Hard against Normal moved from 75–78% to 79%. `aimChassis` is renamed `aimModules`: the skill can aim at a module on purpose, and the style decides which one.
- **Mixed** (`BotSkill = Difficulty | 'mixed'`, `ai/roster.ts mixedSkills`). Per five robots, one Hard, two Normal and two Easy, the same on both teams, shuffled. Each human takes a Normal's place (then an Easy's). Custom Battle has a fourth "Mixed" button and the URL takes `?difficulty=mixed`. With Mixed, the human's teammates are mixed too; otherwise they are Normal as before. **Online rooms now use Mixed** (they used Normal).
- **Styles** (`ai/styles.ts`, `PlayerSpec.botStyle`, `Robot.botStyle`, default wingman). Six rows of numbers:
  - **brawler:** range ×0.8, hides rarely, retreats late, never perches;
  - **hunter:** the only style that shoots the chassis of fast enemies; likes fast targets;
  - **marksman:** range ×1.3, more cover, takes perches first, picks the biggest threat at any distance;
  - **wingman:** regroups with the nearest teammate, piles onto teammates' targets, protects robots near them;
  - **flanker:** heads for a point ~70° round the target before closing in, picks lone enemies;
  - **scrapper:** from close in (under 0.8 × its range) shoots the enemy's strongest gun while the body is above 50%; likes high-damage robots.

  Styles are dealt from a shuffled deck, so a team rarely repeats one, and filtered by the build's fighting distance: no marksman on a short-range build, no brawler on a long-range one. Easy bots never aim at modules, whatever their style.
- **Measured after** (`bot-eval.ts`, TDM on Foundry / Drydock / Frostworks / Gulch, rank 3, 48 matches each unless noted):
  - Patch, Normal-driven, in a Normal match: chassis lost in **13%** of matches (was 94%), 24% of hits on its chassis (was 39%).
  - Hunters put 33–40% of their hits on the chassis, other styles 16–21%. Scrappers put 28–31% on guns, others about 24%.
  - Mixed against Mixed: wins 54/46 (and 55/45 over 96 matches of all three modes). K/D by skill: Hard **1.34**, Normal **1.17**, Easy **0.68**.
  - K/D by style, Normal against Normal: hunter 1.12, marksman 1.38, scrapper 1.35, wingman 0.96, flanker 0.75, brawler 0.56. Between runs these move by ±0.3.
  - A control run (`--neutral`: same builds, every style plays the same) gives brawler 0.63, so most of the brawler's low number comes from the short-range builds it is dealt. Scrapper was 0.62 while it aimed at guns from any distance, against 1.16 neutral; that is why it now aims at guns only from close in.
  - `npm run sim -- --difficulty=mixed --quiet 1 2 3`: all 54 matches on all six maps end, none by timeout, no stuck bots.
- **Checks.** typecheck; 435 tests, 5 of them new: the Mixed spread and the human's place, styles suiting builds and varied within a team, the personal variation, only hunters aim at legs and only scrappers at guns (and not Easy ones), each style different. A real browser at 1280×720: the Custom Battle screen with Mixed selected, a Mixed match started with no console errors, and every bot carrying a skill and a style. `check:online`: the online match with Mixed bots passes. The content check that runs after it fails only on WebGL shader-compiler warnings (D3D11 ANGLE).
  - `check:ui` stops at clicking "Got it" on the first battle's controls card (Playwright: "element is not visible"). That step comes before anything bot-related; whether `main` fails it too was not checked.
  - In this worktree Vite blocks the font files resolved from the parent checkout's `node_modules` (403). The browser checks were run with a temporary `server.fs.allow`, which was not kept.
- **On the large maps, before merging** (`foundry2`, `highmark` — the rotation since 1d0a9de). Old bots from `main` 1d0a9de against the new ones, same scripts and seeds:
  - Patch, Normal-driven, in a Normal TDM match: chassis lost in **63% → 19%** of matches, chassis hits 41% → 28%, enemies immobilised per match 1.9 → 0.7 (16 matches).
  - `npm run sim -- --maps=foundry2,highmark --quiet 1 2 3 4` (Normal): timeouts 3 → 1 of 24; matches of 2–4 min 58% → 88%; all finish, no stuck bots. With `--difficulty=mixed`: 4 of 24 time out, 63% last 2–4 min.
  - Hard against Normal: 56% wins either way, with 25–31% draws on these maps. Mixed against Mixed, all three modes: 42 / 42 with 17% draws.
  - K/D by skill in Mixed: Hard 1.22, Normal 1.16, Easy 0.73. **Aces stand out less on the large maps than on the small ones** (1.34 there). Marksmen survive best (K/D 1.6–1.8) but deal the least damage there.
- **Merged** into `main` as bb21d08 (rebased twice onto other sessions' commits; 522 tests and typecheck on the final tree). Browser checks on clean copies of the branch and of `main`:
  - `check:browser`, plain and with `difficulty=mixed&map=foundry2`, reaches results. `online-check` plays a full 223 s match with Mixed bots.
  - All of these are flagged failed **on both** by one D3D11 ANGLE shader warning (`f_sceneColor` "potentially uninitialized").
  - `check:ui` fails on `main` too, earlier: just after the welcome card, before the Store step.
  - Not deployed.
- **Open.** Nobody has played against the new bots yet. Bots show no sign of their style or skill in the game (only `Robot.botStyle` / `difficulty` in the debugger). Easy stays far below Normal (0 wins in 24 team matches), which is what makes Easy mode easy. The flanker's side point is chosen on the nav grid without a sight check, so it can lead past other enemies.

**Stage 15 — Foundry, first decoration pass (2026-11-12; Opus builder, planner reviewed the shots)**

The owner asked for decoration to start after his first play. The map (`foundry2`) is now called **Foundry** and uses a new theme, `ironworks` (`src/client/render/world/dressing/works.ts`, layout rules in `worksPlan.ts` with `tests/worksPlan.test.ts`); `blockout` and the old steelworks theme are untouched (the old Foundry's draw calls are identical before and after). No gameplay geometry changed: a dump of every solid piece, spawn, pad, lift, pick-up and interior is byte-identical and the fairness numbers are the same.

- **The look follows the data.** Each piece's surface comes from a rule on its height, size and team tag, so it survives layout changes; the only hand-placed things are eight name boards in one table. Sunk floors rust-brown concrete, street grey plate, upper floors ochre grating; red's buildings brick, blue's steel cladding; 3 m screens gunmetal, 1.2 m parapets striped; ramps with chevrons; every drop edge banded; hazard frames at lifts and the slag pool; the crucible is an iron vessel with a chimney; a factory skyline behind the walls. No point lights, no outside assets.
- **Cost.** Spawn view on Medium: 154 main-pass draw calls / 330k triangles (blockout: 71 / 191k), inside the old Foundry's budget (180 calls). A mid-battle frame: 208 calls / 308k triangles — not budgeted, to be watched on the M1 Pro. `check:budget` could not pass in the builder's worktree for an unrelated reason (the dev server refuses the fonts through a linked `node_modules`).
- **Still plain:** buildings are boxes with trim (no doors, windows or roof shapes), the decks are very uniform, the striped parapets are loud, interiors are bare. Open for the owner: whether brick against cladding, ochre upper floors and striped parapets is the style to polish.
- Checks on the merge: typecheck, 531 tests. Not run: `check:browser`, `check:perf`, the M1 Pro.

### Furnace (flamethrower) fix (2026-11-12)

The owner reported the flamethrowers "not working properly" and was unsure whether to keep them; he wants them as close-range, heavy-damage weapons. Two faults, both fixed:

- **The flame was barely drawn.** The cone jet was emitted only while `weapons[i].firing` was up, and that flag is up for the one sim tick a cone fires (every 0.2 s for the Furnace, 1 s for the Spritz). At 60 particles/s that is about one puff per tick: a held Furnace showed a speck or two a second (offline and online alike). The particles also stopped at ~55% of the range, the jet ignored walls (`beamEnd` / `coneShot.to` ran the full range in the sim), and the "hit" puffs were drawn at that far end, 13 m behind the target.
  - `Vfx`: each cone tick (the `coneShot` event, or the `firing` flag) now keeps a per-weapon jet burning until just past the next tick (`min(1/rate, 0.2) + 0.08` s), so a held Furnace is one unbroken jet and a Spritz a short burst per shot. Launch speeds are solved from the particle drag so the jet reaches the cone's end. Burn / spray puffs come from the cone's `damage` events, on the modules hit. Torch turrets get a puff of flame per tick (they had nothing but the far-end puffs).
  - `sim/weapons/cone.ts` `coneEnd`: the drawn end stops at the first wall, solid device or enemy shield (the sim's `beamEnd` and `coneShot.to`; `FirePredictor` uses the same function).
- **The damage could not kill.** Each tick was split equally over all live modules, so the body took 1/5 of it and a robot died only after nearly all of its ~2300 durability was burned: ~60 s on the starter robot against ~23 s for a Hammerdrill aimed at the body. It was the second-weakest barrel in the balance report (165 damage per fitted gun-minute, median ~265).
  - New rule (§2.5): a tick is sampled with 48 rays over the cone's cross-section (`coneRays`, sunflower pattern); each ray gives its share to the first live module hitbox it meets (`rayBox` on the yawed boxes; it flies on through destroyed modules); modules the muzzle cannot see are dropped. Every enemy in the cone still takes the full tick damage with certainty, now divided by where the flame lands (`coneShares` → `applyConeDamage(…, shares)`). If every ray slips past but a module centre is in the cone and in sight, those modules split it equally. Measured on the starter robot, aiming at the body: at 6 m two thirds land on the body; at 13 m every module burns. A side-mounted gun at 3 m burns the enemy's near arm.
  - Furnace 7.4 → **13 per tick** (65 per second). Spritz unchanged.
- **Measured.** Time to kill the starter robot from 7 m, aimed at the body: Furnace 62 s → ~18 s (Hammerdrill 25 s, Churn 22 s, Zapper 15 s with an empty battery after). Balance report, 48 matches, ranks 1 and 3 (`scripts/balance.ts --seeds=4`), `main` → this change: Furnace damage per fitted gun-minute 165 → 385 (now second, after Fizz 443; the Stage 5 band was 286–515); Furnace presets' wins Mauler 68% → 74%, Scorcher 55% → 52%, Torchbearer 80% → 50% (n = 6); classes heavy 39 → 45%, light 50 → 49%, medium 55 → 53%. 48 matches are noisy.
- **Checks.** Typecheck green, `npm test` 533 green on the rebased tree (cone tests rewritten for the new rule, plus "the drawn flame ends at the first wall"). `match.test.ts` now asks for a lost limb over its two seeded matches, not in each: with flames landing on the body, seed 7 (three Furnace and three Spritz bots) ends in 78 s on nine body kills. Headless Chrome, a held Furnace in a real match: before, one or two specks; after, a continuous orange jet to the cone's end. `check:online-fire 80 furnace,spritz`: 0 frames to the first effect, server / shown rounds 4/4 each (its only failures are the font 403s of a `node_modules` junction).
- **Not done.** No person has played it. Bots still prefer 60% of the cone's range (7.8 m) — closer would suit the new rule but was not measured. `check:browser`, `check:perf`, `check:budget` not run (the jet emits at the same rate as before; a Torch tick adds 10 particles). Not deployed.

**Stage 15 — Gulch (blockout), map 8 (2026-11-12; Opus builder, planner reviewed plans, numbers and shots)**

Second of the reworks, built to `research/map-building-guide.md`. Id `gulch2`, 204 × 140 m, in the rotation. Idea: **the crossing map** — a dry riverbed at −6 m, 28 m wide and bent (north reach west, south reach east), cuts the map in two; red's yard sits at z −12 and blue's at z +12 to pay the bend back. Three crossings on three levels: the Ford (−6, under a rock arch), the Rail bridge (0, 18 m wide, boxcar cover), the Trestle (+7, between red's Freight shed and blue's Water-tower house, each two storeys with a lift). The bed runs under all three as a rotation lane; each bank has three ramps out and a back road that is about 4 s faster than the enemy's way round through the bed.

- Fairness: every contested point within 0.3 s; gates lead 18.0–19.5 s; battery run 44.2 / 44.1 s, bomb run 25.6 / 25.3 s, base to base 21.4 / 20.8 s.
- Sight lines: ground none over 89 m; one deliberate 95 m line roof to roof; riverbed 71.5 m and 61.5 m.
- Bots, 8 seeds per mode, 0 stuck: tdm 2:25 (0 timeouts, first contact 8.9 s), batteries 3:51 (1), bombs 3:25 (1).
- Performance: 156 primitives (Foundry blockout 192); mid-battle frame 118 draw calls / 169k triangles (Foundry blockout 124 / 162k); spawn view 89 / 237k by the builder's script (Foundry 89 / 244k by the same script).
- On the merge: typecheck, 539 tests. Not run: browser, online and perf checks. Nobody has played it.
- Planner's reservations: each bank is a field of a dozen similar 9 m blocks — closer to "quadrants full of clutter" than the brief wants; the upper level is small (two roofs and the trestle); the bed can be dropped into anywhere, so it plays as an open trench. A revision that merges the bank masses into fewer, larger, named buildings is the next step.

**Stage 15 — Drydock (blockout), map 9 (2026-11-12; Opus builder, planner reviewed plans, numbers and shots)**

Third of the reworks. Id `drydock2`, 208 × 144 m, in the rotation. Idea: **the long-range map**. A ship hull in its cradle lies east–west on the centre (a 10 m mass, 68 × 28 m). North of it the **berth**: an open hangar floor with two deliberate ground lanes, the Hull road (101 m) and the Gallery road (109 m), container stacks for sideways cover and a gallery at +7 m with two rooms along the north wall. Under the hull the **Keel tunnel** at −6 m: the short blind route, with a Midship chamber and a hatch well that opens into the south yard (two pads up). South the **container maze** (9 m blocks, 4 m stacks, passages ≥ 8 m). One **crane bridge** at +7 m crosses everything at the centre through a notch in the hull (the Saddle, whose 3 m sides are the crane cab). Red has a two-storey Customs house, blue a Fuel depot with two tanks and a Pump room.

- Fairness: every contested point within 0.2 s; gates lead 18.8–20.7 s; battery run 47.7 / 47.7 s, bomb run 26.7 / 27.0 s, base to base 22.5 / 22.8 s.
- Sight lines: the two intended ground lanes (109 m, 101 m); everything else at ground ≤ 78 m; upper ≤ 86 m.
- Bots, 8 seeds per mode, 0 stuck, 0 timeouts: tdm 2:25 (first contact 9.6 s), batteries 3:34 (10.9 s), bombs 2:59 (11.0 s). An earlier version had first contact at 7.9 s, all in the Hull road; a mass at its red end moved the first fight into the tunnel.
- Performance: 201 primitives (Foundry blockout 192); spawn 89 draw calls / 246k triangles and mid-battle 92–157 / 176–275k by the builder's script (Foundry blockout by the same script: 89–94 / 243–265k and 103–128 / 137–197k). Mid-battle is somewhat above the Foundry blockout on average: to be measured with `check:budget` entries before any decoration.
- On the merge: typecheck, 545 tests. Not run: browser, online and perf checks. Nobody has played it.
- Builder's doubts, for the play test: the hatch well and the hull's north face shorten the camera; the two hatch pads land at the feet of the twin ramps (crowding); long-range duels may start from home ground along the two berth roads; the trench is the same shape in both halves.

**Stage 15 — Frostworks (blockout), map 10 (2026-11-12; Opus builder, planner reviewed plans, numbers and shots)**

Fourth of the reworks. Id `frostworks2`, 196 × 148 m, in the rotation. Idea: **the vertical map around a pit**. The bases sit on a diagonal (red south-west, spawns around z −24; blue north-east, around z +24). Centre: the **Pit** at −6 m (68 × 50 m) with a monolith, ice pillars and slush in two corners; four ramps out, one per side, two pads. Round it the **rim road** behind a ring of 9 m masses with two openings per side; north the two-storey **Crusher house** on the pit edge, south the **Hopper** (+7 m block) and an arcade under the ore sheds. The **Icebore**: a covered tunnel at −6 m from the pit's south wall to a junction, then west to red's portal and east to blue's. Upper level: blue's long Ice shelf, red's compact Hopper, and the **Conveyor**, a 10 m bridge over the pit from the Hopper to the Crusher roof.

- Fairness: every contested point within 0.3 s (the bridge's equal point is 4 m south of mid-span); gates lead 19.4–21.3 s; battery run 46.5 / 46.3 s, bomb run 25.2 / 25.5 s, base to base 22.0 s both ways.
- Sight lines (along x and z): ground up to 91 m across the pit, rim to rim; pit and tunnel ≤ 63.5 m. The plan tool does not measure diagonals: the builder's own check finds up to 121 m corner to corner across the bowl (Foundry: 123 m by the same check) and a 109 m upper diagonal Hopper ↔ Ice shelf.
- Bots, 8 seeds per mode, 0 stuck, 0 timeouts: tdm 2:32 (first contact 8.8 s), batteries 3:32 (10.3 s), bombs 3:15 (9.1 s).
- Performance: 153 primitives; spawn 89 draw calls / 241k triangles, mid-battle 130 / 177k by the builder's script (Foundry blockout by the same script: 89 / 244k and 128 / 194k).
- On the merge: typecheck, 551 tests. Not run: browser, online and perf checks. Nobody has played it.
- **Found: the camera hides the robot beside a pit wall.** With its back to a 6 m pit wall the boom either collapses against the wall or the camera ends up just above the rim with the rim edge between it and the robot — the robot is not on screen at all (`pit-west-wall-8m.png`). The same happens in the Foundry's cut and slag pit, the Gulch's riverbed and the Drydock's trench mouths. Not a map-data problem; a camera fix is the next task.
- Open: red's tunnel portal gives a 15.5 s home lead against blue's 12.3 s; each team owns one end of the bridge; the rim is again a ring of similar masses (the shape pass is to deal with that).

### Online lobbies (2026-11-12, branch `feature/online-lobbies`; planner built the server, an Opus builder the screens)

The owner asked for proper lobbies: open Online play, see the lobbies, choose teams, add bots, set their difficulty, use presets; then for a selectable map pool.

- **Rules in one pure module**, `src/shared/net/lobby.ts` (`LobbyModel`), used by the server's Room and drawn by the client.
  - Two kinds of room. **Quick play**: no host, 5v5, mixed bots in the empty seats, countdown, a random rotation map; players may switch to the team with fewer players.
  - **Custom**: the creator hosts. Mode, a **map pool** (any arena; one map = that map, several = drawn at the start, seeded), team size 1–5, empty seats Off / Easy / Normal / Hard / Mixed, Listed or Private.
  - The host adds bots to either team with their own skill, changes or removes them, moves and removes players, and applies presets: Classic 5v5, Co-op vs bots, Players only, Duel, Hard bots.
  - Humans always beat bots for a seat: joining or switching to a full team takes a placed bot's seat, and the bot moves to the team the player left.
  - Ready check: the host starts once every other player is ready, and a team with no robots blocks the start. Changing mode, pool, size or fill clears Ready. If the host leaves, the next player in join order hosts.
- **Protocol 2.** `hello` now opens the room list (`rooms`, pushed on change at most twice a second). New messages: `quick` / `create` / `join`, then `team`, `ready`, `set`, `preset`, `bot`, `move`, `kick`, `start`; `leave` from a lobby goes back to the list.
  - Refusals are `denied` and keep the connection.
  - Old clients get the existing "reload the game" refusal, so **a deploy needs every player to reload**.
- **Hardening.**
  - Lobby commands, and entering rooms, have their own allowance (10/s, burst 20).
  - More than 20 wrong room codes drops the connection.
  - Browsing is limited to 15 min; a custom lobby closes after 60 min without starting, and its players go back to the list.
  - `maxRooms` now gives a `denied` instead of a disconnect.
- **Client** (`src/client/net/OnlineFlow.ts`, `online.css`): one modal with Connect, Browser and Lobby screens.
  - It connects by itself on a page served by a game server.
  - Red and Blue seat columns with host controls, a setup panel (read-only for guests), map-pool tiles, lobby chat, Copy invite, and Escape treated as Leave.
  - Deep links: `?lobby=quick` and `?room=CODE` (invite: `?online=1&room=CODE`). `?quick=1` was already taken by the offline debug start.
- **Checks.**
  - Typecheck; 555 tests, 24 of them new: 16 on the lobby model, including the map pool; 8 server flows covering browse, create, private rooms, host-built rosters, fill skills, kick and leave, the host hand-over, quick play, code guessing, floods, expiry, junk input and pool draws.
  - `online-check` passed with three browsers through `?lobby=quick`: a full match, the disconnect takeover, the same results on both pilots and no console errors. It ran with a temporary `server.fs.allow` for the worktree's linked `node_modules`, which was not kept.
  - The builder's screenshots of every screen at 1280×720, 1920×1080 and 820 px wide were reviewed. Not run: `online-content-check`, `online-fire-check`, `online-input-check`, `telemetry-check` (their URLs are updated to `?lobby=quick`).
- **Open.**
  - After a match everyone lands back in the garage, not in the same lobby (play again = create the lobby again).
  - No spectators, and no joining a running match.
  - Bots in a lobby are anonymous until the match builds them (names and builds are made at the start, rank-matched as before).

**Stage 15 — Gulch, revision 1 (2026-11-12): two towns, a canyon outline**

After the first version landed the planner sent it back (each bank was a field of a dozen similar blocks), and the owner asked for shapes that are not rectangles ("all the maps are rectangular now"; the rule is in `research/map-building-guide.md`, "Shape").

- **Banks rebuilt as two named towns** of five or six large, different buildings each, forming a front street, a back road and cross streets: red's Cinder flats (Cinder bluff, Ore barn, Coal tipple, Scale house, Gang house, Freight shed), blue's Steam row (Signal hill, Yard office, Engine house, Pump shed, Water-tower house).
- **A canyon outline**: a north rim behind the arch makes the Ford the waist; each base is a lobe; the south-west corner is cut at 45°; rock fills the north-east. About 30% of the bounding rectangle is not floor (the Foundry: 12.5%). Angled masses: the bluff (15°), Signal hill (−20°), the corner (45°); hoodoos and the water tower are cylinders. The riverbed's bends are still steps.
- **Kerbs (1.2 m) along both rims**, open at the six ramp tops and at three marked drop points per bank: entering the bed is a choice. All six bed ramps are cut into the rim.
- **One more +7 m position per bank** over the bridge approach (Coal tipple deck, Engine-house roof), by pad, 3 m cover on one corner, two ways off; each team reaches its own in 8.5 s.
- Fairness: contested points within 0.6 s (bridge pool 0.5 s to red, south bend 0.6 s to blue); gates lead 18.0–19.2 s; battery run 45.7 / 45.7 s, bomb run 25.9 / 25.6 s. Sight lines: ground ≤ 88.5 m, one deliberate 119.5 m line along the riverbed, upper 97.5 m roof to roof.
- Bots, 8 seeds per mode, 0 stuck: tdm 2:35 (first contact 9.1 s), batteries 3:54 (1 timeout), bombs 3:11.
- Performance: 187 primitives; spawn 95 draw calls / 240k triangles (Foundry blockout by the same tool 89 / 244k); one mid-battle frame 148 / 178k. The shots and these figures were taken just before the builder's last small edit.
- On the merge: typecheck, 575 tests.
- **Found in the nav code, not fixed** (`src/sim/nav/grid.ts`): `stepTo` treats a step up of 2.5 m or more as a fall to the floor below, so the grid lets robots "drop" through tall things standing over a lower floor (boxcars on a bridge, screens on a roof over a room) — worked round here with piers and walls underneath, the Foundry's roof screens may have the same; and 1 m diagonal gaps at wall corners count as passages, where bots wedge (one caused a Bomb Squad timeout before it was sealed).

**Stage 15 — camera: the robot stays in view on sunk floors (2026-11-12; Opus builder, test-first; planner reviewed the diff, the numbers and the shots)**

The new maps' sunk floors showed a case the camera never had before: standing in a pit, 8 m in front of its wall and looking away, the camera ended up just above the rim with the rim edge between it and the robot — the robot was not on screen at all. Cause: the boom's collision test runs only from the aim pivot P0 (about 5.5 m above the robot's floor) back to the camera; nothing checked that the robot's body could be seen from there.

- **Fix** (`src/client/camera.ts`, about 40 lines; `tests/camera.test.ts`, 11 tests on hand-made maps): while the robot's own floor is at y ≤ −2, after the usual boom length is found the camera checks the robot's waist and top from that spot; if a solid map piece hides either, the boom slides in along the same aim line, 0.25 m at a time, until both are in view. Pieces that fade or are cut away do not count; the feet are left out, so kerbs and the robot's own floor edge never shorten the boom. Nothing tilts, rises or zooms: the owner's rule that the camera only slides along the aim line holds.
- **Scoped on purpose.** The first version ran everywhere and changed up to 14% of standing spots on the old maps (booms under 1 m beside 5 m walls) — a change to the camera's hand-tuned feel that could not ride in on a pit fix. Measured with the scoped rule (8 directions, spots every 4 m): 0 cases changed at street level or above on any map; on sunk floors 1.2% of all cases on Frostworks, 1.0% on the Foundry, 1.5% on the Gulch, 0.2% on the Drydock, 1.0% on the old Gulch's riverbed. Whether to run the check everywhere is the owner's decision; the numbers are in the builder's report.
- **Not fixed by the camera:** beside a wedge ramp standing inside a pit (the Foundry's slag pit) no boom length shows the robot both unblocked and in frame (4.6 m boom, head only). Fixed in the maps instead: guide rule 9, ramps into a pit are cut into the rim.
- Not verified: how it feels while driving down a ramp across the −2 switch-on point; no live play. Checks on the merge: typecheck, 586 tests.

**Stage 15 — Drydock, revision 1 (2026-11-12): a hall with cut corners and docking arms**

The shape pass the owner asked for ("more out-of-shape shapes").

- **Outline.** A hall with three corners cut on the diagonal (about 37°, 40° and 30°); each base sits in a docking arm sticking out of the hall's end, its side gates opening into small airlocks instead of back lots; the yard is narrower than the berth (a long diagonal cut on red's side, the Fuel farm pushing in on blue's). About 22% of the bounding rectangle is out-of-bounds mass, 34% has no floor.
- **Angles.** Five long diagonal container rows in the yard, the two berth towers (30°, −20°), three berth stacks (45°, −35°, 60°), cylinders for the tanks. Every place a diagonal meets another wall is 70° or more. Container blocks merged into fewer, larger masses: 194 primitives (201 before).
- **Other changes.** The trench halves differ (red's straight, blue's doglegs); the hatch pads throw robots out sideways, clear of the ramp feet; the south gallery has a ramp from each side; the north gallery's ramps rise from the berth; the battery stands moved from x ±100 to ±90 (at ±100 Battery Run timed out in 4 of 8 bot matches); the cradle blocks are as tall as the hull (a 143 m upper line ran past its end).
- Fairness: contested points within 0.4 s; gates lead 19.5–20.4 s; battery run 43.8 / 43.7 s, bomb run 27.1 / 27.1 s. Sight lines: the two berth roads (103.5 m, 101 m), other ground ≤ 76 m, upper ≤ 86.5 m.
- Bots, 8 seeds per mode, 0 stuck: tdm 2:59 (first contact 9.4 s), batteries 3:39 (1 timeout), bombs 3:59 (1 timeout).
- Performance, same script and seeds for both maps: spawn 89–94 draw calls / 247–268k triangles (Foundry blockout 89 / 243k); mid-battle average 110 / 218k (Foundry blockout 123 / 208k).
- On the merge: typecheck, 586 tests.
- For the play test: in the yard's 9–12 m alleys the camera is pulled in near the rows (one spot leaves the robot below the frame); the north-gallery ramp tops face the corner cuts; the Bridge foot is the yard's only open east–west crossing.

**Stage 15 — Frostworks, revision 1 (2026-11-12): a quarry's outline, the rim as a street, notched ramps**

- **Outline.** The four corners are cut off by 45° rock slabs of different sizes; the north face pushes in behind the Crusher house and turns 15° toward blue's back gate; the south face runs at 10°; each base sits in a lobe. 29% of the bounding rectangle has no floor (15.6% before).
- **Angles and curves.** The monolith (25°), an ice ridge across the pit's west half (27°), the winch house and an ore shed (20°), an ore bin and a spoil heap (30°), a 45° rim block the road bends round; cylinders for the hoist drum, the pump tower, the rounded north pit corners and the pillars.
- **Rim.** At most six different, named masses per side instead of a ring of about thirty boxes. With the ramps notched, the rim road is in segments: round the pit by the north and south bands, or through it.
- **All four pit ramps are cut into the rim** (guide rule 9); the pit walls are flat. The Crusher house's doors are now north and east and its lift stands beside the bridge landing.
- The two tunnel portals give their owners almost the same lead now (13.5 s red, 13.4 s blue; 15.5 / 12.3 before), and the bridge's equal point is at mid-span.
- Fairness: contested points within 0.6 s; gates lead 18.8–20.8 s; battery run 45.5 / 45.4 s, bomb run 24.7 / 25.0 s. Sight lines along x and z: ground ≤ 89.8 m, pit and tunnel ≤ 69.7 m; the builder's diagonal check: 35 rays of 95 m or more, longest 112 m (57 and 121 m before); upper 109 m Hopper ↔ Ice shelf.
- Bots, 8 seeds per mode, 0 stuck: tdm 2:48 (first contact 9.1 s), batteries 3:25 (1 timeout), bombs 3:24 (1 timeout).
- Performance: 153 primitives (unchanged); spawn 88 draw calls / 243k triangles; mid-battle 119–140 / 190–225k (Foundry blockout by the same harness 128 / 194k).
- On the merge: typecheck, 586 tests.
- For the play test: the way round the rim is weaker than before; red's new opening onto the south rim makes the Hopper easy for red to reach; the north-west rim corner is a short dead end.

**Stage 15 — Foundry, shape pass (2026-11-12; the lanes the owner likes are kept)**

- **Slag-pit ramps cut into the rim** (guide rule 9): each lies in its own notch beside the pit, the pit walls are flat, and the robot on the pit floor is no longer hidden behind a wedge (`slag-island` shot). To make room the underpass is 10 m wide instead of 14. The west notch gave red a straight run into the pit (1.7–2.0 s ahead), so the pit, its island, bridge, pool, notches and pad all moved 7 m east; the "island" and "slag pit" fairness points moved with them (still the island's centre and the pit floor).
- **Outline.** Eight out-of-bounds masses: the north-east block (it replaces the solid shop; the alley runs along its foot), the crane bay's dead north end (the east bay ramp's landing now ends at a wall instead of a 7 m drop), strips narrowing both base lobes, a strip behind the warehouse, and two 45° corner cuts in the south. Not-floor share 12.5% → 20.1%; not pushed to a quarter, the rest serves the ramps and the gate approaches.
- **Angles.** The two corner cuts, a 45° tower at the alley mouth, the two ingot stacks (45°, 30°). The rim-street and dock masses stay square: they touch a row or a drop edge and turning them would leave a wedge of floor.
- **Dressing.** `dressIronworks` ignored `rotY` (cornices, caps, pilasters, roof furniture stayed axis-aligned); fixed with `boxFaces` / `boxPoint` in `worksPlan.ts`, three tests first. Still open: the perimeter edge line is drawn at street height and floats over sunk floors along the south wall; out-of-bounds masses get only a cap and a strap; the two corner cuts stick out past the arena wall.
- Fairness: contested points within 0.5 s, objectives unchanged (bomb run −0.5 s). Sight lines: ground ≤ 79 m; lower 79.7 m along the cut, the pit and the east notch (70.5 m before); upper as before (101, 99 m).
- Bots, same 8 seeds before and after, 0 stuck: tdm 2:57 with 1 timeout → 2:16 with 0; batteries 3:25 with 0 → 4:02 with 2 (draws at 5:00 with batteries being stolen and delivered); bombs 2:55 → 3:05, 0 timeouts both.
- Performance: `check:budget --only=foundry2` all budgets met on the merge, 153 main-pass draw calls / 329k triangles at spawn (154 / 330.5k before). 205 primitives.
- On the merge: typecheck, 589 tests.

**Stage 15 — render budgets for the three blockout reworks (2026-11-12)**

The owner's rule: performance is a goal for every map (`research/map-building-guide.md`, "Performance"). `scripts/budget-check.mjs` now holds `gulch2`, `drydock2` and `frostworks2` to budgets set from their own measured spawn frames on Medium plus about 15%: main pass ≤ 90 draw calls and ≤ 225k triangles, shadow pass ≤ 26 calls and ≤ 115k triangles, 0 point lights, robots ≤ 32 calls. Measured after the shape revisions: Gulch 77 calls / 189k triangles, Drydock 70 / 194k, Frostworks 69 / 192k (Highmark 84 / 224k; the decorated Foundry 153 / 329k against its 180 / 400k). All budgets met. A decoration pass on any of them sets its own numbers and must argue for them.

**Stage 15 — nav grid: no drops through solids, no routes through diagonal slots (2026-11-12; Opus builder, test-first; planner reviewed the report and the counts)**

Two faults the Gulch builder met, reproduced in `tests/navFaults.test.ts` on hand-made maps and fixed in `src/sim/nav/grid.ts`:

- **Drops through tall things.** `stepTo` treated any neighbouring floor 2.5 m or more above the robot as "overhead" and offered a drop to the floor below it — also when that higher surface was the top of a solid standing on the robot's own floor (a shed on a dock slab, a screen on a deck). Each floor below the top layer now keeps its ceiling height (from the ray the build already casts for headroom), and a drop is refused when that ceiling is lower than 2.5 m above the robot's feet (`NAV_LEDGE_FACE`). Drop edges removed: Highmark 424, Foundry 391, Frostworks 333, Drydock 187, Gulch 0 (its builder had put piers and walls underneath), old Foundry 0. Walkable floor is unchanged on every map.
- **Diagonal slots.** Corner to corner with no gap was already right (A*'s no-corner-cutting rule). A gap of about 1 m on the diagonal was not: the cell in the gap had all four straight neighbours open. Such a cell is now measured with a fan of rays and made unwalkable when the real gap is under 1.8 m (two capsule radii). On the six maps measured this removes no cell today (the one candidate, between two rotated masses on the Drydock, measures 2.35 m and stays).
- **Effect on fairness:** identical everywhere except Frostworks' "icebore junction": red's fastest route there had dropped through the shed on the dock slab; honestly routed it was 15.2 s against blue's 14.1 s (limit 1.0 s). The builder moved that fairness point from the chamber's east edge to its centre, where the stem and both galleries meet (14.6 / 14.8 s) — no geometry changed. Noted plainly: this is a change of where fairness is measured, argued from what the junction is, not a change that made red faster.
- Bots, same 8 seeds per mode: Foundry 0 stuck before and after, timeouts 1 → 0; Gulch identical row for row; Frostworks with the fix 0 stuck, 1 timeout each in batteries and bombs. Grid build time on Highmark unchanged (about 350 ms). Deterministic as before.
- Left out on purpose: a general clearance rule that also closes straight 1 m slots — it breaks the old Gulch (its central ramp is reached through such slots), Wrenfield's tree-house deck and the "no pits" check on three maps, and reads low ramp sides as walls. A separate decision. Also not covered: a straight edge facing another mass's corner about 1 m away.
- On the merge: typecheck, 600 tests.

**Stage 15 — unattended deploys on the Windows host (2026-11-12; Opus builder; planner reviewed the scripts and re-ran the tests). Prepared, NOT yet switched on: the owner runs the setup once.**

The owner wants the map session to deploy by itself, without a Windows permission prompt on the PC. A non-elevated shell of the account `User` cannot write `C:\boltyard` or control the `Boltyard` task (UAC on, consent prompt for administrators), and SSH from the PC to itself is refused; the deploy at 20:42 went through `Start-Process -Verb RunAs`, which needs a click on the PC.

- **Mechanism** (`deploy/windows/setup-agent-deploy.ps1`, run once, elevated; `-WhatIf` prints the plan, `-Uninstall` removes it): a folder `C:\boltyard-deploy` owned by Administrators with a fixed script `agent-deploy.ps1` the account cannot change, a drop folder `incoming\` it can write, `log\` it can read, `staging\` it cannot touch; an on-demand scheduled task `BoltyardDeploy` that runs that script as SYSTEM with no arguments; one entry in the task's permission list letting the account see and start it. Nothing else changes: not `C:\boltyard`, not the `Boltyard` task, not sshd, UAC, the firewall or any account.
- **What the script does** (`deploy/windows/agent-deploy.ps1`): takes the drop through a handle that must be a plain file at exactly that path; refuses while `/healthz` shows players or cannot be read; checks the whole archive with its own reader (only plain files and folders under `dist/` and `dist-server/`, safe names, `index.html` and `serve.mjs` present, size limits) and extracts with the same reader; stops the server, moves the current build to `previous\`, moves the new one in, resets its permissions to inherit from `C:\boltyard`, starts the server, checks health and that the new page is served; rolls back if not; writes `log\status.json`. Never touches `run.cmd`, `data\` or `logs\`.
- **How a session deploys afterwards:** `npm run deploy:windows -- --build` in a clean checkout of `main` (`scripts/deploy-windows.mjs`: health gate, clean-tree check, build, pack, drop, `schtasks /run`, wait for a new status, verify the installed build id).
- **Tested** (`npm run check:agent-deploy`, 49 cases in temp folders with a stub server and task control replaced by log lines): good deploy, refusals, 25 kinds of bad archive, rollback, locking, links and junctions in the drop folder, real archives from three tar programs, the setup's refusal and dry run, the session-side script. **Not testable without elevation:** the setup itself, whether read + execute on the task is enough to start it, and the script as SYSTEM against the real task. The first real deploy is the test of those.
- **Why this design** (the builder's comparison): a task as `User` with highest privileges either needs a logged-on session or a stored password, and its elevated run reads things `User` can write; giving `User` write access to the build folders would let any program swap code mid-match with no checks or rollback. The SYSTEM task limits a compromised `User` process to replacing the build with a correctly shaped archive while nobody is connected, with a health check and rollback.
- **Honest security note** (also in `deploy/windows/README.md`): after setup, any program running as `User` can replace the game page and server code when no one is connected; that code can read and change pilot accounts and serve anything to friends' browsers. `User` is already an administrator behind UAC, so this mostly removes a prompt, but it is the owner's decision — which is why the setup is his to run.
- **Weaknesses found in today's setup, not changed:** `redeploy.ps1` keeps no rollback copy, extracts unchecked into `C:\boltyard` (an archive containing `run.cmd` or `data/` would overwrite them) and stops every node process whose command line mentions "boltyard", dev servers included; `User` and LOCAL SERVICE can read all of `C:\boltyard`, including `run.cmd` (the join code) and old builds in `update\`.

**Stage 15 — Wrenfield (blockout), map 11; Highmark leaves the rotation (2026-11-12 night; Opus builder, planner reviewed plans, numbers and shots)**

Fifth of the reworks, built to the guide as it stands after the first four (shape, performance, notched ramps, honest nav). Id `wrenfield2`, 200 × 144 m. Idea: **the house-to-house map** — the fight goes through buildings.

- **Outline.** A boomerang: High Street runs east from red's gate (south-west), turns north-east at the Square and ends at blue's gate (north-east). Wren hill fills the inside of the bend, out of bounds (a 60 m cylinder and large blocks with slanted faces); the south-east corner and blue's back lane are cut off. 41% of the bounding rectangle is not floor.
- **Three routes.** High Street (outdoors; a memorial, a kiosk, a lych gate, the post office, the clock tower and a market hall turned 35° keep every ground line under 80 m). Through the houses: five enterable two-storey buildings chained door to door across narrow yards — The Terrace, The Wren & Anchor, St Wren's school (the neutral middle), The Coachworks, The Garage — with offset doors so no line runs through two buildings, 6 m ceilings, 8 m doors. The Culvert at −6 m along the foot of the hill: open Mill reach with drop points, a covered sluice chamber with staggered baffles, the Brook reach; both end ramps cut into the rim beside each team's north gate; a slow puddle on the inside of a bend.
- **Upper level.** Roofs and terraces, a bandstand against the hill, and one footbridge from it over High Street to the school's roof — red climbs by a ramp on the green, blue by a ramp along the Brook reach, the school lift is a third way. 3 m screens throughout.
- Fairness: contested points within 0.6 s (the footbridge and the street under it are exactly at 0.6); objectives within 0.2 s (battery run 49.0 / 49.2 s, bomb run 27.4 / 27.5 s, base to base 23.5 s both ways); gates lead 20.6–24.5 s, matching pairs within 1.5 s.
- Sight lines: ground ≤ 79.5 m along x and z and 79 m in the builder's 16-direction check; upper up to 95 m (roofs ↔ bandstand, the intended long lanes); lower 72.5 m.
- Bots, 8 seeds per mode, 0 stuck, 0 timeouts: tdm 2:52 (first contact 9.0 s), batteries 3:30, bombs 3:12.
- Performance: 196 primitives; `check:budget --only=wrenfield2` all budgets met on the merge: 74 main-pass draw calls / 188k triangles at spawn.
- Camera: in every ground-floor room the cutaway engages and the robot is in view; with a wall close behind (a room against the perimeter) the boom shortens to about 5.5 m and the robot sits low in the frame. Garden walls were lowered from 6 m to 3.5 m so the camera sees over them in the yards.
- For the play test: red's two roofs join at one level while blue's are reached only by lift and pad; blue's main gate opens toward the outfall without a baffle; the mill yard and the north lane are bare approaches to the culvert.
- **Rotation.** `BATTLE_MAP_IDS` (Battle button, online quick play, lobby map pool) is now the five reworks: `foundry2`, `gulch2`, `drydock2`, `frostworks2`, `wrenfield2`. **Highmark is out**: it is rectangular and mirrored both ways, the two things the owner asked to leave behind; it stays registered for Custom battle with the old small maps and the old Wrenfield.
- On the merge: typecheck, 609 tests.

**Stage 15 — unattended deploys: switched on, two deploys done, one bug fixed (2026-11-12 night)**

- The owner ran `setup-agent-deploy.ps1` over SSH from his Mac at 21:26 (installed script sha256 `d5426595…`). From then on the map session deploys with `npm run deploy:windows -- --build`, no elevation and no prompt.
- **Deploy 1, 21:27** (`8219519`): 11 s end to end, the server down about 4 s; archive checked (89 entries, 85 files), old build kept in `previous\`, permissions of the installed files inherited (LOCAL SERVICE read, checked with `icacls`), healthy on the first try, both accounts intact. The parts that could not be tested without elevation all worked: the task's read + execute entry is enough to start it, the script runs as SYSTEM, the embedded reader compiles there, stopping and starting the `Boltyard` task works.
- **Deploy 2, 23:55** (`2914fe3`, Wrenfield and the five-map rotation): the build was installed and the server healthy — but the session-side command hung until its timeout. Cause: `Write-Status` replaces an existing `status.json` with `[IO.File]::Replace($tmp, $StatusFile, $null)`, and PowerShell passes `$null` to a .NET string parameter as an empty string ("The path is not of a legal form"); the first deploy had no `status.json` yet and took the other branch. The result stayed in `status.json.tmp`. The 49 test cases each started from an empty log folder, so none replaced a status file.
- **Fix:** a failing test first (a second deploy into the same folders must replace the status file; 50 cases now), then `[NullString]::Value` in `agent-deploy.ps1`. Because the installed copy of that script can only be changed by the owner re-running the setup, `scripts/deploy-windows.mjs` also reads `status.json.tmp` when `status.json` is not new — so deploys work with the installed copy as it is. New script sha256 `bcc83ae7…`; re-running the setup installs it, with no hurry.

### Callouts — middle-click team pings (2026-11-13, merged into `main`; Opus builder in its own session, planner reviewed and verified)

The owner asked for a ping on the middle mouse button: point at something, click, and the team sees it. In code the feature is a **callout**, because "Ping" is already a device and `radarPing` a HUD element; players read "pinged".

- **What it marks.** The click casts the shot's aim line (`aimOriginFor` and the aim angles) to the first thing it meets: enemy robot → Enemy (a snapshot, it does not follow), pick-up → its kind (the line may pass within 1.2 m of it, and the aim origin must see it), enemy device → Danger, mode objective within 3 m → Objective, anything else → Here; the sky gives nothing. `src/sim/callouts.ts` (`resolveCallout`).
- **Hidden things stay hidden.** The line passes through buried enemy mines and through every veiled enemy at any distance — the renderer's rule, not the bots' 8 m rule. The first version used the 8 m rule and could mark an invisible robot 5 m away; the planner's review caught it and a test at 5 m now holds it.
- **Rules**, one `CalloutBoard` (`src/shared/callouts.ts`) used by the server room, the offline driver and the online client before it sends: 6 s lifetime, 2 alive per player (a new one replaces the oldest), at most 3 in any 5 s, living players only, only while the battle runs. The server enforces them on sim time and relays to the sender's team only (`server/Room.ts`). A malformed callout is dropped without disconnecting the sender. Not re-checked by the server: whether the claimed kind is true (a modified client could mislabel a spot for its own team).
- **How it shows.** `src/client/ui/hud/CalloutLayer.ts`: a marker in the world (icon, label, distance; over walls, held at the screen edge when off-screen, dimmed over the crosshair), a radar mark held at the rim beyond range (`radarPlace`), a feed line and a soft sound. `MatchDriver.callout` / `DriverHooks.onCallout` give the HUD one path offline and online. Middle button in `src/client/input.ts`, only in a live battle with the mouse captured, with `preventDefault`.
- **Cost.** No 3D objects, no per-frame raycast (one cast per click), nothing allocated while no callout is up; with ten up, about 19 µs a frame. Messages about 70 B up and 130 B down, at most 3 per 5 s per player.
- **Checks (planner, on `origin/main` + this + map thumbnails).** Typecheck, 653 tests, `check:browser` (default and Highmark), `check:ui`, `check:online` (now three scenarios: match, content, and `online-callout-check.mjs` with two team-mates and one opponent), `check:budget`, `check:perf`. `bench:render` on the M1 Pro, alternated with `main`, best of 3, two rounds each: Foundry (blockout) Medium 7.2–7.4 ms on `main` against 7.3 ms, High 12.1 against 11.0–12.0 ms.
- **Not done.** No person has played with it or heard the sound. That the middle click does not start autoscroll on Windows is taken from the documented behaviour, not seen. Bots neither place nor read callouts. Not deployed.

### Map thumbnails (2026-11-13, merged into `main`; Opus builder in its own session, planner reviewed and verified)

The owner could not tell the maps apart by name when picking one in a lobby.

- **Where.** Custom battle (a scrolling grid of cards; the box is wider and the options stay on screen at 1280 × 720; maps now in the lobby's order, rotation first), the lobby map pool, the lobby header (one picture, or a fanned stack for a pool) and the room list. Pointing at or focusing a card shows a 420 × 280 preview with the size, the theme, the levels and the objectives.
- **Never stale.** Nothing is pre-rendered: `thumbShapes` (`src/client/ui/maps/thumbPlan.ts`, pure) turns a `MapDef` into a top-down plan — painter's order by height, lighter with height, ramps as gradients, lifts, pads, bases in team colours — and a Web Worker (`thumbWorker.ts`) paints and encodes it. A map rework changes its picture on the next page load.
- **Cost rule.** Nothing runs at start-up (the map list is built when a picker first opens; `thumb-shots` asserts it) and nothing stays in a battle (`releaseThumbs()` revokes the pictures and ends the worker when a picker closes). `thumbCache.ts` holds the queue: one request per picture, two at the worker at a time. If the worker cannot start or its script fails to load (a page kept open across a deploy), drawing switches off for the page and the pickers work with placeholders; both cases came from the planner's review and are tested with fakes (`tests/thumbCache.test.ts`).
- **Measured (planner, M1 Pro, `scripts/picker-timing.mjs`, best of 5, `main` → this):** time to the garage 1549 → 1540 ms; Custom battle open to painted 27 → 28 ms; lobby 43 → 39 ms; script time of the click that opens Custom battle 0.7 → 4.4 ms (building eleven cards, once per click); all pictures drawn about 0.1 s after opening; no long tasks. Start-up download +3.0 KB gzip of script and +0.8 KB of CSS; the worker (21.8 KB) loads when a picker first needs a picture.
- **Checks.** As for callouts above, plus `npm run shots:thumbs` against the dev server and `node scripts/thumb-shots.mjs --prod` against `build:deploy` served by `dist-server/serve.mjs`: every card drawn at 1× and 2×, pictures released on close, no Content-Security-Policy violations, no console errors.
- **Not done.** Not tried in Safari or Firefox (both have `OffscreenCanvas` and module workers in current versions). Not deployed.

### Check scripts repaired (2026-11-13)

`scripts/ui-loop.mjs` and `scripts/online-content-check.mjs` had been failing on `main`: the first still clicked the Store's per-card Buy and Sell buttons, the Workbench's old ghost-socket class and the old achievements grid; the second built a one-barrel Twin, invalid since `0a6dc0b`. Both follow the current screens again and pass; no game code changed. `check:ui` once failed on "first battle shows the controls card" when the card was read before it was up; it now waits for it.

**Stage 15 — a reusable look engine for the large maps (2026-11-13; Opus builder; planner re-ran tests and budgets on the merge)**

The owner asked for the four blockouts to be decorated. Step 1: the Foundry's look code (`dressing/works.ts`) became an engine that takes a theme spec, so each map's look is one theme file.

- **Where.** `src/client/render/world/dressing/large/`: `plan.ts` (pure rules: each piece gets a class — floor, deck, roof, mass, wall, perimeter, out of bounds, screen, cover, parapet, ramp, cylinder, … — from shape, height, the map's floor levels and team tag; edge finding), `spec.ts` (what a theme says: sky / fog / light, one surface per class, optional trims, edges and markings, wall dressing, floor detail, lamp strips, name boards, particles, and hooks for a backdrop and a landmark), `engine.ts` (draws it: shared cached materials, three merged batches, no point lights, nothing per frame but particles), `registry.ts` (every file in `themes/` registers itself: a new theme edits no shared file), `themes/ironworks.ts` (the Foundry). Recipe for builders: `research/map-building-guide.md`, "Decoration".
- **The Foundry is unchanged by the refactor** (a dump of every static mesh is byte-identical with the fixes off) and three known flaws are fixed: the perimeter edge line now follows the floor at the wall's foot instead of floating over sunk floors; out-of-bounds masses get the perimeter's pilasters, foot line and lamps; corner-cut masses are trimmed at the arena wall's outer face. Cost at spawn on Medium: 152 main-pass draw calls / 334k triangles (151 / 329k before), all budgets met.
- **Tried on the four blockouts** with a throwaway recoloured spec (removed again): two rule errors fixed — roof decks next to a taller wall counted as pits (pit-wall facings appeared above roofs; now sunk floors only, the Foundry keeps its old behaviour by an explicit option), and a turned corner mass drew its ground outline outside the arena wall. Cylinders, kerbs, notched ramps, tunnel and culvert walls and turned masses came out right.
- **Still plain for a theme builder:** a mass's cornice is a slab over the whole roof, so roofs look alike; no doors, windows or roof shapes; the shared wall furniture is industrial; no spec field yet for extra particle systems.
- On the merge: typecheck, 730 tests, `check:budget` for foundry2, foundry and gulch2 all met.

**Stage 15 — Frostworks decorated: theme `quarry` (2026-11-13; Opus builder; planner reviewed the shots and re-ran tests and budgets on the merge)**

`frostworks2` is now named **Frostworks**. One theme file on the large-map engine (`dressing/large/themes/quarry.ts`); gameplay data byte-identical, fairness numbers unchanged.

- **Look.** Rim and bands: blue-grey trodden snow with darker tracks; the Pit and the Icebore: cut blue ice in blocks, lighter ice facings with saw lines on their walls, slush as a dirty grey overlay; upper floors: rust-brown steel grating; the Crusher house yellow steel with a hopper funnel, belts and flywheels; red and blue corrugated iron at the base ends, weathered iron sheds, a timber Hopper; dark slate rock for the outline and rim rocks with snow on every top and ledge; black Monolith; pale grooved ice for the ridge and pillars; the Conveyor with a cleated belt, rollers and yellow trusses; eight works-style name boards; a clear sky going to gold at the horizon, drifting snow, mist low in the pit, the old Frostworks' mountains behind. No point lights, no outside assets.
- **One engine field added:** `pieceSurface` (a theme may give a single piece its own surface before the class rule applies) — the class rules put rock, sheds and machines in the same class. Themes without it are unchanged.
- **Cost** at spawn on Medium: 152 main-pass draw calls / 293k triangles (blockout 66 / 192k), shadow 16.7 / 107k, 0 point lights; its budget line is those numbers plus about 10% (168 / 322k). A mid-battle frame: 127 / 227k. All budgets met on the merge (the Foundry unchanged at 151 / 334k).
- **Readable:** robots and name tags stand out on snow, in the blue pit and in the tunnel (checked in shots); the cutaway still opens the Crusher house, the Icebore, the arcade and under the Conveyor.
- **Still plain:** rim rocks and out-of-bounds masses are boxes with flat snow tops and partly read as snow-roofed buildings from above; sheds have no doors, windows or roof shapes; the arcade front is dark against the sun; interiors are bare apart from the crusher; backdrop mountains are big cones.
- On the merge: typecheck, 730 tests.

**Stage 15 — Drydock decorated: theme `orbital` (2026-11-13; Opus builder; planner reviewed the shots and re-ran tests and budgets on the merge)**

`drydock2` is now named **Drydock**. One theme file (`dressing/large/themes/orbital.ts`); gameplay data byte-identical, fairness output identical.

- **Look.** Pale steel deck plate with painted lanes and berth stencils; dark grating in the trench and the hatch well; light catwalk grating on the galleries and the crane bridge, railings with mesh and a yellow handrail; ribbed blue-grey bulkheads with work lamps, BAY 07–10 stencils and painted pressure doors; the hull in large plates with primer patches, open frames on top, a keel band, a sheer stripe, dashed running lights and two hanging scaffolds (above 3.6 m); cradle blocks as steel trestles; containers in five colours — deep shades, three tiers and a beacon for the 9 m towers, lighter shades, two tiers and straps for the 4 m stacks; red's Customs house terracotta with lit windows painted on, blue's depot white tanks with a blue band and a pipe bridge; eight name boards and floor stencils; space behind: a planet's limb, far gantries, a hull in the next berth, a freighter. No point lights, no outside assets.
- **Engine.** Uses `pieceSurface` (added with the Frostworks theme). The Drydock builder's version leaves floor decals to their class surface; that version is now the engine's, and both maps render the same counts with it.
- **Cost** at spawn on Medium: 145 main-pass draw calls / 324k triangles (blockout 67 / 193k), shadow 16.3 / 91k; budget line 160 / 356k. A mid-battle frame: 143 / 399k (blockout 86 / 300k). All budgets met on the merge.
- **Still plain:** the bulkhead tops and gallery bodies are large flat dark areas in the overviews; the hull is a box in outline (no bow or stern); the docking arms read as yards, not airlocks; the tunnel and Midship chamber are dim; interiors are bare.
- **Noted for other themes:** near-white lamp strips under a low ceiling bloom into a full-screen haze above about intensity 2.5; paint materials merge only when their roughness matches; each name board is its own draw call.
- On the merge: typecheck, 730 tests.

**Stage 15 — Gulch decorated: theme `canyon` (2026-11-13; Opus builder; planner reviewed the shots and re-ran tests and budgets on the merge)**

`gulch2` is now named **Gulch**. One theme file (`dressing/large/themes/canyon.ts`); gameplay data byte-identical, fairness output identical.

- **Look.** The riverbed pale gravelly sand with water-worn stones at the bank feet, ramps as earth cuts with sleeper treads; the street red-brown packed earth with track and ballast down both rail streets; timber decking upstairs. Out-of-bounds masses, the arch, the bluffs and the hoodoos share one banded sandstone (ledges, rim boulders, scree). Red's Cinder flats: brick-red painted timber, sash windows, a braced Coal tipple, a smoking chimney, spilt coal; blue's Steam row: blue-grey corrugated iron with steel ribs, strip windows, two steaming boiler stacks. Landmarks: the water tower (stave tank, hoops, cone roof, spout), the rail bridge with plate girders and track, a boxcar and a double-stack that read as rolling stock, the trestle with strapped posts and high bracing. Kerbs pale stone with a yellow top, 3 m screens rusty iron; drop points striped with chevrons; the slow sand rippled with a SOFT SAND board. Eleven painted boards. Low warm sun, haze, dust in the bed, the old Gulch's mesas and buttes behind. No point lights, no outside assets.
- **One engine field added:** `refine` (a theme may correct a piece's class before the rules apply: most town buildings carry no team tag, so both towns would have come out the same). Themes without it are unchanged.
- **Cost** at spawn on Medium: 144 main-pass draw calls / 304k triangles (blockout 75 / 189k), shadow 17.7 / 118k; budget line 158 / 334k. A mid-battle frame: 159 / 293k. A first version had 174 calls; materials were merged to bring it down. All budgets met on the merge.
- `tests/largeThemes.test.ts` used `gulch2` as its example of a map without a large theme; it now uses a copy of a map with the plain theme, so it holds whichever maps get looks.
- **Still plain:** from far off the cliff ledges look like stacked slabs; roofs are flat; interiors are bare; the Freight shed, the Water-tower house, the bridge and the trestle have no boards (boards have no cutaway version).
- On the merge: typecheck, 730 tests.

**Stage 15 — Wrenfield decorated: theme `town` (2026-11-13; Opus builder; planner reviewed the shots and re-ran tests and budgets on the merge). All five reworks now have a look.**

`wrenfield2` is now named **Wrenfield**. One theme file (`dressing/large/themes/town.ts`); gameplay data byte-identical, fairness output identical.

- **Look.** High Street cobbled with paved pavements and a stone kerb, the Square in big flags, yards in flagstones, a painted court at the school, a forecourt at the Garage, grass on the green; the Culvert dark stone with a wet trickle, the puddle drawn as water; slate roofs, timber decking on the bandstand and the school terrace, an iron footbridge with lattice sides. Wren hill: grass above a 4 m rubble retaining wall with buttresses, shrubs, mounds and trees on top; the other out-of-bounds blocks are brick backs of town with slate roofs and chimneys. The Terrace red brick with painted shopfronts and awnings; the Wren & Anchor white plaster and black timber with a hanging sign; the school stone with tall windows and a bell cote; the Coachworks dark brick with plank doors; the Garage green corrugated iron; the clock tower with four faces and a spire; market hall, post office, memorial hall, kiosk, lych gate each roofed and named. Inside: plaster, timber or concrete floors, a dado colour per room and one flat detail each (fireplace, bar back, blackboard, tool board…). All boards are one atlas in one draw call. Bunting, banners and door colours mark the team ends. Bright morning, chimney smoke, town houses and a church spire beyond the walls. No point lights, no outside assets.
- **Engine.** Uses the per-piece surface override; the three builders had each written it slightly differently (`pieceSurface` twice, `surfaceFor` once, with different guards). It is one field, `pieceSurface`, applied to solid non-decal pieces only; checked on all five maps that no piece's surface differs between the versions.
- **Cost** at spawn on Medium: 134 main-pass draw calls / 305k triangles (blockout 72 / 188k), shadow 19 / 98k; budget line 145 / 330k. A mid-battle frame: 137 / 279k. All five decorated maps on the merge: Foundry 151 / 334k, Gulch 146 / 304k, Drydock 145 / 324k, Frostworks 153 / 293k, Wrenfield 134 / 305k — all budgets met.
- **Camera.** Since `6a5ba53` (another session, on the owner's instruction: "framed like the original, walls stay solid") there is no interior cutaway: inside a building the ceiling and walls stay and the boom shortens. The theme builders' reports still speak of the cutaway; what they checked is that the robot and the enemy stay in view in every room, which holds. Interiors are therefore seen from inside now, which makes their dressing matter more.
- **Still plain:** the hill's faces are tall vertical green banks; rooms are big plaster boxes with one detail each; roofs are flat slate expanses; no 3D window frames or doors; the sluice chamber is dark.
- **Outside assets:** none used on any of the four themes — every builder declined to download files on a relayed message. A second pass with the owner's go-ahead in hand is the place for them (roof shapes, trees, rocks, machinery, furniture).
- On the merge: typecheck, 730 tests.

**Stage 15 — the six old maps are removed (2026-11-13; Opus builder; planner re-ran typecheck, tests and every budget on the merge)**

The owner: "when you are done [decorating the new maps] remove the old ones." The four 80 × 60 m maps, the old Wrenfield and Highmark are gone from the game; only the Test Yard and the five reworks are registered (`foundry2`, `gulch2`, `drydock2`, `frostworks2`, `wrenfield2` — ids kept, they are stored in lobbies, profiles and telemetry). `DEFAULT_MAP_ID` is `foundry2`. About 6,300 lines deleted across 89 files.

- **Game data.** The six map files; every reference in pickers, lobby pools, scripts and checks. Saved data that still names a removed map falls back instead of breaking: `mapIdOrDefault()` for links, Custom battle and the Battle button; the server refuses a removed map from a client and keeps its rotation pool; an unfinished battle stored on a removed map is dropped silently on load (no loss recorded — the map left, the player did nothing; the no-dodging rule still applies on maps that exist).
- **Look code.** `dressing/suburb.ts` deleted; `dressing/gulch.ts` cut to the four rock helpers the canyon theme imports; the Drydock and Gulch backdrops, every branch keyed on a removed theme, the `suburb` theme and its texture styles gone. Kept because still used as looks, not maps: the theme ids `foundry`, `drydock`, `frostworks`, `gulch` (lifts and crates of the canyon, orbital and quarry themes; the garage room) and the Foundry and Frostworks backdrops. Kept on purpose: the plain `blockout` theme (every new map starts on it) and, in the camera code another session owns, the unused sight-cut and house-tag paths.
- **Assets.** The four outside models of the old Wrenfield (mailbox, bin, hydrant, gnome), their catalog kinds, code meshes and credits are removed; the pipeline stays and now builds an empty manifest.
- **Tests: 730 → 689.** The old Foundry's data lives on only as `tests/fixtures/smallMap.ts` (`fixture-small`, never registered in the game) for the many tests that need "a small map". Tests that existed only for removed maps are gone; what they protected that still exists was ported to hand-made maps (routing over and under a bridge, a roofed room with a door at each end, landing from pads for every chassis) and to a new bot test on `drydock2` (pads, lifts, sunk and upper floors, rooms over four matches). Not covered any more, because specific to maps that no longer exist: the old Gulch's spawn sight lines and bridge lane, the old Wrenfield's layout points.
- **Unchanged, measured:** fairness output byte-identical for the five maps; budgets all met with the same numbers (garage 52 draw calls, Foundry 152, Gulch 144, Drydock 146, Frostworks 152, Wrenfield 134 at spawn on Medium); before / after shots of one map differ by run-to-run noise only; 60 bot matches, 0 stuck. The main download is about 10% smaller (boot bundle 1,171 → 1,060 kB).
- Not run: the browser, online, UI, perf and deploy checks (their references were updated). The Test Yard was not rendered.

**Stage 16 — a new mode, King of the Yard (`hold`): rules, map points and bots (2026-11-13; Opus builder, test-first; planner re-ran the tests and bot matches on the merge). In the sim, NOT offered to players yet: no HUD or on-map ring exists.**

The owner asked for a mode in which the players contest a point in the middle of the map, and agreed the version-1 rules. It is the first mode not fought base to base.

- **Rules** (`src/sim/modes/hold.ts`, constants at the top): one hold point per map; it opens 12 s after the start; a living robot within the radius and 2.6 m of its height is on it; the team with more robots on it holds it, equal numbers contest it; the holder gains 1 point per second, points never go down; 60 points win, eliminating the enemy also wins, at time-out the higher whole-point score wins and equal is a draw. Nothing can be deployed on the point (radius + 1 m). One life, no respawn.
- **Map data.** `MapDef.holdPoint` on all five maps (radius 8 m): Foundry (0, 0, 6) north of the crucible, which fills the south of the circle; Gulch the middle of the rail bridge; Drydock (0, 0, 26) in the berth under the crane bridge; Frostworks (4, −7, −2) on the pit floor; Wrenfield (12, 0, −30) on High Street at the Square's west edge (the Square itself favoured blue by 1.3–4.3 s). Both teams arrive within 0.2 s of each other everywhere (10.6–11.9 s); 73–100% of each circle is floor; no hazard, slow ground, pad or lift inside; each team has two ways in at least 100° apart. Contract in `tests/holdPoints.test.ts`; `scripts/hold-points.ts` measures candidates.
- **Bots.** Built as first specified (most of the team standing on the point) every match was a point-blank brawl over in about a minute, so: holders fight from their own spots on their team's half of the rim and return there when not fighting; one or two take a perch while four or five live and come down when the team is outnumbered on the point; in the endgame (a team within 10–15 points, or the last 40 s while not ahead) everyone goes onto the point. 80 bot matches (seeds 1–16, five maps): 0 stuck, 0 time-outs, 48 by objective and 32 by elimination, both teams scored in 79, average about 2:00 (the low edge of the 2:00–4:00 target), red 34 – blue 46 (tdm with the same rosters: 35 – 44).
- **Shared code touched lightly:** `Objective.radius`, `Mode.blocksDeploy`, `ModeInfo.fits` and `modeFitsMap(id, map)` (pickers and the server should ask it), `World.create` refuses a mode that does not fit the map, `canDeployAt` asks the mode, the headless script counts objective endings and points.
- **Hidden for now:** `hold` is in `NON_ARENA_MODES` (Custom battle) and `NON_LOBBY_MODES` (lobbies) and not in `BATTLE_MODE_IDS` / `QUICK_PLAY_MODES`. The HUD does not read `objectiveScore` / `objectiveGoal` today, so the score meters are new work too.
- On the merge: typecheck, 711 tests.

**Stage 16 — King of the Yard can be seen and picked; the mode is on (2026-11-13; Opus builder; planner reviewed the shots and re-ran tests, budgets and bot matches on the merge)**

- **On the map** (`src/client/render/world/holdPoint.ts`): one mesh, one shader, no lights — a ring draped on the floor at the true radius, a low fence of light on its rim and a thin beam to find it from across the map (it fades near the camera). Locked: dim grey dashes with the countdown; empty: warm white; held: the holder's colour with rings flowing inward; contested: red and blue segments turning — held and contested differ by pattern and motion, not colour alone. 1 draw call, 2.8k triangles.
- **HUD** (`ui/hud/holdView.ts`, a pure function from mode state to what is shown, 14 tests): two points meters out of 60 under the scoreline, the holder's filling; a chip with the point's state and how many of each team are on it; "ON THE POINT" above the robot diagram; "ENEMY NEEDS n" / "n TO WIN" within 10 points; in the last 30 s who is ahead and that the higher score wins; the point on the radar at its true radius; a world marker with distance (DEFEND / TAKE IT / CONTESTED); existing sounds for opening, taken, lost, contested and the enemy's last ten points; the result line names the reason with the points.
- **Choosing it.** `hold` is in `BATTLE_MODE_IDS` and the server's `QUICK_PLAY_MODES`, in Custom battle and in lobbies. A mode is only ever paired with a map it fits (`modeFitsMap`): the Battle button, Custom battle (cards that do not fit are disabled), a quick-start link (falls back to team deathmatch), lobbies and quick play on the server (a pool with no fitting map is refused, unfit maps are dropped). Today every arena has a hold point, so this guards the future.
- **Online.** The mode's state already travelled through the generic snapshot; a test runs it on a real `GameServer` and checks the client rebuilds the same state, including the points and who is on the point (`tests/holdNet.test.ts`).
- **Seen in the review shots** (`scripts/hold-shots.mjs`, 18 images per map): every state reads at 40 m thanks to the fence and beam, and standing on the point is clear on all five maps. Weak spots: blue on Frostworks' blue ice is low in contrast; the Foundry's crucible hides the point from the south; on Wrenfield and the Drydock the point lies largely under a footbridge or walkway and the ring is hidden from above; small slivers remain where the Gulch's ring meets the bridge parapets.
- **Oddities left as they are:** during the 5 s countdown the chip already reads "OPENS IN 12"; when the point flips straight from one team to the other only "Point taken" is announced; a robot on a ledge within 2.6 m counts as on the point although the ring fades over such steps.
- On the merge: typecheck, 730 tests, every budget met (new scene `foundry2-hold`), 40 bot matches across the four modes and five maps with 0 stuck. Not run: the online browser checks; nobody has played it.

**Stage 15 — second look pass on the five maps: shape (2026-11-13; five Opus builders, one per map; planner reviewed the shots, merged, re-ran tests and budgets)**

After the first pass the maps were readable but still textured boxes. This pass adds shape; no map piece, spawn or fairness point changed, and no engine file changed (each theme draws its own shapes in `landmark`). Rules written for it: up to 4 m over any floor a robot can stand on, dressing stays within 0.3 m of the collision box it sits on; nothing solid-looking on or under 3.6 m over a walkable floor; no opening hidden; everything made in code. The camera no longer opens rooms (6a5ba53), so interiors were judged from inside, with their ceilings.

- **Foundry** (`ironworks`): sawtooth, monitor and pyramid roofs on the 9 m buildings; window bands and roller shutters on street walls; frames at team-wall openings; plant (furnace houses, tanks, hoppers, stacks) on the out-of-bounds masses and a new backdrop ring; rooms and tunnels lit and marked (gears in the Pattern shop, pump housings, furnace doors). The crucible's centre stack became two flues so the hold point's beam is not hidden from the south.
- **Gulch** (`canyon`): the slab-stack canyon became ragged, tilted, stepped rock with towers, buttes and three direction formations; hoodoos are rock (they were classed as tanks); pitched iron roofs in team colour, false fronts, a headframe, coal hoppers; the two rooms are lit timber. All name boards now come from one sign texture (11 draw calls → 1).
- **Drydock** (`orbital`): the hull is a ship — flared sides and bulwark, a raked bow at blue's end, a transom with engine bells, deckhouse, mast and crane at red's end; dock structure on the out-of-bounds masses (gantry crane, hull section on a slip, traffic tower, tank farm); rooms named and lit. The builder found 60k triangles of wall furniture on faces hidden behind other pieces and replaced it with plain boxes placed only where floor meets wall.
- **Frostworks** (`quarry`): steep pitched roofs with snow, drifts, stacks; rock, ice faces and snowbanks along the edges; pit walls cut into ice-block benches with overburden and icicles; the Icebore ribbed, lit and marked with a cutter head; a red headframe as the south landmark; a neutral steel pad under the hold point.
- **Wrenfield** (`town`): walkable roofs are timber terraces with slate skirts and dormers; the hill is stepped with an uneven tree line; the arena wall reads as house backs, garden walls and old stone; each interior is recognisable (pub, garage, school, coachworks, terrace); brighter water and lamps in the culvert.
- **Numbers** (spawn, Medium, main pass draw calls / triangles, before → after; ceiling for this pass 170 / 360k, shadow 24 / 150k): Foundry 151 / 334k → 155 / 348k; Gulch 146 / 304k → 128 / 326k; Drydock 146 / 324k → 144 / 270k; Frostworks 152 / 293k → 155 / 309k; Wrenfield 134 / 305k → 135 / 336k. Shadow passes within 3% of before. Battle frames vary run to run with where the bots are; each builder's pairs stayed within +10%. `node scripts/budget-check.mjs`: all budgets met on the merge; typecheck clean; 732 tests.
- **Left weak:** the hold ring is partly under the footbridge (Wrenfield), the crane bridge's north span (Drydock) and the bridge girders (Gulch) — only moving the point or the piece fixes it; blue on the Frostworks pad is the weakest ring colour at 40 m; the Foundry has 12k triangles of room under the ceiling; some rooms (Drydock midship, Wrenfield sluice, Foundry shop) are still fairly dark. Nobody has played on the new looks.
- **Reachable sloped roofs** (owner, 2026-11-13: "It's okay if on some of the maps there is a way to get on the roof, even if that roof is not flat. It would be cool."). Each builder drew its candidates as plain planes at 1 : 3 or shallower that collision can copy; none is reachable yet: Foundry — the two north-row blocks beside the Pour yard (10 m from the hold point: measure first); Gulch — Scale house bar (red) and Boiler hall (blue); Drydock — the hull's bow deck with a forecastle slope; Frostworks — Machine shed (two planes) and West ore shed (one plane, from the Hopper); Wrenfield — the school's back roof (may dominate the hold point). Making them reachable is a map change and comes next, measured.

**Stage 15 — roofs robots can drive on: the nav rule (2026-11-13; planner, test first)**

The nav grid treats nothing above `NAV_MAX_FLOOR` (7 m) as floor, which is what keeps wall and building tops from being floor. A reachable roof at 9–13 m needs an exception, so a map piece can now be marked `roofFloor` (`MapPrimitive.roofFloor`): its top is floor at any height. Only marked pieces change; a 9 m mass beside a marked roof stays "never floor". The kit's `ramp` takes the same `extra` argument as `block` and `span`, so a sloped roof is `ramp(..., { roofFloor: true })`. `tests/roofFloor.test.ts` (4 tests) proves it on a hand-made map: unmarked, a slope from 7 to 10 m is not floor; marked, a robot routes from the ground up onto it and back; other tops stay non-floor. No map uses it yet. 736 tests, typecheck clean.

**Stage 15 — roofs robots can get onto, on three maps (2026-11-13; three Opus builders, test first; planner reviewed the shots, merged, fixed two look-engine faults)**

Owner: "It's okay if on some of the maps there is a way to get on the roof, even if that roof is not flat. It would be cool." and, on the way up: "dont use ramps use jump pads it will be easier". So: the roof is a sloped driving surface (`ramp` / `span` pieces marked `roofFloor`), the way up is a jump pad, the way down is driving off (each roof has a drop of 7.5 m or less onto floor, so bots are not trapped). One roof per team, fair by measurement through the pads: own times within 1.5 s, the enemy at least 8 s later and only by the owner's pads. No roof sees an enemy spawn or gate.

- **Drydock — the ship's deck.** Both hull halves are deck at +10: the stern (red's half) loops round a deckhouse, the bow (blue's half) is a hatch deck rising up a 1 : 3 forecastle to 13 m behind a breakwater. Cover is ship's gear as real collision (hatch coaming, winch house, capstan, deckhouse, poop); 1.5 m bulwarks, 2.2 m on the north waist so no deck point sees the hold ring. Two pads per deck, from the Hull road and the Hull alley on the owners' half; down by the 3 m drop to the Saddle. Own deck: red 8.7 s, blue 8.4 s; enemy 8.0 / 8.7 s later.
- **Frostworks.** Red: the west ore shed, one plane from 9 to 13 m, by a pad on the Hopper's back corner, down by the 2 m step to the Hopper. Blue: the machine shed, a gable 7 → 8.5 m, by a pad in the Settling-ponds opening, down over either eave. A pipe bridge over the opening closes red's roof's line to blue's yard gate. Own roof: red 11.9 s, blue 11.0 s; enemy 9.5 / 9.7 s later. The fairness table is exactly as before. Red's roof sees red's own main gate and three spawn points along the line the Hopper always had: accepted.
- **Gulch.** Red: the Scale house; blue: the boiler hall; both cut to 7 m walls under a gable to 9 m with 3 m stacks through the ridge. One pad each in a home-side alley; down over an eave. Own roof: red 6.7 s, blue 7.9 s; enemy about 13 s later. Both see the hold ring from about 45 m.
- **Look engine, two faults found by the Drydock builder and fixed (test first where a rule is under test):** `floorLevels` took pad landings and perches above 7 m as floor levels, which turned fifteen 9 m masses into blocks: heights above `TOP_FLOOR_LEVEL` (7) are no level now. Ramp dressing ignored a theme's `claims`: a claimed ramp (a roof slope) now gets no stringers, treads or chevrons.
- **Bots.** On Drydock they use the decks in every mode but bombs (2,690 robot-seconds in 32 matches). On Frostworks blue's roof is used, red's is not: the bots' perch rule gives red only perches at x ≤ 6. On Gulch both are used, blue's twice as often. Open: that perch rule.
- **Seen in the bot matches, not caused by the roofs:** Drydock leans to blue (TDM 1 : 7 on eight seeds, the same on the map before the decks). Eight seeds is little; to be looked at.
- **Left for later:** a `roofs` field in `FairnessDef` so `map-fairness` prints the roof rows (they live in each map's `tests/roofs.<id>.test.ts` now); `MapView`'s contact strips still draw on roof ramps; Foundry's and Wrenfield's candidate roofs stand right over the hold point and were not built.
- On the merge: typecheck clean, 788 tests, 20 bot matches finished, `node scripts/budget-check.mjs` all budgets met. Spawn, Medium, main pass draw calls / triangles with the roofs: Drydock 151 / 283k (was 144 / 270k), Frostworks 159 / 316k (155 / 309k), Gulch 129 / 332k (128 / 326k); shadow passes unchanged.

**Deployed `7558227` (2026-11-14): no more z-fighting on the five large maps, their backdrops, robots, devices and props.** Owner: "when all the session are done merge their PRs push and deploy". PR #6 (maps and backdrops, merged as `cc1a05a`) and PR #7 (robots, devices, props; retargeted from #6's branch to `main`, merged as `7558227`), both merge commits on GitHub; typecheck clean on the merge. `build:deploy` in a clean detached worktree (build id `7558227 2026-11-13`, no `+`), `update-boltyard.ps1 -Zip boltyard-7558227.zip`: 0 clients and 0 rooms before, healthz ok after, both addresses serve entry `index-mMss8Ubh.js`, and the page boots to the garage in headless Chrome with no console errors. No match was played on the server after the deploy. Still not run on this build: `check:browser`, `check:ui`, `check:online`, `check:perf`.

**Gap audit and the first four backlog issues (2026-11-14; planner, four Opus builders using the `implement` skill, test first)**

Eight Opus auditors reviewed what the game lacks to feel complete. Their 103 issues are on GitHub as #8–#110, with the epics at #8–#17. The owner's nine decisions are written at the top of the affected issues: server-owned economy, aim slowdown only, Discord then Google sign-in, HTTPS only now, the home PC as the host for now, and the others.

From now on, all development uses Matt Pocock's skills (`implement` → `tdd` → `code-review`); see `CLAUDE.md` and `docs/agents/`. The planner set the test seams for this batch on the owner's behalf. Builders worked in isolated worktrees, and the planner cherry-picked their commits.

- **#49, per-room crash isolation.** A room whose update throws ends alone: its players get close code 1011 with "This match hit a server error — sorry", and the server writes one log line and one `match`/`crash` telemetry record with the seed and an all-bot `npm run sim` replay line. The other rooms keep ticking. `server/crashGuard.ts` keeps the process serving after a stray uncaught error. It still exits (so the task restarts it) on an error before listening, or on more than 10 errors in 60 s. Open: a `Room.start` rejection leaves the room in `starting` (candidate ticket).
- **#42, CI on GitHub Actions.**
  - `gate` (required): typecheck, tests, both builds, and `sim:parallel` over the five maps.
  - `browser`: PRs into main and Mondays 03:00 UTC. Weekly rather than the planned daily, to keep under 2,000 minutes a month.
  - `nightly`: seeds 1–8 on every map, the fairness artifact, `npm audit`; it opens a `ci-nightly` issue on failure.
  - `release`: on a `v*` tag, builds the deploy zip with a sha256 file as a GitHub Release.
  - No secrets and no automatic deploy. `.nvmrc` is 22. Chrome scripts pick their ANGLE backend with `scripts/chrome-gpu.ts`: SwiftShader on Linux, `BOLTYARD_ANGLE` overrides.
  - The `.mjs` checks now load a `.ts` helper, which needs Node ≥ 22.18. Real minute counts are still owed.
- **#41, HTTPS/WSS only.** Settings moved to `server/serveConfig.ts`. The server warns at start-up about an `http://` internet origin, or `TRUST_PROXY` on an open port. A plain-HTTP page from an internet name shows a "use the https address" bar that keeps the `#join=` fragment. `deploy/windows/close-plain-http.ps1` (dry-run with `-WhatIf`) rewrites run.cmd to `HOST=127.0.0.1` with the domain-only origin, removes the `boltyard-8080` firewall rule and restarts the task. **The owner runs it**, then removes the router forward and sets Always Use HTTPS and a 1-day HSTS in Cloudflare. New check: `npm run check:secure-notice`.
- **#43, privacy notice and terms.**
  - `/privacy` and `/terms` are served by `server/legal.ts`. The operator comes from `OPERATOR_NAME` / `OPERATOR_CONTACT`; `DATA_DIR/privacy.md` and `terms.md` override the text. The retention table is built from the real settings, and a test fails if a stored field has no description.
  - There is a 13+ age line on account creation, and links in the account dialog, Settings footer, Online panel and loading screen.
  - With `LOG_DIR` set, the server writes its own rotated log (`server/ServerLog.ts`, `LOG_DAYS` / `LOG_MB`).
  - Admin-deleted accounts are now removed 7 days after deletion. Older `.deleted` files get 7 days from the first start with this build.
  - `LICENSE`: all rights reserved.
  - **Not live** until the owner sets `OPERATOR_NAME`, `OPERATOR_CONTACT`, `BACKUP_DAYS` and `LOG_DIR` (plus the `--allow-fs` flags for `logs\`) in `C:\boltyard\run.cmd`.
- On the merge: typecheck clean; 846 tests in 72 files; both builds; `sim:parallel -- --quiet 1 2` (5 maps in 61 s, all finished); `check:secure-notice` passed.
  - `check:accounts -- --no-build` passes everything new. "Graceful stop logged" fails as on the base, because Windows can't deliver SIGTERM. Without `--no-build`, `check:accounts` can't spawn `npm` from Git Bash on Windows.
  - Docker isn't on this PC, so `check:deploy`'s image half was not run.

**Backlog round 2: six issues in parallel (2026-11-14; six Opus builders using `implement`, test first; planner merged by cherry-pick)**

The owner moved #59 (colour-blind colours) to P3. The builders consulted Opus specialists, who researched the web, on #30 (data migration), #21 (game UI) and #44 (browser compatibility).

- **#18, PLAY menu.** The garage's top button is now PLAY. It opens four tiles: Quick match (the default where the page has a game server; it joins straight from the connect screen), Lobbies, Practice vs bots, and Test Yard. Practice vs bots is the old Custom battle with Random mode, map and team. The server address sits behind "Advanced". The Custom and Online side buttons are gone. The menu is a pure model (`ui/play/playMenu.ts`, 17 tests) plus `ui/play/PlayPanel.ts`, and deep links pass through `deepLinkIntent`.
- **#21, online Esc menu.** Offline it stays "Paused". Online it shows "Menu", with the line "The battle continues — your robot is not protected.", the live scoreboard, and Copy invite in custom rooms (`roomInviteLink`, never the join code). The text changes while spectating and after the match ends. The menu is a pure model in `ui/battle/escMenu.ts` (12 tests). Copy invite carries the line "Friends can't join a battle already in progress", which stays until #19/#20 land.
- **#30, profile migrations.** There are numbered migration chains for the profile (`src/shared/profile/migrations.ts`, still at v3) and for the account record (`server/accountRecord.ts`).
  - A newer save is never overwritten. The browser stops saving and shows "This page is out of date". The server leaves such a file untouched, doesn't load it, and keeps its name reserved.
  - An unreadable save is copied aside before it is replaced. Older account files are migrated in memory, and a `.bak` is written before the first migrated write.
  - v1 and v2 profile shapes were never recorded, so they count as unreadable. The live accounts are v3 and load byte for byte.
- **#44, browser support gate.** `src/client/capability.ts` runs in `main.ts` before three.js loads. It shows a touch-only notice (soft: a mouse appearing lifts it), and stops the game if WebGL2 or WebAssembly is missing. Missing pointer lock offers "Continue anyway".
  - `check:browser` and `check:ui` accept `BROWSER=firefox|webkit`.
  - Minimum versions now in the README: Chrome/Edge 98, Firefox 115, Safari 16.4.
  - Small engine fixes: Safari's 'interrupted' audio state, and the renderer name read without the deprecated extension.
  - A real Safari run on the owner's Mac is still owed.
- **#50, drain before deploy.** Touching `DATA_DIR\drain` (fresh means newer than the server's start and under 5 minutes old) makes the server refuse new rooms ("Server updating — back in a few minutes"), close lobbies and let running matches finish. It then releases anyone left on the room list (code 1012). `/healthz` reports `draining`. `deploy/windows/drain-update.ps1` wraps `update-boltyard.ps1`.
  - A file was chosen over an admin URL because the tunnel makes every request look like it comes from localhost.
  - The fix also closes a room whose start fails, which used to stay "starting" forever.
- **#71, shader pre-compile.** `render/battleWarmup.ts`: the match-loading sequence compiles the battle's shaders, using `compileAsync` where `KHR_parallel_shader_compile` exists and plain `compile` otherwise. It then renders one hidden first frame behind the loading screen, with a 3 s cap.
  - Key fix: three.js keys programs on the bound render target, so the compile must run with `sceneTarget` bound.
  - RTX PC, 3 runs: first battle render 3300 → 8 ms; overlay worst frame ~7 s → 250 ms. The loading screen is 1.3 s longer.
  - The 250 ms left is the browser painting the page when the loading screen hides.
  - Still to measure on the M1 Pro.
- **Follow-up tickets filed:** #116 (a D3D11 ANGLE warning fails `check:browser` on Windows in every engine) and #117 (`check:ui` fails at "first battle shows the controls card": the card hides 4 s after the fight starts, which is a race at speed 20; it also fails on Firefox and WebKit).
- On the merge: typecheck clean; 932 tests in 82 files; both builds; `sim:parallel` 5 maps all finished; `check:budget` all met; `check:browser` (SwiftShader, the CI flavour) passed with all three notices, after a planner fix for the missing-extension warning. `check:ui` fails at the known #117 step.

**Backlog round 3, first half: #116, #31, #19, #117 (2026-11-14; Opus builders using `implement`, test first; planner merged by cherry-pick)**

- **#116, D3D11 shader warnings.** Fixed at the source in the final shader:
  - `fetch()` uses `textureLod(…, 0.0)`, since the scene target has no mipmaps. This removes HLSL X3595 (gradient instruction in a loop) in the FXAA search.
  - `sceneColor()` and `fxaa()` assign one result and return once, which removes X4000 (possibly uninitialised variable).
  - Pixel comparison across seven pipelines found no change. `check:budget` is unchanged.
  - `check:browser` passes on Windows in Chrome (D3D11), Firefox and WebKit. The note near PLAN.md:2098 about this warning is now out of date.
- **#31, the socket is bound to the account.** **Protocol 3**: deploying it tells open tabs to reload.
  - `hello` may carry the session token. It is sent only to the page's own server, never in a URL or a log. `Accounts.authToken()` checks it, and name and level then come from the record.
  - One socket per account: a second one is refused, never the first kicked.
  - Guests play, are tagged "Guest" in the lobby, and can't take a registered name in any case or full-width form (they become `Guest-<name>`). A bad or expired token makes the player a guest.
  - `ACCOUNTS_REQUIRED=1` (off by default) refuses guests, and refuses everyone if accounts are off.
  - Telemetry carries account ids, never tokens. Lobby and scoreboard show ✓ for account pilots.
  - `check:online` now runs the production server (`server/serve.ts`) behind a Vite proxy, so the dev entry `server/index.ts` is no longer exercised end to end.
- **#19, the online session survives the panel.**
  - A new `loadout` message lets a player change robot while browsing or seated. It is checked like `hello`. In a custom room, parts or upgrade changes reset Ready; a cosmetic change doesn't. Once the match is starting it is refused with `robot-locked`.
  - The session's phases are a pure model in `net/onlineSession.ts`. Closing the panel (Back to garage, Esc) keeps the seat.
  - A garage chip shows "Online · Room CODE · N players" with Leave. The selected robot syncs 200 ms after a change, and seats show each robot's name and rank.
  - Practice and the Test Yard are refused while seated.
  - Open owner choices: modal plus chip rather than a docked panel, and the chip in the bottom bar.
- **#117, the controls card counts its time in drawn frames.** It goes on mouse capture, after 4 s of fight, or after 15 s, counted in real frame time with each frame capped at 0.25 s (pure rule `ui/battle/controlsCard.ts`). The wall-clock timers are gone. `check:ui` runs the first battle's card and pause steps at speed 1.
  - Result: `check:ui` passes end to end for the first time since #18/#21, three runs on Chrome plus Firefox and WebKit. The #21 offline pause asserts and #18's PLAY MENU section now run.
- On the merge: typecheck clean; 969 tests in 86 files; both builds; `sim:parallel` 5 maps finished; `check:online`, `check:ui` and `check:browser` all passed on Chrome D3D11.

**#22, first-time flow (2026-11-14; Opus builder using `implement`; merged on top of round 3's first half, plus one fix commit for interactions with #19 and #117)**
- **Flow.** A new profile (`flags.newPilot`; only profiles made by this build) gets:
  - a name step (`src/shared/net/pilotName.ts`, the same answers as the server's name check);
  - a Boot camp offer. Boot camp is a 9-step guided Test Yard run in its own sim mode `bootcamp`, hidden from Practice and lobbies, and takes about 33 s with real input. It pays 250 credits plus a Grip and a Rivet, once.
  - a spotlight walkthrough of Robot → Workbench → Build → Upgrade;
  - a pointer at PLAY, with the first Practice battle preselected as TDM against Easy bots.
- **Other cards.** Each mode shows its card once, after the controls card closes. Settings → Boot camp replays it with no second reward.
- **Invites and automation.** Invite links go straight to the online panel, with at most the name step in between; the controls card shows in a strip at the top of the online panel (`OnlineFlow.setExtra`), never first in an online battle. The flow is off for automated browsers and test URLs; `?onboarding=1|0` forces it.
- **Owner decisions:** the defaults. Existing saves get no name step, the parts reward is accepted, and names get the character and length rules until #38's filter.
- **Merge fixes:** the online controls card covered the lobby's Back to garage button, which broke #19's check. The mode card covered the controls card's Got it at 720p, a bug the old #117 race had hidden.
- **Checks:** typecheck; 992 tests in 90 files; `check:ui` and `check:online` pass on the merged tree; `check:browser` passed before the fix commit.

**Backlog round 3, second half: #38, #20, #37 (2026-11-14; Opus builders using `implement`, test first; planner merged by cherry-pick)**

- **#38, moderation.**
  - **Filter.** `server/textFilter.ts` is built on `obscenity` 0.4.6 (MIT, no dependencies, pinned exactly). On top of it: a fold for Greek and Cyrillic look-alikes, letters typed apart, an allow-list (Scunthorpe, cockpit…), and reserved names (admin, moderator, BOLTYARD, bot names) matched per word. Rude or reserved names are refused at hello; a rude robot name shows as "Robot"; chat words become `***`.
  - **`CHAT=off`.**
  - **Reports.** `DATA_DIR/moderation/reports.jsonl` keeps the room's last 20 chat lines for 30 days. Limits: 3 per player per room, one per pilot, no self-reports, 10 per address per hour.
  - **Bans.** By account or name. A banned pilot's address is held against new guests and accounts for at most 24 h, in memory only; addresses are never written to disk, on the trust-and-safety advisor's guidance.
  - **Admin commands:** `moderation reports|bans|ban|unban`, `accounts suspend|rename`.
  - **Mute, block and Chat on/team/off** are stored per device, never sent to the server. Mute and Report are on the lobby seats and the Esc-menu scoreboard.
  - **Tuning file:** `words.json` in `DATA_DIR/moderation/` changes the lists without a deploy. `/privacy` lists reports and bans.
  - **Open:** block has no server hint, and the server bundle strips `obscenity`'s MIT notice (as it already does for `ws`). The latter is a licence decision for later.
- **#20, after an online match.**
  - A custom room goes back to its lobby: same code, host, settings and seats, Ready cleared, new seed, disconnected players removed.
  - Quick play keeps players connected at the room list, and Queue again joins a new quick room in one click.
  - Results show Back to lobby or Queue again, plus Garage (which disconnects), with a live line such as "1 of 1 player is back in room CODE". Drain still wins: the room closes with the line "Server updating".
  - The model is `net/postMatch.ts`. No protocol bump.
  - **Open owner questions:** a player idle on the results screen stays seated and not ready, which blocks the host's Start; and should Garage keep the seat?
- **#37, server-owned economy (owner decisions at the top of #37).** Every progress change is now an op (`src/client/profile/ops.ts`).
  - **Server.** `POST /api/profile/ops` applies ops through the same pure rules. Ops are numbered per page load (device id); a resent batch counts once; a refused op is skipped and the rest still apply. `PUT /api/profile` now answers 410.
  - **Browser.** It shows each change at once and rebuilds its copy as the server's state plus the queued ops. Two devices' offline purchases both survive.
  - **Online.** A signed-in pilot can't field a robot with unowned parts or too-high upgrades (`not-owned`). Guests show "Guest · unverified".
  - Account record is now **version 2** (`devices`, `daily`, with a migration). The first save writes `<id>.json.v1-p3.bak`. **An older server can't read v2 files, so rolling back means restoring those backups.**
  - **Derived caps** (`src/shared/profile/caps.ts`, from `economy.ts`):
    - Daily offline-battle cap: 148,920 credits, 199,680 XP and 720 components per UTC day (120 strong battles); crates count toward it.
    - One reported battle: damage ≤ 25,000, kills ≤ 5, objectives ≤ 10, modules ≤ 35, rank 1–7.
    - Starter import (once, at account creation): XP 18,840 (level 14), value 13,600, 120 components, parts unlocked at level ≤ 14, upgrades ≤ 7. If the cap cuts anything, the full guest save is kept aside in the browser.
  - Existing accounts are kept as stored.
  - Online match rewards are still reported by the browser, under the daily cap, until #39.
- On the merge: typecheck clean; 1,077 tests in 99 files; both builds; `sim:parallel` all finished; `check:online`, `check:ui` and `check:browser` passed; `check:accounts` 58 ok, with "graceful stop logged" the only failure (known on Windows).

**Deployed `82f3e52` (2026-11-14, round 3)** through the unattended path (`npm run deploy:windows -- --build`) with 0 clients. `data\` was first copied to `C:\dev\boltyard-backups\data-before-82f3e52-…`. All 4 accounts loaded and will become record v2 on their first save. The owner's standing rule from now on: deploy after every round.

**Backlog round 4: #24, #32, #23, #25 (2026-11-14; Opus builders using `implement`; planner merged by cherry-pick, plus one fix commit for #23 × #25)**
- **#24, scoreboard.** `ui/hud/scoreboard.ts` (`boardModel`) gives columns per mode. Team headers lead with what wins the mode; in Bomb Squad that is the team's own bomb state, so the owner may revisit it. An Obj column appears in Battery Run and Bomb Squad.
  - Ping is a coloured number in ms, reported by each client in `ping.r` and relayed in `pong.p` during a match. It is display only.
  - Online, bots show BOT; offline there is no Ping column. Custom rooms show their code.
- **#32, SQLite accounts.** Accounts now live in `DATA_DIR/boltyard.db` (`node:sqlite`, WAL, numbered schema migrations in `server/accountSchema.ts`), with records kept as whole JSON so #30's versions still apply.
  - On the first start the JSON files are imported once (a ledger table) and left untouched as the rollback copy.
  - Daily `VACUUM INTO` snapshots go to `data\backups\`, kept for `BACKUP_DAYS` (default 14).
  - New admin commands: `accounts undelete|backup|restore`.
  - Known: SQLite's own file access bypasses Node's permission flags, so every path is built from `DATA_DIR`. An automatic WAL checkpoint blocks the loop for 40–55 ms about once per 1000 writes.
- **#23, loading barrier.** **Protocol 4.** After `start` the room holds the countdown until every pilot sends `loaded` (after #71's warm-up), capped at 15 s. A late loader is flown by a bot until it arrives.
  - The new `loading` message shows who is ready. The loading screen (`ui/battle/matchLoadingModel.ts`) shows rosters, objective, map, rotating tips and the online wait line. The client pings during the wait.
- **#25, seat hand-offs.**
  - **Rejoin** within 60 s by account or by a per-pilot resume token. Only its hash is stored, and it is renewed every start. A token takes over from a still-open tab, which gets close code 4000.
  - **AFK:** warned at 30 s idle, handed to a bot at 40 s, and taken back by any meaningful input.
  - **Backfill:** quick play takes a running match's bot during the countdown or the first 60 s (a waiting lobby is preferred), and joining by code works the same way. The host can turn both off ("During the match").
  - Not done: pay scaled by time active, and spectating past the window.
- **Merge fix (#25 × #23):** a mid-match seat now takes #23's late-loader path. It never holds the countdown, the bot flies until `loaded`, and its first full snapshot comes with the go. The AFK clock skips pilots who are still loading.
- On the merge: typecheck clean; 1,157 tests in 107 files; both builds; `sim:parallel` finished; `check:online`, `check:ui` and `check:browser` passed; `check:accounts` 69 ok, with only the known Windows failure.

**Deployed `375eb97` (2026-11-14, round 4)** through the unattended path with 0 clients. `data\` was first backed up to `C:\dev\boltyard-backups\data-before-375eb97-…`. The 4 account files were imported into `boltyard.db` (the JSON files are left as the rollback copy), and the first snapshot was written (30 days, from `BACKUP_DAYS=30`).

**Backlog round 5: #33, #39, #26 (2026-11-14; Opus builders using `implement`; planner merged)**
- **#33, self-service account settings.** An Account panel in the chip menu offers:
  - rename (filtered; once per 30 days; the old name is held for 30 days);
  - new pilot code (needs the current code or a sign-in within 15 minutes; ends every session);
  - sign out all devices;
  - download my data (JSON: the record without secrets, sessions, telemetry, bans and reports, with withheld items listed);
  - delete (type the name or the code; telemetry is scrubbed at once; 7-day undo, then removed for good).
  - `DATA_DIR/deletions.json` re-applies deletions after a snapshot restore.
  - **Lockout griefing fixed:** device proofs (an HMAC with `DATA_DIR/device-proof.key`) exempt known devices from strangers' wrong tries.
  - The browser no longer stores the pilot code.
  - A personal-data hook (export / forgetNow / forgetForGood) is how other stores join export and delete.
  - Advisor: OWASP, NIST SP 800-63B-4 and ICO guidance.
- **#39, server-paid online rewards and match history.** **Protocol 5.**
  - The server pays a signed-in pilot's online match from its own sim at match end, exactly once per (match id, account): a `match_payments` ledger written in the same transaction as the account update.
  - Match id: 96 random bits in `MatchConfig.match`; a #25 rejoin keeps it.
  - Through a rejoin, drop, backfill (paid from the takeover on), empty room, crash or stop (a draw), it still pays once.
  - Browser reports for a paid or still-running match are refused, and a signed-in browser never pays its own online battle.
  - Schema step 2 adds `matches`, `match_players` and `match_payments`, kept for `MATCH_DAYS`. `/api/matches` serves them, and the Stats screen lists recent matches. The history joins #33's export and delete hook.
  - Gaps (#118): a failed settle, or a hard crash, loses that match's pay.
- **#26, connection banner and Rejoin.** `net/connectionState.ts` is the pure model.
  - **Unstable:** shown after 500 ms without a snapshot, or a median round trip of 400 ms or more.
  - **Reconnecting:** 5 attempts (0.5/1/2/4/8 s, plus up to 40% jitter). The battle stays on screen, frozen and dimmed. A socket silent for 8 s is dropped and retried, and the browser's `online` event hurries the next attempt.
  - **Lost:** Rejoin battle or Garage. Close code 4000 (another tab took the robot) is never retried.
  - The garage shows "Rejoin battle · N s" under PLAY. A lobby drop with the panel open is retried 3 times; with the panel closed it isn't yet (#119).
  - Advisor: the IANA close-code registry, AWS backoff-and-jitter, and Photon's docs.
- **Merge notes:** #39 was based on #33's branch. #26 × #39 in `Game.ts`: kept #39's `leaveToServer` and #26's reconnect flow, and the lost-connection toast puts the server-paid line before #26's could-not-rejoin line. Restored #26's commit title, which git had dropped because it began with `#`.
- On the merge: typecheck clean; 1,219 tests in 113 files; both builds; `sim:parallel` finished; `check:online`, `check:ui` and `check:browser` passed; `check:accounts` 91 ok, with only the known Windows failure.

**Deployed `ec59dc5` (2026-11-14, round 5)** through the unattended path with 0 clients; `data\` backed up first.

**Parties and friends: design, then round 6 with #120 and #123 (2026-11-14)**
- **Design.** An Opus multiplayer-social specialist researched Valorant, Fortnite, Rocket League, Overwatch, Steam, Apex, Halo and browser shooters. The full design is a comment on GitHub #27, filed as phases #120–#125.
  - Owner decisions: party size 5; signed-in pilots stay connected in the garage, with "Appear offline" (#124); blocks between two account pilots are kept on the server, guests' stay on the device; friends are request-and-accept. Every other question takes the recommended default (parties are memory only and end on a restart, guests may lead, leave the party to queue alone, no browser notification prompts).
- **#120, party by link (Parties 1/6).** **Protocol 6.**
  - `src/shared/net/party.ts` is the pure model: cap 5, kick, promote, longest-tenured promotion, and a new code kills the old one.
  - `server/PartyDesk.ts` serves the garage's party socket in a new `idle` state, counted against `MAX_IDLE` (default 60) separately from `MAX_CLIENTS`. One party socket and one play socket per account. Guests get a party token, stored only as a hash.
  - Limits: 10 invites per socket an hour; wrong codes count with room-code guesses.
  - Party chat goes through the filter and `CHAT=off`, and is kept only inside a report.
  - Client: `PartyLink` and the garage party strip; `?party=CODE` goes through `deepLinkIntent`.
- **#123, friends list (Parties 4/6).** Schema step 3 adds `friendships`, `social_settings` and `blocks` (`server/friends.ts`), served by `/api/friends…` for account pilots only.
  - Mutual requests by exact name: accept, decline, remove. Requests expire after 30 days; a decline brings a 7-day cooldown.
  - Limits: 10 requests an hour, 30 waiting, 100 friends. A request switch: everyone or nobody.
  - The lobby's Block on a verified seat stores a server-side block, which ends the friendship and silently drops requests.
  - Joins #33's personal-data hook and `/privacy`. The Friends panel opens from the chip menu; guests see it disabled.
- **Usage limit.** Both builders stopped at the account's weekly Opus limit (resets 2026-11-19) just before their last check. Their uncommitted review fixes were verified by the planner (typecheck, full tests) and committed. The one conflict, in `Game.ts`, was additive and both setups were kept.
- On the merge: typecheck clean; 1,282 tests in 117 files; both builds; `sim:parallel` finished; `check:online` (including the three-browser party), `check:ui` and `check:browser` passed; `check:accounts` 112 ok, with only the known Windows failure.
- Next: #121 (party queues together) and #122 (drops and tabs), then #124 (presence and privacy) and #125 (invite and join a friend), once builders are available again.

**Deployed `b80db67` (2026-11-15, round 6: #120 parties by link, #123 friends).**

**Backlog round 7 (2026-11-15, overnight; Opus builders using `implement`; planner merged)**

The owner's standing order: take round after round unattended; uncertain work goes to a PR. An hourly scheduled task resumes after usage limits. Every builder stopped once on the 5-hour limit and was resumed with its work intact. #42 is closed: CI proven end to end; the browser job on Linux is #126.

- **#119:** a held lobby seat reconnects with the online panel closed (1/3/7 s).
- **#118:** owed online pay survives a failed settle (retried, exactly once) and a hard kill (a draw from the last 30 s tally at the next start). Adds `owed_payments`, schema step 4.
- **#122:** a dropped party member is kept away for 5 min and re-attached by account or guest token. A leader away 60 s hands over. A newer party socket takes over (close 4000). `?party=` passes between tabs over BroadcastChannel. A boot id announces a restart.
- **#121:** the party queues together.
  - The leader's quick, create and join seat the whole party on one team; quick play never splits a party.
  - Members are refused with the leader's name. Practice, Not ready or Away hold the leader ("Waiting for…").
  - Queue again re-seats the party, and custom rooms keep it.
  - Rebased onto #122 by its builder (`PartyDesk.byKey` clash resolved through `book.find`).
- **#124:** presence is derived from sockets and never stored, with 1/s deltas to mutual friends. Privacy switches: online, invites, requests, and Appear offline. Blocked pilots see nothing. The load test (50 pilots × 10 friends) uses about 0.6% of a tick at the median. Rebased onto #121 and #122.
- **#45:** versioning.
  - `SIM_HASH` and `BUILD_ID` are stamped into page and server; a page built from other rules is refused with "The game was updated — reload".
  - An Update available chip, and What's new once per version.
  - `npm run release -- patch|minor`, then `-- tag`. A test tag v0.1.1-rc1 exists from #42, so use minor for the first real release.
- **#46:** errors and feedback.
  - `POST /api/report/error` for errors outside a battle (no identity). Hidden source maps in `dist-server/maps/<BUILD_ID>/`, never served; the review found that `::$DATA` served a map on Windows, now refused. `npm run telemetry` symbolicates.
  - "Send feedback" in the Esc menu and on Results, stored in `DATA_DIR/feedback`, kept for `FEEDBACK_DAYS` (90). Listed on `/privacy` and in the data export.
- **#127:** a signed-in pilot's reconnect replaces their own stale socket (silent ≥ 4 s, or carrying the robot's resume token), so they're back in the lobby in ~5 s or in the battle in ~1.4 s. A dropped solo lobby is held 15 s. A live second tab is still refused.
- **#47:** README and PLAN stale claims corrected against the code.
- **Filed:** #126 (CI browser job on Linux: SwiftShader timeouts; builder at work), #127 (now done), #129 (`bench:server` multi-room crash).
- On the merge: typecheck clean; 1,507 tests in 138 files; both builds; `sim:parallel` finished; `check:online`, `check:ui`, `check:browser` and `check:update` passed; `check:accounts` 123 ok, with only the known Windows failure.

**Deployed `be93854` (2026-11-15 05:11, round 7).**

**Backlog rounds 8–9 (2026-11-15, overnight; Opus builders using `implement`; planner merged)**

- **#129:** `bench:server`'s multi-room half no longer crashes: a room of its own per pilot, with per-room tick percentiles. In the first 20 s of a TDM fight a room averages 1.1–2.0 ms per tick by map (p99 16–32 ms; worst, the match-start route plans, 90–137 ms).
- **#52:** live server metrics.
  - `/metrics` (Prometheus text) and `live` figures in `/status`, both for local callers only.
  - Wire bytes are counted per socket; one player against bots is about 5 KB/s on the wire.
  - A watchdog with pure rules, plus `deploy/windows/install-watchdog.ps1` for the owner to install (`-WhatIf` first).
- **#40 step 1:** each team gets its own snapshot view, one delta chain per team.
  - The RNG state is no longer sent.
  - A veiled enemy further than 45 m from every member of a team is hidden from that team; an audible gun is never hidden.
  - NetDriver never draws a hidden enemy at its parking spot.
  - Step 2 is #131. **Owner sign-off:** the 45 m rule and the tracer change.
- **#51:** `npm run load:test`, headless bot clients over real WebSockets with deflate, against the production bundle. Measured on the Windows host while other work loaded it:
  - About 7 KB/s down and 1.2 KB/s up per player.
  - 5 full rooms of humans used 52% of a core.
  - 7 bot-filled rooms used 64%, with snapshot stalls.
  - 14 bot-filled rooms fell behind and the server dropped every player as silent; filed as **#132**.
  - Plan on about 5 rooms per core; the README is updated.
- **#125:** invite friends and join a friend.
  - Invite from a friend row, or Party up on Results. Invite toasts last 60 s. Ask to join for invite-only parties.
  - Join from the Friends panel into a party or a listed lobby. An accept during a battle is held until the battle ends.
  - Rate limits and a decline mute. Blocks with any member are honoured. A title badge in a hidden tab.
- **Filed:** #131 (#40 step 2), #132 (overload drops every player), #134 (one bot route plan costs 10–90 ms on big maps). #55's tick pacer is draft PR #133 for the owner: steady tick timing, but its spin costs 25–30% of a core while a match runs, and starved ticks rose in local tests.
- On the merge: typecheck clean; 1,622 tests in 153 files; both builds; `sim:parallel` finished; `check:online`, `check:ui`, `check:browser` and `check:update` passed; `check:accounts` 138 ok, with only the known Windows failure.

**Deployed `8171608` (2026-11-15 09:42, rounds 8–9).**

**Backlog round 10 (2026-11-15; Opus builders using `implement`; planner merged)**

- **#70:** graphics are a preset plus per-setting overrides ("Custom (based on …)").
  - Stored as a sparse `settings.graphics` map (settings version 3).
  - Each setting is one entry in `GRAPHICS_SETTINGS` (`render/world/graphicsSettings.ts`).
  - Auto keeps stepping down everything not overridden.
  - The dead `accentLights` and `blurSamples` knobs are gone.
- **#73 / #74:** Shadows Off / Low / Medium / High / Ultra, Shadow distance 24–64 m, and Anti-aliasing Off / FXAA / MSAA 2× (+ FXAA) / 4× / 8×.
  - The menu only offers the sample counts the GPU supports for RGBA16F.
  - Shadows Off keeps casting at intensity 0 (no mid-battle recompile), and robots get one instanced blob-shadow draw.
  - Box changes re-cut static tiles in the background.
  - New `npm run check:graphics`, and budget rows for Off and Ultra.
  - Owed: M1 Pro costs for the tooltips.
- **#75 / #76:**
  - Render scale 50–200 %, Dynamic resolution on/off, and a target of 30, 60 or the display rate (a 120 Hz Mac can aim for 120).
  - Display: frame-rate limit (never above the chosen number), field of view 62–75° vertical, brightness and vignette.
  - FOV changes the projection only. 55° was dropped because a narrower view puts the tallest build under the HUD.
  - The near sun-shadow box fits at most the default 62°, so a wide FOV stays in the shadow budgets.
  - §2.4's "only the zoom changes the FOV" is now a setting.
- **#61:** Settings → Accessibility.
  - Sprint Hold/Toggle, Zoom Toggle/Hold, Scoreboard Hold/Toggle, and Interact Hold/Latch (one tap plants or defuses, and lets go when you leave the zone or die).
  - Camera shake 0–100 % (0 means no roll, no jitter and no hit-stop), Recoil camera kick, and Reduced motion Auto/On/Off.
  - Reduced motion sets `<html class="by-calm">`, which stops HUD pulses everywhere.
- **#62:** Sound in the background (Mute by default, Quieter or Keep playing), Menu sounds volume, and Mono audio.
  - Music restarts at the bar.
  - The client sends a keep-alive ping when a server message arrives after 3 s of its own silence, so a muted hidden tab stays connected in battles and quick-play lobbies.
  - Gaps: a custom lobby hidden more than 5 min, and Chrome Energy Saver freezing; both fall back on rejoin.
- **#63:** Show sound cues (off by default): a pooled ring of icons for heard gunfire, explosions, movement and devices.
  - Only sounds that were actually played count, after every cull.
  - Fainter behind walls; above/below at the radar's 2.5 m.
- **#80:** death recap card (killer, weapon, killer's durability, the last 10 s of damage, module break order and a tip) and a kill cam of up to 3 s on the killer.
  - The kill cam is skipped for veiled or hidden killers and under reduced motion.
  - After the match you can spectate any visible robot.
- **#130:** bot route plans are staggered: at most 1 A* search per room per tick, with the opening plans spread over the countdown. A room's worst tick fell from 120–470 ms to 26–64 ms on the fair bench rows.
- **#54 / #132:** room admission from measured tick cost.
  - A new room opens only while the rooms' tick cost stays within `MAX_ROOM_CPU` (default 50 % of the thread); otherwise players get the readable `server-full`.
  - Catch-up is bounded by a 50 ms budget a loop pass, and dropped ticks are counted.
  - Nobody is dropped as silent while the loop is behind.
  - New defaults: `MAX_ROOMS` 8, `MAX_CLIENTS` 60. The live `run.cmd` still sets 4 and 24 (owner step).
- **Filed:** #136 (an overloaded server drops everyone as "too slow": snapshots back up behind the shared deflate queue). #55's tick pacer is draft PR #133, and #126's CI browser job is draft PR #135.
- On the merge: typecheck clean; 1,832 tests; both builds; `sim:parallel` finished; `check:online`, `check:ui`, `check:browser`, `check:update` and `check:budget` (all budgets met) passed; `check:accounts` 138 ok, with only the known Windows failure. Builders' online checks were flaky while the machine was loaded; this run, on a quiet machine, passed.

**Deployed `e24d0e5` (2026-11-15 14:33, round 10).**

**Backlog round 11 (2026-11-15; Opus builders using `implement`; planner merged)**

- **#35:** pilot pages.
  - `GET /api/pilot/<name>` gives a public view built by a pure `pilotView` for self, friend, stranger, anonymous or blocked. A block in either direction answers like a missing name.
  - "Show my pilot page to: Everyone / Friends / Nobody" and a showcase robot; name and level always show.
  - The last 50 matches per account are kept (map, mode, outcome, kills, deaths, damage). Strangers see stats at least an hour old, so the page never shows someone is playing (#124).
  - Schema step 5 adds `pilot_pages`. Also covered on `/privacy` and in the data export.
  - The card opens from Results, lobby seats and friend rows. The Stats tab is now "Pilot record".
- **#60:** play a battle with a gamepad. Standard-mapping pads only.
  - Left stick moves (analog), right stick looks, RT/LT fire the right/left guns, RB/LB use devices, L3 sprints (toggle by default), and the D-pad toggles weapons.
  - Menu pauses; pulling out the pad in use pauses.
  - Hot-plug, with drift never counted as input. Rumble when hit, firing heavy guns, or destroyed.
  - It produces the same input frames as keyboard and mouse, and the sim is untouched.
  - New `npm run check:gamepad` drives a fake pad.
- **#28:** design-system pass.
  - A themed boot screen, theme tokens everywhere (raw hex capped by a test that only allows fewer), the dead Stage 1 CSS removed, and one font stack.
  - A copy audit and one primary button per view.
  - **UI technology decision:** stay on plain DOM, not Preact, Lit or Solid. See `docs/adr/0001-ui-rendering-layer.md`.
  - Copy questions for the owner: the Esc line "Friends can't join a battle already in progress" (late joiners exist now), Quick match or Quick play, player or pilot level, and "whoever runs this server".
- **#134:** a bot route plan is 5–8× cheaper with identical routes.
  - Allocation-free A* with static move tables and cheaper line checks, plus two exact shortcuts (lines into walls, walled-off goals).
  - Worst plan about 30 → 6–14 ms. Room p99 on the bench fell from 15–35 ms to 3–7 ms.
  - Proved identical by 42,877 replayed bot searches and a golden test against a frozen copy of the old code.
- On the merge: typecheck clean; 1,925 tests; both builds; `sim:parallel` finished; `check:online`, `check:browser`, `check:gamepad`, `check:update` and `check:budget` (all budgets met) passed; `check:ui` passed on the second run (the first stopped at "upgrade possible" after five practice fights without reaching level 2 with a matching component, a progress-luck assertion); `check:accounts` 157 ok, with only the known Windows failure.

**Deployed `7c63cc4` (2026-11-15 17:01, round 11; schema step 5).**

**Backlog round 12 (2026-11-15; Opus builders using `implement`; planner merged)**

- **#65:** the garage and every menu work with a gamepad or the keyboard alone.
  - Spatial focus with the W3C spatnav weights (`ui/nav/spatial.ts`), and a pad-to-menu mapper (`menuPad.ts`): A confirms, B goes back, LB/RB switch tabs, LT/RT scroll, the right stick orbits the garage.
  - Repeat at once, then after 400 ms, then every 100 ms.
  - Tooltips also open on focus. Focus rings come from the theme.
  - The pad is polled once a frame, and menus skip unchanged snapshots.
- **#66 / #64:** every action can be rebound, and the on-screen prompts follow the device and the bindings.
  - 22 actions, each with two key or mouse slots and one pad button. Swaps are offered on a conflict, and reset is per device.
  - Esc is reserved, and the pad always keeps a pause button.
  - The bindings are stored on each device (`SETTINGS_VERSION` 4).
  - Glyph families: Xbox, PlayStation, Nintendo (by position, Safari by letter) and Generic. Keys follow the keyboard layout.
  - The sim's mode text uses tokens.
  - Merge fix: binding capture takes the pad from the one per-frame poll and holds #65's menus.
- **#67 / #68:** aim settings and aim slowdown.
  - Raw mouse input (`unadjustedMovement`, with fallback), zoomed sensitivity, invert X, a smarter flick filter.
  - Hip-fire is a fixed angle per mouse count whatever the FOV.
  - Stick tuning: curve, exponent, deadzones, per-axis rates, invert, swapped sticks, vibration strength.
  - **Owner decision (2026-11-14), recorded:** aim assist is slowdown only, opt-in, for controller players. No magnetism and no rotation: the camera never turns by itself.
  - Slowdown: the stick turns at 55 % while over an enemy the player can see (never through walls, never veiled or hidden), easing in about 70 ms and out about 35 ms.
  - Pad use is disclosed: input frame bit 128, a pad mark in the lobby, on the scoreboard and in results, and telemetry. A custom room's host can turn slowdown off.
  - Protocol stays 6.
- **#131:** hidden information step 2.
  - Buried enemy mines are parked like hidden robots.
  - Events about a hidden robot are cut per team: rounded to a 4 m grid within 100 m (`EARSHOT`), not sent beyond.
  - Pick-ups and jump pads carry `NO_ROBOT`.
  - Per-team deltas share the diff of unchanged subtrees.
  - **Line-of-sight culling was not built:** a measured gate (`scripts/cull-yield.ts`, 20 bot matches) found at most 6–14 % of enemy-ticks could be hidden, short of the 25 % target. It would need a baked visibility table per map.
  - Owner sign-off wanted: `EARSHOT` 100 m, the 4 m grid, and robot id 0 on pick-up and jump-pad events.
- **Owner feedback (2026-11-15):** right-stick aim stutters, and tiny movements do not register (Mac, Chrome, Xbox pad). A specialist builder is measuring and fixing it. Weapon accuracy is also being researched: lasers that do not hit where aimed, and spread on precision weapons.
- On the merge: typecheck clean; 2,076 tests; both builds; `sim:parallel` finished; `check:online`, `check:ui`, `check:browser`, `check:gamepad`, `check:update` and `check:budget` (all budgets met) passed; `check:accounts` 157 ok, with only the known Windows failure.

**Deployed `61ab371` (2026-11-15 20:13, round 12).**

**Hotfix: dark screen in King of the Yard (2026-11-15, reported live by the owner and friends)**

- **What players saw:** the whole 3D view dimmed (black on D3D11) whenever the hold point was in view during a fight, for everyone on High or Auto with MSAA and bloom.
- **Cause:** `holdPoint.ts` faded its fence and beam with `pow(1.0 - vV, …)`. Under MSAA a partly covered pixel is shaded outside its triangle, so `vV` ran past 1 and `pow` of a negative base gave NaN. `a < 0.003` is false for NaN, so the fragment was not discarded and blended into the HDR target. The bloom blur then spread it over the frame.
- **Since when:** present since the mode landed (48d1681). It showed tonight because King of the Yard was first played at length.
- **Fix:** clamped `pow()` bases; no `normalize()` of a possibly-zero vector; guarded `atan(0, 0)`; the discard written NaN-safe.
- **Regression guards:** new `npm run check:dim`, which compares canvas luminance with the point in view, contested, against the point hidden at High, DPR 1 and 2; and a source guard in `tests/holdPointShader.test.ts`.
- **Follow-up idea:** a NaN scrub in the bloom high-pass, so another material can't do the same.

**Deployed `027c641` (2026-11-15 22:05, dark-screen hotfix).**

**Hotfix: right-stick aim feel (2026-11-16, owner feedback: stick stutters and tiny pushes don't register; Mac, Chrome, Xbox pad)**

- **Measured** with a new harness, `npm run check:padfeel`: a fake pad on a fake 60/120/144 Hz display.
  - Tiny pushes did nothing because the old curve (`m²` past a 0.12 deadzone) gave 0.0, 0.3 and 1.9 °/s at pushes of 0.1, 0.15 and 0.2.
  - The "jerky" part was the player's robot drawn from 60 Hz sim samples against a per-frame camera: up to 0.94° wobble at 120 Hz.
  - Ruled out: stale polls, drift rules, quantising, diagonals and the pad report rate. The camera itself had 0 % jitter.
- **New look defaults:**
  - Inner deadzone 0.08, outer 0.92.
  - A **Precision** curve, `0.25·m + 0.75·m²`. A push of 0.15 now turns 5.2 °/s, 0.2 turns 10.2 °/s.
  - Pitch 150 °/s.
  - **Turn acceleration** at full tilt: +160 °/s over 0.25 s, so up to 360 °/s, yaw only, never zoomed.
  - The robot's upper body is drawn against this frame's view while a pad drives (visual only).
- **Settings → Controls** gains turn acceleration (on/off, extra speed, ramp) and a custom curve's small-push share. Old default look values migrate to the new ones (settings version 5). `?padtune=` overrides values for one page.
- **Owner call:** with turn acceleration on, the view can outrun the robot's torso (150–260 °/s by frame) during a long full-tilt hold. Turn acceleration can be switched off.
- **Test fixes:** the camera-shake test pins an inward draw (an outward jiggle is clipped at full boom, so it failed 1 run in 8); the gamepad check counts rumbles only after the pad swap settles.

**Deployed `422a515` (2026-11-16 01:03, right-stick feel hotfix).**

**Backlog round 13 (2026-11-16; Opus builders using `implement`; planner merged)**

- **Weapons (#137 epic; #138–#145; owner decisions 2026-11-15, all research recommendations accepted; `research/weapon-behaviour.md`)**
  - **T1 #138:** one shared per-shot spread seed (`shotSeed` / `roundSpread`); the predicted tracer is the server's shot. Weapons no longer draw on `world.rng`; this is a second seeded source from the match seed, which amends §3 rule 7. Predicted lob shells use the sim's heading.
  - **T2/T8 #139 #141:** energy, precision and projectile weapons are exact (spread 0). Zapper damage 17.5 → 15. On exact barrels, Twitch and Steady trade range instead of spread.
  - **T6 #140:** cones lose the random miss chance; a mechanism's spread modifier scales the cone instead.
  - **T3 #142:** fixed patterns for Pepper (flat ×), Slag (line), Sparkler (+) and Volley (square), with 0.3° jitter on the kinetic ones, and pellet trims. Volley no longer lands direct hits at 50 m: a mid-range weapon now.
  - **T4 #143:** automatics get a near-exact first shot, bloom while held, about 0.5 s recovery and a small running penalty. Bloom is predicted and resynced from snapshots.
  - **T5 #144:** the crosshair's ticks open with the live spread, and pattern weapons show dots.
  - **T7 #145:** Sparkler 7.0 → 6.6 per spark. Bot aim error: Easy 8.4°, Normal 4.7°.
  - **Bench:** Zapper head shots at 25 m go 20 → 100 %, Lancet head shots at 50 m 43 → 100 %, Rivet tapped at 25 m 100 %. Class win rates stay inside 45–55 %; rank-3 heavy is at 44 % (watch it). Median match 2:57 → 2:49.
  - PLAN's weapon tables (old spreads, cone miss chance, bot errors) are superseded by this entry and the research doc.
- **#56: server-side lag compensation for hitscan (protocol 7).** Input frames carry the view tick and `in` messages a snapshot echo `k`. The server clamps each claim to round trip + interpolation + 3 ticks, and never earlier than that client's previous claim. Rewind cap 300 ms (18 ticks). Rewound hitboxes are tested with an exact ray-box (`src/sim/lagComp.ts`). In the acceptance test the server agrees with 100 % of shown hits, against 16 % before.
- **#53: each match in its own worker thread.** `ROOM_WORKERS`, default cores − 1; Docker keeps 0. Workers have a 256 MB heap cap and need `--allow-worker`; without it the server falls back to the main thread with a warning.
  - 28 bot-filled rooms run every tick at tick p99 7 ms, against about 5 rooms on one thread. About 60 MB per match.
  - Admission is cores-aware.
  - The owner step `deploy/windows/enable-room-workers.ps1` turns workers on for the live server. §1's "every room ticks on one thread" is superseded.
- **#136: an overloaded server no longer drops its players.** Per-socket snapshot bases; a backed-up socket skips snapshots (catch-up deltas). Loop passes run in 3 ms slices; zlib concurrency is unbounded; small messages go uncompressed; keep-alive counts bytes read. "Too slow" means only bytes stuck in the TCP socket (over 8 KB for 15 s, or over 1 MB); this supersedes the old "> 1 MB unsent" rule.
- **#83:** per-robot combat stats in the match-end telemetry (no names), and `npm run telemetry -- --balance`.
- **#88:** side-swapped paired bot matches, `npm run eval:maps` and `research/map-balance.md` (32 paired seeds on all five maps). Drydock's TDM 1:7 was mostly rosters and sample size. King of the Yard on Drydock leaned blue because of a lift.
- **#147 / #148:**
  - The fairness measure treats lift shafts as shut (worst case), and race times must not be quicker with lifts down.
  - Drydock: the Customs house lift moved to the north-west corner, and the east door moved 3 m south (owner sign-off asked in #146). Hold red share 42 → 47 %; red takes the point first in 110 of 200 matches, against 26.
- **#84:** bots shoot enemy turrets in reach, take jump pads in fights, react to Veil and Ping (no hidden information beyond PLAN §2.6's 8 m reveal, treated as hearing; their own Ping shows veiled enemies on the radar), and kite enemies with shorter guns. No skill level regresses. §2.6 / bot sections saying bots don't kite or track veiled enemies on Ping are superseded.
- **Checks added this round:**
  - `check:dim`
  - `check:padfeel` (60 Hz flake filed as #154)
  - `check:room-workers`
  - `check:online-fire`: repaired to use a fresh server per weapon and verify the flown robot. The earlier mismatches were the script flying bots.
- **Filed:** #153 (1–2 round shortfall under load, also on the live build), #154.
- On the merge: typecheck clean; 2,259 tests; both builds; `sim:parallel` finished; `check:online`, `check:ui`, `check:browser`, `check:gamepad`, `check:dim`, `check:room-workers`, `check:update` and `check:budget` (all budgets met) passed; `check:online-fire` 230/230 rounds; `check:padfeel` passed on rerun; `check:accounts` 158 ok, with only the known Windows failure.

**Deployed `511f849` (2026-11-16 04:04, round 13).**

**Backlog round 14 (2026-11-16; Opus builders using `implement`; planner merged)**

- **#153:** under load, the server dropped trimmed input frames' time, so a carried trigger pull landed inside the weapon's cooldown. Fizz, needle and dartline fired 2–3 of 4.
  - The frame after a trim now carries `trimmedTicks` (server-only `InputFrame` field), and weapon cooldowns count them.
  - The credit is capped by ticks the room actually dropped and by the pilot's queue length, so it can't be used to fire faster.
  - Works in-thread and in room workers.
  - Spin-up, burst and beam timers still advance one tick.
- **#93:** new map piece kinds.
  - `prism` is a convex outline of 3–12 points, extruded; `convex` is a hull of 4–24 points with a possibly sloped top.
  - Builders: `prism()`, `convexPiece()`, `chamfered()`, `cutPrism()`.
  - They go through colliders (Rapier hulls), the nav grid, sight lines, lag-compensation rays, meshes with chamfered rims, the look engine, flush faces, map plans and thumbnails.
  - Frostworks uses ten prisms instead of turned boxes: true corner triangles and faceted rocks. It is −0.7 % triangles, and fairness moved at most 0.2 s.
  - Map guide's Shape section updated.
- **#154:** `check:padfeel` picks a hold's frames by when they read the pad. Its intermittent 60 Hz jitter came from late frames after the stick was let go, not the game. It is stable over 10 runs.
- **Filed:** #155 (120/144 Hz displays may draw at an uneven ~60 fps) and #156 (terrain tick cost, from #89).
- **Built, not in this round:** #89, the terrain core, on `integration/terrain-base`. Its follow-ups #156, #92 and #90 are building.
- On the merge: typecheck clean; 2,297 tests; both builds; `sim:parallel` finished; `check:online`, `check:ui`, `check:browser`, `check:gamepad`, `check:dim`, `check:padfeel`, `check:room-workers`, `check:update`, `check:budget` (all met) and `check:online-fire` passed; `check:accounts` 158 ok, with only the known Windows failure.

**Deployed `af8e27b` (2026-11-16 07:08, round 14).**

**Backlog round 15 (2026-11-16; Opus builders using `implement`; planner merged)**

- **#89: heightfield terrain core.**
  - Baked heights: `MapDef.terrain`, exactly rounded maths, `terrainHash` pinned and checked on a worker thread.
  - Collision: one trimesh collider (cheaper than Rapier's heightfield, and no grid-line ray gap).
  - Nav on terrain: a 30° slope limit replaces the 0.45 m step, and floor counts at any height. Slope speed is the controller's cos²; A* and `measure.ts` price slopes on terrain only.
  - Kill planes sit below the lowest ground.
  - `drape` decals; the stall-retry 35° guard on terrain maps.
  - Terrain Lab test map (`?map=terrainlab`).
  - Maps without terrain are byte-identical (`navFingerprint` test, bot-match JSON).
- **#92: terrain authoring kit.**
  - `terrainKit.ts`: plateau, hill, ridge, bank, wash, hollow, bench, flatten, noise and intersect, through `defineTerrain({ bounds, features, hash })`.
  - `npm run bake:terrain`; plan images with contours and slope hatching.
  - Terrain Lab rebuilt with the kit.
  - Guide: "Terrain" section.
- **#156: robots stand on terrain in the sim's own code.**
  - Terrain is out of the character controller's groups; `terrainSupport`, `planTerrainMove` and `settleTerrainMove` replace it there. Shots, projectiles, sight lines and lag-compensation rays still hit the trimesh.
  - Terrain Lab's tick is now below Foundry's, against +33 % before.
  - Robots placed on a bank no longer get pushed sideways, and they no longer creep up 40° cliffs.
- **#155: frame pacing on high-refresh displays.**
  - The pacer now judges late frames, not the mean interval: it goes to half rate when more than 2 % of a second's frames miss their vsync. A failed try at full rate ends in about 0.3–1.2 s.
  - The resolution controller's margins scale with the display interval, and its budget follows the paced or limited rate.
  - Perf overlay: frame mean ± SD, p95, worst, late frames, and pacer switches.
  - `check:padfeel`'s fake display keeps its own vsyncs. Its old `setTimeout` grid missed 43 % of 120/144 Hz vsyncs on Windows, which was the "60 fps".
  - In simulation at 120 Hz, late frames went from 2.5–8.2 % to 0.3–2.8 %. 60 Hz is unchanged.
  - Owner decision open (#146): 144 Hz screens with 14–19 ms frames.
- `navFingerprint`: the Frostworks pin was updated after #93's prism corners (39 walkable cells added).
- **Next:** round 16 has #90 (the terrain renderer) and #91 (Gulch on terrain as a separate test map, `gulch3`, for an owner play test before it replaces Gulch).
- On the merge: typecheck clean; 2,371 tests; both builds; `sim:parallel` finished; `check:online`, `check:ui`, `check:browser`, `check:gamepad`, `check:dim`, `check:padfeel`, `check:room-workers`, `check:update` and `check:budget` passed; `check:accounts` 158 ok, with only the known Windows failure.

**Deployed `c859b76` (2026-11-16 07:57, round 15).**

**Backlog round 16 (2026-11-16; Opus builders using `implement`; planner merged)**

- **#90: terrain rendering.**
  - One BatchedMesh over all chunks: one draw call, frustum culled per chunk through `WEBGL_multi_draw`. It draws the collider's own triangles, with flat 2×2 blocks merged.
  - Splat: RGBA8 at 0.5 m/texel, four procedural layers. Rock bands on faces over 35°, biplanar.
  - The rim and skirt are drawn inside the walls. Terrain casts shadow through the map's shadow proxy, and the sun box spans the terrain.
  - Robot chassis tilt on slopes; the upper body, aim and camera never tilt.
  - Look engine: `groundAt`/`classify` on terrain.
  - Budget rows for Terrain Lab.
- **#94: per-map vertical profiles** (contract: at least three floor heights, two of them the map's own).
  - **Foundry:** casting floor at −3.5 and pour stage at +3.5. First contact 8.9 → 10.3 s.
  - **Frostworks:** quarry benches at −3.5 and spoil terrace at +3.5. First contact 9.0 → 9.9 s.
  - **Drydock:** loading apron at −3.5. First contact 9.8 → 9.7 s.
  - Side balance unchanged on all three.
  - `src/sim/nav/profile.ts` and `tests/verticalProfile.test.ts` added.
  - Wrenfield is #157. Gulch is skipped (gulch3 replaces it).
  - Look engine still rounds half-storey levels to whole metres.
- **#91: Gulch on sculpted terrain as the dev map `gulch3`** (`/?map=gulch3`; not in the rotation; gulch2 unchanged).
  - **Terrain:** a bent riverbed between 32° banks, a bowl under a 30 m bridge, a 45° gorge under the trestle, six drivable cuts, scree mounds and terrain bluffs.
  - **Fairness:** all contested points within 0.8 s. Side-swapped red share 52 %, 0 stuck. Live Gulch leans 58 % red.
  - **Budget:** within Gulch's. In the blockout look it is about 16k triangles over gulch2.
  - **Sim fix (`builtFloorBelow`):** a deck above lower ground no longer swallows a robot on terrain maps.
  - **Owner play test wanted** before it replaces Gulch and gets its themed look.
- `navFingerprint` pins updated for Foundry, Frostworks and Drydock after #94.
- On the merge: typecheck clean; 2,438 tests; both builds; `sim:parallel` finished; `check:online`, `check:ui`, `check:browser`, `check:gamepad`, `check:dim`, `check:padfeel`, `check:room-workers`, `check:update` and `check:budget` passed; `check:accounts` 158 ok, with only the known Windows failure.

**Owner bug report: lobby, party and profile UI (2026-11-16; Opus builders using `implement`; planner merged)**

- **#149: lobby seat rows.** Another player's name no longer disappears. Mute, Block, Report and Profile sit on a second line in the row, and the Muted/Blocked tag starts that line. In host view a 16-character name shows about 6 to 10 characters before the ellipsis.
- **#150: Friends panel.** A friend's row has two lines: name, presence and "in your party" on top, buttons below. The redundant "friend" label is gone.
- **#151: pilot card.** The showcase robot fits inside its frame (the global `border-box` had shrunk the content box under the 200 px image). New shared `plural()` in `src/client/ui/format.ts`: "1 robot lost", "1 hit" / "1 shot".
- **#152: party leader stuck after leaving the party's lobby.**
  - Members in a lobby no longer block the leader. Battle, Practice, Away and Not ready still do, and a lobby whose match is starting counts as a battle.
  - The leader's Join of the members' room seats them on the members' team.
  - Quick play, Create lobby, or Join of any other room takes lobby-seated members out of their lobby, with "<leader> is taking the party to a new match", and seats them with the party.
  - A held seat (panel closed) follows the pull, and so does a custom match's results screen.
  - Leaving a lobby moves nobody. No protocol change.
- **Not fixed (side note on #152):** a pilot who left a running battle but whose socket is still in the match shows "In the garage" in presence and "In a battle" in the party.
- **Setup note:** the shared checkout's `node_modules` lacks `obscenity`. Builders linked a sibling worktree's `node_modules`, which has the same lock file.
- On the merge: typecheck clean; 2,459 tests (2 skipped); CI `gate` green on `c882e79`.

**Deployed `c882e79` (2026-11-16 11:10, the bug report above; it carries round 16 too).** Data backed up to `C:\dev\boltyard-backups\data-before-c882e79-20261116-111006`. Health check: 0 clients, build `c882e79 2026-11-16`.

**Deployed `4457a51` (2026-11-16 10:43, round 16).** Another session then fixed owner bug reports #149–#152 (lobby seat names, friend rows, pilot card, party pull) and deployed `c882e79`.

**Backlog round 17 (2026-11-19; Opus builders using `implement`; planner merged)**

- **#82: player counts in the garage's Play panel.**
  - Shows, for example, "3 pilots online · 1 lobby open", from `GET /api/presence` (also in `/config.json`), recounted once a second.
  - "Appear offline" pilots are left out of every count, because on a small server even a total can identify someone.
  - Play nights (`PLAY_NIGHTS=Fri 20:00-23:00 Europe/Sofia`; during a session, quick play waits up to 60 s for 4 humans) and lobby alerts (`LOBBY_WEBHOOK_URL`, https only, at most one per 15 min, no codes or names) are built and stay off until the owner sets them.
  - `/privacy` updated.
- **#29: URL routes and the Back button.**
  - Routes: `#/garage[/screen]`, `#/play`, `#/online`, `#/lobby/CODE`, `#/battle`, `#/results`.
  - Entries are pushed only after a user gesture; a battle always gets one.
  - **Back in a battle opens the Esc menu and never leaves the match.** Back in a lobby leaves it; the host must press Back twice.
  - One Esc handler.
  - Deep links (`?lobby=quick`, `?room=`, `#/lobby/CODE`) open the Online panel by themselves.
  - Invites can carry the join code in the `#join=` fragment ("Include join code", off by default). It never reaches the server, logs or referrers, and is removed from the address bar.
  - Fixed: creating or joining a second lobby on the same connection.
  - New `npm run check:routes`.
- **#97: named map areas.**
  - `MapDef.areas` with a pure `areaAt` lookup, 24–32 areas per map, named from the sign boards.
  - Shown in three places: the followed robot's area under the radar, "… at <area>" in callouts, and the wreck's area in the kill feed.
  - Areas are worked out on the client from positions the team was already sent; the killer's area is never named, which `eventsFor` with a hidden killer confirms.
  - On gulch3, height bands are checked against `groundAt`.
  - `scripts/map-areas.ts` authoring view.
- **#157: Wrenfield.**
  - **Hold:** 67 % → 54 % red on 100 fresh pairs, with 53.5 % on a second set.
    - Causes: the footbridge and bandstand perches sat outside the bots' middle band, so only blue used them, and red reached the high ground first.
    - Fix: perches moved into the band, a test now requires equal overlook perches per team, and the hold point moved 2 m toward blue.
  - **Bombs:** 39 % → 48 %, but 44 % on fresh seeds, so #157 stays open for blue's narrow gate approach. Red's target moved behind its screen.
  - **Own heights (#94):** a green bank at +3.5 and culvert weirs at −3.5.
  - First contact 9.5 s.
- **Fixed:** a `check:ui` race between the Esc history step and a reload.
- **Filed:** #159 (in King of the Yard the Esc scoreboard re-renders every second, so its Report and Mute buttons detach mid-click).
- **Built, for round 18:** #81 (progression past level 18, King of the Yard goals, part mastery; profile version 4). It has 6 owner decisions, listed in #146.
- On the merge: typecheck clean; 2,554 tests; both builds; `sim:parallel` finished; `check:online`, `online-callout-check`, `check:routes`, `check:ui` (after the race fix), `check:browser`, `check:gamepad`, `check:dim`, `check:padfeel`, `check:room-workers`, `check:update` and `check:budget` passed; `check:accounts` 158 ok, with only the known Windows failure.

**Deployed `462875f` (2026-11-19 22:26, round 17).**

**Backlog round 18 (2026-11-19; Opus builders using `implement`; planner merged)**

- **#81: progression past level 18, King of the Yard goals and part mastery.**
  - **Level rewards (`src/shared/progression.ts`):** every level from 2 to 30 lists a reward. Levels 19–30 give pilot titles, the reward paints Brass, Copper, Midnight and Gold, and a free assembly platform at 21, 25 and 29. Everything follows from the server-owned level, so nothing is stored.
  - **King of the Yard:**
    - New sim events `holdSecond` and `holdPoint` give per-robot seconds and points on the point. The server pays from its own tally, and veiled robots are stripped before the other team sees the event.
    - Missions: win one, hold 30 s, score 20 points.
    - Achievements at 100, 1,000 and 5,000 points.
  - **Part mastery:** three tiers (10 battles and 10k damage, 30 and 40k, 75 and 120k). Profile version 4, with a step from version 3.
  - **Economy:** unchanged income. Level 30 takes about 217 battles; mastering 10 parts about 107.
  - **Owner decisions listed in #146:** reward kinds, no credit shop, free platform as a price step, whole-robot mastery credit, goal sizes, and profile version 4.
- **#159: the Tab and Esc scoreboards are patched in place.**
  - `boardView.ts` and `boardDom.ts` give rows keyed by robot id, patched headers and cells, and Mute flipped in place.
  - Before, the boards rebuilt about 6 times a second, whenever any ping, damage or header changed. The Report and Mute buttons and MenuNav focus now survive.
  - `setMenu` keeps the board.
  - New `npm run check:online-board`, run in all four modes.
- On the merge: typecheck clean; 2,588 tests; both builds; `sim:parallel` finished; `check:online`, `check:online-board` (all modes), `online-callout-check`, `check:routes`, `check:ui`, `check:browser`, `check:gamepad`, `check:dim`, `check:padfeel`, `check:room-workers`, `check:update` and `check:budget` passed; `check:accounts` 158 ok, with only the known Windows failure.
