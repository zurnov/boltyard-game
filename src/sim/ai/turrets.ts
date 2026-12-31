// Issue #84: which enemy turret a bot shoots, if any. Pure: the brain gathers what the bot can
// see of each enemy turret (players see every turret: it is drawn for both teams) and this
// weighs them against the fight with enemy robots.

/** What a bot can see of one enemy turret. */
export interface TurretView {
  /** Device entity id. */
  id: number;
  /** Metres from the bot's aim pivot to the turret's box centre. */
  dist: number;
  /** Hit points left. */
  hp: number;
  /** Seconds before it expires on its own. */
  lifeLeft: number;
  /** The bot has a clear line of sight to it. */
  inSight: boolean;
  /** It is shooting at this bot right now (its head turns to it; players see the tracers). */
  aimsAtMe: boolean;
}

export interface TurretChoice {
  turrets: readonly TurretView[];
  /** Damage per second the bot's usable guns deal. */
  myDps: number;
  /** Reach of the bot's longest usable gun, metres. */
  myRange: number;
  /** The enemy robot the bot fights, when it can see it within its guns' reach; else null. */
  robotInRange: { dist: number } | null;
}

/**
 * The turret to shoot, or null. A turret is worth shooting when it is in sight and in reach
 * and the bot can break it before it expires anyway. While an enemy robot is in reach the robot
 * comes first (a turret deals 15–30 damage a second, a robot several times that, and a full
 * turret takes seconds to break), unless the turret is shooting this bot and breaks within 2 s.
 * Among several, the quickest to break and nearest wins, the one shooting this bot first.
 */
export function chooseTurret(c: TurretChoice): number | null {
  if (c.myDps <= 0) return null;
  let best: number | null = null;
  let bestScore = Infinity;
  for (const t of c.turrets) {
    if (!t.inSight || t.dist > c.myRange * 0.95) continue;
    const ttk = t.hp / c.myDps;
    if (t.lifeLeft < ttk + 1) continue;
    if (c.robotInRange && !(t.aimsAtMe && ttk <= 2)) continue;
    const score = ttk + t.dist / 15 - (t.aimsAtMe ? 3 : 0);
    if (score < bestScore) {
      bestScore = score;
      best = t.id;
    }
  }
  return best;
}
