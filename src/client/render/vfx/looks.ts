// Per-weapon effect looks. Every barrel family gets its own silhouette (tracer type, muzzle
// flash, impact), and barrels inside a family differ by colour and weight so each of the 15
// reads distinctly. Unknown ids fall back by family, then to a generic rapid look.

import { getBarrel, isPart } from '../../../shared/catalog';

export type TracerKind = 'bolt' | 'beam' | 'zap' | 'jag' | 'none';
export type ImpactKind = 'spark' | 'zap' | 'ring' | 'pellet' | 'pierce';
export type TrailKind = 'smoke' | 'glow' | 'fizz' | 'needle' | 'tracer' | 'skip' | 'bomblet';

export interface ShotLook {
  tracer: TracerKind;
  color: string;
  width: number;
  life: number;
  boltLen: number;
  flash: number;
  flashColor: string;
  impact: ImpactKind;
  impactSize: number;
  smoke: number;
  shake: number;
}

export interface ProjectileLook {
  trail: TrailKind;
  color: string;
  head: number;
  smoke: string;
}

export interface BoomLook {
  scale: number;
  core: string;
  fire: string;
  smoke: string;
  sparks: string;
  debris: number;
  /** 'punch' = kinetic impact (no fireball): flash, ring, sparks, chips. Default fireball. */
  kind?: 'fire' | 'punch';
  /** Extra ground dust + thrown dirt (lob shells). */
  dust?: number;
}

const SHOT: Record<string, ShotLook> = {
  rivet: { tracer: 'bolt', color: '#ffd76a', width: 0.07, life: 0.09, boltLen: 2.6, flash: 0.42, flashColor: '#ffe08a', impact: 'spark', impactSize: 0.7, smoke: 0.15, shake: 0.02 },
  hammer: { tracer: 'bolt', color: '#ffa23a', width: 0.11, life: 0.1, boltLen: 3.4, flash: 0.62, flashColor: '#ffb84a', impact: 'spark', impactSize: 1, smoke: 0.3, shake: 0.04 },
  pepper: { tracer: 'bolt', color: '#ffc067', width: 0.05, life: 0.08, boltLen: 1.6, flash: 0.7, flashColor: '#ffcf7a', impact: 'pellet', impactSize: 0.6, smoke: 0.6, shake: 0.07 },
  slag: { tracer: 'bolt', color: '#ff7a3a', width: 0.09, life: 0.09, boltLen: 2.2, flash: 1.05, flashColor: '#ff9a4a', impact: 'pellet', impactSize: 1, smoke: 1, shake: 0.14 },
  zapper: { tracer: 'zap', color: '#5fe0ff', width: 0.09, life: 0.12, boltLen: 0, flash: 0.5, flashColor: '#8ff0ff', impact: 'zap', impactSize: 0.8, smoke: 0, shake: 0.02 },
  lancet: { tracer: 'beam', color: '#6ad8ff', width: 0.26, life: 0.32, boltLen: 0, flash: 0.9, flashColor: '#b4f4ff', impact: 'ring', impactSize: 1.2, smoke: 0, shake: 0.08 },
  dartline: { tracer: 'beam', color: '#bff8e8', width: 0.1, life: 0.24, boltLen: 0, flash: 0.55, flashColor: '#e0fff4', impact: 'ring', impactSize: 0.7, smoke: 0.2, shake: 0.04 },
  longshot: { tracer: 'beam', color: '#fff1c4', width: 0.2, life: 0.45, boltLen: 0, flash: 1.3, flashColor: '#fff4cc', impact: 'ring', impactSize: 1.5, smoke: 1, shake: 0.2 },
  piercer: { tracer: 'beam', color: '#c38bff', width: 0.17, life: 0.3, boltLen: 0, flash: 0.7, flashColor: '#dcb8ff', impact: 'pierce', impactSize: 1, smoke: 0.2, shake: 0.06 },
  // Content pack 1 (Stage 7)
  sparkler: { tracer: 'zap', color: '#a993ff', width: 0.055, life: 0.1, boltLen: 0, flash: 0.28, flashColor: '#b4a0ff', impact: 'zap', impactSize: 0.45, smoke: 0, shake: 0.05 },
  stitch: { tracer: 'bolt', color: '#ffd860', width: 0.085, life: 0.08, boltLen: 2.8, flash: 0.4, flashColor: '#fff0b0', impact: 'spark', impactSize: 0.75, smoke: 0.12, shake: 0.025 },
  churn: { tracer: 'bolt', color: '#ffb44a', width: 0.075, life: 0.085, boltLen: 2.8, flash: 0.5, flashColor: '#ffc860', impact: 'spark', impactSize: 0.8, smoke: 0.1, shake: 0.018 },
  arc: { tracer: 'jag', color: '#6cc4ff', width: 0.07, life: 0.16, boltLen: 0, flash: 0.5, flashColor: '#c8f0ff', impact: 'zap', impactSize: 1.1, smoke: 0, shake: 0.05 },
};

const FAMILY_SHOT: Record<string, string> = { rapid: 'rivet', pellets: 'pepper', precision: 'dartline', penetrating: 'piercer' };

export function shotLook(weaponId: string): ShotLook {
  const direct = SHOT[weaponId];
  if (direct) return direct;
  if (isPart(weaponId, 'barrel')) {
    const b = getBarrel(weaponId);
    if (b.energy) return b.family === 'precision' ? SHOT.lancet! : SHOT.zapper!;
    return SHOT[FAMILY_SHOT[b.family] ?? 'rivet']!;
  }
  // device shots (turrets)
  if (weaponId === 'pal') return { ...SHOT.rivet!, color: '#fff08a', flashColor: '#fff4a8' };
  return SHOT.rivet!;
}

const PROJ: Record<string, ProjectileLook> = {
  needle: { trail: 'needle', color: '#ff7ae0', head: 0.5, smoke: '#d8c8e8' },
  fizz: { trail: 'fizz', color: '#b8ff4a', head: 0.6, smoke: '#d8f0b0' },
  volley: { trail: 'smoke', color: '#ffb24a', head: 0.45, smoke: '#e8e2d8' },
  haymaker: { trail: 'smoke', color: '#ff8a2a', head: 0.85, smoke: '#d6cfc4' },
  lob: { trail: 'smoke', color: '#ff6a3a', head: 0.6, smoke: '#e0d8cc' },
  // Content pack 1 (Stage 7)
  skipper: { trail: 'skip', color: '#ffc27a', head: 0.42, smoke: '#e6ddd0' },
  slugger: { trail: 'tracer', color: '#ffdf9a', head: 0.5, smoke: '#ddd6cc' },
  thumper: { trail: 'smoke', color: '#ff9a4a', head: 0.62, smoke: '#d8d0c4' },
  scatterpack: { trail: 'smoke', color: '#ffb05a', head: 0.66, smoke: '#d6cec2' },
  bomblet: { trail: 'bomblet', color: '#ffc46a', head: 0.28, smoke: '#d6cec2' },
};

export function projectileLook(weaponId: string): ProjectileLook {
  return PROJ[weaponId] ?? (isPart(weaponId, 'barrel') && getBarrel(weaponId).energy ? { trail: 'glow', color: '#6ad8ff', head: 0.5, smoke: '#bfe8ff' } : PROJ.volley!);
}

const BOOM: Record<string, BoomLook> = {
  fizz: { scale: 0.8, core: '#f4ffb0', fire: '#b8ff4a', smoke: '#9fb08a', sparks: '#e4ff8a', debris: 4 },
  volley: { scale: 0.75, core: '#fff2b0', fire: '#ff9a2a', smoke: '#6e655c', sparks: '#ffd27a', debris: 4 },
  haymaker: { scale: 1.3, core: '#fff4c0', fire: '#ff7a1a', smoke: '#5a514a', sparks: '#ffcf6a', debris: 12 },
  lob: { scale: 0.9, core: '#fff2b0', fire: '#ff8a2a', smoke: '#625a52', sparks: '#ffd27a', debris: 6 },
  mine: { scale: 1.2, core: '#fff0a0', fire: '#ff5a1a', smoke: '#4e4640', sparks: '#ffb24a', debris: 10 },
  robot: { scale: 1.5, core: '#fff4c8', fire: '#ff7a24', smoke: '#3e3834', sparks: '#ffc85a', debris: 18 },
  prop: { scale: 1, core: '#fff0b0', fire: '#ff8a2a', smoke: '#5e5650', sparks: '#ffd27a', debris: 10 },
  // Content pack 1 (Stage 7)
  thumper: { scale: 0.75, core: '#fff2b0', fire: '#ff8a2a', smoke: '#6a6056', sparks: '#ffd27a', debris: 12, dust: 1 },
  scatterpack: { scale: 0.62, core: '#fff4c0', fire: '#ff9a3a', smoke: '#6e655c', sparks: '#ffd890', debris: 2 },
  slugger: { scale: 1, core: '#fff4d0', fire: '#ffcf7a', smoke: '#7a726a', sparks: '#ffd890', debris: 4, kind: 'punch' },
  skipper: { scale: 0.7, core: '#fff0d0', fire: '#ffc27a', smoke: '#7a726a', sparks: '#ffd890', debris: 1, kind: 'punch' },
};

export function boomLook(weaponId: string): BoomLook {
  if (weaponId.startsWith('prop:')) return BOOM.prop!;
  return BOOM[weaponId] ?? BOOM.volley!;
}

/** Colours per pick-up kind (energy / repair / ammo / speed; unknown kinds get white). */
export const PICKUP_FX: Record<string, string> = { energy: '#4ab8ff', repair: '#6dff8a', ammo: '#ffd24a', speed: '#ff7ad9' };
export const DEVICE_FX: Record<string, string> = {
  mine: '#ffb22e', drainmine: '#4ab8ff', tarmine: '#9a6aff', pal: '#ffd257', torch: '#ff8a3c', lob: '#ff6a55', bulkhead: '#7dffc0', ping: '#6af0c8', veil: '#c4b8ff',
};
