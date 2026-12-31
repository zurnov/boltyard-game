// Which browser a check script launches (issue #44): BROWSER=chrome (default) | firefox | webkit.
// Chrome is the installed Google Chrome (playwright channel 'chrome') with the GPU flags from
// chrome-gpu.ts, exactly as before this switch existed; CI runs only that. Firefox and WebKit are
// playwright's own builds, downloaded once into the user's playwright cache (not the repo):
//   npx playwright-core install firefox webkit
// WebKit here is playwright's WebKit build, close to Safari but not Safari: a real Safari on a
// Mac is still the test that counts.
import { chromium, firefox, webkit, type Browser, type BrowserType, type LaunchOptions } from 'playwright-core';
import { gpuArgs } from './chrome-gpu.ts';

export type Engine = 'chrome' | 'firefox' | 'webkit';

/** Everything that differs per engine, in one place. */
const ENGINES: Record<Engine, { type: BrowserType; options: (platform: NodeJS.Platform, env: NodeJS.ProcessEnv) => LaunchOptions }> = {
  chrome: { type: chromium, options: (platform, env) => ({ channel: 'chrome', headless: true, args: [...gpuArgs(platform, env), '--enable-gpu'] }) },
  firefox: { type: firefox, options: () => ({ headless: true }) },
  webkit: { type: webkit, options: () => ({ headless: true }) },
};

export function browserEngine(env: NodeJS.ProcessEnv = process.env): Engine {
  const name = (env.BROWSER || 'chrome').toLowerCase();
  if (!Object.hasOwn(ENGINES, name)) throw new Error(`BROWSER=${env.BROWSER} is not one of ${Object.keys(ENGINES).join(', ')}`);
  return name as Engine;
}

export function launchOptions(engine: Engine, platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env): LaunchOptions {
  return ENGINES[engine].options(platform, env);
}

/** Launches `engine` (by default the one BROWSER names, Chrome when unset). */
export function launchBrowser(engine: Engine = browserEngine()): Promise<Browser> {
  return ENGINES[engine].type.launch(launchOptions(engine));
}
