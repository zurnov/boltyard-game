// Measures hold points (King of the Yard, MapDef.holdPoint) on a map's nav grid: floor share of
// the circle, what lies inside it, both teams' arrival times and the two ways in
// (sim/nav/holdMeasure.ts). Times at 9 m/s, ramps and drops only.
// Usage:
//   npx tsx scripts/hold-points.ts <mapId>                         the map's own hold point
//   npx tsx scripts/hold-points.ts <mapId> x,y,z,r [x,y,z,r ...]   candidate points
//   npx tsx scripts/hold-points.ts <mapId> --scan=x0,x1,z0,z1,step --y=Y --r=R
//       every floor cell of the box at height Y whose arrival times differ by <= 0.6 s
//       (OK = meets the whole map contract of tests/maps.test.ts)
import type { Vec3 } from '../src/shared/types';
import { World } from '../src/sim';
import { holdPointReport, type HoldPointReport } from '../src/sim/nav/holdMeasure';
import { fastestFrom } from '../src/sim/nav/measure';

const args = process.argv.slice(2);
const opt = (k: string): string | undefined => args.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);
const id = args.find((a) => !a.startsWith('--') && !a.includes(',')) ?? 'foundry2';
const w = await World.create({ map: id, mode: 'tdm', players: [], seed: 1 });
const g = w.nav;
const f = (n: number | null | undefined, d = 1) => (n === null || n === undefined ? '-' : n.toFixed(d));

function meets(r: HoldPointReport): boolean {
  const d = Math.abs((r.arrival.red ?? 99) - (r.arrival.blue ?? 0));
  return r.centreOnFloor && r.floorShare >= 0.6 && !r.hazardCells && !r.slowCells && !r.traversalCells && !r.traversal.length && !r.unreachable.length && d <= 0.6 && (r.ways.red.gap ?? 0) >= 90 && (r.ways.blue.gap ?? 0) >= 90;
}
function line(c: Vec3, R: number, r: HoldPointReport): string {
  const way = (t: 'red' | 'blue') => {
    const x = r.ways[t];
    return `${t} in at ${f(x.first?.bearing, 0)}° (${f(x.first?.time)} s), 2nd at ${f(x.second?.bearing, 0)}° (~${f(x.second?.time)} s), ${f(x.gap, 0)}° apart`;
  };
  return (
    `${meets(r) ? 'OK ' : '-- '}(${c.join(', ')}) r ${R}: floor ${(r.floorShare * 100).toFixed(0)}% of ${r.cells} cells, centre on floor ${r.centreOnFloor}, hazard ${r.hazardCells} slow ${r.slowCells} pad/lift cells ${r.traversalCells} [${r.traversal.join(', ')}], unreachable spawns ${r.unreachable.length}` +
    `\n     arrival red ${f(r.arrival.red)} s, blue ${f(r.arrival.blue)} s, diff ${f((r.arrival.red ?? 0) - (r.arrival.blue ?? 0), 2)} s (shafts shut; lifts down: red ${f(r.arrivalLiftsDown.red)} s, blue ${f(r.arrivalLiftsDown.blue)} s)\n     ${way('red')}\n     ${way('blue')}`
  );
}
const report = (c: Vec3, R: number) => holdPointReport({ ...w.map, holdPoint: { pos: c, radius: R } }, g);

const scan = opt('scan');
if (scan) {
  const [x0, x1, z0, z1, step] = scan.split(',').map(Number) as [number, number, number, number, number];
  const y = Number(opt('y') ?? 0);
  const R = Number(opt('r') ?? 8);
  for (let x = x0; x <= x1; x += step) {
    for (let z = z0; z <= z1; z += step) {
      const c: Vec3 = [x, y, z];
      const k = g.cellIndexOf(c);
      if (k < 0 || Math.abs(g.height[k]! - y) > 0.3) continue;
      const a = fastestFrom(g, w.map.spawns.red, c, { links: false });
      const b = fastestFrom(g, w.map.spawns.blue, c, { links: false });
      if (a === null || b === null || Math.abs(a - b) > 0.6) continue;
      console.log(line(c, R, report(c, R)));
    }
  }
} else {
  const pts = args.filter((a) => !a.startsWith('--') && a.includes(',')).map((a) => a.split(',').map(Number));
  if (pts.length === 0 && w.map.holdPoint) pts.push([...w.map.holdPoint.pos, w.map.holdPoint.radius]);
  for (const p of pts) console.log(line([p[0]!, p[1]!, p[2]!], p[3] ?? 8, report([p[0]!, p[1]!, p[2]!], p[3] ?? 8)));
}
w.dispose();
