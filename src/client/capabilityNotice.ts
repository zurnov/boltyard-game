// Issue #44, the browser side of the capability check (capability.ts holds the decision):
// detects what this browser and device offer, and shows the "cannot play here" page inside the
// loading screen. main.ts runs both before the big chunks download, so a phone or an old browser
// spends no data on three.js and Rapier. Simulated in `npm run check:browser`.

import type { CapabilityProblem, DeviceFeatures } from './capability';

const media = (q: string): boolean => typeof matchMedia === 'function' && matchMedia(q).matches;

function hasWebGL2(): boolean {
  try {
    // A 1 x 1 probe, left for the garbage collector: losing it on purpose makes Firefox warn
    // "WebGL context was lost" in the console.
    const c = document.createElement('canvas');
    c.width = c.height = 1;
    return !!c.getContext('webgl2');
  } catch {
    return false;
  }
}

function hasGamepad(): boolean {
  try {
    // Absent outside secure pages in some browsers; pads only show up after a button press.
    return Array.from(navigator.getGamepads?.() ?? []).some(Boolean);
  } catch {
    return false;
  }
}

export function detectFeatures(): DeviceFeatures {
  return {
    webgl2: hasWebGL2(),
    webAssembly: typeof WebAssembly === 'object' && typeof WebAssembly.instantiate === 'function',
    pointerLock: typeof Element === 'function' && 'requestPointerLock' in Element.prototype,
    // Touch-only = some pointer is coarse, none is fine and nothing can hover. The any-* queries
    // cover every device (a touch laptop's trackpad, an iPad's paired trackpad), not just the
    // primary one, which Firefox misjudges on Surface-type laptops. A browser that answers none
    // (no pointer at all, or no support for the queries) counts as a computer: never lock out a desktop.
    finePointer: !(media('(any-pointer: coarse)') && !media('(any-pointer: fine)') && !media('(any-hover: hover)')),
    gamepad: hasGamepad(),
  };
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

/** The link to send to a computer: this page, invite fragment included. */
function linkRow(): HTMLElement {
  const row = el('div', 'boot__link');
  const field = el('input', 'boot__link-field');
  field.type = 'text';
  field.readOnly = true;
  field.value = window.location.href;
  field.setAttribute('aria-label', 'Link to this page');
  field.onfocus = () => field.select();
  const copy = el('button', 'boot__copy', 'Copy link');
  copy.type = 'button';
  copy.onclick = async () => {
    try {
      // The clipboard needs a secure page; on plain http the field is selected for a manual copy.
      await navigator.clipboard.writeText(field.value);
      copy.textContent = 'Copied';
    } catch {
      field.focus();
      field.select();
      copy.textContent = 'Select and copy';
    }
  };
  row.append(field, copy);
  return row;
}

/**
 * Calls `found` once when a mouse or trackpad turns up after all: the fine-pointer query starts
 * matching (a trackpad paired to an iPad) or a mouse moves. Returns the unsubscribe.
 */
function watchForMouse(found: () => void): () => void {
  const mq = typeof matchMedia === 'function' ? matchMedia('(any-pointer: fine)') : null;
  const onChange = (): void => {
    if (mq?.matches) done();
  };
  const onMove = (e: PointerEvent): void => {
    if (e.pointerType === 'mouse') done();
  };
  const stop = (): void => {
    mq?.removeEventListener?.('change', onChange);
    window.removeEventListener('pointermove', onMove, true);
  };
  const done = (): void => {
    stop();
    found();
  };
  mq?.addEventListener?.('change', onChange);
  window.addEventListener('pointermove', onMove, true);
  return stop;
}

/**
 * Replaces the loading bar with the problem: what is missing, what to do, the link to copy when
 * it helps, and "Continue anyway" when the game can still start (`onContinue` then loads it).
 * On the touch notice, a mouse turning up removes the notice and calls `onMouse` (main.ts checks
 * again with a fine pointer, so the next shortfall, such as no pointer lock, still shows).
 */
export function showCapabilityNotice(p: CapabilityProblem, onContinue: () => void, onMouse: () => void): void {
  const root = document.getElementById('boot');
  // Without the loading screen (never in index.html as shipped) the notice goes on the bare page.
  const box = root?.querySelector('.boot__box') ?? document.body;
  root?.classList.add('is-blocked');
  const notice = el('div', 'boot__notice');
  let stopWatching = (): void => {};
  const close = (): void => {
    stopWatching();
    notice.remove();
    root?.classList.remove('is-blocked');
  };
  if (p.missing === 'touch-only')
    stopWatching = watchForMouse(() => {
      close();
      onMouse();
    });
  notice.id = 'capability-notice';
  notice.dataset.missing = p.missing;
  notice.setAttribute('role', 'alert');
  notice.append(el('h1', 'boot__notice-title', p.title), el('p', 'boot__notice-text', p.text), el('p', 'boot__notice-advice', p.advice));
  if (p.copyLink) notice.appendChild(linkRow());
  if (p.canContinue) {
    const go = el('button', 'boot__continue', 'Continue anyway');
    go.type = 'button';
    go.onclick = () => {
      close();
      onContinue();
    };
    notice.appendChild(go);
  }
  box.insertBefore(notice, box.querySelector(':scope > .boot__legal'));
}
