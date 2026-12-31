// Dev tool: run one headless match and print robot states periodically.
// Usage: npx tsx scripts/sim-debug.ts mode map seed [everySeconds]
import { BotController, buildRoster, World } from '../src/sim';
const [mode = 'tdm', map = 'foundry2', seedS = '1', everyS = '30'] = process.argv.slice(2);
const seed = Number(seedS);
const world = await World.create({ map, mode, players: buildRoster({ teamSize: 5, difficulty: 'normal', seed }), seed });
const bots = BotController.forWorld(world);
let next = 0;
while (world.mode.phase !== 'ended' && world.time < 400) {
  world.step(bots.computeInputs(world));
  for (const e of world.drainEvents()) {
    if (e.type === 'modeMessage') console.log(`${world.time.toFixed(1)} [${e.team}] ${e.text}`);
    if (e.type === 'robotDestroyed') console.log(`${world.time.toFixed(1)} destroyed ${world.getRobot(e.robotId)!.name} by ${e.killerId ? world.getRobot(e.killerId)!.name : '-'}`);
  }
  if (world.time >= next) {
    next += Number(everyS);
    console.log(`t=${world.time.toFixed(0)}`);
    for (const r of world.robots) if (r.alive) {
      const b = bots.get(r.id) as unknown as { targetId: number | null; tactic: string; need: string | null };
      const task = world.mode.botTask?.(world, r);
      console.log(`  ${r.name.padEnd(16)} ${r.pos.map((v) => v.toFixed(1)).join(',').padEnd(18)} hp=${(r.modules.body.hp / r.modules.body.max).toFixed(2)} ch=${r.modules.chassis.destroyed ? 'X' : 'ok'} ammo=${r.weapons.map((w) => w.ammo).join('/')} tgt=${b.targetId} tac=${b.tactic} need=${b.need} task=${task?.role}`);
    }
  }
}
console.log(world.mode.state.winner, world.mode.state.endReason, world.time.toFixed(1));
