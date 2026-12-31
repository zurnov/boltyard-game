// Issue #45: asks the page's own server for its build id (/config.json) and keeps what the
// garage's update chip needs; the decisions are in updateCheck.ts.

import { BUILD_ID } from '../../shared/build';
import { serverBuildOf, shouldPoll, type UpdateState } from './updateCheck';

/** How often the timer looks whether it is time to ask (shouldPoll decides). */
const TICK_MS = 30_000;

async function fetchServerBuild(): Promise<string | null | 'failed'> {
  try {
    const r = await fetch(`${import.meta.env?.BASE_URL ?? '/'}config.json`, { cache: 'no-store', headers: { accept: 'application/json' } });
    if (!r.ok || !(r.headers.get('content-type') ?? '').includes('json')) return null;
    return serverBuildOf(await r.json());
  } catch {
    return 'failed';
  }
}

export class UpdateWatcher {
  private serverBuild: string | null = null;
  private refused = false;
  private started = false;
  private lastAt = -Infinity;
  private busy = false;

  constructor(
    private readonly hooks: { changed(): void; inGarage(): boolean },
    private readonly pageBuild: string | null = BUILD_ID,
  ) {}

  /** Ask once now, then whenever it is time. A page served without a game server never sees a build. */
  start(): void {
    if (this.started || !/^https?:$/.test(window.location.protocol)) return;
    this.started = true;
    void this.ask();
    window.setInterval(() => this.poll('timer'), TICK_MS);
  }

  /** Ask again if it is time ('garage': the player is back in the garage). Nothing before start(). */
  poll(reason: 'timer' | 'garage'): void {
    if (!this.started) return;
    if (shouldPoll({ sinceLastMs: performance.now() - this.lastAt, visible: document.visibilityState !== 'hidden', inGarage: this.hooks.inGarage(), reason })) void this.ask();
  }

  /** The server refused this page's hello as built from other rules (GAME_UPDATED_CODE). */
  refusedByServer(): void {
    if (this.refused) return;
    this.refused = true;
    this.hooks.changed();
  }

  state(inGarage: boolean): UpdateState {
    return { pageBuild: this.pageBuild, serverBuild: this.serverBuild, refused: this.refused, inGarage };
  }

  private async ask(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.lastAt = performance.now();
    const b = await fetchServerBuild();
    this.busy = false;
    // No answer (offline, the server restarting for the deploy): keep what was known.
    if (b === 'failed' || b === this.serverBuild) return;
    this.serverBuild = b;
    this.hooks.changed();
  }
}
