// Network message types (PLAN.md §3.2). Stage 3 fills in the server; shapes are defined
// now so client and server agree. JSON in v1.

import type { InputFrame, Loadout, PlayerSpec, RobotId, Team } from './types';

export interface MatchConfig {
  mode: string;
  map: string;
  seed: number;
  players: PlayerSpec[];
}

export type ClientMessage =
  | { t: 'hello'; name: string; loadout: Loadout }
  | { t: 'input'; frames: InputFrame[] }
  | { t: 'ready' };

export type ServerMessage =
  | { t: 'welcome'; robotId: RobotId; matchConfig: MatchConfig }
  | { t: 'snapshot'; tick: number; ackSeq: number; state: unknown }
  | { t: 'events'; tick: number; events: unknown[] }
  | { t: 'end'; winner: Team | 'draw' };
