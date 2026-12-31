// Map thumbnails, the picture cache and its lifecycle (ui/maps/thumbCache.ts), driven through its
// public interface with plain fakes for the worker, blob URLs, the visibility observer and idle
// callbacks. The pickers must keep working when the worker cannot start or dies.

import { describe, expect, it } from 'vitest';
import { createThumbCache, type CacheDeps, type PictureEl, type ThumbJob, type ThumbReply, type ThumbRequest } from '../src/client/ui/maps/thumbCache';

class FakeWorker {
  posts: ThumbRequest[] = [];
  terminated = false;
  onmessage: ((e: { data: ThumbReply }) => void) | null = null;
  onerror: ((e: unknown) => void) | null = null;
  postMessage(m: ThumbRequest): void {
    this.posts.push(m);
  }
  terminate(): void {
    this.terminated = true;
  }
  /** The worker answers the i-th request it was sent. */
  reply(i: number): void {
    this.onmessage?.({ data: { key: this.posts[i]!.key, blob: new Blob(['png']), draw: 1, ready: 2 } });
  }
}

class FakeObserver {
  watched = new Set<PictureEl>();
  disconnected = false;
  constructor(readonly onVisible: (el: PictureEl) => void) {}
  observe(el: PictureEl): void {
    this.watched.add(el);
  }
  unobserve(el: PictureEl): void {
    this.watched.delete(el);
  }
  disconnect(): void {
    this.disconnected = true;
    this.watched.clear();
  }
}

function harness(opts: { workerThrows?: boolean } = {}) {
  const workers: FakeWorker[] = [];
  const urls: string[] = [];
  const revoked: string[] = [];
  const observers: FakeObserver[] = [];
  const idle: (() => void)[] = [];
  const deps: CacheDeps = {
    makeWorker: () => {
      if (opts.workerThrows) throw new TypeError('Module scripts are not supported in workers');
      const w = new FakeWorker();
      workers.push(w);
      return w;
    },
    createUrl: () => {
      urls.push(`blob:${urls.length}`);
      return urls.at(-1)!;
    },
    revokeUrl: (u) => revoked.push(u),
    makeObserver: (onVisible) => {
      const o = new FakeObserver(onVisible);
      observers.push(o);
      return o;
    },
    idle: (cb) => idle.push(cb),
  };
  return { cache: createThumbCache(deps), workers, urls, revoked, observers, idle };
}

const BLANK = 'blank';
const img = (): PictureEl => ({ src: BLANK, dataset: {}, isConnected: true });
const job = (id: string, size = 'card'): ThumbJob => ({ id, size, w: 180, h: 120, ratio: 2 });

describe('map thumbnail cache', () => {
  it('asks the worker once for a picture and shares its URL with every image of that map and size', () => {
    const h = harness();
    const a = img();
    const b = img();
    h.cache.show(a, job('gulch2'), true);
    h.cache.show(b, job('gulch2'), true);
    expect(h.workers[0]!.posts).toEqual([{ key: 'gulch2/card@2x', id: 'gulch2', w: 180, h: 120, ratio: 2 }]);
    h.workers[0]!.reply(0);
    expect([a.src, b.src]).toEqual(['blob:0', 'blob:0']);
    const c = img();
    h.cache.show(c, job('gulch2'));
    expect(c.src).toBe('blob:0');
    expect(h.workers[0]!.posts).toHaveLength(1);
  });

  it('keeps at most two requests at the worker; the next goes when one is answered', () => {
    const h = harness();
    for (const id of ['a', 'b', 'c', 'd', 'e']) h.cache.show(img(), job(id), true);
    const w = h.workers[0]!;
    expect(w.posts).toHaveLength(2);
    w.reply(0);
    expect(w.posts).toHaveLength(3);
    w.reply(1);
    w.reply(2);
    expect(w.posts).toHaveLength(5);
  });

  it('release() revokes every URL, disconnects the observer and ends the worker', () => {
    const h = harness();
    h.cache.show(img(), job('a'), true);
    h.cache.show(img(), job('b'), true);
    h.cache.show(img(), job('c')); // waiting to be seen: the observer exists
    h.workers[0]!.reply(0);
    h.workers[0]!.reply(1);
    h.cache.release();
    expect(h.revoked.sort()).toEqual(['blob:0', 'blob:1']);
    expect(h.observers[0]!.disconnected).toBe(true);
    expect(h.workers[0]!.terminated).toBe(true);
    // Afterwards a picture is asked for again, from a new worker.
    h.cache.show(img(), job('a'), true);
    expect(h.workers).toHaveLength(2);
  });

  it('drops a reply that arrives after release()', () => {
    const h = harness();
    const a = img();
    h.cache.show(a, job('a'), true);
    h.cache.release();
    h.workers[0]!.reply(0);
    expect(a.src).toBe(BLANK);
    expect(h.urls).toEqual([]);
  });

  it('a worker that cannot start leaves placeholders, never throws into a picker and stays off', () => {
    const h = harness({ workerThrows: true });
    const a = img();
    const b = img();
    expect(() => {
      h.cache.show(a, job('a'), true);
      h.cache.prefetch([job('b'), job('c')]);
      h.cache.show(b, job('d'));
      for (const o of h.observers) o.onVisible(b);
    }).not.toThrow();
    expect([a.src, b.src]).toEqual([BLANK, BLANK]);
    expect(h.cache.available).toBe(false);
    // Off for the page: a later picker neither tries again nor throws.
    h.cache.release();
    expect(() => h.cache.show(img(), job('a'), true)).not.toThrow();
    expect(h.cache.available).toBe(false);
  });

  it('a worker error (its script failed to load) settles everything pending and stops drawing', () => {
    const h = harness();
    const els = [img(), img(), img()];
    els.forEach((el, i) => h.cache.show(el, job(`m${i}`), true));
    const w = h.workers[0]!;
    expect(() => w.onerror?.({ type: 'error' })).not.toThrow();
    expect(w.terminated).toBe(true);
    expect(h.cache.available).toBe(false);
    expect(els.map((el) => el.src)).toEqual([BLANK, BLANK, BLANK]);
    h.cache.show(img(), job('m3'), true);
    expect(h.workers).toHaveLength(1);
    expect(w.posts).toHaveLength(2);
  });
});
