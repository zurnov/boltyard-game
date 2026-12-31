# Scenery model credits and licences

Every model that ships in `public/models/` (and from there in `dist/models/`) is listed here and
in the machine-readable record `assets-src/credits.json`. `npm run build:assets` refuses to build
a model that has no entry in `credits.json`, an entry with a missing field, or a licence that is
not on the allow-list; `tests/assets.test.ts` checks the shipped manifest against both files.

**Allowed licences:** `CC0-1.0` (public domain dedication, checked on the source page at the
time of download) and `BOLTYARD-own` (made for this project). Anything that needs attribution,
forbids commercial use or forbids modification is not accepted.

## Adding a model

1. Put the source file in `assets-src/models/<id>.glb` (or `.gltf`). Name materials after the
   game surface they should become (`paint`, `plastic`, `metal`, `wood`, `rubber`, `glow`); a
   name ending in `*` marks the tintable part.
2. Add an entry under `models.<id>` in `credits.json`: `name`, `author`, `source` (page URL or
   script), `licence`, `fetched` (date checked), and a row in the table below.
3. Run `npm run build:assets`, then point a kind at it in
   `src/client/render/world/scenery/catalog.ts`.

## Models

| id | Name | Author | Source | Licence | Date |
| --- | --- | --- | --- | --- | --- |

None ship today. (The four self-made suburb models — mailbox, bin, hydrant, gnome — left with
the old suburb map; they are in git history.) No outside asset pack has been downloaded.

## Sounds

Every sound that ships in `public/audio/` is cut from a source file in `assets-src/audio/sources/<pack>/` by the recipe in
`assets-src/audio/sounds.json`; the machine-readable licence record is `assets-src/audio/credits.json` (one entry per pack folder).
`npm run build:audio` refuses to build when a source file has no record, a record lacks a field, its licence is not on the
allow-list above, or a source file is unused; `tests/audio.test.ts` checks the shipped manifest against the recipe and every
recipe source against `credits.json` and this file. Each licence
was checked on the source page on the date given (OpenGameArt shows the licence per submission; the Kenney packs also carry a
CC0 licence file). WAV originals are stored as lossless FLAC.

| Pack folder | Name | Author | Source | Licence | Date | Used for |
| --- | --- | --- | --- | --- | --- | --- |
| `kenney-scifi` | Sci-Fi Sounds | Kenney (kenney.nl) | https://opengameart.org/content/sci-fi-sounds | CC0-1.0 | 2026-11-12 | volley, zapper, sparkler, lancet, spritz, flameLoop, beamOn, whirr, hitMetal, ricochet, explosion, explosionSmall, explosionBig, engineHover, tar, devWall, jumpPad |
| `kenney-interface` | Interface Sounds | Kenney (kenney.nl) | https://opengameart.org/content/interface-sounds | CC0-1.0 | 2026-11-12 | hitTick, callout, pickupSpawn, countGo, objGood, objBad, objNeutral, killConfirm, toggleOn, toggleOff, warnTone, uiClick, uiConfirm, uiError |
| `kenney-digital` | 63 Digital sound effects (lasers, phasers, space etc.) | Kenney (kenney.nl) | https://opengameart.org/content/63-digital-sound-effects-lasers-phasers-space-etc | CC0-1.0 | 2026-11-12 | arc, arcJump, beamOff, ricochet, turretOn, devPing, devVeil, veilEnd, pickEnergy, pickSpeed, victory, defeat, draw, upgrade |
| `kenney-ui` | 51 UI sound effects (buttons, switches and clicks) | Kenney (kenney.nl) | https://opengameart.org/content/51-ui-sound-effects-buttons-switches-and-clicks | CC0-1.0 | 2026-11-12 | uiHover |
| `kenney-rpg` | 50 RPG sound effects | Kenney (kenney.nl) | https://opengameart.org/content/50-rpg-sound-effects | CC0-1.0 | 2026-11-12 | step, devMine |
| `rd-100` | 100 CC0 SFX | rubberduck | https://opengameart.org/content/100-cc0-sfx | CC0-1.0 | 2026-11-12 | needle, moduleBreak, devMine, devDeploy |
| `rd-metalwood` | 100 CC0 metal and wood SFX | rubberduck | https://opengameart.org/content/100-cc0-metal-and-wood-sfx | CC0-1.0 | 2026-11-12 | hitMe, slugHit |
| `rd-breaking` | 75 CC0 breaking / falling / hit sfx | rubberduck | https://opengameart.org/content/75-cc0-breaking-falling-hit-sfx | CC0-1.0 | 2026-11-12 | hitMe, hitWorld, moduleBreak, propBreak |
| `rd-bang` | 25 CC0 bang / firework SFX | rubberduck | https://opengameart.org/content/25-cc0-bang-firework-sfx | CC0-1.0 | 2026-11-12 | rivet, stitch, skipper, slag, fizz, haymaker, thumper, scatterpack, pal, clusterPop, bomblet |
| `rd-scifi50` | 50 CC0 Sci-Fi SFX | rubberduck | https://opengameart.org/content/50-cc0-sci-fi-sfx | CC0-1.0 | 2026-11-12 | needle, volley, explosionBig, mineArm, devDeploy, jumpPad, elevator, countBeep |
| `rd-loops` | 30 CC0 SFX loops | rubberduck | https://opengameart.org/content/30-cc0-sfx-loops | CC0-1.0 | 2026-11-12 | roll |
| `rd-rpg80` | 80 CC0 RPG SFX | rubberduck | https://opengameart.org/content/80-cc0-rpg-sfx | CC0-1.0 | 2026-11-12 | purchase |
| `tabasco-guns` | Gunshot Sounds | tabasco | https://opengameart.org/content/gunshot-sounds | CC0-1.0 | 2026-11-12 | rivet, stitch, hammer, churn, dartline, piercer, longshot, slugger, pepper, slag |
| `cannon` | Cannon fire / Cannon hit | thimras | https://opengameart.org/content/cannon-fire<br>https://opengameart.org/content/cannon-hit | CC0-1.0 | 2026-11-12 | haymaker, slugHit |
| `explosions4` | Explosions | ezduzziteh | https://opengameart.org/content/explosions-4 | CC0-1.0 | 2026-11-12 | explosionSmall |
| `mechexpl` | Mechanical Explosion | spring-spring | https://opengameart.org/content/mechanical-explosion | CC0-1.0 | 2026-11-12 | explosionBig |
| `carloops` | racing car engine sound loops | domasx2 | https://opengameart.org/content/racing-car-engine-sound-loops | CC0-1.0 | 2026-11-12 | engineWheels, engineTracks |
| `stomp` | Mech Stomp / Step Sound | hc | https://opengameart.org/content/mech-stomp-step-sound | CC0-1.0 | 2026-11-12 | step |
| `laserbeam` | Laser Beam | frosty ham | https://opengameart.org/content/laser-beam | CC0-1.0 | 2026-11-12 | beamLoop |
| `electricity` | Electricity Game Sound Pack | faxcorp | https://opengameart.org/content/electricity-game-sound-pack | CC0-1.0 | 2026-11-12 | arc, arcJump, drain |
| `catchfire` | Catching fire | themightyglider | https://opengameart.org/content/catching-fire | CC0-1.0 | 2026-11-12 | spritz, flameStart |
| `residue` | Residue-sfx | facadegaikan | https://opengameart.org/content/residue-sfx | CC0-1.0 | 2026-11-12 | pickRepair, pickAmmo, outOfAmmo |
