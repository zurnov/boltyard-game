// Issue #44: check:browser and check:ui run on Firefox and WebKit with BROWSER=firefox|webkit
// (playwright's own builds: npx playwright-core install firefox webkit). Chrome stays the
// default and launches exactly as before.

import { describe, expect, it } from 'vitest';
import { browserEngine, launchOptions } from '../scripts/browser-engine.ts';

describe('the browser a check script launches', () => {
  it('is installed Chrome by default, with the GPU flags it always had', () => {
    expect(browserEngine({})).toBe('chrome');
    expect(launchOptions('chrome', 'win32', {})).toEqual({ channel: 'chrome', headless: true, args: ['--use-angle=d3d11', '--enable-gpu'] });
  });

  it('is Firefox or WebKit when BROWSER names it, in any case', () => {
    expect(browserEngine({ BROWSER: 'firefox' })).toBe('firefox');
    expect(browserEngine({ BROWSER: 'WebKit' })).toBe('webkit');
    expect(browserEngine({ BROWSER: 'chrome' })).toBe('chrome');
  });

  it('launches Firefox and WebKit headless without Chrome flags', () => {
    expect(launchOptions('firefox', 'win32', {})).toEqual({ headless: true });
    expect(launchOptions('webkit', 'darwin', {})).toEqual({ headless: true });
  });

  it('refuses a browser name it does not know, listing the ones it does', () => {
    expect(() => browserEngine({ BROWSER: 'safari' })).toThrow(/chrome.*firefox.*webkit/);
  });
});
