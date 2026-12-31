// SampleBank: loads public/audio/manifest.json and decodes every sound file in the background
// (a few at a time) once the AudioContext exists, i.e. after the first user gesture. Nothing
// waits for it: until a sound has decoded, or if its file fails to load, playing it is silent.

export interface ManifestSound {
  category: string;
  loop: boolean;
  files: { file: string; bytes: number; seconds: number }[];
}

export interface AudioManifest {
  format: string;
  totalBytes: number;
  sounds: Record<string, ManifestSound>;
}

export interface Sample {
  buffer: AudioBuffer;
  /** Loops only: the audible span (the encoder pads both ends of an MP3 with silence). */
  loopStart: number;
  loopEnd: number;
}

export interface SoundEntry {
  category: string;
  loop: boolean;
  /** Decoded variants (may be fewer than in the manifest while loading or after a failure). */
  samples: Sample[];
}

/** Where the built sounds are served (Vite copies public/audio to <base>/audio). */
export const AUDIO_BASE = `${import.meta.env.BASE_URL ?? '/'}audio/`;

export class SampleBank {
  manifest: AudioManifest | null = null;
  readonly entries = new Map<string, SoundEntry>();
  loaded = 0;
  failed: string[] = [];
  /** Resolves when every file has been tried (never rejects). */
  readonly ready: Promise<void>;

  constructor(private ac: BaseAudioContext, private base = AUDIO_BASE) {
    this.ready = this.load().catch((e: unknown) => {
      this.failed.push(`manifest: ${String(e)}`);
    });
  }

  get(id: string): SoundEntry | undefined {
    const e = this.entries.get(id);
    return e && e.samples.length ? e : undefined;
  }

  private async load(): Promise<void> {
    const res = await fetch(`${this.base}manifest.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const m = (await res.json()) as AudioManifest;
    this.manifest = m;
    const jobs: { id: string; file: string; index: number }[] = [];
    for (const [id, s] of Object.entries(m.sounds)) {
      this.entries.set(id, { category: s.category, loop: s.loop, samples: [] });
      s.files.forEach((f, index) => jobs.push({ id, file: f.file, index }));
    }
    let next = 0;
    const worker = async (): Promise<void> => {
      while (next < jobs.length) {
        const j = jobs[next++]!;
        try {
          const r = await fetch(this.base + j.file);
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          const buffer = await this.ac.decodeAudioData(await r.arrayBuffer());
          const e = this.entries.get(j.id)!;
          e.samples.push({ buffer, ...(e.loop ? audibleSpan(buffer) : { loopStart: 0, loopEnd: buffer.duration }) });
          this.loaded++;
        } catch (err) {
          this.failed.push(`${j.file}: ${String(err)}`);
        }
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
  }
}

/** First and last audible sample of a buffer, in seconds. */
export function audibleSpan(b: AudioBuffer): { loopStart: number; loopEnd: number } {
  const d = b.getChannelData(0);
  let a = 0;
  let z = d.length - 1;
  while (a < z && Math.abs(d[a]!) < 1e-4) a++;
  while (z > a && Math.abs(d[z]!) < 1e-4) z--;
  return { loopStart: a / b.sampleRate, loopEnd: (z + 1) / b.sampleRate };
}
