// Issue #71: the battle's shader programs compile behind the match loading screen, and the first
// battle frame is not rendered before that finishes or times out. Driven through the loading
// sequence's public function with a fake renderer whose compile the test resolves by hand.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { COMPILE_PROGRESS, COMPILE_TIMEOUT_MS, finishMatchLoading, type MatchLoadingSteps } from '../src/client/render/battleWarmup';

/** A renderer whose battle compile stays pending until the test settles it. */
class FakeRenderer {
  compiles = 0;
  frames = 0;
  private settle: { resolve: () => void; reject: (e: unknown) => void } | null = null;
  compileBattle(): Promise<void> {
    this.compiles++;
    return new Promise((resolve, reject) => (this.settle = { resolve, reject }));
  }
  finishCompile(): void {
    this.settle?.resolve();
  }
  failCompile(err: unknown): void {
    this.settle?.reject(err);
  }
  render(): void {
    this.frames++;
  }
}

function setup(over: Partial<MatchLoadingSteps> = {}) {
  const renderer = new FakeRenderer();
  const log: string[] = [];
  const progress: Array<[number, string]> = [];
  let current = true;
  const steps: MatchLoadingSteps = {
    renderer,
    build: () => log.push(`build (compiles so far: ${renderer.compiles})`),
    progress: (f, text) => progress.push([f, text]),
    isCurrent: () => current,
    // the real first battle frame, rendered while the loading screen still covers it
    warmUp: () => {
      log.push('warm-up');
      renderer.render();
    },
    // the browser's next animation frame, still behind the loading screen
    nextFrame: () => {
      log.push('next frame');
      return Promise.resolve();
    },
    // the game's loop renders battle frames from here on
    start: () => {
      log.push('start');
      renderer.render();
    },
    ...over,
  };
  return { renderer, log, progress, steps, supersede: () => (current = false) };
}

/** Let pending promise callbacks run. */
const flush = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

describe('finishMatchLoading (battle shaders behind the loading screen)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('builds the battle views first, renders no battle frame until the compile finishes, then a hidden warm-up frame, then starts', async () => {
    const { renderer, log, steps } = setup();
    const done = finishMatchLoading(steps);
    await flush();
    expect(log).toEqual(['build (compiles so far: 0)']);
    expect(renderer.compiles).toBe(1);
    expect(renderer.frames).toBe(0);
    await vi.advanceTimersByTimeAsync(500);
    expect(renderer.frames).toBe(0);
    renderer.finishCompile();
    const result = await done;
    expect(result.outcome).toBe('compiled');
    expect(log).toEqual(['build (compiles so far: 0)', 'warm-up', 'next frame', 'start']);
  });

  it('starts the battle after 3 s when the compile never finishes, with no hidden frame (a slow driver never blocks the match)', async () => {
    const { renderer, log, steps } = setup();
    const done = finishMatchLoading(steps);
    expect(COMPILE_TIMEOUT_MS).toBe(3000);
    await vi.advanceTimersByTimeAsync(COMPILE_TIMEOUT_MS - 1);
    expect(renderer.frames).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    const result = await done;
    expect(result.outcome).toBe('timed-out');
    // a hidden frame would compile what is left synchronously and hold the loading screen past the cap
    expect(log.slice(1)).toEqual(['start']);
    // a compile that finishes later does not start the battle a second time
    renderer.finishCompile();
    await flush();
    expect(log.slice(1)).toEqual(['start']);
  });

  it('starts the battle at once when the compile throws (no warm-up: the first frame compiles as before)', async () => {
    const { renderer, log, steps } = setup();
    const done = finishMatchLoading(steps);
    await flush();
    renderer.failCompile(new Error('context lost'));
    const result = await done;
    expect(result.outcome).toBe('failed');
    expect(log.slice(1)).toEqual(['start']);
  });

  it('starts the battle when the warm-up frame throws', async () => {
    const { renderer, log, steps } = setup({
      warmUp: () => {
        throw new Error('render failed');
      },
    });
    const done = finishMatchLoading(steps);
    await flush();
    renderer.finishCompile();
    const result = await done;
    expect(result.outcome).toBe('compiled');
    expect(log.slice(1)).toEqual(['next frame', 'start']);
  });

  it('waits for the next animation frame after the warm-up before starting (that frame still shows the loading screen)', async () => {
    let frame: () => void = () => {};
    const { renderer, log, steps } = setup({
      nextFrame: () => {
        log.push('next frame');
        return new Promise<void>((resolve) => (frame = resolve));
      },
    });
    const done = finishMatchLoading(steps);
    await flush();
    renderer.finishCompile();
    await flush();
    expect(log.slice(1)).toEqual(['warm-up', 'next frame']);
    frame();
    await done;
    expect(log.slice(1)).toEqual(['warm-up', 'next frame', 'start']);
  });

  it('does not start a battle that was replaced while waiting for that frame', async () => {
    let frame: () => void = () => {};
    const { renderer, log, steps, supersede } = setup({
      nextFrame: () => new Promise<void>((resolve) => (frame = resolve)),
    });
    const done = finishMatchLoading(steps);
    await flush();
    renderer.finishCompile();
    await flush();
    supersede();
    frame();
    const result = await done;
    expect(result.outcome).toBe('superseded');
    expect(log).not.toContain('start');
  });

  it('does not start a battle that was replaced or left while its shaders compiled', async () => {
    const { renderer, log, steps, supersede } = setup();
    const done = finishMatchLoading(steps);
    await flush();
    supersede();
    renderer.finishCompile();
    const result = await done;
    expect(result.outcome).toBe('superseded');
    expect(log).not.toContain('start');
    expect(renderer.frames).toBe(0);
  });

  it('tells the loading screen it is preparing the shaders, then full and ready just before the battle starts', async () => {
    const { renderer, progress, steps } = setup({ start: () => progress.push([-1, 'started']) });
    const done = finishMatchLoading(steps);
    await flush();
    expect(progress).toHaveLength(1);
    const [fraction, text] = progress[0]!;
    expect(fraction).toBe(COMPILE_PROGRESS);
    expect(fraction).toBeLessThan(1);
    expect(text).toMatch(/shader/i);
    renderer.finishCompile();
    await done;
    expect(progress.slice(1)).toEqual([
      [1, 'Ready'],
      [-1, 'started'],
    ]);
  });
});
