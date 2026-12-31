// Issue #83: balance from the server's own telemetry — `npm run telemetry -- --balance`. Reads the
// `robots` of the `match` end records (server/combatStats.ts) and prints, for humans and bots
// apart, per part: robots that carried it, wins / losses / draws, the win rate over decided
// matches with its 95% Wilson interval, the damage those robots dealt per match, (barrels and
// devices) the damage dealt with that part, and the part's average upgrade level. Parts carried
// by fewer robots than the minimum (draws included) are left out. A robot that changed hands — a
// player left before the end, or took it over from a bot mid-match — is in neither table, only
// counted. No names or account ids are printed: the records hold no names, and the account ids a
// signed-in pilot's robot carries are never read here.

type Rec = Record<string, unknown>;

export const PART_KINDS = ['frame', 'engine', 'shell', 'battery', 'head', 'mechanism', 'barrel', 'device'] as const;
export type PartKind = (typeof PART_KINDS)[number];

export interface PartRow {
  kind: PartKind;
  id: string;
  /** Robots that carried it (a robot with two counts once). */
  n: number;
  wins: number;
  losses: number;
  draws: number;
  /** Wins over decided matches; null when none was decided. */
  winRate: number | null;
  /** 95% Wilson interval of winRate. */
  lo: number;
  hi: number;
  /** Damage those robots dealt, per match. */
  dmg: number;
  /** Barrels and devices: damage dealt with this part, per match of a robot carrying it; null for other parts. */
  partDmg: number | null;
  /** Average upgrade level of the part on those robots. */
  upgrade: number;
  kills: number;
  deaths: number;
}

/** The Wilson score interval of k successes in n trials (z = 1.96: 95%). */
export function wilson(k: number, n: number, z = 1.96): { lo: number; hi: number } {
  if (n <= 0) return { lo: 0, hi: 1 };
  const p = k / n;
  const z2 = z * z;
  const centre = (p + z2 / (2 * n)) / (1 + z2 / n);
  const half = (z / (1 + z2 / n)) * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n));
  return { lo: Math.max(0, centre - half), hi: Math.min(1, centre + half) };
}

const isObj = (v: unknown): v is Rec => !!v && typeof v === 'object' && !Array.isArray(v);
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x !== '') : []);

/** The distinct parts of one robot as [kind, id]; null when its entry is not one the server writes. */
function partKeys(r: Rec): [PartKind, string][] | null {
  const p = r.parts;
  if (!isObj(p) || typeof p.frame !== 'string') return null;
  const out = new Map<string, [PartKind, string]>();
  const add = (kind: PartKind, ids: string[]): void => ids.forEach((id) => out.set(`${kind}\u0000${id}`, [kind, id]));
  add('frame', strs([p.frame]));
  add('engine', strs([p.engine]));
  add('shell', strs([p.shell]));
  add('battery', strs(p.batteries));
  add('head', strs([p.head]));
  for (const w of Array.isArray(p.weapons) ? p.weapons : []) {
    const [mechanism, ...barrels] = strs(w);
    if (mechanism) add('mechanism', [mechanism]);
    add('barrel', barrels);
  }
  add('device', strs(p.devices));
  return [...out.values()];
}

const RESULTS = new Set(['win', 'loss', 'draw']);

interface Entry {
  r: Rec;
  parts: [PartKind, string][];
}

/** The robots of the match end records that humans flew from start to end (human) or bots did; `mixed` = robots that changed hands. */
function robotsOf(ends: readonly Rec[], human: boolean): { robots: Entry[]; matches: number; mixed: number } {
  const robots: Entry[] = [];
  let matches = 0;
  let mixed = 0;
  for (const e of ends) {
    if (!Array.isArray(e.robots)) continue;
    let any = false;
    for (const r of e.robots) {
      if (!isObj(r) || !RESULTS.has(r.result as string)) continue;
      const parts = partKeys(r);
      if (!parts) continue;
      if (r.human === true && (r.left === true || r.late === true)) {
        mixed++;
        continue;
      }
      if ((r.human === true) !== human) continue;
      robots.push({ r, parts });
      any = true;
    }
    if (any) matches++;
  }
  return { robots, matches, mixed };
}

/** Per part, the rows with at least `min` robots, in PART_KINDS order and most carried first; `hidden` = parts left out. */
export function balanceTable(ends: readonly Rec[], o: { human: boolean; min: number }): { rows: PartRow[]; robots: number; matches: number; hidden: number; mixed: number } {
  const { robots, matches, mixed } = robotsOf(ends, o.human);
  const acc = new Map<string, PartRow & { dmgSum: number; partSum: number; upgradeSum: number }>();
  for (const { r, parts } of robots) {
    const dmgBy = isObj(r.dmgBy) ? r.dmgBy : {};
    const upgrades = isObj(r.parts) && isObj(r.parts.upgrades) ? r.parts.upgrades : {};
    for (const [kind, id] of parts) {
      const key = `${kind}\u0000${id}`;
      let a = acc.get(key);
      if (!a) acc.set(key, (a = { kind, id, n: 0, wins: 0, losses: 0, draws: 0, winRate: null, lo: 0, hi: 1, dmg: 0, partDmg: null, upgrade: 0, kills: 0, deaths: 0, dmgSum: 0, partSum: 0, upgradeSum: 0 }));
      a.n++;
      if (r.result === 'win') a.wins++;
      else if (r.result === 'loss') a.losses++;
      else a.draws++;
      a.dmgSum += num(r.dmg);
      a.partSum += num(dmgBy[id]);
      a.upgradeSum += num(upgrades[id]);
      a.kills += num(r.kills);
      a.deaths += num(r.deaths);
    }
  }
  const rows: PartRow[] = [];
  let hidden = 0;
  for (const a of acc.values()) {
    if (a.n < o.min) {
      hidden++;
      continue;
    }
    const decided = a.wins + a.losses;
    const { dmgSum, partSum, upgradeSum, ...row } = a;
    rows.push({
      ...row,
      winRate: decided ? a.wins / decided : null,
      ...wilson(a.wins, decided),
      dmg: dmgSum / a.n,
      partDmg: a.kind === 'barrel' || a.kind === 'device' ? partSum / a.n : null,
      upgrade: upgradeSum / a.n,
    });
  }
  rows.sort((x, y) => PART_KINDS.indexOf(x.kind) - PART_KINDS.indexOf(y.kind) || y.n - x.n || x.id.localeCompare(y.id));
  return { rows, robots: robots.length, matches, hidden, mixed };
}

const pad = (s: string | number, w: number): string => String(s).padEnd(w);
const pct = (x: number): string => `${Math.round(x * 100)}%`;

/** The printed report: humans first, then bots. */
export function balanceLines(ends: readonly Rec[], o: { min: number }): string[] {
  const out: string[] = [];
  for (const human of [true, false]) {
    const t = balanceTable(ends, { human, min: o.min });
    const notes = [t.hidden ? `${t.hidden} part(s) with fewer than ${o.min} robots left out` : '', human && t.mixed ? `${t.mixed} robot(s) that changed hands (a player left, or took over from a bot) left out` : ''].filter(Boolean);
    out.push('', `${human ? 'humans (flew the robot from start to end)' : 'bots'}: ${t.robots} robot(s) in ${t.matches} match(es)${notes.length ? `; ${notes.join('; ')}` : ''}`);
    if (!t.rows.length) {
      out.push('  (nothing to show)');
      continue;
    }
    out.push(`  ${pad('kind', 10)}${pad('part', 14)}${pad('robots', 8)}${pad('W-L-D', 12)}${pad('win', 6)}${pad('95% interval', 14)}${pad('dmg/match', 11)}${pad('part dmg', 10)}${pad('upg', 6)}K/D`);
    for (const r of t.rows) {
      out.push(
        `  ${pad(r.kind, 10)}${pad(r.id, 14)}${pad(r.n, 8)}${pad(`${r.wins}-${r.losses}-${r.draws}`, 12)}${pad(r.winRate === null ? '—' : pct(r.winRate), 6)}` +
          `${pad(r.winRate === null ? '—' : `${pct(r.lo)}–${pct(r.hi)}`, 14)}${pad(Math.round(r.dmg), 11)}${pad(r.partDmg === null ? '' : Math.round(r.partDmg), 10)}${pad(r.upgrade.toFixed(1), 6)}${(r.kills / Math.max(1, r.deaths)).toFixed(2)}`,
      );
    }
  }
  out.push(
    '',
    'win = wins over decided matches (draws apart); robots on one team share a result, so the intervals are narrower than they should be — read them as a guide.',
    'dmg/match = damage the robots with that part dealt; part dmg = damage dealt with that barrel or device; upg = its average upgrade level. Damage counts as it hit (the hit that breaks a part in full).',
  );
  return out;
}
