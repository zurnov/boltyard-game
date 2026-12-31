# Guns and Robots (Masthead Studios, 2013–2017): robot parts reference

Research date: 2026-11-10. Everything here is paraphrased. Each fact links to its source.

## Source key (cited below by tag)

| Tag | Source | Notes |
|---|---|---|
| **[OG]** | Official New User Guide on play-gar.com/game.html (Wayback snapshot 2015-09-06): https://web.archive.org/web/20150906201735/https://play-gar.com/game.html | Developer-written. The most authoritative description of how parts work. |
| **[WIKI-x]** | Official Gamepedia wiki (gar.gamepedia.com, now gar.fandom.com). The HTML is blocked, so I pulled the wikitext through https://gar.fandom.com/api.php. A page "X" lives at https://gar.fandom.com/wiki/X | Linked from the official site footer. Its text comes largely from the dev guide. Many stat sections were never filled in. |
| **[STEAM]** | Steam store page for app 293540: https://store.steampowered.com/app/293540/ | Delisted. Read through https://store.steampowered.com/api/appdetails?appids=293540 |
| **[DLC-n]** | Steam DLC pages: Starter 316710, Veteran 331890, Terminator 331891, Epic 331892. URL form: https://store.steampowered.com/app/331890/ | Read through the appdetails API. |
| **[PN date]** | Official patch notes and announcements in the Steam news feed: https://api.steampowered.com/ISteamNews/GetNewsForApp/v2/?appid=293540&count=500&maxlength=0 (also mirrored on the forum) | Developer-written. |
| **[DEV-W]** | Dev diary "Devs Talk About: Weapons", 2013-03-20: https://web.archive.org/web/2014/http://forum.play-gar.com/index.php?/topic/236-devs-talk-about-weapons/ | Developer-written. |
| **[DEV-U]** | Dev diary "Devs Talk About: Item Upgrades", 2014-01-23: https://web.archive.org/web/2015/http://forum.play-gar.com/index.php?/topic/929-devs-talk-about-item-upgrades/ | Developer-written. |
| **[GUIDE-B]** | Steam guide "Guns & Robots: 'Best' Weapon // Body // Chassis": https://steamcommunity.com/sharedfiles/filedetails/?id=1105439577 | Player-made, late in the game's life (the ID suggests about 2017). The stat tables are images in the guide. I read them and transcribed them below. |
| **[GUIDE-ES]** | Spanish Steam guide "Como ser una maquinola": https://steamcommunity.com/sharedfiles/filedetails/?id=624777648 | Player-made. |
| **[SD-id]** | Steam discussion thread: https://steamcommunity.com/app/293540/discussions/0/<id>/ (the support subforum uses /1/) | Posts by players and devs. Dev accounts are "Help_Masthead", "haidme" and "MastheadStudios". |
| **[DOG]** | Den of Geek review: https://www.denofgeek.com/games/guns-and-robots-pc-review | |
| **[MMOHUTS]**, **[MMOBOMB]** | https://mmohuts.com/review/guns-and-robots, https://www.mmobomb.com/review/guns-and-robots | Low on detail. |

---

## 1. Robot classes / module classes

**Confirmed**
- Marketing copy says robots "come in three module classes based on players' assembly". The text does not name the classes. Sources: [STEAM], [WIKI-Guns_and_Robots].
- In practice every part comes in one of three weight categories: **Light, Medium, Heavy**. Chassis, bodies, firing mechanisms and barrels each use this split. The UI shows a part's category as 1, 2 or 3 yellow dots on its icon. Sources: [OG], [WIKI-Barrel], [WIKI-Weapon_Module].
- **The only hard compatibility rule:** a weapon's barrel must match its firing mechanism's category (light with light, and so on). Mismatched pairs cannot be assembled. Sources: [OG], [WIKI-Firing_Mechanism].
- A player guide states that the class restriction applies only to weapons. You can freely put a heavy body on a light chassis, or the reverse. Source: [GUIDE-ES].
- Mixing is limited softly through **weight**. Heavier bodies and weapons push the robot past its chassis's Weight Threshold, which cuts speed (see §7). Sources: [WIKI-Body], [WIKI-Chassis].
- The official wiki describes three archetypes: **Skirmisher** (fast, light), **Balanced** and **Juggernaut** (slow, heavy, lots of firepower). These are play-style labels, not a game-enforced class. Sources: [WIKI-Ant-killer], [WIKI-Battery], [WIKI-Body].
- There is also a separate **robot rank/tier** (rank 1–7+). The game computes it from part upgrade levels plus equipped weapons and devices, and matchmaking uses it. See §8. Sources: [PN 2015-03-26], [SD-34094415824535321].

**Inferred**
- "Three module classes" almost certainly refers to Light/Medium/Heavy. No official text says so explicitly.

---

## 2. Chassis

**Confirmed: structure**
- A **Chassis module** = Chassis (housing/main part) + **Engine** (inset/secondary part). Sources: [OG], [WIKI-Chassis_Module].
- There are exactly **four chassis types**: **Wheelers, Hovers, Walkers and Trackers** (tracked; the wiki misspells it "Thread"). Each type also comes in Light, Medium or Heavy. Sources: [OG], [WIKI-Chassis].
- No source mentions spider, ball or jumping legs as separate types.
- What each type is good at (official wiki):
  - **Wheeler:** fastest in its category, worst terrain handling (lowest Passability).
  - **Hover:** slowest in its category, but never takes terrain movement penalties.
  - **Tracker:** most Durability in its category.
  - **Walker:** highest Weight Threshold.
  
  Source: [WIKI-Chassis]. The official guide confirms each type excels at one of Durability, Terrain Penalty Negation or Weight Threshold: [OG].
- Heavier category means more Durability but slower. Source: [OG].

**Confirmed: chassis stats** (source: [WIKI-Chassis])
- **Durability:** the damage it takes before it is destroyed.
- **Speed:** maximum speed. Weight can reduce it a lot.
- **Passability** (players call it TPN, Terrain Penalty Negation): how much of the terrain penalty for water, mud or rough ground is cancelled.
- **Weight:** counts toward the robot's total.
- **Weight Threshold** (players say "Weight Limit"): weight up to the threshold has no effect. Every unit above it reduces speed.

**Confirmed: destruction**
- When the chassis is destroyed the robot is immobilised. A timer then fills on the HUD. When it completes, the robot regains minimal mobility, but any further hit destroys the chassis again. This can repeat any number of times. Source: [WIKI-Chassis_Module].
- Achievements reward kills made while immobilised ("Last Stand", "Turret"). Source: [PN 2014-10-02].
- The "Roadside Assistance" consumable repairs a broken chassis and restores its speed. Sources: [PN 2015-01-15], [SD /1/611702631239607444].

**Confirmed: engines** (inset part)
- An engine modifies the chassis's Speed and Weight Threshold, usually raising one and lowering the other. Source: [WIKI-Engine].
- Official advice:
  - If you are exactly at the threshold, use a plain engine.
  - If you are well under it, use an engine that trades threshold for speed.
  - If you are over it, use an engine that raises the threshold at a smaller speed cost.
  
  Source: [WIKI-Engine].
- Named engines:
  - **Yak:** +40 weight limit (a dev account recommends it for overweight builds). Source: [SD-34095131787822653].
  - **Porter:** suggested with heavy-wheels chassis. Source: [SD-34095131787822653].
  - **Turbine:** adds speed. If you are over the weight limit it lowers speed instead. Source: [SD-613948093895592841].
  - **Noobedge:** no speed modifier. Source: [SD-613948093895592841].
  - **Heavy Duty:** a player says it lowers the weight limit and adds speed. Source: [GUIDE-ES].
- Engines and batteries stopped showing tiers in August 2014 [PN 2014-08-07], and became free in October 2014 [PN 2014-10-02].

**Confirmed: chassis named in patch notes**
- "Off-Road_Warrior" and "Wheelbarrow" were added as medium chassis. Source: [PN 2014-08-28].

**Player-reported chassis stat table** (base tier, transcribed from images in [GUIDE-B])

DUR = durability, SPD = speed (km/h per players), WL = weight limit, TPN: + good / o ok / - bad. The guide labels the middle block "LIGHT", which is clearly a typo for MEDIUM.

| Light | DUR | SPD | WL | TPN |
|---|---|---|---|---|
| Meerkat | 108.5 | 23 | 129.9 | - |
| Dynamo | 106.75 | 20 | 160.2 | + |
| Drifter | 119 | 22 | 140.1 | o |
| Dune | 136.85 | 21 | 150.3 | o |
| Ural | 146.3 | 23 | 128.9 | - |
| Zip-Line | 89.6 | 23 | 129.7 | - |
| Piranha | 162.75 | 20 | 160.4 | + |
| Thumbleweed | 183.75 | 20 | 160.5 | + |
| Buzzer | 127.4 | 23 | 130 | - |
| Chicken | 155.75 | 22 | 140 | o |
| Creeper | 145.25 | 22 | 140.2 | o |

| Medium | DUR | SPD | WL | TPN |
|---|---|---|---|---|
| Off-Road-Warrior | 178.5 | 19 | 255 | - |
| Toad | 166.95 | 18 | 268 | o |
| Cucaracha | 235.55 | 17 | 282.3 | o |
| Prospector | 197.05 | 18 | 268.2 | o |
| Wheelbarrow | 222.25 | 17 | 282.1 | o |
| Troll | 219.8 | 17 | 282.1 | o |
| Samum | 179.2 | 16 | 295.2 | + |
| Bugsy | 175.35 | 19 | 255 | - |
| Chimney | 242.55 | 16 | 295.3 | + |
| HotRod | 161 | 19 | 254.8 | - |

| Heavy | DUR | SPD | WL | TPN |
|---|---|---|---|---|
| Daggerjaw | 253.75 | 15 | 399.8 | - |
| Raptor | 279.65 | 14 | 417 | o |
| Warhawk | 350 | 12 | 450 | + |
| Ao | 306.6 | 13 | 433 | o |
| Behemoth | 247.1 | 14 | 416.8 | o |
| Bucephalas | 285.25 | 15 | 400 | - |
| Rollover | 298.8 | 13 | 433 | o |

Rough bands:
- Light: speed 20–23, WL ~130–160.
- Medium: speed 16–19, WL ~255–295.
- Heavy: speed 12–15, WL ~400–450.

**Inferred / uncertain**
- Within each category the chassis fall into clear stat clusters: (fast, low WL, bad TPN), (mid, mid, ok) and (slow, high WL, good TPN). These clusters likely correspond to the types. The fastest, worst-TPN cluster (e.g. Meerkat, Ural, Zip-Line, Buzzer; Off-Road-Warrior, Bugsy, HotRod; Daggerjaw, Bucephalas) fits **Wheelers**. A player does call a heavy wheeled chassis "heavy wheels" [SD-34095131787822653], but I could not confirm which named chassis is which type.
- Players mention "prospector legs", "frog legs" and "Rusty's old tracks". So Prospector (and probably Toad) are walkers, and the starter robot Rusty has tracks. Sources: [SD-613948093895592841], [Steam guide 654372810](https://steamcommunity.com/sharedfiles/filedetails/?id=654372810).
- Not found: turn rate / handling stats, the exact speed-loss formula for overweight robots, and which chassis are hovers. One player claims an all-heavy robot never goes above 7 km/h because it is always overweight [SD-34095131787822653].
- A player says the battery also powers short "speed boosts". Not confirmed elsewhere. Source: [GUIDE-ES].

---

## 3. Bodies

**Confirmed: structure**
- A **Body module** = Body (housing) + **1 or 2 Batteries** (inset). Sources: [OG], [WIKI-Body_Module].
- Body destroyed = robot destroyed. When that happens the other parts take no extra damage, so you only pay to repair the damage they had already taken. Sources: [WIKI-Body_Module], [WIKI-Repair].
- Body stats: **Durability, Weight, Number of Weapon Slots, Number of Battery Slots**. Source: [WIKI-Body].
- Bodies are either **2-handed** (2 weapon slots, 1 battery slot) or **4-handed** (4 weapon slots, 2 battery slots). 4-handed bodies have less durability. A 4-handed body can be saved with only one battery. Sources: [WIKI-Body], [WIKI-Battery], [OG].
- A body's shape matters. The heavy **Mantis** body houses the head in a niche, shielding it from side and rear fire. Source: [WIKI-Head].
- Devices attach to the body. The wiki text is garbled, but it reads as "every body, regardless of category, has 2 device slots". Device durability is added to the body's, so you keep your devices until you die. Source: [WIKI-Device].
- Balance changes:
  - **Light 4-weapon bodies +60 weight; medium 4-weapon bodies +40 weight.** Source: [PN 2014-10-02].
  - All body cases +10% durability. Source: [PN 2015-03-26].
- New body "Six Strings Samurai". Source: [PN 2014-08-14].
- Exclusive bodies came in paid packs (Terminator Pack body; Epic Pack "Gladiator Set", 8 parts). Sources: [DLC-331891], [DLC-331892].

**Confirmed: batteries** (the energy system)
- Two stats:
  - **Energy Capacity:** adds up if you fit two batteries; you can never go above it.
  - **Energy Regeneration:** per second.
  
  Higher capacity generally means lower regen. Sources: [OG], [WIKI-Battery].
- **Regen starts only after 2 seconds with no weapon or device use.** Source: [WIKI-Battery].
- Energy feeds **energy weapons** (lasers etc.) and **all devices**. Conventional weapons use ammo instead, but RoF-boosting mechanisms add energy cost per shot to any weapon. Sources: [WIKI-Battery], [WIKI-Firing_Mechanism], [WIKI-Barrel].
- Named batteries:
  - Master Battery (high capacity) [GUIDE-B], [GUIDE-ES]
  - Trickster (high regen, low capacity) [GUIDE-ES]
  - Assault Battery [GUIDE-ES]
  - Tactical Battery and Protector Battery (file names on the wiki) [WIKI file list](https://gar.fandom.com/api.php?action=query&list=allimages&ailimit=500&format=json)

**Not found:** a separate "power budget" or energy cost for fitting parts. The only build budget is **weight vs. chassis Weight Threshold**.

**Player-reported body stat table** (transcribed from [GUIDE-B]; late-game values, after the weight and durability patches). D/W = durability per weight. (4W) = 4 weapon slots.

| Body | Class | Durability | Weight | 4W? |
|---|---|---|---|---|
| Lizgar | L | 140.7 | 40.1 | |
| Jackhammer | L | 123.2 | 40 | |
| Ghast | L | 86.8 | 195 | 4W |
| Spitfire | L | 88.55 | 195.3 | 4W |
| Shinobi | L | 103.95 | 39.8 | |
| Pistolero | L | 106.05 | 40 | |
| Flex | L | 142.45 | 40.2 | |
| Ratchet | L | 106.05 | 40.1 | |
| Firefighter | L | 131.95 | 39.9 | |
| Dervish | M | 95.55 | 260.2 | 4W |
| Clunker | M | 157.15 | 99.9 | |
| Eimer-Krieger | M | 105.35 | 260.3 | 4W |
| Six Strings Samurai | M | 163.8 | 103 | |
| Elektra | M | 260.75 | 100.3 | |
| Chromax | M | 178.85 | 100 | |
| Chopper | H | 326.55 | 160 | |
| Panzersturm | H | 143.5 | 340.2 | 4W |
| Mantis | H | 327.25 | 160 | |
| Forge | H | 142.1 | 340 | 4W |
| Gasleak | H | 284.2 | 159.9 | |
| Headlight | H | 142.1 | 339.8 | 4W |

Pattern: 2-weapon bodies weigh ~40 (L), ~100 (M) or ~160 (H). 4-weapon bodies weigh ~195, ~260 or ~340 and have much less durability. That is a big weight tax for the extra two arms.

---

## 4. Heads

**Confirmed**
- The head is a single-piece module attached in the Garage. It needs no workbench assembly. It is **mandatory**. Sources: [OG], [WIKI-Head].
- Destroying the head **reverses your controls**. The axis is random: forward/back, left/right or both. Sources: [WIKI-Head], [OG].
- Head stats on the wiki: **Durability and Weight only**. Apart from a few free entry-level heads, all heads had the same durability and weight, so the choice was "purely aesthetic". Source: [WIKI-Head].
- Later, heads became upgradeable with **CPU Cores**, a head-specific upgrade component. Sources: [DLC-331890], [DLC-316710].
- A player guide says "upgrading heads is absolutely unnecessary". Source: [GUIDE-B].
- The **"Spare CPU"** consumable repairs a destroyed head, like Roadside Assistance does for the chassis. Source: [SD /1/611702631239607444].
- Heads were common event and pack prizes: Jack-O'-Lantern head, Frostie's head, zombie head, Shellhead, and an exclusive Veteran Pack head. Sources: [PN 2014-10-23], [PN 2014-12-15], [PN 2014-11-20], [PN 2015-03-31], [DLC-331890].
- Named heads from wiki file names: Cyclops, Smooch, Turbine(?). The "RedEye" build comment pairs "warhawk and smooch" (chassis and head). Sources: [WIKI file list], [Steam guide 305827873 comments](https://steamcommunity.com/sharedfiles/filedetails/?id=305827873).

**Not found:** heads giving targeting, radar or any other bonus. Radar is a **device** (§6). A player suggested that losing the head should cause screen static, and a dev said it was "on the TODO list". I found no evidence it shipped. Source: [SD-34094415843834196].

---

## 5. Weapons

**Confirmed: structure and mounting**
- A **Weapon module** = **Firing Mechanism** (housing; later called a "weapon case" or "arm") + **Barrel** (inset). Sources: [OG], [WIKI-Weapon_Module].
- The **barrel** sets the weapon's base stats and behaviour. The **mechanism** modifies them by percentages: RoF, accuracy, damage, extra energy per shot, sometimes splash damage or projectile speed. Some mechanisms change **how many barrels** you can attach. Sources: [OG], [WIKI-Firing_Mechanism].
- **Up to 4 weapon modules** per robot (2-handed or 4-handed body). Each weapon is mounted on the robot's left or right side:
  - **LMB fires all left-side weapons; RMB fires all right-side weapons.** Holding the button gives sustained fire.
  - **Keys 1–4 switch individual weapons off and on**, to save ammo or energy (and, per [DOG], to protect weapon durability).
  
  Sources: [WIKI-Weapon_Module], [WIKI-Combat_Basics], [DOG].
- Multi-barrel mechanisms:
  - **Triceratops:** a light case holding **3 light barrels**.
  - **Chimera:** a medium case holding **2 medium barrels**.
  
  Both came only from crates or events. In theory 4 Triceratops gives 12 barrels. Players say they are energy-hungry, fragile and slow you down. Sources: [SD-34094415845682425], [SD /1/613937306727776642], [forum DEV-W reply #6], [SD-613936039592260200].
- Named mechanisms:
  - **Revolver** and **Hiccs** (light; RoF and DPS up, accuracy down; a player says Hiccs doubles rate of fire) [WIKI-Nailer], [GUIDE-ES]
  - **Staccato** (medium; RoF up, accuracy down) [WIKI-Machine-gun]
  - **Cannon** (heavy; faster projectiles, slightly lower RoF) [WIKI-Rocket-launcher]
  - **Arclight** (medium; damage up) [GUIDE-ES]
  - **Lancer** [Steam guide 305827873 comments]
  - Image names on the wiki: "Oxidian-Staccato", "Sprayshot-Revolver", "Ant-Killer-Triceratops"
- Weapon modules have their own Durability (barrel + mechanism). At 0 the weapon is destroyed for the rest of the battle. Players describe arms being shot off. Sources: [WIKI-Weapon_Module], [SD-613948093895592841].

**Confirmed: weapon behaviour families** (from wiki barrel pages and dev diary)
- **Rapid-fire:** low accuracy, close–mid range (Nailer, Slugger, Flintlock, Pewpew, Machine Gun, Railgun).
- **Precision:** low RoF, high accuracy, mid–long range (Slingshot, Ant Killer, Blaster).
- **Projectile:** a physical, slow shot you must lead; good damage and accuracy (Reaper, Stingray).
- **AoE:** a physical projectile with splash damage, low RoF. A miss into open space does nothing; hitting a surface still splashes. A shield takes only the direct-hit damage (Humiliator, Rocket Launcher, Missile Launcher).
- **COE ("Cone of Effect"):** a short, limited range. Every enemy inside the cone is hit at a 100% rate. **Damage is split equally across all modules of each target**, so a COE weapon cannot snipe a part. Any accuracy penalty becomes a per-module miss chance. Great against shields (a shield counts as one module) and for clearing mines (Trasher, Sprayshot).
- **Energy weapons** (Pewpew, Ant Killer, Blaster) use battery energy and no ammo. They cost more energy per unit of damage.
- **Railgun** shoots through walls. It was later limited to certain surfaces, then **damage halved per obstacle**. Sources: [WIKI-Railgun], [PN 2014-08-28], [PN 2015-03-26].
- Hit model: rapid-fire and precision weapons appear to be instant-hit (hitscan). Projectile and AoE weapons are explicitly physical projectiles with travel time. This is inferred from the wiki wording, which singles out projectile weapons as the ones with travel time.

Sources for the families: [WIKI-Ant-killer], [WIKI-Humiliator], [WIKI-Sprayshot], [WIKI-Trasher], [WIKI-Reaper], [WIKI-Stingray], [WIKI-Pewpew], [WIKI-Missile-launcher], [WIKI-Rocket-launcher].

**Dev-diary flavour** [DEV-W]: weapons are deliberately unrealistic, built from household junk, with jokey suffixes.
- Ant Killer: an entry-level energy gun, a magnifying glass.
- Stingray: shoots electro-tipped darts, a "poor man's Reaper".
- Humiliator: punches enemies with a balloon.
- Trasher: launches trash.
- The diary also mentions weapon "modifiers and suffixes".

**Player-reported weapon table** (base tier, transcribed from [GUIDE-B])
- DMG = per hit; (+n) = splash; (xN) = projectiles per shot.
- ROF = shots/sec; TOTAL = DPS.
- Range / ACC / MS (missile speed) are the author's own +/o/- ratings.

| Light | DMG | ROF | DPS | Range | Acc | Proj. speed |
|---|---|---|---|---|---|---|
| Slugger | 17.36 | 2.3 | 39.9 | + | - | + |
| Sprayshot (COE) | 29.4 | 1 | 29.4 | - | + | + |
| Humiliator (AoE) | 21.77 (+7.77) | 1 | 21.8 | + | - | o |
| Nailer | 8.29 | 4 | 33.2 | + | - | + |
| Pewpew (energy) | 11.1 | 3 | 33.3 | + | - | + |
| Trasher (COE) | 35.41 | 0.7 | 24.8 | - | + | + |
| Sandblaster | 5.25 (x5) | 1 | 5–26 | o | o | + |
| Slingshot | 16.24 | 1.8 | 29.2 | + | + | o |
| Reaper | 28.24 | 1.3 | 36.7 | + | + | o |
| Ant Killer (energy) | 22.61 | 1.3 | 29.4 | + | + | + |
| Flintlock | 21.34 | 1.6 | 34.1 | + | - | + |
| Stingray | 35.92 | 1.1 | 39.5 | + | o | o |

| Medium | DMG | ROF | DPS | Range | Acc | Proj. speed |
|---|---|---|---|---|---|---|
| Oxidian | 6.27 (+19.29) | 2 | 12.5 (+38.6) | + | o | - |
| Deathray | 11.03 | 2.5 | 27.6 | + | - | o |
| Hailfire (a.k.a. Katyusha) | 11.2 (+4.2) (x4) | 0.5 | 5.6–22.4 | + | o | - |
| Machine Gun | 9.72 | 3 | 29.2 | + | - | + |
| Dragonbelch | 8.89 | 5 | 44.5 | - | + | + |
| Blaster (energy) | 30.56 | 1 | 30.6 | + | - | + |
| Chewing Gun | 0 (+5.6) | 2 | 0 (+11.2) | - | o | o |
| Railgun | 11.93 | 2 | 23.9 | + | - | + |

| Heavy | DMG | ROF | DPS | Range | Acc | Proj. speed |
|---|---|---|---|---|---|---|
| Rocket Launcher (AoE) | 49 (+15.68) | 0.5 | 24.5 | + | o | o |
| Fragunov (sniper) | 31.35 | 0.7 | 21.9 | + | + | + |
| Necrotron 3000 | 31.35 | 0.7 | 21.9 | + | + | + |
| Plumber | 11.2 (x5) | 0.6 | 6.7–33.6 | o | o | + |
| Thunderbolt | 13.85 | 2 | 27.7 | + | - | + |
| Missile Launcher (AoE) | 39.2 (+11.9) | 0.7 | 27.4 | + | + | o |

**Other weapons named in official sources**
- **Barry Light:** a limited-edition heavy weapon from the "Open Season" event. Source: [PN 2014-09-11].
- **Witch Bow:** Halloween prize. Source: [PN 2014-10-21].
- An unnamed Valentine's weapon that "charms" opponents, leaving them helpless. Source: [PN 2015-01-27].
- **Raygun:** a medium weapon, from [GUIDE-ES] and a wiki image name.
- A saw-blade barrel. Source: [PN 2017-05-25].

**Ammo model (confirmed)**
- Conventional weapons have a **Max Ammo**. You buy ammo with Credits in the Resupply screen before battle (auto-resupply is an option), and a new robot must be resupplied manually. Sources: [OG], [WIKI-Resupply].
- In battle, **ammo can only be refilled from Ammo pick-ups**. No reload or overheat mechanic is described anywhere. You fire until the magazine is empty. Sources: [WIKI-Barrel], [WIKI-Pick-ups].
- **Several ammo types per weapon**, each with its own properties, chosen in Resupply. A player mentions a "15% damage" ammo option. Sources: [WIKI-Resupply], [SD-611704730315515770].
- There is also an **Ammo Reserve** that is used before buying new ammo. Source: [WIKI-Resupply].

**Not found:** an official per-weapon stats table, exact range values in metres, and any melee weapons. No melee weapon appears in any source.

**Inferred from behaviour:**
- Dragonbelch (5 RoF, short range): flamethrower. A player mentions "dual flamethrowers".
- Chewing Gun: splash-only gum that makes victims sticky or slow.
- Plumber and Sandblaster (xN pellets): shotguns.
- Fragunov: sniper rifle.

---

## 6. Devices and consumables

**Confirmed: device rules**
- Devices are stand-alone, single-piece modules attached to the **body** in the Garage. They can only be lost when the body dies. Source: [WIKI-Device].
- Common device stats [WIKI-Device]:
  - **Durability:** added to the body.
  - **Cooldown:** usually longer than the spawn duration, so you only ever have one turret out (mines are an exception).
  - **Weight.**
  - **Activation Cost:** energy, which you must have available.
  - **Spawn Durability:** HP of the deployed object.
  - **Spawn Duration:** how long the object lasts.
- Destroying the owner deactivates their turrets, shields and mines. Sources: device pages on [WIKI].
- Two deployables cannot be placed on the same spot. There are no-deploy zones on elevators and jump pads. Sources: [PN 2014-09-26], [PN 2014-10-23].
- Late in the game, **each use consumed a "Device charge"**. Charges were earned in battle or from crates, not bought, according to one player. The game warns you when you don't have enough charges for a full battle. Sources: [GUIDE-B], [PN 2015-03-26], [DLC-331890].
- Devices **raise robot rank**. Source: [GUIDE-B]; a dev confirms it for turrets in [DEV-W reply #4].
- Device upgrade levels go **up to 3**, and upgrades take real time ("3 days from level 2 to 3"). Source: [GUIDE-B].

**Device list (confirmed)**

| Device | Effect | Source |
|---|---|---|
| Anti-Robot Mine | Buries itself, then becomes invisible to enemies. Can still be shot. Lasts until round end. Detonates on enemy proximity for heavy AoE damage. Allies can't trigger it. | [WIKI-Anti_Robot_Mine] |
| EMP Mine | As above, but **drains all energy** of enemies in the blast, so for a short time they can't use energy weapons or devices. | [WIKI-EMP_Mine] |
| Grav (Gravity) Mine | As above, but **slows** enemies in the blast. | [WIKI-Gravity_Mine] |
| MG Turret | Placed, then activates after a few seconds' delay. Longest detection range, 360°. Fires an unlimited stream at the closest enemy; bullets can over-penetrate into targets behind. | [WIKI-MG_Turret] |
| Flame Turret | Short range, 360° detection. Wide fire cone at whoever triggered it; others in the cone are also hit. | [WIKI-Flame_Turret] |
| Rocket Turret | Long range. Fires a single rocket (direct + splash) that flies until it hits something. Never aims at your feet. | [WIKI-Rocket_Turret] |
| Deployable Shield | Instantly deploys a wide wall. It blocks enemy projectiles and robots; allies shoot and walk through it. Expires after its spawn duration. | [WIKI-Deployable_Shield] |
| Radar | Briefly shows a minimap with every player: red = foe, green = friend, blue = self, plus up/down level indicators. Has a cooldown. | [WIKI-Radar] |
| Camo-Cloak / "Invisibility Device" | Makes you (mostly) invisible; overhead UI icons are hidden while active. Has a duration indicator. | [PN 2014-08-28], [PN 2015-03-26], [GUIDE-ES] |
| Sky Spy | Named as a device by players; effect not documented. | [GUIDE-B], [GUIDE-ES] |
| Egg Punch Turret | Easter event prize turret. | [PN 2015-03-31] |

**Consumables (confirmed):**
- **Roadside Assistance:** repairs a broken chassis and restores its speed.
- **Spare CPU:** repairs the head.

Consumables are equipped in Supply. A player says each use costs 120 Credits plus 1 charge. Sources: [SD /1/611702631239607444], [PN 2015-01-15], [GUIDE-B].

**Map pick-ups (confirmed):** Energy, Durability (repairs broken parts), Ammo and Speed. Spawn spots are fixed; the type that spawns is random. Sources: [OG], [MMOBOMB].

---

## 7. Stat system, weight, durability and repair

**Confirmed: stats per part**
- **Chassis:** Durability, Speed, Passability, Weight, Weight Threshold. [WIKI-Chassis]
- **Engine:** Speed modifier, Weight Threshold modifier. [WIKI-Engine]
- **Body:** Durability, Weight, Weapon slots, Battery slots. [WIKI-Body]
- **Battery:** Energy Capacity, Energy Regeneration. [WIKI-Battery]
- **Barrel:** Durability, Weight, Rate of Fire, Accuracy, Damage, Consumption (energy per shot), Max Ammo, Range, Splash Damage, Splash Range. [WIKI-Barrel]
- **Mechanism:** Durability, Weight, and modifiers for RoF %, Accuracy %, Damage %, and extra Consumption. [WIKI-Firing_Mechanism]
- **Head:** Durability, Weight. [WIKI-Head]
- **Device:** Durability, Cooldown, Weight, Activation Cost, Spawn Durability, Spawn Duration. [WIKI-Device]
- The Garage shows aggregate robot stats (total durability, damage, and so on) on the left. Source: [SD-613937306677002903].

**Confirmed: the build budget**
- The one limiting resource is **total weight vs. the chassis's Weight Threshold** (after the engine modifier). Under the threshold costs nothing; every unit over it reduces speed. Sources: [WIKI-Chassis], [OG].
- Players note this was poorly explained in-game, and that overloading a light chassis can end up slower than a heavier chassis with a higher limit. Source: [SD-34095131787822653].
- Energy is a combat budget, not a fitting budget (§3).

**Confirmed: locational damage**
- Each module has its own durability and can be destroyed separately:
  - chassis destroyed: immobile
  - head destroyed: reversed controls
  - weapon destroyed: weapon lost
  - body destroyed: dead
  
  Sources: [WIKI-*_Module], [MMOBOMB].
- A player complaint: front and back hits do the same damage, so there is no directional armour. Source: [MMOBOMB user reviews].

**Confirmed: repair and running costs**
- Damage **persists after battle**. You repair each module for Credits in the Repair screen; an Auto Repair checkbox only works if you can afford the full repair. Sources: [OG], [WIKI-Repair].
- The Den of Geek reviewer found that most income went on ammo and repairs, and that rebuilding could be cheaper than repairing. Source: [DOG].
- A forum player says resupply costs made high-tier, non-energy weapons unprofitable. Source: [DEV-W reply #7].
- Credits are earned **per point of damage dealt**, not per kill. Source: [OG].

---

## 8. Upgrades, crafting, tiers, cosmetics, crates

**Confirmed: upgrade system (the "Tech Tree")**
- Item upgrades were announced in January 2014. Parts, weapons and **"weapon enchantments"** can be upgraded across **levels 0–10**, with player-level gates per part. A dev explains the gates exist so a new player can't buy and max everything at once. Source: [DEV-U].
- At launch: "All items are upgradeable in the Tech Tree … up to ten times". Source: [PN 2014-08-04 launch post].
- Locked upgrade tiers could also be **unlocked early with Sparks**. Sources: [SD-613936039592260200], [DEV-U reply #10].
- Upgrades consume **type-specific upgrade components** [DLC-331890]:
  - **Actuators:** chassis
  - **Armor Plates:** body
  - **Armaments:** weapons ("the green components") [GUIDE-B]
  - **CPU Cores:** head
  - **Onboard Integration Modules:** devices
- Components come from post-match drops and crates, or are bought with Sparks. They were the main bottleneck, prompting "pay to win" complaints. Sources: [SD-613938693205823516], [SD-613936039592260200].
- An upgrade raises a specific stat, e.g. "+Durability" or "+Damage". Source: [SD-613937306677002903].
- A player asked for a choice between upgrade paths per tier, and a dev said it was on the TODO list. Not confirmed as shipped. Source: [SD-34094415843834196].
- Some upgrades take real time (device level 2→3 takes 3 days). Source: [GUIDE-B].
- Upgrading a multi-barrel case near max reportedly unlocks extra barrel slots on medium cases. This is a single unconfirmed player claim. Source: [SD-34094415845682425].
- **The store sells only tier-0 parts.** Higher tiers come from upgrading. Upgrading raises the **robot rank/tier**, which drives matchmaking, and lowering part levels lowers it again. Sources: [SD /1/34093781853729242], [SD-34094415824535321].
- The weapon tooltip shows tier-7 numbers, e.g. a Fragunov at tier 7 deals about 47 per shot vs 31.35 at tier 0. Source: [SD-611704730315515770].
- From April 2015, better-upgraded robots earned more rewards. Source: [PN 2015-04-30].

**Weapon enchantments**
- The term appears only in [DEV-U]. [DEV-W] also mentions weapon "modifiers and suffixes".
- **Not found:** a list of enchantments or how they were applied. They may correspond to the ammo types or mechanism modifiers, but that is unconfirmed.

**Crafting:** not found as a separate system. "Crafting" in the sources means assembling modules from housing + inset parts in the Workbench [OG]. The Epic Pack's "craft your lethal arsenal" is marketing copy [PN 2015-03-31].

**Rarity:** no colour or rarity tiers found. Some items were "extremely rare" crate drops (Triceratops, Chimera) or exclusive to an event or pack. Sources: [DLC-*], [SD-34094415845682425].

**Crates / loot**
- After matches you may receive crates. Each type needs its own opener:
  - **Spy Case**, opened with a **Mysterious Key**
  - **Biometric Strongbox**, opened with a **Biometric ID**
  
  Sources: [DLC-331890], [DLC-331891].
- You can also attempt to open a crate with **multi-tools** (Credits) or **lockpicks** (Sparks), each attempt having a percentage success chance (e.g. 5%, or 0.25% for multitools on a Biometric box). Players also mention Box Cutters. Sources: [PN 2014-08-07], [SD-34094415708631556], [SD-613936039592260200], [GUIDE-B].
- Possible crate contents: upgrade components, device charges, boosts, or an extremely rare part. VIP accounts get +5% crate success. Sources: [DLC-331890], [PN 2014-08-14].
- Players report getting almost only upgrade components. Source: [SD-613938575193374667].

**Cosmetics**
- Paint whole modules or individual parts from a colour palette. Colours are unlocked items ("Common color", an event-only "epic green"); applying them uses **Paint Components**. There is a "revert tint to original colors" button. Sources: [PN 2014-08-04 launch post], [DLC-331890], [PN 2014-11-20], [PN 2014-08-28].
- **Accessories** (hats, glasses, masks) have no gameplay effect and could be **rented**. Sources: [OG], [PN 2014-08-07], [SD-34094415964301726 dev reply].
- Portraits/avatars could be bought. Robots can be renamed. Sources: [PN 2014-09-11], [PN 2014-08-28].

**Not found:** decals.

**Account and inventory limits**
- 3 garage robot slots to start; more can be bought. Disassemble a robot by right-clicking its chassis. Source: [OG].
- 20 free inventory slots, then 10 Sparks for 20→25. Source: [PN 2014-08-07].

---

## 9. How builds felt: quirks, meta, balance complaints

**Confirmed (player and press reports)**
- **2 weapons vs 4 weapons** was the central build decision.
  - 2 weapons: fast, small target, good for objective modes.
  - 4 weapons: double damage but slow and an easy target. The 4-arm bodies are very heavy and low on durability.
  
  Source: [GUIDE-B].
- A late-game player favoured **Ghast** as the 4-weapon body: lightest, smallest hitbox. For 2-weapon builds the favourites were light bodies (Shinobi, Firefighter, Lizgar, Flex), then Elektra for durability per weight, and Mantis or Chopper as tanks. Sources: [GUIDE-B], [SD-613948093895592841].
- **Quad-sniper meta (Aug 2014):** "4 Fragunovs" on a Mantis was called the cookie-cutter build. Players said its accuracy was 100% at any range and it one-shot parts at low rank. Other "OP" builds named were 4 Necrotrons, 4 Railguns (and 8 Railguns via Chimera), and 4 Hailfires. Sources: [SD-34094415964301726], [SD-34093781837549576], [Steam guide 305827873].
- Devs answered that they had tested each weapon for over 100 hours and collect kill and damage stats by weapon. They nerfed the Chewing Gun's RoF by 33% [PN 2014-08-14].
- Later nerfs [PN 2014-10-02], [PN 2015-01-29], [PN 2015-03-12], [PN 2015-03-26]:
  - Fragunov, Necrotron and Barry Light damage −15%, Sandblaster −25% (Oct 2014).
  - Hailfire and Railgun damage down; Deathray up (Jan 2015).
  - Slingshot accuracy down, Slugger accuracy up (Mar 2015).
  - Fragunov RoF up with per-shot damage down; Railgun damage halved per obstacle (Mar 2015).
- **Splash spam:** Hailfire and Chewing Gun splash caused client lag or freezes and were hated as low-skill. Players asked that splash also hurt the shooter. Sources: [SD-613948093891783908], [DEV-W reply #8].
- **Immobilised stalemates:** a robot with its chassis destroyed is a sitting duck. Den of Geek saw a 4-minute draw between two immobilised robots. The official wiki tactic was to shoot the chassis first, then kite. Sources: [DOG], [WIKI-Ant-killer].
- Players found the **modular workbench flow** (housing part → inset part → save module, then assemble the robot in the Garage) segmented and confusing. Source: [DOG].
- One trick was fitting a **4-handed body with only 2 weapons** to save weight. Source: [WIKI-Body].
- Reviews list "weapon balance is inconsistent" and "pay-to-win" (because upgrade components and crates were tied to Sparks). Sources: [MMOHUTS], [MMOS](https://www.mmos.com/review/guns-and-robots), [SD-613936039592260200].
- By 2017 respawn had been added, and the servers were later shut down. Sources: [PN 2017-05-18], Steam guide comments.

---

## Gaps (not found)

- Turn rate or handling stats for chassis. Which named chassis is a hover, walker, tracker or wheeler; there is no explicit mapping.
- The exact formula for speed loss above the weight threshold.
- Numbers for battery capacity/regen, device cooldowns or energy costs, and engine modifiers (except Yak +40).
- Weapon range values, ammo capacities, and ammo prices.
- What "weapon enchantments" actually were, and whether a modifier or suffix system shipped.
- Per-level stat gains from upgrades, and how part levels map to robot rank.
- The Sky Spy device's effect.
- Any melee weapons.
- Heads giving functional bonuses: none found.
- Any rarity/colour tier system.

Most play-gar.com news articles and pre-June-2014 forum patch notes were not archived by the Wayback Machine. The Fandom HTML returned HTTP 402, but its API worked.
