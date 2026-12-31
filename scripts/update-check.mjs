// Issue #45 UI check: the garage's "Update available" chip and the What's new dialog, in a real
// browser. Starts its own Vite dev server with sample release notes, answers the page's
// /config.json with another build id (as a server deployed after the page loaded would), and
// checks that:
//   - What's new opens in the garage with the notes (?whatsnew=1: automated pages skip it otherwise);
//   - the chip appears in the garage once the dialog is closed, and is clickable (not covered);
//   - the chip is gone during a battle (a practice battle) and back in the garage after it;
//   - nothing shows when /config.json reports the page's own build;
//   - no console errors.
// Usage: node scripts/update-check.mjs [outDir]   (npm run check:update)
import { mkdirSync } from 'node:fs';
import { browserEngine, launchBrowser } from './browser-engine.ts';

const out = process.argv[2] ?? 'browser-check/update';
mkdirSync(out, { recursive: true });

const NOTES = { version: '9.9.9', date: '2099-01-01', lines: ['### Added', '- A sample change for the check', '- Another one'] };
const PAGE_BUILD = 'check000 2099-01-01';
const { createServer } = await import('vite');
const server = await createServer({
  server: { port: 0, strictPort: false, hmr: false, watch: null },
  logLevel: 'warn',
  define: { __BUILD_ID__: JSON.stringify(PAGE_BUILD), __WHATS_NEW__: JSON.stringify(NOTES) },
});
await server.listen();
const base = server.resolvedUrls?.local?.[0] ?? `http://localhost:${server.config.server.port}/`;

const failures = [];
const check = (ok, what) => {
  console.log(`${ok ? '  ok' : 'FAIL'} ${what}`);
  if (!ok) failures.push(what);
};

const browser = await launchBrowser(browserEngine());
try {
  // 1. A newer build on the server: What's new first, then the chip.
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const errors = [];
  page.on('console', (m) => (m.type() === 'error' || m.type() === 'warning') && errors.push(`[${m.type()}] ${m.text()}`));
  page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));
  await page.route('**/config.json', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ boltyard: 1, ws: null, build: 'newer01 2099-01-02' }) }));
  await page.goto(new URL('/?whatsnew=1', base).href);
  await page.waitForFunction(() => window.__game && window.__game.state === 'garage', null, { timeout: 60000 });

  const dialog = await page.waitForSelector('.g-whatsnew', { timeout: 15000 }).catch(() => null);
  const dialogText = dialog ? await dialog.innerText() : '';
  const title = dialog ? await page.locator('.g-modal .by-modal__title').innerText() : '';
  check(!!dialog && title.includes('9.9.9') && dialogText.includes('A sample change for the check'), `What's new opens with the notes (title "${title}")`);
  await page.screenshot({ path: `${out}/whats-new.png` });
  await page.locator('.g-modal [data-m="ok"]').click();
  check((await page.locator('.g-whatsnew').count()) === 0, "What's new closes with Got it");

  const chip = page.locator('.g-update');
  await chip.waitFor({ state: 'visible', timeout: 15000 }).catch(() => {});
  check(await chip.isVisible(), 'the chip shows in the garage');
  check(((await chip.textContent()) ?? '').includes('Update available'), `the chip says "${await chip.textContent()}"`);
  // Clickable where it is: nothing covers its centre.
  const box = await chip.boundingBox();
  const topEl = box ? await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.className ?? '', [box.x + box.width / 2, box.y + box.height / 2]) : '';
  check(String(topEl).includes('g-update'), `the chip is on top at its centre (${topEl})`);
  await page.screenshot({ path: `${out}/garage-chip.png` });

  // 2. Never during a battle.
  await page.evaluate(() => void window.__game.startMatch({}));
  await page.waitForFunction(() => window.__game.state === 'match', null, { timeout: 60000 });
  await page.waitForTimeout(500);
  check(!(await chip.isVisible()), 'the chip is hidden during a battle');
  await page.screenshot({ path: `${out}/battle-no-chip.png` });
  await page.evaluate(() => window.__game.game.showGarage('hub'));
  await page.waitForFunction(() => window.__game.state === 'garage', null, { timeout: 30000 });
  await chip.waitFor({ state: 'visible', timeout: 10000 }).catch(() => {});
  check(await chip.isVisible(), 'the chip is back in the garage');
  check(errors.length === 0, `no console errors${errors.length ? `: ${errors.join(' | ')}` : ''}`);
  await page.close();

  // 3. The server reports the page's own build: no chip; What's new was already seen on this device.
  const same = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  await same.route('**/config.json', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ boltyard: 1, ws: null, build: PAGE_BUILD }) }));
  await same.goto(base);
  await same.waitForFunction(() => window.__game && window.__game.state === 'garage', null, { timeout: 60000 });
  await same.waitForTimeout(2500);
  check(!(await same.locator('.g-update').isVisible()), 'no chip when the server runs the same build');
  check((await same.locator('.g-whatsnew').count()) === 0, "no What's new on an automated page without ?whatsnew=1");
  await same.close();
} finally {
  await browser.close();
  await server.close();
}

console.log(failures.length ? `\n${failures.length} failed` : '\nall passed');
process.exit(failures.length ? 1 : 0);
