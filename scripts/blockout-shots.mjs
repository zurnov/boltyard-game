// Blockout review shots (Stage 12): fixed overview cameras (canvas only), the battle camera
// with the robot inside a hallway, a room, a tunnel, under a balcony and on the upper floor
// (cutaway check, an enemy placed in view), and a live battle frame.
// Usage: node scripts/blockout-shots.mjs [--map=foundry2] [--size=1920x1080] [--quality=medium]
//        [--only=views,inside,battle] [--url=http://…]   → shots/blockout/<map>/<size>/*.png
// Starts (and closes) its own Vite server unless --url is given.
// Camera tables are per map (VIEWS / INSIDE below); a map without tables is refused.
import { chromium } from 'playwright-core';
import { mkdirSync, writeFileSync } from 'node:fs';

const args = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, '').split('=')));
const map = args.map ?? 'foundry2';
const [W, H] = (args.size ?? '1920x1080').split('x').map(Number);
const quality = args.quality ?? 'medium';
const only = new Set((args.only ?? 'views,inside,battle').split(','));

// Overview cameras: [camera position, look-at point]. +z is north, red base on -x.
const VIEWS = {
  foundry2: {
    'overview-sw': [[-150, 140, -150], [0, -2, 0]],
    'overview-ne': [[150, 140, 150], [0, -2, 0]],
    // from red's gatehouse (Ladle house) roof over the Pour yard
    'pour-yard': [[-45, 11, 0], [10, 1, 0]],
    // the crucible from the south connector (second look pass): the hold point's beam stands 6 m
    // north of its centre, between the twin flues; and the north row's reachable-roof candidate
    'crucible-south': [[0, 6, -21], [0, 16, 6]],
    // the yard's own heights (issue #94): the casting floor (-3.5) from the north-west, the pour
    // stage (+3.5) beyond the crucible; and the stage and its wings from the south-east
    'casting-floor': [[-34, 18, 30], [2, -3, 4]],
    'pour-stage': [[16, 26, -30], [-4, 2, -10]],
    // crane bay: the gantry (x ±4) and the twin ramps (x -12..-4 / 4..12, z 39..58)
    'crane-bay': [[24, 20, 32], [0, 3, 54]],
    // south lane: from above the rim street at the west end, looking east along the cut
    'cut-east': [[-76, 14, -42], [-20, -6, -62]],
    // the slag pit with the island and its bridge from the north rim
    'slag-pit': [[-22, 18, -34], [2, -6, -60]],
    // the slag pit's two ramps, each in a notch cut into the rim: west (up to the rim street) …
    'notch-west': [[2, 14, -52], [-26, -3, -44]],
    // … and east (up to the dock, south of the underpass)
    'notch-east': [[8, 14, -54], [32, -3, -68]],
    // the outline: the south-west corner cut at 45 degrees and red's south lobe …
    'outline-sw': [[-56, 34, -24], [-88, 0, -58]],
    // … the south-east corner and the strip behind the warehouse …
    'outline-se': [[58, 34, -26], [90, 0, -58]],
    // … and the north-east with the crane bay's closed north end and the tower at the alley mouth
    'outline-ne': [[-6, 30, 30], [40, 4, 62]],
    // blue's loading dock over the underpass, from above the slag pit (west mouth) …
    'dock-west': [[8, 12, -44], [40, -4, -59]],
    // … and from the east, down the underpass ramp
    'dock-east': [[90, 14, -42], [50, -5, -59]],
  },
  wrenfield2: {
    'overview-sw': [[-150, 140, -150], [0, -2, 0]],
    'overview-ne': [[150, 140, 150], [0, -2, 0]],
    // High Street from red's gate, looking east to the footbridge and the bend
    'high-street': [[-80, 14, -26], [10, 2, -26]],
    // the bend: the square, the post office and the clock tower, from above the bandstand
    square: [[0, 22, -6], [36, 0, -34]],
    // the houses from above the street: Terrace, Wren & Anchor, school
    houses: [[-40, 30, -10], [-30, 2, -58]],
    // the Mill reach (culvert, red side) and Church lane from the mill yard
    'mill-reach': [[-70, 14, 12], [-20, -6, -7]],
    // Wrenfield's own heights (issue #94): the green, a bank at +3.5, from above the bandstand
    // (Church lane climbs to it from the left); and the weirs at -3.5 at the culvert's heads, from
    // over the street (red's from High Street, blue's from its street south of the outfall)
    'green-bank': [[-2, 16, 4], [-34, 2, 6]],
    'weir-west': [[-30, 10, -22], [-58, -4, -6]],
    'weir-east': [[44, 12, 4], [60, -4, 26]],
    // the bandstand and the footbridge from the square
    bandstand: [[30, 16, -36], [5, 6, -10]],
    // blue's street: the market hall, the garage, the outfall
    'blue-street': [[40, 18, -24], [66, 2, 6]],
    // the Brook reach and the outfall from above the plinth
    'brook-reach': [[10, 18, 10], [40, -6, 22]],
    // the coachworks, the coach yard and the garage from the south-west
    'blue-houses': [[20, 30, -60], [58, 2, -40]],
  },
  gulch2: {
    'overview-sw': [[-150, 140, -150], [0, -4, 0]],
    'overview-ne': [[150, 140, 150], [0, -4, 0]],
    // the Ford: from above blue's Wash ramp, looking west under the Rock arch to Mule cut
    ford: [[36, 12, 54], [-12, -4, 52]],
    // the Rail bridge from red's bank (south-west), looking north-east across it
    'rail-bridge': [[-40, 14, -22], [6, 0, 2]],
    // the Trestle between the Freight shed and the Water-tower house, from above the South reach
    trestle: [[8, 20, -24], [8, 4, -62]],
    // the riverbed: from over the Bridge pool north toward the arch, and south toward the trestle
    'riverbed-north': [[-6, 8, 6], [-8, -4, 50]],
    'riverbed-south': [[4, 8, -6], [10, -2, -60]],
    // the two towns from above their back roads
    'west-town': [[-100, 60, -10], [-40, 0, 4]],
    'east-town': [[100, 60, 10], [40, 0, -4]],
    // red's south street at eye height: the Scale house (red's reachable roof), the Gang house's false front and stack
    'red-street': [[-24, 9, -44], [-56, 7, -30]],
    // blue's boiler hall roof (blue's reachable roof) from above the Engine-house roof
    'boiler-hall': [[30, 17, 4], [54, 10, -16]],
    // the reachable roofs from the lanes they overlook: red's from the gate street by the South-reach
    // ramp, blue's from the rail street east of the bridge
    'roof-red-from-lane': [[-22, 5, -36], [-48, 8, -28]],
    'roof-blue-from-lane': [[22, 5, 6], [52, 8, -14]],
    // the ways up: red's pad in the back-road alley (from the rail approach, looking south),
    // blue's pad in the alley by the Pump shed (from Pipeline road, looking north)
    'roof-red-way-up': [[-50, 12, 2], [-56, 2, -26]],
    'roof-blue-way-up': [[70, 12, -44], [60, 3, -24]],
    // the canyon rim from the riverbed, looking north-west over Mule cut and the headframe
    'rim-north': [[-6, 4, 30], [-50, 14, 66]],
  },
  drydock2: {
    'overview-sw': [[-150, 140, -150], [0, -2, 0]],
    'overview-ne': [[150, 140, 150], [0, -2, 0]],
    // the loading apron (-3.5, issue #94) under the crane bridge, from the north-west over the berth
    'loading-apron': [[-30, 16, 50], [0, -3, 28]],
    // north berth from above red's end: the Hull road and the Gallery road under the bridge
    berth: [[-70, 16, 30], [20, 2, 34]],
    // the crane bridge crossing the hull: the Saddle (crane cab) from above the berth
    saddle: [[22, 20, 30], [0, 6, 0]],
    // the Hatch well and the bridge foot, from above the yard
    hatch: [[-24, 18, -46], [0, -3, -20]],
    // south yard maze (diagonal rows) from above blue's end
    yard: [[60, 30, -40], [-20, 0, -40]],
    // red's long diagonal cut and the south gallery with its ramps
    'cut-sw': [[-20, 26, -20], [-50, 0, -55]],
    // the Fuel farm pushing into the yard, a tank on its edge
    farm: [[24, 20, -26], [56, 2, -52]],
    // north-west corner cut, red's gallery ramp and the Customs house roof
    'cut-nw': [[-30, 28, 20], [-66, 4, 50]],
    // Customs house (red) from the courtyard
    customs: [[-48, 14, -6], [-72, 3, 23]],
    // Fuel depot (blue): pump room and tanks
    depot: [[46, 16, -20], [70, 3, -42]],
    // north gallery and the control rooms, from above the berth
    gallery: [[-10, 18, 30], [-32, 7, 63]],
    // red's trench ramp down into the keel tunnel
    'trench-west': [[-66, 12, 0], [-36, -5, 0]],

    // the ship's deck (reachable roof): both halves from above the bow, the forecastle in front
    'ship-deck': [[46, 26, 26], [-6, 9, 0]],
    // the bow deck seen from the Hull road it overlooks (blue's half, under the waist bulwark)
    'deck-from-road': [[8, 2.5, 30], [22, 11, 6]],
    // the stern deck seen from the Hull alley / yard it overlooks (red's half)
    'deck-from-alley': [[-12, 3.5, -34], [-18, 11, 0]],
    // the way up: blue's Hull alley pad and its arc onto the bow deck
    'way-up': [[28, 4, -38], [34, 7, -14]],
  },
  frostworks2: {
    'overview-sw': [[-150, 140, -150], [0, -4, 0]],
    'overview-ne': [[150, 140, 150], [0, -4, 0]],
    // the Pit from above the west rim, the Conveyor crossing it, the Crusher house behind
    pit: [[-46, 16, -20], [10, -6, 8]],
    // the Crusher house and the Ice shelf from above the pit
    'crusher-house': [[10, 18, -10], [6, 3, 36]],
    // the Hopper, the arcade and the ore sheds from above the north-east of the pit
    'hopper-arcade': [[30, 20, 10], [10, 2, -40]],
    // the Conveyor end-on from above the Hopper
    conveyor: [[0, 16, -48], [0, 4, 20]],
    // the Spoil portal and the south band from the south-west
    'spoil-portal': [[-72, 28, -40], [-40, -4, -64]],
    // the north-west crag (an eight-sided prism) where the rim road bends round it, from the pit's north-west
    'nw-crag': [[-28, 14, 18], [-55, 3, 41]],
    // the Pond portal and the Settling ponds from the east
    'pond-portal': [[88, 28, -4], [64, -4, -40]],
    // roofs robots drive on: the ore shed roof (red) from over the shed alley and the south band it overlooks
    'ore-roof': [[42, 16, -68], [14, 8, -47]],
    // its way up: the Ore pad on the Hopper's back corner, from above the Hopper's ramp
    'ore-roof-way': [[-22, 18, -60], [14, 8, -47]],
    // the machine shed roof (blue) from the pit's east half, which it overlooks
    'shed-roof': [[14, 2, -2], [50, 7, -12]],
    // its way up: the Shed pad in the Settling-ponds opening, under the pipe bridge, from over the arcade
    'shed-pad': [[36, 13, -8], [48, 1, -31]],
    // the map's own heights (issue #94): red's bench (-3.5) and its ways down from over the pit's
    // south-west, blue's bench from over the pit's north-east, the spoil terrace (+3.5) from the east
    'bench-west': [[-22, 14, -30], [-44, -4, -10]],
    'bench-east': [[22, 14, 22], [42, -4, 4]],
    'spoil-terrace': [[62, 16, -50], [32, 2, -63]],
  },
  // Terrain Lab (issue #90, the terrain renderer's test map; src/shared/maps/terrainlab.ts)
  terrainlab: {
    'overview-sw': [[-90, 60, -80], [0, 0, 0]],
    'overview-ne': [[90, 60, 80], [0, 0, 0]],
    // the mesa's 40° cliffs (rock, banded) from the south-east
    mesa: [[18, 10, -16], [0, 3, 0]],
    // the hollow with the mud draped over its bottom
    hollow: [[-20, 10, -16], [-38, -2, -2]],
    // the 32° bank under the north shelf, and the deck on the shelf
    bank: [[-6, 12, 2], [-16, 6, 30]],
  },
  // the Gulch on sculpted terrain (issue #91; src/shared/maps/gulch3.ts, a dev map)
  gulch3: {
    'overview-sw': [[-150, 140, -150], [0, -4, 0]],
    'overview-ne': [[150, 140, 150], [0, -4, 0]],
    // the Ford: from above blue's Wash, looking west under the Rock arch toward Mule cut
    ford: [[36, 12, 54], [-12, -4, 52]],
    // the Rail bridge on its rock abutments, from red's bank (south-west)
    'rail-bridge': [[-40, 14, -22], [6, -2, 2]],
    // the Trestle over the South gorge (45° cliffs), from above the pool's south end
    trestle: [[8, 20, -22], [8, 0, -62]],
    // the riverbed: from the north bend toward the arch, and from the pool's south end into the gorge
    'riverbed-north': [[-2, 2, 14], [-8, -5, 50]],
    'riverbed-south': [[4, 2, -14], [9, -4, -60]],
    // the North reach's 32° banks and red's Mule cut, from over the east bank
    'banks-north': [[12, 8, 30], [-26, -3, 36]],
    // red's pool cut from over the pool
    'pool-cut-red': [[6, 6, -26], [-24, -2, -18]],
    // blue's gorge cut between the Engine house and the Water-tower house, from over the gorge
    'gorge-cut-blue': [[-4, 8, -30], [34, -2, -32]],
    // the two towns from above their back roads
    'west-town': [[-100, 60, -10], [-40, 0, 4]],
    'east-town': [[100, 60, 10], [40, 0, -4]],
  },
};
// me / enemy ground points, facing (deg: 0 = +z, 90 = +x), camera pitch.
const INSIDE = {
  // Terrain Lab: ground points on the terrain (heights read off its baked terrain), robots tilting on slopes
  terrainlab: {
    // on the hill's 20° east side, facing up it, an enemy on the plateau
    'hill-slope': { me: [14, 4.6, -28], yaw: -90, pitch: -0.12, other: [2, 6.05, -28] },
    // across the hill's west side (the chassis rolls)
    'hill-side': { me: [-12, 5.3, -28], yaw: 0, pitch: -0.15, other: [-6, 6.05, -20] },
    // the rim of the hollow, an enemy in the mud
    hollow: { me: [-24, 0.3, -2], yaw: -90, pitch: -0.3, other: [-36, -2.95, -2] },
    // below the bank, the shelf deck above
    'below-bank': { me: [-10, 0.3, 12], yaw: 0, pitch: 0.05, other: [-12, 9.05, 32] },
  },
  foundry2: {
    // Casting Hall ground floor, under the deck, north of the west-door screen
    'hall-floor': { me: [-66, 0, 66], yaw: 90, pitch: -0.15, other: [-53, 0, 68] },
    // Pattern shop ground floor, north of the inner wall, looking at the lift corner
    'shop-floor': { me: [45, 0, 40], yaw: 90, pitch: -0.15, other: [59, 0, 41] },
    // Ladle passage (red gatehouse), looking out into the Pour yard
    'ladle-passage': { me: [-47, 0, 2], yaw: 90, pitch: -0.12, other: [-30, 0, 2] },
    // under the gantry, between the twin ramps
    'under-gantry': { me: [0, 0, 37], yaw: 0, pitch: -0.12, other: [0, 0, 54] },
    // on the gantry deck
    'on-gantry': { me: [0, 7, 36], yaw: 0, pitch: -0.2, other: [0, 7, 56] },
    // Ladle roof, looking over the yard (enemy down in the yard)
    'ladle-roof': { me: [-45, 7, -8], yaw: 90, pitch: -0.3, other: [-12, 0, -12] },
    'shop-deck-from-ramp': { me: [71, 7, 40.5], yaw: -90, pitch: -0.35, other: [48, 7, 34] },
    'hall-deck-from-bridge': { me: [-46, 7, 44], yaw: 0, pitch: -0.35, other: [-56, 7, 66] },
    // open cut at -7, looking east (pump house ahead)
    'cut-east': { me: [-56, -7, -62], yaw: 90, pitch: -0.12, other: [-30, -7, -62] },
    // in the cut under the pump house
    'under-pump-house': { me: [-40, -7, -62], yaw: 90, pitch: -0.12, other: [-28, -7, -61] },
    // slag pit floor, north-east of the island (where the east ramp stood), looking at the island
    'slag-island': { me: [11, -7, -47], yaw: -130, pitch: -0.15, other: [-1, 0, -59] },
    // slag pit floor beside the west notch (where the west ramp stood), camera over the pit
    'slag-notch-west': { me: [-9, -7, -46], yaw: -90, pitch: -0.15, other: [-28, -4, -44] },
    // halfway down the west notch ramp, looking into the pit
    'notch-ramp-west': { me: [-23, -3, -44], yaw: 90, pitch: -0.15, other: [0, -7, -50] },
    // halfway down the east notch ramp, looking into the pit
    'notch-ramp-east': { me: [31, -3, -68], yaw: -90, pitch: -0.15, other: [10, -7, -62] },
    // slag pit floor west of the island, looking east at it (camera behind, over the open cut)
    'slag-island-west': { me: [-11, -7, -67], yaw: 90, pitch: -0.15, other: [-1, 0, -60] },
    // underpass at -7, under the dock
    underpass: { me: [24, -7, -59], yaw: 90, pitch: -0.12, other: [42, -7, -59] },
    // halfway down the cut ramp (x -72..-54, top at the west end), looking down it
    'cut-ramp': { me: [-63, -3, -62], yaw: 90, pitch: -0.15, other: [-50, -7, -62] },
    // on the dock, right above the underpass
    'on-dock': { me: [28, 0, -59], yaw: 90, pitch: -0.2, other: [42, 0, -57] },
  },
  wrenfield2: {
    // the Terrace: west room (front door), east room (lift), roof
    'terrace-west': { me: [-68, 0, -60], yaw: 0, pitch: -0.15, other: [-68, 0, -44] },
    'terrace-east': { me: [-55, 0, -46], yaw: 180, pitch: -0.15, other: [-56, 0, -68] },
    'terrace-roof': { me: [-70, 7, -66], yaw: 90, pitch: -0.25, other: [-54, 7, -44] },
    // the Wren & Anchor: west room (bar), east room, roof
    'pub-west': { me: [-32, 0, -44], yaw: 180, pitch: -0.15, other: [-33, 0, -66] },
    'pub-east': { me: [-20, 0, -46], yaw: 180, pitch: -0.15, other: [-20, 0, -68] },
    'pub-roof': { me: [-34, 7, -60], yaw: 45, pitch: -0.25, other: [-18, 7, -42] },
    // the school: through the west door, the east hall, the front room, the roof terrace
    'school-west': { me: [-2, 0, -64], yaw: 90, pitch: -0.15, other: [14, 0, -60] },
    'school-hall': { me: [12, 0, -46], yaw: 180, pitch: -0.15, other: [13, 0, -68] },
    'school-front': { me: [4, 0, -38], yaw: 90, pitch: -0.15, other: [14, 0, -44] },
    'school-roof': { me: [8, 7, -40], yaw: 0, pitch: -0.25, other: [7, 7, -24] },
    // the coachworks: ground floor, roof
    'coach-floor': { me: [44, 0, -58], yaw: 90, pitch: -0.15, other: [60, 0, -54] },
    'coach-roof': { me: [46, 7, -58], yaw: 90, pitch: -0.25, other: [60, 7, -42] },
    // the garage: ground floor, roof
    'garage-floor': { me: [72, 0, -20], yaw: -90, pitch: -0.15, other: [58, 0, -20] },
    'garage-roof': { me: [70, 7, -32], yaw: 0, pitch: -0.25, other: [62, 7, -18] },
    // the yards between the houses
    'cobb-lane': { me: [-86, 0, -58], yaw: 90, pitch: -0.15, other: [-70, 0, -64] },
    'brewers-yard': { me: [-43, 0, -42], yaw: 180, pitch: -0.15, other: [-43, 0, -60] },
    'yard-2': { me: [-10, 0, -44], yaw: 180, pitch: -0.15, other: [-10, 0, -66] },
    'school-yard': { me: [29, 0, -52], yaw: 180, pitch: -0.15, other: [28, 0, -68] },
    'coach-yard': { me: [46, 0, -44], yaw: 90, pitch: -0.15, other: [62, 0, -40] },
    // the culvert: open (Mill reach), under Church lane, the sluice chamber, the Brook reach, the bend
    'mill-reach': { me: [-56, -7, -7], yaw: 90, pitch: -0.12, other: [-40, -7, -7] },
    'church-underpass': { me: [-38, -7, -7], yaw: 90, pitch: -0.12, other: [-20, -7, -7] },
    'sluice-chamber': { me: [-3, -7, -4], yaw: 90, pitch: -0.12, other: [5, -7, -16] },
    'brook-reach': { me: [30, -7, -14], yaw: 0, pitch: -0.12, other: [30, -7, 6] },
    'outfall-bend': { me: [30, -7, 8], yaw: 30, pitch: -0.12, other: [48, -7, 24] },
    // the footbridge: under it and on it; the bandstand
    'under-bridge': { me: [-6, 0, -26], yaw: 90, pitch: -0.12, other: [16, 0, -30] },
    'on-bridge': { me: [7, 7, -33], yaw: 0, pitch: -0.2, other: [7, 7, -12] },
    bandstand: { me: [-2, 7, 8], yaw: 150, pitch: -0.25, other: [7, 7, -24] },
  },
  gulch2: {
    // under the Rock arch, in the Ford, looking west toward Mule cut
    'under-arch': { me: [4, -7, 54], yaw: -90, pitch: -0.12, other: [-16, -7, 54] },
    // halfway down Mule cut (red's ford ramp along the bank, descending north)
    'mule-cut': { me: [-28, -3, 35], yaw: 0, pitch: -0.15, other: [-12, -7, 52] },
    // halfway down the Wash ramp (blue, descending west under the arch)
    'wash-ramp': { me: [15, -3, 54], yaw: -90, pitch: -0.15, other: [-8, -7, 54] },
    // in the north reach beside the west wall, looking north at the arch
    'bed-wall-north': { me: [-19, -7, 40], yaw: 0, pitch: -0.12, other: [-10, -7, 58] },
    // under the Rail bridge, west of the pier, looking north
    'under-bridge': { me: [-4, -7, -2], yaw: 0, pitch: -0.12, other: [2, -7, 14] },
    // under the bridge east side, beside the pier, looking north
    'under-bridge-east': { me: [6, -7, -6], yaw: 0, pitch: -0.12, other: [6, -7, 12] },
    // halfway down red's Bridge-pool ramp (descending east)
    'pool-ramp-red': { me: [-23, -3, -15], yaw: 90, pitch: -0.15, other: [0, -7, -16] },
    // on the Rail bridge deck between the boxcars
    'on-bridge': { me: [-12, 0, -5], yaw: 90, pitch: -0.15, other: [10, 0, 5] },
    // the South reach under the Trestle, looking south
    'under-trestle': { me: [16, -7, -50], yaw: 180, pitch: -0.12, other: [8, -7, -64] },
    // the South reach beside the west wall, looking south
    'south-reach-wall': { me: [-3, -7, -46], yaw: 180, pitch: -0.12, other: [10, -7, -64] },
    // up blue's South-reach ramp (ascending east; the known ramp-between-camera case)
    'south-ramp-blue': { me: [31, -3, -31], yaw: 90, pitch: -0.15, other: [48, 0, -36] },
    // on the Trestle
    'on-trestle': { me: [-2, 7, -61], yaw: 90, pitch: -0.2, other: [18, 7, -61] },
    // Freight shed ground floor, in from the west door
    'shed-floor': { me: [-36, 0, -60], yaw: 90, pitch: -0.15, other: [-16, 0, -58] },
    // Water-tower house ground floor, in from the east door
    'house-floor': { me: [48, 0, -62], yaw: -90, pitch: -0.15, other: [28, 0, -60] },
    // Freight shed ground floor from its east end, looking west along the crane
    'shed-crane': { me: [-11, 0, -62], yaw: -90, pitch: -0.08, other: [-24, 0, -66] },
    // Freight shed roof, just off the ramp
    'shed-roof': { me: [-36, 7, -66], yaw: 90, pitch: -0.25, other: [-12, 7, -60] },
    // Water-tower house roof, just off the ramp
    'house-roof': { me: [50, 7, -44], yaw: -90, pitch: -0.25, other: [28, 7, -52] },
    // red's Coal tipple deck, behind its corner cover, looking over the bridge approach
    'tipple-deck': { me: [-34, 7, 12], yaw: 135, pitch: -0.25, other: [-6, 0, -4] },
    // blue's Engine-house roof, behind its corner cover, looking over the bridge approach
    'engine-roof': { me: [36, 7, -14], yaw: -45, pitch: -0.25, other: [10, 0, 4] },
    // at a marked drop point on blue's rim (beside the pool south of the bridge), kerbs either side
    'drop-point': { me: [20, 0, -16], yaw: -90, pitch: -0.2, other: [0, -7, -14] },
    // on red's Scale-house roof: behind the ridge on the home slope by the chimney, looking east over the gate street
    'on-roof-red': { me: [-50, 8, -30], yaw: 90, pitch: -0.2, other: [-30, 0, -36] },
    // on red's roof just after the pad landing, facing the way the pad throws you (east, the ridge and the chimney ahead)
    'on-roof-red-landing': { me: [-51, 7.9, -26], yaw: 90, pitch: -0.15, other: [-30, 0, -30] },
    // on blue's boiler-hall roof: behind the ridge on the home slope, looking west over the rail street and the bridge
    'on-roof-blue': { me: [55, 8, -12], yaw: -90, pitch: -0.2, other: [30, 0, 4] },
    // on blue's roof just after the pad landing, facing west (the ridge and the flues ahead)
    'on-roof-blue-landing': { me: [56.5, 7.9, -24], yaw: -90, pitch: -0.15, other: [30, 0, 0] },
  },
  drydock2: {
    // keel tunnel, red's half under the hull, looking east toward the Midship chamber
    'tunnel-west': { me: [-30, -7, -1], yaw: 90, pitch: -0.12, other: [-12, -7, -1] },
    // Midship chamber, south of the Keel block, looking at the hatch well
    'midship-chamber': { me: [0, -7, -8], yaw: 180, pitch: -0.12, other: [0, -7, -20] },
    // in the hatch well (open sky, bridge overhead), looking at the chamber
    'hatch-well': { me: [3, -7, -25], yaw: 0, pitch: -0.15, other: [0, -7, -8] },
    // blue's half of the tunnel (the dogleg), looking west
    'tunnel-east': { me: [32, -7, 5], yaw: -90, pitch: -0.12, other: [12, -7, -1] },
    // on the berth floor under the bridge's north span, looking north along it
    'under-bridge': { me: [0, 0, 26], yaw: 0, pitch: -0.12, other: [0, 0, 46] },
    // under the bridge's south span at the bridge foot, looking at the south gallery landing
    'bridge-foot': { me: [0, 0, -38], yaw: 180, pitch: -0.12, other: [0, 0, -50] },
    // crane cab on the Saddle, looking south along the bridge
    'crane-cab': { me: [0, 7, 6], yaw: 180, pitch: -0.2, other: [0, 7, -30] },
    // Customs house ground floor, under the deck
    'customs-floor': { me: [-76, 0, 20], yaw: 90, pitch: -0.15, other: [-66, 0, 22] },
    // Customs house roof, over the courtyard
    'customs-roof': { me: [-74, 7, 24], yaw: 135, pitch: -0.3, other: [-60, 0, -6] },
    // Pump room ground floor
    'pump-room': { me: [68, 0, -20], yaw: 180, pitch: -0.15, other: [68, 0, -30] },
    // Pump room roof, looking over the yard (west)
    'pump-roof': { me: [74, 7, -27], yaw: -90, pitch: -0.3, other: [50, 0, -30] },
    // Harbour office (control room on the north gallery), looking out of its windows
    'harbour-office': { me: [-32, 7, 62], yaw: 180, pitch: -0.2, other: [-32, 0, 40] },
    // north gallery under nothing, beside the bridge end
    'north-gallery': { me: [-10, 7, 60], yaw: 90, pitch: -0.2, other: [10, 7, 58] },
    // south yard alley
    'yard-alley': { me: [-50, 0, -36], yaw: 90, pitch: -0.12, other: [-38, 0, -48] },
    // south yard beside red's diagonal cut, looking along it
    'cut-sw-floor': { me: [-72, 0, -34], yaw: 135, pitch: -0.12, other: [-48, 0, -52] },
    // on the south gallery strip, looking east along it
    'south-gallery': { me: [-34, 7, -67], yaw: 90, pitch: -0.2, other: [12, 7, -66] },
    // on the north gallery at red's ramp top, the north-west cut beside it
    'ramp-top-nw': { me: [-60, 7, 56], yaw: 45, pitch: -0.25, other: [-40, 7, 60] },

    // on the ship's deck (reachable roof): on blue's Hull road pad, facing the bow deck it throws onto
    'on-bow-pad': { me: [38, 0, 20], yaw: -127, pitch: 0.1, other: [26, 10, 11] },
    // on the bow deck by the capstan, looking up the forecastle
    'on-bow-deck': { me: [12, 10, -9], yaw: 90, pitch: -0.15, other: [32, 13, 2] },
    // on the forecastle top, looking back along the deck to the Saddle and the stern
    'on-forecastle': { me: [32, 13, 2], yaw: -90, pitch: -0.25, other: [12, 10, -9] },
    // at the north waist bulwark, looking toward the hold ring (it stays out of sight)
    'on-deck-rail': { me: [16, 10, 11.5], yaw: -20, pitch: -0.35, other: [4, 0, 26] },
    // on the stern deck, in the north passage beside the deckhouse
    'on-stern-deck': { me: [-12, 10, 10], yaw: -90, pitch: -0.15, other: [-30, 10, 0] },
  },
  frostworks2: {
    // pit floor beside the west wall, looking east across the pit
    'pit-west-wall': { me: [-31, -7, 0], yaw: 90, pitch: -0.12, other: [-12, -7, 2] },
    // the same, 8 m off the wall
    'pit-west-wall-8m': { me: [-26, -7, 0], yaw: 90, pitch: -0.12, other: [-8, -7, 2] },
    // pit floor at the mouth of the Red cut notch, looking into the pit (camera over the notch)
    'pit-red-cut': { me: [-30, -7, -13], yaw: 90, pitch: -0.12, other: [-8, -7, -4] },
    // halfway up the Red cut, in its notch, looking down into the pit
    'red-cut-ramp': { me: [-44, -3, -13], yaw: 90, pitch: -0.15, other: [-20, -7, -14] },
    // pit floor beside the south wall, west of the Conveyor's south pier (flat wall, no wedge)
    'pit-south-wall': { me: [-20, -7, -22], yaw: 0, pitch: -0.12, other: [-20, -7, 2] },
    // pit floor in the north-east, looking west
    'pit-blue-chute': { me: [22, -7, 18], yaw: -110, pitch: -0.12, other: [-4, -7, 10] },
    // halfway up the Crusher steps, in their notch beside the Crusher house
    'crusher-steps': { me: [-21, -3, 32], yaw: 0, pitch: -0.15, other: [-21, 0, 48] },
    // under the Conveyor, south of its north pier
    'under-conveyor': { me: [0, -7, -10], yaw: 0, pitch: -0.12, other: [3, -7, 14] },
    // Crusher house ground floor, east of the machine
    'crusher-floor': { me: [9, 0, 28], yaw: 0, pitch: -0.15, other: [9, 0, 40] },
    // Crusher house, through the east door
    'crusher-east-door': { me: [22, 0, 31], yaw: -90, pitch: -0.15, other: [8, 0, 40] },
    // Icebore stem, looking up it toward the pit mouth
    'icebore-stem': { me: [16, -7, -44], yaw: 0, pitch: -0.12, other: [16, -7, -30] },
    // Icebore junction chamber, looking along the west gallery
    'icebore-junction': { me: [10, -7, -65], yaw: -90, pitch: -0.12, other: [-10, -7, -65] },
    // Icebore east gallery, looking east toward the Pond leg
    'icebore-east': { me: [36, -7, -51], yaw: 90, pitch: -0.12, other: [56, -7, -51] },
    // Icebore junction chamber, looking south at the boring head on its end wall
    'icebore-chamber': { me: [16, -7, -60], yaw: 180, pitch: -0.1, other: [13, -7, -66] },
    // on the south rim, looking south under the arcade roof
    arcade: { me: [38, 0, -30], yaw: 180, pitch: -0.12, other: [40, 0, -38] },
    // on the Conveyor, looking north to the Crusher roof
    'on-conveyor': { me: [0, 7, -18], yaw: 0, pitch: -0.2, other: [0, 7, 14] },
    // on the Hopper, looking over the pit
    'on-hopper': { me: [-6, 7, -44], yaw: 20, pitch: -0.3, other: [10, -7, -4] },
    // on the Ice shelf, looking west to the Crusher roof
    'on-shelf': { me: [40, 7, 39], yaw: -90, pitch: -0.2, other: [10, 7, 40] },
    // on the ore shed roof (red's), looking east over the shed alley; the enemy in the south band
    'on-ore-roof': { me: [14, 10.33, -49], yaw: 100, pitch: -0.3, other: [36, 0, -58] },
    // on the ore shed roof, behind its north wall, looking back at the Hopper
    'on-ore-roof-wall': { me: [18, 11.67, -44], yaw: -100, pitch: -0.2, other: [-2, 7, -48] },
    // on the machine shed roof (blue's) west plane, looking west over the pit; the enemy on the pit floor
    'on-shed-roof': { me: [47, 7.6, -10], yaw: -95, pitch: -0.3, other: [20, -7, -6] },
    // beside the Shed pad in the Settling-ponds opening, looking north at the machine shed roof
    'at-shed-pad': { me: [44, 0, -29], yaw: 20, pitch: -0.25, other: [48, 7.75, -6] },
  },
  // the Gulch on sculpted terrain (gulch3): ground points on its baked terrain (+0.05 m)
  gulch3: {
    // under the Rock arch, in the Ford, looking west
    'under-arch': { me: [2, -6, 54], yaw: -90, pitch: -0.12, other: [-14, -6.95, 54] },
    // halfway down Mule cut (red, descending north-east to the Ford)
    'mule-cut': { me: [-24.5, -3.45, 34.5], yaw: 56, pitch: -0.15, other: [-8, -6.95, 50] },
    // halfway down the Wash (blue, descending west beside the arch)
    wash: { me: [10, -3.45, 53], yaw: -90, pitch: -0.15, other: [-10, -6.95, 53] },
    // on the North reach's east bank (32°), facing up it, an enemy on the rim
    'bank-north': { me: [4, -4.45, 44], yaw: 90, pitch: 0, other: [16, 0.08, 44] },
    // under the Rail bridge, in the pool's bowl, looking north
    'under-bridge': { me: [-4, -7.35, -2], yaw: 0, pitch: -0.12, other: [2, -6.95, 14] },
    // on the Rail bridge deck between the boxcars
    'on-bridge': { me: [-10, 0.05, -5], yaw: 90, pitch: -0.15, other: [10, 0.05, 5] },
    // halfway down red's pool cut (descending east)
    'pool-cut-red': { me: [-18.5, -3.45, -17], yaw: 69, pitch: -0.15, other: [2, -6.95, -16] },
    // the South gorge under the Trestle, looking south between its cliffs
    'under-trestle': { me: [8, -6.95, -46], yaw: 180, pitch: -0.12, other: [8, -6.95, -64] },
    // up blue's gorge cut (ascending east)
    'gorge-cut-blue': { me: [26, -3.28, -32], yaw: 90, pitch: -0.15, other: [44, 0.11, -32] },
    // on the Trestle
    'on-trestle': { me: [-2, 7, -61], yaw: 90, pitch: -0.2, other: [18, 7, -61] },
    // Freight shed and Water-tower house ground floors
    'shed-floor': { me: [-36, 0.05, -60], yaw: 90, pitch: -0.15, other: [-16, 0.05, -58] },
    'house-floor': { me: [48, 0.05, -62], yaw: -90, pitch: -0.15, other: [28, 0.05, -60] },
  },
};
if (!VIEWS[map] || !INSIDE[map]) {
  const known = Object.keys(VIEWS).filter((m) => INSIDE[m]);
  console.error(`blockout-shots: no camera tables for map "${map}" (have: ${known.join(', ')}). Add VIEWS.${map} and INSIDE.${map} in scripts/blockout-shots.mjs.`);
  process.exit(2);
}
const views = VIEWS[map];
const inside = INSIDE[map];
// --use-angle=metal is macOS-only; elsewhere let Chrome pick its ANGLE backend (d3d11 on Windows).
const gpuArgs = process.platform === 'darwin' ? ['--use-angle=metal', '--enable-gpu'] : process.platform === 'win32' ? ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] : ['--enable-gpu', '--ignore-gpu-blocklist'];

let server = null;
let base = args.url;
if (!base) {
  const { createServer } = await import('vite');
  server = await createServer({ server: { port: 0, strictPort: false, hmr: false, watch: null }, logLevel: 'warn' });
  await server.listen();
  base = server.resolvedUrls?.local?.[0] ?? `http://localhost:${server.config.server.port}/`;
}
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: gpuArgs });
const errors = [];
try {
  const dir = `shots/blockout/${map}/${W}x${H}`;
  mkdirSync(dir, { recursive: true });
  const page = await browser.newPage({ viewport: { width: W, height: H } });
  page.on('console', (m) => m.type() === 'error' && errors.push(`[${m.type()}] ${m.text()}`));
  page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));
  const open = async (seed, autoplay) => {
    await page.goto(new URL(`/?quick=1${autoplay ? '&autoplay=1' : ''}&map=${map}&mode=tdm&teamSize=5&seed=${seed}&quality=${quality}&dynres=0`, base).href);
    await page.waitForFunction(() => window.__game?.world && window.__game.state === 'match', null, { timeout: 90000 });
    await page.getByText('GOT IT', { exact: false }).first().click({ timeout: 2000 }).catch(() => {});
  };
  if (only.has('views')) {
    await open(3, true);
    await page.waitForTimeout(800);
    await page.evaluate(() => {
      window.__game.game.timeScale = 0;
      const hud = document.querySelector('.ui-layer');
      if (hud) hud.style.visibility = 'hidden';
    });
    for (const [name, v] of Object.entries(views)) {
      const data = await page.evaluate((v) => {
        const g = window.__game.game;
        const cam = g.renderer.camera;
        cam.fov = 60;
        cam.updateProjectionMatrix();
        cam.position.set(...v[0]);
        cam.lookAt(...v[1]);
        g.renderer.render();
        return g.renderer.renderer.domElement.toDataURL('image/png');
      }, v);
      writeFileSync(`${dir}/view-${name}.png`, Buffer.from(data.split(',')[1], 'base64'));
    }
    await page.evaluate(() => {
      const hud = document.querySelector('.ui-layer');
      if (hud) hud.style.visibility = '';
    });
  }
  if (only.has('inside')) {
    await open(4, false);
    await page.waitForFunction(() => window.__game.world?.mode.phase === 'active', null, { timeout: 60000 });
    for (const [name, v] of Object.entries(inside)) {
      await page.evaluate((v) => {
        const g = window.__game.game;
        const w = window.__game.world;
        const me = w.getRobot(window.__game.localId);
        const enemy = w.robots.find((r) => r.team !== me.team && r.alive);
        w.spawnRobotAt(me, v.me, (v.yaw * Math.PI) / 180);
        if (enemy) w.spawnRobotAt(enemy, v.other, ((v.yaw + 180) * Math.PI) / 180);
        g.camera.yaw = (v.yaw * Math.PI) / 180;
        g.camera.pitch = v.pitch;
        // start from the full boom (it eases out in sim time, which is slowed here); collision
        // still pulls it in at once where something solid is in the way
        g.camera.boom = g.camera.rig.boom;
        g.camera.want = g.camera.rig.boom;
        g.camera.glide = 0; // no respawn glide from the old spot
        g.camera.smoothXZ = null;
        g.camera.smoothY = null;
        g.timeScale = 1;
      }, v);
      // let the camera settle in real sim time, then slow everything down for the shot
      await page.waitForTimeout(1200);
      await page.evaluate(() => (window.__game.game.timeScale = 0.02));
      await page.waitForTimeout(300);
      const st = await page.evaluate(() => ({ me: window.__game.world.getRobot(window.__game.localId).pos.map((v) => +v.toFixed(1)), enemy: window.__game.world.robots.find((r) => r.team !== window.__game.world.getRobot(window.__game.localId).team && r.alive)?.pos.map((v) => +v.toFixed(1)) ?? null, room: window.__game.game.camera.cutRoom()?.name ?? null, cam: window.__game.game.renderer.camera.position.toArray().map((v) => +v.toFixed(1)) }));
      console.log(name, JSON.stringify(st));
      // the controls card can pop up late (after open() tried to dismiss it): close it if it is up
      const gotIt = page.getByText('GOT IT', { exact: false }).first();
      if (await gotIt.isVisible().catch(() => false)) {
        await gotIt.click({ timeout: 1000 }).catch(() => {});
        await page.waitForTimeout(150);
      }
      await page.screenshot({ path: `${dir}/${name}.png` });
    }
    await page.evaluate(() => (window.__game.game.timeScale = 1));
  }
  if (only.has('battle')) {
    await open(11, true);
    await page.screenshot({ path: `${dir}/battle-start.png` });
    await page.evaluate(() => (window.__game.game.timeScale = 4));
    await page.waitForFunction(() => window.__game.world?.mode.phase === 'active' && window.__game.world.mode.timer < 285, null, { timeout: 60000 }).catch(() => {});
    await page.evaluate(() => (window.__game.game.timeScale = 1));
    await page.waitForTimeout(1500);
    await page.screenshot({ path: `${dir}/battle-a.png` });
    const stats = await page.evaluate(() => {
      const r = window.__game.game.renderer.renderer.info.render;
      return { calls: r.calls, triangles: r.triangles };
    });
    console.log('render', JSON.stringify(stats));
  }
} finally {
  await browser.close();
  if (server) await server.close();
}
if (errors.length) {
  console.log(`console errors (${errors.length}):\n${[...new Set(errors)].slice(0, 20).join('\n')}`);
  process.exitCode = 1;
}
