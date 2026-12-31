// Client entry: a tiny loader. Shows the loading screen from index.html with real progress
// while the big chunks arrive (three.js, Rapier physics incl. its WASM, then the game itself
// in boot.ts), and a readable error with a Reload button if anything fails to load.
// Before any of that, gate() checks the browser and device (issue #44, capability.ts) and shows
// what is missing instead of loading a game that cannot run or be played.

import { checkCapabilities, type DeviceFeatures } from './capability';
import { detectFeatures, showCapabilityNotice } from './capabilityNotice';
import { secureNotice, type SecureNotice } from './net/secureNotice';

/**
 * Issue #41: a plain-HTTP page from a host on the internet gets a one-line bar at the top with
 * the https address (the link keeps an invite's #join= fragment; the shown text leaves it out).
 * Its look is in index.html (#secure-notice), with the loading screen's theme tokens.
 */
function showSecureNotice(n: SecureNotice): void {
  const bar = document.createElement('div');
  bar.id = 'secure-notice';
  bar.setAttribute('role', 'alert');
  const text = document.createElement('span');
  text.textContent = n.text;
  bar.appendChild(text);
  if (n.href) {
    const link = document.createElement('a');
    link.href = n.href;
    const u = new URL(n.href);
    link.textContent = `${u.origin}${u.pathname}`;
    bar.appendChild(link);
  }
  const close = document.createElement('button');
  close.type = 'button';
  close.textContent = '×';
  close.setAttribute('aria-label', 'Hide this notice');
  close.onclick = () => bar.remove();
  bar.appendChild(close);
  document.body.appendChild(bar);
}

const loc = window.location;
const notice = secureNotice({ protocol: loc.protocol, hostname: loc.hostname, port: loc.port, pathname: loc.pathname, search: loc.search, hash: loc.hash, isSecureContext: window.isSecureContext });
if (notice) showSecureNotice(notice);

/** `at`: bar fill now; `towards`/`secs`: keep creeping towards this fill while a big chunk downloads. */
type Step = { at: number; text: string; towards?: number; secs?: number };

const root = document.getElementById('boot');
const bar = document.getElementById('boot-bar');
const label = document.getElementById('boot-label');

function show(s: Step): void {
  if (label) label.textContent = s.text;
  if (!bar) return;
  bar.style.transition = 'transform 0.25s ease';
  bar.style.transform = `scaleX(${s.at})`;
  if (s.towards !== undefined) {
    // The physics chunk (Rapier + its WASM, ~1.7 MB gzipped) is the slow one: creep forward.
    requestAnimationFrame(() => {
      bar.style.transition = `transform ${s.secs ?? 5}s cubic-bezier(0.2, 0.7, 0.3, 1)`;
      bar.style.transform = `scaleX(${s.towards})`;
    });
  }
}

async function start(): Promise<void> {
  try {
    show({ at: 0.04, text: 'Loading the 3D engine…', towards: 0.22, secs: 3 });
    await import('three');
    show({ at: 0.25, text: 'Loading physics…', towards: 0.52, secs: 6 });
    const physics = await import('../sim/physics');
    show({ at: 0.55, text: 'Warming up the physics…' });
    await physics.initPhysics();
    show({ at: 0.7, text: 'Opening the garage…' });
    await import('./boot');
    show({ at: 1, text: 'Ready' });
    root?.classList.add('is-done');
    window.setTimeout(() => root?.remove(), 400);
  } catch (err) {
    console.error('[boltyard] failed to load', err);
    if (label) label.textContent = 'BOLTYARD could not load. Check your connection and reload.';
    root?.classList.add('is-error');
    const btn = document.createElement('button');
    btn.textContent = 'Reload';
    btn.onclick = () => window.location.reload();
    root?.querySelector('.boot__box')?.appendChild(btn);
  }
}

// Issue #44: a phone, a tablet without a mouse or a browser missing WebGL 2, WebAssembly or
// pointer lock hears so before any big chunk downloads.
function gate(features: DeviceFeatures): void {
  const verdict = checkCapabilities(features);
  if (verdict.ok) void start();
  // "Continue anyway" loads the game; a mouse turning up on the touch notice checks the rest.
  else showCapabilityNotice(verdict, () => void start(), () => gate({ ...features, finePointer: true }));
}
gate(detectFeatures());
