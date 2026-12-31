// Issue #52: /status and /metrics answer only callers on this machine or the home network. Behind
// the Cloudflare Tunnel every request reaches the server from 127.0.0.1, so the socket's address
// alone says nothing: a request a proxy forwarded counts only by the address the proxy names.

import { describe, expect, it } from 'vitest';
import { localCaller } from '../server/serveConfig';

const direct = { trustProxy: false };
const behindProxy = { trustProxy: true };

describe('who may read /status and /metrics', () => {
  it('curl on this machine, straight to the port: yes', () => {
    expect(localCaller({ remoteAddress: '127.0.0.1', headers: {} }, direct)).toBe(true);
    expect(localCaller({ remoteAddress: '::ffff:127.0.0.1', headers: {} }, behindProxy)).toBe(true);
    expect(localCaller({ remoteAddress: '::1', headers: {} }, behindProxy)).toBe(true);
  });

  it('a machine on the home network, straight to the port: yes', () => {
    expect(localCaller({ remoteAddress: '192.168.1.20', headers: {} }, direct)).toBe(true);
  });

  it('an address on the internet, straight to the port: no', () => {
    expect(localCaller({ remoteAddress: '203.0.113.9', headers: {} }, direct)).toBe(false);
    expect(localCaller({ remoteAddress: undefined, headers: {} }, direct)).toBe(false);
  });

  it('through the tunnel (TRUST_PROXY=1): the visitor the proxy names is on the internet, so no', () => {
    const headers = { 'x-forwarded-for': '203.0.113.9', 'cf-connecting-ip': '203.0.113.9', 'cf-ray': '8f00-AMS' };
    expect(localCaller({ remoteAddress: '127.0.0.1', headers }, behindProxy)).toBe(false);
  });

  it('a visitor who fakes X-Forwarded-For: 127.0.0.1 is still named last by the proxy: no', () => {
    const headers = { 'x-forwarded-for': '127.0.0.1, 203.0.113.9', 'cf-connecting-ip': '203.0.113.9' };
    expect(localCaller({ remoteAddress: '127.0.0.1', headers }, behindProxy)).toBe(false);
  });

  it('a forwarded request while TRUST_PROXY is off: the proxy may be the tunnel, so no', () => {
    expect(localCaller({ remoteAddress: '127.0.0.1', headers: { 'x-forwarded-for': '192.168.1.20' } }, direct)).toBe(false);
    expect(localCaller({ remoteAddress: '127.0.0.1', headers: { 'cf-connecting-ip': '203.0.113.9' } }, direct)).toBe(false);
    expect(localCaller({ remoteAddress: '127.0.0.1', headers: { forwarded: 'for=203.0.113.9' } }, direct)).toBe(false);
  });

  it('proxy headers without X-Forwarded-For (TRUST_PROXY=1): nothing names the visitor, so no', () => {
    expect(localCaller({ remoteAddress: '127.0.0.1', headers: { 'cf-connecting-ip': '127.0.0.1' } }, behindProxy)).toBe(false);
  });

  it('a home-network proxy that names a home-network visitor (TRUST_PROXY=1): yes', () => {
    expect(localCaller({ remoteAddress: '127.0.0.1', headers: { 'x-forwarded-for': '192.168.1.20' } }, behindProxy)).toBe(true);
  });

  it('a faked X-Forwarded-For sent straight to an open port (TRUST_PROXY=1, HOST=0.0.0.0): the socket is on the internet, so no', () => {
    expect(localCaller({ remoteAddress: '203.0.113.9', headers: { 'x-forwarded-for': '192.168.1.20' } }, behindProxy)).toBe(false);
  });
});
