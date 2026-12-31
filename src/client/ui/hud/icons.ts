// Inline SVG icon set for the HUD (our own designs, drawn in code — no image files).
// Every icon is the inner markup of a 64×64 viewBox: chunky filled shapes in `currentColor`
// with a dark ink outline, so they read like painted stickers at 20–48 px.

const O = 'stroke="#1a1410" stroke-width="4" stroke-linejoin="round" stroke-linecap="round"';
const H = 'fill="#fff" fill-opacity="0.35"';

export const ICONS: Record<string, string> = {
  // ---- weapon families
  rapid: `<rect x="6" y="24" width="34" height="16" rx="5" fill="currentColor" ${O}/><rect x="38" y="27" width="20" height="5" rx="2" fill="currentColor" ${O}/><rect x="38" y="34" width="20" height="5" rx="2" fill="currentColor" ${O}/><rect x="12" y="38" width="10" height="16" rx="3" fill="currentColor" ${O}/><rect x="10" y="27" width="22" height="4" rx="2" ${H}/>`,
  pellets: `<path d="M6 26h30l6-6h8v24h-8l-6-6H6z" fill="currentColor" ${O}/><circle cx="56" cy="22" r="4" fill="currentColor" ${O}/><circle cx="58" cy="32" r="4" fill="currentColor" ${O}/><circle cx="56" cy="42" r="4" fill="currentColor" ${O}/><rect x="10" y="28" width="22" height="3" rx="1.5" ${H}/>`,
  precision: `<rect x="4" y="28" width="56" height="8" rx="3" fill="currentColor" ${O}/><rect x="16" y="16" width="20" height="10" rx="4" fill="currentColor" ${O}/><rect x="10" y="34" width="10" height="16" rx="3" fill="currentColor" ${O}/><circle cx="26" cy="21" r="3" fill="#1a1410"/>`,
  energy: `<path d="M36 4 14 36h14l-6 24 28-34H34z" fill="currentColor" ${O}/><path d="M33 10 22 30h8" fill="none" stroke="#fff" stroke-opacity="0.45" stroke-width="3" stroke-linecap="round"/>`,
  projectile: `<path d="M8 32 22 20h22c8 0 14 6 16 12-2 6-8 12-16 12H22z" fill="currentColor" ${O}/><path d="M22 20 14 10h10l8 10M22 44l-8 10h10l8-10" fill="currentColor" ${O}/><rect x="26" y="26" width="18" height="4" rx="2" ${H}/>`,
  aoe: `<circle cx="28" cy="36" r="18" fill="currentColor" ${O}/><path d="M40 22l6-8" ${O} fill="none"/><path d="M46 8l4 4M52 12l-2 6M44 4l2 6" stroke="#ffd257" stroke-width="4" stroke-linecap="round"/><circle cx="22" cy="30" r="5" ${H}/>`,
  cone: `<path d="M4 26h16v12H4z" fill="currentColor" ${O}/><path d="M20 30c10-12 28-20 40-18-6 6-6 12-2 20-4 8-4 14 2 20-12 2-30-6-40-18z" fill="currentColor" ${O}/><path d="M30 31c6-5 12-8 18-9" stroke="#fff" stroke-opacity="0.45" stroke-width="3" fill="none" stroke-linecap="round"/>`,
  penetrating: `<path d="M4 32h40" ${O}/><path d="M40 20l20 12-20 12z" fill="currentColor" ${O}/><rect x="22" y="12" width="8" height="40" rx="2" fill="#8a7a66" ${O}/><path d="M4 32h48" stroke="currentColor" stroke-width="5" stroke-linecap="round"/>`,
  // ---- content pack 1 families (Stage 7)
  ricochet: `<rect x="50" y="6" width="8" height="52" rx="2" fill="#8a7a66" ${O}/><path d="M6 46 46 24 20 12" fill="none" stroke="currentColor" stroke-width="5" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="2 7"/><circle cx="20" cy="12" r="7" fill="currentColor" ${O}/><path d="M42 18l6 6-6 6" fill="none" stroke="#fff" stroke-width="3" stroke-opacity="0.6" stroke-linecap="round"/>`,
  burst: `<rect x="6" y="20" width="16" height="10" rx="5" fill="currentColor" ${O}/><rect x="26" y="20" width="16" height="10" rx="5" fill="currentColor" ${O}/><rect x="46" y="20" width="14" height="10" rx="5" fill="currentColor" ${O}/><rect x="6" y="38" width="40" height="12" rx="4" fill="currentColor" ${O}/><path d="M10 36h30" stroke="#fff" stroke-opacity="0.4" stroke-width="3" stroke-linecap="round"/>`,
  chain: `<path d="M8 10 30 30l-8 4 20 20" fill="none" stroke="currentColor" stroke-width="7" stroke-linejoin="round" stroke-linecap="round"/><path d="M8 10 30 30l-8 4 20 20" fill="none" stroke="#1a1410" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" opacity="0.6"/><path d="M30 30 48 22l10 6" fill="none" stroke="currentColor" stroke-width="5" stroke-linejoin="round" stroke-linecap="round"/><circle cx="42" cy="54" r="6" fill="currentColor" ${O}/><circle cx="58" cy="28" r="5" fill="currentColor" ${O}/>`,
  lobshell: `<path d="M8 50c8-30 30-42 48-30" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round" stroke-dasharray="1 8"/><path d="M6 58l10-22 10 4-6 18z" fill="currentColor" ${O}/><ellipse cx="52" cy="50" rx="10" ry="4" fill="none" stroke="currentColor" stroke-width="3"/><circle cx="52" cy="22" r="6" fill="currentColor" ${O}/>`,
  spinup: `<circle cx="28" cy="32" r="20" fill="currentColor" ${O}/><circle cx="28" cy="22" r="4.5" fill="#1a1410"/><circle cx="37" cy="27" r="4.5" fill="#1a1410"/><circle cx="37" cy="37" r="4.5" fill="#1a1410"/><circle cx="28" cy="42" r="4.5" fill="#1a1410"/><circle cx="19" cy="37" r="4.5" fill="#1a1410"/><circle cx="19" cy="27" r="4.5" fill="#1a1410"/><path d="M52 14a24 24 0 0 1 2 30" fill="none" stroke="currentColor" stroke-width="5" stroke-linecap="round"/><path d="M48 40l6 6 4-8" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>`,
  beam: `<rect x="26" y="26" width="34" height="12" rx="3" fill="currentColor" opacity="0.6"/><rect x="26" y="29" width="34" height="6" rx="3" fill="#fff" opacity="0.8"/><circle cx="18" cy="32" r="14" fill="currentColor" ${O}/><circle cx="18" cy="32" r="6" fill="#fff" fill-opacity="0.75"/>`,
  cluster: `<path d="M6 26h22c8 0 12 6 12 6s-4 6-12 6H6z" fill="currentColor" ${O}/><circle cx="48" cy="16" r="6" fill="currentColor" ${O}/><circle cx="54" cy="34" r="6" fill="currentColor" ${O}/><circle cx="46" cy="50" r="6" fill="currentColor" ${O}/><path d="M40 32l4-12M40 32h8M40 32l4 12" stroke="currentColor" stroke-width="3" stroke-dasharray="2 3"/>`,
  // ---- devices
  mine: `<ellipse cx="32" cy="42" rx="24" ry="10" fill="currentColor" ${O}/><path d="M14 40c0-10 8-16 18-16s18 6 18 16" fill="currentColor" ${O}/><circle cx="32" cy="22" r="5" fill="#ff5a47" ${O}/><path d="M20 34h24" stroke="#1a1410" stroke-width="3"/>`,
  drainmine: `<ellipse cx="32" cy="44" rx="24" ry="10" fill="currentColor" ${O}/><path d="M14 42c0-10 8-16 18-16s18 6 18 16" fill="currentColor" ${O}/><path d="M34 6 24 22h8l-4 12 12-16h-8z" fill="#47b4ff" ${O}/>`,
  tarmine: `<ellipse cx="32" cy="44" rx="24" ry="10" fill="currentColor" ${O}/><path d="M14 42c0-10 8-16 18-16s18 6 18 16" fill="currentColor" ${O}/><path d="M24 8c-4 8 0 12 4 12s8-4 4-12c-2 4-6 4-8 0z" fill="#3a2f55" ${O}/>`,
  pal: `<rect x="18" y="40" width="28" height="14" rx="4" fill="currentColor" ${O}/><circle cx="32" cy="32" r="12" fill="currentColor" ${O}/><rect x="38" y="28" width="22" height="7" rx="3" fill="currentColor" ${O}/><circle cx="30" cy="31" r="3.5" fill="#1a1410"/>`,
  torch: `<rect x="18" y="40" width="28" height="14" rx="4" fill="currentColor" ${O}/><circle cx="30" cy="32" r="11" fill="currentColor" ${O}/><path d="M40 30c8-6 16-6 20-4-4 4-4 8 0 12-6 2-14 0-20-4z" fill="#ff8a3c" ${O}/>`,
  lob: `<rect x="16" y="42" width="32" height="12" rx="4" fill="currentColor" ${O}/><path d="M22 42l6-20h12l4 20z" fill="currentColor" ${O}/><path d="M34 22l10-14" ${O}/><path d="M42 6l8 2-4 8z" fill="#ff5a47" ${O}/>`,
  bulkhead: `<path d="M8 14h48v26c0 8-12 16-24 20-12-4-24-12-24-20z" fill="currentColor" ${O}/><path d="M8 28h48M24 14v46M40 14v46" stroke="#1a1410" stroke-width="3" opacity="0.6"/><path d="M14 20h14" stroke="#fff" stroke-opacity="0.45" stroke-width="4" stroke-linecap="round"/>`,
  ping: `<circle cx="32" cy="32" r="26" fill="currentColor" ${O}/><circle cx="32" cy="32" r="16" fill="none" stroke="#1a1410" stroke-width="3" opacity="0.55"/><path d="M32 32 52 18" stroke="#1a1410" stroke-width="4" stroke-linecap="round"/><circle cx="32" cy="32" r="4" fill="#1a1410"/><circle cx="44" cy="40" r="3.5" fill="#ff5a47"/>`,
  veil: `<path d="M8 34c8-12 16-18 24-18s16 6 24 18c-8 10-16 14-24 14S16 44 8 34z" fill="currentColor" ${O}/><circle cx="32" cy="33" r="8" fill="#1a1410"/><path d="M10 54 54 10" stroke="#1a1410" stroke-width="6" stroke-linecap="round"/><path d="M10 54 54 10" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/>`,
  // ---- pick-ups / buffs
  repair: `<path d="M40 6a14 14 0 0 0-12 20L8 46a6 6 0 0 0 10 10l20-20a14 14 0 0 0 20-12l-8 6-8-2-2-8z" fill="currentColor" ${O}/>`,
  wrench: `<path d="M40 6a14 14 0 0 0-12 20L8 46a6 6 0 0 0 10 10l20-20a14 14 0 0 0 20-12l-8 6-8-2-2-8z" fill="currentColor" ${O}/>`,
  ammo: `<rect x="10" y="24" width="12" height="32" rx="2" fill="currentColor" ${O}/><path d="M10 24c0-10 12-10 12 0" fill="currentColor" ${O}/><rect x="26" y="20" width="12" height="36" rx="2" fill="currentColor" ${O}/><path d="M26 20c0-12 12-12 12 0" fill="currentColor" ${O}/><rect x="42" y="24" width="12" height="32" rx="2" fill="currentColor" ${O}/><path d="M42 24c0-10 12-10 12 0" fill="currentColor" ${O}/>`,
  battery: `<rect x="14" y="12" width="36" height="46" rx="6" fill="currentColor" ${O}/><rect x="24" y="5" width="16" height="8" rx="2" fill="currentColor" ${O}/><path d="M34 20 24 36h8l-4 14 12-18h-8z" fill="#1a1410"/>`,
  speed: `<path d="M8 16h18M4 30h18M10 44h14" stroke="currentColor" stroke-width="6" stroke-linecap="round"/><path d="M28 10l26 22-26 22 8-22z" fill="currentColor" ${O}/>`,
  tar: `<path d="M32 6c-10 16-18 24-18 34a18 18 0 0 0 36 0c0-10-8-18-18-34z" fill="currentColor" ${O}/><circle cx="25" cy="40" r="5" ${H}/>`,
  reversed: `<path d="M10 24h36l-8-10M54 40H18l8 10" fill="none" stroke="currentColor" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/>`,
  weight: `<path d="M18 22h28l8 34H10z" fill="currentColor" ${O}/><circle cx="32" cy="14" r="7" fill="none" ${O}/><path d="M24 40h16" stroke="#1a1410" stroke-width="4" stroke-linecap="round"/>`,
  // ---- objectives / misc
  bomb: `<circle cx="28" cy="38" r="20" fill="currentColor" ${O}/><rect x="34" y="12" width="12" height="10" rx="2" transform="rotate(35 40 17)" fill="currentColor" ${O}/><path d="M46 12c4-6 10-6 12-2" fill="none" ${O}/><circle cx="58" cy="8" r="4" fill="#ffd257"/><circle cx="21" cy="31" r="6" ${H}/>`,
  target: `<circle cx="32" cy="32" r="26" fill="currentColor" ${O}/><circle cx="32" cy="32" r="16" fill="#1a1410" opacity="0.35"/><circle cx="32" cy="32" r="7" fill="currentColor" ${O}/>`,
  base: `<path d="M8 30 32 10l24 20v26H8z" fill="currentColor" ${O}/><rect x="25" y="38" width="14" height="18" fill="#1a1410" opacity="0.55"/>`,
  skull: `<path d="M32 6C18 6 10 16 10 28c0 8 4 12 8 14v10h28V42c4-2 8-6 8-14C54 16 46 6 32 6z" fill="currentColor" ${O}/><circle cx="23" cy="29" r="6" fill="#1a1410"/><circle cx="41" cy="29" r="6" fill="#1a1410"/><path d="M26 52v-6M32 52v-6M38 52v-6" stroke="#1a1410" stroke-width="3"/>`,
  bolt: `<path d="M32 4 52 16v32L32 60 12 48V16z" fill="currentColor" ${O}/><circle cx="32" cy="32" r="10" fill="#1a1410" opacity="0.45"/><path d="M20 18 32 11" stroke="#fff" stroke-opacity="0.45" stroke-width="4" stroke-linecap="round"/>`,
  crestRed: `<path d="M8 8h48v26c0 12-12 20-24 24C20 54 8 46 8 34z" fill="currentColor" ${O}/><path d="M20 40l12-24 12 24-12-6z" fill="#1a1410" opacity="0.55"/>`,
  crestBlue: `<path d="M8 8h48v26c0 12-12 20-24 24C20 54 8 46 8 34z" fill="currentColor" ${O}/><path d="M32 16l5 10 11 1-8 8 2 11-10-5-10 5 2-11-8-8 11-1z" fill="#1a1410" opacity="0.55"/>`,
  // ---- sound cues (issue #63): movement (two footfalls with motion lines) and a device
  cueMove: `<path d="M14 40c0-8 4-14 9-14s8 6 7 14c-1 6-4 10-8 10s-8-4-8-10z" fill="currentColor" ${O}/><path d="M34 22c0-8 4-14 9-14s8 6 7 14c-1 6-4 10-8 10s-8-4-8-10z" fill="currentColor" ${O}/><path d="M6 58h18M40 46h18" stroke="currentColor" stroke-width="4" stroke-linecap="round" opacity="0.7"/>`,
  cueDevice: `<rect x="12" y="26" width="40" height="28" rx="5" fill="currentColor" ${O}/><path d="M32 26V12" ${O}/><circle cx="32" cy="10" r="5" fill="currentColor" ${O}/><path d="M18 8a20 20 0 0 0 0 10M46 8a20 20 0 0 1 0 10" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="round"/><circle cx="24" cy="40" r="4" fill="#1a1410"/><rect x="32" y="37" width="14" height="6" rx="2" fill="#1a1410" opacity="0.55"/>`,
  eye: `<path d="M6 32c8-12 16-18 26-18s18 6 26 18c-8 12-16 18-26 18S14 44 6 32z" fill="currentColor" ${O}/><circle cx="32" cy="32" r="9" fill="#1a1410"/>`,
};

export function icon(name: string, cls = 'hud-ico'): string {
  const body = ICONS[name] ?? ICONS.bolt!;
  return `<svg class="${cls}" viewBox="0 0 64 64" aria-hidden="true">${body}</svg>`;
}

/** Icon name for a barrel family (+ energy flag). */
const OWN_ICON_FAMILIES = new Set(['ricochet', 'burst', 'chain', 'lob', 'spinup', 'beam', 'cluster']);
export function familyIcon(family: string, energy: boolean): string {
  // Stage 7 families have their own silhouette even when energy-powered (Arc, Sunbeam)
  if (OWN_ICON_FAMILIES.has(family)) return family === 'lob' ? 'lobshell' : family;
  if (energy) return 'energy';
  return ICONS[family] ? family : 'rapid';
}
