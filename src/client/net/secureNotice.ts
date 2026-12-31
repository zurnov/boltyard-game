// Issue #41: the game is served over HTTPS and WSS only. A page opened over plain HTTP from a
// host on the internet gets a one-line notice with the https address; its socket would be
// refused (the server admits only the https origin) and gamepads, accounts and clipboard need
// a secure page anyway. This machine and the home network keep plain http:// for development.
// The decision is pure (tests/secureNotice.test.ts); main.ts renders it.

import { isIpAddress, isLocalHostname } from '../../shared/net/hosts';

/** The parts of `window.location` (plus `window.isSecureContext`) the decision reads. */
export interface PageAddress {
  protocol: string;
  hostname: string;
  port: string;
  pathname: string;
  search: string;
  hash: string;
  isSecureContext: boolean;
}

export interface SecureNotice {
  text: string;
  /** Where the link goes: the same page over https (null when there is no https name to offer). */
  href: string | null;
}

/** The notice for this page, or null when none is needed. */
export function secureNotice(page: PageAddress): SecureNotice | null {
  if (page.isSecureContext || page.protocol !== 'http:' || isLocalHostname(page.hostname)) return null;
  // A bare address (the old direct link) has no certificate behind it: say so, offer no link.
  if (isIpAddress(page.hostname)) return { text: 'This address is not secure and is closed. Use the https link you were given.', href: null };
  // The port is dropped: the https address is the standard one (443, behind the tunnel).
  return { text: 'This page is not secure. Use the https address:', href: `https://${page.hostname}${page.pathname}${page.search}${page.hash}` };
}
