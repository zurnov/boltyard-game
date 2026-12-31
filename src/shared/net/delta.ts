// Snapshot delta coding for online play (Stage 6). Pure: no DOM, no Node.
//
// The server sends the world state as a JSON delta against the previous state it sent to
// the same client. WebSocket runs over TCP (reliable, in order), so "previous sent" is
// always what the client holds; no acks are needed for the delta chain.
//
// Numbers are quantised before diffing (millimetres / thousandths), which also stops tiny
// float noise from producing changes.
//
// Patch encoding (always unambiguous because every non-primitive patch is a wrapper):
//   primitive or array -> replace with this value
//   { s: value }       -> replace with this object
//   { o: {k: patch}, d?: [keys] } -> object: patch these keys, delete keys in d
//   { a: {i: patch} }  -> array of the same length: patch these indices

export type Patch = null | boolean | number | string | unknown[] | { s: unknown } | { o: Record<string, Patch>; d?: string[] } | { a: Record<string, Patch> };

type Obj = Record<string, unknown>;

function isObj(v: unknown): v is Obj {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/**
 * Rounding per key (1/scale): positions and velocities to centimetres, timers and gauges
 * that tick every frame to tenths (they would otherwise change in every snapshot). Every
 * other number keeps thousandths.
 */
export const KEY_SCALE: Record<string, number> = {
  pos: 100,
  vel: 100,
  energy: 10,
  sinceEnergyUse: 10,
  cooldown: 10,
  deviceCooldowns: 10,
  age: 10,
  traveled: 10,
  ttl: 10,
  timer: 100,
  // Stage 7: Churn spin level changes every tick while held; hundredths are plenty.
  spin: 100,
  // Issue #143: bloom (°) in 0.05° steps, its rest timer in tenths (it stops counting at rest).
  bloom: 20,
  bloomRest: 10,
};

/** Deep copy with every number rounded (KEY_SCALE, default thousandths). Drops undefined. */
export function quantize(v: unknown, scale = 1000): unknown {
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) return 0;
    const q = Math.round(v * scale) / scale;
    return q === 0 ? 0 : q; // no -0
  }
  if (Array.isArray(v)) return v.map((x) => quantize(x, scale));
  if (isObj(v)) {
    const out: Obj = {};
    for (const k of Object.keys(v)) {
      const x = v[k];
      if (x !== undefined && typeof x !== 'function') out[k] = quantize(x, KEY_SCALE[k] ?? (scale === 1000 ? 1000 : scale));
    }
    return out;
  }
  return v;
}

function hasObjects(a: unknown[]): boolean {
  for (const x of a) if (typeof x === 'object' && x !== null) return true;
  return false;
}

/** Patch that turns `a` into `b`, or undefined when they are equal. Inputs must be JSON-like. */
export function diff(a: unknown, b: unknown): Patch | undefined {
  if (a === b) return undefined;
  if (isObj(a) && isObj(b)) return diffObject(a, b, diff);
  if (Array.isArray(a) && Array.isArray(b) && a.length === b.length && hasObjects(b)) {
    const o: Record<string, Patch> = {};
    let n = 0;
    for (let i = 0; i < b.length; i++) {
      const p = diff(a[i], b[i]);
      if (p !== undefined) {
        o[i] = p;
        n++;
      }
    }
    return n ? { a: o } : undefined;
  }
  if (Array.isArray(a) && Array.isArray(b) && a.length === b.length) {
    let same = true;
    for (let i = 0; i < a.length && same; i++) same = a[i] === b[i];
    if (same) return undefined;
  }
  return setPatch(b);
}

/** Diffs of object children already made this snapshot, by (from, to) pair (diffViews). */
export type DiffMemo = Map<unknown, Map<unknown, Patch | undefined>>;

export function newDiffMemo(): DiffMemo {
  return new Map();
}

/**
 * Issue #131: diff(a, b) for two objects (one team's last and new view of the world), with the
 * diff of each pair of object children looked up in, or added to, `memo`. The views of one
 * snapshot share most children (only what one team is not told of differs), as do the views
 * last sent, so each team after the first diffs only the children that differ. Same patch as diff.
 */
export function diffViews(a: object, b: object, memo: DiffMemo): Patch | undefined {
  if (a === b) return undefined;
  return diffObject(a as Obj, b as Obj, (x, y) => {
    if (typeof x !== 'object' || x === null || typeof y !== 'object' || y === null) return diff(x, y);
    let row = memo.get(x);
    if (!row) memo.set(x, (row = new Map()));
    if (row.has(y)) return row.get(y);
    const p = diff(x, y);
    row.set(y, p);
    return p;
  });
}

/** The object patch from `a` to `b`, each kept key's child patch made by `child`. */
function diffObject(a: Obj, b: Obj, child: (x: unknown, y: unknown) => Patch | undefined): Patch | undefined {
  const o: Record<string, Patch> = {};
  let n = 0;
  for (const k of Object.keys(b)) {
    const p = k in a ? child(a[k], b[k]) : setPatch(b[k]);
    if (p !== undefined) {
      o[k] = p;
      n++;
    }
  }
  const d = Object.keys(a).filter((k) => !(k in b));
  if (n === 0 && d.length === 0) return undefined;
  return d.length ? { o, d } : { o };
}

function setPatch(b: unknown): Patch {
  if (b === null || typeof b === 'number' || typeof b === 'string' || typeof b === 'boolean') return b;
  if (Array.isArray(b)) return b;
  return { s: b };
}

const BAD_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/** Apply a patch to `base` (never mutated; unchanged subtrees are shared). */
export function applyPatch(base: unknown, p: Patch): unknown {
  if (p === null || typeof p !== 'object') return p;
  if (Array.isArray(p)) return clone(p);
  if ('s' in p) return clone(p.s);
  if ('o' in p) {
    const src = isObj(base) ? base : {};
    const out: Obj = { ...src };
    for (const k of Object.keys(p.o)) {
      if (BAD_KEYS.has(k)) continue;
      out[k] = applyPatch(src[k], p.o[k]!);
    }
    if (p.d) for (const k of p.d) delete out[k];
    return out;
  }
  if ('a' in p) {
    const src = Array.isArray(base) ? base : [];
    const out = src.slice();
    for (const k of Object.keys(p.a)) {
      const i = Number(k);
      if (Number.isInteger(i) && i >= 0 && i < out.length) out[i] = applyPatch(src[i], p.a[k]!);
    }
    return out;
  }
  return base;
}

function clone<T>(v: T): T {
  return v === undefined ? v : (JSON.parse(JSON.stringify(v)) as T);
}
