// Text helpers with no DOM, so pure UI rules (part info, store showroom) can use them and be
// tested in Node. dom.ts re-exports them for the screens.

export function esc(s: unknown): string {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

export function fmt(n: number, digits = 0): string {
  return n.toLocaleString('en-US', { maximumFractionDigits: digits, minimumFractionDigits: digits });
}

/** A count and its noun in the right number: "1 robot", "0 robots", "1,200 shots" (issue #151). */
export function plural(n: number, noun: string): string {
  return `${fmt(n)} ${noun}${n === 1 ? '' : 's'}`;
}
