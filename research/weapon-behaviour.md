# Weapon behaviour: accuracy, spread and "trust the aim"

**Filed (2026-11-15, after the owner took every recommendation in §6):** epic #137. The tickets are T1 #138, T2 #139, T3 #142, T4 #143, T5 #144, T6 #140, T7 #145 and T8 #141.

Research for the owner's feedback of 2026-11-15. Written 2026-11-15 on `integration/round12` (61ab371). This is research and a proposal only: no game code changed. The bench script `scripts/weapon-accuracy.ts` is new.

> **What the owner said:** "My aim is good, but the weapons don't shoot every time in the same direction. If it's a laser, it should always shoot in the same direction, because we are using energy, or yeah, it's slow for a laser. And what will happen if I aim at the head and then the weapon itself misses? For example, if it's a nail gun or something, there is a chance it could miss a shot or two. But for a laser, it's not that good."

## 0. Summary

**What is wrong today**

- **Every barrel except the cones and Sunbeam rolls a random direction for every shot.** The roll is uniform inside a cone of `spreadDeg` (`applySpread`, `sim/weapons/common.ts`). Nothing reduces it:
  - no first-shot accuracy;
  - no recovery, because there is no bloom: the cone is the same on the first shot as on the hundredth;
  - no zoom bonus (`ctx.zoom` is passed to the handlers and never read);
  - no movement or airborne term.

  So aiming carefully gains nothing on a weapon with spread: a tap has the same cone as a held trigger.
- **The energy weapons, which look like lasers, have random spread** (measured, light target, 200 rounds a cell, crosshair held dead centre):

  | Weapon | Spread | Measured |
  |---|---|---|
  | Zapper (cyan bolt) | 2.5° | Aiming at the head from 25 m: 45% of shots touch the robot, 18% hit the head |
  | Lancet (thick cyan "beam" tracer, 1 shot/s) | 0.8° | Head from 50 m: 55% touch the robot, 38% hit the head |
  | Arc | 1° | Head from 50 m: 23% hit the head |
  | Sparkler | 8°, random pellets | 10 m, body: 75% of pellets touch the robot |

  Only Sunbeam (the continuous beam) is exact. **The "laser that is slow" is almost certainly the Lancet**: it draws a laser-beam tracer, fires once a second, and misses heads at range by pure chance. The Zapper is the fast laser that sprays.
- **No energy weapon is a slow projectile.** Zapper, Lancet, Arc, Sparkler and Sunbeam are all hitscan. "Slow" can only mean fire rate.
- **Online, the tracer you see is not the shot the server fired.** `FirePredictor` rolls spread with its own client RNG (`client/net/FirePredictor.ts`, line 18: "spread is rolled with a client RNG"). `NetDriver.isPredictedFire` then drops the server's own `shot` events for the local robot, so the true shot is never drawn.
  - The two rolls are independent. With per-shot hit chance *p*, the drawn tracer shows the wrong outcome (a hit that missed, or a miss that hit) in 2·*p*·(1−*p*) of shots.
  - That is **50% of Zapper shots at the head from 25 m (p = 0.45)**, and about **40% of Rivet shots at the body from 25 m (p = 0.72)**. This is the clearest "I aimed at the head and it missed" case: the player watches the bolt hit the head and gets no hit marker.
- **The cone weapons have a pure dice-roll miss.** With Twitch, 30% of a Spritz or Furnace's module shares are dropped at random (`coneMissChance`).
- **Spread draws from the shared `world.rng` stream.** Every shot shifts every later random event in the match (bot decisions, head-loss reversal axis, and others). That is deterministic, but fragile.
- **The aim model itself is sound.** The bench's "crosshair-module" column equals the "hit-module" column for every spread-free weapon at every distance and movement. Longshot and Sunbeam land 98–100% on the module under the crosshair at 10, 25 and 50 m, with the shooter or the target strafing. There is no barrel-to-camera parallax in the open. The misses come from spread, not from the P0 aim line.

**The proposal in brief**

- **Energy weapons and precision weapons become pinpoint:** spread 0, always.
  - Zapper, Lancet, Arc and Sunbeam stay hitscan. Zapper damage drops 17.5 → 15 to pay for it.
  - Dartline, Longshot, Needle, Slugger and Skipper go to 0. They are already nearly exact.
  - Single-shell projectiles (Fizz, Haymaker, Scatterpack, Thumper) go to 0 as well. Projectiles are skilled through travel time, never dice.
- **Shotguns fire fixed patterns** with no random rotation (Overwatch 2020, TF2 competitive, Apex, CS2):
  - Pepper and Slag keep a tiny seeded jitter (0.3°). Sparkler, an energy weapon, has none.
  - Volley's four rockets become a fixed square.
- **Kinetic automatics get first-shot accuracy plus bloom and a small movement penalty, instead of a constant cone.** These are Rivet, Hammerdrill, Churn, Stitch and Piercer: "a nail gun can miss a shot or two".
  - A tap is near-pinpoint (0.3–0.5°).
  - Holding the trigger grows the cone to a little above today's value.
  - The cone recovers within about 0.5 s of releasing.
- **Shared per-shot seed.** Spread is rolled from `hash(match seed, robot, weapon, round number, pellet)` by one function that the sim and `FirePredictor` both call. The tracer you see is then the shot the server fired.
- **The reticle tells the truth.** Each side's crosshair tick moves out to that side's current spread. Shotguns show their pattern as faint dots.
- **Cones lose their miss chance.** A mechanism's spread modifier scales the cone's width instead.

**Owner questions** (§6) cover: pinpoint for every energy weapon, lasers staying instant, the Lancet's cadence, kinetic automatics (bloom or fixed recoil), shotgun jitter, a movement penalty, the dynamic reticle, and damage rebalancing.

---

## 1. Audit: every barrel as it is today

Source: `src/shared/catalog/weaponParts.ts`, `src/shared/loadout.ts` (`resolveWeapon`), `src/sim/weapons/*.ts` and `src/client/net/FirePredictor.ts`.

**Common to every row:**

- **Spread** is `applySpread(dir, spreadDeg, world.rng)`: a direction uniform in angle round the aim, with radius `tan(spread)·√u`. That makes it uniform over the disc: half of all shots land in the outer 29% of the radius, so there is no centre bias.
- **Spread does not change with state:** standing, moving, sprinting, airborne and zoomed all give the same value.
- **There is no bloom and no recovery.** First-shot accuracy is the same as every later shot.
- **The seed** is the match seed via `world.rng` on the server and offline. The online client predicts with an unrelated `Rng(seed ^ 0x51ed270b)`, so its tracers are independent draws.
- **There is no damage falloff with distance.** Damage is flat out to `range`, then nothing. Penetration halves damage per wall.
- **Aim model:** a ray from P0 along the camera angles finds the crosshair point, and every muzzle fires at that point (at most 15° of convergence). Measured parallax is zero in the open (see §2).
- **Hit zones.** Each module takes damage only where it is hit. There is no headshot multiplier: the head's value is that destroying it reverses the controls. Light target hitboxes:

  | Module | Size |
  |---|---|
  | Body | 1.44 × 1.08 m |
  | Head | 0.84 × 0.64 m |
  | Arms | 0.52 m square, sticking 1.2 m forward |

  From 25 m the head is ±0.96° wide and ±0.73° tall, so any spread above about 0.7° turns head shots into a lottery.
- **Mechanism modifiers:**
  - Twitch: spread +30%.
  - Steady: spread −40%.
  - On a cone weapon the modifier becomes a miss chance (`spread/30 + mod`, so Twitch drops 30% of shares).
- **The energy cost** is per shot (§2.3: no heat, and regeneration waits 2 s after any shot).

| Barrel | Class | Family | Hit model | Projectile speed | Spread | Rate /s | Range | Damage | Ammo / energy | Tracer look | Notes |
|---|---|---|---|---|---|---|---|---|---|---|---|
| rivet | L | rapid | hitscan | — | 3° | 4 | 45 | 8.3 | 480 | yellow bolt | starter |
| pepper | L | pellets ×5 | hitscan | — | 7° | 1 | 25 | 5 × 6.4 | 80 | short bolts | random pellets |
| zapper | L | rapid, **energy** | hitscan | — | **2.5°** | 3 | 45 | 17.5 | 1 energy | cyan "zap" | looks like a laser |
| dartline | L | precision | hitscan | — | 0.4° | 1.8 | 80 | 16 | 140 | pale beam | |
| needle | L | projectile | projectile | 60 | 0.6° | 1.1 | 80 | 32 | 90 | pink spike | |
| fizz | L | aoe | projectile | 35 | 1.5° | 1 | 60 | 16 + 6 splash @ 3 m | 80 | green fizz | |
| spritz | L | cone 14° | sampled cone | — | 0 | 1 | 12 | 32 split | 80 | spray | Twitch = 30% random share miss |
| hammer | M | rapid | hitscan | — | 2.5° | 3 | 60 | 10.5 | 400 | orange bolt | |
| furnace | M | cone 12° | sampled cone | — | 0 | 5 | 13 | 13 split | 600 | flame | |
| lancet | M | precision, **energy** | hitscan | — | **0.8°** | **1** | 90 | 40 | 6 energy | thick cyan **beam** | **the "slow laser"** |
| volley | M | aoe ×4 rockets | projectile | 30 | 3° | 0.5 | 70 | 4 × (7 + 2 splash) | 60 | smoke | random rocket spread |
| piercer | M | penetrating | hitscan through walls | — | 2° | 2 | 70 | 16 (halves per wall) | 200 | purple beam | looks like a laser too |
| longshot | H | precision | hitscan | — | 0.1° | 0.7 | 150 | 34 | 50 | white beam | effectively pinpoint |
| haymaker | H | aoe | projectile | 32 | 1° | 0.5 | 90 | 34 + 9 splash @ 4 m | 40 | smoke | |
| slag | H | pellets ×5 | hitscan | — | 6° | 0.6 | 30 | 5 × 11.2 | 48 | bolts | random pellets |
| sparkler | L | pellets ×5, **energy** | hitscan | — | **8°** | 0.9 | 20 | 5 × 7.8 | 4 energy | violet zap | random sparks |
| skipper | L | ricochet | projectile, 1 bounce | 45 | 1° | 1.3 | 70 | 22 | 120 | skip trail | |
| stitch | L | burst 3 | hitscan | — | 1.5° | 9 in burst, 0.55 s pause | 55 | 9 | 360 | bolt | |
| arc | M | chain, **energy** | hitscan + 1 jump | — | **1°** | 1.5 | 50 | 23 (jump ×0.6) | 3 energy | jagged arc | |
| thumper | M | lob | projectile, gravity 20 | 30 (+30° lift) | 1° | 0.6 | 120 | 22 + 10 splash @ 3.5 m | 60 | smoke | aimed by pitch |
| slugger | M | projectile | projectile | 110 | 0.3° | 0.6 | 90 | 35 | 80 | tracer | |
| churn | H | spin-up | hitscan | — | 3.5° | 7 at full spin (25% at rest) | 55 | 6 | 700 | bolt | |
| sunbeam | H | beam, **energy** | continuous ray, 10 ticks/s | — | **0** | 10 | 45 | 3.2 / tick | 1.2 energy / tick | beam | already exact |
| scatterpack | H | cluster | projectile + 5 bomblets | 28 | 1.5° | 0.4 | 80 | 22 + 8 splash + 5 × 7 | 32 | smoke | |

**Client-side prediction, per family.**
- Hitscan families: a tracer ray-cast against what is drawn, using the client RNG's spread.
- Projectiles: flown locally with the client RNG's spread and matched to the server's projectile by weapon and order. The server's projectile replaces the predicted one, so a predicted rocket can visibly jump.
- Lob: the predictor calls `lobDir(r, lift)` without the converged yaw that the sim uses (`lobYaw`). On a side gun, the predicted shell starts on a slightly different heading from the real one. This is a small bug.
- Cone and beam: deterministic, so they match.

---

## 2. Measurements: `scripts/weapon-accuracy.ts`

```
npx tsx scripts/weapon-accuracy.ts --rounds 200 --fast              # every barrel, light target
npx tsx scripts/weapon-accuracy.ts --barrels zapper --mech twitch   # one barrel on a given mechanism
npx tsx scripts/weapon-accuracy.ts --target medium --dist 25,50
```

**What the script does.**
- It builds a 200 × 60 m empty range on the real sim (Rapier, real hitboxes, real convergence from P0).
- It puts a shooter on the basic mechanism of each barrel's class and a target robot facing it.
- Every tick it aims the crosshair at the centre of the target's body or head. That is perfect tracking: the only error left is the weapon's.
- It keeps the target alive and the shooter topped up, fires N rounds, and counts direct-damage events.
- Movement modes:
  - `smove`: the shooter A-D strafes, switching every 0.5 s.
  - `tmove`: the target strafes, and the shooter tracks its current position. Projectiles then miss by travel time.
- `--fast` fires one round per tick. Results are the same because nothing today depends on cadence. Drop the flag once bloom exists.

**Reading a cell.** A cell reads `direct / aimed-module / crosshair-module` in percent of rounds, pellets or rockets.
- `crosshair-module` counts hits on the module the P0 ray actually met that tick. When an arm stands in front of the body centre, the crosshair is honestly on the arm.
- For a spread-free gun, `direct − crosshair` is muzzle parallax. It measured 0 everywhere.

The noise is about ±3.5 points at N = 200.

### Today: light target (Scoot + Tin), 200 rounds per cell

| Barrel (spread) | Aim | 10 m still | 10 m shooter moving | 10 m target moving | 25 m still | 25 m shooter moving | 25 m target moving | 50 m still | 50 m shooter moving | 50 m target moving |
|---|---|---|---|---|---|---|---|---|---|---|
| rivet (3°) | body | 100/100 | 99/80 | 99/76 | **72**/33 | 78/41 | 69/33 | out | | |
| rivet | head | 84/84 | 76/75 | 77/69 | 38/**12** | 49/15 | 42/15 | out | | |
| pepper (7° ×5) | body | 83/52 | 83/47 | 75/35 | 18/6 | 20/7 | 17/5 | out | | |
| **zapper (2.5°, energy)** | body | 100/100 | 100/81 | 100/74 | **74**/46 | 89/55 | 78/46 | out | | |
| **zapper** | head | 92/92 | 88/88 | 80/76 | **45/18** | 44/20 | 43/14 | out | | |
| dartline (0.4°) | head | 100 | 100 | 100 | 100 | 100 | 100 | 98 | 99 | 99 |
| needle (0.6°, 60 m/s) | head | 100 | 100 | 46 | 100 | 100 | 31 | 72/67 | 75/67 | 1 |
| fizz (1.5°, 35 m/s) | body | 100 | 100 | 59/28 | 99/97 | 100/94 | 12/5 | 69/36 | 65/27 | 0 |
| hammer (2.5°) | body | 100 | 100/81 | 100/74 | 78/45 | 83/55 | 82/51 | **29**/10 | 35/17 | 35/12 |
| hammer | head | 95 | 91 | 82/79 | 48/24 | 41/19 | 47/16 | 26/3 | 29/5 | 26/5 |
| **lancet (0.8°, energy)** | body | 100 | 100/84 | 100/65 | 100 | 100 | 100 | 96/90 | 94/90 | 96/90 |
| **lancet** | head | 100 | 100 | 100 | 98 | 98 | 97 | **55/38** | 51/37 | 64/45 |
| volley (3° ×4) | body | 99 | 99/83 | 50/26 | 70/35 | 73/33 | 7/1 | 23/8 | 22/9 | 1/0 |
| piercer (2°) | body | 100 | 100/84 | 100/72 | 90/71 | 95/78 | 95/69 | 48/14 | 54/15 | 59/18 |
| piercer | head | 99 | 98 | 93/92 | 56/31 | 52/29 | 44/27 | 33/9 | 33/8 | 38/5 |
| longshot (0.1°) | head | 100 | 100 | 100 | 100 | 100 | 100 | 100 | 100 | 100 |
| haymaker (1°, 32 m/s) | body | 100 | 100/92 | 57/24 | 100 | 100 | 9/0 | 84/66 | 85/68 | 0 |
| slag (6° ×5) | body | 91/69 | 90/55 | 83/45 | 24/8 | 25/10 | 26/8 | out | | |
| **sparkler (8° ×5, energy)** | body | **75**/38 | 78/38 | 65/26 | out | | | | | |
| skipper (1°, 45 m/s) | body | 100 | 100/77 | 73/29 | 100 | 100 | 36/27 | 90/75 | 90/78 | 0 |
| stitch (1.5°) | body | 100 | 100/80 | 100/67 | 98/95 | 99/95 | 99/91 | 67/31 | 72/39 | 69/32 |
| stitch | head | 100 | 100 | 100 | 61/50 | 57/46 | 65/50 | 41/11 | 38/11 | 52/16 |
| **arc (1°, energy)** | body | 100 | 100/82 | 100/62 | 100 | 100 | 100 | 85/68 | 87/70 | 88/68 |
| **arc** | head | 100 | 100 | 100 | 92/91 | 89/88 | 89/86 | 48/**23** | 53/29 | 55/31 |
| slugger (0.3°, 110 m/s) | head | 100 | 100 | 70 | 100 | 100 | 38 | 100 | 100 | 28 |
| churn (3.5°) | body | 100/98 | 99/84 | 99/66 | 61/28 | 66/22 | 66/20 | 16/3 | 14/5 | 18/7 |
| sunbeam (0, energy) | body/head | 100 | 100 | 100 | 100 | 100 | 100 | out | | |
| scatterpack (1.5°, 28 m/s) | body | 100 | 100/90 | 52/24 | 100/97 | 98/96 | 1/0 | 71/34 | 69/33 | 0 |

**Notes on the table.**
- A single number means direct = aimed = crosshair. Where two numbers appear, the third (crosshair) always equalled the second: in no run did a spread-free shot land anywhere but under the crosshair.
- Cones (Spritz, Furnace) deal 100% inside their range, with no miss chance on basic mechanisms. Thumper is skipped because it is aimed by pitch.
- **Twitch Zapper** (3.25°, the "Octopus" build in the rich profile), at 25 m: body 66/27, head 40/12.
- **Medium target** (Dasher + Keg), at 25 m:
  - Zapper body 93% direct, head 45/17.
  - Hammer at 50 m: body 33%, head 3% on the head.
  - Lancet at 50 m: head 60/38.

**What the numbers say.**
1. Shooter movement changes nothing: there is no movement penalty. Target movement only hurts projectiles: travel time works as intended, and leading is the skill.
2. A constant 2.5–3.5° cone halves a rapid weapon's body hits by 25 m. Aiming at the head there is a ~12–24% lottery for any automatic and for Zapper. With perfect aim the player is told "you missed" by dice.
3. Lancet's 0.8° is invisible on the body and decisive on the head at 50 m: 38% head hits with a perfect crosshair. Arc behaves the same: 23% at 50 m.
4. Precision kinetic weapons (Dartline, Longshot, Slugger) already behave as the owner expects. Lasers do not, though they look like lasers.

---

## 3. How shipped shooters do it (primary sources where reachable)

Three research sub-agents gathered these. Pages that refused automated fetches are marked secondary.

### 3.1 Lasers and beams: no random spread

- **MechWarrior Online.** A laser is a beam with a burn time, not a dice roll. PGI (2012): "A standard laser fires a continuous beam that applies damage over time while it remains on" (https://mwomercs.com/news/2012/03/157-developer-answers-5-mech-warfare).
  - A Medium Laser deals 5 damage over a 0.9 s burn, spread across whatever the beam sweeps.
  - Spread exists only on cluster weapons: the LB-X has a "base spread 0.9" (https://mwomercs.com/news/2017/07/1859-patch-notes-14126-18jul2017).
  - MWO's balance problem is the opposite of ours: pinpoint alpha strikes. It answers them with heat ("ghost heat"), never with spread.
- **Crossout's developers** kept hitscan "only for laser weapons (for which it is quite reasonable) and drones" (https://crossout.net/en/news/77).
- **Quake III (id's released source).** The Railgun is one straight trace with no spread, and the Lightning Gun is a trace to 768 units. Only the machinegun has random spread (https://raw.githubusercontent.com/id-Software/Quake-III-Arena/master/code/game/g_weapon.c).
- **Halo.** The Spartan Laser charges about 3 s, then fires an instant piercing pulse (https://www.halopedia.org/M6_Spartan_Laser). **Titanfall 2's** Ion Laser Shot is a beam that "requires pinpoint accuracy" (https://titanfall.wiki.gg/wiki/Ion).
- **Overwatch beams** (Zarya, Symmetra, Moira) are a thick tube with a hard range cap and no randomness. This is community-documented (https://overwatch.fandom.com/wiki/Weapon).
- **Counter-examples: energy "bolts" as fast projectiles.**
  - TF2's Righteous Bison and Pomson fly at about 23 m/s (https://wiki.teamfortress.com/wiki/Projectiles).
  - Apex's Havoc (774 m/s) and L-STAR (610 m/s) have zero spread when aiming down sights (https://apexlegends.wiki.gg/wiki/Havoc_Rifle).
  - None of them adds random spread to an aimed energy shot.
  - Destiny's Fusion Rifles fire a 7-bolt volley inside a visible error cone (https://www.destinygamewiki.com/wiki/Fusion_Rifle): an energy shotgun, the same role as our Sparkler.

**Convention:** a laser or beam goes exactly where it is aimed. It is balanced by burn or charge time, energy, range and damage, never by random misses.

### 3.2 Precision rifles: pinpoint, paced by cadence

- **TF2.** Most bullet weapons fire a perfect shot after 1.25 s without firing. Multi-pellet weapons always send one pellet down the crosshair after 0.25 s idle (https://wiki.teamfortress.com/wiki/Hitscan). Competitive mode turns off "random bullet spread" (https://wiki.teamfortress.com/wiki/Competitive_Mode).
- **Halo Reach.** Bloom on the DMR drew a backlash. 343's title update added 85% bloom and a Zero Bloom playlist, which became the MLG standard. 0% bloom means firing "exactly where aimed" (https://www.halopedia.org/Halo:_Reach_Title_Update). Halo Infinite's BR75 has "no bloom" (https://www.halopedia.org/BR75_battle_rifle).
- **Valorant.** The Guardian, the zoomed Marshal and the zoomed Operator have zero base spread. The Vandal's small random first-shot error (0.25° hip) is a long-running complaint. This is secondary coverage (https://www.sportskeeda.com/esports/valorant-how-rng-first-shot-accuracy-can-ruin-competitive-integrity-game).

### 3.3 Automatics: first-shot accuracy, bloom, recovery, movement

- **Counter-Strike.**
  - Spread is a fixed per-weapon part plus an inaccuracy that grows per shot and decays over a recovery time. The recovery was tuned "to reduce the range at which spraying is preferable to tapping/bursting" (https://counterstrike.fandom.com/wiki/AK-47).
  - Movement inaccuracy is zero below about 34% of max speed (community).
  - The fixed recoil pattern is learnable.
- **Valorant patch notes (official).**
  - 0.50: the "deadzone accuracy speed threshold" rose from 25% to 30%.
  - 2.02: rifle running error 3.75 → 5.0 and walking 0.8 → 1.1, "to help combat the sensation of running kills" (https://playvalorant.com/en-gb/news/game-updates/valorant-patch-notes-2-02/).
- **Overwatch.**
  - Sombra's minimum spread went 0.5° → 0 and takes 6 shots to reach maximum, so her first shots are pinpoint (https://overwatch.blizzard.com/en-us/news/patch-notes/live/2023/10).
  - Soldier: 76 lost random spread for constant recoil, to be "controlled by recoil, rather than bullet spread" (https://overwatch.blizzard.com/en-us/news/patch-notes/experimental/2020/10).
- **Robocraft.** Lasers were accurate when tapped and lost accuracy when held. A balance update halved the time to regain accuracy after moving, from 1.5 s to 0.75 s (https://www.moddb.com/news/community-balance-update-now-live).
- **Battlefield 4** (Symthic data): each shot adds `spreadIncrease`, which decays at `spreadDecrease` per second (https://sym.gg/legacy/pages/bf4/bf4_dataWeapon.html).
  - Battlefield 6 (2025): players blamed bloom for misses, and DICE patched two bloom bugs (https://www.pcgamer.com/games/fps/battlefield-6-update-coming-next-week-tackles-weapon-bloom-movement-and-the-blinding-sun).

### 3.4 Shotguns: fixed patterns

- **Overwatch, September 2020:** "Shotgun patterns no longer apply random rotation… more reliable… Individual pellets… will still have a tiny amount of variance… significantly more control over aiming." This applied to Ashe, Doomfist, D.Va, Reaper, Roadhog and Torbjörn (https://overwatch.blizzard.com/en-us/news/patch-notes/live/2020/09).
- **TF2:** fixed shotgun spreads since January 2010 (https://wiki.teamfortress.com/wiki/January_6,_2010_Patch). The Scattergun pattern is a 3×3 grid, and `tf_use_fixedweaponspreads 1` is in the competitive config.
- **CS:GO:** `weapon_accuracy_shotgun_spread_patterns` (December 2017) gives a fixed pattern with per-pellet jitter on top (https://counterstrike.fandom.com/wiki/Counter-Strike:_Global_Offensive_patches/December_19,_2017).
- **Apex:** fixed blast shapes. The Peacekeeper is a 9-pellet star; the Mastiff is a horizontal line of 5 (https://apexlegends.wiki.gg/wiki/Peacekeeper).

### 3.5 Server and client agreeing on spread

- **Source engine.** Each user command carries `random_seed = MD5_PseudoRandom(command_number)`. `FX_FireBullets` "runs on both the client and the server" and calls `RandomSeed(iSeed)` before each pellet, so the predicted spread equals the server's. The server sends the seed to other clients so they redraw the same pellets.
  - https://raw.githubusercontent.com/ValveSoftware/source-sdk-2013/master/src/game/client/in_main.cpp
  - https://raw.githubusercontent.com/ValveSoftware/source-sdk-2013/master/src/game/shared/usercmd.h
  - The spread distribution is triangular (the sum of two uniforms), so it is centre-biased.
- **CS2, 8 November 2023:** "Random numbers used for shooting spread are now synchronized between clients and servers by default. This makes tracers and decals match their server-authoritative trajectories more closely" (https://blast.tv/article/cs2-update-nov-8th). Valve treated mismatched tracers as a bug, which is exactly our case.
- **Quake III:** the shotgun seed is `rand() & 255`, picked by the server and sent with the fire event (g_weapon.c, cited above).
- **Overwatch (Tim Ford, GDC 2017):** determinism reduces mispredictions. Above about 220 ms ping it stops predicting hit effects and waits for the server (https://gdcvault.com/play/1024001; Chinese transcript at https://www.sohu.com/a/148848770_466876).
- **Cheating trade-off.** A seed that the client knows lets a cheat counter-steer spread. With pinpoint precision weapons and small first-shot spread on automatics, the gain is small. Source keeps a `server_random_seed` the client never sees, for the cases that matter.

### 3.6 Communicating accuracy

- **CS** draws a dynamic crosshair gap that widens with current inaccuracy (https://csdb.gg/guides/crosshair-guide/). **Valorant** has separate "Movement Error" and "Firing Error" crosshair lines (https://www.gamepressure.com/valorant/best-crosshair/z3d393).
- **Halo:** "Weapon spread is applied after auto-aim," so a bloomed shot can miss even with a red reticle (https://www.halopedia.org/Auto_aim). We take the reverse lesson: never show a promise the weapon breaks.
- **Unfair misses.** "[Random spread] deprives players of a portion of ownership over their losses and wins" (https://critpoints.net/2018/02/21/bullet-bloom-an-fps-tragedy). The cures used in shipped games:
  - first-shot accuracy;
  - fixed patterns;
  - zero spread on precision weapons;
  - spread shown live on the reticle;
  - tracers that match the server.
- **Bullet magnetism is out for us.** It is how Halo and Destiny make hits feel fair, but the owner's 2026-11-14 decision is aim slowdown only, with no magnetism.

---

## 4. Proposal: the BOLTYARD weapon-behaviour model

### 4.1 Principles

1. **The crosshair is a promise.** A pinpoint weapon hits the module under the crosshair, every time, until something physical gets in the way (cover, travel time, the 15° convergence limit). That is the §2.4 "trust the aim" rule applied to the bullet, not only the camera.
2. **Randomness only where the fantasy is imprecise:** nail, rivet and rotary guns, and pellets. Even there, it is:
   - small on the first shot;
   - grown only by what the player does (holding the trigger, running);
   - shown on the reticle;
   - rolled from a seed that both sides share, so the tracer you see is the real shot.
3. **Projectiles are skilled through travel time,** never dice. Speeds stay as they are.
4. **Pay for accuracy with numbers, not luck.** Where a weapon becomes more accurate at range, trim damage or rate so its class stays inside the Stage 5 balance bands. Measure with the bench and `scripts/balance.ts`.

### 4.2 Weapon classes

| Class | Barrels | Hit model | Spread | Bloom | Movement | Pattern | Reticle |
|---|---|---|---|---|---|---|---|
| **Energy pinpoint** ("lasers") | zapper, lancet, arc, sunbeam | hitscan, instant | **0** | none | none | — | plain tick; ring never opens |
| **Energy pattern** | sparkler | hitscan | fixed pattern, **no jitter** | none | none | fixed ring | faint pattern dots |
| **Kinetic precision** | dartline, longshot | hitscan | **0** | none | none | — | plain tick |
| **Projectile** | needle, slugger, skipper, fizz, haymaker, scatterpack, thumper | projectile at today's speeds | **0** | none | none | — | plain tick (lob keeps its landing marker) |
| **Rocket volley** | volley | projectile | fixed 4-point square | none | none | square | faint pattern dots |
| **Kinetic automatic** ("nail guns") | rivet, hammer, churn, stitch, piercer | hitscan | first shot small, then bloom | yes | yes, small | random, seeded, centre-biased | side tick opens with the live cone |
| **Kinetic shotgun** | pepper, slag | hitscan | fixed pattern + 0.3° seeded jitter | none | none | fixed shape per barrel | faint pattern dots |
| **Cone** | spritz, furnace | sampled cone | — (no miss chance) | none | none | — | unchanged |

### 4.3 Per-barrel numbers (deltas from today)

**Energy pinpoint**

| Barrel | Spread | Damage | Other | Why |
|---|---|---|---|---|
| zapper | 2.5° → **0** | 17.5 → **15** (−14%) | rate 3 /s, range 45 unchanged | Measured hit rate goes 74% → 100% on the body at 25 m. Effective DPS on the body: 25 m 38.9 → 45 (+16%); 10 m 52.5 → 45 (−14%). It becomes a mid-range laser rather than a close-range hose. |
| lancet | 0.8° → **0** | 40 unchanged | — | Body DPS at 50 m 96% → 100%. Head hits at 50 m 38% → 100% buy targeting value, not raw DPS (no head multiplier). Cadence: owner question Q3. |
| arc | 1° → **0** | 23 unchanged | — | 50 m 85% → 100% (+18% only at the edge of its 50 m range). Watch it in `balance.ts`; if Medium energy runs hot, take 23 → 21. |
| sunbeam | 0 | unchanged | — | Already right. |

**Energy pattern**

- **Sparkler:** 8° random → fixed pattern of 1 centre pellet plus 4 on a "+" at 0.45 × 8° (3.6°), with no jitter. Damage 7.8 → **7.0** per pellet (as built after T7: **6.6**). At 10 m the side pellets sit 0.63 m out, inside a light body's 0.72 m half-width, and the top and bottom pellets land on the head and chassis: all 5 hit. Today's average is 75%. At 0.55 × 8° the side pellets would fall into the gap between body and arms, so the 0.45 factor matters.

**Kinetic precision and projectiles**

- **Dartline 0.4 → 0, Longshot 0.1 → 0, Slugger 0.3 → 0.** No damage change; the measured effect is under 2%.
- **Needle 0.6 → 0, Skipper 1 → 0.** Head hits at 50 m: Needle 72% → about 100%, Skipper 49% → about 100%. No change on the body. No damage change.
- **Fizz 1.5 → 0, Haymaker 1 → 0, Scatterpack 1.5 → 0, Thumper 1 → 0.** Body hits at 50 m: Fizz 69% → ~100%, Haymaker 84% → ~100%, Scatterpack 71% → ~100%. Splash already covered most misses. Watch Haymaker at 50 m in `balance.ts`.

**Rocket volley**

- **Volley:** 3° random → fixed square of 4 rockets at ±1.2° horizontal and vertical. At 25 m each rocket lands 0.52 m off-centre on both axes, just inside a light body (half-width 0.72 m, half-height 0.54 m), so all four hit. Today 70% hit. Beyond about 26 m the corners start missing, and splash covers part of that. Consider trimming 7 → 6.5 per rocket if Medium AoE runs hot; re-measure.

**Kinetic automatics**

The model is `spread = base + bloom + move`.
- Each round adds `perShot` to `bloom`, capped so that `base + bloom ≤ max`.
- `bloom` starts falling `delay` seconds after the last round, at `recover` degrees per second.
- `move` = `movePenalty × clamp((speed/topSpeed − 0.3)/0.7, 0, 1)`. That is zero at walking speed below 30% of top speed (the Valorant deadzone, the CS 34% rule). Sprinting or airborne (a jump pad) gives the full penalty × 1.5.
- The roll is centre-biased: the radius is `tan(spread) × (u1+u2)/2`, triangular as in Source. More shots land near the centre, but the cone edge stays honest.

| Barrel | Today | base | perShot | max | delay | recover | movePenalty | Effect |
|---|---|---|---|---|---|---|---|---|
| rivet | 3° | **0.5°** | 0.6° | **3.5°** | 0.30 s | 8 °/s | 1.0° | Shots 1–4 at 0.5 / 1.1 / 1.7 / 2.3°, capped from shot 6. Taps at ≤ 2 /s stay at 0.5°. Full reset 0.6 s after release. |
| hammer | 2.5° | **0.4°** | 0.5° | **3.0°** | 0.40 s | 6 °/s | 1.0° | The first ~3 shots are rifle-accurate at 50 m (today 29% on the body). |
| churn | 3.5° | **1.5°** | 0.2° | **4.0°** | 0.25 s | 4 °/s | 1.2° | The rotary hose: accurate only in the first second, which is also its spin-up. |
| stitch | 1.5° | **0.3°** | 0.5° | 1.5° | 0.15 s | 6 °/s | 0.8° | Burst shots at 0.3 / 0.8 / 1.3°; the 0.55 s pause resets it. This rewards burst discipline. |
| piercer | 2° | **0.5°** | 0.5° | **2.5°** | 0.50 s | 5 °/s | 1.0° | Wall-piercing stays imprecise when sprayed. |

- **Damage: no change at first.** Sustained sprays sit at or slightly above today's cone (the max is +0.5°), so sustained body DPS at 25 m stays within about ±10% of today. Taps and first shots gain accuracy, which is the point.
- **Re-measure** with the bench in tap and spray modes (ticket T4) and `balance.ts`.
- **If automatics run hot,** trim the max before trimming damage.

**Kinetic shotguns**

Both keep a 0.3° seeded jitter per pellet. Patterns are fixed in screen space, relative to the aim's up vector, with no rotation.

| Barrel | Pattern | Damage | Notes |
|---|---|---|---|
| pepper | 1 centre + 4 on a flat "×" at (±0.5, ±0.3) × 7° (as built; the 0.6 × 7° diagonal first proposed let the top pellets slip over a light robot's shoulders) | 6.4 → **5.8** per pellet | Point-blank to ~10 m: all 5 on the body. Today 83% at 10 m. |
| slag | Mastiff-style horizontal line: 0, ±0.35, ±0.7 of 6° | 11.2 → **10.2** | All 5 on a body to ~8 m. A distinct shape to read. |

**Cones**

- **Spritz, Furnace:** no miss chance. A mechanism's spread modifier scales the cone half-angle instead: Twitch ×1.3 (14° → 18.2°, damage split over more modules), Steady ×0.6. Deterministic and readable.

**Mechanism modifiers**

- Twitch and Steady keep `spread ±%`, which now scales `base`, `perShot`, `max`, the pattern size and the movement penalty.
- On a pinpoint barrel the spread term is moot:
  - Twitch on Zapper becomes pure upside: +35% rate for +1 energy per shot.
  - Steady on Dartline, Needle or Skipper becomes −10% rate for nothing.
- Proposal: Twitch's spread clause becomes "**spread +30%, or −20% range on pinpoint barrels**". Steady's becomes "**spread −40%, or +15% range on pinpoint barrels**". Both are deterministic.
- This is a planner or combat-agent call rather than the owner's, unless he cares.

### 4.4 Shared seeds: what the player sees is what the server fired

- **New `shotSeed(matchSeed, robotId, weaponIndex, round, pellet)`.** A 32-bit integer hash, for example FNV or mulberry32 mixing.
  - `round` = the weapon's `shotsFired` counter, which already exists in `WeaponState`.
  - `applySpread(dir, spreadDeg, rng)` becomes `spreadDir(dir, spreadDeg, seed)`, plus a pattern variant.
  - The sim and `FirePredictor` call the same function, so `world.rng` is no longer used by weapons.
- **Snapshot.** It carries each weapon's `shotsFired`, and bloom quantised to 0.05°. The predictor resyncs from them on every snapshot, as it already does for ammo, so a round the server refused heals at once.
- **Result:** the predicted tracer equals the server's ray for the same aim. The only remaining difference is the target's position (lag), which the hit marker from the server already settles.
- **Side benefit:** weapon fire no longer shifts the RNG stream that decides bot behaviour and head-loss reversal axes, so match replays become more stable.
- **Fix the predictor's lob heading** at the same time: use `lobYaw`, as the sim does.

### 4.5 The reticle

- **Each side's tick** (§2.4 "a short left / right tick per weapon side") sits at a gap equal to that side's current spread, projected to the screen: `gap_px = tan(spread)/tan(fov/2) × halfHeight_px`. The minimum is today's gap.
  - Pinpoint sides never move.
  - Automatic sides open as bloom grows and while running, then close as it recovers. This is CS's dynamic gap and Valorant's firing and movement error.
- **Pattern weapons** show their pellet points as four or five faint dots at their true screen positions, scaling with zoom and FOV. You see where each pellet goes.
- **No other HUD change.** The dim, red and impact-ring rules stay.

### 4.6 Balance consequences

- **Range roles sharpen.**
  - Lasers and precision weapons become the mid and long-range answer.
  - Automatics tap at range and hose up close.
  - Shotguns are dependable inside about 10 m and fall off by pattern geometry rather than luck.
- **Light energy builds gain the most.**
  - Zapper: +16% effective DPS at 25 m, −14% at 10 m after the damage trim.
  - Head-module play becomes possible with lasers: a destroyed head reverses the controls.
  - Watch light-class win rates. The Stage 7 note on hitboxes says a hit-rate swing once took light to 56% and heavy to 42%.
- **Bots.** Their aim error (Easy 7.2°, Normal 4.3°, Hard about 1.4–2°) was tuned against today's spread.
  - Pinpoint lasers make Hard bots with lasers stronger.
  - Re-tune `errorDeg` with `balance.ts --proxy` after the weapon tickets, keeping Easy, Normal and Hard near the Stage 5 QA table.
- **TTK.** Where accuracy rises, TTK at range falls by up to the hit-rate gain, before the damage trims:
  - Zapper at 25 m: TTK −14% after the trim.
  - Lancet at 50 m: unchanged on the body.
  - Automatics, first two shots: TTK falls; sustained fire unchanged.

  The design target is to keep every class's win rate at 45–55% and every barrel's damage per gun-minute inside its class band, as Stage 5 and 7 required.
- **PLAN deltas.** §2.4's "Spread, projectile speed and lob arcs are unchanged" sentence and the §2.5 cone miss-chance rule change, along with the §2.6 and §2.6b spread columns. The planner edits PLAN once the owner decides.

---

## 5. Draft tickets (tracer bullets; not filed)

Every ticket's measurement is `scripts/weapon-accuracy.ts`. The before numbers are the tables in §2.

**Order and blocking edges:**
- T1 and T2 can start in parallel.
- T3 and T4 need T1.
- T5 needs T4.
- T6 is independent.
- T7 needs T2–T4 and T6.
- T8 can ride with T2.

### T1: Seeded per-shot spread shared by the sim and FirePredictor

**What:**
- Replace `applySpread(dir, deg, world.rng)` with `spreadDir(dir, deg, shotSeed(matchSeed, robotId, weapon, round, pellet))` in every barrel family and in `FirePredictor`.
- The snapshot carries each weapon's `shotsFired`, and the predictor resyncs it.
- Fix the predictor's lob heading (`lobYaw`).
- Distribution unchanged for now: uniform disc, today's angles.

**Acceptance:**
- A test fires 100 rounds of each spread barrel through the sim and through `FirePredictor` on a mirror world with the same inputs. The direction difference is < 1e-6 rad per round, pellet and rocket.
- Weapons no longer call `world.rng`: a grep test or architecture test.
- After a refused round, the predictor's `shotsFired` matches the snapshot within one snapshot.
- Bench: per-cell hit rates within ±4 points of §2, since the spread is unchanged.
- `check:online`, or the online fire check, shows predicted tracer endpoints equal to the server's on a stationary target.

### T2: Pinpoint weapons (energy, precision, projectiles)

**What:**
- Spread → 0 for zapper, lancet, arc, dartline, longshot, needle, slugger, skipper, fizz, haymaker, scatterpack and thumper.
- Zapper damage 17.5 → 15.
- Update PLAN §2.6 and §2.6b (planner).

**Acceptance:**
- Bench: 100% direct, and crosshair-module = direct, for the hitscan pinpoint barrels at 10, 25 and 50 m (within range), in all three movement modes.
- Projectiles: 100% standing, both aims.
- `balance.ts`: class win rates at 45–55%, and damage per gun-minute inside the class bands. If Arc or Haymaker run hot, apply the listed trims.

### T3: Fixed patterns (Pepper, Slag, Sparkler, Volley)

**What:**
- A `pattern` field on `BarrelDef` (unit offsets × spread). Patterns are fixed in screen space.
- Pepper and Slag add 0.3° seeded jitter (T1); Sparkler and Volley have none.
- Pellet damage changes as in §4.3.

**Acceptance:**
- A unit test: pattern directions are identical across 10 rounds with jitter off.
- Bench, light target, standing, body: Pepper 5/5 pellets ≥ 95% at 10 m; Slag ≥ 95% at 8 m; Sparkler 100% at 10 m.
- Dps per gun-minute inside the class bands (`balance.ts`).

### T4: Bloom, first-shot accuracy and movement for kinetic automatics

**What:**
- `WeaponState.bloom`, ticked in the weapon loop, and the movement term from the robot's speed.
- Numbers as in §4.3, for rivet, hammer, churn, stitch and piercer.
- Centre-biased roll.
- The predictor runs the same rules; the snapshot carries bloom (0.05° steps).
- The bench gains `--cadence tap|spray|real`: tap = one round every 0.6 s.

**Acceptance:**
- Bench, light target, body, still: the first round of each burst hits ≥ 98% at 25 m for Rivet and Hammer (today 72% / 78%).
- Spray sustained hit rate at 25 m is within ±8 points of today.
- Running (`smove` at full speed) is lower than standing by 5–20 points at 25 m.
- Predictor and sim agree, as in the T1 test, over a 3 s spray with strafing.

### T5: Honest reticle

**What:**
- Side ticks sit at the live spread gap.
- Pattern dots for pattern weapons.
- Both use the same `spreadNow(robot, weapon)` function as the sim.

**Acceptance:**
- A unit test: the gap in pixels for a known spread, FOV and height.
- A browser screenshot pair: Rivet idle vs after 6 rounds while running.
- No change for pinpoint sides.
- `check:budget` unaffected: it is HUD DOM or canvas, with no new draw calls in the scene.

### T6: Deterministic cone mechanisms

**What:**
- Remove `coneMissChance`. Mechanism spread scales `coneHalfAngleDeg` instead (×1.3 Twitch, ×0.6 Steady).
- Update PLAN §2.5 and §5 (planner).

**Acceptance:**
- The cone tests show no random drop: two runs with different seeds deal identical damage to a static target.
- Furnace on Twitch, measured: damage reaches more modules but its total is unchanged.

### T7: Re-tune bots and balance after accuracy changes

**What:**
- `balance.ts --proxy` and the class and barrel tables.
- Re-tune `DIFFICULTY_PROFILES.errorDeg` so the Easy, Normal and Hard win rates sit at their Stage 5 QA values.

**Acceptance:** the balance bands hold, and the before/after table is recorded in PLAN §5.

### T8 (optional, with T2): Twitch and Steady on pinpoint barrels

**What:** the range trade described in §4.3.

**Acceptance:** the garage shows the right modifier text per barrel; unit tests on `resolveWeapon`.

---

## 6. Questions only the owner can answer

1. **Should every energy weapon be pinpoint?**
   - (a) All energy weapons pinpoint (Zapper, Lancet, Arc, Sunbeam), with the Sparkler a fixed pattern with no randomness.
   - (b) Only the "laser-looking" ones (Lancet, Sunbeam, Arc); the Zapper keeps a small cone.
   - (c) Every weapon in the game pinpoint.

   **Recommendation: (a).** It is the genre convention (MWO, Crossout, Quake, Overwatch beams) and exactly what he asked: "because we are using energy". The Zapper's damage trim pays for it.
2. **Should lasers stay instant?**
   - (a) Yes: all energy weapons stay hitscan. They already are.
   - (b) Make the Zapper a fast visible bolt (about 150 m/s) for identity.

   **Recommendation: (a).** Nothing is a slow projectile today. "Slow" means fire rate (see Q3), and travel time would add misses he did not ask for.
3. **The Lancet is "slow for a laser" (1 shot/s, 40 damage).**
   - (a) Keep 1 /s × 40. Once pinpoint, it is the deliberate heavy laser.
   - (b) 1.6 /s × 25: the same 40 DPS, snappier, less burst.
   - (c) A short beam burn: a 0.3 s beam that deals 40 over its duration, in the MWO style. You hold it on target, which is skill, not dice.

   **Recommendation: (a)** now, with (c) as a later identity upgrade if it still feels slow after it stops missing.
4. **Nail guns and other kinetic automatics: random spread or not?**
   - (a) A small first shot, bloom while held, recovery on release, a small running penalty. Seeded, shown on the reticle, matching the server.
   - (b) A fixed recoil pattern with no randomness (CS/Valorant style; it needs a visible kick he would learn).
   - (c) Keep today's constant random cone.
   - (d) Pinpoint everything.

   **Recommendation: (a).** It keeps his "a nail gun could miss a shot or two" while making a careful tap reliable.
5. **Shotguns.**
   - (a) A fixed pattern with a tiny seeded jitter (0.3°) on kinetic shotguns and none on the Sparkler.
   - (b) A fixed pattern with no jitter on any shotgun.
   - (c) Keep random.

   **Recommendation: (a).** This is Overwatch's 2020 choice.
6. **A movement penalty (automatics only; never lasers or precision weapons)?**
   - (a) Yes, small: zero below 30% of top speed, +1° at full speed, ×1.5 when sprinting.
   - (b) None: run-and-gun stays pure.

   **Recommendation: (a).** It gives positioning a reason and matches CS and Valorant. If he dislikes it, it is one number to zero.
7. **Should the crosshair ticks open with spread (dynamic reticle)?**
   - (a) Yes, per side.
   - (b) A static crosshair, with spread shown only in the garage stats.

   **Recommendation: (a).** If the weapon can miss, the screen must say how much.
8. **Rebalance damage when a weapon becomes exact?**
   - (a) Yes, small trims measured by the bench and `balance.ts` (Zapper −14% now; others only if the bands break).
   - (b) No trims: let accurate weapons simply be stronger.

   **Recommendation: (a).**

A lower-priority question the planner can settle: should zoom tighten automatic bloom, as CoD's aim-down-sights does? The recommendation is **no**. Zoom stays a view tool, and precision weapons are already exact.

---

## 7. Implementation (2026-11-16, branch `weapons`)

The owner took every recommendation in §6 on 2026-11-15. T1–T8 (#138–#145) are built on `origin/integration/round13` (with #88 and the hold-point hotfix) in blocking order. The hit-check rewind (#56) is untouched: these changes generate shot directions, spread, patterns and the predictor's copy of them, and `fireRay` is unchanged.

### What was built, and where it differs from §4

| Ticket | Commit | Built |
|---|---|---|
| T1 #138 | 00b967e | `shotSeed` / `roundSpread` in `sim/weapons/common.ts`. The predictor numbers rounds from the snapshot's `shotsFired` plus its unacknowledged rounds. `world.rng` is no longer used by weapons. The lob heading uses `lobAim`. |
| T2 + T8 #139 #141 | 96f7221 | Twelve barrels exact; Zapper 17.5 → 15. On exact barrels Twitch costs 20% range and Steady adds 15% (`MechanismMods.exactRange`). |
| T6 #140 | e0b5d8a | No cone miss roll; mechanism spread scales the cone half-angle. |
| T3 #142 | 2d8e0c1 | `BarrelDef.pattern`. **Deviation:** Pepper's × is flat, at (±0.5, ±0.3) × 7°. The 0.6 × 7° diagonal in §4.3 put the top pellets in the gap over a light robot's shoulders (78% of pellets landed at 10 m; the flat × lands 100%). |
| T4 #143 | 4c9abb4, 54e3e14 | `BarrelDef.bloom` with the §4.3 numbers; `spreadNow` / `tickBloom` / `addBloom` are shared by the sim and the predictor; centre-biased roll. `spreadDeg` now shows the standing maximum. |
| T5 #144 | 47c8b01, 8688f1f | Side ticks slide out to the live cone; pattern dots; `client/ui/hud/spreadGap.ts`. |
| T7 #145 | 20b1901, 2a31417 | Sparkler 7.0 → 6.6 per spark. Bot aim error Easy 7.2 → 8.4°, Normal 4.3 → 4.7° (Hard 3.6° unchanged). |
| — | b7fa64b | `check:online-fire` repaired. The first-time mode card covered its pointer-lock click, so every weapon timed out, on round13 as well. Twin loadouts now get a pair of barrels. |
| — | dd67e60 | The bench strafes in a 4 m lane by position, so long runs at real cadence no longer drift out of range. |

### Accuracy bench, before (round13) → after (this branch)

Run with `npx tsx scripts/weapon-accuracy.ts --rounds 100`, at real cadence, light target, perfect tracking.

- **Body rows:** % of rounds that hit any module.
- **Head rows:** % that hit the head.
- **(tap):** the same cell with `--tap` (one round, then 0.6 s off). It only differs for the kinetic automatics.

| Barrel | Aim | spread before → after | 25 m still: before → after (tap) | 25 m shooter moving: before → after (tap) | 25 m target moving: before → after (tap) | 50 m still: before → after (tap) |
|---|---|---|---|---|---|---|
| rivet | body (any hit) | 3 → 3.5 | 71 → 82 (100) | 74 → 71 (100) | 67 → 84 (100) | out → out |
| rivet | head (on head) | 3 → 3.5 | 8 → 24 (100) | 13 → 17 (88) | 15 → 19 (100) | out → out |
| pepper | body (any hit) | 7 → 7 | 17 → 20 (20) | 4 → 3 (3) | 17 → 20 (20) | out → out |
| pepper | head (on head) | 7 → 7 | 1 → 20 (20) | 0 → 3 (3) | 3 → 16 (16) | out → out |
| zapper | body (any hit) | 2.5 → 0 | 69 → 100 (100) | 86 → 100 (100) | 81 → 100 (100) | out → out |
| zapper | head (on head) | 2.5 → 0 | 20 → 100 (100) | 18 → 100 (100) | 16 → 100 (100) | out → out |
| dartline | body (any hit) | 0.4 → 0 | 100 → 100 (100) | 100 → 100 (100) | 100 → 100 (100) | 100 → 100 (100) |
| dartline | head (on head) | 0.4 → 0 | 100 → 100 (100) | 100 → 100 (100) | 100 → 100 (100) | 97 → 100 (100) |
| needle | body (any hit) | 0.6 → 0 | 100 → 100 (100) | 100 → 100 (100) | 21 → 29 (29) | 100 → 100 (100) |
| needle | head (on head) | 0.6 → 0 | 100 → 100 (100) | 98 → 100 (100) | 6 → 5 (5) | 65 → 100 (100) |
| fizz | body (any hit) | 1.5 → 0 | 99 → 100 (100) | 92 → 100 (100) | 7 → 14 (14) | 69 → 100 (100) |
| fizz | head (on head) | 1.5 → 0 | 52 → 100 (100) | 30 → 100 (100) | 5 → 5 (5) | 11 → 100 (100) |
| hammer | body (any hit) | 2.5 → 3 | 75 → 85 (100) | 84 → 83 (100) | 85 → 86 (100) | 31 → 42 (100) |
| hammer | head (on head) | 2.5 → 3 | 23 → 25 (100) | 25 → 29 (91) | 12 → 28 (100) | 2 → 10 (100) |
| lancet | body (any hit) | 0.8 → 0 | 100 → 100 (100) | 100 → 100 (100) | 100 → 100 (100) | 96 → 100 (100) |
| lancet | head (on head) | 0.8 → 0 | 96 → 100 (100) | 85 → 100 (100) | 96 → 100 (100) | 43 → 100 (100) |
| volley | body (any hit) | 3 → 1.2 | 66 → 100 (100) | 50 → 46 (46) | 8 → 5 (5) | 23 → 0 (0) |
| volley | head (on head) | 3 → 1.2 | 13 → 0 (0) | 9 → 0 (0) | 1 → 0 (0) | 3 → 0 (0) |
| piercer | body (any hit) | 2 → 2.5 | 87 → 94 (100) | 92 → 85 (99) | 94 → 94 (100) | 45 → 59 (100) |
| piercer | head (on head) | 2 → 2.5 | 32 → 40 (100) | 21 → 29 (92) | 28 → 41 (100) | 11 → 8 (98) |
| haymaker | body (any hit) | 1 → 0 | 100 → 100 (100) | 99 → 100 (100) | 9 → 12 (12) | 83 → 100 (100) |
| haymaker | head (on head) | 1 → 0 | 90 → 100 (100) | 59 → 100 (100) | 4 → 2 (2) | 25 → 100 (100) |
| slag | body (any hit) | 6 → 6 | 20 → 35 (35) | 5 → 18 (18) | 25 → 52 (52) | out → out |
| slag | head (on head) | 6 → 6 | 2 → 20 (20) | 2 → 7 (7) | 3 → 20 (20) | out → out |
| skipper | body (any hit) | 1 → 0 | 100 → 100 (100) | 100 → 100 (100) | 13 → 18 (18) | 91 → 100 (100) |
| skipper | head (on head) | 1 → 0 | 91 → 100 (100) | 71 → 100 (100) | 4 → 5 (5) | 28 → 100 (100) |
| stitch | body (any hit) | 1.5 → 1.5 | 97 → 100 (100) | 97 → 100 (100) | 99 → 100 (100) | 70 → 97 (97) |
| stitch | head (on head) | 1.5 → 1.5 | 48 → 98 (98) | 39 → 81 (81) | 52 → 92 (92) | 11 → 61 (61) |
| arc | body (any hit) | 1 → 0 | 100 → 100 (100) | 100 → 100 (100) | 100 → 100 (100) | 86 → 100 (100) |
| arc | head (on head) | 1 → 0 | 90 → 100 (100) | 77 → 100 (100) | 87 → 100 (100) | 22 → 100 (100) |
| churn | body (any hit) | 3.5 → 4 | 64 → 75 (100) | 69 → 73 (98) | 71 → 77 (100) | 21 → 25 (87) |
| churn | head (on head) | 3.5 → 4 | 10 → 17 (85) | 12 → 15 (52) | 6 → 14 (73) | 0 → 8 (21) |
| scatterpack | body (any hit) | 1.5 → 0 | 99 → 100 (100) | 86 → 100 (100) | 9 → 11 (11) | 72 → 100 (100) |
| scatterpack | head (on head) | 1.5 → 0 | 44 → 100 (100) | 19 → 100 (100) | 2 → 5 (5) | 6 → 100 (100) |

Patterns at 10 m, standing, body aim, % of pellets landing (before → after):

| Barrel | Before | After |
|---|---|---|
| Pepper | 81 | 100 |
| Slag | 92 | 100 |
| Sparkler | 75 | 100 |

Volley at 25 m: 66 → 100.

**Read with care:**
- **Volley loses distance.** Its square (±1.2°) misses a light robot entirely at 50 m (23% → 0% direct; splash still lands near it). It is now a mid-range weapon.
- **The target-moving column** is about projectile travel time, so it barely moves for projectiles.
- **Online tracers.** The predicted tracer is now the server's ray; see tests/shotSeed.test.ts. The online fire check showed no regression.

### Balance and bots

**Balance report** (`scripts/balance.ts --seeds=8`, 320 matches each, all modes and maps, ranks 1 and 3; before = round13, after = this branch without the last bot-aim change):

| Measure | Before → after |
|---|---|
| Class win rates | heavy 48 → 46%, light 52 → 51%, medium 48 → 50% (band 45–55%) |
| By rank | r1 heavy 49 → 48, light 50 → 49, medium 51 → 53; r3 heavy 48 → 44, light 55 → 54, medium 45 → 48 |
| Weapon count | 2-weapon 50 → 50; 4-weapon 47 → 49 |
| Median match length | 2:57 → 2:49 (76% of matches in 2–4 min both times) |
| Draws | 3% → 2% |

The heavy class at rank 3 sits on the band's lower edge with n = 240. Watch it in a play test before trimming anything for it.

**Damage per fitted gun-minute**, before → after (the span stays 212–545, no barrel leaves it):

| Barrel | Before → after | Barrel | Before → after |
|---|---|---|---|
| arc | 355 → 389 (+9%) | zapper | 309 → 337 (+9%) |
| hammer | 270 → 295 (+9%) | piercer | 258 → 282 (+9%) |
| sparkler | 255 → 275 (+7%) | rivet | 318 → 339 (+6%) |
| lancet | 295 → 314 (+6%) | scatterpack | 289 → 307 (+6%) |
| needle | 324 → 341 (+5%) | pepper | 296 → 313 (+5%) |

Every other barrel moved within ±4%. The seeds=4 run had Sparkler at 361 with 7.0 per spark, which is why it went to 6.6.

**Bot-eval** (30 TDM matches, rank 3, same builds both sides):

| Pairing | Before (round13) | With exact weapons, old aim error | After the T7 aim change |
|---|---|---|---|
| Hard v Normal | win 90%, K/D 2.06 | 87%, K/D 1.70 | 90%, K/D 2.03 |
| Normal v Easy | win 93%, K/D 4.20 | 97%, K/D 3.39 | 97%, K/D 4.00 |

At rank 1 (60 matches) Normal v Easy is 98%, K/D 3.83. The weapons stopped adding their own misses, which helped the worse aims most; the larger Easy and Normal errors restore the gaps.

**Player proxy** (Patch with a Normal brain against Normal bots, `--proxy=normal`, 80 matches): win 43% → 54%, survival 30% → 43%. The starter Rivet gained most from tapping.

### Checks on the final branch

- typecheck (all three configs): pass
- npm test: 206 files, 2182 tests pass. `camera.test.ts` "full shake" failed once under heavy machine load and passes on reruns.
- npm run build and build:server: pass
- sim:parallel --quiet 1 2: all 8 matches finished
- check:browser: passed, no console errors
- online-check: **passed** on an idle machine. One run during the balance jobs (pings 400–700 ms) failed on lobby reconnect (#119) and a moderation click timeout, which are unrelated to weapons.
- check:online-fire 80 (repaired script): every weapon responds within 2 frames. Lancet and Volley showed one round fewer than the server counted at the window edge. round13 has the same flake (Thumper 4/5 there). The script's family column shows its loadout is not always the one flown. Both are follow-ups for the script.
- Crosshair screenshots (1280×720, Patch): idle, while firing and running (ticks about 50 px out at 4.5°), and 1.2 s after release (ticks back at rest). The ticks behaved as T5 asks.

### Code review (two axes) and what was done about it

**Fixed** (54e3e14):
- The predictor now resyncs bloom from every snapshot (`resyncBloom`), as #143 asked.
- A resting weapon's bloom state no longer changes every tick, so snapshot deltas stay quiet; bloom is rounded to 0.05° in snapshots.
- The shared-seed test now runs with six inputs in flight (Rivet, Twin Hammerdrill, Churn), and corrects a cone deliberately set wrong.

**Left for the planner:**
- **PLAN.md** (which this task may not edit) still describes the cone miss chance (§2.5, §5 notes) and the old spreads, damage and bot aim errors.
- **Seeded spread.** Rule 7, "sim randomness only from the seeded RNG", now has a second, per-shot seeded source (`shotSeed`, derived from the match seed). It needs one sentence in PLAN §3 or an ADR.
- **Strafing.** Predictor agreement while strafing is not unit-tested. The cone also reads velocity, grounded and sprinting, so it agrees with the server only as far as movement prediction does.
- **Bench flags.** The bench takes `--fast` / `--tap`, not the `--cadence` flag the ticket named.
- **Small cleanups:** the "exact or pattern" test is written in three places; `bloom` and `bloomRest` could be one object; `ctx.round` is set before each fire rather than passed in.
