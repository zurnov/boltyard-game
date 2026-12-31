// Issue #44: can this browser and device play at all? The decision is pure
// (tests/capability.test.ts); main.ts detects the features and renders the verdict before the
// big chunks (three.js, Rapier, the game) download.

/** What the browser and device offer, as main.ts detects them. */
export interface DeviceFeatures {
  webgl2: boolean;
  webAssembly: boolean;
  pointerLock: boolean;
  /** Some pointer is a mouse or a trackpad (not only a finger). */
  finePointer: boolean;
  /** A controller is connected. Not enough to play until gamepad support lands (#60). */
  gamepad: boolean;
}

export type Missing = 'touch-only' | 'webgl2' | 'webassembly' | 'pointer-lock';

export interface CapabilityProblem {
  ok: false;
  missing: Missing;
  title: string;
  /** What is missing, in a sentence or two. */
  text: string;
  /** What the player can do about it. */
  advice: string;
  /** Show the page's link with a Copy button (to open it on a computer). */
  copyLink: boolean;
  /** Offer "Continue anyway": the game can still start, and the detection may be wrong. */
  canContinue: boolean;
}

export type CapabilityVerdict = { ok: true } | CapabilityProblem;

/** Flip when gamepad support lands (#60): a tablet with a paired controller may then play. */
const GAMEPAD_CAN_PLAY = false;

const BROWSERS = 'a current Chrome, Edge, Firefox or Safari';

const PROBLEMS: Record<Missing, Omit<CapabilityProblem, 'ok' | 'missing'>> = {
  'touch-only': {
    title: 'BOLTYARD needs a computer',
    text: 'BOLTYARD needs a keyboard and a mouse (or a trackpad). It cannot be played by touch.',
    advice: 'Open this link on a computer.',
    copyLink: true,
    canContinue: true,
  },
  webgl2: {
    title: 'This browser cannot draw the game',
    text: 'BOLTYARD needs WebGL 2, and this browser has it turned off or does not offer it.',
    advice: `Turn on hardware acceleration in the browser settings, update the graphics driver, or open the game in ${BROWSERS}.`,
    copyLink: false,
    canContinue: false,
  },
  webassembly: {
    title: 'This browser cannot run the game',
    text: 'BOLTYARD needs WebAssembly for its physics, and this browser has it turned off or does not offer it.',
    advice: `Open the game in ${BROWSERS}. Some security settings and extensions turn WebAssembly off.`,
    copyLink: false,
    canContinue: false,
  },
  'pointer-lock': {
    title: 'This browser cannot capture the mouse',
    text: 'BOLTYARD aims with the mouse, which needs pointer lock, and this browser does not offer it. You can build robots in the garage, but you cannot aim in a battle.',
    advice: `Open the game in ${BROWSERS} on a computer, in a normal browser window (not one built into another app).`,
    copyLink: false,
    canContinue: true,
  },
};

/** The first thing missing, most useful first: a touch-only device hears that before any API. */
function firstMissing(f: DeviceFeatures): Missing | null {
  if (!f.finePointer && !(GAMEPAD_CAN_PLAY && f.gamepad)) return 'touch-only';
  if (!f.webgl2) return 'webgl2';
  if (!f.webAssembly) return 'webassembly';
  if (!f.pointerLock) return 'pointer-lock';
  return null;
}

export function checkCapabilities(f: DeviceFeatures): CapabilityVerdict {
  const missing = firstMissing(f);
  return missing ? { ok: false, missing, ...PROBLEMS[missing] } : { ok: true };
}
