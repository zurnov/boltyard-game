// Which addresses count as "this machine or the home network". Shared by the server (/status
// is answered only to such callers; plain-HTTP origins elsewhere are warned about) and the
// client (plain http:// is fine there for development, issue #41).

/** Loopback or a private (home / container network) address — the only callers that may read /status. */
export function isPrivateAddress(ip: string): boolean {
  const a = ip.toLowerCase();
  if (a === '::1' || a.startsWith('fe80:') || /^f[cd][0-9a-f]{2}:/.test(a)) return true;
  const m = /^(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(a);
  if (!m) return false;
  const [x, y] = [Number(m[1]), Number(m[2])];
  return x === 127 || x === 10 || (x === 172 && y >= 16 && y <= 31) || (x === 192 && y === 168) || (x === 169 && y === 254);
}

/** A URL host name in one spelling: lower case, IPv6 without brackets, no trailing dot. */
const bareHost = (hostname: string): string => hostname.toLowerCase().replace(/^\[(.*)\]$/, '$1').replace(/\.$/, '');

/** An IP address rather than a name (IPv4 dotted, or any IPv6). */
export function isIpAddress(hostname: string): boolean {
  const h = bareHost(hostname);
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(h) || h.includes(':');
}

/** A host name (as in a URL, IPv6 in brackets or not) on this machine or the home network. */
export function isLocalHostname(hostname: string): boolean {
  const h = bareHost(hostname);
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local')) return true;
  return isPrivateAddress(h);
}

/** A host name that only this machine can reach. */
export function isLoopbackHostname(hostname: string): boolean {
  const h = bareHost(hostname);
  return h === 'localhost' || h === '::1' || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h);
}
