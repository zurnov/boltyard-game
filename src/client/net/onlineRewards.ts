// Issue #39: who pays an online battle. The server pays a signed-in pilot account's online match
// itself, from its own simulation, once per match and account, and sends what it paid (`reward`);
// this browser then applies nothing and shows that. A guest's online battle is still paid here.
// Pure.

import type { MatchConfig } from '../../shared/net/protocol';
import type { RobotId } from '../../shared/types';
import type { RewardSummary } from '../profile/model';

/** Whether the server pays this robot's match: it is flown by a signed-in pilot account (the config's verified seats) in a match with an id. */
export function serverPaysMatch(cfg: Pick<MatchConfig, 'humans' | 'verified' | 'match'>, robotId: RobotId): boolean {
  const i = cfg.humans.indexOf(robotId);
  return !!cfg.match && i >= 0 && cfg.verified?.[i] === true;
}

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** The server's reward summary as the results screen reads it, or null when it is not one. */
export function rewardSummaryOf(v: Record<string, unknown>): RewardSummary | null {
  const r = v as Partial<RewardSummary>;
  if (!num(r.credits) || !num(r.xp) || !num(r.levelBefore) || !num(r.levelAfter) || !num(r.xpBefore) || !num(r.xpAfter)) return null;
  if (!r.components || typeof r.components !== 'object') return null;
  return {
    credits: r.credits,
    xp: r.xp,
    components: r.components,
    levelBefore: r.levelBefore,
    levelAfter: r.levelAfter,
    xpBefore: r.xpBefore,
    xpAfter: r.xpAfter,
    missions: Array.isArray(r.missions) ? r.missions : [],
    crate: r.crate && typeof r.crate === 'object' ? r.crate : null,
  };
}
