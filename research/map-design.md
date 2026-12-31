# Multiplayer Map Design Research for BOLTYARD

Scope: principles only. No existing map's layout, names or art are to be copied. All numbers marked **(derived)** are my calculations for BOLTYARD, not source figures.

Source quality note: most primary material (GDC talks, Valve wiki pages, Level Design Book pages) is listed with its URL. Several sources were blocked to automated fetching (Valve "How to Develop a Map That Works", the Dust 2 creator interview on Fandom, TweakTown, UX Collective Halo article, Valve "Dimensions"). For those, only search-result snippets were available, and they are marked as such. The GDC talk by Garozzo and Snelling was located but not read.

---

## 1. Core principles of competitive team-shooter maps

### 1.1 Lanes, connectors and the "three lanes" structure

- Valve's own map guidance says to design **two or three routes** from the attacking spawn to each objective and to avoid going beyond three. Dust 2 (four routes) is named as the notable exception. Plan from the attacker's point of view, then map the defender's needs onto the same layout. Source: Valve Developer Wiki, "Creating a Classic Counter-Strike Map" (https://developer.valvesoftware.com/wiki/Creating_a_Classic_Counter-Strike_Map). Known only from a search snippet and the CS2 variant of the page.
- The Level Design Book's PvP guidance is consistent: **3 to 4 chokepoints across the map, one per lane**, and no single position should be able to cover all of them. Source: Level Design Book, "Map balance" (https://book.leveldesignbook.com/process/combat/balance).
- Connectors let attackers switch lanes without walking back to spawn. The guidance is to start with **one connector between two main paths** and not to put connectors through the chokepoints themselves; some main paths may have no connector. Source: the World of Level Design CS:GO layout tutorial (https://worldofleveldesign.com/categories/csgo-tutorials/csgo-how-to-design-gameplay-map-layouts.php).
- Mid, as a connector, is the main contested point on Dust 2-style maps. Community guides consistently call mid control the decisive factor, and note that a lane-to-lane connector makes rotation cheaper for whoever holds it. Source: Boostroom, "Dust2 Guide (CS2): Best Positions, Defaults, and Mid Control" (https://boostroom.com/blog/dust2-guide-cs2-best-positions-defaults-and-mid-control). These are community sources, so treat the claims as directional.
- Respawn's Titanfall 2 team described simplifying its multiplayer into a "window pane" of **lanes**, with defined left, middle and right paths, to make maps readable. Sources: Twinfinite (https://twinfinite.net/news/titanfall-2-has-slower-paced-multiplayer/) and a Game Developer report on the same interview (https://gamedeveloper.com/design/-i-titanfall-i-dev-speaks-to-the-value-of-slower-simpler-multiplayer). Only a short quoted excerpt was available, so this is secondary.

### 1.2 Chokepoints versus open areas

- Chokepoints are where teams contest most fights, so they drive most duels. Adding more entrances to an objective overwhelms defenders and makes each player's choices matter less. Source: Game Developer, "Analyzing Level Layouts to Improve Level Design in Competitive FPS" (https://www.gamedeveloper.com/design/analyzing-level-layouts-to-improve-level-design-in-competitive-fps). The same article notes that on Dust 2 each objective can be reached in only two ways from each side.
- The Level Design Book describes territory as bounded by chokepoints that can be defended to deny land to an enemy. Control in PvP is fluid: pushing and denying shift it constantly. Source: Level Design Book, "Map balance" (https://book.leveldesignbook.com/process/combat/balance).
- Each area should be evaluated on three things: **utility** (why a player goes there), **cost** (time, resources or exposure to reach and hold it), and **information** (what the player must track to use it). Source: same page.
- The Level Design Book warns against "a perfectly useful, easily reached, obvious area", because players treat it as the dominant route. Source: same page.
- Open areas are where long-range weapons get used, but open terrain without cover makes whoever holds the high point dominant. The Battlefield 2042 forum feedback is an example from a different game. Source: EA forums thread on verticality (https://forums.ea.com/discussions/battlefield-2042-general-discussion-en/map-design-issues-that-are-still-present---verticality-and-how-it-can-be-bad/7145426). Community opinion, not a design source.

### 1.3 Rotations and timings

- The Dignitas CT/T article identifies three main factors that lean a map toward one side: **rotation time** (how long to move between objectives), **number of angles** (defensive positions an attacker has to clear), and **number of entries** into an objective. Its example: on Train, a CT reaches a shared angle about five seconds before a T. Source: Dignitas, "What Makes a Map CT Sided" (https://dignitas.gg/articles/what-makes-a-map-ct-sided-the-factors-that-define-map-design).
- Balancing timings: measure how long each team takes to reach its chokepoint and objective, and adjust the layout until arrival times are roughly equal. Defenders can arrive a couple of seconds early to set up. Source: World of Level Design CS:GO layout tutorial (https://worldofleveldesign.com/categories/csgo-tutorials/csgo-how-to-design-gameplay-map-layouts.php).
- Rotation paths between lanes should differ in length and safety, so each side has trade-offs. Source: Level Design Book, "Map balance" (https://book.leveldesignbook.com/process/combat/balance).
- Long, risky routes can leave a team exposed and create audible give-aways. Source: same.

### 1.4 Spawn safety

- The sources I could read did not cover spawn placement in detail. The Valve wiki on the Hostage scenario gives hard limits (maximum 10 spawns per team), but no safety rules. Source: Valve Developer Wiki, "Counter-Strike/Level Design/Hostage Scenario" (https://developer.valvesoftware.com/wiki/Counter-Strike/Level_Design/Hostage_Scenario) (search snippet only).
- **Gap:** spawn safety needs a targeted search before we design spawns.

### 1.5 Flank routes

- Flanking is central to pushes, and a failed flank often loses the round quickly. Source: Wargaming wiki and community guides for World of Tanks (https://wiki.wargaming.net/en/Maps). The official wiki says flanking routes and natural cover are decisive. Official, but brief.
- Overwatch Eichenwalde's principal designer, Dave Adams, said the team wanted to experiment with verticality and open areas. Attackers press through tight chokepoints and uphill climbs while defenders snipe from high ground. Source: Kotaku (https://kotaku.com/an-in-depth-look-at-overwatchs-eichenwalde-map-1797348568) (search snippet).
- Community critique of Overwatch's Hanamura and Blizzard World (a single hard choke with few flanks) reflects a common failure mode. Sources: Blizzard forum (https://us.forums.blizzard.com/en/overwatch/t/fixing-overwatch-maps-with-pictures-hanamura/647094), Sportskeeda (https://sportskeeda.com/esports/overwatch-2-community-disappointed-blizzard-world-s-broken-design). Community, not official.

### 1.6 Readable landmarks

- A landmark is a unique, memorable shape, mass or location. It only works if it helps navigation; decorative scenery does not count. Source: Level Design Book, "Composition" (https://book.leveldesignbook.com/process/blockout/massing/composition).
- Hierarchy comes from contrast in height, density or spread, orientation and shape. Hierarchy is relative: a tall object reads as special only among shorter ones. Source: same.
- Halo 2's Backwash cut and changed some areas because long sightlines were hard on the Xbox hardware. That is a technical constraint, but it shows that long sightlines are a cost as well as a benefit. Source: Halopedia, "Backwash (Level)" (https://www.halopedia.org/Backwash_(Level)) (search snippet).

### 1.7 Risk and reward positions; "every strong position has a counter"

- The Level Design Book's balance principles say to balance the time and risk of a route against its reward, and to make alternate routes or trick jumps optional, not required. Source: Level Design Book, "Map balance" (https://book.leveldesignbook.com/process/combat/balance).
- Avoid "camping spots with no weaknesses." Check whether a defender can be flanked, whether all enemy sightlines fall within one defender's view, how far apart cover pieces are, and whether the defender has height advantage. Source: same page.
- This is the strongest published version of "every strong position has a counter" that I found. It is a checklist, not a formal rule.

### 1.8 Sightline lengths and how they are broken

- Mix short and long sightlines. Long sightlines suit sniping or suppression; short ones suit close combat. Vary the length of sightlines by area, and offer several sightlines to the same landmark from different vantage points. Source: Level Design Book, "Map balance" (https://book.leveldesignbook.com/process/combat/balance).
- Players use sightlines only when they seem relevant to their goals. A sightline may be ignored, and seeing something does not mean the player processes it. Competitive players learn sightlines by study; a CS:GO de_cache example shows that strategic sightlines are not obvious on first glance. Source: Level Design Book, "Composition" (https://book.leveldesignbook.com/process/blockout/massing/composition) and its talks list (https://book.leveldesignbook.com/appendix/resources/talks).
- Sightlines are broken by **cover**, **geometry that blocks the view** (walls, a moving or rotating structure) and **distance**. Ascension in Halo 2 used a rotating structure to block sightlines temporarily. Source: Halopedia, "Ascension (level)" (https://www.halopedia.org/Ascension_(level)) (search snippet).
- Dust 2's double doors were built to limit sightlines between two areas. The creator reportedly did not want a wide view across them. Source: a Dust 2 analysis summary (https://www.fandom.com/articles/counter-strike-dust-2) (search snippet only, the page was blocked).

### 1.9 Cover density: why too much clutter is bad

- For PvP, err toward **too little cover**, because the game mode usually gives players ways to build their own cover. Source: Level Design Book, "Map balance" (https://book.leveldesignbook.com/process/combat/balance).
- Avoid repetitive, waist-high, boxy "cover boxes." Use varied shapes and slopes instead. Source: same.
- Cover depends on game mechanics. Thin walls can be soft cover where bullets penetrate. Source: same.
- Cluttered maps lose readability. The Level Design Book says players may not process sightlines they do not expect, so a clutter-heavy map hides the information players need. Source: Level Design Book, "Composition" (https://book.leveldesignbook.com/process/blockout/massing/composition).

### 1.10 Negative space

- The Level Design Book treats open, empty space as meaningful: an open path that offers a view into another space is a sightline, and an empty approach is a vista. Source: Level Design Book, "Composition" (https://book.leveldesignbook.com/process/blockout/massing/composition).
- Vista-plus-approach design (a deep overview of the next area, before a complicated arena) helps players plan. Source: same.
- The Well-Played article on Battlefield 2042 describes "connective space" between clusters as open ground for traversal, and says clusters need an open area around them for movement. Source: Well-Played, "Battlefield 2042" (https://www.well-played.com.au/?p=414008).

---

## 2. Verticality

### 2.1 Tunnels, underpasses, overpasses, catwalks and multi-floor buildings

- **Tunnels** and **underpasses** give cover and surprise: they are often narrow and create a single chokepoint on a lane. The CS:GO layout tutorial suggests a narrow point such as a tunnel or doorway, a fight-forcing choke on each main path. Source: World of Level Design (https://worldofleveldesign.com/categories/csgo-tutorials/csgo-how-to-design-gameplay-map-layouts.php).
- **Catwalks** and **high routes** link lanes and give a view down to mid. The Dust 2 analyses describe catwalk control as the decisive mid route; see the Boostroom source above.
- **Multi-floor** buildings give several sightlines to the same room. The Level Design Book says to offer several sightlines to the same landmark from different vantage points. Source: Level Design Book, "Map balance" (https://book.leveldesignbook.com/process/combat/balance).
- Vertical design in Titanfall 2 was described as "swiss cheese": verticality broken into interconnected floors so ground traffic has many options. Source: Shacknews interview with director Steve Fukuda (https://www.shacknews.com/article/96446/titanfall-2-game-director-on-a-slower-paced-multiplayer) (search snippet only).

### 2.2 Height advantage and its counters

- Check whether a defender has height advantage as part of the cover audit. Source: Level Design Book, "Map balance" (https://book.leveldesignbook.com/process/combat/balance).
- The Battlefield 2042 forum feedback says a single highest point can give one side an outsized advantage. This is player opinion. Source: EA forums (https://forums.ea.com/discussions/battlefield-2042-general-discussion-en/map-design-issues-that-are-still-present---verticality-and-how-it-can-be-bad/7145426).
- Counters to height: lower cover on the high point so it is not a full defensive position; more than one approach to the high point; flanks from ground level; and smoke or obstruction (in our case, a deployable or a destructible blocker, if the game has one). The Overwatch Eichenwalde account (Kotaku, above) shows the attack-uphill-versus-defend-high pattern as an intended tension.

### 2.3 How many height levels

- None of the sources I could read gave a definitive number. The Level Design Book's composition page recommends hierarchy through height contrast, not a fixed number of floors. Source: Level Design Book, "Composition" (https://book.leveldesignbook.com/process/blockout/massing/composition).
- Practical guidance from the sources: **two or three distinct levels** (ground, one elevated route, one high point) make a readable map. More levels increase the number of sightlines that must be checked. **(derived from the composition principles above, not a source figure)**

### 2.4 Drop-downs as one-way routes

- Drop-downs are usually one-way because the return route is slower. That makes them a risk-and-reward route: the reward is a fast rotation or a surprise angle, the cost is returning the long way. This is consistent with the Level Design Book's guidance on time and risk. Source: Level Design Book, "Map balance" (https://book.leveldesignbook.com/process/combat/balance).
- Team Fortress 2's mapping metrics give a useful reference: drops up to about 256 units are free, drops of 320 units add a small penalty, and 512 is rare because it limits player options. Source: Level Design Book, "Metrics" (https://book.leveldesignbook.com/process/blockout/metrics). These are game-specific units and do not transfer directly to BOLTYARD.

---

## 3. Symmetric vs asymmetric layouts

### 3.1 Mirror vs rotational vs asymmetric

- The Level Design Book describes the three approaches:
  - **Bilateral (mirror) symmetry**: the most common approach. Duplicate one half, flip or rotate it, join the seams. Art must differentiate the two sides. Source: Level Design Book, "Map balance" (https://book.leveldesignbook.com/process/combat/balance).
  - **Radial symmetry**: duplicate and rotate a section, mainly for more than two teams. Source: same.
  - **Asymmetric balance**: more realistic, but very difficult and time-consuming. Source: same.
- The Valve wiki's Quick Map Ideas Guide names balance between the two teams as the top priority and notes that Counter-Strike maps are generally non-symmetrical, which must be taken into account. Source: Valve Developer Wiki, "Quick Map Ideas Guide" (https://developer.valvesoftware.com/wiki/Quick_Map_Ideas_Guide) (search snippet only).

### 3.2 How to avoid the "mirrored" feel

- Art must differentiate the two sides, per the Level Design Book. Source: Level Design Book, "Map balance" (https://book.leveldesignbook.com/process/combat/balance).
- Make landmarks and their names differ, even when the geometry matches. Use different landmark shapes, heights and lighting on each side. This follows the Level Design Book's "hierarchy is relative" principle. Source: Level Design Book, "Composition" (https://book.leveldesignbook.com/process/blockout/massing/composition).
- Rotational symmetry (a 180° turn instead of a flip) keeps the spawn-to-objective geometry comparable without the reflection being obvious. This is a common practice in modern competitive maps, but I did not find a primary source describing it; treat it as an approach to test.

### 3.3 Measuring balance

- Target a **team win rate near 50%**, playtested across several sessions with different groups. Source: Level Design Book, "Map balance" (https://book.leveldesignbook.com/process/combat/balance).
- Players are often right about the effect of a problem but wrong about its cause. Confirm the cause before changing the design. Data can confirm perceptions but does not prescribe a fix. Source: same.
- Path length and travel-time parity: measure how long each side takes to reach each chokepoint, and adjust until arrival times are roughly equal. Source: World of Level Design (https://worldofleveldesign.com/categories/csgo-tutorials/csgo-how-to-design-gameplay-map-layouts.php).
- Tuning rule: when something does not work and the fix is unclear, make it **more** powerful rather than weaker, so players use it and give feedback. On the first pass, double or halve the value, because small changes are often imperceptible. Source: Level Design Book, "Map balance" (https://book.leveldesignbook.com/process/combat/balance).

---

## 4. Large maps for vehicle, mech and long-range combat

### 4.1 Map sizes and open fields

- MechWarrior Online's early beta reviewers said most maps were wide open with terrain features, and that size was the biggest problem: "you can almost see your opponents from opposite sides of the map." Source: Sound & Vision review (https://www.soundandvision.com/content/review-mechwarrior-online-beta) (search snippet). Developers later added urban and smaller maps and noted that each type needs different tactics and roles. Source: PC Gamer MWO coverage (https://pcgamer.com/mechwarrior-online-team-reveals-its-map-making-process-and-devotion-to-detail) (search snippet).
- Battlefield 2042's maps are the franchise's largest, with 128 players. The team changed its approach to avoid chaotic fights. Source: Well-Played, "Battlefield 2042" (https://www.well-played.com.au/?p=414008).

### 4.2 Combining open fields with close-quarters zones

- The Battlefield 2042 article describes **clusters**: objectives and props grouped into concentrated areas (a village or a stadium) to give fights a clear focal point. Open areas between clusters are for traversal. Source: Well-Played (https://www.well-played.com.au/?p=414008).
- The same article describes **sectors**: a team must control every objective in a sector to capture it, so control is at the sector level. Source: same.
- Conquest is framed as several smaller battles within one large one, with designers aiming to alternate intense clashes with quieter moments and lulls between fights. Source: same.
- Halo Infinite's Deadlock, a Big Team Battle map, is built around long and mid-range engagement areas with several vehicle play opportunities. Source: UX Collective, "Halo Infinite multiplayer level design series: Deadlock" (https://uxdesign.cc/halo-infinite-multiplayer-level-design-series-deadlock-bedcceaf6f16) (search snippet only, page blocked). A Dexerto summary adds caves for flanking and huge sniper sightlines (https://www.dexerto.com/gaming/all-halo-infinite-maps-launch-multiplayer-maps-confirmed-1668994).

### 4.3 Long sightlines: control and cost

- PC Gamer's Halo Infinite coverage says that powerful vehicles and extremely open layouts can leave players at the mercy of whichever team controls the sniper or the tank. It says denser maps, power weapons and grapple hooks make vehicles less dominant. Source: PC Gamer (https://www.pcgamer.com/au/halo-infinites-big-team-battles-are-perfect-carnage) (search snippet).
- A Halo 4 guide notes that controlling a central structure gives sight over, and access to, all other regions. Source: Gamer Guides, "Multiplayer maps and tactics" (https://www.gamerguides.com/halo4/multiplayer/walkthrough/multiplayer-maps-and-tactics) (search snippet).
- The Level Design Book's Halo 1 study ("Chill Out") frames sightlines as the way players hold ground and establish map control in a multiplayer arena. Source: Level Design Book, "Chill Out" study (https://book.leveldesignbook.com/studies/mp/chill-out) (reached via a proxy domain; treat as a secondary copy).
- Long sightlines were a technical problem for Halo 2's hardware and led to cuts in Backwash. Source: Halopedia (https://www.halopedia.org/Backwash_(Level)) (search snippet).

### 4.4 Lanes and avoiding empty walking time

- Balance the time and risk of a route against its reward; long, empty routes are the "empty walking" failure mode. Source: Level Design Book, "Map balance" (https://book.leveldesignbook.com/process/combat/balance).
- Wargaming's official wiki says staging areas are often separated by a wide open field, which suits artillery and defensive play. This is a useful model for a big-map "staging zone" between two bases. Source: Wargaming wiki, "Maps" (https://wiki.wargaming.net/en/Maps) (search snippet).
- Titanfall 2 moved away from open-sightline designs and toward vertical traversal, which reduces time spent crossing open ground. Source: Medium essay on Titanfall 2 (https://medium.com/@jackpbenjamin18/titanfall-2-dimensions-of-mobility-the-creation-of-the-movement-shooter-ee03c028eecd) (search snippet). Secondary.

### 4.5 Time to first contact

- I did not find a published "time to first contact" figure for any competitive map. The CS sources give timing parity and a couple-of-seconds early advantage for defenders (World of Level Design). The Dignitas article gives a five-second advantage on Train (Dignitas). **Gap:** no primary time-to-contact numbers were found.

---

## 5. Concrete numbers, scaled to BOLTYARD

Source numbers (as cited) are on the left. BOLTYARD equivalents are **derived** on the right, using a 1.8 m wide, up to 3.2 m tall robot and speeds of 6 to 12 m/s.

### 5.1 Lane and passage widths

| Source fact | Source value | BOLTYARD (derived) |
|---|---|---|
| Hallway at least 2x player width (Level Design Book, Unity reference: 1.0 m player, 2.0 m hallway) | 2x | Min 3.6 m for a single robot; 6 to 8 m for main lanes where two robots pass or fight |
| Door narrower than hallway (Level Design Book) | Unity door 1.25 m for 1.0 m player | Door roughly 2.3 m wide for one robot (derived) |
| Source engine player 32 units wide, hallway 64 units, door 56 units (Level Design Book Metrics table, Quake/Source row) | Hallway 2.0x, door 1.75x player width | Same ratios: hallway 3.6 m, door 3.2 m (derived) |

Note: door height must clear the tallest robot (3.2 m) plus margin, so **at least 3.5 m** **(derived)**. Unity's 2.5 m door height would block the tallest robots.

### 5.2 Ramps and climbs

- The maximum climb is 35°. Rise over run is tan(35°) ≈ 0.70, so a 1 m rise needs about 1.43 m of run, and a 3 m rise needs about 4.3 m **(derived)**. Add margin: design ramps 20% longer than the minimum so robots with slower tracks or legs can make it at speed.
- The Level Design Book says stairs should have a landing every 12 to 16 steps, because long runs feel monumental; the same logic applies to long ramps, with flat rest segments **(derived)**. Source: Level Design Book, "Metrics" (https://book.leveldesignbook.com/process/blockout/metrics).

### 5.3 Sightline and engagement distances

- BOLTYARD fights reach about 120 m. Team Fortress 2's pacing metrics give close range up to 256 units, medium up to 1024 units, and rocket and sniper range about 2048 units (Level Design Book, Metrics). Ratios: close range is 12.5% of max, medium is 50% of max. Applied to 120 m: **close range up to about 15 m; medium up to about 60 m; long range to 120 m** **(derived)**.
- Put at least one long-sightline lane per map that crosses at least 80 m, and break it with cover or a geometric blocker in the middle third. This applies the Level Design Book's guidance to mix short and long sightlines. Source: Level Design Book, "Map balance" (https://book.leveldesignbook.com/process/combat/balance).

### 5.4 Time and travel

- At 8 m/s average, 100 m takes 12.5 s; 120 m takes 15 s; at 12 m/s, the same 120 m takes 10 s **(derived)**.
- Target spawn-to-contact parity within **about 2 seconds** between teams, following the defender-head-start guidance in the CS layout tutorial (https://worldofleveldesign.com/categories/csgo-tutorials/csgo-how-to-design-gameplay-map-layouts.php) **(derived target)**.
- The Dignitas five-second Train example is a bad balance (about 5 s) for a CT/T pair. **(derived: use 2 s or less for an even map)**.

### 5.5 Heights and cover

- Source engine walkable platforms are 64 to 128 units and walls 128 to 256 units (Level Design Book, Metrics, TF2 values). In a 72-unit-tall player reference, that is about 0.9 to 1.8 times player height for a walkable platform and 1.8 to 3.6 times for a wall. Scaled to our 3.2 m robots: **cover that hides the hull but not the turret should be about 1.5 to 2.0 m tall; full-body cover about 3.2 m or more** **(derived)**.
- Drops: keep intentional one-way drops to about one robot height (3.2 m) or less, so the return route is not trivially cheap **(derived from the TF2 drop penalty; not a robot-specific rule)**.

### 5.6 Source unit conflict

Valve's Dimensions page was blocked. Search snippets give conflicting conversions for Source units. One says 16 units per foot. Another gives a 32-unit player width as about 60 cm, and a third as about 81 cm. **Do not convert Source units to metres. Use ratios, as in 5.1 and 5.5.**

---

## 6. Checklist for a BOLTYARD map

1. Start with a paper sketch and greybox of big simple blocks before any detail (Valve wiki: "start on paper").
2. Plan 2 or 3 main lanes per objective. Use 3 or 4 chokepoints, one per lane.
3. No single position covers all chokepoints.
4. Chokepoints are 4 to 6 m wide, so only one or two robots pass at once; main lanes are 6 to 8 m (derived).
5. Add one connector between two main lanes, not through a chokepoint.
6. Measure spawn-to-objective travel time for each team; keep the difference at about 2 s or less.
7. Make rotation routes differ in length and safety.
8. Include at least one long-sightline lane of 80 m or more, broken in the middle third.
9. Include short-range pockets of 15 m or less for close-quarters fights.
10. Put long sightlines to landmarks from at least two vantage points.
11. Use landmarks that are unique in shape, height or colour and that help navigation.
12. Keep cover low or sparse on PvP lanes (hull-cover at 1.5 to 2.0 m, full cover at 3.2 m or more).
13. Vary cover shapes and slopes; no repeated waist-high boxes.
14. Each high point has a flank and a ground-level approach.
15. Each strong position has a visible weakness: a flank, a sightline check or a cover gap.
16. Make alternative routes optional, with a trade-off in time or risk.
17. Every intentional one-way drop has a clear reward and a costly return.
18. Ramps respect the 35° climb limit, with about 20% margin and flat rests on long runs.
19. Doors and tunnels are at least 3.5 m tall and at least 3.2 m wide (derived).
20. Build a mirror or rotational layout, then differentiate the two sides with art and landmarks.
21. Playtest for 50% win rate per side, across several groups.
22. Confirm causes before changing the layout; tune by making things more powerful first.
23. Plan the big-map staging area as a wide open field between bases, with exits to lanes.
24. Make open fields serve a purpose: each one should contain an objective, a route or a sightline.

---

## 7. Common failure modes

- **Too many routes.** Adding entrances overwhelms defenders and makes choices matter less. Source: Game Developer (https://www.gamedeveloper.com/design/analyzing-level-layouts-to-improve-level-design-in-competitive-fps).
- **One obvious dominant area.** Players treat it as the best route. Source: Level Design Book, "Map balance" (https://book.leveldesignbook.com/process/combat/balance).
- **Clutter.** Too much cover in a PvP map removes readability and lets players build their own cover anyway. Source: Level Design Book, "Map balance" (https://book.leveldesignbook.com/process/combat/balance).
- **Repeated cover boxes.** Waist-high, boxy and uniform. Source: same.
- **One hard choke with no flanks.** The Overwatch Hanamura and Blizzard World critiques (community, see section 1.5).
- **Single high point giving one side an advantage.** Source: EA forums (community).
- **Open maps where whoever holds the high ground or sniper position controls the game.** Source: PC Gamer on Halo Infinite (search snippet).
- **Empty walking time** on long routes. Source: Level Design Book, "Map balance" (https://book.leveldesignbook.com/process/combat/balance).
- **Mirrored feel** from unchanged art and landmarks on both sides. Source: same.
- **Sightlines the player never processes.** Players do not use sightlines they do not expect. Source: Level Design Book, "Composition" (https://book.leveldesignbook.com/process/blockout/massing/composition).
- **Long sightlines beyond what the hardware or the player can read.** Halo 2 Backwash. Source: Halopedia (https://www.halopedia.org/Backwash_(Level)).
- **Balance by feel rather than by measurement.** Source: Level Design Book, "Map balance" (https://book.leveldesignbook.com/process/combat/balance).

---

## 8. Sources to read next (priority order)

1. Garozzo and Snelling, "Community Level Design for Competitive CS:GO" (GDC Vault: https://gdcvault.com/play/1021868/Community-Level-Design-for-Competitive; YouTube: https://www.youtube.com/watch?v=ocqmuBq4Ts4). Primary source for sightlines, readability and chokepoints. Not yet read.
2. Valve Developer Wiki, "How to Develop a Map That Works" (https://developer.valvesoftware.com/wiki/How_to_Develop_a_Map_That_Works). Blocked to fetch; retry from a browser.
3. Valve Developer Wiki, "Dimensions" (https://developer.valvesoftware.com/wiki/Dimensions_(Half-Life_2_and_Counter-Strike:_Source)). Blocked; needed to resolve unit conflicts.
4. Dust 2 creator interview on Fandom (https://www.fandom.com/articles/counter-strike-dust-2). Blocked to fetch.
5. Respawn's GDC 2018 talk on Titanfall action blocks (80.lv coverage: https://80.lv/articles/gdc18-designing-titanfall-levels-with-action-blocks). Not read.
6. Mapcore, "Effect and Cause: Titanfall 2 Level Breakdown" (https://www.mapcore.org/articles/development/effect-and-cause-titanfall-2-level-breakdown-r96/). Not read.
7. Level Design Book "Halo 2" or "Chill Out" studies (https://book.leveldesignbook.com/studies/mp/chill-out). Read via proxy.
8. Battlefield talks on GDC Vault (search for DICE Conquest map design). Not found in this pass.

---

## 9. Summary of gaps

- No primary source gave CS lane widths, chokepoint widths or sightline lengths in metres. All BOLTYARD equivalents in section 5 are derived.
- No primary source gave "time to first contact" for a competitive map.
- Spawn safety rules are thin in the sources I could read.
- The Valve unit conversion conflicts (section 5.6).
- The Garozzo GDC talk and the Dust 2 creator interview are the highest-value unread sources.
