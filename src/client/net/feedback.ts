// "Send feedback" (issue #46): what the box sends to the page's own server (POST
// /api/report/feedback; server/reports.ts keeps it in DATA_DIR/feedback). The text, where it was
// sent from, the battle's mode and map, the game version, and — only when the player ticks the
// box — the performance numbers from the end of their last battle (the perf overlay's figures).
// A signed-in pilot's session token goes along so the feedback is in their "download my data".

// No DOM here (tests read it under the Node tsconfig): the caller passes the build id and the
// perf overlay's report (render/perf/PerfOverlay.ts PerfReport fits PerfSource).

import { FEEDBACK_TEXT_MAX, REPORT_FEEDBACK_PATH } from '../../shared/net/reports';

/** The perf overlay's figures feedback takes (a PerfReport). */
export interface PerfSource {
  fps: number;
  frameAvgMs: number;
  frameWorstMs: number;
  gpuMs: number | null;
  cpuMs: number;
  tier: string;
  scale: number;
  calls: number;
  triangles: number;
  renderer: string;
  window: [number, number, number];
}

/** The performance numbers that may go with feedback (server/telemetry.ts FEEDBACK_PERF). */
export interface FeedbackPerf {
  fps: number;
  frameAvgMs: number;
  frameWorstMs: number;
  gpuMs: number | null;
  cpuMs: number;
  tier: string;
  scale: number;
  calls: number;
  triangles: number;
  gpu: string;
  screen: [number, number, number];
}

/** Where the box was opened, and what goes with the text. */
export interface FeedbackContext {
  state: 'pause' | 'results';
  mode: string;
  map: string;
  online: boolean;
  /** Numbers from the end of the last battle; null = none to attach (the box is disabled). */
  perf: FeedbackPerf | null;
}

const r1 = (v: number): number => Math.round(v * 10) / 10;

/** The perf overlay's report cut to what feedback may carry. */
export function feedbackPerf(r: PerfSource): FeedbackPerf {
  return {
    fps: r.fps,
    frameAvgMs: r1(r.frameAvgMs),
    frameWorstMs: r1(r.frameWorstMs),
    gpuMs: r.gpuMs === null ? null : r1(r.gpuMs),
    cpuMs: r1(r.cpuMs),
    tier: r.tier,
    scale: Math.round(r.scale * 100) / 100,
    calls: r.calls,
    triangles: r.triangles,
    gpu: r.renderer,
    screen: r.window,
  };
}

/** The request body for this text and context. */
export function feedbackBody(text: string, ctx: FeedbackContext, attachPerf: boolean, build: string): Record<string, unknown> {
  return {
    text: text.trim().slice(0, FEEDBACK_TEXT_MAX),
    state: ctx.state,
    mode: ctx.mode,
    map: ctx.map,
    online: ctx.online,
    build,
    ...(attachPerf && ctx.perf ? { perf: ctx.perf } : {}),
  };
}

export type FeedbackResult = { ok: true } | { ok: false; message: string };

/** Send it; `token` is the signed-in pilot's session token ('' for a guest). */
export async function sendFeedback(body: Record<string, unknown>, token: string): Promise<FeedbackResult> {
  try {
    const headers: Record<string, string> = { 'content-type': 'application/json', accept: 'application/json' };
    if (token) headers.authorization = `Bearer ${token}`;
    const r = await fetch(REPORT_FEEDBACK_PATH, { method: 'POST', headers, body: JSON.stringify(body), cache: 'no-store', credentials: 'same-origin' });
    if (r.ok) return { ok: true };
    let message = '';
    try {
      const j = (await r.json()) as { message?: unknown };
      if (typeof j.message === 'string') message = j.message;
    } catch {
      /* not JSON */
    }
    if (r.status === 429) return { ok: false, message: message || 'That is a lot of feedback at once. Try again in a few minutes.' };
    if (r.status === 404) return { ok: false, message: 'This server does not take feedback.' };
    return { ok: false, message: message || 'Could not send it. Try again.' };
  } catch {
    return { ok: false, message: 'Could not reach the server. Check your connection and try again.' };
  }
}
