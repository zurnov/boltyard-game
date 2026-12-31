// Prints a map's fairness measurements (MapDef.fairness, sim/nav/measure.ts): contested ground,
// base entrances and mode objectives, in seconds at 9 m/s, ramps and drops only, every lift
// shaft shut (the worst case), and the times that are quicker with the lifts down.
// Usage: npx tsx scripts/map-fairness.ts [mapId]
import { World } from '../src/sim';
import { fairnessReport, travelTime } from '../src/sim/nav/measure';
import { floorLevels, MIN_LEVEL_AREA, mapSpecificLevels, rampPitches } from '../src/sim/nav/profile';
const w = await World.create({ map: process.argv[2] ?? 'foundry2', mode: 'tdm', players: [], seed: 1 });
const r = fairnessReport(w.map, w.nav);
const f = (n: number) => n.toFixed(1).padStart(6);
console.log('CONTESTED            red   blue   diff');
for (const c of r.contested) console.log(c.name.padEnd(18), f(c.red), f(c.blue), f(c.diff));
console.log('ENTRANCES            home  enemy   lead');
for (const e of r.entrances) console.log(`${e.team} ${e.name}`.padEnd(18), f(e.home), f(e.enemy), f(e.lead));
console.log('OBJECTIVES           red   blue   diff');
for (const o of r.objectives) console.log(o.name.padEnd(18), f(o.red), f(o.blue), f(o.diff));
// Times above are with every lift shaft shut (the worst case, issue 148); these are quicker with the lifts down.
console.log('LIFT-DEPENDENT       down  worst');
for (const d of r.liftDependent) console.log(`${d.team} → ${d.kind === 'entrance' ? `${d.owner} ${d.name}` : d.name}`.padEnd(18), f(d.down), f(d.worst));
if (r.liftDependent.length === 0) console.log('(none)');
const m = w.map;
// Vertical profile (issue #94): level floor by height (50 m² or more) and the ramp pitches.
console.log('LEVELS (m²)', floorLevels(w.nav).filter((l) => l.area >= 50).map((l) => `${l.height} m: ${l.area}`).join(', '));
console.log(`OWN LEVELS (>= ${MIN_LEVEL_AREA} m², not -7 / 0 / 7)`, mapSpecificLevels(w.nav).map((l) => `${l.height} m`).join(', ') || '(none)');
console.log('RAMP PITCHES 1 :', rampPitches(m).join(', '));
for (const [n, a, b] of [['red→hall deck', m.spawns.red[0], [-56, 7, 68]], ['blue→shop deck', m.spawns.blue[0], [50, 7, 40]], ['red→ladle roof', m.spawns.red[0], [-45, 7, 0]], ['blue→furnace roof', m.spawns.blue[0], [45, 7, 0]]] as const) console.log(n, travelTime(w.nav, a as any, b as any)?.toFixed(1));
w.dispose();
