// BOLTYARD watchdog (issue #52): one check of the game server, then exit. A scheduled task runs it
// every minute on the Windows host (deploy/windows/install-watchdog.ps1, watchdog.cmd.example),
// bundled as dist-server/watchdog.mjs next to the server it watches.
//
//   reads    WATCHDOG_URL/healthz and /metrics (default http://127.0.0.1:8080: on this machine,
//            so /metrics answers), and WATCHDOG_PUBLIC_URL/healthz when set (the game domain,
//            through the tunnel)
//   decides  server/watchdogRules.ts: down after 2 failed checks in a row, slow (event-loop
//            delay, room ticks, heap) or /metrics unreadable after 3, the tunnel after 2; said
//            again hourly while it lasts, and once when it is over
//   writes   alert lines to WATCHDOG_LOG_DIR/watchdog.log (default ../logs next to this file,
//            C:\boltyard\logs; above 1 MB it is moved to watchdog.old.log) and its state to
//            watchdog-state.json there. Nothing is written while all is well.
//   tells    ALERT_WEBHOOK_URL, only if the owner set it (https:// Discord webhook): the same
//            lines. Off by default. The address is a secret: it is never logged or printed.
//
// Limits: WATCHDOG_DOWN_AFTER (2), WATCHDOG_SLOW_AFTER (3), WATCHDOG_REPEAT_MINUTES (60),
// WATCHDOG_LOOP_P99_MS (100), WATCHDOG_TICK_P99_MS (16.7), WATCHDOG_HEAP_SHARE (0.85).
// No outside service is called unless the owner sets ALERT_WEBHOOK_URL or WATCHDOG_PUBLIC_URL.

import { appendFile, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { hostname } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { alertLine, decide, limitsFromEnv, readState, webhookFailure, webhookRequest, type Probe } from './watchdogRules';

const env = process.env;
/** Each request gets this long. */
const TIMEOUT_MS = 5000;
/** Bodies are read up to this size (the /metrics text is a few KB). */
const BODY_MAX = 1_000_000;
/** watchdog.log is moved aside to watchdog.old.log above this size. */
const LOG_MAX_BYTES = 1024 * 1024;

const trimSlash = (u: string): string => u.trim().replace(/\/+$/, '');
const base = trimSlash(env.WATCHDOG_URL || 'http://127.0.0.1:8080');
const publicUrl = env.WATCHDOG_PUBLIC_URL ? trimSlash(env.WATCHDOG_PUBLIC_URL) : null;
const logDir = env.WATCHDOG_LOG_DIR || fileURLToPath(new URL('../logs/', import.meta.url));
const logPath = join(logDir, 'watchdog.log');
const statePath = join(logDir, 'watchdog-state.json');

/** Why a request got no answer, in a few words (no addresses). */
function noAnswer(err: unknown): string {
  const e = (err ?? {}) as { name?: unknown; cause?: { code?: unknown } };
  if (e.name === 'TimeoutError' || e.name === 'AbortError') return `no answer within ${TIMEOUT_MS / 1000} s`;
  if (e.cause?.code === 'ECONNREFUSED') return 'connection refused';
  return webhookFailure(err);
}

async function probe(url: string): Promise<Probe> {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS), redirect: 'manual', headers: { 'cache-control': 'no-cache' } });
    return { status: r.status, body: (await r.text()).slice(0, BODY_MAX) };
  } catch (err) {
    return { error: noAnswer(err) };
  }
}

const said = (p: Probe | null): string => (!p ? 'off' : 'error' in p ? p.error : `HTTP ${p.status}`);

async function main(): Promise<void> {
  const prev = readState(await readFile(statePath, 'utf8').catch(() => null));
  const health = await probe(`${base}/healthz`);
  const metrics = await probe(`${base}/metrics`);
  const publicHealth = publicUrl ? await probe(`${publicUrl}/healthz`) : null;
  const now = new Date();
  const { state, events } = decide(prev, { health, metrics, publicHealth }, now.getTime(), limitsFromEnv(env));
  const lines = events.map((e) => alertLine(e, now));

  const hook = webhookRequest(env.ALERT_WEBHOOK_URL, events, hostname());
  if (hook) {
    try {
      const r = await fetch(hook.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: hook.body, signal: AbortSignal.timeout(TIMEOUT_MS), redirect: 'manual' });
      if (!r.ok) lines.push(`${now.toISOString()} NOTE webhook: the post failed (${webhookFailure(r)})`);
    } catch (err) {
      lines.push(`${now.toISOString()} NOTE webhook: the post failed (${webhookFailure(err)})`);
    }
  } else if (events.length && env.ALERT_WEBHOOK_URL) {
    lines.push(`${now.toISOString()} NOTE webhook: ALERT_WEBHOOK_URL is not an https:// address; nothing was posted`);
  }

  if (lines.length) {
    const size = await stat(logPath).then((s) => s.size).catch(() => 0);
    if (size > LOG_MAX_BYTES) await rename(logPath, join(logDir, 'watchdog.old.log'));
    await appendFile(logPath, lines.map((l) => `${l}\n`).join(''));
  }
  const tmp = `${statePath}.tmp`;
  await writeFile(tmp, JSON.stringify(state));
  await rename(tmp, statePath);
  for (const l of lines) console.log(l);
  console.log(`${now.toISOString()} checked: healthz ${said(health)}, metrics ${said(metrics)}, tunnel ${said(publicHealth)}; ${events.length} event(s)`);
}

main().catch((err: unknown) => {
  console.error(`watchdog failed: ${(err as Error)?.message ?? String(err)}`);
  process.exitCode = 1;
});
