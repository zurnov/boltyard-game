// Browser smoke check. Starts its own Vite dev server (unless a URL is given), first checks the
// "cannot play here" page (issue #44: missing WebGL 2, missing pointer lock and a touch-only
// device each show their notice, with no console errors and no game loaded), then loads the
// autoplay quick match, logs match progress, saves screenshots and fails (exit 1) on any console
// error/warning or if the results screen is not reached.
// Usage: node scripts/browser-check.mjs [url|path] [outDir] [maxSeconds]
//   url   full URL of an already-running server, or a path like "/?quick=1&autoplay=1"
//         (default) served by a temporary Vite server on a free port that is closed after.
// BROWSER=firefox|webkit runs it on playwright's Firefox or WebKit build instead of Chrome
// (scripts/browser-engine.ts; install them once with `npx playwright-core install firefox webkit`).
import { browserEngine, launchBrowser } from './browser-engine.ts';
import { mkdirSync } from 'node:fs';

const arg = process.argv[2] ?? '/?quick=1&autoplay=1&speed=4'; // matches last 2–4 min since Stage 3 balance
const engine = browserEngine();
const out = process.argv[3] ?? (engine === 'chrome' ? 'browser-check' : `browser-check/${engine}`);
const maxSeconds = Number(process.argv[4] ?? 240);
mkdirSync(out, { recursive: true });

let server = null;
let url = arg;
if (!/^https?:/.test(arg)) {
  const { createServer } = await import('vite');
  server = await createServer({ server: { port: 0, strictPort: false, hmr: false, watch: null }, logLevel: 'warn' });
  await server.listen();
  const base = server.resolvedUrls?.local?.[0] ?? `http://localhost:${server.config.server.port}/`;
  url = new URL(arg, base).href;
}
console.log('checking', url, 'in', engine);

// Warnings an engine prints about things that are not the game's code: listed, not fatal.
// Firefox: its font sanitiser adjusts glyph boxes in the bundled Lilita One file, and it notes
// once that the shadow maps' LINEAR depth comparison is implementation-defined (three.js PCF).
// Chrome has none: its check stays exactly as strict as before.
const ENGINE_NOTES = {
  chrome: [],
  firefox: [/downloadable font: glyf: Glyph bbox was incorrect/, /Depth texture comparison requests .*Filtering/],
  webkit: [],
};
const notes = new Set();

/** Console errors and warnings (and uncaught errors) of a page, collected into `into`. */
function watchConsole(page, into) {
  page.on('console', (m) => {
    if (m.type() !== 'error' && m.type() !== 'warning') return;
    const line = `[${m.type()}] ${m.text()}`;
    if (m.type() === 'warning' && ENGINE_NOTES[engine].some((re) => re.test(line))) notes.add(line.replace(/\(glyph \d+\)/, '(glyph …)'));
    else into.push(line);
  });
  page.on('pageerror', (e) => into.push(`[pageerror] ${e.message}`));
}

// Issue #44: each simulated shortfall must show its notice instead of loading the game.
const GATE_CASES = [
  {
    name: 'no-webgl2',
    missing: 'webgl2',
    context: {},
    init: () => {
      const real = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (type, ...rest) {
        return type === 'webgl2' ? null : real.call(this, type, ...rest);
      };
    },
  },
  { name: 'no-pointer-lock', missing: 'pointer-lock', context: {}, init: () => delete Element.prototype.requestPointerLock },
  // Real touch emulation (no mouse): every engine then answers (any-pointer: coarse) and not fine.
  { name: 'touch-only', missing: 'touch-only', context: { viewport: { width: 390, height: 844 }, hasTouch: true, ...(engine === 'firefox' ? {} : { isMobile: true }) } },
];

async function checkGate(browser) {
  const failures = [];
  for (const c of GATE_CASES) {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, ...c.context });
    try {
      failures.push(...(await checkGateCase(c, ctx)));
    } finally {
      await ctx.close();
    }
  }
  return failures;
}

/** One simulated shortfall in its own browser context: the problems found, prefixed with its name. */
async function checkGateCase(c, ctx) {
  if (c.init) await ctx.addInitScript(c.init);
  const page = await ctx.newPage();
  const errors = [];
  watchConsole(page, errors);
  await page.goto(url);
  const notice = await page.waitForSelector('#capability-notice', { timeout: 15000 }).catch(() => null);
  const missing = notice && (await notice.getAttribute('data-missing'));
  // Long enough for the three.js chunk to have started had the gate let it through.
  await page.waitForTimeout(1500);
  const loaded = await page.evaluate(() => !!window.__game);
  const visible = !!notice && (await notice.isVisible());
  const copy = await page.locator('#capability-notice .boot__copy').count();
  await page.screenshot({ path: `${out}/notice-${c.name}.png` });
  const problems = [];
  if (missing !== c.missing) problems.push(`notice says ${missing ?? 'nothing'}, expected ${c.missing}`);
  if (!visible) problems.push('notice not visible');
  if (loaded) problems.push('the game loaded behind the notice');
  if ((copy > 0) !== (c.missing === 'touch-only')) problems.push(`Copy link button ${copy ? 'shown' : 'missing'}`);
  if (errors.length) problems.push(`console: ${errors.join(' | ')}`);
  console.log(`${problems.length ? 'FAIL' : '  ok'} notice ${c.name}${problems.length ? `: ${problems.join('; ')}` : ''}`);
  return problems.map((p) => `${c.name}: ${p}`);
}

let exitCode = 1;
const browser = await launchBrowser(engine);
try {
  const gateFailures = await checkGate(browser);
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const errors = [];
  watchConsole(page, errors);
  await page.goto(url);
  await page.waitForFunction(() => window.__game && window.__game.world && window.__game.state === 'match', null, { timeout: 30000 });
  const status = () =>
    page.evaluate(() => {
      const g = window.__game;
      const w = g.world;
      if (!w) return { state: g.state };
      const alive = (t) => w.robots.filter((r) => r.alive && r.team === t).length;
      return {
        state: g.state,
        phase: w.mode.phase,
        timer: Math.round(w.mode.timer),
        kills: w.mode.score,
        alive: { red: alive('red'), blue: alive('blue') },
        tick: w.tick,
        arms: w.robots.map((r) => r.weapons.filter((x) => x.mounted).length).join(''),
        winner: w.mode.state.winner,
        reason: w.mode.state.endReason,
      };
    });
  const t0 = Date.now();
  let shots = 0;
  let last = null;
  while ((Date.now() - t0) / 1000 < maxSeconds) {
    await page.waitForTimeout(2500);
    last = await status();
    console.log(JSON.stringify(last));
    if (shots < 4 && last.phase === 'active' && (Date.now() - t0) / 1000 > 5 + shots * 6) {
      await page.screenshot({ path: `${out}/match-${shots}.png` });
      shots++;
    }
    if (last.state === 'results') break;
  }
  await page.screenshot({ path: `${out}/final.png` });
  console.log('final', JSON.stringify(last));
  if (notes.size) console.log(`ENGINE NOTES, not fatal (${notes.size}):\n${[...notes].join('\n')}`);
  console.log(errors.length ? `CONSOLE ISSUES (${errors.length}):\n${errors.join('\n')}` : 'NO CONSOLE ERRORS OR WARNINGS');
  console.log(gateFailures.length ? `NOTICE ISSUES (${gateFailures.length}):\n${gateFailures.join('\n')}` : 'ALL NOTICES SHOWN CORRECTLY');
  const ok = errors.length === 0 && gateFailures.length === 0 && last?.state === 'results';
  console.log(ok ? 'BROWSER CHECK PASSED' : 'BROWSER CHECK FAILED');
  exitCode = ok ? 0 : 1;
} finally {
  await browser.close();
  await server?.close();
}
process.exit(exitCode);
