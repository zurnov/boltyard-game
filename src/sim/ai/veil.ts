// Issue #84: how a bot reacts when the enemy it fights disappears under Veil. A player sees the
// Veil go up (the shimmer where the robot stood) and then nothing more of the robot (RobotView
// hides every veiled enemy; only the player's own Ping shows it, on the radar). So the bot knows
// the spot, never the robot's path from there: it shoots at the spot for a moment, as a player
// sprays where an enemy vanished, uses its Ping if it carries one, walks over to look, and then
// forgets. Pure: no world access; the brain feeds it and reads it.

import type { RobotId, Vec3 } from '../../shared/types';

/** Seconds after the vanish during which the bot shoots at the spot. */
export const VEIL_SPRAY_SECONDS = 0.8;
/** Seconds after the vanish during which a Ping is worth firing to find the robot again. */
export const VEIL_PING_SECONDS = 3;
/** Seconds after the vanish after which the bot forgets the spot. */
export const VEIL_SEARCH_SECONDS = 4;

export interface VeilLost {
  /** Where the robot was last seen, when it vanished. */
  spot: Vec3;
  /** Shoot at the spot now. */
  spray: boolean;
  /** A Ping would find it again now. */
  ping: boolean;
}

export class VeilReaction {
  private lost: { id: RobotId; spot: Vec3; at: number } | null = null;

  /** The enemy `id`, last seen at `spot`, vanished under Veil at time `t`. */
  vanished(id: RobotId, spot: Vec3, t: number): void {
    this.lost = { id, spot: [...spot] as Vec3, at: t };
  }

  /** The enemy `id` is found again (seen, on the radar, or dead): the reaction to it ends. */
  found(id: RobotId): void {
    if (this.lost?.id === id) this.lost = null;
  }

  /** What the reaction asks for at time `t`, or null when there is none (any more). */
  now(t: number): VeilLost | null {
    const l = this.lost;
    if (!l) return null;
    const age = t - l.at;
    if (age > VEIL_SEARCH_SECONDS) {
      this.lost = null;
      return null;
    }
    return { spot: l.spot, spray: age <= VEIL_SPRAY_SECONDS, ping: age <= VEIL_PING_SECONDS };
  }
}
