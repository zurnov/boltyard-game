# Guns and Robots (Masthead Studios, 2012–2017): gameplay, modes, maps, economy and feel reference

Research compiled 2026-11-10. This file leaves out parts and their stats, which a colleague is covering.

**Legend**
- **[C]** = a source confirms it (URL given).
- **[I]** = inferred or uncertain (reasoning given).
- **NOT FOUND** = searched for and not located.

**Key primary sources** (each one is cited inline by its tag)
- **[GUIDE]** The official New User Guide on play-gar.com "Game" page (2015 snapshot): https://web.archive.org/web/2015/https://play-gar.com/game.html
- **[TUT-VID]** The official in-game tutorial video, *Official Trailer HD GUNS and ROBOTS Tutorial* (Jan 2013), transcript read via auto-captions: https://www.youtube.com/watch?v=AWQTbKLVetY
- **[STEAM-NEWS]** Every Steam announcement for app 293540 (Aug 2014 to May 2017), from the Steam news API: https://api.steampowered.com/ISteamNews/GetNewsForApp/v2/?appid=293540&count=300&maxlength=0 . Each item is also at https://steamcommunity.com/app/293540/announcements
- **[STEAM-STORE]** The Steam store page as archived on 2015-03-25: https://web.archive.org/web/20150325134809/http://store.steampowered.com/app/293540
- **[GP-WIKI]** The official Gamepedia wiki, gar.gamepedia.com (archived). Pages used: /Combat_Basics, /Pick-ups, /Achievements, /Guns_and_Robots, /Garage. Example URL: https://web.archive.org/web/2016/https://gar.gamepedia.com/Achievements
- **[PG-NEWS]** The play-gar.com news posts from 2012–2015 (archived; individual URLs below).
- **[WIKI]** Wikipedia: https://en.wikipedia.org/wiki/Guns_and_Robots
- The Fandom wiki (gunsandrobots.wikia.com / .fandom.com) was nearly empty. Only category stubs were ever archived, and the live site returns HTTP 402 to fetches. It is not useful.

---

## 1. Controls and camera

### Confirmed
- **Movement:** WASD or the arrow keys. [C] [GUIDE] "Combat Basics"; [GP-WIKI] https://web.archive.org/web/2016/https://gar.gamepedia.com/Combat_Basics
- **Firing:** left mouse fires every weapon mounted on the robot's left side, and right mouse fires every weapon on the right side. Holding a button gives sustained fire. [C] [TUT-VID]; [GUIDE]; GameWatcher review (Aug 2014) https://www.gamewatcher.com/guns-and-robots/review
- **Keys 1–4:** toggle (deactivate or reactivate) individual weapons to save ammo or energy. [C] [TUT-VID]. Den of Geek calls this "holstering", which also preserves weapon durability: https://www.denofgeek.com/games/guns-and-robots-pc-review
- **Q and E:** activate the two device slots (Devices were added spring 2013). Each device costs energy to use and has a cooldown. [C] play-gar "Game Update Notes" (Devices): https://web.archive.org/web/2014/http://www.play-gar.com/game-update-notes-3/
- **Shift:** sprint, which drains the battery. [C] MMOReviews review (Sep 2014): https://www.mmoreviews.com/?p=45871
- **No jump key.** Robots cannot jump. Height is reached by stairs, springs/trampolines ("jumpers"), elevators and ramps.
  - [C] MMOReviews (above).
  - Den of Geek tried Space repeatedly and nothing happened.
  - Patch notes mention a "trampoline" in the Laundry arena (play-gar 12 Jun 2013 notes, https://web.archive.org/web/2013/http://play-gar.com/game-update-notes-12-june-2013/) and "non-deploy zones for jumpers" and "elevator" ([STEAM-NEWS] 23 Oct 2014).
  - The Steam launch post does say robots can "run, hover, maneuver, jump in the maps". [I] "Jump" there most likely means the map launchers.
- **No fall damage.** [C] MMOBomb First Look video, Dec 2012 beta: https://www.youtube.com/watch?v=6Pu1O_hkYCA
- **Esc:** opens the in-game menu ("Return to garage", leave the testing ground or a match). [C] [TUT-VID]; [GUIDE]
- **Chat:** Enter starts typing and Esc leaves the text field. [C] [STEAM-NEWS] 7 Aug 2014
- **Camera:** third person, with an optional zoom to first person. [C] [WIKI]
- **Garage/workbench camera:** the mouse wheel zooms and holding the middle mouse button rotates. [C] [TUT-VID]
- **Guns do not converge on the reticle.** Each gun fires from its fixed mount position instead of toward a central crosshair, so you cannot shoot an enemy in partial cover even when you can see him. Reviewers found this awkward. [C] GameWatcher (above).
- **Head destroyed:** directional controls invert ("scrambled") for the rest of the battle. A 2015 consumable, "Spare CPU", repairs this mid-battle.
  - [C] [TUT-VID]; [GUIDE]; play-gar 2015-04-02 update: https://web.archive.org/web/2015/https://play-gar.com/Game-Update-Information_771.html
- **Chassis destroyed:** the robot is immobile for the rest of the round but can still shoot.
- **Body destroyed:** the robot is destroyed.
  - [C] [TUT-VID]; [WIKI]
- **Handling depends on the build.** Heavy builds are sluggish and light ones quick.
  - MMOReviews called the controls "precise".
  - MMOHuts called them stiff and awkward for fine adjustments: https://mmohuts.com/review/guns-and-robots
  - MMOs.com lists "clunky controls": https://mmos.com/?p=113807
- **Terrain slows robots.** Some surfaces (e.g. water) impose a movement penalty. Chassis have a "Terrain Penalty Negation" stat. [C] [TUT-VID] (water ditch in the testing ground); [GUIDE]
- **Chassis types:** Wheelers, Hovers, Walkers and Trackers, each in Light, Medium and Heavy. Heavier means more durability but slower. A body that exceeds the chassis weight limit slows the robot. [C] [GUIDE]; Steam guide https://steamcommunity.com/sharedfiles/filedetails/?id=1105439577

### Inferred / uncertain
- **Mouse aiming, turning and torso rotation.** No source spells out whether the torso turns independently of the chassis, or whether A/D turn the chassis like a tank or strafe it.
  - [I] Reviews say "WASD moves, the mouse aims", and footage descriptions show the camera following the mouse.
  - [I] Wheeled, tracked and hover chassis plus fixed weapon mounts suggest the body/torso yaws toward the mouse while the chassis turns with A/D. Watch the videos to confirm.
- **Crosshair behaviour and spread:** NOT FOUND. GameWatcher's remark about fixed mounts implies each gun has its own aim line rather than one shared converging reticle.
- **Lock-on:** NOT FOUND. No source mentions any. [I] There was probably none.
- **First-person zoom key:** NOT FOUND (Wikipedia mentions only the feature).
- **Exact turn speeds:** NOT FOUND. Engines carry a speed modifier and chassis a speed stat (the parts research covers these).

---

## 2. Match flow

### Confirmed
- **Entering a match:** the big red **Battle** button in the garage puts you in the queue. You cannot choose a map or mode.
  - [C] [TUT-VID]; MMOReviews.
  - "Lobbies are essentially nonexistent": Den of Geek (Feb 2013).
  - A Steam guide complains: "you cannot pick the game type": https://steamcommunity.com/sharedfiles/filedetails/?id=304282203
- **Closed beta (Dec 2012) lobby:** a visible lobby where players gathered, with a **"force start"** option that let someone start a 2v1. [C] MMOBomb First Look video (above).
- **Small matches in 2013:** by the March 2013 open beta, small games (2v2) still started when few players were online, with uneven rank matchmaking. [C] MMOHuts First Look video: https://www.youtube.com/watch?v=bYiYzEBLmwU
- **Warm-up while queuing (2014 Steam build):** the player drives around in a "warm up" area until a match is found. [C] MMOPH Steam gameplay video, 5 Aug 2014: https://www.youtube.com/watch?v=aYz6vXq6H-8
- **Teams and size:** 5v5 by Steam launch ("it's always 5v5"). The teams are called **Regulators** and **Outlaws**.
  - [C] MMOPH video (above).
  - Earlier beta games could be 2v2 to 4v4 (MMOHuts and MMOBomb videos).
  - A 2015 tutorial update added a 3v3 battle to the tutorial ([PG-NEWS] Game-Update-Information_771, above).
- **Bots:** AI bots filled matches. They were added for robot ranks 5–7 in Aug 2014 and had unique names per rank.
  - [C] [STEAM-NEWS] 28 Aug 2014; Steam guide 1105439577.
  - A player review warns about "having to be paired up with bots" ([STEAM-STORE] reviews).
- **Matchmaking:** based on robot rank (the robot's power, computed from parts, weapons and devices) and ladder points.
  - [C] [STEAM-NEWS] 26 Mar 2015: rank-1 robots are matched only with rank 1, and ladder points carry more weight. 26 Sep 2014: higher-tier robots find games faster. 30 Apr 2015: faster game creation.
  - [C] play-gar 2015-04-09: a bug that let new players face high-ranked players was fixed: https://web.archive.org/web/2015/https://play-gar.com/Game-Update-Information_774.html
- **Round length:** about 5 minutes. It ends early when one team is eliminated or the objective is completed. A timeout gives a draw.
  - [C] [WIKI]; Force Gaming video (Feb 2013) https://www.youtube.com/watch?v=WccK8Z89M5A
  - Den of Geek: two immobilised players out of range of each other waited about 4 minutes for a draw.
- **"Stuck in battle" robots** unlock automatically after 6 minutes. [I] This suggests a hard cap of about 5 minutes of play plus result time. [C] [STEAM-NEWS] 26 Sep 2014
- **One round per match.** Each battle is a single life, a single round and no respawn (until 2017; see below). [C] [WIKI]; reviews. NOT FOUND: any best-of-N format.
- **Death:**
  - You cannot respawn. You can spectate until the match ends.
  - Esc returns you to the garage, but that robot stays locked in the battle and you cannot queue it again until the match finishes.
  - You can queue with a different robot, which is why the game gives you several robot slots ([I] implied by the Steam guide's "continue playing with another robot").
  - [C] MMOPH video; MMOBomb video (left early and the robot stayed "in our battle"); [STEAM-NEWS] 26 Sep 2014 ("not possible to edit a robot ... when he is locked in battle").
- **Results screen:** shows victory or defeat, match time (e.g. "2 minutes 23 seconds"), accuracy %, credits earned, XP earned, and achievement pop-ups.
  - [C] MMOHuts video (234 credits, 53% accuracy); Force Gaming video (47 credits, 70 XP, accuracy).
- **End-of-game "rotation platform":** after a match the robots are shown on a rotating platform. It has chat (added Aug 2014) and music (added Sep 2014). [C] [STEAM-NEWS] 14 Aug 2014 and 26 Sep 2014
- **After the match:** you return to the garage, where auto-repair and auto-resupply run if enabled and affordable. [C] [GUIDE]

### Not found
- **Pre-round countdown length:** NOT FOUND. [I] Watch the videos (6Pu1O_hkYCA, aYz6vXq6H-8).
- **Spawn protection:** NOT FOUND for the no-respawn era. Spawn points sat at each team's base (e.g. Hellfire's two central towers, Abordage's two ships).
- **Kill feed:** a kill feed existed. "Arena kills information is now colorized" ([STEAM-NEWS] 14 Aug 2014). Its exact layout is NOT FOUND.

### Late change (2017)
- **Respawn added on 18 May 2017.** The update said battles would be "faster and fun". A 25 May 2017 micro-patch lengthened respawn times and made players invulnerable for longer right after respawning. [C] [STEAM-NEWS] 2017-05-18 and 2017-05-25

---

## 3. Game modes

### Confirmed
- **Assignment:** the mode is random per battle, and every mode is playable on every map. [C] [WIKI]; [STEAM-STORE]
- **Team Deathmatch** (available from the Jan 2013 open beta):
  - Destroy the whole enemy team; the last team with robots alive wins. In early beta it was described as "last man standing".
  - It ends in a draw on timeout.
  - [C] play-gar 13 Jun 2013 press release: https://web.archive.org/web/2013/http://www.play-gar.com/guns-and-robots-with-two-classic-mods-released/
  - Achievements "Last Bot Standing", "Survivor" and "Cockroach" (survive a Deathmatch as the last player remaining, with at least 1 kill) show that the last survivor is tracked ([GP-WIKI] Achievements).
- **Capture the Batteries (CTB)** (added 12 Jun 2013; billed as "Capture the Flag"):
  - Steal **two** enemy batteries and bring them to your home base while protecting your own.
  - The **second enemy battery spawns only after the first has been delivered**.
  - If the carrier is "disassembled" (killed), the battery can be taken back.
  - First team to deliver the required number wins. Killing the whole enemy team also wins (MMOPH video: a CTB game won by kills).
  - On-screen prompt (2014): steal two batteries from the enemy camp and bring them back to your base, and protect your own.
  - [C] play-gar 12 Jun 2013 notes (above); [WIKI]; MMOPH video.
  - Achievements: "Road Runner" (win CTB in under 1.5 minutes) and "MVP" (collect and deliver all enemy batteries in one CTB game) ([STEAM-NEWS] 2 Oct 2014).
  - Exact battery return or reset rules (touch-to-return vs timer): NOT FOUND.
- **Bomb Squad** (added 12 Jun 2013; billed as "Destroy Base", a.k.a. "Plant the Bomb"):
  - Each team has a bomb.
  - Plant your bomb at the enemy base (GameWatcher describes the target as the enemy team's "monolith") and defend it until it detonates.
  - The enemy can defuse it. Killing every enemy also wins.
  - [C] play-gar 13 Jun 2013 release; [WIKI]; GameWatcher.
  - Achievements show both teams can have bombs live at once: "Master Sapper" (plant your bomb, defuse the enemy bomb, and win); "Bomb Disposal" (defuse the enemy bomb and win); "Saboteur" (plant and win by objective); "Dramatic Tension" (defuse with 5 seconds or less left) ([STEAM-NEWS] 2 Oct 2014).
  - The plant duration, defuse duration and fuse timer are NOT FOUND. [I] "Defuse with ≤5 s left" implies a visible bomb countdown.
- **Objective rewards:** CTB and Bomb Squad award bonus XP and credits for completing objectives. [C] [WIKI]
- **Squads:** up to 3 friends queue together. A VIP account allowed a third party slot, which implies the base party size was 2.
  - [C] play-gar 21 Aug 2013 notes: https://web.archive.org/web/2013/http://play-gar.com/game-update-notes-21-august-2013/ ; [STEAM-NEWS] 14 Aug 2014
- **Ladder and seasons:**
  - The leaderboard and leagues went live on 23 May 2013, with up/down arrows showing movement after each match ([PG-NEWS] https://web.archive.org/web/2014/http://play-gar.com/guns-and-robots-leaderboards-are-up/).
  - "Season One" began Jan 2014 (https://web.archive.org/web/2015/https://play-gar.com/Season-One-Begins-_486.html).
  - The third ladder season (11 Dec 2014) was league-based: Recruit, Experienced, Veteran, Terminator and Master. All leagues except Master were instanced. Placement required at least 10 battles ([STEAM-NEWS] 11 Dec 2014).
  - Season 4 began 23 Sep 2015 (developer post on the Steam forum: https://steamcommunity.com/app/293540/discussions/0/517142892048724403/).
- **Guilds:**
  - Members donate credits to buy guild buffs; a guild speed buff applies in battle ([STEAM-NEWS] 26 Mar 2015).
  - The guild donation list was added Apr 2015 ([PG-NEWS] 771).
  - A player review says guild members pool money to buy buffs ([STEAM-STORE] review by "Renomaki").
- **Limited-time event modes and quests (2014–2015):**
  - *Zombiestein* (24–30 Nov 2014): one teammate becomes a zombie that cannot shoot or kill. The zombie gathers zombie parts and places them on "operational tables" while the team keeps the zombie alive until time runs out ([STEAM-NEWS] 20 Nov 2014).
  - *Queen of Hearts* (Feb 2015): a random player is the "Queen" and the team must protect them ([STEAM-NEWS] 27 Jan 2015).
  - Collectible hunts with top-3 leaderboards: pumpkins (Halloween 2013 and 2014), "cuddly bears" ("Open Season", Sep 2014), cookies and presents (Christmas 2014), hearts (Feb 2015; the contest ran 40 minutes every 2 hours), rabbit minions (Easter 2015). These were collectibles scattered over the normal maps during normal matches. [C] [STEAM-NEWS] items on those dates; play-gar Halloween 2013: https://web.archive.org/web/2013/http://www.play-gar.com/halloween/
  - Double XP and double credits weekends. Double XP doubled the XP from kills, victories and damage ([STEAM-NEWS] 12 Jan 2015 and 11 Mar 2015).
  - Daily missions (refresh cost 300 credits; a "Punisher" mission is mentioned) ([STEAM-NEWS] 7 Aug 2014 and 26 Sep 2014).

### Announced but never confirmed shipped
- **PvE and "PvE arenas"** (late-2013 roadmap): https://web.archive.org/web/2013/http://play-gar.com/exciting-new-features-to-come-to-life-in-the-upcoming-first-season-of-guns-and-robots/
- **Territory Conquest:** ranked guild deathmatches in "open world arenas" (2013 and 2014 roadmaps).
- **Tournaments; "robot race"; "free for all"** (Aug 2014 roadmap, [STEAM-NEWS] 4 Aug 2014).
- **Co-op mode** (Indiegogo pitch, Apr 2016).
- [I] None of these appear in any later patch note, so they were probably never released.
- An early MMO-Play video description (Feb 2013) lists "race" as a mode. [I] This is probably taken from marketing, since no other source confirms it.

---

## 4. Maps (every arena found)

Eight combat arenas are confirmed, plus the testing ground. At Steam launch (Aug 2014) the developers said 6 maps were live out of 10 originally planned ([STEAM-NEWS] 4 Aug 2014).

| # | Arena | Released | Theme and layout character | Source |
|---|---|---|---|---|
| 1 | **High Noon** | Announced Jul 2012; the only map in the 2012 closed beta | Wild West frontier town: saloon, walkable rooftops, underground prospector mine shafts, a crashed UFO and an alien NPC. Verticality and secrets. Destructible objects such as pumpkins and dynamite crates. Described as "bigger" with many hiding and vantage spots, and the map players liked best. | [WIKI]; Den of Geek; MMOHuts video; GameWatcher ("Wild West map ... one of the best") |
| 2 | **Suburbia** (also called "Welcome to Suburbia"; robots are toy-sized, "like Toy Story") | Teaser Jan 2013 | Sunny suburban backyard and house at robot scale: neighbourhood pools, a treehouse with its own conveyor belt (snipers use it), a raft and tires that can be shot, a "big living room". Repair pickups present. | Den of Geek; MMOHuts video; play-gar Jan 2013 archive https://web.archive.org/web/2013/http://play-gar.com/2013/01/ |
| 2b | **"Laundry"** | Named in Spring and Jun 2013 notes | A trampoline was added "for better map balance" (Jun 2013), and it got an FPS optimization. [I] Probably a sub-area or internal name of Suburbia: it is never listed separately, and the "six maps" count at Steam launch only adds up if it is not a separate map. | play-gar notes 12 Jun 2013; play-gar "Devices" notes |
| 3 | **Abordage** (pirate arena) | 8 Apr 2013 | Two pirate ships: a big pirate vessel and a smaller ship, "Prey". Teams spawn on opposite ships. Large docks favour fast chassis. Few hiding places, so open and aggressive. | play-gar press release: https://web.archive.org/web/2014/http://play-gar.com/guns-and-robots-with-brand-new-map-welcomes-all-aboard/ ; Pirate Arena trailer https://www.youtube.com/watch?v=HxSwe4eVItM |
| 4 | **Siege** | 29 Aug 2013 | Medieval castle and a large surrounding area. Controlling the surrounding land is key. A maze of tunnels under the castle allows backdoor routes; there is a dungeon and "almost-true-to-life creatures". [I] An mmoatk article mentions "control points", but the official notes only describe territory control in general terms, not a capture-point mode. | play-gar notes 29 Aug 2013: https://web.archive.org/web/2013/http://www.play-gar.com/game-update-notes-29-august-2013/ |
| 5 | **Temple of the Dragon** ("Dragon Temple") | About 3 Apr 2014 | Ruined, lonely eastern temple. A hidden passage runs under the central building, several hidden exits, and a large open area suited to deploying devices. A fluffy temple-keeper NPC. Has an **energy wall** that Railgun shots could wrongly pass through (fixed Aug 2014). | MMOHuts news https://mmohuts.com/?p=76316 ; [STEAM-NEWS] 14 Aug 2014 |
| 6 | **Pompeii** | 26 Jun 2014 | Fire-breathing Colosseum in the ruined city under an erupting Vesuvius. Roman architecture, a complex tunnel network for escapes, and large open battle space for devices. | ModDB news (archived) https://web.archive.org/web/2016/https://www.moddb.com/games/guns-and-robots/news/guns-and-robots-new-arena-spotlight ; play-gar teaser https://play-gar.com/Guns-and-Robots-Official-Teaser-HD-The-new-Arena-Pompeii-_574.html |
| 7 | **Hellfire** | 14 Nov 2014 | Underground dungeon maze. Narrow corridors make it action-heavy, and there are many spots for planting devices. Lava pits, ruins and impassable scenery. Two central towers are the spawn points and lead into maze corridors and up/down platforms. | [STEAM-NEWS] 14 Nov 2014 |
| 8 | **Ghost Town** | 12 Mar 2015 | High Noon at night (night variant). | [STEAM-NEWS] 12 Mar 2015 |
| – | **Testing Ground / "BIG – Burn-In Garage"** (secret facility under the garage) | 2012 | Single-player test area: firing range with ammo and energy pickups in its corners, a water ditch to show the terrain penalty. Ammo used here is free. | [TUT-VID]; play-gar press releases; Den of Geek |

### General map traits
- **Small, very vertical maps.** A Steam reviewer said they "make use of the Y axes unlike any game I've seen". [C] [STEAM-STORE] review by "=NL=Praetoriax"
- **Destructible props** everywhere (boxes, pumpkins, dynamite crates, physics debris). The marketing line: arenas where players "literally blast their way through". [C] [STEAM-STORE]; MMOBomb video
- **Interactive traversal:** trampolines/jumpers, elevators, conveyor belts. These had device "non-deploy zones". [C] [STEAM-NEWS] 23 Oct 2014
- **Water** slows robots. [C] [TUT-VID]
- **Hazards:** lava pits (Hellfire). Whether lava deals damage is NOT FOUND.

---

## 5. In-match systems

### HUD (confirmed from the official tutorial, [TUT-VID])
- **Top-left:** a red bar for total robot durability (the sum of chassis, body, head and weapons) and a blue energy bar.
- **Per-module durability:** indicators below the energy bar for chassis, body and head.
- **Speed:** below the player portrait, a gauge showing top speed and current speed.
- **Weapon icons:** shown on the left and right edges of the screen, matching the mouse button that fires them. Each icon has:
  - a red durability bar (when it empties, the weapon detaches for the rest of the battle);
  - a vertical bar for ammo, which is yellow for bullets and missiles or blue for energy remaining (energy weapons).
- **Device indicators:** the arena GUI shows device icons and usages left ([STEAM-NEWS] 28 Aug 2014). A Camo-Cloak duration indicator was added Mar 2015.
- **Pre-battle warning:** if you lack device charges for a full battle, a warning appears on entry ([STEAM-NEWS] 26 Mar 2015).
- **Nameplates and icons over robots** existed ("Removed UI icons over the robot when invisibility is active", 28 Aug 2014; "enemy nameplates visibility" fix, 2017).
- **Kill info and chat:** colourized kill info and in-battle chat that stays visible longer ([STEAM-NEWS] 14 Aug 2014 and 29 Jan 2015).

### HUD items not found
- **Minimap:** there was no default minimap. The **Radar** device ("movement detection and Friend or Foe recognition on demand") and **Sky Spy** filled that role.
  - [C] play-gar Devices notes; Steam guide 1105439577.
  - The 2013 "mini map" was announced as the *first device*: https://web.archive.org/web/2014/http://play-gar.com/guns-and-robots-goes-tactical/
- **Floating damage numbers:** NOT FOUND. A beta reviewer found it "hard to gauge exactly how much damage you do" (MMOBomb video). [I] There were probably none.

### Damage model and kills
- **Per-part damage:** each part has its own hitbox and HP. Only body destruction kills. Splash damage hits all components, while direct-fire weapons hit only the part they strike.
  - [C] MMOReviews; Steam guide 304282203 ("Using splash deals damage to all components not just body").
- **Overheat:** there is no overheat system. Energy weapons drain the shared battery and conventional weapons use a finite ammo load that you buy per battle. [C] [GUIDE]; GameWatcher
- **Ammo types:** selectable per weapon in the Resupply screen (e.g. a pricier "spiky ball" ammo that raises DPS). [C] [GUIDE]; MMOHuts video
- **Assists:** NOT FOUND. The results screens show kills, damage, XP and accuracy. Credits are paid per point of damage, so assists are effectively rewarded through damage. [C] [GUIDE]
- **Friendly fire:** NOT FOUND. [I] Neither the tutorial nor any patch mentions it.
- **Railgun penetration:** it passes through obstacles; its damage was halved per obstacle from Mar 2015. [C] [STEAM-NEWS] 28 Aug 2014 and 26 Mar 2015

### Pickups on maps
- **Four categories:** Energy, Durability (repair), Ammo and Speed, each in several sizes (small, large, "huge resupply pack"). A "medium Shield" power-up is also seen.
- **Spawning:** pickup locations are fixed per map, but the type that spawns at each location is random.
- [C] [GUIDE] "Pick-ups"; [GP-WIKI] Pick-ups https://web.archive.org/web/2016/https://gar.gamepedia.com/Pick-ups ; MMOBomb and MMOHuts videos.
- Speed buffs now work for heavy robots ([STEAM-NEWS] 11 Sep 2014).
- Respawn time of pickups: NOT FOUND.

### Abilities: devices instead of skills
- **Devices replace skills.** There are no class skills or abilities. A reviewer explicitly wished for "a skill button" (MMOHuts video).
- **Two device slots,** on Q and E. Each device uses energy and has a cooldown.
- **Device charges** are consumable. They are earned in battle only (later also from crates and events) and cannot be bought in the shop. Devices also raise the robot's rank.
- **Known devices:** Radar, Gravity Mine (slows), Anti-Robot Mine (proximity explosive), EMP Mine (disables weapons), turrets (e.g. "Egg Punch Turret"), deployable shield wall, Camo-Cloak / Invisibility, Sky Spy. Mines are visible and can be shot.
  - [C] play-gar Devices notes; Steam guide 1105439577; [STEAM-NEWS].
- **Device upgrades:** up to level 3, and upgrading takes real time (3 days from level 2 to 3). [C] Steam guide 1105439577
- **Consumables** (equipped in Supply → Consumables; 120 credits plus 1 charge each):
  - "Roadside Assistance" restores chassis speed.
  - "Spare CPU" fixes head-loss control inversion.
  - "Nuclear shot" (exact effect uncertain).
  - [C] Steam guide 1105439577; [STEAM-NEWS] 15 Jan 2015; [PG-NEWS] 771; Steam guide 304282203.

---

## 6. Economy and progression

### Currencies
- **Credits** (soft currency; some later players call it "gold" or "coins") buy parts, ammo, repairs, device charges, consumables, extra garage slots, avatars and garages. [C] [GUIDE]; [STEAM-NEWS] 12 Jan 2015
- **Sparks** (premium currency) buy inventory slots, robot slots, upgrade components, crate "lockpicks/box cutters", paints, portraits and VIP. Sparks can be converted into credits.
  - [C] [STEAM-STORE] reviews; MMOReviews.
  - GameWatcher: 1 premium unit equals 50 credits.
- **Before Steam (2013), credits were sold directly for cash** in $5 to $100 packs (Den of Geek). Force Gaming (Feb 2013) says $5 bought 80,000 credits.
- **Free Sparks from Aug 2014:**
  - All daily missions and most achievements award Sparks; achievements were retroactive.
  - Every player received 100 Sparks.
  - Free inventory was raised to 20 slots, and 20→25 slots cost 10 Sparks.
  - [C] [STEAM-NEWS] 7 Aug 2014

### Credit income
- **Damage pays:** every point of damage dealt earns credits, and you don't have to kill or win. The guide advises damaging a superior enemy rather than running for a draw. [C] [GUIDE] "Earning Credits"
- **Kills and objectives** also pay credits. [C] [WIKI]
- **Reported amounts per match:**
  - Feb 2013 (Force Gaming video): 20–50 credits per match, under the pre-rebalance system.
  - 18 Feb 2013: a global balance patch "replaced the old credit system" (play-gar Feb 2013 archive: https://web.archive.org/web/2013/http://play-gar.com/2013/02/).
  - Mar 2013 (MMOHuts video): about 250–500 credits per round; 234 shown on one result screen.
  - About 2014 (Russian Steam guide, https://steamcommunity.com/sharedfiles/filedetails/?id=457582658): about 500 credits per match and 1,000 credits on level-up; a weapon part cost about 200.
  - MMOPH, Aug 2014: about 100 "coins" on reaching level 2.
- **Higher-rank robots earn bigger rewards** (May 2015). [C] play-gar 2015-05-08: https://web.archive.org/web/2015/https://play-gar.com/Game-Update-Information_780.html ; [STEAM-NEWS] 30 Apr 2015

### Repairs, ammo and durability
- **Damage persists between battles** until you repair. Each module has its own repair cost.
- **Auto Repair** runs only if you can afford the full repair; otherwise nothing is repaired.
- A destroyed body adds no extra damage to the other modules.
- [C] [GUIDE] "Repair".
- Den of Geek (Feb 2013) found repairs so costly that rebuilding was cheaper.
- **Ammo is bought per battle.** It has a per-weapon capacity slider and an ammo reserve that is drawn first.
  - Auto Resupply follows the same all-or-nothing rule. New robots must always be resupplied manually.
  - Ammo prices changed several times (Feb 2013, Aug 2013). Energy weapons need no ammo.
  - [C] [GUIDE]; play-gar notes.
- **Part durability:** permanent wear and part breakage are NOT FOUND. Durability is the in-battle HP, and the "damage" carries over until repaired.

### Levels, XP and robot rank
- **XP sources:** kills, victories and damage dealt. [C] [STEAM-NEWS] 12 Jan 2015
- **Level cap:** achievements run to level 80 ("Legend of the West"), with milestones at 7, 20, 35 and 55. [C] [GP-WIKI] Achievements
- **What levels unlock:**
  - In 2013 levelling gave no perks (Den of Geek).
  - From Season One (Jan 2014), item upgrades unlock at level caps: upgrade options "will be unlocked for different weapons or parts at a different level cap" ([PG-NEWS] Season One).
  - Double XP was pitched as helping you "unlock upgrades" ([STEAM-NEWS] 12 Jan 2015).
  - The exact unlock table is NOT FOUND.
- **Robot rank** (separate from player level) is computed from the robot's parts, upgrades, weapons and devices, and is used for matchmaking. Rank icons were shown on robots. [C] [STEAM-NEWS] 26 Mar 2015; [PG-NEWS] 774

### Upgrades and crafting
- **Tech Tree upgrades:** every item upgrades up to 10 times (0–10 levels). Upgrades consume upgrade components per category: head, weapon ("Armaments", green), device, body and chassis. Some upgrades take real time.
  - [C] [STEAM-NEWS] launch post; [STEAM-STORE] Starter Pack text; Steam guide 1105439577.
- **Blueprints:** NOT FOUND.
- **Crafting:** "craft" appears only in marketing copy. The module assembly from main and secondary parts is the game's "crafting".
- **Rent-a-Part** (Sep 2013): rent an item for a fraction of its price as a try-before-you-buy. A rent progress bar was added in 2014.
  - [C] play-gar 5 Sep 2013: https://web.archive.org/web/2013/http://play-gar.com/game-update-notes-05-september-2013/ ; [STEAM-NEWS] 7 Aug 2014
- **All batteries and engines became free** in Oct 2014. [C] [STEAM-NEWS] 2 Oct 2014

### Crates
- **Crates drop from winning matches.** You open them with lockpicks or keys; Sparks-bought tools are reliable.
- A reviewer says free lockpicks had only about a 0.1–5% chance, depending on crate level ([STEAM-STORE] review by "Weaboo Warrior").
- Keys give a higher chance at rare items (May 2015, [PG-NEWS] 780).
- VIP gives +5% crate-opening chance.

### Achievements
- **Achievements** give Sparks, items or portraits. Examples:
  - Accuracy: Deadeye 55%, Assassin 60%, Grim Reaper 65%.
  - Kill counts up to 1,200.
  - "Living Apokalypse": destroy all 5 enemies.
  - "Mobile Artillery": 5,000 damage in one game.
  - Wins up to 2,000.
  - Squad and friend achievements.
  - Oct 2014 objective achievements (see §3).
  - "Pacifist": win without firing.
  - "Last Stand", "Turret" and "Blind Fury": kills while your chassis or head is destroyed.
- [C] [GP-WIKI] Achievements; [STEAM-NEWS] 2 Oct 2014

### Daily rewards and missions
- **Login rewards** (Sep 2013): consecutive logins give escalating rewards. [C] play-gar 5 Sep 2013
- **Daily missions** award Sparks (Aug 2014); refreshing them costs 300 credits.

### Premium
- **VIP account** (Aug 2014): 2× XP and credits, +5% crate chance, and a third party slot. Sold as 7-day and one-month VIP in Steam packs. [C] [STEAM-NEWS] 14 Aug 2014 and 31 Mar 2015
- **Steam DLC packs:**
  - Starter (1,000 Sparks plus 150 upgrade components).
  - Veteran (exclusive head).
  - Terminator (unique body plus 7-day VIP).
  - Epic (8-part Gladiator set plus 1-month VIP).
  - [C] [STEAM-STORE]; [STEAM-NEWS] 31 Mar 2015
- **Sparks prices:** exact real-money prices are NOT FOUND. Anecdotes:
  - A paint cost 8,000 Sparks ("almost $100", Dec 2014 review).
  - The next 5 inventory slots at 40 slots cost "$4+".
  - [C] [STEAM-STORE] reviews.

---

## 7. Garage UX (step by step)

### Confirmed (from [GUIDE] and [TUT-VID] unless noted)
- **Garage hub.** You log in to the garage. A pre-built starter robot, **Rusty**, sits in one of **3 starting robot slots** ("assembly platforms", chosen with buttons at the bottom of the screen). More slots cost credits (originally) or Sparks (by 2014).
  - To free a slot, disassemble a robot: select its chassis and right-click.
  - [C] [GP-WIKI] Garage
- **Workbench (gear button at the top):** build modules here.
  1. Open the inventory with the left-side arrow. Category tabs filter parts (e.g. a wheel tab for chassis).
  2. Click a **main part** to see its stats (bottom-left window). Double-click to attach it to the cursor, drag it to the centre until a **blue hologram outline** appears, then click to place it.
  3. Repeat with the **secondary part**; its hologram shows where it attaches.
  4. Press **Save Module**. If you don't, the assembly is discarded.
  - The three module types:
    - **Chassis module** = chassis + engine.
    - **Body module** = body + at least 1 battery (some bodies take several batteries).
    - **Weapon module** = firing mechanism + barrel, matched by size class (light, medium or heavy; yellow dots on the icon).
  - The scroll wheel zooms the view and the middle mouse button rotates it.
  - From Aug 2013, modules could be swapped without destroying the whole robot ([PG-NEWS] 21 Aug 2013). Disassembly in the workbench was made easier in Sep 2014.
- **Robot assembly (robot-head button):** choose an empty platform.
  1. Place a chassis module.
  2. Drag a body module on top.
  3. Attach weapon modules (2, or up to 4 on some bodies; from Apr 2015, 4-slot bodies had to fill all slots).
  4. Attach a **head**, which is mandatory and a single piece.
  5. Add **accessories** (hats, glasses), which are cosmetic only.
  - Right-clicking a selected module removes it *and everything attached to it*.
  - A stats panel updates live as modules are added. You can enter battle with no weapons.
- **Supply:** a Repair panel, a Resupply panel (ammo type arrows, Max Load, cost, Buy), and later Devices and Consumables tabs.
- **Test:** the "Test" button sends you to the testing ground. Esc → Return to Garage.
- **Shop (cart button):** buy on the right and sell old parts on the left. Same filters as the inventory. Rent button from Sep 2013.
- **Customisation:**
  - Paint whole modules or individual parts from a colour palette, with a "revert tint to original colours" button.
  - Rename the robot by clicking the name above its damage bar.
  - Portraits and avatars for the profile.
  - Garage skins (Halloween, Christmas).
  - A **garage jukebox** with songs.
  - Mouse-rotate preview.
  - [C] [STEAM-NEWS] launch post, 28 Aug 2014, 11 Sep 2014, 23 Oct 2014, 11 Dec 2014; Steam guide 1105439577.
- **Inventory cap:** limited slots, and equipped parts count against it. This was the main monetisation complaint. [C] [STEAM-STORE] review

### Inferred
- [I] The "test drive" was the Testing Ground plus Rent-a-Part. No separate preview stage was found.

---

## 8. Feel

### Pace and time-to-kill (confirmed by players)
- **Pace depends heavily on build and gear.**
  - In early 2013, beta rocket launchers or laser stacks killed in about 2 hits (Force Gaming; MMOBomb).
  - Splash weapons (rocket launchers, a TNT-stick launcher) dominated clustered 5v5 fights.
  - Heavy "juggernaut" bots died to 2 volleys of 4× dynamite launchers (Steam review, Nov 2014).
  - New players' starter weapons felt like "peashooters"; a flamethrower at point blank did little for 10 s (review, Nov 2014).
  - Mismatched matches lasted "50 something seconds" (MMOHuts video).
  - Typical matches ran about 2–5 min, e.g. a 2:23 win.
  - [C] Videos above; [STEAM-STORE] reviews.
- **Metagame complaints:**
  - About 3 viable builds that everyone uses, e.g. 4× Fragunov, 4× Necrotron, 4× Railgun.
  - A guide calls 2-weapon light builds fast and good at objectives, and 4-weapon builds slow but double the damage.
  - "No matter what chassis you have, keep moving."
  - [C] [STEAM-STORE] review; Steam guides 305827873 and 1105439577.
- **Movement speed impressions:** light hovers and wheelers are "quick" and hard to hit, heavies are "so slow". Small maps meant that "there's no real use for recon" (MMOBomb). [C] videos and reviews

### Tone and art direction
- Bright, cartoon / cel-shaded 3D. One player said it "reminded me of Borderlands". Junkyard-built robots with chicken heads, hats and goofy glasses.
- Weapon and part names are puns: "Chewing Gun", "Barry Light", "Necrotron 3000", "Six Strings Samurai", "Wheelbarrow", "Quadrupal Pew Pews".
- Item descriptions are jokes. Seasonal silliness: pumpkins, zombie heads, a "Queen of Hearts".
- The developer's own pitch was "deadly, yet funny looking robots" and "humorous" arenas.
- Two reviewers compared it to Robot Wars / Twisted Metal and World of Tanks.
- [C] GameWatcher; MMOReviews; MMOPH video; MMOBomb video; [STEAM-STORE]; play-gar interview excerpt Mar 2013 (https://web.archive.org/web/2013/http://play-gar.com/2013/03/)

### Sound and music
- Den of Geek rated music and sound effects "top notch" (Music 7/10). MMOReviews gave sound 6/10.
- The garage has a jukebox with multiple songs (3 added Aug 2014), and music plays on the end-game platform.
- Specific musical genre: NOT FOUND. [I] The Western, pirate and rock references (e.g. the "Rock'n Roll" body) suggest a playful eclectic soundtrack. Listen to the videos.

### What players loved
- Deep build-your-own-robot customisation and painting.
- Blowing off individual parts: immobilising a chassis, inverting controls by killing the head.
- Clever, very vertical small maps.
- Destructible props.
- Quick matches.
- Humour.
- Guild teamwork.
- Some players found the microtransactions fair ("most generous F2P").
- [C] [STEAM-STORE] reviews; GameWatcher; MMOHuts

### What players hated
- Monetisation: inventory and robot-slot paywalls, crates, paint prices.
- Balance: splash and laser stacks, 4-weapon metas.
- Poor matchmaking: new players facing level 80s, stacked teams, bots.
- A tiny population (about 100–150 daily players by Nov 2014).
- Stiff aiming with fixed gun mounts.
- Random map and mode with no choice.
- Lag/warping players and hackers.
- Ammo conservation in a shooter.
- An overcomplicated two-part crafting of every part.
- [C] [STEAM-STORE] reviews (Steam: "Mixed", 729 positive / 354 negative as of Mar 2015); Den of Geek; GameWatcher; Steam forum threads

---

## 9. Timeline

| Date | Event | Source |
|---|---|---|
| Late 2011 | Concept from an internal contest at Masthead (Sofia, Bulgaria; makers of *Earthrise*) | [WIKI] |
| 17 Jul 2012 | Announced with teaser; High Noon the only map; release aimed at Dec 2012 | play-gar Jul 2012 archive https://web.archive.org/web/2013/http://play-gar.com/2012/07/ |
| 2 Oct 2012 | Garage / robot-assembly walkthrough trailer | play-gar Oct 2012 archive https://web.archive.org/web/2013/http://play-gar.com/2012/10/ |
| 16 Oct 2012 | Closed beta, by invitation | same; Game Informer (cited by [WIKI]) |
| 24 Jan 2013 | Open beta (no wipe); browser Unity web player plus standalone client | play-gar Jan 2013 archive |
| 29 Jan 2013 | Suburbia arena teaser | same |
| 18–26 Feb 2013 | Global balance patch: new credit system, new weapons, ammo prices, ranking system | play-gar Feb 2013 archive |
| 19 Mar 2013 | Tactical devices announced (mini-map/radar, shields, mines, turrets) | play-gar "Goes Tactical" |
| Spring 2013 | First devices shipped (Radar, Gravity/Anti-Robot/EMP mines; Q/E) | play-gar Devices notes |
| 8 Apr 2013 | Abordage (pirate ships) arena | play-gar release |
| 23 May 2013 | Leaderboard and leagues | play-gar release |
| 12–13 Jun 2013 | Capture the Batteries and Bomb Squad; Facebook integration | play-gar notes and release |
| Jul 2013 | Roadmap for matchmaking update and global rebalance | [WIKI] |
| 21 Aug 2013 | Friend list and 3-player Squads; modules swappable | play-gar notes |
| 29 Aug 2013 | Siege arena | play-gar notes |
| 5 Sep 2013 | Rent-a-Part and daily login rewards | play-gar notes |
| Oct–Nov 2013 | Halloween pumpkin event; "First Season" roadmap (guilds, PvE, Territory Conquest, upgrades, achievements); Steam Greenlight campaign | play-gar posts |
| 24 Jan 2014 | Season One begins: item upgrades (0–10 levels) | [PG-NEWS] Season One |
| ~3 Apr 2014 | Temple of the Dragon arena | MMOHuts news |
| 26 Jun 2014 | Pompeii arena | ModDB/play-gar |
| 4 Aug 2014 | **Steam release** (F2P); 6 maps; roadmap (Territory Conquest, tournaments, robot race, FFA); all-time peak 1,060 concurrent players on 5 Aug 2014 | [STEAM-NEWS]; SteamDB https://steamdb.info/app/293540/charts/ (via search snippet) |
| Aug 2014 | Free Sparks from missions and achievements; VIP; bots for ranks 5–7; robot renaming; paint revert; jukebox songs | [STEAM-NEWS] |
| Sep–Oct 2014 | Open Season event; matchmaking tweak; 20 new achievements; batteries and engines made free | [STEAM-NEWS] |
| 14 Nov 2014 | Hellfire arena; Zombiestein event (24–30 Nov) | [STEAM-NEWS] |
| 11 Dec 2014 | Ladder Season 3, league-based (Recruit to Master) | [STEAM-NEWS] |
| 12 Mar 2015 | Ghost Town (High Noon at night) | [STEAM-NEWS] |
| Mar–May 2015 | Russian and German localisation (German publisher Gamigo); robot-rank formula includes devices; Spare CPU consumable; reward scaling by robot rank | [STEAM-NEWS]; [PG-NEWS] |
| 23 Sep 2015 | Season 4 begins (last "season" found) | Steam forum dev post |
| 13 Apr 2016 | Indiegogo "Full Blast" crowdfunding (promised co-op, social features, maps; queue times a stated problem) | [STEAM-NEWS]; play-gar |
| 18 May 2017 | **Respawn** added; rebalance; optimisation; Chinese localisation | [STEAM-NEWS] |
| 25 May 2017 | Last patch: tighter rank matchmaking, longer respawn invulnerability | [STEAM-NEWS] |
| By Jan 2018 | Servers offline. Players report "they are closed" | Steam forum https://steamcommunity.com/app/293540/discussions/0/1692659135909132403/ |
| 2019 | Players claim the studio went bankrupt (unverified user claim); store page now says the game is no longer available on Steam | https://steamcommunity.com/app/293540/discussions/0/1651043958642974705/ ; https://store.steampowered.com/app/293540 |

- **Shutdown reason:**
  - [I] Low population and revenue, plus the studio's financial trouble.
  - Masthead had already shut *Earthrise* in March 2016 for lack of funding (Tom's Hardware snippet surfaced in search).
  - The 2016 Indiegogo appeal and the long silence point the same way.
  - No official shutdown announcement was found. **The exact shutdown date and official reason: NOT FOUND.**

---

## Best YouTube videos to watch

1. https://www.youtube.com/watch?v=aYz6vXq6H-8 — *MMOPH "Plant the Bomb!"* (5 Aug 2014, 9 min). Steam-launch build: warm-up while queuing, 5v5 Regulators vs Outlaws, CTB rules prompt, spectating after death, results and level-up. **Best for match flow.**
2. https://www.youtube.com/watch?v=AWQTbKLVetY — *Official in-game tutorial* (Jan 2013, 13.5 min). Exact garage/workbench UX, HUD explanation, testing ground, controls.
3. https://www.youtube.com/watch?v=6Pu1O_hkYCA — *MMOBomb First Look* (Dec 2012 closed beta, 19 min). Lobby with force-start, building, pickups, part destruction, TTK.
4. https://www.youtube.com/watch?v=bYiYzEBLmwU — *MMOHuts First Look* (Mar 2013, 13 min). Suburbia map, immobilising chassis, results screen with credits and accuracy, shop.
5. https://www.youtube.com/watch?v=dtDUWr7zKrY — *Throneful "Gameplay (PC HD)"* (7 Aug 2014, 9 min). Raw Steam-era gameplay, no commentary info.
6. https://www.youtube.com/watch?v=WccK8Z89M5A — *Force Gaming "The Basics"* (Feb 2013, 10 min). Critical commentary: credits per match, store prices, pay-to-win feel.
7. https://www.youtube.com/watch?v=JWRCRIckofE — *Ahto Vahter "Intro & First Battles"* (Jun 2017, 27 min). Late build, likely after the respawn update; tutorial and first matches.
8. Bonus trailers:
   - Pirate Arena: https://www.youtube.com/watch?v=HxSwe4eVItM
   - Season One teaser: https://www.youtube.com/watch?v=BKey2fLcVb4
   - Retrospection: https://www.youtube.com/watch?v=yqJfyFA7CzM
   - 2014 tutorial: https://www.youtube.com/watch?v=7BIad-Q1tpc

---

## Gaps (not found)
- **Controls:** turn model (tank vs strafe), whether the torso rotates independently, mouse sensitivity, the first-person zoom key, crosshair and spread behaviour, any lock-on.
- **Match flow:** pre-round countdown length.
- **Bomb Squad:** plant, defuse and fuse timers.
- **Capture the Batteries:** battery drop and return rules.
- **Combat rules:** friendly fire, assist rules, floating damage numbers.
- **Prices and progression:** exact Sparks prices, a full level-unlock table.
- **Maps:** whether lava or other hazards deal damage.
- **Shutdown:** official date and reason; Steam delisting date.
