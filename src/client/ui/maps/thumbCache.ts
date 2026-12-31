// Map thumbnails, the picture cache: which pictures to ask the drawing worker for, in what order,
// and which images show each one. No DOM here: mapThumbs.ts passes the real Worker, blob URLs,
// IntersectionObserver and requestIdleCallback in; tests/thumbCache.test.ts passes fakes.
//
// - A picture (map, size, pixel ratio) is asked for once; its blob URL is shared by every image of
//   that map and size. An image is queued when it first becomes visible, or at once when eager;
//   prefetches go after every picture someone is looking at.
// - At most IN_FLIGHT requests are at the worker at a time, so a picture someone looks at never
//   waits behind a long list of prefetches.
// - release() forgets everything (revoking the URLs), disconnects the observer and ends the
//   worker; a reply that arrives afterwards is dropped.
// - If the worker cannot start (no module workers) or fails (its script did not load, e.g. a page
//   kept open across a deploy), drawing is switched off for the page: every image keeps its
//   placeholder and no call here throws into a picker.

/** To the drawing worker (thumbWorker.ts): a picture of map `id`, w x h CSS px at `ratio`. */
export interface ThumbRequest {
  key: string;
  id: string;
  w: number;
  h: number;
  ratio: number;
}
/** From the worker: the PNG and its times (`draw` = plan + paint, `ready` = encoded), or an error. */
export type ThumbReply = { key: string; blob: Blob; draw: number; ready: number } | { key: string; error: string };

/** What the cache needs of an <img>. */
export interface PictureEl {
  src: string;
  dataset: Record<string, string | undefined>;
  readonly isConnected: boolean;
}

/** One picture: map `id` at `size` (a name), w x h CSS px drawn at `ratio`. */
export interface ThumbJob {
  id: string;
  size: string;
  w: number;
  h: number;
  ratio: number;
}

export interface WorkerLike {
  postMessage(m: ThumbRequest): void;
  terminate(): void;
  onmessage: ((e: { data: ThumbReply }) => void) | null;
  onerror: ((e: unknown) => void) | null;
}

export interface ObserverLike {
  observe(el: PictureEl): void;
  unobserve(el: PictureEl): void;
  disconnect(): void;
}

export interface CacheDeps {
  /** Starts the drawing worker (called on the first request after a release). */
  makeWorker(): WorkerLike;
  createUrl(blob: Blob): string;
  revokeUrl(url: string): void;
  /** Watches images and reports each one when it first becomes visible. */
  makeObserver(onVisible: (el: PictureEl) => void): ObserverLike;
  idle(cb: () => void): void;
}

export interface ThumbCache {
  /** Shows the picture in `el`: at once if drawn, else when `el` is visible (or now if `eager`). */
  show(el: PictureEl, job: ThumbJob, eager?: boolean): void;
  /** Queues pictures behind everything someone is looking at. */
  prefetch(jobs: ThumbJob[]): void;
  /** Forgets every picture, the queue and the watched images, and ends the worker. */
  release(): void;
  /** False once the worker could not start or failed: pictures stay placeholders for the page. */
  readonly available: boolean;
}

const IN_FLIGHT = 2;

interface Picture {
  url: string;
  draw: number;
  ready: number;
}
interface Queued extends ThumbJob {
  key: string;
  pre: boolean;
}

const keyOf = (j: ThumbJob): string => `${j.id}/${j.size}@${j.ratio}x`;

function setPicture(el: PictureEl, pic: Picture): void {
  el.src = pic.url;
  el.dataset.drawn = '1';
  el.dataset.drawMs = String(pic.draw);
  el.dataset.readyMs = String(pic.ready);
}

export function createThumbCache(deps: CacheDeps): ThumbCache {
  const done = new Map<string, Picture>();
  const waiting = new Map<string, Set<PictureEl>>();
  const queued = new Set<string>();
  const queue: Queued[] = [];
  const atWorker = new Set<string>();
  const jobOf = new WeakMap<PictureEl, Queued>();
  let worker: WorkerLike | null = null;
  let observer: ObserverLike | null = null;
  let pruning = false;
  let available = true;

  /** The worker cannot draw: stop for the page, settle everything pending, keep placeholders. */
  function giveUp(why: unknown): void {
    if (!available) return;
    available = false;
    console.warn('map thumbnails off for this page:', why);
    try {
      worker?.terminate();
    } catch {
      /* already gone */
    }
    worker = null;
    atWorker.clear();
    queued.clear();
    queue.length = 0;
    waiting.clear();
    observer?.disconnect();
    observer = null;
  }

  function onReply(from: WorkerLike, r: ThumbReply): void {
    if (from !== worker || !atWorker.delete(r.key)) return; // from before a release
    queued.delete(r.key);
    if ('error' in r) console.warn(`map thumbnail ${r.key} not drawn: ${r.error}`);
    else {
      const pic = { url: deps.createUrl(r.blob), draw: r.draw, ready: r.ready };
      done.set(r.key, pic);
      for (const el of waiting.get(r.key) ?? []) {
        observer?.unobserve(el);
        setPicture(el, pic);
      }
    }
    waiting.delete(r.key);
    pump();
  }

  function startWorker(): WorkerLike {
    const w = deps.makeWorker();
    w.onmessage = (e) => onReply(w, e.data);
    w.onerror = (e) => w === worker && giveUp(e);
    return w;
  }

  function pump(): void {
    try {
      while (available && atWorker.size < IN_FLIGHT && queue.length) {
        const j = queue.shift()!;
        worker ??= startWorker();
        atWorker.add(j.key);
        worker.postMessage({ key: j.key, id: j.id, w: j.w, h: j.h, ratio: j.ratio });
      }
    } catch (e) {
      giveUp(e);
    }
  }

  function enqueue(j: Queued, first = false): void {
    if (done.has(j.key)) return;
    if (queued.has(j.key)) {
      // Already waiting as a prefetch: someone is looking at it now, move it up.
      const i = queue.findIndex((q) => q.key === j.key);
      if (i < 0 || !queue[i]!.pre || j.pre) return;
      queue.splice(i, 1);
    }
    queued.add(j.key);
    if (first) queue.unshift(j);
    else if (j.pre) queue.push(j);
    else {
      const i = queue.findIndex((q) => q.pre);
      queue.splice(i < 0 ? queue.length : i, 0, j);
    }
    pump();
  }

  /** Lists re-render (lobby updates rebuild rows): forget images that left the page undrawn. */
  function prune(): void {
    if (pruning) return;
    pruning = true;
    deps.idle(() => {
      pruning = false;
      for (const [key, set] of waiting) {
        for (const el of set)
          if (!el.isConnected) {
            observer?.unobserve(el);
            set.delete(el);
          }
        if (!set.size) waiting.delete(key);
      }
    });
  }

  return {
    show(el, job, eager = false) {
      if (!available) return;
      try {
        const j: Queued = { ...job, key: keyOf(job), pre: false };
        const pic = done.get(j.key);
        if (pic) return setPicture(el, pic);
        let set = waiting.get(j.key);
        if (!set) waiting.set(j.key, (set = new Set()));
        set.add(el);
        if (eager) enqueue(j, true);
        else {
          observer ??= deps.makeObserver((seen) => {
            observer?.unobserve(seen);
            const q = jobOf.get(seen);
            if (q) enqueue(q);
          });
          jobOf.set(el, j);
          observer.observe(el);
        }
        prune();
      } catch (e) {
        giveUp(e);
      }
    },
    prefetch(jobs) {
      if (!available) return;
      try {
        for (const job of jobs) enqueue({ ...job, key: keyOf(job), pre: true });
      } catch (e) {
        giveUp(e);
      }
    },
    release() {
      worker?.terminate();
      worker = null;
      atWorker.clear();
      for (const pic of done.values()) deps.revokeUrl(pic.url);
      done.clear();
      waiting.clear();
      queued.clear();
      queue.length = 0;
      observer?.disconnect();
      observer = null;
    },
    get available() {
      return available;
    },
  };
}
