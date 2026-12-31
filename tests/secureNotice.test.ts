// Issue #41, the client side of "HTTPS and WSS only": a page opened over plain HTTP from a
// host on the internet shows a one-line "use the https address" notice with the link, instead
// of a game whose socket the server refuses. This machine and the home network stay allowed
// over plain http:// (npm run dev, play:lan, server:lan).

import { describe, expect, it } from 'vitest';
import { secureNotice } from '../src/client/net/secureNotice';

const page = (o: Partial<Parameters<typeof secureNotice>[0]>) => ({ protocol: 'http:', hostname: 'game.example.com', port: '', pathname: '/', search: '', hash: '', isSecureContext: false, ...o });

describe('the "use the https address" notice', () => {
  it('is not shown on the https page', () => {
    expect(secureNotice(page({ protocol: 'https:', isSecureContext: true }))).toBeNull();
  });

  it('is shown on a plain-HTTP page from a host on the internet, linking to the same page over https', () => {
    const n = secureNotice(page({}));
    expect(n).not.toBeNull();
    expect(n!.href).toBe('https://game.example.com/');
    expect(n!.text).toMatch(/https/i);
  });

  it('the link keeps the path, query and invite fragment, and drops the plain-HTTP port', () => {
    const n = secureNotice(page({ port: '8080', pathname: '/play', search: '?map=foundry2', hash: '#join=CODE' }));
    expect(n!.href).toBe('https://game.example.com/play?map=foundry2#join=CODE');
  });

  it('on a bare internet address (no name to offer over https) the notice has no link', () => {
    const n = secureNotice(page({ hostname: '203.0.113.7', port: '8080' }));
    expect(n).not.toBeNull();
    expect(n!.href).toBeNull();
    expect(secureNotice(page({ hostname: '[2001:db8::7]', port: '8080' }))!.href).toBeNull();
  });

  it('is not shown for development on this machine or the home network', () => {
    for (const hostname of ['localhost', '127.0.0.1', '[::1]', '192.168.1.20', '10.0.0.5', '172.20.3.4', 'boltyard.localhost', 'mypc.local']) {
      expect(secureNotice(page({ hostname, port: '5173', isSecureContext: hostname === 'localhost' })), hostname).toBeNull();
    }
  });
});
