// Errors that escape everything else (issue #49). A room's own errors are caught by
// GameServer.update and end that room alone; this is the last line for the rest — a socket
// callback, a timer, a promise nobody awaited. Once the server is serving, such an error is
// logged with its stack and the server keeps going: one stray bug must not end every match.
// Truly fatal states still end the process (exit 1), and the scheduled task / container
// restarts it about a minute later:
//  - an error before the server is serving (it could not start: port taken, bad config)
//  - a storm: more than CRASH_GUARD_MAX_ERRORS within CRASH_GUARD_WINDOW_MS (something is
//    broken for good, and a fresh process is the cure)

/** More uncaught errors than this within CRASH_GUARD_WINDOW_MS end the process. */
export const CRASH_GUARD_MAX_ERRORS = 10;
/** The window CRASH_GUARD_MAX_ERRORS is counted in. */
export const CRASH_GUARD_WINDOW_MS = 60_000;

/** The part of `process` the guard listens on (an EventEmitter in tests). */
interface ProcessEvents {
  on(event: 'uncaughtException' | 'unhandledRejection', listener: (err: unknown) => void): unknown;
}

/** An error as one log entry: its stack when it has one (message first), else its text. */
export function describeError(err: unknown): string {
  return err instanceof Error ? (err.stack ?? `${err.name}: ${err.message}`) : String(err);
}

export interface CrashGuardOptions {
  log: (s: string) => void;
  /** Where the error events come from (default `process`). */
  proc?: ProcessEvents;
  /** How a fatal state ends the process (default `process.exit`). */
  exit?: (code: number) => void;
  /** Clock for the storm window, ms (default `performance.now`). */
  now?: () => number;
}

/** Listen for errors nothing else caught. Call `serving()` once the server is listening; until then any such error is fatal. */
export function installCrashGuard(o: CrashGuardOptions): { serving(): void } {
  const proc: ProcessEvents = o.proc ?? process;
  const exit = o.exit ?? ((code: number) => process.exit(code));
  const now = o.now ?? (() => performance.now());
  let serving = false;
  let recent: number[] = [];
  const onError = (what: string) => (err: unknown): void => {
    const t = now();
    recent = recent.filter((x) => t - x < CRASH_GUARD_WINDOW_MS);
    recent.push(t);
    if (!serving) {
      o.log(`[boltyard] ${what} while starting — exiting: ${describeError(err)}`);
      return exit(1);
    }
    o.log(`[boltyard] ${what} (kept serving): ${describeError(err)}`);
    if (recent.length > CRASH_GUARD_MAX_ERRORS) {
      o.log(`[boltyard] ${recent.length} uncaught errors within ${CRASH_GUARD_WINDOW_MS / 1000} s — exiting so the server restarts fresh`);
      exit(1);
    }
  };
  proc.on('uncaughtException', onError('uncaught exception'));
  proc.on('unhandledRejection', onError('unhandled rejection'));
  return {
    serving: () => {
      serving = true;
    },
  };
}
