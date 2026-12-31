// How a deploy asks the production server to drain (issue #50): a file, DATA_DIR/drain.
//
// Why a file and not `POST /admin/drain` or a signal: on the Windows host no SIGTERM / SIGUSR2
// reaches the server (the deploy stops it with Stop-Process), and every request through the
// Cloudflare Tunnel arrives from 127.0.0.1, so "loopback only" would let anyone on the
// internet drain the server. DATA_DIR can be written only by administrators and the server's
// own account, so only an elevated deploy can ask; the server already may read it (Node's
// permission flags in run.cmd).
//
// The deploy script (deploy/windows/drain-update.ps1) touches the file every few seconds while
// it waits. The server drains while the file is fresh:
//  - touched after this server started: a file left by the deploy that started this server
//    is not a request to drain it;
//  - touched within DRAIN_FLAG_FRESH_MS: a deploy script that was stopped stops asking, and
//    the server opens again by itself.
// Deleting the file calls the drain off at once.

import { stat } from 'node:fs/promises';

export const DRAIN_FLAG_FILE = 'drain';
/** A drain flag not touched for this long has lapsed (the deploy script touches it every few seconds). */
export const DRAIN_FLAG_FRESH_MS = 5 * 60_000;
/** How often the production server looks at the flag. */
export const DRAIN_FLAG_POLL_MS = 2_000;

/** Does a drain flag last written at `flagMtimeMs` (null = no file) ask this server, started at `startedAtMs`, to drain now? */
export function drainRequested(flagMtimeMs: number | null, nowMs: number, startedAtMs: number): boolean {
  if (flagMtimeMs === null) return false;
  return flagMtimeMs >= startedAtMs && nowMs - flagMtimeMs <= DRAIN_FLAG_FRESH_MS;
}

/** The flag file's last-write time, or null when there is none (or it cannot be read). */
export async function drainFlagTime(path: string): Promise<number | null> {
  try {
    const s = await stat(path);
    return s.isFile() ? s.mtimeMs : null;
  } catch {
    return null;
  }
}
