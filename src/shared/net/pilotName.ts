// Pilot names a player picks (issue #22's first-launch name step, the account dialog): the
// account-name rules of server/accounts.ts cleanAccountName — cleanName's characters (letters,
// digits, space and - _ .), whitespace collapsed, 3–16 characters — so the client never accepts
// a name the server refuses. Uniqueness against registered names is the server's (#31).

import { cleanName } from './protocol';

export const PILOT_NAME_MIN = 3;
export const PILOT_NAME_MAX = 16;
/** Longer raw input is refused outright (the server's cap, before any cleaning). */
const RAW_MAX = 64;

const squash = (raw: string): string => raw.normalize('NFC').replace(/\s+/g, ' ').trim();

/** What is wrong with a typed name, in plain words, or null when it is fine. */
export function pilotNameProblem(raw: string): string | null {
  const s = squash(raw);
  if (!s) return 'Pick a pilot name';
  if (raw.length > RAW_MAX || s.length > PILOT_NAME_MAX) return `At most ${PILOT_NAME_MAX} characters`;
  // The server cleans the raw text and refuses a name that changed beyond trimming (so a tab,
  // which cleanName drops rather than turning into a space, is refused too).
  if (cleanName(raw, '') !== s) return 'Letters, digits, space and - _ . only';
  if (s.length < PILOT_NAME_MIN) return `At least ${PILOT_NAME_MIN} characters`;
  return null;
}

/** The name as it will be stored and shown, or null when it breaks the rules. */
export function cleanPilotName(raw: string): string | null {
  return pilotNameProblem(raw) === null ? squash(raw) : null;
}

const FIRST = ['Rusty', 'Brass', 'Sparky', 'Turbo', 'Clanky', 'Nitro', 'Gritty', 'Copper', 'Dusty', 'Zippy', 'Grumpy', 'Rivet'];
const SECOND = ['Bolt', 'Gear', 'Piston', 'Sprocket', 'Widget', 'Crank', 'Valve', 'Spanner', 'Socket', 'Gasket', 'Cog', 'Flywheel'];

/** A ready-made name for the name step's field (`rand` returns [0, 1)): "SparkyCog42". */
export function suggestPilotName(rand: () => number): string {
  const pick = (a: readonly string[]): string => a[Math.min(a.length - 1, Math.floor(rand() * a.length))]!;
  const a = pick(FIRST);
  const b = pick(SECOND.filter((s) => s !== a));
  const digits = String(10 + Math.floor(rand() * 90));
  return `${a}${b}${digits}`.slice(0, PILOT_NAME_MAX);
}
