# Non-robot asset audit (2026-11-12 before, 2026-11-13 after the device polish)

The owner asked how polished the game's non-robot assets are next to the robots. Every class
below was rendered by the real battle renderer (Foundry, High, native 2× pixels, frozen match)
beside a robot for scale, from fixed angles, plus game-camera frames at 10 m and 30 m:
`node scripts/asset-shots.mjs --out=shots/assets/before` (contact sheets per class in
`shots/assets/before/`; the same command writes `shots/assets/after/` from the same angles).
Costs come from the same run (`counts.json`, `cost.json`).

**Scale.** Each criterion 1–5 (5 = as finished as the robots).
*Sil* silhouette that reads at 30 m · *Prop* proportions against a robot · *Mat* detail level and
material in keeping with the robots (the part kit: rounded shapes, baked AO, chipped paint,
smooth shading) · *Team* team colour readable · *Motion* it aims / spins / arms / reacts ·
*Cost* triangles and draw calls (5 = merged or instanced, 1 = many separate meshes per copy).
*Overall* is a judgement, not an average: the weakest point that a player sees first counts most.

**What the robots have that most world assets do not.** Robots are built with the part kit
(`parts/kit.ts`): one geometry per part with per-vertex colour, team mask, metalness, roughness,
baked ambient occlusion and chipped-edge factors, drawn with the robot material (soft banded
light, rim, painted texture, damage levels). World objects are built from loose three.js meshes
with `paintMaterial` and `chamferBox` / `chamferCylinder`: flat facets, one flat colour per mesh,
no AO, no wear — at 2× pixels on the M1 Pro the facets and the missing contact shading are what
makes them look "strange" next to a robot.

## Ratings, worst first

| # | Asset | Sil | Prop | Mat | Team | Motion | Cost | Overall | What is wrong (one line) |
|---|---|---|---|---|---|---|---|---|---|
| 1 | Lob turret (`lob`) | 2 | 2 | 1 | 2 | 1 | 1 | **1.5** | A black box with four flat glowing discs on a red block on stick legs; the pod never tilts, the rocket appears 0.6 m above the head from nowhere; 13 meshes, 9 shadow casters. |
| 2 | Pal turret (`pal`) | 2 | 2 | 1 | 3 | 2 | 1 | **1.5** | Faceted red box on a white hub and three black sticks, a pencil barrel and a peach ball for an eye; snaps its yaw, no pitch, no recoil, tracers start inside the head; 11 meshes / 10 casters. |
| 3 | Torch turret (`torch`) | 2 | 2 | 1 | 2 | 1 | 1 | **1.5** | Same body as Pal with a black cone nozzle; its red fuel tank reads as red team on a blue turret; no aim pitch; the flame starts inside the head; 11 meshes / 10 casters. |
| 4 | Mines (`mine`, `drainmine`, `tarmine`) | 3 | 3 | 1 | 1 | 3 | 2 | **2** | Faceted black disc with cone spikes; the drain cap is always blue and the tar cap brown, so a red team's drain mine reads as a blue one; 10 meshes / 8 casters each for a 1 m disc. |
| 5 | Turret deploy / damaged states | – | – | – | – | 1 | – | **2** | Deploy is a stretch of the legs plus a spinning head; no damaged look at all (hp is in the sim); destroyed = a fireball and the model vanishes. |
| 6 | Bomb (`bomb`) | 3 | 3 | 2 | 3 | 3 | 3 | **2.5** | A plain cartoon sphere with a fuse: reads, but nothing of the robot family (no casing, straps or hardware). |
| 7 | Bulkhead (`bulkhead`) | 4 | 4 | 2 | 4 | 3 | 3 | **3** | The hex panel reads well; the posts and sill are plain black slabs; the double-sided additive panel is a large overdraw area. |
| 8 | Battery and stand | 3 | 3 | 2 | 4 | 3 | 3 | **3** | Reads as a glowing canister in a tripod clamp; flat facets, no AO. |
| 9 | Bomb target | 4 | 4 | 2 | 4 | 3 | 3 | **3** | A painted target with four lamp posts: clear, plain. |
| 10 | Pick-ups (energy, repair, ammo, speed) and pedestal | 4 | 4 | 3 | – | 4 | 5 | **3.5** | Icons glow and bob and read from far; the repair box is a white block behind a green cross, the ammo shells flat yellow; merged in game (`pickupField.ts`). |
| 11 | Lift (`buildElevator`) | 3 | 4 | 3 | – | 3 | 5 | **3.5** | Platform, hazard trim and corner lamps; plain but fits the map kit; merged. |
| 12 | Projectiles (lob shell, rockets, fizz, needle…) | 3 | – | – | – | 4 | 5 | **3.5** | Glow heads with smoke or glow trails (two instanced particle draws for everything); a lob shell is a glow dot, not a shell — acceptable at their speed. |
| 13 | Jump pad | 4 | 4 | 3 | – | 4 | 5 | **4** | Clear arrow, spring top that bounces, rising rings and a dotted arc; merged and animated in the shader. |
| 14 | Ping / Veil | – | – | – | – | 4 | 5 | **4** | No world object: a radar ring wave and a shimmer on the robot; the carried pods on the robot are kit-built. |
| 15 | Carried device pods (on robots) | 3 | 4 | 5 | 4 | 3 | 5 | **4** | Built with the part kit like the rest of the robot; small at 30 m but they are not meant to be seen there. |
| 16 | Props: crates, drums, stacks, sleepers (four themes) and the scenery models | 5 | 5 | 4 | – | 4 | 5 | **4.5** | The world material with plank texture, stencils, straps and snow caps; break into chunks; merged per map (Stage 13). The most finished non-robot assets. |

## Costs (one copy, as built; `counts.json`)

| Asset | Meshes | Shadow casters | Triangles | In game |
|---|---|---|---|---|
| Pal / Torch / Lob turret | 11 / 11 / 13 | 10 / 10 / 9 | 664 / 678 / 620 | **one draw call per mesh, per pass** |
| Mine (each kind) | 10 | 8 | 402 | one draw call per mesh, per pass |
| Bulkhead | 6 | 3 | 222 | per mesh |
| Pick-up item + pedestal | 3–8 + 7 | – | 138–646 + 736 | merged across the map |
| Battery / stand / bomb / target | 6 / 8 / 6 / 13 | 4 / 8 / 4 / 4 | 462 / 360 / 770 / 1056 | merged per objective |
| Jump pad / lift | 9 / 14 | 3 / 10 | 2544 / 904 | merged across the map |
| Crate / drum / stack | 66 / 8 / 205 | 39 / 5 / 115 | 2340 / 1746 / 7168 | merged per map |

**Ten devices in a match** (six turrets — Pal, Torch and Lob for each team — three mines and a
bulkhead; `cost.json`: the same 10 m game-camera frame with and without them, every sun shadow map
re-rendered): **+103 main-pass draw calls** and **+85 shadow draw calls** for ~5,100 triangles.
Devices are the only world objects still drawn mesh by mesh: everything else was merged in Stage 13.

## What to do, in order

1. Turrets (1–3, 5): rebuild with the part kit as one skinned mesh each — a deployable base with
   folding legs, a turntable with a team band, a head that yaws and pitches on bones, the robot
   barrel of the same weapon family (Pal: `hammer` rotary, Torch: `furnace`, Lob: `volley`), the
   muzzle on the sim's shot line, recoil / spin on the barrel bones, the robot material's damage
   levels for hp. One draw call per pass instead of 10–13.
2. Mines (4): kit-built, one mesh; the effect read from the cap's symbol and lamp colour, the
   team from a painted band, so the team never comes from the effect colour.
3. Bulkhead (7): kit-built emitter posts and sill (one mesh) around the existing hex panel.
4. Bomb, battery and stand, bomb target (6, 8, 9): rebuild the hardware with the kit (they are
   merged already, so this is look only).
5. Pick-ups (10): smooth the icons and give the repair / ammo items a kit look.
Props, pads and projectiles are fine for now.

## After the device polish (2026-11-13)

Same harness, same angles: `shots/assets/after/` (the close-ups now set each device's detail level
from the shot's own eye, as the game does from its camera). Done: items 1–4 of the list above.

| # | Asset | Sil | Prop | Mat | Team | Motion | Cost | Overall | Now |
|---|---|---|---|---|---|---|---|---|---|
| 1 | Lob turret | 4 | 4 | 5 | 4 | 5 | 5 | **4** | Telescoping mast on fold-out legs, yoke with team cheeks, the robot `volley` pod tilting along the rocket's launch velocity, spare rounds and a counterweight. Beyond ~12 m (far level) the pod's rocket noses drop out and it reads as an olive box on a post. |
| 2 | Pal turret | 4 | 4 | 5 | 4 | 5 | 5 | **4.5** | The robot `hammer` rotary on a receiver, yaw + pitch onto the sim's shot line, recoil and barrel spin, tracers from the muzzle. |
| 3 | Torch turret | 4 | 4 | 5 | 4 | 5 | 5 | **4.5** | The robot `furnace` flamer; its red fuel tank now rides on a team-coloured yoke, so the team reads from the cheeks and turntable band. |
| 4 | Mines | 3 | 4 | 4 | 4 | 4 | 5 | **3.5** | Kit casing with a team band and a team deck ring (reads from above at every level); the effect from the cap (clamp: mustard dome and steel jaws, drain: copper coils with a soft cyan charge, tar: black dome under a hazard collar). Sinks while arming, lamp blinks (a plain mesh: no skeleton), hidden from the enemy once buried. Beyond ~12 m the jaws drop out and the cap goes hexagonal. |
| 5 | Turret deploy / damaged states | – | – | – | – | 4 | – | **3.5** | Drops in, legs unfold, head rises out of the mast and unfolds nose-up, looks left and right; scorched below 50 % hp, burning below 25 % (the robots' damage materials); flickers in its last 3 s. Destroyed is still the fireball and the model vanishes (no wreck). |
| 6 | Bomb | 4 | 4 | 4 | 4 | 3 | 5 | **4** | Black casing with steel straps, rivets and a team waist band. |
| 7 | Bulkhead | 4 | 4 | 4 | 4 | 3 | 4 | **3.5** | Enamel emitter posts with team-glow strips, hazard feet and a team sill strip; the hex panel and its overdraw are unchanged. |
| 8 | Battery and stand | 4 | 4 | 4 | 4 | 3 | 5 | **4** | Glowing core behind steel ribs with team end bands; the stand a team-ringed base with three clamp arms. |
| 9 | Bomb target | 4 | 4 | 4 | 4 | 3 | 5 | **4** | Team / cream target rings on a hazard-rimmed plinth with four lamp posts. |

### Costs after (one copy; triangles at play distance, i.e. the far level, with full / low / far)

| Asset | Draw calls (main + shadow) | Triangles far (full / low) | Before (calls main + shadow, triangles) |
|---|---|---|---|
| Pal / Torch / Lob turret | 1 + 1 | 706 / 688 / 726 (5008 / 3360, 6568 / 3845, 5824 / 3948) | 11 + 10, 664 / 678 / 620 |
| Mine / drain / tar | 1 + 0 | 132 / 306 / 156 (≈1100–1450 / 550–1100) | 10 + 8, 322–402 |
| Bulkhead | 2 + 1 | 400 + panel (2792 / 2256) | 6 + 3, 222 |
| Battery / stand / bomb / target | 1–3 + 1 (lamps, sprites as before) | 240 / 420 / 544 / 1220 (near: 1092 / 1968 / 1662 / 2688) | merged, 462 / 360 / 770 / 1056 |

Detail levels: devices show full geometry within ~6 m, low within ~11 m, far beyond (±10 %
hysteresis); objectives low within ~12 m, far beyond (one mesh whose geometry is swapped as it is
drawn, so the sun's static shadow cache never sees it change). Devices cast their far geometry on
the near sun map, as robots do; mines cast no shadow. Mines and the bulkhead are plain meshes (no skeleton: a mine
sinks as a transform and blinks by swapping its lit / dark build); turrets upload their skeleton
only on frames where a bone moved, and an idle turret glances between bearings and holds still in
between, so ten settled devices upload no bones at all (`check:budget` `skin.uploads:devices` = 0;
it was 9 a frame).

**Ten devices, after** (same scene and frame): **+11 main-pass calls** (was +103) and **+7 shadow
calls** (was +85); **5,044 main triangles** (was 5,112) and **4,448 shadow triangles** (was 4,772).
The four objectives at play distance: 2,424 triangles (was 2,648).

### Not done / next

- **Pick-ups** (item 5): untouched.
- **Bulkhead panel overdraw**: the double-sided additive hex panel is unchanged.
- **Destroyed turret**: no wreck; the model vanishes in the explosion.
- **Lob and mines beyond ~12 m**: the far level loses the pod's rocket noses and the mine jaws.
  Moving the far switch out to ~16 m costs about 3,000 triangles per turret in view.
- **Colliders** (the sim was not changed): the turret box is 0.5 m half-width and 1.2 m tall. The
  new models stand taller — the Pal's head to about 1.3 m, the Torch's tank to about 1.4 m, the
  Lob's pod to about 1.8–2 m when raised — and the feet reach 0.73 m from the centre, so a shot
  can pass through the top of a drawn head or a foot.
