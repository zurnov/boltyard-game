// Frame pacing simulation (issue #155): `npx tsx scripts/pace-sim.ts [--case=120:9] [--seconds=120] [--noise=0.12]`.
// The real FramePacer and ResolutionController on a fake vsync display (the display model of
// tests/framePacer.test.ts: one frame may queue behind the GPU), glued as PerfManager glues
// them, with no GPU timer (Chrome on the Mac). A rendered frame costs `gpu` ms (scaled by the
// render scale's area, 15 % fixed) and 3 ms of main thread, each with seeded noise (±noise, SD),
// and a slow ±8 % scene drift over 9 s. Prints per display rate (60 / 120 / 144 Hz) and GPU
// cost, after the first 10 s: the rendered-interval mean / SD / p95, cadence breaks per second
// (an interval of a different whole number of vsyncs than the one before: each late frame
// counts twice, each rate switch once), late frames (longer than the divisor in effect), the
// pacer's rate switches and the final render scale.
import { FramePacer } from '../src/client/render/perf/framePacer.ts';
import { ResolutionController } from '../src/client/render/perf/resolutionController.ts';

const opt = Object.fromEntries(
  process.argv
    .slice(2)
    .filter((a) => a.startsWith('--'))
    .map((a) => {
      const i = a.indexOf('=');
      return i < 0 ? [a.slice(2), '1'] : [a.slice(2, i), a.slice(i + 1)];
    }),
) as Record<string, string>;

/** Seeded RNG (mulberry32). */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Render {
  t: number;
  /** Divisor in effect when the callback decided to render. */
  div: number;
}

function simulate(hz: number, gpu: number, noise: number, seconds: number, seed = 1) {
  const r = rng(seed);
  const gauss = (): number => Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r());
  const vsync = 1000 / hz;
  const pacer = new FramePacer();
  const ctl = new ResolutionController();
  ctl.setFloor(0.7);
  let t = 0;
  let gpuFree = 0;
  let lastFrame = 0;
  const renders: Render[] = [];
  const switchesAt: number[] = [];
  let lastDiv = 1;
  while (t < seconds * 1000) {
    let earliest = t + 0.01;
    const div = pacer.divisor;
    if (pacer.callback(t)) {
      const drift = 1 + 0.08 * Math.sin((2 * Math.PI * t) / 9000);
      const s = ctl.scale;
      const g = Math.max(0.5, gpu * drift * (0.15 + 0.85 * s * s) * (1 + noise * gauss()));
      const cpu = Math.max(0.3, 3 * (1 + noise * gauss()));
      pacer.cpu(cpu);
      renders.push({ t, div });
      // PerfManager.frameEnd: the target (60 by default), then the controller's budget
      pacer.setTarget(60);
      ctl.setTarget(pacer.budgetFps(), t, pacer.displayMs);
      if (lastFrame) ctl.sample(t, t - lastFrame, null, cpu);
      lastFrame = t;
      gpuFree = Math.max(gpuFree, t + cpu) + g;
      earliest = Math.max(t + cpu, gpuFree - vsync);
    }
    if (pacer.divisor !== lastDiv) {
      switchesAt.push(t);
      lastDiv = pacer.divisor;
    }
    let next = t + vsync;
    while (next < earliest) next += vsync;
    t = next;
  }
  return { renders, switchesAt, scale: ctl.scale, vsync };
}

function stats(rs: Render[], from: number, vsync: number) {
  const g: number[] = [];
  const k: number[] = [];
  let late = 0;
  for (let i = 1; i < rs.length; i++) {
    if (rs[i - 1]!.t < from) continue;
    const ms = rs[i]!.t - rs[i - 1]!.t;
    g.push(ms);
    k.push(Math.round(ms / vsync));
    if (ms >= (rs[i]!.div + 0.5) * vsync) late++;
  }
  const secs = (rs[rs.length - 1]!.t - from) / 1000;
  const mean = g.reduce((a, b) => a + b, 0) / g.length;
  const sd = Math.sqrt(g.reduce((a, b) => a + (b - mean) ** 2, 0) / g.length);
  const p95 = [...g].sort((a, b) => a - b)[Math.floor(0.95 * (g.length - 1))]!;
  let breaks = 0;
  for (let i = 1; i < k.length; i++) if (k[i] !== k[i - 1]) breaks++;
  return { mean, sd, p95, breaksPerS: breaks / secs, latePct: (100 * late) / g.length };
}

const seconds = Number(opt.seconds ?? 120);
const noise = Number(opt.noise ?? 0.12);
const cases: [number, number][] = [];
if (opt.case) {
  const [hz, gpu] = opt.case.split(':').map(Number);
  cases.push([hz!, gpu!]);
} else for (const hz of [60, 120, 144]) for (const gpu of [6, 7.5, 8, 9, 10, 12, 14, 15, 16, 17, 19]) cases.push([hz, gpu]);
const pad = (v: number | string, n: number): string => String(v).padStart(n);
console.log('  hz   gpu |   fps   mean    sd   p95 | breaks/s  late % | switches (after 10 s)  scale');
for (const [hz, gpu] of cases) {
  const s = simulate(hz, gpu, noise, seconds);
  const st = stats(s.renders, 10000, s.vsync);
  const after = s.switchesAt.filter((t) => t > 10000).length;
  console.log(
    `${pad(hz, 4)} ${pad(gpu, 5)} | ${pad((1000 / st.mean).toFixed(1), 5)} ${pad(st.mean.toFixed(2), 6)} ${pad(st.sd.toFixed(2), 5)} ${pad(st.p95.toFixed(1), 5)} | ${pad(st.breaksPerS.toFixed(2), 8)} ${pad(st.latePct.toFixed(1), 7)} | ${pad(s.switchesAt.length, 4)} (${pad(after, 3)})              ${s.scale.toFixed(2)}`,
  );
}
