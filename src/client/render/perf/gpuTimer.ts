// GPU time of each rendered frame via EXT_disjoint_timer_query_webgl2, when the browser
// exposes it (Chrome on most desktops; not Safari, often not Firefox). Results arrive a few
// frames late and are read without stalling. `lastMs` is null when unsupported.

interface TimerExt {
  TIME_ELAPSED_EXT: number;
  GPU_DISJOINT_EXT: number;
}

export class GpuTimer {
  readonly supported: boolean;
  /** GPU time of the most recent finished frame, ms (null: none yet / unsupported). */
  lastMs: number | null = null;
  private readonly gl: WebGL2RenderingContext | null;
  private readonly ext: TimerExt | null;
  private readonly pending: WebGLQuery[] = [];
  private readonly free: WebGLQuery[] = [];
  private running: WebGLQuery | null = null;

  constructor(gl: WebGLRenderingContext | WebGL2RenderingContext) {
    const gl2 = typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext ? gl : null;
    this.gl = gl2;
    this.ext = gl2 ? (gl2.getExtension('EXT_disjoint_timer_query_webgl2') as TimerExt | null) : null;
    this.supported = !!this.ext;
  }

  begin(): void {
    const gl = this.gl;
    if (!gl || !this.ext || this.running) return;
    this.poll();
    if (this.pending.length >= 4) return; // results lagging: skip this frame
    const q = this.free.pop() ?? gl.createQuery();
    if (!q) return;
    gl.beginQuery(this.ext.TIME_ELAPSED_EXT, q);
    this.running = q;
  }

  end(): void {
    const gl = this.gl;
    if (!gl || !this.ext || !this.running) return;
    gl.endQuery(this.ext.TIME_ELAPSED_EXT);
    this.pending.push(this.running);
    this.running = null;
  }

  private poll(): void {
    const gl = this.gl!;
    const ext = this.ext!;
    while (this.pending.length) {
      const q = this.pending[0]!;
      if (!gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) break;
      this.pending.shift();
      const disjoint = gl.getParameter(ext.GPU_DISJOINT_EXT) as boolean;
      if (!disjoint) this.lastMs = (gl.getQueryParameter(q, gl.QUERY_RESULT) as number) / 1e6;
      this.free.push(q);
    }
  }
}
