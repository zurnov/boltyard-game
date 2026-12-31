// Error reports and feedback over HTTP (server/reports.ts, issue #46): `POST /api/report/error`
// (errors a page ran into while no game socket was open) and `POST /api/report/feedback` (the
// "Send feedback" box), as the production server hands them to the desk. Every field is picked
// by name and clamped like the socket's telemetry; each address has its own limit.

import { describe, expect, it } from 'vitest';
import { ReportDesk, type ReportDeskOptions } from '../server/reports';
import { feedbackFieldNames, type TelemetryRecord } from '../server/telemetry';
import { feedbackBody, feedbackPerf } from '../src/client/net/feedback';

function desk(o: Partial<ReportDeskOptions> = {}) {
  const errors: TelemetryRecord[] = [];
  const feedback: TelemetryRecord[] = [];
  const lines: string[] = [];
  let now = 1_000_000;
  const d = new ReportDesk({
    errors: (r) => errors.push(r),
    feedback: (r) => feedback.push(r),
    log: (s) => lines.push(s),
    now: () => now,
    ...o,
  });
  return { d, errors, feedback, lines, tick: (ms: number) => (now += ms) };
}

const anError = (over: Record<string, unknown> = {}) => ({ what: 'error', message: 'boom', stack: 'Error: boom\n    at x (https://h/assets/index-AbCdEf12.js:1:200)', state: 'garage', build: 'ab12cd3 2026-11-15', agoSecs: 1.2, ...over });
const post = (path: string, body: unknown, ip = '10.0.0.1', auth?: string) => ({ method: 'POST', path, ip, auth, body });

describe('POST /api/report/error (#46)', () => {
  it('logs each error with only the known fields, clamped, and says so in the server log', () => {
    const { d, errors, lines } = desk();
    const r = d.handle(post('/api/report/error', { errors: [anError({ message: 'x'.repeat(900), pilot: 'Mallory', ip: '1.2.3.4', agoSecs: -5, repeats: 3 })] }));
    expect(r.status).toBe(202);
    expect(errors).toHaveLength(1);
    const e = errors[0]!;
    expect(e.kind).toBe('err');
    expect(String(e.message)).toHaveLength(500);
    expect(e.agoSecs).toBe(0);
    expect(e.repeats).toBe(3);
    expect(e.state).toBe('garage');
    expect(e.build).toBe('ab12cd3 2026-11-15');
    // nothing the page made up about who it is
    expect(e).not.toHaveProperty('pilot');
    expect(e).not.toHaveProperty('ip');
    expect(lines.some((l) => l.includes('[report]') && l.includes('garage') && l.includes('xxxx'))).toBe(true);
    expect(lines.join('\n')).not.toContain('10.0.0.1');
  });

  it('takes at most 6 errors from one request and drops the ones with no known field', () => {
    const { d, errors } = desk();
    const r = d.handle(post('/api/report/error', { errors: [{ junk: 1 }, ...Array.from({ length: 9 }, (_, i) => anError({ message: `e${i}` }))] }));
    expect(r.status).toBe(202);
    expect(errors.map((e) => e.message)).toEqual(['e0', 'e1', 'e2', 'e3', 'e4']);
  });

  it('refuses what is not a list of errors', () => {
    const { d, errors } = desk();
    expect(d.handle(post('/api/report/error', { errors: 'boom' })).status).toBe(400);
    expect(d.handle(post('/api/report/error', null)).status).toBe(400);
    expect(d.handle(post('/api/report/error', { errors: [] })).status).toBe(400);
    expect(errors).toHaveLength(0);
  });

  it('limits each address on its own; the limit refills with time', () => {
    const { d, errors, tick } = desk();
    const statuses = Array.from({ length: 8 }, () => d.handle(post('/api/report/error', { errors: [anError()] })).status);
    expect(statuses.filter((s) => s === 202)).toHaveLength(5);
    const refused = d.handle(post('/api/report/error', { errors: [anError()] }));
    expect(refused.status).toBe(429);
    expect((refused.body as { retryAfter: number }).retryAfter).toBeGreaterThan(0);
    // another address is not held back
    expect(d.handle(post('/api/report/error', { errors: [anError()] }, '10.0.0.2')).status).toBe(202);
    tick(60_000);
    expect(d.handle(post('/api/report/error', { errors: [anError()] })).status).toBe(202);
    expect(errors).toHaveLength(7);
  });

  it('answers 404 when this server keeps no telemetry, so the page stops sending', () => {
    const { d } = desk({ errors: null });
    expect(d.handle(post('/api/report/error', { errors: [anError()] })).status).toBe(404);
  });

  it('only POST, only its own paths', () => {
    const { d } = desk();
    expect(d.handle({ method: 'GET', path: '/api/report/error', ip: '1', body: undefined }).status).toBe(405);
    expect(d.handle(post('/api/report/other', {})).status).toBe(404);
  });
});

const aFeedback = (over: Record<string, unknown> = {}) => ({
  text: 'The lift on Highmark felt slow',
  state: 'results',
  mode: 'tdm',
  map: 'highmark',
  online: true,
  build: 'ab12cd3 2026-11-15',
  ...over,
});

describe('POST /api/report/feedback (#46)', () => {
  it('keeps the text and the context, with nothing else the page sent', () => {
    const { d, feedback, lines } = desk();
    const r = d.handle(post('/api/report/feedback', aFeedback({ pilot: 'Mallory', account: 'acc-forged', ip: '1.2.3.4', extra: 'x' })));
    expect(r.status).toBe(202);
    expect(feedback).toEqual([{ kind: 'feedback', text: 'The lift on Highmark felt slow', state: 'results', mode: 'tdm', map: 'highmark', online: true, build: 'ab12cd3 2026-11-15' }]);
    // the server log says that feedback came, never what it says
    expect(lines.some((l) => l.includes('[report] feedback') && l.includes('highmark'))).toBe(true);
    expect(lines.join('\n')).not.toContain('lift');
  });

  it('cuts the text at 500 characters, strips control characters, refuses an empty one', () => {
    const { d, feedback } = desk();
    d.handle(post('/api/report/feedback', aFeedback({ text: `  a\u0000b\u001b[31m\nline two\t${'y'.repeat(600)}  ` })));
    const text = String(feedback[0]!.text);
    expect(text.startsWith('ab[31m\nline two y')).toBe(true);
    expect(text).toHaveLength(500);
    expect(d.handle(post('/api/report/feedback', aFeedback({ text: ' \n\t ' }))).status).toBe(400);
    expect(d.handle(post('/api/report/feedback', aFeedback({ text: 42 }))).status).toBe(400);
    expect(d.handle(post('/api/report/feedback', 'text')).status).toBe(400);
    expect(feedback).toHaveLength(1);
  });

  it('keeps the attached performance numbers, picked and clamped', () => {
    const { d, feedback } = desk();
    d.handle(post('/api/report/feedback', aFeedback({ perf: { fps: 58, frameAvgMs: 16.71234, frameWorstMs: 9e9, gpuMs: null, cpuMs: 4.2, tier: 'high', scale: 0.85, calls: 412, triangles: 1_234_567, gpu: 'Apple M1 Pro', screen: [1512, 945, 2], secret: 'x' } })));
    expect(feedback[0]!.perf).toEqual({ fps: 58, frameAvgMs: 16.712, frameWorstMs: 600_000, gpuMs: null, cpuMs: 4.2, tier: 'high', scale: 0.85, calls: 412, triangles: 1_234_567, gpu: 'Apple M1 Pro', screen: [1512, 945, 2] });
  });

  it('a signed-in pilot: the account id and name come from the session token, never from the page', () => {
    const whoIs = (auth: string | undefined) => (auth === 'Bearer good-token-good-token' ? { id: 'acc-1', name: 'Wrench' } : null);
    const { d, feedback } = desk({ whoIs });
    d.handle(post('/api/report/feedback', aFeedback(), '10.0.0.1', 'Bearer good-token-good-token'));
    d.handle(post('/api/report/feedback', aFeedback(), '10.0.0.2', 'Bearer stale'));
    expect(feedback[0]).toMatchObject({ account: 'acc-1', pilot: 'Wrench' });
    expect(feedback[1]).not.toHaveProperty('account');
    expect(feedback[1]).not.toHaveProperty('pilot');
  });

  it('3 per address in 10 minutes', () => {
    const { d, feedback, tick } = desk();
    const statuses = Array.from({ length: 5 }, () => d.handle(post('/api/report/feedback', aFeedback())).status);
    expect(statuses).toEqual([202, 202, 202, 429, 429]);
    expect(d.handle(post('/api/report/feedback', aFeedback(), '10.0.0.9')).status).toBe(202);
    tick(10 * 60_000);
    expect(d.handle(post('/api/report/feedback', aFeedback())).status).toBe(202);
    expect(feedback).toHaveLength(5);
  });

  it("the page's feedback (src/client/net/feedback.ts) carries exactly the fields the server keeps", () => {
    const report = { fps: 60, frameAvgMs: 16.66, frameWorstMs: 40.04, gpuMs: 8.21, cpuMs: 3.33, tier: 'high', mode: 'Auto', scale: 0.9, dynres: true, pixelRatio: 2, buffer: [2560, 1440] as [number, number], window: [1280, 720, 2] as [number, number, number], calls: 300, triangles: 400_000, renderer: 'Apple M1 Pro', guess: '', bench: '', state: 'match', pace: '' };
    const body = feedbackBody('  hello  ', { state: 'pause', mode: 'tdm', map: 'highmark', online: false, perf: feedbackPerf(report) }, true, 'ab12cd3 2026-11-15');
    const { feedback: names, perf } = feedbackFieldNames();
    expect(Object.keys(body).sort()).toEqual([...names].sort());
    expect(Object.keys(body.perf as object).sort()).toEqual([...perf].sort());
    expect(body.text).toBe('hello');
    const { d, feedback } = desk();
    d.handle(post('/api/report/feedback', body));
    expect(feedback[0]!.perf).toEqual({ fps: 60, frameAvgMs: 16.7, frameWorstMs: 40, gpuMs: 8.2, cpuMs: 3.3, tier: 'high', scale: 0.9, calls: 300, triangles: 400_000, gpu: 'Apple M1 Pro', screen: [1280, 720, 2] });
    // without the box ticked, no numbers
    expect(feedbackBody('x', { state: 'results', mode: 'tdm', map: 'highmark', online: true, perf: feedbackPerf(report) }, false, 'ab12cd3 2026-11-15')).not.toHaveProperty('perf');
  });

  it('answers 404 when this server keeps no feedback', () => {
    const { d } = desk({ feedback: null });
    expect(d.handle(post('/api/report/feedback', aFeedback())).status).toBe(404);
  });
});
