// How the player is moving through the menus right now (issue #65): with the mouse, the keyboard
// or a gamepad. MenuNav.ts sets it; it lives on <html data-nav="key|pad"> (no attribute for the
// mouse) so the focus ring CSS (focus.css) and the tooltips (dom.ts) can read it. A focus moved by
// the pad shows its ring even after a mouse click, when :focus-visible alone would not.

export type NavMode = 'mouse' | 'key' | 'pad';

export function navMode(): NavMode {
  const v = document.documentElement.dataset.nav;
  return v === 'key' || v === 'pad' ? v : 'mouse';
}

export function setNavMode(m: NavMode): void {
  const root = document.documentElement;
  if (m === 'mouse') delete root.dataset.nav;
  else if (root.dataset.nav !== m) root.dataset.nav = m;
}

/** The element has the focus the player can see (moved by the keyboard or the pad, not a click). */
export function focusShown(el: Element): boolean {
  if (navMode() === 'pad') return true;
  try {
    return el.matches(':focus-visible');
  } catch {
    return navMode() === 'key';
  }
}
