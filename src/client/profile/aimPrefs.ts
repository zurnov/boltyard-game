// Mouse aim settings (issue #67). Pure; stored per device in the profile's settings
// (`settings.aim`, beside the older top-level `sensitivity` and `invertY`), never sent anywhere.
//
//   Raw mouse input   on by default: the pointer lock asks for unadjusted movement (no OS
//                     acceleration) where the browser has it, a plain lock where not (input.ts)
//   Sensitivity       0.05–5 (top-level `sensitivity`; was 0.2–3), with a number field and a
//                     "cm per 360° at <DPI>" readout (lookTransfer.ts cmPer360); `dpi` is only
//                     for that readout
//   Zoomed            0.3–1.5× while zoomed (0.6 = the old fixed value; lookTransfer.ts)
//   Invert X          a mouse moved right turns left

export interface AimPrefs {
  rawInput: boolean;
  zoomSens: number;
  invertX: boolean;
  /** The mouse's counts per inch, for the cm per 360° readout only. */
  dpi: number;
}

export const AIM_RANGES = {
  sensitivity: { min: 0.05, max: 5, step: 0.01 },
  zoomSens: { min: 0.3, max: 1.5, step: 0.05 },
  dpi: { min: 100, max: 32000, step: 50 },
} as const;

/** The default mouse sensitivity (profile/model.ts defaultSettings). */
export const DEFAULT_SENSITIVITY = 0.6;

export function defaultAimPrefs(): AimPrefs {
  return { rawInput: true, zoomSens: 0.6, invertX: false, dpi: 800 };
}

const clampNum = (v: unknown, r: { min: number; max: number }, d: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.max(r.min, Math.min(r.max, v)) : d);

/** A stored mouse sensitivity, clamped into 0.05–5 (nonsense: the default). */
export function normalizeSensitivity(v: unknown): number {
  return clampNum(v, AIM_RANGES.sensitivity, DEFAULT_SENSITIVITY);
}

/** Stored mouse aim settings, repaired value by value (a save from before #67 gets the defaults). */
export function normalizeAimPrefs(raw: unknown): AimPrefs {
  const d = defaultAimPrefs();
  const r = (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;
  return {
    rawInput: typeof r.rawInput === 'boolean' ? r.rawInput : d.rawInput,
    zoomSens: clampNum(r.zoomSens, AIM_RANGES.zoomSens, d.zoomSens),
    invertX: typeof r.invertX === 'boolean' ? r.invertX : d.invertX,
    dpi: Math.round(clampNum(r.dpi, AIM_RANGES.dpi, d.dpi)),
  };
}
