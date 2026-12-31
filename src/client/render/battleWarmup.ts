// Issue #71: the end of the match loading sequence. The battle lights the scene differently from
// the garage (three shadowed sun lights), so every lit material needs a new shader program; left
// to the first battle frame that is one long stall (3–3.4 s, then a second render of ~0.85 s, on a
// fresh headless Chrome on the RTX 3060 Ti; a 1.8 s frame in the online telemetry on the M1 Pro).
// Here the battle views are built, their programs compiled behind the loading screen
// (Renderer.compileBattle: compileAsync, parallel where the browser has KHR_parallel_shader_compile),
// then one hidden warm-up frame is rendered, and only then is the battle started. The game's loop
// renders no battle frame while the loading screen is up, so nothing races the compile.

/** What the sequence needs from the renderer (Renderer.compileBattle). */
export interface BattleCompiler {
  compileBattle(): Promise<void>;
}

export interface MatchLoadingSteps {
  renderer: BattleCompiler;
  /** Put the match's views into the scene (no frame may be rendered yet). */
  build: () => void;
  /** Loading screen progress. */
  progress: (fraction: number, text: string) => void;
  /** False once another match was started or the player left meanwhile. */
  isCurrent: () => boolean;
  /**
   * Render the battle's first frame (camera placed, sim not advanced) while the opaque loading
   * screen still covers it: the shadow-map, post-processing and depth programs compile() cannot
   * reach, and the first texture and buffer uploads, happen here instead of on a frame the player sees.
   */
  warmUp: () => void;
  /**
   * Resolves on the browser's next animation frame. The callback that follows a long task can
   * carry a timestamp from during it; that frame still shows the loading screen, so frame-time
   * measurements (performance overlay, telemetry) do not count the warm-up as a battle frame.
   */
  nextFrame: () => Promise<void>;
  /** Hide the loading screen and start the battle: its frames render from here on. */
  start: () => void;
}

/** Longest the loading screen waits for the compile before the battle starts anyway. */
export const COMPILE_TIMEOUT_MS = 3000;
/** Where the progress bar stands while the shaders compile (the scenery fills it up to here). */
export const COMPILE_PROGRESS = 0.95;

/**
 * compiled: every program ready, then one hidden warm-up frame. timed-out: still compiling after
 * COMPILE_TIMEOUT_MS; the battle starts at once and its first frames finish the rest. failed: the
 * compile threw, the first frame compiles as it did before #71. superseded: another match or the garage took over meanwhile,
 * nothing was started.
 */
export type MatchLoadingOutcome = 'compiled' | 'timed-out' | 'failed' | 'superseded';

export interface MatchLoadingResult {
  outcome: MatchLoadingOutcome;
  /** Time spent waiting for the compile, ms (performance overlay / console). */
  compileMs: number;
  /** Time the hidden warm-up frame took, ms (0 when none was rendered). */
  warmUpMs: number;
}

/** Build the battle views, compile their shaders and render one hidden frame behind the loading screen, then start the battle. */
export async function finishMatchLoading(steps: MatchLoadingSteps): Promise<MatchLoadingResult> {
  steps.build();
  steps.progress(COMPILE_PROGRESS, 'Warming up the shaders…');
  const t0 = performance.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<'timed-out'>((resolve) => (timer = setTimeout(() => resolve('timed-out'), COMPILE_TIMEOUT_MS)));
  const compiled = steps.renderer.compileBattle().then(
    () => 'compiled' as const,
    (err: unknown) => {
      console.info('[boltyard] battle shaders could not be compiled ahead; the first frame will', err);
      return 'failed' as const;
    },
  );
  const outcome = await Promise.race([compiled, timedOut]);
  clearTimeout(timer);
  const compileMs = performance.now() - t0;
  if (!steps.isCurrent()) return { outcome: 'superseded', compileMs, warmUpMs: 0 };
  // Only after a finished compile. After a timeout a hidden frame would compile what is left
  // synchronously and hold the loading screen past the cap (the battle's first frames finish it);
  // after a failed compile (a lost context, say) a render would only fail the same way.
  let warmUpMs = 0;
  if (outcome === 'compiled') {
    const t1 = performance.now();
    try {
      steps.warmUp();
    } catch (err) {
      console.info('[boltyard] the hidden warm-up frame failed; the battle starts anyway', err);
    }
    warmUpMs = performance.now() - t1;
    await steps.nextFrame();
    if (!steps.isCurrent()) return { outcome: 'superseded', compileMs, warmUpMs };
  }
  steps.progress(1, 'Ready');
  steps.start();
  return { outcome, compileMs, warmUpMs };
}
