# UI reference screens: lobby, play menu, party and post-match

Research compiled 2026-11-15 for issue #28 (item 8), before the restyle of the Play, lobby and results screens.

**Legend**
- **[P]** = checked in a primary source: the studio's own post or patch notes, the platform holder's support page, or a game's official or long-standing community wiki. The link is given.
- **[S]** = only a secondary source (press coverage, a design critique, search snippets). Treat it as a lead, not a fact.

**Links only.** No screenshots are stored here. Other games' art is copyrighted, and the project rule is never to copy art. Open the links to look.

**The Game UI Database could not be used directly.** https://www.gameuidatabase.com/ answers automated fetches with HTTP 403 or a Cloudflare challenge. Its `robots.txt` also disallows AI agents, by name, from the whole site. So the entries below come from the other primary sources listed. A person can browse the database in a normal browser. These are its screen-type filters for this work, taken from its home page:

- Matchmaking Lobby: https://www.gameuidatabase.com/index.php?&scrn=181
- Session/Party Player List: https://www.gameuidatabase.com/index.php?&scrn=199
- Mode & Screen Select: https://www.gameuidatabase.com/index.php?&scrn=2
- Matchmaking Search: https://www.gameuidatabase.com/index.php?&scrn=186
- Server/Player Browser: https://www.gameuidatabase.com/index.php?&scrn=180
- Results Screen: https://www.gameuidatabase.com/index.php?&scrn=53
- Post-Game Menu: https://www.gameuidatabase.com/index.php?&scrn=48
- Team Summary: https://www.gameuidatabase.com/index.php?&scrn=62

Pages that also failed to fetch, so are marked [S] where used:

- Rocket League's official news pages (403).
- Inkipedia, the Splatoon wiki (403).
- Epic's Fortnite help pages (403).
- GameSpot's Overwatch post-match article (403).
- The Brawl Stars "Mystery at the Hub" patch notes (the page did not load).

---

## The ten screens

### 1. VALORANT: Lobby (party and play)
- **Screen type:** lobby / party
- **URL:** https://playvalorant.com/en-us/news/game-updates/preview-the-future-of-valorant-s-interface/ (Riot's own post on the Patch 5.08 redesign, with lobby screenshots) **[P]**
- **Learn:**
  - Riot "removed a lot of visual clutter" from the lobby. They "increased the screen's contrast, pushed color values, and simplified our shape language" to make the player card the focus and to "create a clearer call to action".
  - For BOLTYARD: the seats (player plus robot) are the hero of the lobby screen. One high-contrast primary button. Drop decoration that does not carry information.

### 2. VALORANT: End of game and MVP screens
- **Screen type:** post-match / results
- **URL:** same post as 1 (MVP and Faceoff screenshots) **[P]**
- **Learn:**
  - The MVP screen shows each team's MVP and team make-up, and is built for "continuity into the end of game screens".
  - On the Faceoff screen, "We removed the map so your banners could take up the screen."
  - For BOLTYARD: results open on one emotional beat (Victory / Defeat plus your team's best pilot), then the numbers. Use the same seat or card visuals in the lobby, loading and results, so a player recognises their team across all three.

### 3. Rocket League: Play menu as cards (2020, free-to-play launch)
- **Screen type:** play menu
- **URL:** https://www.rocketleague.com/news/rocket-league-patch-notes-september-update (official, 403 to fetch). Text checked on the dev-tracker mirror https://devtrackers.gg/rocket-league/p/799cd641-rocket-league-patch-notes-september-update **[P via mirror]**
- **Learn:**
  - Changes listed in the notes:
    - "Modes are now grouped into cards instead of tabs".
    - "Selecting a Playlist will now immediately search that playlist".
    - "Training is now accessible directly from the Play menu".
    - Exhibition and Private Match were folded into one "Custom Games" card.
  - For BOLTYARD: picking a tile on the Play panel *starts* the thing (queue or lobby). There is no second confirm step. Rarely used modes share one card.

### 4. Rocket League: Play menu with a separate "Play Offline" card (2023–24)
- **Screen type:** play menu
- **URL:** https://rocketleague.com/news/first-look-play-menu-changes-coming-to-rocket-league (official, 403 to fetch). Summary checked at https://comicbook.com/gaming/news/rocket-league-play-menu-overhaul-ps5-xbox-switch-pc **[S]**
- **Learn:**
  - Online cards (Casual, Competitive) come first. Exhibition, Season and Workshop maps moved into one "Play Offline" card.
  - For BOLTYARD: this is the layout to copy for "online is the default". Quick match is the big first tile. Practice vs bots and Test Yard sit together, smaller, as the offline group.

### 5. Team Fortress 2: Casual mode search and the map vote after a match
- **Screen type:** play menu and post-match
- **URL:** https://wiki.teamfortress.com/wiki/Casual_Mode (the official TF2 wiki, with a gallery of the map-selection screen and the "match ready" notice) **[P]**
- **Learn:**
  - Maps sit in "Core" and "Alternative" groups that the player filters. Search settings can be saved.
  - The matchmaking screens are "lightweight overlays that can be summoned and dismissed from anywhere within the game".
  - After a match the same players are kept together and vote on one of three maps. The vote dialog "can be minimized to view the top scoring players".
  - For BOLTYARD:
    - The Online panel can stay an overlay over the garage while the player is queued.
    - "Back to lobby / Queue again" on results should keep the room together.
    - A next-map vote is a cheap way to keep a room playing.

### 6. Splatoon 3: Lobby, room and "Ready!"
- **Screen type:** lobby / private room
- **URL:** https://www.nintendo.com/en-gb/Support/Nintendo-Switch/How-to-Start-a-Local-or-Online-Multiplayer-Game-Splatoon-3--2266111.html (Nintendo support, step by step) **[P]**. Screenshots of the lobby are on Inkipedia, https://splatoonwiki.org/wiki/Lobby **[S, 403 to fetch]**
- **Learn:**
  - Joinable friends' rooms are listed by the host's name and marked "Joinable". A PIN is only 3 digits.
  - In a private battle, the host assigns teams and confirms with "Looks Good!". Then every player presses "Ready!".
  - Online friends show up as "ghosts" you can Drop In on or Join.
  - For BOLTYARD:
    - Short room codes.
    - The host edits teams, everyone else just readies.
    - Friends who are online should show on the lobby or Play screen with a one-press Join.

### 7. Brawl Stars: Main lobby with one big Play button
- **Screen type:** play menu / home lobby
- **URL:** https://ixd.prattsi.org/2025/02/design-critique-brawl-stars/ (design critique) **[S]**. For the game's own changes, see Supercell's release notes index, https://supercell.com/en/games/brawlstars/blog/ **[P]**
- **Learn:**
  - The critique calls Play "big and bold in bright yellow", the one control nobody has to look for.
  - It also warns that event banners make the home screen "increasingly cluttered and complicated".
  - For BOLTYARD: the garage's PLAY button is the largest and brightest control on the screen, in the accent colour. Event and store promos stay smaller than Play and never sit between the player and it.

### 8. Brawl Stars: Battle end screen with "Play Again"
- **Screen type:** post-match
- **URL:** https://supercell.com/en/games/brawlstars/blog/game-updates/release-notes-november-2026/ **[P]**
- **Learn:**
  - "Play Again in Ranked is now available on the battle end screen". At high ranks it "becomes Queue Again".
  - Supercell also "reduced the chance of matchmaking failing after pressing 'Play Again'", because "we want to make sure you can keep playing together!".
  - For BOLTYARD: the main results action is "play again with the same people" (`net/postMatch.ts` already has Queue again / Back to lobby). The label changes with the situation, but its position and colour never do.

### 9. Deep Rock Galactic: Space Rig mission terminal and drop pod
- **Screen type:** lobby (in-world) and party ready-up
- **URL:** https://deeprockgalactic.wiki.gg/wiki/Space_Rig (community wiki, with "Mission Terminal" and "Drop Pod" screenshots) **[P]**
- **Learn:**
  - "Only the party host can use the terminal" to pick a mission.
  - The host standing in the pod starts the drop in 15 s. If the whole team is inside, it is 5 s.
  - Ready is shown by where players stand, not by a checkbox. A monitor shows the last mission's result.
  - For BOLTYARD:
    - Ready state should be readable at a glance from the seat itself (a big colour change, not a small tick).
    - "Everyone ready" should shorten a start countdown rather than need the host to press Start.

### 10. Fortnite: Party in the lobby and Squad Formation
- **Screen type:** party
- **URL:** https://dotesports.com/fortnite/news/how-to-make-a-large-party-in-fortnite-battle-royales-squad-formation-feature (coverage of Epic's Large Party Support, with Epic's images) **[S]**. Epic's own help page on party options, https://www.epicgames.com/help/c-202300000001636/c-5719350646299/a202300000011592 , returned 403.
- **Learn:**
  - The lobby shows the whole party standing together as characters. Larger parties are split into named squads in a "Squad Formation" tab, where you can "change the squad you are in or 'Sit out'".
  - A Party Joinability setting decides whether friends drop in freely or need an invite.
  - For BOLTYARD:
    - The garage's party strip shows each member's robot side by side, with the leader marked.
    - Moving between Red and Blue in the lobby is one action on the seat.
    - Party joinability (open to friends / invite only) belongs in the party panel.

---

## Rules for BOLTYARD's Play, lobby and results screens

1. **One primary action per screen.** Use `by-btn--primary` once:
   - Garage: PLAY.
   - Play panel: the default tile (Quick match when the server is up).
   - Lobby: Ready (players) or Start (host).
   - Results: Queue again / Back to lobby.

   Everything else is ghost or secondary.
2. **The primary action sits in the same place on every screen** (bottom right) and is reachable by Enter and the pad's confirm button without moving focus.
3. **Online first.** Online choices come first and largest. Offline choices (Practice vs bots, Test Yard) are grouped together, smaller, after them (Rocket League's "Play Offline" card). When the server is down, the online tile stays visible with its reason, greyed out, rather than vanishing.
4. **Picking starts the thing.** A Play tile joins the queue or opens the lobby straight away. There is no second confirm screen.
5. **Seats are the lobby's main content.**
   - Each seat shows the pilot's name, the robot picture, rank and ready state.
   - Empty seats and bot seats look clearly different from humans.
   - The host's controls (add bot, move, kick) sit on the seat they act on.
6. **Ready state uses the `--by-good` colour and fills the whole seat**, not a small tick. Not-ready is neutral, not red. Red stays for team Red and for errors.
7. **Team colours are fixed and only mean team.**
   - Red and Blue tokens are used for the team columns in the lobby, the tables in results, and the HUD, and for nothing else.
   - Your own seat or row gets an outline or "You" badge, not a third colour.
8. **Results open on one beat, then detail.** Victory / Defeat / Draw plus the team's best pilot first. Then the tables, rewards and missions.
9. **Keep groups together.** "Play again" keeps the party and, where the mode allows, the room. The label may change (Queue again / Back to lobby) but its position and colour do not.
10. **Friends are one press away.** Online friends and party invites show where the player picks how to play, with a single Join.
11. **Readability over decoration.**
    - High contrast for text over the 3D stage.
    - The display font only for titles and the primary button.
    - At most three text sizes per screen.
    - No promo or banner larger than the primary action.
12. **Overlays, not page changes.** Queue state and the lobby stay summonable over the garage (TF2), so a queued player can still edit their robot.
